/* 狼人杀·面杀版 —— 角色元数据 & 板子预设（上帝端 / 玩家端共用）
 * 角色 key 必须与 server/index.js 的 ROLE_KEYS 一致。
 */
(function () {
  var ROLES = {
    werewolf: {
      key: 'werewolf', name: '狼人', en: 'Werewolf', team: 'wolf',
      card: 'assets/cards/werewolf.webp',
      brief: '每晚与同伴一起睁眼，商议并刀掉一名玩家；白天伪装成好人，混淆视听。',
    },
    white_wolf_king: {
      key: 'white_wolf_king', name: '白狼王', en: 'White Wolf King', team: 'wolf',
      card: 'assets/cards/white_wolf_king.webp',
      brief: '狼人阵营。白天可自爆并带走一名玩家；夜晚与狼人一起睁眼行动。',
    },
    seer: {
      key: 'seer', name: '预言家', en: 'Seer', team: 'good',
      card: 'assets/cards/seer.webp',
      brief: '每晚查验一名玩家，得知其是好人还是狼人，是好人阵营的眼睛。',
    },
    witch: {
      key: 'witch', name: '女巫', en: 'Witch', team: 'good',
      card: 'assets/cards/witch.webp',
      brief: '拥有解药和毒药各一瓶，每晚最多使用一瓶：可救回被刀者，或毒杀一名玩家。',
    },
    hunter: {
      key: 'hunter', name: '猎人', en: 'Hunter', team: 'good',
      card: 'assets/cards/hunter.webp',
      brief: '出局时可开枪带走一名玩家，被女巫毒死时无法开枪。',
    },
    guard: {
      key: 'guard', name: '守卫', en: 'Guard', team: 'good',
      card: 'assets/cards/guard.webp',
      brief: '每晚守护一名玩家使其免受狼人袭击，不能连续两晚守护同一人。',
    },
    knight: {
      key: 'knight', name: '骑士', en: 'Knight', team: 'good',
      card: 'assets/cards/knight.webp',
      brief: '好人阵营。白天投票前可翻牌决斗一名玩家：对方是狼人则对方出局，否则骑士出局。',
    },
    wolf_child: {
      key: 'wolf_child', name: '狼孩子', en: 'Wolf Child', team: 'good',
      card: 'assets/cards/wolf_child.webp',
      brief: '开局属于好人阵营，首夜选择一名榜样；榜样出局后，下一夜变成狼人并加入狼队。',
    },
    villager: {
      key: 'villager', name: '平民', en: 'Villager', team: 'good',
      card: 'assets/cards/villager.webp',
      brief: '没有特殊技能，凭发言与推理找出狼人，用投票把狼人放逐出局。',
    },
  };

  // 上帝端展示顺序 / 手动板子里的角色顺序
  var ORDER = ['werewolf', 'white_wolf_king', 'seer', 'witch', 'hunter', 'guard', 'knight', 'wolf_child', 'villager'];

  // 自动板子：房间人数 -> 角色数组（4 人起为常规板子，2~3 人用于测试）
  var PRESETS = {
    2: ['werewolf', 'villager'],
    3: ['werewolf', 'seer', 'villager'],
    4: ['werewolf', 'seer', 'villager', 'villager'],
    5: ['werewolf', 'werewolf', 'seer', 'villager', 'villager'],
    6: ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager'],
    7: ['werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager'],
    8: ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager', 'villager'],
    9: ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager', 'villager'],
    10: ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager'],
    11: ['werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager'],
    12: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager'],
    13: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager'],
    14: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    15: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    16: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    17: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    18: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    19: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
    20: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'guard', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'],
  };

  var MIN_PLAYERS = 2;
  var MAX_PLAYERS = 20;

  function clampPlayers(n) {
    n = Math.floor(Number(n) || 0);
    if (n < MIN_PLAYERS) return MIN_PLAYERS;
    if (n > MAX_PLAYERS) return MAX_PLAYERS;
    return n;
  }

  function countsOf(arr) {
    var c = {};
    for (var i = 0; i < ORDER.length; i++) c[ORDER[i]] = 0;
    (arr || []).forEach(function (k) { if (c[k] !== undefined) c[k]++; });
    return c;
  }

  /** 人数 -> 自动板子角色数组 */
  function autoRoles(n) {
    return (PRESETS[clampPlayers(n)] || PRESETS[5]).slice();
  }

  /** 人数 -> 自动板子计数表 */
  function autoCounts(n) {
    return countsOf(autoRoles(n));
  }

  /** 手动计数字典 -> 角色数组；总数不等于 n 或含非法角色时返回 null */
  function manualToRoles(manual, n) {
    if (!manual || typeof manual !== 'object') return null;
    var arr = [];
    for (var i = 0; i < ORDER.length; i++) {
      var k = ORDER[i];
      var v = Math.max(0, Math.floor(Number(manual[k]) || 0));
      for (var j = 0; j < v; j++) arr.push(k);
    }
    if (arr.length !== n) return null;
    return arr;
  }

  /** 校验一份角色数组能否作为 n 人局板子（前端预检，服务端还会再校验一次） */
  function checkBoard(roles, n) {
    if (!roles || !roles.length) return { ok: false, reason: '还没有配置板子' };
    if (roles.length !== n) return { ok: false, reason: '角色总数 ' + roles.length + ' ≠ 玩家数 ' + n };
    var wolves = 0;
    for (var i = 0; i < roles.length; i++) {
      if (!ROLES[roles[i]]) return { ok: false, reason: '未知角色：' + roles[i] };
      if (ROLES[roles[i]].team === 'wolf') wolves++;
    }
    if (wolves < 1) return { ok: false, reason: '至少需要 1 名狼人阵营' };
    if (wolves >= roles.length) return { ok: false, reason: '不能全是狼人，至少留 1 名好人' };
    return { ok: true, roles: roles.slice(), counts: countsOf(roles) };
  }

  /** 夜晚睁眼顺序（只列出板子里实际存在的角色） */
  var NIGHT_ORDER = [
    { role: 'werewolf', open: 'wolf_open', close: 'wolf_close' },
    { role: 'white_wolf_king', open: 'wolf_king_open', close: 'wolf_close' },
    { role: 'wolf_child', open: 'wolf_child_open', close: 'wolf_child_close' },
    { role: 'seer', open: 'seer_open', close: 'seer_close' },
    { role: 'witch', open: 'witch_open', close: 'witch_close' },
    { role: 'guard', open: 'guard_open', close: 'guard_close' },
  ];

  function nightSteps(counts) {
    // 狼人与白狼王同时睁眼：只要板子里有任一种狼，就走一次「狼人请睁眼」
    var steps = [];
    var hasWolf = (counts.werewolf || 0) > 0 || (counts.white_wolf_king || 0) > 0;
    if (hasWolf) steps.push({ role: 'werewolf', open: 'wolf_open', close: 'wolf_close', label: (counts.white_wolf_king ? '狼人 / 白狼王' : '狼人') });
    for (var i = 2; i < NIGHT_ORDER.length; i++) {
      var s = NIGHT_ORDER[i];
      if ((counts[s.role] || 0) > 0) steps.push(s);
    }
    return steps;
  }

  /** 按当前板子构成生成双方获胜规则说明（标准屠边） */
  function winRuleText(counts) {
    var c = counts || {};
    var num = function (k) { return Math.max(0, Math.floor(Number(c[k]) || 0)); };
    var gods = num('seer') + num('witch') + num('hunter') + num('guard') + num('knight') + num('wolf_child');
    var villagers = num('villager');
    var good = '所有狼人阵营出局（含白狼王；狼孩子变狼后计入狼人阵营）。';
    var wolf;
    if (villagers > 0 && gods > 0) {
      wolf = '屠边：所有平民（' + villagers + ' 人）出局，或所有神职/特殊（' + gods + ' 人）出局。';
    } else if (villagers > 0) {
      wolf = '屠边：所有平民（' + villagers + ' 人）出局即获胜（本板无神职）。';
    } else if (gods > 0) {
      wolf = '屠边：所有神职/特殊（' + gods + ' 人）出局即获胜（本板无平民）。';
    } else {
      wolf = '消灭全部好人即获胜。';
    }
    return { good: good, wolf: wolf };
  }

  window.WW = window.WW || {};
  window.WW.ROLES = ROLES;
  window.WW.ROLE_ORDER = ORDER;
  window.WW.NIGHT_ORDER = NIGHT_ORDER;
  window.WW.MIN_PLAYERS = MIN_PLAYERS;
  window.WW.MAX_PLAYERS = MAX_PLAYERS;
  window.WW.autoRoles = autoRoles;
  window.WW.autoCounts = autoCounts;
  window.WW.manualToRoles = manualToRoles;
  window.WW.countsOf = countsOf;
  window.WW.checkBoard = checkBoard;
  window.WW.nightSteps = nightSteps;
  window.WW.clampPlayers = clampPlayers;
  window.WW.winRuleText = winRuleText;
})();