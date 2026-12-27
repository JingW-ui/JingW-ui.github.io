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

  BUI.openDanmaku = function (bvid) {
    var m = BUI.openModal({
      size: 'lg',
      title: '弹幕分析',
      html: '<div class="bui-sub-loading"><span class="spinner"></span> 正在读取视频信息…</div>',
    });
    var st = { bvid: bvid, info: null, entries: [], data: null, loading: true, error: '', doneSeg: 0, totalSeg: 0, cancelled: false, filterQ: '', bucketFilter: null, peakOnly: false, metrics: null, freq: [] };

    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-dm-act]');
      if (b) {
        var a = b.getAttribute('data-dm-act');
        if (a === 'cancel') { st.cancelled = true; }
        else if (a === 'retry') { runFetch(); }
        else if (a === 'peak') { st.peakOnly = !st.peakOnly; renderResult(); }
        else if (a === 'clear-bucket') { st.bucketFilter = null; renderResult(); }
        else if (a === 'copy-top') { var t = st.freq.slice(0, 10).map(function (w, i) { return (i + 1) + '. ' + w.word + '（' + w.count + '）'; }).join('\n'); copyText(t).then(function (ok) { toast(ok ? '已复制弹幕 Top 10' : '复制失败'); }); }
        else if (a === 'exp-xml') BUI.downloadText(buildXml(st.data), BUI.safeFileName(st.data.title) + '_弹幕.xml');
        else if (a === 'exp-json') BUI.downloadText(buildJson(st.data), BUI.safeFileName(st.data.title) + '_弹幕.json');
        else if (a === 'exp-txt') BUI.downloadText(buildTxt(st.data), BUI.safeFileName(st.data.title) + '_弹幕.txt');
        else if (a === 'exp-ass') BUI.downloadText(buildAss(st.data), BUI.safeFileName(st.data.title) + '_弹幕.ass');
        return;
      }
      var bar = e.target.closest('[data-bucket]');
      if (bar) {
        var idx = Number(bar.getAttribute('data-bucket'));
        st.bucketFilter = (st.bucketFilter === idx) ? null : idx;
        renderResult();
        return;
      }
      var w = e.target.closest('.bui-cloud-w');
      if (w) {
        var inp = m.body.querySelector('#buiDmSearch');
        var word = w.getAttribute('data-word');
        if (inp) { inp.value = word; st.filterQ = word; renderListOnly(); }
        return;
      }
    });
    m.body.addEventListener('input', function (e) {
      if (e.target.id === 'buiDmSearch') { st.filterQ = e.target.value.trim(); renderListOnly(); }
    });

    async function runFetch() {
      st.loading = true; st.error = ''; st.entries = []; st.cancelled = false;
      renderProgress();
      try {
        st.info = await BUI.getVideoInfo(bvid);
        var cid = st.info.cid, dur = st.info.duration || 0;
        if (!cid) throw new Error('视频 cid 为空');
        var estSegs = dur > 0 ? Math.min(MAX_SEGMENTS, Math.max(1, Math.ceil(dur / SEG_SECONDS))) : 1;
        st.totalSeg = estSegs;
        var truncated = dur > MAX_SEGMENTS * SEG_SECONDS, hadFail = false, lastErr = '', segsOk = 0;
        for (var seg = 1; seg <= estSegs; seg++) {
          if (st.cancelled) break;
          if (st.entries.length >= MAX_ENTRIES) { truncated = true; break; }
          var bytes = null, ok = false;
          for (var att = 1; att <= 3; att++) {
            try { bytes = await fetchSegBytes(cid, seg); ok = true; break; }
            catch (e) { lastErr = e.message || String(e); if (att < 3) await sleep(200 * att); }
          }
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
        if (!st.entries.length && !st.cancelled) throw new Error('暂未获取到弹幕' + (lastErr ? '（' + lastErr + '）' : ''));
        var sorted = sortedEntries(st.entries);
        st.data = {
          bvid: bvid, cid: cid, title: st.info.title, owner: st.info.owner, cover: st.info.pic,
          play: st.info.stat.view || 0, duration: dur, totalDanmaku: st.info.stat.danmaku || 0,
          entries: sorted, segmentsFetched: segsOk, truncated: truncated || hadFail,
          partial: hadFail || st.cancelled,
        };
        st.metrics = computeDmMetrics(sorted, dur, 16);
        st.freq = BUI.extractWordFreq(sorted.map(function (e) { return e.content; }), 28);
      } catch (e) {
        st.error = (e && e.message) || String(e);
      }
      st.loading = false;
      renderResult();
    }

    function renderProgress() {
      if (m.isClosed() || st.loading === false) return;
      m.body.innerHTML = '<div class="bui-dm-progress"><div class="bui-sub-loading"><span class="spinner"></span> 正在分段拉取弹幕（第 ' + st.doneSeg + ' / ' + st.totalSeg + ' 段，已获取 ' + fmtExact(st.entries.length) + ' 条）…</div><div class="bui-pbar" style="max-width:420px;margin:12px auto"><i style="width:' + (st.totalSeg ? Math.round(st.doneSeg / st.totalSeg * 100) : 5) + '%"></i></div><p class="hint" style="text-align:center">每段覆盖 6 分钟，最多 24 段 / 2.4 万条 · 拉取期间不阻塞其他操作</p><div style="text-align:center;margin-top:12px"><button type="button" class="btn ghost sm" data-dm-act="cancel">取消</button></div></div>';
    }

    function renderListOnly() {
      var box = m.body.querySelector('#buiDmListWrap');
      if (box) box.innerHTML = renderListHtml();
      var cnt = m.body.querySelector('#buiDmFilterCount');
      if (cnt) cnt.textContent = filterEntries().length + ' 条';
    }

    function filterEntries() {
      if (!st.data) return [];
      var entries = st.data.entries;
      if (st.peakOnly && st.metrics) {
        var p0 = st.metrics.peakStartSec * 1000, p1 = st.metrics.peakEndSec * 1000;
        entries = entries.filter(function (e) { return e.progressMs >= p0 && e.progressMs < p1; });
      }
      if (st.bucketFilter != null && st.metrics) {
        var s0 = st.bucketFilter * st.metrics.bucketSec * 1000, s1 = (st.bucketFilter + 1) * st.metrics.bucketSec * 1000;
        entries = entries.filter(function (e) { return e.progressMs >= s0 && e.progressMs < s1; });
      }
      if (st.filterQ) {
        var q = st.filterQ.toLowerCase();
        entries = entries.filter(function (e) { return e.content.toLowerCase().indexOf(q) >= 0; });
      }
      return entries;
    }

    function renderListHtml() {
      var list = filterEntries().slice(0, 1500);
      if (!list.length) return '<div class="empty-note">当前筛选条件下没有弹幕。</div>';
      return list.map(function (e) { return '<div class="bui-dm-row"><span class="bui-dm-t">' + BUI.fmtClockMs(e.progressMs) + '</span><span>' + esc(e.content) + '</span></div>'; }).join('') + (filterEntries().length > 1500 ? '<div class="empty-note">仅展示前 1500 条匹配弹幕，完整内容请导出查看。</div>' : '');
    }

    function renderResult() {
      if (m.isClosed()) return;
      if (st.loading) { renderProgress(); return; }
      if (st.error) {
        m.body.innerHTML = '<div class="warn-box">' + esc(st.error) + '</div><div style="margin-top:12px;text-align:center"><button type="button" class="btn sm" data-dm-act="retry">重试</button></div>';
        return;
      }
      var d = st.data, mt = st.metrics;
      var html = '<div class="bui-sub-meta"><div class="bui-sub-vtitle">' + esc(d.title) + '</div><div class="bui-sub-meta-sub">UP 主：' + esc(d.owner) + ' · 时长 ' + fmtSec(d.duration) + ' · 页面总弹幕 ' + fmtNum(d.totalDanmaku) + '</div></div>';
      if (d.truncated) html += '<div class="bui-warn-bar">' + (st.cancelled ? '已手动取消，以下为已抓取的弹幕样本' : d.partial ? '部分分段拉取失败，以下为部分取样结果' : '视频较长或弹幕较多，已按上限截取部分分段/弹幕（上限 24 段 / 2.4 万条）') + '</div>';

      html += '<div class="kpi-grid" style="margin-top:10px">'
        + kpi('本次抓取弹幕', fmtExact(d.entries.length), '条', '覆盖 ' + d.segmentsFetched + ' 个分段')
        + kpi('弹幕密度', mt.perMinute.toFixed(1), '条/分钟', '平均每条 ' + mt.avgChars.toFixed(1) + ' 字')
        + kpi('密度峰值区间', BUI.fmtClockMs(mt.peakStartSec * 1000) + '–' + BUI.fmtClockMs(mt.peakEndSec * 1000), '', '该时段 ' + mt.peakCount + ' 条弹幕')
        + kpi('高频词 Top 1', st.freq.length ? st.freq[0].word : '—', '', st.freq.length ? '出现 ' + st.freq[0].count + ' 次' : '')
        + '</div>';

      // 时间分布柱状图（16 桶）
      var maxB = Math.max.apply(null, mt.buckets.concat([1]));
      html += '<div class="bui-cloud-panel"><div class="bui-ai-h">弹幕时间分布 <span class="hint">点击柱子可筛选该时段弹幕；粉色为密度峰值桶</span></div>'
        + '<div class="bui-dm-chart">' + mt.buckets.map(function (c, i) {
          var active = st.bucketFilter === i;
          return '<button type="button" class="bui-dm-col' + (i === mt.peakBucket ? ' peak' : '') + (active ? ' active' : '') + '" data-bucket="' + i + '" title="' + BUI.fmtClockMs(i * mt.bucketSec * 1000) + '–' + BUI.fmtClockMs((i + 1) * mt.bucketSec * 1000) + '：' + c + ' 条">'
            + '<span class="bui-dm-col-n">' + (c || '') + '</span><span class="bui-dm-col-bar" style="height:' + Math.max(3, Math.round(c / maxB * 110)) + 'px"></span><span class="bui-dm-col-t">' + BUI.fmtClockMs(i * mt.bucketSec * 1000) + '</span></button>';
        }).join('') + '</div></div>';

      html += '<div class="bui-dm-cloud-grid"><div class="bui-cloud-panel"><div class="bui-ai-h">弹幕词云 <span class="hint">点击词语直接筛选弹幕</span></div>' + BUI.wordCloudHtml(st.freq, 'danmaku') + '</div>'
        + '<div class="bui-cloud-panel"><div class="bui-ai-h">高频词 Top 10 <button type="button" class="btn ghost sm" style="float:right" data-dm-act="copy-top">复制</button></div><ol class="bui-dm-top">' + st.freq.slice(0, 10).map(function (w) { return '<li>' + esc(w.word) + '<span>' + w.count + ' 次</span></li>'; }).join('') + '</ol></div></div>';

      html += '<div class="bui-dm-filter-bar"><input class="vsearch" id="buiDmSearch" type="search" placeholder="筛选弹幕关键词…" value="' + esc(st.filterQ) + '" autocomplete="off">'
        + '<button type="button" class="btn ghost sm' + (st.peakOnly ? ' on' : '') + '" data-dm-act="peak">' + (st.peakOnly ? '取消峰值筛选' : '只看峰值区间') + '</button>'
        + (st.bucketFilter != null ? '<button type="button" class="btn ghost sm" data-dm-act="clear-bucket">清除时段筛选（' + BUI.fmtClockMs(st.bucketFilter * mt.bucketSec * 1000) + '）</button>' : '')
        + '<span class="count" id="buiDmFilterCount">' + filterEntries().length + ' 条</span></div>';

      html += '<div class="bui-dm-list" id="buiDmListWrap">' + renderListHtml() + '</div>';

      html += '<div class="bui-act-row" style="margin-top:12px"><span class="count">导出弹幕：</span><button type="button" class="btn ghost sm" data-dm-act="exp-xml">XML</button><button type="button" class="btn ghost sm" data-dm-act="exp-json">JSON</button><button type="button" class="btn ghost sm" data-dm-act="exp-txt">TXT</button><button type="button" class="btn ghost sm" data-dm-act="exp-ass">ASS 字幕</button></div>';
      m.body.innerHTML = html;
    }

    runFetch();
  };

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
