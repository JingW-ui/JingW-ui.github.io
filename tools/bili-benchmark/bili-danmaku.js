/* bilibili-up-insight · 弹幕抓取与分析（按视频时长分段、密度峰值、词云、导出） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var SEG_SECONDS = 360, MAX_SEGMENTS = 24, MAX_ENTRIES = 24000;

  function readVarint(data, index) {
    var value = 0, shift = 0, i = index;
    while (i < data.length) {
      var b = data[i++];
      value += (b & 0x7f) * Math.pow(2, shift);
      if ((b & 0x80) === 0) return [value, i];
      shift += 7;
      if (shift > 63) throw new Error('varint too long');
    }
    throw new Error('truncated varint');
  }

  function parseElem(data, start, end) {
    var i = start, progress = 0, content = '';
    var dec = new TextDecoder('utf-8', { fatal: false });
    try {
      while (i < end) {
        var t = readVarint(data, i); i = t[1];
        var field = Math.floor(t[0] / 8), wire = t[0] % 8;
        if (wire === 0) {
          var v = readVarint(data, i); i = v[1];
          if (field === 2) progress = v[0];
        } else if (wire === 2) {
          var l = readVarint(data, i), len = l[0], s = l[1], ve = s + len;
          if (ve > end || ve < s) return null;
          if (field === 7) content = dec.decode(data.subarray(s, ve)).trim();
          i = ve;
        } else if (wire === 1) i += 8;
        else if (wire === 5) i += 4;
        else return null;
        if (i < 0 || i > end) return null;
      }
    } catch (e) { return null; }
    if (!content) return null;
    return { progressMs: progress < 0 ? 0 : progress, content: content };
  }

  function parseSegment(buf) {
    var data = new Uint8Array(buf), out = [], i = 0;
    try {
      while (i < data.length) {
        var t = readVarint(data, i); i = t[1];
        var field = Math.floor(t[0] / 8), wire = t[0] % 8;
        if (wire === 2) {
          var l = readVarint(data, i), len = l[0], s = l[1], end = s + len;
          if (end > data.length || end < s) break;
          if (field === 1) {
            var e = parseElem(data, s, end);
            if (e) out.push(e);
          }
          i = end;
        } else if (wire === 0) { i = readVarint(data, i)[1]; }
        else if (wire === 1) i += 8;
        else if (wire === 5) i += 4;
        else break;
        if (i < 0 || i > data.length) break;
      }
    } catch (e) { /* 尾部损坏保留已解析结果 */ }
    return out;
  }

  async function fetchSegBytes(cid, seg) {
    var url = WORKER_BASE + '/bili/api/x/v2/dm/web/seg.so?type=1&oid=' + encodeURIComponent(cid) + '&segment_index=' + seg;
    var headers = {};
    if (state.login && state.login.sessdata) headers['x-bili-cookie'] = cookieHeader();
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 18000);
    try {
      var res = await fetch(url, { headers: headers, signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.arrayBuffer();
    } finally { clearTimeout(timer); }
  }

  function escXml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }
  function xmlEscapeAttr(s) { return escXml(s); }

  function buildXml(d) {
    var stamp = Math.floor(Date.now() / 1000);
    var L = ['<?xml version="1.0" encoding="UTF-8"?>', '<i>', '  <chatserver>chat.bilibili.com</chatserver>', '  <chatid>' + d.cid + '</chatid>', '  <mission>0</mission>',
      '  <maxlimit>' + (d.totalDanmaku > 0 ? d.totalDanmaku : d.entries.length) + '</maxlimit>', '  <state>0</state>', '  <real_name>0</real_name>', '  <source>k-v</source>'];
    sortedEntries(d.entries).forEach(function (e, i) {
      L.push('  <d p="' + (e.progressMs / 1000).toFixed(3) + ',1,25,16777215,' + stamp + ',0,0,' + (i + 1) + '">' + xmlEscapeAttr(e.content) + '</d>');
    });
    L.push('</i>');
    return L.join('\n');
  }
  function buildJson(d) {
    var list = sortedEntries(d.entries);
    return JSON.stringify({ bvid: d.bvid, cid: d.cid, title: d.title, owner: d.owner, duration: d.duration, count: list.length, danmaku: list.map(function (e) { return { progressMs: e.progressMs, time: e.progressMs / 1000, content: e.content }; }) }, null, 2);
  }
  function buildTxt(d) {
    return sortedEntries(d.entries).map(function (e) { return '[' + BUI.fmtClockMs(e.progressMs) + '] ' + e.content; }).join('\n');
  }
  function buildAss(d) {
    var L = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1920', 'PlayResY: 1080', 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
      '[V4+ Styles]', 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      'Style: Default,Microsoft YaHei,44,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,36,1', '',
      '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'];
    sortedEntries(d.entries).forEach(function (e) {
      var dur = Math.min(8000, Math.max(3000, 3000 + e.content.length * 120));
      var st = Math.max(0, e.progressMs);
      var text = e.content.replace(/\r?\n/g, ' ').replace(/\{/g, '(').replace(/\}/g, ')');
      L.push('Dialogue: 0,' + BUI.assTime(st / 1000) + ',' + BUI.assTime((st + dur) / 1000) + ',Default,,0,0,0,,' + text);
    });
    return L.join('\n');
  }

  function sortedEntries(entries) {
    return entries.slice().sort(function (a, b) { return a.progressMs - b.progressMs; });
  }

  var LS_DM_RECENT = 'bui-dm-recent-v1';
  var curDm = null;

  function extractBv(s) {
    return BUI.extractBv ? BUI.extractBv(s) : '';
  }
  function openDmFromInput(raw) {
    var p = BUI.parseVideoInput ? BUI.parseVideoInput(raw) : Promise.resolve({ bvid: extractBv(raw), page: 0 });
    p.then(function (r) {
      if (!r || !r.bvid) { toast('请输入有效的 BV 号、av 号或 B 站视频链接'); return; }
      BUI.openDanmaku(r.bvid, { force: true, page: r.page || 0 });
    }).catch(function (e) {
      toast((e && e.message) || '视频链接解析失败，请检查后重试');
    });
  }

  function buildCsv(d) {
    var rows = [['time_sec', 'clock', 'content']];
    sortedEntries(d.entries).forEach(function (e) {
      rows.push([ (e.progressMs / 1000).toFixed(3), BUI.fmtClockMs(e.progressMs), '"' + String(e.content).replace(/"/g, '""') + '"' ]);
    });
    return '\uFEFF' + rows.map(function (r) { return r.join(','); }).join('\r\n');
  }

  function dmHeadHtml(bvid, subText) {
    var href = '#danmaku/' + encodeURIComponent(bvid);
    return '<div class="btp-head">'
      + '<div class="btp-title-box"><h1 class="btp-title">弹幕分析</h1>' + (subText ? '<span class="btp-sub">' + esc(subText) + '</span>' : '') + '</div>'
      + (bvid ? ('<div class="btp-jump"><input type="text" id="buiDmJumpInput" placeholder="换个 BV/av 号 / 视频链接回车分析" autocomplete="off" spellcheck="false">'
        + '<button type="button" class="btn sm" data-dm-page-act="jump-bv">分析弹幕</button>'
        + '<a class="btp-newwin" href="' + esc(href) + '" target="_blank" rel="noopener">新窗口打开 ↗</a>'
        + '</div>') : '')
      + '</div>';
  }

  function dmLoadingHtml(st) {
    var hasSeg = !!(st && st.totalSeg);
    var text = hasSeg
      ? ('正在拉取弹幕 · 第 ' + st.doneSeg + ' / ' + st.totalSeg + ' 段 · 已获取 ' + fmtExact(st.entries.length) + ' 条')
      : '正在读取视频信息…';
    var pct = hasSeg ? Math.max(3, Math.round(st.doneSeg / st.totalSeg * 100)) : 5;
    return '<div class="btp-vcard bui-dm-card bui-dm-skel-card" title="每段覆盖 6 分钟，最多 24 段 / 2.4 万条；拉取期间顶部导航与其他页面可正常使用">'
      + '<span class="bui-dm-sk-cover bui-sk-shimmer" aria-hidden="true"></span>'
      + '<div class="btp-vinfo bui-dm-sk-info">'
      + '<div class="bui-dm-load-status" role="status" aria-live="polite"><span class="spinner"></span><span>' + text + '</span></div>'
      + '<div class="bui-dm-load-line"><div class="bui-pbar" aria-hidden="true"><i style="width:' + pct + '%"></i></div>'
      + '<button type="button" class="btn ghost sm" data-dm-act="cancel">取消拉取</button></div></div></div>'
      + '<section class="bui-dm-panel bui-dm-overview bui-dm-skeleton" aria-hidden="true"><span class="bui-dm-skel-title bui-sk-shimmer"></span><div class="bui-dm-sk-kpis"><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span></div></section>'
      + '<div class="bui-dm-duo" aria-hidden="true"><section class="bui-dm-panel bui-dm-cloud-panel bui-dm-skeleton"><span class="bui-dm-skel-title bui-sk-shimmer"></span><span class="bui-dm-sk-square bui-sk-shimmer"></span></section>'
      + '<section class="bui-dm-panel bui-dm-trend-panel bui-dm-skeleton"><span class="bui-dm-skel-title bui-sk-shimmer"></span><span class="bui-dm-sk-trend bui-sk-shimmer"></span></section></div>';
  }

  function getDmRecent() {
    var arr = BUI.lsGet(LS_DM_RECENT, []);
    return Array.isArray(arr) ? arr : [];
  }
  function pushDmRecent(bvid, title, pic, owner) {
    var arr = getDmRecent().filter(function (x) { return x.bvid !== bvid; });
    arr.unshift({ bvid: bvid, title: title || bvid, pic: pic || '', owner: owner || '', ts: Date.now() });
    BUI.lsSet(LS_DM_RECENT, arr.slice(0, 12));
  }

  BUI.renderDanmakuLanding = function (opts) {
    opts = opts || {};
    if (curDm) curDm.cancelled = true;
    curDm = null;
    var root = $('page-danmaku');
    if (!root) return;
    ensureDmRootBound(root);
    if (!BUI.getCurTab || BUI.getCurTab() !== 'danmaku') {
      BUI.switchTab('danmaku', { bvid: '', fromRoute: opts.fromRoute, scrollTop: false });
    }
    var rec = getDmRecent();
    var html = '';
    html += '<div class="btp-body"><div class="btp-landing">';
    if (rec.length) {
      html += '<button type="button" class="btp-land-tip" data-top-search-focus>在顶部搜索框输入 BV 号分析新的弹幕 ↑</button>';
      html += '<div class="btp-recent-wrap"><div class="btp-recent-head"><h3>最近分析过弹幕的视频</h3><span>' + rec.length + ' 条</span></div><div class="btp-recent-grid">' + rec.map(function (r) {
        var pic = picUrl(r.pic || '');
        return '<div class="btp-rcard" data-dm-open="' + esc(r.bvid) + '" role="button" tabindex="0" title="' + esc(r.title) + '">'
          + (pic ? '<img class="btp-rcard-img" loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.style.visibility=&quot;hidden&quot;">' : '<div class="btp-rcard-img"></div>')
          + '<div class="btp-rcard-t">' + esc(r.title) + '</div></div>';
      }).join('') + '</div></div>';
    } else {
      html += '<div class="btp-land-empty"><button type="button" class="btp-land-empty-btn" data-top-search-focus>在顶部搜索框粘贴 BV 号或视频链接，开始分析弹幕 ↑</button></div>';
    }
    html += '</div></div>';
    root.innerHTML = html;
  };

  BUI.openDanmaku = async function (bvid, opts) {
    opts = Object.assign({}, opts || {});
    var parsed = BUI.parseVideoInput ? await BUI.parseVideoInput(bvid) : { bvid: extractBv(bvid), page: 0 };
    bvid = parsed.bvid;
    if (!bvid) { BUI.renderDanmakuLanding(opts); return; }
    if (!opts.page && parsed.page) opts.page = parsed.page;
    var wantPage = Math.max(1, Number(opts.page) || 1);
    var root = $('page-danmaku');
    if (!root) return;

    BUI.switchTab('danmaku', { bvid: bvid, fromRoute: opts._fromRoute, scrollTop: opts.scrollTop !== false });
    ensureDmRootBound(root);

    if (curDm && curDm.bvid === bvid && !opts.force && (curDm.page || 1) === wantPage) {
      if (curDm.loading) renderProgress(); else renderResult();
      return;
    }
    if (curDm) curDm.cancelled = true;

    var st = { root: root, bvid: bvid, page: wantPage, info: null, entries: [], data: null, loading: true, error: '', doneSeg: 0, totalSeg: 0, cancelled: false, bucketFilter: null, metrics: null, freq: [] };
    curDm = st;
    root.innerHTML = dmHeadHtml(bvid, '') + '<div class="btp-body">' + dmLoadingHtml(st) + '</div>';

    async function runFetch() {
      st.loading = true; st.error = ''; st.entries = []; st.cancelled = false; st.doneSeg = 0;
      renderProgress();
      try {
        st.info = await BUI.getVideoInfo(bvid);
        if (curDm !== st || st.cancelled) return;
        var pg = st.info.pages && st.info.pages[wantPage - 1];
        var cid = (pg && pg.cid) || st.info.cid, dur = (pg && pg.duration) || st.info.duration || 0;
        if (!cid) throw new Error('视频 cid 为空');
        var estSegs = dur > 0 ? Math.min(MAX_SEGMENTS, Math.max(1, Math.ceil(dur / SEG_SECONDS))) : 1;
        st.totalSeg = estSegs;
        renderProgress();
        var truncated = dur > MAX_SEGMENTS * SEG_SECONDS, hadFail = false, lastErr = '', segsOk = 0;
        for (var seg = 1; seg <= estSegs; seg++) {
          if (st.cancelled || curDm !== st) break;
          if (st.entries.length >= MAX_ENTRIES) { truncated = true; break; }
          var bytes = null, ok = false;
          for (var att = 1; att <= 3; att++) {
            try { bytes = await fetchSegBytes(cid, seg); ok = true; break; }
            catch (e) { lastErr = e.message || String(e); if (att < 3) await sleep(200 * att); }
          }
          if (curDm !== st) return;
          if (!ok || !bytes || bytes.byteLength === 0) { hadFail = true; st.doneSeg = seg; renderProgress(); continue; }
          var part = parseSegment(bytes);
          if (!part.length) { hadFail = true; st.doneSeg = seg; renderProgress(); continue; }
          segsOk++;
          if (st.entries.length + part.length > MAX_ENTRIES) { st.entries = st.entries.concat(part.slice(0, MAX_ENTRIES - st.entries.length)); truncated = true; st.doneSeg = seg; renderProgress(); break; }
          st.entries = st.entries.concat(part);
          st.doneSeg = seg;
          renderProgress();
          if (seg < estSegs) await sleep(90);
        }
        if (curDm !== st) return;
        if (!st.entries.length && !st.cancelled) throw new Error('暂未获取到弹幕' + (lastErr ? '（' + lastErr + '）' : ''));
        var sorted = sortedEntries(st.entries);
        st.data = {
          bvid: bvid, cid: cid, title: st.info.title, owner: st.info.owner, ownerMid: st.info.ownerMid || '', cover: st.info.pic,
          play: st.info.stat.view || 0, duration: dur, totalDanmaku: st.info.stat.danmaku || 0,
          entries: sorted, segmentsFetched: segsOk, truncated: truncated || hadFail,
          partial: hadFail || st.cancelled,
        };
        st.metrics = computeDmMetrics(sorted, dur, 16);
        st.freq = BUI.extractWordFreq(sorted.map(function (e) { return e.content; }), 28);
        pushDmRecent(bvid, st.info.title, st.info.pic, st.info.owner);
      } catch (e) {
        if (curDm !== st) return;
        st.error = (e && e.message) || String(e);
      }
      if (curDm !== st) return;
      st.loading = false;
      renderResult();
    }

    function renderProgress() {
      if (curDm !== st) return;
      root.innerHTML = dmHeadHtml(st.bvid, '') + '<div class="btp-body">' + dmLoadingHtml(st) + '</div>';
    }

    st.runFetch = runFetch;
    runFetch();
  };

  /* 弹幕词云：移植手机端 WordCloudCanvas 的中心向外螺旋排布（椭圆缩放 1.32 / 0.88，尽量不重叠） */
  var dmCloudResizeBound = false;
  function layoutDmCloud(box) {
    if (!box) return;
    var btns = Array.prototype.slice.call(box.querySelectorAll('.bui-cloud-w'));
    if (!btns.length) return;
    var S = Math.round(box.clientWidth);
    if (S < 60) return;
    var pad = Math.max(8, Math.round(S * 0.035));
    var cx = S / 2, cy = S / 2;
    var counts = btns.map(function (b) { return Number(b.getAttribute('data-count') || 0); });
    var maxC = Math.max.apply(null, counts), minC = Math.min.apply(null, counts);
    // 字号随画布尺寸等比放大（以手机端约 330px 宽度为基准）；词数较少时再放大一档，避免方框里只占一小团
    var sizeK = Math.max(0.9, Math.min(1.5, S / 330));
    if (btns.length < 24) sizeK *= Math.min(1.4, Math.sqrt(24 / Math.max(6, btns.length)));
    var baseSizes = counts.map(function (c) {
      var t = maxC === minC ? 0.5 : (c - minC) / (maxC - minC);
      t = Math.max(0, Math.min(1, t));
      return (11.5 + 20 * Math.pow(t, 0.72)) * sizeK;
    });
    btns.forEach(function (b) {
      b.style.position = 'absolute';
      b.style.left = '0px'; b.style.top = '0px';
      b.style.margin = '0'; b.style.padding = '0';
      b.style.border = '0'; b.style.background = 'transparent';
      b.style.whiteSpace = 'nowrap'; b.style.lineHeight = '1';
      b.style.display = 'inline-block';
      b.style.visibility = 'hidden';
    });
    var unit = S / 250;
    function tryLayout(scale) {
      var items = btns.map(function (b, i) {
        b.style.fontSize = (baseSizes[i] * scale).toFixed(1) + 'px';
        return { el: b, i: i, w: b.offsetWidth, h: b.offsetHeight };
      });
      var placed = [];
      for (var n = 0; n < items.length; n++) {
        var it = items[n];
        if (!it.w || !it.h || it.w > S - pad * 2 || it.h > S - pad * 2) continue;
        for (var attempt = 0; attempt < 2600; attempt++) {
          var angle = attempt * 0.27 + n * 1.17;
          var radius = 2.5 * unit * Math.sqrt(attempt);
          // 正方形画布采用等比螺旋（手机端是横版画布，才用了 1.32 / 0.88 的椭圆拉伸）
          var x = cx + Math.cos(angle) * radius;
          var y = cy + Math.sin(angle) * radius;
          var left = x - it.w / 2, top = y - it.h / 2;
          if (left < pad || top < pad || left + it.w > S - pad || top + it.h > S - pad) continue;
          var overlap = false;
          for (var k = 0; k < placed.length; k++) {
            var pr = placed[k];
            if (left < pr.left + pr.w + 4 && left + it.w + 4 > pr.left && top < pr.top + pr.h + 4 && top + it.h + 4 > pr.top) { overlap = true; break; }
          }
          if (overlap) continue;
          placed.push({ el: it.el, left: left, top: top, w: it.w, h: it.h });
          break;
        }
      }
      return { placed: placed, count: placed.length, scale: scale };
    }
    var best = null;
    for (var sc = 1; sc >= 0.6; sc -= 0.06) {
      var res = tryLayout(sc);
      if (!best || res.count > best.count) best = res;
      if (res.count === btns.length) break;
    }
    if (!best) return;
    btns.forEach(function (b, i) {
      b.style.fontSize = (baseSizes[i] * best.scale).toFixed(1) + 'px';
      b.style.display = 'inline-block';
      b.style.visibility = 'hidden';
    });
    best.placed.forEach(function (pl) {
      pl.el.style.left = Math.round(pl.left) + 'px';
      pl.el.style.top = Math.round(pl.top) + 'px';
      pl.el.style.visibility = 'visible';
    });
    btns.forEach(function (b) {
      if (b.style.visibility !== 'visible') b.style.display = 'none';
    });
  }

  BUI.layoutSpiralCloud = layoutDmCloud;

  function scheduleDmCloudLayout(root, st) {
    var box = root.querySelector('.bui-dm-cloud-box .bui-cloud-dm');
    if (!box) return;
    var run = function () {
      if (curDm !== st) return;
      if (!box.isConnected || box.offsetParent === null) return;
      layoutDmCloud(box);
    };
    if (window.requestAnimationFrame) requestAnimationFrame(run); else run();
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () { if (curDm === st && box.isConnected) layoutDmCloud(box); });
    }
  }

  function dmKpi(label, value, unit, sub) {
    return '<div class="bui-dm-metric"><div class="dm-k">' + esc(label) + '</div>'
      + '<div class="dm-v"><b>' + esc(value) + '</b>' + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</div>'
      + (sub ? '<div class="dm-s" title="' + esc(sub) + '">' + esc(sub) + '</div>' : '') + '</div>';
  }

  function trendChartHtml(mt, activeBucket) {
    var n = mt.buckets.length;
    var maxV = Math.max.apply(null, mt.buckets.concat([1]));
    var VB_H = 160, BASE_Y = 150, TOP_Y = 20, SPAN = BASE_Y - TOP_Y;
    function pxX(i) { return ((i + 0.5) / n) * 1000; }
    function pxY(c) { return BASE_Y - (c / maxV) * SPAN; }
    var pts = mt.buckets.map(function (c, i) { return { x: pxX(i), y: pxY(c) }; });
    var lineD = '';
    for (var i = 0; i < pts.length; i++) {
      var pt = pts[i];
      if (i === 0) lineD += 'M' + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1);
      else {
        var q = pts[i - 1];
        var dx = (pt.x - q.x) * 0.42;
        lineD += ' C' + (q.x + dx).toFixed(1) + ' ' + q.y.toFixed(1) + ' ' + (pt.x - dx).toFixed(1) + ' ' + pt.y.toFixed(1) + ' ' + pt.x.toFixed(1) + ' ' + pt.y.toFixed(1);
      }
    }
    var areaD = lineD + ' L' + pts[pts.length - 1].x.toFixed(1) + ' ' + BASE_Y + ' L' + pts[0].x.toFixed(1) + ' ' + BASE_Y + ' Z';
    var band = '';
    if (activeBucket != null && activeBucket >= 0 && activeBucket < n) {
      band = '<rect x="' + (activeBucket / n * 1000).toFixed(1) + '" y="0" width="' + (1000 / n).toFixed(1) + '" height="' + VB_H + '" fill="rgba(251,114,153,.10)"></rect>';
    }
    var svg = '<svg class="bui-dm-trend-svg" viewBox="0 0 1000 ' + VB_H + '" preserveAspectRatio="none" aria-hidden="true">'
      + '<defs><linearGradient id="buiDmAreaGrad" x1="0" y1="0" x2="0" y2="1">'
      + '<stop offset="0%" stop-color="#fb7299" stop-opacity="0.22"></stop>'
      + '<stop offset="100%" stop-color="#fb7299" stop-opacity="0.02"></stop>'
      + '</linearGradient></defs>'
      + '<line x1="0" y1="' + BASE_Y + '" x2="1000" y2="' + BASE_Y + '" stroke="#e6eaef" stroke-width="1" vector-effect="non-scaling-stroke"></line>'
      + '<line x1="0" y1="' + (TOP_Y + SPAN / 2) + '" x2="1000" y2="' + (TOP_Y + SPAN / 2) + '" stroke="#eef1f5" stroke-width="1" vector-effect="non-scaling-stroke"></line>'
      + '<line x1="0" y1="' + TOP_Y + '" x2="1000" y2="' + TOP_Y + '" stroke="#eef1f5" stroke-width="1" vector-effect="non-scaling-stroke"></line>'
      + band
      + '<path d="' + areaD + '" fill="url(#buiDmAreaGrad)"></path>'
      + '<path d="' + lineD + '" fill="none" stroke="#fb7299" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"></path>'
      + '</svg>';

    var colsHtml = mt.buckets.map(function (c, j) {
      var ratio = c / maxV;
      // 用百分比定位节点与数值标签，使曲线可随 CSS 高度自适应缩放（宽屏并排时画布更高）
      var centerPct = ((10 + ratio * SPAN) / VB_H * 100).toFixed(3);
      var isActive = activeBucket === j;
      var cls = 'bui-dm-col' + (j === mt.peakBucket ? ' peak' : '') + (isActive ? ' active' : '');
      return '<button type="button" class="' + cls + '" data-bucket="' + j + '" title="' + BUI.fmtClockMs(j * mt.bucketSec * 1000) + '–' + BUI.fmtClockMs(Math.min(mt.durationSec || (j + 1) * mt.bucketSec, (j + 1) * mt.bucketSec) * 1000) + '：' + c + ' 条弹幕（点击复制）" aria-label="查看 ' + BUI.fmtClockMs(j * mt.bucketSec * 1000) + ' 时段弹幕统计">'
        + '<span class="bui-dm-col-n" style="bottom:calc(' + centerPct + '% + 8px)">' + c + '</span>'
        + '<i class="bui-dm-col-dot" style="bottom:calc(' + centerPct + '% - 4px)"></i>'
        + '<span class="bui-dm-col-t">' + BUI.fmtClockMs(j * mt.bucketSec * 1000) + '</span>'
        + '</button>';
    }).join('');
    return '<div class="bui-dm-trend"><div class="bui-dm-trend-plot">' + svg + '<div class="bui-dm-trend-hits">' + colsHtml + '</div></div></div>';
  }

  function renderResult() {
    var st = curDm;
    if (!st || !st.root) return;
    var m = st.root;
    if (st.loading) { m.innerHTML = dmHeadHtml(st.bvid, '') + '<div class="btp-body">' + dmLoadingHtml(st) + '</div>'; return; }
    if (st.error) {
      m.innerHTML = dmHeadHtml(st.bvid, '弹幕拉取失败') + '<div class="btp-body"><div class="warn-box">' + esc(st.error) + '</div><div style="margin-top:14px"><button type="button" class="btn sm" data-dm-act="retry">重试拉取</button></div></div>';
      return;
    }
    var d = st.data, mt = st.metrics;
    var pic = picUrl(d.cover || '');
    var upHtml = d.ownerMid
      ? '<button type="button" class="btp-vup" data-dm-up="' + esc(d.ownerMid) + '" title="解析该 UP 主 · 查看近期投稿与画像">' + esc(d.owner || ('UID ' + d.ownerMid)) + ' ↗</button>'
      : esc(d.owner || '');
    var metaParts = [esc(d.bvid)];
    if (d.owner) metaParts.push('UP主：' + upHtml);
    if (d.play > 0) metaParts.push(fmtNum(d.play) + ' 播放');
    metaParts.push(fmtSec(d.duration));
    if (d.totalDanmaku > 0) metaParts.push('弹幕 ' + fmtNum(d.totalDanmaku) + ' 条');
    var sep = ' <span class="bui-dm-sep">·</span> ';

    var html = '<div class="btp-vcard bui-dm-card">'
      + '<a class="btp-vcover" href="https://www.bilibili.com/video/' + esc(d.bvid) + '" target="_blank" rel="noopener">'
      + (pic ? '<img src="' + esc(pic) + '" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '') + '<span>' + fmtSec(d.duration) + '</span></a>'
      + '<div class="btp-vinfo"><a class="btp-vtitle" href="https://www.bilibili.com/video/' + esc(d.bvid) + '" target="_blank" rel="noopener">' + esc(d.title) + '</a>'
      + '<div class="btp-vmeta">' + metaParts.join(sep) + '</div></div>'
      + '<div class="bui-sub-toolbar bui-dm-toolbar">'
      + '<button type="button" class="btn ghost sm" data-dm-act="retry">↻ 重新拉取弹幕</button>'
      + (BUI.openSubtitle ? '<button type="button" class="btn ghost sm" data-dm-act="go-sub">字幕提取 →</button>' : '')
      + '</div></div>';

    // 1. 弹幕概览：标题 + 三指标 + 导出全部压进单行，提升信息密度
    html += '<section class="bui-dm-panel bui-dm-overview">'
      + '<h3 class="bui-dm-ptitle">弹幕概览</h3>'
      + '<div class="bui-dm-metrics">'
      + dmKpi('已分析弹幕', fmtExact(d.entries.length), '条', d.totalDanmaku > 0 ? ('视频共 ' + fmtNum(d.totalDanmaku) + ' 条') : ('共 ' + d.segmentsFetched + ' 个分段'))
      + dmKpi('弹幕密度', mt.perMinute.toFixed(1), '条/分钟', '平均每秒 ' + (mt.perMinute / 60).toFixed(1) + ' 条')
      + dmKpi('峰值弹幕', fmtExact(mt.peakCount), '条', BUI.fmtClockMs(mt.peakStartSec * 1000) + '–' + BUI.fmtClockMs(mt.peakEndSec * 1000))
      + '</div>'
      + '<div class="bui-dm-export" role="group" aria-label="导出弹幕"><span class="bui-dm-export-ico" aria-hidden="true">↓</span>'
      + '<button type="button" data-dm-act="exp-xml" title="导出 XML 弹幕池">XML</button>'
      + '<button type="button" data-dm-act="exp-json" title="导出 JSON">JSON</button>'
      + '<button type="button" data-dm-act="exp-csv" title="导出 CSV 表格">CSV</button>'
      + '<button type="button" data-dm-act="exp-txt" title="导出带时间 TXT">TXT</button>'
      + '<button type="button" data-dm-act="exp-ass" title="导出 ASS 弹幕字幕">ASS</button>'
      + '</div></section>';

    // 2 + 3. 弹幕词云（1:1 方形纯词云）与弹幕时间分布（平滑面积曲线）宽屏左右并排、窄屏上下堆叠
    html += '<div class="bui-dm-duo">';
    html += '<section class="bui-dm-panel bui-dm-cloud-panel">'
      + '<div class="bui-dm-phead"><h3 class="bui-dm-ptitle">弹幕词云</h3></div>'
      + '<div class="bui-dm-cloud-box">' + BUI.wordCloudHtml(st.freq, 'danmaku') + '</div>'
      + '</section>';

    var selTag = '';
    if (st.bucketFilter != null) {
      var bf = st.bucketFilter;
      selTag = '<span class="bui-dm-sel-tag">' + BUI.fmtClockMs(bf * mt.bucketSec * 1000) + '–' + BUI.fmtClockMs(Math.min(mt.durationSec, (bf + 1) * mt.bucketSec) * 1000) + ' · ' + fmtExact(mt.buckets[bf] || 0) + ' 条</span>';
    }
    html += '<section class="bui-dm-panel bui-dm-trend-panel">'
      + '<div class="bui-dm-phead"><h3 class="bui-dm-ptitle">弹幕时间分布</h3>'
      + selTag
      + '</div>'
      + trendChartHtml(mt, st.bucketFilter)
      + '</section>';
    html += '</div>';

    m.innerHTML = dmHeadHtml(st.bvid, '') + '<div class="btp-body">' + html + '</div>';
    scheduleDmCloudLayout(m, st);
  }

  function ensureDmRootBound(root) {
    if (root.getAttribute('data-dm-bound') === '1') return;
    root.setAttribute('data-dm-bound', '1');
    if (!dmCloudResizeBound) {
      dmCloudResizeBound = true;
      var dmCloudRt = 0;
      window.addEventListener('resize', function () {
        clearTimeout(dmCloudRt);
        dmCloudRt = setTimeout(function () {
          var box = document.querySelector('#page-danmaku .bui-dm-cloud-box .bui-cloud-dm');
          if (box && box.offsetParent !== null) layoutDmCloud(box);
        }, 160);
      });
    }

    root.addEventListener('click', function (e) {
      var card = e.target.closest('[data-dm-open]');
      if (card) { BUI.openDanmaku(card.getAttribute('data-dm-open')); return; }

      var upBtn = e.target.closest('[data-dm-up]');
      if (upBtn) {
        var upMid = upBtn.getAttribute('data-dm-up');
        if (upMid && BUI.parseUpMid) BUI.parseUpMid(upMid);
        return;
      }

      var pageBtn = e.target.closest('[data-dm-page-act]');
      if (pageBtn) {
        var pa = pageBtn.getAttribute('data-dm-page-act');
        if (pa === 'back-work') { BUI.switchTab('work', { scrollTop: true }); return; }
        if (pa === 'jump-bv' || pa === 'land-jump') {
          var wrap = pageBtn.closest('.btp-jump, .btp-land-input');
          var inp = wrap ? wrap.querySelector('input') : null;
          openDmFromInput(inp ? inp.value : '');
          return;
        }
      }

      var st = curDm;
      if (!st) return;
      var b = e.target.closest('[data-dm-act]');
      if (b) {
        var a = b.getAttribute('data-dm-act');
        if (a === 'cancel') { st.cancelled = true; if (b) { b.disabled = true; b.textContent = '已取消'; } }
        else if (a === 'retry') { st.cancelled = true; setTimeout(function () { BUI.openDanmaku(st.bvid, { force: true, page: st.page }); }, 30); }
        else if (a === 'go-sub') { BUI.openSubtitle(st.bvid, { page: st.page }); }
        else if (a === 'exp-xml' && st.data) BUI.downloadText(buildXml(st.data), BUI.safeFileName(st.data.title) + '_弹幕.xml');
        else if (a === 'exp-json' && st.data) BUI.downloadText(buildJson(st.data), BUI.safeFileName(st.data.title) + '_弹幕.json');
        else if (a === 'exp-csv' && st.data) BUI.downloadText(buildCsv(st.data), BUI.safeFileName(st.data.title) + '_弹幕.csv', 'text/csv');
        else if (a === 'exp-txt' && st.data) BUI.downloadText(buildTxt(st.data), BUI.safeFileName(st.data.title) + '_弹幕.txt');
        else if (a === 'exp-ass' && st.data) BUI.downloadText(buildAss(st.data), BUI.safeFileName(st.data.title) + '_弹幕.ass');
        return;
      }
      var bar = e.target.closest('[data-bucket]');
      if (bar && st.metrics) {
        var idx = Number(bar.getAttribute('data-bucket'));
        var wasSame = st.bucketFilter === idx;
        st.bucketFilter = wasSame ? null : idx;
        renderResult();
        if (!wasSame) {
          var mt2 = st.metrics;
          var bc = mt2.buckets[idx] || 0;
          var share = mt2.count ? (bc / mt2.count * 100).toFixed(1) : '0.0';
          var statTxt = BUI.fmtClockMs(idx * mt2.bucketSec * 1000) + '–' + BUI.fmtClockMs(Math.min(mt2.durationSec, (idx + 1) * mt2.bucketSec) * 1000) + ' 共 ' + bc + ' 条弹幕，占全片 ' + share + '%';
          copyText(statTxt).then(function (ok) { toast(ok ? '已复制：' + statTxt : statTxt); });
        }
        return;
      }
      var w = e.target.closest('.bui-cloud-w');
      if (w) {
        var word = w.getAttribute('data-word') || '';
        var wcnt = Number(w.getAttribute('data-count') || 0);
        if (word) copyText(word).then(function (ok) { toast(ok ? '已复制「' + word + '」（出现 ' + wcnt + ' 次）' : '「' + word + '」出现 ' + wcnt + ' 次'); });
        return;
      }
    });
    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (e.target.id === 'buiDmJumpInput' || e.target.id === 'buiDmLandInput') {
        openDmFromInput(e.target.value);
      }
    });
  }

  function computeDmMetrics(entries, durationSec, bucketCount) {
    var buckets = new Array(bucketCount).fill(0), chars = 0, maxProg = 0;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].progressMs > maxProg) maxProg = entries[i].progressMs;
      chars += (entries[i].content || '').trim().length;
    }
    var dur = durationSec > 0 ? durationSec : Math.max(30, Math.min(86400, maxProg / 1000 + 30));
    var slice = dur / bucketCount;
    for (var j = 0; j < entries.length; j++) {
      var idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((entries[j].progressMs / 1000) / slice)));
      buckets[idx]++;
    }
    var peak = 0;
    for (var k = 1; k < buckets.length; k++) if (buckets[k] > buckets[peak]) peak = k;
    return {
      count: entries.length, durationSec: dur, perMinute: dur > 0 ? entries.length / (dur / 60) : 0,
      avgChars: entries.length ? chars / entries.length : 0, buckets: buckets, bucketSec: slice,
      peakBucket: peak, peakCount: buckets[peak], peakStartSec: peak * slice, peakEndSec: Math.min(dur, (peak + 1) * slice),
    };
  }
})();
