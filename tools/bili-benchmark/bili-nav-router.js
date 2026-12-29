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

  // 顶栏搜索框：按当前页签切换解析目标
  function runTopSearch() {
    var inp = searchInput();
    var q = inp ? inp.value.trim() : '';
    if (!q) {
      if (typeof toast === 'function') toast('在顶部搜索框输入 BV 号提取字幕，或输入 UP 主 UID / 主页链接解析');
      openSearchOverlay();
      return;
    }
    var tab = BUI.getCurTab ? BUI.getCurTab() : '';
    var bv = extractBv(q);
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
    if (inp) inp.value = '';
    closeSearchOverlay(true);
  }

  function bindTopSearch() {
    var inp = searchInput();
    var box = searchBox();
    if (!inp) return;
    inp.addEventListener('focus', function () {
      if (box) box.classList.add('search-open');
    });
    inp.addEventListener('blur', function () {
      setTimeout(function () {
        if (box && !box.contains(document.activeElement)) box.classList.remove('search-open');
      }, 160);
    });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); runTopSearch(); }
      else if (e.key === 'Escape') { inp.value = ''; closeSearchOverlay(true); }
    });
    var btn = document.getElementById('buiTopSearchBtn');
    if (btn) {
      btn.addEventListener('mousedown', function (e) { e.preventDefault(); });
      btn.addEventListener('click', function (e) { e.preventDefault(); runTopSearch(); });
    }
    if (box) {
      box.addEventListener('click', function (e) {
        if (e.target === inp || (e.target.closest && e.target.closest('button'))) return;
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