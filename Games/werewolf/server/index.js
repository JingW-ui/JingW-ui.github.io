'use strict';

/**
 * 狼人杀·面杀版 —— 中转服务（阿里云函数计算 FC 3.0 · HTTP 触发器 · 事件函数）
 *
 * 存储：表格存储 Tablestore（实例 werewolf-relay / 表 rooms）
 *   主键 roomId(String)；列 doc(JSON 全量房间状态)、version(Integer，乐观锁)、updatedAt(Integer)
 *   每次写入整行 PutRow，并以 version 条件更新防并发冲突；无 UpdateRow。
 *
 * 鉴权：房间里有两个凭证
 *   godToken     —— 上帝端（房主）持有，可读全场身份、可执行 action
 *   player token —— 每个玩家一枚，只能读自己的身份与公开信息
 *
 * 路由（全部支持 CORS，OPTIONS 预检直接 200）：
 *   POST /api/create   创建房间           -> { ok, roomId, godToken, room }
 *   POST /api/join     玩家加入/重连       -> { ok, playerToken, seat, roomId }
 *   POST /api/state    轮询状态（可带 v）   -> { ok, you, room } | { ok, unchanged:true, version }
 *   POST /api/action   上帝操作（token=godToken）
 *        action: updateSettings | kick | addBots | clearBots | transferGod | redirect | start | deal | phase | flow | mark | finish | reset
 *        addBots / clearBots：大厅里由上帝添加/清空人机座位，用于排练或补位
 *        transferGod：仅大厅可用，上帝与指定真人玩家原子互换身份：目标玩家原 token 成为新 godToken，
 *                     原上帝获得新 playerToken 坐到目标原座位；目标设备轮询 /api/state 或 /api/join
 *                     时会收到 you:'god' / god:true 并自动切到上帝端。
 *        redirect：旧房间被新房间取代时记录 redirectTo，玩家端轮询/加入会收到 room_moved 并自动跟随
 *
 *   flow：一步原子写入提词（phase/round/line）+ 上帝端流程记录 game + 可选出局座位 deaths。
 *         只允许上帝调用；game 仅随 GodView 下发，不会暴露给玩家。
 *
 * 部署备忘（已实测踩过的坑）：
 *   1) FC 3.0 的 Node.js 16 事件函数运行时是 callback 风格，handler 必须以 callback(null, 响应) 结束，
 *      仅 async return 不会被识别（会一直挂到 60s 超时）；见文件末尾 exports.handler。
 *   2) 该运行时传进来的 HTTP 事件是 UTF-8 Buffer（不是对象/字符串），需先 Buffer -> JSON.parse。
 *   3) Tablestore 实例需在控制台开启「公网」访问（网络管理 -> 网络访问控制），否则报 OTSAuthFailed。
 *   4) CORS 预检 OPTIONS 由 FC 网关直接应答；业务响应里我们也带 CORS 头。
 */

const crypto = require('crypto');
const TableStore = require('tablestore');

const INSTANCE = process.env.TS_INSTANCE || 'werewolf-relay';
const ENDPOINT = process.env.TS_ENDPOINT || 'https://werewolf-relay.cn-hangzhou.ots.aliyuncs.com';
const TABLE = process.env.TS_TABLE || 'rooms';

const MAX_PLAYERS = 20;
const MIN_PLAYERS = 2;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // 房间 24 小时后自动视为过期
const ROLE_KEYS = ['werewolf', 'white_wolf_king', 'seer', 'witch', 'hunter', 'guard', 'knight', 'wolf_child', 'villager'];
const ROOM_DIGITS_MIN = 1000;
const ROOM_DIGITS_MAX = 10000; // 4 位纯数字房间号，首位非 0，方便口头报号与手机数字键盘输入
const ROOM_CODE_RE = /^[1-9][0-9]{3}$/;
// 默认房间号只从吉祥号 / 年份池里挑，不做完全随机；池子被占满时再用 1/6/8/9 组成的 4 位吉祥号兜底
const ROOM_LUCKY_POOL = [
  '2025', '2026', '2027', '2028', '2029', '2030',
  '1111', '6666', '8888', '9999',
  '1118', '1188', '1666', '1668', '1688', '1818', '1888', '1998', '1999',
  '6668', '6688', '6868', '6886', '6888', '8168', '8686', '8666', '8866', '8886', '8899',
  '9888', '9889', '9898', '9966', '9988', '9998',
];

const Long = TableStore.Long;

/* ------------------------------------------------------------------ */
/* Tablestore client                                                   */
/* ------------------------------------------------------------------ */

let cachedClient = null;
let cachedCredKey = '';

function getClient(context) {
  const creds = (context && context.credentials) || {};
  if (!creds.accessKeyId || !creds.accessKeySecret) {
    throw new Error('missing FC credentials (context.credentials)');
  }
  const key = creds.accessKeyId + '|' + (creds.securityToken || '');
  if (!cachedClient || cachedCredKey !== key) {
    cachedClient = new TableStore.Client({
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.accessKeySecret,
      stsToken: creds.securityToken,
      endpoint: ENDPOINT,
      instancename: INSTANCE,
      maxRetries: 2,
      requestTimeout: 6000,
    });
    cachedCredKey = key;
  }
  return cachedClient;
}

function toNum(v) {
  if (v == null) return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && typeof v.toNumber === 'function') return v.toNumber();
  return Number(String(v));
}

async function readRoom(client, roomId) {
  const res = await client.getRow({
    tableName: TABLE,
    primaryKey: [{ roomId }],
    maxVersions: 1,
  });
  const attrs = (res && res.row && res.row.attributes) || [];
  if (!attrs.length) return null;
  let docStr = null;
  let version = 0;
  for (const a of attrs) {
    if (a.columnName === 'doc') docStr = a.columnValue;
    else if (a.columnName === 'version') version = toNum(a.columnValue);
  }
  if (!docStr) return null;
  let state;
  try {
    state = JSON.parse(typeof docStr === 'string' ? docStr : docStr.toString('utf8'));
  } catch (e) {
    return null;
  }
  return { state, version };
}

function isConditionFail(e) {
  const s = String((e && (e.code || '')) + ' ' + (e && e.message ? e.message : e)).toLowerCase();
  return s.indexOf('condition') >= 0 || s.indexOf('conflict') >= 0;
}

async function putRoom(client, state, expectedVersion) {
  let condition;
  if (expectedVersion === null || expectedVersion === undefined) {
    condition = new TableStore.Condition(TableStore.RowExistenceExpectation.EXPECT_NOT_EXIST, null);
  } else {
    condition = new TableStore.Condition(
      TableStore.RowExistenceExpectation.EXPECT_EXIST,
      new TableStore.SingleColumnCondition('version', Long.fromNumber(expectedVersion), TableStore.ComparatorType.EQUAL)
    );
  }
  await client.putRow({
    tableName: TABLE,
    condition,
    primaryKey: [{ roomId: state.roomId }],
    attributeColumns: [
      { doc: JSON.stringify(state) },
      { version: Long.fromNumber(state.version) },
      { updatedAt: Long.fromNumber(state.updatedAt) },
    ],
    returnContent: { returnType: TableStore.ReturnType.Primarykey },
  });
}

/** 读-改-写 + 乐观锁重试。fn(state) 返回 { abort: true, ... } 表示不落库直接返回。 */
async function withRoom(client, roomId, fn) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const row = await readRoom(client, roomId);
    if (!row) return { ok: false, error: 'room_not_found' };
    const state = row.state;
    if (state.expireAt && Date.now() > state.expireAt) {
      return { ok: false, error: 'room_expired' };
    }
    const out = fn(state);
    if (out && out.abort) {
      const copy = Object.assign({ version: row.version }, out);
      delete copy.abort;
      return copy;
    }
    state.version = (row.version || state.version || 0) + 1;
    state.updatedAt = Date.now();
    try {
      await putRoom(client, state, row.version);
      return Object.assign({ version: state.version }, out || { ok: true });
    } catch (e) {
      if (isConditionFail(e) && attempt < 4) continue;
      throw e;
    }
  }
  return { ok: false, error: 'busy' };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function randToken() {
  return crypto.randomBytes(18).toString('base64url');
}

function genRoomCandidates() {
  const seen = {};
  const out = [];
  function push(code) {
    if (!ROOM_CODE_RE.test(code) || seen[code]) return;
    seen[code] = true;
    out.push(code);
  }
  shuffle(ROOM_LUCKY_POOL).forEach(push);
  // 兜底：仅由 1/6/8/9 组成的 4 位吉祥号（不引入 0/2/3/4/5/7）
  const luckyDigits = ['1', '6', '8', '9'];
  const extras = [];
  for (const a of luckyDigits) for (const b of luckyDigits) for (const c of luckyDigits) for (const d of luckyDigits) {
    extras.push(a + b + c + d);
  }
  shuffle(extras).forEach(push);
  return out;
}

function parseRoomCode(v) {
  const s = String(v == null ? '' : v).trim();
  return ROOM_CODE_RE.test(s) ? s : '';
}

function normRoom(v) {
  const s = String(v == null ? '' : v).trim().toUpperCase();
  // 新房间是 4 位纯数字；同时兼容旧版 4 位大写字母/数字房间（24h 过期）
  return /^[A-Z0-9]{4}$/.test(s) ? s : '';
}

function cleanName(v) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 12);
  return s;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

function countRoles(roles) {
  const counts = {};
  for (const r of roles) counts[r] = (counts[r] || 0) + 1;
  return counts;
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

function godView(state) {
  return {
    roomId: state.roomId,
    hostName: state.hostName,
    status: state.status,
    round: state.round || 0,
    phase: state.phase || 'lobby',
    line: state.line || '',
    winner: state.winner || null,
    maxPlayers: state.maxPlayers || MAX_PLAYERS,
    locked: !!state.locked,
    settings: state.settings || { auto: true, manual: null },
    board: state.board || null,
    game: state.game || null,
    shuffleCheer: state.shuffleCheer || null,
    playedAt: state.playedAt || null,
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    players: (state.players || []).map((p) => ({
      seat: p.seat,
      name: p.name,
      role: p.role || null,
      alive: p.alive !== false,
      joinedAt: p.joinedAt,
      isBot: !!p.isBot,
    })),
  };
}

function playerView(state, p) {
  return {
    roomId: state.roomId,
    status: state.status,
    round: state.round || 0,
    phase: state.phase || 'lobby',
    line: state.line || '',
    winner: state.winner || null,
    playedAt: state.playedAt || null,
    seat: p.seat,
    name: p.name,
    myRole: p.role || null,
    alive: p.alive !== false,
    playerCount: (state.players || []).length,
    maxPlayers: state.maxPlayers || MAX_PLAYERS,
    locked: !!state.locked,
    players: (state.players || []).map((x) => ({
      seat: x.seat,
      name: x.name,
      alive: x.alive !== false,
      isBot: !!x.isBot,
    })),
    updatedAt: state.updatedAt,
  };
}

/* ------------------------------------------------------------------ */
/* API handlers                                                        */
/* ------------------------------------------------------------------ */

function newLobbyState(roomId, hostName) {
  const now = Date.now();
  return {
    roomId,
    createdAt: now,
    updatedAt: now,
    expireAt: now + ROOM_TTL_MS,
    version: 1,
    godToken: randToken(),
    hostName,
    maxPlayers: MAX_PLAYERS,
    locked: false,
    status: 'lobby',
    round: 0,
    phase: 'lobby',
    line: '',
    winner: null,
    board: null,
    game: null,
    shuffleCheer: null,
    settings: { auto: true, manual: null, minimal: true, flow: null },
    playedAt: null,
    players: [],
  };
}

async function tryCreateRoom(client, state) {
  try {
    await putRoom(client, state, null);
    return true;
  } catch (e) {
    if (!isConditionFail(e)) throw e;
    // 钥匙已存在：如果只是 24h 过期的旧房间，允许覆盖复用，避免吉祥号池被过期数据永久占满
    const existing = await readRoom(client, state.roomId);
    if (existing && existing.state && existing.state.expireAt && Date.now() > existing.state.expireAt) {
      try {
        await putRoom(client, state, existing.version);
        return true;
      } catch (e2) {
        if (!isConditionFail(e2)) throw e2;
      }
    }
    return false;
  }
}

async function apiCreate(client, body, context) {
  body = body || {};
  const hostName = cleanName(body.hostName) || '上帝';
  const customRaw = body.room == null ? '' : String(body.room).trim();
  if (customRaw) {
    const customId = parseRoomCode(customRaw);
    if (!customId) return { ok: false, error: 'bad_room_code' };
    const state = newLobbyState(customId, hostName);
    if (!(await tryCreateRoom(client, state))) return { ok: false, error: 'room_exists' };
    return { ok: true, roomId: customId, godToken: state.godToken, room: godView(state) };
  }
  for (const roomId of genRoomCandidates()) {
    const state = newLobbyState(roomId, hostName);
    if (await tryCreateRoom(client, state)) {
      return { ok: true, roomId, godToken: state.godToken, room: godView(state) };
    }
  }
  return { ok: false, error: 'create_failed' };
}

async function apiJoin(client, body) {
  const roomId = normRoom(body.room);
  if (!roomId) return { ok: false, error: 'bad_room' };
  const token = String(body.token || '').trim();
  const name = cleanName(body.name);

  return withRoom(client, roomId, (state) => {
    if (state.redirectTo) return { abort: true, ok: false, error: 'room_moved', roomId: state.redirectTo };
    const players = state.players || (state.players = []);

    // 1) 带 token 重连；若该 token 已被转让成上帝凭证，明确告知客户端切换身份
    if (token) {
      if (state.godToken === token) {
        return { abort: true, ok: true, roomId, playerToken: token, you: 'god', god: true };
      }
      const me = players.find((p) => p.token === token);
      if (me) {
        return { abort: true, ok: true, roomId, playerToken: token, seat: me.seat, rejoined: true };
      }
    }

    if (state.status !== 'lobby') return { abort: true, ok: false, error: 'room_started' };
    if (state.locked) return { abort: true, ok: false, error: 'room_locked' };
    if (players.length >= (state.maxPlayers || MAX_PLAYERS)) return { abort: true, ok: false, error: 'room_full' };
    if (!name) return { abort: true, ok: false, error: 'name_required' };
    // 昵称去重（忽略英文大小写），避免同房间里出现两个一样的昵称分不清座位
    var lowerName = name.toLowerCase();
    if (players.some((p) => String(p.name || '').trim().toLowerCase() === lowerName)) {
      return { abort: true, ok: false, error: 'name_taken' };
    }

    let seat = 1;
    while (players.some((p) => p.seat === seat)) seat++;
    const p = {
      seat,
      name,
      token: randToken(),
      joinedAt: Date.now(),
      role: null,
      alive: true,
    };
    players.push(p);
    players.sort((a, b) => a.seat - b.seat);
    return { ok: true, roomId, playerToken: p.token, seat: p.seat };
  });
}

async function apiState(client, params) {
  const roomId = normRoom(params.room);
  const token = String(params.token || '').trim();
  if (!roomId || !token) return { ok: false, error: 'bad_request' };

  const row = await readRoom(client, roomId);
  if (!row) return { ok: false, error: 'room_not_found' };
  const state = row.state;
  if (state.expireAt && Date.now() > state.expireAt) return { ok: false, error: 'room_expired' };
  if (state.redirectTo) return { ok: false, error: 'room_moved', roomId: state.redirectTo };

  const seen = params.v === undefined || params.v === null || params.v === '' ? NaN : Number(params.v);

  if (state.godToken === token) {
    if (!Number.isNaN(seen) && seen === state.version) {
      return { ok: true, you: 'god', unchanged: true, version: state.version };
    }
    return { ok: true, you: 'god', room: godView(state), version: state.version };
  }

  const me = (state.players || []).find((p) => p.token === token);
  if (!me) return { ok: false, error: 'invalid_token' };
  if (!Number.isNaN(seen) && seen === state.version) {
    return { ok: true, you: 'player', unchanged: true, version: state.version };
  }
  return { ok: true, you: 'player', room: playerView(state, me), version: state.version };
}

async function apiAction(client, body) {
  const roomId = normRoom(body.room);
  const token = String(body.token || '').trim();
  const action = String(body.action || '').trim();
  if (!roomId || !token || !action) return { ok: false, error: 'bad_request' };

  return withRoom(client, roomId, (state) => {
    const players = state.players || (state.players = []);

    // 玩家在大厅等待发牌时「帮上帝洗牌」：允许玩家 token 调用，只推进大厅洗牌事件，不返回上帝视图
    if (action === 'cheerShuffle') {
      if (state.status !== 'lobby') return { abort: true, ok: false, error: 'not_lobby' };
      const me = players.find((p) => p.token === token);
      if (!me) return { abort: true, ok: false, error: 'forbidden' };
      const now = Date.now();
      const prev = state.shuffleCheer || null;
      if (prev && now - Number(prev.at || 0) < 900) {
        return { abort: true, ok: true, throttled: true, shuffleCheer: prev };
      }
      const cheer = {
        id: prev && Number(prev.id) > 0 ? Number(prev.id) + 1 : 1,
        seat: me.seat,
        name: me.name,
        at: now,
      };
      state.shuffleCheer = cheer;
      return { ok: true, shuffleCheer: cheer };
    }

    if (state.godToken !== token) return { abort: true, ok: false, error: 'forbidden' };

    switch (action) {
      case 'updateSettings': {
        const s = body.settings || {};
        const next = Object.assign({ auto: true, manual: null, minimal: true, flow: null }, state.settings || {});
        if (typeof s.auto === 'boolean') next.auto = s.auto;
        if (typeof s.minimal === 'boolean') next.minimal = s.minimal;
        if (s.flow === null) {
          next.flow = null;
        } else if (s.flow && typeof s.flow === 'object' && !Array.isArray(s.flow)) {
          const flow = {};
          if (s.flow.order === 'guard_first' || s.flow.order === 'wolf_first') flow.order = s.flow.order;
          if (typeof s.flow.witchSelfSave === 'boolean') flow.witchSelfSave = s.flow.witchSelfSave;
          if (typeof s.flow.sameGuardSaveDies === 'boolean') flow.sameGuardSaveDies = s.flow.sameGuardSaveDies;
          next.flow = flow;
        }
        if (s.manual === null) {
          next.manual = null;
        } else if (s.manual && typeof s.manual === 'object') {
          const manual = {};
          for (const k of ROLE_KEYS) {
            const n = Math.max(0, Math.min(MAX_PLAYERS, Math.floor(Number(s.manual[k]) || 0)));
            if (n > 0) manual[k] = n;
          }
          next.manual = manual;
        }
        state.settings = next;
        if (s.maxPlayers !== undefined) {
          const m = Math.floor(Number(s.maxPlayers));
          if (!Number.isFinite(m) || m < MIN_PLAYERS || m > MAX_PLAYERS) return { abort: true, ok: false, error: 'bad_max_players' };
          if (m < players.length) return { abort: true, ok: false, error: 'max_players_too_small' };
          state.maxPlayers = m;
        }
        if (typeof s.locked === 'boolean') state.locked = s.locked;
        if (typeof s.hostName === 'string' && cleanName(s.hostName)) state.hostName = cleanName(s.hostName);
        return { ok: true, room: godView(state) };
      }

      case 'kick': {
        if (state.status !== 'lobby') return { abort: true, ok: false, error: 'not_lobby' };
        const seat = Number(body.seat);
        const idx = players.findIndex((p) => p.seat === seat);
        if (idx < 0) return { abort: true, ok: false, error: 'no_such_player' };
        players.splice(idx, 1);
        return { ok: true, room: godView(state) };
      }

      case 'addBots': {
        if (state.status !== 'lobby') return { abort: true, ok: false, error: 'not_lobby' };
        let count = Math.floor(Number(body.count) || 1);
        if (!Number.isFinite(count) || count < 1) count = 1;
        if (count > MAX_PLAYERS) count = MAX_PLAYERS;
        const maxPlayers = state.maxPlayers || MAX_PLAYERS;
        const capacity = maxPlayers - players.length;
        if (capacity <= 0) return { abort: true, ok: false, error: 'room_full' };
        const add = Math.min(count, capacity);
        for (let i = 0; i < add; i++) {
          let seat = 1;
          while (players.some((p) => p.seat === seat)) seat++;
          let botNo = 1;
          while (players.some((p) => String(p.name || '').toLowerCase() === ('人机' + botNo).toLowerCase())) botNo++;
          players.push({
            seat,
            name: '人机' + botNo,
            token: '',
            joinedAt: Date.now(),
            role: null,
            alive: true,
            isBot: true,
          });
        }
        players.sort((a, b) => a.seat - b.seat);
        return { ok: true, added: add, room: godView(state) };
      }

      case 'clearBots': {
        if (state.status !== 'lobby') return { abort: true, ok: false, error: 'not_lobby' };
        let removed = 0;
        for (let i = players.length - 1; i >= 0; i--) {
          if (players[i].isBot) { players.splice(i, 1); removed++; }
        }
        return { ok: true, removed, room: godView(state) };
      }

      case 'transferGod': {
        if (state.status !== 'lobby') return { abort: true, ok: false, error: 'not_lobby' };
        const seat = Number(body.seat);
        const idx = players.findIndex((p) => p.seat === seat);
        if (idx < 0) return { abort: true, ok: false, error: 'no_such_player' };
        const target = players[idx];
        if (target.isBot || !target.token) return { abort: true, ok: false, error: 'cannot_transfer_bot' };

        const oldHostName = cleanName(state.hostName) || '上帝';
        const oldHostSeat = target.seat;
        const newGodName = target.name;
        const newPlayer = {
          seat: oldHostSeat,
          name: oldHostName,
          token: randToken(),
          joinedAt: Date.now(),
          role: null,
          alive: true,
        };
        // 目标玩家沿用自己原来的 playerToken 作为 godToken，设备无需重新入座即可识别身份升级
        state.godToken = target.token;
        state.hostName = newGodName;
        players[idx] = newPlayer;
        players.sort((a, b) => a.seat - b.seat);
        return {
          ok: true,
          room: godView(state),
          playerToken: newPlayer.token,
          seat: newPlayer.seat,
          name: newPlayer.name,
          godName: newGodName,
          godSeat: oldHostSeat,
        };
      }

      case 'redirect': {
        const target = normRoom(body.roomId || body.to);
        if (!target || target === state.roomId) return { abort: true, ok: false, error: 'bad_room' };
        state.redirectTo = target;
        state.status = 'lobby';
        state.locked = false;
        state.round = 0;
        state.phase = 'lobby';
        state.line = '';
        state.winner = null;
        state.board = null;
        state.game = null;
        state.playedAt = null;
        for (const p of players) {
          p.role = null;
          p.alive = true;
        }
        return { ok: true, redirectTo: target };
      }

      case 'start':
      case 'deal': {
        const roles = Array.isArray(body.roles) ? body.roles : null;
        if (!roles || !roles.length) return { abort: true, ok: false, error: 'bad_roles' };
        if (players.length < MIN_PLAYERS) return { abort: true, ok: false, error: 'not_enough_players' };
        if (roles.length !== players.length) return { abort: true, ok: false, error: 'roles_count_mismatch' };
        for (const r of roles) {
          if (ROLE_KEYS.indexOf(r) < 0) return { abort: true, ok: false, error: 'unknown_role' };
        }
        const shuffled = shuffle(roles);
        const sorted = players.slice().sort((a, b) => a.seat - b.seat);
        sorted.forEach((p, i) => {
          p.role = shuffled[i];
          p.alive = true;
        });
        state.status = 'playing';
        state.locked = true;
        state.round = 1;
        state.phase = 'night';
        state.line = '天黑请闭眼';
        state.winner = null;
        state.playedAt = Date.now();
        state.board = { roles: roles.slice(), counts: countRoles(roles) };
        state.game = null;
        return { ok: true, room: godView(state) };
      }

      case 'phase': {
        if (state.status !== 'playing') return { abort: true, ok: false, error: 'not_playing' };
        if (typeof body.phase === 'string') state.phase = body.phase.slice(0, 24);
        if (body.round !== undefined && Number.isFinite(Number(body.round))) state.round = Math.max(0, Math.floor(Number(body.round)));
        if (typeof body.line === 'string') state.line = body.line.slice(0, 60);
        return { ok: true, room: godView(state) };
      }

      case 'flow': {
        if (state.status !== 'playing') return { abort: true, ok: false, error: 'not_playing' };
        if (typeof body.phase === 'string') state.phase = body.phase.slice(0, 24);
        if (body.round !== undefined && Number.isFinite(Number(body.round))) state.round = Math.max(0, Math.floor(Number(body.round)));
        if (typeof body.line === 'string') state.line = body.line.slice(0, 60);
        if (body.game === null) {
          state.game = null;
        } else if (body.game && typeof body.game === 'object' && !Array.isArray(body.game)) {
          let encoded;
          try {
            encoded = JSON.stringify(body.game);
          } catch (e) {
            return { abort: true, ok: false, error: 'bad_game' };
          }
          if (encoded.length > 40000) return { abort: true, ok: false, error: 'bad_game' };
          state.game = JSON.parse(encoded);
        } else if (body.game !== undefined) {
          return { abort: true, ok: false, error: 'bad_game' };
        }
        if (Array.isArray(body.deaths)) {
          for (const rawSeat of body.deaths) {
            const seat = Number(rawSeat);
            const p = players.find((x) => x.seat === seat);
            if (p) p.alive = false;
          }
        }
        return { ok: true, room: godView(state) };
      }

      case 'mark': {
        const seat = Number(body.seat);
        const p = players.find((x) => x.seat === seat);
        if (!p) return { abort: true, ok: false, error: 'no_such_player' };
        p.alive = !!body.alive;
        return { ok: true, room: godView(state) };
      }

      case 'finish': {
        const winner = body.winner === 'wolf' ? 'wolf' : body.winner === 'good' ? 'good' : '';
        if (!winner) return { abort: true, ok: false, error: 'bad_winner' };
        state.status = 'finished';
        state.winner = winner;
        state.phase = 'over';
        state.line = winner === 'wolf' ? '狼人胜利' : '好人胜利';
        return { ok: true, room: godView(state) };
      }

      case 'reset': {
        state.status = 'lobby';
        state.locked = false;
        state.round = 0;
        state.phase = 'lobby';
        state.line = '';
        state.winner = null;
        state.board = null;
        state.game = null;
        state.playedAt = null;
        for (const p of players) {
          p.role = null;
          p.alive = true;
        }
        return { ok: true, room: godView(state) };
      }

      default:
        return { abort: true, ok: false, error: 'unknown_action' };
    }
  });
}

/* ------------------------------------------------------------------ */
/* HTTP plumbing                                                       */
/* ------------------------------------------------------------------ */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};

function resp(statusCode, obj) {
  if (statusCode === 204 || obj === null) {
    return { statusCode: 204, headers: CORS, body: '', isBase64Encoded: false };
  }
  return {
    statusCode,
    headers: Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS),
    body: JSON.stringify(obj),
    isBase64Encoded: false,
  };
}

function parseBody(ev) {
  let b = ev.body;
  if (b === undefined || b === null) return {};
  if (typeof b === 'object') return b;
  if (ev.isBase64Encoded) {
    try {
      b = Buffer.from(String(b), 'base64').toString('utf8');
    } catch (e) {
      return {};
    }
  }
  if (!b) return {};
  try {
    const o = JSON.parse(b);
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    return {};
  }
}

async function handle(event, context) {
  let ev = event;
  // FC 3.0 Node.js 16 运行时把 HTTP 事件以 UTF-8 的 Buffer 传进来；这里统一还原成对象。
  if (typeof ev === 'string') {
    try {
      ev = JSON.parse(ev);
    } catch (e) {
      ev = {};
    }
  } else if (ev && ev.type === 'Buffer' && Array.isArray(ev.data)) {
    try {
      ev = JSON.parse(Buffer.from(ev.data).toString('utf8'));
    } catch (e) {
      ev = {};
    }
  } else if (typeof Buffer !== 'undefined' && Buffer.isBuffer(ev)) {
    try {
      ev = JSON.parse(ev.toString('utf8'));
    } catch (e) {
      ev = {};
    }
  }
  if (!ev || typeof ev !== 'object') ev = {};

  const http = (ev.requestContext && ev.requestContext.http) || {};
  const method = String(http.method || ev.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') return resp(204, null);

  let path = String(http.path || ev.rawPath || '/');
  const qi = path.indexOf('?');
  if (qi >= 0) path = path.slice(0, qi);
  path = path.replace(/\/+$/, '') || '/';

  try {
    const client = getClient(context);
    const body = Object.assign({}, ev.queryParameters || {}, parseBody(ev));

    let out;
    if (path === '/api/create') out = await apiCreate(client, body, context);
    else if (path === '/api/join') out = await apiJoin(client, body);
    else if (path === '/api/state') out = await apiState(client, body);
    else if (path === '/api/action') out = await apiAction(client, body);
    else out = { ok: true, service: 'werewolf-relay', routes: ['/api/create', '/api/join', '/api/state', '/api/action'], time: Date.now() };

    return resp(200, out);
  } catch (e) {
    console.error('[werewolf-relay] error:', e && (e.stack || e.message || e));
    return resp(500, { ok: false, error: 'internal_error', message: String((e && e.message) || e).slice(0, 200) });
  }
}

exports.__test = { apiCreate, apiJoin, apiAction, apiState, newLobbyState, genRoomCandidates, parseRoomCode, normRoom, ROOM_LUCKY_POOL };

// FC 3.0 的 Node.js 16 事件函数运行时是 callback 风格：必须以 callback(null, 结果) 结束，
// 仅仅 return / resolve Promise 不会被运行时识别（会一直等到超时）。
exports.handler = function (event, context, callback) {
  handle(event, context).then(
    function (res) { callback(null, res); },
    function (err) {
      console.error('[werewolf-relay] fatal:', err && (err.stack || err.message || err));
      callback(null, resp(500, { ok: false, error: 'internal_error', message: String((err && err.message) || err).slice(0, 200) }));
    }
  );
};