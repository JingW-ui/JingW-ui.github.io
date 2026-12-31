'use strict';

/**
 * 上帝转让（大厅内上帝 ↔ 真人玩家原子互换）的本地测试，不依赖真实 Tablestore：
 *   node tests/transfer_test.js
 */
const assert = require('assert');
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
      if (cond === TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST && exists) {
        throw new Error('OTSConditionCheckFail');
      }
      if (cond === TableStore.RowExistenceExpectation.EXPECT_EXIST && !exists) {
        throw new Error('OTSConditionCheckFail');
      }
      const doc = params.attributeColumns[0].doc;
      const version = Number(params.attributeColumns[1].version.toString());
      rows.set(id, { doc, version });
      return {};
    },
  };
}

async function main() {
  const client = makeFakeClient();
  const created = await apiCreate(client, { hostName: '老上帝', room: '3456' });
  assert.ok(created.ok, 'create should succeed');
  const room = created.roomId;
  const oldGodToken = created.godToken;

  const a = await apiJoin(client, { room, name: '阿青' });
  const b = await apiJoin(client, { room, name: '小白' });
  assert.ok(a.ok && b.ok, 'players should join');

  const bot = await apiAction(client, { room, token: oldGodToken, action: 'addBots', count: 1 });
  assert.ok(bot.ok, 'add bot should succeed');

  // 人机不能接任上帝
  const botSeat = bot.room.players.find((p) => p.isBot).seat;
  const botTry = await apiAction(client, { room, token: oldGodToken, action: 'transferGod', seat: botSeat });
  assert.deepStrictEqual({ ok: botTry.ok, error: botTry.error }, { ok: false, error: 'cannot_transfer_bot' });

  // 不存在的座位
  const noSeat = await apiAction(client, { room, token: oldGodToken, action: 'transferGod', seat: 19 });
  assert.deepStrictEqual({ ok: noSeat.ok, error: noSeat.error }, { ok: false, error: 'no_such_player' });

  // 正常转让给小白（2 号）
  const out = await apiAction(client, { room, token: oldGodToken, action: 'transferGod', seat: b.seat });
  assert.ok(out.ok, 'transfer should succeed');
  assert.strictEqual(out.seat, b.seat, 'old god takes the target player seat');
  assert.strictEqual(out.name, '老上帝', 'old god keeps own host name as player name');
  assert.strictEqual(out.godName, '小白');
  assert.ok(out.playerToken && out.playerToken !== oldGodToken, 'old god gets a fresh player token');
  const newGodToken = b.playerToken;
  assert.strictEqual(out.room.hostName, '小白');
  assert.strictEqual(out.room.players.length, 3, 'seat count is unchanged');
  const seat2 = out.room.players.find((p) => p.seat === b.seat);
  assert.strictEqual(seat2.name, '老上帝', 'seat 2 now belongs to old god');

  // 目标玩家用原 token 轮询：直接变成上帝视图
  const targetState = await apiState(client, { room, token: newGodToken });
  assert.ok(targetState.ok);
  assert.strictEqual(targetState.you, 'god');
  assert.ok(targetState.room && targetState.room.players, 'target receives GodView');

  // 目标玩家离线后重新进入（/api/join 带原 token）：收到 you:'god' 而不是新开座位
  const targetJoin = await apiJoin(client, { room, name: '小白', token: newGodToken });
  assert.ok(targetJoin.ok);
  assert.strictEqual(targetJoin.you, 'god');
  assert.strictEqual(targetJoin.god, true);
  const afterJoinState = await apiState(client, { room, token: newGodToken });
  assert.strictEqual(afterJoinState.room.players.length, 3, 'rejoin must not add a duplicate seat');

  // 旧上帝 token 立即失效，不能继续执行上帝操作
  const oldState = await apiState(client, { room, token: oldGodToken });
  assert.deepStrictEqual({ ok: oldState.ok, error: oldState.error }, { ok: false, error: 'invalid_token' });
  const oldAction = await apiAction(client, { room, token: oldGodToken, action: 'kick', seat: a.seat });
  assert.deepStrictEqual({ ok: oldAction.ok, error: oldAction.error }, { ok: false, error: 'forbidden' });

  // 旧上帝用新 playerToken 变成普通玩家
  const playerState = await apiState(client, { room, token: out.playerToken });
  assert.strictEqual(playerState.you, 'player');
  assert.strictEqual(playerState.room.seat, b.seat);
  assert.strictEqual(playerState.room.name, '老上帝');

  // 新上帝可以继续正常操作
  const kick = await apiAction(client, { room, token: newGodToken, action: 'kick', seat: a.seat });
  assert.ok(kick.ok, 'new god can use god actions');

  // 发牌后不允许转让，避免中途交换泄露全场身份
  const start = await apiAction(client, { room, token: newGodToken, action: 'start', roles: ['werewolf', 'villager'] });
  assert.ok(start.ok, 'start with 2 remaining human seats should succeed');
  const afterStart = await apiAction(client, { room, token: newGodToken, action: 'transferGod', seat: b.seat });
  assert.deepStrictEqual({ ok: afterStart.ok, error: afterStart.error }, { ok: false, error: 'not_lobby' });

  console.log('transfer_test: all passed');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
