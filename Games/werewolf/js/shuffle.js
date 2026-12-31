/* 狼人杀·面杀版 —— 上帝端 / 玩家端共用洗牌舞台
 * 3 套编舞：0 交叉瀑布+螺旋漩涡，1 交错瀑布+扇面翻花，2 星环漫游+双环对流。
 * 玩家「帮上帝洗牌」时两端根据同一个 cheer id 选取同一套编舞。
 */
(function () {
  'use strict';
  var VARIANTS = 3;
  var DURATION = 2800;

  function clamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeInOut(t) {
    t = clamp01(t);
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  function easeOut(t) {
    t = clamp01(t);
    var u = 1 - t;
    return 1 - u * u * u;
  }

  function mix32(x) {
    x = x & 0xffffffff;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
    return (x ^ (x >>> 16)) >>> 0;
  }
  function variantForId(id) {
    id = Number(id) || 0;
    if (id <= 0) return 0;
    return mix32(id) % VARIANTS;
  }
  function randomVariant() { return Math.floor(Math.random() * VARIANTS); }

  function fanPose(i, w, h, cw, sx, sy, tilt, mirrored) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;
    var split = mirrored ? -side : side;
    return {
      x: split * w * 0.175 * sx + lane * cw * 0.02,
      y: lane * h * 0.1175 * sy,
      rotZ: (lane * 0.05 + split * 0.05) * tilt,
      rotY: 0, rotX: 0, scale: 1, depth: i * 0.02, glow: 0
    };
  }

  function settlePose(i, p, cw, ch) {
    var settle = easeOut((p - 0.945) / 0.055);
    return {
      x: (i - 4.5) * cw * 0.012,
      y: (i - 4.5) * ch * 0.006,
      rotZ: (i - 4.5) * 0.022,
      rotY: 0, rotX: 0,
      scale: 1.02 - 0.02 * settle,
      depth: i * 0.02,
      glow: (1 - settle) * 0.8
    };
  }

  function collapsePose(i, d, start, w, h, cw, ch) {
    var de = easeInOut(d);
    var deckX = (i - 4.5) * cw * 0.012;
    var deckY = (i - 4.5) * ch * 0.006;
    var deckRot = (i - 4.5) * 0.022;
    var twoPi = Math.PI * 2;
    var startRot = start.rotZ - Math.round((start.rotZ - deckRot) / twoPi) * twoPi;
    var arc = Math.sin(Math.PI * d);
    return {
      x: lerp(start.x, deckX, de),
      y: lerp(start.y, deckY, de) + arc * Math.sin(start.rotZ) * h * 0.02,
      rotZ: lerp(startRot, deckRot, de),
      rotY: start.rotY * (1 - de),
      rotX: start.rotX * (1 - de),
      scale: lerp(start.scale, 1.02, de) + 0.06 * arc,
      depth: lerp(start.depth, i * 0.02, de),
      glow: (1 - de) * start.glow + arc * 0.8 + de * 0.8
    };
  }

  /* ---------------- 编舞 0：交叉瀑布 + 螺旋漩涡 ---------------- */
  function ringAngle(i, u) { return -Math.PI / 2 + i * Math.PI * 0.2 + u * Math.PI * 2 * 1.35; }

  function ringPose(i, u, w, h) {
    var angle = ringAngle(i, u);
    var rp = 1 + 0.075 * Math.sin(u * Math.PI * 3 + i * 0.7);
    return {
      x: Math.cos(angle) * w * 0.285 * rp,
      y: Math.sin(angle) * h * 0.270 * rp,
      rotZ: angle + Math.PI / 2 + Math.sin(u * Math.PI * 4 + i * 0.5) * 0.16,
      rotY: Math.sin(u * Math.PI * 4 + i * 0.6) * 0.62,
      rotX: Math.sin(u * Math.PI * 2 + i * 0.4) * 0.12,
      scale: 0.93 + 0.08 * Math.sin(u * Math.PI * 4 + i * 0.8),
      depth: 0.5 + 0.5 * Math.sin(angle),
      glow: 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(u * Math.PI * 2 + i * 0.3))
    };
  }

  function vortexPoseAt(i, p, w, h, cw, ch) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;

    if (p < 0.11) {
      var a = easeOut(p / 0.11);
      return fanPose(i, w, h, cw, 1 + 0.12 * a, 1 + 0.07 * a, 1 + 0.35 * a, false);
    }

    if (p < 0.455) {
      var step = i < 5 ? i * 2 : (i - 5) * 2 + 1;
      var b0 = 0.11 + step * 0.011;
      var q = clamp01((p - b0) / 0.245);
      var from = fanPose(i, w, h, cw, 1.12, 1.07, 1.35, false);
      var to = fanPose(i, w, h, cw, 1.07, 1.04, 1.20, true);
      if (q <= 0) return from;
      var qe = easeInOut(q);
      var arc = Math.sin(Math.PI * q);
      return {
        x: lerp(from.x, to.x, qe),
        y: lerp(from.y, to.y, qe) - side * arc * h * 0.095 + arc * lane * h * 0.006,
        rotZ: lerp(from.rotZ, to.rotZ, qe) + side * arc * 0.55,
        rotY: side * q * Math.PI * 2,
        rotX: arc * 0.18,
        scale: 1 + 0.10 * arc,
        depth: arc * 1.2 + i * 0.01,
        glow: arc
      };
    }

    if (p < 0.78) {
      var u = clamp01((p - 0.455) / 0.325);
      var target = fanPose(i, w, h, cw, 1.07, 1.04, 1.20, true);
      var ring = ringPose(i, u, w, h);
      var blend = easeInOut(clamp01(u / 0.22));
      return {
        x: lerp(target.x, ring.x, blend),
        y: lerp(target.y, ring.y, blend),
        rotZ: lerp(target.rotZ, ring.rotZ, blend),
        rotY: lerp(side * Math.PI * 2, ring.rotY, blend),
        rotX: ring.rotX * blend,
        scale: lerp(1, ring.scale, blend),
        depth: lerp(i * 0.01, ring.depth, blend),
        glow: ring.glow * blend
      };
    }

    if (p < 0.945) {
      var d = clamp01((p - 0.78) / 0.165);
      var de = easeInOut(d);
      var ringEnd = ringPose(i, 1, w, h);
      var deckX = (i - 4.5) * cw * 0.012;
      var deckY = (i - 4.5) * ch * 0.006;
      var deckRot = (i - 4.5) * 0.022;
      var twoPi = Math.PI * 2;
      var startRot = ringEnd.rotZ - Math.round((ringEnd.rotZ - deckRot) / twoPi) * twoPi;
      var arcD = Math.sin(Math.PI * d);
      return {
        x: lerp(ringEnd.x, deckX, de),
        y: lerp(ringEnd.y, deckY, de) + arcD * Math.sin(ringAngle(i, 1)) * h * 0.02,
        rotZ: lerp(startRot, deckRot, de),
        rotY: ringEnd.rotY * (1 - de),
        rotX: ringEnd.rotX * (1 - de),
        scale: lerp(ringEnd.scale, 1.02, de) + 0.06 * arcD,
        depth: lerp(ringEnd.depth, i * 0.02, de),
        glow: (1 - de) * ringEnd.glow + arcD * 0.8
      };
    }

    return settlePose(i, p, cw, ch);
  }

  /* ---------------- 编舞 1：交错瀑布 + 扇面翻花 ---------------- */
  function crossPose(i, w, h, cw) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;
    return {
      x: -side * w * 0.085 + lane * cw * 0.030,
      y: side * h * 0.035 + lane * h * 0.075,
      rotZ: -side * 0.36 + lane * 0.075,
      rotY: 0,
      rotX: side * 0.08,
      scale: 1.0 + 0.02 * (2 - Math.abs(lane)),
      depth: 0.40 + lane * 0.10 + (side > 0 ? 0.35 : 0) + i * 0.01,
      glow: 0.25
    };
  }

  function wideWavePose(i, u, w, h, cw, ch) {
    var lane = i - 4.5;
    var env = Math.sin(Math.PI * u);
    return {
      x: lane * cw * 0.145 + Math.sin(Math.PI * 3 * u + i * 0.5) * cw * 0.05 * env,
      y: lane * ch * 0.026 + Math.sin(Math.PI * 2 * u + i * 0.6) * h * 0.065 * env,
      rotZ: lane * 0.048 + Math.sin(Math.PI * 4 * u + i * 0.7) * 0.20 * env,
      rotY: Math.sin(Math.PI * 3 * u + i * 0.45) * 0.85 * env,
      rotX: Math.cos(Math.PI * 2 * u + i * 0.35) * 0.22 * env,
      scale: 1 + 0.07 * env * Math.sin(Math.PI * 2 * u + i * 0.8),
      depth: 0.50 + 0.45 * Math.sin(Math.PI * u + i * 0.42),
      glow: 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(Math.PI * 4 * u + i * 0.3)) * env
    };
  }

  function lerpPose(a, b, t) {
    return {
      x: lerp(a.x, b.x, t),
      y: lerp(a.y, b.y, t),
      rotZ: lerp(a.rotZ, b.rotZ, t),
      rotY: lerp(a.rotY, b.rotY, t),
      rotX: lerp(a.rotX, b.rotX, t),
      scale: lerp(a.scale, b.scale, t),
      depth: lerp(a.depth, b.depth, t),
      glow: lerp(a.glow, b.glow, t)
    };
  }

  function rifflePoseAt(i, p, w, h, cw, ch) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;

    if (p < 0.12) {
      var a = easeOut(p / 0.12);
      return fanPose(i, w, h, cw, 1 + 0.12 * a, 1 + 0.07 * a, 1 + 0.35 * a, false);
    }

    if (p < 0.50) {
      var step = i < 5 ? i * 2 : (i - 5) * 2 + 1;
      var b0 = 0.12 + step * 0.009;
      var q = clamp01((p - b0) / 0.255);
      var from = fanPose(i, w, h, cw, 1.12, 1.07, 1.35, false);
      var to = crossPose(i, w, h, cw);
      if (q <= 0) return from;
      var qe = easeInOut(q);
      var arc = Math.sin(Math.PI * q);
      return {
        x: lerp(from.x, to.x, qe),
        y: lerp(from.y, to.y, qe) - side * arc * h * 0.082 + arc * lane * h * 0.006,
        rotZ: lerp(from.rotZ, to.rotZ, qe) + side * arc * 0.48,
        rotY: side * q * Math.PI * 2,
        rotX: arc * 0.22,
        scale: lerp(1, to.scale, qe) + 0.09 * arc,
        depth: arc * 1.15 + i * 0.01,
        glow: arc
      };
    }

    if (p < 0.78) {
      var u = clamp01((p - 0.50) / 0.28);
      var cross = crossPose(i, w, h, cw);
      var wave = wideWavePose(i, u, w, h, cw, ch);
      var blend = easeInOut(clamp01(u / 0.30));
      return lerpPose(cross, wave, blend);
    }

    if (p < 0.945) {
      var d = clamp01((p - 0.78) / 0.165);
      var start = wideWavePose(i, 1, w, h, cw, ch);
      return collapsePose(i, d, start, w, h, cw, ch);
    }

    return settlePose(i, p, cw, ch);
  }

  /* ---------------- 编舞 2：星环漫游 + 双环对流 ---------------- */
  function rosetteAngle(i, u) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;
    var start = side < 0 ? Math.PI : 0;
    return start + lane * 0.22 + u * Math.PI * 2 * 0.62;
  }

  function rosettePose(i, u, w, h) {
    var angle = rosetteAngle(i, u);
    var rp = 1 + 0.07 * Math.sin(u * Math.PI * 3 + i * 0.7);
    var rx = w * 0.29 * rp;
    var ry = h * 0.275 * rp;
    var depth = 0.55 + 0.45 * Math.sin(angle) + 0.12 * Math.sin(u * Math.PI * 3 + i * 0.4);
    depth = Math.max(0, Math.min(1.3, depth));
    return {
      x: Math.cos(angle) * rx,
      y: Math.sin(angle) * ry,
      rotZ: angle + Math.PI / 2 + Math.sin(u * Math.PI * 4 + i * 0.5) * 0.22,
      rotY: Math.sin(u * Math.PI * 3 + i * 0.6) * 0.85,
      rotX: Math.cos(angle) * 0.28 + Math.sin(u * Math.PI * 2 + i * 0.4) * 0.12,
      scale: 0.92 + 0.09 * Math.sin(u * Math.PI * 4 + i * 0.8),
      depth: depth,
      glow: 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(u * Math.PI * 4 + i * 0.3))
    };
  }

  function helixPose(i, v, w, h) {
    var side = i < 5 ? -1 : 1;
    var startAngle = rosetteAngle(i, 0.60);
    var angle = startAngle + side * v * Math.PI * 2 * 1.10;
    var rx = w * 0.265 * (1 + 0.06 * Math.sin(v * Math.PI * 4 + i * 0.5));
    var ry = h * 0.25 * (1 + 0.06 * Math.cos(v * Math.PI * 3 + i * 0.3));
    var depth = 0.55 + 0.45 * Math.sin(angle) + side * 0.08 * Math.sin(v * Math.PI * 2);
    depth = Math.max(0, Math.min(1.3, depth));
    return {
      x: Math.cos(angle) * rx,
      y: Math.sin(angle) * ry + side * Math.sin(v * Math.PI) * h * 0.025,
      rotZ: angle + Math.PI / 2 + side * Math.sin(v * Math.PI * 3 + i * 0.4) * 0.22,
      rotY: Math.sin(angle + v * Math.PI * 2 * 0.8) * 0.9,
      rotX: side * Math.cos(v * Math.PI * 2.5 + i * 0.4) * 0.30,
      scale: 0.90 + 0.12 * Math.cos(v * Math.PI * 4 + i * 0.7),
      depth: depth,
      glow: 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(v * Math.PI * 5 + i * 0.35))
    };
  }

  function rosetteVortexPoseAt(i, p, w, h, cw, ch) {
    if (p < 0.10) {
      var a = easeOut(p / 0.10);
      return fanPose(i, w, h, cw, 1 + 0.12 * a, 1 + 0.07 * a, 1 + 0.35 * a, false);
    }

    if (p < 0.44) {
      var u = clamp01((p - 0.10) / 0.34);
      var from = fanPose(i, w, h, cw, 1.12, 1.07, 1.35, false);
      var ring = rosettePose(i, u * 0.60, w, h);
      var blend = easeInOut(clamp01(u / 0.30));
      return lerpPose(from, ring, blend);
    }

    if (p < 0.74) {
      var v = clamp01((p - 0.44) / 0.30);
      var start = rosettePose(i, 0.60, w, h);
      var helix = helixPose(i, v, w, h);
      var blendH = easeInOut(clamp01(v / 0.28));
      return lerpPose(start, helix, blendH);
    }

    if (p < 0.945) {
      var d = clamp01((p - 0.74) / 0.205);
      var end = helixPose(i, 1, w, h);
      return collapsePose(i, d, end, w, h, cw, ch);
    }

    return settlePose(i, p, cw, ch);
  }

  function poseAt(i, p, w, h, cw, ch, variant) {
    var v = ((Number(variant) || 0) % VARIANTS + VARIANTS) % VARIANTS;
    if (v === 1) return rifflePoseAt(i, p, w, h, cw, ch);
    if (v === 2) return rosetteVortexPoseAt(i, p, w, h, cw, ch);
    return vortexPoseAt(i, p, w, h, cw, ch);
  }

  function drawAura(stage, p, variant) {
    var canvas = stage.querySelector('.shuffle-aura');
    if (!canvas) return;
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var enter = easeOut((p - 0.06) / 0.20);
    var exit = 1 - Math.pow(clamp01((p - 0.94) / 0.06), 3);
    var aura = enter * exit;
    if (aura <= 0.001) return;
    var pulse = 0.5 + 0.5 * Math.sin(p * Math.PI * 4 - Math.PI / 2);
    var ct = clamp01((p - 0.78) / 0.22);
    var collapse = Math.sin(Math.PI * ct) * Math.sin(Math.PI * ct);
    var cx = w / 2, cy = h / 2;
    var radius = Math.min(w, h) * (0.50 + 0.10 * pulse);
    var grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    grad.addColorStop(0, 'rgba(255,255,255,' + ((0.10 + 0.06 * pulse + 0.16 * collapse) * aura).toFixed(3) + ')');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();

    var dir = variant === 2 ? -1 : 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.save();
    ctx.rotate(dir * p * Math.PI * 2 * 0.9);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.16 * aura).toFixed(3) + ')';
    ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.33, h * 0.30, 0, 0.1, 0.1 + Math.PI * 1.15); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.33, h * 0.30, 0, Math.PI + 0.1, Math.PI + 0.1 + Math.PI * 0.55); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate(-dir * p * Math.PI * 2 * 1.3);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.10 * aura).toFixed(3) + ')';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.26, h * 0.37, 0, 0.6, 0.6 + Math.PI * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.26, h * 0.37, 0, Math.PI + 0.6, Math.PI + 0.6 + Math.PI * 0.5); ctx.stroke();
    ctx.restore();
    for (var k = 0; k < 10; k++) {
      var sa = dir * p * Math.PI * 2 * 1.4 + k * Math.PI * 2 / 10 + variant * 0.4;
      var tw = 0.5 + 0.5 * Math.sin(p * Math.PI * 8 + k * 1.7 + variant);
      ctx.fillStyle = 'rgba(255,255,255,' + ((0.10 + 0.22 * tw) * aura).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(Math.cos(sa) * w * 0.36, Math.sin(sa) * h * 0.33, 1.2 + 1.6 * tw, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawFrame(stage, cards, p, variant) {
    if (!stage || !cards || !cards.length) return;
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    var cw = Math.max(100, Math.min(w * 0.48, h * 0.30, 230));
    var ch = cw / 0.6604;
    stage.style.setProperty('--cw', cw + 'px');
    stage.style.setProperty('--sw', w + 'px');
    stage.style.setProperty('--sh', h + 'px');
    var poses = [];
    for (var i = 0; i < cards.length; i++) poses.push(poseAt(i, p, w, h, cw, ch, variant));
    var order = poses.map(function (_, idx) { return idx; }).sort(function (a, b) { return poses[a].depth - poses[b].depth; });
    for (var r = 0; r < order.length; r++) {
      var idx = order[r], ps = poses[idx], el = cards[idx];
      el.style.opacity = '1';
      el.style.zIndex = String(2 + r);
      el.style.transform = 'perspective(1200px) translate3d(' + ps.x.toFixed(2) + 'px,' + ps.y.toFixed(2) + 'px,0) rotate(' +
        ps.rotZ.toFixed(4) + 'rad) rotateY(' + ps.rotY.toFixed(4) + 'rad) rotateX(' + ps.rotX.toFixed(4) +
        'rad) scale(' + ps.scale.toFixed(4) + ')';
    }
    drawAura(stage, p, variant);
  }

  function clearStage(stage, cards) {
    if (cards) {
      for (var i = 0; i < cards.length; i++) {
        cards[i].style.transform = '';
        cards[i].style.opacity = '';
        cards[i].style.zIndex = '';
      }
    }
    if (!stage) return;
    var canvas = stage.querySelector('.shuffle-aura');
    var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function play(opts) {
    var stage = opts && opts.stage;
    var cards = opts && opts.cards;
    if (!stage || !cards || !cards.length) return null;
    var variant = opts.variant == null ? randomVariant() : opts.variant;
    var duration = opts.duration || DURATION;
    clearStage(stage, cards);
    var start = performance.now();
    var raf = 0;
    var stopped = false;
    var ctrl = {
      stage: stage, cards: cards, variant: variant, raf: 0,
      stop: function (reset) {
        stopped = true;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        ctrl.raf = 0;
        if (reset) clearStage(stage, cards);
      }
    };
    drawFrame(stage, cards, 0, variant);
    function tick(now) {
      if (stopped) return;
      var p = clamp01((now - start) / duration);
      drawFrame(stage, cards, p, variant);
      if (p < 1) raf = ctrl.raf = requestAnimationFrame(tick);
      else {
        raf = ctrl.raf = 0;
        if (typeof opts.onDone === 'function') opts.onDone();
      }
    }
    raf = ctrl.raf = requestAnimationFrame(tick);
    return ctrl;
  }

  window.WWShuffle = {
    VARIANTS: VARIANTS,
    DURATION: DURATION,
    variantForId: variantForId,
    randomVariant: randomVariant,
    poseAt: poseAt,
    drawFrame: drawFrame,
    clearStage: clearStage,
    play: play
  };
})();
