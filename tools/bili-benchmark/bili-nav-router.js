/* bilibili-up-insight · 顶栏主导航辅助路由：URL hash 前进后退/刷新直达 + 顶栏唯一搜索入口 */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  function extractBv(s) {
    var m = String(s || '').trim().match(/BV[0-9A-Za-z]{10}/);
    return m ? m[0] : '';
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

  /* --- 顶栏搜索：头部 UP 主库（昵称 / UID 模糊匹配） --- */
  var topSugItems = [];
  var topSugIdx = -1;

  function featuredUps() {
    var f = window.BILI_BENCH_FEATURED;
    return (f && Array.isArray(f.ups)) ? f.ups : [];
  }
  function scoreUp(up, q) {
    var ql = q.toLowerCase();
    var name = String(up.name || '').toLowerCase();
    var mid = String(up.mid || '');
    if (name === ql) return 120;
    if (mid === ql) return 115;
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
    if (!q || extractBv(q) || /https?:\/\//i.test(q)) return [];
    // 纯数字整 UID 优先直达解析，不走候选
    if (/^\d{5,16}$/.test(q)) {
      return featuredUps().filter(function (u) { return String(u.mid) === q; });
    }
    var got = [];
    featuredUps().forEach(function (u) {
      var sc = scoreUp(u, q);
      if (sc > 0) got.push({ up: u, sc: sc });
    });
    got.sort(function (a, b) {
      return b.sc - a.sc || (Number(b.up.fans) || 0) - (Number(a.up.fans) || 0);
    });
    return got.slice(0, 8).map(function (x) { return x.up; });
  }
  function sugBox() { return document.getElementById('buiTopSug'); }
  function hideSuggest() {
    var box = sugBox();
    if (box) { box.hidden = true; box.innerHTML = ''; }
    topSugItems = [];
    topSugIdx = -1;
    var inp = searchInput();
    if (inp) inp.setAttribute('aria-expanded', 'false');
  }
  function renderSuggest(q) {
    var box = sugBox();
    var inp = searchInput();
    if (!box) return;
    topSugItems = matchUps(q);
    topSugIdx = -1;
    if (!topSugItems.length) { hideSuggest(); return; }
    var html = '';
    topSugItems.forEach(function (u, i) {
      html += '<button type="button" class="bui-top-sug-item" role="option" data-sug-i="' + i + '" aria-selected="false">'
        + (u.face ? '<img class="bui-top-sug-av" src="' + escHtml(u.face) + '" alt="" loading="lazy">' : '<span class="bui-top-sug-av"></span>')
        + '<span class="bui-top-sug-txt"><span class="bui-top-sug-name">' + escHtml(u.name || ('UID ' + u.mid)) + '</span>'
        + '<span class="bui-top-sug-meta">UID ' + escHtml(u.mid) + (u.tag ? ' · ' + escHtml(u.tag) : '') + (u.fans ? ' · ' + fmtFans(u.fans) : '') + '</span></span>'
        + '</button>';
    });
    box.innerHTML = html;
    box.hidden = false;
    if (inp) inp.setAttribute('aria-expanded', 'true');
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

  // 顶栏搜索框：按当前页签切换解析目标；UP 主昵称 / UID 片段先走模糊匹配候选
  function runTopSearch() {
    var inp = searchInput();
    var q = inp ? inp.value.trim() : '';
    if (!q) {
      if (typeof toast === 'function') toast('在顶部搜索框输入 UP 主昵称 / UID、BV 号或链接');
      openSearchOverlay();
      return;
    }
    var tab = BUI.getCurTab ? BUI.getCurTab() : '';
    var bv = extractBv(q);
    if (!bv && !/https?:\/\//i.test(q) && tab !== 'subtitle' && tab !== 'danmaku') {
      var sugs = matchUps(q);
      if (sugs.length) {
        topSugItems = sugs;
        chooseSuggestion(topSugIdx >= 0 && topSugIdx < sugs.length ? topSugIdx : 0);
        return;
      }
    }
    if (tab === 'subtitle') {
      if (!bv) { if (typeof toast === 'function') toast('未识别到 BV 号，请粘贴 BV 号或完整视频链接'); return; }
      BUI.openSubtitle(bv);
    } else if (tab === 'danmaku') {
      if (!bv) { if (typeof toast === 'function') toast('未识别到 BV 号，请粘贴 BV 号或完整视频链接'); return; }
      BUI.openDanmaku(bv, { force: true });
    } else if (tab === 'analyze') {
      if (typeof window.startQuery === 'function') window.startQuery(q);
    } else if (bv) {
      BUI.openSubtitle(bv);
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
      if (q && !extractBv(q) && !/https?:\/\//i.test(q)) renderSuggest(q);
      else hideSuggest();
    });
    inp.addEventListener('focus', function () {
      if (box) box.classList.add('search-open');
      var q = inp.value.trim();
      if (q && !extractBv(q) && !/https?:\/\//i.test(q)) renderSuggest(q);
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
        if (q0 && !extractBv(q0) && !/https?:\/\//i.test(q0)) {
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