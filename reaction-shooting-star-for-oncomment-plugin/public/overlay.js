(function () {
  'use strict';

  const canvas = document.getElementById('star-canvas');
  const ctx = canvas.getContext('2d');

  let viewWidth = window.innerWidth;
  let viewHeight = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  let overlayConfig = {
    limits: {
      maxConcurrentStars: 20,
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
  };

  /**
   * Build a rounded emoji-style 5-point star path centered at (0, 0).
   */
  function buildRoundedStarPath(context, outerR, innerR) {
    const spikes = 5;
    const total = spikes * 2;
    const pts = [];
    for (let i = 0; i < total; i++) {
      const radius = i % 2 === 0 ? outerR : innerR;
      const angle = (i * Math.PI) / spikes - Math.PI / 2;
      pts.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }

    context.beginPath();
    for (let i = 0; i < total; i++) {
      const prev = pts[(i - 1 + total) % total];
      const curr = pts[i];
      const next = pts[(i + 1) % total];

      // Round outer tips slightly more than inner corners for a plump emoji look
      const roundRatio = i % 2 === 0 ? 0.24 : 0.18;
      const p1x = curr.x + (prev.x - curr.x) * roundRatio;
      const p1y = curr.y + (prev.y - curr.y) * roundRatio;
      const p2x = curr.x + (next.x - curr.x) * roundRatio;
      const p2y = curr.y + (next.y - curr.y) * roundRatio;

      if (i === 0) {
        context.moveTo(p1x, p1y);
      } else {
        context.lineTo(p1x, p1y);
      }
      context.quadraticCurveTo(curr.x, curr.y, p2x, p2y);
    }
    context.closePath();
  }

  /**
   * Shape renderers centered at (0, 0) with radius `r`.
   * New shapes can be added here and activated in config.json -> shapes.items.
   */
  const SHAPE_RENDERERS = {
    star(context, r, style) {
      const innerR = r * 0.5;
      buildRoundedStarPath(context, r, innerR);

      // Vibrant emoji-style radial gradient (bright highlight -> vivid outer color)
      const grad = context.createRadialGradient(-r * 0.22, -r * 0.26, r * 0.08, 0, 0, r * 1.05);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.28, style.color);
      grad.addColorStop(1, style.accentColor);
      context.fillStyle = grad;
      context.fill();

      // Crisp colorful outline so the star pops on both dark and bright streams
      if (style.strokeColor) {
        context.save();
        context.shadowBlur = 0;
        context.strokeStyle = style.strokeColor;
        context.lineWidth = Math.max(1.8, r * 0.12);
        context.lineJoin = 'round';
        context.stroke();
        context.restore();
      }

      // Soft glossy specular dot for plump emoji polish
      context.save();
      context.shadowBlur = 0;
      context.fillStyle = 'rgba(255, 255, 255, 0.55)';
      context.beginPath();
      context.ellipse(-r * 0.16, -r * 0.22, r * 0.2, r * 0.12, -0.5, 0, Math.PI * 2);
      context.fill();
      context.restore();
    },

    heart(context, r, style) {
      context.beginPath();
      const topCurveHeight = r * 0.35;
      context.moveTo(0, r * 0.95);
      context.bezierCurveTo(-r * 1.15, r * 0.25, -r * 1.05, -r * 0.85, 0, -topCurveHeight);
      context.bezierCurveTo(r * 1.05, -r * 0.85, r * 1.15, r * 0.25, 0, r * 0.95);
      context.closePath();

      const grad = context.createRadialGradient(-r * 0.25, -r * 0.3, r * 0.08, 0, 0, r * 1.1);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.25, style.color);
      grad.addColorStop(1, style.accentColor);
      context.fillStyle = grad;
      context.fill();

      if (style.strokeColor) {
        context.save();
        context.shadowBlur = 0;
        context.strokeStyle = style.strokeColor;
        context.lineWidth = Math.max(1.8, r * 0.12);
        context.lineJoin = 'round';
        context.stroke();
        context.restore();
      }
    },

    snow(context, r, style) {
      context.save();
      context.lineCap = 'round';
      if (style.strokeColor) {
        context.save();
        context.shadowBlur = 0;
        context.lineWidth = Math.max(3.2, r * 0.22);
        context.strokeStyle = style.strokeColor;
        for (let i = 0; i < 6; i++) {
          const angle = (i * Math.PI) / 3;
          context.save();
          context.rotate(angle);
          context.beginPath();
          context.moveTo(0, 0);
          context.lineTo(0, -r);
          context.moveTo(0, -r * 0.58);
          context.lineTo(-r * 0.26, -r * 0.8);
          context.moveTo(0, -r * 0.58);
          context.lineTo(r * 0.26, -r * 0.8);
          context.stroke();
          context.restore();
        }
        context.restore();
      }

      context.lineWidth = Math.max(1.8, r * 0.13);
      context.strokeStyle = style.color;
      for (let i = 0; i < 6; i++) {
        const angle = (i * Math.PI) / 3;
        context.save();
        context.rotate(angle);
        context.beginPath();
        context.moveTo(0, 0);
        context.lineTo(0, -r);
        context.moveTo(0, -r * 0.58);
        context.lineTo(-r * 0.26, -r * 0.8);
        context.moveTo(0, -r * 0.58);
        context.lineTo(r * 0.26, -r * 0.8);
        context.stroke();
        context.restore();
      }
      context.restore();
    },
  };

  const activeStars = [];
  let rafId = null;
  let lastFrameTime = 0;

  function resizeCanvas() {
    viewWidth = window.innerWidth;
    viewHeight = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.floor(viewWidth * dpr));
    canvas.height = Math.max(1, Math.floor(viewHeight * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function randomRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function hexToRgba(color, alpha) {
    if (typeof color !== 'string') {
      return `rgba(255, 240, 170, ${alpha})`;
    }
    const trimmed = color.trim();
    const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
    if (!hexMatch) {
      return trimmed;
    }
    let hex = hexMatch[1];
    if (hex.length === 3) {
      hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function spawnStar(starEvent) {
    const maxConcurrent =
      (overlayConfig.limits && overlayConfig.limits.maxConcurrentStars) || 20;
    if (activeStars.length >= maxConcurrent) {
      return;
    }

    const anim = overlayConfig.animation;
    const area = anim.spawnArea || {
      xMinRatio: 0.45,
      xMaxRatio: 0.96,
      yMinRatio: 0.06,
      yMaxRatio: 0.40,
    };

    const angleDeg =
      anim.angleDeg + randomRange(-anim.angleJitterDeg, anim.angleJitterDeg);
    const angleRad = (angleDeg * Math.PI) / 180;

    const speed = randomRange(anim.speedPxPerSec.min, anim.speedPxPerSec.max);
    const tailLength = randomRange(anim.lengthPx.min, anim.lengthPx.max);
    const size = randomRange(anim.sizePx.min, anim.sizePx.max);
    const durationMs = randomRange(anim.durationMs.min, anim.durationMs.max);

    const startX = randomRange(viewWidth * area.xMinRatio, viewWidth * area.xMaxRatio);
    const startY = randomRange(viewHeight * area.yMinRatio, viewHeight * area.yMaxRatio);

    const shape = (starEvent && starEvent.shape) || {
      type: 'star',
      color: '#fff59d',
      accentColor: '#ffb703',
      strokeColor: '#e07a00',
      tailColor: '#ffd166',
    };

    activeStars.push({
      x: startX,
      y: startY,
      vx: Math.cos(angleRad) * speed,
      vy: Math.sin(angleRad) * speed,
      dirX: Math.cos(angleRad),
      dirY: Math.sin(angleRad),
      tailLength,
      size,
      durationMs,
      elapsedMs: 0,
      rotation: randomRange(0, Math.PI * 2),
      rotationSpeed: randomRange(-0.8, 0.8),
      shapeType: shape.type || 'star',
      color: shape.color || '#fff59d',
      accentColor: shape.accentColor || shape.color || '#ffb703',
      strokeColor: shape.strokeColor || '',
      tailColor: shape.tailColor || '#ffd166',
      tailWidth: anim.tailWidthPx || 4,
      glowBlur: anim.glowBlur !== undefined ? anim.glowBlur : 14,
      peakOpacity: anim.opacity !== undefined ? anim.opacity : 0.95,
    });

    ensureLoopRunning();
  }

  function computeAlpha(progress, peakOpacity) {
    // Smooth fade-in (0 -> 0.16), steady glide, smooth fade-out (0.62 -> 1.0)
    if (progress < 0.16) {
      return (progress / 0.16) * peakOpacity;
    }
    if (progress > 0.62) {
      const t = (progress - 0.62) / 0.38;
      return Math.max(0, (1 - t * t) * peakOpacity);
    }
    return peakOpacity;
  }

  function drawStar(star, progress) {
    const alpha = computeAlpha(progress, star.peakOpacity);
    if (alpha <= 0.005) return;

    // Grow tail cleanly from 0 at spawn so it enters smoothly
    const tailScale = Math.min(1, progress / 0.18);
    const currentTailLen = star.tailLength * tailScale;
    const tailEndX = star.x - star.dirX * currentTailLen;
    const tailEndY = star.y - star.dirY * currentTailLen;

    ctx.save();

    // 1. Draw slender tapered luminous tail
    const gradient = ctx.createLinearGradient(star.x, star.y, tailEndX, tailEndY);
    gradient.addColorStop(0, hexToRgba(star.color, alpha));
    gradient.addColorStop(0.35, hexToRgba(star.tailColor, alpha * 0.65));
    gradient.addColorStop(1, hexToRgba(star.tailColor, 0));

    ctx.strokeStyle = gradient;
    ctx.lineWidth = star.tailWidth;
    ctx.lineCap = 'round';
    if (star.glowBlur > 0) {
      ctx.shadowColor = hexToRgba(star.tailColor, alpha * 0.9);
      ctx.shadowBlur = star.glowBlur;
    }

    ctx.beginPath();
    ctx.moveTo(star.x, star.y);
    ctx.lineTo(tailEndX, tailEndY);
    ctx.stroke();

    // 2. Draw head shape (emoji-style star / heart / snow)
    ctx.translate(star.x, star.y);
    ctx.rotate(star.rotation);
    ctx.globalAlpha = alpha;
    if (star.glowBlur > 0) {
      ctx.shadowColor = star.accentColor;
      ctx.shadowBlur = star.glowBlur * 1.1;
    }

    const renderer = SHAPE_RENDERERS[star.shapeType] || SHAPE_RENDERERS.star;
    renderer(ctx, star.size * 0.5, {
      color: star.color,
      accentColor: star.accentColor,
      strokeColor: star.strokeColor,
    });

    ctx.restore();
  }

  function frame(now) {
    const dtMs = lastFrameTime ? Math.min(50, now - lastFrameTime) : 16.67;
    lastFrameTime = now;
    const dtSec = dtMs / 1000;

    ctx.clearRect(0, 0, viewWidth, viewHeight);

    for (let i = activeStars.length - 1; i >= 0; i--) {
      const star = activeStars[i];
      star.elapsedMs += dtMs;
      star.x += star.vx * dtSec;
      star.y += star.vy * dtSec;
      star.rotation += star.rotationSpeed * dtSec;

      const progress = star.elapsedMs / star.durationMs;
      const outOfBounds =
        star.x < -star.tailLength - 100 ||
        star.x > viewWidth + star.tailLength + 100 ||
        star.y < -star.tailLength - 100 ||
        star.y > viewHeight + star.tailLength + 100;

      if (progress >= 1 || outOfBounds) {
        activeStars.splice(i, 1);
        continue;
      }

      drawStar(star, progress);
    }

    if (activeStars.length > 0) {
      rafId = window.requestAnimationFrame(frame);
    } else {
      rafId = null;
      lastFrameTime = 0;
    }
  }

  function ensureLoopRunning() {
    if (rafId === null) {
      lastFrameTime = 0;
      rafId = window.requestAnimationFrame(frame);
    }
  }

  function connectEvents() {
    const source = new EventSource('/events');

    source.addEventListener('config', (event) => {
      try {
        const nextConfig = JSON.parse(event.data);
        if (nextConfig && typeof nextConfig === 'object') {
          overlayConfig = nextConfig;
          if (window.OneSDKReactionBridge && nextConfig.onecomme) {
            window.OneSDKReactionBridge.start({
              role: 'overlay',
              enabled: nextConfig.onecomme.useOneSdkBridge !== false,
              host: nextConfig.onecomme.host,
              port: nextConfig.onecomme.port,
            });
          }
        }
      } catch (err) {
        console.warn('[ShootingStar Overlay] Failed to parse config event:', err);
      }
    });

    source.addEventListener('star', (event) => {
      try {
        const starEvent = JSON.parse(event.data);
        spawnStar(starEvent);
      } catch (err) {
        console.warn('[ShootingStar Overlay] Failed to parse star event:', err);
      }
    });

    source.onerror = () => {
      // Browser EventSource reconnects automatically.
    };
  }

  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();
  connectEvents();
})();
