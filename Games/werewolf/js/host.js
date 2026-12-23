/* 狼人杀·面杀版 —— 上帝端（手机提词台）
 * 职责：创建房间 / 全屏二维码等人入座 / 自动或手动板子 / 发牌 /
 *       一屏一句提词卡（播报 或 上帝自己念后点下一步）/ 底部氛围音效（狼嚎、夜晚、白天、静音）/
 *       全场身份与卡牌查看 / 判定胜负 / 重新发牌 / 重置。
 */
(function () {
  'use strict';
  var LS_KEY = 'ww_host_v1';
  var $ = function (id) { return document.getElementById(id); };
  var NIGHT_VOL = 0.22;
  var DAY_VOL = 0.22;

  var H = {
    roomId: '', godToken: '',
    room: null, version: null,
    pollTimer: null, polling: false,
    draft: null, modalOpen: false,
    syncing: false,
    stepSeq: 0, pending: 0,   // 提词切换中的请求序号：避免轮询把刚点出来的下一句盖回去
    failCount: 0,             // 轮询连续失败次数（失败退避，恢复后拉一次全量）
    syncTimer: null,          // 提词同步失败后的重试定时器
    syncPayload: null,        // 待同步的当前提词
    syncAttempt: 0,
    syncFailToastShown: false,
  };

  /* ---------------- 小工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 2600);
  }
  function setNet(state) {
    var el = $('netBadge');
    el.classList.remove('ok', 'warn', 'off', 'hidden');
    if (state === 'ok') { el.classList.add('ok', 'hidden'); el.textContent = '已连接'; }
    else if (state === 'warn') { el.classList.add('warn'); el.textContent = '网络较慢'; }
    else { el.classList.add('off'); el.textContent = '重连中'; }
  }
  var ERR = {
    forbidden: '无权限（房间凭证失效）', room_not_found: '房间不存在或已过期', room_expired: '房间已过期',
    not_lobby: '现在不在大厅阶段', not_playing: '现在不在游戏阶段', no_such_player: '没有这个座位',
    roles_count_mismatch: '角色数 ≠ 玩家数', unknown_role: '有未知角色', bad_roles: '角色配置不对',
    not_enough_players: '人数不足', bad_max_players: '人数上限不合法', max_players_too_small: '存在超出新上限的玩家',
    bad_winner: '胜负参数不对', name_taken: '昵称已被占用', network: '网络不通，请检查网络', timeout: '请求超时', bad_response: '服务返回异常',
  };
  function errText(j) {
    if (!j || !j.error) return '未知错误';
    return ERR[j.error] || (j.error + (j.message ? '：' + j.message : ''));
  }

  function playerCount() { return (H.room && H.room.players) ? H.room.players.length : 0; }

  function boardText(counts) {
    var parts = [];
    WW.ROLE_ORDER.forEach(function (k) { var n = counts && counts[k]; if (n) parts.push(n + ' ' + WW.ROLES[k].name); });
    return parts.join(' · ') || '（空）';
  }
  function chipsHtml(counts) {
    return WW.ROLE_ORDER.filter(function (k) { return counts && counts[k]; }).map(function (k) {
      var R = WW.ROLES[k];
      return '<span class="board-chip">' + R.name + ' <b>×' + counts[k] + '</b></span>';
    }).join('');
  }

  /* 当前生效板子：已发牌用服务端 board；大厅里按设置 auto / manual 计算 */
  function currentBoard() {
    var r = H.room; if (!r) return { valid: false, reason: '房间还没准备好', counts: {}, roles: null };
    var n = playerCount();
    if (r.board && r.board.counts) return { valid: true, roles: r.board.roles || [], counts: r.board.counts, source: 'dealt' };
    var s = r.settings || {};
    if (s.manual && typeof s.manual === 'object') {
      var total = 0; WW.ROLE_ORDER.forEach(function (k) { total += Math.max(0, Math.floor(Number(s.manual[k]) || 0)); });
      var roles = WW.manualToRoles(s.manual, n);
      if (!roles) return { valid: false, reason: '手动板子角色总数（' + total + '）≠ 当前人数 ' + n, counts: WW.countsOf([]), roles: null };
      var chk = WW.checkBoard(roles, n);
      if (!chk.ok) return { valid: false, reason: chk.reason, counts: WW.countsOf(roles), roles: null };
      return { valid: true, roles: roles, counts: chk.counts, source: 'manual' };
    }
    if (n < 2) return { valid: false, reason: '至少 2 人入座', counts: {}, roles: null };
    var ar = WW.autoRoles(n);
    return { valid: true, roles: ar, counts: WW.countsOf(ar), source: 'auto' };
  }

  /* ---------------- 本轮提词脚本 ----------------
   * 天黑请闭眼 → 各角色（睁眼 / 闭眼）→ 天亮了 → 请发言 → 请投票 →（下一步进入下一夜）
   * 只列出板子里实际存在的角色；每句默认上帝自己念，需要时点「播报」。
   */
  function buildSteps(counts) {
    var steps = [];
    steps.push({ key: 'night_close', text: '天黑请闭眼', narr: 'night_close', phase: 'night' });
    WW.nightSteps(counts || {}).forEach(function (s) {
      var nm = s.label || WW.ROLES[s.role].name;
      steps.push({ key: 'open:' + s.role, role: s.role, text: nm + '请睁眼', narr: s.open, phase: 'night' });
      steps.push({ key: 'close:' + s.role, role: s.role, text: nm + '请闭眼', narr: s.close, phase: 'night' });
    });
    steps.push({ key: 'day_break', text: '天亮了', narr: 'day_break', phase: 'day' });
    steps.push({ key: 'speak', text: '请发言', narr: 'speak', phase: 'day' });
    if ((counts.knight || 0) > 0) {
      steps.push({ key: 'knight_duel', role: 'knight', text: '骑士可发动决斗', narr: 'knight_duel', phase: 'day' });
    }
    steps.push({ key: 'vote', text: '请投票', narr: 'vote', phase: 'day' });
    return steps;
  }

  /* 当前停在哪一句：服务端 line 就是当前提词 */
  function currentPos() {
    var r = H.room || {};
    var counts = (r.board && r.board.counts) || {};
    var steps = buildSteps(counts);
    var line = String(r.line || '').trim();
    var idx = 0;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].text === line) { idx = i; break; }
    }
    return { steps: steps, idx: idx };
  }

  /* ---------------- 渲染 ---------------- */
  function renderAll() {
    if (!H.room) return;
    var r = H.room;
    var lobby = r.status === 'lobby';
    $('lobbyScreen').classList.toggle('hidden', !lobby);
    $('playScreen').classList.toggle('hidden', lobby);
    $('btnSettingsTop').classList.toggle('hidden', !lobby);
    $('btnMore').classList.toggle('hidden', lobby);
    $('topRoomCode').textContent = lobby ? '' : '房间 ' + H.roomId;
    $('topRoomCode').classList.toggle('hidden', lobby);
    if (lobby) renderLobby(); else renderPlay();
    if (H.modalOpen) renderSettings();
    if (H.room && playerCount() > 0) { /* modal 内容按需刷新 */ }
    if (!$('seatsModal').classList.contains('hidden')) renderSeatsModal();
  }

  function renderLobby() {
    var r = H.room;
    $('roomCodeText').textContent = H.roomId;
    $('playerCountText').textContent = playerCount() + ' / ' + (r.maxPlayers || WW.MAX_PLAYERS);
    $('roomStatusText').textContent = r.locked ? '已锁定' : '';

    var list = (r.players || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    $('lobbyPlayers').innerHTML = list.map(function (p) {
      return '<span class="lp-chip"><b>' + p.seat + '</b>' + esc(p.name) + '</span>';
    }).join('');

    var b = currentBoard(); var n = playerCount();
    $('lobbyBoardText').textContent = b.valid ? ('本局板子 · ' + n + ' 人：' + boardText(b.counts)) : '';
    var reasons = [];
    if (n < 2) reasons.push('至少 2 人入座');
    else if (!b.valid) reasons.push(b.reason);
    $('btnStart').disabled = reasons.length > 0;
    $('startHint').textContent = reasons.join('；');
  }

  function renderPlay() {
    var r = H.room;
    var finished = r.status === 'finished';
    $('ambientBar').classList.toggle('hidden', finished);
    if (finished) {
      $('stageMeta').textContent = '结算';
      $('cueText').textContent = r.winner === 'wolf' ? '狼人胜利' : '好人胜利';
      $('cueActions').classList.add('hidden');
      $('btnPrev').classList.add('hidden');
      $('finishActions').classList.remove('hidden');
      return;
    }
    $('finishActions').classList.add('hidden');
    $('cueActions').classList.remove('hidden');
    var pos = currentPos();
    var st = pos.steps[pos.idx];
    var night = st.phase === 'night';
    var round = r.round || 1;
    $('stageMeta').textContent = (night ? '第 ' + round + ' 夜' : '第 ' + round + ' 天') + ' · ' + (pos.idx + 1) + ' / ' + pos.steps.length;
    $('cueText').textContent = st.text;
    $('btnPrev').classList.toggle('hidden', pos.idx === 0);
    renderAmbient();
  }

  function renderAmbient() {
    var amb = WWAudio.currentAmbient();
    var btns = document.querySelectorAll('#ambientBar .amb-btn');
    for (var i = 0; i < btns.length; i++) {
      var k = btns[i].getAttribute('data-amb');
      if (k === 'night') btns[i].classList.toggle('active', amb === 'night_ambience');
      else if (k === 'day') btns[i].classList.toggle('active', amb === 'day_ambient');
      else if (k === 'mute') {
        var m = WWAudio.isMuted();
        btns[i].classList.toggle('active', m);
        btns[i].textContent = m ? '已静音' : '静音';
      }
    }
  }

  function renderSeatsModal() {
    var r = H.room; if (!r) return;
    var list = (r.players || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    $('seatsGrid').innerHTML = list.map(function (p) {
      var role = p.role && WW.ROLES[p.role];
      var card = role ? role.card : 'assets/cards/back.webp';
      var rn = role ? role.name : '未发牌';
      return '<div class="pid">' +
        '<img src="' + card + '" alt="" draggable="false">' +
        '<div class="pid-info">' +
          '<span class="pid-seat">' + p.seat + ' 号</span>' +
          '<span class="pid-name">' + esc(p.name) + '</span>' +
          '<span class="pid-role">' + esc(rn) + '</span>' +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* ---------------- 设置弹窗 ---------------- */
  function openSettings(forceMode) {
    var r = H.room; if (!r) return;
    var n = playerCount();
    var s = r.settings || {};
    var isManual = s.manual && typeof s.manual === 'object' ? true : false;
    if (forceMode === 'manual') isManual = true;
    if (forceMode === 'auto') isManual = false;
    var manual = {};
    var ac = WW.autoCounts(Math.max(2, n));
    WW.ROLE_ORDER.forEach(function (k) { manual[k] = ac[k] || 0; });
    if (s.manual && typeof s.manual === 'object') {
      WW.ROLE_ORDER.forEach(function (k) { manual[k] = Math.max(0, Math.floor(Number(s.manual[k]) || 0)); });
    }
    H.draft = { mode: isManual ? 'manual' : 'auto', manual: manual, hostName: r.hostName || '上帝', maxPlayers: r.maxPlayers || WW.MAX_PLAYERS, locked: !!r.locked };
    $('setHostName').value = H.draft.hostName;
    $('setMaxPlayers').value = H.draft.maxPlayers;
    $('setLocked').checked = H.draft.locked;
    $('settingsError').classList.add('hidden');
    H.modalOpen = true;
    $('settingsModal').classList.remove('hidden');
    renderSettings();
  }
  function closeSettings() {
    H.modalOpen = false; H.draft = null;
    $('settingsModal').classList.add('hidden');
  }
  function showSettingsError(msg) {
    var el = $('settingsError'); el.textContent = msg; el.classList.remove('hidden');
  }
  function renderSettings() {
    var d = H.draft; if (!d) return;
    var btns = document.querySelectorAll('#modeSeg .seg-btn');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i].getAttribute('data-mode') === d.mode);
    var n = playerCount();
    $('autoBoardBox').classList.toggle('hidden', d.mode !== 'auto');
    $('manualBoardBox').classList.toggle('hidden', d.mode !== 'manual');

    if (d.mode === 'auto') {
      var nn = Math.max(2, n);
      $('autoBoardBox').innerHTML = chipsHtml(WW.autoCounts(nn));
    } else {
      $('manualBoardBox').innerHTML = WW.ROLE_ORDER.map(function (k) {
        var R = WW.ROLES[k];
        return '<div class="manual-row"><div class="m-name">' + R.name + '<small>' + R.en + '</small></div>' +
          '<div class="stepper"><button type="button" data-step="-1" data-role="' + k + '" aria-label="减少">−</button>' +
          '<span class="m-val">' + d.manual[k] + '</span>' +
          '<button type="button" data-step="1" data-role="' + k + '" aria-label="增加">＋</button></div></div>';
      }).join('');
    }

    var sEl = $('boardSummary');
    if (d.mode === 'auto') {
      var nn2 = Math.max(2, n);
      sEl.textContent = '自动板子 · 共 ' + nn2 + ' 张：' + boardText(WW.autoCounts(nn2));
      sEl.className = 'board-summary ok';
    } else {
      var total = 0; WW.ROLE_ORDER.forEach(function (k) { total += d.manual[k]; });
      if (n < 2) { sEl.textContent = '至少 2 人入座后才能开局（当前 ' + n + ' 人）。'; sEl.className = 'board-summary'; }
      else if (total !== n) { sEl.textContent = '角色总数 ' + total + ' ≠ 玩家数 ' + n; sEl.className = 'board-summary bad'; }
      else {
        var chk = WW.checkBoard(WW.manualToRoles(d.manual, n), n);
        if (!chk.ok) { sEl.textContent = chk.reason; sEl.className = 'board-summary bad'; }
        else { sEl.textContent = '手动板子 · 共 ' + total + ' 张：' + boardText(chk.counts); sEl.className = 'board-summary ok'; }
      }
    }
  }
  function saveSettings() {
    var d = H.draft; if (!d) return;
    var n = playerCount();
    var hostName = $('setHostName').value.trim() || '上帝';
    var maxPlayers = Math.floor(Number($('setMaxPlayers').value));
    var locked = $('setLocked').checked;
    var err = '';
    if (!isFinite(maxPlayers) || maxPlayers < WW.MIN_PLAYERS || maxPlayers > WW.MAX_PLAYERS) err = '房间人数上限需在 ' + WW.MIN_PLAYERS + '–' + WW.MAX_PLAYERS + ' 之间';
    else if (maxPlayers < n) err = '人数上限不能小于已入座人数（' + n + '）';
    if (!err && d.mode === 'manual' && n >= 2) {
      var total = 0; WW.ROLE_ORDER.forEach(function (k) { total += d.manual[k]; });
      if (total !== n) err = '手动板子的角色总数（' + total + '）必须等于当前玩家数（' + n + '）';
      else { var chk = WW.checkBoard(WW.manualToRoles(d.manual, n), n); if (!chk.ok) err = chk.reason; }
    }
    if (err) { showSettingsError(err); return; }
    var manualPayload = null;
    if (d.mode === 'manual') {
      manualPayload = {};
      WW.ROLE_ORDER.forEach(function (k) { if (d.manual[k] > 0) manualPayload[k] = d.manual[k]; });
    }
    var settings = { auto: d.mode === 'auto', manual: manualPayload, hostName: hostName, maxPlayers: maxPlayers, locked: locked };
    WWApi.action(H.roomId, H.godToken, 'updateSettings', { settings: settings }).then(function (j) {
      if (j && j.ok) {
        if (j.room) H.room = j.room;
        if (typeof j.version === 'number') H.version = j.version;
        closeSettings(); renderAll(); toast('已保存');
      } else {
        showSettingsError('保存失败：' + errText(j));
      }
    });
  }

  /* ---------------- 动作 ---------------- */
  function applyRoom(j) {
    if (j && j.room) H.room = j.room;
    if (j && typeof j.version === 'number') H.version = j.version;
  }
  function refreshState() {
    if (H.syncing || !H.roomId || !H.godToken) return;
    H.syncing = true;
    WWApi.state(H.roomId, H.godToken).then(function (j) {
      H.syncing = false;
      if (j && j.ok && j.room) { applyRoom(j); renderAll(); }
    });
  }
  function action(name, extra) {
    return WWApi.action(H.roomId, H.godToken, name, extra || {}).then(function (j) {
      if (j && j.ok) {
        applyRoom(j);
        renderAll();
      } else {
        toast('操作失败：' + errText(j));
        refreshState();
      }
      return j || { ok: false, error: 'network' };
    });
  }

  function playWin(winner) {
    WWAudio.ambientStop();
    WWAudio.seq([
      { narr: winner === 'wolf' ? 'wolf_win' : 'good_win' },
      { sfx: 'victory', vol: 0.8 },
    ]);
  }

  function doStart() {
    var n = playerCount(); var b = currentBoard();
    if (!b.valid || !b.roles) { toast(b.reason || '板子还没配好'); return; }
    var chk = WW.checkBoard(b.roles, n);
    if (!chk.ok) { toast(chk.reason); return; }
    cancelStepSync();
    WWAudio.unlock();
    action('start', { roles: chk.roles }).then(function (j) {
      if (j && j.ok) {
        WWAudio.ambientStart('night_ambience', NIGHT_VOL);
        renderAmbient();
        WWAudio.seq([{ sfx: 'deal', vol: 0.85 }, { wait: 500 }, { narr: 'game_start' }]);
        toast('已发牌');
      }
    });
  }

  /* 取消尚未完成的提词同步（开始新一局 / 重发牌 / 结算 / 重置时调用） */
  function cancelStepSync() {
    H.pending = 0;
    H.stepSeq++;
    H.syncPayload = null;
    H.syncAttempt = 0;
    H.syncFailToastShown = false;
    if (H.syncTimer) { clearTimeout(H.syncTimer); H.syncTimer = null; }
  }

  /* 把当前提词同步给服务端；失败不打断现场，保留本地提词并退避重试 */
  function flushStepSync(my) {
    if (H.pending !== my) return;
    if (!H.room || H.room.status !== 'playing') { H.pending = 0; return; }
    var payload = H.syncPayload;
    if (!payload) { H.pending = 0; return; }
    WWApi.action(H.roomId, H.godToken, 'phase', payload).then(function (j) {
      if (H.pending !== my) return;
      if (j && j.ok) {
        H.pending = 0;
        H.syncTimer = null;
        H.syncFailToastShown = false;
        H.syncAttempt = 0;
        setNet('ok');
        if (j.room && H.room && H.room.status === 'playing') applyRoom(j);
        renderAll();
        return;
      }
      if (j && (j.error === 'room_not_found' || j.error === 'room_expired' || j.error === 'forbidden')) {
        H.pending = 0;
        toast('房间已失效，请重新创建', 4000);
        resetToCreate();
        return;
      }
      if (j && j.error === 'not_playing') {
        H.pending = 0;
        refreshState();
        return;
      }
      H.syncAttempt++;
      setNet('off');
      if (!H.syncFailToastShown) {
        H.syncFailToastShown = true;
        toast('网络不佳，已先切换；恢复后自动同步', 2600);
      }
      var delay = Math.min(6000, Math.round(800 * Math.pow(1.8, Math.min(H.syncAttempt, 5))));
      if (H.syncTimer) clearTimeout(H.syncTimer);
      H.syncTimer = setTimeout(function () {
        H.syncTimer = null;
        flushStepSync(my);
      }, delay);
    });
  }

  /* 切到某一句提词：本地立即更新（不等网络），后台同步给服务端（玩家手机字幕跟着变） */
  function enterStep(step, round) {
    var r = H.room; if (!r) return;
    WWAudio.unlock();
    r.phase = step.phase;
    r.line = step.text;
    r.round = round;
    if (step.key === 'night_close') WWAudio.ambientStart('night_ambience', NIGHT_VOL);
    else if (step.key === 'day_break') WWAudio.ambientStart('day_ambient', DAY_VOL);
    var my = ++H.stepSeq;
    H.pending = my;
    H.syncPayload = { phase: step.phase, round: round, line: step.text };
    H.syncAttempt = 0;
    if (H.syncTimer) { clearTimeout(H.syncTimer); H.syncTimer = null; }
    renderAll();
    flushStepSync(my);
  }

  function goStep(dir) {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var pos = currentPos();
    var round = r.round || 1;
    if (dir > 0) {
      if (pos.idx + 1 < pos.steps.length) enterStep(pos.steps[pos.idx + 1], round);
      else enterStep(pos.steps[0], round + 1);
    } else if (dir < 0 && pos.idx > 0) {
      enterStep(pos.steps[pos.idx - 1], round);
    }
  }

  function narrateCurrent() {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var pos = currentPos();
    var st = pos.steps[pos.idx];
    if (!st || !st.narr) return;
    WWAudio.unlock();
    // 如果当前没有环境音（例如刚刷新进来），播报时顺手把本阶段环境音带上
    if (!WWAudio.currentAmbient()) {
      if (st.phase === 'night') WWAudio.ambientStart('night_ambience', NIGHT_VOL);
      else WWAudio.ambientStart('day_ambient', DAY_VOL);
      renderAmbient();
    }
    WWAudio.narr(st.narr, 1);
  }

  /* 用同一套板子重新洗牌发牌：重新发牌（同局）与下一局（连玩）共用 */
  function dealAgain(roles, toastText) {
    cancelStepSync();
    WWAudio.unlock(); WWAudio.stopSeq(); WWAudio.ambientStop();
    action('start', { roles: roles.slice() }).then(function (j) {
      if (j && j.ok) {
        WWAudio.ambientStart('night_ambience', NIGHT_VOL);
        renderAmbient();
        WWAudio.seq([{ sfx: 'deal', vol: 0.85 }, { wait: 500 }, { narr: 'game_start' }]);
        toast(toastText || '已重新发牌');
      }
    });
  }

  function doRestart() {
    var roles = (H.room && H.room.board && H.room.board.roles) || null;
    if (!roles) { toast('没有上一局的板子'); return; }
    var n = playerCount();
    if (roles.length !== n) { toast('人数与上局板子不符，请先重置'); return; }
    if (!window.confirm('重新发牌？')) return;
    dealAgain(roles, '已重新发牌');
  }

  /* 下一局：保留房间和座位，清空上一局胜负、重新洗牌发牌并回到第一夜 */
  function doNextGame() {
    var roles = (H.room && H.room.board && H.room.board.roles) || null;
    if (!roles) { toast('没有上一局的板子'); return; }
    var n = playerCount();
    if (roles.length !== n) { toast('人数与上局板子不符，请先重置'); return; }
    if (!window.confirm('开始下一局？')) return;
    dealAgain(roles, '下一局已开始');
  }

  function doReset() {
    if (!window.confirm('重置房间？')) return;
    cancelStepSync();
    WWAudio.stopSeq(); WWAudio.ambientStop();
    action('reset').then(function (j) { if (j && j.ok) { renderAll(); toast('已回到大厅'); } });
  }

  function doFinish(winner) {
    if (!window.confirm('判定' + (winner === 'wolf' ? '狼人' : '好人') + '胜利？')) return;
    cancelStepSync();
    WWAudio.unlock();
    action('finish', { winner: winner }).then(function (j) {
      if (j && j.ok) playWin(winner);
    });
  }

  /* ---------------- 二维码 / 链接 ---------------- */
  function siteBase() {
    var loc = window.location;
    if (loc.protocol === 'file:') return (window.WW_CONFIG && WW_CONFIG.SITE_BASE) || '';
    if (/jingw-ui\.github\.io$/i.test(loc.hostname)) return loc.origin + loc.pathname.replace(/[^\/]*$/, '');
    if (/^localhost$|^127\./.test(loc.hostname)) return (window.WW_CONFIG && WW_CONFIG.SITE_BASE) || (loc.origin + loc.pathname.replace(/[^\/]*$/, ''));
    return loc.origin + loc.pathname.replace(/[^\/]*$/, '');
  }
  function playerUrl() { return siteBase() + 'play.html?room=' + H.roomId; }
  function renderQr() {
    var el = $('qrTarget'); var url = playerUrl();
    try {
      var qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      el.innerHTML = qr.createSvgTag({ cellSize: 8, margin: 1, scalable: true });
    } catch (e) {
      el.innerHTML = '<div style="color:#000;font-size:12px;word-break:break-all;padding:8px;text-align:center">' + esc(url) + '</div>';
    }
  }
  function copyLink() {
    var url = playerUrl();
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        toast('已复制');
      } catch (e) { toast('复制失败：' + url, 6000); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast('已复制'); }, fallback);
    } else fallback();
  }

  /* ---------------- 轮询 & 房间生命周期 ---------------- */
  function pollDelayFor(fails) {
    var base = (window.WW_CONFIG && WW_CONFIG.POLL_MS) || 1200;
    if (!fails) return base;
    return Math.min(8000, base * Math.pow(2, Math.min(fails, 3)));
  }
  function schedulePoll(delay) {
    if (H.pollTimer) clearTimeout(H.pollTimer);
    H.pollTimer = setTimeout(function () { H.pollTimer = null; pollOnce(); }, delay);
  }
  function pollOnce() {
    if (H.polling || !H.roomId || !H.godToken) return;
    if (document.hidden) return;
    H.polling = true;
    // 连续失败后恢复时拉一次全量状态（不带版本号）
    var useVersion = H.failCount > 0 ? undefined : H.version;
    WWApi.state(H.roomId, H.godToken, useVersion).then(function (j) {
      H.polling = false;
      if (j && j.ok) {
        H.failCount = 0;
        setNet('ok');
        if (j.room && !H.pending) {
          applyRoom(j);
          renderAll();
        } else if (typeof j.version === 'number') {
          H.version = j.version;
        }
        // 网络刚恢复且还有没同步出去的提词：立刻补发一次
        if (H.pending && H.syncFailToastShown) {
          if (H.syncTimer) { clearTimeout(H.syncTimer); H.syncTimer = null; }
          flushStepSync(H.pending);
        }
        schedulePoll(pollDelayFor(0));
      } else if (j && (j.error === 'room_not_found' || j.error === 'room_expired' || j.error === 'invalid_token')) {
        toast('房间已失效，请重新创建', 4000);
        resetToCreate();
      } else {
        H.failCount++;
        setNet(j && j.error === 'timeout' ? 'warn' : 'off');
        schedulePoll(pollDelayFor(H.failCount));
      }
    });
  }
  function startPolling() {
    if (H.pollTimer) { clearTimeout(H.pollTimer); H.pollTimer = null; }
    H.failCount = 0;
    pollOnce();
  }
  function stopPolling() { if (H.pollTimer) { clearTimeout(H.pollTimer); H.pollTimer = null; } }

  function showCreate() {
    $('createScreen').classList.remove('hidden');
    $('lobbyScreen').classList.add('hidden');
    $('playScreen').classList.add('hidden');
    $('btnSettingsTop').classList.add('hidden');
    $('btnMore').classList.add('hidden');
    $('netBadge').classList.add('hidden');
    $('topRoomCode').classList.add('hidden');
  }
  function resetToCreate() {
    stopPolling();
    cancelStepSync();
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    H.roomId = ''; H.godToken = ''; H.room = null; H.version = null;
    H.failCount = 0;
    WWAudio.stopSeq(); WWAudio.ambientStop();
    closeSettings();
    $('moreModal').classList.add('hidden');
    $('seatsModal').classList.add('hidden');
    showCreate();
  }
  function saveHostSession() {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ roomId: H.roomId, godToken: H.godToken })); } catch (e) {}
  }
  function enterMain() {
    $('createScreen').classList.add('hidden');
    renderQr();
    renderAll();
    setNet('ok');
    startPolling();
  }
  function doCreate() {
    var btn = $('btnCreate');
    if (btn.disabled) return;
    var name = $('hostNameInput').value.trim() || '上帝';
    btn.disabled = true; btn.textContent = '创建中…';
    $('createError').classList.add('hidden');
    WWApi.create(name).then(function (j) {
      btn.disabled = false; btn.textContent = '创建房间';
      if (j && j.ok && j.roomId && j.godToken) {
        WWAudio.unlock();
        H.roomId = j.roomId; H.godToken = j.godToken; H.room = j.room;
        H.version = typeof j.version === 'number' ? j.version : null;
        saveHostSession();
        enterMain();
      } else {
        var e = $('createError');
        e.textContent = '创建失败：' + errText(j || { error: 'network' });
        e.classList.remove('hidden');
      }
    });
  }

  /* ---------------- 事件绑定 ---------------- */
  function openMore() { $('moreModal').classList.remove('hidden'); }
  function closeMore() { $('moreModal').classList.add('hidden'); }
  function openSeats() {
    renderSeatsModal();
    $('seatsModal').classList.remove('hidden');
  }
  function closeSeats() { $('seatsModal').classList.add('hidden'); }

  function bindEvents() {
    $('btnCreate').addEventListener('click', doCreate);
    $('hostNameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doCreate(); });
    $('btnStart').addEventListener('click', doStart);
    $('btnCopyLink').addEventListener('click', copyLink);
    $('btnSettingsTop').addEventListener('click', function () { openSettings(null); });
    $('btnMore').addEventListener('click', openMore);
    $('moreClose').addEventListener('click', closeMore);
    $('moreModal').addEventListener('click', function (ev) { if (ev.target === $('moreModal')) closeMore(); });
    $('seatsClose').addEventListener('click', closeSeats);
    $('seatsModal').addEventListener('click', function (ev) { if (ev.target === $('seatsModal')) closeSeats(); });

    $('moreModal').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-more]'); if (!b) return;
      var k = b.getAttribute('data-more');
      closeMore();
      if (k === 'seats') openSeats();
      else if (k === 'gallery') { if (window.WWGallery) window.WWGallery.open(); }
      else if (k === 'restart') doRestart();
      else if (k === 'finish_wolf') doFinish('wolf');
      else if (k === 'finish_good') doFinish('good');
      else if (k === 'reset') doReset();
    });

    $('btnNarr').addEventListener('click', narrateCurrent);
    $('btnNext').addEventListener('click', function () { goStep(1); });
    $('btnPrev').addEventListener('click', function () { goStep(-1); });
    $('btnReplayWin').addEventListener('click', function () {
      if (!H.room || H.room.status !== 'finished') return;
      WWAudio.unlock(); playWin(H.room.winner === 'wolf' ? 'wolf' : 'good');
    });
    $('btnNextGame').addEventListener('click', doNextGame);
    $('btnReset2').addEventListener('click', doReset);

    $('ambientBar').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-amb]'); if (!b) return;
      var k = b.getAttribute('data-amb');
      WWAudio.unlock();
      if (k === 'howl') {
        WWAudio.oneShot('wolf_howl', 0.7);
      } else if (k === 'night') {
        if (WWAudio.currentAmbient() === 'night_ambience') WWAudio.ambientStop();
        else WWAudio.ambientStart('night_ambience', NIGHT_VOL);
      } else if (k === 'day') {
        if (WWAudio.currentAmbient() === 'day_ambient') WWAudio.ambientStop();
        else WWAudio.ambientStart('day_ambient', DAY_VOL);
      } else if (k === 'mute') {
        WWAudio.toggleMute();
      }
      renderAmbient();
    });

    $('btnSettingsClose').addEventListener('click', closeSettings);
    $('btnSettingsCancel').addEventListener('click', closeSettings);
    $('btnSettingsSave').addEventListener('click', saveSettings);
    $('settingsModal').addEventListener('click', function (ev) { if (ev.target === $('settingsModal')) closeSettings(); });
    $('modeSeg').addEventListener('click', function (ev) {
      var b = ev.target.closest('.seg-btn'); if (!b || !H.draft) return;
      var mode = b.getAttribute('data-mode');
      if (mode === H.draft.mode) return;
      H.draft.mode = mode;
      if (mode === 'manual') {
        var total = 0; WW.ROLE_ORDER.forEach(function (k) { total += H.draft.manual[k]; });
        if (total === 0) {
          var ac = WW.autoCounts(Math.max(2, playerCount()));
          WW.ROLE_ORDER.forEach(function (k) { H.draft.manual[k] = ac[k] || 0; });
        }
      }
      $('settingsError').classList.add('hidden');
      renderSettings();
    });
    $('manualBoardBox').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-step]'); if (!b || !H.draft) return;
      var role = b.getAttribute('data-role'); var step = parseInt(b.getAttribute('data-step'), 10);
      var v = H.draft.manual[role] + step;
      if (v < 0) v = 0; if (v > 12) v = 12;
      H.draft.manual[role] = v;
      $('settingsError').classList.add('hidden');
      renderSettings();
    });

    document.addEventListener('visibilitychange', function () { if (!document.hidden) pollOnce(); });
  }

  /* 恢复上次的房间：网络不通时保留本地凭证并自动重试，不把房间搞丢 */
  function restoreSavedHost(saved) {
    var btn = $('btnCreate');
    btn.disabled = true; btn.textContent = '正在恢复上次的房间…';
    var tries = 0;
    function attempt() {
      WWApi.state(saved.roomId, saved.godToken).then(function (j) {
        if (j && j.ok && j.you === 'god' && j.room) {
          btn.disabled = false; btn.textContent = '创建房间';
          H.roomId = saved.roomId; H.godToken = saved.godToken; H.room = j.room;
          H.version = typeof j.version === 'number' ? j.version : null;
          enterMain();
        } else if (j && (j.error === 'network' || j.error === 'timeout' || j.error === 'bad_response')) {
          tries++;
          setTimeout(attempt, Math.min(6000, Math.round(1000 * Math.pow(1.6, Math.min(tries, 4)))));
        } else {
          btn.disabled = false; btn.textContent = '创建房间';
          try { localStorage.removeItem(LS_KEY); } catch (e) {}
          showCreate();
        }
      });
    }
    attempt();
  }

  function init() {
    bindEvents();
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { saved = null; }
    showCreate();
    if (saved && saved.roomId && saved.godToken) restoreSavedHost(saved);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();