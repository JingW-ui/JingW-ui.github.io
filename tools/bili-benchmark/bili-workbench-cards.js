/* bilibili-up-insight · UP 主工作台卡片、详情页结构与页签（复刻手机端 BenchmarkPage + B站官方风格） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  function $(id) { return document.getElementById(id); }
  function S() { return (typeof state !== 'undefined' && state) ? state : { videos: [], profile: null, monthStats: null, profileStats: null }; }
  function esc(s) { return typeof window.esc === 'function' ? window.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]); }); }
  function fmtNum(n) { return typeof window.fmtNum === 'function' ? window.fmtNum(n || 0) : String(n || 0); }
  function fmtExact(n) { return typeof window.fmtExact === 'function' ? window.fmtExact(n || 0) : String(n || 0); }
  function fmtSec(s) { return typeof window.fmtSec === 'function' ? window.fmtSec(s || 0) : Math.round(s || 0) + 's'; }
  function fmtDate(t) { return typeof window.fmtDate === 'function' ? window.fmtDate(t || 0) : ''; }
  function picUrl(u) { if (typeof window.picUrl === 'function') return window.picUrl(u || ''); return u ? (String(u).indexOf('//') === 0 ? 'https:' + u : u) : ''; }

  var ICON_PLAY = '<svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M7 4.8v14.4c0 .8.9 1.3 1.6.8l11-7.2c.6-.4.6-1.2 0-1.6l-11-7.2c-.7-.5-1.6 0-1.6.8z"/></svg>';
  var ICON_DM = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2.5"/><path d="M8 21h8" stroke-linecap="round"/></svg>';
  var ICON_SUB = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 14h5M14 14h3"/></svg>';

  /* ================= 通用视频封面卡片（B站封面 + 手机端 VideoCardActions 精简操作） ================= */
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
      else if (ratio >= 1) badgeHtml = '<span class="bui-vc-badge">' + mult + '</span>';
    } else if (opts.rank) {
      badgeHtml = '<span class="bui-vc-badge rank">Top ' + opts.rank + '</span>';
    }

    var href = 'https://www.bilibili.com/video/' + encodeURIComponent(bvid);
    var dataAttrs = ' data-bvid="' + esc(bvid) + '" data-title="' + esc(title) + '" data-pic="' + esc(pic) + '" data-dur="' + len + '"';
    return '<div class="bui-vcard">'
      + '<a class="bui-vc-cover" target="_blank" rel="noopener" href="' + href + '" title="' + esc(title) + '（打开 B 站视频）">'
      + (pic ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.style.display=\'none\'">' : '')
      + '<span class="bui-vc-hoverplay"><i>▶</i></span>'
      + badgeHtml
      + '<span class="bui-vc-cover-bar">'
      +   '<span class="bui-vc-cstats">' + (play > 0 ? '<span>' + ICON_PLAY + fmtNum(play) + '</span>' : '') + (dm > 0 ? '<span>' + ICON_DM + fmtNum(dm) + '</span>' : '') + '</span>'
      +   '<span class="bui-vc-dur">' + (len > 0 ? fmtSec(len) : '') + '</span>'
      + '</span>'
      + '</a>'
      + '<a class="bui-vc-title" target="_blank" rel="noopener" href="' + href + '" title="' + esc(title) + '">' + esc(title) + '</a>'
      + '<div class="bui-vc-bottom">'
      +   '<span class="bui-vc-date">' + esc(opts.timeText || fmtDate(v.created)) + '</span>'
      +   '<span class="bui-vc-acts">'
      +     '<button type="button" class="bui-chip-act primary" data-act="sub"' + dataAttrs + ' title="查看字幕、文稿与 AI 总结">' + ICON_SUB + '字幕</button>'
      +     '<button type="button" class="bui-chip-act" data-act="more"' + dataAttrs + ' title="弹幕、音乐、音频下载与复制">更多</button>'
      +   '</span>'
      + '</div>'
      + '</div>';
  };

  function monthAvgAndHit() {
    var ms = S().monthStats;
    var pool = (typeof window.videoPool === 'function') ? window.videoPool() : (S().videos || []);
    var avg = ms && ms.avgPlay ? ms.avgPlay : 0;
    var hitPlay = (ms && ms.medianPlay) ? ms.medianPlay * 2 : 0;
    if (!avg && pool.length) avg = Math.round(pool.reduce(function (a, v) { return a + (v.play || 0); }, 0) / pool.length);
    if (!hitPlay && typeof window.median === 'function' && pool.length) hitPlay = window.median(pool.map(function (v) { return v.play || 0; })) * 2;
    return { avgPlay: avg, hitPlay: hitPlay };
  }

  /* ================= 近期投稿：卡片/表格视图与排序胶囊 ================= */
  var VIEW_KEY = 'bui-v-view-mode';
  function getViewMode() { try { return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'card'; } catch (e) { return 'card'; } }
  function setViewMode(m) { try { localStorage.setItem(VIEW_KEY, m); } catch (e) {} }
  var cardLimit = 24;

  function syncViewSeg() {
    var cur = getViewMode();
    document.querySelectorAll('#buiVideoViewSeg [data-vview]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-vview') === cur);
    });
  }

  function syncSortChips() {
    var sel = $('videoSort');
    var cur = sel ? sel.value : (S().videoSort || 'new');
    document.querySelectorAll('#buiVsortChips [data-sort]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-sort') === cur);
    });
  }

  if (typeof window.renderVideos === 'function') {
    var origRenderVideos = window.renderVideos;
    window.renderVideos = function () {
      origRenderVideos();
      syncViewSeg();
      syncSortChips();
      var mode = getViewMode();
      var wrap = $('videoTableWrap');
      if (mode !== 'card' || !wrap || typeof window.sortedVideos !== 'function') return;
      var vs = window.sortedVideos();
      if (!vs.length) return; // 空态已由 origRenderVideos 输出

      var st = monthAvgAndHit();
      var shown = vs.slice(0, cardLimit);
      var html = '<div class="bui-vcard-grid vcard-grid-main">' + shown.map(function (v) {
        return BUI.videoCardHtml(v, { avgPlay: st.avgPlay, hitPlay: st.hitPlay });
      }).join('') + '</div>';

      if (vs.length > shown.length) {
        html += '<div class="bui-vc-more-row"><button type="button" id="buiVcardMore">展开更多（还有 ' + (vs.length - shown.length) + ' 条）</button></div>';
      } else if (cardLimit > 24) {
        html += '<div class="bui-vc-more-row"><button type="button" id="buiVcardCollapse">收起列表</button></div>';
      }
      wrap.innerHTML = html;
      var more = $('buiVcardMore');
      if (more) more.addEventListener('click', function () { cardLimit += 24; window.renderVideos(); });
      var col = $('buiVcardCollapse');
      if (col) col.addEventListener('click', function () { cardLimit = 24; window.renderVideos(); });
    };
  }

  /* ================= 画像 Top 5 / 低播放封面卡片 ================= */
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
        + '<div class="month-block"><div class="month-block-title">近 30 天播放 Top 5 <span class="hint">封面左上角为相对均值倍数</span></div>'
        + '<div class="bui-vcard-grid vcard-grid-top">' + ms.topVideos.map(function (v, i) {
          return BUI.videoCardHtml(v, Object.assign({ rank: i + 1 }, opts));
        }).join('') + '</div></div>'
        + (ms.lowVideos && ms.lowVideos.length
          ? ('<div class="month-block"><div class="month-block-title">近 30 天播放较低的 ' + ms.lowVideos.length + ' 条 <span class="hint">反向排查选题与标题</span></div>'
            + '<div class="bui-vcard-grid vcard-grid-low">' + ms.lowVideos.map(function (v) {
              return BUI.videoCardHtml(v, opts);
            }).join('') + '</div></div>')
          : '')
        + '</div>';
      target.outerHTML = html;
    };
  }

  /* ================= 资料卡 + 深色四指标摘要（复刻手机端 _ProfileHeader / WorkbenchSummary） ================= */
  function renderBuiUpHeader() {
    var wrap = $('buiUpProfileWrap');
    var p = S().profile;
    if (!wrap || !p) return;
    var face = picUrl(p.face || '');
    var name = p.name || ('UID ' + p.mid);
    var initChar = (typeof window.initialChar === 'function') ? window.initialChar(name) : name.slice(0, 1);
    var official = p.official ? '<span class="bui-up-badge off" title="' + esc(p.official) + '">✓ ' + esc(p.official.length > 14 ? p.official.slice(0, 14) + '…' : p.official) + '</span>' : '';
    var lv = p.level ? '<span class="bui-up-badge lv">LV' + esc(p.level) + '</span>' : '';
    var s = S().profileStats || {};

    var html = '<div class="bui-up-hero">'
      + '<div class="bui-up-banner"></div>'
      + '<div class="bui-up-card">'
      +   '<div class="bui-up-left">'
      +     '<span class="bui-up-av"><span>' + esc(initChar) + '</span>' + (face ? '<img src="' + esc(face) + '" referrerpolicy="no-referrer" alt="" onerror="this.style.display=\'none\'">' : '') + '</span>'
      +     '<div class="bui-up-meta">'
      +       '<div class="bui-up-name-row"><span class="bui-up-name">' + esc(name) + '</span>' + lv + official + '</div>'
      +       '<div class="bui-up-sign" title="' + esc(p.sign || '') + '">' + esc(p.sign || '这个人很神秘，什么都没有写') + '</div>'
      +       '<div class="bui-up-uid">UID ' + esc(p.mid) + '<a href="https://space.bilibili.com/' + esc(p.mid) + '" target="_blank" rel="noopener" class="bui-up-space-link">前往 B 站主页 ↗</a></div>'
      +     '</div>'
      +   '</div>'
      +   '<div class="bui-up-inline-stats">'
      +     '<div class="bui-up-stat"><b>' + fmtNum(p.fans || 0) + '</b><span>粉丝</span></div>'
      +     '<div class="bui-up-stat"><b>' + fmtExact(S().videoTotal || S().videos.length || 0) + '</b><span>投稿</span></div>'
      +     '<div class="bui-up-stat"><b>' + (s.count30 != null ? s.count30 : '—') + '</b><span>近30天更新</span></div>'
      +   '</div>'
      + '</div></div>';

    if (s && s.count30 != null) {
      html += '<div class="bui-wb-summary" id="buiWbSummary" title="点击查看完整创作画像">'
        + summaryMetric('近 30 天更新', String(s.count30), '条', '基于 ' + fmtExact(S().videos.length) + ' 条已拉取投稿', false)
        + summaryMetric('平均播放', s.count30 ? fmtNum(s.avgPlay) : '—', '', s.count30 ? '中位 ' + fmtNum(s.medianPlay) : '近 30 天暂无投稿', false)
        + summaryMetric('爆款', String(s.hitCount || 0), '条', '≥ 2× 中位播放', false)
        + summaryMetric('互动率', (Number(s.interactRate) || 0).toFixed(1), '%', '弹幕 + 评论 / 播放', false)
        + '</div>';
    }
    wrap.innerHTML = html;
    var sum = $('buiWbSummary');
    if (sum) sum.addEventListener('click', function () { BUI.switchWbtTab('profile'); });
  }

  function summaryMetric(label, value, unit, sub, hi) {
    return '<div class="bui-ws-metric"><div class="ws-label">' + esc(label) + '</div>'
      + '<div class="ws-val">' + esc(value) + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</div>'
      + '<div class="ws-sub' + (hi ? ' hi' : '') + '">' + esc(sub) + '</div></div>';
  }

  if (typeof window.renderProfile === 'function') {
    var origRenderProfile = window.renderProfile;
    window.renderProfile = function () {
      origRenderProfile();
      renderBuiUpHeader();
    };
  }

  /* ================= 投稿 / 画像 / 分析 三段页签 ================= */
  var curWbt = 'videos';
  var lastMidForWbt = '';

  BUI.switchWbtTab = function (key, opts) {
    opts = opts || {};
    if (['videos', 'profile', 'sub'].indexOf(key) < 0) key = 'videos';
    curWbt = key;
    document.body.setAttribute('data-wbt', key);
    document.querySelectorAll('#buiWbtTabs [data-wbt]').forEach(function (b) {
      var on = b.getAttribute('data-wbt') === key;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    var map = { videos: 'buiWbtPanel-videos', profile: 'buiWbtPanel-profile', sub: 'buiWbtPanel-sub' };
    Object.keys(map).forEach(function (k) {
      var el = $(map[k]);
      if (el) el.style.display = (k === key) ? '' : 'none';
    });
    if (opts.scroll) {
      var tabs = $('buiWbtTabs');
      if (tabs) {
        var top = tabs.getBoundingClientRect().top + window.pageYOffset - 14;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      }
    }
  };

  /* ================= 工作台模式同步：列表首页（选 UP） vs 解析详情 ================= */
  var syncing = false;
  function setDisp(el, val) {
    if (!el) return;
    if (el.style.display !== val) el.style.display = val;
  }

  BUI.syncWbtMode = function (fromRender) {
    if (syncing) return;
    syncing = true;
    try {
      var body = document.body;
      var isWorkTab = body.classList.contains('bui-tab-work') || !body.className.match(/bui-tab-/);
      var resEl = $('result'), lb = $('loadingBox');
      var resVisible = !!(resEl && resEl.style.display !== 'none' && S().mid && S().profile);
      var loadingVisible = !!(lb && lb.style.display !== 'none' && !resVisible);

      var subStandalone = !!(window.__buiSubStandalone && !resVisible);
      body.classList.toggle('bui-mode-detail', !!(isWorkTab && resVisible));
      body.classList.toggle('bui-mode-loading', !!(isWorkTab && loadingVisible && !subStandalone));
      body.classList.toggle('bui-mode-landing', !!(isWorkTab && !resVisible && !loadingVisible && !subStandalone));
      body.classList.toggle('bui-mode-sub-standalone', !!(isWorkTab && subStandalone));
      if (isWorkTab && subStandalone) {
        setDisp($('buiDetailBar'), 'none');
        setDisp($('buiUpProfileWrap'), 'none');
        setDisp($('buiWbtTabs'), 'none');
        setDisp($('featuredCard'), 'none');
        if (resEl) resEl.style.display = '';
        BUI.switchWbtTab('sub', { scroll: false });
        return;
      }

      if (!isWorkTab) {
        setDisp($('buiDetailBar'), 'none');
        setDisp($('buiUpProfileWrap'), 'none');
        setDisp($('buiWbtTabs'), 'none');
        return;
      }

      if (resVisible) {
        var midStr = String(S().mid);
        if (midStr !== lastMidForWbt) {
          lastMidForWbt = midStr;
          BUI.switchWbtTab('videos', { scroll: false });
        }
        renderBuiUpHeader();
        setDisp($('buiDetailBar'), 'flex');
        setDisp($('buiUpProfileWrap'), '');
        setDisp($('buiWbtTabs'), 'flex');
        setDisp($('featuredCard'), 'none');
        BUI.switchWbtTab(curWbt, { scroll: false });
      } else if (loadingVisible) {
        setDisp($('buiDetailBar'), 'flex');
        setDisp($('buiUpProfileWrap'), 'none');
        setDisp($('buiWbtTabs'), 'none');
        setDisp($('featuredCard'), 'none');
      } else {
        lastMidForWbt = '';
        setDisp($('buiDetailBar'), 'none');
        setDisp($('buiUpProfileWrap'), 'none');
        setDisp($('buiWbtTabs'), 'none');
        setDisp($('featuredCard'), '');
        if ($('featGrid') && !$('featGrid').children.length && typeof window.renderFeatured === 'function') window.renderFeatured();
        if (typeof window.renderRecent === 'function') window.renderRecent();
      }
    } finally {
      syncing = false;
    }
  };

  BUI.refreshWorkbenchExtras = function () {
    if (typeof window.renderRecent === 'function') window.renderRecent();
    BUI.syncWbtMode();
  };

  /* ================= 事件与包装 ================= */
  function doDetailGo() {
    var v = String(($('buiDetailInput') || {}).value || '').trim();
    if (!v) return;
    if ($('upInput')) $('upInput').value = v;
    if (typeof window.startQuery === 'function') window.startQuery();
  }

  function bindAutoTabScroll(id, tabKey) {
    var el = $(id);
    if (!el || el.__buiScrollPatched) return;
    el.__buiScrollPatched = true;
    var orig = el.scrollIntoView ? el.scrollIntoView.bind(el) : null;
    el.scrollIntoView = function (arg) {
      if (tabKey === 'sub' && !S().profile) window.__buiSubStandalone = true;
      if (window.__buiSubStandalone) BUI.syncWbtMode();
      BUI.switchWbtTab(tabKey, { scroll: false });
      if (orig) return orig(arg);
    };
  }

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

  function initWbt() {
    // 点击详情页返回：直接走原 showLanding（已清空 state.mid/profile）
    document.addEventListener('click', function (e) {
      var wbtBtn = e.target.closest('#buiWbtTabs [data-wbt]');
      if (wbtBtn) { BUI.switchWbtTab(wbtBtn.getAttribute('data-wbt'), { scroll: true }); return; }

      var vb = e.target.closest('#buiVideoViewSeg [data-vview]');
      if (vb) {
        e.preventDefault();
        setViewMode(vb.getAttribute('data-vview'));
        cardLimit = 24;
        window.renderVideos();
        return;
      }
      var sc = e.target.closest('#buiVsortChips [data-sort]');
      if (sc) {
        var key = sc.getAttribute('data-sort');
        var sel = $('videoSort');
        if (sel) { sel.value = key; sel.dispatchEvent(new Event('change', { bubbles: true })); }
        cardLimit = 24;
        syncSortChips();
        return;
      }
      if (e.target.closest('#videoFilters .vfilter')) {
        cardLimit = 24;
        setTimeout(function () { if (getViewMode() === 'card') window.renderVideos(); }, 0);
      }
      if (e.target.closest('#buiDetailGo')) { doDetailGo(); }
    });

    document.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'videoSearch') {
        cardLimit = 24;
        setTimeout(function () { if (getViewMode() === 'card') window.renderVideos(); }, 0);
      }
    });

    var di = $('buiDetailInput');
    if (di) di.addEventListener('keydown', function (e) { if (e.key === 'Enter') doDetailGo(); });

    // 自动滚动到某卡时先切到对应页签
    bindAutoTabScroll('subtitleCard', 'sub');
    bindAutoTabScroll('monthCard', 'profile');
    bindAutoTabScroll('profileCard', 'profile');
    bindAutoTabScroll('videosCard', 'videos');
    bindAutoTabScroll('collectionsCard', 'videos');

    // 监听结果区显隐与加载态，自动同步外壳
    if (window.MutationObserver) {
      var scheduled = false;
      var mo = new MutationObserver(function () {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(function () { scheduled = false; BUI.syncWbtMode(); });
      });
      ['result', 'loadingBox'].forEach(function (id) {
        var el = $(id);
        if (el) mo.observe(el, { attributes: true, attributeFilter: ['style', 'class'] });
      });
      var lb = $('loginBadge');
      if (lb) {
        var mo2 = new MutationObserver(function () { syncSidebarLoginText(); });
        mo2.observe(lb, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      }
    }

    // 包装 setFeaturedVisible 确保原代码主动回首页时同步外壳
    if (typeof window.setFeaturedVisible === 'function') {
      var origSetFeat = window.setFeaturedVisible;
      window.setFeaturedVisible = function (v) {
        var r = origSetFeat(v);
        setTimeout(function () { BUI.syncWbtMode(); }, 0);
        return r;
      };
    }

    bindSbHistory();
    syncSortChips();
    syncSidebarLoginText();
    setInterval(syncSidebarLoginText, 3000);
    BUI.syncWbtMode();
  }


  /* ================= 左侧边栏：历史播放 ================= */
  var hpState = { list: [], loading: false, loadedAt: 0, loginKey: '__init__', source: '' };

  function hpMusicItems() {
    var ml = BUI.musicLib;
    if (!ml || !ml.tracks) return [];
    return (ml.recent || []).map(function (b) { return ml.tracks[b]; }).filter(Boolean).slice(0, 12).map(function (t) {
      return { bvid: t.bvid, title: t.title, pic: t.cover || t.pic || '', duration: Math.round((t.durationMs || 0) / 1000), author: t.owner || '', pct: 0, fromMusic: true };
    });
  }

  function renderSbHistory() {
    var body = $('sbHistoryBody');
    if (!body) return;
    var cnt = $('sbHistoryCount');
    if (hpState.loading && !hpState.list.length) {
      body.innerHTML = '<div class="bui-sb-empty">正在读取观看记录…</div>';
      if (cnt) cnt.textContent = '';
      return;
    }
    if (cnt) cnt.textContent = hpState.source === 'bili' ? 'B站同步' : (hpState.list.length ? '本机' : '');
    if (!hpState.list.length) {
      body.innerHTML = '<div class="bui-sb-empty">' + (S().login ? '暂无观看历史记录' : '登录后可同步 B 站观看历史') + '</div>'
        + (S().login ? '' : '<button type="button" class="bui-sb-hp-login" data-hp-login="1">扫码登录</button>');
      return;
    }
    body.innerHTML = hpState.list.map(function (it) {
      var pic = picUrl(it.pic || '');
      var pct = Number(it.pct) || 0;
      var meta = it.fromMusic ? '本机音乐记录' : ((it.author || '未知 UP') + (pct > 0 ? ' · 已看 ' + pct + '%' : ''));
      return '<div class="bui-sb-hp-row" data-hp-bvid="' + esc(it.bvid) + '" title="' + esc(it.title) + '（点击去 B 站观看）">'
        + '<span class="bui-sb-hp-thumb">' + (pic ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.remove()">' : '')
        + (pct > 0 ? '<i class="bui-sb-hp-bar" style="width:' + Math.min(100, pct) + '%"></i>' : '') + '<b class="bui-sb-hp-ov">字幕</b></span>'
        + '<div class="bui-sb-hp-info"><div class="bui-sb-hp-title">' + esc(it.title) + '</div><div class="bui-sb-hp-meta">' + esc(meta) + '</div></div>'
        + '</div>';
    }).join('');
  }

  async function fetchBiliHistoryItems() {
    var j = null;
    try { j = await biliFetch('api', 'x/web-interface/history/cursor', { ps: 12 }, { timeout: 12000 }); } catch (e) { j = null; }
    if (!j || j.code !== 0 || !j.data || !Array.isArray(j.data.list)) {
      try { j = await signedFetch('x/web-interface/history/cursor', { ps: 12 }); } catch (e) { j = null; }
    }
    if (!j || j.code !== 0 || !j.data || !Array.isArray(j.data.list)) return null;
    return j.data.list.filter(function (x) { return x && x.bvid && x.title && x.title !== '已失效视频'; }).slice(0, 12).map(function (x) {
      var dur = Number(x.duration) || 0, pr = Number(x.progress) || 0;
      return { bvid: x.bvid, title: x.title, pic: x.cover || '', duration: dur, pct: dur > 0 && pr > 0 ? Math.min(100, Math.round(pr / dur * 100)) : 0, author: x.author_name || '' };
    });
  }

  async function loadSbHistory(force) {
    var isLogin = !!(S().login && S().login.sessdata);
    var lk = isLogin ? String(S().login.dede || S().login.uname || '1') : '';
    if (hpState.loading) return;
    if (!force && hpState.loadedAt && hpState.loginKey === lk && Date.now() - hpState.loadedAt < 120000) { renderSbHistory(); return; }
    hpState.loading = true;
    hpState.loginKey = lk;
    renderSbHistory();
    var hist = isLogin ? await fetchBiliHistoryItems() : null;
    if (hist && hist.length) {
      hpState.list = hist; hpState.source = 'bili';
    } else {
      hpState.list = hpMusicItems(); hpState.source = hpState.list.length ? 'music' : (isLogin ? 'empty-bili' : 'empty-login');
    }
    hpState.loading = false;
    hpState.loadedAt = Date.now();
    renderSbHistory();
  }

  function bindSbHistory() {
    var rf = $('sbHistoryRefreshBtn');
    if (rf) rf.addEventListener('click', function (e) { e.stopPropagation(); loadSbHistory(true); });
    document.addEventListener('click', function (e) {
      if (e.target.closest('[data-hp-login]')) {
        if (typeof window.openLogin === 'function') window.openLogin('登录后可同步你的 B 站观看历史');
        else if (typeof window.onBadgeClick === 'function') window.onBadgeClick();
        return;
      }
      var row = e.target.closest('[data-hp-bvid]');
      if (!row || e.target.closest('[data-act]')) return;
      var bvid = row.getAttribute('data-hp-bvid');
      if (bvid) window.open('https://www.bilibili.com/video/' + encodeURIComponent(bvid), '_blank', 'noopener');
    });
    document.addEventListener('click', function (e) {
      var ov = e.target.closest('.bui-sb-hp-ov');
      if (!ov) return;
      e.stopPropagation();
      var r = ov.closest('[data-hp-bvid]');
      if (!r || !BUI.openSubtitle) return;
      var bv = r.getAttribute('data-hp-bvid');
      var titleEl = r.querySelector('.bui-sb-hp-title');
      BUI.openSubtitle(bv);
    });
    loadSbHistory(false);
    setInterval(function () { loadSbHistory(false); }, 5000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(initWbt, 0); });
  else setTimeout(initWbt, 0);
})();
