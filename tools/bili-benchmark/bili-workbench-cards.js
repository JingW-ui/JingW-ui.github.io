/* bilibili-up-insight · 工作台视频封面卡片、最近播放与历史解析卡片 */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  function $(id) { return document.getElementById(id); }
  function S() { return (typeof state !== 'undefined' && state) ? state : { videos: [], profile: null, monthStats: null }; }
  function esc(s) { return typeof window.esc === 'function' ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]); }); }
  function fmtNum(n) { return typeof window.fmtNum === 'function' ? window.fmtNum(n || 0) : String(n || 0); }
  function fmtSec(s) { return typeof window.fmtSec === 'function' ? window.fmtSec(s || 0) : Math.round(s || 0) + 's'; }
  function fmtDate(t) { return typeof window.fmtDate === 'function' ? window.fmtDate(t || 0) : ''; }
  function picUrl(u) { if (typeof window.picUrl === 'function') return window.picUrl(u || ''); return u ? (String(u).indexOf('//') === 0 ? 'https:' + u : u) : ''; }

  function relTime(sec) {
    if (!sec) return '';
    var diff = Math.floor(Date.now() / 1000) - Number(sec);
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.max(1, Math.floor(diff / 60)) + ' 分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + ' 小时前';
    if (diff < 7 * 86400) return Math.floor(diff / 86400) + ' 天前';
    return fmtDate(sec);
  }

  function fmtClock(sec) {
    var d = new Date(Number(sec) * 1000);
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  /* ================= 通用视频封面卡片（参照手机端 _RecentVideoCard） ================= */
  BUI.videoCardHtml = function (v, opts) {
    opts = opts || {};
    var bvid = v.bvid || '';
    if (!bvid) return '';
    var title = v.title || bvid;
    var pic = picUrl(v.pic || v.cover || '');
    var play = Number(v.play != null ? v.play : v.view) || 0;
    var dm = Number(v.danmaku != null ? v.danmaku : v.video_review) || 0;
    var len = Number(v.length != null ? v.length : v.duration) || 0;
    var avgPlay = Number(opts.avgPlay) || 0;
    var hitPlay = Number(opts.hitPlay) || (avgPlay * 2);

    var badgeHtml = '';
    if (avgPlay > 0 && play > 0) {
      var ratio = play / avgPlay;
      var mult = (ratio >= 10 ? ratio.toFixed(0) : (ratio >= 1 ? ratio.toFixed(1) : ratio.toFixed(2))) + '×';
      if (hitPlay > 0 && play >= hitPlay) badgeHtml = '<span class="bui-vc-badge hit">爆款 ' + mult + '</span>';
      else badgeHtml = '<span class="bui-vc-badge">' + mult + (ratio >= 1 ? ' 均值' : '') + '</span>';
    } else if (opts.rank) {
      badgeHtml = '<span class="bui-vc-badge rank">Top ' + opts.rank + '</span>';
    }

    var href = 'https://www.bilibili.com/video/' + encodeURIComponent(bvid);
    var prog = opts.progress != null ? Math.max(0, Math.min(100, opts.progress)) : null;
    var owner = opts.owner || v.owner || '';

    return '<div class="bui-vcard">'
      + '<a class="bui-vc-cover" target="_blank" rel="noopener" href="' + href + '" title="' + esc(title) + '（打开 B 站视频）">'
      + '<span class="bui-vc-cover-ph">▶</span>'
      + (pic ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.style.display=\'none\'">' : '')
      + badgeHtml
      + (prog != null ? '<span class="bui-vc-progress-track"><i style="width:' + prog + '%"></i></span>' : '')
      + '<span class="bui-vc-cover-bar">'
      +   '<span class="bui-vc-cstats"><span>' + (play > 0 ? '▶ ' + fmtNum(play) + (dm > 0 ? '' : '') : (prog != null ? '已看 ' + prog + '%' : '')) + '</span>' + (dm > 0 ? '<span>弹 ' + fmtNum(dm) + '</span>' : '') + '</span>'
      +   '<span class="bui-vc-dur">' + (len > 0 ? fmtSec(len) : '') + '</span>'
      + '</span>'
      + '</a>'
      + '<div class="bui-vc-body">'
      + '<a class="bui-vc-title" target="_blank" rel="noopener" href="' + href + '" title="' + esc(title) + '">' + esc(title) + '</a>'
      + (owner ? '<div class="bui-vc-owner" title="' + esc(owner) + '">UP：' + esc(owner) + '</div>' : '')
      + '<div class="bui-vc-date">' + esc(opts.timeText || fmtDate(v.created)) + '</div>'
      + '<div class="bui-vc-acts">'
      +   '<button type="button" class="bui-chip-act primary" data-act="sub" data-bvid="' + esc(bvid) + '" data-title="' + esc(title) + '" data-pic="' + esc(pic) + '" data-dur="' + len + '">字幕</button>'
      +   '<button type="button" class="bui-chip-act" data-act="playmusic" data-bvid="' + esc(bvid) + '" data-title="' + esc(title) + '" data-pic="' + esc(pic) + '" data-dur="' + len + '">播放</button>'
      +   '<button type="button" class="bui-chip-act" data-act="more" data-bvid="' + esc(bvid) + '" data-title="' + esc(title) + '" data-pic="' + esc(pic) + '" data-dur="' + len + '">更多 ▾</button>'
      + '</div></div></div>';
  };

  function monthAvgAndHit() {
    var ms = S().monthStats;
    var pool = (typeof window.videoPool === 'function') ? window.videoPool() : (S().videos || []);
    var avg = ms && ms.avgPlay ? ms.avgPlay : 0;
    var hitPlay = (ms && ms.medianPlay) ? ms.medianPlay * 2 : 0;
    if (!avg && pool.length) {
      avg = Math.round(pool.reduce(function (a, v) { return a + (v.play || 0); }, 0) / pool.length);
    }
    if (!hitPlay && typeof window.median === 'function' && pool.length) {
      hitPlay = window.median(pool.map(function (v) { return v.play || 0; })) * 2;
    }
    return { avgPlay: avg, hitPlay: hitPlay };
  }

  /* ================= 近期投稿：默认封面卡片，可切表格 ================= */
  var VIEW_KEY = 'bui-v-view-mode';
  function getViewMode() {
    try { return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'card'; } catch (e) { return 'card'; }
  }
  function setViewMode(m) {
    try { localStorage.setItem(VIEW_KEY, m); } catch (e) {}
  }
  var cardLimit = 25;

  function ensureViewSeg() {
    var tools = document.querySelector('#videosCard .sec-tools');
    if (tools && !$('buiVideoViewSeg')) {
      var seg = document.createElement('div');
      seg.className = 'bui-vview-seg';
      seg.id = 'buiVideoViewSeg';
      seg.innerHTML = '<button type="button" data-vview="card">封面卡片</button><button type="button" data-vview="table">表格</button>';
      tools.insertBefore(seg, tools.firstChild);
    }
    var cur = getViewMode();
    document.querySelectorAll('#buiVideoViewSeg [data-vview]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-vview') === cur);
    });
  }

  if (typeof window.renderVideos === 'function') {
    var origRenderVideos = window.renderVideos;
    window.renderVideos = function () {
      ensureViewSeg();
      var mode = getViewMode();
      origRenderVideos();
      if (mode !== 'card') return;
      var wrap = $('videoTableWrap');
      if (!wrap || typeof window.sortedVideos !== 'function') return;
      var vs = window.sortedVideos();
      if (!vs.length) return; // 空态已由 origRenderVideos 输出

      var st = monthAvgAndHit();
      var shown = vs.slice(0, cardLimit);
      var html = '<div class="bui-vcard-grid vcard-grid-main">' + shown.map(function (v) {
        return BUI.videoCardHtml(v, { avgPlay: st.avgPlay, hitPlay: st.hitPlay });
      }).join('') + '</div>';

      if (vs.length > shown.length) {
        html += '<div class="bui-vc-more-row"><button type="button" class="btn ghost sm" id="buiVcardMore">展开更多（还有 ' + (vs.length - shown.length) + ' 条）</button></div>';
      } else if (cardLimit > 25) {
        html += '<div class="bui-vc-more-row"><button type="button" class="btn ghost sm" id="buiVcardCollapse">收起列表</button></div>';
      }
      wrap.innerHTML = html;
      var more = $('buiVcardMore');
      if (more) more.addEventListener('click', function () { cardLimit += 25; window.renderVideos(); });
      var col = $('buiVcardCollapse');
      if (col) col.addEventListener('click', function () { cardLimit = 25; window.renderVideos(); });
    };
  }

  document.addEventListener('click', function (e) {
    var vb = e.target.closest('#buiVideoViewSeg [data-vview]');
    if (vb) {
      e.preventDefault();
      setViewMode(vb.getAttribute('data-vview'));
      cardLimit = 25;
      window.renderVideos();
      return;
    }
    // 切换时间范围筛选时重置卡片展开数量（benchmark 的按钮监听先执行，这里 bubble 后刷新）
    if (e.target.closest('#videoFilters .vfilter')) {
      cardLimit = 25;
      setTimeout(function () { if (getViewMode() === 'card') window.renderVideos(); }, 0);
    }
  });
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'videoSearch') {
      cardLimit = 25;
      setTimeout(function () { if (getViewMode() === 'card') window.renderVideos(); }, 0);
    }
  });
  var sortSel = $('videoSort');
  if (sortSel) sortSel.addEventListener('change', function () { cardLimit = 25; });

  /* ================= 画像 Top 5 / 低播放改为封面卡片 ================= */
  if (typeof window.renderMonthCard === 'function') {
    var origRenderMonthCard = window.renderMonthCard;
    window.renderMonthCard = function () {
      origRenderMonthCard();
      var box = $('monthBody');
      var target = box && box.querySelector('.month-top-grid');
      if (!target || !S().monthStats) return;
      var ms = S().monthStats;
      var opts = { avgPlay: ms.avgPlay || 0, hitPlay: (ms.medianPlay || 0) * 2 };
      var html = '<div class="month-top-cards-wrap">'
        + '<div class="month-block"><div class="month-block-title">近 30 天播放 Top 5 <span class="hint">封面卡片 · 左上角为相对均值倍数</span></div>'
        + '<div class="bui-vcard-grid vcard-grid-top">' + ms.topVideos.map(function (v, i) {
          var o = Object.assign({ rank: i + 1 }, opts);
          return BUI.videoCardHtml(v, o);
        }).join('') + '</div></div>'
        + (ms.lowVideos && ms.lowVideos.length
          ? ('<div class="month-block"><div class="month-block-title">近 30 天播放较低的 ' + ms.lowVideos.length + ' 条 <span class="hint">反向排查选题与标题</span></div>'
            + '<div class="bui-vcard-grid vcard-grid-low">' + ms.lowVideos.map(function (v) {
              return BUI.videoCardHtml(v, opts);
            }).join('') + '</div></div>')
          : '<div class="month-block"><div class="month-block-title">近 30 天低播放参考</div><div class="empty-note">近 30 天投稿不超过 3 条，暂不做低播放对比。</div></div>')
        + '</div>';
      target.outerHTML = html;
    };
  }

  /* ================= 最近播放 ================= */
  var rpState = { list: [], source: '', loadedAt: 0, loading: false, lastLoginFlag: null };

  function musicRecentItems() {
    var ml = BUI.musicLib;
    if (!ml || !ml.tracks) return [];
    return (ml.recent || []).map(function (b) { return ml.tracks[b]; }).filter(Boolean).slice(0, 10).map(function (t) {
      return {
        bvid: t.bvid, title: t.title, pic: t.cover || t.pic || '', length: Math.round((t.durationMs || 0) / 1000),
        owner: t.owner || '', play: 0, danmaku: 0, created: Math.floor((t.addedAt || 0) / 1000),
        timeText: '本机音频库播放记录',
      };
    });
  }

  async function fetchBiliHistory() {
    var st = S();
    if (!st.login || !st.login.sessdata) return null;
    var base = (typeof window.WORKER_BASE !== 'undefined') ? window.WORKER_BASE : 'https://bili-subtitle-ovpdktbmmq.cn-hangzhou.fcapp.run';
    var cookie = (typeof window.cookieHeader === 'function') ? window.cookieHeader() : '';
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 12000);
    try {
      var r = await fetch(base + '/bili/api/x/web-interface/history/cursor?ps=12', {
        headers: cookie ? { 'x-bili-cookie': cookie } : {},
        signal: ctrl.signal,
      });
      if (!r.ok) return null;
      var j = await r.json();
      if (j.code !== 0 || !j.data || !Array.isArray(j.data.list)) return null;
      var list = j.data.list.filter(function (x) { return x && x.bvid && x.title; }).slice(0, 10).map(function (x) {
        var dur = Number(x.duration) || 0, pr = Number(x.progress) || 0;
        var pct = dur > 0 && pr > 0 ? Math.min(100, Math.round(pr / dur * 100)) : 0;
        return {
          bvid: x.bvid, title: x.title, pic: x.cover || '', length: dur, owner: x.author_name || '',
          play: Number(x.view) || 0, danmaku: 0, created: Number(x.view_at) || 0,
          progress: pct, progressSec: pr,
          timeText: relTime(x.view_at) + ' 看过' + (dur > 0 && pr > 0 ? ' · 进度 ' + pct + '%' : ''),
        };
      });
      return list;
    } catch (e) {
      return null;
    } finally { clearTimeout(timer); }
  }

  async function loadRecentPlays(force) {
    var isLogin = !!(S().login && S().login.sessdata);
    if (rpState.loading) return;
    if (!force && rpState.loadedAt && (Date.now() - rpState.loadedAt < 120000) && rpState.lastLoginFlag === isLogin) {
      renderRecentPlays();
      return;
    }
    rpState.loading = true;
    rpState.lastLoginFlag = isLogin;
    renderRecentPlays();
    var hist = isLogin ? await fetchBiliHistory() : null;
    if (hist && hist.length) {
      rpState.list = hist;
      rpState.source = 'bili';
    } else {
      rpState.list = musicRecentItems();
      rpState.source = isLogin ? (rpState.list.length ? 'music-after-bili' : 'music-empty-login') : 'music';
    }
    rpState.loadedAt = Date.now();
    rpState.loading = false;
    renderRecentPlays();
  }

  function renderRecentPlays() {
    var body = $('recentPlayBody');
    if (!body) return;
    var cnt = $('recentPlayCount');
    var srcEl = $('recentPlaySource');
    if (rpState.loading && !rpState.list.length) {
      body.innerHTML = '<div class="empty-note" style="padding:16px 0">正在读取最近播放记录…</div>';
      if (cnt) cnt.textContent = '';
      return;
    }
    var list = rpState.source === 'bili' ? rpState.list : musicRecentItems().length && rpState.source.indexOf('music') === 0 ? (rpState.list.length ? rpState.list : musicRecentItems()) : rpState.list;
    if (srcEl) {
      if (rpState.source === 'bili') srcEl.textContent = '同步当前登录 B 站账号的观看历史与播放进度';
      else if (list.length) srcEl.textContent = '本机音乐库最近播放 · 登录 B 站后可同步账号完整观看历史';
      else srcEl.textContent = '暂无最近播放记录，可在下方卡片点「播放」听歌或看字幕';
    }
    var loginLink = (rpState.source !== 'bili')
      ? '<button type="button" class="bui-link-btn" data-rp-login="1">登录 B 站同步观看历史 →</button>' : '';
    if (cnt) cnt.textContent = list.length ? list.length + ' 条' : '';

    if (!list.length) {
      body.innerHTML = '<div class="bui-rp-empty">'
        + '<div class="bui-rp-empty-txt">还没有最近播放记录</div>'
        + '<div class="bui-rp-empty-sub">' + (S().login && S().login.sessdata ? 'B 站观看历史暂无记录，或稍后用下方按钮重试。' : '登录 B 站同步账号观看历史，或在下方视频卡片点「播放」记录播放历史。') + '</div>'
        + '<div class="bui-act-row" style="justify-content:center;margin-top:10px">' + loginLink + '<button type="button" class="bui-chip-act" data-rp-refresh="1">刷新</button></div></div>';
      return;
    }
    body.innerHTML = '<div class="bui-vcard-grid rp-grid">' + list.map(function (v) {
      return BUI.videoCardHtml(v, { owner: v.owner, timeText: v.timeText, progress: v.progress });
    }).join('') + '</div>' + (loginLink ? '<div class="bui-rp-login-row">' + loginLink + '</div>' : '');
  }

  /* ================= 侧栏登录文本同步 & 对外刷新入口 ================= */
  function syncSidebarLoginText() {
    var el = $('buiSbLoginName'), sub = $('buiSbLoginSub');
    if (!el) return;
    var st = S();
    if (st.login && st.login.sessdata) {
      el.textContent = st.login.uname || 'B 站用户';
      if (sub) sub.textContent = '已登录 · 点击查看账号';
    } else {
      el.textContent = '扫码登录';
      if (sub) sub.textContent = '同步字幕与观看历史';
    }
  }

  BUI.refreshWorkbenchExtras = function () {
    if (typeof window.renderRecent === 'function') window.renderRecent();
    renderRecentPlays();
  };

  document.addEventListener('click', function (e) {
    var rl = e.target.closest('[data-rp-login]');
    if (rl) { if (typeof window.openLogin === 'function') window.openLogin(); return; }
    if (e.target.closest('[data-rp-refresh]')) { loadRecentPlays(true); return; }
    if (e.target.closest('#recentPlayRefreshBtn')) { loadRecentPlays(true); return; }
  });

  function initExtras() {
    var lb = $('loginBadge');
    if (lb && window.MutationObserver) {
      var mo = new MutationObserver(function () { syncSidebarLoginText(); });
      mo.observe(lb, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    syncSidebarLoginText();
    // 登录状态轮询比对（只在布尔值变化时重拉最近播放）
    setInterval(function () {
      var f = !!(S().login && S().login.sessdata);
      if (rpState.lastLoginFlag !== null && rpState.lastLoginFlag !== f) loadRecentPlays(true);
      syncSidebarLoginText();
    }, 4000);
    loadRecentPlays(false);
    if (typeof window.renderRecent === 'function') window.renderRecent();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initExtras);
  else initExtras();
})();
