/* bilibili-up-insight · 字幕提取独立页面（时间轴 / 文稿 / 纯文本 / AI 总结 / 风格词云 / 内嵌本地语音转写 / 音频下载 / 多格式导出） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_SUB_RECENT = 'bui-sub-recent-v1';
  var cur = null;

  function extractBv(s) {
    s = String(s || '').trim();
    var m = s.match(/BV[0-9A-Za-z]{10}/);
    if (m) return m[0];
    if (/^[0-9A-Za-z]{10,16}$/.test(s)) return s;
    return '';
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
    var ph = '换个 BV 号 / 视频链接回车' + (kind === 'subtitle' ? '提取字幕' : '分析弹幕');
    var href = kind === 'subtitle' ? ('#subtitle/' + encodeURIComponent(bvid)) : ('#danmaku/' + encodeURIComponent(bvid));
    return '<div class="btp-head">'
      + '<button type="button" class="btp-back" data-sub-act="back-work">‹ 返回工作台</button>'
      + '<div class="btp-title-box"><h1 class="btp-title">' + title + '</h1><span class="btp-sub">' + esc(subText || '') + '</span></div>'
      + '<div class="btp-jump"><input type="text" id="' + (kind === 'subtitle' ? 'buiSubJumpInput' : 'buiDmJumpInput') + '" placeholder="' + ph + '" autocomplete="off" spellcheck="false">'
      + '<button type="button" class="btn sm" data-sub-act="jump-bv" data-jump-kind="' + kind + '">' + (kind === 'subtitle' ? '提取字幕' : '分析弹幕') + '</button>'
      + (bvid ? '<a class="btp-newwin" href="' + esc(href) + '" target="_blank" rel="noopener">新窗口打开 ↗</a>' : '')
      + '</div></div>';
  }

  BUI.renderSubtitleLanding = function (opts) {
    opts = opts || {};
    cur = null;
    var root = $('page-subtitle');
    if (!root) return;
    if (!BUI.getCurTab || BUI.getCurTab() !== 'subtitle') {
      BUI.switchTab('subtitle', { bvid: '', fromRoute: opts.fromRoute, scrollTop: false });
    }
    var rec = getSubRecent();
    var html = toolHeadHtml('subtitle', '', '独立页面 · 官方字幕轨 + AI 字幕 + 本地离线语音识别');
    html += '<div class="btp-body"><div class="btp-landing">'
      + '<div class="btp-land-badge">字幕阅读器 · 独立页面</div>'
      + '<h2 class="btp-land-h">提取并整理任意 B 站视频字幕</h2>'
      + '<p class="btp-land-desc">支持时间轴逐句点读、文稿自动分段去口头禅、纯文本复制、AI 总结章节提炼、语速与词云风格分析，无官方字幕时还能用本机离线语音识别生成字幕。</p>'
      + '<div class="btp-land-input"><input type="text" id="buiSubLandInput" placeholder="粘贴 BV 号（如 BV1xx411c7mD）或 B 站视频链接" autocomplete="off" spellcheck="false">'
      + '<button type="button" class="btn" data-sub-act="land-jump">提取字幕</button></div>'
      + '<div class="btp-feat-grid">'
      + '<div class="btp-feat-card"><b>5 种视图 + 内嵌本地转写</b><span>时间轴、文稿、纯文本、AI 总结、风格分析自由切换；本地语音识别页签无需服务器</span></div>'
      + '<div class="btp-feat-card"><b>文稿整理与去口头禅</b><span>自动合并碎句、补标点分段、剔除「嗯啊那个」等独立语气词，直接当口播稿</span></div>'
      + '<div class="btp-feat-card"><b>AI 总结与章节大纲</b><span>一句话总结、核心要点、可点击跳转播放的章节时间线与关键词提炼</span></div>'
      + '<div class="btp-feat-card"><b>语速 / 密度 / 词云画像</b><span>统计平均字数、语速、字幕密度与停顿，提取高频词云把握口播风格</span></div>'
      + '<div class="btp-feat-card"><b>音频下载与音乐库</b><span>页内直接流式下载 m4a 音轨（带进度条与取消），或一键加入音乐库歌词播放</span></div>'
      + '<div class="btp-feat-card"><b>多格式导出</b><span>一键复制全文或文稿，导出 SRT、ASS 字幕、纯文本 TXT、带时间轴 TXT</span></div>'
      + '</div>';
    if (rec.length) {
      html += '<div class="btp-recent-wrap"><h3>最近提取过字幕的视频</h3><div class="btp-recent-grid">' + rec.map(function (r) {
        var pic = picUrl(r.pic || '');
        return '<div class="btp-rcard" data-sub-open="' + esc(r.bvid) + '" role="button" tabindex="0" title="' + esc(r.title) + '">'
          + (pic ? '<img class="btp-rcard-img" loading="lazy" referrerpolicy="no-referrer" src="' + esc(pic) + '" alt="" onerror="this.style.visibility=&quot;hidden&quot;">' : '<div class="btp-rcard-img"></div>')
          + '<div class="btp-rcard-t">' + esc(r.title) + '</div></div>';
      }).join('') + '</div></div>';
    }
    html += '</div></div>';
    root.innerHTML = html;
  };

  BUI.openSubtitle = function (bvid, opts) {
    opts = opts || {};
    bvid = extractBv(bvid);
    if (!bvid) { BUI.renderSubtitleLanding(opts); return; }
    var root = $('page-subtitle');
    if (!root) return;

    BUI.switchTab('subtitle', { bvid: bvid, fromRoute: opts._fromRoute, scrollTop: opts.scrollTop !== false });
    ensureSubRootBound(root);

    if (cur && cur.bvid === bvid && (!opts.cid || cur.cid === Number(opts.cid)) && root.innerHTML) {
      if (opts.track && cur.track && cur.track.lan !== opts.track) {
        var ft = allTracksList(cur).find(function (t) { return trackKey(t) === opts.track; });
        if (ft) { cur.track = ft; if (opts.tab) cur.tab = opts.tab; loadCurrentTrack(cur, false); return; }
      }
      if (opts.tab && opts.tab !== cur.tab) cur.setTab(opts.tab);
      else renderShell();
      return;
    }

    var st = {
      root: root, bvid: bvid, info: null, cid: 0, pageIdx: 0,
      tracks: [], track: null, entry: null, cues: [],
      tab: opts.tab || 'timeline', view: 'text', optsTrack: opts.track || '',
      cueQuery: '', loading: false, error: '', aiLoading: false, aiError: '', aiSummary: null, aiAutoTried: false,
      audioDl: null,
    };
    cur = st;
    root.innerHTML = toolHeadHtml('subtitle', bvid, '正在初始化…') + '<div class="btp-body"><div class="bui-sub-loading"><span class="spinner"></span> 正在读取视频与字幕信息…</div></div>';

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

  // 读取 AI 总结缓存：本地轨只缓存 GLM 结果；旧版/降级生成的 engine=local 缓存直接清理并重试 GLM
  function cachedAiSummary(bvid, lan) {
    var c = BUI.aiCacheGet(bvid, lan);
    if (c && c.engine === 'local' && isLocalTrackLan(lan)) {
      BUI.aiCacheRemove(bvid, lan);
      return null;
    }
    return c;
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
  function allTracksList(st) {
    var locals = BUI.listLocalAsrTracks(st.bvid).filter(function (t) { return t.cid === st.cid || !t.cid; });
    var localOpts = locals.map(function (t) { return { lan: t.lan, lanDoc: t.lanDoc + '（本地缓存）', url: '', local: true }; });
    return localOpts.concat(st.tracks || []);
  }

  async function loadTracks(st) {
    if (cur !== st) return;
    if (!state.login) {
      st.tracks = [];
      var localsOnly = allTracksList(st);
      if (localsOnly.length) {
        st.track = localsOnly[0];
        await loadCurrentTrack(st, false);
      } else {
        st.error = 'need-login';
      }
      return;
    }
    var sub = await BUI.getPlayerSubInfo(st.bvid, st.cid);
    if (cur !== st) return;
    st.needLogin = sub.needLogin;
    st.tracks = sub.tracks || [];
    var list = allTracksList(st);
    var best = list.find(function (t) { return t.lan === 'ai-zh'; }) || list.find(function (t) { return t.lan && t.lan.indexOf('zh') === 0; }) || list[0];
    if (st.optsTrack) {
      var wanted = list.find(function (t) { return trackKey(t) === st.optsTrack; });
      st.optsTrack = '';
      st.track = wanted || best;
    } else if (st.track) {
      var keep = list.find(function (t) { return trackKey(t) === trackKey(st.track); });
      st.track = keep || best;
    } else st.track = best;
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
    st.loading = true; st.error = ''; st.entry = null; st.cues = [];
    renderShell();
    try {
      var t = st.track;
      if (t.local || String(t.lan).indexOf('local-') === 0) {
        var hit = BUI.getCachedCues(st.bvid, t.lan) || BUI.getCachedCues(st.bvid, 'local-sensevoice');
        if (!hit) throw new Error('本地语音识别字幕不存在，请切到「本地转写」重新运行');
        st.entry = hit; st.cues = hit.cues || [];
      } else {
        var entry = await BUI.loadSubtitleTrack(st.bvid, st.cid, Object.assign({ title: pageTitle(st), pic: st.info && st.info.pic }, t), force, null);
        if (cur !== st) return;
        st.entry = entry; st.cues = entry.cues || [];
      }
      st.aiSummary = cachedAiSummary(st.bvid, t.lan);
      st.aiAutoTried = false; st.aiError = '';
    } catch (e) {
      if (cur !== st) return;
      st.error = (e && e.message) || String(e);
      st.cues = [];
    }
    if (cur !== st) return;
    st.loading = false;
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
        st.track = { lan: 'local-sensevoice', lanDoc: '本地语音识别', url: '', local: true };
        st.entry = hit; st.cues = hit.cues || [];
        st.aiSummary = cachedAiSummary(st.bvid, 'local-sensevoice');
        st.aiError = ''; st.aiAutoTried = false;
        st.tab = 'timeline'; st.error = '';
        renderShell();
        toast('本地语音字幕已生成（' + (hit.cues ? hit.cues.length : 0) + ' 条）');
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
        st.aiError = '当前本地语音字幕为空，请先在「本地转写」生成字幕';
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
          if (lj && lj.code === 0 && lj.data && lj.data.tldr) {
            var gdata = Object.assign({ engine: 'glm' }, lj.data);
            BUI.aiCacheSet(st.bvid, st.track.lan, gdata);
            if (cur === st) { st.aiSummary = Object.assign({ createdAt: Date.now() }, gdata); st.aiError = ''; }
            st.aiLoading = false;
            if (cur === st) renderShell();
            return;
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
        var bv = extractBv(inp ? inp.value : '');
        if (!bv) { toast('请输入有效的 BV 号或 B 站视频链接'); if (inp) inp.focus(); return; }
        BUI.openSubtitle(bv);
        return;
      }
      var st = cur;
      if (!st) return;
      if (act === 'refresh') reloadCurrentTrack(st, true);
      else if (act === 'asr') st.setTab('asr');
      else if (act === 'go-dm') BUI.openDanmaku(st.bvid);
      else if (act === 'dl-audio') startInlineAudioDl(st);
      else if (act === 'dl-cancel') { if (st.audioDl && st.audioDl.ctrl) st.audioDl.ctrl.abort(); if (st.audioDl) { st.audioDl.running = false; st.audioDl.msg = '已取消音频下载'; drawAudioDlBar(st); } }
      else if (act === 'add-music') BUI.addToMusic({ bvid: st.bvid, cid: st.cid, title: pageTitle(st), pic: st.info && st.info.pic, owner: st.info && st.info.owner, duration: st.info && st.info.duration }, { autoplay: false });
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
    });

    root.addEventListener('change', function (e) {
      var st = cur;
      if (!st) return;
      if (e.target.id === 'buiSubTrackSel') {
        var key = e.target.value;
        var found = allTracksList(st).find(function (t) { return trackKey(t) === key; });
        if (found) { st.track = found; loadCurrentTrack(st, false); }
      } else if (e.target.id === 'buiSubPageSel') {
        var idx = Number(e.target.value) || 0;
        st.pageIdx = idx; st.cid = st.info.pages[idx].cid;
        st.aiSummary = null; st.aiAutoTried = false; st.aiError = '';
        loadTracks(st).then(function () { if (cur === st) renderShell(); });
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
        var bv = extractBv(e.target.value);
        if (bv) BUI.openSubtitle(bv);
        else toast('请输入有效的 BV 号或视频链接');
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
    var head = toolHeadHtml('subtitle', st.bvid, '多视图阅读 · 文稿整理 · AI 总结 · 风格词云 · 本地转写');

    var cardHtml = '';
    if (st.info) {
      var pageOpts = st.info.pages.map(function (p, i) {
        return '<option value="' + i + '"' + (i === st.pageIdx ? ' selected' : '') + '>P' + p.page + ' ' + esc(p.part || ('第' + p.page + 'P')) + '（' + fmtSec(p.duration) + '）</option>';
      }).join('');
      var trackOpts = allTracksList(st).map(function (t) {
        return '<option value="' + esc(trackKey(t)) + '"' + (st.track && trackKey(st.track) === trackKey(t) ? ' selected' : '') + '>' + esc(t.lanDoc || t.lan) + '</option>';
      }).join('');
      var pic = picUrl(st.info.pic || '');
      var lastTo = st.cues.length ? (st.cues[st.cues.length - 1].to || 0) : 0;
      cardHtml += '<div class="btp-vcard">'
        + '<a class="btp-vcover" href="https://www.bilibili.com/video/' + esc(st.bvid) + '" target="_blank" rel="noopener" title="在 B 站打开视频 ↗">'
        + (pic ? '<img src="' + esc(pic) + '" referrerpolicy="no-referrer" alt="" onerror="this.remove()">' : '')
        + '<span>' + fmtSec(st.info.duration) + '</span></a>'
        + '<div class="btp-vinfo">'
        + '<a class="btp-vtitle" href="https://www.bilibili.com/video/' + esc(st.bvid) + '" target="_blank" rel="noopener">' + esc(pageTitle(st)) + '</a>'
        + '<div class="btp-vmeta">' + esc(st.bvid) + ' · UP主：' + esc(st.info.owner || '') + ' · 共 ' + st.info.pages.length + ' P'
        + (st.cues.length ? (' · 当前轨 <b>' + st.cues.length + '</b> 条' + (lastTo ? ('，覆盖至 ' + fmtSec(lastTo)) : '')) : '') + '</div>'
        + '</div></div>'
        + '<div class="bui-sub-toolbar">'
        + '<div class="sub-tb-left">'
        + (st.info.pages.length > 1 ? '<select class="sel" id="buiSubPageSel">' + pageOpts + '</select>' : '')
        + '<select class="sel" id="buiSubTrackSel" aria-label="字幕轨选择"' + (!trackOpts ? ' disabled' : '') + '>' + (trackOpts || '<option>暂无官方字幕轨</option>') + '</select>'
        + '<button type="button" class="btn ghost sm" data-sub-act="refresh"' + (st.loading || !st.track || st.track.local ? ' disabled' : '') + '>刷新字幕</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="dl-audio">下载音频 m4a</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="add-music">+ 加入音乐库</button>'
        + '</div>'
        + '<div class="sub-tb-right">'
        + '<button type="button" class="btn ghost sm sub-btn-asr" data-sub-act="asr">◎ 本地转字幕</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="go-dm">弹幕分析 →</button>'
        + '<button type="button" class="btn ghost sm" data-sub-act="open-subtool">更多格式 ↗</button>'
        + '</div>'
        + '</div><div id="buiAudioDlBar"></div>';
    }

    if (st.loading && !st.info) {
      b.innerHTML = head + '<div class="btp-body">' + cardHtml + '<div class="bui-sub-loading"><span class="spinner"></span> 正在读取视频与字幕信息…</div></div>';
      return;
    }

    var bodyHtml = cardHtml;
    if (st.error === 'need-login') {
      bodyHtml += '<div class="bui-empty-box" style="margin-top:14px"><p>登录 B 站后可读取官方字幕与 AI 字幕轨；也可以直接用「本地转写」离线识别。</p><p class="hint">登录凭证只保存在本浏览器 localStorage，中继仅做只读转发。</p>'
        + '<div style="margin-top:12px;display:flex;gap:10px;justify-content:center;flex-wrap:wrap"><button type="button" class="btn" id="buiSubLoginBtn">扫码登录 B 站</button><button type="button" class="btn ghost" data-sub-act="asr">使用本地语音识别</button></div></div>';
    } else {
      if (st.error && st.error !== 'need-login' && !(st.tab === 'asr')) {
        bodyHtml += '<div class="warn-box" style="margin-top:12px">' + esc(st.error) + '（若原视频无字幕，可点右侧「本地转写」用语音识别生成）</div>';
      }
      var tabs = [['timeline', '时间轴'], ['script', '文稿'], ['text', '纯文本'], ['ai', 'AI 总结'], ['style', '风格分析'], ['asr', '◎ 本地转写']];
      bodyHtml += '<div class="bui-tabs sub-tabs">' + tabs.map(function (t) {
        return '<button type="button" class="bui-tab' + (st.tab === t[0] ? ' active' : '') + '" data-sub-tab="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div><div class="bui-sub-view" id="buiSubViewArea">';

      if (st.tab === 'asr') {
        bodyHtml += '<div class="sub-panel sub-asr-panel"><div class="sub-panel-head"><div class="sub-panel-title">本地离线语音识别<span class="sub-panel-hint">SenseVoice · 不上传音频 · 生成独立本地字幕轨</span></div></div><div id="buiInlineAsrHost"></div></div>';
      } else if (st.loading) {
        bodyHtml += '<div class="bui-sub-loading"><span class="spinner"></span> 正在拉取字幕内容…</div>';
      } else if (st.track && st.cues.length) {
        var lastTo = st.cues[st.cues.length - 1].to || 0;
        var durSec = st.info.duration || (st.info.pages[st.pageIdx] && st.info.pages[st.pageIdx].duration) || 0;
        if (durSec > 60 && lastTo < durSec * 0.55 && !st.track.local) {
          bodyHtml += '<div class="bui-warn-bar">字幕可能不全：字幕最晚只到 <b>' + fmtSec(lastTo) + '</b>（视频总长 ' + fmtSec(durSec) + '）。可切到「本地转写」离线识别完整音频。</div>';
        } else if (st.track.local) {
          bodyHtml += '<div class="bui-ok-bar">当前为「本地语音识别」字幕轨（共 ' + st.cues.length + ' 条），在浏览器本机离线生成，未上传音频。</div>';
        }

        if (st.tab === 'timeline') {
          var cueCntTxt = st.cueQuery.trim() ? ('匹配 ' + filteredCues(st).length + ' / ' + st.cues.length + ' 条') : (st.cues.length + ' 条字幕');
          bodyHtml += '<div class="sub-panel sub-timeline-panel">'
            + '<div class="sub-panel-head sub-timeline-head">'
            + '<div class="sub-search"><input class="vsearch" id="buiSubCueQ" type="search" placeholder="搜索当前字幕关键词…" value="' + esc(st.cueQuery) + '" autocomplete="off"><span class="sub-count" id="buiSubCueCnt">' + cueCntTxt + '</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-txt-timeline">带时间 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button></div>'
            + '</div>'
            + '<div class="sub-cue-list bui-cue-list" id="buiSubCueListWrap">' + cueListHtml(st) + '</div>'
            + '<div class="sub-foot-hint">点任意一句可用底部播放器从该句起试听</div>'
            + '</div>';
        } else if (st.tab === 'script') {
          var sc = BUI.buildSubtitleScript(st.cues);
          bodyHtml += '<div class="sub-panel sub-script-panel">'
            + '<div class="sub-panel-head"><div class="sub-panel-title">整理后的口播文稿<span class="sub-panel-hint">' + sc.paragraphs.length + ' 个自然段 · 约 ' + fmtExact(sc.charCount) + ' 字 · 已去除 ' + sc.removedFillerCount + ' 条独立语气词、自动补标点与分段</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-script">复制文稿</button><button type="button" class="btn ghost sm" data-sub-act="export-script">导出文稿 TXT</button></div></div>'
            + '<div class="sub-reading bui-script-box">' + sc.paragraphs.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>'
            + '</div>';
        } else if (st.tab === 'text') {
          bodyHtml += '<div class="sub-panel sub-text-panel">'
            + '<div class="sub-panel-head"><div class="sub-panel-title">纯文本字幕<span class="sub-panel-hint">' + st.cues.length + ' 条字幕</span></div>'
            + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="copy-full">复制全文</button><button type="button" class="btn ghost sm" data-sub-act="export-txt">导出 TXT</button><button type="button" class="btn ghost sm" data-sub-act="export-srt">导出 SRT</button><button type="button" class="btn ghost sm" data-sub-act="export-ass">导出 ASS</button></div></div>'
            + '<div class="sub-reading sub-text-reading bui-text-plain">' + st.cues.map(function (c) { return esc(c.content); }).join('<br>') + '</div>'
            + '</div>';
        } else if (st.tab === 'ai') {
          bodyHtml += renderAiView(st);
        } else if (st.tab === 'style') {
          bodyHtml += renderStyleView(st);
        }
      } else if (st.track && !st.cues.length && !st.loading) {
        bodyHtml += '<div class="bui-empty-box"><p>这条字幕轨内容为空，可在上方切换其他语言字幕轨，或切到「本地转写」用语音识别生成。</p></div>';
      } else if (!st.track && !st.loading) {
        bodyHtml += '<div class="bui-empty-box"><p>该视频暂无可用 B 站字幕轨</p><p class="hint">很多新视频或未开启 AI 字幕的 UP 主会没有官方字幕。可直接使用本地离线语音识别生成完整字幕。</p><div style="margin-top:12px"><button type="button" class="btn" data-sub-act="asr">◎ 立即本地转字幕</button></div></div>';
      }
      bodyHtml += '</div>';
    }

    b.innerHTML = head + '<div class="btp-body">' + bodyHtml + '</div>';
    if (st.tab === 'asr' && BUI.inlineAsr) {
      BUI.inlineAsr.mount($('buiInlineAsrHost'), { bvid: st.bvid, cid: st.cid, title: pageTitle(st), pic: st.info && st.info.pic }, afterInlineAsr(st));
    }
    if (st.tab === 'style') scheduleSubCloudLayout();
  }

  function renderAiView(st) {
    var s = st.aiSummary;
    if (st.aiLoading) {
      if (isLocalTrackObj(st.track)) return '<div class="sub-panel"><div class="bui-sub-loading"><span class="spinner"></span> 正在调用 GLM 总结本地字幕（约 5–20 秒）…</div><p class="hint" style="text-align:center;margin-top:6px">首选 GLM 生成；未登录、超时或调用失败时会自动降级为浏览器本地离线摘要</p></div>';
      return '<div class="sub-panel"><div class="bui-sub-loading"><span class="spinner"></span> 正在生成 AI 总结（服务端拉取字幕并调用 GLM 模型，约 5–20 秒）…</div><p class="hint" style="text-align:center;margin-top:6px">生成后按视频与字幕轨缓存在本浏览器，重复打开不再消耗额度</p></div>';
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
    var aiHint = (aiKind ? aiKind + ' · ' : '') + (s.createdAt ? '生成于 ' + new Date(s.createdAt).toLocaleString('zh-CN') : '');
    var aiNote = '';
    if (isLocalAi) {
      if (s.fallback) aiNote = '当前为本地语音识别字幕，GLM 暂不可用' + (s.fallbackReason ? '（' + s.fallbackReason + '）' : '') + '，已自动降级为浏览器本地离线摘要；可点击「重新生成」重试 GLM。';
      else aiNote = '当前为本地语音识别字幕，总结由浏览器在本地离线抽取生成（不调用 GLM、无需登录、不消耗额度）。';
    } else if (isLocalTr) {
      aiNote = '当前为本地语音识别字幕，已由中继调用 GLM 模型生成总结；GLM 不可用时会自动降级为本地离线摘要。';
    }
    var html = '<div class="sub-panel sub-ai-panel">'
      + '<div class="sub-panel-head"><div class="sub-panel-title">AI 总结' + (aiHint ? '<span class="sub-panel-hint">' + esc(aiHint) + '</span>' : '') + '</div>'
      + '<div class="sub-actions"><button type="button" class="btn sm sub-btn-soft" data-sub-act="ai-copy">复制总结</button><button type="button" class="btn ghost sm" data-sub-act="ai-retry">重新生成</button></div></div>'
      + (aiNote ? '<p class="hint" style="margin:-2px 0 10px">' + esc(aiNote) + '</p>' : '');
    if (s.tldr) html += '<div class="bui-ai-tldr"><div class="bui-ai-label">一句话总结</div><div class="bui-ai-tldr-t">' + esc(s.tldr) + '</div></div>';
    var leftHtml = '', rightHtml = '';
    if (s.points && s.points.length) {
      leftHtml = '<div class="sub-ai-card"><div class="bui-ai-h">核心要点</div><ol class="bui-ai-points">' + s.points.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ol></div>';
    }
    if (s.chapters && s.chapters.length) {
      rightHtml = '<div class="sub-ai-card"><div class="bui-ai-h">章节时间线<span class="hint">点击章节可用音频跳转试听</span></div><div class="bui-ai-chs">' + s.chapters.map(function (c) {
        var sec = parseDurSec(c.time);
        return '<div class="bui-ai-ch" data-cue-from="' + sec + '"><span class="bui-ai-ch-t">' + esc(c.time) + '</span><span>' + esc(c.title) + '</span></div>';
      }).join('') + '</div></div>';
    }
    if (leftHtml || rightHtml) {
      html += '<div class="sub-ai-grid' + ((!leftHtml || !rightHtml) ? ' single' : '') + '">' + leftHtml + rightHtml + '</div>';
    }
    if (s.keywords && s.keywords.length) {
      html += '<div class="sub-ai-card sub-ai-kw"><div class="bui-ai-h">关键词</div><div class="bui-kw-chips">' + s.keywords.map(function (k) { return '<span class="bui-kw">' + esc(k) + '</span>'; }).join('') + '</div></div>';
    }
    html += '</div>';
    return html;
  }

  function renderStyleView(st) {
    var a = analyzeCues(st.cues);
    var html = '<div class="sub-panel sub-style-panel">'
      + '<div class="sub-panel-head"><div class="sub-panel-title">口播风格画像<span class="sub-panel-hint">' + esc(buildStyleFp(a)) + '</span></div>'
      + '<div class="sub-actions"><button type="button" class="btn ghost sm" data-sub-act="style-copy">复制风格摘要</button></div></div>'
      + '<div class="kpi-grid sub-kpi-grid">'
      + kpi('字幕条数', fmtExact(a.nCues), '条', '共 ' + fmtExact(a.totalChars) + ' 个有效字')
      + kpi('平均字数', a.avgChars.toFixed(1), '字', '中位数 ' + a.medianChars + ' 字')
      + kpi('字数 P90', String(a.p90Chars), '字', '90% 的字幕不超过该长度')
      + kpi('语速', a.cps.toFixed(2), '字/秒', '约 ' + Math.round(a.cps * 60) + ' 字/分钟')
      + kpi('字幕密度', a.cuesPerMin.toFixed(1), '条/分钟', '平均每条约 ' + a.avgCueDur.toFixed(2) + ' 秒')
      + kpi('条间停顿', a.avgGap.toFixed(2), '秒', '相邻字幕平均间隔')
      + '</div></div>';
    var freq = BUI.extractWordFreq(st.cues.map(function (c) { return c.content; }), 28);
    html += '<div class="sub-panel sub-cloud-panel">'
      + '<div class="sub-panel-head"><div class="sub-panel-title">字幕词云<span class="sub-panel-hint">自动过滤常见虚词与口头禅 · 点击词语可复制并查看出现次数</span></div></div>'
      + '<div class="sub-cloud-box">' + BUI.wordCloudHtml(freq, 'square') + '</div>'
      + '</div>';
    return html;
  }
})();
