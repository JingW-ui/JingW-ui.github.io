/* bilibili-up-insight · 收藏夹聚合分析（对应移动端 favorites 模块） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  var st = {
    folders: [], foldersLoading: false, foldersLoaded: false,
    mediaId: 0, folderTitle: '', mediaCount: 0,
    items: [], loadedAll: false, loadingVids: false,
    limit: 50, q: '', sort: 'default', selected: {}, selMode: false,
    renderCap: 48, showAgg: false, showManual: false,
  };

  BUI.loadFavTab = function () {
    render();
    if (state.login && !st.foldersLoaded && !st.foldersLoading) fetchFolders();
  };

  async function getMyMid() {
    if (state.login && state.login.dede && /^\d+$/.test(String(state.login.dede))) return state.login.dede;
    var j = await biliFetch('api', 'x/web-interface/nav', {});
    return j && j.code === 0 && j.data ? String(j.data.mid || '') : '';
  }

  async function fetchFolders() {
    st.foldersLoading = true; render();
    try {
      var mid = await getMyMid();
      if (!mid) throw new Error('未获取到登录账号 UID');
      var j = await biliFetch('api', 'x/v3/fav/folder/created/list-all', { up_mid: mid });
      if (!j || j.code !== 0 || !j.data) throw new Error((j && j.message) || '收藏夹列表获取失败');
      var oldCovers = {};
      st.folders.forEach(function (f) { if (f.cover) oldCovers[f.id] = f.cover; });
      st.folders = (Array.isArray(j.data.list) ? j.data.list : []).filter(function (f) { return f && Number(f.id) > 0; }).map(function (f) {
        var id = Number(f.id);
        return { id: id, title: f.title || '未命名收藏夹', mediaCount: Number(f.media_count) || 0, cover: picUrl(f.cover || '') || oldCovers[id] || '' };
      });
      st.foldersLoaded = true;
    } catch (e) { toast(e.message || '收藏夹获取失败'); }
    st.foldersLoading = false;
    render();
    hydrateFolderCovers();
    if (!st.mediaId && st.folders.length) openFolder(st.folders[0].id, st.folders[0].title);
  }

  // 参考 B 站官方收藏页：文件夹封面取该收藏夹第一条视频的封面（B 站 list-all 多数返回空 cover）
  function hydrateFolderCovers() {
    st.folders.forEach(function (f) {
      if (f.cover || f._coverTried) return;
      f._coverTried = true;
      biliFetch('api', 'x/v3/fav/resource/list', {
        media_id: f.id, pn: 1, ps: 1, keyword: '', order: 'mtime', type: 0, tid: 0, platform: 'web',
      }, { timeout: 12000 }).then(function (j) {
        if (!j || j.code !== 0 || !j.data) return;
        var medias = Array.isArray(j.data.medias) ? j.data.medias : [];
        var pick = medias.find(function (m) { return m && m.cover && Number(m.attr) !== 9 && !/已失效/.test(m.title || ''); })
          || medias.find(function (m) { return m && m.cover; });
        if (pick && pick.cover && !f.cover) {
          f.cover = picUrl(pick.cover);
          var card = document.querySelector('.bui-fav-fcard[data-ffolder="' + f.id + '"] .bui-fav-fc-cover');
          if (card) card.innerHTML = '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(f.cover) + '" alt="" onerror="this.remove()">';
        }
      }).catch(function () {});
    });
  }

  function parseFavItem(m) {
    if (!m || !m.bvid) return null;
    // 已失效/已删除视频通常 title 为「已失效视频」或 attr 标记，保留但标注
    return {
      bvid: m.bvid, title: m.title || '', pic: picUrl(m.cover || ''),
      duration: Number(m.duration) || 0,
      play: Number(m.cnt_info && m.cnt_info.play) || 0,
      danmaku: Number(m.cnt_info && m.cnt_info.danmaku) || 0,
      owner: (m.upper && m.upper.name) || '', ownerMid: m.upper && m.upper.mid,
      created: Number(m.pubtime) || 0, favTime: Number(m.ctime) || 0,
      invalid: /已失效/.test(m.title || '') || Number(m.attr) === 9,
    };
  }

  async function openFolder(mediaId, fallbackTitle) {
    mediaId = Number(mediaId);
    if (!mediaId) return;
    st.mediaId = mediaId; st.folderTitle = fallbackTitle || ('收藏夹 ' + mediaId); st.mediaCount = 0;
    st.items = []; st.loadedAll = false; st.selected = {}; st.selMode = false; st.renderCap = 48; st.q = '';
    st.loadingVids = true; render();
    var pn = 1, target = Math.max(20, Math.min(300, Number(st.limit) || 50));
    try {
      while (st.items.length < target && pn <= 16) {
        var j = await biliFetch('api', 'x/v3/fav/resource/list', {
          media_id: mediaId, pn: pn, ps: 20, keyword: '', order: 'mtime', type: 0, tid: 0, platform: 'web',
        }, { timeout: 20000 });
        if (!j || j.code !== 0 || !j.data) {
          if (pn === 1) throw new Error('收藏夹内容获取失败：' + ((j && j.message) || ('code ' + (j && j.code))) + '（请确认收藏夹为公开或已登录）');
          break;
        }
        var info = j.data.info || {};
        if (info.title) st.folderTitle = info.title;
        st.mediaCount = Number(info.media_count) || st.items.length;
        var medias = Array.isArray(j.data.medias) ? j.data.medias : [];
        medias.forEach(function (m) { var v = parseFavItem(m); if (v) st.items.push(v); });
        st.loadingVids = true;
        render();
        pn++;
        if (j.data.has_more !== true || !medias.length) { st.loadedAll = true; break; }
        await sleep(380);
      }
      st.loadedAll = st.loadedAll || st.items.length < 20;
    } catch (e) {
      toast(e.message || '收藏夹读取失败');
      if (!st.items.length) st.folderTitle = '读取失败';
    }
    st.loadingVids = false;
    render();
  }

  function filteredItems() {
    var arr = st.items.slice();
    var q = st.q.toLowerCase();
    if (q) arr = arr.filter(function (v) { return (v.title + ' ' + v.bvid + ' ' + v.owner).toLowerCase().indexOf(q) >= 0; });
    if (st.sort === 'play') arr.sort(function (a, b) { return b.play - a.play; });
    else if (st.sort === 'duration') arr.sort(function (a, b) { return b.duration - a.duration; });
    else if (st.sort === 'new') arr.sort(function (a, b) { return (b.created || 0) - (a.created || 0); });
    return arr;
  }

  function selectedItems() {
    return st.items.filter(function (v) { return st.selected[v.bvid]; });
  }

  function aggHtml() {
    var items = st.items;
    if (!items.length) return '';
    var totalPlay = items.reduce(function (s, v) { return s + v.play; }, 0);
    var totalDur = items.reduce(function (s, v) { return s + v.duration; }, 0);
    var medPlay = Math.round(median(items.map(function (v) { return v.play; })));
    var ownerMap = {};
    items.forEach(function (v) { var k = v.owner || '未知 UP'; ownerMap[k] = (ownerMap[k] || 0) + 1; });
    var uniqOwners = Object.keys(ownerMap).length;
    var owners = Object.keys(ownerMap).map(function (k) { return { word: k, count: ownerMap[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
    var durBuckets = [['<1分钟', 0], ['1–3分钟', 0], ['3–5分钟', 0], ['5–10分钟', 0], ['10–30分钟', 0], ['30分钟+', 0]];
    items.forEach(function (v) {
      var s = v.duration, i = s < 60 ? 0 : s < 180 ? 1 : s < 300 ? 2 : s < 600 ? 3 : s < 1800 ? 4 : 5;
      durBuckets[i][1]++;
    });
    var maxB = Math.max.apply(null, durBuckets.map(function (b) { return b[1]; }).concat([1]));
    var titleWords = BUI.extractWordFreq(items.map(function (v) { return v.title; }), 18);

    var html = '<div class="bui-fav-sum-strip">'
      + '<div class="bui-fav-ss-item"><span>已加载视频</span><b>' + items.length + (st.mediaCount > items.length ? ' <small>/ ' + st.mediaCount + '</small>' : '') + '</b></div>'
      + '<div class="bui-fav-ss-item"><span>合计时长</span><b>' + fmtDuration(totalDur) + '</b></div>'
      + '<div class="bui-fav-ss-item"><span>平均播放</span><b>' + fmtNum(items.length ? Math.round(totalPlay / items.length) : 0) + '</b><small>中位 ' + fmtNum(medPlay) + '</small></div>'
      + '<div class="bui-fav-ss-item"><span>涉及 UP 主</span><b>' + uniqOwners + '</b><small>位</small></div>'
      + '<button type="button" class="bui-fav-agg-toggle" data-fact="toggle-agg">' + (st.showAgg ? '收起聚合画像 ▴' : '查看聚合画像 ▾') + '</button>'
      + '</div>';

    if (st.showAgg) {
      html += '<div class="bui-fav-agg-detail">'
        + '<div class="bui-fav-agg-grid"><div class="bui-cloud-panel"><div class="bui-ai-h">UP 主集中度 Top 10 <span class="hint">最常收藏的创作者</span></div>' +
        owners.slice(0, 8).map(function (o) {
          return '<div class="dist-row"><span class="dist-label">' + esc(o.word.slice(0, 12)) + '</span><span class="dist-bar"><i style="width:' + Math.round(o.count / items.length * 100) + '%"></i></span><span class="dist-val">' + o.count + ' 条</span></div>';
        }).join('') + '</div>'
        + '<div class="bui-cloud-panel"><div class="bui-ai-h">时长档分布 <span class="hint">收藏内容的时长结构</span></div>' +
        durBuckets.filter(function (b) { return b[1] > 0; }).map(function (b) {
          return '<div class="dist-row"><span class="dist-label">' + b[0] + '</span><span class="dist-bar"><i style="width:' + Math.round(b[1] / maxB * 100) + '%"></i></span><span class="dist-val">' + b[1] + ' 条</span></div>';
        }).join('') + '</div></div>'
        + '<div class="bui-cloud-panel"><div class="bui-ai-h">收藏标题高频词 <span class="hint">快速看出你最近在关注哪类选题</span></div>' + BUI.wordCloudHtml(titleWords) + '</div>'
        + '<div class="bui-act-row" style="margin:12px 0 2px;flex-wrap:wrap">'
        + '<button type="button" class="btn sm" data-fact="copy-pack">复制收藏夹分析包</button>'
        + '<button type="button" class="btn ghost sm" data-fact="add-all-music">全部加入音乐库</button>'
        + '<button type="button" class="btn ghost sm" data-fact="copy-pair-cur">复制当前列表标题+封面</button>'
        + '</div></div>';
    }
    return html;
  }

  function folderIconSvg() {
    return '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  }

  function buildFavPack() {
    var items = filteredItems();
    var owners = {};
    items.forEach(function (v) { var k = v.owner || '未知 UP'; owners[k] = (owners[k] || 0) + 1; });
    var topOwners = Object.keys(owners).map(function (k) { return { k: k, n: owners[k] }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 15);
    var L = ['# B站收藏夹分析：' + st.folderTitle, '', '> 收藏夹 ID：' + st.mediaId + ' · 生成时间：' + new Date().toLocaleString('zh-CN') + ' · 工具：bilibili-up-insight', '',
      '## 一、总体概况', '- 已分析视频 ' + st.items.length + ' 条（收藏夹总计 ' + st.mediaCount + ' 条）', '- 高频 UP 主：' + topOwners.map(function (o) { return o.k + '（' + o.n + ' 条）'; }).join('、'), '',
      '## 二、标题与视频明细（' + items.length + ' 条）'];
    items.slice(0, 150).forEach(function (v, i) { L.push((i + 1) + '. 《' + v.title + '》 — UP主 ' + v.owner + ' · 播放 ' + fmtExact(v.play) + ' · 时长 ' + fmtSec(v.duration) + ' · https://www.bilibili.com/video/' + v.bvid); });
    return L.join('\n');
  }

  function favFolderSkelHtml() {
    var out = '';
    for (var i = 0; i < 6; i++) {
      out += '<div class="bui-fav-fcard bui-fav-fskel" aria-hidden="true">'
        + '<span class="bui-fav-fc-cover bui-sk-shimmer"></span>'
        + '<span class="bui-fav-fc-body"><span class="bui-fav-fskel-line w1 bui-sk-shimmer"></span><span class="bui-fav-fskel-line w2 bui-sk-shimmer"></span></span>'
        + '</div>';
    }
    return out;
  }

  function favVideoSkelHtml() {
    var out = '';
    for (var i = 0; i < 10; i++) {
      out += '<div class="bui-sk-card" aria-hidden="true"><span class="bui-sk-thumb bui-sk-shimmer"></span><span class="bui-sk-txt bui-sk-shimmer"></span><span class="bui-sk-txt short bui-sk-shimmer"></span></div>';
    }
    return '<div class="bui-fav-vgrid bui-fav-vgrid-skel" aria-hidden="true">' + out + '</div>';
  }

  function render() {
    var box = document.getElementById('favBody');
    if (!box) return;
    var html = '';

    var manualCard = '<div class="bui-fav-manual-card"' + (st.showManual ? '' : ' hidden') + '><span class="bui-fav-man-label">公开收藏夹</span>'
      + '<div class="bui-fav-man-field"><input class="bui-fav-man-input" id="buiFavManualId" type="text" inputmode="numeric" placeholder="输入收藏夹 ID（media_id）" autocomplete="off">'
      + '<button type="button" class="btn" data-fact="load-manual">解析<span class="bui-fav-man-wide">收藏夹</span></button></div></div>';
    var newWrap = '<div class="bui-fav-new-wrap"><button type="button" class="bui-fav-new-btn' + (st.showManual ? ' open' : '') + '" data-fact="toggle-manual" aria-expanded="' + (st.showManual ? 'true' : 'false') + '">' + (st.showManual ? '收起公开收藏夹解析 ▴' : '＋ 解析公开收藏夹') + '</button></div>';

    if (state.login) {
      html += '<div class="bui-fav-block-head"><span class="bui-fav-block-title">我的收藏夹</span>'
        + (st.folders.length ? '<span class="bui-fav-block-sub">共 ' + st.folders.length + ' 个</span>' : '')
        + '<button type="button" class="bui-fav-mini-btn" data-fact="reload-folders"' + (st.foldersLoading ? ' disabled' : '') + '>'
        + (st.foldersLoading ? '<span class="spinner"></span>刷新中…' : '刷新列表') + '</button></div>';
      if (!st.foldersLoading && !st.folders.length && st.foldersLoaded) html += '<div class="bui-sb-empty" style="margin-bottom:8px">未读取到收藏夹，可直接用下方公开收藏夹 ID 解析。</div>';
      if (st.foldersLoading && !st.folders.length) {
        html += '<div class="bui-fav-fgrid">' + favFolderSkelHtml() + '</div>';
      } else {
        html += '<div class="bui-fav-fgrid">' + st.folders.map(function (f, i) {
        var on = st.mediaId === f.id;
        return '<button type="button" class="bui-fav-fcard' + (on ? ' active' : '') + '" data-ffolder="' + f.id + '" data-fftitle="' + esc(f.title) + '" title="' + esc(f.title) + '">'
          + '<span class="bui-fav-fc-cover fgc-' + (i % 4) + '">'
          + (f.cover ? '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(f.cover) + '" alt="" onerror="this.remove()">' : '<i class="bui-fav-fico">' + folderIconSvg() + '</i>')
          + '</span>'
          + '<span class="bui-fav-fc-body"><span class="bui-fav-fc-name">' + esc(f.title) + '</span>'
          + '<span class="bui-fav-fc-count">' + f.mediaCount + ' 个内容</span></span>'
          + '<span class="bui-fav-fc-go">' + (on ? '已打开' : '查看') + '</span></button>';
        }).join('') + '</div>';
      }
      html += newWrap + manualCard;
    } else if (st.mediaId) {
      html += newWrap + manualCard;
    } else {
      // 未登录空态：合并成一张紧凑提示卡，不再上下堆两个居中按钮
      html += '<div class="bui-fav-login-tip bui-fav-tip-compact"><span class="bui-fav-tip-tx">登录 B 站可读取「我的收藏夹」；也可以直接解析公开收藏夹 ID。</span>'
        + '<span class="bui-fav-tip-acts"><button type="button" class="btn sm" onclick="openLogin(\'收藏夹解析需要登录 B 站账号\')">扫码登录</button>'
        + '<button type="button" class="btn ghost sm" data-fact="toggle-manual" aria-expanded="' + (st.showManual ? 'true' : 'false') + '">' + (st.showManual ? '收起输入 ▴' : '解析公开收藏夹') + '</button></span></div>'
        + manualCard;
    }

    if (st.mediaId) {
      html += '<div class="bui-fav-detail">'
        + '<div class="bui-fav-detail-head"><div class="bui-fav-dh-left"><h3>' + esc(st.folderTitle) + '</h3>'
        + '<div class="bui-fav-dh-sub">ID ' + st.mediaId + ' · 已加载 ' + st.items.length + (st.mediaCount ? ' / ' + st.mediaCount : '') + ' 条'
        + (st.loadingVids ? '<span class="bui-inline-status bui-fav-dh-loading" role="status" aria-live="polite"><span class="spinner"></span><span>正在拉取…</span></span>' : '') + '</div></div>'
        + '<div class="bui-fav-dh-acts"><label>拉取上限</label><select class="sel" id="buiFavLimit">' + [20, 50, 100, 200].map(function (n) { return '<option value="' + n + '"' + (st.limit === n ? ' selected' : '') + '>' + n + ' 条</option>'; }).join('') + '</select>'
        + '<button type="button" class="btn ghost sm" data-ffolder="' + st.mediaId + '" data-fftitle="' + esc(st.folderTitle) + '"' + (st.loadingVids ? ' disabled' : '') + '>重新拉取</button>'
        + (st.mediaCount > st.items.length || st.limit <= st.items.length ? '<button type="button" class="btn ghost sm" data-fact="load-more"' + (st.loadingVids ? ' disabled' : '') + '>多拉 50 条</button>' : '')
        + '</div></div>';

      if (st.loadingVids && !st.items.length) {
        html += favVideoSkelHtml();
      } else {
        html += aggHtml();

        if (st.items.length) {
          var list = filteredItems();
          html += '<div class="bui-fav-toolbar">'
            + '<div class="bui-fav-sorts">' + [['default', '默认'], ['play', '播放最多'], ['new', '最新发布'], ['duration', '时长最长']].map(function (p) {
              return '<button type="button" class="bui-fav-sort-pill' + (st.sort === p[0] ? ' active' : '') + '" data-fsort="' + p[0] + '">' + p[1] + '</button>';
            }).join('') + '</div>'
            + '<div class="bui-fav-tool-right"><input class="bui-fav-search" id="buiFavSearch" type="search" placeholder="搜索标题 / UP 主 / BV 号" value="' + esc(st.q) + '" autocomplete="off">'
            + '<button type="button" class="btn ghost sm' + (st.selMode ? ' on' : '') + '" data-fact="toggle-sel">' + (st.selMode ? '退出多选' : '多选') + '</button></div></div>';

          if (list.length) {
            var shown = list.slice(0, st.renderCap);
            html += '<div class="bui-fav-vgrid">' + shown.map(function (v) {
              return '<div class="bui-fav-cell' + (st.selMode ? ' sel-mode' : '') + (st.selected[v.bvid] ? ' selected' : '') + (v.invalid ? ' invalid' : '') + '" data-fcell="' + esc(v.bvid) + '">'
                + (st.selMode ? '<span class="bui-fav-check"><i>✓</i></span>' : '')
                + (v.invalid ? '<span class="bui-fav-invalid-tag">已失效</span>' : '')
                + BUI.videoCardHtml(v, { timeText: v.owner ? ('UP · ' + v.owner) : 'B站视频' })
                + '</div>';
            }).join('') + '</div>';
            if (list.length > st.renderCap) html += '<div class="bui-fav-more-wrap"><button type="button" class="btn ghost sm" data-fact="show-more">展开更多（还有 ' + (list.length - st.renderCap) + ' 条）</button></div>';
          } else {
            html += '<div class="bui-fav-empty-res">没有符合当前搜索条件的视频</div>';
          }

          if (st.selMode) {
            html += '<div class="bui-fav-batchbar"><div class="bui-fav-bb-info">已选 <b>' + selectedItems().length + '</b> 条</div>'
              + '<div class="bui-fav-bb-acts">'
              + '<button type="button" class="btn sm" data-fact="sel-sub">批量字幕分析</button>'
              + '<button type="button" class="btn ghost sm" data-fact="sel-music">+音乐</button>'
              + '<button type="button" class="btn ghost sm" data-fact="sel-pair">复制标题+封面</button>'
              + '<button type="button" class="bui-fav-bb-link" data-fact="sel-all-cur">全选当前</button>'
              + '<button type="button" class="bui-fav-bb-link" data-fact="sel-none">清空</button></div></div>';
          }
        }
      }
      html += '</div>';
    }

    box.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var f = e.target.closest('[data-ffolder]');
    if (f) { openFolder(Number(f.getAttribute('data-ffolder')), f.getAttribute('data-fftitle')); return; }
    var sb = e.target.closest('[data-fsort]');
    if (sb) { st.sort = sb.getAttribute('data-fsort'); render(); return; }
    var cell = e.target.closest('[data-fcell]');
    if (cell && st.selMode) {
      if (e.target.closest('[data-act]')) return; // 字幕/更多按钮仍正常触发
      e.preventDefault();
      var cbv = cell.getAttribute('data-fcell');
      st.selected[cbv] = !st.selected[cbv];
      render();
      return;
    }
    var b = e.target.closest('[data-fact]');
    if (!b) return;
    var a = b.getAttribute('data-fact');
    if (a === 'reload-folders') fetchFolders();
    else if (a === 'toggle-manual') { st.showManual = !st.showManual; render(); if (st.showManual) { var mi = $('buiFavManualId'); if (mi) mi.focus(); } }
    else if (a === 'toggle-agg') { st.showAgg = !st.showAgg; render(); }
    else if (a === 'load-manual') { var inp = $('buiFavManualId'); var id = inp ? Number(inp.value.trim()) : 0; if (!id) { toast('请输入收藏夹 media_id 数字'); return; } st.limit = Number(($('buiFavLimit') || {}).value || st.limit || 50); openFolder(id); }
    else if (a === 'load-more') { openFolderKeep(st.mediaId, Math.min(300, st.items.length + 50)); }
    else if (a === 'toggle-sel') { st.selMode = !st.selMode; if (!st.selMode) st.selected = {}; render(); }
    else if (a === 'sel-all-cur') { filteredItems().forEach(function (v) { st.selected[v.bvid] = true; }); render(); }
    else if (a === 'sel-none') { st.selected = {}; render(); }
    else if (a === 'show-more') { st.renderCap += 48; render(); }
    else if (a === 'copy-pack') { copyText(buildFavPack()).then(function (ok) { toast(ok ? '已复制收藏夹分析数据包' : '复制失败'); }); }
    else if (a === 'copy-pair-cur') { copyText(BUI.buildPairsText(filteredItems(), true)).then(function (ok) { toast(ok ? '已复制当前列表标题+封面' : '复制失败'); }); }
    else if (a === 'add-all-music') { addItemsToMusic(st.items); }
    else if (a === 'sel-sub') sendSelectedToSub();
    else if (a === 'sel-pair') { copyText(BUI.buildPairsText(selectedItems(), true)).then(function (ok) { toast(ok ? '已复制勾选视频标题+封面' : '复制失败'); }); }
    else if (a === 'sel-music') { addItemsToMusic(selectedItems()); }
  });

  document.addEventListener('change', function (e) {
    if (e.target.id === 'buiFavSort') { st.sort = e.target.value; render(); }
    else if (e.target.id === 'buiFavLimit') { st.limit = Number(e.target.value) || 50; openFolder(st.mediaId, st.folderTitle); }
    else if (e.target.getAttribute('data-fpick')) { st.selected[e.target.getAttribute('data-fpick')] = e.target.checked; var bar = document.querySelector('.bui-sel-bar b'); if (bar) bar.textContent = String(selectedItems().length); }
  });
  document.addEventListener('input', function (e) {
    if (e.target.id === 'buiFavSearch') {
      st.q = e.target.value; st.renderCap = 48;
      var box = $('favBody');
      if (!box) return;
      // 仅局部重绘列表区域以减少输入闪烁：直接整体重绘后恢复焦点
      render();
      var inp = $('buiFavSearch'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }
  });

  async function openFolderKeep(mediaId, target) {
    var oldLimit = st.limit;
    st.limit = target;
    st.loadingVids = true; render();
    var startLen = st.items.length, pn = Math.floor(startLen / 20) + 1;
    try {
      while (st.items.length < target && pn <= 20) {
        var j = await biliFetch('api', 'x/v3/fav/resource/list', { media_id: mediaId, pn: pn, ps: 20, keyword: '', order: 'mtime', type: 0, tid: 0, platform: 'web' }, { timeout: 20000 });
        if (!j || j.code !== 0 || !j.data) break;
        var medias = Array.isArray(j.data.medias) ? j.data.medias : [];
        var seen = {}; st.items.forEach(function (v) { seen[v.bvid] = 1; });
        medias.forEach(function (m) { var v = parseFavItem(m); if (v && !seen[v.bvid]) st.items.push(v); });
        pn++;
        if (j.data.has_more !== true || !medias.length) { st.loadedAll = true; break; }
        await sleep(380);
      }
    } catch (e) { toast(e.message || '继续拉取失败'); }
    st.loadingVids = false;
    render();
  }

  function addItemsToMusic(items) {
    if (!items.length) { toast('没有可加入的视频'); return; }
    var lib = BUI.musicLib, added = 0;
    items.forEach(function (v) {
      if (!v.bvid) return;
      var cls = BUI.classifyMusic(v.title, '', '', v.duration);
      if (!lib.tracks[v.bvid]) {
        lib.tracks[v.bvid] = { bvid: v.bvid, cid: 0, title: v.title, owner: v.owner || '', cover: v.pic || '', durationMs: (v.duration || 0) * 1000, mediaKind: cls.kind, mediaReason: cls.reason, addedAt: Date.now(), _confirmedNonMusic: cls.kind === 'nonMusic' ? false : true };
        lib.order.unshift(v.bvid); added++;
      }
    });
    BUI.lsSet('bui-music-lib-v1', lib);
    toast(added ? '已将 ' + added + ' 个新音频加入音乐库（播放时自动解析音轨）' : '这些视频都已在音乐库中');
    BUI.renderMusicPage();
  }

  function sendSelectedToSub() {
    var sel = selectedItems();
    if (!sel.length) { toast('请先勾选至少一条视频'); return; }
    state.scopeColl = { key: 'fav-selected', name: '收藏夹勾选 ' + sel.length + ' 条', items: sel.map(function (v) { return { bvid: v.bvid, title: v.title, pic: v.pic, length: v.duration, play: v.play }; }) };
    renderScopeSelect();
    $('subScope').value = 'coll';
    BUI.switchTab('work');
    setTimeout(function () {
      $('subtitleCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      toast('已把勾选的 ' + sel.length + ' 条视频设为字幕分析范围，点击「开始分析字幕」即可');
    }, 120);
  }
})();
