/* bilibili-up-insight · 字幕阅读器（时间轴 / 文稿 / 纯文本 / AI 总结 / 风格词云 / 本地语音轨） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var cur = null;

  BUI.openSubtitle = function (bvid, opts) {
    opts = opts || {};
    var m = BUI.openModal({
      size: 'xl',
      titleHtml: '<span>字幕阅读器</span>',
      html: '<div class="bui-sub-loading"><span class="spinner"></span> 正在读取视频与字幕信息…</div>',
      onClose: function () { if (cur && cur.modal === m) cur = null; },
    });
    var st = {
      modal: m, bvid: bvid, info: null, cid: 0, pageIdx: 0,
      tracks: [], track: null, entry: null, cues: [],
      tab: opts.tab || 'timeline', view: 'text',
      loading: false, error: '', aiLoading: false, aiError: '', aiSummary: null, aiAutoTried: false,
    };
    cur = st;

    st.loadAll = async function () {
      st.loading = true; st.error = ''; renderShell();
      try {
        st.info = await BUI.getVideoInfo(bvid);
        st.cid = opts.cid || st.info.cid;
        var pi = st.info.pages.findIndex(function (p) { return p.cid === st.cid; });
        st.pageIdx = pi >= 0 ? pi : 0;
        if (!opts.cid && st.info.pages.length > 1 && opts.page) {
          st.pageIdx = Math.max(0, Math.min(st.info.pages.length - 1, opts.page - 1));
          st.cid = st.info.pages[st.pageIdx].cid;
        }
        await loadTracks(st);
      } catch (e) {
        st.error = (e && e.message) || String(e);
      }
      st.loading = false;
      renderShell();
    };

    st.setTab = function (tab) {
      st.tab = tab;
      renderShell();
      if (tab === 'ai' && !st.aiSummary && !st.aiLoading && !st.aiAutoTried) {
        st.aiAutoTried = true;
        loadAiSummary(st, false);
      }
    };

    m.body.addEventListener('click', function (e) {
      var t = e.target.closest('[data-sub-tab]');
      if (t) { st.setTab(t.getAttribute('data-sub-tab')); return; }
      var actEl = e.target.closest('[data-sub-act]');
      if (actEl) {
        var act = actEl.getAttribute('data-sub-act');
        if (act === 'refresh') reloadCurrentTrack(true);
        else if (act === 'asr') BUI.openAsrModal({ bvid: st.bvid, cid: st.cid, title: pageTitle(st), pic: st.info && st.info.pic }, function () { afterLocalAsr(st); });
        else if (act === 'copy-full') copyAll(st, 'full');
        else if (act === 'copy-script') copyAll(st, 'script');
        else if (act === 'export-srt') BUI.downloadText(BUI.buildSrt(st.cues), BUI.safeFileName(pageTitle(st)) + '.srt', 'application/x-subrip');
        else if (act === 'export-txt') BUI.downloadText(st.cues.map(function (c) { return c.content; }).join('\n'), BUI.safeFileName(pageTitle(st)) + '_字幕.txt');
        else if (act === 'export-txt-timeline') BUI.downloadText(st.cues.map(function (c) { return '[' + BUI.fmtClockMs(c.from * 1000) + '] ' + c.content; }).join('\n'), BUI.safeFileName(pageTitle(st)) + '_时间轴字幕.txt');
        else if (act === 'export-ass') BUI.downloadText(BUI.buildAss(st.cues, pageTitle(st)), BUI.safeFileName(pageTitle(st)) + '.ass', 'text/plain');
        else if (act === 'export-script') {
          var sc = BUI.buildSubtitleScript(st.cues);
          BUI.downloadText(pageTitle(st) + '\n\n' + sc.text, BUI.safeFileName(pageTitle(st)) + '_文稿.txt');
        }
        else if (act === 'ai-retry') { BUI.aiCacheRemove(st.bvid, st.track ? st.track.lan : ''); st.aiError = ''; loadAiSummary(st, true); }
        else if (act === 'ai-copy') {
          var s = st.aiSummary;
          var txt = formatAiText(s, pageTitle(st));
          copyText(txt).then(function (ok) { toast(ok ? '已复制 AI 总结' : '复制失败'); });
        }
        else if (act === 'style-copy') copyStyle(st);
        else if (act === 'open-subtool') window.open(subtitleUrl(st.bvid), '_blank', 'noopener');
        return;
      }
      var cueEl = e.target.closest('[data-cue-from]');
      if (cueEl) {
        var from = Number(cueEl.getAttribute('data-cue-from'));
        BUI.previewSeek({ bvid: st.bvid, cid: st.cid, title: pageTitle(st), owner: st.info ? st.info.owner : '', pic: st.info ? st.info.pic : '', duration: st.info ? st.info.duration : 0 }, from);
      }
    });

    m.body.addEventListener('change', function (e) {
      if (e.target.id === 'buiSubTrackSel' && st) {
        var key = e.target.value;
        var all = allTracksList(st);
        var found = all.find(function (t) { return trackKey(t) === key; });
        if (found) { st.track = found; loadCurrentTrack(false); }
      } else if (e.target.id === 'buiSubPageSel' && st) {
        var idx = Number(e.target.value) || 0;
        st.pageIdx = idx; st.cid = st.info.pages[idx].cid;
        st.aiSummary = null; st.aiAutoTried = false; st.aiError = '';
        loadTracks(st).then(renderShell);
      }
    });

    st.loadAll();
  };

  function pageTitle(st) {
    if (!st.info) return st.bvid;
    if (st.info.pages.length > 1 && st.info.pages[st.pageIdx]) return st.info.title + ' P' + st.info.pages[st.pageIdx].page + ' ' + st.info.pages[st.pageIdx].part;
    return st.info.title;
  }

  function trackKey(t) { return t.lan; }
  function allTracksList(st) {
    var locals = BUI.listLocalAsrTracks(st.bvid).filter(function (t) { return t.cid === st.cid || !t.cid; });
    var localOpts = locals.map(function (t) { return { lan: t.lan, lanDoc: t.lanDoc + '（本地缓存）', url: '', local: true }; });
    return localOpts.concat(st.tracks || []);
  }

  async function loadTracks(st) {
    if (!state.login) {
      st.tracks = [];
      st.error = 'need-login';
      return;
    }
    var sub = await BUI.getPlayerSubInfo(st.bvid, st.cid);
    st.needLogin = sub.needLogin;
    st.tracks = sub.tracks;
    var list = allTracksList(st);
    var best = list.find(function (t) { return t.lan === 'ai-zh'; }) || list.find(function (t) { return t.lan && t.lan.indexOf('zh') === 0; }) || list[0];
    if (st.track) {
      var keep = list.find(function (t) { return t.lan === st.track.lan; });
      st.track = keep || best;
    } else st.track = best;
    await loadCurrentTrack(false);
  }

  async function reloadCurrentTrack(force) { await loadCurrentTrack(force); renderShell(); }

  async function loadCurrentTrack(force) {
    var st = cur;
    if (!st || !st.track) { renderShell(); return; }
    st.loading = true; st.error = ''; st.entry = null; st.cues = [];
    renderShell();
    try {
      var t = st.track;
      if (t.local || String(t.lan).indexOf('local-') === 0) {
        var hit = BUI.getCachedCues(st.bvid, t.lan);
        if (!hit) throw new Error('本地语音识别字幕不存在，请重新运行本地转字幕');
        st.entry = hit; st.cues = hit.cues;
      } else {
        var entry = await BUI.loadSubtitleTrack(st.bvid, st.cid, Object.assign({ title: pageTitle(st), pic: st.info && st.info.pic }, t), force, null);
        st.entry = entry; st.cues = entry.cues || [];
      }
      st.aiSummary = BUI.aiCacheGet(st.bvid, st.track.lan);
      st.aiAutoTried = false; st.aiError = '';
    } catch (e) {
      st.error = (e && e.message) || String(e);
      st.cues = [];
    }
    st.loading = false;
    renderShell();
    if (st.tab === 'ai' && st.cues.length && !st.aiSummary && !st.aiAutoTried) {
      st.aiAutoTried = true;
      loadAiSummary(st, false);
    }
  }

  function afterLocalAsr(st) {
    var hit = BUI.getCachedCues(st.bvid, 'local-sensevoice');
    if (hit) {
      st.track = { lan: 'local-sensevoice', lanDoc: '本地语音识别', url: '', local: true };
      st.entry = hit; st.cues = hit.cues;
      st.tab = 'timeline'; st.error = '';
      renderShell();
      toast('本地语音字幕已生成（' + hit.cues.length + ' 条）');
    }
  }

  async function loadAiSummary(st, force) {
    if (st.aiLoading) return;
    if (!st.track) return;
    if (st.track.local || String(st.track.lan).indexOf('local-') === 0) {
      st.aiError = 'AI 总结由服务端拉取 B 站字幕生成，仅支持 B 站官方字幕轨；本地语音轨可使用「文稿」或「风格分析」。';
      renderShell();
      return;
    }
    if (!state.login) { st.aiError = 'AI 总结需要登录 B 站账号（点击右上角头像扫码登录）'; renderShell(); return; }
    st.aiLoading = true; st.aiError = '';
    renderShell();
    try {
      var res = await fetch(WORKER_BASE + '/ai/summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-bili-cookie': cookieHeader() },
        body: JSON.stringify({ bvid: st.bvid, cid: st.cid, lan: st.track.lan }),
      });
      var j = await res.json();
      if (!j || j.code !== 0 || !j.data) {
        var msg = (j && j.message) || ('HTTP ' + res.status);
        if (res.status === 401) msg += '（请先扫码登录）';
        throw new Error(msg);
      }
      BUI.aiCacheSet(st.bvid, st.track.lan, j.data);
      if (cur === st) { st.aiSummary = Object.assign({ createdAt: Date.now() }, j.data); st.aiError = ''; }
    } catch (e) {
      if (cur === st) st.aiError = (e && e.message) || String(e);
    }
    st.aiLoading = false;
    if (cur === st) renderShell();
  }

  function formatAiText(s, title) {
    var L = [];
    if (title) { L.push(title); L.push(''); }
    if (s.tldr) { L.push('一句话总结'); L.push(s.tldr); }
    if (s.points && s.points.length) { L.push('', '核心要点'); s.points.forEach(function (p, i) { L.push((i + 1) + '. ' + p); }); }
    if (s.chapters && s.chapters.length) { L.push('', '章节时间线'); s.chapters.forEach(function (c) { L.push((c.time + ' ' + c.title).trim()); }); }
    if (s.keywords && s.keywords.length) { L.push('', '关键词：' + s.keywords.join('、')); }
    return L.join('\n').trim();
  }

  function copyAll(st, mode) {
    var txt = mode === 'script' ? BUI.buildSubtitleScript(st.cues).text : st.cues.map(function (c) { return c.content; }).join('\n');
    copyText(txt).then(function (ok) { toast(ok ? '已复制到剪贴板（' + txt.length + ' 字符）' : '复制失败，请手动选择复制'); });
  }

  function copyStyle(st) {
    var a = analyzeCues(st.cues);
    var words = BUI.extractWordFreq(st.cues.map(function (c) { return c.content; }), 12).map(function (w) { return w.word + '（' + w.count + '）'; }).join('、');
    var txt = '《' + pageTitle(st) + '》字幕风格：共 ' + a.nCues + ' 条字幕，平均每条 ' + a.avgChars.toFixed(1) + ' 字（中位 ' + a.medianChars + '，P90 ' + a.p90Chars + '），语速 ' + a.cps.toFixed(2) + ' 字/秒（约 ' + Math.round(a.cps * 60) + ' 字/分钟），密度 ' + a.cuesPerMin.toFixed(1) + ' 条/分钟，条间停顿 ' + a.avgGap.toFixed(2) + ' 秒。' + (words ? ' 高频词：' + words : '');
    copyText(txt).then(function (ok) { toast(ok ? '已复制风格摘要' : '复制失败'); });
  }

  function renderShell() {
    var st = cur;
    if (!st || st.modal.isClosed()) return;
    var b = st.modal.body;
    var head = '';
    if (st.info) {
      var pageOpts = st.info.pages.map(function (p, i) {
        return '<option value="' + i + '"' + (i === st.pageIdx ? ' selected' : '') + '>P' + p.page + ' ' + esc(p.part || ('第' + p.page + 'P')) + '（' + fmtSec(p.duration) + '）</option>';
      }).join('');
      var trackOpts = allTracksList(st).map(function (t) {
        return '<option value="' + esc(trackKey(t)) + '"' + (st.track && trackKey(st.track) === trackKey(t) ? ' selected' : '') + '>' + esc(t.lanDoc || t.lan) + '</option>';
      }).join('');
      head = '<div class="bui-sub-meta">'
        + '<a class="bui-sub-vtitle" href="https://www.bilibili.com/video/' + esc(st.bvid) + '" target="_blank" rel="noopener">' + esc(pageTitle(st)) + '</a>'
        + '<div class="bui-sub-meta-sub">' + esc(st.bvid) + ' · ' + esc(st.info.owner || '') + ' · 时长 ' + fmtSec(st.info.duration) + (st.info.pages.length > 1 ? ' · 共 ' + st.info.pages.length + ' P' : '') + '</div></div>'
        + '<div class="bui-sub-toolbar">'
        + (st.info.pages.length > 1 ? '<select class="sel" id="buiSubPageSel">' + pageOpts + '</select>' : '')
        + '<select class="sel" id="buiSubTrackSel" aria-label="字幕轨选择"' + (!trackOpts ? ' disabled' : '') + '>' + (trackOpts || '<option>暂无字幕轨</option>') + '</select>'
        + '<button type="button" class="btn ghost sm" data-sub-act="refresh"' + (st.loading || !st.track || st.track.local ? ' disabled' : '') + '>刷新字幕</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="asr" title="下载音频并在本机浏览器离线识别，生成独立语音字幕轨">本地转字幕</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="open-subtool">更多格式导出 ↗</button>'
        + '</div>';
    }

    if (st.loading && !st.info) { b.innerHTML = '<div class="bui-sub-loading"><span class="spinner"></span> 正在读取视频与字幕信息…</div>'; return; }

    var bodyHtml = '';
    if (st.error === 'need-login') {
      bodyHtml = '<div class="bui-empty-box"><p>B 站字幕列表仅在登录后可取（官方字幕与 AI 字幕均需登录态）。</p><p class="hint">登录凭证只保存在本浏览器 localStorage，中继仅做只读转发。</p><button type="button" class="btn" id="buiSubLoginBtn" style="margin-top:10px">扫码登录 B 站</button></div>';
      b.innerHTML = head + bodyHtml;
      $('buiSubLoginBtn').addEventListener('click', function () { openLogin('字幕阅读器需要登录 B 站：字幕列表仅在登录后可取'); });
      return;
    }
    if (st.error && !st.loading) {
      bodyHtml += '<div class="warn-box" style="margin-top:10px">' + esc(st.error) + '</div>';
    }
    if (st.loading) {
      bodyHtml += '<div class="bui-sub-loading"><span class="spinner"></span> 正在拉取字幕内容…</div>';
    } else if (st.track && st.cues.length) {
      // 字幕覆盖率提示
      var lastTo = st.cues[st.cues.length - 1].to || 0;
      var durSec = st.info.duration || (st.info.pages[st.pageIdx] && st.info.pages[st.pageIdx].duration) || 0;
      if (durSec > 60 && lastTo < durSec * 0.55) {
        bodyHtml += '<div class="bui-warn-bar">字幕可能不全：字幕最晚只到 <b>' + fmtSec(lastTo) + '</b>（视频总长 ' + fmtSec(durSec) + '），可能是原视频未生成完整 AI 字幕。可尝试点上方「本地转字幕」离线识别完整音频。</div>';
      } else if (st.track.local) {
        bodyHtml += '<div class="bui-ok-bar">当前为「本地语音识别」字幕轨（共 ' + st.cues.length + ' 条），在浏览器本机离线生成，未上传音频。</div>';
      }

      var tabs = [['timeline', '时间轴'], ['script', '文稿'], ['text', '纯文本'], ['ai', 'AI 总结'], ['style', '风格分析']];
      bodyHtml += '<div class="bui-tabs sub-tabs">' + tabs.map(function (t) {
        return '<button type="button" class="bui-tab' + (st.tab === t[0] ? ' active' : '') + '" data-sub-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div><div class="bui-sub-view">';

      if (st.tab === 'timeline') {
        bodyHtml += '<div class="bui-act-row"><button type="button" class="btn sm" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-txt-timeline">导出带时间 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button><span class="hint">点任意一句可用音频播放器从该句起试听</span></div>';
        bodyHtml += '<div class="bui-cue-list">' + st.cues.map(function (c) {
          return '<div class="bui-cue" data-cue-from="' + (Number(c.from) || 0).toFixed(2) + '" title="从 ' + fmtSec(c.from) + ' 起播放音频"><span class="bui-cue-ts">' + BUI.fmtClockMs((c.from || 0) * 1000) + '</span><span class="bui-cue-txt">' + esc(c.content) + '</span></div>';
        }).join('') + '</div>';
      } else if (st.tab === 'script') {
        var sc = BUI.buildSubtitleScript(st.cues);
        bodyHtml += '<div class="bui-act-row"><button type="button" class="btn sm" data-sub-act="copy-script">复制文稿</button><button type="button" class="btn ghost sm" data-sub-act="export-script">导出文稿 TXT</button><span class="hint">' + sc.paragraphs.length + ' 个自然段 · 约 ' + fmtExact(sc.charCount) + ' 字 · 已去除 ' + sc.removedFillerCount + ' 条独立语气词、自动补标点与分段</span></div>';
        bodyHtml += '<div class="bui-script-box">' + sc.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>';
      } else if (st.tab === 'text') {
        bodyHtml += '<div class="bui-act-row"><button type="button" class="btn sm" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-txt">导出 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button><span class="hint">共 ' + st.cues.length + ' 条字幕</span></div>';
        bodyHtml += '<div class="bui-text-plain">' + st.cues.map(function (c) { return esc(c.content); }).join('<br>') + '</div>';
      } else if (st.tab === 'ai') {
        bodyHtml += renderAiView(st);
      } else if (st.tab === 'style') {
        bodyHtml += renderStyleView(st);
      }
      bodyHtml += '</div>';
    } else if (st.track && !st.cues.length && !st.loading) {
      bodyHtml += '<div class="empty-note" style="margin-top:16px">这条字幕轨内容为空，可在上方切换其他语言字幕轨，或点「本地转字幕」用语音识别生成。</div>';
    }

    b.innerHTML = head + bodyHtml;
  }

  function renderAiView(st) {
    var s = st.aiSummary;
    var html = '';
    if (st.aiLoading) {
      return '<div class="bui-sub-loading"><span class="spinner"></span> 正在生成 AI 总结（服务端拉取字幕并调用 GLM 模型，约 5–20 秒）…</div><p class="hint" style="text-align:center;margin-top:6px">生成后按视频与字幕轨缓存在本浏览器，重复打开不再消耗额度</p>';
    }
    if (st.aiError) {
      return '<div class="warn-box">' + esc(st.aiError) + '</div><div style="margin-top:10px;display:flex;gap:8px"><button type="button" class="btn sm" data-sub-act="ai-retry">重试生成</button>' + (st.aiError.indexOf('登录') >= 0 ? '<button type="button" class="btn ghost sm" onclick="openLogin(\'AI 总结需要登录 B 站账号\')">扫码登录</button>' : '') + '</div>';
    }
    if (!s) {
      return '<div class="bui-empty-box"><p>尚未生成这条字幕轨的 AI 总结</p><button type="button" class="btn sm" data-sub-act="ai-retry" style="margin-top:8px">立即生成</button></div>';
    }
    html += '<div class="bui-act-row" style="margin-bottom:8px"><button type="button" class="btn sm" data-sub-act="ai-copy">复制总结</button><button type="button" class="btn ghost sm" data-sub-act="ai-retry">重新生成</button>' + (s.createdAt ? '<span class="hint">生成于 ' + new Date(s.createdAt).toLocaleString('zh-CN') + '</span>' : '') + '</div>';
    if (s.tldr) html += '<div class="bui-ai-tldr"><div class="bui-ai-h">一句话总结</div><div class="bui-ai-tldr-t">' + esc(s.tldr) + '</div></div>';
    if (s.points && s.points.length) {
      html += '<div class="bui-ai-block"><div class="bui-ai-h">核心要点</div><ul class="bui-ai-points">' + s.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></div>';
    }
    if (s.chapters && s.chapters.length) {
      html += '<div class="bui-ai-block"><div class="bui-ai-h">章节时间线 <span class="hint">点章节可用音频跳转播放</span></div><div class="bui-ai-chs">' + s.chapters.map(function (c) {
        var sec = parseDurSec(c.time);
        return '<div class="bui-ai-ch" data-cue-from="' + sec + '"><span class="bui-ai-ch-t">' + esc(c.time) + '</span><span>' + esc(c.title) + '</span></div>';
      }).join('') + '</div></div>';
    }
    if (s.keywords && s.keywords.length) {
      html += '<div class="bui-ai-block"><div class="bui-ai-h">关键词</div><div class="bui-kw-chips">' + s.keywords.map(function (k) { return '<span class="bui-kw">' + esc(k) + '</span>'; }).join('') + '</div></div>';
    }
    return html;
  }

  function renderStyleView(st) {
    var a = analyzeCues(st.cues);
    var html = '<div class="bui-act-row" style="margin-bottom:12px"><button type="button" class="btn sm" data-sub-act="style-copy">复制风格摘要</button><span class="hint">' + esc(buildStyleFp(a)) + '</span></div>';
    html += '<div class="kpi-grid">'
      + kpi('字幕条数', fmtExact(a.nCues), '条', '共 ' + fmtExact(a.totalChars) + ' 个有效字')
      + kpi('平均字数', a.avgChars.toFixed(1), '字', '中位数 ' + a.medianChars + ' 字')
      + kpi('字数 P90', String(a.p90Chars), '字', '90% 的字幕不超过该长度')
      + kpi('语速', a.cps.toFixed(2), '字/秒', '约 ' + Math.round(a.cps * 60) + ' 字/分钟')
      + kpi('字幕密度', a.cuesPerMin.toFixed(1), '条/分钟', '平均每条约 ' + a.avgCueDur.toFixed(2) + ' 秒')
      + kpi('条间停顿', a.avgGap.toFixed(2), '秒', '相邻字幕平均间隔')
      + '</div>';
    var freq = BUI.extractWordFreq(st.cues.map(function (c) { return c.content; }), 28);
    html += '<div class="bui-cloud-panel"><div class="bui-ai-h">字幕词云 <span class="hint">自动过滤常见虚词与口头禅，按字号区分权重</span></div>' + BUI.wordCloudHtml(freq) + '</div>';
    if (freq.length) {
      var top10 = freq.slice(0, 10), maxC = top10[0].count || 1;
      html += '<div class="bui-cloud-panel"><div class="bui-ai-h">高频词 Top 10</div><div class="dist-list">' + top10.map(function (w, i) {
        return '<div class="dist-row"><span class="dist-label">' + (i + 1) + '. ' + esc(w.word) + '</span><span class="dist-bar"><i style="width:' + Math.round(w.count / maxC * 100) + '%"></i></span><span class="dist-val">' + w.count + ' 次</span></div>';
      }).join('') + '</div></div>';
    }
    return html;
  }
})();
