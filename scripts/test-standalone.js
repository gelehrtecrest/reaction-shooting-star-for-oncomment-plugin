'use strict';

/**
 * Standalone runner & self-test script for Reaction Shooting Star plugin.
 *
 * Usage:
 *   node scripts/test-standalone.js              # Run local server standalone to preview in browser/OBS
 *   node scripts/test-standalone.js --self-test  # Run automated unit & HTTP/SSE integration tests and exit
 */

const assert = require('assert');
const http = require('http');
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
  assert.strictEqual(loaded.config.triggers.comments.enabled, false);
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

  const cmList = extractComments({ comments: [{ service: 'x', data: { comment: '❤ありがとう', name: 'tester' } }] });
  assert.strictEqual(cmList.length, 1);
  // Comments disabled by default
  assert.strictEqual(evaluateComment(cmList[0], loaded.config).matched, false);
  // Enable comments in cloned config
  const cmEnabledConfig = JSON.parse(JSON.stringify(loaded.config));
  cmEnabledConfig.triggers.comments.enabled = true;
  assert.strictEqual(evaluateComment(cmList[0], cmEnabledConfig).matched, true);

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
  plugin.init({ dir: pluginDir });

  // Give the local HTTP server a brief moment to bind
  await new Promise((resolve) => setTimeout(resolve, 150));

  const port = loaded.config.server.port;

  try {
    const statusRes = await httpRequest(port, 'GET', '/api/status');
    assert.strictEqual(statusRes.statusCode, 200);
    const statusJson = JSON.parse(statusRes.body);
    assert.strictEqual(statusJson.server.running, true);
    assert.strictEqual(statusJson.config.error, null);

    const overlayRes = await httpRequest(port, 'GET', '/overlay.html');
    assert.strictEqual(overlayRes.statusCode, 200);
    assert(overlayRes.body.includes('star-canvas'));

    const controlRes = await httpRequest(port, 'GET', '/control.html');
    assert.strictEqual(controlRes.statusCode, 200);
    assert(controlRes.body.includes('Reaction Shooting Star'));

    // Connect an SSE client and verify it receives config + star event from subscribe('reactions', ...)
    const sseReceived = await new Promise((resolve, reject) => {
      const received = { config: null, star: null };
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
                received.star = evtData;
                req.destroy();
                resolve(received);
              }
            }
          }
        });
      });
      req.on('error', (err) => {
        if (!received.star) reject(err);
      });
      setTimeout(() => {
        req.destroy();
        reject(new Error('Timed out waiting for SSE star event'));
      }, 3000);
    });

    assert.ok(sseReceived.config, 'Should receive initial config event via SSE');
    assert.ok(sseReceived.star, 'Should receive star event via SSE');
    assert.strictEqual(sseReceived.star.shape.type, 'star');
    assert.strictEqual(sseReceived.star.service, 'youtube');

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
