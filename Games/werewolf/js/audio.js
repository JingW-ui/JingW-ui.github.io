/* 狼人杀·面杀版 —— 音频播放（法官旁白=克隆音色 / 音效）
 * 全部是本地 mp3：assets/audio/narrator/*.mp3 与 assets/audio/sfx/*.mp3
 * 浏览器要求「用户手势之后」才允许出声：在首次点击「创建房间 / 进入游戏 / 开始游戏」等按钮时调用 WWAudio.unlock()。
 */
window.WWAudio = (function () {
  var NARR_DIR = 'assets/audio/narrator/';
  var SFX_DIR = 'assets/audio/sfx/';

  var NARR_NAMES = [
    'game_start', 'night_close', 'wolf_open', 'wolf_close', 'wolf_king_open',
    'seer_open', 'seer_close', 'witch_open', 'witch_close', 'guard_open', 'guard_close',
    'wolf_child_open', 'wolf_child_close', 'knight_duel',
    'wolf_action', 'wolf_child_action', 'seer_action', 'witch_action', 'guard_action', 'knight_action',
    'day_break', 'peaceful_night', 'night_dead_prefix', 'vote_out_prefix', 'speak', 'vote',
    'wolf_win', 'good_win', 'reveal',
    'num_1', 'num_2', 'num_3', 'num_4', 'num_5', 'num_6', 'num_7', 'num_8', 'num_9', 'num_10', 'num_11', 'num_12',
  ];
  var SFX_NAMES = ['wolf_howl', 'night_ambience', 'day_ambient', 'death', 'victory', 'flip', 'deal', 'gavel'];

  var muted = false;
  var seqToken = 0;
  var active = [];        // 当前正在播放的旁白/音效 Audio（随 seq 切换而中断）
  var loose = [];         // 独立叠加音效（如氛围栏里的狼嚎），不打断旁白
  var ambient = null;     // 循环环境音 Audio
  var ambientName = '';
  var ambientVol = 0.3;
  var narrActive = 0;     // 正在播报的旁白数量：>0 时压低环境音
  var DUCK = 0.3;
  var preloaded = false;

  function applyAmbientVol() {
    if (!ambient) return;
    var v = ambientVol * (narrActive > 0 ? DUCK : 1);
    if (v > 1) v = 1;
    if (v < 0) v = 0;
    try { ambient.volume = v; } catch (e) {}
  }

  function urlOf(kind, name) {
    if (kind === 'narrator') return NARR_DIR + name + '.mp3';
    return SFX_DIR + name + '.mp3?v=20261224j';
  }

  function makeAudio(kind, name) {
    var isNarr = kind === 'narrator';
    var a = new Audio(urlOf(kind, name));
    a.preload = 'auto';
    a.volume = isNarr ? 1 : 0.85;
    return a;
  }

  /** 提前把全部音频拉进浏览器缓存，避免第一次点按钮时卡顿 */
  function preloadAll() {
    if (preloaded) return;
    preloaded = true;
    try {
      NARR_NAMES.forEach(function (n) { var a = new Audio(urlOf('narrator', n)); a.preload = 'auto'; a.load(); });
      SFX_NAMES.forEach(function (n) { var a = new Audio(urlOf('sfx', n)); a.preload = 'auto'; a.load(); });
    } catch (e) { /* ignore */ }
  }

  /** 在用户手势回调里调用：预热缓存，之后播放不会被浏览器拦截 */
  function unlock() {
    preloadAll();
    try {
      var silent = new Audio('data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQxAADB8AhSmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXf5e/we3l1hWSMzwSvCAEwmlRpMEMbRxpLZakq0IOH9SiFELBQmVMMItShTYoymxaBSS5da4pQ==');
      silent.volume = 0;
      var p = silent.play();
      if (p && p.catch) p.catch(function () {});
      // 首次手势顺带把已经选好的环境音唤醒（处理自动播放被拦截的情况）
      if (ambient && ambient.paused && !muted) {
        var q = ambient.play();
        if (q && q.catch) q.catch(function () {});
      }
    } catch (e) { /* ignore */ }
  }

  function playItem(it) {
    return new Promise(function (resolve) {
      if (it.wait) { setTimeout(resolve, it.wait); return; }
      if (muted) { resolve(); return; }
      var isNarr = !!it.narr;
      var a = isNarr ? makeAudio('narrator', it.narr) : makeAudio('sfx', it.sfx);
      if (it.vol !== undefined) a.volume = it.vol;
      active.push(a);
      if (isNarr) { narrActive++; applyAmbientVol(); }
      var done = false;
      function fin() {
        if (done) return;
        done = true;
        var i = active.indexOf(a);
        if (i >= 0) active.splice(i, 1);
        if (isNarr) { narrActive = Math.max(0, narrActive - 1); applyAmbientVol(); }
        resolve();
      }
      a.onended = fin;
      a.onerror = fin;
      try {
        var p = a.play();
        if (p && p.catch) p.catch(fin);
      } catch (e) { fin(); }
      // 兜底：如果被浏览器拦截/无声失败，不能卡死整条序列
      setTimeout(function () { if (a.paused || a.ended) fin(); }, 4000);
    });
  }

  function stopSeq() {
    seqToken++;
    active.slice().forEach(function (a) { try { a.pause(); } catch (e) {} });
    active = [];
    narrActive = 0;
    applyAmbientVol();
  }

  /** 独立叠加播放一次性音效（狼嚎等）：不打断正在播的旁白，也不停环境音 */
  function oneShot(name, vol) {
    if (muted) return;
    try {
      var a = makeAudio('sfx', name);
      if (vol !== undefined) a.volume = vol;
      loose.push(a);
      var drop = function () { var i = loose.indexOf(a); if (i >= 0) loose.splice(i, 1); };
      a.addEventListener('ended', drop);
      a.addEventListener('error', drop);
      var p = a.play();
      if (p && p.catch) p.catch(drop);
    } catch (e) { /* ignore */ }
  }

  /** 按顺序播放一组项目：{ narr: '狼人请睁眼' } / { sfx: 'wolf_howl', vol: 0.6 } / { wait: 600 } */
  function seq(items, opts) {
    opts = opts || {};
    stopSeq();
    var my = seqToken;
    var p = Promise.resolve();
    (items || []).forEach(function (it) {
      p = p.then(function () {
        if (my !== seqToken) return;
        if (opts.onStep) { try { opts.onStep(it); } catch (e) {} }
        return playItem(it);
      });
    });
    return p.then(function () { if (my === seqToken && opts.onDone) opts.onDone(); });
  }

  function narr(name, vol) { return seq([{ narr: name, vol: vol === undefined ? 1 : vol }]); }
  function sfx(name, vol) { return seq([{ sfx: name, vol: vol === undefined ? 0.85 : vol }]); }

  function ambientStart(name, vol) {
    if (vol !== undefined) ambientVol = vol;
    if (ambient && ambientName === name) {
      applyAmbientVol();
      if (!muted && ambient.paused) { try { var p = ambient.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
      return;
    }
    ambientStop();
    ambientName = name;
    ambient = makeAudio('sfx', name);
    ambient.loop = true;
    applyAmbientVol();
    if (!muted) {
      try { var q = ambient.play(); if (q && q.catch) q.catch(function () {}); } catch (e) {}
    }
  }

  function ambientStop() {
    if (ambient) { try { ambient.pause(); } catch (e) {} }
    ambient = null;
    ambientName = '';
  }

  function setMuted(m) {
    muted = !!m;
    if (muted) {
      active.slice().forEach(function (a) { try { a.pause(); } catch (e) {} });
      loose.slice().forEach(function (a) { try { a.pause(); } catch (e) {} });
      if (ambient) { try { ambient.pause(); } catch (e) {} }
    } else if (ambient) {
      try { var p = ambient.play(); if (p && p.catch) p.catch(function () {}); } catch (e) {}
    }
  }

  function toggleMute() { setMuted(!muted); return muted; }
  function isMuted() { return muted; }
  function currentAmbient() { return ambientName; }

  return {
    unlock: unlock, preloadAll: preloadAll,
    seq: seq, narr: narr, sfx: sfx, oneShot: oneShot, stopSeq: stopSeq,
    ambientStart: ambientStart, ambientStop: ambientStop, currentAmbient: currentAmbient,
    setMuted: setMuted, toggleMute: toggleMute, isMuted: isMuted,
    NARR_NAMES: NARR_NAMES, SFX_NAMES: SFX_NAMES,
  };
})();