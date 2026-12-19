'use strict';

/* ============================================================
 * UP主解析 · B站对标分析
 * 纯静态前端：数据经 bili-subtitle 阿里云 FC 中继转发（补设备指纹 + 注入登录 Cookie）
 * 登录凭证只保存在本浏览器 localStorage；中继只做只读转发，不落盘、不打日志
 * ============================================================ */

/* ================= 配置 ================= */

const WORKER_BASE = 'https://bili-subtitle-ovpdktbmmq.cn-hangzhou.fcapp.run';

const LS_LOGIN = 'bili-bench-login-v1';
const LS_WBI = 'bili-bench-wbi-v1';
const LS_CACHE = 'bili-bench-stats-cache-v1';
const LS_RECENT = 'bili-bench-recent-v1';
const WBI_TTL = 6 * 3600 * 1000;

// 批量抓字幕的节奏（基于真实风控实验：约 1 条/秒可持续，约 2 条/秒 13 条后触发 412）
const SUB_PACE_MS = 1200;        // 每条视频（view + player + 字幕 JSON）之间的基础间隔
const SUB_PACE_JITTER = 350;     // 随机抖动上限
const MAX_SUB_VIDEOS = 50;       // 单次字幕分析最多条数
const CACHE_MAX = 400;           // 本地统计缓存条数上限

// WBI 接口风控参数（与 bili-subtitle 相同思路：空间类接口需要这些浏览器指纹参数）
const DM_PARAMS = {
  dm_img_list: '[]',
  dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
  dm_cover_img_str: 'QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MgNjMwICgweDAwMDAzRTlCKSBEaXJlY3QzRDExIHZzXzVfMCBwc181XzAsIEQzRDExKUdvb2dsZSBJbmMuIChJbnRlbC',
  dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
};

/* ================= 状态 ================= */

const state = {
  login: null,          // { sessdata, dede, uname, face, exp }
  mid: 0,
  profile: null,        // { mid, name, face, sign, level, official, fans }
  profileStats: null,   // { avgPlay, medianPlay, maxPlay, hitCount, interactRate, perMonth, basisN, spanDays }
  videos: [],           // 最近投稿（最多 60 条）: { bvid, title, pic, created, length, play, danmaku, comment }
  videoTotal: 0,
  collections: [],      // { key, type:'season'|'series', id, name, cover, total, updated }
  activeCollKey: '',
  collDetailCache: {},  // key -> items
  collDetail: null,     // { key, name, type, items }
  videoSort: 'new',
  scopeColl: null,      // { key, name, items }
  sub: {
    running: false,
    analysis: null,     // { scopeName, results, agg, at }
    error: '',
    progress: { done: 0, total: 0, stage: '' },
  },
  pendingQuery: false,
  featTag: '全部',
  loadingName: '',
  cache: {},
};

/* ================= 基础工具 ================= */

function $(id) { return document.getElementById(id); }

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

function picUrl(u) {
  u = String(u || '');
  if (u.indexOf('//') === 0) return 'https:' + u;
  if (u.indexOf('http://') === 0) return 'https://' + u.slice(7);
  return u;
}

function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿';
  if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万';
  return n.toLocaleString('zh-CN');
}

function fmtExact(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(ts * 1000);
  const p = function (x) { return String(x).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function fmtSec(sec) {
  sec = Math.max(0, Number(sec) || 0);
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function fmtDurText(str) {
  // vlist 的 length 形如 "13:18" / "1:02:03"
  if (typeof str === 'number') return fmtSec(str);
  const parts = String(str || '0').split(':').map(Number);
  let sec = 0;
  for (let i = 0; i < parts.length; i++) sec = sec * 60 + (parts[i] || 0);
  return sec;
}

function toast(msg) {
  let el = $('toast');
  if (!el) { el = document.createElement('div'); el.id = 'toast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._t);
  el._t = setTimeout(function () { el.classList.remove('show'); }, 2200);
}

/* ================= 中继请求层 ================= */

function assertWorker() {
  if (!WORKER_BASE) throw new Error('中继服务未配置');
}

function cookieHeader() {
  if (!state.login || !state.login.sessdata) return '';
  let c = 'SESSDATA=' + state.login.sessdata;
  if (state.login.dede) c += '; DedeUserID=' + state.login.dede;
  return c;
}

async function biliFetch(kind, path, params, opts) {
  assertWorker();
  opts = opts || {};
  const qs = params ? new URLSearchParams(params).toString() : '';
  const url = WORKER_BASE + '/bili/' + kind + '/' + path + (qs ? '?' + qs : '');
  const headers = {};
  if (opts.auth !== false && state.login && state.login.sessdata) headers['x-bili-cookie'] = cookieHeader();
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, opts.timeout || 15000);
  try {
    const res = await fetch(url, { headers: headers, signal: ctrl.signal });
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.http = res.status;
      throw err;
    }
    return await res.json();
  } finally { clearTimeout(timer); }
}

async function fetchSubtitleJson(subUrl) {
  assertWorker();
  const u = WORKER_BASE + '/bili/cdn?url=' + encodeURIComponent(subUrl);
  const headers = {};
  if (state.login && state.login.sessdata) headers['x-bili-cookie'] = cookieHeader();
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 20000);
  try {
    const res = await fetch(u, { headers: headers, signal: ctrl.signal });
    if (!res.ok) { const err = new Error('字幕下载失败 HTTP ' + res.status); err.http = res.status; throw err; }
    return await res.json();
  } finally { clearTimeout(timer); }
}

/* ================= WBI 签名（移植自 Bili23-Downloader / bili-subtitle） ================= */

const WBI_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52
];

function getMixinKey(orig) {
  let s = '';
  for (let i = 0; i < WBI_TAB.length; i++) { if (WBI_TAB[i] < orig.length) s += orig[WBI_TAB[i]]; }
  return s.slice(0, 32);
}

function wbiSign(params, imgKey, subKey) {
  const mixin = getMixinKey(imgKey + subKey);
  const all = Object.assign({}, params, { wts: Math.round(Date.now() / 1000) });
  const keys = Object.keys(all).sort();
  const q = keys.map(function (k) {
    return k + '=' + encodeURIComponent(String(all[k]).replace(/[!'()*]/g, ''));
  }).join('&');
  return q + '&w_rid=' + md5(q + mixin);
}

async function getWbiKeys() {
  try {
    const c = JSON.parse(localStorage.getItem(LS_WBI) || 'null');
    if (c && c.img && c.sub && Date.now() - c.ts < WBI_TTL) return c;
  } catch (e) { /* 忽略坏缓存 */ }
  const j = await biliFetch('api', 'x/web-interface/nav', {}, {});
  const wbi = j.data && j.data.wbi_img;
  if (!wbi || !wbi.img_url || !wbi.sub_url) throw new Error('无法获取 WBI 签名密钥');
  const keys = {
    img: wbi.img_url.split('/').pop().split('.')[0],
    sub: wbi.sub_url.split('/').pop().split('.')[0],
    ts: Date.now(),
  };
  localStorage.setItem(LS_WBI, JSON.stringify(keys));
  return keys;
}

async function signedFetch(path, params) {
  const keys = await getWbiKeys();
  const qs = wbiSign(params, keys.img, keys.sub);
  const headers = {};
  if (state.login && state.login.sessdata) headers['x-bili-cookie'] = cookieHeader();
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 15000);
  try {
    const res = await fetch(WORKER_BASE + '/bili/api/' + path + '?' + qs, { headers: headers, signal: ctrl.signal });
    if (!res.ok) { const err = new Error('HTTP ' + res.status); err.http = res.status; throw err; }
    return await res.json();
  } finally { clearTimeout(timer); }
}

/* ================= 登录模块（扫码） ================= */

let pollTimer = null;
let pollKey = null;

function onBadgeClick() {
  if (state.login && state.login.sessdata) toggleUserPop();
  else openLogin();
}

const ICON_USER = '<svg class="lf-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/></svg>';

function initialChar(name) {
  const t = String(name || '').trim();
  return t ? t.slice(0, 1).toUpperCase() : 'U';
}

function renderBadge() {
  const b = $('loginBadge');
  if (!b) return;
  if (state.login && state.login.sessdata) {
    b.classList.add('ok');
    const uname = state.login.uname || 'B 站用户';
    b.title = '已登录：' + uname + '（点击查看账号）';
    b.setAttribute('aria-label', '已登录：' + uname);
    b.innerHTML = '';
    if (state.login.face) {
      const img = document.createElement('img');
      img.src = picUrl(state.login.face);
      img.alt = uname;
      img.referrerPolicy = 'no-referrer';
      img.onerror = function () {
        b.innerHTML = '';
        const sp = document.createElement('span');
        sp.className = 'lf-initial';
        sp.textContent = initialChar(uname);
        b.appendChild(sp);
      };
      b.appendChild(img);
    } else {
      const sp = document.createElement('span');
      sp.className = 'lf-initial';
      sp.textContent = initialChar(uname);
      b.appendChild(sp);
    }
  } else {
    b.classList.remove('ok');
    b.title = '未登录 · 点击扫码登录';
    b.setAttribute('aria-label', '未登录，点击扫码登录');
    b.innerHTML = ICON_USER;
  }
}

function toggleUserPop() {
  const pop = $('userPop');
  if (pop.style.display !== 'none') { pop.style.display = 'none'; return; }
  const av = $('upAvatar');
  av.removeAttribute('src');
  if (state.login.face) { av.src = picUrl(state.login.face); av.style.display = ''; } else { av.style.display = 'none'; }
  $('upName').textContent = state.login.uname || 'B 站用户';
  $('upUid').textContent = 'UID ' + (state.login.dede || '—');
  pop.style.display = '';
}

document.addEventListener('click', function (e) {
  const pop = $('userPop');
  if (!pop || pop.style.display === 'none') return;
  if (e.target.closest && (e.target.closest('#userPop') || e.target.closest('#loginBadge'))) return;
  pop.style.display = 'none';
});

function openLogin(reason) {
  stopPoll();
  const r = $('loginReason');
  if (r) r.textContent = reason || '';
  $('loginMask').style.display = '';
  $('qrRefresh').style.display = 'none';
  $('qrStatus').textContent = '正在获取二维码…';
  $('qrBox').innerHTML = '';
  biliFetch('passport', 'x/passport-login/web/qrcode/generate', {}, { auth: false }).then(function (j) {
    if (j.code !== 0 || !j.data) { $('qrStatus').textContent = '二维码获取失败，请点击刷新'; $('qrRefresh').style.display = ''; return; }
    pollKey = j.data.qrcode_key;
    const qr = qrcode(0, 'M');
    qr.addData(j.data.url);
    qr.make();
    $('qrBox').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0 });
    $('qrStatus').textContent = '请使用 B 站 App 扫码';
    pollTimer = setInterval(pollLogin, 2000);
    pollLogin();
  }).catch(function (e) {
    $('qrStatus').textContent = '网络错误：' + (e && e.message || e);
    $('qrRefresh').style.display = '';
  });
}

async function pollLogin() {
  if (!pollKey) return;
  let j;
  try { j = await biliFetch('passport', 'x/passport-login/web/qrcode/poll', { qrcode_key: pollKey }, { auth: false }); }
  catch (e) { return; }
  const st = (j.data && typeof j.data.code === 'number') ? j.data.code : j.code;
  const statusEl = $('qrStatus');
  if (st === 0) {
    stopPoll();
    let sessdata = '', dede = '';
    const list = Array.isArray(j.bili_cookies) ? j.bili_cookies : [];
    list.forEach(function (line) {
      let mm = /(?:^|[\s,])SESSDATA=([^;]+)/.exec(line);
      if (mm) sessdata = mm[1];
      mm = /(?:^|[\s,])DedeUserID=([^;]+)/.exec(line);
      if (mm) dede = mm[1];
    });
    if (!sessdata) {
      const cookies = (j.data.cookie_info && j.data.cookie_info.cookies) || [];
      cookies.forEach(function (c) { if (c.name === 'SESSDATA') sessdata = c.value; if (c.name === 'DedeUserID') dede = c.value; });
    }
    if (!sessdata && j.data.url) {
      try { const u = new URL(j.data.url); sessdata = u.searchParams.get('SESSDATA') || ''; dede = u.searchParams.get('DedeUserID') || ''; } catch (e) { /* 忽略 */ }
    }
    if (!sessdata) { statusEl.textContent = '登录失败：未取到凭证'; return; }
    statusEl.textContent = '登录成功，正在验证…';
    const ok = await verifyLogin(sessdata, dede);
    if (ok) {
      closeLogin();
      toast('登录成功');
      if (state.pendingQuery) {
        state.pendingQuery = false;
        startQuery();
      }
    } else {
      statusEl.textContent = '凭证校验失败，请重试';
    }
  } else if (st === 86090) {
    statusEl.textContent = '已扫码，请在手机上确认';
  } else if (st === 86038) {
    stopPoll();
    statusEl.textContent = '二维码已过期';
    $('qrRefresh').style.display = '';
  } else {
    statusEl.textContent = '请使用 B 站 App 扫码';
  }
}

function stopPoll() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  pollKey = null;
}

function closeLogin() {
  stopPoll();
  $('loginMask').style.display = 'none';
  if (!state.login && state.pendingQuery) {
    state.pendingQuery = false;
    hideLoading();
    setFeaturedVisible(true);
    setStatus('登录后才能解析 UP 主，登录成功后会自动开始', false);
  }
}

function maskClick(e) { if (e.target === e.currentTarget) closeLogin(); }

async function verifyLogin(sessdata, dede, silent) {
  const prev = state.login;
  state.login = { sessdata: sessdata, dede: dede, uname: '', face: '', exp: Date.now() + 25 * 86400 * 1000 };
  try {
    const j = await biliFetch('api', 'x/web-interface/nav', {}, {});
    const d = j.data || {};
    if (d.isLogin && d.uname) {
      state.login.uname = d.uname;
      state.login.face = d.face || '';
      localStorage.setItem(LS_LOGIN, JSON.stringify(state.login));
      renderBadge();
      return true;
    }
    state.login = prev;
    return false;
  } catch (e) {
    if (silent) { state.login = prev; return false; }
    state.login = prev;
    return false;
  }
}

function logout() {
  state.login = null;
  localStorage.removeItem(LS_LOGIN);
  const pop = $('userPop');
  if (pop) pop.style.display = 'none';
  renderBadge();
  toast('已退出登录');
}

async function restoreLogin() {
  const raw = localStorage.getItem(LS_LOGIN);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw);
    if (!saved.sessdata) return;
    state.login = saved;
    const j = await biliFetch('api', 'x/web-interface/nav', {}, {});
    const d = j.data || {};
    if (d.isLogin && d.uname) {
      state.login.uname = d.uname;
      state.login.face = d.face || '';
      localStorage.setItem(LS_LOGIN, JSON.stringify(state.login));
    } else {
      state.login = null;
      localStorage.removeItem(LS_LOGIN);
    }
  } catch (e) { /* 网络失败时保留本地状态，不打断使用 */ }
  renderBadge();
}

/* ================= 本地统计缓存 ================= */

function loadCache() {
  try { state.cache = JSON.parse(localStorage.getItem(LS_CACHE) || '{}') || {}; } catch (e) { state.cache = {}; }
}

function pruneCache() {
  const keys = Object.keys(state.cache);
  if (keys.length <= CACHE_MAX) return;
  keys.sort(function (a, b) { return (state.cache[a].ts || 0) - (state.cache[b].ts || 0); });
  while (keys.length > CACHE_MAX) delete state.cache[keys.shift()];
}

function persistCache() {
  try { localStorage.setItem(LS_CACHE, JSON.stringify(state.cache)); } catch (e) { /* 容量不足则忽略 */ }
}

/* ================= 输入解析 ================= */

async function resolveMid(raw) {
  raw = String(raw || '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);

  const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/);
  let text = urlMatch ? urlMatch[0] : raw;

  if (/b23\.tv\//i.test(text)) {
    try {
      const r = await fetch(WORKER_BASE + '/resolve?url=' + encodeURIComponent(text));
      const j = await r.json();
      if (j.code === 0 && j.data && j.data.url) text = j.data.url;
    } catch (e) { /* 继续用原串解析 */ }
  }
  let m = /space\.bilibili\.com\/(\d+)/i.exec(text);
  if (m) return Number(m[1]);
  m = /[?&](?:mid|uid|vmid)=(\d+)/i.exec(text);
  if (m) return Number(m[1]);
  m = /(BV[0-9A-Za-z]{10})/.exec(text);
  if (m) {
    const j = await biliFetch('api', 'x/web-interface/view', { bvid: m[1] });
    if (j && j.code === 0 && j.data && j.data.owner) return Number(j.data.owner.mid);
    throw new Error('未能通过该视频获取 UP 主信息（' + ((j && j.message) || '请检查链接') + '）');
  }
  return 0;
}

/* ================= 数据加载 ================= */

function setStatus(text, spinning, isErr) {
  const box = $('statusBox');
  const lb = $('loadingBox');
  if (!text) { box.style.display = 'none'; box.innerHTML = ''; return; }
  if (!isErr && lb && lb.dataset.active === '1') {
    const lt = $('lbText');
    if (lt) lt.textContent = text;
    box.style.display = 'none'; box.innerHTML = '';
    return;
  }
  box.style.display = '';
  box.className = 'status-box' + (isErr ? ' err' : '');
  box.innerHTML = (spinning ? '<span class="spinner"></span>' : '') + esc(text);
}

/* ================= 加载占位 ================= */

function showLoading(face, name) {
  const box = $('loadingBox');
  if (!box) return;
  const av = $('lbAvatar');
  if (av) {
    if (face) { av.src = picUrl(face); av.style.display = ''; }
    else { av.removeAttribute('src'); av.style.display = 'none'; }
  }
  $('lbTitle').textContent = name ? ('正在解析：' + name) : '正在解析…';
  $('lbText').textContent = '正在获取 UP 主资料…';
  box.style.display = '';
  box.dataset.active = '1';
}

function hideLoading() {
  const box = $('loadingBox');
  if (!box) return;
  box.style.display = 'none';
  box.dataset.active = '';
}

function resetForNewUp() {
  state.mid = 0; state.profile = null; state.profileStats = null;
  state.videos = []; state.videoTotal = 0;
  state.collections = []; state.activeCollKey = ''; state.collDetailCache = {}; state.collDetail = null;
  state.scopeColl = null;
  state.sub.running = false; state.sub.analysis = null; state.sub.error = '';
  state.sub.progress = { done: 0, total: 0, stage: '' };
  $('result').style.display = 'none';
  $('subAnalysis').style.display = 'none';
  $('subProgress').style.display = 'none';
  $('subError').style.display = 'none';
  $('collDetail').style.display = 'none';
  resetScopeSelect();
}

function parseVlist(v) {
  return {
    bvid: v.bvid,
    title: v.title || '',
    pic: picUrl(v.pic || ''),
    created: v.created || 0,
    length: fmtDurText(v.length),
    play: Number(v.play) || 0,
    danmaku: Number(v.video_review) || 0,
    comment: Number(v.comment) || 0,
    desc: v.description || '',
  };
}

async function loadUp(mid) {
  resetForNewUp();
  state.mid = mid;

  // 1) 账号资料 + 粉丝数
  setStatus('正在获取 UP 主资料…', true);
  const info = await signedFetch('x/space/wbi/acc/info', Object.assign({ mid: mid, platform: 'web', web_location: 1550101 }, DM_PARAMS));
  if (!info || info.code !== 0 || !info.data) {
    throw new Error('获取 UP 主资料失败：' + ((info && info.message) || ('code ' + (info && info.code))) + '。登录状态可能已失效，可尝试退出后重新扫码。');
  }
  const d = info.data;
  let fans = 0;
  try {
    const st = await biliFetch('api', 'x/relation/stat', { vmid: mid });
    if (st && st.code === 0 && st.data) fans = Number(st.data.follower) || 0;
  } catch (e) { /* 粉丝数失败不阻塞 */ }
  state.profile = {
    mid: mid,
    name: d.name || ('UID ' + mid),
    face: picUrl(d.face || ''),
    sign: d.sign || '',
    level: d.level || 0,
    official: (d.official && d.official.title) ? d.official.title : '',
    fans: fans,
  };
  if ($('loadingBox').dataset.active === '1') {
    $('lbTitle').textContent = '正在解析：' + state.profile.name;
    if (state.profile.face) { const av = $('lbAvatar'); av.src = state.profile.face; av.style.display = ''; }
  }

  // 2) 近期投稿（最多 2 页 = 60 条）
  setStatus('正在获取近期投稿…', true);
  let page1 = await signedFetch('x/space/wbi/arc/search', Object.assign({ mid: mid, pn: 1, ps: 30, order: 'pubdate', platform: 'web', web_location: 1550101 }, DM_PARAMS));
  if (!page1 || page1.code !== 0 || !page1.data) {
    throw new Error('获取投稿列表失败：' + ((page1 && page1.message) || ('code ' + (page1 && page1.code))) + '（可能是风控校验失败，请稍后重试或重新登录）');
  }
  const list1 = (page1.data.list && page1.data.list.vlist) || [];
  state.videoTotal = (page1.data.page && page1.data.page.count) || list1.length;
  state.videos = list1.map(parseVlist);
  if (state.videoTotal > 30 && list1.length === 30) {
    await sleep(450);
    try {
      const page2 = await signedFetch('x/space/wbi/arc/search', Object.assign({ mid: mid, pn: 2, ps: 30, order: 'pubdate', platform: 'web', web_location: 1550101 }, DM_PARAMS));
      if (page2 && page2.code === 0 && page2.data && page2.data.list && page2.data.list.vlist) {
        state.videos = state.videos.concat(page2.data.list.vlist.map(parseVlist));
      }
    } catch (e) { /* 第二页失败就用第一页 */ }
  }

  // 3) 合集与系列
  setStatus('正在获取合集与系列…', true);
  try {
    let pageNum = 1, fetched = 0, total = null;
    while (pageNum <= 3) {
      const j = await biliFetch('api', 'x/polymer/web-space/seasons_series_list', { mid: mid, page_num: pageNum, page_size: 20 });
      if (!j || j.code !== 0 || !j.data || !j.data.items_lists) break;
      const il = j.data.items_lists;
      total = il.page && il.page.total;
      (il.seasons_list || []).forEach(function (s) {
        const m = s.meta || {};
        state.collections.push({
          key: 's-' + m.season_id, type: 'season', id: m.season_id,
          name: m.title || m.name || '未命名合集', cover: picUrl(m.cover || ''),
          total: Number(m.total) || 0, updated: m.ptime || 0,
        });
      });
      (il.series_list || []).forEach(function (s) {
        const m = s.meta || {};
        state.collections.push({
          key: 'r-' + m.series_id, type: 'series', id: m.series_id,
          name: m.name || '未命名系列', cover: picUrl(m.cover || ''),
          total: Number(m.total) || 0, updated: m.mtime || m.last_update_ts || 0,
        });
      });
      fetched += (il.seasons_list || []).length + (il.series_list || []).length;
      if (!total || fetched >= total) break;
      pageNum++;
      await sleep(350);
    }
  } catch (e) { /* 合集失败不影响主流程 */ }

  // 4) 渲染
  computeProfileStats();
  renderProfile();
  renderCollections();
  renderVideos();
  renderScopeSelect();
  renderSubState();
  renderPack();
  setStatus('', false);
  hideLoading();
  state.loadingName = '';
  $('result').style.display = '';
  pushRecent(state.profile);
  updateUrlMid(mid, true);
  try { $('result').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* 忽略 */ }
}

/* ================= 账号概览 ================= */

function median(arr) {
  if (!arr || !arr.length) return 0;
  const a = arr.slice().sort(function (x, y) { return x - y; });
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function percentile(arr, p) {
  if (!arr || !arr.length) return 0;
  const a = arr.slice().sort(function (x, y) { return x - y; });
  const idx = Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1));
  return a[idx];
}

function computeProfileStats() {
  const vs = state.videos;
  const n = vs.length;
  const plays = vs.map(function (v) { return v.play; });
  const sumPlay = plays.reduce(function (a, b) { return a + b; }, 0);
  const med = median(plays);
  const hitCount = vs.filter(function (v) { return v.play > 0 && v.play >= med * 2; }).length;
  let sumDm = 0, sumCm = 0;
  vs.forEach(function (v) { sumDm += v.danmaku; sumCm += v.comment; });
  const created = vs.map(function (v) { return v.created; }).filter(Boolean);
  let spanDays = 0, perMonth = 0;
  if (created.length >= 2) {
    spanDays = Math.max(1, (Math.max.apply(null, created) - Math.min.apply(null, created)) / 86400);
    perMonth = n / spanDays * 30.4;
  }
  state.profileStats = {
    basisN: n,
    avgPlay: n ? Math.round(sumPlay / n) : 0,
    medianPlay: Math.round(med),
    maxPlay: n ? Math.max.apply(null, plays) : 0,
    hitCount: hitCount,
    interactRate: sumPlay ? (sumDm + sumCm) / sumPlay * 100 : 0,
    spanDays: Math.round(spanDays),
    perMonth: perMonth,
  };
}

function delta(n) { return '<span class="delta">' + n + '</span>'; }

function renderProfile() {
  const p = state.profile, s = state.profileStats;
  if (!p || !s) return;
  const official = p.official ? '<span class="pf-badge official" title="' + esc(p.official) + '">✓ ' + esc(p.official.length > 12 ? p.official.slice(0, 12) + '…' : p.official) + '</span>' : '';
  const html = ''
    + '<div class="profile-top">'
    +   '<img class="pf-avatar" src="' + esc(p.face) + '" referrerpolicy="no-referrer" alt="">'
    +   '<div class="pf-main">'
    +     '<div class="pf-name-row"><span class="pf-name">' + esc(p.name) + '</span>' + official + '<span class="pf-badge level">LV' + esc(p.level) + '</span></div>'
    +     '<div class="pf-sign">' + (p.sign ? esc(p.sign) : '这个人很神秘，什么都没有写') + '</div>'
    +     '<div class="pf-uid">UID ' + esc(p.mid) + '<a class="pf-link" target="_blank" rel="noopener" href="https://space.bilibili.com/' + esc(p.mid) + '">前往 B 站主页 ↗</a></div>'
    +   '</div>'
    + '</div>'
    + '<div class="kpi-grid">'
    +   kpi('粉丝数', fmtNum(p.fans), '', 'B 站实时')
    +   kpi('投稿总数', fmtExact(state.videoTotal), '条', '')
    +   kpi('近期均播放', fmtNum(s.avgPlay), '', '基于最近 ' + s.basisN + ' 条')
    +   kpi('播放中位数', fmtNum(s.medianPlay), '', '一半视频低于此值')
    +   kpi('爆款条数', String(s.hitCount), '条', '播放 ≥ 中位数 2 倍')
    +   kpi('互动率', s.interactRate.toFixed(1), '%', '（弹幕+评论）/ 播放')
    +   kpi('更新频率', s.perMonth ? s.perMonth.toFixed(1) : '—', s.perMonth ? '条/月' : '', '近 ' + s.basisN + ' 条跨度 ' + s.spanDays + ' 天')
    + '</div>'
    + '<div class="basis-note">* 以上统计基于最近 ' + s.basisN + ' 条投稿（最多取最近 60 条）；播放量最高的一条：' + fmtNum(s.maxPlay) + '。B 站暂未提供全量视频的公开播放总和，故“近期均播放”不是账号历史总播放。</div>';
  $('profileCard').innerHTML = html;
}

function kpi(label, val, unit, sub) {
  return '<div class="kpi"><div class="k-label">' + esc(label) + '</div><div class="k-val">' + esc(val) + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</div>' + (sub ? '<div class="k-sub">' + esc(sub) + '</div>' : '') + '</div>';
}

/* ================= 合集 / 系列 ================= */

function renderCollections() {
  const wrap = $('collectionsCard');
  const grid = $('collGrid');
  const list = state.collections;
  if (!list.length) { $('collCount').textContent = '0 个'; grid.innerHTML = '<div class="empty-note">这位 UP 主没有公开的合集或系列。</div>'; return; }
  $('collCount').textContent = list.length + ' 个';
  grid.innerHTML = list.map(function (c) {
    const active = state.activeCollKey === c.key ? ' active' : '';
    const typeLabel = c.type === 'season' ? '合集' : '系列';
    return '<div class="coll-card' + active + '" onclick="openCollection(\'' + c.key + '\')">'
      + '<div class="coll-cover"><img loading="lazy" referrerpolicy="no-referrer" src="' + esc(c.cover) + '" alt=""><span class="coll-type">' + typeLabel + '</span></div>'
      + '<div class="coll-info"><div class="coll-title">' + esc(c.name) + '</div>'
      + '<div class="coll-meta">共 ' + esc(c.total) + ' 集' + (c.updated ? ' · 更新至 ' + fmtDate(c.updated) : '') + '</div></div></div>';
  }).join('');
}

async function openCollection(key) {
  const c = state.collections.find(function (x) { return x.key === key; });
  if (!c) return;
  state.activeCollKey = key;
  renderCollections();
  const detail = $('collDetail');
  detail.style.display = '';
  if (state.collDetailCache[key]) {
    state.collDetail = { key: key, name: c.name, type: c.type, items: state.collDetailCache[key] };
    renderCollDetail();
    return;
  }
  state.collDetail = { key: key, name: c.name, type: c.type, items: [], loading: true };
  renderCollDetail();
  try {
    const items = await fetchCollArchives(c);
    state.collDetailCache[key] = items;
    if (state.activeCollKey !== key) return;
    state.collDetail = { key: key, name: c.name, type: c.type, items: items };
    renderCollDetail();
  } catch (e) {
    if (state.activeCollKey !== key) return;
    state.collDetail = { key: key, name: c.name, type: c.type, items: [], error: (e && e.message) || String(e) };
    renderCollDetail();
  }
}

async function fetchCollArchives(c) {
  const out = [];
  let pn = 1, total = null;
  while (pn <= 8) {
    let j;
    if (c.type === 'season') {
      j = await biliFetch('api', 'x/polymer/web-space/seasons_archives_list', { mid: state.mid, season_id: c.id, page_num: pn, page_size: 30 });
      if (!j || j.code !== 0 || !j.data) throw new Error((j && j.message) || '合集内容获取失败');
      (j.data.archives || []).forEach(function (a) {
        out.push({ bvid: a.bvid, title: a.title || '', pic: picUrl(a.pic || ''), play: Number(a.stat && a.stat.view) || 0, danmaku: Number(a.stat && a.stat.danmaku) || 0, duration: Number(a.duration) || 0, pubdate: a.pubdate || 0 });
      });
      total = (j.data.page && j.data.page.total) || c.total || out.length;
      if (!j.data.archives || j.data.archives.length < 30) break;
    } else {
      j = await biliFetch('api', 'x/series/archives', { mid: state.mid, series_id: c.id, pn: pn, ps: 30 });
      if (!j || j.code !== 0 || !j.data) throw new Error((j && j.message) || '系列内容获取失败');
      (j.data.archives || []).forEach(function (a) {
        out.push({ bvid: a.bvid, title: a.title || '', pic: picUrl(a.pic || ''), play: Number(a.stat && a.stat.view) || 0, danmaku: Number(a.stat && a.stat.danmaku) || 0, duration: Number(a.duration) || 0, pubdate: a.pubdate || 0 });
      });
      total = (j.data.page && j.data.page.total) || c.total || out.length;
      if (!j.data.archives || j.data.archives.length < 30) break;
    }
    if (total && out.length >= total) break;
    pn++;
    await sleep(400);
  }
  return out;
}

function renderCollDetail() {
  const d = state.collDetail;
  const el = $('collDetail');
  if (!d) { el.style.display = 'none'; return; }
  el.style.display = '';
  if (d.loading) {
    el.innerHTML = '<div class="coll-detail-head"><h3>' + esc(d.name) + '</h3><span class="count">正在加载视频列表…</span></div>';
    return;
  }
  if (d.error) {
    el.innerHTML = '<div class="coll-detail-head"><h3>' + esc(d.name) + '</h3><span class="count">加载失败：' + esc(d.error) + '</span></div>';
    return;
  }
  const items = d.items;
  const totalPlay = items.reduce(function (a, b) { return a + (b.play || 0); }, 0);
  const head = '<div class="coll-detail-head">'
    + '<h3>' + (d.type === 'season' ? '合集' : '系列') + ' · ' + esc(d.name) + '</h3>'
    + '<span class="count">共 ' + items.length + ' 集 · 合计播放 ' + fmtNum(totalPlay) + ' · 平均 ' + fmtNum(items.length ? Math.round(totalPlay / items.length) : 0) + '</span>'
    + '<span class="sec-tools"><button class="btn sm" onclick="useCollectionForSub()">用该合集做字幕分析</button><button class="btn ghost sm" onclick="closeCollection()">收起</button></span>'
    + '</div>';
  const rows = items.map(function (a) {
    return '<div class="cv-row">'
      + '<img class="cv-cover" loading="lazy" referrerpolicy="no-referrer" src="' + esc(a.pic) + '" alt="">'
      + '<div class="cv-main"><a class="cv-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(a.bvid) + '">' + esc(a.title) + '</a>'
      + '<div class="cv-meta">' + fmtDate(a.pubdate) + ' · 时长 ' + fmtSec(a.duration) + (a.danmaku ? ' · 弹幕 ' + fmtNum(a.danmaku) : '') + '</div></div>'
      + '<div class="cv-play">▶ ' + fmtNum(a.play) + '</div></div>';
  }).join('');
  el.innerHTML = head + '<div class="coll-detail-list">' + rows + '</div>';
}

function closeCollection() {
  state.activeCollKey = '';
  state.collDetail = null;
  $('collDetail').style.display = 'none';
  renderCollections();
}

function useCollectionForSub() {
  const d = state.collDetail;
  if (!d || !d.items.length) return;
  state.scopeColl = { key: d.key, name: d.name, items: d.items };
  renderScopeSelect();
  const sel = $('subScope');
  sel.value = 'coll';
  $('subtitleCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
  toast('已选为字幕分析范围：' + d.name + '（共 ' + d.items.length + ' 集）');
}

/* ================= 近期投稿表格 ================= */

function sortedVideos() {
  const arr = state.videos.slice();
  if (state.videoSort === 'play') arr.sort(function (a, b) { return b.play - a.play; });
  else if (state.videoSort === 'danmaku') arr.sort(function (a, b) { return b.danmaku - a.danmaku; });
  else if (state.videoSort === 'comment') arr.sort(function (a, b) { return b.comment - a.comment; });
  else arr.sort(function (a, b) { return b.created - a.created; });
  return arr;
}

function renderVideos() {
  const wrap = $('videoTableWrap');
  const vs = sortedVideos();
  const med = median(state.videos.map(function (v) { return v.play; }));
  $('videoCount').textContent = '最近 ' + state.videos.length + ' 条 / 共 ' + fmtExact(state.videoTotal) + ' 条投稿';
  if (!vs.length) { wrap.innerHTML = '<div class="empty-note">暂无投稿数据</div>'; return; }
  const rows = vs.map(function (v, i) {
    const hit = v.play > 0 && v.play >= med * 2 ? '<span class="hit-tag">爆款</span>' : '';
    return '<tr>'
      + '<td class="num hide-sm">' + (i + 1) + '</td>'
      + '<td><a target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '"><img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="' + esc(v.pic) + '" alt=""></a></td>'
      + '<td><a class="v-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '">' + esc(v.title) + '</a>' + hit + '<div class="v-sub">' + esc(v.bvid) + '</div></td>'
      + '<td class="hide-sm">' + fmtDate(v.created) + '</td>'
      + '<td class="hide-sm">' + fmtSec(v.length) + '</td>'
      + '<td class="num"><b>' + fmtNum(v.play) + '</b></td>'
      + '<td class="num">' + fmtNum(v.danmaku) + '</td>'
      + '<td class="num hide-sm">' + fmtNum(v.comment) + '</td>'
      + '</tr>';
  }).join('');
  wrap.innerHTML = '<table class="vtable"><thead><tr>'
    + '<th class="num hide-sm">#</th><th>封面</th><th>标题（点击跳转 B 站）</th><th class="hide-sm">发布</th><th class="hide-sm">时长</th><th class="num">播放</th><th class="num">弹幕</th><th class="num hide-sm">评论</th>'
    + '</tr></thead><tbody>' + rows + '</tbody></table>';
}

/* ================= 字幕风格分析 ================= */

function resetScopeSelect() {
  const sel = $('subScope');
  if (!sel) return;
  const maxN = state.videos.length;
  const opts = [10, 20, 30, 50].filter(function (n) { return n <= Math.max(10, maxN); });
  sel.innerHTML = opts.map(function (n) {
    return '<option value="' + n + '">最近 ' + n + ' 条投稿</option>';
  }).join('');
  if (maxN > 0 && maxN < 10) sel.innerHTML = '<option value="10">最近 ' + maxN + ' 条投稿</option>';
}

function renderScopeSelect() {
  const sel = $('subScope');
  resetScopeSelect();
  if (state.scopeColl) {
    const opt = document.createElement('option');
    opt.value = 'coll';
    opt.textContent = '合集《' + state.scopeColl.name + '》（共 ' + state.scopeColl.items.length + ' 集）';
    sel.appendChild(opt);
  }
}

function buildSubtitleScope() {
  const val = $('subScope').value;
  if (val === 'coll' && state.scopeColl) {
    const items = state.scopeColl.items.slice(0, MAX_SUB_VIDEOS).map(function (a) {
      return { bvid: a.bvid, title: a.title, pic: a.pic, play: a.play };
    });
    return { name: '合集《' + state.scopeColl.name + '》', items: items, truncated: state.scopeColl.items.length > MAX_SUB_VIDEOS };
  }
  const n = parseInt(val, 10) || 10;
  const items = state.videos.slice(0, n).map(function (v) {
    return { bvid: v.bvid, title: v.title, pic: v.pic, play: v.play };
  });
  return { name: '最近 ' + items.length + ' 条投稿', items: items, truncated: false };
}

function cleanLen(s) {
  return String(s || '').replace(/[\s\u3000，。！？、；：,.!?;:"'“”‘’（）()《》<>〈〉【】\[\]{}…—\-~·]/g, '').length;
}

function analyzeCues(cues) {
  const lens = [];
  const buckets = [0, 0, 0, 0, 0, 0];
  let totalDur = 0, gapSum = 0, gapCount = 0;
  const opening = [];
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    const len = cleanLen(c.content);
    if (len > 0) {
      lens.push(len);
      if (len <= 5) buckets[0]++;
      else if (len <= 10) buckets[1]++;
      else if (len <= 15) buckets[2]++;
      else if (len <= 20) buckets[3]++;
      else if (len <= 25) buckets[4]++;
      else buckets[5]++;
    }
    let from = Number(c.from) || 0, to = Number(c.to) || 0;
    let dur = to - from;
    if (dur > 0 && dur < 120) totalDur += dur;
    if (i > 0) {
      const gap = Math.max(0, from - (Number(cues[i - 1].to) || 0));
      if (gap >= 0 && gap <= 30) { gapSum += gap; gapCount++; }
    }
    if (i < 3) opening.push({ from: from, to: to, content: String(c.content || '').trim() });
  }
  const n = lens.length;
  const totalChars = lens.reduce(function (a, b) { return a + b; }, 0);
  return {
    nCues: n,
    totalChars: totalChars,
    totalDur: +totalDur.toFixed(2),
    gapSum: +gapSum.toFixed(2),
    gapCount: gapCount,
    lens: lens,
    buckets: buckets,
    opening: opening,
    avgChars: n ? +(totalChars / n).toFixed(1) : 0,
    medianChars: +median(lens).toFixed(1),
    p90Chars: percentile(lens, 0.9),
    cps: totalDur > 0 ? +(totalChars / totalDur).toFixed(2) : 0,
    cuesPerMin: totalDur > 0 ? +(n / (totalDur / 60)).toFixed(1) : 0,
    avgCueDur: n && totalDur > 0 ? +(totalDur / n).toFixed(2) : 0,
    avgGap: gapCount ? +(gapSum / gapCount).toFixed(2) : 0,
  };
}

function aggregateResults(results) {
  const okRows = results.filter(function (r) { return r.ok && r.hasSub; });
  const allLens = [];
  const buckets = [0, 0, 0, 0, 0, 0];
  let totalChars = 0, totalDur = 0, totalCues = 0, gapSum = 0, gapCount = 0;
  okRows.forEach(function (r) {
    (r.lens || []).forEach(function (x) { allLens.push(x); });
    for (let i = 0; i < 6; i++) buckets[i] += (r.buckets && r.buckets[i]) || 0;
    totalChars += r.totalChars || 0;
    totalDur += r.totalDur || 0;
    totalCues += r.nCues || 0;
    gapSum += r.gapSum || 0;
    gapCount += r.gapCount || 0;
  });
  return {
    total: results.length,
    okVideos: results.filter(function (r) { return r.ok; }).length,
    hasSubVideos: okRows.length,
    noSubVideos: results.filter(function (r) { return r.ok && !r.hasSub; }).length,
    failedVideos: results.filter(function (r) { return !r.ok; }).length,
    coverage: results.length ? Math.round(okRows.length / results.length * 100) : 0,
    totalCues: totalCues,
    totalChars: totalChars,
    totalDur: +totalDur.toFixed(2),
    lens: allLens,
    buckets: buckets,
    avgChars: totalCues ? +(totalChars / totalCues).toFixed(1) : 0,
    medianChars: +median(allLens).toFixed(1),
    p90Chars: percentile(allLens, 0.9),
    cps: totalDur > 0 ? +(totalChars / totalDur).toFixed(2) : 0,
    cuesPerMin: totalDur > 0 ? +(totalCues / (totalDur / 60)).toFixed(1) : 0,
    avgCueDur: totalCues && totalDur > 0 ? +(totalDur / totalCues).toFixed(2) : 0,
    avgGap: gapCount ? +(gapSum / gapCount).toFixed(2) : 0,
  };
}

function stripForCache(row) {
  return {
    ts: Date.now(), ok: true, hasSub: row.hasSub, note: row.note || '',
    nCues: row.nCues || 0, totalChars: row.totalChars || 0, totalDur: row.totalDur || 0,
    gapSum: row.gapSum || 0, gapCount: row.gapCount || 0, lens: row.lens || [], buckets: row.buckets || [0, 0, 0, 0, 0, 0],
    opening: row.opening || [], avgChars: row.avgChars || 0, medianChars: row.medianChars || 0, p90Chars: row.p90Chars || 0,
    cps: row.cps || 0, cuesPerMin: row.cuesPerMin || 0, avgCueDur: row.avgCueDur || 0, avgGap: row.avgGap || 0,
  };
}

function buildStyleFp(agg) {
  if (!agg || !agg.totalCues) return '';
  const lenTxt = agg.avgChars <= 10 ? '短句为主' : (agg.avgChars <= 16 ? '句中长度' : '长句为主');
  const paceTxt = agg.cps >= 5 ? '语速偏快' : (agg.cps >= 3.5 ? '语速适中' : '语速偏慢');
  const densTxt = agg.cuesPerMin >= 24 ? '高密度快节奏' : (agg.cuesPerMin >= 16 ? '节奏紧凑' : '节奏舒缓');
  return '风格指纹：' + lenTxt + '（平均每条 ' + agg.avgChars.toFixed(1) + ' 字）· ' + paceTxt + '（' + agg.cps.toFixed(1) + ' 字/秒）· ' + densTxt + '（' + agg.cuesPerMin.toFixed(1) + ' 条/分钟）';
}

async function runSubAnalysis() {
  if (state.sub.running) return;
  if (!state.login) { state.pendingQuery = false; openLogin('分析字幕需要登录 B 站：字幕列表与字幕下载仅在登录后可见'); return; }
  const scope = buildSubtitleScope();
  if (!scope.items.length) { toast('没有可分析的视频'); return; }

  state.sub.running = true;
  state.sub.error = '';
  state.sub.analysis = null;
  state.sub.progress = { done: 0, total: scope.items.length, stage: '准备开始…' };
  $('subAnalysis').style.display = 'none';
  $('subError').style.display = 'none';
  $('subStartBtn').disabled = true;
  $('subStartBtn').textContent = '分析中…';
  renderSubProgress();

  const results = [];
  let riskMsg = '';
  let processed = 0;

  for (let i = 0; i < scope.items.length; i++) {
    const v = scope.items[i];
    state.sub.progress.done = i;
    state.sub.progress.stage = '正在处理《' + String(v.title || v.bvid).slice(0, 18) + '…';
    renderSubProgress();

    // 命中本地缓存：直接用，不发请求
    const cached = state.cache[v.bvid];
    if (cached && cached.ok) {
      const row = Object.assign({ bvid: v.bvid, title: v.title, pic: v.pic || '', play: v.play || 0 }, cached);
      results.push(row);
      processed++;
      continue;
    }

    let row = { bvid: v.bvid, title: v.title, pic: v.pic || '', play: v.play || 0, ok: false, hasSub: false };
    try {
      const view = await biliFetch('api', 'x/web-interface/view', { bvid: v.bvid });
      if (!view || view.code !== 0 || !view.data) throw new Error('视频信息失败：' + ((view && view.message) || ('code ' + (view && view.code))));
      const d = view.data;
      row.title = v.title || d.title || '';
      row.pic = v.pic || picUrl(d.pic || '');
      row.play = (d.stat && d.stat.view) || v.play || 0;
      row.pubdate = d.pubdate || 0;
      row.cid = d.cid;
      row.stat = { view: d.stat.view, like: d.stat.like, coin: d.stat.coin, favorite: d.stat.favorite, share: d.stat.share, reply: d.stat.reply, danmaku: d.stat.danmaku };

      const pv = await biliFetch('api', 'x/player/v2', { bvid: v.bvid, cid: d.cid });
      if (!pv || pv.code !== 0) {
        const code = pv && pv.code;
        if (code === -412 || code === -352 || code === -799 || code === -403) {
          riskMsg = 'B 站返回 ' + code + '（' + ((pv && pv.message) || '风控校验') + '）';
          break;
        }
        throw new Error('字幕列表失败：' + ((pv && pv.message) || ('code ' + code)));
      }
      const subs = (pv.data && pv.data.subtitle && pv.data.subtitle.subtitles) || [];
      let sub = subs.find(function (s) { return s.lan === 'ai-zh'; })
        || subs.find(function (s) { return s.lan && String(s.lan).indexOf('zh') === 0; })
        || subs[0];
      if (!sub) {
        row.ok = true; row.hasSub = false; row.note = '该视频没有可用字幕';
      } else {
        let subUrl = String(sub.subtitle_url || '');
        if (subUrl.indexOf('//') === 0) subUrl = 'https:' + subUrl;
        const sj = await fetchSubtitleJson(subUrl);
        const cues = (sj && Array.isArray(sj.body) ? sj.body : []).filter(function (c) { return c && typeof c.content === 'string'; });
        if (!cues.length) { row.ok = true; row.hasSub = false; row.note = '字幕内容为空'; }
        else { Object.assign(row, analyzeCues(cues)); row.ok = true; row.hasSub = true; row.lan = sub.lan || ''; row.note = ''; }
      }
    } catch (e) {
      if (e && (e.http === 412 || e.http === 429)) {
        riskMsg = 'B 站返回 HTTP ' + e.http + '（请求过于频繁，触发临时限流）';
        break;
      }
      row.ok = false; row.hasSub = false; row.error = (e && e.message) || String(e);
    }

    if (row.ok) {
      const strip = stripForCache(row);
      strip.play = row.play; strip.title = row.title; strip.pic = row.pic;
      state.cache[row.bvid] = strip;
      pruneCache(); persistCache();
    }
    results.push(row);
    processed++;
    state.sub.progress.done = i + 1;
    renderSubProgress();

    const isLast = i === scope.items.length - 1;
    if (!isLast) await sleep(SUB_PACE_MS + Math.random() * SUB_PACE_JITTER);
  }

  state.sub.running = false;
  $('subStartBtn').disabled = false;
  $('subStartBtn').textContent = '重新分析字幕';
  $('subProgress').style.display = 'none';
  state.sub.progress.done = results.length;

  if (!results.length) {
    state.sub.error = (riskMsg || '没有拿到任何可用数据') + '。未产生分析结果，请稍后重试。';
    renderSubState();
    return;
  }

  // 只把“有字幕”的分析纳入统计；失败/无字幕在明细中说明
  const agg = aggregateResults(results);
  state.sub.analysis = {
    scopeName: scope.name + (scope.truncated ? '（仅取前 ' + MAX_SUB_VIDEOS + ' 集）' : ''),
    results: results,
    agg: agg,
    at: Date.now(),
    truncated: !!scope.truncated,
  };
  state.sub.error = riskMsg ? (riskMsg + '。已停止抓取并保留前面已分析的结果。B 站播放器接口的限流一般需要等 5–15 分钟才恢复，建议稍后再试，或把分析范围调小。') : '';
  renderSubState();
  renderPack();
}

function renderSubProgress() {
  const p = state.sub.progress;
  const box = $('subProgress');
  box.style.display = '';
  const pct = p.total ? Math.round(p.done / p.total * 100) : 0;
  $('subBarFill').style.width = pct + '%';
  $('subProgressText').textContent = '已处理 ' + p.done + ' / ' + p.total + ' · ' + p.stage;
}

function renderSubState() {
  const A = state.sub.analysis;
  const errEl = $('subError');
  if (state.sub.error) { errEl.style.display = ''; errEl.textContent = '⚠️ ' + state.sub.error; } else errEl.style.display = 'none';
  if (!A) { $('subAnalysis').style.display = 'none'; return; }
  $('subAnalysis').style.display = '';
  $('subAnalysis').innerHTML = renderAnalysisHtml(A);
}

function renderAnalysisHtml(A) {
  const agg = A.agg;
  const has = agg.hasSubVideos > 0;
  let html = '';

  if (has) html += '<div class="style-fp">' + esc(buildStyleFp(agg)) + '</div>';

  html += '<div class="analysis-block"><div class="block-title">核心指标 <span class="hint">范围：' + esc(A.scopeName) + ' · 已分析 ' + agg.total + ' 条视频，其中 ' + agg.hasSubVideos + ' 条有可用字幕（共 ' + fmtExact(agg.totalCues) + ' 条字幕）</span></div>';
  html += '<div class="kpi-grid">';
  html += kpi('字幕覆盖率', agg.coverage + '%', '', agg.hasSubVideos + ' / ' + agg.total + ' 条有字幕');
  if (has) {
    html += kpi('平均每条字数', agg.avgChars.toFixed(1), '字', '越长信息越密、越难跟读');
    html += kpi('字数中位数', String(agg.medianChars), '字', 'P90 为 ' + agg.p90Chars + ' 字');
    html += kpi('语速', agg.cps.toFixed(1), '字/秒', '约 ' + Math.round(agg.cps * 60) + ' 字/分钟');
    html += kpi('字幕密度', agg.cuesPerMin.toFixed(1), '条/分钟', '每条平均 ' + agg.avgCueDur.toFixed(2) + ' 秒');
    html += kpi('条间停顿', agg.avgGap.toFixed(2), '秒', '相邻两条字幕的平均间隔');
  }
  html += '</div>';
  if (agg.noSubVideos || agg.failedVideos) {
    html += '<div class="basis-note" style="margin-top:8px">* ' + [agg.noSubVideos ? agg.noSubVideos + ' 条没有可用字幕' : '', agg.failedVideos ? agg.failedVideos + ' 条获取失败' : ''].filter(Boolean).join('，') + '，未计入统计。</div>';
  }
  html += '</div>';

  if (has) {
    // 字数分布
    const labels = ['≤5 字', '6–10 字', '11–15 字', '16–20 字', '21–25 字', '>25 字'];
    const total = agg.buckets.reduce(function (a, b) { return a + b; }, 0) || 1;
    const maxB = Math.max.apply(null, agg.buckets) || 1;
    html += '<div class="analysis-block"><div class="block-title">字幕长短分布 <span class="hint">按每条字幕的有效字数（去掉标点与空格）统计</span></div><div class="dist-list">';
    labels.forEach(function (lb, i) {
      const c = agg.buckets[i] || 0;
      const pct = Math.round(c / total * 100);
      const w = Math.round(c / maxB * 100);
      html += '<div class="dist-row"><span class="dist-label">' + lb + '</span><span class="dist-bar"><i style="width:' + w + '%"></i></span><span class="dist-val">' + pct + '%（' + fmtExact(c) + ' 条）</span></div>';
    });
    html += '</div></div>';

    // 开场白摘录
    const opens = A.results.filter(function (r) { return r.ok && r.hasSub && r.opening && r.opening.length; });
    if (opens.length) {
      html += '<div class="analysis-block"><div class="block-title">开场白摘录 <span class="hint">每条视频字幕的前 3 条（黄金开头怎么说话）</span></div><div class="open-list">';
      opens.forEach(function (r) {
        const cuesHtml = r.opening.map(function (c) {
          return '<span class="open-cue"><span class="ts">' + c.from.toFixed(1) + 's</span>' + esc(c.content) + '</span>';
        }).join('<span class="open-sep">/</span>');
        html += '<div class="open-card"><div class="open-head"><a class="open-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(r.bvid) + '">《' + esc(r.title) + '》</a><span class="open-meta">播放 ' + fmtNum(r.play) + ' · 平均每条 ' + Number(r.avgChars || 0).toFixed(1) + ' 字</span></div><div class="open-text">' + cuesHtml + '</div></div>';
      });
      html += '</div></div>';
    }

    // 逐条明细
    html += '<div class="analysis-block"><div class="block-title">逐条字幕数据 <span class="hint">方便对比哪一类视频节奏更快</span></div><div class="video-table-wrap"><table class="vtable sub-vtable"><thead><tr><th>视频</th><th class="num">字幕条数</th><th class="num">平均字数</th><th class="num">语速(字/秒)</th><th class="num">条/分钟</th><th class="hide-sm">首句</th></tr></thead><tbody>';
    A.results.forEach(function (r) {
      let cells;
      if (r.ok && r.hasSub) {
        const first = (r.opening && r.opening[0] && r.opening[0].content) || '';
        cells = '<td class="num">' + r.nCues + '</td><td class="num">' + Number(r.avgChars || 0).toFixed(1) + '</td><td class="num">' + Number(r.cps || 0).toFixed(1) + '</td><td class="num">' + Number(r.cuesPerMin || 0).toFixed(1) + '</td><td class="hide-sm">' + esc(first.length > 26 ? first.slice(0, 26) + '…' : first) + '</td>';
      } else {
        cells = '<td colspan="5" style="color:var(--tertiary)">' + esc(r.ok ? (r.note || '没有可用字幕') : ('获取失败：' + (r.error || '未知错误'))) + '</td>';
      }
      html += '<tr><td><a class="v-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(r.bvid) + '">' + esc(r.title) + '</a><div class="v-sub">播放 ' + fmtNum(r.play) + '</div></td>' + cells + '</tr>';
    });
    html += '</tbody></table></div></div>';
  } else {
    html += '<div class="empty-note">这些视频都没有取到可用字幕（B 站 AI 字幕需要视频有人声且 UP 主未关闭；部分老视频可能没有 AI 字幕）。可以换一个范围再试，例如选择某个合集。</div>';
  }

  return html;
}

/* ================= AI 借鉴数据包 ================= */

function buildPack() {
  const p = state.profile, s = state.profileStats;
  if (!p || !s) return '';
  const L = [];
  L.push('# B站 UP 主拆解：' + p.name + '（UID ' + p.mid + '）');
  L.push('');
  L.push('> 来源：https://space.bilibili.com/' + p.mid + ' · 生成时间：' + new Date().toLocaleString('zh-CN') + ' · 工具：UP主解析 https://jingw-ui.github.io/tools/bili-benchmark/');
  L.push('');
  L.push('## 一、账号概况');
  L.push('- 昵称：' + p.name + (p.official ? '（' + p.official + '）' : ''));
  L.push('- 签名：' + (p.sign || '—'));
  L.push('- 粉丝：' + fmtExact(p.fans) + ' · 投稿总数：' + state.videoTotal + ' · 等级：LV' + p.level);
  L.push('- 近期表现（基于最近 ' + s.basisN + ' 条投稿）：平均播放 ' + fmtExact(s.avgPlay) + '，播放中位数 ' + fmtExact(s.medianPlay) + '，最高 ' + fmtExact(s.maxPlay) + '，爆款 ' + s.hitCount + ' 条（播放 ≥ 中位数 2 倍）');
  L.push('- 互动：互动率 ' + s.interactRate.toFixed(1) + '%（（弹幕+评论）/ 播放）· 更新频率约 ' + (s.perMonth ? s.perMonth.toFixed(1) : '—') + ' 条/月');
  L.push('');

  L.push('## 二、合集与系列（' + state.collections.length + ' 个）');
  if (state.collections.length) {
    state.collections.forEach(function (c) {
      L.push('- [' + (c.type === 'season' ? '合集' : '系列') + '] 《' + c.name + '》 共 ' + c.total + ' 集' + (c.updated ? '，更新至 ' + fmtDate(c.updated) : ''));
    });
  } else L.push('- 无公开合集或系列');
  L.push('');

  L.push('## 三、近期代表作（按播放量 Top 8）');
  const top = state.videos.slice().sort(function (a, b) { return b.play - a.play; }).slice(0, 8);
  top.forEach(function (v, i) {
    L.push((i + 1) + '. 《' + v.title + '》 — 播放 ' + fmtExact(v.play) + ' · 弹幕 ' + fmtExact(v.danmaku) + ' · 评论 ' + fmtExact(v.comment) + ' · 时长 ' + fmtSec(v.length) + ' · ' + fmtDate(v.created) + ' · https://www.bilibili.com/video/' + v.bvid);
  });
  L.push('');

  const A = state.sub.analysis;
  if (A && A.agg && A.agg.hasSubVideos > 0) {
    const agg = A.agg;
    const labels = ['≤5 字', '6–10 字', '11–15 字', '16–20 字', '21–25 字', '>25 字'];
    const total = agg.buckets.reduce(function (a, b) { return a + b; }, 0) || 1;
    L.push('## 四、字幕风格（范围：' + A.scopeName + '；' + agg.hasSubVideos + '/' + agg.total + ' 条视频有字幕，共 ' + agg.totalCues + ' 条字幕）');
    L.push('- 字幕长短：平均每条 ' + agg.avgChars.toFixed(1) + ' 字，中位数 ' + agg.medianChars + ' 字，P90 为 ' + agg.p90Chars + ' 字');
    L.push('- 字数分布：' + labels.map(function (lb, i) { return lb + ' ' + Math.round((agg.buckets[i] || 0) / total * 100) + '%'; }).join('，'));
    L.push('- 节奏：语速 ' + agg.cps.toFixed(2) + ' 字/秒（约 ' + Math.round(agg.cps * 60) + ' 字/分钟），字幕密度 ' + agg.cuesPerMin.toFixed(1) + ' 条/分钟，每条平均 ' + agg.avgCueDur.toFixed(2) + ' 秒，相邻字幕平均停顿 ' + agg.avgGap.toFixed(2) + ' 秒');
    L.push('- ' + buildStyleFp(agg));
    L.push('');
    L.push('### 开场白样本（每条视频字幕的前 3 条）');
    const opens = A.results.filter(function (r) { return r.ok && r.hasSub && r.opening && r.opening.length; });
    opens.slice(0, 15).forEach(function (r, i) {
      const txt = r.opening.map(function (c) { return c.content; }).join(' / ');
      L.push((i + 1) + '. 《' + r.title + '》（播放 ' + fmtNum(r.play) + '）：' + txt);
    });
  } else {
    L.push('## 四、字幕风格');
    L.push('- 尚未运行「字幕风格分析」。请先在网页中选择范围并点击「开始分析字幕」，再重新复制本数据包。');
  }
  L.push('');
  L.push('## 五、给 AI 的借鉴指令');
  L.push('你是一名 B 站视频编导。请参考上面这位 UP 主的账号定位、合集选题、标题风格、字幕节奏和开场白句式，为我创作一期新视频的脚本：');
  L.push('1. 给出 5 个有网感的标题备选（参考其标题句式与长度）；');
  L.push('2. 写 3 个开场钩子，每个不超过 2 句，参考「开场白样本」的句式；');
  if (A && A.agg && A.agg.hasSubVideos > 0) {
    L.push('3. 按上面的字幕节奏（平均每条约 ' + A.agg.avgChars.toFixed(1) + ' 字、语速约 ' + A.agg.cps.toFixed(1) + ' 字/秒、每秒停顿约 ' + A.agg.avgGap.toFixed(2) + ' 秒）写一段 60 秒口播稿，每条字幕单独一行，尽量短句；');
  } else {
    L.push('3. 按参考 UP 主的节奏写一段 60 秒口播稿，每条字幕单独一行；');
  }
  L.push('4. 我的主题是：【在这里填写你的主题】');
  return L.join('\n');
}

function renderPack() {
  const text = buildPack();
  $('packPreview').textContent = text;
  $('packMeta').textContent = text ? (text.length + ' 字符' + (state.sub.analysis && state.sub.analysis.agg && state.sub.analysis.agg.hasSubVideos ? ' · 含字幕分析数据' : ' · 未含字幕分析')) : '';
  $('packCard').style.display = text ? '' : 'none';
}

async function copyText(t) {
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) { /* 走兜底 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = t; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (e) { return false; }
}

async function copyPack() {
  const t = buildPack();
  if (!t) return;
  const ok = await copyText(t);
  toast(ok ? '已复制 AI 借鉴数据包（' + t.length + ' 字符）' : '复制失败，请手动全选下方文本复制');
}

function downloadPack() {
  const t = buildPack();
  if (!t) return;
  const blob = new Blob([t], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  const name = (state.profile ? state.profile.name : 'up').replace(/[\\/:*?"<>|]/g, '_');
  a.href = URL.createObjectURL(blob);
  a.download = 'UP主解析_' + name + '_借鉴数据包.md';
  document.body.appendChild(a); a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  toast('已下载 Markdown 数据包');
}

/* ================= 头部 UP 主推荐 ================= */

function featuredData() {
  const f = window.BILI_BENCH_FEATURED;
  if (!f || !Array.isArray(f.ups)) return { snapshot: '', ups: [] };
  return f;
}

function setFeaturedVisible(v) {
  const card = $('featuredCard');
  if (!card) return;
  if (v) {
    card.style.display = '';
    if (!($('featGrid') && $('featGrid').children.length)) renderFeatured();
  } else {
    card.style.display = 'none';
  }
}

function loadRecent() {
  try {
    const arr = JSON.parse(localStorage.getItem(LS_RECENT) || '[]');
    return Array.isArray(arr) ? arr.filter(function (x) { return x && x.mid; }).slice(0, 6) : [];
  } catch (e) { return []; }
}

function pushRecent(profile) {
  if (!profile || !profile.mid) return;
  let arr = loadRecent().filter(function (x) { return String(x.mid) !== String(profile.mid); });
  arr.unshift({ mid: String(profile.mid), name: profile.name || ('UID ' + profile.mid), face: profile.face || '' });
  arr = arr.slice(0, 6);
  try { localStorage.setItem(LS_RECENT, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  renderRecent();
}

function renderRecent() {
  const box = $('featRecent');
  if (!box) return;
  const arr = loadRecent();
  if (!arr.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  let h = '<span class="fr-label">最近看过</span>';
  arr.forEach(function (it) {
    const face = picUrl(it.face || '');
    h += '<button type="button" class="fr-chip" data-mid="' + esc(it.mid) + '" data-name="' + esc(it.name) + '" data-face="' + esc(face) + '">'
      + (face ? '<img src="' + esc(face) + '" referrerpolicy="no-referrer" alt="" onerror="this.style.display=\'none\'">' : '')
      + '<span>' + esc(it.name) + '</span></button>';
  });
  box.innerHTML = h;
  box.style.display = '';
  box.querySelectorAll('.fr-chip').forEach(function (c) {
    c.addEventListener('click', function () {
      pickFeatured(c.getAttribute('data-mid'), c.getAttribute('data-name'), c.getAttribute('data-face'));
    });
  });
}

function renderFeatured() {
  const card = $('featuredCard');
  const grid = $('featGrid');
  const tabsEl = $('featTabs');
  if (!card || !grid || !tabsEl) return;
  const data = featuredData();
  const ups = data.ups || [];
  if (!ups.length) { card.style.display = 'none'; return; }
  card.style.display = '';
  const tags = ['全部'];
  ups.forEach(function (u) { if (u.tag && tags.indexOf(u.tag) < 0) tags.push(u.tag); });
  if (state.featTag !== '全部' && tags.indexOf(state.featTag) < 0) state.featTag = '全部';
  tabsEl.innerHTML = tags.map(function (t) {
    return '<button type="button" class="feat-tab' + (t === state.featTag ? ' active' : '') + '" data-tag="' + esc(t) + '">' + esc(t) + '</button>';
  }).join('');
  tabsEl.querySelectorAll('.feat-tab').forEach(function (b) {
    b.addEventListener('click', function () { state.featTag = b.getAttribute('data-tag'); renderFeatured(); });
  });
  const list = ups.filter(function (u) { return state.featTag === '全部' || u.tag === state.featTag; });
  $('featCount').textContent = list.length + ' 位';
  grid.innerHTML = list.map(function (u) {
    const face = picUrl(u.face || '');
    const initial = esc(initialChar(u.name));
    return '<button type="button" class="feat-item" data-mid="' + esc(u.mid) + '" data-name="' + esc(u.name) + '" data-face="' + esc(face) + '">'
      + '<span class="feat-av"><img src="' + esc(face) + '" referrerpolicy="no-referrer" loading="lazy" alt="' + esc(u.name) + '" onerror="this.style.display=\'none\';var f=this.nextElementSibling;if(f)f.style.display=\'flex\'"><span class="fa-fallback" style="display:none">' + initial + '</span></span>'
      + '<span class="feat-info">'
      + '<span class="feat-name-row"><span class="feat-name">' + esc(u.name) + '</span></span>'
      + '<span class="feat-meta"><span class="feat-tag">' + esc(u.tag) + '</span><span>粉丝 ' + fmtNum(u.fans) + '</span></span>'
      + '<span class="feat-reason">' + esc(u.reason) + '</span>'
      + '</span></button>';
  }).join('');
  grid.querySelectorAll('.feat-item').forEach(function (c) {
    c.addEventListener('click', function () {
      pickFeatured(c.getAttribute('data-mid'), c.getAttribute('data-name'), c.getAttribute('data-face'));
    });
  });
  $('featFoot').textContent = '数据快照：' + (data.snapshot || '—') + ' · 头像与粉丝数为离线快照，点进去后显示实时数据';
  renderRecent();
}

function pickFeatured(mid, name, face) {
  if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
  mid = String(mid || '').trim();
  if (!/^\d+$/.test(mid)) return;
  $('upInput').value = 'https://space.bilibili.com/' + mid;
  state.loadingName = name || '';
  setStatus('', false);
  setFeaturedVisible(false);
  showLoading(face, name || ('UID ' + mid));
  if (!state.login) {
    $('lbText').textContent = '扫码登录后将自动开始解析';
    state.pendingQuery = true;
    openLogin('解析 UP 主需要先登录 B 站：投稿列表与字幕都需要登录态，凭证只保存在本浏览器');
    return;
  }
  startQuery();
}

function showLanding() {
  hideLoading();
  setStatus('', false);
  updateUrlMid(null, true);
  $('result').style.display = 'none';
  state.loadingName = '';
  const inp = $('upInput');
  if (inp) inp.value = '';
  setFeaturedVisible(true);
  renderFeatured();
  try { $('featuredCard').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { /* 忽略 */ }
}

function getUrlMid() {
  try { return new URL(location.href).searchParams.get('mid') || ''; } catch (e) { return ''; }
}

function updateUrlMid(mid, push) {
  try {
    const u = new URL(location.href);
    const cur = u.searchParams.get('mid') || '';
    const next = mid ? String(mid) : '';
    if (cur === next) return;
    if (next) u.searchParams.set('mid', next); else u.searchParams.delete('mid');
    const url = u.pathname + (u.search || '') + (u.hash || '');
    if (push) history.pushState({ mid: next }, '', url); else history.replaceState({ mid: next }, '', url);
  } catch (e) { /* 忽略 */ }
}

/* ================= 入口 ================= */

async function startQuery() {
  if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
  const raw = $('upInput').value.trim();
  if (!raw) {
    // 空输入：回到头部 UP 主推荐
    showLanding();
    return;
  }
  if (!state.login) {
    state.pendingQuery = true;
    openLogin('解析 UP 主需要先登录 B 站：投稿列表与字幕都需要登录态，凭证只保存在本浏览器');
    return;
  }
  const btn = $('queryBtn');
  btn.disabled = true;
  $('result').style.display = 'none';
  setFeaturedVisible(false);
  const lb = $('loadingBox');
  if (!lb || lb.dataset.active !== '1') {
    hideLoading();
    if (lb) showLoading('', state.loadingName || '');
  }
  try {
    setStatus('正在识别输入…', true);
    const mid = await resolveMid(raw);
    if (!mid) throw new Error('没识别到 UP 主：请粘贴 space.bilibili.com 的主页链接、UP 主 UID，或任意 B 站视频链接');
    if (!state.loadingName) state.loadingName = '';
    await loadUp(mid);
  } catch (e) {
    hideLoading();
    state.loadingName = '';
    setFeaturedVisible(true);
    setStatus((e && e.message) || String(e), false, true);
  } finally {
    btn.disabled = false;
  }
}

function setExample(mid) {
  $('upInput').value = String(mid);
  startQuery();
}

function scrollToTop() { window.scrollTo({ top: 0, behavior: 'smooth' }); }

function bindEvents() {
  $('upInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') startQuery(); });
  $('queryBtn').addEventListener('click', startQuery);
  $('backFeatBtn').addEventListener('click', function () {
    if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
    showLanding();
  });
  window.addEventListener('popstate', function () {
    if (state.sub.running) return;
    const mid = getUrlMid();
    if (mid && String(mid) !== String(state.mid || '')) {
      $('upInput').value = 'https://space.bilibili.com/' + mid;
      startQuery();
    } else if (!mid) {
      hideLoading(); setStatus('', false); $('result').style.display = 'none';
      const inp = $('upInput'); if (inp) inp.value = '';
      setFeaturedVisible(true);
    }
  });
  $('subStartBtn').addEventListener('click', runSubAnalysis);
  $('copyPackBtn').addEventListener('click', copyPack);
  $('downloadPackBtn').addEventListener('click', downloadPack);
  $('videoSort').addEventListener('change', function (e) { state.videoSort = e.target.value; renderVideos(); });
  $('upAvatar').addEventListener('error', function () { $('upAvatar').style.display = 'none'; });
  window.addEventListener('scroll', function () {
    const b = $('backTop');
    if (window.scrollY > 600) b.classList.add('show'); else b.classList.remove('show');
  }, { passive: true });
}

function init() {
  loadCache();
  bindEvents();
  renderBadge();
  renderFeatured();
  resetScopeSelect();
  restoreLogin().then(function () {
    const mid = getUrlMid();
    if (mid && /^\d+$/.test(mid)) {
      $('upInput').value = 'https://space.bilibili.com/' + mid;
      startQuery();
    }
  });
}

document.addEventListener('DOMContentLoaded', init);