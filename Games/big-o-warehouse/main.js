// Big-O Warehouse view. A 1-bit warehouse drawn at low resolution (ink, paper and one accent) and
// scaled up with hard pixels. The rules decide everything synchronously; the view replays the real
// comparison trace of the algorithm the player chose, crate by crate, while the battery drains.
(async function () {
  let t = await window.GAI18n;
  const RULES = window.GAME_RULES;
  const AL = RULES.algos;
  const K = window.GAKernel(RULES);
  const params = new URLSearchParams(location.search);
  const FAST = params.has('fast');
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  const still = () => FAST || motionQuery.matches;
  const css = getComputedStyle(document.documentElement);
  const role = (name) => css.getPropertyValue(`--ga-${name}`).trim();
  const INK = role('ink'), PAPER = role('surface'), ACC = role('accent');
  const $ = (id) => document.getElementById(id);
  const canvas = $('stage');
  const g = canvas.getContext('2d');

  // ---------------------------------------------------------------- pixels
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
  const patterns = new Map();
  function pat(ctx, level, fg, bg) {
    const key = `${level}|${fg}|${bg}`;
    if (patterns.has(key)) return patterns.get(key);
    const tile = document.createElement('canvas');
    tile.width = tile.height = 4;
    const tc = tile.getContext('2d');
    for (let i = 0; i < 16; i++) {
      const col = BAYER[i] < level ? fg : bg;
      if (!col) continue;
      tc.fillStyle = col;
      tc.fillRect(i % 4, i >> 2, 1, 1);
    }
    const p = ctx.createPattern(tile, 'repeat');
    patterns.set(key, p);
    return p;
  }
  const fr = (c, x, y, w, h, col) => { if (w <= 0 || h <= 0) return; c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  const dr = (c, x, y, w, h, level, fg = PAPER, bg = INK) => { if (w <= 0 || h <= 0) return; c.fillStyle = pat(c, level, fg, bg); c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  function line(c, x0, y0, x1, y1, col) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    c.fillStyle = col;
    for (let guard = 0; guard < 4000; guard++) {
      c.fillRect(x0, y0, 1, 1);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  function poly(c, pts, fill) {
    c.fillStyle = fill;
    c.beginPath();
    pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
    c.closePath();
    c.fill();
  }
  function disc(c, cx, cy, r, col) {
    for (let y = -r; y <= r; y++) {
      const w = Math.round(Math.sqrt(r * r - y * y));
      fr(c, cx - w, cy + y, 2 * w + 1, 1, col);
    }
  }
  function ring(c, cx, cy, r, col) {
    for (let a = 0; a < 64; a++) { const th = (a / 64) * Math.PI * 2; fr(c, cx + Math.cos(th) * r, cy + Math.sin(th) * r, 1, 1, col); }
  }
  const FONT = {
    0: '111101101101111', 1: '010110010010111', 2: '111001111100111', 3: '111001111001111', 4: '101101111001001',
    5: '111100111001111', 6: '111100111101111', 7: '111001010010010', 8: '111101111101111', 9: '111101111001111',
    '+': '000010111010000', '-': '000000111000000', 'x': '000101010101000',
  };
  function digits(c, text, x, y, col, scale = 1) {
    text = String(text);
    let cx = Math.round(x);
    for (const ch of text) {
      const glyph = FONT[ch];
      if (glyph) for (let i = 0; i < 15; i++) if (glyph[i] === '1') fr(c, cx + (i % 3) * scale, y + Math.floor(i / 3) * scale, scale, scale, col);
      cx += 4 * scale;
    }
  }
  const textW = (text, scale = 1) => String(text).length * 4 * scale - scale;

  // ---------------------------------------------------------------- camera and layout
  const view = { s: 3, W: 400, H: 250, portrait: false };
  let L = {};
  let backdrop = null;
  function resize() {
    const W = innerWidth, H = innerHeight;
    view.portrait = H > W * 1.1;
    const s = view.portrait ? Math.max(2, Math.round(W / 200)) : Math.max(2, Math.round(Math.min(W / 430, H / 268)));
    view.s = s;
    view.W = Math.ceil(W / s);
    view.H = Math.ceil(H / s);
    canvas.width = view.W;
    canvas.height = view.H;
    canvas.style.width = `${view.W * s}px`;
    canvas.style.height = `${view.H * s}px`;
    g.imageSmoothingEnabled = false;
    L = layout(view.W, view.H, view.portrait);
    const screen = document.body.style;
    screen.setProperty('--belt-start', `${L.x0 * s}px`);
    screen.setProperty('--belt-end', `${L.x1 * s}px`);
    screen.setProperty('--belt-edge', `${(L.belt + 11) * s}px`);
    screen.setProperty('--crate-row-top', `${(L.belt - L.maxH) * s}px`);
    backdrop = paintBackdrop(view.W, view.H);
  }
  function layout(W, H, portrait) {
    if (portrait) {
      return {
        W, H, portrait, ceil: Math.round(H * 0.1), floor: Math.round(H * 0.44), belt: Math.round(H * 0.62),
        x0: 6, x1: W - 6, maxH: Math.round(H * 0.17), gantry: Math.round(H * 0.33),
        lift: { x: 4, y: Math.round(H * 0.78) }, gauge: { x: W - 22, y: Math.round(H * 0.16), h: Math.round(H * 0.12) },
        truck: null, outbound: null,
      };
    }
    const short = H < 220;
    return {
      W, H, portrait, ceil: Math.round(H * 0.13), floor: Math.round(H * 0.5), belt: Math.round(H * (short ? 0.7 : 0.66)),
      x0: Math.round(W * 0.2), x1: Math.round(W * 0.8), maxH: Math.round(H * (short ? 0.3 : 0.26)), gantry: Math.round(H * (short ? 0.24 : 0.26)),
      lift: { x: W - Math.round(W * 0.035) - 68, y: Math.round(H * (short ? 0.97 : 0.8)), flip: true },
      gauge: { x: Math.round(W * 0.885), y: Math.round(H * 0.2), h: Math.round(H * 0.2) },
      truck: { x: -6, w: Math.round(W * 0.2) - 4 }, outbound: { x: Math.round(W * 0.8) + 14 },
    };
  }

  // ---------------------------------------------------------------- the static warehouse (drawn once per size)
  function paintBackdrop(W, H) {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const c = cv.getContext('2d');
    const rnd = AL.prng(77);
    fr(c, 0, 0, W, H, INK);
    // Ceiling trusses.
    const top = Math.round(L.ceil * 0.35);
    fr(c, 0, top, W, 1, PAPER);
    fr(c, 0, L.ceil, W, 1, PAPER);
    for (let x = -12; x < W + 12; x += 18) { line(c, x, L.ceil, x + 9, top, PAPER); line(c, x + 9, top, x + 18, L.ceil, PAPER); }
    dr(c, 0, L.ceil + 1, W, 3, 3);
    // Back wall: a faint brick dither and pilasters.
    dr(c, 0, L.ceil + 4, W, L.floor - L.ceil - 4, 1);
    for (let x = 30; x < W; x += 70) { dr(c, x, L.ceil + 4, 8, L.floor - L.ceil - 4, 3); fr(c, x, L.ceil + 4, 1, L.floor - L.ceil - 4, PAPER); }
    // Tall windows, upper left, with moonlight shafts falling to the lower right.
    const wins = L.portrait ? 2 : 3;
    const winW = Math.round(W * (L.portrait ? 0.18 : 0.065));
    const winGap = Math.round(winW * 0.55);
    const winTop = L.ceil + 6, winBot = L.floor - Math.round((L.floor - L.ceil) * 0.25);
    const shafts = [];
    for (let i = 0; i < wins; i++) {
      const x = Math.round(W * (L.portrait ? 0.06 : 0.035)) + i * (winW + winGap);
      fr(c, x - 2, winTop - 2, winW + 4, winBot - winTop + 4, PAPER);
      dr(c, x, winTop, winW, winBot - winTop, 13, PAPER, INK);
      dr(c, x, winTop, winW, Math.round((winBot - winTop) * 0.35), 15, PAPER, INK);
      for (let k = 1; k < 3; k++) fr(c, x + Math.round((winW * k) / 3), winTop, 1, winBot - winTop, INK);
      for (let k = 1; k < 5; k++) fr(c, x, winTop + Math.round(((winBot - winTop) * k) / 5), winW, 1, INK);
      fr(c, x - 3, winBot + 2, winW + 6, 2, PAPER);
      shafts.push([x, winTop, x + winW, winBot]);
    }
    // Racking with boxes, both sides of the dock door (side view, face on).
    const rackFrom = L.portrait ? Math.round(W * 0.55) : Math.round(W * 0.34);
    const levels = 4;
    const rackTop = L.ceil + 8;
    const rackH = L.floor - rackTop - 2;
    for (let bay = rackFrom; bay < W; bay += 46) {
      const bw = 44;
      for (const ux of [bay, bay + bw - 2]) { fr(c, ux, rackTop, 2, rackH + 2, PAPER); for (let y = rackTop + 3; y < L.floor; y += 4) fr(c, ux, y, 1, 1, INK); }
      for (let lv = 0; lv <= levels; lv++) {
        const y = rackTop + Math.round((rackH * lv) / levels);
        fr(c, bay, y, bw, 1, PAPER);
        if (lv === levels) continue;
        let bx = bay + 3;
        const shelfH = Math.round(rackH / levels) - 2;
        while (bx < bay + bw - 6) {
          const w = 5 + Math.floor(rnd() * 9);
          const h = Math.max(4, Math.round(shelfH * (0.45 + rnd() * 0.5)));
          if (bx + w > bay + bw - 3) break;
          if (rnd() < 0.82) {
            const by = y + Math.round(rackH / levels) - h;
            fr(c, bx, by, w, h, PAPER);
            dr(c, bx + 1, by + 1, w - 2, h - 2, rnd() < 0.5 ? 9 : 6, PAPER, INK);
            fr(c, bx + w - 2, by + 1, 1, h - 1, INK);
            if (w > 6) fr(c, bx + 1, by + 2, w - 3, 1, INK);
          }
          bx += w + 1 + Math.floor(rnd() * 2);
        }
      }
    }
    // Wall clock (no numerals, just ticks).
    const ck = { x: L.portrait ? Math.round(W * 0.5) : Math.round(W * 0.27), y: L.ceil + Math.round((L.floor - L.ceil) * 0.22), r: L.portrait ? 7 : 8 };
    disc(c, ck.x, ck.y, ck.r + 1, INK); disc(c, ck.x, ck.y, ck.r, PAPER); ring(c, ck.x, ck.y, ck.r, INK);
    for (let h = 0; h < 12; h++) { const a = (h / 12) * Math.PI * 2; fr(c, ck.x + Math.cos(a) * (ck.r - 2), ck.y + Math.sin(a) * (ck.r - 2), 1, 1, INK); }
    line(c, ck.x, ck.y, ck.x - 3, ck.y - 4, INK); line(c, ck.x, ck.y, ck.x + 5, ck.y + 1, INK);
    // Exit sign: the one warm light that is not a battery.
    if (!L.portrait) { fr(c, W - 30, L.ceil + 10, 16, 7, ACC); fr(c, W - 27, L.ceil + 13, 7, 1, INK); fr(c, W - 21, L.ceil + 12, 1, 3, INK); fr(c, W - 20, L.ceil + 13, 1, 1, INK); }
    // Floor: brighter toward the viewer, tiles in perspective.
    for (let y = L.floor; y < H; y++) {
      const f = (y - L.floor) / Math.max(1, H - L.floor);
      dr(c, 0, y, W, 1, Math.round(2 + f * 5));
    }
    fr(c, 0, L.floor, W, 1, PAPER);
    const vx = W * 0.5, vy = L.floor - H * 0.6;
    for (let k = -12; k <= 12; k++) {
      const bx = W * 0.5 + k * W * 0.12;
      const t0 = 0;
      const x0 = vx + (bx - vx) * ((L.floor - vy) / (H - vy));
      line(c, x0, L.floor + t0, bx, H, INK);
    }
    for (const yy of [0.15, 0.35, 0.62, 1]) fr(c, 0, Math.round(L.floor + (H - L.floor) * yy * yy), W, 1, INK);
    // Moonlight shafts.
    for (const [x0, y0, x1, y1] of shafts) {
      const run = H * 0.75;
      poly(c, [[x0, y1], [x1, y0 + 2], [x1 + run, y0 + run * 0.9], [x0 + run * 0.6, H + 10]], pat(c, 2, PAPER, null));
    }
    return cv;
  }

  // ---------------------------------------------------------------- view model
  const crates = { arr: [], out: [] };
  const bit = { x: 0, tx: 0, face: 'idle', arms: null, armT: 0, shake: 0, talk: 0 };
  const lift = { mood: 'idle', jump: 0, t0: 0 };
  const fx = { particles: [], popups: [], shake: 0, flash: 0, dark: 0, dawn: 0, hitstop: 0 };
  let shownBattery = 0;
  let line_ = { key: 'lift.intro', vars: {} };
  let receipt = null;
  let queue = [];
  let resolving = false;
  let dawn = false;
  let viewTruck = -1;
  let tutorial = { stage: 'first' };
  let resultShown = false;
  let crateId = 0;

  function makeCrate(k) {
    return { k, id: crateId++, px: null, lift: 0, hi: 0, flash: 0, drop: 0, valueOf() { return this.k; }, toString() { return String(this.k); } };
  }
  function slotX(i, n) {
    const span = L.x1 - L.x0;
    const slot = Math.max(3, Math.floor(span / Math.max(n, 1)));
    const used = slot * n;
    return L.x0 + Math.floor((span - used) / 2) + i * slot;
  }
  function slotW(n) {
    const slot = Math.max(3, Math.floor((L.x1 - L.x0) / Math.max(n, 1)));
    return Math.max(2, slot - (slot > 7 ? 2 : 1));
  }
  const crateH = (k) => Math.round(6 + Math.sqrt(Math.max(1, k) / 99) * (L.maxH - 6));

  function hardSync() {
    queue = [];
    const S = K.S;
    crates.arr = S.keys.map(makeCrate);
    crates.out = [];
    crates.late = null;
    crates.arr.forEach((cr, i) => { cr.px = slotX(i, crates.arr.length); });
    viewTruck = S.truck;
    shownBattery = S.battery;
    bit.face = K.api.status() === 'lost' ? 'dead' : 'idle';
    bit.arms = null;
    fx.dark = K.api.status() === 'lost' ? 1 : 0;
    dawn = K.api.status() === 'won';
    fx.dawn = dawn ? 1 : 0;
    resolving = false;
    receipt = null;
    line_ = { key: S.turn === 0 ? 'lift.intro' : `lift.shape.${S.plan[Math.min(S.truck, S.plan.length - 1)].shape}`, vars: {} };
    if (S.turn === 0) tutorial = { stage: 'first' };
    resultShown = K.api.status() !== 'playing';
    renderUI();
  }

  // ---------------------------------------------------------------- timeline
  function finishAll() { while (queue.length) { const q = queue.shift(); if (!q.started) q.start?.(performance.now()); q.finish?.(); } }
  function enqueue(item) { queue.push(item); }
  function tickQueue(now) {
    while (queue.length) {
      const q = queue[0];
      if (!q.started) { q.started = true; q.t0 = now; q.start?.(now); }
      if (q.update(now - q.t0, now)) { q.finish?.(); queue.shift(); continue; }
      break;
    }
  }

  function sortAnimation(last, alive) {
    const work = crates.arr.slice();
    const pivots = last.pivots.slice();
    let trace;
    if (last.ok) {
      trace = AL.run(last.card, work, { trace: true, pick: () => pivots.shift() ?? 0 }).trace;
    } else {
      trace = work.map((_, i) => ['spill', i]);
    }
    const startBattery = shownBattery;
    const budget = alive ? last.cost : startBattery;
    let charged = 0, i = 0;
    const counts = trace.filter((e) => e[0] === 'c').length || 1;
    const dur = Math.min(4200, Math.max(900, 700 + trace.length * 9));
    const arr = crates.arr;
    let stopped = false;
    return {
      update(dt) {
        const target = Math.min(trace.length, Math.floor(trace.length * Math.min(1, (dt / dur) ** 0.85)));
        let sounded = 0;
        while (i < target && !stopped) {
          const e = trace[i++];
          if (e[0] === 'c') {
            if (charged >= budget) { stopped = true; break; }
            charged++;
            shownBattery = startBattery - (last.ok ? charged : 0);
            arr.forEach((cr) => (cr.hi = 0));
            if (arr[e[1]]) arr[e[1]].hi = 1;
            if (arr[e[2]]) arr[e[2]].hi = 1;
            bit.arms = [e[1], e[2]];
            if (sounded++ < 2) sfx('tick', arr[e[1]]?.k ?? 50);
            if ((charged % 3) === 0) spark(e[1], e[2]);
          } else if (e[0] === 's') {
            const a = arr[e[1]]; arr[e[1]] = arr[e[2]]; arr[e[2]] = a;
            if (arr[e[1]]) arr[e[1]].lift = 3;
            if (arr[e[2]]) arr[e[2]].lift = 3;
          } else if (e[0] === 'w') {
            const obj = typeof e[2] === 'object' ? e[2] : arr.find((cr, idx) => idx >= e[1] && cr.k === e[2]) || makeCrate(e[2]);
            const from = arr.indexOf(obj);
            if (from >= 0 && from !== e[1]) { arr[from] = arr[e[1]]; }
            arr[e[1]] = obj; obj.lift = 4;
          } else if (e[0] === 'spill') {
            const cr = arr[e[1]]; if (cr) { cr.lift = 6; cr.drop = 1; }
            shownBattery = startBattery - Math.min(last.cost, Math.round(((e[1] + 1) / arr.length) * last.cost));
          }
        }
        bit.face = shownBattery < 12 ? 'panic' : 'work';
        if (!stopped && (charged / counts) > 0.6 && last.cost > 1.6 * last.lower) bit.face = 'panic';
        return stopped || i >= trace.length;
      },
      finish() {
        arr.forEach((cr) => (cr.hi = 0));
        bit.arms = null;
        if (!alive) {
          shownBattery = 0;
          bit.face = 'dead';
          fx.shake = 6; fx.hitstop = 140;
          sfx('dead');
          for (let k = 0; k < 24; k++) puff(bit.x, L.gantry + 18);
          return;
        }
        shownBattery = startBattery - last.cost;
        if (!last.ok) {
          bit.face = 'panic';
          fx.shake = 3;
          sfx('spill');
          arr.forEach((cr) => { cr.drop = 0; });
          return;
        }
        // Make sure the shown order matches the rules exactly.
        const S = K.S;
        if (S.keys.length === arr.length) arr.forEach((cr, idx) => { cr.k = S.keys[idx]; });
        bit.face = last.cost <= last.lower ? 'happy' : 'idle';
        fx.hitstop = 70;
        popup(slotX(arr.length - 1, arr.length), L.belt - L.maxH - 14, `-${last.cost}`, ACC);
        sfx(last.cost <= last.lower ? 'good' : 'ok');
      },
    };
  }
  function slotAnimation(last) {
    const probes = [];
    const shelf = last.shelf, key = last.key, how = last.card.slice(5);
    if (how === 'binary') { let lo = 0, hi = shelf.length; while (lo < hi) { const mid = (lo + hi) >> 1; probes.push(mid); if (shelf[mid] <= key) lo = mid + 1; else hi = mid; } }
    else if (how === 'left') { for (let i = 0; i < last.cost; i++) probes.push(i); }
    else { for (let i = 0; i < last.cost; i++) probes.push(shelf.length - 1 - i); }
    const late = makeCrate(key);
    const n = crates.arr.length;
    const step = Math.max(90, Math.min(260, 1400 / Math.max(1, probes.length)));
    const start = shownBattery;
    return {
      start() {
        late.px = L.x0 + 12;
        late.y = L.belt - L.maxH - 18;
        crates.late = late;
      },
      update(dt) {
        const k = Math.min(probes.length, Math.floor(dt / step) + 1);
        const p = probes[Math.min(k - 1, probes.length - 1)];
        crates.arr.forEach((cr) => (cr.hi = 0));
        if (crates.arr[p]) crates.arr[p].hi = 1;
        late.tx = Math.min(L.W - 10, slotX(p ?? 0, n) + slotW(n) / 2 + 22);
        bit.arms = [p, p];
        shownBattery = start - Math.min(last.cost, k);
        bit.face = 'work';
        if (late.lastK !== k) { late.lastK = k; sfx('tick', crates.arr[p]?.k ?? 50); }
        return dt > step * probes.length + 120;
      },
      finish() {
        crates.arr.forEach((cr) => (cr.hi = 0));
        bit.arms = null;
        late.px -= slotW(n) / 2;
        late.lift = 24;
        crates.arr.splice(last.pos, 0, late);
        crates.late = null;
        shownBattery = start - last.cost;
        bit.face = 'idle';
        popup(slotX(last.pos, crates.arr.length), L.belt + 29, `-${last.cost}`, ACC);
        sfx('ok');
      },
    };
  }
  function deliverAnimation(pay) {
    return {
      start() {
        crates.out = crates.arr;
        crates.outW = slotW(crates.out.length);
        for (const cr of crates.out) cr.x0 = cr.px ?? L.x0;
        crates.arr = [];
        lift.mood = 'cheer'; lift.t0 = performance.now();
      },
      update(dt) {
        // The sorted row rolls off the belt toward the outbound rack.
        for (const cr of crates.out) cr.px = cr.x0 + dt * 0.25;
        shownBattery = Math.min(K.S.battery, shownBattery + 1);
        return dt > 650;
      },
      finish() {
        crates.out = [];
        shownBattery = K.S.battery;
        bit.face = 'happy';
        popup(L.gauge.x - 4, L.gauge.y - 8, `+${pay}`, PAPER);
        sfx('pay');
        confetti();
      },
    };
  }
  function unloadAnimation() {
    return {
      start() {
        const S = K.S;
        crates.arr = S.keys.map(makeCrate);
        crates.arr.forEach((cr, i) => { cr.px = L.x0 - 40 - (crates.arr.length - i) * 6; cr.delay = i * 30; });
        viewTruck = S.truck;
        shownBattery = S.battery;
        sfx('belt');
      },
      update(dt) { crates.arr.forEach((cr) => { cr.wait = dt < cr.delay; }); return dt > 500 + crates.arr.length * 30; },
      finish() { crates.arr.forEach((cr, i) => { cr.wait = false; cr.px = slotX(i, crates.arr.length); }); },
    };
  }

  // ---------------------------------------------------------------- reacting to the rules
  K.on((ev) => {
    vrState = ((K.S?.turn ?? 0) * 2654435761 + 7) >>> 0;
    if (ev !== 'step') { finishAll(); hardSync(); return; }
    finishAll();
    receipt = null;
    const S = K.S;
    const evs = S.events || [];
    const instant = still();
    const won = K.api.status() === 'won';
    let feedback = null;
    let reaction = null;
    for (const e of evs) {
      const sortCause = e.kind === 'shutdown' && AL.CARDS.includes(e.cause);
      const slotCause = e.kind === 'shutdown' && String(e.cause).startsWith('slot');
      if (e.kind === 'sorted' || e.kind === 'spill' || sortCause) {
        enqueue(sortAnimation(S.last, e.kind !== 'shutdown'));
        const lower = S.last.lower;
        feedback = e.kind === 'spill' ? { key: 'receipt.spill', card: e.card, cost: e.cost }
          : { key: 'receipt.sorted', card: S.last.card, cost: S.last.cost, lower };
        if (e.kind === 'spill') reaction = [e.card === 'count' ? 'lift.countbad' : 'lift.spacebad', 'worry'];
        else if (e.kind === 'shutdown') reaction = ['lift.lost', 'worry'];
        else if (S.last.card === 'quick' && S.last.cost >= 0.4 * (S.last.before.length * (S.last.before.length - 1)) / 2 && S.last.before.length >= 8) reaction = ['lift.quickbad', 'worry'];
        else if (S.last.cost < lower) reaction = ['lift.cheap', 'cheer'];
        else if (S.last.cost <= lower * 1.25) reaction = ['lift.fair', 'cheer'];
        else reaction = ['lift.costly', 'worry'];
        if (tutorial.stage === 'first') { tutorial = { stage: 'next', cost: S.last.cost, card: S.last.card }; }
      }
      if (e.kind === 'slotted' || slotCause) {
        enqueue(slotAnimation(S.last));
        if (e.kind === 'slotted') enqueue({ update: (dt) => dt >= 240 });
        feedback = { key: 'receipt.slot', cost: S.last.cost };
        const c = S.last.costs;
        reaction = [S.last.cost <= Math.min(c.binary, c.left, c.right) + 1 ? 'lift.slotcheap' : 'lift.slotslow', S.last.cost <= c.binary ? 'cheer' : 'worry'];
        if (e.kind === 'shutdown') enqueue({ update: () => true, finish() { bit.face = 'dead'; fx.shake = 6; sfx('dead'); } });
      }
      if (e.kind === 'delivered') {
        enqueue(deliverAnimation(e.pay));
        if (tutorial.stage === 'next') tutorial.pay = e.pay;
        if (won) reaction = ['lift.won', 'cheer'];
        else if (!evs.some((x) => x.kind === 'sorted' && S.last && S.last.cost > S.last.lower * 1.25)) reaction = ['lift.draft', 'cheer'];
      }
      if (e.kind === 'redraw') {
        const cost = shownBattery - S.battery;
        shownBattery = S.battery;
        say('lift.redraw', 'talk', { cost });
        sfx('cards');
      }
      if (e.kind === 'hold') { say('lift.hold', 'talk'); }
      if (e.kind === 'shutdown' && (e.cause === 'redraw' || e.cause === 'hold')) {
        shownBattery = S.battery;
        say('lift.lost', 'worry');
        enqueue({ update: () => true, finish() { bit.face = 'dead'; fx.shake = 6; sfx('dead'); } });
      }
      if (e.kind === 'picked' || e.kind === 'skipped') {
        if (tutorial.stage === 'next') tutorial = { stage: 'done' };
        enqueue(unloadAnimation());
        say(`lift.shape.${S.plan[S.truck].shape}`, 'talk');
        sfx('card');
      }
    }
    if (S.stage === 'late' && evs.some((x) => x.kind === 'sorted')) reaction = ['lift.late', 'talk'];
    if (feedback) {
      resolving = true;
      const settledBattery = S.battery;
      const firstDraft = tutorial.stage === 'next' && S.stage === 'draft' && S.truck === 0 && feedback.card === 'insert';
      enqueue({
        update: () => true,
        finish() {
          resolving = firstDraft;
          shownBattery = settledBattery;
          receipt = feedback;
          if (reaction) say(...reaction);
          dawn = won;
          renderUI();
        },
      });
      if (firstDraft) enqueue({
        update: (dt) => dt >= 320,
        finish() { resolving = false; renderUI(); },
      });
    }
    if (instant) finishAll();
    if (K.api.status() !== 'playing') {
      const delay = instant ? 0 : 1600;
      enqueue({ update: (dt) => dt > delay, finish() { if (K.api.status() === 'lost') fx.dark = Math.max(fx.dark, 0.01); resultShown = true; renderUI(); } });
      if (instant) finishAll();
    }
    renderUI();
  });
  // View-only randomness (sparks, confetti, shake) from a seeded stream reset on every rules event,
  // so two runs of the same moves draw the same pixels.
  let vrState = 1;
  const vr = () => { vrState = (Math.imul(vrState, 1664525) + 1013904223) >>> 0; return vrState / 4294967296; };
  function say(key, mood = 'talk', vars = {}) { line_ = { key, vars }; lift.mood = mood; lift.t0 = performance.now(); bit.talk = 0; }

  // ---------------------------------------------------------------- particles
  function spark(i, j) {
    if (still()) return;
    const n = crates.arr.length, w = slotW(n);
    for (const idx of [i, j]) {
      const cr = crates.arr[idx]; if (!cr) continue;
      const x = (cr.px ?? slotX(idx, n)) + w / 2, y = L.belt - crateH(cr.k) - 2;
      for (let k = 0; k < 2; k++) fx.particles.push({ x, y, vx: (vr() - 0.5) * 1.6, vy: -vr() * 1.6, life: 18, col: ACC });
    }
  }
  function puff(x, y) { if (still()) return; fx.particles.push({ x: x + (vr() - 0.5) * 16, y, vx: (vr() - 0.5) * 0.8, vy: -0.3 - vr() * 0.6, life: 50, col: PAPER, big: 1 }); }
  function confetti() {
    if (still()) return;
    for (let k = 0; k < 30; k++) fx.particles.push({ x: L.gauge.x + 6, y: L.gauge.y, vx: (vr() - 0.6) * 3, vy: -vr() * 2.5, life: 60, col: k % 3 ? PAPER : ACC, slip: 1 });
  }
  function popup(x, y, text, col) { if (still()) return; fx.popups.push({ x, y, text, col, t: 0 }); }

  // ---------------------------------------------------------------- drawing the live scene
  function drawLamps(now) {
    const n = L.portrait ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const bx = L.portrait ? L.W * (0.3 + i * 0.45) : L.W * (0.3 + i * 0.16);
      const sw = still() ? 0 : Math.sin(now / 1300 + i * 1.7) * 2.2;
      const cy = L.ceil + 10 + (i % 2) * 4;
      line(g, bx, L.ceil, bx + sw, cy, PAPER);
      const lx = bx + sw;
      poly(g, [[lx - 4, cy + 4], [lx + 4, cy + 4], [lx + 28, L.floor + 26], [lx - 28, L.floor + 26]], pat(g, 2, PAPER, null));
      fr(g, lx - 5, cy, 11, 4, PAPER); fr(g, lx - 4, cy + 1, 9, 2, INK); fr(g, lx - 2, cy + 4, 5, 1, PAPER);
    }
  }
  function drawTruck(now) {
    if (!L.truck) return;
    const x = L.truck.x, w = L.truck.w, y0 = L.floor - Math.round(L.H * 0.12), y1 = L.belt + 10;
    // Open trailer seen from the dock: a lit box with a darker back wall, ribbed sides and a door frame.
    fr(g, x, y0 - 3, w + 3, y1 - y0 + 6, PAPER);
    dr(g, x, y0, w, y1 - y0, 6);
    const inset = Math.round(w * 0.18), ih = Math.round((y1 - y0) * 0.22);
    dr(g, x + inset, y0 + ih, w - inset * 2, y1 - y0 - ih * 2, 2);
    line(g, x, y0, x + inset, y0 + ih, INK); line(g, x + w - 1, y0, x + w - inset, y0 + ih, INK);
    line(g, x, y1 - 1, x + inset, y1 - ih, INK); line(g, x + w - 1, y1 - 1, x + w - inset, y1 - ih, INK);
    for (let k = 1; k < 4; k++) { const yy = y0 + Math.round((ih * k) / 4); fr(g, x + Math.round((inset * k) / 4), yy, 1, y1 - y0 - 2 * (yy - y0), INK); }
    fr(g, x + w - 4, y0, 4, y1 - y0, PAPER);
    for (let k = 0; k < 4; k++) fr(g, x + w - 3, y0 + 6 + k * 10, 2, 3, INK);
    // Cargo still inside the trailer.
    const left = K.S ? Math.max(0, K.S.trucks - K.S.truck - 1) : 0;
    for (let k = 0; k < Math.min(left * 2, 12); k++) {
      const bw = 9 + (k % 3) * 2, bh = 8 + ((k * 7) % 5);
      const bx = x + inset + 2 + (k % 4) * 11, by = y1 - ih + 2 - bh - Math.floor(k / 4) * 12;
      if (bx + bw > x + w - inset) continue;
      fr(g, bx - 1, by - 1, bw + 2, bh + 2, INK); fr(g, bx, by, bw, bh, PAPER); dr(g, bx + 1, by + 1, bw - 2, bh - 2, 8, PAPER, INK); fr(g, bx + 1, by + 2, bw - 2, 1, INK);
    }
    // Wheels and hazard bumper.
    for (const wx of [x + 10, x + 26]) { disc(g, wx, y1 + 6, 5, PAPER); disc(g, wx, y1 + 6, 3, INK); }
    for (let k = 0; k < w; k += 6) fr(g, x + k, y1 + 1, 3, 3, ACC);
    // Ramp to the belt.
    poly(g, [[x + w, y1 - 2], [L.x0 - 2, L.belt], [L.x0 - 2, L.belt + 3], [x + w, y1 + 1]], PAPER);
  }
  function drawOutbound() {
    if (!L.outbound) return;
    const x = L.outbound.x, w = L.W - x - 4, top = L.floor - Math.round(L.H * 0.16);
    const S = K.S;
    fr(g, x, top, 2, L.belt - top + 14, PAPER); fr(g, x + w - 2, top, 2, L.belt - top + 14, PAPER);
    for (let lv = 0; lv < 3; lv++) {
      const y = top + lv * Math.round((L.belt + 14 - top) / 3);
      fr(g, x, y, w, 1, PAPER);
    }
    const done = S ? S.delivered : 0;
    for (let k = 0; k < Math.min(done * 3, 24); k++) {
      const lv = 2 - Math.floor(k / 8), bx = x + 3 + (k % 8) * Math.max(3, Math.floor((w - 6) / 8));
      const y = top + (lv + 1) * Math.round((L.belt + 14 - top) / 3);
      fr(g, bx, y - 6, Math.max(2, Math.floor((w - 6) / 8) - 1), 6, PAPER);
      fr(g, bx, y - 4, Math.max(2, Math.floor((w - 6) / 8) - 1), 1, INK);
    }
  }
  function drawBelt(now) {
    const y = L.belt, x0 = L.x0 - 6, x1 = L.x1 + 6;
    // Legs and rollers.
    for (let x = x0 + 4; x < x1; x += 22) { fr(g, x, y + 9, 2, L.floor + (L.H - L.floor) * 0.2 - y, PAPER); }
    fr(g, x0, y, x1 - x0, 9, PAPER);
    fr(g, x0 + 1, y + 1, x1 - x0 - 2, 7, INK);
    const off = still() ? 0 : Math.floor(now / 45) % 6;
    for (let x = x0 + 1 - off; x < x1 - 1; x += 6) fr(g, Math.max(x0 + 1, x), y + 1, 2, 1, PAPER);
    for (let x = x0 + 3; x < x1 - 3; x += 9) {
      disc(g, x + 1, y + 5, 2, PAPER); fr(g, x + 1, y + 5, 1, 1, INK);
      const a = (still() ? 0 : now / 160) + x;
      fr(g, x + 1 + Math.round(Math.cos(a)), y + 5 + Math.round(Math.sin(a)), 1, 1, INK);
    }
    for (let x = x0; x < x1; x += 8) fr(g, x, y + 9, 4, 2, ACC);
    // Gantry posts and rail.
    const gy = L.gantry;
    for (const px of [L.x0 - 12, L.x1 + 9]) {
      fr(g, px, gy, 4, y - gy, PAPER); fr(g, px + 1, gy + 1, 2, y - gy - 1, INK);
      for (let k = gy + 4; k < y; k += 8) fr(g, px + 1, k, 2, 1, PAPER);
    }
    fr(g, L.x0 - 14, gy - 3, L.x1 - L.x0 + 28, 5, PAPER);
    for (let x = L.x0 - 12; x < L.x1 + 12; x += 5) fr(g, x, gy - 2, 1, 1, INK);
    fr(g, L.x0 - 14, gy + 1, L.x1 - L.x0 + 28, 1, INK);
  }
  function drawCrate(cr, x, w, shelfLabels = false) {
    const h = crateH(cr.k);
    const y = L.belt - h - Math.round(cr.lift);
    const hot = cr.hi;
    fr(g, x, y, w, h, INK);
    if (w >= 3) {
      fr(g, x + 1, y + 1, w - 2, h - 2, hot ? ACC : PAPER);
      if (!hot && w > 4) dr(g, x + w - Math.max(2, Math.round(w / 4)) - 1, y + 1, Math.max(1, Math.round(w / 4)), h - 2, 8, INK, PAPER);
      if (w > 4 && h > 6) fr(g, x + 1, y + 3, w - 2, 1, INK);
    } else fr(g, x, y, w, h, hot ? ACC : PAPER);
    if (cr.flash > 0) { fr(g, x - 1, y - 1, w + 2, 1, ACC); cr.flash -= 1; }
    if (!shelfLabels && w >= 8 && h >= 12) {
      const label = String(cr.k);
      const tw = textW(label);
      if (tw <= w - 2) digits(g, label, x + Math.floor((w - tw) / 2), y + 5, INK);
    }
  }
  function drawShelfLabels(w) {
    // The labels line up with the crates along the belt. On narrow slots the tags alternate
    // between two rows so even two-digit weights have clear paper around them.
    crates.arr.forEach((cr, i) => {
      if (cr.wait || cr.px == null) return;
      const center = Math.round(cr.px + w / 2);
      const lower = w < 9 && i % 2 === 1;
      const y = L.belt + (lower ? 1 : -10);
      const tw = textW(cr.k);
      const x = center - Math.floor(tw / 2);
      if (lower) fr(g, center, L.belt - 4, 1, 5, PAPER);
      fr(g, x - 2, y - 1, tw + 4, 9, INK);
      fr(g, x - 1, y, tw + 2, 7, cr.hi ? ACC : PAPER);
      digits(g, cr.k, x, y + 1, INK);
    });
  }
  function drawCrates(now) {
    const n = crates.arr.length + (crates.late ? 1 : 0);
    const nn = Math.max(crates.arr.length, 1);
    const w = slotW(nn);
    const k = still() ? 1 : 0.32;
    const shelfLabels = K.S.stage === 'late' || !!crates.late;
    crates.arr.forEach((cr, i) => {
      const tx = slotX(i, crates.arr.length);
      if (cr.wait) return;
      if (cr.px == null) cr.px = tx;
      cr.px += (tx - cr.px) * k;
      if (Math.abs(tx - cr.px) < 0.5) cr.px = tx;
      cr.lift = still() ? (cr.hi ? 2 : 0) : Math.max(cr.hi ? 2 : 0, cr.lift * 0.8 - 0.05);
      if (cr.drop) cr.lift = 4 + Math.sin(now / 60 + i) * 3;
      drawCrate(cr, Math.round(cr.px), w, shelfLabels);
    });
    for (const cr of crates.out) if (cr.px < L.W) drawCrate(cr, Math.round(cr.px), crates.outW || w);
    if (shelfLabels) drawShelfLabels(w);
    if (crates.late) {
      const cr = crates.late;
      cr.px += ((cr.tx ?? cr.px) - cr.px) * k;
      cr.y += (L.gantry + 8 - cr.y) * k;
      const h = Math.max(12, Math.round(crateH(cr.k) * 0.32));
      const carryW = Math.max(12, w);
      const x = Math.round(cr.px - carryW / 2), y = Math.round(cr.y);
      line(g, cr.px, L.gantry + 2, cr.px, y, PAPER);
      fr(g, x, y, carryW, h, INK); fr(g, x + 1, y + 1, carryW - 2, h - 2, ACC);
      digits(g, cr.k, x + Math.floor((carryW - textW(cr.k)) / 2), y + 4, INK);
    }
    return n;
  }
  function drawBit(now) {
    const tick = (ms) => (still() ? 0 : Math.floor(now / ms));
    const n = crates.arr.length || 1, w = slotW(n);
    if (bit.arms) {
      const [a, b] = bit.arms;
      const xa = slotX(Math.max(0, a), n), xb = slotX(Math.max(0, b), n);
      bit.tx = (xa + xb) / 2 + w / 2;
    } else if (!bit.tx) bit.tx = (L.x0 + L.x1) / 2;
    else if (!queue.length) bit.tx = still() ? (L.x0 + L.x1) / 2 : bit.tx + ((L.x0 + L.x1) / 2 - bit.tx) * 0.02;
    bit.x += (bit.tx - bit.x) * (still() ? 1 : 0.25);
    const bob = still() ? 0 : Math.round(Math.sin(now / 420) * 1.2);
    const big = L.portrait ? 0.85 : 1;
    const bw = Math.round(30 * big), bh = Math.round(22 * big);
    const x = Math.round(bit.x - bw / 2), gy = L.gantry;
    const y = gy + 6 + bob + (bit.face === 'dead' ? 6 : 0);
    // Trolley on the rail.
    fr(g, x + bw / 2 - 7, gy - 6, 14, 5, PAPER); fr(g, x + bw / 2 - 6, gy - 5, 12, 3, INK);
    disc(g, x + bw / 2 - 4, gy - 6, 1, PAPER); disc(g, x + bw / 2 + 4, gy - 6, 1, PAPER);
    fr(g, x + bw / 2 - 1, gy + 1, 2, y - gy, PAPER);
    // Arms reach down to the two crates on the scale.
    const reach = (idx, side) => {
      const cr = crates.arr[idx];
      const tx = (cr ? cr.px : slotX(idx, n)) + w / 2;
      const ty = L.belt - crateH(cr ? cr.k : 50) - (cr ? Math.round(cr.lift) : 0) - 2;
      const sx = x + (side < 0 ? 2 : bw - 3), sy = y + bh - 4;
      const mx = (sx + tx) / 2 + side * 6, my = Math.min(sy, ty) + (ty - sy) * 0.35;
      line(g, sx, sy, mx, my, PAPER); line(g, mx, my, tx, ty, PAPER);
      fr(g, tx - 2, ty - 1, 5, 1, PAPER); fr(g, tx - 2, ty - 1, 1, 3, PAPER); fr(g, tx + 2, ty - 1, 1, 3, PAPER);
    };
    if (bit.arms && crates.arr.length) { reach(bit.arms[0], -1); if (bit.arms[1] !== bit.arms[0]) reach(bit.arms[1], 1); }
    else {
      for (const side of [-1, 1]) {
        const sx = x + (side < 0 ? 1 : bw - 2), sy = y + bh - 6;
        line(g, sx, sy, sx + side * 4, sy + 7, PAPER); line(g, sx + side * 4, sy + 7, sx + side * 1, sy + 11, PAPER);
      }
    }
    // Body: a boxy head with a screen face, an antenna and a battery on the back.
    fr(g, x - 1, y - 1, bw + 2, bh + 2, INK);
    fr(g, x, y, bw, bh, PAPER);
    fr(g, x + 1, y + bh - 3, bw - 2, 2, INK);
    dr(g, x + 1, y + bh - 3, bw - 2, 2, 8, PAPER, INK);
    const sx = x + 3, sy = y + 3, sw = bw - 6, sh = bh - 8;
    const dead = bit.face === 'dead';
    fr(g, sx, sy, sw, sh, dead ? INK : (bit.face === 'panic' && tick(120) % 2 ? ACC : INK));
    if (dead) dr(g, sx, sy, sw, sh, 2 + (tick(90) % 3));
    // Antenna light pulses accent while working.
    const ax = x + bw - 6;
    fr(g, ax, y - 6, 1, 5, PAPER);
    fr(g, ax - 1, y - 8, 3, 3, (bit.face === 'work' || bit.face === 'panic') && tick(150) % 2 ? ACC : PAPER);
    // Battery pack on the side shows the live charge.
    const cap = K.S ? Math.max(1, K.S.batteryStart * 2) : 100;
    const lvl = Math.max(0, Math.min(1, shownBattery / cap));
    fr(g, x - 6, y + 4, 5, 12, PAPER); fr(g, x - 5, y + 5, 3, 10, INK);
    fr(g, x - 5, y + 5 + Math.round(10 * (1 - lvl)), 3, Math.round(10 * lvl), ACC);
    // Face.
    const eye = (ex, ey, kind) => {
      const col = bit.face === 'panic' && tick(120) % 2 ? INK : PAPER;
      if (kind === 'blink') fr(g, ex, ey + 2, 3, 1, col);
      else if (kind === 'happy') { fr(g, ex, ey + 1, 1, 1, col); fr(g, ex + 1, ey, 1, 1, col); fr(g, ex + 2, ey + 1, 1, 1, col); }
      else if (kind === 'wide') fr(g, ex - 1, ey - 1, 4, 4, col);
      else if (kind === 'x') { fr(g, ex, ey, 1, 1, PAPER); fr(g, ex + 2, ey, 1, 1, PAPER); fr(g, ex + 1, ey + 1, 1, 1, PAPER); fr(g, ex, ey + 2, 1, 1, PAPER); fr(g, ex + 2, ey + 2, 1, 1, PAPER); }
      else if (kind === 'squint') fr(g, ex, ey + 1, 3, 2, col);
      else fr(g, ex, ey, 2, 3, col);
    };
    const blink = !still() && Math.floor(now / 100) % 34 === 0;
    const look = bit.arms ? Math.sign((bit.tx - bit.x)) : 0;
    const kind = dead ? 'x' : bit.face === 'happy' ? 'happy' : bit.face === 'panic' ? 'wide' : bit.face === 'work' ? 'squint' : blink ? 'blink' : 'open';
    eye(sx + Math.round(sw * 0.25) + look, sy + Math.round(sh / 2) - 2, kind);
    eye(sx + Math.round(sw * 0.62) + look, sy + Math.round(sh / 2) - 2, kind);
    if (bit.face === 'happy') fr(g, sx + Math.round(sw / 2) - 2, sy + sh - 2, 4, 1, PAPER);
    if (bit.face === 'panic') { fr(g, x + bw + 1, y + 2 + (tick(80) % 4), 1, 2, PAPER); fr(g, x - 3, y + 6 + (tick(70) % 3), 1, 2, PAPER); }
  }
  function drawLift(now) {
    const s = L.portrait ? 0.8 : 1;
    const bx = L.lift.x, by = L.lift.y;
    const pivot = bx + 34;
    if (L.lift.flip) { g.save(); g.translate(pivot * 2, 0); g.scale(-1, 1); }
    const t0 = (now - lift.t0) / 1000;
    let hop = 0;
    if (!still() && lift.mood === 'cheer' && t0 < 1.2) hop = Math.round(Math.abs(Math.sin(t0 * 9)) * 4 * (1.2 - t0));
    const idle = still() ? 0 : Math.round(Math.sin(now / 700) * 0.8);
    const y = by - hop;
    const W_ = Math.round(46 * s), cabH = Math.round(20 * s), chH = Math.round(13 * s);
    // Mast and forks at the front (right side), lifted when worried.
    const forkUp = lift.mood === 'worry' && (still() || t0 < 2) ? 10 : 2;
    const mastX = bx + W_ + 1;
    fr(g, mastX, y - chH - cabH - 18, 4, chH + cabH + 18, PAPER); fr(g, mastX + 1, y - chH - cabH - 17, 2, chH + cabH + 16, INK);
    for (let k = y - chH - cabH - 14; k < y; k += 6) fr(g, mastX + 1, k, 2, 1, PAPER);
    fr(g, mastX + 4, y - 3 - forkUp, Math.round(16 * s), 2, PAPER);
    fr(g, mastX + 4, y - 9 - forkUp, 2, 8, PAPER);
    // Chassis with hazard stripes, wheels.
    fr(g, bx - 1, y - chH - 1, W_ + 2, chH + 2, INK);
    fr(g, bx, y - chH, W_, chH, PAPER);
    for (let k = 2; k < W_ - 2; k += 6) { fr(g, bx + k, y - chH + 2, 3, 3, ACC); }
    dr(g, bx + 1, y - chH + 6, W_ - 2, chH - 7, 6, INK, PAPER);
    for (const wx of [bx + 9, bx + W_ - 9]) { disc(g, wx, y + 1, 5, INK); disc(g, wx, y + 1, 4, PAPER); disc(g, wx, y + 1, 2, INK); fr(g, wx + (still() ? 1 : Math.round(Math.cos(now / 200))), y + 1, 1, 1, PAPER); }
    // Cab with a visor face and a hard hat.
    const cx = bx + Math.round(6 * s), cw = Math.round(30 * s), cy = y - chH - cabH + idle;
    fr(g, cx - 1, cy - 1, cw + 2, cabH + 2, INK);
    fr(g, cx, cy, cw, cabH, PAPER);
    fr(g, cx + 3, cy + 4, cw - 6, cabH - 9, INK);
    // Hard hat.
    fr(g, cx + 3, cy - 6, cw - 6, 6, PAPER); fr(g, cx, cy - 1, cw, 2, PAPER); fr(g, cx + 4, cy - 5, cw - 8, 1, INK);
    // Eyes and mouth: chatty while a line is fresh.
    const talking = !still() && (now - lift.t0) < 1600 && Math.floor(now / 110) % 2;
    const ey = cy + 6;
    if (lift.mood === 'worry' && (still() || t0 < 2)) { fr(g, cx + 7, ey + 1, 4, 1, PAPER); fr(g, cx + cw - 11, ey + 1, 4, 1, PAPER); fr(g, cx + 6, ey - 1, 2, 1, PAPER); fr(g, cx + cw - 8, ey - 1, 2, 1, PAPER); }
    else if (lift.mood === 'cheer' && (still() || t0 < 2)) { fr(g, cx + 7, ey + 1, 1, 1, PAPER); fr(g, cx + 8, ey, 2, 1, PAPER); fr(g, cx + 10, ey + 1, 1, 1, PAPER); fr(g, cx + cw - 11, ey + 1, 1, 1, PAPER); fr(g, cx + cw - 10, ey, 2, 1, PAPER); fr(g, cx + cw - 8, ey + 1, 1, 1, PAPER); }
    else { fr(g, cx + 8, ey, 2, 3, PAPER); fr(g, cx + cw - 10, ey, 2, 3, PAPER); }
    fr(g, cx + Math.round(cw / 2) - 3, cy + cabH - 7, 6, talking ? 2 : 1, PAPER);
    // Warning beacon on the hat.
    fr(g, cx + Math.round(cw / 2) - 1, cy - 9, 3, 3, !still() && Math.floor(now / 400) % 2 ? ACC : PAPER);
    if (L.lift.flip) g.restore();
    const hx = L.lift.flip ? pivot * 2 - (cx + cw / 2) : cx + cw / 2;
    return { hx, hy: cy - 10, right: L.lift.flip ? pivot * 2 - bx : bx + W_ + 22 };
  }
  function drawGauge(now) {
    const { x, y, h } = L.gauge;
    const w = L.portrait ? 14 : 16;
    fr(g, x + Math.round(w / 2) - 3, y - 3, 6, 3, PAPER);
    fr(g, x - 1, y - 1, w + 2, h + 2, PAPER);
    fr(g, x, y, w, h, INK);
    const cap = K.S ? Math.max(1, K.S.batteryStart * 2) : 100;
    const lvl = Math.max(0, Math.min(1, shownBattery / cap));
    const cells = 8;
    for (let k = 0; k < cells; k++) {
      const cy = y + h - 2 - Math.round(((k + 1) * (h - 3)) / cells);
      const ch = Math.round((h - 3) / cells) - 1;
      const on = (k + 1) / cells <= lvl + 0.0625;
      const low = lvl < 0.18;
      fr(g, x + 2, cy + 1, w - 4, ch, on ? (low && !still() && Math.floor(now / 250) % 2 ? PAPER : ACC) : INK);
      if (!on) dr(g, x + 2, cy + 1, w - 4, ch, 2);
    }
    // Bolt.
    const bx = x + Math.round(w / 2);
    line(g, bx + 1, y + 4, bx - 2, y + 9, INK); line(g, bx - 2, y + 9, bx + 2, y + 9, INK); line(g, bx + 2, y + 9, bx - 1, y + 14, INK);
    // Charge number under the gauge.
    const val = Math.max(0, Math.round(shownBattery));
    digits(g, val, x + Math.round((w - textW(val)) / 2), y + h + 4, PAPER);
    // Cable to the robot's rail.
    line(g, x + w / 2, y + h + 10, x + w / 2, L.gantry - 4, PAPER);
  }
  function drawEffects(now) {
    for (const p of fx.particles) {
      if (!still()) { p.x += p.vx; p.y += p.vy; p.vy += p.slip ? 0.05 : p.big ? -0.01 : 0.12; if (p.slip) p.vx *= 0.97; }
      p.life -= still() ? 100 : 1;
      if (p.big) dr(g, p.x - 2, p.y - 2, 5, 5, 6, PAPER, null);
      else if (p.slip) fr(g, p.x, p.y, 2, 1, p.col);
      else fr(g, p.x, p.y, 1, 1, p.col);
    }
    fx.particles = fx.particles.filter((p) => p.life > 0);
    for (const p of fx.popups) {
      p.t += still() ? 100 : 1;
      const yy = Math.round(p.y - Math.min(14, p.t * 0.4));
      const tw = textW(p.text, 2);
      fr(g, p.x - tw / 2 - 2, yy - 2, tw + 4, 14, INK);
      digits(g, p.text, p.x - tw / 2, yy, p.col, 2);
    }
    fx.popups = fx.popups.filter((p) => p.t < 70);
    if (K.api.status() === 'lost') {
      fx.dark = Math.min(1, fx.dark + (still() ? 1 : 0.02));
      dr(g, 0, 0, L.W, L.H, Math.round(fx.dark * 11), INK, null);
    } else fx.dark = 0;
  }
  function drawDawn() {
    if (!dawn) return;
    fx.dawn = Math.min(1, fx.dawn + (still() ? 1 : 0.02));
    dr(g, 0, 0, L.W, Math.round(L.ceil + (L.floor - L.ceil) * fx.dawn), Math.round(fx.dawn * 2), PAPER, null);
  }

  let liftHead = { hx: 0, hy: 0 };
  let last = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (!K.S) return;
    if (fx.hitstop > 0 && !still()) { fx.hitstop -= now - (last || now); last = now; return; }
    last = now;
    tickQueue(now);
    const shake = still() ? 0 : fx.shake;
    fx.shake = Math.max(0, fx.shake - 0.25);
    g.setTransform(1, 0, 0, 1, Math.round((vr() - 0.5) * shake), Math.round((vr() - 0.5) * shake));
    g.drawImage(backdrop, 0, 0);
    drawDawn();
    drawLamps(now);
    drawTruck(now);
    drawOutbound();
    drawBelt(now);
    drawCrates(now);
    drawBit(now);
    liftHead = drawLift(now);
    drawGauge(now);
    drawEffects(now);
    g.setTransform(1, 0, 0, 1, 0, 0);
    placeFloating();
    fades(now);
    updateMeter();
  }

  // Fades run on the frame clock rather than CSS transitions, so a paused or throttled page shows
  // exactly the frame its clock says. They step through four opacity classes (a 1-bit look has no
  // smooth alpha anyway); reduced motion snaps them.
  const fadeOp = new WeakMap();
  function step(el, v) {
    const k = Math.round(Math.max(0, Math.min(1, v)) * 4);
    if (el.dataset.op === String(k)) return;
    el.dataset.op = String(k);
    for (let i = 0; i <= 4; i++) el.classList.toggle(`op${i}`, i === k);
  }
  function fadeTo(el, target, dt) {
    const cur = still() ? target : fadeOp.get(el) ?? target;
    const next = cur < target ? Math.min(target, cur + dt / 125) : Math.max(target, cur - dt / 125);
    fadeOp.set(el, next);
    step(el, next);
  }
  let fadeLast = 0;
  function fades(now) {
    const dt = Math.max(0, Math.min(100, now - (fadeLast || now))); fadeLast = now;
    const b = $('bubble'), r = $('receipt');
    fadeTo(b, b.classList.contains('gone') ? 0 : 1, dt);
    fadeTo(r, r.classList.contains('show') ? 1 : 0, dt);
    [...hand.children, ...beltMethods.children].forEach((c, i) => {
      const k = still() ? 1 : Math.max(0, Math.min(1, (now - dealAt - i * 60) / 440));
      step(c, 0.25 + 0.75 * (1 - (1 - k) ** 2));
    });
  }


  // ---------------------------------------------------------------- DOM: HUD, cards, prompts, result
  const hand = $('hand');
  const beltControls = $('belt-controls'), beltMethods = $('belt-methods'), lateCrate = $('late-crate');
  let handSig = '', dealAt = -1e9;
  const dockTitle = $('docktitle');
  function cardButton(id, cls) {
    const b = document.createElement('button');
    b.className = `ga-button card ${cls || ''}`;
    b.setAttribute('data-ga-action', id);
    return b;
  }
  function iconCanvas(kind) {
    const c = document.createElement('canvas');
    c.width = 48; c.height = 14;
    const x = c.getContext('2d');
    fr(x, 0, 0, 48, 14, PAPER);
    const bar = (i, h, col = INK) => fr(x, 2 + i * 5, 13 - h, 4, h, col);
    const icons = {
      insert: () => { [2, 4, 6, 9, 11].forEach((h, i) => bar(i, h)); bar(5, 7, ACC); line(x, 30, 3, 24, 3, INK); line(x, 24, 3, 26, 1, INK); bar(6, 13); bar(7, 12); },
      merge: () => { [3, 7, 11].forEach((h, i) => bar(i, h)); [2, 6, 10].forEach((h, i) => bar(i + 4, h)); fr(x, 17, 2, 3, 1, ACC); fr(x, 37, 2, 3, 1, ACC); line(x, 18, 2, 24, 8, ACC); line(x, 38, 2, 26, 8, ACC); },
      quick: () => { [3, 9, 2, 6].forEach((h, i) => bar(i, h)); bar(4, 13, ACC); [5, 11, 4].forEach((h, i) => bar(i + 5, h)); },
      heap: () => { disc(x, 24, 3, 2, ACC); for (const [a, b] of [[17, 7], [31, 7], [12, 11], [21, 11], [27, 11], [36, 11]]) disc(x, a, b, 1, INK); line(x, 24, 3, 17, 7, INK); line(x, 24, 3, 31, 7, INK); },
      count: () => { for (let i = 0; i < 6; i++) { fr(x, 2 + i * 8, 5, 1, 8, INK); fr(x, 2 + i * 8, 12, 7, 1, INK); fr(x, 8 + i * 8, 5, 1, 8, INK); for (let d = 0; d < (i % 3) + 1; d++) fr(x, 4 + i * 8, 10 - d * 2, 2, 1, i === 2 ? ACC : INK); } },
      runs: () => { [2, 5, 8, 11].forEach((h, i) => bar(i, h)); [3, 6, 9].forEach((h, i) => bar(i + 5, h, i === 0 ? ACC : INK)); },
      bubble: () => { [6, 9, 3, 11].forEach((h, i) => bar(i, h)); bar(1, 9, ACC); bar(2, 3, ACC); ring(x, 30, 4, 2, INK); ring(x, 36, 7, 1, INK); ring(x, 42, 3, 2, INK); },
      select: () => { [8, 3, 11, 6, 2].forEach((h, i) => bar(i, h, h === 2 ? ACC : INK)); ring(x, 38, 6, 4, INK); line(x, 41, 9, 45, 13, INK); },
      rquick: () => { [3, 9, 2].forEach((h, i) => bar(i, h)); bar(3, 7, ACC); [11, 4, 8].forEach((h, i) => bar(i + 4, h)); fr(x, 38, 2, 8, 8, INK); fr(x, 39, 3, 6, 6, PAPER); fr(x, 40, 4, 1, 1, INK); fr(x, 43, 7, 1, 1, INK); fr(x, 41, 5, 2, 2, ACC); },
      redraw: () => { for (let i = 0; i < 3; i++) { fr(x, 12 + i * 8, 2 + i, 8, 10, INK); fr(x, 13 + i * 8, 3 + i, 6, 8, PAPER); } fr(x, 30, 7, 6, 1, ACC); },
      binary: () => { for (let i = 0; i < 9; i++) bar(i, 2 + i); line(x, 23, 0, 23, 13, ACC); line(x, 33, 0, 33, 13, ACC); },
      left: () => { for (let i = 0; i < 9; i++) bar(i, 2 + i, i < 3 ? ACC : INK); },
      right: () => { for (let i = 0; i < 9; i++) bar(i, 2 + i, i > 5 ? ACC : INK); },
      slots: () => { fr(x, 2, 11, 44, 2, INK); for (let i = 0; i < 8; i++) fr(x, 3 + i * 5, 9, 4, 1, i > 4 ? ACC : INK); },
      bins: () => icons.count(),
      charge: () => { fr(x, 16, 2, 16, 11, INK); fr(x, 17, 3, 14, 9, ACC); fr(x, 32, 5, 2, 5, INK); },
      scrap: () => { fr(x, 18, 2, 12, 10, INK); fr(x, 19, 3, 10, 8, PAPER); line(x, 16, 1, 32, 13, ACC); line(x, 32, 1, 16, 13, ACC); },
    };
    (icons[kind] || icons.redraw)();
    return c;
  }
  function addParts(b, icon, name, hint, badge, warn) {
    if (icon) b.append(iconCanvas(icon));
    const n = document.createElement('span'); n.className = 'name'; n.textContent = name; b.append(n);
    if (hint) { const h = document.createElement('span'); h.className = 'hint'; h.textContent = hint; b.append(h); }
    if (badge) { const s = document.createElement('span'); s.className = `badge${warn ? ' warn' : ''}`; s.textContent = badge; b.append(s); }
  }
  function cardBadge(card, S) {
    const n = S.keys.length;
    if (card === 'merge' || card === 'runs') {
      const fit = n <= S.slots;
      return [t(fit ? 'card.space' : 'card.nospace', { n, slots: S.slots }), !fit];
    }
    if (card === 'count') { const fit = AL.fits('count', S.keys, S); return [t(fit ? 'card.binsok' : 'card.nobins', { bins: S.bins }), !fit]; }
    return [t('card.inplace'), false];
  }
  function renderUI() {
    const S = K.S;
    if (!S) return;
    const st = K.api.status();
    $('goal').textContent = t('goal', { trucks: S.trucks });
    $('titlecard').classList.toggle('small', S.turn > 0);
    const T = S.plan[Math.min(S.truck, S.plan.length - 1)];
    const info = (text, cls) => { const e = document.createElement('span'); e.textContent = text; if (cls) e.className = cls; return e; };
    $('truckinfo').replaceChildren(info(t('hud.truck', { i: Math.min(S.truck + 1, S.trucks), n: S.trucks }), 'truck'),
      info(' · ', 'dot'), info(t('hud.crates', { n: S.keys.length }), 'line'), info(' · ', 'dot'), info(t(`shape.${T.shape}`), 'line'));
    hand.replaceChildren();
    beltMethods.replaceChildren();
    const canChoose = st === 'playing' && !resolving;
    const sig = canChoose ? K.api.legalActions().map((a) => a.id).join(',') : st;
    if (sig !== handSig) { handSig = sig; dealAt = performance.now(); }
    dockTitle.textContent = '';
    beltControls.hidden = !canChoose || S.stage !== 'late';
    if (canChoose) {
      for (const a of K.api.legalActions()) {
        if (a.type === 'sort') {
          const b = cardButton(a.id);
          const [badge, warn] = cardBadge(a.card, S);
          addParts(b, a.card, t(`card.${a.card}.name`), t(`card.${a.card}.hint`, { bins: S.bins }), badge, warn);
          hand.append(b);
        } else if (a.id === 'redraw') {
          const b = cardButton(a.id, 'pass'); addParts(b, null, t('action.redraw')); hand.append(b);
        } else if (a.type === 'slot') {
          const how = a.id.slice(5);
          const b = cardButton(a.id, 'tool');
          addParts(b, how, t(`tool.${how}`), t(`tool.${how}.hint`));
          b.setAttribute('data-ga-world-object', '');
          beltMethods.append(b);
        } else if (a.id === 'hold') {
          const b = cardButton(a.id, 'pass'); addParts(b, null, t('action.hold')); hand.append(b);
        } else if (a.type === 'pick') {
          const o = a.offer;
          const b = cardButton(a.id);
          if (o.startsWith('add-')) { const c = o.slice(4); addParts(b, c, t('offer.add', { card: t(`card.${c}.name`) }), t(`card.${c}.hint`, { bins: S.bins })); }
          else if (o.startsWith('scrap-')) { const c = o.slice(6); addParts(b, 'scrap', t('offer.scrap', { card: t(`card.${c}.name`) }), t('offer.scrap.hint')); }
          else addParts(b, o, t(`offer.${o}`), t(`offer.${o}.hint`));
          hand.append(b);
        } else if (a.id === 'skip') {
          const b = cardButton(a.id, 'pass'); addParts(b, null, t('action.skip')); hand.append(b);
        }
      }
      if (S.stage === 'draft' && !(tutorial.stage === 'next' && S.truck === 0)) dockTitle.textContent = t('draft.title');
    }
    if (!beltControls.hidden) {
      const k = T.late.length - S.lateQueue.length + 1, w = S.lateQueue[0];
      lateCrate.firstElementChild.textContent = t('late.crate', { k });
      lateCrate.lastElementChild.textContent = w;
      lateCrate.setAttribute('aria-label', t('late.title', { k, w }));
      beltMethods.setAttribute('aria-label', t('lift.late'));
    }
    // Tutorial prompts appear with their controls, after the first delivery receipt.
    const prompt = $('prompt');
    prompt.hidden = true;
    if (canChoose && tutorial.stage === 'first' && S.turn === 0 && S.hand.includes('insert')) {
      prompt.hidden = false; prompt.setAttribute('data-ga-prompt', 'sort-insert'); prompt.textContent = t('tutorial.first');
    } else if (canChoose && tutorial.stage === 'next' && S.stage === 'draft' && S.truck === 0) {
      prompt.hidden = false; prompt.setAttribute('data-ga-prompt', 'pick-0'); prompt.textContent = t('tutorial.next');
    }
    // Lift's line.
    $('bubble').textContent = t(line_.key, line_.vars);
    // Receipt.
    const confirm = $('confirm'), main = $('receipt-main'), detail = $('receipt-detail');
    const firstReceipt = receipt && S.truck === 0 && S.stage === 'draft' && tutorial.stage === 'next' &&
      tutorial.card === 'insert' && tutorial.pay != null;
    confirm.hidden = !firstReceipt;
    main.hidden = !receipt || !!firstReceipt;
    detail.hidden = receipt?.lower == null;
    if (!confirm.hidden) confirm.textContent = t('confirm.first', { cost: tutorial.cost, pay: tutorial.pay });
    if (!main.hidden) main.textContent = t(receipt.key, { card: receipt.card && t(`card.${receipt.card}.name`), cost: receipt.cost });
    if (!detail.hidden) detail.textContent = t('receipt.min', { lower: receipt.lower });
    // Result.
    const res = $('result');
    res.hidden = !(st !== 'playing' && resultShown);
    res.classList.toggle('victory', st === 'won');
    $('bubble').hidden = !res.hidden && st === 'won';
    if (!res.hidden) {
      $('result-title').textContent = t(st === 'won' ? 'result.won' : 'result.lost');
      const lines = [t('result.trucks', { d: S.delivered, n: S.trucks }), t('result.spent', { s: S.spent }), t('result.left', { b: S.battery })];
      if (S.best) lines.push(t('result.best', { card: t(`card.${S.best.card}.name`), n: S.best.n, cost: S.best.cost }));
      if (S.worst && S.worst !== S.best && S.worst.card !== S.best?.card) lines.push(t('result.worst', { card: t(`card.${S.worst.card}.name`), n: S.worst.n, cost: S.worst.cost }));
      $('result-lines').replaceChildren(...lines.map((text) => { const li = document.createElement('li'); li.textContent = text; return li; }));
    }
    const lang = $('lang');
    lang.href = `?${new URLSearchParams({ ...Object.fromEntries(params), lang: t.lang === 'zh-CN' ? 'en' : 'zh-CN' })}`;
    updateMeter(true);
  }
  let meterShown = null;
  function updateMeter(force) {
    const v = Math.max(0, Math.round(shownBattery));
    if (!force && v === meterShown) return;
    meterShown = v;
    const m = $('meter');
    m.textContent = t('hud.battery', { b: v });
    m.classList.toggle('low', v < 15);
  }
  function placeFloating() {
    const s = view.s;
    const p = $('prompt');
    let promptTop = Infinity;
    if (!p.hidden) {
      const key = p.getAttribute('data-ga-prompt');
      const target = document.querySelector(`[data-ga-action="${key}"]`);
      if (target) {
        // The prompt points down at the card it names.
        const r = target.getBoundingClientRect();
        const half = p.offsetWidth / 2 + 8;
        // Keep clear of a pass button (redraw / wait) sitting beside the prompt's row.
        const pass = target.classList.contains('pass') ? null : hand.querySelector('.pass');
        const pr = pass?.getBoundingClientRect();
        const beside = pr && pr.bottom > r.top - p.offsetHeight && pr.top < r.top + 8 && pr.left > r.left;
        const right = beside ? pr.left - 6 - (half - 8) : innerWidth - half;
        p.style.left = `${Math.round(Math.max(half, Math.min(right, r.left + r.width / 2)))}px`;
        // Rest on the card's top padding (never on its content) so the hint stays right at the card.
        const inset = target.firstElementChild ? Math.max(0, target.firstElementChild.getBoundingClientRect().top - r.top - 2) : 0;
        p.style.top = `${Math.round(r.top + inset)}px`;
        promptTop = r.top + inset - p.offsetHeight;
      }
    }
    // Lift's speech: beside the forklift on the right in landscape; on a phone it sits right of
    // the forklift, and steps aside while a tutorial prompt is speaking for it.
    const b = $('bubble');
    const atShelf = !beltControls.hidden;
    const shelfSide = L.lift.flip && atShelf;
    let hidden = resolving || (view.portrait ? !p.hidden : resultShown);
    b.classList.toggle('right', !!L.lift.flip);
    b.classList.toggle('side', view.portrait);
    b.classList.toggle('shelf-side', !!shelfSide);
    // The bubble follows the forklift's bob, so it moves by transform only: a per-frame left/top
    // change re-lays out the page and makes the browser re-run hover hit tests under the pointer.
    let bx, by;
    if (shelfSide) {
      const shelfBottom = (L.belt + 9) * s;
      bx = Math.min(innerWidth - b.offsetWidth - 8, (L.x1 + 8) * s);
      by = Math.max(shelfBottom, liftHead.hy * s - b.offsetHeight);
    } else if (L.lift.flip) {
      bx = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, liftHead.hx * s + 30 - b.offsetWidth));
      by = Math.min(liftHead.hy * s - 10, promptTop - 12);
    } else if (view.portrait) {
      const dockTop = ($('docktitle').textContent ? $('docktitle') : $('hand')).getBoundingClientRect().top;
      bx = Math.min(innerWidth - b.offsetWidth - 8, liftHead.right * s + 6);
      const clearBelt = atShelf ? beltMethods.getBoundingClientRect().bottom + 8 : (L.belt + 14) * s;
      by = Math.min(Math.max(clearBelt, liftHead.hy * s), dockTop - b.offsetHeight - 10);
      if (atShelf && by < clearBelt) hidden = true;
    } else {
      bx = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, liftHead.hx * s - 24));
      by = Math.max(b.offsetHeight + 90, liftHead.hy * s - 10);
    }
    const up = view.portrait || shelfSide ? '' : ' translate(0, -100%)';
    const move = `translate(${Math.round(bx)}px, ${Math.round(by)}px)${up}`;
    if (b.style.transform !== move) b.style.transform = move;
    b.classList.toggle('gone', hidden);
    // A single receipt follows the visible charge payout.
    const show = !!receipt && !(resultShown && K.api.status() === 'won');
    const r = $('receipt');
    r.classList.toggle('show', show);
    if (show) {
      const hud = view.portrait ? $('hud') : $('titlecard');
      r.style.top = `${Math.round(hud.getBoundingClientRect().bottom + 4)}px`;
      r.style.left = view.portrait ? '50%' : '16px';
      r.style.transform = view.portrait ? 'translateX(-50%)' : 'none';
    }
  }

  // ---------------------------------------------------------------- sound (synthesised, starts on first touch)
  let audio = null;
  function sfx(kind, k = 50) {
    if (!audio || audio.state !== 'running' || still()) return;
    const now = audio.currentTime;
    const tone = (freq, dur, type = 'square', vol = 0.04, slide = 0) => {
      const o = audio.createOscillator(), v = audio.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, now);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), now + dur);
      v.gain.setValueAtTime(vol, now); v.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      o.connect(v).connect(audio.destination); o.start(now); o.stop(now + dur + 0.02);
    };
    if (kind === 'tick') tone(220 + k * 6, 0.035, 'square', 0.025);
    else if (kind === 'good') { tone(523, 0.12, 'square', 0.04); setTimeout(() => tone(784, 0.16, 'square', 0.04), 90); }
    else if (kind === 'ok') tone(440, 0.1, 'triangle', 0.05);
    else if (kind === 'pay') { tone(660, 0.08, 'square', 0.03); setTimeout(() => tone(990, 0.1, 'square', 0.03), 70); }
    else if (kind === 'spill') tone(180, 0.35, 'sawtooth', 0.05, -120);
    else if (kind === 'dead') tone(300, 0.9, 'sawtooth', 0.06, -260);
    else if (kind === 'belt') tone(90, 0.25, 'triangle', 0.04, 30);
    else if (kind === 'card' || kind === 'cards') tone(1200, 0.03, 'square', 0.02);
  }
  // Build the (suspended) context at load: its first construction can block the main thread for
  // hundreds of ms, which must not land inside the first frames after the player's first click.
  try { audio = new AudioContext(); } catch { audio = null; }
  addEventListener('pointerdown', () => { if (audio?.state === 'suspended') audio.resume().catch(() => {}); });

  // ---------------------------------------------------------------- input
  lateCrate.addEventListener('click', () => beltMethods.querySelector('button')?.focus());
  document.body.addEventListener('click', (e) => {
    const el = e.target.closest('[data-ga-action]');
    if (el) { K.api.step(el.getAttribute('data-ga-action')); return; }
    if (e.target.closest('#btn-next')) { seed += 1; K.api.reset(seed); return; }
    if (e.target.closest('#btn-retry')) { K.api.reset(seed); return; }
  });
  $('lang').addEventListener('click', async (e) => {
    e.preventDefault();
    t = await window.GAI18nLoad(t.lang === 'zh-CN' ? 'en' : 'zh-CN');
    const q = new URLSearchParams(location.search); q.set('lang', t.lang);
    history.replaceState(null, '', `?${q}`);
    renderUI();
  });
  addEventListener('resize', () => { resize(); renderUI(); });
  motionQuery.addEventListener?.('change', () => renderUI());

  let seed = Number(params.get('seed')) || 1;
  resize();
  K.api.reset(seed);
  bit.x = bit.tx = (L.x0 + L.x1) / 2;
  window.__GA__ = K.api;
  renderUI();
  requestAnimationFrame(frame);
})();
