'use strict';

/* ============================================================
 * UP主解析 · B站对标分析
 * 纯静态前端：数据经 bili-subtitle 腾讯云 EdgeOne 中继转发（补设备指纹 + 注入登录 Cookie）
 * 登录凭证只保存在本浏览器 localStorage；中继只做只读转发，不落盘、不打日志
 * ============================================================ */

/* ================= 配置 ================= */

const WORKER_BASE = 'https://bili-edge.jingweb.me';

const LS_LOGIN = 'bili-bench-login-v1';
const LS_SUB_LOGIN = 'bili-sub-login-v1'; // 同源工具「B站字幕提取」的登录态，保持一致
const LS_WBI = 'bili-bench-wbi-v1';
const LS_CACHE = 'bili-bench-stats-cache-v1';
const LS_RECENT = 'bili-bench-recent-v1';
const WBI_TTL = 6 * 3600 * 1000;

// 批量抓字幕的节奏（基于真实风控实验：约 1 条/秒可持续，约 2 条/秒 13 条后触发 412）
const SUB_PACE_MS = 1200;        // 每条视频（view + player + 字幕 JSON）之间的基础间隔
const SUB_PACE_JITTER = 350;     // 随机抖动上限
const MAX_SUB_VIDEOS = 50;       // 单次字幕分析最多条数
const CACHE_MAX = 400;           // 本地统计缓存条数上限

// 投稿取样：按 pubdate 连续翻页，覆盖近 60 天（用于近 30 天画像 + 前 30 天环比）
const FETCH_PAGE_SIZE = 30;
const FETCH_MAX_PAGES = 12;      // 最多 12 页 / 360 条
const FETCH_WINDOW_DAYS = 60;
const FETCH_PACE_MS = 420;       // 翻页间隔，降低 -352 风控概率
const FETCH_PACE_JITTER = 180;

// UP 主解析结果本地缓存（30 分钟内重复打开不重复请求；可点「刷新数据」强制更新）
const LS_UP_CACHE = 'bili-bench-up-cache-v1';
const UP_CACHE_TTL = 30 * 60 * 1000;
const UP_CACHE_MAX = 4;

// 首屏推荐：默认展示 28 位，可展开全部
const FEAT_PREVIEW = 24; // 默认展示前 24 位，其余通过「展开全部」查看（共 84 位）
const FEAT_TAG_ORDER = ['科技数码', 'AI/编程', '知识科普', '生活美食', '影视解说', '游戏', '财经商业', '动画/音乐', '娱乐/综艺', '影视短片', '电商/品牌'];

// WBI 接口风控参数（与 bili-subtitle 相同思路：空间类接口需要这些浏览器指纹参数）
const DM_PARAMS = {
  dm_img_list: '[]',
  dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
  dm_cover_img_str: 'QU5HTEUgKEludGVsLCBJbnRlbChSKSBVSEQgR3JhcGhpY3MgNjMwICgweDAwMDAzRTlCKSBEaXJlY3QzRDExIHZzXzVfMCBwc181XzAsIEQzRDExKUdvb2dsZSBJbmMuIChJbnRlbC',
  dm_img_inter: '{"ds":[],"wh":[0,0,0],"of":[0,0,0]}',
};

// 播放器字幕列表需要与 tools/bili-subtitle 一致的 WBI 签名 + 设备指纹参数，否则 subtitle_url 会是空串
const PLAYER_DM_PARAMS = {
  dm_img_list: '[]',
  dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
  dm_cover_img_str: 'QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgUlRYIDQwNjAgTGFwdG9wIEdQVSAoMHgwMDAwMjhFMCkgRGlyZWN0M0QxMSB2c181XzAgcHNfNV8wLCBEM0QxMSlHb29nbGUgSW5jLiAoTlZJRElBKQ',
  dm_img_inter: '{"ds":[],"wh":[5231,6067,75],"of":[475,950,475]}',
};

/* ================= 状态 ================= */

const state = {
  login: null,          // { sessdata, dede, uname, face, exp }
  mid: 0,
  profile: null,        // { mid, name, face, sign, level, official, fans }
  profileStats: null,   // 当前画像周期的账号概览
  monthStats: null,     // 当前画像周期（30 天 / 90 天 / 全部）的画像数据
  profileRange: '30',   // 画像周期：30 / 90 / all
  secondaryOpen: false, // 画像次级指标是否展开
  rangeLoading: false,  // 切换长周期时正在补拉投稿
  videos: [],           // 已拉取投稿（最多 360 条）: { bvid, title, pic, created, length, play, danmaku, comment }
  videoTotal: 0,
  fetchMeta: null,      // { pages, fetched, total, truncated, exhausted, oldestCreated, prevComplete, coveredDays }
  videoWindow: '30',    // 投稿表范围：30 / 60 / all
  videoQuery: '',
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
  pendingRaw: '',
  featTag: '全部',
  featExpanded: false,
  loadingName: '',
  cache: {},
};

// 当前 UP 主查询序号：快速连续解析时只允许最后一次请求写入状态与渲染，避免 A 的资料/投稿混进 B 的结果
let activeQuerySeq = 0;
function staleQueryError() { const e = new Error('stale query'); e.stale = true; return e; }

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

function subtitleUrl(bvid) {
  return '/tools/bili-subtitle/?bvid=' + encodeURIComponent(bvid || '') + '&from=benchmark';
}

function subtitleLink(bvid) {
  return '<a class="sub-link" target="_blank" rel="noopener" href="' + subtitleUrl(bvid) + '" title="去 B站字幕提取 查看这条视频的完整字幕"><span class="sl-ico">CC</span><span class="sl-label">字幕提取</span></a>';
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
  sec = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h > 0) return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  return m + ':' + String(s).padStart(2, '0');
}

function parseDurSec(val) {
  if (typeof val === 'number') return Math.max(0, Math.round(val));
  const str = String(val == null ? '' : val).trim();
  if (!str) return 0;
  if (/^\d+(\.\d+)?$/.test(str)) return Math.round(Number(str));
  const parts = str.split(':').map(Number);
  if (!parts.length || parts.some(function (x) { return !isFinite(x); })) return 0;
  let sec = 0;
  for (let i = 0; i < parts.length; i++) sec = sec * 60 + parts[i];
  return Math.max(0, Math.round(sec));
}

function fmtDuration(sec) {
  sec = Math.max(0, Math.round(Number(sec) || 0));
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
    return h + ' 小时' + (m ? ' ' + m + ' 分' : '');
  }
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  if (m >= 1) return m + ' 分' + (s ? ' ' + s + ' 秒' : '');
  return sec + ' 秒';
}

function fmtDays(days) {
  if (days == null || !isFinite(days)) return '—';
  if (days < 1) return Math.max(1, Math.round(days * 24)) + ' 小时';
  if (days < 10) return days.toFixed(1) + ' 天';
  return Math.round(days) + ' 天';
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
  try { if ($('featGrid') && $('featGrid').children.length) refreshFeaturedStats(); } catch (e) { /* ignore */ }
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
        const pendingRaw = state.pendingRaw || '';
        state.pendingRaw = '';
        startQuery(pendingRaw);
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
    state.pendingRaw = '';
    hideLoading();
    if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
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
      localStorage.setItem(LS_SUB_LOGIN, JSON.stringify(state.login));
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
  localStorage.removeItem(LS_SUB_LOGIN);
  const pop = $('userPop');
  if (pop) pop.style.display = 'none';
  renderBadge();
  toast('已退出登录');
}

async function restoreLogin() {
  const sources = [];
  [LS_LOGIN, LS_SUB_LOGIN].forEach(function (k) {
    const raw = localStorage.getItem(k);
    if (raw && sources.indexOf(raw) < 0) sources.push(raw);
  });
  for (const raw of sources) {
    try {
      const saved = JSON.parse(raw);
      if (!saved.sessdata) continue;
      state.login = saved;
      const j = await biliFetch('api', 'x/web-interface/nav', {}, {});
      const d = j.data || {};
      if (d.isLogin && d.uname) {
        state.login.uname = d.uname;
        state.login.face = d.face || '';
        localStorage.setItem(LS_LOGIN, JSON.stringify(state.login));
        localStorage.setItem(LS_SUB_LOGIN, JSON.stringify(state.login));
        renderBadge();
        return;
      }
      state.login = null;
      if (localStorage.getItem(LS_LOGIN) === raw) localStorage.removeItem(LS_LOGIN);
    } catch (e) {
      // 网络失败时保留本地状态，不打断使用
      if (state.login) { renderBadge(); return; }
    }
  }
  state.login = null;
  renderBadge();
}

/* ================= 本地统计缓存 ================= */

function loadCache() {
  try { state.cache = JSON.parse(localStorage.getItem(LS_CACHE) || '{}') || {}; } catch (e) { state.cache = {}; }
  // v2：旧版未签名 player/v2 拿到的字幕结果不可靠，清掉旧缓存重新分析
  let cleaned = false;
  Object.keys(state.cache).forEach(function (k) {
    if (!state.cache[k] || state.cache[k].v !== 2) { delete state.cache[k]; cleaned = true; }
  });
  if (cleaned) persistCache();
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

function loadUpCacheAll() {
  try {
    const o = JSON.parse(localStorage.getItem(LS_UP_CACHE) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch (e) { return {}; }
}

function getUpCache(mid) {
  const hit = loadUpCacheAll()[String(mid)];
  if (!hit || !hit.ts || Date.now() - hit.ts >= UP_CACHE_TTL || !hit.data || hit.data.v !== 2 || !Array.isArray(hit.data.videos)) return null;
  if (!hit.data.profile || String(hit.data.profile.mid) !== String(mid)) return null;
  return hit.data;
}

function saveUpCache(mid) {
  try {
    const all = loadUpCacheAll();
    all[String(mid)] = {
      ts: Date.now(),
      data: {
        v: 2,
        profile: state.profile,
        videos: state.videos,
        videoTotal: state.videoTotal,
        collections: state.collections,
        fetchMeta: state.fetchMeta,
      },
    };
    const keys = Object.keys(all).sort(function (a, b) { return (all[b].ts || 0) - (all[a].ts || 0); }).slice(0, UP_CACHE_MAX);
    const kept = {};
    keys.forEach(function (k) { kept[k] = all[k]; });
    localStorage.setItem(LS_UP_CACHE, JSON.stringify(kept));
  } catch (e) { /* 容量不足或隐私模式则忽略 */ }
}

/* ================= 输入解析 ================= */

async function resolveMid(raw) {
  raw = String(raw || '').trim();
  if (/^\d+$/.test(raw)) return Number(raw);

  const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/);
  let text = urlMatch ? urlMatch[0] : raw;

  if (/b23\.tv\//i.test(text) || /(?:^|[^0-9A-Za-z])av\d+/i.test(text)) {
    if (window.BUI && BUI.parseVideoInput) {
      try {
        const pv = await BUI.parseVideoInput(text);
        if (pv && pv.bvid) {
          const j = await biliFetch('api', 'x/web-interface/view', { bvid: pv.bvid });
          if (j && j.code === 0 && j.data && j.data.owner) return Number(j.data.owner.mid);
        }
      } catch (e) { /* 继续用原串解析 */ }
    }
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
  if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
}

function hideLoading() {
  const box = $('loadingBox');
  if (!box) return;
  box.style.display = 'none';
  box.dataset.active = '';
  if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
}

function resetForNewUp() {
  window.__buiSubStandalone = false;
  state.mid = 0; state.profile = null; state.profileStats = null; state.monthStats = null;
  state.profileRange = '30'; state.secondaryOpen = false; state.rangeLoading = false;
  state.videos = []; state.videoTotal = 0; state.fetchMeta = null;
  state.videoWindow = '30'; state.videoQuery = ''; state.videoSort = 'new';
  state.collections = []; state.activeCollKey = ''; state.collDetailCache = {}; state.collDetail = null;
  state.scopeColl = null;
  state.sub.running = false; state.sub.analysis = null; state.sub.error = '';
  state.sub.progress = { done: 0, total: 0, stage: '' };
  $('result').style.display = 'none';
  $('subAnalysis').style.display = 'none';
  $('subProgress').style.display = 'none';
  $('subError').style.display = 'none';
  $('collDetail').style.display = 'none';
  if ($('videoSearch')) $('videoSearch').value = '';
  if ($('videoSort')) $('videoSort').value = 'new';
  resetScopeSelect();
}

function parseVlist(v) {
  return {
    bvid: v.bvid,
    title: v.title || '',
    pic: picUrl(v.pic || ''),
    created: v.created || 0,
    length: parseDurSec(v.length),
    play: Number(v.play) || 0,
    danmaku: Number(v.video_review) || 0,
    comment: Number(v.comment) || 0,
  };
}

async function fetchUpVideos(mid, seq) {
  const nowSec = Date.now() / 1000;
  const cutoff60 = nowSec - FETCH_WINDOW_DAYS * 86400;
  let all = [], pageNum = 1, pages = 0, total = 0, reachedEnd = false, oldestCreated = 0, maxPages = FETCH_MAX_PAGES;
  const cutoff365 = nowSec - 365 * 86400;

  while (pageNum <= maxPages) {
    if (seq != null && seq !== activeQuerySeq) throw staleQueryError();
    if (pageNum > 1) await sleep(FETCH_PACE_MS + Math.random() * FETCH_PACE_JITTER);
    if (seq != null && seq !== activeQuerySeq) throw staleQueryError();
    setStatus('正在获取投稿（第 ' + pageNum + ' 页' + (all.length ? '，已 ' + all.length + ' 条' : '') + '）…', true);
    let j;
    try {
      j = await signedFetch('x/space/wbi/arc/search', Object.assign({
        mid: mid, pn: pageNum, ps: FETCH_PAGE_SIZE, order: 'pubdate', platform: 'web', web_location: 1550101,
      }, DM_PARAMS));
    } catch (e) {
      if (seq != null && seq !== activeQuerySeq) throw staleQueryError();
      if (pageNum === 1) throw e;
      break;
    }
    if (seq != null && seq !== activeQuerySeq) throw staleQueryError();
    if (!j || j.code !== 0 || !j.data) {
      if (pageNum === 1) {
        throw new Error('获取投稿列表失败：' + ((j && j.message) || ('code ' + (j && j.code))) + '（可能是风控校验失败，请稍后重试或重新登录）');
      }
      break;
    }
    pages = pageNum;
    const list = (j.data.list && j.data.list.vlist) || [];
    if (pageNum === 1) total = (j.data.page && j.data.page.count) || list.length;
    if (!list.length) { reachedEnd = true; break; }
    all = all.concat(list.map(parseVlist));
    const last = list[list.length - 1];
    if (last && last.created) oldestCreated = oldestCreated ? Math.min(oldestCreated, last.created) : last.created;
    if (list.length < FETCH_PAGE_SIZE) { reachedEnd = true; break; }
    if (total && all.length >= total) { reachedEnd = true; break; }
    // 近 30 天 / 60 天无投稿或样本不足时（对应移动端「自动扩展到半年/一年/最近30条」），继续向一年窗口翻页
    const in60 = all.filter(function (v) { return v.created >= cutoff60; }).length;
    if (in60 < 30) {
      if (pageNum >= maxPages && maxPages < 20) maxPages = Math.min(20, maxPages + 4);
      if (last && last.created && last.created < cutoff365) break;
    } else if (last && last.created && last.created < cutoff60) break;
    pageNum++;
  }

  const seen = {};
  const merged = [];
  all.forEach(function (v) {
    if (!v.bvid || seen[v.bvid]) return;
    seen[v.bvid] = 1;
    merged.push(v);
  });
  merged.sort(function (a, b) { return (b.created || 0) - (a.created || 0); });
  if (!merged.length) throw new Error('没有获取到任何投稿数据');
  const oldest = merged[merged.length - 1].created || oldestCreated || 0;
  const covered60 = reachedEnd || (oldest && oldest < cutoff60);
  const fetchMeta = {
    pages: pages || 1,
    fetched: merged.length,
    total: total || merged.length,
    truncated: !covered60,
    exhausted: reachedEnd,
    oldestCreated: oldest,
    prevComplete: !!covered60,
    coveredDays: oldest ? Math.max(0, (nowSec - oldest) / 86400) : 0,
  };
  return { videos: merged, total: total || merged.length, fetchMeta: fetchMeta };
}

function finalizeUpRender() {
  computeProfileStats();
  renderProfile();
  renderMonthCard();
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
  if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
  updateUrlMid(state.mid, true);
  try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch (e) { /* 忽略 */ }
}

// 切换到近 90 天 / 全部时，按需继续向后翻页补齐已拉取投稿
async function extendUpVideos(targetDays, seq) {
  const mid = state.mid;
  const st = state.fetchMeta || {};
  if (!mid) return false;
  if (st.exhausted || state.videos.length >= (state.videoTotal || 0)) return false;
  const nowSec = Date.now() / 1000;
  const cutoff = targetDays ? nowSec - targetDays * 86400 : 0;
  const seen = {};
  let all = state.videos.slice();
  all.forEach(function (v) { if (v.bvid) seen[v.bvid] = 1; });
  let pageNum = (st.pages || 1) + 1;
  let pages = st.pages || 1;
  let total = state.videoTotal || st.total || all.length;
  let reachedEnd = !!st.exhausted;
  let oldest = st.oldestCreated || 0;
  let fetchedAny = false;
  const maxPages = Math.min(20, Math.max(pageNum, Math.ceil((total || 0) / FETCH_PAGE_SIZE) || 20));
  while (pageNum <= maxPages) {
    if (seq != null && seq !== activeQuerySeq) return false;
    await sleep(FETCH_PACE_MS + Math.random() * FETCH_PACE_JITTER);
    if (seq != null && seq !== activeQuerySeq) return false;
    let j;
    try {
      j = await signedFetch('x/space/wbi/arc/search', Object.assign({
        mid: mid, pn: pageNum, ps: FETCH_PAGE_SIZE, order: 'pubdate', platform: 'web', web_location: 1550101,
      }, DM_PARAMS));
    } catch (e) {
      break;
    }
    if (seq != null && seq !== activeQuerySeq) return false;
    if (!j || j.code !== 0 || !j.data) break;
    const list = (j.data.list && j.data.list.vlist) || [];
    if (!list.length) { reachedEnd = true; break; }
    pages = pageNum;
    fetchedAny = true;
    list.forEach(function (raw) {
      const v = parseVlist(raw);
      if (!v.bvid || seen[v.bvid]) return;
      seen[v.bvid] = 1;
      all.push(v);
      if (v.created) oldest = oldest ? Math.min(oldest, v.created) : v.created;
    });
    const last = list[list.length - 1];
    if (last && last.created) oldest = oldest ? Math.min(oldest, last.created) : last.created;
    if (list.length < FETCH_PAGE_SIZE) { reachedEnd = true; break; }
    if (total && all.length >= total) { reachedEnd = true; break; }
    if (targetDays && last && last.created && last.created < cutoff) break;
    pageNum++;
  }
  if (!fetchedAny) return false;
  all.sort(function (a, b) { return (b.created || 0) - (a.created || 0); });
  state.videos = all;
  if (total) state.videoTotal = total;
  if (st.oldestCreated) oldest = Math.min(oldest || st.oldestCreated, st.oldestCreated);
  const covered60 = reachedEnd || (oldest && oldest < nowSec - 60 * 86400);
  const coveredDays = oldest ? Math.max(0, (nowSec - oldest) / 86400) : 0;
  state.fetchMeta = {
    pages: pages,
    fetched: all.length,
    total: total || all.length,
    truncated: targetDays ? coveredDays < targetDays - 1 : !reachedEnd,
    exhausted: reachedEnd,
    oldestCreated: oldest,
    prevComplete: !!covered60,
    coveredDays: coveredDays,
  };
  if (typeof saveUpCache === 'function') saveUpCache(mid);
  return true;
}

async function loadUp(mid, opts) {
  opts = opts || {};
  const seq = opts.seq != null ? opts.seq : ++activeQuerySeq;
  const stale = function () { return seq !== activeQuerySeq; };
  if (stale()) return;
  resetForNewUp();
  state.mid = mid;

  // 30 分钟内重复打开：先展示本地缓存，避免重复翻页；「刷新数据」可强制重拉
  const cached = opts.force ? null : getUpCache(mid);
  if (cached) {
    state.profile = cached.profile;
    state.videos = cached.videos || [];
    state.videoTotal = cached.videoTotal || state.videos.length;
    state.collections = cached.collections || [];
    state.fetchMeta = cached.fetchMeta || null;
    finalizeUpRender();
    toast('已读取 30 分钟内的本地缓存，可点「刷新数据」获取最新');
    if (cached.profile.totalView == null || cached.profile.likes == null) hydrateUpTotals(mid, seq);
    return;
  }

  // 1) 账号资料 + 粉丝数 + 账号累计总播放/获赞
  setStatus('正在获取 UP 主资料…', true);
  const info = await signedFetch('x/space/wbi/acc/info', Object.assign({ mid: mid, platform: 'web', web_location: 1550101 }, DM_PARAMS));
  if (stale()) return;
  if (!info || info.code !== 0 || !info.data) {
    throw new Error('获取 UP 主资料失败：' + ((info && info.message) || ('code ' + (info && info.code))) + '。登录状态可能已失效，可尝试退出后重新扫码。');
  }
  const d = info.data;
  let fans = 0;
  let totalView = null;
  let likes = null;
  const cachedStats = typeof featUpstatGet === 'function' ? featUpstatGet(mid) : null;
  if (cachedStats) {
    totalView = Number(cachedStats.view) || 0;
    likes = Number(cachedStats.likes) || 0;
  }
  const needUpstat = !!opts.force || totalView == null || likes == null;
  try {
    const statsReq = biliFetch('api', 'x/relation/stat', { vmid: mid }).catch(function () { return null; });
    const upReq = needUpstat
      ? biliFetch('api', 'x/space/upstat', { mid: mid }).catch(function () { return null; })
      : Promise.resolve(null);
    const statsRes = await Promise.all([statsReq, upReq]);
    if (stale()) return;
    const st = statsRes[0];
    const up = statsRes[1];
    if (st && st.code === 0 && st.data) fans = Number(st.data.follower) || 0;
    if (up && up.code === 0 && up.data) {
      if (up.data.archive && up.data.archive.view != null) totalView = Number(up.data.archive.view) || 0;
      if (up.data.likes != null) likes = Number(up.data.likes) || 0;
      if (totalView != null && typeof featUpstatStore === 'function') {
        featUpstatStore()[String(mid)] = { view: totalView, likes: likes || 0, ts: Date.now() };
        if (typeof saveFeatUpstat === 'function') saveFeatUpstat();
      }
    }
  } catch (e) { if (stale()) return; /* 粉丝与累计数据失败不阻塞 */ }
  if (stale()) return;
  state.profile = {
    mid: mid,
    name: d.name || ('UID ' + mid),
    face: picUrl(d.face || ''),
    sign: d.sign || '',
    level: d.level || 0,
    official: (d.official && d.official.title) ? d.official.title : '',
    fans: fans,
    totalView: totalView,
    likes: likes,
  };
  if ($('loadingBox').dataset.active === '1') {
    $('lbTitle').textContent = '正在解析：' + state.profile.name;
    if (state.profile.face) { const av = $('lbAvatar'); av.src = state.profile.face; av.style.display = ''; }
  }

  // 2) 投稿：连续翻页，覆盖近 60 天或达到 12 页上限
  const vres = await fetchUpVideos(mid, seq);
  if (stale()) return;
  state.videos = vres.videos;
  state.videoTotal = vres.total;
  state.fetchMeta = vres.fetchMeta;

  // 3) 合集与系列
  setStatus('正在获取合集与系列…', true);
  try {
    let pageNum = 1, fetched = 0, total = null;
    while (pageNum <= 3) {
      if (stale()) return;
      const j = await biliFetch('api', 'x/polymer/web-space/seasons_series_list', { mid: mid, page_num: pageNum, page_size: 20 });
      if (stale()) return;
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
  } catch (e) { if (stale()) return; /* 合集失败不影响主流程 */ }
  if (stale()) return;

  saveUpCache(mid);
  finalizeUpRender();
}

// 旧缓存没有账号累计总播放/获赞时，后台补齐并刷新头部
async function hydrateUpTotals(mid, seq) {
  if (seq !== activeQuerySeq) return;
  const p = state.profile;
  if (!p || String(p.mid) !== String(mid)) return;
  let totalView = null;
  let likes = null;
  const cachedStats = typeof featUpstatGet === 'function' ? featUpstatGet(mid) : null;
  if (cachedStats) {
    totalView = Number(cachedStats.view) || 0;
    likes = Number(cachedStats.likes) || 0;
  }
  if (totalView == null || likes == null) {
    try {
      const up = await biliFetch('api', 'x/space/upstat', { mid: mid });
      if (seq !== activeQuerySeq) return;
      if (up && up.code === 0 && up.data) {
        if (up.data.archive && up.data.archive.view != null) totalView = Number(up.data.archive.view) || 0;
        if (up.data.likes != null) likes = Number(up.data.likes) || 0;
        if (totalView != null && typeof featUpstatStore === 'function') {
          featUpstatStore()[String(mid)] = { view: totalView, likes: likes || 0, ts: Date.now() };
          if (typeof saveFeatUpstat === 'function') saveFeatUpstat();
        }
      }
    } catch (e) { /* 补齐失败保持占位 */ }
  }
  if (seq !== activeQuerySeq) return;
  if (totalView == null && likes == null) return;
  if (totalView != null) p.totalView = totalView;
  if (likes != null) p.likes = likes;
  saveUpCache(mid);
  if (typeof window.renderProfile === 'function') window.renderProfile();
}

async function refreshUp() {
  if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
  if (!state.mid) return;
  const seq = ++activeQuerySeq;
  const backup = {
    mid: state.mid, profile: state.profile, videos: state.videos, videoTotal: state.videoTotal,
    collections: state.collections, fetchMeta: state.fetchMeta, monthStats: state.monthStats, profileStats: state.profileStats,
    activeCollKey: state.activeCollKey, collDetailCache: state.collDetailCache, collDetail: state.collDetail,
    videoWindow: state.videoWindow, videoQuery: state.videoQuery, videoSort: state.videoSort,
  };
  const p = state.profile;
  const toastEl = $('toast');
  if (toastEl) toastEl.classList.remove('show');
  state.loadingName = p ? p.name : '';
  showLoading(p ? p.face : '', p ? p.name : '');
  $('result').style.display = 'none';
  try {
    await loadUp(state.mid, { force: true, seq });
    if (seq !== activeQuerySeq) return;
  } catch (e) {
    if (seq !== activeQuerySeq || (e && e.stale)) return;
    resetForNewUp();
    Object.assign(state, backup);
    $('videoSearch').value = state.videoQuery || '';
    $('videoSort').value = state.videoSort || 'new';
    computeProfileStats();
    renderProfile();
    renderMonthCard();
    renderCollections();
    renderVideos();
    renderScopeSelect();
    renderSubState();
    renderPack();
    if (state.collDetail) renderCollDetail();
    hideLoading();
    state.loadingName = '';
    $('result').style.display = '';
    setStatus('刷新失败：' + ((e && e.message) || String(e)), false, true);
  }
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

const DUR_BUCKET_DEFS = [
  { key: 'lt1', label: '< 1 分钟', min: 0, max: 60 },
  { key: '1-5', label: '1–5 分钟', min: 60, max: 300 },
  { key: '5-10', label: '5–10 分钟', min: 300, max: 600 },
  { key: '10-20', label: '10–20 分钟', min: 600, max: 1200 },
  { key: '20-60', label: '20–60 分钟', min: 1200, max: 3600 },
  { key: '60+', label: '60 分钟+', min: 3600, max: Infinity },
];

const TITLE_STOP = new Set([
  '的', '了', '和', '是', '在', '我', '你', '他', '她', '它', '们', '我们', '你们', '他们', '这', '那', '一个', '一种', '一些',
  '怎么', '什么', '如何', '为什么', '以及', '还是', '就是', '可以', '不是', '没有', '自己', '这个', '那个', '视频', '教程',
  '分享', '推荐', '今天', '大家', '一起', '真的', '非常', '其实', '如果', '但是', '因为', '所以', '然后', '现在', '时候',
  '知道', '看看', '带你', '教你', '让你', '最高', '第一', '一次', '全部', '所有', '关于', '进行', '使用', '通过', '可能',
  '已经', '需要', '这样', '那样', '只是', '还有', '而且', '或者', '不过', '怎么样', '什么样', '！', '？', '！', '，', '。',
]);

function durBucketIndex(sec) {
  sec = Number(sec) || 0;
  if (sec <= 0) return -1;
  for (let i = 0; i < DUR_BUCKET_DEFS.length; i++) {
    const b = DUR_BUCKET_DEFS[i];
    if (sec >= b.min && sec < b.max) return i;
  }
  return DUR_BUCKET_DEFS.length - 1;
}

function durBucketLabel(sec) {
  const i = durBucketIndex(sec);
  return i >= 0 ? DUR_BUCKET_DEFS[i].label : '';
}

function localDateKey(d) {
  const p = function (x) { return String(x).padStart(2, '0'); };
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

function stripTitle(s) {
  return String(s || '').replace(/[\u200b-\u200d\ufeff]/g, '').trim();
}

function cleanTitleLen(s) {
  return stripTitle(s).replace(/\s+/g, '').length;
}

function extractTitleWords(videos) {
  const freq = Object.create(null);
  function add(raw) {
    let w = String(raw || '').trim();
    if (!w || w.length < 2 || /^\d+$/.test(w)) return;
    if (/^[a-z]+$/i.test(w)) w = w.toUpperCase();
    if (TITLE_STOP.has(w) || TITLE_STOP.has(w.toLowerCase())) return;
    freq[w] = (freq[w] || 0) + 1;
  }
  let seg = null;
  try {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) seg = new Intl.Segmenter('zh-CN', { granularity: 'word' });
  } catch (e) { seg = null; }
  videos.forEach(function (v) {
    const t = stripTitle(v.title).replace(/[【】\[\]（）()《》「」『』“”"'’‘!！?？,，。.、:：;；|/\\\-_~·#＃]/g, ' ');
    if (seg) {
      for (const part of seg.segment(t)) { if (part.isWordLike) add(part.segment); }
    } else {
      t.split(/\s+/).forEach(add);
    }
  });
  const arr = Object.keys(freq).map(function (w) { return { word: w, count: freq[w] }; }).filter(function (x) { return x.count >= 2; });
  arr.sort(function (a, b) { return b.count - a.count || b.word.length - a.word.length || a.word.localeCompare(b.word); });
  return arr.slice(0, 12);
}

function momDesc(ms) {
  if (!ms) return '';
  if (!ms.prevComplete) return '前 30 天数据未完整覆盖';
  if (ms.countPrev === 0) return ms.count30 > 0 ? '前 30 天 0 条 · 本期新增' : '前 30 天 0 条';
  if (ms.momPct == null) return '前 30 天 ' + ms.countPrev + ' 条';
  return '前 30 天 ' + ms.countPrev + ' 条 · 环比 ' + (ms.momPct > 0 ? '+' : '') + ms.momPct.toFixed(0) + '%';
}

function computeProfileStats() {
  const all = state.videos.slice().sort(function (a, b) { return (b.created || 0) - (a.created || 0); });
  const nowSec = Date.now() / 1000;
  const range = String(state.profileRange || '30');
  const rangeDays = range === 'all' ? null : Math.max(1, Number(range) || 30);
  const rangeName = range === 'all' ? '全部' : ('近 ' + rangeDays + ' 天');
  const cutoff = rangeDays ? nowSec - rangeDays * 86400 : 0;
  const recent = all.filter(function (v) {
    if (!v.created || v.created > nowSec + 300) return false;
    return rangeDays ? v.created >= cutoff : true;
  });
  const cutoff60 = nowSec - 60 * 86400;
  const prev = range === '30' ? all.filter(function (v) { return v.created >= cutoff60 && v.created < cutoff; }) : [];
  const meta = state.fetchMeta || {
    pages: 0, fetched: all.length, total: state.videoTotal, truncated: false,
    exhausted: true, oldestCreated: all.length ? all[all.length - 1].created : 0,
    prevComplete: true, coveredDays: all.length ? Math.max(0, (nowSec - all[all.length - 1].created) / 86400) : 0,
  };

  // 时长
  const durVids = recent.filter(function (v) { return v.length > 0; });
  const durs = durVids.map(function (v) { return v.length; });
  const totalDur = durs.reduce(function (a, b) { return a + b; }, 0);
  const avgDur = durs.length ? totalDur / durs.length : 0;
  const medDur = median(durs);
  const p90Dur = percentile(durs, 0.9);
  const buckets = DUR_BUCKET_DEFS.map(function (def, i) {
    const items = durVids.filter(function (v) { return durBucketIndex(v.length) === i; });
    return {
      key: def.key, label: def.label, count: items.length,
      pct: durVids.length ? items.length / durVids.length * 100 : 0,
      medPlay: items.length ? Math.round(median(items.map(function (v) { return v.play; }))) : 0,
    };
  });

  // 更新节奏
  const asc = recent.slice().sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
  const gaps = [];
  for (let i = 1; i < asc.length; i++) {
    const d = (asc[i].created - asc[i - 1].created) / 86400;
    if (d >= 0) gaps.push(d);
  }
  const avgGap = gaps.length ? gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length : null;
  const medGap = gaps.length ? median(gaps) : null;
  const maxGap = gaps.length ? Math.max.apply(null, gaps) : null;
  const lastVideo = all[0] || null;
  const lastAgeDays = lastVideo && lastVideo.created ? Math.max(0, nowSec - lastVideo.created) / 86400 : null;

  // 发布时间分布：星期 × 4 小时档
  const weekdayCounts = [0, 0, 0, 0, 0, 0, 0];
  const slotCounts = [0, 1, 2, 3, 4, 5, 6].map(function () { return [0, 0, 0, 0, 0, 0]; });
  recent.forEach(function (v) {
    const d = new Date(v.created * 1000);
    const wi = (d.getDay() + 6) % 7;
    const ti = Math.max(0, Math.min(5, Math.floor(d.getHours() / 4)));
    weekdayCounts[wi]++;
    slotCounts[wi][ti]++;
  });
  const weekdayLabels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const slotLabels = ['0–4 点', '4–8 点', '8–12 点', '12–16 点', '16–20 点', '20–24 点'];
  let topWeekday = '', topWeekdayN = 0, topSlot = '', topSlotN = 0;
  weekdayCounts.forEach(function (c, i) { if (c > topWeekdayN) { topWeekdayN = c; topWeekday = weekdayLabels[i]; } });
  const flatSlots = [0, 0, 0, 0, 0, 0];
  slotCounts.forEach(function (row) { row.forEach(function (c, i) { flatSlots[i] += c; }); });
  flatSlots.forEach(function (c, i) { if (c > topSlotN) { topSlotN = c; topSlot = slotLabels[i]; } });

  // 标题
  const titleAvgLen = recent.length ? recent.reduce(function (a, v) { return a + cleanTitleLen(v.title); }, 0) / recent.length : 0;
  const topWords = extractTitleWords(recent);

  // 播放与互动
  const plays = recent.map(function (v) { return v.play || 0; });
  const sumPlay = plays.reduce(function (a, b) { return a + b; }, 0);
  const medPlay = median(plays);
  const avgPlay = recent.length ? sumPlay / recent.length : 0;
  const maxPlay = recent.length ? Math.max.apply(null, plays) : 0;
  const hitCount = medPlay > 0 ? recent.filter(function (v) { return v.play > 0 && v.play >= medPlay * 2; }).length : 0;
  let sumDm = 0, sumCm = 0;
  recent.forEach(function (v) { sumDm += v.danmaku || 0; sumCm += v.comment || 0; });
  const interactRate = sumPlay ? (sumDm + sumCm) / sumPlay * 100 : 0;

  // 近 30 天代表视频
  const byPlayDesc = recent.slice().sort(function (a, b) { return (b.play || 0) - (a.play || 0) || b.created - a.created; });
  const topVideos = byPlayDesc.slice(0, 5);
  const lowVideos = recent.length > 3 ? recent.slice().sort(function (a, b) { return (a.play || 0) - (b.play || 0) || b.created - a.created; }).slice(0, 3) : [];

  let rangeStartSec = rangeDays ? nowSec - rangeDays * 86400 : (recent.length ? Math.min.apply(null, recent.map(function (v) { return v.created || nowSec; })) : nowSec - 7 * 86400);
  if (!rangeDays) rangeStartSec = Math.min(rangeStartSec, nowSec - 7 * 86400);

  const prevComplete = range === '30' ? !!meta.prevComplete : false;
  const count30 = recent.length, countPrev = prev.length;
  const momPct = range === '30' && prevComplete && countPrev > 0 ? (count30 - countPrev) / countPrev * 100 : null;
  const rangeIncomplete = rangeDays ? (!meta.exhausted && (meta.coveredDays || 0) < rangeDays - 1) : false;

  state.monthStats = {
    nowSec: nowSec,
    range: range, rangeDays: rangeDays, rangeName: rangeName,
    rangeStartSec: rangeStartSec, rangeIncomplete: rangeIncomplete,
    count30: count30, countPrev: countPrev, prevComplete: prevComplete, momPct: momPct,
    avgPlay: Math.round(avgPlay), medianPlay: Math.round(medPlay), maxPlay: maxPlay,
    hitCount: hitCount, interactRate: interactRate,
    totalDur: Math.round(totalDur), avgDur: avgDur, medDur: medDur, p90Dur: p90Dur, durCount: durVids.length,
    buckets: buckets, weekdayCounts: weekdayCounts, slotCounts: slotCounts,
    weekdayLabels: weekdayLabels, slotLabels: slotLabels,
    topWeekday: topWeekday, topWeekdayN: topWeekdayN, topSlot: topSlot, topSlotN: topSlotN,
    avgGap: avgGap, medGap: medGap, maxGap: maxGap, lastVideo: lastVideo, lastAgeDays: lastAgeDays,
    titleAvgLen: titleAvgLen, topWords: topWords,
    recentVideos: recent, topVideos: topVideos, lowVideos: lowVideos,
    meta: meta,
  };
  state.profileStats = {
    basisN: count30,
    avgPlay: Math.round(avgPlay),
    medianPlay: Math.round(medPlay),
    maxPlay: maxPlay,
    hitCount: hitCount,
    interactRate: interactRate,
    spanDays: rangeDays || Math.round(meta.coveredDays || 0),
    perMonth: count30,
    count30: count30,
    countPrev: countPrev,
    prevComplete: prevComplete,
    momPct: momPct,
    avgDur: avgDur,
    medDur: medDur,
    p90Dur: p90Dur,
    totalDur: totalDur,
    lastAgeDays: lastAgeDays,
  };
}

function delta(n) { return '<span class="delta">' + n + '</span>'; }

function renderProfile() {
  const p = state.profile, s = state.profileStats, ms = state.monthStats || {};
  if (!p || !s) return;
  const official = p.official ? '<span class="pf-badge official" title="' + esc(p.official) + '">✓ ' + esc(p.official.length > 12 ? p.official.slice(0, 12) + '…' : p.official) + '</span>' : '';
  const rangeKey = String(ms.range || state.profileRange || '30');
  const rangeName = ms.rangeName || (rangeKey === 'all' ? '全部' : ('近 ' + rangeKey + ' 天'));
  const statLabel = rangeKey === 'all' ? '全部投稿' : (rangeName + '投稿');
  const totalDurLabel = rangeKey === '30' ? '30 天总时长' : (rangeKey === '90' ? '90 天总时长' : '总时长');
  const hitHtml = s.hitCount ? '<span class="k-hit">爆款 ' + s.hitCount + '</span>' : '';
  const momHtml = rangeKey === '30' && ms.prevComplete && ms.momPct != null
    ? '<div class="k-extra"><span class="k-delta ' + (ms.momPct >= 0 ? 'up' : 'down') + '">' + (ms.momPct >= 0 ? '↑ ' : '↓ ') + Math.abs(ms.momPct).toFixed(0) + '%</span><span>较前 30 天</span></div>'
    : '';
  const rangeBtns = [['30', '近 30 天'], ['90', '近 90 天'], ['all', '全部']].map(function (r) {
    const active = rangeKey === r[0];
    return '<button type="button" class="profile-range-btn' + (active ? ' active' : '') + '" data-profile-range="' + r[0] + '" aria-pressed="' + (active ? 'true' : 'false') + '" onclick="setProfileRange(\'' + r[0] + '\')"' + (state.rangeLoading ? ' disabled' : '') + '>' + r[1] + '</button>';
  }).join('');
  const html = ''
    + '<div class="profile-top">'
    +   '<img class="pf-avatar" src="' + esc(p.face) + '" referrerpolicy="no-referrer" alt="">'
    +   '<div class="pf-main">'
    +     '<div class="pf-name-row"><span class="pf-name">' + esc(p.name) + '</span>' + official + '<span class="pf-badge level">LV' + esc(p.level) + '</span></div>'
    +     '<div class="pf-sign">' + (p.sign ? esc(p.sign) : '这个人很神秘，什么都没有写') + '</div>'
    +     '<div class="pf-uid">UID ' + esc(p.mid) + '<a class="pf-link" target="_blank" rel="noopener" href="https://space.bilibili.com/' + esc(p.mid) + '">前往 B 站主页 ↗</a></div>'
    +   '</div>'
    + '</div>'
    + '<div class="kpi-grid profile-core">'
    +   '<div class="kpi"><div class="k-label">' + esc(statLabel) + '</div><div class="k-val">' + esc(String(s.count30)) + '<small>条</small>' + hitHtml + '</div>' + momHtml + '</div>'
    +   kpi('平均播放', s.count30 ? fmtNum(s.avgPlay) : '—', '')
    +   kpi('中位播放', s.count30 ? fmtNum(s.medianPlay) : '—', '')
    +   kpi('互动率', s.interactRate.toFixed(1), '%')
    + '</div>'
    + '<div class="profile-tools">'
    +   '<button type="button" class="profile-more-btn" id="profileMoreBtn" aria-expanded="' + (state.secondaryOpen ? 'true' : 'false') + '" aria-controls="profileSecondary" onclick="toggleProfileMore()">' + (state.secondaryOpen ? '收起指标 ▴' : '更多指标 ▾') + '</button>'
    +   '<div class="profile-range" role="group" aria-label="统计周期">' + rangeBtns + '</div>'
    + '</div>'
    + '<div class="kpi-grid profile-secondary" id="profileSecondary"' + (state.secondaryOpen ? '' : ' hidden') + '>'
    +   kpi('更新间隔', ms.medGap != null ? fmtDays(ms.medGap) : '—', '')
    +   kpi('最近更新', ms.lastAgeDays != null ? (ms.lastAgeDays < 1 ? '今天' : Math.floor(ms.lastAgeDays) + ' 天前') : '—', '')
    +   kpi('平均时长', ms.avgDur ? fmtDuration(ms.avgDur) : '—', '')
    +   kpi('P90 时长', ms.p90Dur ? fmtDuration(ms.p90Dur) : '—', '')
    +   kpi(totalDurLabel, ms.totalDur ? fmtDuration(ms.totalDur) : '—', '')
    +   kpi('平均标题字数', ms.count30 ? ms.titleAvgLen.toFixed(1) : '—', '字')
    + '</div>';
  $('profileCard').innerHTML = html;
}

function toggleProfileMore() {
  state.secondaryOpen = !state.secondaryOpen;
  const panel = $('profileSecondary'), btn = $('profileMoreBtn');
  if (panel) panel.hidden = !state.secondaryOpen;
  if (btn) {
    btn.setAttribute('aria-expanded', state.secondaryOpen ? 'true' : 'false');
    btn.textContent = state.secondaryOpen ? '收起指标 ▴' : '更多指标 ▾';
  }
}

async function setProfileRange(range) {
  range = String(range || '30');
  if (['30', '90', 'all'].indexOf(range) < 0) range = '30';
  if (state.rangeLoading) return;
  if (range === String(state.profileRange || '30')) return;
  const seq = activeQuerySeq;
  const meta = state.fetchMeta || {};
  const targetDays = range === 'all' ? null : Number(range);
  let needMore = false;
  if (range === 'all') {
    needMore = !(meta.exhausted || state.videos.length >= (state.videoTotal || 0));
  } else if (targetDays > 30) {
    needMore = !(meta.exhausted || state.videos.length >= (state.videoTotal || 0)) && (meta.coveredDays || 0) < targetDays - 1;
  }
  if (needMore) {
    state.rangeLoading = true;
    document.querySelectorAll('#profileCard [data-profile-range]').forEach(function (b) { b.disabled = true; });
    toast(range === 'all' ? '正在补拉全部投稿…' : '正在补拉近 90 天投稿…');
    try { await extendUpVideos(targetDays, seq); } catch (e) { console.warn(e); }
    if (seq !== activeQuerySeq) return;
    state.rangeLoading = false;
  }
  state.profileRange = range;
  computeProfileStats();
  renderProfile();
  renderMonthCard();
  renderVideos();
  renderPack();
  toast('已切换到' + (range === 'all' ? '全部投稿' : '近 ' + range + ' 天'));
}

window.toggleProfileMore = toggleProfileMore;
window.setProfileRange = setProfileRange;

function scatterDateLabel(ts, spanSec) {
  const d = new Date(ts * 1000);
  if (spanSec > 400 * 86400) return (d.getFullYear() % 100) + '/' + (d.getMonth() + 1);
  return (d.getMonth() + 1) + '/' + d.getDate();
}

function scatterMarkup(kind, dotsHtml, yLabels, xLabels, refLines) {
  const y = yLabels.map(function (label, i) {
    const pos = yLabels.length <= 1 ? 0 : i / (yLabels.length - 1) * 100;
    return '<span style="top:' + pos + '%">' + esc(label) + '</span>';
  }).join('');
  const x = xLabels.map(function (label) { return '<span>' + esc(label) + '</span>'; }).join('');
  return '<div class="scatter-wrap ' + kind + '">'
    + '<div class="scatter-y">' + y + '</div>'
    + '<div class="scatter-plot">' + (refLines || '') + dotsHtml + '</div>'
    + '<div class="scatter-x">' + x + '</div>'
    + '</div>';
}

function publishScatterHtml(ms) {
  const list = ms.recentVideos || [];
  const end = ms.nowSec;
  const start = ms.rangeStartSec != null ? ms.rangeStartSec : end - (ms.rangeDays || 30) * 86400;
  const span = Math.max(86400, end - start);
  const maxPlay = Math.max.apply(null, list.map(function (v) { return v.play || 0; }).concat([1]));
  let lines = '';
  for (let i = 0; i <= 4; i++) lines += '<i class="gridline" style="top:' + (i * 25) + '%"></i>';
  const dots = list.map(function (v) {
    const d = new Date(v.created * 1000);
    const x = Math.max(2, Math.min(98, (v.created - start) / span * 100));
    const hour = d.getHours() + d.getMinutes() / 60;
    const y = Math.max(2, Math.min(98, hour / 24 * 100));
    const ratio = Math.sqrt(Math.max(0, v.play || 0) / maxPlay);
    const size = Math.round(8 + ratio * 8);
    const clock = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    const tip = fmtDate(v.created) + ' ' + clock + ' · ' + v.title + ' · 播放 ' + fmtNum(v.play || 0) + ' · 时长 ' + fmtSec(v.length || 0);
    return '<a class="scatter-dot pub-dot" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '" style="left:' + x.toFixed(2) + '%;top:' + y.toFixed(2) + '%;width:' + size + 'px;height:' + size + 'px" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></a>';
  }).join('');
  const xLabels = [];
  for (let i = 0; i < 5; i++) xLabels.push(scatterDateLabel(start + span * i / 4, span));
  return scatterMarkup('pub-scatter', dots, ['0 点', '6 点', '12 点', '18 点', '24 点'], xLabels, lines);
}

function durationScatterHtml(ms) {
  const list = (ms.recentVideos || []).filter(function (v) { return v.length > 0; });
  if (!list.length) return '<div class="empty-note" style="padding:6px 0">暂无有效时长数据。</div>';
  const maxDur = Math.max.apply(null, list.map(function (v) { return v.length / 60; }).concat([1]));
  const durMax = Math.max(1, Math.ceil(maxDur / 5) * 5);
  const maxPlay = Math.max.apply(null, list.map(function (v) { return v.play || 0; }).concat([1]));
  const playMax = Math.max(1, maxPlay * 1.1);
  let lines = '<i class="gridline" style="top:0"></i><i class="gridline" style="top:50%"></i>';
  const medY = ms.medianPlay ? Math.max(2, Math.min(98, 100 - ms.medianPlay / playMax * 100)) : null;
  const medX = ms.medDur ? Math.max(2, Math.min(98, (ms.medDur / 60) / durMax * 100)) : null;
  if (medY != null) lines += '<i class="med med-h" style="top:' + medY.toFixed(2) + '%"></i>';
  if (medX != null) lines += '<i class="med med-v" style="left:' + medX.toFixed(2) + '%"></i>';
  const dots = list.map(function (v) {
    const x = Math.max(2, Math.min(98, (v.length / 60) / durMax * 100));
    const y = Math.max(2, Math.min(98, 100 - (v.play || 0) / playMax * 100));
    const ratio = Math.sqrt(Math.max(0, v.play || 0) / maxPlay);
    const size = Math.round(8 + ratio * 6);
    const tip = v.title + ' · 时长 ' + fmtSec(v.length) + ' · 播放 ' + fmtNum(v.play || 0) + ' · ' + fmtDate(v.created);
    return '<a class="scatter-dot dur-dot" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '" style="left:' + x.toFixed(2) + '%;top:' + y.toFixed(2) + '%;width:' + size + 'px;height:' + size + 'px" title="' + esc(tip) + '" aria-label="' + esc(tip) + '"></a>';
  }).join('');
  return scatterMarkup('dur-scatter', dots, [fmtNum(playMax), fmtNum(playMax / 2), '0'], ['0', Math.round(durMax / 2) + ' 分', durMax + ' 分'], lines);
}

function renderMonthCard() {
  const box = $('monthBody');
  const ms = state.monthStats;
  if (!box) return;
  if (!ms) { box.innerHTML = '<div class="empty-note">暂无投稿数据</div>'; return; }

  const rangeKey = String(ms.range || '30');
  const rangeName = ms.rangeName || (rangeKey === 'all' ? '全部' : ('近 ' + rangeKey + ' 天'));
  const rangePrefix = rangeKey === 'all' ? '全部投稿' : rangeName;
  const tier = ms.count30 >= 20 ? 'full' : (ms.count30 >= 9 ? 'medium' : 'sparse');
  let html = '';

  if (!ms.count30) {
    html += '<div class="empty-note">' + esc(rangeName) + '没有投稿，可切换统计周期或到下方「近期投稿」查看历史数据。</div>';
  } else {
    let durBlock = '';
    if (tier === 'sparse') {
      durBlock = '<div class="month-block"><div class="month-block-title">时长 × 播放 <span class="hint">每个点一条投稿 · 虚线为中位</span></div>' + durationScatterHtml(ms) + '</div>';
    } else {
      const maxB = Math.max.apply(null, ms.buckets.map(function (b) { return b.count; })) || 1;
      const durHtml = '<div class="dur-table">'
        + '<div class="dur-tr dur-head"><span>时长档</span><span>投稿分布</span><span>播放中位</span></div>'
        + ms.buckets.map(function (b) {
          const w = Math.round(b.count / maxB * 100);
          const val = b.count ? b.count + ' 条 · ' + Math.round(b.pct) + '%' : '0 条';
          const med = b.count
            ? '<span class="dur-med-val">' + fmtNum(b.medPlay) + '</span>' + (b.count < 3 ? '<small>样本少</small>' : '')
            : '<span class="dur-med-val muted">—</span>';
          return '<div class="dur-tr">'
            + '<span class="dur-label">' + esc(b.label) + '</span>'
            + '<span class="dur-mid"><span class="dist-bar"><i style="width:' + w + '%"></i></span><span class="dist-val">' + esc(val) + '</span></span>'
            + '<span class="dur-med">' + med + '</span>'
            + '</div>';
        }).join('')
        + '</div>';
      durBlock = '<div class="month-block"><div class="month-block-title">时长分布与播放中位 <span class="hint">' + esc(rangeName) + '投稿时长分档</span></div>' + durHtml + '</div>';
    }

    const pubBlock = '<div class="month-block"><div class="month-block-title">发布时间 <span class="hint">日期 × 时段 · 点越大播放越高</span></div>' + publishScatterHtml(ms) + '</div>';
    html += '<div class="month-dash">'
      + '<div class="month-dash-col">' + durBlock + '</div>'
      + '<div class="month-dash-col">' + pubBlock + '</div>'
      + '</div>';

    if (tier !== 'sparse' && ms.topWords && ms.topWords.length) {
      html += '<div class="month-block month-words"><div class="month-block-title">标题高频词 <span class="hint">' + esc(rangeName) + '出现 ≥2 次</span></div>'
        + '<div class="word-chips">' + ms.topWords.map(function (w) { return '<span class="word-chip">' + esc(w.word) + '<small>×' + w.count + '</small></span>'; }).join('') + '</div></div>';
    }
  }

  // Top / 低播放
  if (ms.count30) {
    function miniRank(list) {
      return '<div class="mini-rank-list">' + list.map(function (v, i) {
        return '<div class="mini-rank-row"><span class="mini-rank-no">' + (i + 1) + '</span>'
          + '<div class="mini-rank-main"><a class="mini-rank-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '">' + esc(v.title) + '</a>'
          + '<div class="mini-rank-meta">' + fmtDate(v.created) + ' · 时长 ' + fmtSec(v.length) + ' · 弹幕 ' + fmtNum(v.danmaku) + ' · 评论 ' + fmtNum(v.comment) + '</div></div>'
          + '<span class="mini-rank-val">▶ ' + fmtNum(v.play) + '</span></div>';
      }).join('') + '</div>';
    }
    html += '<div class="month-grid-2 month-top-grid">'
      + '<div><div class="month-block-title">' + esc(rangePrefix) + '播放 Top 5 <span class="hint">可复制的爆款</span></div>' + miniRank(ms.topVideos) + '</div>'
      + '<div><div class="month-block-title">' + esc(rangePrefix) + '播放较低的 3 条 <span class="hint">反向排查选题与标题</span></div>'
      + (ms.lowVideos.length ? miniRank(ms.lowVideos) : '<div class="empty-note">' + esc(rangePrefix) + '投稿不超过 3 条，暂不做低播放对比。</div>') + '</div>'
      + '</div>';
  }

  const meta = ms.meta || state.fetchMeta || {};
  let note = '* ' + (rangeKey === 'all' ? '全部已拉取投稿口径' : '滚动' + rangeName + '口径') + '（截至 ' + fmtDate(ms.nowSec) + '），基于已拉取 ' + fmtExact(meta.fetched || state.videos.length) + ' 条投稿、' + (meta.pages || '—') + ' 页'
    + (meta.coveredDays ? '（覆盖约 ' + Math.round(meta.coveredDays) + ' 天）' : '')
    + '；置顶老视频不计入，顶部总播放/获赞为账号累计口径。';
  if (rangeKey === 'all' && meta.truncated) note += '已拉取前 ' + fmtExact(meta.fetched || state.videos.length) + ' 条投稿，更早投稿未计入。';
  else if (rangeKey === '90' && ms.rangeIncomplete) note += '当前数据覆盖约 ' + Math.round(meta.coveredDays || 0) + ' 天，不足近 90 天。';
  else if (rangeKey === '30' && meta.truncated) note += '已达最多 ' + FETCH_MAX_PAGES + ' 页拉取上限，前 30 天对比可能不完整。';
  if (rangeKey === '30' && !ms.prevComplete) note += '前 30 天区间未完整覆盖，环比仅供参考。';
  note += '点赞/投币/收藏/分享需逐条额外请求，暂未计入。';
  html += '<div class="month-note">' + esc(note) + '</div>';

  box.innerHTML = html;
}

function kpi(label, val, unit, sub) {
  return '<div class="kpi"><div class="k-label">' + esc(label) + '</div><div class="k-val">' + esc(val) + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</div>' + (sub ? '<div class="k-sub">' + esc(sub) + '</div>' : '') + '</div>';
}

/* ================= 合集 / 系列 ================= */

function renderCollections() {
  const wrap = $('collectionsCard');
  const grid = $('collGrid');
  const list = state.collections;
  if (wrap) wrap.classList.toggle('is-empty', !list.length);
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
  const totalDur = items.reduce(function (a, b) { return a + (b.duration || 0); }, 0);
  const avgDur = items.length ? totalDur / items.length : 0;
  const head = '<div class="coll-detail-head">'
    + '<h3>' + (d.type === 'season' ? '合集' : '系列') + ' · ' + esc(d.name) + '</h3>'
    + '<span class="count">共 ' + items.length + ' 集 · 合计时长 ' + fmtDuration(totalDur) + ' · 平均单集 ' + fmtDuration(avgDur) + ' · 合计播放 ' + fmtNum(totalPlay) + ' · 平均 ' + fmtNum(items.length ? Math.round(totalPlay / items.length) : 0) + '</span>'
    + '<span class="sec-tools"><button class="btn sm" onclick="useCollectionForSub()">用该合集做字幕分析</button><button class="btn ghost sm" onclick="closeCollection()">收起</button></span>'
    + '</div>';
  const collToolbar = '<div class="bui-coll-toolbar"><div class="bui-act-row" style="flex-wrap:wrap">'
    + '<button type="button" class="btn ghost sm" data-coll-act="copy-ai">复制给 AI（封面/标题）</button>'
    + '<span class="bui-coll-sel-div">多选：</span><button type="button" class="btn ghost sm" data-coll-act="sel-all">全选</button><button type="button" class="btn ghost sm" data-coll-act="sel-none">清空</button>'
    + '<span class="count">已勾选 <b class="js-coll-sel-n">0</b> 集</span>'
    + '<button type="button" class="btn ghost sm" data-coll-act="sel-sub">用勾选集分析字幕</button>'
    + '<button type="button" class="btn ghost sm" data-coll-act="sel-copy-pair">复制配对</button>'
    + '<button type="button" class="btn ghost sm" data-coll-act="sel-copy-cover">复制封面</button>'
    + '<button type="button" class="btn ghost sm" data-coll-act="sel-copy-title">复制标题</button></div></div>';
  const rows = items.map(function (a) {
    return '<div class="cv-row">'
      + '<input type="checkbox" class="bui-coll-cb" data-cb-bvid="' + esc(a.bvid) + '" aria-label="选择该集">'
      + '<img class="cv-cover" loading="lazy" referrerpolicy="no-referrer" src="' + esc(a.pic) + '" alt="">'
      + '<div class="cv-main"><a class="cv-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(a.bvid) + '">' + esc(a.title) + '</a>'
      + '<div class="cv-meta">' + fmtDate(a.pubdate) + ' · 时长 ' + fmtSec(a.duration) + (a.danmaku ? ' · 弹幕 ' + fmtNum(a.danmaku) : '') + '</div></div>'
      + '<div class="cv-play">▶ ' + fmtNum(a.play) + '</div>'
      + (window.BUI && BUI.rowActions ? BUI.rowActions(a.bvid, a.title, a.pic, a.duration, true) : subtitleLink(a.bvid)) + '</div>';
  }).join('');
  el.innerHTML = head + collToolbar + '<div class="coll-detail-list">' + rows + '</div>';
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

function windowVideos(days) {
  const cutoff = Date.now() / 1000 - days * 86400;
  return state.videos.filter(function (v) { return v.created >= cutoff; });
}

function videoPool() {
  if (state.videoWindow === 'all') return state.videos.slice();
  const d = Number(state.videoWindow);
  return windowVideos(d > 0 ? d : 30);
}

function videoInteractRate(v) {
  return v.play > 0 ? ((v.danmaku || 0) + (v.comment || 0)) / v.play * 100 : 0;
}

function sortedVideos() {
  let arr = videoPool();
  const q = String(state.videoQuery || '').trim().toLowerCase();
  if (q) {
    arr = arr.filter(function (v) {
      return (String(v.title || '') + ' ' + String(v.bvid || '')).toLowerCase().indexOf(q) >= 0;
    });
  }
  if (state.videoSort === 'play') arr.sort(function (a, b) { return (b.play || 0) - (a.play || 0); });
  else if (state.videoSort === 'danmaku') arr.sort(function (a, b) { return (b.danmaku || 0) - (a.danmaku || 0); });
  else if (state.videoSort === 'comment') arr.sort(function (a, b) { return (b.comment || 0) - (a.comment || 0); });
  else if (state.videoSort === 'duration') arr.sort(function (a, b) { return (b.length || 0) - (a.length || 0); });
  else if (state.videoSort === 'interact') arr.sort(function (a, b) { return videoInteractRate(b) - videoInteractRate(a) || (b.play || 0) - (a.play || 0); });
  else arr.sort(function (a, b) { return (b.created || 0) - (a.created || 0); });
  return arr;
}

function renderVideos() {
  const wrap = $('videoTableWrap');
  const filtersEl = $('videoFilters');
  const vs = sortedVideos();
  const pool = videoPool();
  const med = median(pool.map(function (v) { return v.play || 0; }));
  const allCount = state.videos.length;
  const c30 = windowVideos(30).length;
  const c60 = windowVideos(60).length;
  $('videoCount').textContent = '已拉取 ' + allCount + ' / 共 ' + fmtExact(state.videoTotal) + ' 条投稿';

  if (filtersEl) {
    const defs = [
      ['30', '近 30 天（' + c30 + '）'],
      ['60', '近 60 天（' + c60 + '）'],
      ['180', '近半年（' + windowVideos(180).length + '）'],
      ['365', '近一年（' + windowVideos(365).length + '）'],
      ['all', '全部已拉取（' + allCount + '）'],
    ];
    filtersEl.innerHTML = defs.map(function (o) {
      return '<button type="button" class="vfilter' + (state.videoWindow === o[0] ? ' active' : '') + '" data-win="' + o[0] + '">' + esc(o[1]) + '</button>';
    }).join('');
    filtersEl.querySelectorAll('.vfilter').forEach(function (b) {
      b.addEventListener('click', function () { state.videoWindow = b.getAttribute('data-win'); renderVideos(); });
    });
  }

  const q = String(state.videoQuery || '').trim();
  if (!vs.length) {
    let msg;
    if (q) msg = '没有找到匹配「' + q + '」的投稿，换个关键词试试。';
    else if (state.videoWindow === '30') msg = '近 30 天没有投稿，可切到「近 60 天」或「全部已拉取」查看历史投稿。';
    else msg = '暂无投稿数据';
    wrap.innerHTML = '<div class="empty-note">' + esc(msg) + '</div>';
    return;
  }

  const rows = vs.map(function (v, i) {
    const hit = med > 0 && v.play > 0 && v.play >= med * 2 ? '<span class="hit-tag">爆款</span>' : '';
    const ir = videoInteractRate(v);
    const bLabel = v.length > 0 ? durBucketLabel(v.length) : '';
    return '<tr>'
      + '<td class="num hide-sm">' + (i + 1) + '</td>'
      + '<td><a target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '"><img class="thumb" loading="lazy" referrerpolicy="no-referrer" src="' + esc(v.pic) + '" alt=""></a></td>'
      + '<td><a class="v-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(v.bvid) + '">' + esc(v.title) + '</a>' + hit + '<div class="v-sub">' + esc(v.bvid) + '</div></td>'
      + '<td class="hide-sm">' + fmtDate(v.created) + '</td>'
      + '<td class="hide-sm">' + fmtSec(v.length) + (bLabel ? '<div class="v-sub">' + esc(bLabel) + '</div>' : '') + '</td>'
      + '<td class="num"><b>' + fmtNum(v.play) + '</b></td>'
      + '<td class="num">' + fmtNum(v.danmaku) + '</td>'
      + '<td class="num hide-sm">' + fmtNum(v.comment) + '</td>'
      + '<td class="num hide-sm">' + (v.play ? ir.toFixed(1) + '%' : '—') + '</td>'
      + '<td class="act-col">' + (window.BUI && BUI.rowActions ? BUI.rowActions(v.bvid, v.title, v.pic, v.length, false) : subtitleLink(v.bvid)) + '</td>'
      + '</tr>';
  }).join('');
  wrap.innerHTML = '<table class="vtable video-vtable"><thead><tr>'
    + '<th class="num hide-sm">#</th><th>封面</th><th>标题（点击跳转 B 站）</th><th class="hide-sm">发布</th><th class="hide-sm">时长</th><th class="num">播放</th><th class="num">弹幕</th><th class="num hide-sm">评论</th><th class="num hide-sm">互动率</th><th class="act-col">操作</th>'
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
    opt.textContent = (state.scopeColl.key === 'fav-selected' ? '' : '合集《') + state.scopeColl.name + (state.scopeColl.key === 'fav-selected' ? '' : '》') + '（共 ' + state.scopeColl.items.length + ' 集）';
    sel.appendChild(opt);
  }
}

function buildSubtitleScope() {
  const val = $('subScope').value;
  if (val === 'coll' && state.scopeColl) {
    const items = state.scopeColl.items.slice(0, MAX_SUB_VIDEOS).map(function (a) {
      return { bvid: a.bvid, title: a.title, pic: a.pic, play: a.play };
    });
    return { name: (state.scopeColl.key === 'fav-selected' ? '' : '合集《') + state.scopeColl.name + (state.scopeColl.key === 'fav-selected' ? '' : '》'), items: items, truncated: state.scopeColl.items.length > MAX_SUB_VIDEOS };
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
    v: 2, ts: Date.now(), ok: true, hasSub: row.hasSub, note: row.note || '',
    nCues: row.nCues || 0, totalChars: row.totalChars || 0, totalDur: row.totalDur || 0,
    gapSum: row.gapSum || 0, gapCount: row.gapCount || 0, lens: row.lens || [], buckets: row.buckets || [0, 0, 0, 0, 0, 0],
    opening: row.opening || [], avgChars: row.avgChars || 0, medianChars: row.medianChars || 0, p90Chars: row.p90Chars || 0,
    cps: row.cps || 0, cuesPerMin: row.cuesPerMin || 0, avgCueDur: row.avgCueDur || 0, avgGap: row.avgGap || 0,
  };
}

function buildStyleFp(agg) {
  if (!agg || !(agg.totalCues || agg.nCues)) return '';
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

      const pv = await signedFetch('x/player/wbi/v2', Object.assign({ bvid: v.bvid, cid: d.cid }, PLAYER_DM_PARAMS));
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
    html += '<div class="analysis-block"><div class="block-title">逐条字幕数据 <span class="hint">方便对比哪一类视频节奏更快</span></div><div class="video-table-wrap"><table class="vtable sub-vtable"><thead><tr><th>视频</th><th class="num">字幕条数</th><th class="num">平均字数</th><th class="num">语速(字/秒)</th><th class="num">条/分钟</th><th class="hide-sm">首句</th><th class="sub-col">字幕</th></tr></thead><tbody>';
    A.results.forEach(function (r) {
      let cells;
      if (r.ok && r.hasSub) {
        const first = (r.opening && r.opening[0] && r.opening[0].content) || '';
        cells = '<td class="num">' + r.nCues + '</td><td class="num">' + Number(r.avgChars || 0).toFixed(1) + '</td><td class="num">' + Number(r.cps || 0).toFixed(1) + '</td><td class="num">' + Number(r.cuesPerMin || 0).toFixed(1) + '</td><td class="hide-sm">' + esc(first.length > 26 ? first.slice(0, 26) + '…' : first) + '</td>';
      } else {
        cells = '<td colspan="5" style="color:var(--tertiary)">' + esc(r.ok ? (r.note || '没有可用字幕') : ('获取失败：' + (r.error || '未知错误'))) + '</td>';
      }
      html += '<tr><td><a class="v-title" target="_blank" rel="noopener" href="https://www.bilibili.com/video/' + esc(r.bvid) + '">' + esc(r.title) + '</a><div class="v-sub">播放 ' + fmtNum(r.play) + '</div></td>' + cells + '<td class="sub-col">' + subtitleLink(r.bvid) + '</td></tr>';
    });
    html += '</tbody></table></div></div>';
  } else {
    html += '<div class="empty-note">这些视频都没有取到可用字幕（B 站 AI 字幕需要视频有人声且 UP 主未关闭；部分老视频可能没有 AI 字幕）。可以换一个范围再试，例如选择某个合集。</div>';
  }

  return html;
}

/* ================= AI 借鉴数据包 ================= */

function buildPack() {
  const p = state.profile, s = state.profileStats, ms = state.monthStats;
  if (!p || !s) return '';
  const L = [];
  const meta = (ms && ms.meta) || state.fetchMeta || {};
  const rangeKey = String((ms && ms.range) || state.profileRange || '30');
  const rangeName = (ms && ms.rangeName) || (rangeKey === 'all' ? '全部' : ('近 ' + rangeKey + ' 天'));
  const rangeLabel = rangeKey === 'all' ? '全部已拉取投稿' : rangeName;
  const rangeDays = rangeKey === 'all' ? null : Math.max(1, Number(rangeKey) || 30);
  const durLabel = rangeKey === 'all' ? '全部总时长' : (rangeDays + ' 天总时长');
  L.push('# B站 UP 主拆解：' + p.name + '（UID ' + p.mid + '）');
  L.push('');
  L.push('> 来源：https://space.bilibili.com/' + p.mid + ' · 生成时间：' + new Date().toLocaleString('zh-CN') + ' · 工具：bilibili-up-insight https://jingw-ui.github.io/tools/bili-benchmark/');
  L.push('');
  L.push('## 一、账号概况');
  L.push('- 昵称：' + p.name + (p.official ? '（' + p.official + '）' : ''));
  L.push('- 签名：' + (p.sign || '—'));
  L.push('- 粉丝：' + fmtExact(p.fans) + ' · 投稿总数：' + state.videoTotal + ' · 等级：LV' + p.level);
  L.push('- ' + rangeLabel + '表现（' + (rangeKey === 'all' ? '全部已拉取' : '滚动 ' + rangeName) + '，已拉取 ' + fmtExact(meta.fetched || state.videos.length) + ' 条投稿）：投稿 ' + s.count30 + ' 条'
    + (rangeKey === '30' && ms && ms.prevComplete ? '（前 30 天 ' + s.countPrev + ' 条' + (s.momPct != null ? '，环比 ' + (s.momPct > 0 ? '+' : '') + s.momPct.toFixed(0) + '%' : '') + '）' : '')
    + '，平均播放 ' + (s.count30 ? fmtExact(s.avgPlay) : '—') + '，播放中位数 ' + (s.count30 ? fmtExact(s.medianPlay) : '—') + '，最高 ' + (s.count30 ? fmtExact(s.maxPlay) : '—')
    + '，爆款 ' + s.hitCount + ' 条（播放 ≥ ' + rangeName + '中位数 2 倍）');
  L.push('- 互动与节奏：互动率 ' + s.interactRate.toFixed(1) + '%（（弹幕+评论）/ 播放）· 周均更新 ' + (s.count30 && rangeDays ? (s.count30 / rangeDays * 7).toFixed(1) : '—') + ' 条/周');
  if (meta.truncated) L.push('- 注意：该 UP 主投稿量较大，已拉取上限 ' + FETCH_MAX_PAGES + ' 页 / ' + FETCH_MAX_PAGES * FETCH_PAGE_SIZE + ' 条，更早数据未完整覆盖。');
  L.push('');

  if (ms) {
    L.push('## 二、' + rangeName + '创作画像');
    L.push('- 更新节奏：' + rangeName + '投稿 ' + ms.count30 + ' 条；最近一次更新 ' + (ms.lastAgeDays != null ? (ms.lastAgeDays < 1 ? '今天' : Math.floor(ms.lastAgeDays) + ' 天前') : '—')
      + (ms.medGap != null ? '；中位更新间隔 ' + fmtDays(ms.medGap) + '，平均 ' + fmtDays(ms.avgGap) + '，最长断更 ' + fmtDays(ms.maxGap) : ''));
    L.push('- 时长结构：平均 ' + (ms.avgDur ? fmtDuration(ms.avgDur) : '—') + '，中位 ' + (ms.medDur ? fmtDuration(ms.medDur) : '—') + '，P90 ' + (ms.p90Dur ? fmtDuration(ms.p90Dur) : '—')
      + '，' + durLabel + ' ' + (ms.totalDur ? fmtDuration(ms.totalDur) : '—') + '（' + ms.durCount + ' 条有效时长）');
    const bTxt = ms.buckets.filter(function (b) { return b.count > 0; }).map(function (b) { return b.label + ' ' + b.count + ' 条（' + Math.round(b.pct) + '%）'; }).join('，');
    if (bTxt) L.push('- 时长档分布：' + bTxt);
    const playB = ms.buckets.filter(function (b) { return b.count > 0; }).map(function (b) { return b.label + '：中位播放 ' + fmtExact(b.medPlay) + (b.count < 3 ? '（样本少）' : ''); }).join('；');
    if (playB) L.push('- 各时长档播放中位：' + playB);
    const pref = [];
    if (ms.topWeekday) pref.push('最常在 ' + ms.topWeekday + ' 发布（' + ms.topWeekdayN + ' 条）');
    if (ms.topSlot) pref.push('高频时段 ' + ms.topSlot + '（' + ms.topSlotN + ' 条）');
    if (pref.length) L.push('- 发布时间偏好：' + pref.join('；'));
    L.push('- 标题：平均 ' + (ms.count30 ? ms.titleAvgLen.toFixed(1) : '—') + ' 字' + (ms.topWords.length ? '；高频词：' + ms.topWords.slice(0, 10).map(function (w) { return w.word + '（' + w.count + '）'; }).join('、') : '；暂无重复高频词'));
    if (ms.topVideos.length) {
      L.push('- ' + rangeLabel + '播放 Top 5：');
      ms.topVideos.forEach(function (v, i) {
        L.push('  ' + (i + 1) + '. 《' + v.title + '》 — 播放 ' + fmtExact(v.play) + ' · 时长 ' + fmtSec(v.length) + ' · ' + fmtDate(v.created) + ' · https://www.bilibili.com/video/' + v.bvid);
      });
    }
    L.push('');
  }

  L.push('## 三、合集与系列（' + state.collections.length + ' 个）');
  if (state.collections.length) {
    state.collections.forEach(function (c) {
      L.push('- [' + (c.type === 'season' ? '合集' : '系列') + '] 《' + c.name + '》 共 ' + c.total + ' 集' + (c.updated ? '，更新至 ' + fmtDate(c.updated) : ''));
    });
  } else L.push('- 无公开合集或系列');
  L.push('');

  L.push('## 四、近期代表作（按已拉取投稿播放量 Top 8）');
  const top = state.videos.slice().sort(function (a, b) { return (b.play || 0) - (a.play || 0); }).slice(0, 8);
  top.forEach(function (v, i) {
    L.push((i + 1) + '. 《' + v.title + '》 — 播放 ' + fmtExact(v.play) + ' · 弹幕 ' + fmtExact(v.danmaku) + ' · 评论 ' + fmtExact(v.comment) + ' · 时长 ' + fmtSec(v.length) + ' · ' + fmtDate(v.created) + ' · https://www.bilibili.com/video/' + v.bvid);
  });
  L.push('');

  const A = state.sub.analysis;
  if (A && A.agg && A.agg.hasSubVideos > 0) {
    const agg = A.agg;
    const labels = ['≤5 字', '6–10 字', '11–15 字', '16–20 字', '21–25 字', '>25 字'];
    const total = agg.buckets.reduce(function (a, b) { return a + b; }, 0) || 1;
    L.push('## 五、字幕风格（范围：' + A.scopeName + '；' + agg.hasSubVideos + '/' + agg.total + ' 条视频有字幕，共 ' + agg.totalCues + ' 条字幕）');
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
    L.push('## 五、字幕风格');
    L.push('- 尚未运行「字幕风格分析」。请先在网页中选择范围并点击「开始分析字幕」，再重新复制本数据包。');
  }
  L.push('');
  L.push('## 六、给 AI 的借鉴指令');
  L.push('你是一名 B 站视频编导。请参考上面这位 UP 主的账号定位、' + rangeName + '更新节奏、时长结构、合集选题、标题风格、字幕节奏和开场白句式，为我创作一期新视频的脚本：');
  L.push('1. 给出 5 个有网感的标题备选（参考其标题句式、平均字数与高频词）；');
  L.push('2. 写 3 个开场钩子，每个不超过 2 句，参考「开场白样本」的句式；');
  if (A && A.agg && A.agg.hasSubVideos > 0) {
    L.push('3. 按上面的字幕节奏（平均每条约 ' + A.agg.avgChars.toFixed(1) + ' 字、语速约 ' + A.agg.cps.toFixed(1) + ' 字/秒、每秒停顿约 ' + A.agg.avgGap.toFixed(2) + ' 秒）写一段 60 秒口播稿，每条字幕单独一行，尽量短句；');
  } else {
    L.push('3. 按参考 UP 主的节奏写一段 60 秒口播稿，每条字幕单独一行；');
  }
  L.push('4. 参考其' + rangeName + '时长结构（' + (ms && ms.medDur ? '中位约 ' + fmtDuration(ms.medDur) + '、平均约 ' + fmtDuration(ms.avgDur) : '以参考 UP 主常见时长为准') + '），给出适合的成片时长与结构建议；');
  L.push('5. 我的主题是：【在这里填写你的主题】');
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
  a.download = 'bilibili-up-insight_' + name + '_借鉴数据包.md';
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
    return Array.isArray(arr) ? arr.filter(function (x) { return x && x.mid; }).slice(0, 12) : [];
  } catch (e) { return []; }
}

function pushRecent(profile) {
  if (!profile || !profile.mid) return;
  let arr = loadRecent().filter(function (x) { return String(x.mid) !== String(profile.mid); });
  arr.unshift({ mid: String(profile.mid), name: profile.name || ('UID ' + profile.mid), face: profile.face || '', fans: profile.fans || 0, ts: Date.now() });
  arr = arr.slice(0, 12);
  try { localStorage.setItem(LS_RECENT, JSON.stringify(arr)); } catch (e) { /* 忽略 */ }
  renderRecent();
}

function fmtHistoryTime(ts) {
  if (!ts) return '';
  const d = new Date(ts), now = new Date();
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  const sameDay = d.toDateString() === now.toDateString();
  return (sameDay ? '今天 ' : (d.getMonth() + 1) + '-' + d.getDate() + ' ') + pad(d.getHours()) + ':' + pad(d.getMinutes());
}

// UP 主解析静默态内容：最近解析 + 分区推荐示例
function renderAnalyzeIdle() {
  const body = $('analyzeRecentBody');
  const recWrap = $('analyzeRecentWrap');
  const exGrid = $('analyzeExamplesGrid');
  if (!body || !exGrid) return;
  const arr = loadRecent();
  if (recWrap) recWrap.style.display = arr.length ? '' : 'none';
  body.innerHTML = arr.map(function (it) {
    const face = picUrl(it.face || '');
    const initials = initialChar(it.name || ('UID ' + it.mid));
    const meta = (it.fans ? ('粉丝 ' + fmtNum(it.fans) + ' · ') : '') + (it.ts ? fmtHistoryTime(it.ts) : ('UID ' + it.mid));
    return '<div class="bui-an-up" data-uh-mid="' + esc(it.mid) + '" role="button" tabindex="0" title="重新解析 ' + esc(it.name || '') + '">'
      + '<span class="bui-an-up-av"><span>' + esc(initials) + '</span>'
      + (face ? '<img src="' + esc(face) + '" loading="lazy" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '') + '</span>'
      + '<div class="bui-an-up-main"><div class="bui-an-up-name">' + esc(it.name || ('UID ' + it.mid)) + '</div>'
      + '<div class="bui-an-up-meta">' + esc(meta) + '</div></div></div>';
  }).join('');

  const ups = featuredData().ups || [];
  const picked = [];
  const seenTag = {};
  ups.forEach(function (u) {
    if (picked.length >= 8 || !u || !u.mid) return;
    const tag = u.tag || '';
    if (!seenTag[tag]) { seenTag[tag] = true; picked.push(u); }
  });
  ups.forEach(function (u) {
    if (picked.length >= 8 && picked.length > 0) return;
    if (picked.indexOf(u) < 0) picked.push(u);
  });
  exGrid.innerHTML = picked.slice(0, 8).map(function (u) {
    const face = picUrl(u.face || '');
    const initials = initialChar(u.name || ('UID ' + u.mid));
    const meta = (u.fans ? ('粉丝 ' + fmtNum(u.fans)) : '') + (u.tag ? ' · ' + u.tag : '');
    return '<div class="bui-an-up" data-an-ex="' + esc(u.mid) + '" role="button" tabindex="0" title="解析 ' + esc(u.name || '') + '">'
      + '<span class="bui-an-up-av"><span>' + esc(initials) + '</span>'
      + (face ? '<img src="' + esc(face) + '" loading="lazy" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '') + '</span>'
      + '<div class="bui-an-up-main"><div class="bui-an-up-name">' + esc(u.name || ('UID ' + u.mid)) + '</div>'
      + '<div class="bui-an-up-meta">' + esc(meta) + '</div></div></div>';
  }).join('');
}
window.renderAnalyzeIdle = renderAnalyzeIdle;

function renderRecent() {
  const box = $('featRecent');
  if (box) { box.style.display = 'none'; box.innerHTML = ''; }
  if (typeof renderAnalyzeIdle === 'function') renderAnalyzeIdle();
  const card = $('upHistoryCard');
  const body = $('upHistoryBody');
  if (!card || !body) return;
  const arr = loadRecent();
  // 位于左侧边栏：有记录或空态都常驻显示紧凑列表
  card.style.display = '';
  if ($('upHistoryCount')) $('upHistoryCount').textContent = arr.length ? String(arr.length) : '';
  const clearBtn = $('upHistoryClearBtn');
  if (clearBtn) clearBtn.style.visibility = arr.length ? 'visible' : 'hidden';
  if (!arr.length) {
    body.innerHTML = '<div class="bui-sb-empty">解析过的 UP 主会显示在这里</div>';
    return;
  }
  body.innerHTML = arr.map(function (it) {
    const face = picUrl(it.face || '');
    const active = state.mid && String(state.mid) === String(it.mid);
    const meta = it.fans ? ('粉丝 ' + fmtNum(it.fans)) : ('UID ' + it.mid);
    return '<div class="bui-uph-card' + (active ? ' active' : '') + '" data-uh-mid="' + esc(it.mid) + '" role="button" tabindex="0" title="解析 ' + esc(it.name) + '">'
      + '<button type="button" class="bui-uph-del" data-uh-del="' + esc(it.mid) + '" title="移除该记录" aria-label="移除该记录">×</button>'
      + '<span class="bui-uph-av"><span>' + esc(initialChar(it.name)) + '</span>'
      + (face ? '<img src="' + esc(face) + '" loading="lazy" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '') + '</span>'
      + '<div class="bui-uph-info"><div class="bui-uph-name">' + esc(it.name) + '</div>'
      + '<div class="bui-uph-meta">' + esc(meta) + '</div></div></div>';
  }).join('');
}

if (typeof window !== 'undefined' && !window.__buiHistoryBound) {
  window.__buiHistoryBound = true;
  document.addEventListener('click', function (e) {
    const del = e.target.closest('[data-uh-del]');
    if (del) {
      e.stopPropagation();
      const mid = del.getAttribute('data-uh-del');
      const rest = loadRecent().filter(function (x) { return String(x.mid) !== String(mid); });
      try { localStorage.setItem(LS_RECENT, JSON.stringify(rest)); } catch (err) {}
      renderRecent();
      return;
    }
    if (e.target.closest('#upHistoryClearBtn')) {
      if (!loadRecent().length) return;
      const doClear = function () { try { localStorage.setItem(LS_RECENT, '[]'); } catch (err) {} renderRecent(); toast('已清空历史解析记录'); };
      if (window.BUI && BUI.confirmDialog) BUI.confirmDialog('清空历史记录', '确定清空本机保存的最近解析 UP 主历史卡片吗？', '清空').then(function (yes) { if (yes) doClear(); });
      else doClear();
      return;
    }
    const c = e.target.closest('[data-uh-mid]');
    if (c) {
      const mid = c.getAttribute('data-uh-mid');
      if (window.BUI && BUI.parseUpMid) BUI.parseUpMid(mid);
      else if (typeof startQuery === 'function') startQuery('https://space.bilibili.com/' + mid);
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    const c = e.target.closest && e.target.closest('[data-uh-mid]');
    if (c && window.BUI && BUI.parseUpMid) BUI.parseUpMid(c.getAttribute('data-uh-mid'));
  });
}

/* ---------- 头部 UP 主卡片 stats（播放数参考安卓端：登录后实时拉取 x/space/upstat，未登录展示投稿数） ---------- */
const LS_FEAT_UPSTAT = 'bili-bench-feat-upstat-v1';
const FEAT_UPSTAT_TTL = 30 * 60 * 1000;
let featUpstatMem = null;
const featUpstatPending = {};
const featUpstatDone = {};

function featUpstatStore() {
  if (!featUpstatMem) {
    try { featUpstatMem = JSON.parse(localStorage.getItem(LS_FEAT_UPSTAT) || '{}') || {}; } catch (e) { featUpstatMem = {}; }
  }
  return featUpstatMem;
}
function saveFeatUpstat() {
  try { localStorage.setItem(LS_FEAT_UPSTAT, JSON.stringify(featUpstatMem || {})); } catch (e) { /* ignore */ }
}
function featUpstatGet(mid) {
  const c = featUpstatStore()[String(mid)];
  if (!c || !(Number(c.view) > 0)) return null;
  if (Date.now() - (c.ts || 0) > FEAT_UPSTAT_TTL) return null;
  return c;
}
function featPlayCell(u) {
  const logged = !!(state.login && state.login.sessdata);
  const mid = String(u.mid);
  if (!logged) {
    // 与安卓端一致：未登录时中间栏展示投稿数
    return '<span class="feat-stat" data-feat-stat="play"><i>投稿</i><b>' + (u.archiveCount ? fmtNum(u.archiveCount) : '—') + '</b></span>';
  }
  const c = featUpstatGet(mid);
  let txt = '···';
  if (c) txt = fmtNum(c.view);
  else if (featUpstatDone[mid] === 'err') txt = '—';
  return '<span class="feat-stat is-play" data-feat-stat="play" data-play-mid="' + esc(mid) + '"><i>总播放</i><b>' + txt + '</b></span>';
}
function paintFeatPlayCells() {
  const grid = $('featGrid'); if (!grid) return;
  grid.querySelectorAll('[data-play-mid]').forEach(function (cell) {
    const mid = cell.getAttribute('data-play-mid');
    const b = cell.querySelector('b'); if (!b) return;
    const c = featUpstatGet(mid);
    if (c) { b.textContent = fmtNum(c.view); cell.classList.remove('is-loading'); }
    else if (featUpstatDone[mid] === 'err') { b.textContent = '—'; cell.classList.remove('is-loading'); }
    else if (featUpstatPending[mid]) { b.textContent = '···'; cell.classList.add('is-loading'); }
  });
}
function ensureFeatUpstat() {
  if (!(state.login && state.login.sessdata)) return;
  const grid = $('featGrid'); if (!grid) return;
  const todo = [];
  grid.querySelectorAll('[data-play-mid]').forEach(function (cell) {
    const mid = cell.getAttribute('data-play-mid');
    if (featUpstatPending[mid]) return;
    if (!featUpstatGet(mid) && featUpstatDone[mid] !== 'err') todo.push(mid);
  });
  if (!todo.length) return;
  let idx = 0;
  function worker() {
    if (idx >= todo.length) return Promise.resolve();
    const mid = todo[idx++];
    featUpstatPending[mid] = true;
    return biliFetch('api', 'x/space/upstat', { mid: mid }, {})
      .then(function (j) {
        const d = j && j.data ? j.data : {};
        const view = d.archive ? Number(d.archive.view) : 0;
        if (view > 0) {
          featUpstatStore()[mid] = { view: view, likes: Number(d.likes) || 0, ts: Date.now() };
          saveFeatUpstat();
          featUpstatDone[mid] = 'ok';
        } else {
          featUpstatDone[mid] = 'err';
        }
        paintFeatPlayCells();
      })
      .catch(function () { featUpstatDone[mid] = 'err'; paintFeatPlayCells(); })
      .then(function () { delete featUpstatPending[mid]; return worker(); });
  }
  // 并发 3 逐批拉取，减小接口压力
  for (let i = 0; i < 3; i++) worker();
}
function refreshFeaturedStats() {
  if (!window.BILI_BENCH_FEATURED) return;
  if ($('featuredCard') && $('featGrid') && $('featTabs')) renderFeatured();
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
  ups.forEach(function (u) { if (u.group && tags.indexOf(u.group) < 0) tags.push(u.group); });
  FEAT_TAG_ORDER.forEach(function (t) {
    if (tags.indexOf(t) < 0 && ups.some(function (u) { return u.tag === t; })) tags.push(t);
  });
  ups.forEach(function (u) { if (u.tag && tags.indexOf(u.tag) < 0) tags.push(u.tag); });
  if (state.featTag !== '全部' && tags.indexOf(state.featTag) < 0) state.featTag = '全部';
  tabsEl.innerHTML = tags.map(function (t) {
    return '<button type="button" class="feat-tab' + (t === state.featTag ? ' active' : '') + '" data-tag="' + esc(t) + '">' + esc(t) + '</button>';
  }).join('');
  tabsEl.querySelectorAll('.feat-tab').forEach(function (b) {
    b.addEventListener('click', function () {
      state.featTag = b.getAttribute('data-tag');
      state.featExpanded = false;
      renderFeatured();
    });
  });
  const isAll = state.featTag === '全部';
  const list = ups.filter(function (u) { return isAll || u.tag === state.featTag || u.group === state.featTag; });
  const folded = isAll && !state.featExpanded && list.length > FEAT_PREVIEW;
  const shown = folded ? list.slice(0, FEAT_PREVIEW) : list;
  $('featCount').textContent = folded ? (shown.length + ' / ' + list.length + ' 位') : (list.length + ' 位');
  const moreBtn = $('featMoreBtn');
  if (moreBtn) {
    moreBtn.style.display = isAll && list.length > FEAT_PREVIEW ? '' : 'none';
    moreBtn.textContent = state.featExpanded ? '收起' : ('展开全部 ' + list.length + ' 位');
  }
  grid.innerHTML = shown.map(function (u) {
    const face = picUrl(u.face || '');
    const initial = esc(initialChar(u.name));
    return '<button type="button" class="feat-item" data-mid="' + esc(u.mid) + '" data-name="' + esc(u.name) + '" data-face="' + esc(face) + '">'
      + '<span class="feat-av"><img src="' + esc(face) + '" referrerpolicy="no-referrer" loading="lazy" alt="' + esc(u.name) + '" onerror="this.style.display=\'none\';var f=this.nextElementSibling;if(f)f.style.display=\'flex\'"><span class="fa-fallback" style="display:none">' + initial + '</span></span>'
      + '<span class="feat-info">'
      + '<span class="feat-name-row"><span class="feat-name">' + esc(u.name) + '</span><span class="feat-tag">' + esc(u.tag) + '</span></span>'
      + '<span class="feat-meta"><span class="feat-stats">'
      + '<span class="feat-stat"><i>粉丝</i><b>' + fmtNum(u.fans) + '</b></span>'
      + featPlayCell(u)
      + '<span class="feat-stat"><i>获赞</i><b>' + (u.likes ? fmtNum(u.likes) : '—') + '</b></span>'
      + '</span></span>'
      + '<span class="feat-reason">' + esc(u.reason) + '</span>'
      + '</span></button>';
  }).join('');
  grid.querySelectorAll('.feat-item').forEach(function (c) {
    c.addEventListener('click', function () {
      pickFeatured(c.getAttribute('data-mid'), c.getAttribute('data-name'), c.getAttribute('data-face'));
    });
  });
  ensureFeatUpstat();
  $('featFoot').textContent = '数据快照：' + (data.snapshot || '—') + ' · 头像/粉丝/获赞/投稿数为离线快照；总播放登录后实时拉取（未登录显示投稿数）';
  renderRecent();
}

function pickFeatured(mid, name, face) {
  if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
  mid = String(mid || '').trim();
  if (!/^\d+$/.test(mid)) return;
  if (window.BUI && BUI.switchTab) BUI.switchTab('analyze', { scrollTop: false });
  var target = 'https://space.bilibili.com/' + mid;
  state.loadingName = name || '';
  state.pendingRaw = target;
  setStatus('', false);
  setFeaturedVisible(false);
  showLoading(face, name || ('UID ' + mid));
  if (!state.login) {
    $('lbText').textContent = '扫码登录后将自动开始解析';
    state.pendingQuery = true;
    openLogin('解析 UP 主需要先登录 B 站：投稿列表与字幕都需要登录态，凭证只保存在本浏览器');
    return;
  }
  startQuery(target);
}

// UP 主解析页静默态：清空当前结果，回到最近解析 / 推荐列表
function showAnalyzeIdle(opts) {
  opts = opts || {};
  window.__buiSubStandalone = false;
  hideLoading();
  setStatus('', false);
  updateUrlMid(null, true);
  $('result').style.display = 'none';
  state.mid = 0;
  state.profile = null;
  state.loadingName = '';
  state.pendingRaw = '';
  if (window.BUI && BUI.switchTab) BUI.switchTab('analyze', { scrollTop: opts.scroll !== false, fromRoute: true });
  if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
  if (typeof renderAnalyzeIdle === 'function') renderAnalyzeIdle();
}
window.showAnalyzeIdle = showAnalyzeIdle;
// 旧调用兼容：回到头部 UP 主列表
function showLanding() {
  window.__buiSubStandalone = false;
  hideLoading();
  setStatus('', false);
  updateUrlMid(null, true);
  $('result').style.display = 'none';
  state.mid = 0;
  state.profile = null;
  state.loadingName = '';
  setFeaturedVisible(true);
  if (window.BUI && BUI.switchTab) BUI.switchTab('work', { scrollTop: true, fromRoute: true });
  if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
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

async function startQuery(rawArg) {
  if (state.sub.running) { toast('正在分析字幕，请稍候…'); return; }
  const raw = String(rawArg != null ? rawArg : '').trim();
  if (!raw) {
    toast('请在顶部搜索框输入 UP 主主页链接、UID 或 BV 号');
    if (window.BUI && BUI.focusTopSearch) BUI.focusTopSearch();
    return;
  }
  const seq = ++activeQuerySeq;
  state.pendingRaw = raw;
  if (window.BUI && BUI.switchTab) BUI.switchTab('analyze', { scrollTop: false });
  if (!state.login) {
    state.pendingQuery = true;
    openLogin('解析 UP 主需要先登录 B 站：投稿列表与字幕都需要登录态，凭证只保存在本浏览器');
    return;
  }
  const btn = $('queryBtn');
  if (btn) btn.disabled = true;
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
    if (seq !== activeQuerySeq) return;
    if (!mid) throw new Error('没识别到 UP 主：请在顶部搜索框粘贴 space.bilibili.com 的主页链接、UP 主 UID，或任意 B 站视频链接');
    if (!state.loadingName) state.loadingName = '';
    await loadUp(mid, { seq });
  } catch (e) {
    if (seq !== activeQuerySeq || (e && e.stale)) return;
    hideLoading();
    state.loadingName = '';
    setStatus((e && e.message) || String(e), false, true);
    if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
  } finally {
    if (btn && seq === activeQuerySeq) btn.disabled = false;
  }
}
window.startQuery = startQuery;

function setExample(mid) {
  startQuery(String(mid));
}

function scrollToTop() { window.scrollTo({ top: 0, behavior: 'smooth' }); }

function bindEvents() {
  document.addEventListener('click', function (e) {
    const refreshBtn = e.target.closest && e.target.closest('#refreshUpBtn');
    if (refreshBtn) { refreshUp(); return; }
    const ex = e.target.closest && e.target.closest('#analyzeExamplesGrid [data-an-ex]');
    if (ex) { pickFeatured(ex.getAttribute('data-an-ex')); return; }
  });
  var featMoreBtn = $('featMoreBtn');
  if (featMoreBtn) featMoreBtn.addEventListener('click', function () { state.featExpanded = !state.featExpanded; renderFeatured(); });
  window.addEventListener('popstate', function () {
    if (state.sub.running) return;
    const mid = getUrlMid();
    if (mid && String(mid) !== String(state.mid || '')) {
      startQuery('https://space.bilibili.com/' + mid);
    } else if (!mid) {
      hideLoading(); setStatus('', false); $('result').style.display = 'none';
      state.mid = 0; state.profile = null;
      if (window.BUI && BUI.syncWbtMode) BUI.syncWbtMode(true);
    }
  });
  $('subStartBtn').addEventListener('click', runSubAnalysis);
  $('copyPackBtn').addEventListener('click', copyPack);
  $('downloadPackBtn').addEventListener('click', downloadPack);
  $('videoSort').addEventListener('change', function (e) { state.videoSort = e.target.value; renderVideos(); });
  $('videoSearch').addEventListener('input', function (e) { state.videoQuery = e.target.value.trim(); renderVideos(); });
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
    if (mid && /^\d+$/.test(mid)) startQuery('https://space.bilibili.com/' + mid);
  });
}

document.addEventListener('DOMContentLoaded', init);