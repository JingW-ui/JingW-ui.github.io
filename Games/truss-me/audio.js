// Chiptune sound and music, synthesised with WebAudio (no files except the pack's contact thud).
(() => {
  let ctx = null, master = null, musicGain = null, muted = false, musicTimer = 0, engine = null, thud = null;
  const NOTE = (n) => 440 * Math.pow(2, (n - 69) / 12);

  // Creating an AudioContext can stall the main thread for a few hundred milliseconds, so it is built
  // while the page is idle (suspended, as browsers require) and the first tap only resumes it. If the
  // idle build has not happened yet, it runs just after the tap instead of inside the input handler.
  let pending = false;
  function unlock() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    if (pending) return;
    pending = true;
    setTimeout(() => { pending = false; start(); if (ctx?.state === 'suspended') ctx.resume(); }, 0);
  }
  (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => { try { start(); } catch { ctx = null; } }, { timeout: 3000 });
  function start() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
    musicGain = ctx.createGain();
    musicGain.gain.value = 0.16;
    musicGain.connect(master);
    fetch(new URL('assets/style-cozy-pixel/contact.ogg', document.currentScript?.src || location.href))
      .then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { thud = buf; }).catch(() => {});
    startMusic();
  }

  function tone(freq, t0, dur, { type = 'square', vol = 0.2, slide = 0, dest = master } = {}) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    o.connect(g).connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }
  function noise(t0, dur, { vol = 0.3, freq = 1200, q = 0.8, type = 'bandpass' } = {}) {
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < len; i++) { seed = (seed * 1103515245 + 12345) >>> 0; d[i] = (seed / 4294967296) * 2 - 1; }
    const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = buf; f.type = type; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t0);
  }

  const SFX = {
    place(t) {
      if (thud) { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = thud; g.gain.value = 0.5; s.connect(g).connect(master); s.start(t); }
      tone(NOTE(72), t, 0.08, { vol: 0.12 }); tone(NOTE(79), t + 0.05, 0.1, { vol: 0.1 });
    },
    remove(t) { tone(NOTE(76), t, 0.07, { vol: 0.1 }); tone(NOTE(67), t + 0.05, 0.1, { vol: 0.1 }); },
    tool(t) { tone(NOTE(84), t, 0.05, { vol: 0.08, type: 'triangle' }); },
    deny(t) { tone(NOTE(50), t, 0.15, { vol: 0.12, type: 'sawtooth' }); },
    creak(t) { noise(t, 0.25, { vol: 0.12, freq: 380, q: 6 }); tone(NOTE(43), t, 0.25, { vol: 0.05, type: 'sawtooth', slide: 1.08 }); },
    snap(t) { noise(t, 0.18, { vol: 0.5, freq: 2400, q: 0.6, type: 'highpass' }); tone(NOTE(40), t, 0.3, { vol: 0.25, type: 'square', slide: 0.5 }); },
    crash(t) { noise(t, 1.4, { vol: 0.5, freq: 300, q: 0.5, type: 'lowpass' }); tone(NOTE(31), t, 0.9, { vol: 0.3, type: 'triangle', slide: 0.6 }); },
    whoosh(t) { noise(t, 0.6, { vol: 0.15, freq: 900, q: 1.5 }); },
    cheer(t) { [72, 76, 79, 84, 88].forEach((n, i) => tone(NOTE(n), t + i * 0.09, 0.22, { vol: 0.12 })); },
    coin(t) { tone(NOTE(88), t, 0.06, { vol: 0.1 }); tone(NOTE(95), t + 0.06, 0.16, { vol: 0.1 }); },
    fail(t) { [67, 63, 60, 55].forEach((n, i) => tone(NOTE(n), t + i * 0.14, 0.24, { vol: 0.12, type: 'triangle' })); },
    dusk(t) { [79, 74, 71].forEach((n, i) => tone(NOTE(n), t + i * 0.12, 0.2, { vol: 0.08, type: 'triangle' })); },
    win(t) { [60, 64, 67, 72, 67, 72, 76, 79].forEach((n, i) => tone(NOTE(n), t + i * 0.12, 0.3, { vol: 0.12 })); },
  };

  function play(name) {
    if (!ctx || muted || !SFX[name]) return;
    SFX[name](ctx.currentTime + 0.01);
  }

  function setEngine(on, speed = 1) {
    if (!ctx) return;
    if (on && !engine) {
      const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain();
      o.type = 'sawtooth'; o.frequency.value = 48; f.type = 'lowpass'; f.frequency.value = 260; g.gain.value = 0.0001;
      o.connect(f).connect(g).connect(master); o.start();
      g.gain.exponentialRampToValueAtTime(0.09, ctx.currentTime + 0.3);
      engine = { o, g };
    }
    if (engine) engine.o.frequency.setTargetAtTime(40 + speed * 22, ctx.currentTime, 0.1);
    if (!on && engine) {
      const e = engine; engine = null;
      e.g.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.08);
      e.o.stop(ctx.currentTime + 0.5);
    }
  }

  // A small looping tune: bass on triangle, lead on square. 16 steps per bar, 4 bars.
  const LEAD = [72, 0, 76, 0, 79, 0, 76, 74, 72, 0, 74, 0, 76, 0, 0, 0, 69, 0, 72, 0, 76, 0, 74, 72, 71, 0, 72, 0, 74, 0, 0, 0,
    72, 0, 76, 0, 79, 0, 81, 79, 77, 0, 76, 0, 74, 0, 72, 0, 74, 0, 71, 0, 67, 0, 71, 74, 72, 0, 0, 0, 0, 0, 0, 0];
  const BASS = [48, 55, 52, 55, 45, 52, 48, 52, 41, 48, 45, 48, 43, 50, 47, 50];
  function startMusic() {
    let step = 0, next = ctx.currentTime + 0.2;
    const dt = 60 / 112 / 4;
    clearInterval(musicTimer);
    musicTimer = setInterval(() => {
      if (!ctx) return;
      while (next < ctx.currentTime + 0.25) {
        const lead = LEAD[step % LEAD.length];
        if (lead) tone(NOTE(lead), next, dt * 1.8, { vol: 0.06, dest: musicGain });
        if (step % 4 === 0) tone(NOTE(BASS[(step / 4) % BASS.length]), next, dt * 3.5, { vol: 0.12, type: 'triangle', dest: musicGain });
        if (step % 8 === 4) noise(next, 0.05, { vol: 0.04, freq: 6000, q: 0.7, type: 'highpass' });
        step += 1; next += dt;
      }
    }, 80);
  }

  window.GAAudio = {
    unlock,
    play,
    engine: setEngine,
    get muted() { return muted; },
    setMuted(v) { muted = v; if (master) master.gain.value = v ? 0 : 0.5; },
  };
})();
