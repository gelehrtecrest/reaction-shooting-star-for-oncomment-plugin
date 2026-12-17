'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Default configuration used as fallback when config.json is missing or partially specified.
 */
const DEFAULT_CONFIG = {
  server: {
    host: '127.0.0.1',
    port: 18391,
    onecommeHost: 'localhost',
    onecommePort: 11180,
    useOneSdkBridge: true,
  },
  triggers: {
    reactions: {
      enabled: true,
      allowServices: [],
      denyServices: [],
      allowKeys: [],
      denyKeys: [],
      useValueAsCount: true,
      maxStarsPerEvent: 3,
    },
    comments: {
      enabled: true,
      allowServices: [],
      denyServices: [],
      exactMatchOnly: false,
      countMatches: true,
      maxStarsPerComment: 10,
      keywords: ['★', '☆', '⭐', '🌟', '❤', '❤️', '♥', '♡', '💖', '💗'],
    },
    externalApi: {
      enabled: true,
      maxStarsPerRequest: 5,
    },
  },
  limits: {
    maxConcurrentStars: 20,
    maxStarsPerSecond: 10,
    minIntervalMs: 80,
    burstStaggerMs: 120,
  },
  shapes: {
    items: [
      {
        type: 'star',
        enabled: true,
        weight: 100,
        color: '#ffd93d',
        tailColor: '#ff9f1c',
        palette: [
          { color: '#fff59d', accentColor: '#ffb703', strokeColor: '#e07a00', tailColor: '#ffd166' },
          { color: '#ffd6ec', accentColor: '#ff4d94', strokeColor: '#c91866', tailColor: '#ff7ab6' },
          { color: '#c9f7ff', accentColor: '#2ec4ff', strokeColor: '#0077b6', tailColor: '#6ee2ff' },
          { color: '#d8ffe0', accentColor: '#2ee59d', strokeColor: '#0b9b64', tailColor: '#6ff7bd' },
          { color: '#efe0ff', accentColor: '#a855f7', strokeColor: '#6d28d9', tailColor: '#c084fc' },
          { color: '#ffe4cc', accentColor: '#ff7a3d', strokeColor: '#c8460c', tailColor: '#ffa166' },
        ],
      },
      {
        type: 'heart',
        enabled: false,
        weight: 0,
        color: '#ffd6ec',
        tailColor: '#ff6fa5',
        palette: [
          { color: '#ffd6ec', accentColor: '#ff4d8d', strokeColor: '#c9185b', tailColor: '#ff7aa8' },
          { color: '#ffe0e0', accentColor: '#ff4d4d', strokeColor: '#c41c1c', tailColor: '#ff8080' },
          { color: '#f3dbff', accentColor: '#c76bff', strokeColor: '#8629cc', tailColor: '#d994ff' },
        ],
      },
      {
        type: 'snow',
        enabled: false,
        weight: 0,
        color: '#e8f8ff',
        tailColor: '#9ad8ff',
        palette: [
          { color: '#ffffff', accentColor: '#8be4ff', strokeColor: '#2b95d6', tailColor: '#9ad8ff' },
          { color: '#f3f0ff', accentColor: '#b8c0ff', strokeColor: '#5b6ee1', tailColor: '#c4ccff' },
        ],
      },
    ],
  },
  animation: {
    angleDeg: 155,
    angleJitterDeg: 5,
    speedPxPerSec: { min: 260, max: 380 },
    lengthPx: { min: 180, max: 280 },
    sizePx: { min: 30, max: 44 },
    durationMs: { min: 2700, max: 3400 },
    spawnArea: {
      xMinRatio: 0.45,
      xMaxRatio: 0.96,
      yMinRatio: 0.06,
      yMaxRatio: 0.40,
    },
    tailWidthPx: 4,
    glowBlur: 14,
    opacity: 0.95,
  },
  debug: {
    logEvents: true,
    logUnmatchedComments: false,
    maxLogEntries: 100,
  },
};

/**
 * Strip single-line (//), block (/* ... *\/) comments and trailing commas from JSONC text
 * while preserving string literals safely.
 * @param {string} raw
 * @returns {string}
 */
function stripJsonComments(raw) {
  let out = '';
  let inString = false;
  let inSingleLineComment = false;
  let inMultiLineComment = false;
  let escaped = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = i + 1 < raw.length ? raw[i + 1] : '';

    if (inSingleLineComment) {
      if (ch === '\n' || ch === '\r') {
        inSingleLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inMultiLineComment) {
      if (ch === '*' && next === '/') {
        inMultiLineComment = false;
        i++;
      } else if (ch === '\n' || ch === '\r') {
        out += ch;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inSingleLineComment = true;
      i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      inMultiLineComment = true;
      i++;
      continue;
    }

    out += ch;
  }

  // Remove trailing commas outside string literals
  return stripTrailingCommas(out);
}

/**
 * Remove trailing commas before } or ] outside string literals.
 * @param {string} jsonText
 * @returns {string}
 */
function stripTrailingCommas(jsonText) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) {
        j++;
      }
      if (j < jsonText.length && (jsonText[j] === '}' || jsonText[j] === ']')) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Parse a JSONC string into a JavaScript value.
 * @param {string} text
 * @returns {any}
 */
function parseJsonc(text) {
  const cleanText = text.replace(/^\uFEFF/, '');
  return JSON.parse(stripJsonComments(cleanText));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Deep merge user config onto defaults (arrays are replaced rather than concatenated).
 * @param {object} base
 * @param {object} override
 * @returns {object}
 */
function deepMerge(base, override) {
  const result = {};
  for (const key of Object.keys(base)) {
    const baseVal = base[key];
    if (isPlainObject(baseVal)) {
      result[key] = deepMerge(baseVal, {});
    } else if (Array.isArray(baseVal)) {
      result[key] = baseVal.map((item) => (isPlainObject(item) ? deepMerge(item, {}) : item));
    } else {
      result[key] = baseVal;
    }
  }

  if (!isPlainObject(override)) {
    return result;
  }

  for (const key of Object.keys(override)) {
    const overrideVal = override[key];
    const baseVal = result[key];
    if (isPlainObject(baseVal) && isPlainObject(overrideVal)) {
      result[key] = deepMerge(baseVal, overrideVal);
    } else if (Array.isArray(overrideVal)) {
      result[key] = overrideVal.map((item) => (isPlainObject(item) ? deepMerge(item, {}) : item));
    } else if (overrideVal !== undefined) {
      result[key] = overrideVal;
    }
  }

  return result;
}

function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  let clamped = n;
  if (typeof min === 'number') clamped = Math.max(min, clamped);
  if (typeof max === 'number') clamped = Math.min(max, clamped);
  return clamped;
}

function normalizeMinMax(range, fallbackRange, minLimit, maxLimit) {
  const minVal = clampNumber(range && range.min, fallbackRange.min, minLimit, maxLimit);
  const maxVal = clampNumber(range && range.max, fallbackRange.max, minLimit, maxLimit);
  return {
    min: Math.min(minVal, maxVal),
    max: Math.max(minVal, maxVal),
  };
}

function normalizeStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((v) => String(v).trim())
    .filter((v) => v.length > 0);
}

/**
 * Sanitize and normalize merged config so runtime code can rely on safe values.
 * @param {object} rawConfig
 * @returns {object}
 */
function normalizeConfig(rawConfig) {
  const merged = deepMerge(DEFAULT_CONFIG, rawConfig);

  merged.server.host = typeof merged.server.host === 'string' && merged.server.host.trim()
    ? merged.server.host.trim()
    : DEFAULT_CONFIG.server.host;
  merged.server.port = Math.round(clampNumber(merged.server.port, DEFAULT_CONFIG.server.port, 1024, 65535));
  merged.server.onecommeHost =
    typeof merged.server.onecommeHost === 'string' && merged.server.onecommeHost.trim()
      ? merged.server.onecommeHost.trim()
      : DEFAULT_CONFIG.server.onecommeHost;
  merged.server.onecommePort = Math.round(
    clampNumber(merged.server.onecommePort, DEFAULT_CONFIG.server.onecommePort, 1024, 65535)
  );
  merged.server.useOneSdkBridge =
    merged.server.useOneSdkBridge !== undefined ? Boolean(merged.server.useOneSdkBridge) : true;

  const rx = merged.triggers.reactions;
  rx.enabled = Boolean(rx.enabled);
  rx.allowServices = normalizeStringArray(rx.allowServices);
  rx.denyServices = normalizeStringArray(rx.denyServices);
  rx.allowKeys = normalizeStringArray(rx.allowKeys);
  rx.denyKeys = normalizeStringArray(rx.denyKeys);
  rx.useValueAsCount = Boolean(rx.useValueAsCount);
  rx.maxStarsPerEvent = Math.round(clampNumber(rx.maxStarsPerEvent, 3, 1, 50));

  const cm = merged.triggers.comments;
  cm.enabled = Boolean(cm.enabled);
  cm.allowServices = normalizeStringArray(cm.allowServices);
  cm.denyServices = normalizeStringArray(cm.denyServices);
  cm.exactMatchOnly = Boolean(cm.exactMatchOnly);
  cm.countMatches = cm.countMatches !== undefined ? Boolean(cm.countMatches) : true;
  cm.maxStarsPerComment = Math.round(clampNumber(cm.maxStarsPerComment, 10, 1, 50));
  cm.keywords = normalizeStringArray(cm.keywords);

  const ext = merged.triggers.externalApi;
  ext.enabled = Boolean(ext.enabled);
  ext.maxStarsPerRequest = Math.round(clampNumber(ext.maxStarsPerRequest, 5, 1, 50));

  const lim = merged.limits;
  lim.maxConcurrentStars = Math.round(clampNumber(lim.maxConcurrentStars, 20, 1, 200));
  lim.maxStarsPerSecond = Math.round(clampNumber(lim.maxStarsPerSecond, 10, 0, 100));
  lim.minIntervalMs = Math.round(clampNumber(lim.minIntervalMs, 80, 0, 10000));
  lim.burstStaggerMs = Math.round(clampNumber(lim.burstStaggerMs, 120, 0, 2000));

  if (!Array.isArray(merged.shapes.items) || merged.shapes.items.length === 0) {
    merged.shapes.items = deepMerge(DEFAULT_CONFIG.shapes, {}).items;
  } else {
    merged.shapes.items = merged.shapes.items
      .filter((item) => isPlainObject(item) && typeof item.type === 'string' && item.type.trim())
      .map((item) => {
        const baseColor = typeof item.color === 'string' && item.color.trim() ? item.color.trim() : '#ffd93d';
        const baseTail = typeof item.tailColor === 'string' && item.tailColor.trim() ? item.tailColor.trim() : '#ff9f1c';
        const palette = Array.isArray(item.palette)
          ? item.palette
              .filter((p) => isPlainObject(p))
              .map((p) => ({
                color: typeof p.color === 'string' && p.color.trim() ? p.color.trim() : baseColor,
                accentColor:
                  typeof p.accentColor === 'string' && p.accentColor.trim()
                    ? p.accentColor.trim()
                    : (typeof p.color === 'string' && p.color.trim() ? p.color.trim() : baseColor),
                strokeColor:
                  typeof p.strokeColor === 'string' && p.strokeColor.trim() ? p.strokeColor.trim() : '',
                tailColor: typeof p.tailColor === 'string' && p.tailColor.trim() ? p.tailColor.trim() : baseTail,
              }))
          : [];
        return {
          type: item.type.trim().toLowerCase(),
          enabled: Boolean(item.enabled),
          weight: clampNumber(item.weight, 0, 0, 10000),
          color: baseColor,
          tailColor: baseTail,
          palette,
        };
      });
  }

  const anim = merged.animation;
  anim.angleDeg = clampNumber(anim.angleDeg, 155, -360, 360);
  anim.angleJitterDeg = clampNumber(anim.angleJitterDeg, 5, 0, 90);
  anim.speedPxPerSec = normalizeMinMax(anim.speedPxPerSec, DEFAULT_CONFIG.animation.speedPxPerSec, 50, 5000);
  anim.lengthPx = normalizeMinMax(anim.lengthPx, DEFAULT_CONFIG.animation.lengthPx, 10, 1500);
  anim.sizePx = normalizeMinMax(anim.sizePx, DEFAULT_CONFIG.animation.sizePx, 4, 200);
  anim.durationMs = normalizeMinMax(anim.durationMs, DEFAULT_CONFIG.animation.durationMs, 100, 10000);

  const area = anim.spawnArea || {};
  const xMin = clampNumber(area.xMinRatio, 0.45, 0, 1);
  const xMax = clampNumber(area.xMaxRatio, 0.96, 0, 1);
  const yMin = clampNumber(area.yMinRatio, 0.06, 0, 1);
  const yMax = clampNumber(area.yMaxRatio, 0.40, 0, 1);
  anim.spawnArea = {
    xMinRatio: Math.min(xMin, xMax),
    xMaxRatio: Math.max(xMin, xMax),
    yMinRatio: Math.min(yMin, yMax),
    yMaxRatio: Math.max(yMin, yMax),
  };

  anim.tailWidthPx = clampNumber(anim.tailWidthPx, 4, 0.5, 20);
  anim.glowBlur = clampNumber(anim.glowBlur, 14, 0, 60);
  anim.opacity = clampNumber(anim.opacity, 0.95, 0.05, 1);

  merged.debug.logEvents = Boolean(merged.debug.logEvents);
  merged.debug.logUnmatchedComments = Boolean(merged.debug.logUnmatchedComments);
  merged.debug.maxLogEntries = Math.round(clampNumber(merged.debug.maxLogEntries, 100, 10, 1000));

  return merged;
}

/**
 * Load config.json from the given plugin directory.
 * Falls back to defaults on read/parse error while reporting the error clearly.
 * @param {string} baseDir
 * @returns {{ config: object, configPath: string, loadedFromFile: boolean, error: string | null }}
 */
function loadConfig(baseDir) {
  const configPath = path.join(baseDir, 'config.json');

  if (!fs.existsSync(configPath)) {
    return {
      config: normalizeConfig({}),
      configPath,
      loadedFromFile: false,
      error: `config.json not found at ${configPath}; using defaults`,
    };
  }

  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = parseJsonc(raw);
    return {
      config: normalizeConfig(parsed),
      configPath,
      loadedFromFile: true,
      error: null,
    };
  } catch (err) {
    return {
      config: normalizeConfig({}),
      configPath,
      loadedFromFile: false,
      error: `Failed to parse config.json (${err.message}); using defaults`,
    };
  }
}

module.exports = {
  DEFAULT_CONFIG,
  stripJsonComments,
  parseJsonc,
  normalizeConfig,
  loadConfig,
};
