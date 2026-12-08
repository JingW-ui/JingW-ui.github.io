// Truss Me! view. Isometric 16-bit pixel art: everything is drawn into a low-resolution buffer with
// integer pixels and scaled up without smoothing. The rules never wait for the view; the truck test
// replays the rules' own force solver frame by frame.
(async function () {
  const t = await window.GAI18n;
  const R = window.GAME_RULES, L = R.lib;
  const K = window.GAKernel(R);
  const params = new URLSearchParams(location.search);
  const FAST = params.has('fast');
  const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const AUDIO = window.GAAudio;

  // ---------- art ----------
  const atlasImg = new Image();
  atlasImg.src = 'assets/art/sprites.png';
  const [atlas] = await Promise.all([
    fetch('assets/art/sprites.json').then((r) => r.json()),
    atlasImg.decode(),
  ]);

  // Palette: ten pack roles, every other shade is mixed from them.
  const css = getComputedStyle(document.documentElement);
  const role = (n) => css.getPropertyValue(`--ga-${n}`).trim();
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, k) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * k));
  const R0 = Object.fromEntries(['sky', 'surface', 'ink', 'accent', 'danger', 'success', 'mid', 'night', 'ground'].map((n) => [n, role(n)]));
  const C = {
    ink: R0.ink, cream: R0.surface, accent: R0.accent, red: R0.danger, teal: R0.success, steel: R0.mid,
    skyTop: mix(R0.sky, R0.night, 0.18), skyMid: R0.sky, skyLow: mix(R0.sky, R0.surface, 0.55),
    hazeFar: mix(R0.sky, R0.mid, 0.28), hazeNear: mix(R0.sky, R0.ground, 0.38),
    cloud: mix(R0.surface, R0.sky, 0.2), cloudShade: mix(R0.sky, R0.mid, 0.12),
    grass1: mix(R0.success, R0.accent, 0.55), grass2: mix(R0.success, R0.accent, 0.42), grass3: mix(mix(R0.success, R0.accent, 0.35), R0.ink, 0.12),
    grassRim: mix(R0.accent, R0.surface, 0.35), grassDark: mix(R0.success, R0.ink, 0.35),
    road: mix(R0.ground, R0.surface, 0.5), roadDark: mix(R0.ground, R0.surface, 0.28),
    sand: mix(R0.ground, R0.surface, 0.32), sand2: mix(R0.ground, R0.surface, 0.18), pebble: mix(R0.ground, R0.ink, 0.35),
    creek: mix(mix(R0.ground, R0.mid, 0.45), R0.night, 0.25),
    floor1: mix(mix(R0.ground, R0.surface, 0.2), R0.night, 0.22), floor2: mix(R0.ground, R0.night, 0.28), floorShade: mix(R0.ground, R0.night, 0.5),
    rockLit: [mix(R0.ground, R0.surface, 0.3), R0.ground, mix(R0.ground, R0.danger, 0.25), mix(R0.ground, R0.surface, 0.12)],
    rockShade: [mix(R0.ground, R0.night, 0.42), mix(R0.ground, R0.night, 0.55), mix(R0.danger, R0.night, 0.55), mix(R0.ground, R0.night, 0.48)],
    timber: mix(R0.ground, R0.ink, 0.22), timberLit: mix(R0.ground, R0.surface, 0.25), timberDark: mix(R0.ground, R0.ink, 0.55),
    steelLit: mix(R0.mid, R0.surface, 0.45), steelDark: mix(R0.mid, R0.ink, 0.45),
    cable: mix(R0.ink, R0.mid, 0.25), cableLit: mix(R0.mid, R0.surface, 0.2),
    stone: mix(R0.ground, R0.mid, 0.5), stoneLit: mix(mix(R0.ground, R0.mid, 0.5), R0.surface, 0.35), stoneDark: mix(R0.mid, R0.night, 0.5),
    plank: mix(R0.ground, R0.ink, 0.12), plankLit: mix(R0.ground, R0.surface, 0.35), plankDark: mix(R0.ground, R0.ink, 0.42),
    ghost: R0.surface, night: R0.night, dust: mix(R0.ground, R0.surface, 0.55), spark: mix(R0.accent, R0.surface, 0.5),
    sun: mix(R0.accent, R0.surface, 0.55), sunCore: R0.surface,
  };

  // ---------- canvases and camera ----------
  const stage = document.getElementById('stage');
  const sg = stage.getContext('2d');
  const lo = document.createElement('canvas');
  const g = lo.getContext('2d');
  const TX = 36, TY = 18, ZM = 16, ZD = 104, JN = 0.62, JF = -0.62;
  const P = (i, j, z = 0) => ({ x: (i - j) * TX, y: (i + j) * TY - z });
  const cam = { p: 2, W: 320, H: 200, x: 0, y: 0, dpr: 1, shake: 0, cssW: 0, cssH: 0 };
  const hudEl = document.getElementById('hud');
  const footEl = document.querySelector('.band.bottom');

  function frameSite(site) {
    const span = site.bays * 2;
    const a = P(0, 0, ZD), b = P(span, 0, ZD);
    const boxW = span * TX + (cam.cssW < 700 ? 110 : 170), boxH = span * TY + site.h * ZM + 112;
    const devW = Math.round(cam.cssW * cam.dpr), devH = Math.round(cam.cssH * cam.dpr);
    const fit = Math.min(devW / boxW, devH / boxH);
    const p = Math.min(8, fit < 1 ? fit : Math.floor(fit));
    const W = Math.ceil(devW / p), H = Math.ceil(devH / p);
    const toLo = cam.dpr / p;
    const top = (hudEl.getBoundingClientRect().bottom || 0) * toLo, bottom = (cam.cssH - (footEl.getBoundingClientRect().top || cam.cssH)) * toLo;
    const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2 - 18;
    const x = Math.round(cx - W / 2), y = Math.round(cy - H / 2 - (top - bottom) / 2 + 6);
    // Same framing as before (most steps): keep the buffer and the cached backdrop, which is costly to repaint.
    if (skyCache && p === cam.p && W === cam.W && H === cam.H && x === cam.x && y === cam.y && lo.width === W && lo.height === H) return;
    cam.p = p; cam.W = W; cam.H = H; cam.x = x; cam.y = y;
    lo.width = W; lo.height = H;
    skyCache = null;
  }
  function resize() {
    cam.dpr = Math.min(3, window.devicePixelRatio || 1);
    cam.cssW = innerWidth; cam.cssH = innerHeight;
    stage.width = Math.round(cam.cssW * cam.dpr); stage.height = Math.round(cam.cssH * cam.dpr);
    frameSite(shownSite());
  }
  // lo-buffer pixel -> CSS px relative to the world
  const toCss = (x, y) => ({ x: (x - cam.x) * cam.p / cam.dpr, y: (y - cam.y) * cam.p / cam.dpr });

  // ---------- pixel primitives ----------
  function rect(x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), w, h); }
  function line(x0, y0, x1, y1, w, c) {
    g.fillStyle = c;
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, n = 0;
    const o = w >> 1;
    for (;;) {
      g.fillRect(x0 - o, y0 - o, w, w);
      if ((x0 === x1 && y0 === y1) || n++ > 4000) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  function sprite(name, x, y, { flip = false, alpha = 1, ax = 0.5, ay = 1 } = {}) {
    const f = atlas[name];
    if (!f) return;
    const dx = Math.round(x - f.w * ax), dy = Math.round(y - f.h * ay);
    if (alpha !== 1) g.globalAlpha = alpha;
    if (flip) {
      g.save(); g.translate(dx + f.w, dy); g.scale(-1, 1);
      g.drawImage(atlasImg, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
      g.restore();
    } else g.drawImage(atlasImg, f.x, f.y, f.w, f.h, dx, dy, f.w, f.h);
    if (alpha !== 1) g.globalAlpha = 1;
  }
  function hash(x, y, s = 0) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2246822519)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let q = a; q = Math.imul(q ^ (q >>> 15), q | 1); q ^= q + Math.imul(q ^ (q >>> 7), q | 61); return ((q ^ (q >>> 14)) >>> 0) / 4294967296; }; }

  // ---------- terrain (pre-rendered per site into ImageData) ----------
  const terrainCache = new Map();
  function terrainFor(site) {
    const key = `${site.id}`;
    if (terrainCache.has(key)) return terrainCache.get(key);
    const span = site.bays * 2, salt = site.index * 97 + 13;
    const I0 = -15, I1 = span + 15, J0 = -15, J1 = 32;
    // Only the near wall (left plateau, facing the viewer) wobbles; the far edge stays straight.
    const wob = (j) => (Math.abs(j) <= 2 ? 0 : Math.floor(hash(j >> 1, 1, salt) * 2));
    const edgeL = (j) => -wob(j), edgeR = () => span;
    // Terraced mesas rise behind the crossing, so the canyon recedes between walls.
    const terrace = (i, j) => {
      let up = 0;
      if (i < -8 && j < 6) up += 36 * Math.floor((-8 - i) / 2.5 + (hash(i, j >> 2, salt) < 0.3 ? 1 : 0));
      if (i > span + 7 && j < 6) up += 36 * Math.floor((i - span - 7) / 2.5 + (hash(i, j >> 2, salt) < 0.3 ? 1 : 0));
      return Math.min(up, 252);
    };
    const H = (i, j) => {
      if (i < I0 || i >= I1 || j < J0 || j >= J1) return -1;
      if (i < edgeL(j) || i >= edgeR(j)) {
        return ZD + terrace(i, j);
      }
      return 0;
    };
    const kind = (i, j, h) => {
      if (h === 0) {
        const mid = span / 2 + Math.sin(j * 0.45) * 1.6;
        return Math.abs(i + 0.5 - mid) < 0.7 ? 'creek' : 'floor';
      }
      if (Math.abs(j + 0.5) < 0.9 && h === ZD && (i < 0 || i >= span)) return 'road';
      return 'grass';
    };
    const minX = (I0 - J1) * TX - 4, maxX = (I1 - J0) * TX + 4;
    const minY = (I0 + J0) * TY - ZD - 260, maxY = (I1 + J1) * TY + 40;
    const w = maxX - minX, h = maxY - minY;
    const cnv = document.createElement('canvas');
    cnv.width = w; cnv.height = h;
    const cx = cnv.getContext('2d');
    const img = cx.createImageData(w, h);
    const buf = new Uint32Array(img.data.buffer);
    const pack = (c) => { const [r, gg, b] = rgb(c); return (255 << 24) | (b << 16) | (gg << 8) | r; };
    const PK = {};
    for (const [k, v] of Object.entries(C)) PK[k] = Array.isArray(v) ? v.map(pack) : pack(v);
    const put = (x, y, c) => { x -= minX; y -= minY; if (x >= 0 && y >= 0 && x < w && y < h) buf[y * w + x] = c; };
    for (let s = I0 + J0; s < I1 + J1; s++) {
      for (let i = I0; i < I1; i++) {
        const j = s - i;
        if (j < J0 || j >= J1) continue;
        const ht = H(i, j);
        const k = kind(i, j, ht);
        const nx = (i - j) * TX, ny = (i + j) * TY - ht;
        const hi = H(i + 1, j), hj = H(i, j + 1), hmi = H(i - 1, j), hmj = H(i, j - 1);
        // +i face (shadow side) and +j face (lit side)
        const faces = [
          { lower: hi < 0 ? 0 : hi, x0: nx, dir: -0.5, y0: ny + 2 * TY, pal: PK.rockShade, lit: false },
          { lower: hj < 0 ? 0 : hj, x0: nx - TX, dir: 0.5, y0: ny + TY, pal: PK.rockLit, lit: true },
        ];
        for (const f of faces) {
          const drop = ht - f.lower;
          if (drop <= 0) continue;
          for (let c = 0; c < TX; c++) {
            const x = f.x0 + c;
            const yTop = Math.round(f.y0 + (f.dir < 0 ? -c / 2 : c / 2));
            for (let r = 0; r < drop; r++) {
              const zAbs = ht - r;
              const band = Math.floor((zAbs + Math.sin((x + salt) * 0.09) * 3) / 7) & 3;
              let col = f.pal[band];
              const n = hash(x, zAbs, salt);
              if (n < 0.06) col = f.pal[(band + 1) & 3];
              if (r < 2 && ht >= ZD) col = r === 0 ? PK.grassDark : PK.grass3;
              if (drop - r <= 4) col = f.lit ? PK.rockShade[0] : PK.rockShade[1];
              if (hash(Math.floor(x / 3), Math.floor(zAbs / 9), salt + 7) < 0.05 && r > 3) col = f.lit ? PK.rockShade[3] : PK.rockShade[1];
              put(x, yTop + r, col);
            }
          }
        }
        // top diamond
        for (let r = 0; r < 2 * TY; r++) {
          const hw = r < TY ? 2 * r + 2 : 2 * (2 * TY - 1 - r) + 2;
          for (let x = nx - hw; x < nx + hw; x++) {
            const y = ny + r;
            const n = hash(x, y, salt);
            let col;
            if (k === 'grass') col = n < 0.33 ? PK.grass1 : n < 0.8 ? PK.grass2 : PK.grass3;
            else if (k === 'road') col = n < 0.7 ? PK.road : PK.roadDark;
            else if (k === 'creek') col = n < 0.6 ? PK.creek : PK.floor2;
            else col = n < 0.45 ? PK.floor1 : n < 0.93 ? PK.floor2 : PK.pebble;
            if (ht === 0 && i >= edgeR(j) - 1 && x - nx > -TX + 2 * (y - ny) - 10) col = PK.floorShade;
            if (k === 'grass' && n > 0.985) col = hash(x, y, 5) < 0.5 ? PK.accent : PK.cream;
            if (k === 'grass' && hash(x >> 2, y >> 1, salt + 3) < 0.07) col = PK.grassDark;
            // rim light where the ground drops away
            const lx = x - nx, top = r;
            const nearSE = hi >= 0 && hi < ht && (lx >= 0 && top >= TY + Math.floor(lx / 2) - 1 && top <= TY + Math.floor(lx / 2) + 1);
            const nearSW = hj >= 0 && hj < ht && (lx < 0 && top >= TY + Math.floor(-lx / 2) - 2 && top <= TY + Math.floor(-lx / 2));
            const backDrop = (hmi >= 0 && hmi > ht) || (hmj >= 0 && hmj > ht);
            if ((nearSE || nearSW) && ht > 0) col = PK.grassRim;
            if (backDrop && r < 2) col = k === 'grass' ? PK.grass3 : PK.sand2;
            // the far lip of a plateau over the ravine: dark edge so the drop reads
            if (hmi >= 0 && hmi < ht && lx < 0 && top >= TY - Math.floor(-lx / 2) - 2 && top <= TY - Math.floor(-lx / 2)) col = top >= TY - Math.floor(-lx / 2) ? PK.ink : PK.grassRim;
            put(x, y, col);
          }
        }
      }
    }
    cx.putImageData(img, 0, 0);
    const out = { canvas: cnv, ox: minX, oy: minY, edgeL, edgeR, H };
    terrainCache.set(key, out);
    if (terrainCache.size > 3) terrainCache.delete(terrainCache.keys().next().value);
    return out;
  }

  // ---------- props and cast placement ----------
  const propCache = new Map();
  function propsFor(site) {
    if (propCache.has(site.id)) return propCache.get(site.id);
    const span = site.bays * 2;
    const rnd = seeded(site.index * 7919 + 3);
    const out = [];
    const ground = (i, j) => Math.max(0, terrainFor(site).H(Math.floor(i), Math.floor(j)));
    const add = (name, i, j, z, extra = {}) => out.push({ name, i, j, z: z ?? ground(i, j), ...extra });
    // Landmarks
    add('cottage', -5.6, -2.7); add('barn', -8.2, 1.0); add('watertower', span + 6.2, -2.5);
    add('stall', span + 3.7, -1.9); add('orchard', -4.6, 3.8); add('orchard', span + 4.6, 3.4);
    add('lamp', -0.55, -1.35); add('lamp', span + 0.6, 1.45); add('flag', span + 0.7, -1.45);
    add('bunting', span + 2.0, -1.5); add('signpost', -1.9, -1.7); add('campfire', -4.6, 2.0);
    add('crate-a', span + 2.7, -2.7); add('crate-b', span + 3.1, -3.3); add('hay', -6.8, 3.3); add('fence', -3.5, -2.7);
    add('bench', span + 3.3, 2.7); add('watchtower', span + 1.5, -3.6); add('toolbox', -1.9, 3.1);
    // Parts piles beside Lin; each appears once its part is available.
    add('timber-stack', -2.6, 2.1, undefined, { tool: 'timber' });
    add('cable-spool', -3.4, 3.0, undefined, { tool: 'cable' });
    add('ibeam-stack', -4.1, 1.2, undefined, { tool: 'steel' });
    // Forest: back rows and scattered pines on both plateaus
    for (let n = 0; n < 150; n++) {
      const left = rnd() < 0.5;
      const i = left ? -1.5 - rnd() * 12 : span + 1.5 + rnd() * 12;
      const j = -6 + rnd() * 20;
      if (Math.abs(j) < 2.4 && Math.abs(i - (left ? -4 : span + 4)) < 6) continue;
      if (j > -6 && j < 7 && (left ? i > -11 : i < span + 11) && rnd() < 0.75) continue;
      const z = ground(i, j);
      if (z < ZD) continue;
      const pick = rnd();
      add(pick < 0.4 ? 'pine-l' : pick < 0.8 ? 'pine-m' : 'pine-s', i, j, z);
    }
    // Ravine floor boulders
    for (let n = 0; n < 10; n++) add('boulders', 0.6 + rnd() * (span - 1.2), -5 + rnd() * 20);
    out.forEach((o) => { o.d = o.i + o.j; });
    out.sort((a, b) => a.d - b.d);
    propCache.set(site.id, out);
    return out;
  }

  // ---------- sky ----------
  let skyCache = null;
  function skyLayer() {
    if (skyCache && skyCache.width === cam.W && skyCache.height === cam.H) return skyCache;
    const c = document.createElement('canvas');
    c.width = cam.W; c.height = cam.H;
    const x = c.getContext('2d');
    const bands = [C.skyTop, mix(C.skyTop, C.skyMid, 0.5), C.skyMid, mix(C.skyMid, C.skyLow, 0.5), C.skyLow];
    const bh = Math.max(8, Math.ceil(cam.H * 0.55 / bands.length));
    const bayer = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    for (let y = 0; y < cam.H; y++) {
      const f = Math.min(bands.length - 1.001, y / bh);
      const k = Math.floor(f), frac = f - k;
      for (let xx = 0; xx < cam.W; xx += 4) {
        for (let q = 0; q < 4; q++) {
          const th = bayer[(y & 3) * 4 + q] / 16;
          x.fillStyle = frac > th ? bands[Math.min(bands.length - 1, k + 1)] : bands[k];
          x.fillRect(xx + q, y, 1, 1);
        }
      }
    }
    // Far mesas in two hazy layers
    const ridge = (base, amp, col, s) => {
      x.fillStyle = col;
      for (let xx = 0; xx < cam.W; xx++) {
        const wx = xx + cam.x * 0.3 * s;
        const hgt = amp * (0.55 + 0.25 * Math.sin(wx * 0.013 * s) + 0.2 * Math.sin(wx * 0.041 + s)) ;
        const flat = Math.round(hgt / 6) * 6;
        x.fillRect(xx, Math.round(base - flat), 1, cam.H);
      }
    };
    const horizon = -cam.y - 520;
    ridge(horizon + 40, 70, C.hazeFar, 1);
    ridge(horizon + 90, 50, C.hazeNear, 2);
    skyCache = c;
    return c;
  }
  function drawSky(now, dayFrac) {
    g.drawImage(skyLayer(), 0, 0);
    // Sun travels with the daylight left; clouds drift.
    const sx = cam.W * (0.82 - 0.6 * dayFrac), sy = Math.max(20, -cam.y - 640 + 40 + dayFrac * 120 + 40);
    for (let r = 14; r >= 10; r -= 4) { rect(sx - r, sy - r / 2, r * 2, r, r === 14 ? C.sun : C.sunCore); }
    rect(sx - 6, sy - 10, 12, 20, C.sunCore);
    const drift = REDUCED ? 0 : now / 240;
    for (let n = 0; n < 5; n++) {
      const cx = ((n * 173 + drift * (1 + n * 0.2)) % (cam.W + 120)) - 60;
      const cy = 24 + n * 17 + Math.max(0, -cam.y - 700) * 0.0;
      const w = 30 + (n % 3) * 14;
      rect(cx, cy, w, 6, C.cloud); rect(cx + 6, cy - 4, w - 14, 4, C.cloud); rect(cx + 4, cy + 6, w - 6, 2, C.cloudShade);
    }
  }

  // ---------- bridge geometry ----------
  function siteFromState(S) { return S.site; }
  function geom(site) {
    const span = site.bays * 2;
    const at = (n, side, dz = 0) => P(n.x / 2, side, ZD + n.y * ZM + dz);
    return { span, at };
  }

  // Material drawing: a thick plank, a steel bar or a thin cable.
  function drawMember(a, b, mat, { tint = null, u = 0, far = false, slack = false, alpha = 1, jitter = 0 } = {}) {
    if (alpha < 1) g.globalAlpha = alpha;
    const jx = jitter ? (Math.random() - 0.5) * jitter : 0, jy = jitter ? (Math.random() - 0.5) * jitter : 0;
    const x0 = a.x + jx, y0 = a.y + jy, x1 = b.x - jx, y1 = b.y + jy;
    const dark = far ? 0.35 : 0;
    const shade = (c) => (dark ? mix(c, C.night, dark) : c);
    const col = (c) => (tint ? mix(c, tint, Math.min(1, 0.35 + u * 0.75)) : c);
    if (mat === 'cable') {
      if (slack) {
        const n = 10, sag = Math.hypot(x1 - x0, y1 - y0) * 0.12;
        let px = x0, py = y0;
        for (let s = 1; s <= n; s++) {
          const f = s / n, qx = x0 + (x1 - x0) * f, qy = y0 + (y1 - y0) * f + Math.sin(f * Math.PI) * sag;
          line(px, py, qx, qy, 1, shade(col(C.cable)));
          px = qx; py = qy;
        }
      } else {
        line(x0, y0, x1, y1, 1, shade(col(C.cable)));
        if (!far) line(x0, y0 - 1, x1, y1 - 1, 1, shade(col(C.cableLit)));
      }
    } else if (mat === 'steel') {
      line(x0, y0, x1, y1, 4, shade(C.ink));
      line(x0, y0, x1, y1, 2, shade(col(C.steel)));
      line(x0, y0 - 1, x1, y1 - 1, 1, shade(col(C.steelLit)));
      for (let s = 1; s < 4; s++) { const f = s / 4; rect(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, 1, 1, shade(C.steelDark)); }
    } else {
      line(x0, y0, x1, y1, 5, shade(C.ink));
      line(x0, y0, x1, y1, 3, shade(col(C.timber)));
      line(x0, y0 - 1, x1, y1 - 1, 1, shade(col(C.timberLit)));
    }
    if (alpha < 1) g.globalAlpha = 1;
  }

  function ghost(a, b, now, strong) {
    const len = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(2, Math.floor(len / 4));
    const phase = FAST || REDUCED ? 0 : Math.floor(now / 160) % 2;
    for (let s = 0; s <= n; s++) {
      if ((s + phase) % 2) continue;
      const f = s / n;
      const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
      rect(x, y + 1, 2, 2, C.ink); rect(x, y, 2, 2, strong ? C.accent : C.ghost);
    }
  }
  function bolt(x, y, now, kind, strong) {
    const pulse = FAST || REDUCED ? 0 : (Math.floor(now / 300) % 2);
    const r = strong ? 4 + pulse : 3;
    rect(x - r - 1, y - 1, r * 2 + 2, 3, C.ink); rect(x - 1, y - r - 1, 3, r * 2 + 2, C.ink);
    const c = kind === 'remove' ? C.red : strong ? C.accent : C.cream;
    rect(x - r, y, r * 2 + 1, 1, c); rect(x, y - r, 1, r * 2 + 1, c);
  }
  function arrows(a, b, pull) {
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const col = pull ? C.teal : C.red;
    for (const sgn of [-1, 1]) {
      const cx = mx + ux * sgn * 7, cy = my + uy * sgn * 7;
      const dir = pull ? sgn : -sgn;
      const tx = cx + ux * dir * 3, ty = cy + uy * dir * 3;
      for (const side of [-1, 1]) {
        const bx = tx - ux * dir * 3 - uy * side * 3, by = ty - uy * dir * 3 + ux * side * 3;
        line(bx, by, tx, ty, 2, C.ink);
        line(bx, by, tx, ty, 1, col);
      }
    }
  }
  function joint(p, far) { rect(p.x - 2, p.y - 2, 4, 4, far ? mix(C.steelDark, C.night, 0.3) : C.steelDark); rect(p.x - 1, p.y - 1, 2, 2, far ? C.steel : C.steelLit); }

  function drawAbutment(i, z, flip) {
    const p = P(i, 0, z);
    sprite('abutment', p.x, p.y + 30, { flip });
  }
  // A vertical iso face between (i0,j0) and (i1,j1), filled column by column so every pixel stays a palette colour.
  function vface(i0, j0, i1, j1, zlo, zhi, c) {
    const a = P(i0, j0, zhi), b = P(i1, j1, zhi), a2 = P(i0, j0, zlo);
    const x0 = Math.round(Math.min(a.x, b.x)), x1 = Math.round(Math.max(a.x, b.x)), h = Math.round(a2.y - a.y);
    for (let x = x0; x <= x1; x++) {
      const t = x1 === x0 ? 0 : (x - Math.round(a.x)) / (Math.round(b.x) - Math.round(a.x));
      const y = Math.round(a.y + (b.y - a.y) * t);
      rect(x, y, 1, h, c);
    }
  }
  function drawPier(site) {
    if (!site.pier) return;
    const x = site.pier * L.BAY / 2, w = 0.32, jn = JN + 0.32, jf = JF - 0.32, top = ZD - 3, bot = -10;
    // +i face (right, in shade) and +j face (left, lit)
    vface(x + w, jn, x + w, jf, bot, top, mix(C.stone, C.stoneDark, 0.6));
    vface(x - w, jn, x + w, jn, bot, top, C.stone);
    for (let z = top - 12, row = 0; z > bot; z -= 12, row++) {
      const a = P(x - w, jn, z), b = P(x + w, jn, z), c = P(x + w, jf, z);
      line(a.x, a.y, b.x, b.y, 1, C.stoneDark);
      line(b.x, b.y, c.x, c.y, 1, C.night);
      const off = row % 2 ? 0.5 : 0.15;
      for (let k = off; k < 1; k += 0.7) {
        const m = P(x - w + 2 * w * k, jn, z);
        rect(m.x, m.y, 1, 12, C.stoneDark);
      }
      const hl = P(x - w, jn, z + 11); rect(hl.x + 1, hl.y + 1, 3, 1, C.stoneLit);
    }
    // cap
    const cap = [P(x - w - 0.08, jf - 0.08, top + 4), P(x + w + 0.08, jf - 0.08, top + 4), P(x + w + 0.08, jn + 0.08, top + 4), P(x - w - 0.08, jn + 0.08, top + 4)];
    vface(x - w - 0.08, jn + 0.08, x + w + 0.08, jn + 0.08, top, top + 4, C.stoneLit);
    vface(x + w + 0.08, jn + 0.08, x + w + 0.08, jf - 0.08, top, top + 4, C.stone);
    for (let k = 0; k < 4; k++) line(cap[k].x, cap[k].y, cap[(k + 1) % 4].x, cap[(k + 1) % 4].y, 1, C.ink);
    // waterline / footing shadow
    const f0 = P(x - w - 0.2, jn + 0.2, bot), f1 = P(x + w + 0.2, jn + 0.2, bot);
    line(f0.x, f0.y, f1.x, f1.y, 2, C.stoneDark);
  }

  function deckPlanks(site, at, mats, fallen) {
    for (let b = 0; b < site.bays; b++) {
      const has = mats.some((m, k) => m && site.slots[k].kind === 'bottom' && site.nodes[site.slots[k].a].x === b * L.BAY);
      if (fallen && fallen.has(b)) continue;
      const i0 = b * 2, i1 = b * 2 + 2;
      for (let s = 0; s < 8; s++) {
        const ii = i0 + (i1 - i0) * (s / 8);
        const a = P(ii, JF, ZD + 1), c = P(ii, JN, ZD + 1);
        if (has) {
          line(a.x, a.y, c.x, c.y, 2, s % 2 ? C.plank : C.plankLit);
          line(a.x + 1, a.y + 1, c.x + 1, c.y + 1, 1, C.plankDark);
        } else if (s % 2 === 0) {
          g.globalAlpha = 0.35; line(a.x, a.y, c.x, c.y, 1, C.ghost); g.globalAlpha = 1;
        }
      }
    }
  }

  // ---------- characters ----------
  const cast = {
    lin: { pose: 'lin-idle', rev: 0, line: '', lineUntil: 0, home: { i: -1.3, j: 1.7 } },
    bao: { pose: 'bao-nervous', rev: 0, line: '', lineUntil: 0, home: { i: -3.1, j: -1.3 } },
    granny: { pose: 'granny-cross', rev: 0, line: '', lineUntil: 0, home: { i: 1.3, j: 1.4 }, right: true },
    kid: { pose: 'kid-cheer', rev: 0, line: '', lineUntil: 0, home: { i: 1.0, j: -1.4 }, right: true },
    goat: { pose: 'goat', rev: 0, line: '', lineUntil: 0, home: { i: 2.3, j: 2.2 }, right: true },
  };
  let lastAction = '';
  function setPose(id, pose, action = lastAction) {
    const c = cast[id];
    if (c.pose !== pose || c.action !== action) { c.pose = pose; c.rev += 1; c.action = action; c.posedAt = performance.now(); }
  }
  function say(id, key, vars, ms = 3200) {
    const c = cast[id];
    c.line = t(key, vars); c.key = key; c.lineUntil = performance.now() + (FAST ? 1e9 : ms); c.rev += 1;
  }
  function castPos(id, site) {
    const c = cast[id], span = site.bays * 2;
    const i = c.right ? span + c.home.i : c.home.i;
    return P(i, c.home.j, ZD);
  }

  // ---------- truck test animation ----------
  let anim = null;
  let particles = [];
  // Short build effects keyed to a slot: a placed member drops in and glints, a removed one lifts away.
  let fx = [];
  let debris = [];
  let flash = 0;
  let wipe = 0;
  let prevSiteView = null;

  function siteFromTest(test) {
    const base = L.SITES[test.base];
    const { nodes, slots } = L.layout(base.bays, base.h, base.pier);
    return { id: base.id, index: test.base, bays: base.bays, h: base.h, pier: base.pier || 0, nodes, slots, truck: test.truckSpec };
  }
  function startAnim(S, ev) {
    const test = S.lastTest;
    const site = siteFromTest(test);
    const xs = L.positions(site.bays, site.truck);
    const last = test.pass ? xs.length - 1 : test.at;
    const frames = xs.slice(0, last + 1).map((x) => ({ x, res: L.forcesAt(site, test.mats, x) }));
    anim = {
      site, test, frames, ev, t0: performance.now(), mats: test.mats.slice(), pass: test.pass,
      rollMs: 150, failAt: test.at, broken: new Set(test.broken), phase: 'drive', stamped: false,
    };
    debris = [];
    particles = [];
    document.getElementById('world').classList.add('busy');
    frameSite(site);
    AUDIO.engine(true, 1);
    setPose('lin', 'lin-wince'); setPose('bao', 'bao-nervous'); setPose('granny', 'granny-cross');
  }
  function endAnim() {
    anim = null;
    debris = [];
    AUDIO.engine(false);
    document.getElementById('world').classList.remove('busy');
    frameSite(shownSite());
    layout();
  }
  function shownSite() { return anim ? anim.site : K.S.site; }

  function capOf(mat, len) { return L.capacity(mat, len); }

  function animStep(now) {
    const a = anim;
    const el = now - a.t0;
    const lead = 600;
    const driveEnd = lead + a.frames.length * a.rollMs;
    if (el < lead) return { fi: 0, truckX: -6, phase: 'lead' };
    if (el < driveEnd) {
      const f = (el - lead) / a.rollMs;
      const fi = Math.min(a.frames.length - 1, Math.floor(f));
      const nx = a.frames[Math.min(a.frames.length - 1, fi + 1)].x;
      const x = a.frames[fi].x + (nx - a.frames[fi].x) * (f - fi);
      if (fi !== a.lastFi) {
        a.lastFi = fi;
        const res = a.frames[fi].res;
        const near = res.force.some((F, k) => a.mats[k] && Math.abs(F) > 0.85 * capFor(a, k, F));
        if (near) AUDIO.play('creak');
      }
      return { fi, truckX: x, phase: 'drive' };
    }
    if (a.pass) {
      if (!a.stamped) {
        a.stamped = true;
        AUDIO.engine(false); AUDIO.play('cheer'); setTimeout(() => AUDIO.play('coin'), 300);
        setPose('lin', 'lin-cheer'); setPose('bao', 'bao-thumbs'); setPose('granny', 'granny-clap'); setPose('kid', 'kid-cheer');
        say('lin', 'result.cross.lin'); say('bao', 'result.cross.bao'); say('granny', 'result.cross.granny');
        burst(P(a.site.bays * 2 + 1, 0, ZD + 30), 60, [C.accent, C.red, C.teal, C.cream], 2.2);
        toast(t('toast.cross', { coins: a.ev.left + 10 }), 'success');
      }
      const outro = el - driveEnd;
      if (outro > 2600) { wipe = 1; endAnim(); return null; }
      return { fi: a.frames.length - 1, truckX: a.frames.at(-1).x + outro / 90, phase: 'out' };
    }
    // Failure: hit-stop, snap, then everything falls.
    if (!a.stamped) {
      a.stamped = true;
      AUDIO.engine(false); AUDIO.play('snap');
      flash = 1; cam.shake = 10;
      setPose('lin', 'lin-shock'); setPose('bao', 'bao-panic'); setPose('granny', 'granny-cane'); setPose('kid', 'kid-gasp');
      const cause = a.test.cause;
      say('lin', `result.${cause}.lin`, {}, 5200); say('bao', 'result.fail.bao'); say('granny', 'result.fail.granny');
      a.fallStart = now + 260;
      makeDebris(a);
      setTimeout(() => { AUDIO.play('crash'); cam.shake = 14; }, 700);
      setTimeout(() => AUDIO.play('fail'), 1500);
      if (a.ev.crew) { toast(t('toast.crew'), 'success'); say('granny', 'result.crew.granny', {}, 5200); }
      else if (a.ev.free) toast(t('toast.free', { left: 3 - (K.S.site.freeFails || 0) }), 'danger');
      else toast(t('toast.fail', { trucks: K.S.trucks }), 'danger');
    }
    const outro = el - driveEnd;
    if (outro > 3400) { endAnim(); return null; }
    return { fi: a.frames.length - 1, truckX: a.frames.at(-1).x, phase: 'fall' };
  }
  function capFor(a, k, F) {
    const s = a.site.slots[k];
    const cap = capOf(a.mats[k], s.len);
    return F >= 0 ? cap.tension : Math.max(1, cap.compression);
  }

  function makeDebris(a) {
    const { at } = geom(a.site);
    a.site.slots.forEach((s, k) => {
      const m = a.mats[k];
      if (!m) return;
      for (const side of [JF, JN]) {
        const A = at(a.site.nodes[s.a], side), B = at(a.site.nodes[s.b], side);
        const broken = a.broken.has(k);
        debris.push({ kind: 'member', mat: m, ax: A.x, ay: A.y, bx: B.x, by: B.y, vx: (Math.random() - 0.5) * 1.2,
          vy: broken ? -1.5 : -0.3 - Math.random() * 0.6, rot: 0, vr: (Math.random() - 0.5) * 0.05, far: side === JF,
          delay: broken ? 0 : 120 + Math.random() * 380, floor: P(0, 0, 0).y + ((A.x + B.x) / 2 - 0) * 0.5 + 0, broken });
        if (broken && side === JN) {
          const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
          burst({ x: mx, y: my }, 26, m === 'timber' ? [C.timberLit, C.timber, C.cream] : [C.spark, C.accent, C.cream], 2.6);
        }
      }
    });
  }

  function burst(p, n, cols, speed) {
    if (REDUCED) n = Math.ceil(n / 3);
    for (let q = 0; q < n; q++) {
      const ang = Math.random() * Math.PI * 2, sp = (0.4 + Math.random()) * speed;
      particles.push({ x: p.x, y: p.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - speed, life: 40 + Math.random() * 40,
        c: cols[q % cols.length], s: Math.random() < 0.3 ? 2 : 1 });
    }
  }

  // Reduced motion records no build effects: a placed member is simply there, a removed one gone.
  const FX_MS = 1100;
  function fxFor(k, now) {
    fx = fx.filter((f) => now - f.t0 < FX_MS);
    for (let i = fx.length - 1; i >= 0; i--) if (fx[i].slot === k) return fx[i];
    return null;
  }
  // Dust ring around a joint: radius grows and the ring thins out over 900 ms.
  function dustRing(p, age) {
    if (age > 900) return;
    const r = 3 + age / 900 * 11, n = 10;
    for (let q = 0; q < n; q++) {
      if (age > 450 && q % 2) continue;
      const ang = q / n * Math.PI * 2;
      rect(p.x + Math.cos(ang) * r, p.y + Math.sin(ang) * r * 0.5, 2, 1, q % 3 ? C.dust : C.cream);
    }
  }
  function placeFx(A, B, mat, age, style) {
    const t = age / 360;
    const drop = t < 0.6 ? 18 * (1 - t / 0.6) ** 2 : t < 1 ? -3 * Math.sin(Math.PI * (t - 0.6) / 0.4) : 0;
    drawMember({ x: A.x, y: A.y - drop }, { x: B.x, y: B.y - drop }, mat, style);
    if (age > 200) { dustRing(A, age - 200); dustRing(B, age - 200); }
    if (age > 300 && age < 1000) {
      const u = (age - 300) / 700, x = A.x + (B.x - A.x) * u, y = A.y + (B.y - A.y) * u - 1;
      rect(x - 1, y - 1, 3, 3, C.cream); rect(x - 3 * Math.sign(B.x - A.x || 1), y, 2, 1, C.accent);
    }
  }
  function removeFx(A, B, mat, age) {
    if (age < 600) {
      const lift = age / 600 * 22;
      g.globalAlpha = 1 - age / 600;
      drawMember({ x: A.x, y: A.y - lift }, { x: B.x, y: B.y - lift }, mat, {});
      g.globalAlpha = 1;
    }
    dustRing(A, age); dustRing(B, age);
  }
  // Pollen drifting over the ravine: always moving, never in reduced motion.
  function motes(now) {
    if (REDUCED || FAST) return;
    for (let n = 0; n < 24; n++) {
      const sp = 0.035 + 0.03 * hash(n, 5, 7);
      const x = ((hash(n, 1, 7) * (cam.W + 40) + now * sp) % (cam.W + 40)) - 20;
      const y = cam.H * (0.2 + 0.6 * hash(n, 2, 7)) + Math.sin(now / 650 + n) * 8;
      rect(x, y, 2, 2, n % 3 ? C.cream : C.accent);
    }
  }

  // ---------- the world frame ----------
  function drawBridge(now, site, mats, opts = {}) {
    const { at } = geom(site);
    const forces = opts.forces;
    const fallen = opts.fallen;
    const lit = (k) => {
      if (!forces) return {};
      const F = forces.force[k];
      if (!mats[k]) return {};
      const s = site.slots[k];
      const cap = capOf(mats[k], s.len);
      const u = F >= 0 ? F / cap.tension : -F / Math.max(1, cap.compression);
      return { tint: Math.abs(F) < 0.5 ? null : F > 0 ? C.teal : C.red, u, slack: forces.slack[k], jitter: u > 0.85 && !REDUCED ? 1.5 : 0 };
    };
    const order = site.slots.map((s, k) => k);
    // far truss
    for (const k of order) {
      if (!mats[k] || fallen) continue;
      const s = site.slots[k];
      drawMember(at(site.nodes[s.a], JF), at(site.nodes[s.b], JF), mats[k], { far: true, ...lit(k) });
    }
    if (!fallen) site.nodes.forEach((n) => { if (n.deck || mats.some((m, k) => m && (site.slots[k].a === site.nodes.indexOf(n) || site.slots[k].b === site.nodes.indexOf(n)))) joint(at(n, JF), true); });
    // floor beams
    if (!fallen) site.nodes.forEach((n) => { if (!n.deck) return; const a = at(n, JF), b = at(n, JN); line(a.x, a.y + 1, b.x, b.y + 1, 2, C.steelDark); });
    if (!fallen) deckPlanks(site, at, mats);
    opts.between?.();
    if (fallen) return;
    // near truss
    for (const k of order) {
      const s = site.slots[k];
      const A = at(site.nodes[s.a], JN), B = at(site.nodes[s.b], JN);
      const f = forces ? null : fxFor(k, now);
      if (mats[k]) {
        if (f && f.kind === 'place') placeFx(A, B, mats[k], now - f.t0, lit(k));
        else drawMember(A, B, mats[k], lit(k));
        if (opts.marks && opts.marks[k] && !forces) arrows(A, B, opts.marks[k] > 0);
      } else {
        if (opts.ghosts) ghost(A, B, now, opts.prompt === s.id);
        if (f && f.kind === 'remove') removeFx(A, B, f.mat, now - f.t0);
      }
    }
    site.nodes.forEach((n, j) => {
      if (n.deck || mats.some((m, k) => m && (site.slots[k].a === j || site.slots[k].b === j))) joint(at(n, JN), false);
    });
    if (opts.ghosts) {
      for (const a of opts.legal) {
        if (!a.id.startsWith('slot-')) continue;
        const k = Number(a.id.slice(5));
        const p = slotPoint(site, k);
        bolt(p.x, p.y, now, mats[k] === K.S.tool ? 'remove' : 'add', opts.prompt === a.id);
      }
    }
  }

  function slotPoint(site, k) {
    const { at } = geom(site);
    const s = site.slots[k];
    const A = at(site.nodes[s.a], JN), B = at(site.nodes[s.b], JN);
    if (s.kind === 'diag') {
      const top = site.nodes[s.a].y > site.nodes[s.b].y ? A : B, bot = top === A ? B : A;
      return { x: top.x + (bot.x - top.x) * 0.32, y: top.y + (bot.y - top.y) * 0.32 };
    }
    return { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 };
  }

  function drawTruck(kind, x, z, opts = {}) {
    const name = `truck-${kind}`;
    const f = atlas[name];
    const p = P(x / 2 - 0.6, 0.05, z);
    sprite(name, p.x, p.y + f.h * 0.28, { ...opts });
  }

  function drawCast(now, site, exclude = new Set()) {
    const ids = ['bao', 'lin', 'kid', 'granny', 'goat'];
    const items = ids.filter((id) => !exclude.has(id)).map((id) => ({ id, p: castPos(id, site), d: cast[id].home.j + (cast[id].right ? 100 : 0) }));
    items.sort((a, b) => a.p.y - b.p.y);
    for (const { id, p } of items) {
      const c = cast[id];
      const bob = FAST || REDUCED ? 0 : (Math.floor((now + p.x * 37) / 420) % 2);
      const hop = c.pose.endsWith('cheer') || c.pose === 'kid-cheer' ? (FAST || REDUCED ? 0 : Math.abs(Math.sin(now / 140)) * 4) : 0;
      rect(p.x - 9, p.y - 1, 18, 3, mix(C.grass3, C.ink, 0.4));
      sprite(c.pose, p.x, p.y - bob - hop, { flip: !!c.right });
      c.screen = { x: p.x, y: p.y - (atlas[c.pose]?.h || 40) - bob - hop, h: atlas[c.pose]?.h || 40 };
    }
  }

  function drawWorld(now) {
    const S = K.S;
    const site = shownSite();
    const terrain = terrainFor(site);
    const props = propsFor(site);
    const span = site.bays * 2;
    const dayFrac = anim ? 0.5 : Math.max(0, 1 - S.site.day / S.site.daylight);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false;
    drawSky(now, dayFrac);
    const shx = cam.shake && !REDUCED ? Math.round((Math.random() - 0.5) * cam.shake) : 0;
    const shy = cam.shake && !REDUCED ? Math.round((Math.random() - 0.5) * cam.shake) : 0;
    cam.shake = Math.max(0, cam.shake - 0.6);
    g.setTransform(1, 0, 0, 1, -cam.x + shx, -cam.y + shy);
    g.drawImage(terrain.canvas, terrain.ox, terrain.oy);
    const tools = S.site.tools;
    const visibleProp = (o) => !o.tool || tools.includes(o.tool) || anim;
    // Back props (behind the bridge line)
    for (const o of props) {
      if (o.j >= -0.9 || !visibleProp(o)) continue;
      const p = P(o.i, o.j, o.z); sprite(o.name, p.x, p.y);
    }
    drawAbutment(-0.15, ZD, false);
    drawAbutment(span + 0.15, ZD, true);
    const { at } = geom(site);
    drawPier(site, at);

    let truck = null, forces = null, fallen = false, mats, marks = null, legal = [], prompt = null;
    if (anim) {
      const st = animStep(now);
      if (st && anim) {
        truck = { x: st.truckX, z: ZD };
        forces = st.phase === 'drive' || st.phase === 'out' ? anim.frames[st.fi].res : anim.frames.at(-1).res;
        if (st.phase === 'fall') { fallen = now >= anim.fallStart; forces = fallen ? null : forces; }
        if (st.phase === 'out') forces = null;
        mats = anim.mats;
        if (st.phase === 'fall' && fallen) {
          const t1 = (now - anim.fallStart) / 1000;
          truck.z = Math.max(-10, ZD - 0.5 * 900 * t1 * t1);
          truck.fall = true;
        }
      }
    }
    const curSite = shownSite();
    if (!mats) {
      mats = S.site.mats; marks = S.marks; legal = K.api.legalActions();
      prompt = tutorialPrompt(S, legal)?.id || null;
    }
    drawBridge(now, curSite, mats, {
      forces, fallen, marks, ghosts: !anim, legal, prompt,
      between: () => {
        if (truck && !truck.fall) drawTruck(anim.site.truck.kind, truck.x, truck.z + (forces ? Math.sin(now / 50) * 0.6 : 0));
        if (!anim) drawTruck(S.site.truck.kind, -7.5, ZD, {});
      },
    });
    if (truck && truck.fall) {
      drawTruck(anim.site.truck.kind, truck.x, truck.z, {});
      if (truck.z <= -9 && !anim.dusted) { anim.dusted = true; burst(P(truck.x / 2, 0, 0), 50, [C.dust, C.sand, C.cream], 2); }
    }
    // Debris
    if (fallen) {
      for (const d of debris) {
        if (now < anim.fallStart + d.delay) {
          drawMember({ x: d.ax, y: d.ay }, { x: d.bx, y: d.by }, d.mat, { far: d.far });
          continue;
        }
        d.vy += 0.35; d.ax += d.vx; d.bx += d.vx; d.ay += d.vy; d.by += d.vy * (1 + d.vr);
        const floor = P(0, 0, 0).y + 60 + (d.ax - P(0, 0, 0).x) * 0.5;
        if (d.ay > floor) { d.ay = floor; d.vx *= 0.6; if (!d.dusted) { d.dusted = true; burst({ x: d.ax, y: d.ay }, 4, [C.dust], 1); } }
        if (d.by > floor + 6) d.by = floor + 6;
        drawMember({ x: d.ax, y: d.ay }, { x: d.bx, y: d.by }, d.mat, { far: d.far });
      }
    }
    // Front props and the cast
    for (const o of props) {
      if (o.j < -0.9 || !visibleProp(o)) continue;
      const p = P(o.i, o.j, o.z);
      sprite(o.name, p.x, p.y);
    }
    drawCast(now, curSite);
    // Particles
    particles = particles.filter((q) => q.life > 0);
    for (const q of particles) {
      q.x += q.vx; q.y += q.vy; q.vy += 0.12; q.life -= FAST ? 100 : 1;
      rect(q.x, q.y, q.s, q.s, q.c);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    motes(now);
    // Dusk tint as daylight runs out; flash on a snap; diamond wipe between sites.
    if (!anim && dayFrac < 0.35) { g.globalAlpha = (0.35 - dayFrac) * 0.9; rect(0, 0, cam.W, cam.H, C.night); g.globalAlpha = 1; }
    if (flash > 0) { g.globalAlpha = flash * 0.7; rect(0, 0, cam.W, cam.H, C.cream); g.globalAlpha = 1; flash = Math.max(0, flash - 0.12); }
    const st = K.api.status();
    if (!anim && st !== 'playing') drawEnding(now, st);
    if (wipe > 0) {
      const r = (1 - wipe) * Math.max(cam.W, cam.H) * 1.2;
      g.fillStyle = C.night;
      for (let y = 0; y < cam.H; y += 2) {
        const dy = Math.abs(y - cam.H / 2), hw = Math.max(0, r - dy * 2);
        if (hw < cam.W) { rect(0, y, Math.max(0, cam.W / 2 - hw), 2, C.night); rect(cam.W / 2 + hw, y, cam.W, 2, C.night); }
      }
      wipe = FAST ? 0 : Math.max(0, wipe - 0.03);
    }
  }

  // Endings are staged in the world: fireworks and bunting at noon, or a dusky ravine with dust.
  function drawEnding(now, st) {
    if (st === 'won') {
      for (let n = 0; n < 6; n++) {
        const ph = ((now / 900) + n * 0.37) % 1;
        const cx = cam.W * (0.15 + 0.14 * n), cy = cam.H * 0.18 + (n % 2) * 24;
        const r = ph * 34, cols = [C.accent, C.red, C.teal, C.cream];
        for (let s = 0; s < 12; s++) {
          const ang = (s / 12) * Math.PI * 2;
          rect(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r * 0.8, 2, 2, cols[(s + n) % 4]);
        }
      }
    } else {
      g.globalAlpha = 0.45; rect(0, 0, cam.W, cam.H, C.night); g.globalAlpha = 1;
      for (let n = 0; n < 40; n++) rect(hash(n, 1, 9) * cam.W, (hash(n, 2, 9) * cam.H + now / 30 * (0.3 + hash(n, 3, 9))) % cam.H, 1, 1, C.dust);
    }
  }

  // ---------- tutorial: one prompt at the next useful object ----------
  function tutorialPrompt(S, legal) {
    if (K.api.status() !== 'playing' || S.siteIndex !== 0 || S.site.index !== 0 || S.attempts > 0) return null;
    const site = S.site;
    for (let k = 0; k < site.slots.length; k++) {
      if (!site.ref[k] || site.mats[k] || site.locked[k]) continue;
      const a = legal.find((x) => x.id === `slot-${k}`);
      if (a) return { id: a.id, key: placedThisSite(S) ? 'prompt.next' : 'prompt.first' };
    }
    return { id: 'test', key: 'prompt.test' };
  }
  const placedThisSite = (S) => S.site.mats.some((m, k) => m && !S.site.locked[k]);

  // ---------- DOM: hotspots, HUD, bubbles ----------
  const hotspots = document.getElementById('hotspots');
  const bubbles = document.getElementById('bubbles');
  const toolsEl = document.getElementById('tools');
  const goEl = document.getElementById('go');
  const promptEl = document.getElementById('prompt');
  const confirmEl = document.getElementById('confirm');
  const toastEl = document.getElementById('toast');
  const endEl = document.getElementById('end');
  const legendEl = document.getElementById('legend');
  let confirmInfo = null;

  function iconCanvas(name, w, h, scale = 1) {
    const c = document.createElement('canvas');
    const f = atlas[name];
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    const s = Math.min(w / f.w, h / f.h) * scale;
    x.drawImage(atlasImg, f.x, f.y, f.w, f.h, Math.round((w - f.w * s) / 2), Math.round((h - f.h * s) / 2), Math.round(f.w * s), Math.round(f.h * s));
    return c;
  }
  function paintIcons() {
    for (const c of document.querySelectorAll('canvas.icon')) {
      const x = c.getContext('2d');
      x.clearRect(0, 0, c.width, c.height);
      const kind = c.dataset.icon;
      const px = (a, b, w, h, col) => { x.fillStyle = col; x.fillRect(a, b, w, h); };
      if (kind === 'coin') { px(2, 1, 6, 8, C.ink); px(1, 2, 8, 6, C.ink); px(3, 2, 4, 6, C.accent); px(2, 3, 6, 4, C.accent); px(4, 3, 1, 4, C.cream); }
      if (kind === 'sun') { px(3, 0, 4, 10, C.accent); px(0, 3, 10, 4, C.accent); px(2, 2, 6, 6, C.sunCore); }
      if (kind === 'note') { px(6, 1, 2, 7, C.ink); px(6, 1, 4, 2, C.ink); px(2, 6, 5, 3, C.ink); }
      if (kind === 'pull' || kind === 'push') {
        const col = kind === 'pull' ? C.teal : C.red;
        px(3, 3, 8, 1, C.ink);
        if (kind === 'pull') { px(0, 3, 1, 1, col); px(1, 2, 1, 3, col); px(2, 1, 1, 5, col); px(13, 3, 1, 1, col); px(12, 2, 1, 3, col); px(11, 1, 1, 5, col); }
        else { px(4, 3, 1, 1, col); px(3, 2, 1, 3, col); px(2, 1, 1, 5, col); px(9, 3, 1, 1, col); px(10, 2, 1, 3, col); px(11, 1, 1, 5, col); }
      }
    }
  }

  const TOOL_ICON = { timber: 'timber-stack', cable: 'cable-spool', steel: 'ibeam-stack' };
  function layout() {
    const S = K.S;
    const st = K.api.status();
    const legal = st === 'playing' ? K.api.legalActions() : [];
    const site = shownSite();
    const prompt = anim ? null : tutorialPrompt(S, legal);
    // Slot hotspots on the near truss
    hotspots.replaceChildren();
    if (!anim) {
      const r = Math.max(12, 9 * cam.p / cam.dpr);
      for (const a of legal) {
        if (!a.id.startsWith('slot-')) continue;
        const k = Number(a.id.slice(5));
        const p = toCss(...Object.values(slotPoint(S.site, k)));
        const b = document.createElement('button');
        b.className = 'hotspot';
        b.setAttribute('data-ga-action', a.id);
        b.setAttribute('data-ga-world-object', a.id);
        const removing = S.site.mats[k] === S.tool;
        b.setAttribute('aria-label', `${t(removing ? 'action.slot.remove' : 'action.slot')} · ${t(`tool.${S.tool}`)}`);
        Object.assign(b.style, { left: `${p.x - r}px`, top: `${p.y - r}px`, width: `${2 * r}px`, height: `${2 * r}px` });
        const tag = document.createElement('span');
        tag.className = 'tag ga-tooltip';
        tag.textContent = `${t(removing ? 'action.slot.remove' : 'action.slot')}: ${t(`tool.${S.tool}`)}`;
        b.append(tag);
        if (prompt && prompt.id === a.id) b.classList.add('prompted');
        hotspots.append(b);
      }
    }
    // Tools
    toolsEl.replaceChildren();
    for (const id of ['timber', 'cable', 'steel']) {
      const open = S.site.tools.includes(id);
      const b = document.createElement('button');
      b.className = 'ga-button tool';
      if (!open) { b.classList.add('locked'); b.disabled = true; }
      const current = S.tool === id;
      b.setAttribute('aria-pressed', String(current));
      if (open && !current && legal.some((a) => a.id === `tool-${id}`)) b.setAttribute('data-ga-action', `tool-${id}`);
      b.append(iconCanvas(TOOL_ICON[id], 48, 40));
      const name = document.createElement('b'); name.textContent = t(`tool.${id}`);
      const hint = document.createElement('small'); hint.className = 'hint'; hint.textContent = open ? t(`tool.${id}.hint`) : t('tool.locked');
      const cost = document.createElement('small'); cost.className = 'cost';
      const coin = document.createElement('canvas'); coin.className = 'icon'; coin.dataset.icon = 'coin'; coin.width = 10; coin.height = 10;
      cost.append(coin, document.createTextNode(String(L.MATERIALS[id].cost)));
      const label = document.createElement('span'); label.append(name, document.createTextNode(' '), cost);
      b.append(label, hint);
      if (anim) b.disabled = true;
      toolsEl.append(b);
    }
    goEl.replaceChildren();
    if (st === 'playing') {
      const go = document.createElement('button');
      go.className = 'ga-button';
      go.setAttribute('data-primary', '');
      go.setAttribute('data-ga-action', 'test');
      go.textContent = t('action.test');
      if (anim) go.disabled = true;
      goEl.append(go);
    }
    paintIcons();
    // HUD
    const truckName = t(`truck.${site.truck.kind}`);
    const siteNo = anim ? (anim.pass ? S.siteIndex : S.siteIndex + 1) : Math.min(S.siteIndex + 1, S.spec.sites.length);
    document.getElementById('hud-site').textContent = `${t('hud.site', { n: siteNo, total: S.spec.sites.length })} · ${t(`site.${site.id}`)}`;
    document.getElementById('goal').textContent = t('goal', { truck: truckName, weight: site.truck.weight, site: t(`site.${site.id}`) });
    document.getElementById('hud-coins').textContent = String(S.site.budget);
    const trucksEl = document.getElementById('hud-trucks');
    trucksEl.replaceChildren();
    for (let n = 0; n < S.trucksStart; n++) {
      const c = iconCanvas(`truck-${S.site.truck.kind}`, 26, 16);
      c.className = `truck${n < S.trucks ? '' : ' gone'}`;
      trucksEl.append(c);
    }
    trucksEl.setAttribute('aria-label', `${t('hud.trucks')}: ${S.trucks}`);
    const day = document.getElementById('hud-day');
    day.style.width = `${Math.round(100 * Math.max(0, 1 - S.site.day / S.site.daylight))}%`;
    legendEl.hidden = !(S.lastTest || S.siteIndex > 0) || !!anim || st !== 'playing';
    // Prompt
    if (prompt && st === 'playing') {
      promptEl.hidden = false;
      promptEl.setAttribute('data-ga-prompt', prompt.id);
      promptEl.textContent = t(prompt.key);
      let p;
      if (prompt.id === 'test') {
        const r = goEl.firstChild?.getBoundingClientRect();
        p = r ? { x: r.left + r.width / 2, y: r.top } : { x: cam.cssW / 2, y: cam.cssH - 80 };
        promptEl.classList.remove('below');
      } else {
        p = toCss(...Object.values(slotPoint(S.site, Number(prompt.id.slice(5)))));
        promptEl.classList.toggle('below', p.y < cam.cssH * 0.32);
      }
      const half = Math.min(promptEl.offsetWidth / 2 + 8, cam.cssW / 2);
      promptEl.style.left = `${Math.max(half, Math.min(cam.cssW - half, p.x))}px`;
      promptEl.style.top = `${p.y}px`;
    } else {
      promptEl.hidden = true;
      promptEl.removeAttribute('data-ga-prompt');
    }
    // Confirmation of the last placement
    if (confirmInfo && st === 'playing' && !anim) {
      confirmEl.hidden = false;
      confirmEl.setAttribute('data-ga-confirmed', confirmInfo.id);
      const { material } = confirmInfo;
      confirmEl.textContent = material ? t('confirm.place', { part: t(`tool.${material}`) }) : t('confirm.remove');
    } else {
      confirmEl.hidden = true;
    }
    // Stack the legend and the confirmation above the bottom band, whatever height it wraps to, and keep the
    // confirmation clear of the prompt over the truck button.
    const bandTop = document.querySelector('.band.bottom').getBoundingClientRect().top;
    let stack = innerHeight - bandTop + 8;
    if (!legendEl.hidden) { legendEl.style.bottom = `${stack}px`; stack += legendEl.offsetHeight + 8; }
    confirmEl.style.bottom = `${stack}px`;
    if (!confirmEl.hidden && !promptEl.hidden) {
      const c = confirmEl.getBoundingClientRect(), q = promptEl.getBoundingClientRect();
      if (c.left < q.right && q.left < c.right && c.top < q.bottom && q.top < c.bottom) confirmEl.style.bottom = `${innerHeight - q.top + 8}px`;
    }
    // Ending
    if (st !== 'playing' && !anim) {
      endEl.hidden = false;
      endEl.className = `ga-panel end ${st}`;
      document.getElementById('end-title').textContent = st === 'won' ? t('end.won', { n: S.spec.sites.length }) : t('end.lost');
      document.getElementById('end-sites').textContent = t('end.sites', { n: S.results.length, total: S.spec.sites.length });
      const { budgetLeft } = R.env.verify(S).metrics;
      document.getElementById('end-score').textContent = t('end.score', { score: budgetLeft });
    } else endEl.hidden = true;
    placeBubbles();
  }

  function placeBubbles() {
    const now = performance.now();
    const frag = [];
    for (const id of ['lin', 'bao', 'granny', 'kid']) {
      const c = cast[id];
      if (!c.line || now > c.lineUntil || !c.screen) continue;
      const p = toCss(c.screen.x, c.screen.y - 2);
      const b = document.createElement('div');
      b.className = 'bubble ga-dialogue';
      b.dataset.speaker = id;
      const face = iconCanvas(c.pose, 24, 24, 1.9);
      const body = document.createElement('div');
      const name = document.createElement('b'); name.textContent = t(`name.${id}`);
      body.append(name, document.createTextNode(c.line));
      b.append(face, body);
      b.style.left = `${p.x}px`; b.style.top = `${p.y}px`;
      frag.push(b);
    }
    bubbles.replaceChildren(...frag);
    const hudBottom = hudEl.getBoundingClientRect().bottom + 4;
    for (const b of frag) {
      const r = b.getBoundingClientRect();
      const half = r.width / 2 + 4;
      const x = Math.max(half, Math.min(cam.cssW - half, parseFloat(b.style.left)));
      b.style.left = `${x}px`;
      if (r.top < hudBottom) {
        const c = cast[b.dataset.speaker];
        const foot = toCss(c.screen.x, c.screen.y + c.screen.h + 4);
        b.classList.add('under');
        b.style.top = `${foot.y}px`;
      }
    }
    // No bubble may cover another bubble, the end card, the onboarding prompt, the prompted slot's tag or
    // the confirmation: slide it clear, or drop it.
    const endBox = endEl.hidden ? null : endEl.getBoundingClientRect();
    const floor = cam.cssH - (document.querySelector('.band.bottom')?.getBoundingClientRect().height || 0) - 4;
    const hit = (a, r) => a.left < r.right + 4 && r.left < a.right + 4 && a.top < r.bottom + 4 && r.top < a.bottom + 4;
    const placed = [promptEl, confirmEl, document.querySelector('.hotspot.prompted .tag')]
      .filter((el) => el && !el.hidden).map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    for (const b of frag) {
      let r = b.getBoundingClientRect();
      for (let pass = 0; pass < placed.length + 1; pass++) {
        const other = placed.find((o) => hit(r, o));
        if (!other) break;
        const down = other.bottom + 8 - r.top;
        const up = r.bottom - (other.top - 8);
        const dy = r.bottom + down <= floor ? down : -up;
        b.style.top = `${parseFloat(b.style.top) + dy}px`;
        r = b.getBoundingClientRect();
      }
      if (placed.some((o) => hit(r, o)) || (endBox && hit(r, endBox)) || r.top < hudBottom - 4 || r.bottom > floor + 4) {
        b.remove();
        continue;
      }
      placed.push(r);
    }
  }

  function toast(text, tone) {
    if (FAST) return;
    toastEl.hidden = false;
    toastEl.dataset.tone = tone;
    toastEl.textContent = text;
    // Centre it at 22% of the height, but never let it (stamped in at 1.6x) reach the HUD plates.
    const clear = hudEl.getBoundingClientRect().bottom + 8 + 0.8 * toastEl.offsetHeight;
    toastEl.style.top = `${Math.max(innerHeight * 0.22, clear)}px`;
    toastEl.classList.remove('go'); void toastEl.offsetWidth; toastEl.classList.add('go');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { toastEl.hidden = true; }, 2300);
  }

  // ---------- input ----------
  // A hover tag is a pointer hint: once the slot is clicked it would sit under the bark and the
  // confirmation, so it stays hidden until the pointer moves again.
  addEventListener('pointermove', () => document.body.classList.remove('tags-off'), { passive: true });
  document.body.addEventListener('click', (e) => {
    AUDIO.unlock();
    const el = e.target.closest('[data-ga-action]');
    if (el?.classList.contains('hotspot')) document.body.classList.add('tags-off');
    if (el && !anim) { act(el.getAttribute('data-ga-action')); return; }
    if (e.target === stage && !anim && K.api.status() === 'playing') {
      // A tap near a slot counts as tapping its marker (phones).
      const S = K.S;
      let best = null, bd = 34;
      for (const a of K.api.legalActions()) {
        if (!a.id.startsWith('slot-')) continue;
        const q = toCss(...Object.values(slotPoint(S.site, Number(a.id.slice(5)))));
        const d = Math.hypot(q.x - e.clientX, q.y - e.clientY);
        if (d < bd) { bd = d; best = a.id; }
      }
      if (best) act(best);
    }
  });
  function act(id) { K.api.step(id); }
  document.getElementById('again').addEventListener('click', () => { K.api.reset((K.S.seed % 100000) + 1); });
  document.getElementById('lang').addEventListener('click', async () => {
    if (!(await window.GALocale.toggle())) return;
    for (const id of Object.keys(cast)) if (cast[id].key) cast[id].line = t(cast[id].key, cast[id].vars);
    layout();
  });
  document.getElementById('mute').addEventListener('click', (e) => {
    AUDIO.unlock();
    AUDIO.setMuted(!AUDIO.muted);
    e.currentTarget.setAttribute('aria-pressed', String(AUDIO.muted));
  });
  addEventListener('keydown', (e) => {
    if (anim || K.api.status() !== 'playing') return;
    const map = { 1: 'tool-timber', 2: 'tool-cable', 3: 'tool-steel', Enter: 'test' };
    const id = map[e.key];
    if (id && K.api.legalActions().some((a) => a.id === id)) act(id);
  });

  // ---------- reacting to steps ----------
  function siteIntro(S) {
    const id = S.site.id;
    say('granny', `intro.${id}.granny`, {}, 5200);
    setTimeout(() => { if (K.S.site.id === id) say('bao', `intro.${id}.bao`, {}, 5200); }, FAST || REDUCED ? 0 : 1300);
    setPose('lin', 'lin-idle'); setPose('bao', 'bao-nervous'); setPose('granny', 'granny-cross'); setPose('kid', 'kid-cheer');
  }
  // The kernel may be stepped and restored thousands of times in one synchronous burst (look-ahead
  // agents). Record what happened and present it once, in a microtask, before the browser paints:
  // a reset or restore discards the steps recorded before it, since those states no longer exist.
  let pending = null;
  K.on((ev, a) => {
    if (!pending) { pending = { reset: false, steps: [] }; queueMicrotask(present); }
    if (ev === 'reset' || ev === 'restore') { pending.reset = true; pending.steps = []; return; }
    pending.steps.push({ a, events: (K.S.events || []).slice() });
  });
  function present() {
    const p = pending;
    pending = null;
    if (p.reset) presentReset(K.S);
    for (const s of p.steps) presentStep(K.S, s.a, s.events);
  }
  function presentReset(S) {
    anim = null; particles = []; debris = []; fx = []; confirmInfo = null;
    document.getElementById('world').classList.remove('busy');
    for (const id of Object.keys(cast)) { cast[id].line = ''; }
    frameSite(S.site);
    siteIntro(S);
    layout();
  }
  function presentStep(S, a, events) {
    lastAction = a.id;
    if (anim) { anim = null; debris = []; AUDIO.engine(false); document.getElementById('world').classList.remove('busy'); }
    for (const e of events) {
      if (e.kind === 'place') {
        AUDIO.play('place');
        setPose('lin', 'lin-point', a.id);
        say('lin', `bark.${e.mat}`, {}, 2600);
        confirmInfo = { id: a.id, material: e.mat };
        if (!REDUCED) fx.push({ kind: 'place', slot: e.slot, mat: e.mat, t0: performance.now() });
        if (!REDUCED) burst(slotPoint(S.site, e.slot), 10, [C.dust, C.cream], 1.2);
      }
      if (e.kind === 'remove') {
        if (!REDUCED) fx.push({ kind: 'remove', slot: e.slot, mat: e.mat, t0: performance.now() });
        AUDIO.play('remove'); setPose('lin', 'lin-idle', a.id); say('lin', 'bark.remove', {}, 2000);
        confirmInfo = { id: a.id };
      }
    }
    if (a.id.startsWith('tool-')) {
      AUDIO.play('tool'); setPose('lin', 'lin-point', a.id); say('lin', `bark.${a.id.replace('-', '.')}`, {}, 2400);
    }
    const tested = events.find((e) => e.kind === 'crossed' || e.kind === 'collapse');
    if (tested) {
      confirmInfo = null;
      if (tested.dusk) { say('lin', 'bark.dusk', {}, 2000); AUDIO.play('dusk'); }
      if (!FAST) startAnim(S, tested);
      else {
        if (tested.kind === 'crossed') { setPose('lin', 'lin-cheer', a.id); say('lin', 'result.cross.lin'); }
        else { setPose('lin', 'lin-shock', a.id); say('lin', `result.${tested.cause}.lin`); }
      }
      const crewed = tested.kind === 'collapse' && tested.crew;
      if ((tested.kind === 'crossed' || crewed) && K.api.status() === 'playing') {
        const delay = FAST ? 0 : 600 + (anim ? anim.frames.length * anim.rollMs : 0) + (crewed ? 3600 : 2700);
        setTimeout(() => { if (!anim) siteIntro(K.S); }, delay);
      }
      if (K.api.status() === 'won' && !FAST) setTimeout(() => AUDIO.play('win'), 4000);
    }
    if (!anim) frameSite(S.site);
    layout();
  }

  // ---------- life witness (who is on screen, doing what) ----------
  window.__GA_LIFE__ = () => {
    const world = document.getElementById('world').getBoundingClientRect();
    const actors = ['lin', 'bao', 'granny', 'kid'].map((id) => {
      const c = cast[id];
      if (!c.screen) return null;
      const head = toCss(c.screen.x, c.screen.y + 6);
      return { id, role: id === 'lin' ? 'player' : 'npc', head: { x: head.x - world.left, y: head.y - world.top },
        height: c.screen.h * cam.p / cam.dpr, pose: c.pose, poseRevision: c.rev, action: c.action || null,
        line: c.line && performance.now() < c.lineUntil ? c.line : '' };
    }).filter(Boolean);
    const o = toCss(...Object.values(P(0, 0, ZD))), ai = toCss(...Object.values(P(1, 0, ZD))), aj = toCss(...Object.values(P(0, 1, ZD))), up = toCss(...Object.values(P(0, 0, ZD + 12)));
    return { actors, depth: { mode: 'isometric', origin: o, across: ai, away: aj, up } };
  };

  // ---------- main loop ----------
  let lastBubble = '';
  function frame(now) {
    drawWorld(now);
    sg.setTransform(1, 0, 0, 1, 0, 0);
    sg.imageSmoothingEnabled = false;
    sg.drawImage(lo, 0, 0, cam.W, cam.H, 0, 0, cam.W * cam.p, cam.H * cam.p);
    // Re-place speech bubbles as soon as a speaker moves, changes pose or a line starts or ends.
    const sig = ['lin', 'bao', 'granny', 'kid'].map((id) => {
      const c = cast[id];
      return c.line && now <= c.lineUntil && c.screen ? `${c.rev}:${Math.round(c.screen.x)}:${Math.round(c.screen.y)}` : '-';
    }).join('|');
    if (sig !== lastBubble) { lastBubble = sig; placeBubbles(); }
    requestAnimationFrame(frame);
  }
  addEventListener('resize', () => { resize(); layout(); });
  const seed = Number(params.get('seed')) || 1;
  cam.dpr = Math.min(3, window.devicePixelRatio || 1); cam.cssW = innerWidth; cam.cssH = innerHeight;
  K.api.reset(seed);
  window.__GA__ = K.api;
  resize();
  // The pixel font can arrive after the first layout and resize the HUD plates and the prompt: frame the site
  // and place everything again whenever one of them changes size (not on the player's first tap).
  let relayout = 0;
  const sized = new ResizeObserver(() => {
    cancelAnimationFrame(relayout);
    relayout = requestAnimationFrame(() => { frameSite(shownSite()); layout(); });
  });
  [hudEl, footEl, promptEl].forEach((el) => sized.observe(el));
  requestAnimationFrame(frame);
})();
