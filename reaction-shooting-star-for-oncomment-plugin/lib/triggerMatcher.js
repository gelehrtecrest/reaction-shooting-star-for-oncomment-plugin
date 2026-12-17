'use strict';

const FALLBACK_SHAPE = {
  type: 'star',
  enabled: true,
  weight: 100,
  color: '#fff59d',
  accentColor: '#ffb703',
  strokeColor: '#e07a00',
  tailColor: '#ffd166',
};

function resolveShapeColors(item) {
  if (Array.isArray(item.palette) && item.palette.length > 0) {
    const picked = item.palette[Math.floor(Math.random() * item.palette.length)];
    return {
      type: item.type,
      color: picked.color || item.color || FALLBACK_SHAPE.color,
      accentColor: picked.accentColor || picked.color || item.color || FALLBACK_SHAPE.accentColor,
      strokeColor: picked.strokeColor || '',
      tailColor: picked.tailColor || item.tailColor || FALLBACK_SHAPE.tailColor,
    };
  }
  return {
    type: item.type,
    color: item.color || FALLBACK_SHAPE.color,
    accentColor: item.accentColor || item.color || FALLBACK_SHAPE.accentColor,
    strokeColor: item.strokeColor || '',
    tailColor: item.tailColor || FALLBACK_SHAPE.tailColor,
  };
}

function toLowerTrim(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().toLowerCase();
}

function matchesList(value, allowList, denyList) {
  const norm = toLowerTrim(value);

  if (Array.isArray(denyList) && denyList.length > 0) {
    const denied = denyList.some((entry) => toLowerTrim(entry) === norm && norm !== '');
    if (denied) return false;
  }

  if (Array.isArray(allowList) && allowList.length > 0) {
    if (!norm) return false;
    return allowList.some((entry) => toLowerTrim(entry) === norm);
  }

  return true;
}

/**
 * Normalize various OneComme "reactions" payload shapes into a flat list of reaction objects.
 * @param {any} payload
 * @returns {Array<{ service: string, key: string, value: number, raw: any }>}
 */
function extractReactions(payload) {
  let items = [];
  let parentService = '';

  if (Array.isArray(payload)) {
    items = payload;
  } else if (typeof payload === 'string' && payload.trim()) {
    items = [{ key: payload.trim(), value: 1 }];
  } else if (payload && typeof payload === 'object') {
    parentService = String(
      payload.service ||
        (payload.data && typeof payload.data === 'object' ? payload.data.service : '') ||
        payload.platform ||
        payload.source ||
        ''
    ).trim();

    if (Array.isArray(payload.reactions)) {
      items = payload.reactions;
    } else if (Array.isArray(payload.data)) {
      items = payload.data;
    } else if (payload.data && typeof payload.data === 'object' && Array.isArray(payload.data.reactions)) {
      items = payload.data.reactions;
    } else if (
      payload.key !== undefined ||
      payload.value !== undefined ||
      payload.emoji !== undefined ||
      payload.type !== undefined ||
      payload.id !== undefined ||
      payload.name !== undefined ||
      payload.image !== undefined ||
      payload.url !== undefined
    ) {
      items = [payload];
    }
  }

  return items
    .filter((item) => (item && typeof item === 'object') || (typeof item === 'string' && item.trim()))
    .map((item) => {
      if (typeof item === 'string') {
        return {
          service: parentService,
          key: item.trim(),
          value: 1,
          raw: item,
        };
      }

      const data = item.data && typeof item.data === 'object' ? item.data : {};
      const service = String(
        item.service ||
          data.service ||
          item.platform ||
          item.source ||
          parentService ||
          ''
      ).trim();

      const key = String(
        item.key ||
          data.key ||
          item.emoji ||
          data.emoji ||
          item.name ||
          data.name ||
          item.label ||
          item.alt ||
          item.id ||
          data.id ||
          item.image ||
          item.url ||
          ''
      ).trim();

      const rawValue =
        item.value !== undefined
          ? item.value
          : data.value !== undefined
            ? data.value
            : item.count !== undefined
              ? item.count
              : 1;

      const numericValue = Number(rawValue);
      const value = Number.isFinite(numericValue) && numericValue > 0 ? Math.round(numericValue) : 1;

      return {
        service,
        key,
        value,
        raw: item,
      };
    });
}

function decodeBasicHtmlEntities(text) {
  return String(text)
    .replace(/&hearts;/gi, '♥')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    });
}

/**
 * Normalize various OneComme "comments" payload shapes into a flat list of comment objects.
 * @param {any} payload
 * @returns {Array<{ service: string, text: string, name: string, raw: any }>}
 */
function extractComments(payload) {
  let items = [];

  if (Array.isArray(payload)) {
    items = payload;
  } else if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.comments)) {
      items = payload.comments;
    } else if (Array.isArray(payload.data)) {
      items = payload.data;
    } else if (payload.data && typeof payload.data === 'object' && Array.isArray(payload.data.comments)) {
      items = payload.data.comments;
    } else if (payload.comment !== undefined || payload.text !== undefined || payload.data) {
      items = [payload];
    }
  }

  return items
    .filter((item) => item && typeof item === 'object')
    .map((item) => {
      const data = item.data && typeof item.data === 'object' ? item.data : {};
      const service = String(item.service || data.service || '').trim();
      const rawText =
        data.comment !== undefined
          ? data.comment
          : item.comment !== undefined
            ? item.comment
            : item.text !== undefined
              ? item.text
              : '';
      // Preserve alt text from <img> emoji tags (e.g. YouTube/OneComme emoji images) before stripping HTML tags
      const rawTextStr = String(rawText);
      const text = decodeBasicHtmlEntities(
        rawTextStr
          .replace(/<img\b[^>]*\balt=(["'])(.*?)\1[^>]*>/gi, '$2')
          .replace(/<[^>]*>/g, '')
      ).trim();
      const name = String(data.name || item.name || '').trim();

      return {
        service,
        text,
        rawText: rawTextStr,
        name,
        raw: item,
      };
    });
}

/**
 * Determine how many shooting stars should be launched for a single reaction item.
 * @param {{ service: string, key: string, value: number }} item
 * @param {object} config
 * @returns {{ matched: boolean, count: number, reason?: string }}
 */
function evaluateReaction(item, config) {
  const rx = config.triggers.reactions;
  if (!rx.enabled) {
    return { matched: false, count: 0, reason: 'reactions trigger disabled' };
  }

  if (!matchesList(item.service, rx.allowServices, rx.denyServices)) {
    return { matched: false, count: 0, reason: `service filtered (${item.service || 'unknown'})` };
  }

  if (!matchesList(item.key, rx.allowKeys, rx.denyKeys)) {
    return { matched: false, count: 0, reason: `key filtered (${item.key || 'unknown'})` };
  }

  const desired = rx.useValueAsCount ? Math.max(1, item.value || 1) : 1;
  const count = Math.min(desired, rx.maxStarsPerEvent);
  return { matched: true, count };
}

/**
 * Determine if a chat comment matches configured keyword rules.
 * @param {{ service: string, text: string }} comment
 * @param {object} config
 * @returns {{ matched: boolean, count: number, matchedKeyword?: string, reason?: string }}
 */
function evaluateComment(comment, config) {
  const cm = config.triggers.comments;
  if (!cm.enabled) {
    return { matched: false, count: 0, reason: 'comments trigger disabled' };
  }

  if (!matchesList(comment.service, cm.allowServices, cm.denyServices)) {
    return { matched: false, count: 0, reason: `service filtered (${comment.service || 'unknown'})` };
  }

  const text = (comment.text || '').trim();
  if (!text || !Array.isArray(cm.keywords) || cm.keywords.length === 0) {
    return { matched: false, count: 0, reason: 'empty text or keywords' };
  }

  // Sort keywords by descending length (greedy longest-match) to avoid double-counting e.g. "❤️" and "❤"
  const sortedKeywords = Array.from(new Set(cm.keywords.filter((kw) => Boolean(kw)))).sort(
    (a, b) => b.length - a.length
  );

  const matchedKeywords = [];
  let hasUnmatchedChars = false;
  let i = 0;

  while (i < text.length) {
    let matchedKw = null;
    for (const kw of sortedKeywords) {
      if (text.startsWith(kw, i)) {
        matchedKw = kw;
        break;
      }
    }

    if (matchedKw) {
      matchedKeywords.push(matchedKw);
      i += matchedKw.length;
    } else {
      if (!/\s/.test(text[i])) {
        hasUnmatchedChars = true;
      }
      i += 1;
    }
  }

  if (matchedKeywords.length === 0) {
    return { matched: false, count: 0, reason: 'no keyword match' };
  }

  if (cm.exactMatchOnly && hasUnmatchedChars) {
    return { matched: false, count: 0, reason: 'not exact match' };
  }

  const maxPerComment = Math.max(1, Number(cm.maxStarsPerComment) || 10);
  const count = cm.countMatches ? Math.min(matchedKeywords.length, maxPerComment) : 1;
  const uniqueSummary = Array.from(new Set(matchedKeywords)).join(', ');

  return { matched: true, count, matchedKeyword: uniqueSummary };
}

/**
 * Pick a shape entry from config.shapes.items using weighted random selection.
 * If preferredType is provided and exists in config.shapes.items, use it.
 * @param {object} config
 * @param {string} [preferredType]
 * @returns {{ type: string, color: string, tailColor: string }}
 */
function pickShape(config, preferredType) {
  const items = (config.shapes && Array.isArray(config.shapes.items)) ? config.shapes.items : [];

  if (preferredType) {
    const target = toLowerTrim(preferredType);
    const exact = items.find((item) => toLowerTrim(item.type) === target);
    if (exact) {
      return resolveShapeColors(exact);
    }
    return {
      type: target,
      color: FALLBACK_SHAPE.color,
      accentColor: FALLBACK_SHAPE.accentColor,
      strokeColor: FALLBACK_SHAPE.strokeColor,
      tailColor: FALLBACK_SHAPE.tailColor,
    };
  }

  const active = items.filter((item) => item.enabled && Number(item.weight) > 0);
  if (active.length === 0) {
    return resolveShapeColors(FALLBACK_SHAPE);
  }

  const totalWeight = active.reduce((sum, item) => sum + Number(item.weight), 0);
  let roll = Math.random() * totalWeight;
  for (const item of active) {
    roll -= Number(item.weight);
    if (roll <= 0) {
      return resolveShapeColors(item);
    }
  }

  const last = active[active.length - 1];
  return resolveShapeColors(last);
}

/**
 * Sliding-window + minimum-interval rate limiter for shooting star launches.
 */
class RateLimiter {
  constructor() {
    this.timestamps = [];
    this.lastLaunchAt = 0;
  }

  /**
   * Check whether a launch is permitted at `now` and record it if allowed.
   * @param {{ maxStarsPerSecond: number, minIntervalMs: number }} limits
   * @param {number} [now]
   * @returns {{ allowed: boolean, reason?: string }}
   */
  tryAcquire(limits, now = Date.now()) {
    const minInterval = Number(limits.minIntervalMs) || 0;
    if (minInterval > 0 && this.lastLaunchAt > 0 && now - this.lastLaunchAt < minInterval) {
      return { allowed: false, reason: 'minIntervalMs' };
    }

    const maxPerSec = Number(limits.maxStarsPerSecond) || 0;
    if (maxPerSec > 0) {
      const cutoff = now - 1000;
      this.timestamps = this.timestamps.filter((ts) => ts > cutoff);
      if (this.timestamps.length >= maxPerSec) {
        return { allowed: false, reason: 'maxStarsPerSecond' };
      }
    }

    this.lastLaunchAt = now;
    this.timestamps.push(now);
    return { allowed: true };
  }

  reset() {
    this.timestamps = [];
    this.lastLaunchAt = 0;
  }
}

module.exports = {
  extractReactions,
  extractComments,
  evaluateReaction,
  evaluateComment,
  pickShape,
  RateLimiter,
};
