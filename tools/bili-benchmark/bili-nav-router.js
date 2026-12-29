/* bilibili-up-insight · 顶栏主导航辅助路由：URL hash 前进后退/刷新直达 + 顶栏唯一搜索入口 */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  function extractBv(s) {
    return BUI.extractBv ? BUI.extractBv(s) : '';
  }
  function looksLikeVideo(q) {
    return /BV[0-9A-Za-z]{10}|(?:^|[^0-9A-Za-z])av\d+|b23\.tv\/|bilibili\.com\/video/i.test(String(q || ''));
  }

  function routeFromHash() {
    var raw = (location.hash || '').replace(/^#/, '');
    var seg = raw.split('/');
    var head = decodeURIComponent(seg[0] || '');
    var bvid = seg[1] ? decodeURIComponent(seg[1]) : '';
    if (head === 'subtitle') {
      if (bvid) BUI.openSubtitle(bvid, { _fromRoute: true, scrollTop: true });
      else BUI.renderSubtitleLanding({ fromRoute: true });
      return;
    }
    if (head === 'danmaku') {
      if (bvid) BUI.openDanmaku(bvid, { _fromRoute: true });
      else BUI.renderDanmakuLanding({ fromRoute: true });
      return;
    }
    if (head === 'analyze') {
      if (bvid && /^\d+$/.test(bvid)) {
        if (typeof window.startQuery === 'function') window.startQuery('https://space.bilibili.com/' + bvid);
      } else {
        BUI.switchTab('analyze', { fromRoute: true, scrollTop: true, instant: true });
      }
      return;
    }
    if (head === 'work' || head === 'discover' || head === 'fav' || head === 'music' || head === 'packs') {
      BUI.switchTab(head, { fromRoute: true, scrollTop: true, instant: true });
      return;
    }
    // 空 hash（例如从字幕/弹幕独立页后退到初始首页）：回到头部 UP 主
    if (!head && BUI.getCurTab && BUI.getCurTab() !== 'work') {
      BUI.switchTab('work', { fromRoute: true, scrollTop: true });
    }
  }

  /* ================= 顶栏唯一搜索入口 ================= */
  function searchBox() { return document.querySelector('.bui-top-search'); }
  function searchInput() { return document.getElementById('buiTopSearch'); }
  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtFans(n) {
    n = Number(n) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(1).replace(/\.0$/, '') + '亿粉';
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + '万粉';
    return n + '粉';
  }

  /* --- 顶栏搜索：本地头部/历史 UP 即时匹配 + B 站全量用户搜索 --- */
  var topSugItems = [];
  var topSugIdx = -1;
  var liveSeq = 0;
  var liveTimer = null;
  var liveCache = {};
  var liveLoading = false;
  var liveActiveQuery = '';
  var liveError = '';

  function featuredUps() {
    var f = window.BILI_BENCH_FEATURED;
    return (f && Array.isArray(f.ups)) ? f.ups : [];
  }
  function fixFace(u) {
    if (!u) return '';
    return String(u).indexOf('//') === 0 ? 'https:' + u : String(u);
  }
  function normalizeUp(u) {
    return {
      mid: String(u && u.mid != null ? u.mid : ''),
      name: (u && (u.name || u.uname)) || ('UID ' + (u && u.mid)),
      face: fixFace(u && (u.face || u.upic)),
      tag: (u && u.tag) || '',
      fans: Number(u && u.fans) || 0,
      sign: (u && u.sign) || ''
    };
  }
  function recentUps() {
    try {
      var arr = JSON.parse(localStorage.getItem('bili-bench-recent-v1') || '[]');
      return Array.isArray(arr) ? arr.filter(function (x) { return x && x.mid; }).map(normalizeUp) : [];
    } catch (e) { return []; }
  }
  function localPool() {
    var seen = {};
    var out = [];
    featuredUps().map(normalizeUp).concat(recentUps()).forEach(function (u) {
      if (!u.mid || seen[u.mid]) return;
      seen[u.mid] = 1;
      out.push(u);
    });
    return out;
  }
  function scoreUp(up, q) {
    var ql = q.toLowerCase();
    var name = String(up.name || '').toLowerCase();
    var mid = String(up.mid || '');
    if (mid === ql) return 130;
    if (name === ql) return 120;
    var ni = name.indexOf(ql);
    if (ni === 0) return 100;
    if (ni > 0) return 88 - Math.min(ni, 20);
    var mi = mid.indexOf(ql);
    if (mi >= 0) return 80 - Math.min(mi, 20);
    // 子序列模糊匹配（如「影飓」匹配「影视飓风」）
    if (ql.length >= 2) {
      var k = 0;
      for (var i = 0; i < name.length && k < ql.length; i++) {
        if (name.charAt(i) === ql.charAt(k)) k++;
      }
      if (k === ql.length) return 55;
    }
    return 0;
  }
  function matchUps(q) {
    q = String(q || '').trim();
    if (!q || looksLikeVideo(q) || /https?:\/\//i.test(q)) return [];
    var got = [];
    localPool().forEach(function (u) {
      var sc = scoreUp(u, q);
      if (sc > 0) got.push({ up: u, sc: sc });
    });
    got.sort(function (a, b) {
      return b.sc - a.sc || (Number(b.up.fans) || 0) - (Number(a.up.fans) || 0);
    });
    return got.slice(0, 8).map(function (x) { return x.up; });
  }
  function mergeUps(local, live) {
    var seen = {};
    var out = [];
    (local || []).concat(live || []).forEach(function (u) {
      if (!u || !u.mid || seen[u.mid]) return;
      seen[u.mid] = 1;
      out.push(u);
    });
    return out.slice(0, 10);
  }
  function liveCacheGet(q) {
    var c = liveCache[q];
    if (c && Date.now() - c.ts < 10 * 60 * 1000) return c.items;
    return null;
  }
  async function fetchLiveUps(q) {
    var wb = (typeof WORKER_BASE !== 'undefined' && WORKER_BASE) ? WORKER_BASE : 'https://bili-edge.jingweb.me';
    var url = wb + '/bili/api/x/web-interface/search/type?search_type=bili_user&keyword='
      + encodeURIComponent(q) + '&page=1&page_size=10';
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 8000);
    try {
      var res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var j = await res.json();
      if (!j || j.code !== 0) {
        if (j && (j.code === -412 || j.code === -352)) throw new Error('B站搜索限流');
        return [];
      }
      var arr = (j.data && Array.isArray(j.data.result)) ? j.data.result : [];
      return arr.map(function (x) {
        var tag = '';
        if (x.official_verify && x.official_verify.desc) tag = String(x.official_verify.desc).split(/[、,，]/)[0];
        else if (x.level) tag = 'Lv' + x.level;
        return normalizeUp({ mid: x.mid, name: x.uname, face: x.upic, fans: x.fans, tag: tag, sign: x.usign || '' });
      });
    } finally { clearTimeout(timer); }
  }
  function sugBox() { return document.getElementById('buiTopSug'); }
  function stopLive() {
    liveSeq++;
    if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
    liveLoading = false;
  }
  function hideSuggest() {
    stopLive();
    liveActiveQuery = '';
    liveError = '';
    var box = sugBox();
    if (box) { box.hidden = true; box.innerHTML = ''; }
    topSugItems = [];
    topSugIdx = -1;
    var inp = searchInput();
    if (inp) inp.setAttribute('aria-expanded', 'false');
  }
  function paintSuggest() {
    var box = sugBox();
    var inp = searchInput();
    if (!box) return;
    var html = '';
    topSugItems.forEach(function (u, i) {
      html += '<button type="button" class="bui-top-sug-item" role="option" data-sug-i="' + i + '" aria-selected="false" title="' + escHtml(u.sign || u.name || '') + '">'
        + (u.face ? '<img class="bui-top-sug-av" src="' + escHtml(u.face) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="bui-top-sug-av"></span>')
        + '<span class="bui-top-sug-txt"><span class="bui-top-sug-name">' + escHtml(u.name || ('UID ' + u.mid)) + '</span>'
        + '<span class="bui-top-sug-meta">UID ' + escHtml(u.mid) + (u.tag ? ' · ' + escHtml(u.tag) : '') + (u.fans ? ' · ' + fmtFans(u.fans) : '') + '</span></span>'
        + '</button>';
    });
    if (liveLoading) html += '<div class="bui-top-sug-tip">正在搜索全站 UP 主…</div>';
    else if (!topSugItems.length && liveError) html += '<div class="bui-top-sug-tip">' + escHtml(liveError) + '</div>';
    else if (!topSugItems.length && liveActiveQuery && !/^\d+$/.test(liveActiveQuery)) {
      html += '<div class="bui-top-sug-tip">未匹配到 UP 主，可直接输入完整 UID 或主页链接</div>';
    }
    if (!html) {
      box.hidden = true; box.innerHTML = '';
      topSugIdx = -1;
      if (inp) inp.setAttribute('aria-expanded', 'false');
      return;
    }
    box.innerHTML = html;
    box.hidden = false;
    if (inp) inp.setAttribute('aria-expanded', 'true');
  }
  function runLiveFetch(q, seq) {
    fetchLiveUps(q).then(function (items) {
      liveCache[q] = { ts: Date.now(), items: items };
      if (seq !== liveSeq) return;
      var inp = searchInput();
      if (!inp || inp.value.trim() !== q) return;
      liveLoading = false;
      liveError = '';
      topSugItems = mergeUps(matchUps(q), items);
      topSugIdx = -1;
      paintSuggest();
    }).catch(function (e) {
      if (seq !== liveSeq) return;
      var inp = searchInput();
      if (!inp || inp.value.trim() !== q) return;
      liveLoading = false;
      if (!topSugItems.length) {
        liveError = (e && /限流/.test(e.message || ''))
          ? 'B站搜索限流，请稍后再试或直接输入完整 UID'
          : '全站搜索暂不可用，可直接输入完整 UID 或主页链接';
      }
      paintSuggest();
    });
  }
  function renderSuggest(q) {
    q = String(q || '').trim();
    var box = sugBox();
    var inp = searchInput();
    if (!box) return;
    stopLive();
    liveError = '';
    liveActiveQuery = q;
    if (!q || looksLikeVideo(q) || /https?:\/\//i.test(q)) { hideSuggest(); return; }
    var local = matchUps(q);
    // 纯数字：B站搜索不按 UID 片段匹配，只走本地头部/历史库模糊匹配，完整 UID 回车直达
    if (/^\d+$/.test(q)) {
      topSugItems = local.slice(0, 8);
      topSugIdx = -1;
      liveLoading = false;
      paintSuggest();
      return;
    }
    var cached = liveCacheGet(q);
    if (cached) {
      topSugItems = mergeUps(local, cached);
      topSugIdx = -1;
      liveLoading = false;
      paintSuggest();
      return;
    }
    topSugItems = local.slice(0, 8);
    topSugIdx = -1;
    liveLoading = true;
    paintSuggest();
    var seq = liveSeq;
    liveTimer = setTimeout(function () {
      liveTimer = null;
      runLiveFetch(q, seq);
    }, 240);
  }
  function setSugActive(i) {
    if (!topSugItems.length) return;
    var box = sugBox();
    if (!box) return;
    if (i < 0) i = topSugItems.length - 1;
    if (i >= topSugItems.length) i = 0;
    topSugIdx = i;
    var nodes = box.querySelectorAll('.bui-top-sug-item');
    for (var k = 0; k < nodes.length; k++) {
      var on = k === i;
      nodes[k].classList.toggle('on', on);
      nodes[k].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && nodes[k].scrollIntoView) {
        try { nodes[k].scrollIntoView({ block: 'nearest' }); } catch (e) { /* 忽略 */ }
      }
    }
  }
  function chooseSuggestion(i) {
    if (i < 0 || i >= topSugItems.length) i = 0;
    var up = topSugItems[i];
    if (!up) return false;
    var inp = searchInput();
    if (inp) inp.value = '';
    hideSuggest();
    closeSearchOverlay(true);
    if (typeof window.startQuery === 'function') window.startQuery(String(up.mid));
    return true;
  }

  function openSearchOverlay() {
    var box = searchBox();
    var inp = searchInput();
    if (!inp) return;
    if (box) box.classList.add('search-open');
    try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); }
  }
  function closeSearchOverlay(blur) {
    var box = searchBox();
    var inp = searchInput();
    if (box) box.classList.remove('search-open');
    if (blur && inp && document.activeElement === inp) {
      try { inp.blur(); } catch (e) { /* 忽略 */ }
    }
  }
  window.focusTopSearch = openSearchOverlay;
  BUI.focusTopSearch = openSearchOverlay;
  window.closeTopSearch = function () { closeSearchOverlay(true); };

  // 切到工具页且处于静默态时，桌面端自动聚焦顶栏搜索框；移动端避免弹键盘，由用户点搜索框展开
  BUI.maybeFocusTopSearch = function (tab) {
    if (tab !== 'analyze' && tab !== 'subtitle' && tab !== 'danmaku') return;
    if (window.matchMedia && window.matchMedia('(max-width: 768px)').matches) return;
    var vis = false;
    if (tab === 'analyze') {
      var el = document.getElementById('analyzeLanding');
      vis = !!(el && el.offsetParent !== null);
    } else {
      var landing = document.querySelector((tab === 'subtitle' ? '#page-subtitle' : '#page-danmaku') + ' .btp-landing');
      vis = !!(landing && landing.offsetParent !== null);
    }
    if (vis) openSearchOverlay();
  };

  // 顶栏粉色主按钮「解析 UP」：进入「UP 主解析」页签静默态并聚焦顶栏搜索
  window.focusUpSearch = function () {
    if (typeof window.showAnalyzeIdle === 'function') window.showAnalyzeIdle({ scroll: true });
    else if (BUI.switchTab) BUI.switchTab('analyze', { scrollTop: true });
    setTimeout(function () { openSearchOverlay(); }, 100);
  };

  window.addEventListener('popstate', routeFromHash);
  window.addEventListener('hashchange', routeFromHash);

  // 顶栏搜索框：按当前页签切换解析目标；UP 主昵称走全站搜索，完整 UID / 链接直接解析
  async function runTopSearch() {
    var inp = searchInput();
    var q = inp ? inp.value.trim() : '';
    if (!q) {
      if (typeof toast === 'function') toast('在顶部搜索框输入 UP 主昵称 / UID、BV 号或链接');
      openSearchOverlay();
      return;
    }
    var tab = BUI.getCurTab ? BUI.getCurTab() : '';
    var looksVideo = looksLikeVideo(q);
    var parsedVideo = null;
    if (tab === 'subtitle' || tab === 'danmaku' || looksVideo) {
      try { parsedVideo = await BUI.parseVideoInput(q); } catch (e) { parsedVideo = null; }
    }
    var bv = parsedVideo && parsedVideo.bvid ? parsedVideo.bvid : '';
    var page = parsedVideo && parsedVideo.page ? parsedVideo.page : 0;
    if (tab !== 'subtitle' && tab !== 'danmaku' && !bv && !looksVideo && !/https?:\/\//i.test(q)) {
      // 候选已加载（本地命中或全站结果已回来）：直接选中当前项
      if (topSugItems.length && (topSugIdx >= 0 || liveActiveQuery === q)) {
        chooseSuggestion(topSugIdx >= 0 ? topSugIdx : 0);
        return;
      }
      var local = matchUps(q);
      if (local.length) {
        topSugItems = local;
        chooseSuggestion(0);
        return;
      }
      // 非数字昵称：回车时若全站结果尚未回来，立即搜一次再取第一条
      if (!/^\d+$/.test(q)) {
        try {
          stopLive();
          var items = liveCacheGet(q) || await fetchLiveUps(q);
          liveCache[q] = { ts: Date.now(), items: items };
          var merged = mergeUps([], items);
          if (merged.length) {
            topSugItems = merged;
            chooseSuggestion(0);
            return;
          }
          if (typeof toast === 'function') toast('未搜索到相关 UP 主，请换个关键词或输入完整 UID');
          return;
        } catch (e2) {
          if (typeof toast === 'function') toast('B站搜索失败，请稍后再试或输入完整 UID');
          return;
        }
      }
    }
    if (tab === 'subtitle') {
      if (!bv) { if (typeof toast === 'function') toast('未识别到 BV/av 号，请粘贴 BV/av 号或 B 站视频链接'); return; }
      BUI.openSubtitle(bv, { page: page });
    } else if (tab === 'danmaku') {
      if (!bv) { if (typeof toast === 'function') toast('未识别到 BV/av 号，请粘贴 BV/av 号或 B 站视频链接'); return; }
      BUI.openDanmaku(bv, { force: true, page: page });
    } else if (tab === 'analyze') {
      if (typeof window.startQuery === 'function') window.startQuery(bv || q);
    } else if (bv) {
      BUI.openSubtitle(bv, { page: page });
    } else {
      var target = /^\d{1,16}$/.test(q) ? ('https://space.bilibili.com/' + q) : q;
      if (typeof window.startQuery === 'function') window.startQuery(target);
    }
    hideSuggest();
    if (inp) inp.value = '';
    closeSearchOverlay(true);
  }

  function bindTopSearch() {
    var inp = searchInput();
    var box = searchBox();
    if (!inp) return;
    if (box && !document.getElementById('buiTopSug')) {
      var sb = document.createElement('div');
      sb.id = 'buiTopSug';
      sb.className = 'bui-top-sug';
      sb.setAttribute('role', 'listbox');
      sb.hidden = true;
      box.appendChild(sb);
    }
    inp.setAttribute('role', 'combobox');
    inp.setAttribute('aria-autocomplete', 'list');
    inp.setAttribute('aria-expanded', 'false');
    inp.setAttribute('aria-controls', 'buiTopSug');
    inp.addEventListener('input', function () {
      var q = inp.value.trim();
      if (q && !looksLikeVideo(q) && !/https?:\/\//i.test(q)) renderSuggest(q);
      else hideSuggest();
    });
    inp.addEventListener('focus', function () {
      if (box) box.classList.add('search-open');
      var q = inp.value.trim();
      if (q && !looksLikeVideo(q) && !/https?:\/\//i.test(q)) renderSuggest(q);
    });
    inp.addEventListener('blur', function () {
      setTimeout(function () {
        if (box && !box.contains(document.activeElement)) {
          box.classList.remove('search-open');
          hideSuggest();
        }
      }, 160);
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (topSugItems.length) {
          e.preventDefault();
          setSugActive(topSugIdx + (e.key === 'ArrowDown' ? 1 : -1));
          return;
        }
        var q0 = inp.value.trim();
        if (q0 && !looksLikeVideo(q0) && !/https?:\/\//i.test(q0)) {
          renderSuggest(q0);
          if (topSugItems.length) { e.preventDefault(); setSugActive(e.key === 'ArrowDown' ? 0 : topSugItems.length - 1); }
        }
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); runTopSearch(); }
      else if (e.key === 'Escape') { inp.value = ''; hideSuggest(); closeSearchOverlay(true); }
    });
    var btn = document.getElementById('buiTopSearchBtn');
    if (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) { e.preventDefault(); runTopSearch(); });
    }
    if (box) {
      box.addEventListener('mousedown', function (e) {
        if (e.target && e.target.closest && e.target.closest('.bui-top-sug-item')) e.preventDefault();
      });
      box.addEventListener('click', function (e) {
        if (!e.target || !e.target.closest) return;
        var sugEl = e.target.closest('.bui-top-sug-item');
        if (sugEl) {
          e.preventDefault();
          chooseSuggestion(Number(sugEl.getAttribute('data-sug-i')));
          return;
        }
        if (e.target === inp || e.target.closest('button')) return;
        openSearchOverlay();
      });
    }
  }

  document.addEventListener('click', function (e) {
    if (!e.target || !e.target.closest) return;
    var trigger = e.target.closest('[data-top-search-focus]');
    if (trigger) {
      e.preventDefault();
      openSearchOverlay();
      return;
    }
    var box = searchBox();
    if (box && box.classList.contains('search-open') && !box.contains(e.target)) {
      closeSearchOverlay(document.activeElement === searchInput());
    }
  });

  function initRoute() {
    bindTopSearch();
    if (BUI.updateTopSearch) BUI.updateTopSearch(BUI.getCurTab ? BUI.getCurTab() : 'work');
    setTimeout(routeFromHash, 60);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initRoute);
  else initRoute();
})();