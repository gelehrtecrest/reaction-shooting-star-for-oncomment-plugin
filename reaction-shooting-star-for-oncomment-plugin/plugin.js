'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const { URL } = require('url');

const { loadConfig } = require('./lib/configLoader');
const {
  extractReactions,
  extractComments,
  evaluateReaction,
  evaluateComment,
  pickShape,
  RateLimiter,
} = require('./lib/triggerMatcher');

const PLUGIN_UID = 'com.reaction-shooting-star.plugin';
const PLUGIN_NAME = 'リアクション流星プラグイン for わんコメ';
const PLUGIN_VERSION = '0.2.0';
const PLUGIN_AUTHOR = 'ゲレの工房';
const PLUGIN_URL = 'https://github.com/gelehrtecrest/reaction-shooting-star-for-oncomment-plugin';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const state = {
  dir: __dirname,
  config: null,
  configPath: '',
  configLoadedFromFile: false,
  configError: null,
  server: null,
  serverError: null,
  sockets: new Set(),
  sseClients: new Set(),
  heartbeatTimer: null,
  pendingTimers: new Set(),
  rateLimiter: new RateLimiter(),
  recentReactionSignatures: [],
  logs: [],
  stats: {
    launchedStars: 0,
    rateLimitedStars: 0,
    receivedEvents: 0,
    oneSdkBridgedEvents: 0,
    startedAt: null,
  },
};

function addLog(category, summary, details) {
  const maxEntries = (state.config && state.config.debug && state.config.debug.maxLogEntries) || 100;
  const entry = {
    time: new Date().toISOString(),
    category,
    summary,
    details: details !== undefined ? details : null,
  };

  state.logs.unshift(entry);
  if (state.logs.length > maxEntries) {
    state.logs.length = maxEntries;
  }

  if (state.config && state.config.debug && state.config.debug.logEvents) {
    console.info(`[${PLUGIN_NAME}] [${category}] ${summary}`);
  }
}

function getOverlayPayloadConfig() {
  return {
    limits: {
      maxConcurrentStars: state.config.limits.maxConcurrentStars,
    },
    animation: state.config.animation,
    shapes: state.config.shapes,
    onecomme: {
      host: state.config.server.onecommeHost,
      port: state.config.server.onecommePort,
      useOneSdkBridge: state.config.server.useOneSdkBridge,
    },
  };
}

function broadcastSse(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of Array.from(state.sseClients)) {
    try {
      res.write(payload);
    } catch (err) {
      state.sseClients.delete(res);
    }
  }
}

function emitSingleStar({ source, service, key, preferredShape, ignoreRateLimit }) {
  if (!ignoreRateLimit) {
    const check = state.rateLimiter.tryAcquire(state.config.limits);
    if (!check.allowed) {
      state.stats.rateLimitedStars += 1;
      addLog('rate-limit', `Skipped star (${check.reason})`, { source, service, key });
      return false;
    }
  }

  const shape = pickShape(state.config, preferredShape);
  const starEvent = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    source: source || 'unknown',
    service: service || '',
    key: key || '',
    shape,
  };

  state.stats.launchedStars += 1;
  broadcastSse('star', starEvent);
  return true;
}

function scheduleStars({ count, source, service, key, preferredShape, ignoreRateLimit }) {
  const safeCount = Math.max(0, Math.round(Number(count) || 0));
  if (safeCount === 0) return 0;

  const staggerMs = state.config.limits.burstStaggerMs || 0;
  let launchedImmediate = 0;

  for (let i = 0; i < safeCount; i++) {
    if (i === 0 || staggerMs <= 0) {
      if (emitSingleStar({ source, service, key, preferredShape, ignoreRateLimit })) {
        launchedImmediate += 1;
      }
    } else {
      const delay = staggerMs * i;
      const timer = setTimeout(() => {
        state.pendingTimers.delete(timer);
        emitSingleStar({ source, service, key, preferredShape, ignoreRateLimit });
      }, delay);
      state.pendingTimers.add(timer);
    }
  }

  return launchedImmediate;
}

function reloadConfiguration(reason) {
  const prevPort = state.config && state.config.server ? state.config.server.port : null;
  const prevHost = state.config && state.config.server ? state.config.server.host : null;

  const loaded = loadConfig(state.dir);
  state.config = loaded.config;
  state.configPath = loaded.configPath;
  state.configLoadedFromFile = loaded.loadedFromFile;
  state.configError = loaded.error;

  const restartRequired =
    prevPort !== null &&
    (prevPort !== state.config.server.port || prevHost !== state.config.server.host);

  if (loaded.error) {
    console.warn(`[${PLUGIN_NAME}] ${loaded.error}`);
    addLog('config', `Reloaded with fallback (${reason})`, { error: loaded.error });
  } else {
    addLog('config', `Loaded config.json (${reason})`, {
      configPath: state.configPath,
      restartRequired,
    });
  }

  broadcastSse('config', getOverlayPayloadConfig());

  return {
    ok: !loaded.error,
    configPath: state.configPath,
    error: state.configError,
    restartRequired,
    config: state.config,
  };
}

function getStatusSnapshot() {
  const host = state.config.server.host;
  const port = state.config.server.port;
  return {
    plugin: {
      name: PLUGIN_NAME,
      uid: PLUGIN_UID,
      version: PLUGIN_VERSION,
      author: PLUGIN_AUTHOR,
      url: PLUGIN_URL,
    },
    server: {
      host,
      port,
      running: Boolean(state.server && state.server.listening),
      error: state.serverError,
      overlayUrl: `http://${host}:${port}/overlay.html`,
      controlUrl: `http://${host}:${port}/control.html`,
      triggerUrl: `http://${host}:${port}/api/trigger`,
      oneCommePluginApiUrl: `http://localhost:11180/api/plugins/${PLUGIN_UID}`,
    },
    config: {
      path: state.configPath,
      loadedFromFile: state.configLoadedFromFile,
      error: state.configError,
    },
    clients: state.sseClients.size,
    stats: state.stats,
  };
}

function handleExternalTrigger(body, { isTest = false } = {}) {
  if (!isTest && !state.config.triggers.externalApi.enabled) {
    return {
      code: 403,
      response: { ok: false, error: 'externalApi trigger is disabled in config.json' },
    };
  }

  const maxReq = state.config.triggers.externalApi.maxStarsPerRequest || 5;
  const requestedCount = body && body.count !== undefined ? Number(body.count) : 1;
  const count = Math.max(1, Math.min(Number.isFinite(requestedCount) ? Math.round(requestedCount) : 1, maxReq));
  const source = isTest ? 'test' : String((body && body.source) || 'externalApi');
  const service = String((body && body.service) || source);
  const key = String((body && body.key) || '');
  const preferredShape = body && body.shape ? String(body.shape) : undefined;
  const ignoreRateLimit = Boolean(isTest || (body && body.force));

  state.stats.receivedEvents += 1;
  addLog(source, `Triggered ${count} star(s)`, { service, key, shape: preferredShape || 'auto' });

  scheduleStars({
    count,
    source,
    service,
    key,
    preferredShape,
    ignoreRateLimit,
  });

  return {
    code: 200,
    response: {
      ok: true,
      scheduled: count,
      clients: state.sseClients.size,
    },
  };
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let tooLarge = false;

    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        tooLarge = true;
        req.destroy();
      }
    });

    req.on('end', () => {
      if (tooLarge) {
        reject(new Error('Request body too large'));
        return;
      }
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });

    req.on('error', reject);
  });
}

function serveStaticFile(res, relativeFilePath) {
  const publicDir = path.join(state.dir, 'public');
  const resolved = path.resolve(publicDir, relativeFilePath);
  if (!resolved.startsWith(publicDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(content);
  });
}

async function handleHttpRequest(req, res) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    });
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  if (req.method === 'GET') {
    if (pathname === '/' || pathname === '/control' || pathname === '/control.html') {
      serveStaticFile(res, 'control.html');
      return;
    }
    if (pathname === '/overlay' || pathname === '/overlay.html') {
      serveStaticFile(res, 'overlay.html');
      return;
    }
    if (pathname === '/overlay.js') {
      serveStaticFile(res, 'overlay.js');
      return;
    }
    if (pathname === '/onesdk-bridge.js') {
      serveStaticFile(res, 'onesdk-bridge.js');
      return;
    }
    if (pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin': '*',
      });
      res.write(': connected\n\n');
      state.sseClients.add(res);
      res.write(`event: config\ndata: ${JSON.stringify(getOverlayPayloadConfig())}\n\n`);

      req.on('close', () => {
        state.sseClients.delete(res);
      });
      return;
    }
    if (pathname === '/api/status') {
      sendJson(res, 200, getStatusSnapshot());
      return;
    }
    if (pathname === '/api/config') {
      sendJson(res, 200, {
        ok: true,
        configPath: state.configPath,
        error: state.configError,
        config: state.config,
      });
      return;
    }
    if (pathname === '/api/logs') {
      sendJson(res, 200, { ok: true, logs: state.logs });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  if (req.method === 'POST') {
    let body = {};
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
      return;
    }

    if (pathname === '/api/trigger') {
      const result = handleExternalTrigger(body, { isTest: Boolean(body && body.test) });
      sendJson(res, result.code, result.response);
      return;
    }

    if (pathname === '/api/onecomme-reactions') {
      const clientId = String((body && body.clientId) || 'anon').slice(0, 64);
      const payload = body && body.payload !== undefined ? body.payload : body;
      const result = handleSubscribedReactions(payload, { via: `onesdk:${clientId}` });
      if (!result.duplicate) {
        state.stats.oneSdkBridgedEvents += 1;
      }
      sendJson(res, 200, {
        ok: true,
        duplicate: result.duplicate,
        launched: result.launched,
        items: result.items,
      });
      return;
    }

    if (pathname === '/api/reload-config') {
      const result = reloadConfiguration('http-api');
      sendJson(res, result.ok ? 200 : 200, result);
      return;
    }

    if (pathname === '/api/logs/clear') {
      state.logs = [];
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not Found' });
    return;
  }

  sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
}

function startLocalServer() {
  stopLocalServer();

  const host = state.config.server.host;
  const port = state.config.server.port;

  const server = http.createServer((req, res) => {
    handleHttpRequest(req, res).catch((err) => {
      console.error(`[${PLUGIN_NAME}] HTTP handler error:`, err);
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'Internal Server Error' });
      }
    });
  });

  server.on('connection', (socket) => {
    state.sockets.add(socket);
    socket.on('close', () => {
      state.sockets.delete(socket);
    });
  });

  server.on('error', (err) => {
    state.serverError = err.message;
    console.error(`[${PLUGIN_NAME}] Server error on ${host}:${port}:`, err.message);
    addLog('server', `Server error: ${err.message}`);
  });

  server.listen(port, host, () => {
    state.serverError = null;
    const msg = `Overlay server ready at http://${host}:${port}/overlay.html`;
    console.info(`[${PLUGIN_NAME}] ${msg}`);
    addLog('server', msg);
  });

  state.server = server;
  state.heartbeatTimer = setInterval(() => {
    for (const res of Array.from(state.sseClients)) {
      try {
        res.write(': ping\n\n');
      } catch (err) {
        state.sseClients.delete(res);
      }
    }
  }, 25000);
}

function stopLocalServer() {
  if (state.heartbeatTimer) {
    clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = null;
  }

  for (const timer of state.pendingTimers) {
    clearTimeout(timer);
  }
  state.pendingTimers.clear();

  for (const res of state.sseClients) {
    try {
      res.end();
    } catch (err) {
      // ignore close errors
    }
  }
  state.sseClients.clear();

  for (const socket of state.sockets) {
    try {
      socket.destroy();
    } catch (err) {
      // ignore destroy errors
    }
  }
  state.sockets.clear();

  if (state.server) {
    try {
      state.server.close();
    } catch (err) {
      // ignore close errors
    }
    state.server = null;
  }
}

function isDuplicateReactionFromAnotherSource(items, via, now = Date.now()) {
  const windowMs = 300;
  state.recentReactionSignatures = state.recentReactionSignatures.filter(
    (entry) => now - entry.time <= windowMs
  );

  const signature = items
    .map((item) => `${item.service}|${item.key}|${item.value}`)
    .sort()
    .join(';');

  const isDuplicate = state.recentReactionSignatures.some(
    (entry) => entry.signature === signature && entry.via !== via
  );

  if (!isDuplicate) {
    state.recentReactionSignatures.push({ signature, via, time: now });
  }
  return isDuplicate;
}

function handleSubscribedReactions(payload, { via = 'plugin-subscribe' } = {}) {
  const items = extractReactions(payload);

  if (items.length === 0) {
    state.stats.receivedEvents += 1;
    addLog('reactions', `Received reactions payload via ${via} (no parsable items)`, payload);
    return { duplicate: false, items: 0, launched: 0 };
  }

  if (isDuplicateReactionFromAnotherSource(items, via)) {
    return { duplicate: true, items: items.length, launched: 0 };
  }

  state.stats.receivedEvents += 1;
  let totalScheduled = 0;

  for (const item of items) {
    const decision = evaluateReaction(item, state.config);
    addLog(
      'reactions',
      `[${via}] service="${item.service || '-'}" key="${item.key || '-'}" value=${item.value} -> ${
        decision.matched ? `launch ${decision.count}` : `ignored (${decision.reason})`
      }`,
      item.raw
    );

    if (decision.matched && decision.count > 0) {
      totalScheduled += decision.count;
      scheduleStars({
        count: decision.count,
        source: 'reaction',
        service: item.service,
        key: item.key,
      });
    }
  }

  return { duplicate: false, items: items.length, launched: totalScheduled };
}

function handleSubscribedComments(payload) {
  if (!state.config.triggers.comments.enabled) {
    return;
  }

  const comments = extractComments(payload);
  for (const comment of comments) {
    const decision = evaluateComment(comment, state.config);
    if (decision.matched && decision.count > 0) {
      state.stats.receivedEvents += 1;
      addLog(
        'comments',
        `Matched keyword "${decision.matchedKeyword}" from ${comment.service || '-'} -> launch ${decision.count}`,
        { service: comment.service, name: comment.name, text: comment.text }
      );
      scheduleStars({
        count: decision.count,
        source: 'comment',
        service: comment.service,
        key: decision.matchedKeyword || '',
      });
    } else if (state.config.debug && state.config.debug.logUnmatchedComments) {
      addLog(
        'comments-debug',
        `Unmatched comment from ${comment.service || '-'} (${decision.reason || 'no match'})`,
        {
          service: comment.service,
          name: comment.name,
          text: comment.text,
          rawText: comment.rawText,
        }
      );
    }
  }
}

const plugin = {
  name: PLUGIN_NAME,
  uid: PLUGIN_UID,
  version: PLUGIN_VERSION,
  author: PLUGIN_AUTHOR,
  url: PLUGIN_URL,
  permissions: ['reactions', 'comments'],

  init(context) {
    state.dir = (context && context.dir) ? context.dir : __dirname;
    state.stats = {
      launchedStars: 0,
      rateLimitedStars: 0,
      receivedEvents: 0,
      oneSdkBridgedEvents: 0,
      startedAt: new Date().toISOString(),
    };
    state.rateLimiter.reset();
    state.recentReactionSignatures = [];
    state.logs = [];

    reloadConfiguration('init');
    startLocalServer();
  },

  destroy() {
    addLog('server', 'Shutting down plugin');
    stopLocalServer();
  },

  subscribe(type, ...args) {
    if (!state.config) return;

    const payload = args.length <= 1 ? args[0] : args;

    if (type === 'reactions' || type === 'reaction') {
      handleSubscribedReactions(payload, { via: 'plugin-subscribe' });
      return;
    }

    if (type === 'comments' || type === 'comment') {
      handleSubscribedComments(payload);
      return;
    }

    addLog('subscribe', `Received unhandled event type "${String(type)}"`, payload);
  },

  async request(req) {
    if (!state.config) {
      reloadConfiguration('request-lazy-init');
    }

    const method = String((req && req.method) || 'GET').toUpperCase();
    const params = (req && req.params) || {};
    const body = (req && req.body) || {};
    const action = String(params.action || body.action || '').toLowerCase();

    if (method === 'GET') {
      if (action === 'config') {
        return {
          code: 200,
          response: {
            ok: true,
            configPath: state.configPath,
            error: state.configError,
            config: state.config,
          },
        };
      }
      if (action === 'logs') {
        return {
          code: 200,
          response: { ok: true, logs: state.logs },
        };
      }
      return {
        code: 200,
        response: getStatusSnapshot(),
      };
    }

    if (method === 'POST') {
      if (action === 'reload' || action === 'reload-config') {
        const result = reloadConfiguration('onecomme-plugin-api');
        return { code: 200, response: result };
      }

      return handleExternalTrigger(body, { isTest: Boolean(body && body.test) });
    }

    return {
      code: 405,
      response: { ok: false, error: 'Method Not Allowed' },
    };
  },
};

module.exports = plugin;
