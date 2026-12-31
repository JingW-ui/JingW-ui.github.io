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
  var MINIMAL_THRESHOLD = 8;
  var BOARD_GROUPS = [
    { key: 'wolf', label: '狼人阵营', roles: ['werewolf', 'white_wolf_king'] },
    { key: 'god', label: '神职 / 特殊', roles: ['seer', 'witch', 'guard', 'hunter', 'knight', 'wolf_child'] },
    { key: 'villager', label: '平民', roles: ['villager'] },
  ];

  var H = {
    roomId: '', godToken: '',
    room: null, version: null,
    pollTimer: null, polling: false,
    draft: null, modalOpen: false,
    boardDraft: null, boardShowZero: false, boardNotice: null, boardOpenInfo: {},
    syncing: false,
    stepSeq: 0, pending: 0,   // 提词切换中的请求序号：避免轮询把刚点出来的下一句盖回去
    failCount: 0,             // 轮询连续失败次数（失败退避，恢复后拉一次全量）
    syncTimer: null,          // 提词同步失败后的重试定时器
    syncPayload: null,        // 待同步的当前提词
    syncAttempt: 0,
    syncFailToastShown: false,
    flowSending: false,       // 同时只允许一个流程同步请求在途，避免乱序覆盖
    flowAbort: null,
    uiPoison: false,          // 女巫面板当前是否处于“选毒药目标”状态
    gameFresh: false,         // 服务端尚无 game 时，本地先初始化并在渲染后补同步
    qrCollapsed: false,       // 大厅二维码是否收起（人多时自动收起）
    qrTouched: false,         // 用户是否手动操作过二维码折叠
    autoNarrate: false,       // 自动播报（默认关闭，由上帝手动点击「播报」）
    narrating: false,         // 当前是否正在播报
    narrToken: 0,             // 播报序号：切步/停止后丢弃旧回调
    lastStepKey: '',          // 上一步提词 key，用于轻微淡入过渡
    progressTab: 'flow',      // 进度弹层当前页签：flow / history
    lastCount: null,          // 上一次同步到的入座人数，用于跨 8 人阈值自动切换精简模式
    minimalSyncing: false,
    minimalPending: null,
    shuffling: false,         // 回到大厅后的洗牌动画中
    shuffleJustFinished: false,
    shuffleTimer: null,
    shuffleAnim: null,
    seenCheerId: 0,           // 已看到的玩家「帮上帝洗牌」事件 id
  };

  /* ---------------- 小工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var toastTimer = null;
  function vibrate(ms) {
    try { if (navigator.vibrate) navigator.vibrate(ms || 8); } catch (e) {}
  }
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
    bad_room_code: '房间号需为 4 位数字（首位不能为 0）', room_exists: '这个房间号正在使用，换一个试试',
    create_failed: '暂时没有可用房间号，请稍后再试',
    not_lobby: '现在不在大厅阶段', not_playing: '现在不在游戏阶段', no_such_player: '没有这个座位',
    cannot_transfer_bot: '人机不能接任上帝',
    roles_count_mismatch: '角色数 ≠ 玩家数', unknown_role: '有未知角色', bad_roles: '角色配置不对',
    not_enough_players: '人数不足', bad_max_players: '人数上限不合法', max_players_too_small: '存在超出新上限的玩家',
    bad_winner: '胜负参数不对', name_taken: '昵称已被占用', network: '网络不通，请检查网络', timeout: '请求超时', bad_response: '服务返回异常',
  };
  function errText(j) {
    if (!j || !j.error) return '未知错误';
    return ERR[j.error] || (j.error + (j.message ? '：' + j.message : ''));
  }

  function playerCount() { return (H.room && H.room.players) ? H.room.players.length : 0; }
  function isMinimal(r) {
    r = r || H.room;
    if (!r) return false;
    var s = r.settings || {};
    return typeof s.minimal === 'boolean' ? s.minimal : playerCount() < MINIMAL_THRESHOLD;
  }
  function applySavedFlow(g, r) {
    var f = r && r.settings && r.settings.flow;
    if (!g || !f || typeof f !== 'object') return g;
    if (f.order === 'guard_first' || f.order === 'wolf_first') g.rules.order = f.order;
    if (typeof f.witchSelfSave === 'boolean') g.rules.witchSelfSave = f.witchSelfSave;
    if (typeof f.sameGuardSaveDies === 'boolean') g.rules.sameGuardSaveDies = f.sameGuardSaveDies;
    return g;
  }
  function currentFlowRules(g) {
    if (!g || !g.rules) return null;
    return {
      order: g.rules.order,
      witchSelfSave: !!g.rules.witchSelfSave,
      sameGuardSaveDies: !!g.rules.sameGuardSaveDies,
    };
  }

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

  /* ---------------- 流程状态 / 提词脚本 ----------------
   * 夜晚目标选择、结果记录与天亮结算由 js/flow.js 统一计算；
   * 服务端 game 字段保存本局流程进度，上帝刷新或换设备可续接。
   */
  function flowCounts() { return (H.room && H.room.board && H.room.board.counts) || {}; }
  function flowPlayers() { return (H.room && H.room.players) || []; }

  function ensureGame(force) {
    var r = H.room;
    if (!r) return WWFlow.initial({});
    if (force || !r.game) {
      r.game = applySavedFlow(WWFlow.initial(flowCounts()), r);
      if ((r.round || 0) > 0) r.game.round = r.round;
      H.gameFresh = true;
      return r.game;
    }
    r.game = WWFlow.normalize(r.game, flowCounts());
    return r.game;
  }

  /* 精简模式：沿用流程顺序与报词语，但去掉骑士决斗等记牌操作 */
  function minimalSteps(r) {
    var g0 = applySavedFlow(WWFlow.initial(flowCounts()), r);
    return WWFlow.buildSteps(flowCounts(), g0, flowPlayers()).filter(function (s) { return s.action !== 'knight'; });
  }

  /* 当前停在哪一句：服务端 line 就是当前提词；steps 随流程状态与顺序模板变化 */
  function currentPos() {
    var r = H.room || {};
    var minimal = r && H.room && isMinimal(r);
    if (minimal) {
      var g0 = applySavedFlow(WWFlow.initial(flowCounts()), r);
      var steps0 = minimalSteps(r);
      var line0 = String(r.line || '').trim();
      var idx0 = 0;
      var matched0 = false;
      for (var j = 0; j < steps0.length; j++) {
        if (steps0[j].text === line0) { idx0 = j; matched0 = true; break; }
      }
      if (!matched0 && /^昨晚/.test(line0)) {
        for (var k0 = 0; k0 < steps0.length; k0++) {
          if (steps0[k0].key === 'day_break') { idx0 = k0; break; }
        }
      }
      return { steps: steps0, idx: idx0, game: g0, minimal: true };
    }
    var g = ensureGame();
    var steps = WWFlow.buildSteps(flowCounts(), g, flowPlayers());
    var line = String(r.line || '').trim();
    var idx = 0;
    var matched = false;
    for (var i = 0; i < steps.length; i++) {
      if (steps[i].text === line) { idx = i; matched = true; break; }
    }
    // 兼容旧房间：此前天亮结果是独立步骤（昨晚是平安夜 / 昨晚 X 号倒牌），现合并到「天亮了」
    if (!matched && /^昨晚/.test(line)) {
      for (var k = 0; k < steps.length; k++) {
        if (steps[k].key === 'day_break') { idx = k; break; }
      }
    }
    return { steps: steps, idx: idx, game: g };
  }

  /* 夜间/白天状态或提词变化后，延迟到当前渲染结束再补同步初始 game */
  function scheduleFreshGameSync() {
    if (!H.gameFresh) return;
    setTimeout(function () {
      if (!H.gameFresh || !H.room || H.room.status !== 'playing') return;
      H.gameFresh = false;
      queueFlowSync();
    }, 0);
  }

  /* 统一的流程同步：phase/round/line + 完整 game + 可选出局座位，一步原子提交。
   * 同一时间只发送一个 flow 请求；在途期间的新改动只保留最新快照，等旧请求结束后再发，
   * 保证服务端不会因为请求乱序而回退到旧步骤/旧记录。
   */
  function queueFlowSync(deaths) {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var minimal = isMinimal(r);
    var g = minimal ? null : ensureGame();
    var pos = currentPos();
    var st = pos.steps[pos.idx];
    H.pending = ++H.stepSeq;
    H.gameFresh = false;
    H.syncPayload = { phase: st.phase, round: r.round || 1, line: st.text };
    if (!minimal && g) {
      H.syncPayload.game = g;
      if (deaths && deaths.length) H.syncPayload.deaths = deaths.slice();
    }
    H.syncAttempt = 0;
    H.syncFailToastShown = false;
    if (H.syncTimer) { clearTimeout(H.syncTimer); H.syncTimer = null; }
    if (!H.flowSending) flushStepSync(H.pending);
  }

  /* ---------------- 渲染 ---------------- */
  function renderAll() {
    if (!H.room) return;
    var r = H.room;
    var lobby = r.status === 'lobby';
    $('lobbyScreen').classList.toggle('hidden', !lobby);
    $('playScreen').classList.toggle('hidden', lobby);
    if (document.body) document.body.classList.toggle('lobby-mode', lobby);
    $('btnSettingsTop').classList.toggle('hidden', !lobby);
    $('btnMore').classList.toggle('hidden', lobby);
    var quickNext = $('btnQuickNext');
    if (quickNext) quickNext.classList.toggle('hidden', r.status !== 'playing');
    $('topRoomCode').textContent = lobby ? '' : '房间 ' + H.roomId;
    $('topRoomCode').classList.toggle('hidden', lobby);
    if (lobby) renderLobby(); else renderPlay();
    if (H.modalOpen) renderSettings();
    if (H.boardDraft) renderBoardModal();
    if (H.room && playerCount() > 0) { /* modal 内容按需刷新 */ }
    if (!$('seatsModal').classList.contains('hidden')) renderSeatsModal();
    if (!$('flowModal').classList.contains('hidden')) renderFlowModal();
  }

  function renderLobby() {
    var r = H.room;
    var n = playerCount();
    var maxP = r.maxPlayers || WW.MAX_PLAYERS;
    var minimal = isMinimal(r);
    $('roomCodeText').textContent = H.roomId;
    $('playerCountText').textContent = n + ' / ' + maxP;
    var shuffleRoomCode = $('shuffleRoomCode');
    if (shuffleRoomCode) shuffleRoomCode.textContent = H.roomId;
    var shuffleCountText = $('shuffleCountText');
    if (shuffleCountText) shuffleCountText.textContent = n + ' / ' + maxP;
    var statusEl = $('roomStatusText');
    if (statusEl) statusEl.textContent = r.locked ? '已锁定' : '';
    var bar = $('lobbyProgressBar');
    if (bar) bar.style.width = Math.min(100, maxP > 0 ? (n / maxP) * 100 : 0) + '%';
    var lockBtn = $('btnLockToggle');
    if (lockBtn) {
      lockBtn.textContent = r.locked ? '解锁房间' : '锁定房间';
      lockBtn.classList.toggle('active', !!r.locked);
    }
    var lobbyLock = $('btnLockToggleLobby');
    if (lobbyLock) {
      lobbyLock.textContent = r.locked ? '已锁定' : '锁定房间';
      lobbyLock.classList.toggle('active', !!r.locked);
    }
    var wrap = document.querySelector('.lobby-wrap');
    if (wrap) {
      wrap.classList.toggle('shuffling', !!H.shuffling);
      wrap.classList.toggle('shuffle-done', !!H.shuffleJustFinished && !H.shuffling);
      wrap.classList.toggle('qr-collapsed', !!H.qrCollapsed && !H.shuffling);
    }
    var qrToggle = $('btnQrToggle');
    if (qrToggle) qrToggle.textContent = H.qrCollapsed ? '展开二维码' : '收起二维码';
    var lobbyScreen = $('lobbyScreen');
    if (lobbyScreen) lobbyScreen.classList.toggle('shuffling', !!H.shuffling);
    if (document.body) document.body.classList.toggle('lobby-shuffling', !!H.shuffling);
    var eyebrow = $('lobbyEyebrow');
    if (eyebrow) eyebrow.textContent = H.shuffling ? '正在洗牌' : '扫码入座';

    var list = (r.players || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    var botCount = list.filter(function (p) { return !!p.isBot; }).length;
    $('lobbyPlayers').innerHTML = list.map(function (p) {
      return '<button type="button" class="lp-chip' + (p.isBot ? ' bot' : '') + '" data-kick-seat="' + p.seat + '" title="' + (p.isBot ? '点击移出人机' : '点击移出玩家') + '">' +
        '<b>' + p.seat + '</b>' + esc(p.name) + '<i>×</i></button>';
    }).join('');
    var addBtn = $('btnAddBot');
    if (addBtn) addBtn.disabled = n >= maxP;
    var fillBtn = $('btnFillBots');
    if (fillBtn) {
      var botTarget = Math.min(12, maxP);
      var fillAdd = Math.max(0, botTarget - n);
      fillBtn.classList.toggle('hidden', fillAdd <= 0);
      fillBtn.textContent = '补到 ' + botTarget + ' 人（+' + fillAdd + '）';
      fillBtn.disabled = fillAdd <= 0;
    }
    var clearBtn = $('btnClearBots');
    if (clearBtn) clearBtn.classList.toggle('hidden', botCount <= 0);
    var botHint = $('botHint');
    if (botHint) {
      botHint.classList.toggle('hidden', botCount <= 0);
      if (botCount > 0) botHint.textContent = botCount + ' 名人机仅用于上帝排练或补位，点击人机座位可移出';
    }

    var b = currentBoard();
    var boardLine = b.valid ? ('本局板子 · ' + n + ' 人：' + boardText(b.counts)) : (b.reason || '板子还没配好');
    if (b.valid && n >= 2) boardLine += (minimal ? ' · 精简模式（只发牌+提词）' : ' · 完整模式（自动记牌）');
    var lb = $('lobbyBoardText');
    if (lb) lb.textContent = boardLine;
    var boardBtn = $('lobbyBoardBtn');
    if (boardBtn) boardBtn.classList.toggle('bad', !b.valid && n >= 2);
    var reasons = [];
    if (H.shuffling) reasons.push('正在洗牌，完成后即可发牌');
    else if (n < 2) reasons.push('至少 2 人入座');
    else if (!b.valid) reasons.push(b.reason);
    $('btnStart').disabled = reasons.length > 0 || H.shuffling;
    $('btnStart').textContent = H.shuffling ? '洗牌中…' : '开始发牌';
    $('startHint').textContent = reasons.join('；') || (H.shuffleJustFinished && !H.shuffling ? '牌堆已洗好，点击「开始发牌」' : '');
    var again = $('btnShuffleAgain');
    if (again) again.disabled = !!H.shuffling;
  }

  function finishRosterHtml(r) {
    var list = (r.players || []).slice().sort(function (a, b) { return a.seat - b.seat; });
    return '<div class="finish-roster">' + list.map(function (p) {
      var role = p.role && WW.ROLES[p.role];
      return '<div class="finish-row' + (p.alive === false ? ' dead' : '') + '">' +
        '<span class="finish-seat">' + p.seat + ' 号</span>' +
        '<span class="finish-name">' + esc(p.name) + '</span>' +
        '<span class="finish-role">' + esc(role ? role.name : '未发牌') + '</span></div>';
    }).join('') + '</div>';
  }

  function renderPlay() {
    var r = H.room;
    var finished = r.status === 'finished';
    $('ambientBar').classList.toggle('hidden', finished);
    $('flowHint').classList.toggle('hidden', finished);
    if (finished) {
      H.narrating = false;
      H.narrToken++;
      H.lastStepKey = '__finished__';
      $('stageMeta').textContent = '结算';
      $('flowHint').classList.add('hidden');
      $('roleMeta').classList.add('hidden');
      $('roleMeta').textContent = '';
      $('cueText').textContent = r.winner === 'wolf' ? '狼人胜利' : '好人胜利';
      var winSub = $('cueSub');
      if (winSub) { winSub.textContent = ''; winSub.classList.add('hidden'); }
      $('cueActions').classList.add('hidden');
      $('btnPrev').classList.add('hidden');
      $('finishActions').classList.remove('hidden');
      $('actionPanel').innerHTML = finishRosterHtml(r);
      $('actionPanel').classList.remove('hidden');
      $('director').classList.add('has-panel');
      return;
    }
    $('finishActions').classList.add('hidden');
    $('cueActions').classList.remove('hidden');
    var minimal = isMinimal(r);
    var pos = currentPos();
    var g = pos.game;
    var st = pos.steps[pos.idx];
    var night = st.phase === 'night';
    var round = r.round || 1;
    $('stageMeta').textContent = (night ? '第 ' + round + ' 夜' : '第 ' + round + ' 天') + ' · ' + (pos.idx + 1) + ' / ' + pos.steps.length + (minimal ? ' · 精简模式' : '');
    $('flowHint').classList.toggle('hidden', minimal);
    $('flowHint').textContent = '流程设置';
    $('cueText').textContent = st.text;
    var subEl = $('cueSub');
    if (subEl) {
      subEl.textContent = st.sub || '';
      subEl.classList.toggle('hidden', !st.sub);
    }
    var seatsLine = minimal ? '' : roleSeatsText(st, g, flowPlayers());
    var metaEl = $('roleMeta');
    metaEl.textContent = minimal ? '精简模式 · 只发牌与提词，不记牌' : seatsLine;
    metaEl.classList.toggle('hidden', !minimal && !seatsLine);
    if (minimal) metaEl.classList.add('cue-role-minimal');
    else metaEl.classList.remove('cue-role-minimal');
    if (H.lastStepKey !== st.key) {
      H.lastStepKey = st.key;
      var inner = document.querySelector('.director-inner');
      if (inner) {
        inner.classList.remove('step-fade');
        void inner.offsetWidth;
        inner.classList.add('step-fade');
      }
    }
    var canPrev = !minimal && pos.idx > 0 && st.key !== 'day_break' && st.key !== 'dawn_report';
    $('btnPrev').classList.toggle('hidden', !canPrev);
    $('btnNext').disabled = !minimal && !WWFlow.stepResolved(g, st, flowPlayers());
    var hasPanel = minimal ? false : renderActionPanel(st, g, pos);
    if (minimal) $('actionPanel').innerHTML = '';
    $('director').classList.toggle('has-panel', hasPanel);
    $('actionPanel').classList.toggle('hidden', !hasPanel);
    updateNarrButton();
    renderAmbient();
    if (!minimal && H.gameFresh) scheduleFreshGameSync();
  }

  /* 当前步骤对应的角色座位号（标题下紧凑一行，免去反复翻全场身份） */
  function roleSeatsText(st, g, players) {
    if (!st || !st.role) return '';
    var alive = (players || []).filter(function (p) { return p.alive !== false; });
    var seats = [];
    var label = '';
    if (st.role === 'werewolf') {
      label = '狼队';
      seats = alive.filter(function (p) { return WWFlow.isWolfNow(g, p); }).map(function (p) { return p.seat; });
    } else {
      var names = { guard: '守卫', wolf_child: '狼孩子', seer: '预言家', witch: '女巫', knight: '骑士' };
      label = names[st.role] || '';
      seats = alive.filter(function (p) { return p.role === st.role; }).map(function (p) { return p.seat; });
    }
    seats.sort(function (a, b) { return a - b; });
    if (!seats.length) return '';
    return label + ' · ' + seats.join(' / ') + ' 号';
  }

  function alivePlayersSorted() {
    return (flowPlayers() || []).filter(function (p) { return p.alive !== false; })
      .slice().sort(function (a, b) { return a.seat - b.seat; });
  }
  function allPlayersSorted() {
    return (flowPlayers() || []).slice().sort(function (a, b) { return a.seat - b.seat; });
  }
  function witchSelfSeat() {
    var list = (flowPlayers() || []).filter(function (p) { return p.alive !== false && p.role === 'witch'; });
    return list.length ? list[0].seat : null;
  }
  function canWitchSave(g) {
    if (!g.potions.antidote || g.cur.wolfTarget == null) return false;
    if (!g.rules.witchSelfSave && witchSelfSeat() === g.cur.wolfTarget) return false;
    return true;
  }
  function markLocalDead(deaths) {
    if (!deaths || !deaths.length) return;
    var r = H.room; if (!r) return;
    (r.players || []).forEach(function (p) {
      if (deaths.indexOf(p.seat) >= 0) p.alive = false;
    });
  }
  function panelHead(title, right) {
    return '<div class="panel-head"><span>' + esc(title) + '</span>' +
      (right ? '<span class="panel-tpl">' + esc(right) + '</span>' : '') + '</div>';
  }
  /* 本夜已完成记录：固定在行动面板上方，可点击跳回前面未结算的步骤修正 */
  function nightSummaryHtml(g, st, pos) {
    if (!pos || st.phase !== 'night' || st.key === 'night_close') return '';
    var c = g.cur || {};
    var seen = {};
    var chips = [];
    for (var i = 0; i <= pos.idx && i < pos.steps.length; i++) {
      var s = pos.steps[i];
      if (s.phase !== 'night' || !s.action || seen[s.action]) continue;
      seen[s.action] = true;
      var text = '';
      var pending = false;
      if (s.action === 'guard') {
        if (c.guardDone) text = c.guardTarget != null ? '守 ' + c.guardTarget + ' 号' : '空守';
        else { text = '守卫 未记'; pending = true; }
      } else if (s.action === 'wolf') {
        if (c.wolfDone) text = c.wolfTarget != null ? '刀 ' + c.wolfTarget + ' 号' : '空刀';
        else { text = '狼队 未记'; pending = true; }
      } else if (s.action === 'wolf_child') {
        if (g.wolfChild && g.wolfChild.model != null) text = '榜样 ' + g.wolfChild.model + ' 号';
        else if (g.wolfChild && g.wolfChild.decidedRound > 0) text = '未选榜样';
        else { text = '狼孩子 未记'; pending = true; }
      } else if (s.action === 'seer') {
        if (c.seerDone) text = c.seerTarget != null ? ('验 ' + c.seerTarget + ' 号 ' + (c.seerResult === 'wolf' ? '狼' : '好')) : '不验';
        else { text = '预言家 未记'; pending = true; }
      } else if (s.action === 'witch') {
        if (c.witchDone) {
          if (c.witchSave && c.wolfTarget != null) text = '救 ' + c.wolfTarget + ' 号';
          else if (c.witchPoison != null) text = '毒 ' + c.witchPoison + ' 号';
          else text = '不用药';
        } else { text = '女巫 未记'; pending = true; }
      } else continue;
      var cur = i === pos.idx;
      var dis = cur || i > pos.idx || WWFlow.nightLocked(g);
      chips.push('<button type="button" class="night-chip' + (pending ? ' pending' : '') + (cur ? ' current' : '') +
        '" data-act="goto" data-step-idx="' + i + '"' + (dis ? ' disabled' : '') + '>' + esc(text) + '</button>');
    }
    return chips.length ? '<div class="night-summary">' + chips.join('') + '</div>' : '';
  }
  function miniBtn(act, label, active, disabled) {
    return '<button type="button" class="mini-btn' + (active ? ' active' : '') + '" data-act="' + act + '"' +
      (disabled ? ' disabled' : '') + '>' + esc(label) + '</button>';
  }
  function seatGridHtml(players, selectedSeat, disabledReasonFn) {
    if (!players.length) return '<p class="panel-hint">没有玩家</p>';
    return '<div class="seat-grid">' + players.map(function (p) {
      var dead = p.alive === false;
      var reason = dead ? '' : (disabledReasonFn ? disabledReasonFn(p) : '');
      var dis = dead || !!reason;
      var selected = selectedSeat === p.seat;
      return '<button type="button" class="seat-btn' + (selected ? ' active' : '') + (dead ? ' dead' : '') +
        '" data-act="seat" data-seat="' + p.seat + '" aria-pressed="' + (selected ? 'true' : 'false') + '"' +
        (dis ? ' disabled' : '') + '><b>' + p.seat + ' 号</b>' +
        '<span>' + esc(p.name) + (!dead && reason ? ' · ' + esc(reason) : '') + '</span>' +
        (dead ? '<em class="seat-tag">已出局</em>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function roleRecordHtml(role, g) {
    var c = g.cur;
    var text = '';
    if (role === 'guard') {
      text = c.guardDone ? (c.guardTarget != null ? '已守护 ' + c.guardTarget + ' 号' : '空守') : '尚未记录';
    } else if (role === 'werewolf') {
      text = c.wolfDone ? (c.wolfTarget != null ? '狼队刀口：' + c.wolfTarget + ' 号' : '本夜空刀') : '尚未记录';
      if (g.wolfChild && g.wolfChild.turned) text += ' · 狼孩子已入狼队';
    } else if (role === 'wolf_child') {
      if (g.wolfChild && g.wolfChild.model != null) text = '榜样：' + g.wolfChild.model + ' 号（首夜选定）';
      else if (g.wolfChild && g.wolfChild.decidedRound > 0) text = '首夜未选榜样';
      else text = '尚未记录';
    } else if (role === 'seer') {
      if (!c.seerDone) text = '尚未记录';
      else if (c.seerResult && c.seerTarget != null) text = '查验 ' + c.seerTarget + ' 号 → ' + (c.seerResult === 'wolf' ? '狼人' : '好人');
      else text = '本夜不验';
    } else if (role === 'witch') {
      if (!c.witchDone) text = '尚未记录';
      else if (c.witchSave && c.wolfTarget != null) text = '解药救 ' + c.wolfTarget + ' 号';
      else if (c.witchPoison != null) text = '毒药 ' + c.witchPoison + ' 号';
      else text = '本夜不用药';
      text += ' · 解药' + (g.potions.antidote ? '可用' : '已用') + ' · 毒药' + (g.potions.poison ? '可用' : '已用');
    } else if (role === 'knight') {
      text = g.day && g.day.round === g.round && g.day.knightDone ? '已处理骑士决斗' : '骑士尚未发动决斗';
    }
    return '<div class="record-line"><span class="record-k">记录</span><span>' + esc(text) + '</span></div>';
  }
  function dawnPanelHtml(g, st) {
    var d = g.dawn || {};
    if (!(d.resolved && d.round === g.round)) {
      return '<div class="dawn-title">尚未结算</div><div class="dawn-notes"><span>点下一步自动结算</span></div>';
    }
    var h = '<div class="dawn-title">' + esc(d.text) + '</div>';
    var notes = d.notes || [];
    h += '<div class="dawn-notes">' + (notes.length
      ? notes.map(function (n) { return '<span>' + esc(n) + '</span>'; }).join('')
      : '<span>本夜无额外事件</span>') + '</div>';
    h += '<div class="dawn-sub">解药 ' + (g.potions.antidote ? '可用' : '已用') +
      ' · 毒药 ' + (g.potions.poison ? '可用' : '已用') + '</div>';
    return h;
  }
  function knightPanelHtml(g) {
    var d = (g.day && g.day.round === g.round) ? g.day : null;
    if (d && d.knightDone) {
      if (d.knightTarget == null) return '';
      var res = d.knightResult === 'win'
        ? ('决斗 ' + d.knightTarget + ' 号 · 对方出局')
        : ('决斗 ' + d.knightTarget + ' 号 · 骑士出局');
      return '<div class="dawn-title">' + esc(res) + '</div>';
    }
    var alive = alivePlayersSorted();
    var knights = alive.filter(function (p) { return p.role === 'knight'; });
    if (!knights.length) return '';
    return '<div class="panel-status"><span>选决斗对象 · 失败则骑士出局</span></div>' +
      seatGridHtml(allPlayersSorted(), null, function (p) { return p.role === 'knight' ? '骑士' : ''; }) +
      '<div class="mini-actions">' + miniBtn('knight_skip', '不发动', false, false) + '</div>';
  }

  /* 渲染当前步骤的操作/记录面板；返回是否显示面板 */
  function renderActionPanel(st, g, pos) {
    var el = $('actionPanel');
    var locked = WWFlow.nightLocked(g);
    var c = g.cur;
    var h = '';
    var isClose = st.key.indexOf('close:') === 0;
    var summary = nightSummaryHtml(g, st, pos);
    var allSeats = allPlayersSorted();

    if (st.phase === 'night' && st.key !== 'night_close') {
      if (isClose) {
        h = summary;
      } else if (st.action === 'guard') {
        var lastSeat = (g.lastGuard && g.lastGuard.round === g.round - 1) ? g.lastGuard.seat : null;
        h = summary +
          seatGridHtml(allSeats, c.guardTarget, function (p) {
            if (locked) return '已结算';
            return lastSeat === p.seat ? '昨夜已守' : '';
          }) +
          '<div class="mini-actions">' + miniBtn('guard_skip', '空守', c.guardDone && c.guardTarget == null, locked) + '</div>';
      } else if (st.action === 'wolf') {
        h = summary +
          seatGridHtml(allSeats, c.wolfTarget, locked ? function () { return '已结算'; } : null) +
          '<div class="mini-actions">' + miniBtn('wolf_skip', '空刀', c.wolfDone && c.wolfTarget == null, locked) + '</div>';
      } else if (st.action === 'wolf_child') {
        var wc = g.wolfChild || {};
        if (wc.model != null || wc.decidedRound > 0) {
          h = summary;
        } else {
          h = summary +
            '<div class="panel-status"><span>榜样出局后入狼队</span></div>' +
            seatGridHtml(allSeats, null, function (p) {
              if (locked) return '已结算';
              return p.role === 'wolf_child' ? '狼孩子' : '';
            }) +
            '<div class="mini-actions">' + miniBtn('wc_skip', '不选榜样', locked, locked) + '</div>';
        }
      } else if (st.action === 'seer') {
        var resultHtml = '';
        if (c.seerDone && c.seerTarget != null && c.seerResult) {
          resultHtml = '<div class="seer-result">查验 <b>' + c.seerTarget + ' 号</b> → ' +
            '<span class="seer-' + c.seerResult + '">' + (c.seerResult === 'wolf' ? '狼人' : '好人') + '</span></div>';
        }
        h = summary + resultHtml +
          seatGridHtml(allSeats, c.seerTarget, locked ? function () { return '已结算'; } : null) +
          '<div class="mini-actions">' + miniBtn('seer_skip', '本夜不验', c.seerDone && c.seerTarget == null, locked) + '</div>';
      } else if (st.action === 'witch') {
        var wolfT = c.wolfTarget;
        var info = wolfT != null ? ('狼人袭击 ' + wolfT + ' 号') : '本夜空刀';
        if (wolfT != null && !g.rules.witchSelfSave && witchSelfSeat() === wolfT) info += ' · 不可自救';
        var saveDis = locked || !canWitchSave(g);
        var poisonDis = locked || !g.potions.poison;
        h = summary +
          '<div class="panel-status"><span>' + esc(info) + '</span>' +
          '<span>解药' + (g.potions.antidote ? '可用' : '已用') + ' · 毒药' + (g.potions.poison ? '可用' : '已用') + '</span></div>' +
          '<div class="mini-actions">' +
            miniBtn('witch_save', canWitchSave(g) ? ('解药救 ' + wolfT + ' 号') : '解药不可用', c.witchDone && c.witchSave, saveDis) +
            miniBtn('witch_poison_toggle', c.witchPoison != null ? ('毒药：' + c.witchPoison + ' 号') : '使用毒药', c.witchDone && !c.witchSave && c.witchPoison != null, poisonDis) +
            miniBtn('witch_skip', '不用药', c.witchDone && !c.witchSave && c.witchPoison == null, locked) +
          '</div>';
        if (H.uiPoison && !locked && g.potions.poison) {
          h += '<div class="panel-status"><span>选毒药目标</span></div>' +
            seatGridHtml(allSeats, c.witchPoison, null) +
            '<div class="mini-actions">' + miniBtn('witch_poison_toggle', '取消选毒', false, false) + '</div>';
        }
      }
    } else if (st.key === 'day_break' || st.key === 'dawn_report') {
      h = dawnPanelHtml(g, st);
    } else if (st.action === 'knight') {
      h = knightPanelHtml(g);
    } else {
      el.innerHTML = '';
      return false;
    }
    if (!h) { el.innerHTML = ''; return false; }
    el.innerHTML = h;
    return true;
  }

  function commitFlowChange(deaths) {
    renderAll();
    queueFlowSync(deaths);
  }

  function handlePanelAction(act, seat, stepIdx) {
    var pos = currentPos();
    var g = pos.game;
    var r = H.room;
    if (!r || r.status !== 'playing') return;
    var st = pos.steps[pos.idx];
    var c = g.cur;
    var stepAct = st.action;
    var locked = WWFlow.nightLocked(g) && st.phase === 'night';
    vibrate();

    if (act === 'goto') {
      if (stepIdx == null || stepIdx <= 0 || stepIdx >= pos.idx || stepIdx >= pos.steps.length) return;
      if (st.phase !== 'night' || WWFlow.nightLocked(g)) return;
      enterStep(pos.steps[stepIdx], r.round || 1);
      return;
    }

    if (stepAct === 'guard') {
      if (locked) return;
      if (act === 'seat') {
        if (c.guardDone && c.guardTarget === seat) { c.guardDone = false; c.guardTarget = null; }
        else { c.guardDone = true; c.guardTarget = seat; }
      }
      else if (act === 'guard_skip') { c.guardDone = true; c.guardTarget = null; }
      else return;
    } else if (stepAct === 'wolf') {
      if (locked) return;
      if (act === 'seat') {
        if (c.wolfDone && c.wolfTarget === seat) { c.wolfDone = false; c.wolfTarget = null; }
        else { c.wolfDone = true; c.wolfTarget = seat; }
      }
      else if (act === 'wolf_skip') { c.wolfDone = true; c.wolfTarget = null; }
      else return;
    } else if (stepAct === 'wolf_child') {
      if (locked) return;
      if (g.wolfChild.model != null || g.wolfChild.decidedRound > 0) return;
      if (act === 'seat') {
        var p = allPlayersSorted().filter(function (x) { return x.seat === seat; })[0];
        if (!p || p.alive === false || p.role === 'wolf_child') return;
        g.wolfChild.model = seat;
        g.wolfChild.decidedRound = g.round;
        c.wolfChildDone = true;
      } else if (act === 'wc_skip') {
        g.wolfChild.decidedRound = g.round;
        c.wolfChildDone = true;
      } else return;
    } else if (stepAct === 'seer') {
      if (locked) return;
      if (act === 'seat') {
        if (c.seerDone && c.seerTarget === seat) {
          c.seerDone = false; c.seerTarget = null; c.seerResult = null;
          g.checks = (g.checks || []).filter(function (x) { return x.round !== g.round; });
        } else {
          c.seerDone = true; c.seerTarget = seat;
          c.seerResult = WWFlow.seerResultFor(g, r.players, seat);
          g.checks = (g.checks || []).filter(function (x) { return x.round !== g.round; });
          g.checks.push({ round: g.round, seat: seat, result: c.seerResult });
        }
      } else if (act === 'seer_skip') {
        c.seerDone = true; c.seerTarget = null; c.seerResult = null;
        g.checks = (g.checks || []).filter(function (x) { return x.round !== g.round; });
      } else return;
    } else if (stepAct === 'witch') {
      if (locked) return;
      if (act === 'witch_save') {
        if (!canWitchSave(g)) return;
        c.witchDone = true; c.witchSave = true; c.witchPoison = null;
        H.uiPoison = false;
      } else if (act === 'witch_poison_toggle') {
        if (!g.potions.poison) return;
        H.uiPoison = !H.uiPoison;
        renderAll();
        return;
      } else if (act === 'seat') {
        if (!g.potions.poison) return;
        if (!c.witchSave && c.witchPoison === seat) {
          c.witchPoison = null; c.witchDone = false;
          H.uiPoison = true;
        } else {
          c.witchDone = true; c.witchSave = false; c.witchPoison = seat;
          H.uiPoison = false;
        }
      } else if (act === 'witch_skip') {
        c.witchDone = true; c.witchSave = false; c.witchPoison = null;
        H.uiPoison = false;
      } else return;
    } else if (stepAct === 'knight') {
      if (act === 'seat') {
        var duel = WWFlow.knightDuel(g, r.players, seat);
        if (!duel) return;
        markLocalDead(duel.deaths);
        commitFlowChange(duel.deaths);
        return;
      } else if (act === 'knight_skip') {
        if (!g.day || g.day.round !== g.round) g.day = { round: g.round, knightDone: false, knightTarget: null, knightResult: null, knightDeaths: [] };
        g.day.knightDone = true;
        WWFlow.completeStepIfNeeded(g, st);
      } else return;
    } else {
      return;
    }
    commitFlowChange();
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

  /* ---------------- 房间设置 / 板子配置 ---------------- */
  function openSettings() {
    var r = H.room; if (!r) return;
    var n = playerCount();
    var s = r.settings || {};
    var minimal = typeof s.minimal === 'boolean' ? s.minimal : (n < MINIMAL_THRESHOLD);
    H.draft = { hostName: r.hostName || '上帝', maxPlayers: r.maxPlayers || WW.MAX_PLAYERS, locked: !!r.locked, minimal: minimal };
    $('setHostName').value = H.draft.hostName;
    $('setMaxPlayers').value = H.draft.maxPlayers;
    $('setLocked').checked = H.draft.locked;
    $('setMinimal').checked = H.draft.minimal;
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
    var b = currentBoard();
    var n = playerCount();
    var el = $('setBoardSummary');
    if (el) {
      if (b.valid) el.textContent = n + ' 人 · ' + boardText(b.counts);
      else el.textContent = n < 2 ? '至少 2 人入座后自动匹配板子' : (b.reason || '板子还没配好');
    }
  }
  function saveSettings() {
    var d = H.draft; if (!d) return;
    var n = playerCount();
    var hostName = $('setHostName').value.trim() || '上帝';
    var maxPlayers = Math.floor(Number($('setMaxPlayers').value));
    var locked = $('setLocked').checked;
    var minimal = $('setMinimal').checked;
    var err = '';
    if (!isFinite(maxPlayers) || maxPlayers < WW.MIN_PLAYERS || maxPlayers > WW.MAX_PLAYERS) err = '房间人数上限需在 ' + WW.MIN_PLAYERS + '–' + WW.MAX_PLAYERS + ' 之间';
    else if (maxPlayers < n) err = '人数上限不能小于已入座人数（' + n + '）';
    if (err) { showSettingsError(err); return; }
    var settings = { hostName: hostName, maxPlayers: maxPlayers, locked: locked, minimal: minimal };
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

  function boardDraftTotal(d) {
    var total = 0;
    if (d && d.manual) WW.ROLE_ORDER.forEach(function (k) { total += Math.max(0, Math.floor(Number(d.manual[k]) || 0)); });
    return total;
  }
  function boardCampText(manual) {
    var wolf = 0, villager = 0, total = 0;
    WW.ROLE_ORDER.forEach(function (k) {
      var v = Math.max(0, Math.floor(Number(manual[k]) || 0));
      total += v;
      if (WW.ROLES[k].team === 'wolf') wolf += v;
      if (k === 'villager') villager += v;
    });
    return '狼 ' + wolf + ' · 神职/特殊 ' + (total - wolf - villager) + ' · 民 ' + villager;
  }
  function setBoardNotice(msg, bad) {
    H.boardNotice = msg ? { text: msg, bad: !!bad } : null;
  }
  function renderBoardWinRules(counts) {
    var el = $('boardWinRules');
    if (!el || !WW.winRuleText) return;
    var w = WW.winRuleText(counts || {});
    el.innerHTML = '<div class="win-rule-row"><b>好人获胜</b><span>' + esc(w.good) + '</span></div>' +
      '<div class="win-rule-row"><b>狼人获胜</b><span>' + esc(w.wolf) + '</span></div>';
  }
  function openBoardModal() {
    var r = H.room; if (!r) return;
    var n = playerCount();
    var s = r.settings || {};
    var isManual = !!(s.manual && typeof s.manual === 'object');
    var manual = {};
    var ac = WW.autoCounts(Math.max(2, n));
    WW.ROLE_ORDER.forEach(function (k) { manual[k] = ac[k] || 0; });
    if (isManual) {
      WW.ROLE_ORDER.forEach(function (k) { manual[k] = Math.max(0, Math.floor(Number(s.manual[k]) || 0)); });
    }
    H.boardDraft = { mode: isManual ? 'manual' : 'auto', manual: manual };
    H.boardShowZero = false;
    H.boardOpenInfo = {};
    setBoardNotice('');
    $('boardModal').classList.remove('hidden');
    renderBoardModal();
  }
  function closeBoard() {
    H.boardDraft = null; H.boardShowZero = false; H.boardOpenInfo = {}; setBoardNotice('');
    var modal = $('boardModal');
    if (modal) modal.classList.add('hidden');
  }
  function renderBoardModal() {
    var d = H.boardDraft; if (!d) return;
    var n = playerCount();
    var nn = Math.max(2, n);
    var manual = d.mode === 'manual';
    var segBtns = document.querySelectorAll('#boardModeSeg .seg-btn');
    for (var i = 0; i < segBtns.length; i++) segBtns[i].classList.toggle('active', segBtns[i].getAttribute('data-mode') === d.mode);

    $('autoBoardBox').classList.toggle('hidden', manual);
    $('manualBoardBox').classList.toggle('hidden', !manual);
    $('btnBoardEditManual').classList.toggle('hidden', manual);
    $('btnBoardResetAuto').classList.toggle('hidden', !manual);
    $('btnBoardToggleZero').classList.toggle('hidden', !manual);

    var total = manual ? boardDraftTotal(d) : nn;
    renderBoardWinRules(manual ? d.manual : WW.autoCounts(nn));
    var quotaEl = $('boardQuotaText');
    var subEl = $('boardQuotaSub');
    var bar = $('boardProgressBar');
    var fillBtn = $('btnFillVillager');
    var prog = document.querySelector('.board-progress');
    quotaEl.classList.remove('bad');
    if (prog) prog.classList.remove('over');

    if (!manual) {
      $('autoBoardBox').innerHTML = chipsHtml(WW.autoCounts(nn));
      fillBtn.classList.add('hidden');
      if (n < 2) {
        quotaEl.textContent = '自动板子';
        subEl.textContent = '至少 2 人入座';
        if (bar) bar.style.width = '0%';
        $('boardSummary').textContent = '至少 2 人入座后按人数自动匹配板子（当前预览 2 人：' + boardText(WW.autoCounts(2)) + '）';
        $('boardSummary').className = 'board-summary';
      } else {
        quotaEl.textContent = nn + ' / ' + nn + ' 人';
        subEl.textContent = '自动板子 · 已配齐';
        if (bar) bar.style.width = '100%';
        $('boardSummary').textContent = boardCampText(WW.autoCounts(nn)) + ' · 共 ' + nn + ' 张';
        $('boardSummary').className = 'board-summary ok';
      }
      $('boardInfo').classList.add('hidden');
      return;
    }

    var positive = WW.ROLE_ORDER.filter(function (k) { return (d.manual[k] || 0) > 0; });
    var zero = WW.ROLE_ORDER.filter(function (k) { return (d.manual[k] || 0) <= 0; });
    var visible = H.boardShowZero ? WW.ROLE_ORDER : positive;
    var html = '';
    if (!visible.length) {
      html = '<p class="board-empty">还没有选择角色，点击下方「添加其他角色」开始配置。</p>';
    } else {
      BOARD_GROUPS.forEach(function (g) {
        var roles = g.roles.filter(function (k) { return visible.indexOf(k) >= 0; });
        if (!roles.length) return;
        html += '<div class="board-group"><div class="board-group-head"><b>' + g.label + '</b><span>' + roles.length + ' 个角色</span></div><div class="role-grid">';
        roles.forEach(function (k) {
          var R = WW.ROLES[k];
          var v = d.manual[k] || 0;
          html += '<div class="role-card' + (v <= 0 ? ' zero' : '') + (H.boardOpenInfo[k] ? ' show-brief' : '') + '" data-role="' + k + '">' +
            '<div class="role-card-main"><div class="role-title"><div>' + R.name + '<small>' + R.en + '</small></div>' +
            '<button type="button" class="role-info-btn" data-role-info="' + k + '" aria-label="查看' + R.name + '说明">i</button></div>' +
            '<div class="stepper"><button type="button" data-step="-1" data-role="' + k + '" aria-label="减少"' + (v <= 0 ? ' disabled' : '') + '>−</button>' +
            '<span class="m-val">' + v + '</span>' +
            '<button type="button" data-step="1" data-role="' + k + '" aria-label="增加"' + (v >= WW.MAX_PLAYERS ? ' disabled' : '') + '>＋</button></div></div>' +
            '<p class="role-brief">' + R.brief + '</p></div>';
        });
        html += '</div></div>';
      });
    }
    $('manualBoardBox').innerHTML = html;
    var zeroBtn = $('btnBoardToggleZero');
    if (zero.length) {
      zeroBtn.classList.remove('hidden');
      zeroBtn.textContent = H.boardShowZero ? '收起未选角色' : '添加其他角色（' + zero.length + '）';
    } else {
      zeroBtn.classList.add('hidden');
    }

    if (n < 2) {
      quotaEl.textContent = '共 ' + total + ' 张';
      subEl.textContent = '至少 2 人入座后才能开局（当前 ' + n + ' 人）';
      if (bar) bar.style.width = '0%';
    } else {
      quotaEl.textContent = total + ' / ' + n + ' 人';
      subEl.textContent = total < n ? ('还差 ' + (n - total) + ' 张') : total > n ? ('多出 ' + (total - n) + ' 张') : '已配齐';
      quotaEl.classList.toggle('bad', total !== n);
      if (total > n && prog) prog.classList.add('over');
      if (bar) bar.style.width = Math.min(100, Math.round(total / n * 100)) + '%';
    }
    fillBtn.classList.toggle('hidden', !(n >= 2 && total < n));
    if (n >= 2 && total < n) fillBtn.textContent = '用平民补齐（+' + (n - total) + '）';

    var sumEl = $('boardSummary');
    if (n < 2) {
      sumEl.textContent = '至少 2 人入座后才能开局（当前 ' + n + ' 人）。当前配置：' + boardText(d.manual);
      sumEl.className = 'board-summary';
    } else if (total !== n) {
      sumEl.textContent = '角色总数 ' + total + ' ≠ 玩家数 ' + n;
      sumEl.className = 'board-summary bad';
    } else {
      var chk = WW.checkBoard(WW.manualToRoles(d.manual, n), n);
      if (!chk.ok) { sumEl.textContent = chk.reason; sumEl.className = 'board-summary bad'; }
      else { sumEl.textContent = boardCampText(d.manual) + ' · 共 ' + total + ' 张'; sumEl.className = 'board-summary ok'; }
    }

    var infoEl = $('boardInfo');
    if (H.boardNotice && H.boardNotice.text) {
      infoEl.textContent = H.boardNotice.text;
      infoEl.className = 'board-info' + (H.boardNotice.bad ? ' bad' : '');
    } else {
      infoEl.className = 'board-info hidden';
    }
  }
  function saveBoard() {
    var d = H.boardDraft; if (!d) return;
    var n = playerCount();
    if (d.mode === 'manual' && n >= 2) {
      var total = boardDraftTotal(d);
      if (total !== n) {
        setBoardNotice('手动板子的角色总数（' + total + '）必须等于当前玩家数（' + n + '）', true);
        renderBoardModal(); return;
      }
      var chk = WW.checkBoard(WW.manualToRoles(d.manual, n), n);
      if (!chk.ok) { setBoardNotice(chk.reason, true); renderBoardModal(); return; }
    }
    var payload;
    if (d.mode === 'manual') {
      payload = { auto: false, manual: {} };
      WW.ROLE_ORDER.forEach(function (k) { if ((d.manual[k] || 0) > 0) payload.manual[k] = d.manual[k]; });
    } else {
      payload = { auto: true, manual: null };
    }
    WWApi.action(H.roomId, H.godToken, 'updateSettings', { settings: payload }).then(function (j) {
      if (j && j.ok) {
        if (j.room) H.room = j.room;
        if (typeof j.version === 'number') H.version = j.version;
        closeBoard(); renderAll(); toast('板子已保存');
      } else {
        setBoardNotice('保存失败：' + errText(j), true);
        renderBoardModal();
      }
    });
  }

  /* ---------------- 动作 ---------------- */
  function onPlayerCheer(c) {
    if (!c || !H.room || H.room.status !== 'lobby') return;
    var who = (c.seat || '?') + ' 号 ' + (c.name || '玩家');
    toast(who + ' 帮上帝洗了一把牌', 2400);
    if (!H.shuffling && !H.modalOpen && !H.boardDraft) startLobbyShuffle();
  }
  function applyRoom(j) {
    if (j && j.room) {
      H.room = j.room;
      var c = j.room.shuffleCheer;
      var cid = c ? (Number(c.id) || 0) : 0;
      if (cid > H.seenCheerId) {
        H.seenCheerId = cid;
        setTimeout(function () { onPlayerCheer(c); }, 0);
      }
    }
    if (j && typeof j.version === 'number') H.version = j.version;
    maybeAutoMinimal();
  }
  /* 人数跨过 8 人阈值时自动切精简：< 8 精简，>= 8 完整记牌；同区间内不覆盖手动开关 */
  function maybeAutoMinimal() {
    var r = H.room; if (!r) return;
    var n = playerCount();
    if (H.lastCount == null) { H.lastCount = n; return; }
    if (H.lastCount === n) return;
    var prev = H.lastCount;
    H.lastCount = n;
    if ((prev < MINIMAL_THRESHOLD) === (n < MINIMAL_THRESHOLD)) return;
    var want = n < MINIMAL_THRESHOLD;
    var cur = (r.settings && typeof r.settings.minimal === 'boolean') ? r.settings.minimal : (prev < MINIMAL_THRESHOLD);
    if (cur === want) return;
    r.settings = r.settings || {};
    r.settings.minimal = want;
    if (H.minimalSyncing) { H.minimalPending = want; return; }
    syncMinimalToServer(want);
  }
  function syncMinimalToServer(want) {
    if (!H.roomId || !H.godToken) return;
    var roomId = H.roomId, token = H.godToken;
    H.minimalSyncing = true;
    WWApi.action(roomId, token, 'updateSettings', { settings: { minimal: want } }).then(function (j) {
      H.minimalSyncing = false;
      if (roomId === H.roomId) {
        if (j && j.ok) {
          applyRoom(j);
          renderAll();
        }
        var p = H.minimalPending; H.minimalPending = null;
        if (p != null && p !== want) syncMinimalToServer(p);
      }
    }, function () {
      H.minimalSyncing = false;
    });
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
    if (H.shuffling) { toast('正在洗牌，稍候再发牌'); return; }
    var n = playerCount(); var b = currentBoard();
    if (!b.valid || !b.roles) { toast(b.reason || '板子还没配好'); return; }
    var chk = WW.checkBoard(b.roles, n);
    if (!chk.ok) { toast(chk.reason); return; }
    cancelStepSync();
    WWAudio.unlock();
    action('start', { roles: chk.roles }).then(function (j) {
      if (j && j.ok) {
        H.shuffleJustFinished = false;
        if (isMinimal(H.room)) H.gameFresh = false;
        stopNarration();
        WWAudio.ambientStart('night_ambience', NIGHT_VOL);
        renderAmbient();
        WWAudio.seq([{ sfx: 'deal', vol: 0.85 }, { wait: 500 }, { narr: 'game_start' }]).then(function () {
          if (H.autoNarrate && H.room && H.room.status === 'playing') {
            var pos = currentPos();
            startStepNarration(pos.steps[pos.idx]);
          }
        });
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
    if (H.flowAbort) { try { H.flowAbort.abort(); } catch (e) {} H.flowAbort = null; }
    H.flowSending = false;
  }

  /* 把当前提词同步给服务端；失败不打断现场，保留本地提词并退避重试 */
  function flushStepSync(my) {
    if (H.flowSending) return;
    if (!H.room || H.room.status !== 'playing') { H.pending = 0; return; }
    var payload = H.syncPayload;
    if (!payload || H.pending !== my) return;
    H.flowSending = true;
    H.flowAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
    WWApi.action(H.roomId, H.godToken, 'flow', payload, H.flowAbort ? { signal: H.flowAbort.signal } : null).then(function (j) {
      H.flowSending = false;
      H.flowAbort = null;
      // 在途期间本地又有更新：丢弃旧响应，立刻把最新状态发出去
      if (H.pending !== my) {
        if (H.room && H.room.status === 'playing') flushStepSync(H.pending);
        return;
      }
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

  /* 切到某一句提词：本地立即更新（不等网络），后台整步同步给服务端（玩家手机字幕跟着变） */
  function enterStep(step, round) {
    var r = H.room; if (!r) return;
    var minimal = isMinimal(r);
    var g = null;
    var deaths = null;
    stopNarration();
    if (!minimal) {
      g = ensureGame();
      // 进入「天亮了」时自动结算本夜；结算幂等，重复进入不会重复扣药/标记出局
      if (step.key === 'day_break') {
        var out = WWFlow.resolveDawn(g, r.players, round);
        if (out.newlyResolved) {
          deaths = out.deaths;
          markLocalDead(deaths);
        }
      }
    }
    WWAudio.unlock();
    r.phase = step.phase;
    r.line = step.text;
    r.round = round;
    H.uiPoison = false;
    H.lastStepKey = '';
    if (step.key === 'night_close') WWAudio.ambientStart('night_ambience', NIGHT_VOL);
    else if (step.key === 'day_break') WWAudio.ambientStart('day_ambient', DAY_VOL);
    renderAll();
    queueFlowSync(deaths);
    autoNarrateStep(step);
  }

  function goStep(dir) {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var pos = currentPos();
    var g = pos.game;
    var round = r.round || 1;
    var cur = pos.steps[pos.idx];
    if (isMinimal(r)) {
      vibrate();
      if (dir > 0) {
        if (pos.idx + 1 < pos.steps.length) enterStep(pos.steps[pos.idx + 1], round);
        else enterStep(pos.steps[0], round + 1);
      } else if (dir < 0 && pos.idx > 0) {
        enterStep(pos.steps[pos.idx - 1], round);
      }
      return;
    }
    if (dir > 0) {
      if (!WWFlow.stepResolved(g, cur, flowPlayers())) {
        toast('请先选择目标，或点击空过');
        return;
      }
      vibrate();
      WWFlow.completeStepIfNeeded(g, cur);
      if (pos.idx + 1 < pos.steps.length) enterStep(pos.steps[pos.idx + 1], round);
      else {
        WWFlow.resetNight(g, round + 1);
        enterStep(pos.steps[0], round + 1);
      }
    } else if (dir < 0 && pos.idx > 0) {
      if (cur && (cur.key === 'day_break' || cur.key === 'dawn_report')) {
        toast('天亮已结算，不能回到已结算的夜间步骤');
        return;
      }
      vibrate();
      enterStep(pos.steps[pos.idx - 1], round);
    }
  }

  function stepNarrationItems(st, g) {
    if (!st) return [];
    if (st.key === 'day_break') {
      var items = [{ narr: 'day_break' }];
      if (isMinimal()) return items;
      var d = g && g.dawn && g.dawn.resolved && g.dawn.round === g.round ? g.dawn : null;
      if (d) {
        items.push({ wait: 320 });
        if (!d.deaths || !d.deaths.length) {
          items.push({ narr: 'peaceful_night' });
        } else {
          items.push({ narr: 'night_dead_prefix' });
          d.deaths.forEach(function (s) {
            if (s >= 1 && s <= 12) items.push({ narr: 'num_' + s });
          });
        }
      }
      return items;
    }
    if (!st.narr) return [];
    var items = [{ narr: st.narr }];
    if (st.actionNarr) {
      items.push({ wait: 220 });
      items.push({ narr: st.actionNarr });
    }
    return items;
  }
  function updateNarrButton() {
    var btn = $('btnNarr');
    if (!btn) return;
    btn.textContent = H.narrating ? '停止播报' : '播报';
    btn.classList.toggle('active', !!H.narrating);
  }
  function stopNarration() {
    H.narrToken++;
    if (H.narrating) {
      WWAudio.stopSeq();
      H.narrating = false;
      updateNarrButton();
    }
  }
  function startStepNarration(st) {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var g = isMinimal(r) ? applySavedFlow(WWFlow.initial(flowCounts()), r) : ensureGame();
    var items = stepNarrationItems(st, g);
    if (!items.length) return;
    WWAudio.unlock();
    if (!WWAudio.currentAmbient()) {
      if (st.phase === 'night') WWAudio.ambientStart('night_ambience', NIGHT_VOL);
      else WWAudio.ambientStart('day_ambient', DAY_VOL);
      renderAmbient();
    }
    var my = ++H.narrToken;
    H.narrating = true;
    updateNarrButton();
    var guard = function () {
      if (my === H.narrToken && H.narrating) { H.narrating = false; updateNarrButton(); }
    };
    WWAudio.seq(items).then(guard, guard);
  }
  function narrateCurrent() {
    var r = H.room; if (!r || r.status !== 'playing') return;
    if (H.narrating) { stopNarration(); return; }
    var pos = currentPos();
    var st = pos.steps[pos.idx];
    startStepNarration(st);
  }
  function autoNarrateStep(st) {
    if (!H.autoNarrate) return;
    startStepNarration(st);
  }

  /* 用同一套板子重新洗牌发牌：重新发牌（同局）与下一局（连玩）共用 */
  function dealAgain(roles, toastText) {
    cancelStepSync();
    stopNarration();
    WWAudio.unlock(); WWAudio.stopSeq(); WWAudio.ambientStop();
    action('start', { roles: roles.slice() }).then(function (j) {
      if (j && j.ok) {
        if (isMinimal(H.room)) H.gameFresh = false;
        WWAudio.ambientStart('night_ambience', NIGHT_VOL);
        renderAmbient();
        WWAudio.seq([{ sfx: 'deal', vol: 0.85 }, { wait: 500 }, { narr: 'game_start' }]).then(function () {
          if (H.autoNarrate && H.room && H.room.status === 'playing') {
            var pos = currentPos();
            startStepNarration(pos.steps[pos.idx]);
          }
        });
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
    /* 精简模式主打“只发牌+快速下一把”，不再二次确认；完整模式保留防误触确认 */
    if (!isMinimal(H.room) && !window.confirm('开始下一局？')) return;
    dealAgain(roles, '下一局已开始');
  }

  /* ---------------- 大厅洗牌动画（与安卓端同一套 5 段编舞） ---------------- */
  var SHUFFLE_MS = 2800;
  function shuffleClamp01(v) { return v < 0 ? 0 : (v > 1 ? 1 : v); }
  function shuffleLerp(a, b, t) { return a + (b - a) * t; }
  function shuffleEaseInOut(t) { t = shuffleClamp01(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function shuffleEaseOut(t) { t = shuffleClamp01(t); return 1 - Math.pow(1 - t, 3); }

  function shuffleFanPose(i, w, h, cw, sx, sy, tilt, mirrored) {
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

  function shuffleRingAngle(i, u) { return -Math.PI / 2 + i * Math.PI * 0.2 + u * Math.PI * 2 * 1.35; }

  function shuffleRingPose(i, u, w, h) {
    var angle = shuffleRingAngle(i, u);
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

  function shufflePoseAt(i, p, w, h, cw, ch) {
    var side = i < 5 ? -1 : 1;
    var lane = (i % 5) - 2;

    if (p < 0.11) {
      var a = shuffleEaseOut(p / 0.11);
      return shuffleFanPose(i, w, h, cw, 1 + 0.12 * a, 1 + 0.07 * a, 1 + 0.35 * a, false);
    }

    if (p < 0.455) {
      var step = i < 5 ? i * 2 : (i - 5) * 2 + 1;
      var b0 = 0.11 + step * 0.011;
      var q = shuffleClamp01((p - b0) / 0.245);
      var from = shuffleFanPose(i, w, h, cw, 1.12, 1.07, 1.35, false);
      var to = shuffleFanPose(i, w, h, cw, 1.07, 1.04, 1.20, true);
      if (q <= 0) return from;
      var qe = shuffleEaseInOut(q);
      var arc = Math.sin(Math.PI * q);
      return {
        x: shuffleLerp(from.x, to.x, qe),
        y: shuffleLerp(from.y, to.y, qe) - side * arc * h * 0.095 + arc * lane * h * 0.006,
        rotZ: shuffleLerp(from.rotZ, to.rotZ, qe) + side * arc * 0.55,
        rotY: side * q * Math.PI * 2,
        rotX: arc * 0.18,
        scale: 1 + 0.10 * arc,
        depth: arc * 1.2 + i * 0.01,
        glow: arc
      };
    }

    if (p < 0.78) {
      var u = shuffleClamp01((p - 0.455) / 0.325);
      var target = shuffleFanPose(i, w, h, cw, 1.07, 1.04, 1.20, true);
      var ring = shuffleRingPose(i, u, w, h);
      var blend = shuffleEaseInOut(shuffleClamp01(u / 0.22));
      return {
        x: shuffleLerp(target.x, ring.x, blend),
        y: shuffleLerp(target.y, ring.y, blend),
        rotZ: shuffleLerp(target.rotZ, ring.rotZ, blend),
        rotY: shuffleLerp(side * Math.PI * 2, ring.rotY, blend),
        rotX: ring.rotX * blend,
        scale: shuffleLerp(1, ring.scale, blend),
        depth: shuffleLerp(i * 0.01, ring.depth, blend),
        glow: ring.glow * blend
      };
    }

    if (p < 0.945) {
      var d = shuffleClamp01((p - 0.78) / 0.165);
      var de = shuffleEaseInOut(d);
      var ringEnd = shuffleRingPose(i, 1, w, h);
      var deckX = (i - 4.5) * cw * 0.012;
      var deckY = (i - 4.5) * ch * 0.006;
      var deckRot = (i - 4.5) * 0.022;
      var twoPi = Math.PI * 2;
      var startRot = ringEnd.rotZ - Math.round((ringEnd.rotZ - deckRot) / twoPi) * twoPi;
      var arcD = Math.sin(Math.PI * d);
      return {
        x: shuffleLerp(ringEnd.x, deckX, de),
        y: shuffleLerp(ringEnd.y, deckY, de) + arcD * Math.sin(shuffleRingAngle(i, 1)) * h * 0.02,
        rotZ: shuffleLerp(startRot, deckRot, de),
        rotY: ringEnd.rotY * (1 - de),
        rotX: ringEnd.rotX * (1 - de),
        scale: shuffleLerp(ringEnd.scale, 1.02, de) + 0.06 * arcD,
        depth: shuffleLerp(ringEnd.depth, i * 0.02, de),
        glow: (1 - de) * ringEnd.glow + arcD * 0.8
      };
    }

    var settle = shuffleEaseOut((p - 0.945) / 0.055);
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

  function drawShuffleFrame(p) {
    var st = H.shuffleAnim;
    if (!st) return;
    var stage = st.stage, cards = st.cards;
    var w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h || !cards.length) return;
    var cw = Math.max(100, Math.min(w * 0.48, h * 0.30, 230));
    var ch = cw / 0.6604;
    stage.style.setProperty('--cw', cw + 'px');
    stage.style.setProperty('--sw', w + 'px');
    stage.style.setProperty('--sh', h + 'px');
    var poses = [];
    for (var i = 0; i < cards.length; i++) poses.push(shufflePoseAt(i, p, w, h, cw, ch));
    var order = poses.map(function (_, idx) { return idx; }).sort(function (a, b) { return poses[a].depth - poses[b].depth; });
    for (var r = 0; r < order.length; r++) {
      var idx = order[r], ps = poses[idx], el = cards[idx];
      el.style.opacity = '1';
      el.style.zIndex = String(2 + r);
      el.style.transform = 'perspective(1200px) translate3d(' + ps.x.toFixed(2) + 'px,' + ps.y.toFixed(2) + 'px,0) rotate(' +
        ps.rotZ.toFixed(4) + 'rad) rotateY(' + ps.rotY.toFixed(4) + 'rad) rotateX(' + ps.rotX.toFixed(4) +
        'rad) scale(' + ps.scale.toFixed(4) + ')';
    }

    var canvas = stage.querySelector('.shuffle-aura');
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var pw = Math.round(w * dpr), ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
    var ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var enter = shuffleEaseOut((p - 0.06) / 0.20);
    var exit = 1 - Math.pow(shuffleClamp01((p - 0.94) / 0.06), 3);
    var aura = enter * exit;
    if (aura <= 0.001) return;
    var pulse = 0.5 + 0.5 * Math.sin(p * Math.PI * 4 - Math.PI / 2);
    var ct = shuffleClamp01((p - 0.78) / 0.22);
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

    ctx.save();
    ctx.translate(cx, cy);
    ctx.save();
    ctx.rotate(p * Math.PI * 2 * 0.9);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.16 * aura).toFixed(3) + ')';
    ctx.lineWidth = 1.1;
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.33, h * 0.30, 0, 0.1, 0.1 + Math.PI * 1.15); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.33, h * 0.30, 0, Math.PI + 0.1, Math.PI + 0.1 + Math.PI * 0.55); ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate(-p * Math.PI * 2 * 1.3);
    ctx.strokeStyle = 'rgba(255,255,255,' + (0.10 * aura).toFixed(3) + ')';
    ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.26, h * 0.37, 0, 0.6, 0.6 + Math.PI * 0.8); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, w * 0.26, h * 0.37, 0, Math.PI + 0.6, Math.PI + 0.6 + Math.PI * 0.5); ctx.stroke();
    ctx.restore();
    for (var k = 0; k < 10; k++) {
      var sa = p * Math.PI * 2 * 1.4 + k * Math.PI * 2 / 10;
      var tw = 0.5 + 0.5 * Math.sin(p * Math.PI * 8 + k * 1.7);
      ctx.fillStyle = 'rgba(255,255,255,' + ((0.10 + 0.22 * tw) * aura).toFixed(3) + ')';
      ctx.beginPath();
      ctx.arc(Math.cos(sa) * w * 0.36, Math.sin(sa) * h * 0.33, 1.2 + 1.6 * tw, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function stopShuffleAnim(reset) {
    if (!H.shuffleAnim) return;
    if (H.shuffleAnim.raf) cancelAnimationFrame(H.shuffleAnim.raf);
    if (reset) {
      for (var i = 0; i < H.shuffleAnim.cards.length; i++) {
        H.shuffleAnim.cards[i].style.transform = '';
        H.shuffleAnim.cards[i].style.opacity = '';
        H.shuffleAnim.cards[i].style.zIndex = '';
      }
      var canvas = H.shuffleAnim.stage.querySelector('.shuffle-aura');
      var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    H.shuffleAnim = null;
  }

  function startShuffleAnim() {
    stopShuffleAnim(true);
    var stage = document.querySelector('.shuffle-stage');
    if (!stage) return;
    var cards = Array.prototype.slice.call(stage.querySelectorAll('.scard'));
    if (!cards.length) return;
    H.shuffleAnim = { stage: stage, cards: cards, start: performance.now(), raf: 0 };
    drawShuffleFrame(0);
    var tick = function (now) {
      if (!H.shuffleAnim || !H.shuffling) return;
      var p = shuffleClamp01((now - H.shuffleAnim.start) / SHUFFLE_MS);
      drawShuffleFrame(p);
      if (p < 1) H.shuffleAnim.raf = requestAnimationFrame(tick);
    };
    H.shuffleAnim.raf = requestAnimationFrame(tick);
  }

  function stopLobbyShuffle() {
    if (H.shuffleTimer) { clearTimeout(H.shuffleTimer); H.shuffleTimer = null; }
    stopShuffleAnim(true);
    H.shuffling = false;
    H.shuffleJustFinished = false;
  }
  function startLobbyShuffle() {
    if (!H.room || H.room.status !== 'lobby') return;
    if (H.shuffleTimer) clearTimeout(H.shuffleTimer);
    H.shuffling = true;
    H.shuffleJustFinished = false;
    renderAll();
    startShuffleAnim();
    H.shuffleTimer = setTimeout(function () {
      H.shuffleTimer = null;
      stopShuffleAnim(true);
      H.shuffling = false;
      if (H.room && H.room.status === 'lobby') {
        H.shuffleJustFinished = true;
        renderAll();
      }
    }, SHUFFLE_MS);
  }

  function doReset() {
    if (!window.confirm('回到大厅？本局身份和进度会作废。')) return;
    cancelStepSync();
    stopNarration();
    WWAudio.stopSeq(); WWAudio.ambientStop();
    action('reset').then(function (j) {
      if (j && j.ok) {
        renderAll();
        startLobbyShuffle();
      }
    });
  }

  /* 新开房间：可自定义 4 位房间号（留空随机吉祥号），创建成功后再重置旧房间，避免占号失败把旧局清掉 */
  function closeReopenModal() {
    $('reopenModal').classList.add('hidden');
  }
  function doReopen() {
    if (!H.room || H.reopening) return;
    closeSettings();
    $('moreModal').classList.add('hidden');
    $('reopenRoomInput').value = '';
    $('reopenError').classList.add('hidden');
    var b = $('reopenConfirm'); b.disabled = false; b.textContent = '新开房间';
    $('reopenModal').classList.remove('hidden');
    setTimeout(function () { try { $('reopenRoomInput').focus(); } catch (e) {} }, 60);
  }
  function submitReopen() {
    if (!H.room || H.reopening) return;
    var code = $('reopenRoomInput').value.trim();
    var errEl = $('reopenError');
    errEl.classList.add('hidden');
    if (code && !/^[1-9][0-9]{3}$/.test(code)) {
      errEl.textContent = '房间号需为 4 位数字（首位不能为 0）';
      errEl.classList.remove('hidden');
      return;
    }
    if (code && code === H.roomId) {
      errEl.textContent = '新房间号不能和当前房间号相同；想沿用房间号请用「回到大厅」';
      errEl.classList.remove('hidden');
      return;
    }
    var btn = $('reopenConfirm'); if (btn.disabled) return;
    var oldRoomId = H.roomId, oldToken = H.godToken;
    var oldRoom = H.room;
    var oldSettings = (oldRoom && oldRoom.settings) || {};
    var inherit = {
      auto: !oldSettings.manual,
      manual: oldSettings.manual && typeof oldSettings.manual === 'object' ? Object.assign({}, oldSettings.manual) : null,
    };
    var oldFlow = (oldRoom && oldRoom.game && currentFlowRules(oldRoom.game)) || oldSettings.flow || null;
    if (oldFlow) inherit.flow = oldFlow;
    var name = (oldRoom && oldRoom.hostName) || $('hostNameInput').value.trim() || '上帝';
    H.reopening = true;
    btn.disabled = true; btn.textContent = '正在重开…';
    stopPolling();
    cancelStepSync();
    stopNarration();
    WWAudio.stopSeq(); WWAudio.ambientStop();
    closeFlowModal(); closeSeats(); closeProgress();
    var fail = function (j) {
      H.reopening = false;
      btn.disabled = false; btn.textContent = '新开房间';
      if (!H.room) { closeReopenModal(); toast('重开失败：' + errText(j || { error: 'network' }), 3600); return; }
      errEl.textContent = '重开失败：' + errText(j || { error: 'network' });
      errEl.classList.remove('hidden');
      startPolling();
    };
    WWApi.create(name, code).then(function (j) {
      if (j && j.ok && j.roomId && j.godToken) {
        var newId = j.roomId, newTok = j.godToken, newRoom = j.room;
        var newVer = typeof j.version === 'number' ? j.version : null;
        var finishReopen = function () {
          H.reopening = false;
          closeReopenModal();
          WWAudio.unlock();
          H.roomId = newId; H.godToken = newTok; H.room = newRoom;
          H.version = newVer;
          H.seenCheerId = newRoom && newRoom.shuffleCheer ? (Number(newRoom.shuffleCheer.id) || 0) : 0;
          H.failCount = 0; H.uiPoison = false; H.gameFresh = false; H.polling = false;
          H.qrCollapsed = false; H.qrTouched = false;
          H.lastCount = newRoom && newRoom.players ? newRoom.players.length : 0;
          H.minimalSyncing = false; H.minimalPending = null;
          stopLobbyShuffle();
          WWApi.action(oldRoomId, oldToken, 'redirect', { roomId: newId });
          saveHostSession();
          enterMain();
          toast('已重开房间，玩家端会自动进入新房间', 3200);
        };
        if (newRoom) {
          WWApi.action(newId, newTok, 'updateSettings', { settings: inherit }).then(function (u) {
            if (u && u.ok && u.room) newRoom = u.room;
            if (u && typeof u.version === 'number') newVer = u.version;
            finishReopen();
          }, function () { finishReopen(); });
        } else {
          finishReopen();
        }
      } else {
        fail(j);
      }
    }, function () { fail(null); });
  }

  function doFinish(winner) {
    if (!window.confirm('判定' + (winner === 'wolf' ? '狼人' : '好人') + '胜利？')) return;
    cancelStepSync();
    stopNarration();
    WWAudio.unlock();
    action('finish', { winner: winner }).then(function (j) {
      if (j && j.ok) playWin(winner);
    });
  }

  /* ---------------- 二维码 / 链接 ---------------- */
  function siteBase() {
    var loc = window.location;
    if (loc.protocol === 'file:' || /^localhost$|^127\./.test(loc.hostname)) {
      return (window.WW_CONFIG && WW_CONFIG.SITE_BASE) || (loc.origin + '/Games/werewolf/');
    }
    // 上帝台位于 /Games/werewolf/host（或 /host/），兼容带不带尾斜杠；向上取到游戏根目录。
    // 这样在 jingw-ui.github.io 与自定义域名下生成的玩家链接都会保持同一域名。
    var path = loc.pathname.replace(/\/+$/, '');
    if (/\/(host|players)(\.html)?$/i.test(path)) return loc.origin + path.replace(/\/(host|players)(\.html)?$/i, '/');
    return loc.origin + '/Games/werewolf/';
  }
  function playerUrl() { return siteBase() + 'players/?room=' + H.roomId; }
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
  function copyText(text, okMsg) {
    function fallback() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
        toast(okMsg);
      } catch (e) { toast('复制失败：' + text, 6000); }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(okMsg); }, fallback);
    } else fallback();
  }
  function copyLink() { copyText(playerUrl(), '邀请链接已复制'); }
  function copyCode() { copyText(H.roomId, '房间号已复制'); }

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
    var pollRoomId = H.roomId;
    // 连续失败后恢复时拉一次全量状态（不带版本号）
    var useVersion = H.failCount > 0 ? undefined : H.version;
    WWApi.state(H.roomId, H.godToken, useVersion).then(function (j) {
      if (pollRoomId !== H.roomId) return; // 已切到新房间，丢弃旧房间的延迟响应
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
    if (document.body) document.body.classList.remove('lobby-mode');
    $('createScreen').classList.remove('hidden');
    $('lobbyScreen').classList.add('hidden');
    $('playScreen').classList.add('hidden');
    $('btnSettingsTop').classList.add('hidden');
    $('btnMore').classList.add('hidden');
    $('btnQuickNext').classList.add('hidden');
    $('netBadge').classList.add('hidden');
    $('topRoomCode').classList.add('hidden');
  }
  function resetToCreate() {
    stopPolling();
    cancelStepSync();
    stopLobbyShuffle();
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    H.roomId = ''; H.godToken = ''; H.room = null; H.version = null; H.qrCollapsed = false;
    H.seenCheerId = 0;
    H.failCount = 0; H.uiPoison = false; H.gameFresh = false;
    H.lastCount = null; H.minimalSyncing = false; H.minimalPending = null;
    WWAudio.stopSeq(); WWAudio.ambientStop();
    closeSettings();
    closeBoard();
    closeFlowModal();
    closeReopenModal();
    $('moreModal').classList.add('hidden');
    $('seatsModal').classList.add('hidden');
    $('roomCodeInput').value = '';
    $('createError').classList.add('hidden');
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
    var code = ($('roomCodeInput').value || '').trim();
    var errEl = $('createError');
    errEl.classList.add('hidden');
    if (code && !/^[1-9][0-9]{3}$/.test(code)) {
      errEl.textContent = '房间号需为 4 位数字（首位不能为 0）';
      errEl.classList.remove('hidden');
      return;
    }
    btn.disabled = true; btn.textContent = '创建中…';
    WWApi.create(name, code).then(function (j) {
      btn.disabled = false; btn.textContent = '创建房间';
      if (j && j.ok && j.roomId && j.godToken) {
        WWAudio.unlock();
        H.roomId = j.roomId; H.godToken = j.godToken; H.room = j.room;
        H.version = typeof j.version === 'number' ? j.version : null;
        H.seenCheerId = j.room && j.room.shuffleCheer ? (Number(j.room.shuffleCheer.id) || 0) : 0;
        H.lastCount = H.room && H.room.players ? H.room.players.length : 0;
        H.minimalSyncing = false; H.minimalPending = null;
        stopLobbyShuffle();
        saveHostSession();
        enterMain();
      } else {
        var e = $('createError');
        e.textContent = '创建失败：' + errText(j || { error: 'network' });
        e.classList.remove('hidden');
      }
    });
  }

  /* ---------------- 流程总览 / 历史节点 ---------------- */
  function overviewJumpAllowed(pos, idx) {
    if (idx < 0 || idx >= pos.steps.length || idx >= pos.idx) return false;
    var cur = pos.steps[pos.idx];
    var target = pos.steps[idx];
    if (cur.key === 'day_break' || cur.key === 'dawn_report') return false;
    if (WWFlow.nightLocked(pos.game) && (target.phase === 'night' || target.key === 'day_break' || target.key === 'dawn_report')) return false;
    return true;
  }
  function jumpFromOverview(idx) {
    var r = H.room; if (!r || r.status !== 'playing') return;
    var pos = currentPos();
    if (!overviewJumpAllowed(pos, idx)) return;
    closeProgress();
    vibrate();
    enterStep(pos.steps[idx], r.round || 1);
  }
  function historyHtml(g, players) {
    var nodes = WWFlow.historyNodes(g, players);
    if (!nodes.length) return '<p class="ov-empty">本局还没有历史节点</p>';
    var byRound = {};
    nodes.forEach(function (n) { (byRound[n.round] = byRound[n.round] || []).push(n); });
    var rounds = Object.keys(byRound).map(Number).sort(function (a, b) { return b - a; });
    return rounds.map(function (r) {
      var live = r === (g.round || 1) && !(g.dawn && g.dawn.resolved && g.dawn.round === r);
      var rows = byRound[r].map(function (n) {
        return '<div class="hist-row hist-' + n.phase + '">' +
          '<span class="hist-label">' + esc(n.label) + '</span>' +
          '<div class="hist-main"><div class="hist-val">' + esc(n.value) + '</div>' +
          (n.detail ? '<div class="hist-detail">' + esc(n.detail) + '</div>' : '') + '</div></div>';
      }).join('');
      return '<div class="hist-round"><div class="hist-round-head"><b>第 ' + r + ' 夜</b>' +
        (live ? '<span class="hist-live">进行中</span>' : '<span class="hist-done">已结算</span>') + '</div>' + rows + '</div>';
    }).join('');
  }
  function renderProgressModal() {
    if (!H.room || H.room.status !== 'playing') return;
    var g = ensureGame();
    var tabs = document.querySelectorAll('#progressTabs .seg-btn');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-pg') === H.progressTab);
    var body = $('progressBody');
    if (H.progressTab === 'history') {
      body.innerHTML = historyHtml(g, flowPlayers());
      return;
    }
    var pos = currentPos();
    var html = '<div class="ov-list">' + pos.steps.map(function (s, idx) {
      var cur = idx === pos.idx;
      var can = overviewJumpAllowed(pos, idx);
      var cls = 'ov-step' + (cur ? ' current' : (can ? ' can' : ' looked'));
      var tag = cur ? '当前' : (can ? '可跳转' : '');
      return '<button type="button" class="' + cls + '" data-ov-jump="' + idx + '"' + (can ? '' : ' disabled') + '>' +
        '<span class="ov-no">' + (s.phase === 'night' ? '夜' : '昼') + ' ' + (idx + 1) + '</span>' +
        '<span class="ov-text">' + esc(s.text) + '</span>' +
        (tag ? '<span class="ov-tag">' + tag + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    if (WWFlow.nightLocked(g)) html += '<p class="ov-note">已结算的夜间步骤不可回跳</p>';
    body.innerHTML = html;
  }
  function openProgress(tab) {
    if (!H.room || H.room.status !== 'playing' || isMinimal()) return;
    ensureGame();
    H.progressTab = tab === 'history' ? 'history' : 'flow';
    renderProgressModal();
    $('progressModal').classList.remove('hidden');
  }
  function closeProgress() { $('progressModal').classList.add('hidden'); }

  /* ---------------- 大厅：移出玩家 / 快捷锁定 ---------------- */
  function kickPlayer(seat) {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    var p = (r.players || []).filter(function (x) { return x.seat === seat; })[0];
    if (!p) return;
    if (!p.isBot && !window.confirm('将「' + p.name + '」移出房间？')) return;
    vibrate();
    WWApi.action(H.roomId, H.godToken, 'kick', { seat: seat }).then(function (j) {
      if (j && j.ok) { applyRoom(j); renderAll(); toast('已移出 ' + p.name); }
      else toast('移出失败：' + errText(j || { error: 'network' }));
    });
  }

  /* ---------------- 大厅：转让上帝 ---------------- */
  function playersUrlFor(room) {
    var p = window.location.pathname;
    if (/\/host(?:\/index\.html|\/)?$/.test(p)) p = p.replace(/\/host(?:\/index\.html|\/)?$/, '/players/');
    else if (/\/host\.html$/.test(p)) p = p.replace(/\/host\.html$/, '/players/');
    else p = p.replace(/[^/]*$/, '') + 'players/';
    return p + '?room=' + encodeURIComponent(room);
  }
  function openTransferGod() {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    vibrate();
    H.transferSeat = null;
    var list = (r.players || []).filter(function (p) { return !p.isBot; }).sort(function (a, b) { return a.seat - b.seat; });
    var box = $('transferList');
    $('transferTip').textContent = '选择接任上帝的真人玩家；确认后你将变成玩家，坐到对方原来的座位，对方设备会自动切到上帝端。';
    if (!list.length) {
      box.innerHTML = '<p class="transfer-empty">还没有真人玩家入座，暂时不能转让</p>';
    } else {
      box.innerHTML = list.map(function (p) {
        return '<button type="button" class="transfer-player" data-transfer-seat="' + p.seat + '">' +
          '<span><b>' + p.seat + ' 号</b>' + esc(p.name) + '</span><em>转让 ›</em></button>';
      }).join('');
    }
    $('transferModal').classList.remove('hidden');
  }
  function closeTransferGod() { H.transferSeat = null; $('transferModal').classList.add('hidden'); }
  function chooseTransferTarget(seat) {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    var p = (r.players || []).filter(function (x) { return x.seat === seat; })[0];
    if (!p || p.isBot) return;
    vibrate();
    H.transferSeat = seat;
    $('transferTip').textContent = '确认把上帝转让给 ' + seat + ' 号「' + p.name + '」？转让后你将变成玩家，坐到 ' + seat + ' 号。';
    $('transferList').innerHTML =
      '<div class="transfer-confirm-actions">' +
        '<button type="button" class="link-btn" data-transfer-cancel>取消</button>' +
        '<button type="button" class="transfer-player transfer-confirm-btn" data-transfer-confirm="' + seat + '"><span>确认转让</span><em>›</em></button>' +
      '</div>';
  }
  function transferGod(seat) {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    var p = (r.players || []).filter(function (x) { return x.seat === seat; })[0];
    if (!p || p.isBot) return;
    vibrate();
    var roomId = H.roomId, token = H.godToken;
    WWApi.action(roomId, token, 'transferGod', { seat: seat }).then(function (j) {
      if (j && j.ok && j.playerToken) {
        // 记录原上帝的新玩家凭证，清除旧上帝凭证，跳到玩家端等待页
        try { localStorage.setItem('ww_player_v1_' + roomId, JSON.stringify({ token: j.playerToken, name: j.name || r.hostName || '上帝', seat: j.seat || seat })); } catch (e) {}
        try { localStorage.removeItem(LS_KEY); } catch (e) {}
        stopPolling();
        cancelStepSync();
        window.location.href = playersUrlFor(roomId);
        return;
      }
      closeTransferGod();
      toast('转让失败：' + errText(j || { error: 'network' }));
      refreshState();
    });
  }
  function addBots(count) {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    vibrate();
    WWApi.action(H.roomId, H.godToken, 'addBots', { count: count }).then(function (j) {
      if (j && j.ok) {
        applyRoom(j); renderAll();
        toast('已添加 ' + (j.added || count) + ' 名人机');
      } else toast('添加人机失败：' + errText(j || { error: 'network' }));
    });
  }
  function clearBots() {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    vibrate();
    WWApi.action(H.roomId, H.godToken, 'clearBots', {}).then(function (j) {
      if (j && j.ok) {
        applyRoom(j); renderAll();
        toast('已清空人机');
      } else toast('清空失败：' + errText(j || { error: 'network' }));
    });
  }
  function toggleLobbyLock() {
    var r = H.room; if (!r || r.status !== 'lobby') return;
    var next = !r.locked;
    vibrate();
    WWApi.action(H.roomId, H.godToken, 'updateSettings', { settings: { locked: next } }).then(function (j) {
      if (j && j.ok) { applyRoom(j); renderAll(); toast(next ? '已锁定房间，新玩家无法加入' : '已解锁房间'); }
      else toast('操作失败：' + errText(j || { error: 'network' }));
    });
  }

  /* ---------------- 事件绑定 ---------------- */
  function openMore() {
    var auto = $('moreAutoNarr');
    if (auto) auto.textContent = '自动播报：' + (H.autoNarrate ? '开' : '关');
    var minimal = !!(H.room && H.room.status === 'playing' && isMinimal());
    var recordMore = ['flow', 'history', 'howl', 'seats', 'gallery', 'restart', 'finish_wolf', 'finish_good'];
    var btns = document.querySelectorAll('#moreModal [data-more]');
    for (var i = 0; i < btns.length; i++) {
      var k = btns[i].getAttribute('data-more');
      if (k === 'next') btns[i].classList.remove('hidden');
      else if (recordMore.indexOf(k) >= 0) btns[i].classList.toggle('hidden', minimal);
    }
    $('moreModal').classList.remove('hidden');
  }
  function closeMore() { $('moreModal').classList.add('hidden'); }
  function openSeats() {
    renderSeatsModal();
    $('seatsModal').classList.remove('hidden');
  }
  function closeSeats() { $('seatsModal').classList.add('hidden'); }

  /* ---------------- 流程设置 ---------------- */
  function openFlowModal() {
    if (!H.room || H.room.status !== 'playing' || isMinimal()) return;
    ensureGame();
    H.uiPoison = false;
    renderFlowModal();
    $('flowModal').classList.remove('hidden');
  }
  function closeFlowModal() { $('flowModal').classList.add('hidden'); }
  function renderFlowModal() {
    if (!$('flowModal')) return;
    if (!H.room || H.room.status !== 'playing') return;
    var g = ensureGame();
    var counts = flowCounts();
    var hasGuard = (counts.guard || 0) > 0;
    $('flowTemplate').textContent = '板型：' + g.template + ' · 夜晚顺序：' + WWFlow.orderText(counts, g.rules);
    $('flowOrderBox').classList.toggle('hidden', !hasGuard);
    var btns = document.querySelectorAll('#flowOrderSeg .seg-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-order') === g.rules.order);
    }
    $('flowSelfSave').checked = !!g.rules.witchSelfSave;
    $('flowSameDies').checked = !!g.rules.sameGuardSaveDies;
    $('flowOrderText').textContent = '女巫' + (g.rules.witchSelfSave ? '可自救' : '不可自救') +
      ' · 同守同救' + (g.rules.sameGuardSaveDies ? '死亡' : '存活') +
      (hasGuard ? '' : '（无守卫时顺序切换不影响流程）') + ' · 修改即时生效';
  }
  function flowRulesChanged() {
    var g = ensureGame();
    H.uiPoison = false;
    renderAll();
    queueFlowSync();
    persistFlowRules(g);
  }
  function persistFlowRules(g) {
    var r = H.room; if (!r) return;
    var flow = currentFlowRules(g); if (!flow) return;
    r.settings = r.settings || {};
    r.settings.flow = flow;
    var roomId = H.roomId, token = H.godToken;
    WWApi.action(roomId, token, 'updateSettings', { settings: { flow: flow } }).then(function (j) {
      if (roomId === H.roomId && j && j.ok && typeof j.version === 'number') H.version = j.version;
    });
  }

  function bindEvents() {
    $('btnCreate').addEventListener('click', doCreate);
    $('hostNameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); $('roomCodeInput').focus(); } });
    var roomCodeInput = $('roomCodeInput');
    roomCodeInput.addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 4); });
    roomCodeInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doCreate(); });
    $('btnStart').addEventListener('click', doStart);
    $('btnShuffleAgain').addEventListener('click', function () {
      if (!H.shuffling) startLobbyShuffle();
    });
    $('btnCopyLink').addEventListener('click', copyLink);
    var copyCodeBtn = $('btnCopyCode');
    if (copyCodeBtn) copyCodeBtn.addEventListener('click', copyCode);
    $('roomCodeText').addEventListener('click', copyCode);
    var lobbyCopyBtn = $('btnCopyRoom');
    if (lobbyCopyBtn) lobbyCopyBtn.addEventListener('click', copyCode);
    var copyLinkLobbyBtn = $('btnCopyLinkLobby');
    if (copyLinkLobbyBtn) copyLinkLobbyBtn.addEventListener('click', copyLink);
    var qrToggleBtn = $('btnQrToggle');
    if (qrToggleBtn) qrToggleBtn.addEventListener('click', function () {
      H.qrCollapsed = !H.qrCollapsed;
      renderLobby();
    });
    $('lobbyPlayers').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-kick-seat]'); if (!b) return;
      kickPlayer(parseInt(b.getAttribute('data-kick-seat'), 10));
    });
    var lockBtn = $('btnLockToggle');
    if (lockBtn) lockBtn.addEventListener('click', toggleLobbyLock);
    var lobbyLockBtn = $('btnLockToggleLobby');
    if (lobbyLockBtn) lobbyLockBtn.addEventListener('click', toggleLobbyLock);
    var addBotBtn = $('btnAddBot');
    if (addBotBtn) addBotBtn.addEventListener('click', function () { addBots(1); });
    var fillBotsBtn = $('btnFillBots');
    if (fillBotsBtn) fillBotsBtn.addEventListener('click', function () {
      var r = H.room; if (!r) return;
      var target = Math.min(12, r.maxPlayers || WW.MAX_PLAYERS);
      addBots(Math.max(1, target - playerCount()));
    });
    var clearBotsBtn = $('btnClearBots');
    if (clearBotsBtn) clearBotsBtn.addEventListener('click', clearBots);
    var transferBtn = $('btnTransferGod');
    if (transferBtn) transferBtn.addEventListener('click', openTransferGod);
    var transferBtnLobby = $('btnTransferGodLobby');
    if (transferBtnLobby) transferBtnLobby.addEventListener('click', openTransferGod);
    $('transferClose').addEventListener('click', closeTransferGod);
    $('transferModal').addEventListener('click', function (ev) {
      if (ev.target === $('transferModal')) { closeTransferGod(); return; }
      var confirmBtn = ev.target.closest('button[data-transfer-confirm]');
      if (confirmBtn && !confirmBtn.disabled) {
        transferGod(parseInt(confirmBtn.getAttribute('data-transfer-confirm'), 10));
        return;
      }
      if (ev.target.closest('button[data-transfer-cancel]')) { openTransferGod(); return; }
      var b = ev.target.closest('button[data-transfer-seat]');
      if (!b || b.disabled) return;
      chooseTransferTarget(parseInt(b.getAttribute('data-transfer-seat'), 10));
    });
    $('btnLobbyManage').addEventListener('click', function () {
      if (!H.room || H.room.status !== 'lobby') return;
      renderLobby();
      $('lobbyManageModal').classList.remove('hidden');
    });
    $('lobbyManageClose').addEventListener('click', function () { $('lobbyManageModal').classList.add('hidden'); });
    $('lobbyManageModal').addEventListener('click', function (ev) {
      if (ev.target === $('lobbyManageModal')) $('lobbyManageModal').classList.add('hidden');
    });
    $('btnSettingsTop').addEventListener('click', function () { openSettings(); });
    $('lobbyBoardBtn').addEventListener('click', function () { if (H.room && H.room.status === 'lobby' && !H.boardDraft) openBoardModal(); });
    $('btnQuickNext').addEventListener('click', doNextGame);
    $('btnMore').addEventListener('click', openMore);
    $('moreClose').addEventListener('click', closeMore);
    $('moreModal').addEventListener('click', function (ev) { if (ev.target === $('moreModal')) closeMore(); });
    $('seatsClose').addEventListener('click', closeSeats);
    $('seatsModal').addEventListener('click', function (ev) { if (ev.target === $('seatsModal')) closeSeats(); });
    $('flowHint').addEventListener('click', openFlowModal);
    $('stageMeta').addEventListener('click', function () { if (!isMinimal()) openProgress('flow'); });
    $('progressClose').addEventListener('click', closeProgress);
    $('progressModal').addEventListener('click', function (ev) { if (ev.target === $('progressModal')) closeProgress(); });
    $('progressTabs').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-pg]'); if (!b) return;
      H.progressTab = b.getAttribute('data-pg') === 'history' ? 'history' : 'flow';
      renderProgressModal();
    });
    $('progressBody').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-ov-jump]'); if (!b || b.disabled) return;
      jumpFromOverview(parseInt(b.getAttribute('data-ov-jump'), 10));
    });
    $('btnFlowClose').addEventListener('click', closeFlowModal);
    $('btnFlowDone').addEventListener('click', closeFlowModal);
    $('flowModal').addEventListener('click', function (ev) { if (ev.target === $('flowModal')) closeFlowModal(); });
    $('flowOrderSeg').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-order]'); if (!b) return;
      var g = ensureGame();
      var order = b.getAttribute('data-order');
      if (g.rules.order === order) return;
      g.rules.order = order;
      flowRulesChanged();
      renderFlowModal();
    });
    $('flowSelfSave').addEventListener('change', function () {
      var g = ensureGame();
      g.rules.witchSelfSave = !!$('flowSelfSave').checked;
      flowRulesChanged();
    });
    $('flowSameDies').addEventListener('change', function () {
      var g = ensureGame();
      g.rules.sameGuardSaveDies = !!$('flowSameDies').checked;
      flowRulesChanged();
    });
    $('actionPanel').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-act]'); if (!b || b.disabled) return;
      var act = b.getAttribute('data-act');
      var seat = b.getAttribute('data-seat');
      var idxAttr = b.getAttribute('data-step-idx');
      handlePanelAction(act, seat ? parseInt(seat, 10) : null, idxAttr != null ? parseInt(idxAttr, 10) : null);
    });

    $('moreModal').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-more]'); if (!b) return;
      var k = b.getAttribute('data-more');
      closeMore();
      if (k === 'seats') openSeats();
      else if (k === 'flow') openFlowModal();
      else if (k === 'history') openProgress('history');
      else if (k === 'autonarr') {
        H.autoNarrate = !H.autoNarrate;
        try { localStorage.setItem('ww_auto_narr', H.autoNarrate ? '1' : '0'); } catch (e) {}
        if (!H.autoNarrate) stopNarration();
        toast(H.autoNarrate ? '已开启自动播报' : '已关闭自动播报');
      }
      else if (k === 'howl') { WWAudio.unlock(); WWAudio.oneShot('wolf_howl', 0.7); }
      else if (k === 'gallery') { if (window.WWGallery) window.WWGallery.open(); }
      else if (k === 'restart') doRestart();
      else if (k === 'next') doNextGame();
      else if (k === 'finish_wolf') doFinish('wolf');
      else if (k === 'finish_good') doFinish('good');
      else if (k === 'reopen') doReopen();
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
    var reopen2 = $('btnReopen2');
    if (reopen2) reopen2.addEventListener('click', doReopen);

    $('ambientBar').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-amb]'); if (!b) return;
      var k = b.getAttribute('data-amb');
      WWAudio.unlock();
      if (k === 'mute') WWAudio.toggleMute();
      renderAmbient();
    });

    $('btnSettingsClose').addEventListener('click', closeSettings);
    $('btnSettingsCancel').addEventListener('click', closeSettings);
    $('btnSettingsSave').addEventListener('click', saveSettings);
    $('btnSettingsReopen').addEventListener('click', doReopen);
    $('reopenClose').addEventListener('click', closeReopenModal);
    $('reopenCancel').addEventListener('click', closeReopenModal);
    $('reopenConfirm').addEventListener('click', submitReopen);
    $('reopenModal').addEventListener('click', function (ev) { if (ev.target === $('reopenModal')) closeReopenModal(); });
    var reopenRoomInput = $('reopenRoomInput');
    reopenRoomInput.addEventListener('input', function () { this.value = this.value.replace(/\D/g, '').slice(0, 4); });
    reopenRoomInput.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') submitReopen(); });
    $('settingsModal').addEventListener('click', function (ev) { if (ev.target === $('settingsModal')) closeSettings(); });
    $('setMinimal').addEventListener('change', function () {
      if (H.draft) H.draft.minimal = !!$('setMinimal').checked;
    });
    $('btnSettingsBoard').addEventListener('click', function () {
      closeSettings();
      openBoardModal();
    });
    $('btnBoardClose').addEventListener('click', closeBoard);
    $('btnBoardCancel').addEventListener('click', closeBoard);
    $('btnBoardSave').addEventListener('click', saveBoard);
    $('boardModal').addEventListener('click', function (ev) { if (ev.target === $('boardModal')) closeBoard(); });
    $('boardModeSeg').addEventListener('click', function (ev) {
      var b = ev.target.closest('.seg-btn'); if (!b || !H.boardDraft) return;
      var mode = b.getAttribute('data-mode');
      if (mode === H.boardDraft.mode) return;
      H.boardDraft.mode = mode;
      if (mode === 'manual' && boardDraftTotal(H.boardDraft) === 0) {
        var ac = WW.autoCounts(Math.max(2, playerCount()));
        WW.ROLE_ORDER.forEach(function (k) { H.boardDraft.manual[k] = ac[k] || 0; });
      }
      setBoardNotice('');
      renderBoardModal();
    });
    function boardResetFromAuto() {
      if (!H.boardDraft) return;
      var n = Math.max(2, playerCount());
      var ac = WW.autoCounts(n);
      var m = {};
      WW.ROLE_ORDER.forEach(function (k) { m[k] = ac[k] || 0; });
      H.boardDraft.mode = 'manual';
      H.boardDraft.manual = m;
      H.boardShowZero = false;
      setBoardNotice('已按当前 ' + n + ' 人自动板子填充，可直接微调', false);
      renderBoardModal();
    }
    $('btnBoardEditManual').addEventListener('click', boardResetFromAuto);
    $('btnBoardResetAuto').addEventListener('click', boardResetFromAuto);
    $('btnBoardToggleZero').addEventListener('click', function () {
      if (!H.boardDraft) return;
      H.boardShowZero = !H.boardShowZero;
      setBoardNotice('');
      renderBoardModal();
    });
    $('btnFillVillager').addEventListener('click', function () {
      if (!H.boardDraft || H.boardDraft.mode !== 'manual') return;
      var n = playerCount();
      var total = boardDraftTotal(H.boardDraft);
      if (n >= 2 && total < n) {
        H.boardDraft.manual.villager = (H.boardDraft.manual.villager || 0) + (n - total);
        setBoardNotice('已用 ' + (n - total) + ' 名平民补齐', false);
        renderBoardModal();
      }
    });
    $('manualBoardBox').addEventListener('click', function (ev) {
      if (!H.boardDraft) return;
      var infoBtn = ev.target.closest('[data-role-info]');
      if (infoBtn) {
        var infoRole = infoBtn.getAttribute('data-role-info');
        H.boardOpenInfo[infoRole] = !H.boardOpenInfo[infoRole];
        renderBoardModal();
        return;
      }
      var b = ev.target.closest('button[data-step]');
      if (!b || b.disabled) return;
      var role = b.getAttribute('data-role'); var step = parseInt(b.getAttribute('data-step'), 10);
      var m = H.boardDraft.manual; var n = playerCount(); var total = boardDraftTotal(H.boardDraft);
      var R = WW.ROLES[role];
      if (step > 0) {
        if ((m[role] || 0) >= WW.MAX_PLAYERS) {
          setBoardNotice('单个角色最多 ' + WW.MAX_PLAYERS + ' 人', true);
        } else if (n >= 2 && total >= n) {
          if (role !== 'villager' && (m.villager || 0) > 0) {
            m.villager -= 1; m[role] = (m[role] || 0) + 1;
            setBoardNotice('已用 1 名平民替换为「' + R.name + '」', false);
          } else {
            setBoardNotice('已配置满 ' + n + ' 人，请先减少其他角色', true);
          }
        } else {
          m[role] = (m[role] || 0) + 1;
          setBoardNotice('');
        }
      } else {
        if ((m[role] || 0) > 0) m[role] -= 1;
        setBoardNotice('');
      }
      renderBoardModal();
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
          H.seenCheerId = j.room.shuffleCheer ? (Number(j.room.shuffleCheer.id) || 0) : 0;
          H.lastCount = j.room.players ? j.room.players.length : 0;
          H.minimalSyncing = false; H.minimalPending = null;
          stopLobbyShuffle();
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
    try { H.autoNarrate = localStorage.getItem('ww_auto_narr') === '1'; } catch (e) { H.autoNarrate = false; }
    bindEvents();
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { saved = null; }
    showCreate();
    if (saved && saved.roomId && saved.godToken) restoreSavedHost(saved);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();