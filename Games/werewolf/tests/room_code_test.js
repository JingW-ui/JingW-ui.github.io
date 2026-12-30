'use strict';

/**
 * 房间号生成 / 自定义创建 的本地测试（不依赖真实 Tablestore）：
 *   node tests/room_code_test.js
 */
const assert = require('assert');
const server = require('../server/index.js');
const { apiCreate, genRoomCandidates, parseRoomCode, ROOM_LUCKY_POOL } = server.__test;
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
      // TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST = 2
      if (cond === TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST && exists) {
        throw new Error('OTSConditionCheckFail');
      }
      if (cond === TableStore.RowExistenceExpectation.EXPECT_EXIST && !exists) {
        throw new Error('OTSConditionCheckFail');
      }
      // server putRow 传入 [{ doc }, { version }, { updatedAt }]
      const doc = params.attributeColumns[0].doc;
      const version = Number(params.attributeColumns[1].version.toString());
      rows.set(id, { doc, version });
      return {};
    },
  };
}

async function main() {
  // 1) 候选池：只含 4 位纯数字，包含常见年份与吉祥号
  const candidates = genRoomCandidates();
  assert.ok(candidates.length >= ROOM_LUCKY_POOL.length + 100, 'should include lucky pool and 1/6/8/9 fallback');
  assert.strictEqual(new Set(candidates).size, candidates.length, 'candidates should be unique');
  for (const code of candidates) assert.match(code, /^[1-9][0-9]{3}$/, `bad candidate ${code}`);
  for (const c of ['2026', '2027', '1111', '6666', '8888', '1688', '1888', '9999']) {
    assert.ok(ROOM_LUCKY_POOL.includes(c), `missing lucky code ${c}`);
    assert.ok(candidates.includes(c), `missing candidate ${c}`);
  }
  // 吉祥池排在兜底号之前
  const poolInCandidates = candidates.slice(0, ROOM_LUCKY_POOL.length);
  assert.deepStrictEqual(poolInCandidates.slice().sort(), ROOM_LUCKY_POOL.slice().sort());

  // 2) 自定义校验
  assert.strictEqual(parseRoomCode(' 2027 '), '2027');
  assert.strictEqual(parseRoomCode('6666'), '6666');
  assert.strictEqual(parseRoomCode('0123'), '');
  assert.strictEqual(parseRoomCode('abcd'), '');
  assert.strictEqual(parseRoomCode('12345'), '');
  assert.strictEqual(parseRoomCode(''), '');

  // 3) 默认建房：只从候选池里挑，连续 10 间不重复
  const client = makeFakeClient();
  const seen = new Set();
  for (let i = 0; i < 10; i++) {
    const j = await apiCreate(client, { hostName: '上帝' });
    assert.ok(j.ok && j.roomId && j.godToken, 'default create should succeed');
    assert.ok(candidates.includes(j.roomId), `default room should be lucky code, got ${j.roomId}`);
    assert.ok(!seen.has(j.roomId), 'default rooms should not collide');
    seen.add(j.roomId);
  }

  // 4) 自定义房间号成功、重复占用报错、格式错误报错
  const custom = await apiCreate(client, { hostName: '上帝', room: '2027' });
  assert.ok(custom.ok && custom.roomId === '2027', 'custom room 2027 should succeed');
  const dup = await apiCreate(client, { hostName: '上帝', room: '2027' });
  assert.deepStrictEqual({ ok: dup.ok, error: dup.error }, { ok: false, error: 'room_exists' });
  for (const bad of ['0123', 'abcd', '12', '12345']) {
    const r = await apiCreate(client, { hostName: '上帝', room: bad });
    assert.deepStrictEqual({ ok: r.ok, error: r.error }, { ok: false, error: 'bad_room_code' });
  }

  // 5) 过期旧房间的同号可被复用
  const expiredDoc = {
    roomId: '8888',
    createdAt: Date.now() - 30 * 3600 * 1000,
    updatedAt: Date.now() - 30 * 3600 * 1000,
    expireAt: Date.now() - 1000,
    version: 4,
    godToken: 'old',
    hostName: '上帝',
    status: 'lobby',
    players: [],
  };
  client.rows.set('8888', { doc: JSON.stringify(expiredDoc), version: 4 });
  const reused = await apiCreate(client, { hostName: '上帝', room: '8888' });
  assert.ok(reused.ok && reused.roomId === '8888', 'expired room code should be reusable');
  assert.notStrictEqual(reused.godToken, 'old', 'reused room should get a new godToken');

  console.log('room_code_test: all passed (candidates=' + candidates.length + ')');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});