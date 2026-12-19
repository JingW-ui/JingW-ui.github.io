/* 狼人杀·面杀版 —— 上帝端逻辑
 * 职责：创建房间 / 展示二维码 / 随人数自动（或手动）匹配板子 / 发牌 / 推进夜晚·白天流程 /
 *       播报克隆音色法官旁白与音效 / 标记存活·出局 / 宣布胜负 / 重置。
 */
(function () {
  'use strict';
  var LS_KEY = 'ww_host_v1';
  var $ = function (id) { return document.getElementById(id); };

  var H = {
    roomId: '', godToken: '',
    room: null, version: null,
    pollTimer: null, polling: false,
    draft: null, modalOpen: false,
    announcedDead: {}, // 'r1' -> [seat]
    announcedOut: {},
    liveLine: '',      // 旁白正在播报时的临时字幕
    nightIntroDone: true, // 本夜是否已经按过「天黑请闭眼」（发牌/重新发牌后为 false）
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
    toastTimer = setTimeout(function () { el.classList.add('hidden'); }, ms || 2800);
  }
  function setNet(state) {
    var el = $('netBadge');
    el.classList.remove('ok', 'warn', 'off');
    if (state === 'ok') { el.classList.add('ok'); el.textContent = '已连接'; }
    else if (state === 'warn') { el.classList.add('warn'); el.textContent = '网络较慢 · 重试中'; }
    else { el.classList.add('off'); el.textContent = '连接中断 · 重试中'; }
  }
  var ERR = {
    forbidden: '无权限（房间凭证失效）', room_not_found: '房间不存在或已过期', room_expired: '房间已过期',
    not_lobby: '现在不在大厅阶段', not_playing: '现在不在游戏阶段', no_such_player: '没有这个座位',
    roles_count_mismatch: '角色数 ≠ 玩家数', unknown_role: '有未知角色', bad_roles: '角色配置不对',
    not_enough_players: '人数不足', bad_max_players: '人数上限不合法', max_players_too_small: '存在超出新上限的玩家',
    bad_winner: '胜负参数不对', network: '网络不通，请检查网络', timeout: '请求超时', bad_response: '服务返回异常',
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
      return '<span class="board-chip ' + (R.team === 'wolf' ? 'wolf' : '') + '">' + R.name + ' <b>×' + counts[k] + '</b></span>';
    }).join('');
  }
  function phaseInfo(r) {
    if (!r || r.status === 'lobby') return { label: '大厅', round: '' };
    if (r.status === 'finished') return { label: '结算', round: r.round ? '第 ' + r.round + ' 轮' : '' };
    if (r.phase === 'night') return { label: '夜晚', round: r.round ? '第 ' + r.round + ' 轮' : '' };
    if (r.phase === 'day') return { label: '白天', round: r.round ? '第 ' + r.round + ' 轮' : '' };
    return { label: r.phase || '', round: r.round ? '第 ' + r.round + ' 轮' : '' };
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
      if (!roles) return { valid: false, reason: '手动板子角色总数（' + total + '）≠ 当前人数 ' + n + '，请在「板子设置」调整', counts: WW.countsOf([]), roles: null };
      var chk = WW.checkBoard(roles, n);
      if (!chk.ok) return { valid: false, reason: chk.reason, counts: WW.countsOf(roles), roles: null };
      return { valid: true, roles: roles, counts: chk.counts, source: 'manual' };
    }
    if (n < 2) return { valid: false, reason: '至少 2 人入座', counts: {}, roles: null };
    var ar = WW.autoRoles(n);
    return { valid: true, roles: ar, counts: WW.countsOf(ar), source: 'auto' };
  }

  /* ---------------- 渲染 ---------------- */
  function renderAll() {
    if (!H.room) return;
    renderTop(); renderStage(); renderSeats(); renderFlow();
    if (H.modalOpen) renderSettings();
  }

  function renderTop() {
    var r = H.room;
    $('roomCodeText').textContent = H.roomId;
    $('playerCountText').textContent = playerCount() + ' / ' + (r.maxPlayers || 12);
    var pill = $('roomStatusText');
    if (r.status === 'lobby') { pill.textContent = r.locked ? '已锁定' : '等待入座'; pill.classList.toggle('on', !!r.locked); }
    else if (r.status === 'playing') { pill.textContent = '游戏中'; pill.classList.add('on'); }
    else { pill.textContent = '已结束'; pill.classList.add('on'); }
    // 开局后收起二维码面板，把宽度让给座位区；房间号移到顶栏常驻显示
    var collapsed = r.status !== 'lobby';
    var layout = $('mainScreen').querySelector('.host-layout');
    if (layout) layout.classList.toggle('qr-collapsed', collapsed);
    var qp = $('qrPanel'); if (qp) qp.classList.toggle('hidden', collapsed);
    var trc = $('topRoomCode');
    if (trc) { trc.textContent = collapsed ? '房间 ' + H.roomId : ''; trc.classList.toggle('hidden', !collapsed); }
  }

  /* 根据当前阶段与字幕，推导「下一步该按哪个流程按钮」的 key，用于把唯一一个按钮点亮成白底 */
  function suggestedFlow(r, counts) {
    if (!r || r.status === 'lobby') return '';
    if (r.status === 'finished') return 'reveal';
    var line = r.line || '';
    if (r.phase === 'night') {
      var steps = WW.nightSteps(counts || {});
      if (line === '天黑请闭眼') {
        if (H.nightIntroDone === false) return 'night_close';
        return steps.length ? 'open:' + steps[0].role : 'day_break';
      }
      for (var i = 0; i < steps.length; i++) {
        var s = steps[i]; var nm = s.label || WW.ROLES[s.role].name;
        if (line === nm + '请睁眼') return 'close:' + s.role;
        if (line === nm + '请闭眼') return i + 1 < steps.length ? 'open:' + steps[i + 1].role : 'day_break';
      }
      // 刚发牌 / 刚进入新一夜还没按「天黑请闭眼」：下一步就是天黑请闭眼
      return 'night_close';
    }
    if (r.phase === 'day') {
      var key = 'r' + (r.round || 1);
      var doneDead = H.announcedDead[key] || [];
      var doneOut = H.announcedOut[key] || [];
      var newDead = (r.players || []).filter(function (p) {
        return !p.alive && doneDead.indexOf(p.seat) < 0 && doneOut.indexOf(p.seat) < 0;
      });
      if (line === '天亮了') return newDead.length ? 'announce_dead' : 'speak';
      if (line.indexOf('昨晚倒牌') === 0 || line === '昨晚是平安夜') return 'speak';
      if (line === '请发言') return 'vote';
      if (line === '请投票') return newDead.length ? 'announce_out' : '';
      if (line.indexOf('投票出局') === 0) return 'next_night';
    }
    return '';
  }

  /* 夜晚步骤条：狼人 → 预言家 → 女巫，当前步骤高亮 */
  function nightStepsHtml(r, counts) {
    var steps = WW.nightSteps(counts || {});
    if (!steps.length) return '';
    var line = r.line || '';
    var cur = -1, allDone = false;
    for (var i = 0; i < steps.length; i++) {
      var s = steps[i]; var nm = s.label || WW.ROLES[s.role].name;
      if (line === nm + '请睁眼') { cur = i; break; }
      if (line === nm + '请闭眼') { cur = i + 1; break; } // 该角色闭眼后，高亮下一个要睁眼的角色
    }
    if (cur >= steps.length) { cur = -1; allDone = true; }
    return steps.map(function (s, idx) {
      var nm = s.label || WW.ROLES[s.role].name;
      var cls = 'step' + (idx === cur ? ' current' : ((allDone || (cur > idx)) ? ' done' : ''));
      return '<span class="' + cls + '">' + esc(nm) + '</span>';
    }).join('<span class="step-arrow">→</span>');
  }

  function renderStage() {
    var r = H.room;
    var pi = phaseInfo(r);
    $('stagePhase').textContent = pi.label;
    $('stageRound').textContent = pi.round;

    var line = r.line || '';
    if (H.liveLine) line = H.liveLine;
    if (r.status === 'lobby') {
      var n = playerCount(); var b = currentBoard();
      if (n < 2) line = '等待入座';
      else if (!b.valid) line = b.reason;
      else line = '本局板子：' + boardText(b.counts);
    } else if (r.status === 'finished') {
      line = (r.winner === 'wolf' ? '狼人胜利' : '好人胜利');
    }
    var lineEl = $('stageLine');
    lineEl.textContent = line || '—';
    lineEl.classList.toggle('live', !!H.liveLine);
    $('stageNarr').textContent = H.liveLine ? '播报中' : '';

    var stepsEl = $('stageSteps');
    if (stepsEl) {
      if (r.status === 'playing' && r.phase === 'night') {
        stepsEl.innerHTML = nightStepsHtml(r, (r.board && r.board.counts) || currentBoard().counts || {});
        stepsEl.classList.remove('hidden');
      } else {
        stepsEl.innerHTML = '';
        stepsEl.classList.add('hidden');
      }
    }

    var isLobby = r.status === 'lobby';
    $('lobbyActions').classList.toggle('hidden', !isLobby);
    if (isLobby) {
      var b2 = currentBoard(); var n2 = playerCount(); var reasons = [];
      if (n2 < 2) reasons.push('至少 2 人入座');
      else if (!b2.valid) reasons.push(b2.reason);
      $('btnStart').disabled = reasons.length > 0;
      $('startHint').textContent = reasons.join('；');
    }
  }

  function renderSeats() {
    var r = H.room; var grid = $('seatsGrid');
    var max = Math.max(4, Math.min(12, r.maxPlayers || 12));
    var bySeat = {}; (r.players || []).forEach(function (p) { bySeat[p.seat] = p; });
    var canMark = r.status === 'playing' || r.status === 'finished';
    var html = '';
    for (var s = 1; s <= max; s++) {
      var p = bySeat[s];
      if (!p) {
        html += '<div class="seat empty"><span class="seat-no">' + s + '</span>' +
          '<span class="seat-empty-label">空位</span></div>';
        continue;
      }
      var role = p.role && WW.ROLES[p.role];
      var thumb = role ? role.card : 'assets/cards/back.webp';
      var roleCls = 'none', roleTxt = '未发牌';
      if (role) {
        roleCls = role.team === 'wolf' ? 'wolf' : (role.key === 'villager' ? 'villager' : 'good');
        roleTxt = role.name;
      } else if (r.status !== 'lobby') {
        roleTxt = '—';
      }
      var cls = 'seat filled' + (p.alive ? '' : ' dead') + (canMark ? ' clickable' : '');
      html += '<div class="' + cls + '" data-seat="' + p.seat + '" role="button" tabindex="0" title="' + (canMark ? '点击切换 出局 / 存活' : '') + '">' +
        '<span class="seat-no">' + p.seat + '</span>' +
        '<div class="seat-thumb"><img src="' + thumb + '" alt="' + esc(roleTxt) + '"></div>' +
        '<div class="seat-name">' + esc(p.name) + '</div>' +
        '<div class="seat-role ' + roleCls + '">' + esc(roleTxt) + '</div>' +
        '</div>';
    }
    grid.innerHTML = html;
  }

  function renderFlow() {
    var r = H.room; var el = $('flowBody');
    if (!r) { el.innerHTML = ''; return; }
    if (r.status === 'lobby') {
      el.innerHTML = '<div class="flow-group"><div class="flow-grid">' +
        '<button class="flow-btn small" data-flow="openSettings">板子设置</button>' +
        '<button class="flow-btn small" data-flow="copy">复制链接</button>' +
        '</div></div>';
      return;
    }

    var counts = (r.board && r.board.counts) || currentBoard().counts || {};
    var playing = r.status === 'playing';
    var sug = suggestedFlow(r, counts);
    var html = '';
    if (playing) {
      var steps = WW.nightSteps(counts);
      html += '<div class="flow-group"><div class="flow-group-title">夜晚 · 第 ' + (r.round || 1) + ' 轮</div><div class="flow-grid">';
      html += '<button class="flow-btn wide' + (sug === 'night_close' ? ' primary' : '') + '" data-flow="night_close">天黑请闭眼</button>';
      steps.forEach(function (s) {
        var nm = s.label || WW.ROLES[s.role].name;
        html += '<button class="flow-btn' + (sug === 'open:' + s.role ? ' primary' : '') + '" data-flow="open" data-role="' + s.role + '" data-narr="' + s.open + '" data-name="' + esc(nm) + '">' + esc(nm) + '请睁眼</button>';
        html += '<button class="flow-btn' + (sug === 'close:' + s.role ? ' primary' : '') + '" data-flow="close" data-role="' + s.role + '" data-narr="' + s.close + '" data-name="' + esc(nm) + '">' + esc(nm) + '请闭眼</button>';
      });
      html += '</div></div>';

      var pf = function (key) { return sug === key ? ' primary' : ''; };
      html += '<div class="flow-group"><div class="flow-group-title">白天</div><div class="flow-grid">';
      html += '<button class="flow-btn wide' + pf('day_break') + '" data-flow="day_break">天亮了</button>';
      html += '<button class="flow-btn' + pf('peaceful') + '" data-flow="peaceful">平安夜</button>';
      html += '<button class="flow-btn' + pf('announce_dead') + '" data-flow="announce_dead">宣布倒牌</button>';
      html += '<button class="flow-btn' + pf('speak') + '" data-flow="speak">请发言</button>';
      html += '<button class="flow-btn' + pf('vote') + '" data-flow="vote">请投票</button>';
      html += '<button class="flow-btn wide' + pf('announce_out') + '" data-flow="announce_out">宣布投票出局</button>';
      html += '<button class="flow-btn wide' + pf('next_night') + '" data-flow="next_night">进入第 ' + ((r.round || 1) + 1) + ' 夜</button>';
      html += '</div></div>';
    }

    html += '<div class="flow-group"><div class="flow-group-title">结算</div><div class="flow-grid">';
    html += '<button class="flow-btn" data-flow="finish_wolf">狼人胜利</button>';
    html += '<button class="flow-btn" data-flow="finish_good">好人胜利</button>';
    html += '<button class="flow-btn' + (sug === 'reveal' ? ' primary' : '') + '" data-flow="reveal">亮出身份牌</button>';
    html += '</div></div>';

    if (playing) {
      html += '<div class="flow-group flow-manage"><div class="flow-group-title">管理</div><div class="flow-grid">';
      html += '<button class="flow-btn small" data-flow="restart">重新发牌</button>';
      html += '<button class="flow-btn small" data-flow="reset">重置房间</button>';
      html += '</div></div>';
    } else if (r.status === 'finished') {
      html += '<div class="flow-group flow-manage"><div class="flow-grid">';
      html += '<button class="flow-btn small wide" data-flow="reset">重置房间</button>';
      html += '</div></div>';
    }
    el.innerHTML = html;
  }

  /* ---------------- 弹窗设置 ---------------- */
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
    H.draft = { mode: isManual ? 'manual' : 'auto', manual: manual, hostName: r.hostName || '上帝', maxPlayers: r.maxPlayers || 12, locked: !!r.locked };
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
        return '<div class="manual-row"><div class="m-name">' + R.name + '<small>' + R.en + (R.team === 'wolf' ? ' · 狼人阵营' : '') + '</small></div>' +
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
      if (n < 2) { sEl.textContent = '至少 2 人入座后才能开局（当前 ' + n + ' 人）；可以先配好板子再等人来。'; sEl.className = 'board-summary'; }
      else if (total !== n) { sEl.textContent = '角色总数 ' + total + ' ≠ 玩家数 ' + n + '（' + (total < n ? '还差 ' + (n - total) + ' 张' : '多了 ' + (total - n) + ' 张') + '）'; sEl.className = 'board-summary bad'; }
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
    if (!isFinite(maxPlayers) || maxPlayers < 2 || maxPlayers > 12) err = '房间人数上限需在 2–12 之间';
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
  function action(name, extra) {
    return WWApi.action(H.roomId, H.godToken, name, extra || {}).then(function (j) {
      if (j && j.ok) {
        if (j.room) H.room = j.room;
        if (typeof j.version === 'number') H.version = j.version;
        renderAll();
      } else {
        toast('操作失败：' + errText(j));
      }
      return j || { ok: false, error: 'network' };
    });
  }

  /** 播放一段旁白/音效序列，并把每步的 text 作为大屏临时字幕 */
  function say(items) {
    WWAudio.unlock();
    H.liveLine = '';
    WWAudio.seq(items, {
      onStep: function (it) { if (it.text) { H.liveLine = it.text; renderStage(); } },
      onDone: function () { H.liveLine = ''; renderStage(); },
    });
  }

  function doStart() {
    var n = playerCount(); var b = currentBoard();
    if (!b.valid || !b.roles) { toast(b.reason || '板子还没配好'); return; }
    var chk = WW.checkBoard(b.roles, n);
    if (!chk.ok) { toast(chk.reason); return; }
    WWAudio.unlock();
    H.announcedDead = {}; H.announcedOut = {};
    WWAudio.sfx('deal', 0.85);
    action('start', { roles: chk.roles }).then(function (j) {
      if (j && j.ok) {
        H.nightIntroDone = false;
        renderAll();
        toast('已发牌');
        setTimeout(function () { say([{ narr: 'game_start', text: '游戏开始' }]); }, 900);
      }
    });
  }

  function doNightClose() {
    var round = (H.room && H.room.round) || 1;
    H.nightIntroDone = true;
    WWAudio.unlock();
    WWAudio.ambientStart('night_ambience', 0.2);
    say([
      { sfx: 'wolf_howl', vol: 0.55 },
      { wait: 350 },
      { narr: 'night_close', text: '天黑请闭眼' },
    ]);
    action('phase', { phase: 'night', round: round, line: '天黑请闭眼' });
  }

  function doNextNight() {
    var round = ((H.room && H.room.round) || 1) + 1;
    H.nightIntroDone = true;
    WWAudio.unlock();
    WWAudio.ambientStart('night_ambience', 0.2);
    say([
      { sfx: 'wolf_howl', vol: 0.55 },
      { wait: 350 },
      { narr: 'night_close', text: '天黑请闭眼' },
    ]);
    action('phase', { phase: 'night', round: round, line: '天黑请闭眼' });
  }

  function doRoleEye(kind, roleKey, narrName, label) {
    WWAudio.unlock();
    var verb = kind === 'open' ? '请睁眼' : '请闭眼';
    var txt = label + verb;
    say([{ narr: narrName, text: txt }]);
    action('phase', { phase: 'night', line: txt });
  }

  function doDayBreak() {
    WWAudio.unlock();
    WWAudio.ambientStop();
    say([
      { sfx: 'day_ambient', vol: 0.5 },
      { wait: 300 },
      { narr: 'day_break', text: '天亮了' },
    ]);
    action('phase', { phase: 'day', line: '天亮了' });
  }

  function doPeaceful() {
    WWAudio.unlock();
    say([{ narr: 'peaceful_night', text: '昨晚是平安夜' }]);
    action('phase', { phase: 'day', line: '昨晚是平安夜' });
  }

  function doSpeak() {
    WWAudio.unlock();
    say([{ narr: 'speak', text: '请发言' }]);
    action('phase', { phase: 'day', line: '请发言' });
  }

  function doVote() {
    WWAudio.unlock();
    say([{ narr: 'vote', text: '请投票' }]);
    action('phase', { phase: 'day', line: '请投票' });
  }

  function doAnnounceDead() {
    var r = H.room; var round = r.round || 1; var key = 'r' + round;
    var done = H.announcedDead[key] || [];
    var dead = r.players.filter(function (p) { return !p.alive && done.indexOf(p.seat) < 0; })
      .map(function (p) { return p.seat; }).sort(function (a, b) { return a - b; });
    if (!dead.length) {
      toast(done.length ? '已宣布过' : '先把出局玩家标成出局');
      return;
    }
    var items = [{ narr: 'night_dead_prefix', text: '昨晚倒牌' }];
    dead.forEach(function (seat) {
      items.push({ narr: 'num_' + seat, text: '昨晚倒牌：' + seat + ' 号' });
      items.push({ sfx: 'death', vol: 0.7 });
      items.push({ wait: 260 });
    });
    H.announcedDead[key] = done.concat(dead);
    say(items);
    action('phase', { phase: 'day', line: '昨晚倒牌：' + dead.map(function (s) { return s + '号'; }).join('、') });
  }

  function doAnnounceOut() {
    var r = H.room; var round = r.round || 1; var key = 'r' + round;
    var done = H.announcedOut[key] || [];
    var deadDone = H.announcedDead[key] || [];
    var out = r.players.filter(function (p) {
      return !p.alive && done.indexOf(p.seat) < 0 && deadDone.indexOf(p.seat) < 0;
    }).map(function (p) { return p.seat; }).sort(function (a, b) { return a - b; });
    if (!out.length) {
      toast(done.length ? '已宣布过' : '先把出局玩家标成出局');
      return;
    }
    var items = [{ narr: 'vote_out_prefix', text: '投票出局' }];
    out.forEach(function (seat) {
      items.push({ narr: 'num_' + seat, text: '投票出局：' + seat + ' 号' });
      items.push({ sfx: 'gavel', vol: 0.8 });
      items.push({ wait: 260 });
    });
    H.announcedOut[key] = done.concat(out);
    say(items);
    action('phase', { phase: 'day', line: '投票出局：' + out.map(function (s) { return s + '号'; }).join('、') });
  }

  function doFinish(winner) {
    WWAudio.unlock();
    WWAudio.ambientStop();
    action('finish', { winner: winner }).then(function (j) {
      if (j && j.ok) {
        say([
          { narr: winner === 'wolf' ? 'wolf_win' : 'good_win', text: winner === 'wolf' ? '狼人胜利' : '好人胜利' },
          { sfx: 'victory', vol: 0.8 },
        ]);
      }
    });
  }

  function doReveal() {
    say([{ narr: 'reveal', text: '亮出身份牌' }]);
  }

  function doRestart() {
    var roles = (H.room.board && H.room.board.roles) || null;
    if (!roles) { toast('没有上一局的板子'); return; }
    var n = playerCount();
    if (roles.length !== n) { toast('人数与上局板子不符，请先重置'); return; }
    if (!window.confirm('重新发牌？')) return;
    H.announcedDead = {}; H.announcedOut = {};
    WWAudio.unlock(); WWAudio.ambientStop(); WWAudio.stopSeq(); H.liveLine = '';
    WWAudio.sfx('deal', 0.85);
    action('start', { roles: roles.slice() }).then(function (j) {
      if (j && j.ok) {
        H.nightIntroDone = false;
        toast('已重新发牌');
        setTimeout(function () { say([{ narr: 'game_start', text: '游戏开始' }]); }, 900);
      }
    });
  }

  function doReset() {
    if (!window.confirm('重置房间？')) return;
    WWAudio.stopSeq(); WWAudio.ambientStop(); H.liveLine = '';
    H.announcedDead = {}; H.announcedOut = {};
    H.nightIntroDone = true;
    action('reset').then(function (j) { if (j && j.ok) { renderAll(); toast('已回到大厅'); } });
  }

  function seatClick(seat) {
    var r = H.room; if (!r) return;
    if (r.status === 'lobby') { toast('开局后才能标记'); return; }
    var p = (r.players || []).filter(function (x) { return x.seat === seat; })[0];
    if (!p) return;
    var nextAlive = !p.alive;
    WWApi.action(H.roomId, H.godToken, 'mark', { seat: seat, alive: nextAlive }).then(function (j) {
      if (j && j.ok) {
        if (j.room) H.room = j.room;
        if (typeof j.version === 'number') H.version = j.version;
        WWAudio.unlock(); WWAudio.sfx('flip', 0.35);
        renderAll();
        toast((p.name || seat + '号') + (nextAlive ? ' 存活' : ' 出局'));
      } else {
        toast('操作失败：' + errText(j));
      }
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
  function pollOnce() {
    if (H.polling || !H.roomId || !H.godToken) return;
    if (document.hidden) return;
    H.polling = true;
    WWApi.state(H.roomId, H.godToken, H.version).then(function (j) {
      H.polling = false;
      if (j && j.ok) {
        setNet('ok');
        if (j.room) {
          H.room = j.room;
          if (typeof j.version === 'number') H.version = j.version;
          renderAll();
        }
      } else if (j && (j.error === 'room_not_found' || j.error === 'room_expired' || j.error === 'invalid_token')) {
        toast('房间已失效，请重新创建', 4000);
        resetToCreate();
      } else {
        setNet(j && j.error === 'timeout' ? 'warn' : 'off');
      }
    });
  }
  function startPolling() {
    if (H.pollTimer) clearInterval(H.pollTimer);
    H.pollTimer = setInterval(pollOnce, (window.WW_CONFIG && WW_CONFIG.POLL_MS) || 1200);
    pollOnce();
  }
  function stopPolling() { if (H.pollTimer) { clearInterval(H.pollTimer); H.pollTimer = null; } }

  function showCreate() {
    $('createScreen').classList.remove('hidden');
    $('mainScreen').classList.add('hidden');
    $('btnSettingsTop').classList.add('hidden');
    $('netBadge').classList.add('hidden');
  }
  function resetToCreate() {
    stopPolling();
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
    H.roomId = ''; H.godToken = ''; H.room = null; H.version = null;
    WWAudio.stopSeq(); WWAudio.ambientStop();
    closeSettings();
    showCreate();
  }
  function saveHostSession() {
    try { localStorage.setItem(LS_KEY, JSON.stringify({ roomId: H.roomId, godToken: H.godToken })); } catch (e) {}
  }
  function enterMain() {
    $('createScreen').classList.add('hidden');
    $('mainScreen').classList.remove('hidden');
    $('btnSettingsTop').classList.remove('hidden');
    $('netBadge').classList.remove('hidden');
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
  function bindEvents() {
    $('btnCreate').addEventListener('click', doCreate);
    $('hostNameInput').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') doCreate(); });
    $('btnStart').addEventListener('click', doStart);
    $('btnCopyLink').addEventListener('click', copyLink);
    $('btnSettingsTop').addEventListener('click', function () { openSettings(null); });
    $('btnMute').addEventListener('click', function () {
      WWAudio.unlock();
      var m = WWAudio.toggleMute();
      $('btnMute').textContent = m ? '已静音' : '静音';
      $('btnMute').title = m ? '点击恢复声音' : '静音';
      toast(m ? '已静音' : '已开启声音');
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
      // 切到手动时：若之前手动计数全 0，则用当前自动板子打底，方便微调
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

    $('seatsGrid').addEventListener('click', function (ev) {
      var el = ev.target.closest('.seat.filled.clickable'); if (!el) return;
      seatClick(parseInt(el.getAttribute('data-seat'), 10));
    });
    $('seatsGrid').addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var el = ev.target.closest('.seat.filled.clickable'); if (!el) return;
      ev.preventDefault();
      seatClick(parseInt(el.getAttribute('data-seat'), 10));
    });

    $('flowBody').addEventListener('click', function (ev) {
      var b = ev.target.closest('button[data-flow]'); if (!b || b.disabled) return;
      var f = b.getAttribute('data-flow');
      if (f === 'start') doStart();
      else if (f === 'openSettings') openSettings(null);
      else if (f === 'openSettingsManual') openSettings('manual');
      else if (f === 'copy') copyLink();
      else if (f === 'night_close') doNightClose();
      else if (f === 'open' || f === 'close') doRoleEye(f, b.getAttribute('data-role'), b.getAttribute('data-narr'), b.getAttribute('data-name'));
      else if (f === 'day_break') doDayBreak();
      else if (f === 'peaceful') doPeaceful();
      else if (f === 'announce_dead') doAnnounceDead();
      else if (f === 'speak') doSpeak();
      else if (f === 'vote') doVote();
      else if (f === 'announce_out') doAnnounceOut();
      else if (f === 'next_night') doNextNight();
      else if (f === 'finish_wolf') doFinish('wolf');
      else if (f === 'finish_good') doFinish('good');
      else if (f === 'reveal') doReveal();
      else if (f === 'restart') doRestart();
      else if (f === 'reset') doReset();
    });

    document.addEventListener('visibilitychange', function () { if (!document.hidden) pollOnce(); });
  }

  function init() {
    bindEvents();
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { saved = null; }
    if (saved && saved.roomId && saved.godToken) {
      var btn = $('btnCreate');
      btn.disabled = true; btn.textContent = '正在恢复上次的房间…';
      WWApi.state(saved.roomId, saved.godToken).then(function (j) {
        btn.disabled = false; btn.textContent = '创建房间';
        if (j && j.ok && j.you === 'god' && j.room) {
          H.roomId = saved.roomId; H.godToken = saved.godToken; H.room = j.room;
          H.version = typeof j.version === 'number' ? j.version : null;
          enterMain();
        } else {
          try { localStorage.removeItem(LS_KEY); } catch (e) {}
          showCreate();
        }
      });
    } else {
      showCreate();
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();