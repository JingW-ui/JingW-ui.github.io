/* bilibili-up-insight · 主导航切换、数据包库、合集复制/多选与设置中心 */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_PACKS = 'bui-packs-lib-v1';
  var curTab = 'work';
  var packs = BUI.lsGet(LS_PACKS, []);
  if (!Array.isArray(packs)) packs = [];
  var packQuery = '', packHtmlMode = false;

  // 顶栏搜索按当前页签切换占位提示；切到工具页且处于静默态时自动聚焦（桌面端）
  var TOP_SEARCH_PLACEHOLDER = {
    analyze: '粘贴 UP 主主页链接 / 输入 UID 或 BV 号',
    subtitle: '粘贴 BV 号或 B 站视频链接，提取字幕',
    danmaku: '粘贴 BV 号或 B 站视频链接，分析弹幕',
    _default: '搜 UP 主 / 输 UID、BV 号或链接',
  };
  BUI.updateTopSearch = function (tab) {
    var inp = document.getElementById('buiTopSearch');
    if (!inp) return;
    inp.placeholder = TOP_SEARCH_PLACEHOLDER[tab] || TOP_SEARCH_PLACEHOLDER._default;
  };

  var VALID_TABS = ['work', 'analyze', 'discover', 'fav', 'music', 'packs', 'subtitle', 'danmaku'];
  BUI.switchTab = function (name, opts) {
    opts = opts || {};
    if (VALID_TABS.indexOf(name) < 0) name = 'work';
    curTab = name;
    if (BUI.updateTopSearch) BUI.updateTopSearch(name);
    if (name !== 'work' && BUI.closePlayerOverlay) { try { BUI.closePlayerOverlay(); } catch (e) {} }
    VALID_TABS.forEach(function (t) { document.body.classList.remove('bui-tab-' + t); });
    document.body.classList.add('bui-tab-' + name);
    document.querySelectorAll('.bui-mtab').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-ptab') === name); });
    var pages = ['page-discover', 'page-fav', 'page-music', 'page-packs', 'page-subtitle', 'page-danmaku'];
    pages.forEach(function (id) { var el = document.getElementById(id); if (el) el.style.display = ('page-' + name === id) ? '' : 'none'; });

    if (!opts.fromRoute && window.history && history.pushState) {
      var h = '#' + name + (opts.bvid ? '/' + encodeURIComponent(opts.bvid) : '');
      if (location.hash !== h) history.pushState({ ptab: name }, '', h);
    }

    var workIds = ['featuredCard', 'analyzeLanding', 'loadingBox', 'result', 'statusBox', 'buiUpProfileWrap', 'buiWbtTabs'];
    if (name !== 'work' && name !== 'analyze') {
      workIds.forEach(function (id) { var el = document.getElementById(id); if (el) el.style.display = 'none'; });
      if (name === 'discover' && BUI.loadDiscoverTab) BUI.loadDiscoverTab();
      else if (name === 'fav' && BUI.loadFavTab) BUI.loadFavTab();
      else if (name === 'music') BUI.renderMusicPage();
      else if (name === 'packs') BUI.renderPacksPage();
      else if (name === 'subtitle') { if (!opts.bvid && BUI.renderSubtitleLanding) BUI.renderSubtitleLanding(); }
      else if (name === 'danmaku') { if (!opts.bvid && BUI.renderDanmakuLanding) BUI.renderDanmakuLanding(); }
      if (opts.scrollTop !== false) window.scrollTo({ top: 0, behavior: opts.instant ? 'auto' : 'smooth' });
    } else {
      // 「头部 UP 主」与「UP 主解析」为两个独立页签，显隐由 syncWbtMode 统一控制
      if (BUI.syncWbtMode) BUI.syncWbtMode(true);
      if (BUI.refreshWorkbenchExtras) BUI.refreshWorkbenchExtras();
      if (opts.scrollTop) window.scrollTo({ top: 0, behavior: opts.instant ? 'auto' : 'smooth' });
    }
    if (BUI.maybeFocusTopSearch) setTimeout(function () { BUI.maybeFocusTopSearch(name); }, 120);
  };
  BUI.getCurTab = function () { return curTab; };

  BUI.parseUpMid = function (mid) {
    BUI.switchTab('analyze', { scrollTop: true });
    if (typeof window.startQuery === 'function') window.startQuery('https://space.bilibili.com/' + mid);
  };

  /* ================= 数据包库 ================= */
  function savePacks() {
    var keys = packs;
    while (!BUI.lsSet(LS_PACKS, packs) && packs.length > 1) packs.pop();
  }

  BUI.saveCurrentPack = function () {
    var text = typeof buildPack === 'function' ? buildPack() : '';
    if (!text) { toast('暂无可保存的数据包'); return; }
    var name = state.profile ? state.profile.name : 'UP 主';
    var entry = {
      id: 'p' + Date.now().toString(36),
      title: name + ' · ' + new Date().toLocaleDateString('zh-CN'),
      name: name, mid: state.mid || '',
      md: text, createdAt: Date.now(),
      hasSub: !!(state.sub.analysis && state.sub.analysis.agg && state.sub.analysis.agg.hasSubVideos > 0),
      preview: text.replace(/[#>*`]/g, '').slice(0, 110),
    };
    packs.unshift(entry);
    if (packs.length > 50) packs = packs.slice(0, 50);
    savePacks();
    toast('已保存到「数据包」库（当前共 ' + packs.length + ' 份）');
  };

  BUI.renderPacksPage = function () {
    var box = $('packsLibBody');
    if (!box) return;
    var list = packs.filter(function (p) {
      return !packQuery || (p.title + ' ' + p.md).toLowerCase().indexOf(packQuery.toLowerCase()) >= 0;
    });
    var html = '';
    if (packs.length) {
      html += '<div class="bui-m-toolbar"><div class="bui-act-row"><span class="count">已保存 ' + packs.length + ' / 50 份（仅存本浏览器）</span>'
        + (packs.length >= 4 ? '<input class="vsearch" id="buiPackSearch" type="search" placeholder="搜索数据包标题或内容…" value="' + esc(packQuery) + '" autocomplete="off">' : '<span class="hint">保存满 4 份后开启搜索</span>') + '</div></div>';
    }
    if (!list.length) {
      html += '<div class="bui-empty-box">' + (packs.length ? '<p>没有匹配「' + esc(packQuery) + '」的数据包。</p>' : '<p>数据包库还是空的。</p><p class="hint" style="margin-top:8px">在 UP 主解析页底部「AI 借鉴数据包」点「保存到数据包库」，即可留档对比多位 UP 主。</p>') + '</div>';
    } else {
      html += '<div class="bui-pack-grid">' + list.map(function (p) {
        return '<div class="bui-pack-item"><div class="bui-pack-top"><div class="bui-pack-title">' + esc(p.title) + '</div>' + (p.hasSub ? '<span class="sub-tag">含字幕</span>' : '') + '</div>'
          + '<div class="bui-pack-prev">' + esc(p.preview) + '…</div>'
          + '<div class="bui-pack-meta">' + (p.md.length + ' 字符') + ' · ' + new Date(p.createdAt).toLocaleString('zh-CN') + '</div>'
          + '<div class="bui-act-row" style="margin-top:8px;flex-wrap:wrap"><button type="button" class="btn sm" data-pkview="' + esc(p.id) + '">查看 / 预览</button><button type="button" class="btn ghost sm" data-pkcopy="' + esc(p.id) + '">复制</button><button type="button" class="btn ghost sm" data-pkdl="' + esc(p.id) + '">下载 .md</button><button type="button" class="btn ghost sm" data-pkdel="' + esc(p.id) + '" style="color:var(--red)">删除</button></div></div>';
      }).join('') + '</div>';
    }
    box.innerHTML = html;
  };

  function openPackModal(p) {
    if (!p) return;
    var htmlMode = true;
    var m = BUI.openModal({
      size: 'lg',
      title: p.title,
      html: '<div class="bui-act-row" style="margin-bottom:10px;flex-wrap:wrap"><button type="button" class="btn sm" data-pm="copy">复制原文</button><button type="button" class="btn ghost sm" data-pm="dl">下载 Markdown</button><button type="button" class="btn ghost sm" data-pm="toggle">切换原文 / 排版</button></div><div id="buiPackModalBody"></div>',
    });
    function draw() {
      var body = m.body.querySelector('#buiPackModalBody');
      body.innerHTML = htmlMode ? BUI.renderMarkdownHtml(p.md) : '<pre class="pack-preview" style="max-height:62vh">' + esc(p.md) + '</pre>';
    }
    m.el.querySelectorAll('[data-pm]').forEach(function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-pm');
        if (k === 'copy') copyText(p.md).then(function (ok) { toast(ok ? '已复制数据包原文' : '复制失败'); });
        else if (k === 'dl') BUI.downloadText(p.md, 'bilibili-up-insight_' + BUI.safeFileName(p.name) + '_借鉴数据包.md', 'text/markdown');
        else if (k === 'toggle') { htmlMode = !htmlMode; draw(); }
      });
    });
    draw();
  }

  /* ================= 设置弹窗 ================= */
  BUI.openSettings = function () {
    var m = BUI.openModal({ title: '设置', html: '<div id="buiSettingsBody"></div>' });
    m.el.classList.add('bui-set-modal');
    var MODEL_BYTES = 239233841;
    var CACHE_ROWS = [
      ['完整字幕与歌词缓存（含本地语音轨）', 'bui-sub-cues-v1'],
      ['字幕风格统计缓存', 'bili-bench-stats-cache-v1'],
      ['UP 主投稿解析缓存（30 分钟）', 'bili-bench-up-cache-v1'],
      ['AI 总结缓存', 'bui-ai-summary-v1']
    ];
    var modelCached = null;

    function lsBytes(key) {
      try { return (localStorage.getItem(key) || '').length * 2; } catch (e) { return 0; }
    }
    function fmtBytes(n) {
      n = Number(n) || 0;
      if (n <= 0) return '0 KB';
      if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
      return (n / 1024).toFixed(1) + ' KB';
    }
    function draw() {
      var s = BUI.settings;
      var localTotal = 0;
      CACHE_ROWS.forEach(function (r) { localTotal += lsBytes(r[1]); });
      var totalBytes = localTotal + (modelCached ? MODEL_BYTES : 0);
      var modelStatus = modelCached === null
        ? '检测中…'
        : (modelCached ? ('已缓存 · ' + fmtBytes(MODEL_BYTES)) : '未下载 · 首次约 228 MB');

      m.body.querySelector('#buiSettingsBody').innerHTML =
        '<div class="bui-set-sec"><div class="bui-set-h">默认参数</div>'
        + '<div class="bui-set-row"><span>字幕风格分析默认条数</span><select class="sel" id="buiSetDefSub">' + [10, 20, 30, 50].map(function (n) { return '<option value="' + n + '"' + (Number(s.defaultSubCount) === n ? ' selected' : '') + '>最近 ' + n + ' 条投稿</option>'; }).join('') + '</select></div>'
        + '<div class="bui-set-row"><span>收藏夹默认拉取条数</span><select class="sel" id="buiSetFavLimit">' + [20, 50, 100, 200].map(function (n) { return '<option value="' + n + '"' + (Number(s.favMaxCount) === n ? ' selected' : '') + '>' + n + ' 条</option>'; }).join('') + '</select></div></div>'

        + '<div class="bui-set-sec"><div class="bui-set-h">相关链接</div>'
        + '<a class="bui-set-link" href="https://github.com/JingW-ui/bilibili-up-insight" target="_blank" rel="noopener noreferrer"><span class="bui-set-link-tx"><b>开源仓库</b><small>GitHub · JingW-ui/bilibili-up-insight</small></span><span class="bui-set-link-go" aria-hidden="true">↗</span></a>'
        + '<a class="bui-set-link" href="https://jingw-ui.github.io/bilibili-up-insight/" target="_blank" rel="noopener noreferrer"><span class="bui-set-link-tx"><b>安卓端官网</b><small>UP主解析 Android App · 功能介绍与安装包下载</small></span><span class="bui-set-link-go" aria-hidden="true">↗</span></a></div>'

        + '<div class="bui-set-sec"><div class="bui-set-sechead"><span class="bui-set-h">本浏览器缓存</span><span class="bui-set-note">不退出登录</span>'
        + '<span class="bui-set-total">已占用 <b>' + fmtBytes(totalBytes) + '</b></span>'
        + '<button type="button" class="bui-set-act" data-cls-all' + (totalBytes > 0 ? '' : ' disabled') + '>全部清理</button></div>'
        + CACHE_ROWS.map(function (r) {
          var bytes = lsBytes(r[1]);
          return '<div class="bui-set-crow"><span class="bui-set-cname">' + r[0] + '</span><span class="bui-set-csize">' + fmtBytes(bytes) + '</span><button type="button" class="bui-set-act" data-cls="' + r[1] + '"' + (bytes > 0 ? '' : ' disabled') + '>清理</button></div>';
        }).join('')
        + '<div class="bui-set-crow"><span class="bui-set-cname">本地语音识别模型（IndexedDB）</span><span class="bui-set-csize">' + modelStatus + '</span><button type="button" class="bui-set-act" data-cls="asr-model"' + (modelCached ? '' : ' disabled') + '>清理</button></div></div>'

        + '<div class="bui-set-foot">个人学习研究工具 · 与哔哩哔哩官方无关</div>';

      m.body.querySelectorAll('[data-cls]').forEach(function (b) {
        b.addEventListener('click', async function () {
          if (b.disabled) return;
          var k = b.getAttribute('data-cls');
          var yes = await BUI.confirmDialog('确认清理缓存', k === 'asr-model' ? '清理后下次提取字幕需要重新下载约 228 MB 语音识别模型，确定继续吗？' : '确定清理该项本地缓存吗？已保存的音乐库、数据包与登录状态不受影响。', '确认清理');
          if (!yes) return;
          if (k === 'asr-model') {
            var ok = await BUI.clearModelCache();
            if (ok) modelCached = false;
          } else {
            localStorage.removeItem(k);
            if (k === 'bili-bench-stats-cache-v1') state.cache = {};
          }
          toast('已清理缓存');
          draw();
        });
      });
      var allBtn = m.body.querySelector('[data-cls-all]');
      if (allBtn) {
        allBtn.addEventListener('click', async function () {
          if (allBtn.disabled) return;
          var msg = '确定清理全部本地缓存吗？' + (modelCached ? '将同时清理本地语音识别模型，下次提取字幕需重新下载约 228 MB；' : '') + '已保存的音乐库、数据包与登录状态不受影响。';
          var yes = await BUI.confirmDialog('确认清理全部缓存', msg, '全部清理');
          if (!yes) return;
          CACHE_ROWS.forEach(function (r) { try { localStorage.removeItem(r[1]); } catch (e) { /* 忽略 */ } });
          state.cache = {};
          if (modelCached) {
            var ok = await BUI.clearModelCache();
            if (ok) modelCached = false;
          }
          toast('已清理全部缓存');
          draw();
        });
      }
      var sel1 = $('buiSetDefSub'), sel2 = $('buiSetFavLimit');
      sel1.addEventListener('change', function () { BUI.settings.defaultSubCount = Number(sel1.value); BUI.saveSettings(); if (typeof resetScopeSelect === 'function') resetScopeSelect(); toast('默认字幕分析条数已保存'); });
      sel2.addEventListener('change', function () { BUI.settings.favMaxCount = Number(sel2.value); BUI.saveSettings(); toast('收藏夹默认拉取条数已保存'); });
    }
    draw();
    if (BUI.isModelCached) {
      BUI.isModelCached().then(function (c) {
        modelCached = !!c;
        if (!m.isClosed()) draw();
      }).catch(function () {
        modelCached = false;
        if (!m.isClosed()) draw();
      });
    } else {
      modelCached = false;
    }
  };

  /* ================= 合集复制给 AI 与多选 ================= */
  function getCollSelected() {
    var items = (state.collDetail && state.collDetail.items) || [];
    var cbs = document.querySelectorAll('#collDetail .bui-coll-cb');
    var picked = [];
    cbs.forEach(function (cb) {
      if (cb.checked) {
        var bv = cb.getAttribute('data-cb-bvid');
        var it = items.find(function (x) { return x.bvid === bv; });
        if (it) picked.push(it);
      }
    });
    return picked;
  }

  function updateCollSelCount() {
    var n = getCollSelected().length;
    document.querySelectorAll('.js-coll-sel-n').forEach(function (el) { el.textContent = String(n); });
  }

  BUI.openCollCopySheet = function (presetScope) {
    var d = state.collDetail;
    if (!d || !d.items || !d.items.length) return;
    var scope = presetScope || 'all', mode = 'pair';
    var m = BUI.openModal({ title: '复制给 AI · 封面与标题提取', size: 'lg', html: '<div id="buiCopySheetBody"></div>' });
    function itemsForScope() {
      if (scope === 'sel') return getCollSelected();
      if (scope === '10') return d.items.slice(0, 10);
      if (scope === '20') return d.items.slice(0, 20);
      return d.items;
    }
    function textNow() {
      var list = itemsForScope();
      if (mode === 'cover') return BUI.buildCoverLinks(list);
      if (mode === 'title') return BUI.buildTitlesText(list);
      return BUI.buildPairsText(list, true);
    }
    function draw() {
      var list = itemsForScope();
      var txt = textNow();
      m.body.querySelector('#buiCopySheetBody').innerHTML =
        '<div class="bui-set-row"><span>选择集数范围</span><select class="sel" id="buiCsScope">'
        + '<option value="all"' + (scope === 'all' ? ' selected' : '') + '>全部 ' + d.items.length + ' 集</option>'
        + '<option value="20"' + (scope === '20' ? ' selected' : '') + '>最近 20 集</option>'
        + '<option value="10"' + (scope === '10' ? ' selected' : '') + '>最近 10 集</option>'
        + '<option value="sel"' + (scope === 'sel' ? ' selected' : '') + '>仅勾选的 ' + getCollSelected().length + ' 集</option></select></div>'
        + '<div class="bui-set-row"><span>复制格式</span><select class="sel" id="buiCsMode">'
        + '<option value="pair"' + (mode === 'pair' ? ' selected' : '') + '>标题与封面按集配对（推荐 AI 分析封面风格）</option>'
        + '<option value="cover"' + (mode === 'cover' ? ' selected' : '') + '>仅封面链接（一行一个）</option>'
        + '<option value="title"' + (mode === 'title' ? ' selected' : '') + '>仅标题（一行一个）</option></select></div>'
        + '<div class="hint" style="margin:8px 0 6px">预览（' + list.length + ' 集 · ' + txt.length + ' 字符）</div>'
        + '<pre class="pack-preview" style="max-height:34vh">' + esc(txt || '暂无内容') + '</pre>'
        + '<div style="text-align:right;margin-top:10px"><button type="button" class="btn" id="buiCsDoCopy"' + (txt ? '' : ' disabled') + '>复制到剪贴板</button></div>';
      $('buiCsScope').addEventListener('change', function () { scope = this.value; draw(); });
      $('buiCsMode').addEventListener('change', function () { mode = this.value; draw(); });
      $('buiCsDoCopy').addEventListener('click', function () {
        copyText(txt).then(function (ok) { toast(ok ? '已复制 ' + list.length + ' 集内容，可直接粘贴给 AI' : '复制失败'); });
      });
    }
    draw();
  };

  /* ================= 事件绑定 ================= */
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-ptab]');
    if (t) { BUI.switchTab(t.getAttribute('data-ptab'), { scrollTop: false }); return; }
    if (e.target.closest('#buiSettingsBtn')) { BUI.openSettings(); return; }
    if (e.target.closest('#savePackBtn')) { BUI.saveCurrentPack(); return; }
    if (e.target.closest('#togglePackViewBtn')) {
      packHtmlMode = !packHtmlMode;
      var pre = $('packPreview'), html = $('buiPackPreviewHtml');
      if (!html && pre) { html = document.createElement('div'); html.id = 'buiPackPreviewHtml'; html.className = 'bui-pack-html-preview'; pre.parentNode.insertBefore(html, pre.nextSibling); }
      if (pre && html) { pre.style.display = packHtmlMode ? 'none' : ''; html.style.display = packHtmlMode ? '' : 'none'; html.innerHTML = BUI.renderMarkdownHtml(pre.textContent); }
      var btn = $('togglePackViewBtn'); if (btn) btn.textContent = packHtmlMode ? '原文预览' : '排版预览';
      return;
    }
    var pv = e.target.closest('[data-pkview]');
    if (pv) { var p1 = packs.find(function (x) { return x.id === pv.getAttribute('data-pkview'); }); if (p1) openPackModal(p1); return; }
    var pc = e.target.closest('[data-pkcopy]');
    if (pc) { var p2 = packs.find(function (x) { return x.id === pc.getAttribute('data-pkcopy'); }); if (p2) copyText(p2.md).then(function (ok) { toast(ok ? '已复制数据包' : '复制失败'); }); return; }
    var pd = e.target.closest('[data-pkdl]');
    if (pd) { var p3 = packs.find(function (x) { return x.id === pd.getAttribute('data-pkdl'); }); if (p3) BUI.downloadText(p3.md, 'bilibili-up-insight_' + BUI.safeFileName(p3.name) + '_借鉴数据包.md', 'text/markdown'); return; }
    var pDel = e.target.closest('[data-pkdel]');
    if (pDel) {
      var p4 = packs.find(function (x) { return x.id === pDel.getAttribute('data-pkdel'); });
      if (p4) BUI.confirmDialog('删除数据包', '确定删除「' + p4.title + '」这份已保存的数据包吗？（本机 Markdown 副本删除不可恢复）', '删除').then(function (yes) {
        if (!yes) return;
        packs = packs.filter(function (x) { return x.id !== p4.id; });
        savePacks(); BUI.renderPacksPage(); toast('已删除该数据包');
      });
      return;
    }
    // 合集详情扩展按钮
    var cAct = e.target.closest('[data-coll-act]');
    if (cAct) {
      var ca = cAct.getAttribute('data-coll-act');
      var d = state.collDetail;
      if (ca === 'copy-ai') BUI.openCollCopySheet();
      else if (ca === 'sel-all') { document.querySelectorAll('#collDetail .bui-coll-cb').forEach(function (cb) { cb.checked = true; }); updateCollSelCount(); }
      else if (ca === 'sel-none') { document.querySelectorAll('#collDetail .bui-coll-cb').forEach(function (cb) { cb.checked = false; }); updateCollSelCount(); }
      else if (ca === 'sel-copy-pair' || ca === 'sel-copy-cover' || ca === 'sel-copy-title') {
        var sel = getCollSelected();
        if (!sel.length) { toast('请先勾选集数'); return; }
        var txt = ca === 'sel-copy-pair' ? BUI.buildPairsText(sel, true) : ca === 'sel-copy-cover' ? BUI.buildCoverLinks(sel) : BUI.buildTitlesText(sel);
        copyText(txt).then(function (ok) { toast(ok ? '已复制 ' + sel.length + ' 集内容' : '复制失败'); });
      } else if (ca === 'sel-sub') {
        var sel2 = getCollSelected();
        if (!sel2.length) { toast('请先勾选集数'); return; }
        state.scopeColl = { key: 'fav-selected', name: d.name + ' 勾选 ' + sel2.length + ' 集', items: sel2 };
        renderScopeSelect(); $('subScope').value = 'coll';
        $('subtitleCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
        toast('已用勾选的 ' + sel2.length + ' 集作为字幕分析范围');
      }
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target.classList && e.target.classList.contains('bui-coll-cb')) updateCollSelCount();
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'buiPackSearch') {
      packQuery = e.target.value; BUI.renderPacksPage();
      var inp = $('buiPackSearch'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
  });

  function injectPackButtons() {
    var actions = document.querySelector('#packCard .pack-actions');
    if (actions && !$('savePackBtn')) {
      var b1 = document.createElement('button'); b1.className = 'btn ghost'; b1.id = 'savePackBtn'; b1.type = 'button'; b1.textContent = '保存到数据包库';
      var b2 = document.createElement('button'); b2.className = 'btn ghost'; b2.id = 'togglePackViewBtn'; b2.type = 'button'; b2.textContent = '排版预览';
      var meta = $('packMeta');
      if (meta) { actions.insertBefore(b1, meta); actions.insertBefore(b2, meta); } else { actions.appendChild(b1); actions.appendChild(b2); }
    }
  }

  // 页面内旧输入框已移除，顶栏搜索是唯一输入入口
  document.addEventListener('DOMContentLoaded', function () {
    injectPackButtons();
    if (BUI.updateTopSearch) BUI.updateTopSearch(BUI.getCurTab ? BUI.getCurTab() : 'work');

    // 包装 renderPack 让「数据包库」按钮始终挂载
    if (typeof window.renderPack === 'function') {
      var origRenderPack = window.renderPack;
      window.renderPack = function () { origRenderPack(); injectPackButtons(); };
    }
    // 默认字幕条数在每次 resetScopeSelect 后生效一次（如果用户未手动改过）
    if (typeof window.resetScopeSelect === 'function') {
      var origResetScope = window.resetScopeSelect;
      var appliedDefault = false;
      window.resetScopeSelect = function () {
        origResetScope();
        if (!appliedDefault && BUI.settings.defaultSubCount && $('subScope')) {
          var opt = Array.prototype.find.call($('subScope').options, function (o) { return Number(o.value) === Number(BUI.settings.defaultSubCount); });
          if (opt) { $('subScope').value = String(opt.value); appliedDefault = true; }
        }
      };
    }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter') return;
    var el = e.target && e.target.closest ? e.target.closest('.bui-top-brand[data-ptab]') : null;
    if (el) { BUI.switchTab(el.getAttribute('data-ptab'), { scrollTop: true }); }
  });

})();
