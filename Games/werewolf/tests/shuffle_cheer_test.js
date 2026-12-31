'use strict';

/**
 * 玩家大厅「帮上帝洗牌」事件（cheerShuffle）的本地测试，不依赖真实 Tablestore：
 *   node tests/shuffle_cheer_test.js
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
  const created = await apiCreate(client, { hostName: '上帝', room: '5678' });
  assert.ok(created.ok, 'create should succeed');
  const room = created.roomId;
  const godToken = created.godToken;

  const a = await apiJoin(client, { room, name: '阿明' });
  const b = await apiJoin(client, { room, name: '小月' });
  assert.ok(a.ok && b.ok, 'players should join');

  // 玩家 token 可以帮上帝洗牌，并写入大厅事件（不泄露上帝视图）
  const cheer = await apiAction(client, { room, token: a.playerToken, action: 'cheerShuffle' });
  assert.ok(cheer.ok, 'player cheerShuffle should succeed');
  assert.strictEqual(cheer.room, undefined, 'must not return god view to player');
  assert.strictEqual(cheer.shuffleCheer.seat, a.seat);
  assert.strictEqual(cheer.shuffleCheer.name, '阿明');
  assert.strictEqual(cheer.shuffleCheer.id, 1);

  // 上帝轮询可见洗牌事件与递增 version
  const godState = await apiState(client, { room, token: godToken });
  assert.ok(godState.ok && godState.you === 'god');
  assert.strictEqual(godState.room.shuffleCheer.id, 1);
  assert.strictEqual(godState.room.shuffleCheer.name, '阿明');

  // 900ms 内连续点击会被节流（返回旧事件且不写库）
  const throttled = await apiAction(client, { room, token: b.playerToken, action: 'cheerShuffle' });
  assert.ok(throttled.ok && throttled.throttled === true);
  assert.strictEqual(throttled.shuffleCheer.id, 1);
  const after = await apiState(client, { room, token: godToken });
  assert.strictEqual(after.room.shuffleCheer.id, 1);

  // 上帝 token 不参与玩家洗牌；无效 token 被拒绝
  const byGod = await apiAction(client, { room, token: godToken, action: 'cheerShuffle' });
  assert.deepStrictEqual({ ok: byGod.ok, error: byGod.error }, { ok: false, error: 'forbidden' });
  const stranger = await apiAction(client, { room, token: 'nope', action: 'cheerShuffle' });
  assert.deepStrictEqual({ ok: stranger.ok, error: stranger.error }, { ok: false, error: 'forbidden' });

  // 把上次洗牌时间拨早后再点一次：id 递增
  const row = client.rows.get(room);
  const doc = JSON.parse(row.doc);
  doc.shuffleCheer.at = Date.now() - 2000;
  row.doc = JSON.stringify(doc);
  const again = await apiAction(client, { room, token: b.playerToken, action: 'cheerShuffle' });
  assert.ok(again.ok && again.shuffleCheer.id === 2 && again.shuffleCheer.seat === b.seat);

  // 发牌后等待阶段结束，不能再帮洗牌
  const bot = await apiAction(client, { room, token: godToken, action: 'addBots', count: 1 });
  assert.ok(bot.ok);
  const players = bot.room.players;
  const roles = players.map(() => 'villager');
  roles[0] = 'werewolf';
  const started = await apiAction(client, { room, token: godToken, action: 'start', roles });
  assert.ok(started.ok, 'start should succeed');
  const late = await apiAction(client, { room, token: a.playerToken, action: 'cheerShuffle' });
  assert.deepStrictEqual({ ok: late.ok, error: late.error }, { ok: false, error: 'not_lobby' });

  console.log('shuffle_cheer_test OK');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
