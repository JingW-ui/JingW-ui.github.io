/* bilibili-up-insight · 字幕提取独立页面（时间轴 / 文稿 / 纯文本 / AI 总结 / 风格词云 / 内嵌本地语音转写 / 音频下载 / 多格式导出） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_SUB_RECENT = 'bui-sub-recent-v1';
  var cur = null;

  function extractBv(s) {
    return BUI.extractBv ? BUI.extractBv(s) : '';
  }
  function openSubFromInput(raw) {
    var p = BUI.parseVideoInput ? BUI.parseVideoInput(raw) : Promise.resolve({ bvid: extractBv(raw), page: 0 });
    p.then(function (r) {
      if (!r || !r.bvid) { toast('请输入有效的 BV 号、av 号或 B 站视频链接'); return; }
      BUI.openSubtitle(r.bvid, { page: r.page || 0 });
    }).catch(function (e) {
      toast((e && e.message) || '视频链接解析失败，请检查后重试');
    });
  }

  function getSubRecent() {
    var arr = BUI.lsGet(LS_SUB_RECENT, []);
    return Array.isArray(arr) ? arr : [];
  }
  function pushSubRecent(info) {
    if (!info || !info.bvid) return;
    var arr = getSubRecent().filter(function (x) { return x.bvid !== info.bvid; });
    arr.unshift({ bvid: info.bvid, title: info.title || info.bvid, pic: info.pic || '', owner: (info.owner && info.owner.name) || info.owner || '', ts: Date.now() });
    BUI.lsSet(LS_SUB_RECENT, arr.slice(0, 12));
  }

  function toolHeadHtml(kind, bvid, subText) {
    var title = kind === 'subtitle' ? '字幕提取' : '弹幕分析';
    var ph = '换个 BV/av 号 / 视频链接回车' + (kind === 'subtitle' ? '提取字幕' : '分析弹幕');
    var href = kind === 'subtitle' ? ('#subtitle/' + encodeURIComponent(bvid)) : ('#danmaku/' + encodeURIComponent(bvid));
    var ico = kind === 'subtitle'
      ? '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3.5" stroke="currentColor" stroke-width="1.8"/><path d="M7 14.5h4.2M13.6 14.5h3.4M7 10h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true"><path d="M4 6.5h16v11H4z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 10.5h8M8 14h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    return '<div class="btp-head">'
      + '<div class="btp-title-box"><span class="btp-title-ico">' + ico + '</span><div class="btp-title-text"><h1 class="btp-title">' + title + '</h1>' + (subText ? '<span class="btp-sub">' + esc(subText) + '</span>' : '') + '</div></div>'
      + (bvid ? ('<div class="btp-jump"><input type="text" id="' + (kind === 'subtitle' ? 'buiSubJumpInput' : 'buiDmJumpInput') + '" placeholder="' + ph + '" autocomplete="off" spellcheck="false">'
        + '<button type="button" class="btn sm" data-sub-act="jump-bv" data-jump-kind="' + kind + '">' + (kind === 'subtitle' ? '提取字幕' : '分析弹幕') + '</button>'
        + '<a class="btp-newwin" href="' + esc(href) + '" target="_blank" rel="noopener">新窗口打开 ↗</a>'
        + '</div>') : '')
      + '</div>';
  }

  function subSkelCardHtml(statusText) {
    return '<div class="btp-vcard bui-sub-skel-card" aria-hidden="true">'
      + '<span class="bui-sub-sk-cover bui-sk-shimmer"></span>'
      + '<div class="btp-vinfo bui-sub-skel-info">'
      + (statusText ? '<div class="bui-inline-status bui-sub-skel-status" role="status" aria-live="polite"><span class="spinner"></span><span>' + esc(statusText) + '</span></div>' : '')
      + '<span class="bui-sub-sk-line w1 bui-sk-shimmer"></span>'
      + '<span class="bui-sub-sk-line w2 bui-sk-shimmer"></span>'
      + '<div class="bui-sub-sk-meta"><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span></div>'
      + '</div></div>';
  }

  function subCueSkelHtml() {
    var ws = ['w1', 'w2', 'w3', 'w2', 'w1', 'w3'];
    return '<div class="bui-sub-skel-list" aria-hidden="true">' + ws.map(function (w) {
      return '<div class="bui-sub-skel-row"><span class="bui-sub-sk-time bui-sk-shimmer"></span><span class="bui-sub-sk-cue ' + w + ' bui-sk-shimmer"></span></div>';
    }).join('') + '</div>';
  }

  function subAiSkelHtml(local) {
    var status = local ? '正在用 GLM 总结本地字幕…' : '正在拉取字幕并生成总结…';
    var note = local ? '首选 GLM 生成，失败自动降级为浏览器本地离线摘要' : '生成后按视频与字幕轨缓存，重复打开不再消耗额度';
    return '<div class="sub-panel sub-ai-panel sub-ai-skel">'
      + '<div class="sub-panel-head sub-ai-head"><span class="sub-ai-meta bui-ai-loading-hint" role="status" aria-live="polite"><span class="spinner"></span>' + status + '</span></div>'
      + '<div class="bui-ai-tldr bui-ai-skel-tldr" aria-hidden="true"><div class="bui-ai-label">一句话总结</div>'
      + '<span class="bui-ai-sk-line w1 bui-sk-shimmer"></span><span class="bui-ai-sk-line w2 bui-sk-shimmer"></span></div>'
      + '<div class="sub-ai-grid" aria-hidden="true">'
      + '<div class="sub-ai-card"><div class="bui-ai-h">核心要点</div><div class="bui-ai-sk-rows"><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span></div></div>'
      + '<div class="sub-ai-card"><div class="bui-ai-h">章节时间线</div><div class="bui-ai-sk-rows"><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span><span class="bui-sk-shimmer"></span></div></div>'
      + '</div>'
      + '<p class="hint bui-ai-skel-note">' + esc(note) + '</p></div>';
  }

  BUI.renderSubtitleLanding = function (opts) {
    opts = opts || {};
    cur = null;
    var root = $('page-subtitle');
    if (!root) return;
    ensureSubRootBound(root);
    if (!BUI.getCurTab || BUI.getCurTab() !== 'subtitle') {
      BUI.switchTab('subtitle', { bvid: '', fromRoute: opts.fromRoute, scrollTop: false });
    }
    var rec = getSubRecent();
    var html = '';
    html += '<div class="btp-body"><div class="btp-landing">';
    if (rec.length) {
      html += '<button type="button" class="btp-land-tip" data-top-search-focus>在顶部搜索框输入 BV 号提取新的字幕 ↑</button>';
      html += '<div class="btp-recent-wrap"><div class="btp-recent-head"><h3>最近提取过字幕的视频</h3><span>' + rec.length + ' 条</span></div><div class="btp-recent-grid">' + rec.map(function (r) {
        var pic = picUrl(r.pic || '');
        return '<div class="btp-rcard" data-sub-open="' + esc(r.bvid) + '" role="button" tabindex="0" title="' + esc(r.title) + '">'
          + (pic ? '<img class="btp-rcard-img" loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.style.visibility=&quot;hidden&quot;">' : '<div class="btp-rcard-img"></div>')
          + '<div class="btp-rcard-t">' + esc(r.title) + '</div></div>';
      }).join('') + '</div></div>';
    } else {
      html += '<div class="btp-land-empty"><button type="button" class="btp-land-empty-btn" data-top-search-focus>在顶部搜索框粘贴 BV/av 号或视频链接，开始提取字幕 ↑</button></div>';
    }
    html += '</div></div>';
    root.innerHTML = html;
  };

  BUI.openSubtitle = async function (bvid, opts) {
    opts = Object.assign({}, opts || {});
    var parsed = BUI.parseVideoInput ? await BUI.parseVideoInput(bvid) : { bvid: extractBv(bvid), page: 0 };
    bvid = parsed.bvid;
    if (!bvid) { BUI.renderSubtitleLanding(opts); return; }
    if (!opts.page && parsed.page) opts.page = parsed.page;
    var root = $('page-subtitle');
    if (!root) return;

    BUI.switchTab('subtitle', { bvid: bvid, fromRoute: opts._fromRoute, scrollTop: opts.scrollTop !== false });
    ensureSubRootBound(root);
    var wantTab = opts.tab === 'asr' ? 'timeline' : (opts.tab || 'timeline');
    var forceLocal = !!opts.forceLocal || opts.tab === 'asr';
    var wantPageIdx = opts.page ? Math.max(0, Number(opts.page) - 1) : null;

    if (cur && cur.bvid === bvid && (!opts.cid || cur.cid === Number(opts.cid)) && (wantPageIdx == null || cur.pageIdx === wantPageIdx) && root.innerHTML) {
      if (opts.track && cur.track && cur.track.lan !== opts.track) {
        var ft = allTracksList(cur).find(function (t) { return trackKey(t) === opts.track; });
        if (ft) { cur.track = ft; if (wantTab) cur.tab = wantTab; loadCurrentTrack(cur, false); return; }
      }
      if (wantTab && wantTab !== cur.tab) cur.setTab(wantTab);
      else renderShell();
      return;
    }
    if (cur && cur.bvid !== bvid && BUI.inlineAsr && BUI.inlineAsr.state.running) BUI.inlineAsr.cancel();

    var st = {
      root: root, bvid: bvid, info: null, cid: 0, pageIdx: 0,
      tracks: [], track: null, entry: null, cues: [],
      tab: wantTab, requestedTab: wantTab, forceLocal: forceLocal, view: 'text', optsTrack: opts.track || '',
      autoAsr: false, autoAsrStarted: false,
      cueQuery: '', loading: false, error: '', aiLoading: false, aiError: '', aiSummary: null, aiAutoTried: false,
      audioDl: null, loadSeq: 0, trackSeq: 0,
    };
    cur = st;
    root.innerHTML = toolHeadHtml('subtitle', bvid, '自动提取并展示视频字幕') + '<div class="btp-body">' + subSkelCardHtml('正在读取视频与字幕信息…') + '</div>';

    st.loadAll = async function () {
      st.loading = true; st.error = ''; renderShell();
      try {
        st.info = await BUI.getVideoInfo(bvid);
        if (cur !== st) return;
        st.cid = opts.cid || st.info.cid;
        var pi = st.info.pages.findIndex(function (p) { return p.cid === st.cid; });
        st.pageIdx = pi >= 0 ? pi : 0;
        if (!opts.cid && st.info.pages.length > 1 && opts.page) {
          st.pageIdx = Math.max(0, Math.min(st.info.pages.length - 1, opts.page - 1));
          st.cid = st.info.pages[st.pageIdx].cid;
        }
        pushSubRecent(st.info);
        await loadTracks(st);
      } catch (e) {
        if (cur !== st) return;
        st.error = (e && e.message) || String(e);
      }
      if (cur !== st) return;
      st.loading = false;
      renderShell();
    };

    st.setTab = function (tab) {
      if (cur !== st) return;
      if (tab === 'asr') tab = 'timeline';
      st.tab = tab;
      renderShell();
      if (tab === 'ai' && !st.aiAutoTried && aiNeedsLoad(st)) {
        st.aiAutoTried = true;
        loadAiSummary(st, !!st.aiSummary);
      }
    };

    st.loadAll();
  };

  function isLocalTrackLan(lan) { return String(lan || '').indexOf('local-') === 0; }
  function isLocalTrackObj(t) { return !!(t && (t.local || isLocalTrackLan(t.lan))); }

  /* ================= AI 总结归一化：兼容服务端把模型 JSON 原文塞进 tldr 的情况 ================= */
  function decodeAiJsonString(seg) {
    try { return JSON.parse('"' + String(seg || '').replace(/\r?\n/g, '\\n') + '"'); }
    catch (e) { return String(seg || '').replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\'); }
  }

  function tryParseAiJson(text) {
    if (typeof text !== 'string') return null;
    var t = text.replace(/^\uFEFF/, '').trim();
    if (!t) return null;
    t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    var list = [t];
    var a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a >= 0 && b > a) list.push(t.slice(a, b + 1));
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      try {
        var o = JSON.parse(s);
        if (o && typeof o === 'object' && !Array.isArray(o)) return o;
      } catch (e) { /* 尝试修复尾逗号 */ }
      try {
        var o2 = JSON.parse(s.replace(/,\s*([}\]])/g, '$1'));
        if (o2 && typeof o2 === 'object' && !Array.isArray(o2)) return o2;
      } catch (e2) { /* 下一个候选 */ }
    }
    return null;
  }

  function looseAiSummary(text) {
    if (typeof text !== 'string' || text.indexOf('{') < 0) return null;
    var out = {};
    var tm = text.match(/"tldr"\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (tm) out.tldr = decodeAiJsonString(tm[1]);
    function pickArray(key) {
      var m = text.match(new RegExp('"' + key + '"\\s*:\\s*\\[([\\s\\S]*?)(?:\\]\\s*,\\s*"|\\]\\s*}|$)'));
      if (!m) return [];
      var arr = [], re = /"((?:\\.|[^"\\])*)"/g, mm;
      while ((mm = re.exec(m[1]))) arr.push(decodeAiJsonString(mm[1]));
      return arr;
    }
    var pts = pickArray('points');
    if (pts.length) out.points = pts;
    var kws = pickArray('keywords');
    if (kws.length) out.keywords = kws;
    return (out.tldr || pts.length) ? out : null;
  }

  function normalizeAiPoints(v) {
    if (v == null) return [];
    if (typeof v === 'string') v = v.split(/\r?\n+/);
    if (!Array.isArray(v)) v = [v];
    var out = [];
    v.forEach(function (item) {
      var txt = '';
      if (typeof item === 'string') txt = item;
      else if (item && typeof item === 'object') {
        var title = item.title || '';
        var main = item.point || item.text || item.content || item.summary || item.desc || item.description || '';
        if (title && main && String(title).trim() !== String(main).trim()) txt = String(title).trim() + '：' + String(main).trim();
        else txt = String(main || title || '').trim();
        var detail = item.detail || item.explanation || '';
        if (detail && txt.indexOf(String(detail).trim()) < 0) txt += (txt ? '：' : '') + String(detail).trim();
      }
      txt = String(txt || '').replace(/^\s*(?:[-*•]|\d+[.、):：])\s*/, '').trim();
      if (txt) out.push(txt);
    });
    return out;
  }

  function normalizeAiChapters(v) {
    if (v == null) return [];
    if (!Array.isArray(v)) {
      if (typeof v === 'object') v = Object.keys(v).map(function (k) { return { time: k, title: v[k] }; });
      else if (typeof v === 'string') v = v.split(/\r?\n+/);
      else v = [v];
    }
    var out = [];
    v.forEach(function (item) {
      if (typeof item === 'string') {
        var s = item.trim();
        if (!s) return;
        var m = s.match(/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2}(?:\.\d+)?)\]?\s*(?:[-–—|:]\s*)?(.*)$/);
        if (m) out.push({ time: m[1], title: (m[2] || '').trim() });
        else out.push({ time: '', title: s });
        return;
      }
      if (!item || typeof item !== 'object') return;
      var t = item.time != null ? item.time : (item.timestamp != null ? item.timestamp : (item.start != null ? item.start : (item.from != null ? item.from : (item.time_range != null ? item.time_range : item.ts))));
      if (typeof t === 'number' || /^\d+(\.\d+)?$/.test(String(t == null ? '' : t).trim())) t = fmtSec(Number(t) || 0);
      var title = item.title || item.name || item.content || item.text || item.summary || item.point || '';
      title = String(title || '').trim();
      t = String(t == null ? '' : t).trim();
      if (title || t) out.push({ time: t, title: title });
    });
    return out;
  }

  function normalizeAiKeywords(v) {
    if (v == null) return [];
    if (typeof v === 'string') v = v.split(/[,，、;；\n]+/);
    if (!Array.isArray(v)) v = [v];
    var out = [];
    v.forEach(function (k) {
      if (k && typeof k === 'object') k = k.keyword || k.name || k.text || k.word || '';
      k = String(k == null ? '' : k).trim();
      if (k) out.push(k);
    });
    return out;
  }

  function normalizeAiSummary(raw) {
    if (!raw) return raw;
    var out = (typeof raw === 'string') ? { tldr: raw } : (typeof raw === 'object' ? Object.assign({}, raw) : {});
    var keys = ['tldr', 'summary', 'content', 'text', 'output', 'answer'];
    for (var iter = 0; iter < 4; iter++) {
      var found = null;
      for (var i = 0; i < keys.length; i++) {
        var v = out[keys[i]];
        if (typeof v === 'string' && /^\s*(?:```|\{)/.test(v)) {
          var p = tryParseAiJson(v) || looseAiSummary(v);
          if (p && (p.tldr || p.points || p.chapters || p.keywords)) { found = p; break; }
        } else if (keys[i] === 'tldr' && v && typeof v === 'object' && !Array.isArray(v)) {
          if (v.tldr || v.points || v.chapters || v.keywords) { found = v; break; }
        }
      }
      if (!found) break;
      out = Object.assign({}, out, found);
    }
    var tldr = out.tldr;
    if (tldr && typeof tldr === 'object') tldr = tldr.text || tldr.content || tldr.summary || '';
    if (!tldr || typeof tldr !== 'string') tldr = out.one_sentence || out.oneSentence || out.summary || out['一句话总结'] || '';
    tldr = String(tldr || '').trim();
    var points = normalizeAiPoints(out.points || out.key_points || out.keyPoints || out.highlights || out['核心要点']);
    var chapters = normalizeAiChapters(out.chapters || out.chapter || out.timeline || out['章节时间线']);
    var keywords = normalizeAiKeywords(out.keywords || out.tags || out['关键词']);
    return Object.assign({}, out, { tldr: tldr, points: points, chapters: chapters, keywords: keywords });
  }

  function hasAiContent(s) {
    return !!(s && (s.tldr || (s.points && s.points.length) || (s.chapters && s.chapters.length) || (s.keywords && s.keywords.length)));
  }

  // 读取 AI 总结缓存：本地轨只缓存 GLM 结果；旧版/降级生成的 engine=local 缓存直接清理并重试 GLM
  function cachedAiSummary(bvid, lan) {
    var c = BUI.aiCacheGet(bvid, lan);
    if (c && c.engine === 'local' && isLocalTrackLan(lan)) {
      BUI.aiCacheRemove(bvid, lan);
      return null;
    }
    return c ? normalizeAiSummary(c) : c;
  }

  function aiNeedsLoad(st) {
    if (st.aiLoading || !st.cues || !st.cues.length) return false;
    if (!st.aiSummary) return true;
    // 已降级为本地离线摘要，但用户已登录：下次进入 AI 页签时自动重试 GLM
    return !!(isLocalTrackObj(st.track) && st.aiSummary.engine === 'local' && state.login);
  }

  function pageTitle(st) {
    if (!st.info) return st.bvid;
    if (st.info.pages.length > 1 && st.info.pages[st.pageIdx]) return st.info.title + ' P' + st.info.pages[st.pageIdx].page + ' ' + st.info.pages[st.pageIdx].part;
    return st.info.title;
  }

  function trackKey(t) { return t.lan; }
  function localTrackList(st) {
    var locals = BUI.listLocalAsrTracks(st.bvid).filter(function (t) { return t.cid === st.cid || !t.cid; });
    return locals.map(function (t) { return { lan: t.lan, lanDoc: '语音识别字幕', url: '', local: true }; });
  }
  function allTracksList(st) {
    return localTrackList(st).concat(st.tracks || []);
  }
  // 只把官方/CC 语言轨放进下拉选择；本地识别轨不再作为“另一类来源”暴露给用户
  function selectorTracks(st) {
    if (st.forceLocal) return [];
    return st.tracks || [];
  }
  function pickBestTrack(list) {
    return list.find(function (t) { return t.lan === 'ai-zh'; })
      || list.find(function (t) { return t.lan && t.lan.indexOf('zh') === 0; })
      || list[0] || null;
  }
  function setAutoAsr(st) {
    st.track = null; st.entry = null; st.cues = []; st.error = ''; st.loading = false;
    st.autoAsr = true; st.autoAsrStarted = false;
  }

  async function loadTracks(st) {
    if (cur !== st) return;
    var seq = ++st.loadSeq;
    st.autoAsr = false; st.autoAsrStarted = false;
    var locals = localTrackList(st);
    // 明确要求本地识别，或未登录 B 站（拿不到 CC 字幕）时，直接给出本地识别结果 / 自动开始识别
    if (st.forceLocal || !state.login) {
      st.tracks = [];
      if (locals.length) { st.track = locals[0]; await loadCurrentTrack(st, false); }
      else setAutoAsr(st);
      return;
    }
    var sub = null;
    try {
      sub = await BUI.getPlayerSubInfo(st.bvid, st.cid);
    } catch (e) {
      if (cur !== st || seq !== st.loadSeq) return;
      if (locals.length) { st.track = locals[0]; await loadCurrentTrack(st, false); }
      else setAutoAsr(st);
      return;
    }
    if (cur !== st || seq !== st.loadSeq) return;
    st.needLogin = sub.needLogin;
    st.tracks = sub.tracks || [];
    var list = st.tracks;
    var best = pickBestTrack(list);
    if (st.optsTrack) {
      var wanted = list.find(function (t) { return trackKey(t) === st.optsTrack; });
      st.optsTrack = '';
      st.track = wanted || best;
    } else if (st.track) {
      var keep = list.find(function (t) { return trackKey(t) === trackKey(st.track); });
      st.track = keep || best;
    } else st.track = best;
    if (!st.track) {
      if (locals.length) { st.track = locals[0]; await loadCurrentTrack(st, false); }
      else setAutoAsr(st);
      return;
    }
    await loadCurrentTrack(st, false);
  }

  async function reloadCurrentTrack(st, force) {
    if (!st || cur !== st) return;
    await loadCurrentTrack(st, force);
    if (cur === st) renderShell();
  }

  async function loadCurrentTrack(st, force) {
    if (cur !== st) return;
    if (!st.track) { renderShell(); return; }
    var seq = ++st.trackSeq;
    st.loading = true; st.error = ''; st.entry = null; st.cues = [];
    st.autoAsr = false; st.autoAsrStarted = false;
    renderShell();
    try {
      var t = st.track;
      if (isLocalTrackObj(t)) {
        var hit = BUI.getCachedCues(st.bvid, t.lan) || BUI.getCachedCues(st.bvid, 'local-sensevoice');
        if (!hit) throw new Error('本地字幕缓存已失效');
        st.entry = hit; st.cues = hit.cues || [];
      } else {
        var entry = await BUI.loadSubtitleTrack(st.bvid, st.cid, Object.assign({ title: pageTitle(st), pic: st.info && st.info.pic }, t), force, null);
        if (cur !== st || seq !== st.trackSeq) return;
        st.entry = entry; st.cues = entry.cues || [];
      }
      st.aiSummary = cachedAiSummary(st.bvid, t.lan);
      st.aiAutoTried = false; st.aiError = '';
    } catch (e) {
      if (cur !== st || seq !== st.trackSeq) return;
      // 字幕源拉取失败：优先改用本地已识别字幕，否则自动启动本地识别，不让用户手动切换
      var currentLan = st.track ? trackKey(st.track) : '';
      var fallback = localTrackList(st).filter(function (x) { return trackKey(x) !== currentLan; });
      if (!isLocalTrackObj(st.track) && fallback.length) {
        st.track = fallback[0];
        st.loading = false;
        return await loadCurrentTrack(st, false);
      }
      st.cues = []; st.entry = null;
      setAutoAsr(st);
      renderShell();
      return;
    }
    if (cur !== st || seq !== st.trackSeq) return;
    st.loading = false;
    if (!st.cues.length) {
      // 空字幕轨同样直接走本地识别，保证“点了字幕就一定能看到字幕”
      var fallback2 = localTrackList(st).filter(function (x) { return trackKey(x) !== trackKey(st.track); });
      if (fallback2.length) { st.track = fallback2[0]; return await loadCurrentTrack(st, false); }
      setAutoAsr(st);
      renderShell();
      return;
    }
    renderShell();
    if (st.tab === 'ai' && !st.aiAutoTried && aiNeedsLoad(st)) {
      st.aiAutoTried = true;
      loadAiSummary(st, !!st.aiSummary);
    }
  }

  function afterInlineAsr(st) {
    return function () {
      if (cur !== st) return;
      var hit = BUI.getCachedCues(st.bvid, 'local-sensevoice');
      if (hit) {
        st.track = { lan: 'local-sensevoice', lanDoc: '语音识别字幕', url: '', local: true };
        st.tracks = []; st.forceLocal = false;
        st.autoAsr = false; st.autoAsrStarted = false;
        st.entry = hit; st.cues = hit.cues || [];
        st.aiSummary = cachedAiSummary(st.bvid, 'local-sensevoice');
        st.aiError = ''; st.aiAutoTried = false;
        st.tab = st.requestedTab || 'timeline'; st.error = '';
        renderShell();
        toast('字幕已提取（' + (hit.cues ? hit.cues.length : 0) + ' 条）');
        if (st.tab === 'ai' && !st.aiAutoTried && aiNeedsLoad(st)) {
          st.aiAutoTried = true;
          loadAiSummary(st, !!st.aiSummary);
        }
      } else renderShell();
    };
  }

  async function loadAiSummary(st, force) {
    if (st.aiLoading || cur !== st) return;
    if (!st.track) return;
    // 本地语音识别轨：首选调用中继 GLM 总结本地字幕；未登录、网络/接口失败时自动降级为浏览器本地离线摘要
    if (isLocalTrackObj(st.track)) {
      st.aiLoading = true; st.aiError = '';
      renderShell();
      if (!st.cues || !st.cues.length) {
        st.aiLoading = false;
        st.aiError = '当前字幕为空，请先重新提取字幕';
        if (cur === st) renderShell();
        return;
      }
      var fallbackReason = '';
      if (state.login) {
        try {
          var payloadCues = st.cues.slice(0, 400).map(function (c) {
            return { from: Number(c.from) || 0, to: Number(c.to) || 0, content: String(c.content || '').slice(0, 160) };
          }).filter(function (c) { return !!c.content; });
          var lres = await fetch(WORKER_BASE + '/ai/summary', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-bili-cookie': cookieHeader() },
            body: JSON.stringify({ bvid: st.bvid, cid: st.cid, lan: st.track.lan, cues: payloadCues }),
          });
          var lj = null;
          try { lj = await lres.json(); } catch (e2) { lj = null; }
          if (lj && lj.code === 0 && lj.data) {
            var lbase = (lj.data && typeof lj.data === 'object') ? lj.data : { tldr: lj.data };
            var gdata = normalizeAiSummary(Object.assign({}, lbase, { engine: 'glm' }));
            if (hasAiContent(gdata)) {
              BUI.aiCacheSet(st.bvid, st.track.lan, gdata);
              if (cur === st) { st.aiSummary = Object.assign({ createdAt: Date.now() }, gdata); st.aiError = ''; }
              st.aiLoading = false;
              if (cur === st) renderShell();
              return;
            }
          }
          fallbackReason = (lj && lj.message) || ('HTTP ' + lres.status);
          if (lres.status === 401) fallbackReason += '（请先扫码登录）';
        } catch (e) {
          fallbackReason = (e && e.message) || '网络异常';
        }
        if (cur !== st) return;
      } else {
        fallbackReason = '未登录 B 站账号';
      }
      try {
        var localData = BUI.localAiSummary(st.cues);
        if (!localData || !localData.tldr) throw new Error('当前本地语音字幕内容过少，暂时无法生成总结');
        localData.engine = 'local';
        localData.fallback = true;
        if (fallbackReason) localData.fallbackReason = fallbackReason;
        if (cur === st) { st.aiSummary = Object.assign({ createdAt: Date.now() }, localData); st.aiError = ''; }
      } catch (e) {
        if (cur === st) st.aiError = (e && e.message) || String(e);
      }
      st.aiLoading = false;
      if (cur === st) renderShell();
      return;
    }
    if (!state.login) { st.aiError = 'AI 总结需要登录 B 站账号（点击顶部右上角头像扫码登录）'; renderShell(); return; }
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
      var normAi = normalizeAiSummary(j.data);
      if (!hasAiContent(normAi)) throw new Error('AI 总结格式异常，请点击「重新生成」重试');
      BUI.aiCacheSet(st.bvid, st.track.lan, normAi);
      if (cur === st) { st.aiSummary = Object.assign({ createdAt: Date.now() }, normAi); st.aiError = ''; }
    } catch (e) {
      if (cur === st) st.aiError = (e && e.message) || String(e);
    }
    st.aiLoading = false;
    if (cur === st) renderShell();
  }

  function formatAiText(s, title) {
    s = normalizeAiSummary(s);
    var L = [];
    if (title) { L.push(title); L.push(''); }
    if (s.tldr) { L.push('一句话总结'); L.push(s.tldr); }
    if (s.points && s.points.length) { L.push('', '核心要点'); s.points.forEach(function (p, i) { L.push((i + 1) + '. ' + p); }); }
    if (s.chapters && s.chapters.length) { L.push('', '章节时间线'); s.chapters.forEach(function (c) { L.push((c.time + ' ' + c.title).trim()); }); }
    if (s.keywords && s.keywords.length) { L.push('', '关键词：' + s.keywords.join('、')); }
    return L.join('\n').trim();
  }

  function copyAll(st, mode) {
    var src = st.cues;
    if (st.cueQuery && (st.tab === 'timeline' || st.tab === 'text')) src = filteredCues(st);
    var txt = mode === 'script' ? BUI.buildSubtitleScript(st.cues).text : src.map(function (c) { return c.content; }).join('\n');
    copyText(txt).then(function (ok) { toast(ok ? '已复制到剪贴板（' + txt.length + ' 字符）' : '复制失败，请手动选择复制'); });
  }

  function copyStyle(st) {
    var a = analyzeCues(st.cues);
    var words = BUI.extractWordFreq(st.cues.map(function (c) { return c.content; }), 12).map(function (w) { return w.word + '（' + w.count + '）'; }).join('、');
    var txt = '《' + pageTitle(st) + '》字幕风格：共 ' + a.nCues + ' 条字幕，平均每条 ' + a.avgChars.toFixed(1) + ' 字（中位 ' + a.medianChars + '，P90 ' + a.p90Chars + '），语速 ' + a.cps.toFixed(2) + ' 字/秒（约 ' + Math.round(a.cps * 60) + ' 字/分钟），密度 ' + a.cuesPerMin.toFixed(1) + ' 条/分钟，条间停顿 ' + a.avgGap.toFixed(2) + ' 秒。' + (words ? ' 高频词：' + words : '');
    copyText(txt).then(function (ok) { toast(ok ? '已复制风格摘要' : '复制失败'); });
  }

  function filteredCues(st) {
    var q = (st.cueQuery || '').trim().toLowerCase();
    if (!q) return st.cues;
    return st.cues.filter(function (c) { return String(c.content || '').toLowerCase().indexOf(q) >= 0; });
  }

  function ensureSubRootBound(root) {
    if (root.getAttribute('data-sub-bound') === '1') return;
    root.setAttribute('data-sub-bound', '1');

    root.addEventListener('click', function (e) {
      var openCard = e.target.closest('[data-sub-open]');
      if (openCard) { BUI.openSubtitle(openCard.getAttribute('data-sub-open')); return; }
      if (e.target.closest('#buiSubLoginBtn')) { openLogin('字幕提取需要登录 B 站：字幕列表仅在登录后可取'); return; }

      var t = e.target.closest('[data-sub-tab]');
      if (t && cur) { cur.setTab(t.getAttribute('data-sub-tab')); return; }

      var actEl = e.target.closest('[data-sub-act]');
      if (!actEl) {
        var wEl = e.target.closest('.bui-cloud-w');
        if (wEl && cur) {
          var wd = wEl.getAttribute('data-word') || '';
          var wc = Number(wEl.getAttribute('data-count') || 0);
          if (wd) copyText(wd).then(function (ok) { toast(ok ? '已复制「' + wd + '」（出现 ' + wc + ' 次）' : '「' + wd + '」出现 ' + wc + ' 次'); });
          return;
        }
        var cueEl = e.target.closest('[data-cue-from]');
        if (cueEl && cur) {
          var from = Number(cueEl.getAttribute('data-cue-from'));
          BUI.previewSeek({ bvid: cur.bvid, cid: cur.cid, title: pageTitle(cur), owner: cur.info ? cur.info.owner : '', pic: cur.info ? cur.info.pic : '', duration: cur.info ? cur.info.duration : 0 }, from);
        }
        return;
      }
      var act = actEl.getAttribute('data-sub-act');
      if (act === 'back-work') { BUI.switchTab('work', { scrollTop: true }); return; }
      if (act === 'jump-bv' || act === 'land-jump') {
        var wrap = actEl.closest('.btp-jump, .btp-land-input');
        var inp = wrap ? wrap.querySelector('input') : null;
        openSubFromInput(inp ? inp.value : '');
        return;
      }
      var st = cur;
      if (!st) return;
      if (act === 'refresh') reloadCurrentTrack(st, true);
      else if (act === 'asr') { st.track = null; st.autoAsr = true; st.autoAsrStarted = false; st.forceLocal = true; st.cues = []; st.error = ''; renderShell(); }
      else if (act === 'go-dm') BUI.openDanmaku(st.bvid, { page: st.pageIdx + 1 });
      else if (act === 'dl-audio') startInlineAudioDl(st);
      else if (act === 'dl-cancel') { if (st.audioDl && st.audioDl.ctrl) st.audioDl.ctrl.abort(); if (st.audioDl) { st.audioDl.running = false; st.audioDl.msg = '已取消音频下载'; drawAudioDlBar(st); } }
      else if (act === 'add-music') BUI.addToMusic({ bvid: st.bvid, cid: st.cid, title: pageTitle(st), pic: st.info && st.info.pic, owner: st.info && st.info.owner, duration: st.info && st.info.duration }, { autoplay: false });
      else if (act === 'copy-full') copyAll(st, 'full');
      else if (act === 'copy-script') copyAll(st, 'script');
      else if (act === 'read-immersive') openImmersiveReader(st);
      else if (act === 'export-srt') BUI.downloadText('\uFEFF' + BUI.buildSrt(st.cues), BUI.safeFileName(pageTitle(st)) + '.srt', 'application/x-subrip');
      else if (act === 'export-txt') BUI.downloadText('\uFEFF' + st.cues.map(function (c) { return c.content; }).join('\n') + '\n', BUI.safeFileName(pageTitle(st)) + '_字幕.txt');
      else if (act === 'export-txt-timeline') BUI.downloadText('\uFEFF' + st.cues.map(function (c) { return '[' + BUI.fmtClockMs(c.from * 1000) + '] ' + c.content; }).join('\n') + '\n', BUI.safeFileName(pageTitle(st)) + '_时间轴字幕.txt');
      else if (act === 'export-ass') BUI.downloadText('\uFEFF' + BUI.buildAss(st.cues, pageTitle(st)), BUI.safeFileName(pageTitle(st)) + '.ass', 'text/plain');
      else if (act === 'export-json') {
        var rawSub = { bvid: st.bvid, cid: st.cid, title: pageTitle(st), lan: st.track ? st.track.lan : '', lanDoc: st.track ? (st.track.lanDoc || st.track.lan) : '', cues: st.cues };
        BUI.downloadText(JSON.stringify(rawSub, null, 2), BUI.safeFileName(pageTitle(st)) + '_字幕.json', 'application/json');
      }
      else if (act === 'export-script') {
        var sc = BUI.buildSubtitleScript(st.cues);
        BUI.downloadText('\uFEFF' + pageTitle(st) + '\n\n' + sc.text, BUI.safeFileName(pageTitle(st)) + '_文稿.txt');
      }
      else if (act === 'ai-retry') { BUI.aiCacheRemove(st.bvid, st.track ? st.track.lan : ''); st.aiError = ''; loadAiSummary(st, true); }
      else if (act === 'ai-copy') {
        var s = st.aiSummary;
        var txt = formatAiText(s, pageTitle(st));
        copyText(txt).then(function (ok) { toast(ok ? '已复制 AI 总结' : '复制失败'); });
      }
      else if (act === 'style-copy') copyStyle(st);
      else if (act === 'open-subtool') window.open(subtitleUrl(st.bvid), '_blank', 'noopener');
    });

    root.addEventListener('change', function (e) {
      var st = cur;
      if (!st) return;
      if (e.target.id === 'buiSubTrackSel') {
        var key = e.target.value;
        var found = selectorTracks(st).find(function (t) { return trackKey(t) === key; });
        if (found) { st.track = found; st.autoAsr = false; st.autoAsrStarted = false; loadCurrentTrack(st, false); }
      } else if (e.target.id === 'buiSubPageSel') {
        var idx = Number(e.target.value) || 0;
        st.pageIdx = idx; st.cid = st.info.pages[idx].cid;
        st.aiSummary = null; st.aiAutoTried = false; st.aiError = '';
        st.autoAsr = false; st.autoAsrStarted = false; st.track = null; st.tracks = []; st.cues = []; st.entry = null; st.loading = true;
        if (BUI.inlineAsr && BUI.inlineAsr.state.running) BUI.inlineAsr.cancel();
        renderShell();
        loadTracks(st).then(function () { if (cur === st) { st.loading = false; renderShell(); } });
      }
    });

    root.addEventListener('input', function (e) {
      if (e.target.id === 'buiSubCueQ' && cur) {
        cur.cueQuery = e.target.value;
        renderCueListOnly(cur);
      }
    });

    root.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      if (e.target.id === 'buiSubJumpInput' || e.target.id === 'buiSubLandInput') {
        openSubFromInput(e.target.value);
      }
      if (e.target.closest && e.target.closest('.btp-rcard') && e.key === 'Enter') {
        var bv2 = e.target.closest('.btp-rcard').getAttribute('data-sub-open');
        if (bv2) BUI.openSubtitle(bv2);
      }
    });
  }

  function renderCueListOnly(st) {
    var box = st.root.querySelector('#buiSubCueListWrap');
    if (box) box.innerHTML = cueListHtml(st);
    var cnt = st.root.querySelector('#buiSubCueCnt');
    if (cnt) cnt.textContent = st.cueQuery.trim() ? ('匹配 ' + filteredCues(st).length + ' / ' + st.cues.length + ' 条') : (st.cues.length + ' 条字幕');
  }

  function hlCueText(text, q) {
    text = String(text || '');
    q = String(q || '').trim();
    if (!q) return esc(text);
    var lower = text.toLowerCase(), ql = q.toLowerCase(), out = '', idx = 0;
    while (true) {
      var pos = lower.indexOf(ql, idx);
      if (pos < 0) { out += esc(text.slice(idx)); break; }
      out += esc(text.slice(idx, pos)) + '<mark class="sub-mark">' + esc(text.slice(pos, pos + ql.length)) + '</mark>';
      idx = pos + ql.length;
    }
    return out;
  }

  function cueListHtml(st) {
    var list = filteredCues(st);
    if (!list.length) return '<div class="empty-note">没有包含「' + esc(st.cueQuery) + '」的字幕句，换个关键词试试。</div>';
    return list.map(function (c) {
      return '<div class="bui-cue' + (st.cueQuery ? ' hl-cue' : '') + '" data-cue-from="' + (Number(c.from) || 0).toFixed(2) + '" title="从 ' + fmtSec(c.from) + ' 起播放音频"><span class="bui-cue-ts">' + BUI.fmtClockMs((c.from || 0) * 1000) + '</span><span class="bui-cue-txt">' + hlCueText(c.content, st.cueQuery) + '</span></div>';
    }).join('');
  }

  var subCloudResizeBound = false;
  function layoutSubCloud() {
    var box = document.querySelector('#page-subtitle .sub-cloud-box .bui-cloud-dm');
    if (box && box.offsetParent !== null && BUI.layoutSpiralCloud) BUI.layoutSpiralCloud(box);
  }
  function scheduleSubCloudLayout() {
    var run = function () { if (cur && cur.tab === 'style') layoutSubCloud(); };
    if (window.requestAnimationFrame) requestAnimationFrame(run); else run();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(run);
    if (!subCloudResizeBound) {
      subCloudResizeBound = true;
      var rt = 0;
      window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(layoutSubCloud, 160); });
    }
  }

  function drawAudioDlBar(st) {
    var box = st.root.querySelector('#buiAudioDlBar');
    if (!box) return;
    var d = st.audioDl;
    if (!d || (!d.running && !d.msg && !d.err)) { box.innerHTML = ''; return; }
    if (d.err) {
      box.innerHTML = '<div class="btp-audio-bar" style="border-color:#f5b5c0;background:#fff5f7;color:#c0264d">音频下载失败：' + esc(d.err) + '</div>';
      return;
    }
    var pct = d.total ? Math.min(100, Math.round(d.loaded / d.total * 100)) : 0;
    var sizeTxt = (d.loaded / 1048576).toFixed(1) + (d.total ? ' / ' + (d.total / 1048576).toFixed(1) : '') + ' MB';
    box.innerHTML = '<div class="btp-audio-bar"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><span><b>' + esc(d.msg || '正在下载音频') + '</b> · ' + sizeTxt + (d.total ? '（' + pct + '%）' : '') + '</span>'
      + (d.running ? '<button type="button" class="btn ghost sm" data-sub-act="dl-cancel">取消</button>' : '') + '</div>'
      + (d.running ? '<div class="bui-pbar" style="margin-top:6px"><i style="width:' + Math.max(4, pct) + '%"></i></div>' : '') + '</div>';
  }

  async function startInlineAudioDl(st) {
    if (!st || cur !== st) return;
    if (st.audioDl && st.audioDl.running) { toast('音频正在下载中'); return; }
    var d = { running: true, loaded: 0, total: 0, msg: '正在解析音频流地址…', ctrl: new AbortController() };
    st.audioDl = d;
    drawAudioDlBar(st);
    try {
      var blob = await BUI.fetchAudioBlob(st.bvid, st.cid, {
        signal: d.ctrl.signal,
        onProgress: function (loaded, total) { d.loaded = loaded; d.total = total; d.msg = '正在下载 m4a 音轨'; drawAudioDlBar(st); },
      });
      if (cur !== st) return;
      d.running = false; d.msg = '音频已下载完成 ✓';
      drawAudioDlBar(st);
      BUI.downloadBlob(blob, BUI.safeFileName(pageTitle(st)) + '.m4a');
      toast('已开始保存 m4a 音频文件');
    } catch (e) {
      if (cur !== st) return;
      d.running = false; d.err = (e && e.message) || String(e);
      drawAudioDlBar(st);
    }
  }

  function renderShell() {
    var st = cur;
    if (!st || !st.root || document.body.getAttribute('class').indexOf('bui-tab-subtitle') < 0) {
      if (st && st.root && st.root.style.display === 'none') return;
    }
    if (!st || !st.root) return;
    var b = st.root;
    var head = toolHeadHtml('subtitle', st.bvid, (st.info || st.loading) ? '自动提取并展示视频字幕' : '粘贴 BV 号或视频链接，自动提取视频字幕');

    var cardHtml = '';
    if (st.info) {
      var pageOpts = st.info.pages.map(function (p, i) {
        return '<option value="' + i + '"' + (i === st.pageIdx ? ' selected' : '') + '>P' + p.page + ' ' + esc(p.part || ('第' + p.page + 'P')) + '（' + fmtSec(p.duration) + '）</option>';
      }).join('');
      var selTracks = selectorTracks(st);
      var showTrackSel = selTracks.length > 1 && !st.autoAsr;
      var trackOpts = selTracks.map(function (t) {
        return '<option value="' + esc(trackKey(t)) + '"' + (st.track && trackKey(st.track) === trackKey(t) ? ' selected' : '') + '>' + esc(t.lanDoc || t.lan) + '</option>';
      }).join('');
      var pic = picUrl(st.info.pic || '');
      var lastTo = st.cues.length ? (st.cues[st.cues.length - 1].to || 0) : 0;
      cardHtml += '<div class="btp-vcard">'
        + '<a class="btp-vcover" href="https://www.bilibili.com/video/' + esc(st.bvid) + '" target="_blank" rel="noopener" title="在 B 站打开视频 ↗">'
        + (pic ? '<img src="' + esc(pic) + '" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '')
        + '<span class="btp-vdur">' + fmtSec(st.info.duration) + '</span></a>'
        + '<div class="btp-vinfo">'
        + '<a class="btp-vtitle" href="https://www.bilibili.com/video/' + esc(st.bvid) + '" target="_blank" rel="noopener">' + esc(pageTitle(st)) + '</a>'
        + '<div class="btp-vmeta">'
        + (st.loading ? '<span class="btp-vmeta-item btp-vmeta-loading" role="status" aria-live="polite"><span class="spinner"></span>正在提取字幕…</span>' : '')
        + '<span class="btp-vmeta-item btp-vmeta-bv">' + esc(st.bvid) + '</span>'
        + '<span class="btp-vmeta-item">UP 主 · ' + esc(st.info.owner || '未知') + '</span>'
        + '<span class="btp-vmeta-item">共 ' + st.info.pages.length + ' P</span>'
        + (st.cues.length ? ('<span class="btp-vmeta-item btp-vmeta-count">已提取 <b>' + st.cues.length + '</b> 条字幕' + (lastTo ? (' · 覆盖至 ' + fmtSec(lastTo)) : '') + '</span>') : '')
        + '</div></div>'
        + '<div class="bui-sub-toolbar btp-vcard-actions">'
        + '<div class="sub-tb-left">'
        + (st.info.pages.length > 1 ? '<select class="sel" id="buiSubPageSel" aria-label="分 P 选择">' + pageOpts + '</select>' : '')
        + (showTrackSel ? '<select class="sel" id="buiSubTrackSel" aria-label="字幕语言选择">' + trackOpts + '</select>' : '')
        + '<button type="button" class="btn ghost sm" data-sub-act="refresh"' + (st.loading || st.autoAsr || !st.track || st.track.local ? ' disabled' : '') + '>重新提取</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="dl-audio">下载音频 m4a</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="add-music">+ 加入音乐库</button>'
        + '</div>'
        + '<div class="sub-tb-right">'
        + '<button type="button" class="btn ghost sm" data-sub-act="go-dm">弹幕分析</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="open-subtool">更多格式 ↗</button>'
        + '</div>'
        + '</div></div><div id="buiAudioDlBar"></div>';
    }

    if (st.loading && !st.info) {
      b.innerHTML = head + '<div class="btp-body">' + subSkelCardHtml('正在读取视频与字幕信息…') + '</div>';
      return;
    }

    var bodyHtml = cardHtml;
    if (st.autoAsr && st.info) {
      // 没有现成字幕（或未登录拿不到 CC）：自动本机识别并直接展示字幕，不再让用户选择“本地转/CC”
      bodyHtml += '<div class="sub-panel sub-asr-panel sub-asr-auto">'
        + '<div class="sub-asr-hero">'
        + '<div class="sub-asr-hero-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M8.5 21h7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg></div>'
        + '<div class="sub-asr-hero-txt"><div class="sub-panel-title">自动提取字幕</div><p class="sub-asr-hero-desc">无需选择字幕来源：有现成字幕会直接显示，没有时自动识别视频语音并生成字幕。</p></div>'
        + '</div>'
        + '<div id="buiAutoAsrHost" class="sub-asr-host"></div>'
        + '</div>';
    } else if (st.error === 'need-login') {
      bodyHtml += '<div class="bui-empty-box" style="margin-top:14px"><p>登录 B 站后可读取官方字幕与 AI 字幕轨。</p>'
        + '<div style="margin-top:12px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button type="button" class="btn" id="buiSubLoginBtn">扫码登录 B 站</button></div></div>';
    } else {
      if (st.error) {
        bodyHtml += '<div class="warn-box bui-sub-warn">' + esc(st.error) + '</div>';
      }
      var tabs = [['timeline', '时间轴'], ['script', '文稿'], ['text', '纯文本'], ['ai', 'AI 总结'], ['style', '风格分析']];
      bodyHtml += '<div class="bui-tabs sub-tabs">' + tabs.map(function (t) {
        return '<button type="button" class="bui-tab' + (st.tab === t[0] ? ' active' : '') + '" data-sub-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div><div class="bui-sub-view" id="buiSubViewArea">';

      if (st.loading) {
        bodyHtml += subCueSkelHtml();
      } else if (st.track && st.cues.length) {
        var lastTo = st.cues[st.cues.length - 1].to || 0;
        var durSec = st.info.duration || (st.info.pages[st.pageIdx] && st.info.pages[st.pageIdx].duration) || 0;
        if (durSec > 60 && lastTo < durSec * 0.55 && !st.track.local) {
          bodyHtml += '<div class="bui-warn-bar">字幕可能不完整：仅覆盖至 <b>' + fmtSec(lastTo) + '</b>（视频总长 ' + fmtSec(durSec) + '）</div>';
        }

        if (st.tab === 'timeline') {
          var cueCntTxt = st.cueQuery.trim() ? ('匹配 ' + filteredCues(st).length + ' / ' + st.cues.length + ' 条') : (st.cues.length + ' 条字幕');
          bodyHtml += '<div class="sub-panel sub-timeline-panel">'
            + '<div class="sub-panel-head sub-timeline-head">'
            + '<div class="sub-search"><input class="vsearch" id="buiSubCueQ" type="search" placeholder="搜索字幕关键词…" value="' + esc(st.cueQuery) + '" autocomplete="off"><span class="sub-count" id="buiSubCueCnt">' + cueCntTxt + '</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-txt-timeline">带时间 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button><button type="button" class="btn ghost sm" data-sub-act="export-json">JSON</button></div>'
            + '</div>'
            + '<div class="sub-cue-list bui-cue-list" id="buiSubCueListWrap">' + cueListHtml(st) + '</div>'
            + '<div class="sub-foot-hint">点任意一句可用底部播放器从该句起试听</div>'
            + '</div>';
        } else if (st.tab === 'script') {
          var sc = BUI.buildSubtitleScript(st.cues);
          bodyHtml += '<div class="sub-panel sub-script-panel">'
            + '<div class="sub-panel-head"><div class="sub-panel-title">整理后的口播文稿<span class="sub-panel-hint">' + sc.paragraphs.length + ' 个自然段 · 约 ' + fmtExact(sc.charCount) + ' 字 · 已去除 ' + sc.removedFillerCount + ' 条独立语气词、自动补标点与分段</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn ghost sm sub-btn-reader" data-sub-act="read-immersive" title="全屏沉浸阅读"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3M16 3h3a2 2 0 0 1 2 2v3M8 21H5a2 2 0 0 1-2-2v-3M16 21h3a2 2 0 0 0 2-2v-3"/></svg>沉浸阅读</button><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-script">复制文稿</button><button type="button" class="btn ghost sm" data-sub-act="export-script">导出文稿 TXT</button></div></div>'
            + '<div class="sub-reading bui-script-box">' + sc.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>'
            + '</div>';
        } else if (st.tab === 'text') {
          bodyHtml += '<div class="sub-panel sub-text-panel">'
            + '<div class="sub-panel-head"><div class="sub-panel-title">纯文本字幕<span class="sub-panel-hint">' + st.cues.length + ' 条字幕</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-txt">导出 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button><button type="button" class="btn ghost sm" data-sub-act="export-json">JSON</button></div></div>'
            + '<div class="sub-reading sub-text-reading bui-text-plain">' + st.cues.map(function (c) { return esc(c.content); }).join('<br>') + '</div>'
            + '</div>';
        } else if (st.tab === 'ai') {
          bodyHtml += renderAiView(st);
        } else if (st.tab === 'style') {
          bodyHtml += renderStyleView(st);
        }
      } else if (!st.loading) {
        bodyHtml += '<div class="bui-empty-box"><p>暂时没有提取到字幕</p><p class="hint">可以重新提取一次，系统会自动选择合适的字幕来源。</p><div style="margin-top:12px"><button type="button" class="btn sm" data-sub-act="asr">重新提取字幕</button></div></div>';
      }
      bodyHtml += '</div>';
    }

    b.innerHTML = head + '<div class="btp-body">' + bodyHtml + '</div>';
    if (st.autoAsr && st.info && BUI.inlineAsr) {
      var info = { bvid: st.bvid, cid: st.cid, title: pageTitle(st), pic: st.info && st.info.pic };
      var host = $('buiAutoAsrHost');
      if (BUI.inlineAsr.state && BUI.inlineAsr.state.running && BUI.inlineAsr.state.bvid && BUI.inlineAsr.state.bvid !== st.bvid) BUI.inlineAsr.cancel();
      BUI.inlineAsr.mount(host, info, afterInlineAsr(st));
      if (!st.autoAsrStarted) {
        st.autoAsrStarted = true;
        BUI.inlineAsr.start(info, afterInlineAsr(st));
      }
    }
    if (st.tab === 'style' && !st.autoAsr) scheduleSubCloudLayout();
  }

  /* ================= 文稿 · 沉浸式全屏阅读 ================= */
  var readerEl = null, readerKeyHandler = null, readerReturnFocus = null;

  function updateReaderProgress() {
    if (!readerEl) return;
    var scroller = readerEl.querySelector('.bui-reader-scroll');
    var bar = readerEl.querySelector('.bui-reader-progress i');
    var pctEl = readerEl.querySelector('.bui-reader-pct');
    if (!scroller || !bar || !pctEl) return;
    var max = scroller.scrollHeight - scroller.clientHeight;
    var pct = max > 4 ? Math.max(0, Math.min(100, Math.round(scroller.scrollTop / max * 100))) : 100;
    bar.style.width = pct + '%';
    pctEl.textContent = pct + '%';
  }

  function closeImmersiveReader(instant) {
    if (readerKeyHandler) { document.removeEventListener('keydown', readerKeyHandler, true); readerKeyHandler = null; }
    var el = readerEl; readerEl = null;
    document.body.classList.remove('bui-reader-open');
    if (el) {
      if (instant) el.remove();
      else {
        el.classList.remove('open');
        setTimeout(function () { if (el.parentNode) el.remove(); }, 240);
      }
    }
    if (readerReturnFocus && readerReturnFocus.focus) {
      try { readerReturnFocus.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    }
    readerReturnFocus = null;
  }

  function openImmersiveReader(st) {
    if (!st || !st.cues || !st.cues.length) { toast('暂无可阅读的文稿'); return; }
    var sc = BUI.buildSubtitleScript(st.cues);
    if (!sc || !sc.paragraphs || !sc.paragraphs.length) { toast('暂无可阅读的文稿'); return; }
    closeImmersiveReader(true);
    readerReturnFocus = document.activeElement;
    var title = pageTitle(st);
    var fs = Number(BUI.lsGet('bui-reader-fs', 18)) || 18;
    fs = Math.max(16, Math.min(24, fs));

    var overlay = document.createElement('div');
    overlay.className = 'bui-reader';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', '沉浸式阅读：' + title);
    overlay.style.setProperty('--rd-fs', fs + 'px');
    overlay.innerHTML = '<div class="bui-reader-progress" aria-hidden="true"><i></i></div>'
      + '<div class="bui-reader-bar">'
      +   '<div class="bui-reader-title">' + esc(title) + '</div>'
      +   '<div class="bui-reader-tools">'
      +     '<span class="bui-reader-pct" aria-label="阅读进度">0%</span>'
      +     '<button type="button" class="bui-reader-btn" data-reader-act="font-dec" title="减小字号" aria-label="减小字号">A-</button>'
      +     '<button type="button" class="bui-reader-btn" data-reader-act="font-inc" title="增大字号" aria-label="增大字号">A+</button>'
      +     '<button type="button" class="bui-reader-btn close" data-reader-act="close" title="退出阅读（Esc）">退出 <kbd>Esc</kbd></button>'
      +   '</div>'
      + '</div>'
      + '<div class="bui-reader-scroll" tabindex="0">'
      +   '<article class="bui-reader-paper">'
      +     '<h1 class="bui-reader-h1">' + esc(title) + '</h1>'
      +     '<div class="bui-reader-meta">' + sc.paragraphs.length + ' 个自然段 · 约 ' + fmtExact(sc.charCount) + ' 字</div>'
      +     '<div class="bui-reader-body">' + sc.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>'
      +     '<div class="bui-reader-end">— 全文完 —</div>'
      +   '</article>'
      + '</div>';

    overlay.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-reader-act]');
      if (!btn) return;
      var a = btn.getAttribute('data-reader-act');
      if (a === 'close') { closeImmersiveReader(); return; }
      if (a === 'font-dec' || a === 'font-inc') {
        var curFs = parseInt(overlay.style.getPropertyValue('--rd-fs'), 10) || 18;
        var nextFs = Math.max(16, Math.min(24, curFs + (a === 'font-inc' ? 2 : -2)));
        if (nextFs === curFs) return;
        overlay.style.setProperty('--rd-fs', nextFs + 'px');
        BUI.lsSet('bui-reader-fs', nextFs);
        updateReaderProgress();
      }
    });

    document.body.appendChild(overlay);
    readerEl = overlay;
    document.body.classList.add('bui-reader-open');
    var scroller = overlay.querySelector('.bui-reader-scroll');
    if (scroller) scroller.addEventListener('scroll', updateReaderProgress, { passive: true });
    readerKeyHandler = function (e) {
      if (e.key === 'Escape') { e.preventDefault(); closeImmersiveReader(); }
    };
    document.addEventListener('keydown', readerKeyHandler, true);
    void overlay.offsetWidth;
    overlay.classList.add('open');
    try { if (scroller) scroller.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    updateReaderProgress();
  }

  function fmtAiTime(ts) {
    var d = new Date(ts);
    if (!ts || isNaN(d.getTime())) return '';
    var pad = function (n) { return String(n).padStart(2, '0'); };
    var now = new Date();
    var md = pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
    return d.getFullYear() === now.getFullYear() ? md : d.getFullYear() + '-' + md;
  }

  function fmtAiDur(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    if (sec < 60) return sec + 's';
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + ':' + String(s).padStart(2, '0');
  }

  function renderAiView(st) {
    var s = st.aiSummary ? normalizeAiSummary(st.aiSummary) : st.aiSummary;
    if (s) st.aiSummary = s;
    if (st.aiLoading) {
      return subAiSkelHtml(isLocalTrackObj(st.track));
    }
    if (st.aiError) {
      return '<div class="sub-panel"><div class="warn-box">' + esc(st.aiError) + '</div><div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm" data-sub-act="ai-retry">重试生成</button>' + (st.aiError.indexOf('登录') >= 0 ? '<button type="button" class="btn ghost sm" onclick="openLogin(&quot;AI 总结需要登录 B 站账号&quot;)">扫码登录</button>' : '') + '</div></div>';
    }
    if (!s) {
      return '<div class="sub-panel"><div class="bui-empty-box"><p>尚未生成这条字幕轨的 AI 总结</p><button type="button" class="btn sm" data-sub-act="ai-retry" style="margin-top:8px">立即生成</button></div></div>';
    }
    var isLocalAi = s.engine === 'local';
    var isLocalTr = isLocalTrackObj(st.track);
    var aiKind = isLocalAi ? '本地字幕离线摘要' : (isLocalTr ? '本地字幕 · GLM 总结' : '');
    var aiDate = fmtAiTime(s.createdAt);
    var aiHint = (aiKind ? aiKind + ' · ' : '') + (aiDate ? '生成于 ' + aiDate : '');
    var aiNote = '';
    if (isLocalAi) {
      if (s.fallback) aiNote = '当前为本地语音识别字幕，GLM 暂不可用' + (s.fallbackReason ? '（' + s.fallbackReason + '）' : '') + '，已自动降级为浏览器本地离线摘要；可点击「重新生成」重试 GLM。';
      else aiNote = '当前为本地语音识别字幕，总结由浏览器在本地离线抽取生成（不调用 GLM、无需登录、不消耗额度）。';
    } else if (isLocalTr) {
      aiNote = '当前为本地语音识别字幕，已由中继调用 GLM 模型生成总结；GLM 不可用时会自动降级为本地离线摘要。';
    }
    var html = '<div class="sub-panel sub-ai-panel">'
      + '<div class="sub-panel-head sub-ai-head">'
      + (aiHint ? '<span class="sub-ai-meta">' + esc(aiHint) + '</span>' : '')
      + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="ai-copy">复制总结</button><button type="button" class="btn ghost sm" data-sub-act="ai-retry">重新生成</button></div></div>'
      + (aiNote ? '<p class="hint sub-ai-note">' + esc(aiNote) + '</p>' : '');
    if (s.tldr) html += '<div class="bui-ai-tldr"><div class="bui-ai-label">一句话总结</div><div class="bui-ai-tldr-t">' + esc(s.tldr) + '</div></div>';
    var leftHtml = '', rightHtml = '', leftInner = '';
    if (s.points && s.points.length) {
      leftInner += '<div class="bui-ai-h">核心要点</div><ol class="bui-ai-points">' + s.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol>';
    }
    if (s.keywords && s.keywords.length) {
      leftInner += '<div class="bui-ai-kw"><div class="bui-ai-h">关键词</div><div class="bui-kw-chips">' + s.keywords.map(function (k) { return '<span class="bui-kw">' + esc(k) + '</span>'; }).join('') + '</div></div>';
    }
    if (leftInner) leftHtml = '<div class="sub-ai-card sub-ai-card-main">' + leftInner + '</div>';
    if (s.chapters && s.chapters.length) {
      var chSecs = s.chapters.map(function (c) {
        var ms = String(c.time || '').match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
        return parseDurSec(ms ? ms[1] : c.time) || 0;
      });
      var totalDur = (st.info && (st.info.duration || (st.info.pages && st.info.pages[st.pageIdx] && st.info.pages[st.pageIdx].duration))) || 0;
      if (!totalDur && st.cues && st.cues.length) totalDur = Number(st.cues[st.cues.length - 1].to) || 0;
      rightHtml = '<div class="sub-ai-card sub-ai-card-chapter"><div class="bui-ai-h">章节时间线</div><div class="bui-ai-chs">' + s.chapters.map(function (c, i) {
        var start = chSecs[i];
        var next = i + 1 < chSecs.length ? chSecs[i + 1] : totalDur;
        var dur = next > start ? next - start : 0;
        var timeTxt = c.time || '--:--';
        return '<div class="bui-ai-ch" data-cue-from="' + start + '" role="button" tabindex="0" title="点击从 ' + esc(timeTxt) + ' 起播放音频">'
          + '<span class="bui-ai-ch-t">' + esc(timeTxt) + '</span>'
          + '<span class="bui-ai-ch-title">' + esc(c.title) + '</span>'
          + (dur ? '<span class="bui-ai-ch-dur">' + esc(fmtAiDur(dur)) + '</span>' : '')
          + '<span class="bui-ai-ch-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="11" height="11" fill="currentColor"><path d="M8 5v14l11-7z"/></svg></span></div>';
      }).join('') + '</div></div>';
    }
    if (leftHtml || rightHtml) {
      html += '<div class="sub-ai-grid' + ((!leftHtml || !rightHtml) ? ' single' : '') + '">' + leftHtml + rightHtml + '</div>';
    }
    html += '</div>';
    return html;
  }

  function styleStat(label, val, unit, sub) {
    return '<div class="sub-stat-row"><span class="sub-stat-l">' + esc(label) + '</span>'
      + '<span class="sub-stat-v"><b>' + esc(val) + '</b>' + (unit ? '<small>' + esc(unit) + '</small>' : '') + '</span>'
      + '<span class="sub-stat-s">' + esc(sub) + '</span></div>';
  }

  function renderStyleView(st) {
    var a = analyzeCues(st.cues);
    var fp = buildStyleFp(a);
    var freq = BUI.extractWordFreq(st.cues.map(function (c) { return c.content; }), 28);
    var html = '<div class="sub-style-grid">'
      + '<div class="sub-panel sub-style-panel">'
      + '<div class="sub-panel-head"><div class="sub-panel-title">口播风格画像' + (fp ? '<span class="sub-panel-hint">' + esc(fp) + '</span>' : '') + '</div>'
      + '<div class="sub-actions"><button type="button" class="btn ghost sm" data-sub-act="style-copy">复制风格摘要</button></div></div>'
      + '<div class="sub-stat-list">'
      + styleStat('字幕条数', fmtExact(a.nCues), '条', '共 ' + fmtExact(a.totalChars) + ' 个有效字')
      + styleStat('平均字数', a.avgChars.toFixed(1), '字', '中位数 ' + a.medianChars + ' 字')
      + styleStat('字数 P90', String(a.p90Chars), '字', '90% 的字幕不超过该长度')
      + styleStat('语速', a.cps.toFixed(2), '字/秒', '约 ' + Math.round(a.cps * 60) + ' 字/分钟')
      + styleStat('字幕密度', a.cuesPerMin.toFixed(1), '条/分钟', '平均每条约 ' + a.avgCueDur.toFixed(2) + ' 秒')
      + styleStat('条间停顿', a.avgGap.toFixed(2), '秒', '相邻字幕平均间隔')
      + '</div></div>'
      + '<div class="sub-panel sub-cloud-panel">'
      + '<div class="sub-panel-head"><div class="sub-panel-title">字幕词云<span class="sub-panel-hint">自动过滤常见虚词与口头禅 · 点击词语可复制并查看出现次数</span></div></div>'
      + '<div class="sub-cloud-box">' + BUI.wordCloudHtml(freq, 'square') + '</div>'
      + '</div></div>';
    return html;
  }
})();
