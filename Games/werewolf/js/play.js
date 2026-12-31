/* 狼人杀·面杀版 —— 玩家端（手机只当身份牌）
 * 入座 / 等待发牌 / 身份牌：发到牌先亮正面 3 秒 → 自动翻到背面 → 轻触可随时再翻看。
 * 也能感知：出局盖章、当前阶段字幕（上帝大屏同步的 line）、结算横幅。
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };

  var P = {
    roomId: '', token: '', name: '', seat: 0,
    state: null, version: null,
    pollTimer: null, polling: false,
    lastRoleKey: '',   // 已展示过的身份（用于判断新发牌）
    flipped: false,    // true = 显示正面
    autoTimer: null,
    flipSoundArmed: false,
    shownRoleKey: '',  // 已写入 DOM 的正面图
    lastDead: false,
    lastStatus: '', lastRound: 0, lastPlayedAt: null,  // 用于识别「下一局 / 重新发牌」后重新亮牌
    failCount: 0,
    autoNick: true, joinTries: 0,  // 随机昵称重名时自动换一个重试
    roomLocked: false,              // 扫码带入房间号时锁定房间，只填昵称
    following: false, movedJoinTries: 0,  // 上帝重开房间后自动跟随新房间号
    roomEpoch: 0, roomSwitching: false,   // 玩家手动修改房间号时隔离旧房间轮询
    helpBusy: false,
    shuffleCtrl: null,
  };

  function lsKey() { return 'ww_player_v1_' + P.roomId; }
  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('toast'); el.textContent = msg; el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 2600);
  }
  function setNet(state) {
    var el = $('pNetBadge'); el.classList.remove('ok', 'warn', 'off', 'hidden');
    if (state === 'ok') { el.classList.add('ok', 'hidden'); el.textContent = '已连接'; }
    else if (state === 'warn') { el.classList.add('warn'); el.textContent = '网络较慢…'; }
    else { el.classList.add('off'); el.textContent = '连接中断 · 重试中'; }
  }
  function vibrate(p) { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) {} }

  /* 身份牌页保持屏幕常亮（Wake Lock，不支持的环境静默跳过） */
  var wakeLock = null, wantWake = false;
  function updateWakeLock(want) {
    wantWake = !!want;
    try {
      if (want && !wakeLock && navigator.wakeLock && navigator.wakeLock.request) {
        navigator.wakeLock.request('screen').then(function (wl) {
          wakeLock = wl;
          wl.addEventListener('release', function () { wakeLock = null; });
          if (!wantWake) { try { wl.release(); } catch (e) {} wakeLock = null; }
        }).catch(function () {});
      } else if (!want && wakeLock) {
        try { wakeLock.release(); } catch (e) {}
        wakeLock = null;
      }
    } catch (e) {}
  }

  function showScreen(name) {
    $('joinScreen').classList.toggle('hidden', name !== 'join');
    $('waitScreen').classList.toggle('hidden', name !== 'wait');
    $('cardScreen').classList.toggle('hidden', name !== 'card');
    document.body.classList.toggle('in-card', name === 'card');
    document.body.classList.toggle('in-wait', name === 'wait');
    if (name !== 'wait') stopWaitShuffle();
    if (name !== 'wait' && $('rosterScreen')) $('rosterScreen').classList.add('hidden');
    updateWakeLock(name === 'card' || name === 'wait');
  }
  function renderRoster(players, seat, count, maxP) {
    var list = $('rosterList');
    var cnt = $('rosterCount');
    if (cnt) cnt.textContent = count + ' / ' + maxP + ' 人';
    if (!list) return;
    if (!players.length) {
      list.innerHTML = '<div class="roster-empty">等待其他玩家入座…</div>';
      return;
    }
    list.innerHTML = players.map(function (p) {
      var me = p.seat === seat;
      return '<div class="roster-player' + (me ? ' me' : '') + (p.isBot ? ' bot' : '') + '">' +
        '<b>' + p.seat + '</b><span class="roster-name">' + esc(p.name) + '</span>' +
        (me ? '<em>你</em>' : (p.isBot ? '<em>人机</em>' : '')) + '</div>';
    }).join('');
  }
  function openRoster() {
    var rr = $('rosterRoom');
    if (rr) rr.textContent = '房间 ' + (P.roomId || '----');
    $('rosterScreen').classList.remove('hidden');
  }
  function closeRoster() {
    $('rosterScreen').classList.add('hidden');
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function renderDeck(count) {
    var deck = $('waitDeck');
    if (!deck) return;
    var n = Math.max(1, Math.min(40, count || 1));
    while (deck.children.length < n) {
      var img = document.createElement('img');
      img.src = 'assets/cards/back.webp';
      img.alt = '';
      deck.appendChild(img);
    }
    while (deck.children.length > n) deck.removeChild(deck.lastElementChild);
    var spread = n <= 1 ? 0 : Math.min(0.34, 0.05 + 0.026 * (n - 1));
    for (var i = 0; i < n; i++) {
      var el = deck.children[i];
      var t = n === 1 ? 0 : (i / (n - 1)) * 2 - 1;
      var angle = t * spread * 180 / Math.PI;
      var dx = (t * 10).toFixed(2);
      var dy = (t * t * 5).toFixed(2);
      el.style.transform = 'translate(-50%, -50%) translate(' + dx + '%, ' + dy + '%) rotate(' + angle.toFixed(2) + 'deg)';
      el.style.zIndex = String(Math.round((1 - Math.abs(t)) * 100) + 1);
      el.style.opacity = (0.78 + 0.22 * (1 - Math.abs(t))).toFixed(3);
    }
  }
  function renderWait(s, syncing) {
    var seat = P.seat || s.seat || 0;
    var players = (s.players || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    var count = s.playerCount || players.length || 0;
    var maxP = s.maxPlayers || 20;
    if ($('waitSeat')) $('waitSeat').textContent = seat > 0 ? seat + ' 号' : '— 号';
    if ($('waitName')) $('waitName').textContent = s.name || P.name || '';
    if ($('waitCount')) $('waitCount').innerHTML = '<b>' + count + '</b><span>/ ' + maxP + '</span>';
    var bar = $('waitProgressBar');
    if (bar) bar.style.width = (maxP > 0 ? Math.min(100, Math.round(count / maxP * 100)) : 0) + '%';
    if ($('waitHint')) $('waitHint').textContent = syncing ? '同步身份牌…' : '已入座';
    renderDeck(count);
    renderRoster(players, seat, count, maxP);
  }
  function setJoinError(msg) {
    var el = $('joinError');
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = msg; el.classList.remove('hidden');
  }
  function stopWaitShuffle() {
    if (P.shuffleCtrl) {
      P.shuffleCtrl.stop(true);
      P.shuffleCtrl = null;
    }
    document.body.classList.remove('player-shuffling');
    var stage = $('waitShuffleStage');
    if (stage && window.WWShuffle) WWShuffle.clearStage(stage, stage.querySelectorAll('.scard'));
    P.helpBusy = false;
  }
  function playWaitShuffle(variant) {
    var stage = $('waitShuffleStage');
    if (!stage || !window.WWShuffle) { P.helpBusy = false; return; }
    var cards = stage.querySelectorAll('.scard');
    if (!cards.length) { P.helpBusy = false; return; }
    document.body.classList.add('player-shuffling');
    P.shuffleCtrl = WWShuffle.play({
      stage: stage,
      cards: cards,
      variant: variant,
      duration: 2800,
      onDone: function () {
        P.shuffleCtrl = null;
        document.body.classList.remove('player-shuffling');
        WWShuffle.clearStage(stage, cards);
        P.helpBusy = false;
      }
    });
    if (!P.shuffleCtrl) { document.body.classList.remove('player-shuffling'); P.helpBusy = false; }
  }
  function helpShuffle() {
    if (P.helpBusy || !P.roomId || !P.token) return;
    var s = P.state;
    if (s && s.status && s.status !== 'lobby') return;
    P.helpBusy = true;
    vibrate(25);
    var roomId = P.roomId, token = P.token, epoch = P.roomEpoch;
    WWApi.action(roomId, token, 'cheerShuffle').then(function (j) {
      if (epoch !== P.roomEpoch) { P.helpBusy = false; return; }
      if (!(j && j.ok)) {
        P.helpBusy = false;
        if (j && j.error === 'not_lobby') toast('上帝已经发牌啦', 1800);
        return;
      }
      toast(j.throttled ? '洗得飞快！上帝正在手忙脚乱' : '帮上帝洗了一把牌，手气 +1', 2400);
      var cid = j.shuffleCheer ? (Number(j.shuffleCheer.id) || 0) : 0;
      var v = window.WWShuffle ? (cid > 0 ? WWShuffle.variantForId(cid) : WWShuffle.randomVariant()) : 0;
      playWaitShuffle(v);
    }, function () { P.helpBusy = false; });
  }
  var JOIN_ERR = {
    name_required: '请先填一个昵称', bad_room: '房间号是 4 位数字', room_not_found: '房间不存在，检查一下房间号',
    room_locked: '房间已锁定，暂时不能加入了', room_started: '游戏已经开始了，无法中途加入', room_full: '房间已满员',
    name_taken: '昵称已被占用，换一个吧', room_moved: '房间已更换，请进入新房间',
    network: '网络不通，请检查网络后重试', timeout: '请求超时，请再点一次',
  };
  function joinErr(j) { return JOIN_ERR[j && j.error] || ('加入失败：' + ((j && j.error) || '未知错误')); }

  function normRoom(v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); }
  function setRoomLocked(locked) {
    P.roomLocked = !!locked;
    var row = $('roomLockedRow'), inp = $('joinRoomInput');
    if (row) row.classList.toggle('hidden', !P.roomLocked);
    if (inp) inp.classList.toggle('hidden', P.roomLocked);
    if ($('roomLockedCode')) $('roomLockedCode').textContent = P.roomId || '----';
  }
  function fillRandomNick(exclude, keepAuto) {
    var input = $('joinNameInput'); if (!input) return;
    if (keepAuto !== true) P.autoNick = true;
    var cur = exclude !== undefined ? exclude : input.value.trim();
    if (window.WWNicks && WWNicks.random) {
      // 本地已知的同房昵称（重连/重试时）顺便避开
      var taken = [];
      if (P.state && P.state.players) {
        P.state.players.forEach(function (p) { if (p && p.name) taken.push(p.name); });
      }
      var n = '';
      for (var i = 0; i < 8; i++) {
        n = WWNicks.random(cur);
        if (n && n !== cur && taken.indexOf(n) < 0) break;
      }
      if (n) input.value = n;
    } else if (!input.value.trim()) {
      input.value = '暴富';
    }
  }
  function queryRoom() {
    var m = /[?&]room=([A-Za-z0-9]{1,8})/.exec(window.location.search || '');
    return m ? normRoom(m[1]) : '';
  }
  function savePlayer() {
    try { localStorage.setItem(lsKey(), JSON.stringify({ token: P.token, name: P.name, seat: P.seat })); } catch (e) {}
  }
  function clearSaved() { try { localStorage.removeItem(lsKey()); } catch (e) {} }

  /* ---------------- 入座 ---------------- */
  function doJoin() {
    var room = normRoom($('joinRoomInput').value);
    var name = $('joinNameInput').value.trim();
    if (room.length !== 4) { setJoinError('房间号是 4 位数字'); return; }
    if (!name) { setJoinError('请先填昵称'); return; }
    var btn = $('btnJoin'); if (btn.disabled) return;
    btn.disabled = true; btn.textContent = '入座中…';
    setJoinError('');
    P.roomId = room;
    $('pRoomCode').textContent = room;
    WWApi.join(room, name, '').then(function (j) {
      if (j && j.ok && j.playerToken) {
        btn.disabled = false; btn.textContent = '入座';
        P.token = j.playerToken; P.seat = j.seat; P.name = name;
        P.lastRoleKey = ''; P.shownRoleKey = '';
        P.joinTries = 0; P.movedJoinTries = 0;
        savePlayer();
        enterRoom();
        return;
      }
      if (j && j.error === 'room_moved' && j.roomId && P.movedJoinTries < 3) {
        var moved = normRoom(j.roomId);
        if (moved && moved !== room) {
          P.movedJoinTries++;
          P.roomId = moved;
          $('joinRoomInput').value = moved;
          if ($('roomLockedCode')) $('roomLockedCode').textContent = moved;
          btn.disabled = false; btn.textContent = '入座';
          doJoin();
          return;
        }
      }
      // 随机昵称撞名：自动换一个再试（手动输入的昵称则提示）
      if (j && j.error === 'name_taken' && P.autoNick && P.joinTries < 5) {
        P.joinTries++;
        fillRandomNick(name, true);
        btn.disabled = false; btn.textContent = '入座';
        doJoin();
        return;
      }
      btn.disabled = false; btn.textContent = '入座';
      P.joinTries = 0;
      setJoinError(joinErr(j));
    });
  }

  function tryRejoin() {
    WWApi.join(P.roomId, P.name, P.token).then(function (j) {
      if (j && j.ok && (j.you === 'god' || j.god)) {
        if (j.playerToken) P.token = j.playerToken;
        becomeGod();
        return;
      }
      if (j && j.ok && j.playerToken) {
        P.seat = j.seat || P.seat;
        enterRoom();
      } else if (j && j.error === 'room_moved' && j.roomId) {
        // 上帝重开房间：冷启动重连旧房间时自动跟到最新房间
        followMovedRoom(j.roomId);
      } else if (j && j.error === 'network') {
        // 网络不好：先用本地缓存进房间，轮询会自动重连
        enterRoom();
      } else {
        clearSaved(); P.token = ''; P.seat = 0;
        showScreen('join');
        setJoinError(j && j.error === 'room_not_found' ? '房间不存在或已过期' : joinErr(j));
      }
    });
  }

  function enterRoom() {
    $('pRoomCode').textContent = P.roomId;
    $('pSeatBadge').textContent = (P.seat || '-') + ' 号';
    $('pSeatBadge').classList.remove('hidden');
    $('pNameText').textContent = P.name || '';
    setNet('ok');
    startPolling();
  }

  /* 上帝把身份转让给当前玩家：旧 playerToken 已升级为 godToken，存好上帝凭证并跳到上帝端 */
  function hostUrlFor(room) {
    var p = window.location.pathname;
    if (/\/players(?:\/index\.html|\/)?$/.test(p)) p = p.replace(/\/players(?:\/index\.html|\/)?$/, '/host/');
    else if (/\/play\.html$/.test(p)) p = p.replace(/\/play\.html$/, '/host/');
    else p = p.replace(/[^/]*$/, '') + 'host/';
    return p + '?room=' + encodeURIComponent(room);
  }
  function becomeGod() {
    if (!P.roomId || !P.token) return;
    try { localStorage.setItem('ww_host_v1', JSON.stringify({ roomId: P.roomId, godToken: P.token })); } catch (e) {}
    clearSaved();
    stopPolling();
    window.location.href = hostUrlFor(P.roomId);
  }

  /* 上帝重开房间：旧房间返回 room_moved 后，用原昵称自动入座新房间 */
  function followMovedRoom(newRoom) {
    newRoom = normRoom(newRoom || '');
    if (!newRoom || P.following || newRoom === P.roomId) return;
    P.following = true;
    var oldRoom = P.roomId;
    var name = P.name || $('joinNameInput').value.trim();
    try { localStorage.removeItem('ww_player_v1_' + oldRoom); } catch (e) {}
    P.roomId = newRoom;
    P.token = ''; P.seat = 0; P.version = null; P.state = null;
    P.lastRoleKey = ''; P.shownRoleKey = ''; P.lastStatus = ''; P.lastRound = 0; P.lastPlayedAt = null;
    P.flipped = false; P.lastDead = false; P.failCount = 0;
    if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
    $('pRoomCode').textContent = newRoom;
    $('joinRoomInput').value = newRoom;
    if ($('roomLockedCode')) $('roomLockedCode').textContent = newRoom;
    function failFollow(j) {
      P.following = false;
      clearSaved();
      P.token = ''; P.seat = 0; P.state = null; P.version = null;
      setRoomLocked(false);
      $('joinRoomInput').value = P.roomId;
      showScreen('join');
      setJoinError(j && j.error === 'name_taken' ? '新房间昵称冲突，请确认昵称后重新入座' : joinErr(j));
    }
    WWApi.join(newRoom, name, '').then(function (j) {
      if (j && j.ok && j.playerToken) {
        P.following = false;
        P.token = j.playerToken; P.seat = j.seat; P.name = name;
        P.joinTries = 0; P.movedJoinTries = 0;
        savePlayer();
        enterRoom();
        toast('房间已更换，已自动进入 ' + newRoom + ' 房间', 3200);
        return;
      }
      if (j && j.error === 'room_moved' && j.roomId && normRoom(j.roomId) && normRoom(j.roomId) !== newRoom) {
        P.following = false;
        followMovedRoom(j.roomId);
        return;
      }
      failFollow(j);
    }, function () { failFollow({ error: 'network' }); });
  }

  /* ---------------- 修改房间号 ---------------- */
  function setEditRoomError(msg) {
    var el = $('editRoomError');
    if (!el) return;
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = msg; el.classList.remove('hidden');
  }
  function openEditRoom() {
    if (!P.roomId || P.roomSwitching) return;
    var inp = $('editRoomInput');
    if (!inp) return;
    inp.value = P.roomId;
    setEditRoomError('');
    var btn = $('btnEditRoomOk'); if (btn) { btn.disabled = false; btn.textContent = '进入房间'; }
    $('roomEditModal').classList.remove('hidden');
    setTimeout(function () { try { inp.focus(); inp.select(); } catch (e) {} }, 40);
  }
  function closeEditRoom() {
    var m = $('roomEditModal');
    if (m) m.classList.add('hidden');
  }
  function submitEditRoom() {
    if (P.roomSwitching) return;
    var room = normRoom($('editRoomInput').value);
    if (room.length !== 4) { setEditRoomError('房间号是 4 位数字'); return; }
    if (room === P.roomId) { setEditRoomError('已是当前房间'); return; }
    var btn = $('btnEditRoomOk');
    var oldRoom = P.roomId;
    var name = P.name || $('joinNameInput').value.trim();
    if (!name) { fillRandomNick(); name = $('joinNameInput').value.trim(); }
    P.roomSwitching = true;
    if (btn) { btn.disabled = true; btn.textContent = '进入中…'; }
    setEditRoomError('');
    function finishFail(j) {
      P.roomSwitching = false;
      if (btn) { btn.disabled = false; btn.textContent = '进入房间'; }
      setEditRoomError(j && j.error === 'room_moved' && j.roomId
        ? ('房间已更换为 ' + normRoom(j.roomId) + '，请重新输入')
        : joinErr(j));
    }
    function tryJoin(nm, tries) {
      WWApi.join(room, nm, '').then(function (j) {
        if (j && j.ok && j.playerToken) {
          P.roomSwitching = false;
          if (btn) { btn.disabled = false; btn.textContent = '进入房间'; }
          closeEditRoom();
          P.roomEpoch++;
          stopPolling();
          if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
          try { localStorage.removeItem('ww_player_v1_' + oldRoom); } catch (e) {}
          P.roomId = room;
          P.token = j.playerToken; P.seat = j.seat; P.name = nm;
          P.version = null; P.state = null; P.failCount = 0;
          P.lastRoleKey = ''; P.shownRoleKey = ''; P.lastStatus = ''; P.lastRound = 0; P.lastPlayedAt = null;
          P.flipped = false; P.lastDead = false;
          $('joinNameInput').value = nm;
          $('joinRoomInput').value = room;
          if ($('roomLockedCode')) $('roomLockedCode').textContent = room;
          setRoomLocked(true);
          savePlayer();
          enterRoom();
          toast('已进入房间 ' + room, 2200);
          return;
        }
        if (j && j.error === 'name_taken' && tries < 3) {
          fillRandomNick(nm, true);
          var alt = $('joinNameInput').value.trim();
          if (alt && alt !== nm) { tryJoin(alt, tries + 1); return; }
        }
        finishFail(j);
      }, function () { finishFail({ error: 'network' }); });
    }
    tryJoin(name, 0);
  }

  /* ---------------- 轮询 ---------------- */
  function pollDelayFor(fails) {
    var base = (window.WW_CONFIG && WW_CONFIG.POLL_MS) || 1200;
    if (!fails) return base;
    return Math.min(8000, base * Math.pow(2, Math.min(fails, 3)));
  }
  function schedulePoll(delay) {
    if (P.pollTimer) clearTimeout(P.pollTimer);
    P.pollTimer = setTimeout(function () { P.pollTimer = null; pollOnce(); }, delay);
  }
  function pollOnce() {
    if (P.polling || !P.roomId || !P.token) return;
    if (document.hidden) return;
    P.polling = true;
    var epoch = P.roomEpoch;
    var pollRoom = P.roomId;
    // 网络恢复后拉一次全量状态（不带版本号）
    var useVersion = P.failCount > 0 ? undefined : P.version;
    WWApi.state(P.roomId, P.token, useVersion).then(function (j) {
      P.polling = false;
      if (epoch !== P.roomEpoch || pollRoom !== P.roomId) return;
      if (j && j.ok) {
        if (j.you === 'god') { becomeGod(); return; }
        P.failCount = 0;
        setNet('ok');
        if (j.room) {
          P.state = j.room;
          if (typeof j.version === 'number') P.version = j.version;
          if (P.state.seat) { P.seat = P.state.seat; $('pSeatBadge').textContent = P.seat + ' 号'; }
          if (P.state.name) { P.name = P.state.name; $('pNameText').textContent = P.name; }
          render();
        }
        schedulePoll(pollDelayFor(0));
      } else if (j && (j.error === 'invalid_token')) {
        stopPolling();
        clearSaved(); P.token = ''; P.state = null; P.version = null;
        P.lastRoleKey = ''; P.shownRoleKey = '';
        showScreen('join');
        setJoinError('座位已失效，请重新入座');
      } else if (j && (j.error === 'room_not_found' || j.error === 'room_expired')) {
        stopPolling();
        showScreen('join');
        setJoinError('房间不存在或已过期');
      } else if (j && j.error === 'room_moved' && j.roomId) {
        followMovedRoom(j.roomId);
      } else {
        P.failCount++;
        setNet(j && j.error === 'timeout' ? 'warn' : 'off');
        schedulePoll(pollDelayFor(P.failCount));
      }
    });
  }
  function startPolling() {
    if (P.pollTimer) { clearTimeout(P.pollTimer); P.pollTimer = null; }
    P.failCount = 0;
    pollOnce();
  }
  function stopPolling() { if (P.pollTimer) { clearTimeout(P.pollTimer); P.pollTimer = null; } }

  /* ---------------- 渲染 ---------------- */
  function render() {
    var s = P.state;
    if (!s) { showScreen('join'); return; }

    if (s.status === 'lobby') {
      // 回大厅（可能是重置）：清掉旧牌
      P.lastRoleKey = ''; P.shownRoleKey = '';
      P.lastStatus = 'lobby'; P.lastRound = 0; P.lastPlayedAt = null;
      if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
      P.flipped = false; P.lastDead = false;
      $('idCard').classList.remove('show-front', 'is-dead');
      $('deadStamp').classList.add('hidden');
      renderWait(s, false);
      showScreen('wait');
      return;
    }

    // 下一局 / 重新发牌：即便抽到和上局相同的角色，也要重新亮牌 3 秒
    if (s.status === 'playing') {
      var roundNow = s.round || 1;
      var playedAt = s.playedAt || null;
      var newDeal = P.lastStatus === 'finished'
        || (P.lastPlayedAt !== null && playedAt !== null && playedAt !== P.lastPlayedAt)
        || (P.lastRound > 1 && roundNow === 1);
      if (newDeal) {
        P.lastRoleKey = ''; P.shownRoleKey = '';
        if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
        P.flipped = false;
        $('idCard').classList.remove('show-front');
      }
      P.lastRound = roundNow;
      if (playedAt !== null) P.lastPlayedAt = playedAt;
    }
    P.lastStatus = s.status;

    // playing / finished
    var role = s.myRole && window.WW && WW.ROLES[s.myRole];
    if (!role) {
      // 还没拿到牌（例如网络中途抖动），先留在等待页
      renderWait(s, true);
      showScreen('wait');
      return;
    }

    showScreen('card');

    if (P.shownRoleKey !== s.myRole) {
      P.shownRoleKey = s.myRole;
      $('cardFrontImg').src = role.card;
    }

    // 新发到一张牌：先亮正面 3 秒，再自动盖牌
    if (P.lastRoleKey !== s.myRole) {
      P.lastRoleKey = s.myRole;
      flashFront();
    }

    // 出局标记
    var dead = s.alive === false;
    if (dead !== P.lastDead) { P.lastDead = dead; if (dead) vibrate([30, 60, 30]); }
    $('deadStamp').classList.toggle('hidden', !dead);
    $('idCard').classList.toggle('is-dead', dead);

    // 结算结果以卡片底部小标签呈现；不展示阶段字幕和身份文字
    var banner = $('resultBanner');
    if (s.status === 'finished') {
      banner.classList.remove('hidden', 'wolf', 'good');
      banner.classList.add(s.winner === 'wolf' ? 'wolf' : 'good');
      banner.textContent = s.winner === 'wolf' ? '狼人胜利' : '好人胜利';
    } else {
      banner.classList.add('hidden');
    }
  }

  /* ---------------- 翻牌 ---------------- */
  function setFlipped(front, withSound) {
    P.flipped = !!front;
    $('idCard').classList.toggle('show-front', P.flipped);
    if (withSound) { try { WWAudio.sfx('flip', 0.45); } catch (e) {} }
  }
  function flashFront() {
    vibrate(60);
    setFlipped(true, false);
    if (P.autoTimer) clearTimeout(P.autoTimer);
    P.autoTimer = setTimeout(function () {
      P.autoTimer = null;
      setFlipped(false, false);
    }, (window.WW_CONFIG && WW_CONFIG.CARD_FRONT_MS) || 3000);
  }
  function tapCard() {
    if (!P.state || !P.state.myRole) return;
    if (!P.flipSoundArmed) {
      P.flipSoundArmed = true;
      try { WWAudio.unlock(); } catch (e) {}
    }
    if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
    vibrate(15);
    setFlipped(!P.flipped, true);
  }

  /* ---------------- 初始化 ---------------- */
  function bind() {
    $('btnJoin').addEventListener('click', doJoin);
    $('joinNameInput').addEventListener('input', function () { P.autoNick = false; P.joinTries = 0; });
    $('joinRoomInput').addEventListener('input', function () { P.joinTries = 0; this.value = String(this.value || '').replace(/[^0-9]/g, '').slice(0, 4); });
    $('btnRerollNick').addEventListener('click', function () {
      P.joinTries = 0;
      fillRandomNick($('joinNameInput').value.trim());
      vibrate(10);
    });
    $('joinRoomInput').addEventListener('input', function () { this.value = String(this.value || '').replace(/[^0-9]/g, '').slice(0, 4); });
    $('joinRoomInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') $('joinNameInput').focus(); });
    $('joinNameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doJoin(); });
    $('btnChangeRoom').addEventListener('click', function () {
      setRoomLocked(false);
      setTimeout(function () { try { $('joinRoomInput').focus(); $('joinRoomInput').select(); } catch (e) {} }, 30);
    });
    var editBtn = $('btnEditRoom');
    if (editBtn) editBtn.addEventListener('click', openEditRoom);
    var helpBtn = $('btnHelpShuffle');
    if (helpBtn) helpBtn.addEventListener('click', helpShuffle);
    if ($('btnRoster')) $('btnRoster').addEventListener('click', openRoster);
    if ($('btnRosterBack')) $('btnRosterBack').addEventListener('click', closeRoster);
    if ($('rosterScreen')) {
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !$('rosterScreen').classList.contains('hidden')) closeRoster();
      });
    }
    var editModal = $('roomEditModal');
    if (editModal) {
      editModal.addEventListener('click', function (ev) { if (ev.target === editModal) closeEditRoom(); });
    }
    if ($('btnEditRoomClose')) $('btnEditRoomClose').addEventListener('click', closeEditRoom);
    if ($('btnEditRoomCancel')) $('btnEditRoomCancel').addEventListener('click', closeEditRoom);
    if ($('btnEditRoomOk')) $('btnEditRoomOk').addEventListener('click', submitEditRoom);
    if ($('editRoomInput')) {
      $('editRoomInput').addEventListener('input', function () {
        this.value = String(this.value || '').replace(/[^0-9]/g, '').slice(0, 4);
        setEditRoomError('');
      });
      $('editRoomInput').addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); submitEditRoom(); }
        if (ev.key === 'Escape') closeEditRoom();
      });
    }
    $('idCard').addEventListener('click', tapCard);
    $('idCard').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); tapCard(); }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) {
        pollOnce();
        if (wantWake && !wakeLock && $('cardScreen') && !$('cardScreen').classList.contains('hidden')) updateWakeLock(true);
      }
    });
    window.addEventListener('pageshow', function () { pollOnce(); });
  }

  function init() {
    bind();
    var q = queryRoom();
    P.roomId = q;
    $('pRoomCode').textContent = q || '----';
    $('joinRoomInput').value = q;
    setRoomLocked(!!q);
    fillRandomNick();
    if (!q) { showScreen('join'); return; }
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(lsKey()) || 'null'); } catch (e) { saved = null; }
    if (saved && saved.token) {
      P.token = saved.token; P.name = saved.name || ''; P.seat = saved.seat || 0;
      tryRejoin();
    } else {
      showScreen('join');
      setTimeout(function () {
        try {
          var el = P.roomLocked ? $('joinNameInput') : $('joinRoomInput');
          el.focus();
          if (el.select) el.select();
        } catch (e) {}
      }, 200);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();