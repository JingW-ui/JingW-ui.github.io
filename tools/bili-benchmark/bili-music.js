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
  };
  BUI.player = player;
  BUI.musicLib = lib;

  function ensureAudio() {
    if (player.audio) return player.audio;
    var a = document.createElement('audio');
    a.id = 'buiAudioEl'; a.preload = 'auto'; a.style.display = 'none';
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
    document.querySelectorAll('.js-m-progress').forEach(function (el) { el.value = dur ? String(Math.round(cur / dur * 1000)) : '0'; });
    document.querySelectorAll('.js-m-cur').forEach(function (el) { el.textContent = BUI.fmtClockMs(cur * 1000); });
    document.querySelectorAll('.js-m-dur').forEach(function (el) { el.textContent = BUI.fmtClockMs(dur * 1000); });
    var fill = document.querySelector('.js-m-mini-fill');
    if (fill) fill.style.width = pct.toFixed(2) + '%';
  }

  function highlightLyric(idx) {
    if (player.previewMode) return; // 预览态不随播放清掉灰条预览
    var box = document.querySelector('.bui-lyrics-scroll');
    if (!box) return;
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
    toast('播放模式：' + modeLabel());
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
      player.audio.play().catch(function () {});
      return;
    }

    player.loadingAudio = true; player.audioErr = ''; player.lyricLoading = true; player.lyricError = ''; player.lyricNoSub = false; player.lyrics = [];
    renderPlayerOverlay();
    syncMiniProgressOnly();

    try {
      var tr = await BUI.resolveAudioTrack(bvid, track.cid);
      if (player.currentBvid !== bvid) return;
      if (!track.cid) track.cid = tr.cid;
      player.loadingAudio = false;
      player.audio.src = tr.proxyUrls[0];
      player.audio.load();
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
      mediaKind: cls.kind, mediaReason: cls.reason, addedAt: (cached && cached.addedAt) || Date.now(),
    };
    if (cached) track.mediaKind = cached.mediaKind || track.mediaKind;
    lib.tracks[track.bvid] = track;
    if (lib.order.indexOf(track.bvid) < 0) lib.order.unshift(track.bvid);
    saveLib();
    return track;
  }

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
    var likeCount = Object.keys(lib.liked).filter(function (k) { return lib.liked[k] && lib.tracks[k]; }).length;
    var groups = [['all', '全部歌曲', allCount], ['liked', '喜欢的音频', likeCount], ['recent', '最近播放', lib.recent.length]];
    var html = '<div class="bui-m-head"><div class="bui-tabs bui-m-tabs">' + groups.map(function (g) {
      return '<button type="button" class="bui-tab' + (uiState.group === g[0] ? ' active' : '') + '" data-mg="' + g[0] + '"><span>' + g[1] + '</span><em>' + g[2] + '</em></button>';
    }).join('') + '</div>'
      + '<input class="vsearch bui-m-search" id="buiMusicSearch" type="search" placeholder="搜索标题、UP 主或 BV 号" value="' + esc(uiState.q) + '" autocomplete="off"></div>'
      + '<div class="bui-m-actions"><button type="button" class="btn sm bui-m-playall" data-ma="play-all"' + (list.length ? '' : ' disabled') + '>▶ 播放全部</button>'
      + '<button type="button" class="btn ghost sm" data-ma="shuffle"' + (list.length ? '' : ' disabled') + '>随机播放</button>'
      + '<span class="bui-m-mode">播放模式 · ' + modeLabel() + '</span></div>';

    if (!list.length) {
      html += '<div class="bui-m-empty"><span class="bui-m-empty-ico">♪</span><b>' + (allCount ? '当前条件下没有曲目' : '音乐库还是空的') + '</b>'
        + '<p>' + (allCount ? '换个分组或搜索关键词试试，也可以回到「全部歌曲」看看。' : '在「近期投稿」「合集」「收藏夹」「近期动态」的视频卡片上点「+音乐」，或在卡片「更多」里选「播放音频（歌词同步）」，即可把音频收进音乐库。歌词优先读取 B 站字幕。') + '</p></div>';
    } else {
      html += '<div class="bui-m-grid">' + list.map(function (t) {
        var liked = !!lib.liked[t.bvid];
        var isCur = player.currentBvid === t.bvid;
        return '<div class="bui-m-card' + (isCur ? ' playing' : '') + '">'
          + '<div class="bui-m-cover" data-mplay="' + esc(t.bvid) + '" title="点击播放"><img loading="lazy" referrerpolicy="no-referrer" src="' + esc(picUrl(t.cover)) + '" alt="">'
          + '<span class="bui-m-playmask"><i>▶</i></span>'
          + (isCur && player.playing ? '<span class="bui-m-eq">♪</span>' : '')
          + '<button type="button" class="bui-m-rm" data-mrm="' + esc(t.bvid) + '" title="移出音乐库" aria-label="移出音乐库">✕</button></div>'
          + '<div class="bui-m-info"><div class="bui-m-title" data-mplay="' + esc(t.bvid) + '" title="' + esc(t.title) + '">' + esc(t.title) + '</div>'
          + '<div class="bui-m-sub">' + esc(t.owner) + ' · ' + fmtSec(Math.round(t.durationMs / 1000)) + '</div>'
          + (t.mediaKind === 'nonMusic' ? '<div class="bui-m-tag">非音乐确认项</div>' : '')
          + '<div class="bui-m-acts"><button type="button" class="bui-chip-act primary" data-mplay="' + esc(t.bvid) + '">▶ 播放</button>'
          + '<button type="button" class="bui-chip-act bui-m-like' + (liked ? ' liked' : '') + '" data-mlike="' + esc(t.bvid) + '" title="' + (liked ? '取消喜欢' : '喜欢') + '">' + (liked ? '♥' : '♡') + '<span>' + (liked ? '已喜欢' : '喜欢') + '</span></button>'
          + '<button type="button" class="bui-chip-act" data-msub="' + esc(t.bvid) + '">文稿</button>'
          + '<button type="button" class="bui-chip-act" data-mdl="' + esc(t.bvid) + '">导出</button></div></div></div>';
      }).join('') + '</div>';
    }
    box.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var g = e.target.closest('[data-mg]');
    if (g) { uiState.group = g.getAttribute('data-mg'); renderMusicPage(); return; }
    var ma = e.target.closest('[data-ma]');
    if (ma) {
      var v = ma.getAttribute('data-ma');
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
      else if (p === 'expand') BUI.openPlayerOverlay();
      else if (p === 'collapse') BUI.closePlayerOverlay();
      else if (p === 'close-mini') pauseAndClear();
      else if (p === 'like-cur') { if (player.currentBvid) { lib.liked[player.currentBvid] = !lib.liked[player.currentBvid]; saveLib(); renderPlayerOverlay(); renderMusicPage(); } }
      else if (p === 'export-cur') { var ct = lib.tracks[player.currentBvid]; if (ct) BUI.downloadAudioModal(ct); }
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
    clearTimeout(player.scrollTimer);
    var ov = document.getElementById('buiPlayerOverlay');
    if (ov) ov.classList.remove('open');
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
    var box = document.getElementById('buiLyricsArea');
    if (!box) return;
    box.classList.toggle('is-empty', !player.lyrics.length);
    box.innerHTML = lyricsInnerHtml();
  }

  function lyricsInnerHtml() {
    if (player.lyricLoading) return '<div class="bui-pl-state"><span class="spinner"></span><span>正在加载歌词…</span></div>';
    if (player.audioErr && !player.lyrics.length) return '<div class="warn-box" style="max-width:420px;margin:0 auto">' + esc(player.audioErr) + '</div>';
    if (player.lyrics.length) {
      return '<div class="bui-lyric-lines">' + player.lyrics.map(function (l, i) {
        if (player.previewMode && i === player.previewIdx) {
          return '<div class="bui-ly preview" data-ly-idx="' + i + '"><span class="bui-ly-time">' + BUI.fmtClockMs(l.from * 1000) + '</span><span class="bui-ly-text">' + esc(l.text) + '</span><button type="button" class="bui-ly-play" data-ly-play-idx="' + i + '" title="跳到此句播放" aria-label="跳到此句播放"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></button></div>';
        }
        return '<div class="bui-ly' + (i === player.activeLyricIdx ? ' active' : '') + '" data-ly-idx="' + i + '">' + esc(l.text) + '</div>';
      }).join('') + '</div>';
    }
    if (player.lyricError || player.lyricNoSub || player.lyricDoc) {
      var msg = player.lyricError ? esc(player.lyricError) : (player.lyricNoSub && player.lyricDoc ? '字幕已加载但没有可用歌词文本（可能全是舞台提示）' : '当前曲目暂未获取到 B 站字幕，无法直接生成同步歌词。');
      return '<div class="bui-empty-box" style="max-width:380px"><p>' + msg + '</p><p class="hint" style="margin-top:6px">提示：B 站字幕拉取需登录 B 站（右上角头像扫码登录）；纯音乐或无字幕视频可点下方「本地语音识别生成歌词」，音频在浏览器本地识别。</p><div class="bui-act-row" style="justify-content:center;margin-top:14px;flex-wrap:wrap"><button type="button" class="btn sm" data-p="lyric-retry">重新拉取字幕</button><button type="button" class="btn ghost sm" data-p="lyric-asr">本地语音识别生成歌词</button></div></div>';
    }
    return '<div class="bui-pl-state"><span class="spinner"></span><span>歌词加载中…</span></div>';
  }

  function renderPlayerOverlay() {
    if (!player.openOverlay) return;
    var ov = document.getElementById('buiPlayerOverlay');
    if (!ov) return;
    var t = lib.tracks[player.currentBvid];
    if (!t) { ov.innerHTML = ''; return; }
    var liked = !!lib.liked[t.bvid];
    var hasLyrics = player.lyrics.length > 0;
    var prevBox = ov.querySelector('.bui-lyrics-scroll');
    var prevTop = prevBox ? prevBox.scrollTop : null;
    var playIcon = player.playing
      ? '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
      : '<svg viewBox="0 0 24 24" width="28" height="28" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
    ov.innerHTML = '<div class="bui-pl-top">'
      + '<button type="button" class="bui-pl-top-btn" data-p="collapse" title="收起播放页" aria-label="收起播放页"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg><span>收起</span></button>'
      + '<div class="bui-pl-top-title">正在播放</div>'
      + '<a class="bui-pl-top-link" href="https://www.bilibili.com/video/' + esc(t.bvid) + '" target="_blank" rel="noopener">B 站原视频 ↗</a>'
      + '</div>'
      + '<div class="bui-pl-stage">'
      + '<div class="bui-pl-lyric-head">'
      + '<img class="bui-pl-thumb" src="' + esc(picUrl(t.cover)) + '" referrerpolicy="no-referrer" alt="">'
      + '<div class="bui-pl-meta"><div class="bui-pl-title" title="' + esc(t.title) + '">' + esc(t.title) + '</div><div class="bui-pl-owner">' + esc(t.owner || '未知 UP 主') + '</div></div>'
      + '</div>'
      + '<div class="bui-lyrics-scroll' + (hasLyrics ? '' : ' is-empty') + '" id="buiLyricsArea">' + lyricsInnerHtml() + '</div>'
      + '<div class="bui-pl-actions"><button type="button" class="bui-pl-textbtn" data-p="export-cur">导出本地 m4a</button><button type="button" class="bui-pl-textbtn" data-p="lyric-script">查看字幕文稿</button></div>'
      + (player.audioErr ? '<div class="warn-box bui-pl-warn">' + esc(player.audioErr) + '</div>' : '')
      + '<div class="bui-pl-transport">'
      + '<div class="bui-pl-seek"><input type="range" class="js-m-progress" min="0" max="1000" value="0"><div class="bui-pl-times"><span class="js-m-cur">00:00</span><span class="js-m-dur">00:00</span></div></div>'
      + '<div class="bui-pl-main-ctrl">'
      + '<button type="button" class="bui-pl-cbtn" data-p="mode" title="切换循环模式">' + (player.mode === 'loop-one' ? '单曲' : player.mode === 'random' ? '随机' : '循环') + '</button>'
      + '<button type="button" class="bui-pl-cbtn lg" data-p="prev" title="上一首" aria-label="上一首"><svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true"><path d="M7 5h2v14H7zM19 5v14l-10-7z"/></svg></button>'
      + '<button type="button" class="bui-pl-play" data-p="toggle" aria-label="' + (player.playing ? '暂停' : '播放') + '">' + playIcon + '</button>'
      + '<button type="button" class="bui-pl-cbtn lg" data-p="next" title="下一首" aria-label="下一首"><svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true"><path d="M17 5h-2v14h2zM5 5v14l10-7z"/></svg></button>'
      + '<button type="button" class="bui-pl-heart' + (liked ? ' liked' : '') + '" data-p="like-cur" title="' + (liked ? '取消喜欢' : '喜欢') + '" aria-label="' + (liked ? '取消喜欢' : '喜欢') + '">' + (liked ? '♥' : '♡') + '</button>'
      + '</div></div></div>';
    updateProgressBar();
    if (prevTop != null && player.previewMode) {
      var box = ov.querySelector('.bui-lyrics-scroll');
      if (box) { player.programmaticScroll = true; box.scrollTop = prevTop; player.programmaticScroll = false; }
    } else if (player.activeLyricIdx >= 0 && !player.previewMode) {
      setTimeout(function () { highlightLyric(player.activeLyricIdx); }, 30);
    }
  }
})();
