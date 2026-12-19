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
    updateWakeLock(name === 'card');
  }
  function setJoinError(msg) {
    var el = $('joinError');
    if (!msg) { el.classList.add('hidden'); el.textContent = ''; return; }
    el.textContent = msg; el.classList.remove('hidden');
  }
  var JOIN_ERR = {
    name_required: '请先填一个昵称', bad_room: '房间号是 4 位字母 / 数字', room_not_found: '房间不存在，检查一下房间号',
    room_locked: '房间已锁定，暂时不能加入了', room_started: '游戏已经开始了，无法中途加入', room_full: '房间已满员',
    network: '网络不通，请检查网络后重试', timeout: '请求超时，请再点一次',
  };
  function joinErr(j) { return JOIN_ERR[j && j.error] || ('加入失败：' + ((j && j.error) || '未知错误')); }

  function normRoom(v) { return String(v == null ? '' : v).trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); }
  function fillRandomNick(exclude) {
    var input = $('joinNameInput'); if (!input) return;
    var cur = exclude !== undefined ? exclude : input.value.trim();
    if (window.WWNicks && WWNicks.random) {
      var n = WWNicks.random(cur);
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
    if (room.length !== 4) { setJoinError('房间号是 4 位字母 / 数字'); return; }
    if (!name) { setJoinError('请先填昵称'); return; }
    var btn = $('btnJoin'); if (btn.disabled) return;
    btn.disabled = true; btn.textContent = '入座中…';
    setJoinError('');
    P.roomId = room;
    $('pRoomCode').textContent = room;
    WWApi.join(room, name, '').then(function (j) {
      btn.disabled = false; btn.textContent = '入座';
      if (j && j.ok && j.playerToken) {
        P.token = j.playerToken; P.seat = j.seat; P.name = name;
        P.lastRoleKey = ''; P.shownRoleKey = '';
        savePlayer();
        enterRoom();
      } else {
        setJoinError(joinErr(j));
      }
    });
  }

  function tryRejoin() {
    WWApi.join(P.roomId, P.name, P.token).then(function (j) {
      if (j && j.ok && j.playerToken) {
        P.seat = j.seat || P.seat;
        enterRoom();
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
    pollOnce();
  }

  /* ---------------- 轮询 ---------------- */
  function pollOnce() {
    if (P.polling || !P.roomId || !P.token) return;
    if (document.hidden) return;
    P.polling = true;
    WWApi.state(P.roomId, P.token, P.version).then(function (j) {
      P.polling = false;
      if (j && j.ok) {
        setNet('ok');
        if (j.room) {
          P.state = j.room;
          if (typeof j.version === 'number') P.version = j.version;
          if (P.state.seat) { P.seat = P.state.seat; $('pSeatBadge').textContent = P.seat + ' 号'; }
          if (P.state.name) { P.name = P.state.name; $('pNameText').textContent = P.name; }
          render();
        }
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
      } else {
        setNet(j && j.error === 'timeout' ? 'warn' : 'off');
      }
    });
  }
  function startPolling() {
    if (P.pollTimer) clearInterval(P.pollTimer);
    P.pollTimer = setInterval(pollOnce, (window.WW_CONFIG && WW_CONFIG.POLL_MS) || 1200);
  }
  function stopPolling() { if (P.pollTimer) { clearInterval(P.pollTimer); P.pollTimer = null; } }

  /* ---------------- 渲染 ---------------- */
  function render() {
    var s = P.state;
    if (!s) { showScreen('join'); return; }

    if (s.status === 'lobby') {
      // 回大厅（可能是重置）：清掉旧牌
      P.lastRoleKey = ''; P.shownRoleKey = '';
      if (P.autoTimer) { clearTimeout(P.autoTimer); P.autoTimer = null; }
      P.flipped = false; P.lastDead = false;
      $('idCard').classList.remove('show-front', 'is-dead');
      $('deadStamp').classList.add('hidden');
      $('waitSeat').textContent = (P.seat || s.seat || '-') + ' 号';
      $('waitCount').textContent = (s.playerCount || 0) + ' 人已入座';
      showScreen('wait');
      return;
    }

    // playing / finished
    var role = s.myRole && window.WW && WW.ROLES[s.myRole];
    if (!role) {
      // 还没拿到牌（例如网络中途抖动），先留在等待页
      $('waitSeat').textContent = (P.seat || s.seat || '-') + ' 号';
      $('waitCount').textContent = (s.playerCount || 0) + ' 人已入座';
      showScreen('wait');
      return;
    }

    showScreen('card');

    if (P.shownRoleKey !== s.myRole) {
      P.shownRoleKey = s.myRole;
      $('cardFrontImg').src = role.card;
      $('roleName').textContent = role.name;
      $('roleIntro').textContent = role.brief || '';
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

    // 阶段字幕（跟上帝大屏同步）
    var ticker = $('gameTicker');
    if (s.status === 'playing') {
      var line = s.line || '';
      if (!line) line = s.phase === 'night' ? '夜晚' : '白天';
      ticker.textContent = line;
      ticker.classList.remove('hidden');
    } else {
      ticker.classList.add('hidden');
    }

    // 结算横幅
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
    $('roleName').classList.toggle('off', !P.flipped);
    $('roleIntro').classList.toggle('off', !P.flipped);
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
    $('btnRerollNick').addEventListener('click', function () {
      fillRandomNick($('joinNameInput').value.trim());
      vibrate(10);
    });
    $('joinRoomInput').addEventListener('input', function () { this.value = normRoom(this.value); });
    $('joinRoomInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') $('joinNameInput').focus(); });
    $('joinNameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doJoin(); });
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
    fillRandomNick();
    if (!q) { showScreen('join'); return; }
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(lsKey()) || 'null'); } catch (e) { saved = null; }
    if (saved && saved.token) {
      P.token = saved.token; P.name = saved.name || ''; P.seat = saved.seat || 0;
      tryRejoin();
    } else {
      showScreen('join');
      setTimeout(function () { try { $('joinNameInput').select(); } catch (e) {} }, 200);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();