/* bilibili-up-insight · 收藏夹聚合分析（对应移动端 favorites 模块） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});

  var st = {
    folders: [], foldersLoading: false, foldersLoaded: false,
    mediaId: 0, folderTitle: '', mediaCount: 0,
    items: [], loadedAll: false, loadingVids: false,
    limit: 50, q: '', sort: 'default', selected: {}, selMode: false,
    renderCap: 60,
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
      st.folders = (Array.isArray(j.data.list) ? j.data.list : []).filter(function (f) { return f && Number(f.id) > 0; }).map(function (f) {
        return { id: Number(f.id), title: f.title || '未命名收藏夹', mediaCount: Number(f.media_count) || 0, cover: picUrl(f.cover || '') };
      });
      st.foldersLoaded = true;
    } catch (e) { toast(e.message || '收藏夹获取失败'); }
    st.foldersLoading = false;
    render();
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
    };
  }

  async function openFolder(mediaId, fallbackTitle) {
    mediaId = Number(mediaId);
    if (!mediaId) return;
    st.mediaId = mediaId; st.folderTitle = fallbackTitle || ('收藏夹 ' + mediaId); st.mediaCount = 0;
    st.items = []; st.loadedAll = false; st.selected = {}; st.renderCap = 60; st.q = '';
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
    var owners = Object.keys(ownerMap).map(function (k) { return { word: k, count: ownerMap[k] }; }).sort(function (a, b) { return b.count - a.count; }).slice(0, 10);
    var durBuckets = [['<1分钟', 0], ['1–3分钟', 0], ['3–5分钟', 0], ['5–10分钟', 0], ['10–30分钟', 0], ['30分钟+', 0]];
    items.forEach(function (v) {
      var s = v.duration, i = s < 60 ? 0 : s < 180 ? 1 : s < 300 ? 2 : s < 600 ? 3 : s < 1800 ? 4 : 5;
      durBuckets[i][1]++;
    });
    var maxB = Math.max.apply(null, durBuckets.map(function (b) { return b[1]; }).concat([1]));
    var titleWords = BUI.extractWordFreq(items.map(function (v) { return v.title; }), 20);

    var html = '<div class="kpi-grid" style="margin-top:12px">'
      + kpi('已分析视频', items.length + (st.mediaCount > items.length ? ' / ' + st.mediaCount : ''), '条', '去重 UP 主 ' + owners.length + '+ 位')
      + kpi('合计时长', fmtDuration(totalDur), '', '平均单条 ' + fmtDuration(Math.round(totalDur / items.length)))
      + kpi('平均播放', fmtExact(items.length ? Math.round(totalPlay / items.length) : 0), '', '播放中位数 ' + fmtExact(medPlay))
      + kpi('总播放量', fmtNum(totalPlay), '', '弹幕合计 ' + fmtNum(items.reduce(function (s, v) { return s + v.danmaku; }, 0)))
      + '</div>';

    html += '<div class="bui-fav-agg-grid"><div class="bui-cloud-panel"><div class="bui-ai-h">UP 主集中度 Top 10</div>' +
      owners.slice(0, 6).map(function (o) {
        return '<div class="dist-row"><span class="dist-label">' + esc(o.word.slice(0, 12)) + '</span><span class="dist-bar"><i style="width:' + Math.round(o.count / items.length * 100) + '%"></i></span><span class="dist-val">' + o.count + ' 条</span></div>';
      }).join('') + '</div>'
      + '<div class="bui-cloud-panel"><div class="bui-ai-h">时长档分布</div>' +
      durBuckets.filter(function (b) { return b[1] > 0; }).map(function (b) {
        return '<div class="dist-row"><span class="dist-label">' + b[0] + '</span><span class="dist-bar"><i style="width:' + Math.round(b[1] / maxB * 100) + '%"></i></span><span class="dist-val">' + b[1] + ' 条</span></div>';
      }).join('') + '</div></div>';

    html += '<div class="bui-cloud-panel"><div class="bui-ai-h">收藏标题高频词 <span class="hint">快速看出你最近在关注哪类选题</span></div>' + BUI.wordCloudHtml(titleWords) + '</div>';

    html += '<div class="bui-act-row" style="margin:10px 0;flex-wrap:wrap">'
      + '<button type="button" class="btn sm" data-fact="copy-pack">复制收藏夹分析包</button>'
      + '<button type="button" class="btn ghost sm" data-fact="add-all-music">全部加入音乐库</button>'
      + '<button type="button" class="btn ghost sm" data-fact="copy-pair-cur">复制当前列表标题+封面</button>'
      + (st.loadedAll || st.items.length >= st.limit ? '<button type="button" class="btn ghost sm" data-fact="load-more"' + (st.loadingVids ? ' disabled' : '') + '>继续拉取下一批 50 条</button>' : '')
      + '</div>';
    return html;
  }

  function buildFavPack() {
    var items = filteredItems();
    var owners = {};
    items.forEach(function (v) { var k = v.owner || '未知 UP'; owners[k] = (owners[k] || 0) + 1; });
    var topOwners = Object.keys(owners).map(function (k) { return { k: k, n: owners[k] }; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 15);
    var L = ['# B站收藏夹聚合分析：' + st.folderTitle, '', '> 收藏夹 ID：' + st.mediaId + ' · 生成时间：' + new Date().toLocaleString('zh-CN') + ' · 工具：bilibili-up-insight', '',
      '## 一、总体概况', '- 已分析视频 ' + st.items.length + ' 条（收藏夹总计 ' + st.mediaCount + ' 条）', '- 高频 UP 主：' + topOwners.map(function (o) { return o.k + '（' + o.n + ' 条）'; }).join('、'), '',
      '## 二、标题与视频明细（' + items.length + ' 条）'];
    items.slice(0, 150).forEach(function (v, i) { L.push((i + 1) + '. 《' + v.title + '》 — UP主 ' + v.owner + ' · 播放 ' + fmtExact(v.play) + ' · 时长 ' + fmtSec(v.duration) + ' · https://www.bilibili.com/video/' + v.bvid); });
    return L.join('\n');
  }

  function render() {
    var box = document.getElementById('favBody');
    if (!box) return;
    var html = '';
    if (!state.login) {
      html += '<div class="bui-warn-bar">登录 B 站后可读取「我的收藏夹」列表。<button type="button" class="btn sm" onclick="openLogin(\'收藏夹聚合分析需要登录 B 站账号\')" style="margin-left:10px">扫码登录</button></div>';
    }
    html += '<div class="bui-fav-manual"><input class="vsearch" id="buiFavManualId" type="text" inputmode="numeric" placeholder="也可直接输入公开收藏夹 ID（media_id），分析他人公开收藏夹" autocomplete="off"><button type="button" class="btn ghost sm" data-fact="load-manual">分析收藏夹 ID</button></div>';

    if (state.login) {
      html += '<div class="bui-ai-h" style="margin:14px 0 8px">我创建的收藏夹 <button type="button" class="btn ghost sm" data-fact="reload-folders" style="margin-left:8px">刷新列表</button></div>';
      if (st.foldersLoading && !st.folders.length) html += '<div class="bui-d-progress"><span class="spinner"></span>正在获取收藏夹列表…</div>';
      html += '<div class="bui-fav-folder-chips">' + st.folders.map(function (f) {
        return '<button type="button" class="bui-fav-folder' + (st.mediaId === f.id ? ' active' : '') + '" data-ffolder="' + f.id + '" data-fftitle="' + esc(f.title) + '"><span class="bui-fav-fname">' + esc(f.title) + '</span><span class="bui-fav-fcnt">' + f.mediaCount + ' 条</span></button>';
      }).join('') + '</div>';
    }

    if (st.mediaId) {
      html += '<div class="bui-fav-cur-head"><div><h3 style="font-size:.98rem;margin-top:16px">' + esc(st.folderTitle) + '</h3><div class="hint">收藏夹 ID ' + st.mediaId + ' · 已拉取 ' + st.items.length + ' 条' + (st.loadingVids ? ' · 正在继续拉取…' : '') + '</div></div>'
        + '<div class="bui-act-row"><label class="count">拉取上限</label><select class="sel" id="buiFavLimit">' + [20, 50, 100, 200].map(function (n) { return '<option value="' + n + '"' + (st.limit === n ? ' selected' : '') + '>' + n + ' 条</option>'; }).join('') + '</select>'
        + '<button type="button" class="btn ghost sm" data-ffolder="' + st.mediaId + '" data-fftitle="' + esc(st.folderTitle) + '"' + (st.loadingVids ? ' disabled' : '') + '>重新拉取</button></div></div>';

      html += aggHtml();

      if (st.items.length) {
        var list = filteredItems();
        html += '<div class="bui-fav-filter-bar">'
          + '<div class="bui-act-row"><button type="button" class="btn ghost sm" data-fact="toggle-sel">' + (st.selMode ? '退出多选' : '多选视频') + '</button>'
          + (st.selMode ? '<button type="button" class="btn ghost sm" data-fact="sel-all-cur">全选当前列表</button><button type="button" class="btn ghost sm" data-fact="sel-none">清空</button>' : '') + '</div>'
          + '<input class="vsearch" id="buiFavSearch" type="search" placeholder="搜索标题、UP 主或 BV 号…" value="' + esc(st.q) + '" autocomplete="off">'
          + '<select class="sel" id="buiFavSort"><option value="default"' + (st.sort === 'default' ? ' selected' : '') + '>默认顺序</option><option value="play"' + (st.sort === 'play' ? ' selected' : '') + '>播放最多</option><option value="new"' + (st.sort === 'new' ? ' selected' : '') + '>最新发布</option><option value="duration"' + (st.sort === 'duration' ? ' selected' : '') + '>时长最长</option></select></div>';

        if (st.selMode) {
          html += '<div class="bui-sel-bar"><span>已勾选 <b>' + selectedItems().length + '</b> 条</span>'
            + '<button type="button" class="btn sm" data-fact="sel-sub">用选中做字幕分析</button>'
            + '<button type="button" class="btn ghost sm" data-fact="sel-pair">复制标题+封面</button>'
            + '<button type="button" class="btn ghost sm" data-fact="sel-music">+音乐</button></div>';
        }

        var shown = list.slice(0, st.renderCap);
        html += '<div class="bui-fav-videos">' + shown.map(function (v) {
          return '<div class="bui-fav-v">'
            + (st.selMode ? '<input type="checkbox" class="bui-fav-cb" data-fpick="' + esc(v.bvid) + '"' + (st.selected[v.bvid] ? ' checked' : '') + '>' : '')
            + '<img class="bui-fav-vcover" loading="lazy" referrerpolicy="no-referrer" src="' + esc(v.pic) + '" alt="">'
            + '<div class="bui-fav-vbody"><a class="bui-fav-vtitle" href="https://www.bilibili.com/video/' + esc(v.bvid) + '" target="_blank" rel="noopener">' + esc(v.title) + '</a>'
            + '<div class="bui-fav-vmeta">' + esc(v.owner) + ' · 播放 ' + fmtNum(v.play) + ' · 弹幕 ' + fmtNum(v.danmaku) + ' · ' + fmtSec(v.duration) + '</div>'
            + BUI.rowActions(v.bvid, v.title, v.pic, v.duration, false)
            + '</div></div>';
        }).join('') + '</div>';
        if (list.length > st.renderCap) html += '<div style="text-align:center;margin-top:12px"><button type="button" class="btn ghost sm" data-fact="show-more">显示更多（还有 ' + (list.length - st.renderCap) + ' 条）</button></div>';
      }
    }

    box.innerHTML = html;
  }

  document.addEventListener('click', function (e) {
    var f = e.target.closest('[data-ffolder]');
    if (f) { openFolder(Number(f.getAttribute('data-ffolder')), f.getAttribute('data-fftitle')); return; }
    var b = e.target.closest('[data-fact]');
    if (!b) return;
    var a = b.getAttribute('data-fact');
    if (a === 'reload-folders') fetchFolders();
    else if (a === 'load-manual') { var inp = $('buiFavManualId'); var id = inp ? Number(inp.value.trim()) : 0; if (!id) { toast('请输入收藏夹 media_id 数字'); return; } st.limit = Number(($('buiFavLimit') || {}).value || st.limit || 50); openFolder(id); }
    else if (a === 'load-more') { st.limit = Math.min(300, st.limit + 50); openFolderKeep(st.mediaId, st.limit); }
    else if (a === 'toggle-sel') { st.selMode = !st.selMode; if (!st.selMode) st.selected = {}; render(); }
    else if (a === 'sel-all-cur') { filteredItems().forEach(function (v) { st.selected[v.bvid] = true; }); render(); }
    else if (a === 'sel-none') { st.selected = {}; render(); }
    else if (a === 'show-more') { st.renderCap += 60; render(); }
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
      st.q = e.target.value; st.renderCap = 60;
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
