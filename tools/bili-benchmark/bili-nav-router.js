/* bilibili-up-insight · 顶栏主导航辅助路由：URL hash 前进后退/刷新直达 + 顶栏搜索框 */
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
        var anInp = document.getElementById('upInput');
        if (anInp) anInp.value = 'https://space.bilibili.com/' + bvid;
        if (typeof window.startQuery === 'function') window.startQuery();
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

  // 顶栏粉色主按钮「解析 UP」：进入「UP 主解析」页签并聚焦解析输入框（若在结果态则回到静默输入）
  window.focusUpSearch = function () {
    if (typeof window.showAnalyzeIdle === 'function') window.showAnalyzeIdle({ scroll: true });
    else if (BUI.switchTab) BUI.switchTab('analyze', { scrollTop: true });
    setTimeout(function () {
      var upInp = document.getElementById('upInput');
      if (upInp) {
        try { upInp.focus({ preventScroll: true }); } catch (e) { upInp.focus(); }
      }
    }, 80);
  };

  window.addEventListener('popstate', routeFromHash);
  window.addEventListener('hashchange', routeFromHash);

  // 顶栏搜索框：BV/视频链接 → 独立字幕提取页；UID/主页链接 → UP 主解析页
  function runTopSearch() {
    var inp = document.getElementById('buiTopSearch');
    var q = inp ? inp.value.trim() : '';
    if (!q) {
      if (typeof toast === 'function') toast('输入 BV 号直接提取字幕；输入 UP 主 UID / 主页链接解析 UP 主');
      if (inp) inp.focus();
      return;
    }
    var bv = extractBv(q);
    if (bv) {
      BUI.openSubtitle(bv);
      return;
    }
    var target = /^\d{1,16}$/.test(q) ? ('https://space.bilibili.com/' + q) : q;
    var upInp = document.getElementById('upInput');
    if (upInp) upInp.value = target;
    BUI.switchTab('analyze', { scrollTop: true });
    if (typeof window.startQuery === 'function') window.startQuery();
  }

  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#buiTopSearchBtn')) runTopSearch();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.id === 'buiTopSearch') runTopSearch();
  });

  function initRoute() { setTimeout(routeFromHash, 60); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initRoute);
  else initRoute();
})();
