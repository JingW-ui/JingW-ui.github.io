'use strict';

/* 运行：node tests/flow_test.js（不依赖浏览器/第三方包） */
const assert = require('assert');
global.window = global;
require('../js/flow.js');
const F = global.WWFlow;

const counts = {
  werewolf: 2, seer: 1, witch: 1, guard: 1, hunter: 1, knight: 1, wolf_child: 1, villager: 2,
};
const players = [
  { seat: 1, role: 'werewolf', alive: true },
  { seat: 2, role: 'werewolf', alive: true },
  { seat: 3, role: 'seer', alive: true },
  { seat: 4, role: 'witch', alive: true },
  { seat: 5, role: 'guard', alive: true },
  { seat: 6, role: 'hunter', alive: true },
  { seat: 7, role: 'knight', alive: true },
  { seat: 8, role: 'wolf_child', alive: true },
  { seat: 9, role: 'villager', alive: true },
  { seat: 10, role: 'villager', alive: true },
];
const clone = (o) => JSON.parse(JSON.stringify(o));

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('ok - ' + name);
}

test('模板名与默认顺序', () => {
  assert.strictEqual(F.templateName(counts), '骑士·狼孩子 · 预女猎守');
  assert.strictEqual(F.templateName({ werewolf: 1, villager: 1 }), '基础');
  const g = F.initial(counts);
  assert.strictEqual(g.rules.order, 'guard_first');
  assert.strictEqual(F.orderText(counts, g.rules), '守卫 → 狼队 → 狼孩子 → 预言家 → 女巫');
  g.rules.order = 'wolf_first';
  assert.strictEqual(F.orderText(counts, g.rules), '狼队 → 狼孩子 → 女巫 → 预言家 → 守卫');
});

test('夜晚步骤顺序与角色过滤', () => {
  const g = F.initial(counts);
  const steps = F.buildSteps(counts, g, players);
  const texts = steps.map((s) => s.text);
  assert.ok(texts.indexOf('守卫请睁眼') < texts.indexOf('狼人请睁眼'));
  assert.ok(texts.indexOf('狼人请闭眼') < texts.indexOf('狼孩子请睁眼'));
  assert.ok(texts.indexOf('狼孩子请闭眼') < texts.indexOf('预言家请睁眼'));
  assert.ok(texts.indexOf('预言家请闭眼') < texts.indexOf('女巫请睁眼'));
  assert.ok(!steps.some((s) => s.role === 'hunter'));
  assert.ok(texts.indexOf('骑士可发动决斗') > texts.indexOf('请发言'));
  assert.ok(texts.indexOf('骑士可发动决斗') < texts.indexOf('请投票'));

  const aliveWithoutSeerGuard = players.filter((p) => p.seat !== 3 && p.seat !== 5);
  const texts2 = F.buildSteps(counts, g, aliveWithoutSeerGuard).map((s) => s.text);
  assert.ok(!texts2.includes('守卫请睁眼'));
  assert.ok(!texts2.includes('预言家请睁眼'));
  assert.ok(texts2.includes('女巫请睁眼'));
});

test('狼刀与守卫结算 / 平安夜与猎人提示', () => {
  const g = F.initial(counts);
  g.cur.wolfDone = true; g.cur.wolfTarget = 6;
  let out = F.resolveDawn(g, players);
  assert.deepStrictEqual(out.deaths, [6]);
  assert.strictEqual(out.text, '昨晚 6 号倒牌');
  assert.ok(out.notes.some((n) => n.includes('6 号是猎人，可开枪')));

  const g2 = F.initial(counts);
  g2.cur.guardDone = true; g2.cur.guardTarget = 9;
  g2.cur.wolfDone = true; g2.cur.wolfTarget = 9;
  out = F.resolveDawn(g2, players);
  assert.deepStrictEqual(out.deaths, []);
  assert.strictEqual(out.text, '昨晚是平安夜');
  assert.strictEqual(g2.lastGuard.seat, 9);
});

test('同守同救默认存活，村规开启后死亡', () => {
  const g = F.initial(counts);
  g.cur.guardDone = true; g.cur.guardTarget = 9;
  g.cur.wolfDone = true; g.cur.wolfTarget = 9;
  g.cur.witchDone = true; g.cur.witchSave = true;
  let out = F.resolveDawn(g, players);
  assert.deepStrictEqual(out.deaths, []);
  assert.strictEqual(g.potions.antidote, false);
  assert.strictEqual(g.potions.poison, true);

  const g2 = F.initial(counts);
  g2.rules.sameGuardSaveDies = true;
  Object.assign(g2.cur, { guardDone: true, guardTarget: 9, wolfDone: true, wolfTarget: 9, witchDone: true, witchSave: true });
  out = F.resolveDawn(g2, players);
  assert.deepStrictEqual(out.deaths, [9]);
  assert.strictEqual(g2.potions.antidote, false);
});

test('毒药不怕守卫、每晚最多一瓶、毒猎不能开枪', () => {
  const g = F.initial(counts);
  Object.assign(g.cur, {
    guardDone: true, guardTarget: 6,
    wolfDone: true, wolfTarget: 4,
    witchDone: true, witchSave: false, witchPoison: 6,
  });
  const out = F.resolveDawn(g, players);
  assert.deepStrictEqual(out.deaths, [4, 6]);
  assert.ok(out.notes.some((n) => n.includes('6 号是猎人，被毒出局不能开枪')));
  assert.strictEqual(g.potions.poison, false);

  const g2 = F.initial(counts);
  Object.assign(g2.cur, { wolfDone: true, wolfTarget: 9, witchDone: true, witchSave: true, witchPoison: 6 });
  const out2 = F.resolveDawn(g2, players);
  assert.deepStrictEqual(out2.deaths, []);
  assert.strictEqual(g2.potions.poison, true);
});

test('女巫不可自救时引擎也拦截自救', () => {
  const g = F.initial(counts);
  g.rules.witchSelfSave = false;
  Object.assign(g.cur, { wolfDone: true, wolfTarget: 4, witchDone: true, witchSave: true });
  const out = F.resolveDawn(g, players);
  assert.deepStrictEqual(out.deaths, [4]);
  assert.strictEqual(g.potions.antidote, true);
  assert.strictEqual(g.dawn.saved, false);
});

test('天亮结算幂等', () => {
  const g = F.initial(counts);
  Object.assign(g.cur, { wolfDone: true, wolfTarget: 9, witchDone: true, witchSave: true });
  const a = F.resolveDawn(g, players);
  const b = F.resolveDawn(g, players);
  assert.strictEqual(a.newlyResolved, true);
  assert.strictEqual(b.newlyResolved, false);
  assert.deepStrictEqual(a.deaths, []);
  assert.strictEqual(g.history.length, 1);
});

test('未行动动作在下一步前记为明确空过', () => {
  const g = F.initial(counts);
  const steps = F.buildSteps(counts, g, players);
  F.completeStepIfNeeded(g, steps.find((s) => s.key === 'open:guard'));
  assert.strictEqual(g.cur.guardDone, true);
  assert.strictEqual(g.cur.guardTarget, null);
  F.completeStepIfNeeded(g, steps.find((s) => s.key === 'open:wolf_child'));
  assert.strictEqual(g.wolfChild.decidedRound, 1);
});

test('狼孩子榜样出局后下一夜入狼队，预言家视角同步变化', () => {
  const g = F.initial(counts);
  assert.strictEqual(F.seerResultFor(g, players, 1), 'wolf');
  assert.strictEqual(F.seerResultFor(g, players, 8), 'good');
  g.wolfChild.model = 9;
  g.cur.wolfDone = true; g.cur.wolfTarget = 9;
  const out = F.resolveDawn(g, players);
  assert.deepStrictEqual(out.deaths, [9]);
  assert.strictEqual(g.wolfChild.turned, true);
  assert.strictEqual(F.seerResultFor(g, players, 8), 'wolf');
  assert.strictEqual(F.isWolfNow(g, players[7]), true);

  const onlyChildAndGood = players.filter((p) => p.role !== 'werewolf');
  const texts = F.buildSteps(counts, g, onlyChildAndGood).map((s) => s.text);
  assert.ok(texts.includes('狼人请睁眼'));
  assert.ok(!texts.includes('狼孩子请睁眼'));
});

test('骑士决斗结算与榜样变狼', () => {
  const g = F.initial(counts);
  F.resolveDawn(g, players);
  let out = F.knightDuel(g, players, 1);
  assert.strictEqual(out.result, 'win');
  assert.deepStrictEqual(out.deaths, [1]);
  assert.ok(g.day.knightDone);
  assert.ok(g.history[0].duel);

  const g2 = F.initial(counts);
  F.resolveDawn(g2, players);
  assert.strictEqual(F.knightDuel(g2, players, 7), null);
  out = F.knightDuel(g2, players, 9);
  assert.strictEqual(out.result, 'lose');
  assert.deepStrictEqual(out.deaths, [7]);

  const g3 = F.initial(counts);
  g3.wolfChild.model = 1;
  g3.wolfChild.turned = false;
  F.resolveDawn(g3, players);
  out = F.knightDuel(g3, players, 1);
  assert.deepStrictEqual(out.deaths, [1]);
  assert.strictEqual(g3.wolfChild.turned, true);
});

test('normalize 兼容旧 game 与 20 人自动板子', () => {
  const g = F.normalize({ round: 2, template: '旧' }, counts);
  assert.strictEqual(g.rules.order, 'guard_first');
  assert.strictEqual(g.round, 2);
  const roles = ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf', 'werewolf',
    'seer', 'witch', 'hunter', 'guard',
    'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager', 'villager'];
  const c = {};
  roles.forEach((r) => { c[r] = (c[r] || 0) + 1; });
  const p20 = roles.map((r, i) => ({ seat: i + 1, role: r, alive: true }));
  const g20 = F.initial(c);
  const steps = F.buildSteps(c, g20, p20);
  assert.strictEqual(steps[0].text, '天黑请闭眼');
  assert.strictEqual(steps[steps.length - 1].text, '请投票');
  assert.ok(steps.some((s) => s.action === 'guard'));
  assert.strictEqual(clone(g20).round, 1);
});

test('动作步骤未选目标/空过时不允许下一步，结算后不可回退', () => {
  const g = F.initial(counts);
  const steps = F.buildSteps(counts, g, players);
  const guardStep = steps.find((s) => s.action === 'guard');
  assert.strictEqual(F.stepResolved(g, guardStep, players), false);
  g.cur.guardDone = true;
  g.cur.guardTarget = null;
  assert.strictEqual(F.stepResolved(g, guardStep, players), true);
  g.cur.guardDone = false;
  g.cur.wolfDone = true;
  g.cur.wolfTarget = 3;
  assert.strictEqual(F.stepResolved(g, steps.find((s) => s.action === 'wolf'), players), true);
  assert.strictEqual(F.stepResolved(g, steps.find((s) => s.action === 'seer'), players), false);
  // 骑士出局后该步骤自动视为完成
  const deadKnight = players.map((p) => p.role === 'knight' ? Object.assign({}, p, { alive: false }) : p);
  assert.strictEqual(F.stepResolved(g, { phase: 'day', action: 'knight' }, deadKnight), true);
  assert.strictEqual(F.stepResolved(g, { phase: 'day', action: 'knight' }, players), false);
  // 天亮结算后夜间步骤锁定，不能回退修改
  F.resolveDawn(g, players);
  assert.strictEqual(F.nightLocked(g), true);
  assert.strictEqual(F.stepResolved(g, steps.find((s) => s.action === 'seer'), players), true);
});

console.log('\n' + passed + ' JavaScript flow tests passed.');