/* 狼人杀·面杀版 —— 上帝端流程引擎（网页端与 Flutter 端规则保持一致）
 * 负责：板型模板、夜晚顺序、夜间目标/结果记录、天亮自动结算、骑士决斗结算。
 * 所有函数只操作普通 JS 对象；不直接读写 DOM 或网络。
 */
(function () {
  'use strict';

  function has(counts, k) { return !!((counts || {})[k] > 0); }

  function templateName(counts) {
    counts = counts || {};
    var core = [];
    if (has(counts, 'seer')) core.push('预');
    if (has(counts, 'witch')) core.push('女');
    if (has(counts, 'hunter')) core.push('猎');
    if (has(counts, 'guard')) core.push('守');
    var extra = [];
    if (has(counts, 'white_wolf_king')) extra.push('白狼王');
    if (has(counts, 'knight')) extra.push('骑士');
    if (has(counts, 'wolf_child')) extra.push('狼孩子');
    var base = core.length ? core.join('') : '基础';
    return (extra.length ? extra.join('·') + ' · ' : '') + base;
  }

  function defaultOrder(counts) {
    return has(counts, 'guard') ? 'guard_first' : 'wolf_first';
  }

  function orderText(counts, rules) {
    counts = counts || {};
    var order = (rules && rules.order) || defaultOrder(counts);
    var slots = order === 'guard_first'
      ? ['guard', 'wolf', 'wolf_child', 'seer', 'witch']
      : ['wolf', 'wolf_child', 'witch', 'seer', 'guard'];
    var names = { guard: '守卫', wolf: '狼队', wolf_child: '狼孩子', seer: '预言家', witch: '女巫' };
    var out = [];
    for (var i = 0; i < slots.length; i++) {
      var k = slots[i];
      if (k === 'guard' && !has(counts, 'guard')) continue;
      if (k === 'wolf' && !(has(counts, 'werewolf') || has(counts, 'white_wolf_king') || has(counts, 'wolf_child'))) continue;
      if (k === 'wolf_child' && !has(counts, 'wolf_child')) continue;
      if (k === 'seer' && !has(counts, 'seer')) continue;
      if (k === 'witch' && !has(counts, 'witch')) continue;
      out.push(names[k]);
    }
    return out.join(' → ') || '无夜晚角色';
  }

  function emptyCur(g) {
    var wc = g.wolfChild || { model: null, turned: false, decidedRound: 0 };
    return {
      guardDone: false, guardTarget: null,
      wolfDone: false, wolfTarget: null,
      wolfChildDone: !!(wc.model != null || wc.decidedRound > 0),
      seerDone: false, seerTarget: null, seerResult: null,
      witchDone: false, witchSave: false, witchPoison: null,
    };
  }

  function initial(counts) {
    counts = counts || {};
    var g = {
      v: 1,
      template: templateName(counts),
      rules: {
        order: defaultOrder(counts),
        witchSelfSave: true,
        sameGuardSaveDies: false,
      },
      round: 1,
      potions: { antidote: true, poison: true },
      wolfChild: { model: null, turned: false, decidedRound: 0 },
      lastGuard: { round: 0, seat: null },
      cur: null,
      checks: [],
      dawn: { round: 0, deaths: [], text: '', resolved: false, notes: [] },
      day: emptyDay(1),
      history: [],
    };
    g.cur = emptyCur(g);
    return g;
  }

  function emptyDay(round) {
    return { round: round || 1, knightDone: false, knightTarget: null, knightResult: null, knightDeaths: [] };
  }

  /* 兼容旧房间（升级前没有 game 字段）或字段缺省的 game */
  function normalize(game, counts, round) {
    if (!game || typeof game !== 'object') return initial(counts);
    if (!game.rules) game.rules = { order: defaultOrder(counts), witchSelfSave: true, sameGuardSaveDies: false };
    if (!game.rules.order) game.rules.order = defaultOrder(counts);
    if (typeof game.rules.witchSelfSave !== 'boolean') game.rules.witchSelfSave = true;
    if (typeof game.rules.sameGuardSaveDies !== 'boolean') game.rules.sameGuardSaveDies = false;
    if (!game.template) game.template = templateName(counts);
    if (!game.potions) game.potions = { antidote: true, poison: true };
    if (!game.wolfChild) game.wolfChild = { model: null, turned: false, decidedRound: 0 };
    if (game.wolfChild.decidedRound === undefined) game.wolfChild.decidedRound = game.wolfChild.turned ? 1 : 0;
    if (!game.lastGuard) game.lastGuard = { round: 0, seat: null };
    if (!game.cur) game.cur = emptyCur(game);
    if (!Array.isArray(game.checks)) game.checks = [];
    if (!game.dawn) game.dawn = { round: 0, deaths: [], text: '', resolved: false, notes: [] };
    if (!game.day) game.day = emptyDay(game.round || round || 1);
    if (!Array.isArray(game.history)) game.history = [];
    if (round) game.round = round;
    return game;
  }

  function resetNight(game, round) {
    game.round = round;
    game.cur = emptyCur(game);
    game.day = emptyDay(round);
  }

  function nightLocked(game, round) {
    var r = round || game.round;
    return !!(game.dawn && game.dawn.resolved && game.dawn.round === r);
  }

  /* 当前动作步骤是否已完成（必须选目标或明确点空过/不发动，才允许下一步） */
  function stepResolved(game, step, players) {
    if (!game || !step || !step.action) return true;
    var a = step.action;
    var c = game.cur || {};
    if (step.phase === 'night') {
      if (nightLocked(game)) return true;
      if (a === 'guard') return !!c.guardDone;
      if (a === 'wolf') return !!c.wolfDone;
      if (a === 'wolf_child') return !!(c.wolfChildDone || (game.wolfChild && (game.wolfChild.model != null || game.wolfChild.decidedRound > 0)));
      if (a === 'seer') return !!c.seerDone;
      if (a === 'witch') return !!c.witchDone;
    }
    if (a === 'knight') {
      if (game.day && game.day.round === game.round && game.day.knightDone) return true;
      var hasKnight = (players || []).some(function (p) { return p.alive !== false && p.role === 'knight'; });
      return !hasKnight;
    }
    return true;
  }

  function isWolfNow(game, p) {
    if (!p || !p.role) return false;
    if (p.role === 'werewolf' || p.role === 'white_wolf_king') return true;
    if (p.role === 'wolf_child' && game.wolfChild && game.wolfChild.turned) return true;
    return false;
  }

  function seerResultFor(game, players, seat) {
    var p = (players || []).filter(function (x) { return x.seat === seat; })[0];
    return isWolfNow(game, p) ? 'wolf' : 'good';
  }

  function aliveRoles(players, counts) {
    var set = {};
    var any = false;
    (players || []).forEach(function (p) {
      if (p.alive !== false && p.role) { set[p.role] = true; any = true; }
    });
    if (!any) {
      Object.keys(counts || {}).forEach(function (k) { if ((counts[k] || 0) > 0) set[k] = true; });
    }
    return set;
  }

  function actionHint(action) {
    if (action === 'wolf') return '请选择你要刀的玩家';
    if (action === 'wolf_child') return '请选择一名玩家作为你的榜样';
    if (action === 'seer') return '请选择你要查验的玩家或对象';
    if (action === 'witch') return '请选择是否使用解药或毒药';
    if (action === 'guard') return '请选择今晚你要守护的玩家';
    if (action === 'knight') return '可选择是否发动决斗，并指定一名玩家';
    if (action === 'speak') return '按顺序依次发言，说明你的判断和怀疑';
    if (action === 'vote') return '所有存活玩家同时投票，放逐一名玩家';
    return '';
  }
  function actionNarr(action) {
    if (action === 'wolf') return 'wolf_action';
    if (action === 'wolf_child') return 'wolf_child_action';
    if (action === 'seer') return 'seer_action';
    if (action === 'witch') return 'witch_action';
    if (action === 'guard') return 'guard_action';
    if (action === 'knight') return 'knight_action';
    return '';
  }

  function buildSteps(counts, game, players) {
    counts = counts || {};
    var g = game || initial(counts);
    var alive = aliveRoles(players, counts);
    var steps = [];
    steps.push({ key: 'night_close', text: '天黑请闭眼', narr: 'night_close', phase: 'night' });

    function addRole(role, openKey, closeKey, action, label) {
      steps.push({
        key: 'open:' + role, role: role, action: action, text: label + '请睁眼',
        sub: actionHint(action), narr: openKey, actionNarr: actionNarr(action), phase: 'night'
      });
      steps.push({ key: 'close:' + role, role: role, text: label + '请闭眼', narr: closeKey, phase: 'night' });
    }

    var turnedChild = !!(g.wolfChild && g.wolfChild.turned);
    var hasWolf = !!alive.werewolf || !!alive.white_wolf_king || (turnedChild && !!alive.wolf_child);
    var slots = g.rules.order === 'guard_first'
      ? ['guard', 'wolf', 'wolf_child', 'seer', 'witch']
      : ['wolf', 'wolf_child', 'witch', 'seer', 'guard'];

    slots.forEach(function (slot) {
      if (slot === 'guard') {
        if (!alive.guard) return;
        addRole('guard', 'guard_open', 'guard_close', 'guard', '守卫');
      } else if (slot === 'wolf') {
        if (!hasWolf) return;
        var wolfLabel = (counts.white_wolf_king || 0) > 0 ? '狼人 / 白狼王' : '狼人';
        addRole('werewolf', 'wolf_open', 'wolf_close', 'wolf', wolfLabel);
      } else if (slot === 'wolf_child') {
        if (!alive.wolf_child || turnedChild) return;
        addRole('wolf_child', 'wolf_child_open', 'wolf_child_close', 'wolf_child', '狼孩子');
      } else if (slot === 'seer') {
        if (!alive.seer) return;
        addRole('seer', 'seer_open', 'seer_close', 'seer', '预言家');
      } else if (slot === 'witch') {
        if (!alive.witch) return;
        addRole('witch', 'witch_open', 'witch_close', 'witch', '女巫');
      }
    });

    // 天亮结算与昨晚结果合并为同一屏，由天亮面板展示并在播报时连读
    steps.push({ key: 'day_break', text: '天亮了', narr: 'day_break', phase: 'day' });
    steps.push({ key: 'speak', action: 'speak', text: '请发言', sub: actionHint('speak'), narr: 'speak', phase: 'day' });
    if ((counts.knight || 0) > 0) {
      steps.push({
        key: 'knight_duel', role: 'knight', action: 'knight', text: '骑士可发动决斗',
        sub: actionHint('knight'), narr: 'knight_duel', actionNarr: actionNarr('knight'), phase: 'day'
      });
    }
    steps.push({ key: 'vote', action: 'vote', text: '请投票', sub: actionHint('vote'), narr: 'vote', phase: 'day' });
    return steps;
  }

  /* 切到下一步前，把当前动作步骤里没选的项明确记为“空过” */
  function completeStepIfNeeded(game, step) {
    if (!step || !step.action) return;
    var c = game.cur;
    if (step.phase === 'night') {
      if (nightLocked(game)) return;
      if (step.action === 'guard') c.guardDone = true;
      else if (step.action === 'wolf') c.wolfDone = true;
      else if (step.action === 'wolf_child') {
        c.wolfChildDone = true;
        if (!game.wolfChild.decidedRound) game.wolfChild.decidedRound = game.round;
      } else if (step.action === 'seer') c.seerDone = true;
      else if (step.action === 'witch') c.witchDone = true;
    } else if (step.action === 'knight') {
      if (!game.day || game.day.round !== game.round) game.day = emptyDay(game.round);
      game.day.knightDone = true;
    }
  }

  function wolfChildModelSeat(players) {
    var p = (players || []).filter(function (x) { return x.alive !== false && x.role === 'wolf_child'; })[0];
    return p ? p.seat : null;
  }

  function resolveDawn(game, players, round) {
    if (round) game.round = round;
    if (game.dawn && game.dawn.resolved && game.dawn.round === game.round) {
      return {
        deaths: (game.dawn.deaths || []).slice(),
        newlyResolved: false,
        text: game.dawn.text || '',
        notes: (game.dawn.notes || []).slice(),
      };
    }
    var c = game.cur;
    var wolfTarget = c.wolfTarget != null ? c.wolfTarget : null;
    var guardTarget = c.guardTarget != null ? c.guardTarget : null;
    var guarded = wolfTarget != null && guardTarget === wolfTarget;
    var witchSeat = null;
    (players || []).forEach(function (p) {
      if (witchSeat == null && p.alive !== false && p.role === 'witch') witchSeat = p.seat;
    });
    var selfSaveBlocked = wolfTarget != null && witchSeat === wolfTarget && !game.rules.witchSelfSave;
    var saved = !!(wolfTarget != null && c.witchSave && game.potions.antidote && !selfSaveBlocked);
    // 女巫每晚最多用一瓶：解药生效时忽略毒药字段；没有解药库存也不能救人。
    var poisonSeat = (!c.witchSave && c.witchPoison != null && game.potions.poison) ? c.witchPoison : null;
    var wolfDies = false;
    var notes = [];
    if (wolfTarget != null) {
      if (guarded && saved) wolfDies = !!game.rules.sameGuardSaveDies;
      else if (guarded || saved) wolfDies = false;
      else wolfDies = true;
      if (!wolfDies) {
        if (guarded && saved) notes.push('狼队刀口 ' + wolfTarget + ' 号同守同救，存活');
        else if (guarded) notes.push('狼队刀口 ' + wolfTarget + ' 号被守卫守住');
        else notes.push('狼队刀口 ' + wolfTarget + ' 号被女巫救回');
      }
    } else {
      notes.push('狼队本夜空刀');
    }
    var deadSet = {};
    if (wolfDies) deadSet[wolfTarget] = true;
    if (poisonSeat != null) {
      deadSet[poisonSeat] = true;
      notes.push('女巫使用毒药：' + poisonSeat + ' 号');
    }
    var deaths = Object.keys(deadSet).map(function (k) { return Number(k); }).sort(function (a, b) { return a - b; });
    var text = deaths.length
      ? ('昨晚 ' + deaths.join('、') + ' 号倒牌')
      : '昨晚是平安夜';

    // 猎人出局提示（不改变生死，供上帝白天处理开枪）
    for (var i = 0; i < deaths.length; i++) {
      var d = deaths[i];
      var dp = (players || []).filter(function (x) { return x.seat === d; })[0];
      if (dp && dp.role === 'hunter') {
        if (poisonSeat === d) notes.push(d + ' 号是猎人，被毒出局不能开枪');
        else notes.push(d + ' 号是猎人，可开枪带走一名玩家');
      }
    }

    // 狼孩子：榜样出局后下一夜入狼队
    var childTurned = false;
    if (game.wolfChild && game.wolfChild.model != null && !game.wolfChild.turned && deadSet[game.wolfChild.model]) {
      game.wolfChild.turned = true;
      childTurned = true;
      notes.push('狼孩子榜样 ' + game.wolfChild.model + ' 号出局，下一夜加入狼队');
    }

    if (saved) game.potions.antidote = false;
    if (poisonSeat != null) game.potions.poison = false;
    game.lastGuard = { round: game.round, seat: guardTarget };

    game.dawn = {
      round: game.round,
      deaths: deaths.slice(),
      text: text,
      resolved: true,
      saved: saved,
      guarded: guarded,
      poisoned: poisonSeat,
      wolfTarget: wolfTarget,
      guardTarget: guardTarget,
      wolfChildTurned: childTurned,
      notes: notes,
    };

    // 写入/更新本夜历史
    game.history = (game.history || []).filter(function (h) { return h.round !== game.round; });
    game.history.push({
      round: game.round,
      wolfTarget: wolfTarget,
      guardTarget: guardTarget,
      saved: saved,
      guarded: guarded,
      poisoned: poisonSeat,
      deaths: deaths.slice(),
      text: text,
      notes: notes.slice(),
    });
    game.history.sort(function (a, b) { return a.round - b.round; });

    return { deaths: deaths.slice(), newlyResolved: true, text: text, notes: notes.slice() };
  }

  function markWolfChildIfModelDied(game, deaths) {
    if (!game.wolfChild || game.wolfChild.turned || game.wolfChild.model == null) return false;
    if ((deaths || []).indexOf(game.wolfChild.model) >= 0) {
      game.wolfChild.turned = true;
      return true;
    }
    return false;
  }

  /* 白天骑士翻牌决斗：返回 null 表示不可发动，否则返回结果（含出局座位） */
  function knightDuel(game, players, targetSeat) {
    var knight = (players || []).filter(function (p) { return p.alive !== false && p.role === 'knight'; })[0];
    if (!knight) return null;
    var target = (players || []).filter(function (p) { return p.alive !== false && p.seat === targetSeat; })[0];
    if (!target || target.seat === knight.seat) return null;
    var isWolf = isWolfNow(game, target);
    var deaths = isWolf ? [target.seat] : [knight.seat];
    if (!game.day || game.day.round !== game.round) game.day = emptyDay(game.round);
    game.day = {
      round: game.round,
      knightDone: true,
      knightTarget: target.seat,
      knightResult: isWolf ? 'win' : 'lose',
      knightDeaths: deaths.slice(),
    };
    var turned = markWolfChildIfModelDied(game, deaths);
    var entry = null;
    for (var i = 0; i < (game.history || []).length; i++) {
      if (game.history[i].round === game.round) { entry = game.history[i]; break; }
    }
    if (entry) {
      entry.duel = {
        target: target.seat,
        result: isWolf ? 'win' : 'lose',
        deaths: deaths.slice(),
      };
    }
    return { deaths: deaths.slice(), result: isWolf ? 'win' : 'lose', target: target.seat, knightSeat: knight.seat, wolfChildTurned: turned };
  }

  function historySummary(game) {
    var out = [];
    (game.history || []).forEach(function (h) {
      out.push('第 ' + h.round + ' 夜：' + h.text);
    });
    return out;
  }

  /* 历史主要节点：按回合汇总每夜行动、天亮结果与骑士决斗，用于上帝端回溯 */
  function historyNodes(game, players) {
    var g = game || {};
    players = players || [];
    var out = [];
    var checks = g.checks || [];
    var histByRound = {};
    var maxRound = g.round || 1;
    (g.history || []).forEach(function (h) {
      histByRound[h.round] = h;
      if (h.round > maxRound) maxRound = h.round;
    });
    function boardHas(role) {
      return players.some(function (p) { return p.role === role; });
    }
    for (var r = 1; r <= maxRound; r++) {
      var h = histByRound[r];
      var live = !h && r === (g.round || 1);
      if (!h && !live) continue;
      var c = g.cur || {};
      var nodes = [];
      function add(role, label, value, detail) {
        nodes.push({ round: r, phase: 'night', role: role, label: label, value: value, detail: detail || '' });
      }
      var guardTarget = h ? h.guardTarget : (c.guardDone ? c.guardTarget : null);
      if (guardTarget != null) add('guard', '守卫', '守护 ' + guardTarget + ' 号');
      var wolfDone = h ? true : !!c.wolfDone;
      if (wolfDone) {
        var wt = h ? h.wolfTarget : c.wolfTarget;
        add('wolf', '狼队', wt != null ? '袭击 ' + wt + ' 号' : '空刀');
      }
      if (g.wolfChild && g.wolfChild.decidedRound === r) {
        add('wolf_child', '狼孩子', g.wolfChild.model != null ? '榜样 ' + g.wolfChild.model + ' 号' : '未选榜样');
      }
      var chk = checks.filter(function (x) { return x.round === r; })[0];
      if (chk && chk.seat != null) {
        add('seer', '预言家', '查验 ' + chk.seat + ' 号 · ' + (chk.result === 'wolf' ? '狼人' : '好人'));
      } else if (live && c.seerDone && c.seerTarget != null) {
        add('seer', '预言家', '查验 ' + c.seerTarget + ' 号 · ' + (c.seerResult === 'wolf' ? '狼人' : '好人'));
      }
      var witchHas = boardHas('witch') || (h && (h.saved || h.poisoned != null)) || (live && c.witchDone && (c.witchSave || c.witchPoison != null));
      if (witchHas) {
        var wv = '';
        if (h) {
          if (h.saved && h.wolfTarget != null) wv = '解药救 ' + h.wolfTarget + ' 号';
          else if (h.poisoned != null) wv = '毒药 ' + h.poisoned + ' 号';
          else if (boardHas('witch')) wv = '不用药';
        } else if (c.witchDone) {
          if (c.witchSave && c.wolfTarget != null) wv = '解药救 ' + c.wolfTarget + ' 号';
          else if (!c.witchSave && c.witchPoison != null) wv = '毒药 ' + c.witchPoison + ' 号';
          else wv = '不用药';
        }
        if (wv) add('witch', '女巫', wv);
      }
      if (h) {
        nodes.push({
          round: r, phase: 'dawn', role: 'dawn', label: '天亮',
          value: h.text || '', detail: (h.notes || []).join(' · '),
        });
      }
      var duel = h && h.duel;
      if (!duel && g.day && g.day.round === r && g.day.knightDone && g.day.knightTarget != null) {
        duel = { target: g.day.knightTarget, result: g.day.knightResult };
      }
      if (duel) {
        nodes.push({
          round: r, phase: 'day', role: 'knight', label: '骑士',
          value: '决斗 ' + duel.target + ' 号 · ' + (duel.result === 'win' ? '对方出局' : '骑士出局'), detail: '',
        });
      }
      for (var i = 0; i < nodes.length; i++) out.push(nodes[i]);
    }
    return out;
  }

  window.WWFlow = {
    initial: initial,
    normalize: normalize,
    templateName: templateName,
    defaultOrder: defaultOrder,
    orderText: orderText,
    resetNight: resetNight,
    nightLocked: nightLocked,
    stepResolved: stepResolved,
    isWolfNow: isWolfNow,
    seerResultFor: seerResultFor,
    buildSteps: buildSteps,
    completeStepIfNeeded: completeStepIfNeeded,
    resolveDawn: resolveDawn,
    markWolfChildIfModelDied: markWolfChildIfModelDied,
    knightDuel: knightDuel,
    wolfChildModelSeat: wolfChildModelSeat,
    historySummary: historySummary,
    historyNodes: historyNodes,
  };
})();