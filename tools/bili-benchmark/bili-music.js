/* bilibili-up-insight · 音乐库、音频播放器与同步歌词（滑动预览确认跳转） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_MUSIC = 'bui-music-lib-v1';

  function defaultLib() { return { tracks: {}, order: [], liked: {}, recent: [] }; }
  var lib = Object.assign(defaultLib(), BUI.lsGet(LS_MUSIC, {}));
  if (!lib.tracks || typeof lib.tracks !== 'object') lib.tracks = {};

  function saveLib() { BUI.lsSet(LS_MUSIC, lib); }

  var player = {
    audio: null, currentBvid: '', queue: [], playing: false, mode: 'order', // order | random | loop-one
    lyrics: [], lyricDoc: '', lyricLoading: false, lyricError: '', lyricNoSub: false,
    previewMode: false, previewIdx: -1, previewEverLeft: false, activeLyricIdx: -1,
    programmaticScroll: false, scrollTimer: null, openOverlay: false,
    loadingAudio: false, audioErr: '', objectUrl: '',
    compactView: false, sheet: '', speed: 1.0,
  };
  BUI.player = player;
  BUI.musicLib = lib;

  function ensureAudio() {
    if (player.audio) return player.audio;
    var a = document.createElement('audio');
    a.id = 'buiAudioEl'; a.preload = 'auto'; a.style.display = 'none';
    try { a.playbackRate = player.speed || 1.0; } catch (e) {}
    document.body.appendChild(a);
    a.addEventListener('timeupdate', onTimeUpdate);
    a.addEventListener('play', function () { player.playing = true; syncPlayerUi(); startTick(); });
    a.addEventListener('pause', function () { player.playing = false; syncPlayerUi(); });
    a.addEventListener('ended', function () {
      if (player.mode === 'loop-one') { a.currentTime = 0; a.play().catch(function () {}); }
      else nextTrack(true);
    });
    a.addEventListener('error', function () {
      if (player.currentBvid && !player.audioErr) {
        player.audioErr = '音频流播放失败（可能是中继尚未放行音频 CDN），正在尝试完整拉取…';
        renderPlayerOverlay();
        fallbackBlobPlay();
      }
    });
    player.audio = a;
    return a;
  }

  function startTick() {
    if (player._tickOn) return;
    player._tickOn = true;
    function tick() {
      if (!player._tickOn) return;
      if (player.audio && !player.audio.paused) {
        updateProgressBar();
        requestAnimationFrame(tick);
      } else {
        player._tickOn = false;
      }
    }
    requestAnimationFrame(tick);
  }

  function onTimeUpdate() {
    updateProgressBar();
    if (!player.lyrics.length) return;
    var t = player.audio.currentTime || 0;
    var idx = -1;
    for (var i = 0; i < player.lyrics.length; i++) {
      if (player.lyrics[i].from <= t + 0.12) idx = i; else break;
    }
    if (idx !== player.activeLyricIdx) {
      player.activeLyricIdx = idx;
      highlightLyric(idx);
    }
  }

  function updateProgressBar() {
    var a = player.audio;
    if (!a) return;
    var cur = a.currentTime || 0, dur = a.duration || (lib.tracks[player.currentBvid] ? lib.tracks[player.currentBvid].durationMs / 1000 : 0) || 0;
    var pct = dur ? Math.min(100, cur / dur * 100) : 0;
    document.querySelectorAll('.js-m-progress').forEach(function (el) {
      el.value = dur ? String(Math.round(cur / dur * 1000)) : '0';
      el.style.setProperty('--pct', pct.toFixed(2) + '%');
    });
    document.querySelectorAll('.js-m-cur').forEach(function (el) { el.textContent = BUI.fmtClockMs(cur * 1000); });
    document.querySelectorAll('.js-m-dur').forEach(function (el) { el.textContent = BUI.fmtClockMs(dur * 1000); });
    var fill = document.querySelector('.js-m-mini-fill');
    if (fill) fill.style.width = pct.toFixed(2) + '%';
  }

  function highlightLyric(idx) {
    if (player.previewMode) return; // 预览态不随播放清掉灰条预览
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box) {
      if (player.compactView) syncCompactLyrics();
      return;
    }
    box.querySelectorAll('.bui-ly').forEach(function (el, i) { el.classList.toggle('active', i === idx); });
    if (idx >= 0) {
      var line = box.querySelectorAll('.bui-ly')[idx];
      if (line) centerLine(line, false);
    }
  }

  function centerLine(el, smooth) {
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box || !el) return;
    player.programmaticScroll = true;
    var elRect = el.getBoundingClientRect(), boxRect = box.getBoundingClientRect();
    var target = box.scrollTop + (elRect.top - boxRect.top) + elRect.height / 2 - box.clientHeight / 2;
    box.scrollTo({ top: Math.max(0, target), behavior: smooth === false ? 'auto' : 'smooth' });
    clearTimeout(player._progT);
    player._progT = setTimeout(function () { player.programmaticScroll = false; }, smooth === false ? 60 : 520);
  }

  function enterPreview() {
    if (!player.lyrics.length) return;
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box) return;
    player.previewMode = true;
    updatePreviewSelection(false);
    renderLyricsOnly();
  }

  function middleLyricIndex() {
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box) return 0;
    var lines = box.querySelectorAll('.bui-ly');
    if (!lines.length) return 0;
    var boxRect = box.getBoundingClientRect(), centerY = boxRect.top + boxRect.height / 2, best = 0, bestDist = Infinity;
    for (var i = 0; i < lines.length; i++) {
      var r = lines[i].getBoundingClientRect();
      var d = Math.abs((r.top + r.bottom) / 2 - centerY);
      if (d < bestDist) { bestDist = d; best = i; }
    }
    return best;
  }

  function updatePreviewSelection(rerender) {
    if (!player.previewMode) return;
    var idx = middleLyricIndex();
    var changed = idx !== player.previewIdx;
    player.previewIdx = idx;
    if (idx !== player.activeLyricIdx) player.previewEverLeft = true;
    if (rerender) renderLyricsOnly();
    return changed;
  }

  function onLyricsManualScroll() {
    if (!player.lyrics.length) return;
    if (!player.previewMode) enterPreview();
    else {
      var idx = middleLyricIndex();
      player.previewIdx = idx;
      renderLyricsOnly();
    }
    clearTimeout(player.scrollTimer);
    player.scrollTimer = setTimeout(onScrollSettle, 340);
  }

  function onScrollSettle() {
    if (!player.previewMode) return;
    var idx = middleLyricIndex();
    if (idx === player.activeLyricIdx && player.previewEverLeft) {
      exitPreview();
      return;
    }
    player.previewIdx = idx;
    renderLyricsOnly();
    var box = document.querySelector('.bui-lyrics-scroll');
    var line = box && box.querySelectorAll('.bui-ly')[idx];
    if (line) centerLine(line, true); // 松手只吸附预览、不自动 seek
  }

  function exitPreview() {
    player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false;
    renderLyricsOnly();
    if (player.activeLyricIdx >= 0) {
      var box = document.querySelector('.bui-lyrics-scroll');
      var line = box && box.querySelectorAll('.bui-ly')[player.activeLyricIdx];
      if (line) centerLine(line, true);
    }
  }

  function seekToLyric(idx) {
    var cue = player.lyrics[idx];
    if (!cue || !player.audio) return;
    player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false;
    try { player.audio.currentTime = cue.from + 0.05; } catch (e) { /* ignore */ }
    player.audio.play().catch(function () {});
    renderLyricsOnly();
    var box = document.querySelector('.bui-lyrics-scroll');
    var line = box && box.querySelectorAll('.bui-ly')[idx];
    if (line) centerLine(line, true);
  }

  function modeLabel() {
    return player.mode === 'loop-one' ? '单曲循环' : (player.mode === 'random' ? '随机播放' : '列表循环');
  }
  function cycleMode() {
    player.mode = player.mode === 'order' ? 'loop-one' : (player.mode === 'loop-one' ? 'random' : 'order');
    syncPlayerUi();
    renderPlayerOverlay();
    toast('播放模式：' + modeLabel());
  }

  var SPEEDS = [0.75, 1.0, 1.25, 1.5, 2.0];
  function speedLabel() {
    if (Math.abs(player.speed - 1.25) < 0.001) return '1.25×';
    return (player.speed || 1.0).toFixed(1) + '×';
  }
  function cycleSpeed() {
    var i = SPEEDS.indexOf(player.speed);
    var next = SPEEDS[(i + 1) % SPEEDS.length];
    player.speed = next;
    if (player.audio) { try { player.audio.playbackRate = next; } catch (e) {} }
    renderPlayerOverlay();
    toast('播放倍速：' + speedLabel());
  }
  function seekBy(deltaSec) {
    var a = player.audio;
    if (!a) return;
    var dur = isFinite(a.duration) && a.duration > 0 ? a.duration : null;
    var next = (a.currentTime || 0) + deltaSec;
    if (next < 0) next = 0;
    if (dur != null && next > dur) next = dur;
    try { a.currentTime = next; } catch (e) {}
    updateProgressBar();
  }
  function closeSheet() {
    if (!player.sheet) return;
    player.sheet = '';
    renderPlayerSheet();
  }

  function nextTrack(auto) {
    var q = player.queue.length ? player.queue : lib.order.slice();
    if (!q.length) return;
    var i = q.indexOf(player.currentBvid);
    var nextIdx;
    if (player.mode === 'random') {
      nextIdx = q.length > 1 ? Math.floor(Math.random() * q.length) : 0;
      if (q.length > 1 && nextIdx === i) nextIdx = (i + 1) % q.length;
    } else {
      nextIdx = (i < 0 ? 0 : i + 1) % q.length;
      if (auto === false && i < 0) nextIdx = 0;
    }
    playTrack(q[nextIdx]);
  }

  function prevTrack() {
    var q = player.queue.length ? player.queue : lib.order.slice();
    if (!q.length) return;
    if (player.audio && player.audio.currentTime > 4) { player.audio.currentTime = 0; return; }
    var i = q.indexOf(player.currentBvid);
    var prev = (i <= 0) ? q.length - 1 : i - 1;
    playTrack(q[prev]);
  }

  async function fallbackBlobPlay() {
    if (!player.currentBvid) return;
    var track = lib.tracks[player.currentBvid];
    if (!track || !track.cid) return;
    var bvid = player.currentBvid;
    try {
      var blob = await BUI.fetchAudioBlob(bvid, track.cid, {});
      if (player.currentBvid !== bvid) return;
      if (player.objectUrl) URL.revokeObjectURL(player.objectUrl);
      player.objectUrl = URL.createObjectURL(blob);
      player.audioErr = '';
      player.audio.src = player.objectUrl;
      await player.audio.play();
    } catch (e) {
      player.loadingAudio = false;
      player.audioErr = '音频加载失败：' + ((e && e.message) || e);
      renderPlayerOverlay();
      syncPlayerUi();
    }
  }

  BUI.playMusicTrack = async function (bvid, seekSec, queueBvids) {
    var track = lib.tracks[bvid];
    if (!track) return;
    ensureAudio();
    if (queueBvids && queueBvids.length) player.queue = queueBvids.slice();
    else if (!player.queue.includes(bvid)) player.queue = currentFilteredBvids();
    var same = player.currentBvid === bvid && player.audio.src;
    player.currentBvid = bvid;
    player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false; player.activeLyricIdx = -1;
    lib.recent = [bvid].concat(lib.recent.filter(function (x) { return x !== bvid; })).slice(0, 100);
    saveLib();
    renderMiniBar();
    if (player.openOverlay) renderPlayerOverlay();

    if (same) {
      if (seekSec != null) player.audio.currentTime = seekSec;
      try { player.audio.playbackRate = player.speed || 1.0; } catch (e) {}
      player.audio.play().catch(function () {});
      return;
    }

    player.loadingAudio = true; player.audioErr = ''; player.lyricLoading = true; player.lyricError = ''; player.lyricNoSub = false; player.lyrics = [];
    player.compactView = false; player.sheet = '';
    renderPlayerOverlay();
    syncMiniProgressOnly();

    try {
      var tr = await BUI.resolveAudioTrack(bvid, track.cid);
      if (player.currentBvid !== bvid) return;
      if (!track.cid) track.cid = tr.cid;
      player.loadingAudio = false;
      player.audio.src = tr.proxyUrls[0];
      player.audio.load();
      try { player.audio.playbackRate = player.speed || 1.0; } catch (e) {}
      if (seekSec != null && seekSec > 0) {
        player._pendingSeek = seekSec;
        var onMeta = function () { try { player.audio.currentTime = seekSec; } catch (e) {} player._pendingSeek = null; };
        player.audio.addEventListener('loadedmetadata', onMeta, { once: true });
      }
      await player.audio.play();
    } catch (e) {
      player.loadingAudio = false;
      player.audioErr = (e && e.message) || '音频播放失败';
      fallbackBlobPlay();
    }
    renderPlayerOverlay();
    loadLyrics(bvid);
  };

  function syncMiniProgressOnly() {
    var box = document.querySelector('#buiMiniPlayer');
    if (box && player.openOverlay) renderPlayerOverlay();
  }

  async function loadLyrics(bvid) {
    var track = lib.tracks[bvid];
    if (!track) return;
    player.lyricLoading = true;
    renderLyricsOnly();
    try {
      var entry = await BUI.fetchBestCues(bvid, track.cid || undefined, false);
      if (player.currentBvid !== bvid) return;
      if (entry && entry.cues && entry.cues.length) {
        player.lyrics = cleanLyrics(entry.cues);
        player.lyricDoc = entry.lanDoc || entry.lan;
        player.lyricNoSub = player.lyrics.length === 0;
      } else {
        player.lyrics = []; player.lyricNoSub = true;
      }
    } catch (e) {
      if (player.currentBvid !== bvid) return;
      player.lyricError = (e && e.message) || String(e);
      player.lyrics = [];
    }
    player.lyricLoading = false;
    renderLyricsOnly();
    if (player.audio) onTimeUpdate();
  }

  function cleanLyrics(cues) {
    var out = [];
    var stageRe = /^[\s\[【(（<《]*(?:掌声|音乐|纯音乐|配乐|笑声|笑|前奏|间奏|尾奏|bgm|BGM|silence|music|applause)[\s\]】)）>》]*$/i;
    for (var i = 0; i < cues.length; i++) {
      var raw = String(cues[i].content || '').replace(/[\[【(（][^\]】)）]{0,12}(?:掌声|音乐|笑|BGM|音效)[^\]】)）]{0,12}[\]】)）]/gi, '');
      var clean = raw.replace(/[\p{P}\p{S}\s]/gu, '');
      if (!clean || stageRe.test(raw.trim())) continue;
      out.push({ from: Number(cues[i].from) || 0, to: Number(cues[i].to) || 0, text: clean });
    }
    return out;
  }

  BUI.previewSeek = function (info, fromSec) {
    // 从字幕时间轴试听：确保曲目在库中（不强制提示非音乐），从指定时间播放
    resolveAndStoreTrack(info).then(function (track) {
      BUI.playMusicTrack(track.bvid, fromSec);
      if (!player.openOverlay) {
        // 播放页未展开时保持迷你播放条，并可顺手弹出歌词面板方便对照
        BUI.openPlayerOverlay();
      }
    }).catch(function (e) { toast(e.message || '无法播放该音频'); });
  };

  async function resolveAndStoreTrack(info) {
    var cached = lib.tracks[info.bvid];
    var v = await BUI.getVideoInfo(info.bvid);
    var cid = v.pages && v.pages.length > 1 && info.cid ? info.cid : (info.cid || v.cid);
    var dur = info.cid && info.cid !== v.cid ? (info.duration || v.duration) : v.duration;
    var cls = BUI.classifyMusic(v.title, v.desc, v.tname, dur);
    var track = {
      bvid: info.bvid, cid: cid, title: v.title || info.title || info.bvid,
      owner: v.owner || '', cover: v.pic || info.pic || '', durationMs: (dur || 0) * 1000,
      play: Number(v.stat && v.stat.view) || 0, dm: Number(v.stat && v.stat.danmaku) || 0, created: Number(v.pubdate) || 0,
      metaLoaded: true,
      mediaKind: cls.kind, mediaReason: cls.reason, addedAt: (cached && cached.addedAt) || Date.now(),
    };
    if (cached) track.mediaKind = cached.mediaKind || track.mediaKind;
    lib.tracks[track.bvid] = track;
    if (lib.order.indexOf(track.bvid) < 0) lib.order.unshift(track.bvid);
    saveLib();
    return track;
  }

  BUI.removeMusicTrack = function (bvid) {
    if (!bvid || !lib.tracks[bvid]) return;
    BUI.confirmDialog('移出音乐库', '确定把《' + (lib.tracks[bvid] ? lib.tracks[bvid].title : bvid) + '》移出音乐库吗？（喜欢与最近播放记录保留）', '移出').then(function (yes) {
      if (!yes) return;
      lib.order = lib.order.filter(function (x) { return x !== bvid; });
      delete lib.tracks[bvid];
      saveLib(); renderMusicPage();
      if (player.currentBvid === bvid) { pauseAndClear(); }
    });
  };

  BUI.addToMusic = async function (info, opts) {
    opts = opts || {};
    try {
      var needResolve = !lib.tracks[info.bvid] || !lib.tracks[info.bvid].cid;
      var track = lib.tracks[info.bvid];
      if (needResolve || !info.title) track = await resolveAndStoreTrack(info);
      else if (!track.title || !track.cover) track = await resolveAndStoreTrack(info);
      if (track.mediaKind === 'nonMusic' && !track._confirmedNonMusic && !opts.force) {
        var yes = await BUI.confirmDialog('这条视频可能不是音乐', '根据标题与分区判断（' + track.mediaReason + '），它看起来不是音乐内容。仍要加入音乐库吗？', '仍然加入');
        if (!yes) return;
        track._confirmedNonMusic = true;
      }
      if (lib.order.indexOf(track.bvid) < 0) lib.order.unshift(track.bvid);
      saveLib();
      if (opts.autoplay) {
        var q = currentFilteredBvids();
        if (q.indexOf(track.bvid) < 0) q.unshift(track.bvid);
        BUI.playMusicTrack(track.bvid, 0, q.length ? q : [track.bvid]);
        BUI.openPlayerOverlay();
      } else {
        toast('已加入音乐库');
        if (document.querySelector('#page-music') && document.querySelector('#page-music').style.display !== 'none') renderMusicPage();
        syncPlayerUi();
      }
    } catch (e) { toast(e.message || '加入音乐库失败'); }
  };

  /* ================= 音乐库列表页 ================= */
  var uiState = { group: 'all', q: '', sortOpen: false };
  BUI.renderMusicPage = renderMusicPage;

  var MUSIC_REC_FALLBACK = [
    { bvid: 'BV1ixQgY4EmM', title: '英雄主义【完整版】', owner: '在虚无中永存', pic: 'https://i2.hdslb.com/bfs/archive/e371d3bda539de53d1c225e140fde96411270863.jpg', duration: 128, likes: 679312, views: 14037455, danmaku: 36569, created: 1741914940 },
    { bvid: 'BV1daXrY2EPt', title: '求求你，别再刀了！B站陈奕迅《跳楼机》真.粤语版', owner: '不是词神', pic: 'https://i1.hdslb.com/bfs/archive/2527dbe79bcb80c87b311e821288d7613d0ccd8e.jpg', duration: 206, likes: 637415, views: 16337157, danmaku: 5949, created: 1742560200 },
    { bvid: 'BV1VPRAYgEPC', title: '临表涕零，不知所言', owner: '贾队长1', pic: 'https://i1.hdslb.com/bfs/archive/e3079c00a7e51ef6961444326e1842e35bb0488e.jpg', duration: 109, likes: 521130, views: 2381754, danmaku: 832, created: 1741232233 },
    { bvid: 'BV1zKZrYAEi8', title: '20世纪美国乡村经典民谣《阳光彩虹小白马》', owner: '我太高兴了', pic: 'https://i1.hdslb.com/bfs/archive/d303383bea066823493acd7a12673bf61805f086.jpg', duration: 60, likes: 312897, views: 5702193, danmaku: 7555, created: 1743346017 },
    { bvid: 'BV15bZfY3E8B', title: '他们朝我扔泥巴 我拿泥巴种荷花.', owner: '我爱吃派大星', pic: 'https://i2.hdslb.com/bfs/archive/93c7a384378f793ac6c6c94d3ebca3966eb7aa9a.jpg', duration: 46, likes: 308930, views: 5325517, danmaku: 25384, created: 1743553200 },
    { bvid: 'BV1EWX8YWEs6', title: '【翻唱】溯reverse||地下室空灵沉浸版', owner: '洋芋坨坨公主', pic: 'https://i1.hdslb.com/bfs/archive/49b9a1196502782a894ae74075af91564b12f5e4.jpg', duration: 97, likes: 287120, views: 1632237, danmaku: 11558, created: 1742695500 },
    { bvid: 'BV1VuZ5YjECu', title: '谁懂啊！？唱着唱着本人出现了！！', owner: 'Jiaber吴伯滔', pic: 'https://i0.hdslb.com/bfs/archive/7bf894516e06229ff321cdf5a4a9e80b02baef58.jpg', duration: 158, likes: 284442, views: 3742350, danmaku: 2447, created: 1743134400 },
    { bvid: 'BV1J2ZuY1EKd', title: '你可能不认识我，但你应该听过我的歌？来认识一下不？', owner: '陈亦洺', pic: 'https://i2.hdslb.com/bfs/archive/6154ac94a5059128db81d5a96e43c617e535210e.jpg', duration: 211, likes: 261163, views: 1968617, danmaku: 12083, created: 1743060738 },
    { bvid: 'BV1fuZ3YUEm3', title: '虽然你不认识我，但可能听过我写的歌……', owner: 'KBShinya', pic: 'https://i0.hdslb.com/bfs/archive/ccb38b70d06b445dec308d9feb73aefaa617f2aa.jpg', duration: 338, likes: 236340, views: 2475308, danmaku: 23221, created: 1743074515 },
    { bvid: 'BV12kZwYNE8V', title: '我为苏瀑零下二十八度的冬天写了一首歌（已上线，名叫28below', owner: 'Maggie_桃', pic: 'https://i2.hdslb.com/bfs/archive/80b174c35d63b9954db67ab0d466dfb5ae270371.jpg', duration: 73, likes: 225311, views: 1364503, danmaku: 241, created: 1743225937 },
    { bvid: 'BV1MmZ6YjEDT', title: '【洛天依原创】我是初音未来', owner: 'WOVOP', pic: 'https://i1.hdslb.com/bfs/archive/c23e3f0d0a63fa72e21d2a3fcaac006d98d2d125.jpg', duration: 136, likes: 223952, views: 4117646, danmaku: 2403, created: 1743465600 },
    { bvid: 'BV1BMovYCE7d', title: '【黄霄雲2025宇宙无敌号巡演】——《不潮不用花钱》舞台直拍！和我一起左左右右扭扭～', owner: '黄霄雲', pic: 'https://i1.hdslb.com/bfs/archive/8ea40e630dd88b7117437f13a2455ec511907da6.jpg', duration: 182, likes: 215360, views: 2957889, danmaku: 3058, created: 1742967752 },
    { bvid: 'BV1NDoRY2EH3', title: '如何仅30s学会三首歌曲？！（其实是整活啦！）', owner: '七十六喵', pic: 'https://i2.hdslb.com/bfs/archive/9bd5f1d5ec982eca5e1142cf54857af0fce6e852.jpg', duration: 52, likes: 212044, views: 1281746, danmaku: 469, created: 1743167472 },
    { bvid: 'BV1V9X6YCEbh', title: '【emo歌曲合集】“前奏一响，遗憾登场”', owner: '南风未满', pic: 'https://i2.hdslb.com/bfs/archive/46b463de34d3a4203b8a16e01b52b585f63d2dde.jpg', duration: 2370, likes: 211417, views: 13890101, danmaku: 21325, created: 1742545705 },
    { bvid: 'BV1S1oeYbEe1', title: '我们俩吉他弹唱～', owner: '屁屁猪ne', pic: 'https://i2.hdslb.com/bfs/archive/5b36127e9403fce100f38c35b8d1ff4133ce7b58.jpg', duration: 67, likes: 199127, views: 1334022, danmaku: 719, created: 1742974301 },
  ];
  var musicRecState = { loading: false, loaded: false, items: [] };
  var musicMetaLoading = {};

  function hydrateTrackMeta(t) {
    if (!t || t.metaLoaded || musicMetaLoading[t.bvid]) return;
    musicMetaLoading[t.bvid] = true;
    BUI.getVideoInfo(t.bvid).then(function (v) {
      if (!lib.tracks[t.bvid]) return;
      t.play = Number(v.stat && v.stat.view) || 0;
      t.dm = Number(v.stat && v.stat.danmaku) || 0;
      t.created = Number(v.pubdate) || t.created || 0;
      if (!t.cover && v.pic) t.cover = v.pic;
      if (!t.title && v.title) t.title = v.title;
      if (!t.durationMs && v.duration) t.durationMs = v.duration * 1000;
      t.metaLoaded = true;
      saveLib();
      var pg = document.querySelector('#page-music');
      if (pg && pg.style.display !== 'none') renderMusicPage();
    }).catch(function () {}).then(function () { delete musicMetaLoading[t.bvid]; });
  }

  function loadMusicRecs() {
    if (musicRecState.loading || musicRecState.loaded) return;
    musicRecState.loading = true;
    Promise.resolve().then(function () {
      if (typeof biliFetch !== 'function') throw new Error('no fetch');
      return biliFetch('api', 'x/web-interface/ranking/v2', { rid: 3, type: 'all' }, { auth: false, timeout: 12000 });
    }).then(function (j) {
      var list = (j && j.data && j.data.list) || [];
      var recs = list.filter(function (v) { return v && v.bvid && v.owner && v.stat && Number(v.duration) >= 30; })
        .sort(function (a, b) { return (Number(b.stat.like) || 0) - (Number(a.stat.like) || 0); })
        .slice(0, 15)
        .map(function (v) {
          return { bvid: v.bvid, title: v.title || v.bvid, owner: v.owner.name || '', pic: v.pic || '', duration: Number(v.duration) || 0, likes: Number(v.stat.like) || 0, views: Number(v.stat.view) || 0, danmaku: Number(v.stat.danmaku) || 0, created: Number(v.pubdate) || 0 };
        });
      musicRecState.items = recs.length ? recs : MUSIC_REC_FALLBACK.slice();
    }).catch(function () {
      musicRecState.items = MUSIC_REC_FALLBACK.slice();
    }).then(function () {
      musicRecState.loading = false; musicRecState.loaded = true;
      var pg = document.querySelector('#page-music');
      if (pg && pg.style.display !== 'none') renderMusicPage();
    });
  }

  function musicRecCardHtml(t) {
    return BUI.videoCardHtml({
      bvid: t.bvid, title: t.title, pic: t.pic, play: t.views || 0, danmaku: t.danmaku || 0,
      length: t.duration || 0, created: t.created || 0
    });
  }
  function musicTrackCardHtml(t) {
    return BUI.videoCardHtml({
      bvid: t.bvid, title: t.title, pic: t.cover, play: t.play || 0, danmaku: t.dm || 0,
      length: Math.round((t.durationMs || 0) / 1000), created: t.created || Math.floor((t.addedAt || 0) / 1000)
    }, { musicTrack: true });
  }

  function filteredTracks() {
    var list = [];
    if (uiState.group === 'liked') list = lib.order.filter(function (b) { return lib.liked[b]; }).map(function (b) { return lib.tracks[b]; }).filter(Boolean);
    else if (uiState.group === 'recent') list = lib.recent.map(function (b) { return lib.tracks[b]; }).filter(Boolean);
    else list = lib.order.map(function (b) { return lib.tracks[b]; }).filter(Boolean);
    var q = uiState.q.trim().toLowerCase();
    if (q) list = list.filter(function (t) { return (t.title + ' ' + t.owner + ' ' + t.bvid).toLowerCase().indexOf(q) >= 0; });
    return list;
  }
  function currentFilteredBvids() { return filteredTracks().map(function (t) { return t.bvid; }); }

  function renderMusicPage() {
    var box = document.getElementById('musicLibBody');
    if (!box) return;
    var list = filteredTracks();
    var allCount = lib.order.filter(function (b) { return lib.tracks[b]; }).length;
    if (!allCount) {
      // 空库：直接展示 B 站高赞音乐推荐，供挑选加入
      loadMusicRecs();
      var recHtml = '';
      if (musicRecState.items.length) {
        recHtml += '<div class="bui-vcard-grid">' + musicRecState.items.slice(0, 15).map(musicRecCardHtml).join('') + '</div>';
      } else {
        recHtml += '<div class="bui-m-empty"><span class="bui-m-empty-ico">♪</span><b>正在整理 B 站高赞音乐…</b></div>';
      }
      box.innerHTML = recHtml;
      return;
    }
    var likeCount = Object.keys(lib.liked).filter(function (k) { return lib.liked[k] && lib.tracks[k]; }).length;
    var isRec = uiState.group === 'rec';
    var groups = [['all', '全部歌曲', allCount], ['liked', '喜欢的音频', likeCount], ['recent', '最近播放', lib.recent.length], ['rec', '推荐', '']];
    var q = uiState.q.trim().toLowerCase();
    var recs = [];
    if (isRec) {
      loadMusicRecs();
      recs = musicRecState.items.slice(0, 15).filter(function (t) {
        return !q || (t.title + ' ' + t.owner + ' ' + t.bvid).toLowerCase().indexOf(q) >= 0;
      });
    }
    var html = '<div class="bui-m-head"><div class="bui-tabs bui-m-tabs">' + groups.map(function (g) {
      return '<button type="button" class="bui-tab' + (uiState.group === g[0] ? ' active' : '') + '" data-mg="' + g[0] + '"><span>' + g[1] + '</span>' + (g[2] !== '' ? '<em>' + g[2] + '</em>' : '') + '</button>';
    }).join('') + '</div>'
      + '<input class="vsearch bui-m-search" id="buiMusicSearch" type="search" placeholder="' + (isRec ? '搜索推荐音乐' : '搜索标题、UP 主或 BV 号') + '" value="' + esc(uiState.q) + '" autocomplete="off"></div>';
    if (!isRec) {
      html += '<div class="bui-m-actions"><button type="button" class="btn sm bui-m-playall" data-ma="play-all"' + (list.length ? '' : ' disabled') + '>▶ 播放全部</button>'
        + '<button type="button" class="btn ghost sm" data-ma="shuffle"' + (list.length ? '' : ' disabled') + '>随机播放</button>'
        + '<span class="bui-m-mode">播放模式 · ' + modeLabel() + '</span></div>';
    }

    if (isRec) {
      if (recs.length) html += '<div class="bui-vcard-grid">' + recs.map(musicRecCardHtml).join('') + '</div>';
      else if (!musicRecState.loaded) html += '<div class="bui-m-empty"><span class="bui-m-empty-ico">♪</span><b>正在整理 B 站高赞音乐…</b></div>';
      else html += '<div class="bui-m-empty"><span class="bui-m-empty-ico">♪</span><b>没有匹配的推荐音乐</b></div>';
    } else if (!list.length) {
      html += '<div class="bui-m-empty"><span class="bui-m-empty-ico">♪</span><b>' + (allCount ? '当前条件下没有曲目' : '音乐库还是空的') + '</b>'
        + '<p>' + (allCount ? '换个分组或搜索关键词试试，也可以回到「全部歌曲」看看。' : '在「近期投稿」「合集」「收藏夹」「近期动态」的视频卡片上点「+音乐」。') + '</p></div>';
    } else {
      list.forEach(hydrateTrackMeta);
      html += '<div class="bui-vcard-grid">' + list.map(musicTrackCardHtml).join('') + '</div>';
    }
    box.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var recAdd = e.target.closest('[data-mrec-add]');
    if (recAdd) {
      var rbvid = recAdd.getAttribute('data-mrec-add');
      var rt = musicRecState.items.find(function (x) { return x.bvid === rbvid; });
      if (!rt) return;
      recAdd.disabled = true; recAdd.textContent = '加入中…';
      BUI.addToMusic({ bvid: rt.bvid, title: rt.title, pic: rt.pic, owner: { name: rt.owner }, duration: rt.duration }, { autoplay: false, force: true }).then(function () {
        if (recAdd.isConnected) { recAdd.disabled = false; recAdd.textContent = '+ 加入音乐库'; }
      });
      return;
    }
    var g = e.target.closest('[data-mg]');
    if (g) { uiState.group = g.getAttribute('data-mg'); renderMusicPage(); return; }
    var ma = e.target.closest('[data-ma]');
    if (ma) {
      var v = ma.getAttribute('data-ma');
      if (v === 'goto-work') { if (BUI.switchTab) BUI.switchTab('work', { scrollTop: true }); return; }
      if (v === 'play-all' || v === 'shuffle') {
        var q = currentFilteredBvids();
        if (v === 'shuffle') { for (var i = q.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), tmp = q[i]; q[i] = q[j]; q[j] = tmp; } player.mode = 'random'; }
        else player.mode = 'order';
        if (q.length) BUI.playMusicTrack(q[0], 0, q);
      }
      return;
    }
    var rm = e.target.closest('[data-mrm]');
    if (rm) {
      var rb = rm.getAttribute('data-mrm');
      BUI.confirmDialog('移出音乐库', '确定把《' + (lib.tracks[rb] ? lib.tracks[rb].title : rb) + '》移出音乐库吗？（喜欢与最近播放记录保留）', '移出').then(function (yes) {
        if (!yes) return;
        lib.order = lib.order.filter(function (x) { return x !== rb; });
        delete lib.tracks[rb];
        saveLib(); renderMusicPage();
        if (player.currentBvid === rb) { pauseAndClear(); }
      });
      return;
    }
    var pl = e.target.closest('[data-mplay]');
    if (pl) {
      var b = pl.getAttribute('data-mplay');
      if (player.currentBvid === b && player.audio && player.audio.src) {
        if (player.audio.paused) player.audio.play().catch(function () {}); else player.audio.pause();
      } else BUI.playMusicTrack(b, 0, currentFilteredBvids());
      return;
    }
    var lk = e.target.closest('[data-mlike]');
    if (lk) { var lb = lk.getAttribute('data-mlike'); lib.liked[lb] = !lib.liked[lb]; saveLib(); renderMusicPage(); syncPlayerUi(); return; }
    var sb = e.target.closest('[data-msub]');
    if (sb) { var sbb = sb.getAttribute('data-msub'); BUI.closePlayerOverlay(); BUI.openSubtitle(sbb, { tab: 'script' }); return; }
    var dl = e.target.closest('[data-mdl]');
    if (dl) { var dbt = lib.tracks[dl.getAttribute('data-mdl')]; if (dbt) BUI.downloadAudioModal(dbt); return; }
    // 全屏播放页与迷你播放条按钮
    var pb = e.target.closest('[data-p]');
    if (pb) {
      var p = pb.getAttribute('data-p');
      if (p === 'toggle') { ensureAudio(); if (!player.currentBvid) { nextTrack(); } else if (player.audio.paused) player.audio.play().catch(function () {}); else player.audio.pause(); }
      else if (p === 'prev') prevTrack();
      else if (p === 'next') nextTrack(false);
      else if (p === 'mode') cycleMode();
      else if (p === 'speed') cycleSpeed();
      else if (p === 'back15') seekBy(-15);
      else if (p === 'forward15') seekBy(15);
      else if (p === 'expand') BUI.openPlayerOverlay();
      else if (p === 'collapse') BUI.closePlayerOverlay();
      else if (p === 'cover-view') { player.compactView = true; player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false; player.sheet = ''; renderPlayerOverlay(); }
      else if (p === 'lyrics-view') { player.compactView = false; player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false; player.sheet = ''; renderPlayerOverlay(); }
      else if (p === 'more-sheet') { player.sheet = player.sheet === 'more' ? '' : 'more'; renderPlayerSheet(); }
      else if (p === 'queue-sheet') { player.sheet = player.sheet === 'queue' ? '' : 'queue'; renderPlayerSheet(); }
      else if (p === 'sheet-close') { closeSheet(); }
      else if (p === 'sheet-track') {
        var sbv = pb.getAttribute('data-bv');
        closeSheet();
        if (sbv) BUI.playMusicTrack(sbv, 0, player.queue.length ? player.queue : lib.order.slice());
      }
      else if (p === 'close-mini') pauseAndClear();
      else if (p === 'like-cur') { if (player.currentBvid) { lib.liked[player.currentBvid] = !lib.liked[player.currentBvid]; saveLib(); renderPlayerOverlay(); renderMusicPage(); } }
      else if (p === 'export-cur') { closeSheet(); var ct = lib.tracks[player.currentBvid]; if (ct) BUI.downloadAudioModal(ct); }
      else if (p === 'lyric-retry') loadLyrics(player.currentBvid);
      else if (p === 'lyric-script') { if (player.currentBvid) { BUI.closePlayerOverlay(); BUI.openSubtitle(player.currentBvid, { tab: 'script' }); } }
      else if (p === 'lyric-asr') { var t = lib.tracks[player.currentBvid]; if (t) { BUI.closePlayerOverlay(); BUI.openSubtitle(t.bvid, { tab: 'asr' }); } }
      else if (p === 'exit-preview') exitPreview();
      return;
    }
    var lplay = e.target.closest('[data-ly-play-idx]');
    if (lplay) { e.stopPropagation(); seekToLyric(Number(lplay.getAttribute('data-ly-play-idx'))); return; }
    var line = e.target.closest('.bui-ly[data-ly-idx]');
    if (line) {
      var idx = Number(line.getAttribute('data-ly-idx'));
      if (player.previewMode) {
        // 预览态点击其他句：只切换预览选中并居中，不跳转播放
        player.previewIdx = idx;
        if (idx !== player.activeLyricIdx) player.previewEverLeft = true;
        renderLyricsOnly();
        var bx = document.querySelector('.bui-lyrics-scroll');
        var el = bx && bx.querySelectorAll('.bui-ly')[idx];
        if (el) centerLine(el, true);
      } else {
        seekToLyric(idx);
      }
    }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'buiMusicSearch') { uiState.q = e.target.value; renderMusicPage(); var inp = $('buiMusicSearch'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
    if (e.target.classList && e.target.classList.contains('js-m-progress')) {
      var a = player.audio;
      if (a && isFinite(a.duration) && a.duration > 0) { a.currentTime = Number(e.target.value) / 1000 * a.duration; updateProgressBar(); }
    }
  });

  function pauseAndClear() {
    if (player.audio) { try { player.audio.pause(); } catch (e) {} player.audio.removeAttribute('src'); player.audio.load(); }
    player.currentBvid = ''; player.playing = false; player.lyrics = [];
    var mini = document.getElementById('buiMiniPlayer');
    if (mini) mini.style.display = 'none';
    document.body.classList.remove('bui-has-player');
    BUI.closePlayerOverlay();
  }

  /* ================= 迷你播放条 ================= */
  function renderMiniBar() {
    var mini = document.getElementById('buiMiniPlayer');
    if (!mini) {
      mini = document.createElement('div');
      mini.id = 'buiMiniPlayer'; mini.className = 'bui-mini-player';
      document.body.appendChild(mini);
    }
    mini.style.display = 'flex';
    document.body.classList.add('bui-has-player');
    syncPlayerUi();
  }

  function syncPlayerUi() {
    var mini = document.getElementById('buiMiniPlayer');
    var track = lib.tracks[player.currentBvid];
    if (!track) return;
    if (mini && mini.style.display !== 'none') {
      mini.innerHTML = '<div class="bui-mini-fill js-m-mini-fill"></div>'
        + '<img class="bui-mini-cover" src="' + esc(picUrl(track.cover)) + '" referrerpolicy="no-referrer" alt="" data-p="expand">'
        + '<div class="bui-mini-meta" data-p="expand"><div class="bui-mini-title">' + esc(track.title) + '</div><div class="bui-mini-sub">' + esc(track.owner) + '</div></div>'
        + '<div class="bui-mini-ctrl"><button type="button" class="bui-mini-btn" data-p="prev" title="上一首">⏮</button><button type="button" class="bui-mini-play" data-p="toggle" title="' + (player.playing ? '暂停' : '播放') + '">' + (player.playing ? '❚❚' : '▶') + '</button><button type="button" class="bui-mini-btn" data-p="next" title="下一首">⏭</button></div>'
        + '<div class="bui-mini-times"><span class="js-m-cur">00:00</span> / <span class="js-m-dur">00:00</span></div>'
        + '<button type="button" class="bui-mini-mode" data-p="mode" title="切换播放模式">' + modeLabel() + '</button>'
        + '<button type="button" class="bui-mini-btn" data-p="expand" title="展开歌词与播放页">歌词</button>'
        + '<button type="button" class="bui-mini-close" data-p="close-mini" title="停止并收起">✕</button>';
    }
    renderPlayerOverlay();
  }

  /* ================= 全屏播放页 + 同步歌词 ================= */
  BUI.openPlayerOverlay = function () {
    player.openOverlay = true;
    player.sheet = '';
    player.compactView = false;
    var ov = document.getElementById('buiPlayerOverlay');
    if (!ov) { ov = document.createElement('div'); ov.id = 'buiPlayerOverlay'; ov.className = 'bui-player-overlay'; document.body.appendChild(ov); bindOverlayEvents(ov); }
    ov.classList.add('open');
    document.body.classList.add('bui-lock');
    renderPlayerOverlay();
    if (player.currentBvid && !player.lyrics.length && !player.lyricLoading && !player.lyricNoSub && !player.lyricError) loadLyrics(player.currentBvid);
    else if (player.activeLyricIdx >= 0) setTimeout(function () { highlightLyric(player.activeLyricIdx); }, 80);
  };
  BUI.closePlayerOverlay = function () {
    player.openOverlay = false;
    player.previewMode = false; player.previewIdx = -1; player.previewEverLeft = false;
    player.sheet = ''; player.compactView = false;
    clearTimeout(player.scrollTimer);
    var ov = document.getElementById('buiPlayerOverlay');
    if (ov) { ov.classList.remove('open'); ov.classList.remove('is-playing'); }
    document.body.classList.toggle('bui-lock', document.querySelectorAll('.bui-mask').length > 0);
  };

  function bindOverlayEvents(ov) {
    ov.addEventListener('wheel', function (e) {
      if (e.target.closest('.bui-lyrics-scroll')) { e.preventDefault(); manualScrollStep(e.deltaY); }
    }, { passive: false });
    var touchY = null;
    ov.addEventListener('touchstart', function (e) { if (e.target.closest('.bui-lyrics-scroll') && e.touches.length === 1) touchY = e.touches[0].clientY; }, { passive: true });
    ov.addEventListener('touchmove', function (e) {
      if (touchY != null && e.target.closest('.bui-lyrics-scroll') && e.touches.length === 1) {
        var dy = touchY - e.touches[0].clientY; touchY = e.touches[0].clientY;
        e.preventDefault(); manualScrollStep(dy);
      }
    }, { passive: false });
    ov.addEventListener('touchend', function () { touchY = null; onScrollSettle(); });
  }

  function manualScrollStep(deltaY) {
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box || !player.lyrics.length) return;
    player.programmaticScroll = true;
    clearTimeout(player._progT);
    player._progT = setTimeout(function () { player.programmaticScroll = false; }, 150);
    box.scrollTop += deltaY * 0.65;
    if (!player.previewMode) enterPreview();
    else { player.previewIdx = middleLyricIndex(); renderLyricsOnly(); }
    clearTimeout(player.scrollTimer);
    player.scrollTimer = setTimeout(onScrollSettle, 360);
  }

  function renderLyricsOnly() {
    if (player.compactView) { syncCompactLyrics(); return; }
    var box = document.getElementById('buiLyricsArea');
    if (!box) return;
    box.classList.toggle('is-empty', !player.lyrics.length);
    box.innerHTML = lyricsInnerHtml();
  }

  function syncCompactLyrics() {
    var cl = document.querySelector('.bui-pl-compact-lyrics');
    if (!cl) return;
    cl.classList.toggle('is-empty', !player.lyrics.length);
    cl.innerHTML = compactLyricsInner();
  }

  function lyricsInnerHtml() {
    if (player.lyricLoading) return '<div class="bui-pl-state"><span class="spinner"></span><span>正在加载歌词…</span></div>';
    if (player.audioErr && !player.lyrics.length && !player.lyricNoSub && !player.lyricError && !player.lyricDoc && !player.lyricLoading) return '<div class="bui-pl-state"><span>' + esc(player.audioErr) + '</span></div>';
    if (player.lyrics.length) {
      return '<div class="bui-lyric-lines">' + player.lyrics.map(function (l, i) {
        if (player.previewMode && i === player.previewIdx) {
          return '<div class="bui-ly preview" data-ly-idx="' + i + '"><span class="bui-ly-time">' + BUI.fmtClockMs(l.from * 1000) + '</span><span class="bui-ly-text">' + esc(l.text) + '</span><button type="button" class="bui-ly-play" data-ly-play-idx="' + i + '" title="跳到此句播放" aria-label="跳到此句播放"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></button></div>';
        }
        return '<div class="bui-ly' + (i === player.activeLyricIdx ? ' active' : '') + '" data-ly-idx="' + i + '">' + esc(l.text) + '</div>';
      }).join('') + '</div>';
    }
    if (player.lyricError || player.lyricNoSub || player.lyricDoc) {
      var tr = lib.tracks[player.currentBvid] || {};
      var bv = tr.bvid || player.currentBvid;
      var msg = player.lyricError ? '歌词加载失败' : '暂无同步歌词';
      return '<div class="bui-ly-empty">'
        + '<a class="bui-ly-empty-cover-link" href="https://www.bilibili.com/video/' + esc(bv) + '" target="_blank" rel="noopener" title="在 B 站打开原视频" aria-label="在 B 站打开原视频">'
        + '<img class="bui-ly-empty-cover" src="' + esc(picUrl(tr.cover)) + '" referrerpolicy="no-referrer" alt=""></a>'
        + '<div class="bui-ly-empty-title">' + msg + '</div>'
        + '<div class="bui-ly-empty-actions"><button type="button" class="btn sm" data-p="lyric-retry">重新拉取</button><button type="button" class="btn ghost sm" data-p="lyric-asr">本地生成歌词</button></div>'
        + '</div>';
    }
    return '<div class="bui-pl-state"><span class="spinner"></span><span>歌词加载中…</span></div>';
  }

  var ICON_DOWN = '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 9l6.5 6.5L18.5 9"/></svg>';
  var ICON_UP = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg>';
  var ICON_MORE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="19" cy="12" r="1.9"/></svg>';
  var ICON_PREV = '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="2" height="14" rx="1"/><path d="M19 6.8c0-.8-.9-1.2-1.5-.8L9 12l8.5 6c.6.4 1.5 0 1.5-.8V6.8z"/></svg>';
  var ICON_NEXT = '<svg viewBox="0 0 24 24" width="34" height="34" fill="currentColor" aria-hidden="true"><path d="M5 6.8c0-.8.9-1.2 1.5-.8L15 12l-8.5 6c-.6.4-1.5 0-1.5-.8V6.8z"/><rect x="17" y="5" width="2" height="14" rx="1"/></svg>';
  var ICON_PLAY = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l10.2-6.5a1 1 0 0 0 0-1.7L9.5 4.6A1 1 0 0 0 8 5.5z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor" aria-hidden="true"><rect x="7" y="5.5" width="3.6" height="13" rx="1.2"/><rect x="13.4" y="5.5" width="3.6" height="13" rx="1.2"/></svg>';
  var ICON_REPEAT = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/></svg>';
  var ICON_REPEAT_ONE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/><text x="12" y="15.4" text-anchor="middle" font-size="7.5" font-weight="800" fill="currentColor" stroke="none">1</text></svg>';
  var ICON_SHUFFLE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg>';
  var ICON_QUEUE = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15V6"/><path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z"/><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/></svg>';
  var ICON_ROTATE_L = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 2.7-6.4L3 8"/><path d="M3 3v5h5"/></svg>';
  var ICON_ROTATE_R = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.7-6.4L21 8"/><path d="M21 3v5h-5"/></svg>';
  var ICON_DOWNLOAD = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 20h16"/></svg>';
  var ICON_SUBTITLE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 14h4"/><path d="M13 14h4"/><path d="M7 10.5h2"/><path d="M11 10.5h6"/></svg>';
  var ICON_OPEN = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/></svg>';
  var ICON_STOP = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" stroke="none"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>';
  var ICON_EQ = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><rect x="4" y="11" width="3" height="9" rx="1"/><rect x="10.5" y="5" width="3" height="15" rx="1"/><rect x="17" y="9" width="3" height="11" rx="1"/></svg>';

  function modeIcon() {
    if (player.mode === 'loop-one') return ICON_REPEAT_ONE;
    if (player.mode === 'random') return ICON_SHUFFLE;
    return ICON_REPEAT;
  }
  function heartIcon(liked) {
    return '<svg viewBox="0 0 24 24" width="22" height="22" fill="' + (liked ? 'currentColor' : 'none') + '" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19.5 12.6L12 20l-7.5-7.4a5 5 0 0 1 7.1-7.1l.4.4.4-.4a5 5 0 0 1 7.1 7.1z"/></svg>';
  }

  function transportHtml() {
    var playIcon = player.playing ? ICON_PAUSE : ICON_PLAY;
    var npT = lib.tracks[player.currentBvid];
    var np = npT ? '<div class="bui-pl-nowplaying">'
      + '<a class="bui-pl-np-cover-link" href="https://www.bilibili.com/video/' + esc(npT.bvid) + '" target="_blank" rel="noopener" title="在 B 站打开原视频" aria-label="在 B 站打开原视频"><img src="' + esc(picUrl(npT.cover)) + '" referrerpolicy="no-referrer" alt=""></a>'
      + '<div class="bui-pl-np-meta"><b title="' + esc(npT.title) + '">' + esc(npT.title) + '</b><span>' + esc(npT.owner || '未知 UP 主') + '</span></div>'
      + '</div>' : '';
    return '<div class="bui-pl-transport">'
      + np
      + '<div class="bui-pl-seek"><input type="range" class="js-m-progress" min="0" max="1000" value="0" aria-label="播放进度"><div class="bui-pl-times"><span class="js-m-cur">00:00</span><span class="js-m-dur">00:00</span></div></div>'
      + '<div class="bui-pl-main-ctrl">'
      + '<button type="button" class="bui-pl-iconbtn bui-pl-mode" data-p="mode" title="播放模式：' + modeLabel() + '" aria-label="播放模式：' + modeLabel() + '">' + modeIcon() + '</button>'
      + '<button type="button" class="bui-pl-iconbtn bui-pl-skip" data-p="prev" title="上一首" aria-label="上一首">' + ICON_PREV + '</button>'
      + '<button type="button" class="bui-pl-play" data-p="toggle" aria-label="' + (player.playing ? '暂停' : '播放') + '">' + playIcon + '</button>'
      + '<button type="button" class="bui-pl-iconbtn bui-pl-skip" data-p="next" title="下一首" aria-label="下一首">' + ICON_NEXT + '</button>'
      + '<button type="button" class="bui-pl-iconbtn bui-pl-queue" data-p="queue-sheet" title="播放队列" aria-label="播放队列">' + ICON_QUEUE + '</button>'
      + '</div>'
      + '<div class="bui-pl-subctrl">'
      + '<button type="button" class="bui-pl-small" data-p="back15" title="后退 15 秒" aria-label="后退 15 秒">' + ICON_ROTATE_L + '<span>15 秒</span></button>'
      + '<button type="button" class="bui-pl-speed" data-p="speed" title="切换倍速" aria-label="当前倍速 ' + speedLabel() + '">' + speedLabel() + '</button>'
      + '<button type="button" class="bui-pl-small" data-p="forward15" title="前进 15 秒" aria-label="前进 15 秒">' + ICON_ROTATE_R + '<span>15 秒</span></button>'
      + '</div>'
      + '</div>';
  }

  function compactLyricsInner() {
    if (player.lyricLoading) return '<div class="bui-pl-state"><span class="spinner"></span><span>正在加载歌词…</span></div>';
    if (!player.lyrics.length) {
      var txt = player.lyricError ? '歌词加载失败，点击查看' : (player.lyricNoSub ? '暂无歌词，点击查看' : '点击展开歌词');
      return '<div class="bui-pl-compact-empty">' + txt + '</div>';
    }
    var n = player.lyrics.length;
    var center = player.activeLyricIdx < 0 ? 0 : Math.min(n - 1, Math.max(0, player.activeLyricIdx));
    var rows = '';
    for (var off = -2; off <= 2; off++) {
      var i = center + off;
      if (i < 0 || i >= n) {
        rows += '<div class="bui-cl-row ' + (off === 0 ? 'main' : 'side') + ' empty"></div>';
        continue;
      }
      var cls = off === 0 ? 'main' : (Math.abs(off) === 1 ? 'side near' : 'side far');
      rows += '<div class="bui-cl-row ' + cls + '"><span>' + esc(player.lyrics[i].text) + '</span></div>';
    }
    return rows;
  }

  function topBarHtml() {
    return '<div class="bui-pl-top">'
      + '<button type="button" class="bui-pl-top-btn bui-pl-top-back" data-p="collapse" title="收起播放页" aria-label="收起播放页">' + ICON_DOWN + '</button>'
      + '<div class="bui-pl-top-title">正在播放</div>'
      + '<button type="button" class="bui-pl-top-btn bui-pl-top-more" data-p="more-sheet" title="更多" aria-label="更多">' + ICON_MORE + '</button>'
      + '</div>';
  }

  function fullLyricsHtml(t) {
    var hasLyrics = player.lyrics.length > 0;
    var cover = esc(picUrl(t.cover));
    var biliHref = 'https://www.bilibili.com/video/' + esc(t.bvid);
    return '<div class="bui-pl-stage">'
      + '<div class="bui-pl-desktop-art">'
      + '<a class="bui-pl-vinyl-link" href="' + biliHref + '" target="_blank" rel="noopener" title="在 B 站打开原视频" aria-label="在 B 站打开原视频">'
      + '<div class="bui-pl-vinyl"><img class="bui-pl-vinyl-cover" src="' + cover + '" referrerpolicy="no-referrer" alt=""></div>'
      + '</a></div>'
      + '<div class="bui-pl-lyric-head">'
      + '<a class="bui-pl-thumb-link" href="' + biliHref + '" target="_blank" rel="noopener" title="在 B 站打开原视频" aria-label="在 B 站打开原视频"><img class="bui-pl-thumb" src="' + cover + '" referrerpolicy="no-referrer" alt=""></a>'
      + '<div class="bui-pl-meta"><div class="bui-pl-title" title="' + esc(t.title) + '">' + esc(t.title) + '</div><div class="bui-pl-owner">' + esc(t.owner || '未知 UP 主') + '</div></div>'
      + '<button type="button" class="bui-pl-collapse-lyrics" data-p="cover-view" title="收起歌词" aria-label="收起歌词"><span>收起</span>' + ICON_UP + '</button>'
      + '</div>'
      + '<div class="bui-pl-dtabs"><span class="active">歌词</span></div>'
      + '<div class="bui-lyrics-scroll' + (hasLyrics ? '' : ' is-empty') + '" id="buiLyricsArea">' + lyricsInnerHtml() + '</div>'
      + (player.audioErr ? '<div class="warn-box bui-pl-warn">' + esc(player.audioErr) + '</div>' : '')
      + transportHtml()
      + '</div>';
  }

  function coverViewHtml(t, liked) {
    return '<div class="bui-pl-stage bui-pl-cover-stage">'
      + '<div class="bui-pl-cover-view">'
      + '<div class="bui-pl-cover-scroll">'
      + '<a class="bui-pl-cover-artwrap" href="https://www.bilibili.com/video/' + esc(t.bvid) + '" target="_blank" rel="noopener" title="在 B 站打开原视频" aria-label="在 B 站打开原视频"><img class="bui-pl-bigcover" src="' + esc(picUrl(t.cover)) + '" referrerpolicy="no-referrer" alt=""></a>'
      + '<div class="bui-pl-cover-meta">'
      + '<div class="bui-pl-cover-titlerow"><div class="bui-pl-cover-title" title="' + esc(t.title) + '">' + esc(t.title) + '</div>'
      + '<button type="button" class="bui-pl-cover-fav' + (liked ? ' liked' : '') + '" data-p="like-cur" title="' + (liked ? '取消喜欢' : '喜欢') + '" aria-label="' + (liked ? '取消喜欢' : '喜欢') + '">' + heartIcon(liked) + '</button></div>'
      + '<div class="bui-pl-cover-owner">' + esc(t.owner || '未知 UP 主') + '</div>'
      + '</div>'
      + '<div class="bui-pl-compact-lyrics' + (player.lyrics.length ? '' : ' is-empty') + '" data-p="lyrics-view" title="点击展开歌词">' + compactLyricsInner() + '</div>'
      + '<div class="bui-pl-cover-spacer"></div>'
      + '</div>'
      + (player.audioErr ? '<div class="warn-box bui-pl-warn">' + esc(player.audioErr) + '</div>' : '')
      + transportHtml()
      + '</div>';
  }

  function sheetItemAttrs(p, label) {
    return 'type="button" class="bui-pl-sheet-item" data-p="' + p + '"';
  }

  function sheetHtml() {
    if (!player.sheet) return '';
    var t = lib.tracks[player.currentBvid];
    if (!t) return '';
    var maskOpen = '<div class="bui-pl-sheet-mask"><div class="bui-pl-sheet-backdrop" data-p="sheet-close"></div>';
    if (player.sheet === 'more') {
      return maskOpen
        + '<div class="bui-pl-sheet" role="dialog" aria-modal="true" aria-label="更多操作">'
        + '<div class="bui-pl-sheet-handle"></div>'
        + '<button ' + sheetItemAttrs('export-cur') + '>' + ICON_DOWNLOAD + '<span>' + (player.loadingAudio ? '保存中…' : '保存到本地') + '</span></button>'
        + '<button ' + sheetItemAttrs('lyric-script') + '>' + ICON_SUBTITLE + '<span>查看字幕文稿</span></button>'
        + '<button type="button" class="bui-pl-sheet-item muted" data-p="close-mini">' + ICON_STOP + '<span>结束播放</span></button>'
        + '</div></div>';
    }
    if (player.sheet === 'queue') {
      var q = (player.queue && player.queue.length ? player.queue : lib.order).slice().filter(function (b) { return !!lib.tracks[b]; });
      var items = q.length ? q.map(function (bv) {
        var tr = lib.tracks[bv];
        var active = bv === player.currentBvid;
        return '<button type="button" class="bui-pl-queue-item' + (active ? ' active' : '') + '" data-p="sheet-track" data-bv="' + esc(bv) + '">'
          + '<img src="' + esc(picUrl(tr.cover)) + '" referrerpolicy="no-referrer" alt="">'
          + '<span class="bui-pl-queue-meta"><b>' + esc(tr.title) + '</b><small>' + esc(tr.owner || '未知 UP 主') + '</small></span>'
          + (active ? '<span class="bui-pl-queue-eq">' + ICON_EQ + '</span>' : '')
          + '</button>';
      }).join('') : '<div class="bui-pl-queue-empty">播放队列为空</div>';
      return maskOpen
        + '<div class="bui-pl-sheet bui-pl-queue-sheet" role="dialog" aria-modal="true" aria-label="播放队列">'
        + '<div class="bui-pl-sheet-handle"></div>'
        + '<div class="bui-pl-queue-head"><div class="bui-pl-queue-title"><b>播放队列</b><span>' + q.length + ' 首</span></div>'
        + '<button type="button" class="bui-pl-queue-close" data-p="sheet-close" title="关闭" aria-label="关闭">' + ICON_CLOSE + '</button></div>'
        + '<div class="bui-pl-queue-list">' + items + '</div>'
        + '</div></div>';
    }
    return '';
  }

  function renderPlayerSheet() {
    var host = document.getElementById('buiPlayerSheet');
    if (host) host.innerHTML = sheetHtml();
  }

  function renderPlayerOverlay() {
    if (!player.openOverlay) return;
    var ov = document.getElementById('buiPlayerOverlay');
    if (!ov) return;
    var t = lib.tracks[player.currentBvid];
    if (!t) { ov.innerHTML = ''; return; }
    var liked = !!lib.liked[t.bvid];
    var prevBox = ov.querySelector('.bui-lyrics-scroll');
    var prevTop = prevBox ? prevBox.scrollTop : null;
    var body = player.compactView ? coverViewHtml(t, liked) : fullLyricsHtml(t);
    ov.innerHTML = topBarHtml() + body + '<div id="buiPlayerSheet">' + sheetHtml() + '</div>';
    ov.classList.toggle('is-playing', !!player.playing);
    updateProgressBar();
    if (!player.compactView && prevTop != null && player.previewMode) {
      var box = ov.querySelector('.bui-lyrics-scroll');
      if (box) { player.programmaticScroll = true; box.scrollTop = prevTop; player.programmaticScroll = false; }
    } else if (!player.compactView && player.activeLyricIdx >= 0 && !player.previewMode) {
      setTimeout(function () { highlightLyric(player.activeLyricIdx); }, 30);
    }
  }
})();
