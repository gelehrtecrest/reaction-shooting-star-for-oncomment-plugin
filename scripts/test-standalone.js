'use strict';

/**
 * Standalone runner & self-test script for Reaction Shooting Star plugin.
 *
 * Usage:
 *   node scripts/test-standalone.js              # Run local server standalone to preview in browser/OBS
 *   node scripts/test-standalone.js --self-test  # Run automated unit & HTTP/SSE integration tests and exit
 */

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const pluginDir = path.resolve(__dirname, '..', 'reaction-shooting-star-for-oncomment-plugin');
const { loadConfig, parseJsonc } = require(path.join(pluginDir, 'lib', 'configLoader'));
const {
  extractReactions,
  extractComments,
  evaluateReaction,
  evaluateComment,
  pickShape,
  RateLimiter,
} = require(path.join(pluginDir, 'lib', 'triggerMatcher'));
const plugin = require(path.join(pluginDir, 'plugin.js'));

function httpRequest(port, method, urlPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const bodyStr = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: bodyStr
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(bodyStr),
            }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          resolve({ statusCode: res.statusCode, headers: res.headers, body: data });
        });
      }
    );
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function runSelfTest() {
  console.log('=== 1. Testing JSONC config loader ===');
  const loaded = loadConfig(pluginDir);
  assert.strictEqual(loaded.error, null, `config.json should parse cleanly, got: ${loaded.error}`);
  assert.strictEqual(loaded.loadedFromFile, true);
  assert.strictEqual(loaded.config.triggers.reactions.enabled, true);
  assert.strictEqual(loaded.config.triggers.comments.enabled, true);
  assert.strictEqual(loaded.config.triggers.comments.countMatches, true);
  assert.strictEqual(loaded.config.triggers.comments.maxStarsPerComment, 10);
  assert.strictEqual(loaded.config.animation.angleDeg, 155);

  const sampleJsonc = `{
    // comment with url "http://example.com"
    "url": "http://localhost:11180/api/reactions", /* block comment */
    "arr": [1, 2, ],
  }`;
  const parsedSample = parseJsonc(sampleJsonc);
  assert.strictEqual(parsedSample.url, 'http://localhost:11180/api/reactions');
  assert.deepStrictEqual(parsedSample.arr, [1, 2]);
  console.log('PASS: JSONC config loader');

  console.log('=== 2. Testing trigger matchers & shape picker ===');
  const rxList = extractReactions({
    reactions: [
      { service: 'youtube', key: 'heart', value: 5 },
      { service: 'niconama', key: '8888', value: 1 },
    ],
  });
  assert.strictEqual(rxList.length, 2);
  const evalYt = evaluateReaction(rxList[0], loaded.config);
  assert.strictEqual(evalYt.matched, true);
  assert.strictEqual(evalYt.count, loaded.config.triggers.reactions.maxStarsPerEvent);

  // Additional OneComme reaction shapes (parent service inheritance, string items, image/url fallback)
  const nicoRx = extractReactions({
    service: 'niconama',
    effect: true,
    reactions: [{ key: '♥', value: 1 }, '★', { id: 'nico_star', count: 2 }],
  });
  assert.strictEqual(nicoRx.length, 3);
  assert.strictEqual(nicoRx[0].service, 'niconama');
  assert.strictEqual(nicoRx[0].key, '♥');
  assert.strictEqual(nicoRx[1].service, 'niconama');
  assert.strictEqual(nicoRx[1].key, '★');
  assert.strictEqual(nicoRx[2].key, 'nico_star');
  assert.strictEqual(nicoRx[2].value, 2);

  // HTML entity decoding in comments (&hearts; / &#9733;)
  const entityComments = extractComments([
    { service: 'niconama', data: { comment: '&hearts;&#9733;', name: 'nico-entity' } },
  ]);
  const evalEntity = evaluateComment(entityComments[0], loaded.config);
  assert.strictEqual(evalEntity.matched, true);
  assert.strictEqual(evalEntity.count, 2);

  const cmList = extractComments({
    comments: [
      { service: 'youtube', data: { comment: '★最高！', name: 'yt-user' } },
      { service: 'niconama', data: { comment: '☆きれい', name: 'nico-user' } },
      { service: 'x', data: { comment: '♥ありがとう', name: 'x-user' } },
      { service: 'instagram', data: { comment: '♡', name: 'ig-user' } },
      { service: 'youtube', data: { comment: 'いいね<img class="emoji" src="x.png" alt="❤️">', name: 'yt-emoji' } },
      { service: 'youtube', data: { comment: 'こんにちは', name: 'normal-user' } },
    ],
  });
  assert.strictEqual(cmList.length, 6);
  // Comments enabled by default for all services (YouTube, Niconico, X, Instagram, etc.)
  assert.strictEqual(evaluateComment(cmList[0], loaded.config).matched, true);
  assert.strictEqual(evaluateComment(cmList[1], loaded.config).matched, true);
  assert.strictEqual(evaluateComment(cmList[2], loaded.config).matched, true);
  assert.strictEqual(evaluateComment(cmList[3], loaded.config).matched, true);
  assert.strictEqual(evaluateComment(cmList[4], loaded.config).matched, true);
  assert.strictEqual(evaluateComment(cmList[5], loaded.config).matched, false);
  // Multi-match comment counting, emoji variation selector dedup, and maxStarsPerComment cap (10)
  const multiStars = evaluateComment({ service: 'youtube', text: '★★★' }, loaded.config);
  assert.strictEqual(multiStars.matched, true);
  assert.strictEqual(multiStars.count, 3);

  const mixedMarks = evaluateComment({ service: 'niconama', text: '★☆♥♡' }, loaded.config);
  assert.strictEqual(mixedMarks.matched, true);
  assert.strictEqual(mixedMarks.count, 4);

  const emojiHearts = evaluateComment({ service: 'x', text: '❤️❤️❤️' }, loaded.config);
  assert.strictEqual(emojiHearts.matched, true);
  assert.strictEqual(emojiHearts.count, 3);

  const cappedStars = evaluateComment({ service: 'instagram', text: '★'.repeat(15) }, loaded.config);
  assert.strictEqual(cappedStars.matched, true);
  assert.strictEqual(cappedStars.count, 10);

  // countMatches: false should limit to 1 star per comment
  const singleOnlyConfig = JSON.parse(JSON.stringify(loaded.config));
  singleOnlyConfig.triggers.comments.countMatches = false;
  assert.strictEqual(evaluateComment({ service: 'youtube', text: '★★★' }, singleOnlyConfig).count, 1);

  // exactMatchOnly: true should allow symbol-only comments like "★★★" and reject mixed text
  const exactOnlyConfig = JSON.parse(JSON.stringify(loaded.config));
  exactOnlyConfig.triggers.comments.exactMatchOnly = true;
  assert.strictEqual(evaluateComment({ service: 'youtube', text: '★★★' }, exactOnlyConfig).count, 3);
  assert.strictEqual(evaluateComment({ service: 'youtube', text: '★最高！' }, exactOnlyConfig).matched, false);

  // Disable comments in cloned config
  const cmDisabledConfig = JSON.parse(JSON.stringify(loaded.config));
  cmDisabledConfig.triggers.comments.enabled = false;
  assert.strictEqual(evaluateComment(cmList[0], cmDisabledConfig).matched, false);

  // Shape picker should only pick "star" by default
  for (let i = 0; i < 20; i++) {
    const shape = pickShape(loaded.config);
    assert.strictEqual(shape.type, 'star');
  }

  // Rate limiter test
  const limiter = new RateLimiter();
  assert.strictEqual(limiter.tryAcquire({ maxStarsPerSecond: 2, minIntervalMs: 50 }, 1000).allowed, true);
  assert.strictEqual(limiter.tryAcquire({ maxStarsPerSecond: 2, minIntervalMs: 50 }, 1020).allowed, false);
  assert.strictEqual(limiter.tryAcquire({ maxStarsPerSecond: 2, minIntervalMs: 50 }, 1100).allowed, true);
  assert.strictEqual(limiter.tryAcquire({ maxStarsPerSecond: 2, minIntervalMs: 50 }, 1200).allowed, false);
  assert.strictEqual(limiter.tryAcquire({ maxStarsPerSecond: 2, minIntervalMs: 50 }, 2200).allowed, true);
  console.log('PASS: trigger matchers, shape picker, rate limiter');

  console.log('=== 3. Testing plugin lifecycle, HTTP endpoints, SSE & OneComme hooks ===');
  // Run HTTP/SSE test against a temporary copy with an ephemeral port so it succeeds even while OneComme is running
  const testPort = await new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port: freePort } = probe.address();
      probe.close(() => resolve(freePort));
    });
    probe.on('error', reject);
  });

  const tmpPluginDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rss-plugin-test-'));
  fs.cpSync(pluginDir, tmpPluginDir, { recursive: true });
  const tmpConfigPath = path.join(tmpPluginDir, 'config.json');
  const tmpConfigText = fs
    .readFileSync(tmpConfigPath, 'utf8')
    .replace(/"port"\s*:\s*\d+/, `"port": ${testPort}`);
  fs.writeFileSync(tmpConfigPath, tmpConfigText, 'utf8');

  plugin.init({ dir: tmpPluginDir });

  // Give the local HTTP server a brief moment to bind
  await new Promise((resolve) => setTimeout(resolve, 150));

  const port = testPort;

  try {
    assert.strictEqual(plugin.name, 'リアクション流星プラグイン for わんコメ');
    assert.strictEqual(plugin.author, 'ゲレの工房');
    assert.strictEqual(plugin.url, 'https://github.com/gelehrtecrest/reaction-shooting-star-for-oncomment-plugin');

    const statusRes = await httpRequest(port, 'GET', '/api/status');
    assert.strictEqual(statusRes.statusCode, 200);
    const statusJson = JSON.parse(statusRes.body);
    assert.strictEqual(statusJson.plugin.name, 'リアクション流星プラグイン for わんコメ');
    assert.strictEqual(statusJson.plugin.author, 'ゲレの工房');
    assert.strictEqual(statusJson.plugin.url, 'https://github.com/gelehrtecrest/reaction-shooting-star-for-oncomment-plugin');
    assert.strictEqual(statusJson.server.running, true);
    assert.strictEqual(statusJson.config.error, null);

    const overlayRes = await httpRequest(port, 'GET', '/overlay.html');
    assert.strictEqual(overlayRes.statusCode, 200);
    assert(overlayRes.body.includes('star-canvas'));

    const controlRes = await httpRequest(port, 'GET', '/control.html');
    assert.strictEqual(controlRes.statusCode, 200);
    assert(controlRes.body.includes('リアクション流星プラグイン for わんコメ'));

    const bridgeJsRes = await httpRequest(port, 'GET', '/onesdk-bridge.js');
    assert.strictEqual(bridgeJsRes.statusCode, 200);
    assert(bridgeJsRes.body.includes('OneSDKReactionBridge'));

    // Connect an SSE client and verify it receives config + star events from both reactions and comments
    const sseReceived = await new Promise((resolve, reject) => {
      const received = { config: null, stars: [] };
      const req = http.get({ hostname: '127.0.0.1', port, path: '/events' }, (res) => {
        let buffer = '';
        res.on('data', (chunk) => {
          buffer += chunk.toString('utf8');
          const frames = buffer.split('\n\n');
          buffer = frames.pop();
          for (const frame of frames) {
            const eventMatch = /^event:\s*(\S+)/m.exec(frame);
            const dataMatch = /^data:\s*(.+)$/m.exec(frame);
            if (eventMatch && dataMatch) {
              const evtName = eventMatch[1];
              const evtData = JSON.parse(dataMatch[1]);
              if (evtName === 'config') {
                received.config = evtData;
                // Trigger a simulated OneComme reaction event once connected
                plugin.subscribe('reactions', [{ service: 'youtube', key: 'heart', value: 1 }]);
              } else if (evtName === 'star') {
                received.stars.push(evtData);
                if (received.stars.length === 1) {
                  // Next trigger a simulated YouTube comment containing ★★★ (after minIntervalMs)
                  setTimeout(() => {
                    plugin.subscribe('comments', {
                      comments: [{ service: 'youtube', data: { comment: '★★★すてき！', name: 'tester' } }],
                    });
                  }, 120);
                } else if (received.stars.length >= 4) {
                  req.destroy();
                  resolve(received);
                }
              }
            }
          }
        });
      });
      req.on('error', (err) => {
        if (received.stars.length < 4) reject(err);
      });
      setTimeout(() => {
        req.destroy();
        reject(new Error('Timed out waiting for SSE star events'));
      }, 3000);
    });

    assert.ok(sseReceived.config, 'Should receive initial config event via SSE');
    assert.strictEqual(sseReceived.stars.length, 4, 'Should receive 1 reaction star + 3 comment stars via SSE');
    assert.strictEqual(sseReceived.stars[0].shape.type, 'star');
    assert.strictEqual(sseReceived.stars[0].service, 'youtube');
    assert.strictEqual(sseReceived.stars[0].source, 'reaction');
    for (let idx = 1; idx <= 3; idx++) {
      assert.strictEqual(sseReceived.stars[idx].source, 'comment');
      assert.strictEqual(sseReceived.stars[idx].service, 'youtube');
      assert.strictEqual(sseReceived.stars[idx].key, '★');
    }

    // Test OneSDK reaction bridge endpoint & cross-client deduplication
    const bridgeRes1 = await httpRequest(port, 'POST', '/api/onecomme-reactions', {
      clientId: 'overlay-a',
      payload: { effect: true, reactions: [{ key: '♥', value: 1 }] },
    });
    assert.strictEqual(bridgeRes1.statusCode, 200);
    const bridgeJson1 = JSON.parse(bridgeRes1.body);
    assert.strictEqual(bridgeJson1.ok, true);
    assert.strictEqual(bridgeJson1.duplicate, false);
    assert.strictEqual(bridgeJson1.launched, 1);

    // Same reaction forwarded simultaneously from another browser window should be deduplicated
    const bridgeResDup = await httpRequest(port, 'POST', '/api/onecomme-reactions', {
      clientId: 'control-b',
      payload: { effect: true, reactions: [{ key: '♥', value: 1 }] },
    });
    assert.strictEqual(bridgeResDup.statusCode, 200);
    const bridgeJsonDup = JSON.parse(bridgeResDup.body);
    assert.strictEqual(bridgeJsonDup.duplicate, true);
    assert.strictEqual(bridgeJsonDup.launched, 0);

    // Same client rapid-fire tap should NOT be treated as a cross-client duplicate
    const bridgeResRapid = await httpRequest(port, 'POST', '/api/onecomme-reactions', {
      clientId: 'overlay-a',
      payload: { effect: true, reactions: [{ key: '♥', value: 1 }] },
    });
    assert.strictEqual(bridgeResRapid.statusCode, 200);
    const bridgeJsonRapid = JSON.parse(bridgeResRapid.body);
    assert.strictEqual(bridgeJsonRapid.duplicate, false);
    assert.strictEqual(bridgeJsonRapid.launched, 1);

    // Unhandled subscribe event types should be logged for diagnostics
    plugin.subscribe('notification', { sample: 'nico-emotion-debug' });
    const logsRes = await httpRequest(port, 'GET', '/api/logs');
    const logsJson = JSON.parse(logsRes.body);
    assert(
      logsJson.logs.some((entry) => entry.category === 'subscribe' && entry.summary.includes('notification')),
      'Unhandled subscribe event type should be recorded in logs'
    );

    // Test OneComme plugin.request() API
    const reqRes = await plugin.request({
      method: 'POST',
      params: {},
      body: { count: 1, source: 'x-live-plugin', key: 'like', force: true },
    });
    assert.strictEqual(reqRes.code, 200);
    assert.strictEqual(reqRes.response.ok, true);

    // Test reload endpoint
    const reloadRes = await httpRequest(port, 'POST', '/api/reload-config', {});
    assert.strictEqual(reloadRes.statusCode, 200);
    assert.strictEqual(JSON.parse(reloadRes.body).ok, true);

    console.log('PASS: plugin lifecycle, HTTP/SSE, subscribe, request API');
  } finally {
    plugin.destroy();
    fs.rmSync(tmpPluginDir, { recursive: true, force: true });
  }

  console.log('ALL SELF-TESTS PASSED!');
}

function runStandaloneServer() {
  plugin.init({ dir: pluginDir });
  const loaded = loadConfig(pluginDir);
  const { host, port } = loaded.config.server;
  console.log('');
  console.log('Standalone preview mode started.');
  console.log(`  Control UI : http://${host}:${port}/control.html`);
  console.log(`  OBS Overlay: http://${host}:${port}/overlay.html`);
  console.log('Press Ctrl+C to stop.');

  process.on('SIGINT', () => {
    plugin.destroy();
    process.exit(0);
  });
}

if (process.argv.includes('--self-test')) {
  runSelfTest().catch((err) => {
    console.error('SELF-TEST FAILED:', err);
    plugin.destroy();
    process.exit(1);
  });
} else {
  runStandaloneServer();
}
