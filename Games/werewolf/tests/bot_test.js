'use strict';

/**
 * 人机（排练/补位）、重开房间跟随、板子胜负规则文案 的本地测试：
 *   node tests/bot_test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const server = require('../server/index.js');
const { apiCreate, apiJoin, apiAction, apiState } = server.__test;
const TableStore = require('../server/node_modules/tablestore');
const Long = TableStore.Long;

function makeFakeClient() {
  const rows = new Map();
  return {
    rows,
    async getRow(params) {
      const id = params.primaryKey[0].roomId;
      const row = rows.get(id);
      if (!row) return { row: null };
      return {
        row: {
          attributes: [
            { columnName: 'doc', columnValue: row.doc },
            { columnName: 'version', columnValue: Long.fromNumber(row.version) },
          ],
        },
      };
    },
    async putRow(params) {
      const id = params.primaryKey[0].roomId;
      const exists = rows.has(id);
      const cond = params.condition && params.condition.rowExistenceExpectation;
      if (cond === TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST && exists) throw new Error('OTSConditionCheckFail');
      if (cond === TableStore.RowExistenceExpectation.EXPECT_EXIST && !exists) throw new Error('OTSConditionCheckFail');
      const doc = params.attributeColumns[0].doc;
      const version = Number(params.attributeColumns[1].version.toString());
      rows.set(id, { doc, version });
      return {};
    },
  };
}

async function main() {
  const client = makeFakeClient();
  const created = await apiCreate(client, { hostName: '上帝', room: '6688' });
  assert.ok(created.ok, 'create room');
  const roomId = created.roomId;
  const godToken = created.godToken;

  // 1) 添加人机：自动命名、占最小空座、isBot 标记
  let added = await apiAction(client, { room: roomId, token: godToken, action: 'addBots', count: 2 });
  assert.ok(added.ok && added.added === 2, 'addBots should add 2');
  assert.deepStrictEqual(added.room.players.map((p) => p.name), ['人机1', '人机2']);
  assert.ok(added.room.players.every((p) => p.isBot === true));
  assert.deepStrictEqual(added.room.players.map((p) => p.seat), [1, 2]);

  // 真人入座后不与后续人机重名，且人机可被点击移出
  const p1 = await apiJoin(client, { room: roomId, name: '甲' });
  assert.ok(p1.ok && p1.seat === 3, 'human joins next seat');
  let view = await apiState(client, { room: roomId, token: p1.playerToken });
  assert.ok(view.ok && view.room.players.some((p) => p.name === '人机1' && p.isBot));
  assert.strictEqual(view.room.maxPlayers, 20, 'player view exposes maxPlayers');

  let kicked = await apiAction(client, { room: roomId, token: godToken, action: 'kick', seat: 2 });
  assert.ok(kicked.ok, 'kick bot');
  assert.deepStrictEqual(kicked.room.players.map((p) => p.name).sort(), ['人机1', '甲'].sort());
  let again = await apiAction(client, { room: roomId, token: godToken, action: 'addBots', count: 1 });
  assert.deepStrictEqual(again.room.players.map((p) => p.name).sort(), ['人机1', '人机2', '甲'].sort(), 're-added bot gets free name');

  // 2) 一键补满 & 满员报错；清空人机保留真人
  let fill = await apiAction(client, { room: roomId, token: godToken, action: 'addBots', count: 50 });
  assert.ok(fill.ok && fill.room.players.length === 20, 'should fill up to maxPlayers');
  let full = await apiAction(client, { room: roomId, token: godToken, action: 'addBots', count: 1 });
  assert.deepStrictEqual({ ok: full.ok, error: full.error }, { ok: false, error: 'room_full' });
  let clear = await apiAction(client, { room: roomId, token: godToken, action: 'clearBots' });
  assert.ok(clear.ok && clear.room.players.length === 1 && clear.room.players[0].name === '甲', 'clearBots keeps human');

  // 3) 只有人机也能发牌（上帝排练）
  await apiAction(client, { room: roomId, token: godToken, action: 'addBots', count: 6 });
  const roles = ['werewolf', 'werewolf', 'seer', 'witch', 'hunter', 'villager', 'villager'];
  let started = await apiAction(client, { room: roomId, token: godToken, action: 'start', roles });
  assert.ok(started.ok && started.room.status === 'playing', 'start with bots');
  assert.strictEqual(started.room.players.filter((p) => p.isBot).length, 6);
  let humanView = await apiState(client, { room: roomId, token: p1.playerToken });
  assert.ok(humanView.ok && humanView.room.myRole, 'human receives a role even with bots');

  // 4) 重开房间：旧玩家端/旧入座接口自动被引导到新房间
  const other = await apiCreate(client, { hostName: '上帝', room: '6699' });
  assert.ok(other.ok, 'create new room');
  let redirect = await apiAction(client, { room: roomId, token: godToken, action: 'redirect', roomId: other.roomId });
  assert.ok(redirect.ok && redirect.redirectTo === other.roomId, 'redirect succeeds');
  let oldState = await apiState(client, { room: roomId, token: p1.playerToken });
  assert.deepStrictEqual({ ok: oldState.ok, error: oldState.error, roomId: oldState.roomId }, { ok: false, error: 'room_moved', roomId: other.roomId });
  let oldJoin = await apiJoin(client, { room: roomId, name: '新人' });
  assert.deepStrictEqual({ ok: oldJoin.ok, error: oldJoin.error, roomId: oldJoin.roomId }, { ok: false, error: 'room_moved', roomId: other.roomId });
  let newJoin = await apiJoin(client, { room: other.roomId, name: '甲' });
  assert.ok(newJoin.ok, 'join new room with same nickname');
  let badRedirect = await apiAction(client, { room: other.roomId, token: other.godToken, action: 'redirect', roomId: other.roomId });
  assert.ok(!badRedirect.ok && badRedirect.error, 'self redirect should be rejected');

  // 5) 胜负规则文案（与 Flutter role.dart 对应）
  const sandbox = { window: { WW: {} } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'roles.js'), 'utf8'), sandbox);
  const WW = sandbox.window.WW;
  let t = WW.winRuleText({ werewolf: 2, seer: 1, witch: 1, villager: 2 });
  assert.ok(/所有狼人阵营出局/.test(t.good) && /白狼王/.test(t.good));
  assert.ok(/屠边/.test(t.wolf) && /所有平民（2 人）出局/.test(t.wolf) && /所有神职\/特殊（2 人）出局/.test(t.wolf));
  t = WW.winRuleText({ werewolf: 1, villager: 3 });
  assert.ok(/本板无神职/.test(t.wolf), 'no gods');
  t = WW.winRuleText({ werewolf: 1, seer: 2 });
  assert.ok(/本板无平民/.test(t.wolf), 'no villagers');
  t = WW.winRuleText({ werewolf: 2 });
  assert.strictEqual(t.wolf, '消灭全部好人即获胜。');

  console.log('bot_test: all passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
