/* bilibili-up-insight · Web 扩展核心层（字幕缓存、工具算法、通用弹窗、视频操作菜单） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var LS_SUB_CUES = 'bui-sub-cues-v1';
  var LS_AI_SUMMARY = 'bui-ai-summary-v1';
  var LS_SETTINGS = 'bui-settings-v1';

  BUI.LS_SUB_CUES = LS_SUB_CUES;
  BUI.LS_AI_SUMMARY = LS_AI_SUMMARY;

  function lsGet(key, fallback) {
    try { var raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function lsSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  BUI.lsGet = lsGet;
  BUI.lsSet = lsSet;

  BUI.settings = Object.assign({ defaultSubCount: 10, favMaxCount: 100 }, lsGet(LS_SETTINGS, {}));
  BUI.saveSettings = function () { lsSet(LS_SETTINGS, BUI.settings); };

  BUI.fmtClockMs = function (ms, withMs) {
    ms = Math.max(0, Math.round(Number(ms) || 0));
    var totalSec = Math.floor(ms / 1000);
    var h = Math.floor(totalSec / 3600), m = Math.floor((totalSec % 3600) / 60), s = totalSec % 60;
    var p = function (x) { return String(x).padStart(2, '0'); };
    var base = h > 0 ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
    return withMs ? base + '.' + String(ms % 1000).padStart(3, '0') : base;
  };

  BUI.srtTime = function (sec) {
    var ms = Math.max(0, Math.round((Number(sec) || 0) * 1000));
    var h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000), rem = ms % 1000;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + ',' + String(rem).padStart(3, '0');
  };

  BUI.assTime = function (sec) {
    var cs = Math.max(0, Math.round((Number(sec) || 0) * 100));
    var h = Math.floor(cs / 360000), m = Math.floor((cs % 360000) / 6000), s = Math.floor((cs % 6000) / 100), c = cs % 100;
    return h + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(c).padStart(2, '0');
  };

  BUI.buildSrt = function (cues) {
    return cues.map(function (c, i) {
      var from = Number(c.from) || 0, to = Math.max(from + 0.05, Number(c.to) || from + 1);
      return (i + 1) + '\n' + BUI.srtTime(from) + ' --> ' + BUI.srtTime(to) + '\n' + String(c.content || '').trim() + '\n';
    }).join('\n');
  };

  BUI.buildAss = function (cues, title) {
    var head = '[Script Info]\nScriptType: v4.00+\nTitle: ' + String(title || '').replace(/\r?\n/g, ' ') + '\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n' +
      '[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n' +
      'Style: Default,Microsoft YaHei,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,36,1\n\n' +
      '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
    return head + cues.map(function (c) {
      var from = Number(c.from) || 0, to = Math.max(from + 0.05, Number(c.to) || from + 1);
      var text = String(c.content || '').replace(/\r?\n/g, '\\N').replace(/\{/g, '（').replace(/\}/g, '）');
      return 'Dialogue: 0,' + BUI.assTime(from) + ',' + BUI.assTime(to) + ',Default,,0,0,0,,' + text;
    }).join('\n');
  };

  BUI.safeFileName = function (s) {
    var out = String(s || 'bilibili').trim().replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/\s+/g, ' ').slice(0, 80).replace(/[.\s]+$/g, '').trim();
    return out || 'bilibili';
  };

  /* ================= 视频输入解析（BV / av / b23 短链 / p 分 P） ================= */
  function avToBv(aid) {
    var XOR = 23442827791579n, MAX = 1n << 51n;
    var ALPHA = 'FcwAPNKTMug3GV5Lj7EJnHpWsx4tb8haYeviqBz6rkCy12mUSDQX9RdoZf';
    var MAP = [8, 7, 0, 5, 1, 3, 2, 4, 6];
    var bv = Array(9).fill('');
    var tmp = (MAX | BigInt(aid)) ^ XOR;
    for (var i = 0; i < 9; i++) {
      bv[MAP[i]] = ALPHA[Number(tmp % 58n)];
      tmp /= 58n;
    }
    return 'BV1' + bv.join('');
  }
  function extractBvSync(s) {
    s = String(s || '').trim();
    var m = s.match(/[Bb][Vv][0-9A-Za-z]{10}/);
    if (m) return 'BV' + m[0].slice(2);
    var am = s.match(/(?:^|[^0-9A-Za-z])av(\d+)/i) || s.match(/[?&]aid=(\d+)/i);
    if (am) return avToBv(am[1]);
    if (/^[0-9A-Za-z]{10,16}$/.test(s)) return s;
    return '';
  }
  BUI.avToBv = avToBv;
  BUI.extractBv = extractBvSync;
  BUI.parseVideoInput = async function (raw) {
    var s = String(raw || '').trim();
    if (!s) return { bvid: '', page: 0 };
    function pageFrom(str) {
      var m = String(str || '').match(/[?&]p=(\d+)/i);
      return m ? Math.max(1, parseInt(m[1], 10) || 1) : 0;
    }
    var bvid = extractBvSync(s);
    var page = pageFrom(s);
    if (!bvid && /b23\.tv\//i.test(s)) {
      var short = s.match(/https?:\/\/b23\.tv\/[0-9A-Za-z]+/i);
      if (short) {
        try {
          var base = (typeof WORKER_BASE !== 'undefined' && WORKER_BASE) ? WORKER_BASE : 'https://bili-edge.jingweb.me';
          var ctrl = new AbortController();
          var timer = setTimeout(function () { ctrl.abort(); }, 12000);
          var res = await fetch(base + '/resolve?url=' + encodeURIComponent(short[0]), { signal: ctrl.signal });
          clearTimeout(timer);
          var j = await res.json();
          var resolved = (j && j.code === 0 && j.data && j.data.url) ? j.data.url : '';
          if (resolved) { bvid = extractBvSync(resolved); page = pageFrom(resolved) || page; }
        } catch (e) { /* 短链解析失败则按未识别处理 */ }
      }
    }
    return { bvid: bvid || '', page: page || 0 };
  };

  BUI.downloadBlob = function (blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1500);
  };

  BUI.downloadText = function (text, filename, mime) {
    BUI.downloadBlob(new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' }), filename);
  };

  /* ================= 通用弹窗栈 ================= */
  var modalSeq = 0;
  BUI.openModal = function (opts) {
    opts = opts || {};
    var mask = document.createElement('div');
    mask.className = 'bui-mask';
    mask.id = 'buiModal' + (++modalSeq);
    var card = document.createElement('div');
    card.className = 'bui-modal ' + (opts.size === 'lg' ? 'bui-modal-lg' : opts.size === 'xl' ? 'bui-modal-xl' : opts.size === 'sm' ? 'bui-modal-sm' : '');
    card.innerHTML = '<div class="bui-modal-head"><div class="bui-modal-title">' + (opts.titleHtml || esc(opts.title || '')) + '</div><button type="button" class="bui-icon-btn bui-modal-x" aria-label="关闭">✕</button></div><div class="bui-modal-body"></div>';
    mask.appendChild(card);
    document.body.appendChild(mask);
    var body = card.querySelector('.bui-modal-body');
    if (opts.el) body.appendChild(opts.el); else if (opts.html != null) body.innerHTML = opts.html;

    var closed = false;
    function close() {
      if (closed) return;
      closed = true;
      mask.remove();
      document.body.classList.toggle('bui-lock', document.querySelectorAll('.bui-mask, .bui-player-overlay.open').length > 0);
      if (opts.onClose) opts.onClose();
    }
    card.querySelector('.bui-modal-x').addEventListener('click', close);
    mask.addEventListener('mousedown', function (e) { if (e.target === mask && opts.maskClose !== false) close(); });
    mask.style.zIndex = String(900 + modalSeq * 2);
    document.body.classList.add('bui-lock');
    return { el: card, body: body, mask: mask, close: close, isClosed: function () { return closed; } };
  };

  BUI.confirmDialog = function (title, message, okText) {
    return new Promise(function (resolve) {
      var m = BUI.openModal({
        title: title || '请确认',
        html: '<p class="bui-confirm-text">' + esc(message || '') + '</p><div class="bui-modal-foot"><button class="btn ghost sm" data-x="cancel">取消</button><button class="btn sm" data-x="ok">' + esc(okText || '确定') + '</button></div>',
        onClose: function () { resolve(false); },
      });
      m.el.querySelector('[data-x="cancel"]').addEventListener('click', function () { m.close(); });
      m.el.querySelector('[data-x="ok"]').addEventListener('click', function () {
        m.el.querySelector('[data-x="ok"]').disabled = true;
        m.body.innerHTML = ''; resolve(true); m.close();
      });
    });
  };

  /* ================= 下拉菜单（单例） ================= */
  var menuEl = null;
  function closeMenu() { if (menuEl) { menuEl.remove(); menuEl = null; } }
  document.addEventListener('click', function (e) {
    if (menuEl && !menuEl.contains(e.target) && !e.target.closest('[data-bui-menu]')) closeMenu();
  });
  window.addEventListener('scroll', closeMenu, true);
  window.addEventListener('resize', closeMenu);

  BUI.showMenu = function (anchor, items) {
    closeMenu();
    menuEl = document.createElement('div');
    menuEl.className = 'bui-menu';
    menuEl.innerHTML = items.map(function (it, i) {
      if (it.sep) return '<div class="bui-menu-sep"></div>';
      return '<button type="button" class="bui-menu-item' + (it.danger ? ' danger' : '') + '" data-i="' + i + '"' + (it.disabled ? ' disabled' : '') + '>' + esc(it.label) + '</button>';
    }).join('');
    document.body.appendChild(menuEl);
    var r = anchor.getBoundingClientRect();
    var mw = menuEl.offsetWidth || 180, mh = menuEl.offsetHeight || 200;
    var left = Math.min(window.innerWidth - mw - 8, Math.max(8, r.right - mw));
    var top = r.bottom + 4;
    if (top + mh > window.innerHeight - 8) top = Math.max(8, r.top - mh - 4);
    menuEl.style.left = (left + window.scrollX) + 'px';
    menuEl.style.top = (top + window.scrollY) + 'px';
    menuEl.querySelectorAll('.bui-menu-item').forEach(function (b) {
      b.addEventListener('click', function () {
        var it = items[Number(b.getAttribute('data-i'))];
        closeMenu();
        if (it && it.onClick) it.onClick();
      });
    });
  };

  /* ================= 视频信息 / 字幕轨 / 字幕内容缓存 ================= */
  var viewCache = {};
  BUI.getVideoInfo = async function (bvid, force) {
    if (!force && viewCache[bvid]) return viewCache[bvid];
    var j = await biliFetch('api', 'x/web-interface/view', { bvid: bvid });
    if (!j || j.code !== 0 || !j.data) throw new Error('获取视频信息失败：' + ((j && j.message) || 'code ' + (j && j.code)));
    var d = j.data;
    var norm = {
      bvid: bvid, cid: d.cid, title: d.title || '', desc: d.desc || '', tname: d.tname || '',
      pic: picUrl(d.pic || ''), duration: Number(d.duration) || 0, pubdate: d.pubdate || 0,
      owner: (d.owner && d.owner.name) || '', ownerMid: d.owner && d.owner.mid,
      stat: d.stat || {}, pages: Array.isArray(d.pages) ? d.pages.map(function (p) { return { cid: p.cid, page: p.page, part: p.part || '', duration: Number(p.duration) || 0 }; }) : [],
    };
    viewCache[bvid] = norm;
    return norm;
  };

  var PLAYER_PARAMS = typeof PLAYER_DM_PARAMS !== 'undefined' ? PLAYER_DM_PARAMS : {
    dm_img_list: '[]',
    dm_img_str: 'V2ViR0wgMS4wIChPcGVuR0wgRVMgMi4wIENocm9taXVtKQ',
    dm_cover_img_str: 'QU5HTEUgKE5WSURJQSwgTlZJRElBIEdlRm9yY2UgUlRYIDQwNjAgTGFwdG9wIEdQVSAoMHgwMDAwMjhFMCkgRGlyZWN0M0QxMSB2c181XzAgcHNfNV8wLCBEM0QxMSlHb29nbGUgSW5jLiAoTlZJRElBKQ',
    dm_img_inter: '{"ds":[],"wh":[5231,6067,75],"of":[475,950,475]}',
  };

  BUI.getPlayerSubInfo = async function (bvid, cid) {
    // 与 tools/bili-subtitle 保持一致：播放器字幕列表必须走 WBI 签名接口并携带设备指纹参数，
    // 未签名的 x/player/v2 会返回 subtitle_url 为空，导致 CC 字幕无法下载。
    var j = await signedFetch('x/player/wbi/v2', Object.assign({ bvid: bvid, cid: cid }, PLAYER_PARAMS));
    if (!j || j.code !== 0) {
      var code = j && j.code;
      if (code === -412 || code === -352 || code === 412) throw new Error('B 站返回 ' + code + '（请求过于频繁，触发临时限流），请稍等 5–15 分钟再试');
      throw new Error('字幕列表失败：' + ((j && j.message) || ('code ' + code)));
    }
    var subObj = (j.data && j.data.subtitle) || {};
    return {
      needLogin: !!subObj.need_login_subtitle,
      tracks: (subObj.subtitles || []).map(function (s) {
        var u = String(s.subtitle_url || '');
        if (u.indexOf('//') === 0) u = 'https:' + u;
        return { lan: s.lan || '', lanDoc: s.lan_doc || s.lan || '', url: u };
      }).filter(function (t) { return !!t.url; }),
    };
  };

  function subStore() { return lsGet(LS_SUB_CUES, {}); }
  BUI.getCachedCues = function (bvid, lan) {
    var all = subStore();
    var hit = all[bvid + '|' + lan];
    return hit && Array.isArray(hit.cues) ? hit : null;
  };
  BUI.listLocalAsrTracks = function (bvid) {
    var all = subStore(), out = [];
    for (var k in all) {
      var v = all[k];
      if (v && v.bvid === bvid && String(v.lan).indexOf('local-') === 0 && v.cues && v.cues.length) out.push(v);
    }
    return out;
  };
  BUI.saveCues = function (entry) {
    var all = subStore();
    all[entry.bvid + '|' + entry.lan] = entry;
    var keys = Object.keys(all).sort(function (a, b) { return (all[a].ts || 0) - (all[b].ts || 0); });
    while (keys.length > 60) delete all[keys.shift()];
    // localStorage 超限保护：逐步减少保留条数
    while (!lsSet(LS_SUB_CUES, all) && keys.length > 5) {
      delete all[keys.shift()];
    }
  };

  BUI.loadSubtitleTrack = async function (bvid, cid, track, force, onStage) {
    var cached = !force && track.lan ? BUI.getCachedCues(bvid, track.lan) : null;
    if (cached && cached.cid === cid) return cached;
    if (String(track.lan).indexOf('local-') === 0) {
      var localHit = BUI.getCachedCues(bvid, track.lan);
      if (localHit) return localHit;
      throw new Error('本地语音字幕轨尚未生成或缓存已清理');
    }
    if (onStage) onStage('正在下载字幕内容…');
    var sj = await fetchSubtitleJson(track.url);
    var raw = (sj && Array.isArray(sj.body)) ? sj.body : [];
    var cues = raw.filter(function (c) { return c && typeof c.content === 'string'; }).map(function (c) {
      return { from: Number(c.from) || 0, to: Number(c.to) || 0, content: String(c.content).trim() };
    }).sort(function (a, b) { return a.from - b.from; });
    var entry = { bvid: bvid, cid: cid, title: track.title || '', pic: track.pic || '', lan: track.lan, lanDoc: track.lanDoc || track.lan, cues: cues, ts: Date.now() };
    BUI.saveCues(entry);
    return entry;
  };

  BUI.pickDefaultTrack = function (tracks) {
    return tracks.find(function (s) { return s.lan === 'ai-zh'; })
      || tracks.find(function (s) { return s.lan && s.lan.indexOf('zh') === 0; })
      || tracks[0] || null;
  };

  BUI.fetchBestCues = async function (bvid, cidHint, force) {
    var info = await BUI.getVideoInfo(bvid);
    var cid = cidHint || info.cid;
    var sub = await BUI.getPlayerSubInfo(bvid, cid);
    var best = BUI.pickDefaultTrack(sub.tracks);
    if (!best) {
      var locals = BUI.listLocalAsrTracks(bvid);
      if (locals.length) return locals[locals.length - 1];
      return null;
    }
    return await BUI.loadSubtitleTrack(bvid, cid, Object.assign({ title: info.title, pic: info.pic }, best), force, null);
  };

  /* ================= AI 总结缓存 ================= */
  BUI.aiCacheGet = function (bvid, lan) {
    var all = lsGet(LS_AI_SUMMARY, {});
    return all[bvid + '|' + lan] || null;
  };
  BUI.aiCacheSet = function (bvid, lan, data) {
    var all = lsGet(LS_AI_SUMMARY, {});
    delete all[bvid + '|' + lan];
    all[bvid + '|' + lan] = Object.assign({}, data, { createdAt: Date.now() });
    var keys = Object.keys(all);
    while (keys.length > 80) { delete all[keys.shift()]; }
    lsSet(LS_AI_SUMMARY, all);
  };
  BUI.aiCacheRemove = function (bvid, lan) {
    var all = lsGet(LS_AI_SUMMARY, {});
    delete all[bvid + '|' + lan];
    lsSet(LS_AI_SUMMARY, all);
  };

  /* ================= 文稿整理（移植 subtitle_script.dart） ================= */
  BUI.buildSubtitleScript = function (cues) {
    var items = [], removed = 0;
    var fillerRe = /^(?:嗯+|啊+|呃+|额+|哦+|哎+|诶+|唉+)[\s，,。.!！?？…、~～]*$/;
    var discourseRe = /^(?:但是|不过|所以|因此|总之|首先|其次|最后|另外|接下来|其实|说白了|换句话说|而且|并且|因为|如果|只要|可是|然而)/;
    var endsSentence = function (t) { return /[。！？!?…]$/.test(t.trimRight()); };
    var endsPunct = function (t) { return /[。！？!?…，,、；;：:]$/.test(t.trimRight()); };
    var norm = function (s) { return String(s || '').replace(/\u00A0/g, ' ').replace(/[ \t\u3000]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim(); };

    (cues || []).forEach(function (c) {
      var t = norm(c.content);
      if (!t) return;
      if (fillerRe.test(t)) { removed++; return; }
      if (items.length && items[items.length - 1].text === t) {
        items[items.length - 1].to = Math.max(items[items.length - 1].to, c.to); return;
      }
      items.push({ text: t, from: c.from, to: c.to });
    });

    var paras = [], buf = '', sentenceCount = 0, phraseChars = 0;
    function flush() {
      var p = buf.trim();
      buf = ''; sentenceCount = 0; phraseChars = 0;
      if (!p) return;
      p = p.replace(/[，,、；;：:]+$/, '。');
      if (!endsSentence(p)) p += '。';
      paras.push(p);
    }
    for (var i = 0; i < items.length; i++) {
      var cur = items[i], next = i + 1 < items.length ? items[i + 1] : null;
      buf += cur.text;
      phraseChars += cur.text.length;
      if (endsSentence(cur.text)) { sentenceCount++; phraseChars = 0; }
      else if (endsPunct(cur.text)) { phraseChars = 0; }
      else if (next) {
        var gap = Math.min(30, Math.max(0, next.from - cur.to));
        if (discourseRe.test(next.text) || gap >= 1.25) { buf += '。'; sentenceCount++; phraseChars = 0; }
        else if (gap >= 0.5 || phraseChars >= 26) { buf += '，'; phraseChars = 0; }
      }
      if (!next) { flush(); continue; }
      var g2 = Math.min(30, Math.max(0, next.from - cur.to));
      var pending = buf.trimRight();
      var shouldBreak = g2 >= 2.4 || pending.length >= 210 || (endsSentence(pending) && (pending.length >= 150 || (sentenceCount >= 4 && pending.length >= 95)));
      if (shouldBreak) flush();
    }
    var text = paras.join('\n\n');
    return { paragraphs: paras, text: text, originalCueCount: (cues || []).length, removedFillerCount: removed, charCount: text.replace(/\n/g, '').length };
  };

  /* ================= 词频提取（移植 subtitle_word_cloud.dart） ================= */
  var SINGLE_STOP = new Set(['的','了','是','我','你','他','她','它','们','这','那','就','都','也','和','与','及','或','在','呢','吗','啊','吧','呀','嘛','哦','哈','把','被','给','而','并','以','里','于','么','咱','俺','您','万','亿']);
  var MULTI_STOP = ['为什么','怎么样','怎么办','什么','怎么','这个','那个','这些','那些','这样','那样','这种','那种','这里','那里','我们','你们','他们','她们','它们','咱们','大家','自己','别人','就是','不是','可以','可能','应该','没有','还是','但是','因为','所以','如果','然后','其实','现在','今天','明天','昨天','时候','一个','一下','一点','一些','一样','一起','一直','一定','已经','曾经','非常','特别','真的','觉得','知道','看到','听到','起来','出来','过来','进去','上来','下去','东西','事情','问题','方面','地方','部分','的话','来说','来看','比如','例如','而且','或者','以及','只要','只有','只是','不过','虽然','当然','于是','因此','所谓','关于','对于','通过','进行','使用','需要','能够','不能','不要','不会','不用','好多','很多','所有','每个','每天','每年','第一','第二','第三','了吗','一会儿','一下子','之后','之前','以后','以前','的时候','有没有','是不是','能不能','会不会','要不要','对不对','好不好','对吧','比如说','并不','而是','这片','那片','一片','总之','另外','同时','首先','其次','最后'];
  var EN_STOP = new Set(['the','and','you','to','of','in','is','it','that','for','on','with','this','we','are','be','as','at','or','by','from','but','not','have','has','was','were','an','if','so','do','does','did','can','will','just','my','me','he','she','they','them','their','our','your','i','a','am','been','being','there','here','what','when','where','who','how','why','all','any','some','one','two','about','into','over']);

  function hasStopWord(s) {
    for (var i = 0; i < s.length; i++) if (SINGLE_STOP.has(s[i])) return true;
    for (var j = 0; j < MULTI_STOP.length; j++) if (s.indexOf(MULTI_STOP[j]) >= 0) return true;
    return false;
  }

  BUI.extractWordFreq = function (texts, limit) {
    limit = limit || 28;
    var lines = Array.from(texts || []);
    if (!limit || !lines.length) return [];
    var counts = {}, display = {}, leftCtx = {}, rightCtx = {};
    function add(key, word, left, right) {
      counts[key] = (counts[key] || 0) + 1;
      if (!(key in display)) display[key] = word;
      if (left != null && right != null) {
        (leftCtx[key] || (leftCtx[key] = new Set())).add(left);
        (rightCtx[key] || (rightCtx[key] = new Set())).add(right);
      }
    }
    var hanRe = /[\u4e00-\u9fff]+/g, latinRe = /[A-Za-z0-9][A-Za-z0-9+#&._-]*/g;
    lines.forEach(function (raw) {
      var text = String(raw || '').trim();
      if (!text) return;
      var hm, hms = text.match(hanRe) || [];
      hms.forEach(function (chunk) {
        if (chunk.length < 2) return;
        for (var len = 2; len <= Math.min(4, chunk.length); len++) {
          for (var i = 0; i + len <= chunk.length; i++) {
            var cand = chunk.substr(i, len);
            if (hasStopWord(cand)) continue;
            if (cand.charAt(0) === '片' && !{ '片段': 1, '片头': 1, '片尾': 1, '片场': 1, '片花': 1 }[cand]) continue;
            add(cand, cand, i === 0 ? '^' : chunk[i - 1], i + len === chunk.length ? '$' : chunk[i + len]);
          }
        }
      });
      var lm, lms = text.match(latinRe) || [];
      lms.forEach(function (tok) {
        tok = tok.replace(/[._-]+$/, '');
        if (tok.length < 2 || /^\d+$/.test(tok)) return;
        var lower = tok.toLowerCase();
        if (EN_STOP.has(lower)) return;
        add('en:' + lower, tok);
      });
    });
    if (!Object.keys(counts).length) return [];
    var hasRepeated = Object.values(counts).some(function (c) { return c >= 2; });
    var pool = Object.keys(counts).map(function (k) { return { key: k, value: counts[k] }; }).filter(function (e) {
      if (hasRepeated && e.value < 2) return false;
      if (e.key.indexOf('en:') === 0) return true;
      var lc = leftCtx[e.key] ? leftCtx[e.key].size : 0;
      var rc = rightCtx[e.key] ? rightCtx[e.key].size : 0;
      if (lc === 1 && rc === 1 && leftCtx[e.key].has('^') && rightCtx[e.key].has('$')) return true;
      return lc + rc >= 3;
    });
    var scoreOf = function (e) { return e.value * Math.pow((display[e.key] || '').length || 2, 0.9); };
    pool.sort(function (a, b) {
      var sa = scoreOf(a), sb = scoreOf(b);
      if (sa !== sb) return sb - sa;
      if (a.value !== b.value) return b.value - a.value;
      var la = display[a.key].length, lb = display[b.key].length;
      return la !== lb ? lb - la : a.key.localeCompare(b.key);
    });
    var out = [];
    for (var p = 0; p < pool.length; p++) {
      var e = pool[p], word = display[e.key] || e.key, lower = word.toLowerCase(), fragment = false;
      for (var q = 0; q < pool.length; q++) {
        var other = pool[q];
        if (other.key === e.key || other.value < e.value) continue;
        var ow = display[other.key] || other.key;
        if (ow.length > word.length && ow.toLowerCase().indexOf(lower) >= 0) { fragment = true; break; }
      }
      if (fragment) continue;
      var conflict = out.some(function (picked) {
        var pw = picked.word.toLowerCase();
        return pw.indexOf(lower) >= 0 || lower.indexOf(pw) >= 0;
      });
      if (conflict) continue;
      out.push({ word: word, count: e.value });
      if (out.length >= limit) break;
    }
    return out;
  };

  BUI.wordCloudHtml = function (freq, attr) {
    if (!freq || !freq.length) return '<div class="empty-note">文本太少，暂未提取到高频词。</div>';
    var isDm = attr === 'danmaku' || attr === 'square';
    var colors = ['#c9426b', '#0969da', '#1a7f37', '#7c3aed', '#bc4c00', '#0e7490'];
    var dmPalette = ['#30363D', '#57606A', '#C94B73'];
    var maxC = freq[0].count || 1;
    var minC = isDm
      ? Math.min.apply(null, freq.map(function (w) { return w.count || 0; }))
      : (freq[freq.length - 1].count || 1);
    return '<div class="bui-cloud' + (isDm ? ' bui-cloud-dm' : '') + '">' + freq.map(function (w, i) {
      var ratio = maxC === minC ? 0.5 : (w.count - minC) / (maxC - minC);
      var size, col, op, fw = '';
      if (isDm) {
        size = (13 + 16 * Math.pow(Math.max(0, Math.min(1, ratio)), 0.72)).toFixed(1);
        col = i < 2 ? '#c9426b' : (i < 6 ? '#18191c' : dmPalette[i % 3]);
        op = i < 2 ? '1' : '0.92';
        fw = ';font-weight:' + (i < 2 ? 900 : (i < 8 ? 800 : 700));
      } else {
        size = (14 + ratio * 22).toFixed(1);
        col = colors[i % colors.length];
        op = (0.78 + ratio * 0.22).toFixed(2);
      }
      return '<button type="button" class="bui-cloud-w" style="font-size:' + size + 'px;color:' + col + ';opacity:' + op + fw + '" title="出现 ' + w.count + ' 次" data-word="' + esc(w.word) + '" data-count="' + (w.count || 0) + '">' + esc(w.word) + '</button>';
    }).join('') + '</div>';
  };

  /* ================= 音乐分类器（移植 music_classifier.dart） ================= */
  BUI.classifyMusic = function (title, desc, tname, durationSec) {
    var t = String(title || '').trim().toLowerCase(), d = String(desc || '').trim().toLowerCase(), zone = String(tname || '').trim().toLowerCase();
    var text = t + ' ' + d;
    var strongPos = ['纯音乐','歌词版','官方mv','音乐现场','演唱会','主题曲','片头曲','片尾曲','原声带','vocaloid','remix','ost'];
    var pos = ['翻唱','cover','钢琴','吉他','小提琴','古筝','二胡','演奏','歌曲','新歌','单曲','专辑','原曲','bgm','合唱','说唱','rap','摇滚','民谣','流行','经典老歌','音乐','lyric','歌词'];
    var strongNeg = ['教程','教学','评测','测评','开箱','实况','攻略','速通','解说','讲座','课程','公开课','科普','vlog','采访','花絮','幕后','纪录片','综艺','发布会','新闻','试玩','挑战','reaction','吐槽','编程','考研','论文','答辩','解析','讲解','分析','指南','入门'];
    var weakNeg = ['分享','复盘','对比'];
    var nonMusicZones = ['知识','科技','数码','游戏','动画','影视','娱乐','生活','美食','时尚','汽车','动物','舞蹈','资讯','纪录片','电影','电视剧','综艺','体育','运动','军事','财经','商业','教育','健康','医疗','母婴','户外','旅游','手工','绘画','摄影','设计','编程','鬼畜'];
    var musicZones = ['音乐','mv','vocaloid','电音','翻唱','演奏'];
    var score = 30, reasons = [];
    if (zone) {
      var mz = musicZones.some(function (z) { return zone.indexOf(z) >= 0; });
      var nmz = nonMusicZones.some(function (z) { return zone.indexOf(z) >= 0; });
      if (mz && !nmz) { score += 30; reasons.push('音乐分区'); }
      else if (nmz && !mz) { score -= 40; reasons.push('非音乐分区'); }
    }
    var sp = strongPos.find(function (k) { return t.indexOf(k) >= 0; }) || (/(^|[^a-z])mv([^a-z]|$)/.test(t) ? 'MV' : null);
    if (sp) { score += 35; reasons.push('标题含“' + sp + '”'); }
    else {
      var hits = pos.filter(function (k) { return text.indexOf(k) >= 0; }).length;
      if (hits) { score += 12 + Math.min(2, hits - 1) * 6; reasons.push('音乐关键词'); }
    }
    var sn = strongNeg.find(function (k) { return t.indexOf(k) >= 0; });
    if (sn) { score -= 60; reasons.push('标题含“' + sn + '”'); }
    else {
      var wh = weakNeg.filter(function (k) { return t.indexOf(k) >= 0; }).length;
      if (wh) { score -= Math.min(30, wh * 15); reasons.push('讲解/分析类标题'); }
    }
    if (durationSec > 0) {
      if (durationSec < 20) { score -= 25; reasons.push('时长过短'); }
      else if (durationSec > 2400) { score -= 40; reasons.push('时长超过 40 分钟'); }
      else if (durationSec > 1200) { score -= 20; reasons.push('时长超过 20 分钟'); }
      else if (durationSec >= 45 && durationSec <= 600) score += 8;
    }
    score = Math.max(0, Math.min(100, score));
    if (sn && score > 20) score = 20;
    var kind = score >= 55 ? 'music' : (score <= 20 ? 'nonMusic' : 'uncertain');
    return { kind: kind, score: score, reason: reasons.length ? reasons.join('、') : '缺少明显信号' };
  };

  /* ================= 封面 / 标题复制文本（移植 cover_copy_text.dart） ================= */
  BUI.buildCoverLinks = function (items) {
    var seen = {}, lines = [];
    items.forEach(function (v) { var u = picUrl(v.pic || '').trim(); if (u && !seen[u]) { seen[u] = 1; lines.push(u); } });
    return lines.join('\n');
  };
  BUI.buildTitlesText = function (items) {
    return items.map(function (v) { return String(v.title || '').trim().replace(/\s+/g, ' '); }).filter(Boolean).join('\n');
  };
  BUI.buildPairsText = function (items, numbered) {
    var blocks = [];
    items.forEach(function (v) {
      var t = String(v.title || '').trim().replace(/\s+/g, ' '), u = picUrl(v.pic || '').trim();
      if (!t && !u) return;
      var s = numbered === false ? '' : (blocks.length + 1) + '. ';
      blocks.push((s + t + (t && u ? '\n' : '') + u).trim());
    });
    return blocks.join('\n\n');
  };

  /* ================= 本地字幕 AI 总结（离线抽取式摘要，供本地语音识别轨使用） ================= */
  BUI.localAiSummary = function (cues) {
    var norm = function (s) { return String(s || '').replace(/\u00A0/g, ' ').replace(/[ \t\u3000]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim(); };
    var fillerOnly = /^(?:嗯+|啊+|呃+|额+|哦+|哎+|诶+|唉+|对+|好+|行+)[\s，,。.!！?？…、~～]*$/;
    var leadFiller = /^(?:(?:嗯+|啊+|呃+|额+|哦+|哎+|诶+|唉+|那个|就是|然后|那么|其实)[\s，,、]*)+/;
    var list = [];
    (cues || []).forEach(function (c) {
      var t = norm(c && c.content);
      if (!t || fillerOnly.test(t)) return;
      list.push({ from: Number(c.from) || 0, to: Number(c.to) || 0, text: t });
    });
    if (!list.length) return null;

    // 1) 合并相邻短字幕为句子：优先在句末标点、停顿或自然长度（22–46 字）处断句
    var sents = [], buf = '', bufFrom = 0, bufTo = 0;
    var endRe = /[。！？!?…][”’"」』）)]*$/, softRe = /[，,、；;：:]$/;
    function pushSent() {
      var raw = buf.replace(leadFiller, '').replace(/^[\s，,、；;：:。.!！?？]+/, '').replace(/\s+/g, ' ').trim();
      var f = bufFrom, tt = bufTo;
      buf = '';
      if (!raw) return;
      if (sents.length && sents[sents.length - 1].text === raw) { sents[sents.length - 1].to = Math.max(sents[sents.length - 1].to, tt); return; }
      sents.push({ from: f, to: tt, text: raw, idx: sents.length });
    }
    // 先把带句末标点的整条字幕拆成小句（同一条字幕内多个句子）
    var segs = [];
    list.forEach(function (it) {
      var parts = it.text.match(/[^。！？!?…]+[。！？!?…]*/g) || [it.text];
      var dur = Math.max(0, it.to - it.from);
      parts.forEach(function (p, k) {
        var pt = p.trim();
        if (!pt) return;
        segs.push({ from: it.from + dur * k / parts.length, to: it.from + dur * (k + 1) / parts.length, text: pt });
      });
    });
    segs.forEach(function (it, i) {
      if (buf && /^(?:我们下期|下期视频|下期再见|记得一键三连|如果你觉得这期视频|记得点赞|欢迎订阅)/.test(it.text)) pushSent();
      if (!buf) bufFrom = it.from;
      var curLatin = !/[\u4e00-\u9fff]/.test(it.text) && /[A-Za-z]/.test(it.text);
      if (buf && curLatin && !/\s$/.test(buf) && !/^[\s.,!?;:)]/.test(it.text) && /[A-Za-z0-9.,!?;:)"]$/.test(buf)) buf += ' ';
      else if (buf && !/[\u4e00-\u9fff]/.test(it.text) && curLatin === false && /[A-Za-z0-9.,!?;:)]$/.test(buf)) buf += ' ';
      else if (buf && !/[\s，,。！？!?…、；;：:]$/.test(buf) && !/^[\s，,。！？!?…、；;：:）)]/.test(it.text) && buf.length >= 8 && /[\u4e00-\u9fff]/.test(buf)) buf += '，';
      buf += it.text;
      bufTo = it.to;
      var next = segs[i + 1];
      var gapNext = next ? Math.max(0, next.from - it.to) : 0;
      var curLen = buf.length;
      var isLatin = !/[\u4e00-\u9fff]/.test(buf);
      var brk = !next;
      if (!brk) {
        var endHit = endRe.test(buf) || (isLatin && /[.!?]["')\]]*$/.test(buf) && curLen >= (isLatin ? 24 : 8));
        if (endHit && curLen >= (isLatin ? 16 : 4)) brk = true;
        else if (gapNext >= 1.2 && curLen >= (isLatin ? 20 : 8)) brk = true;
        else if (curLen >= (isLatin ? 46 : 22) && gapNext >= 0.05) brk = true;
        else if (curLen >= (isLatin ? 90 : 46)) brk = true;
        if (!brk && /^(?:我们下期|下期视频|下期再见|记得一键三连|如果你觉得这期视频|记得点赞|欢迎订阅)/.test(buf.trim()) && curLen >= 4) brk = true;
      }
      if (brk) pushSent();
    });
    if (!sents.length) return null;

    // 2) 关键词与句子打分（关键词覆盖 + 总结性提示词 + 长度惩罚）
    var allTexts = list.map(function (x) { return x.text; });
    var freq = BUI.extractWordFreq(allTexts, 18);
    var kwTop = freq.slice(0, 12);

    function bigrams(s) {
      var t = String(s || '').replace(/[\s，,。.!！?？、；;：:""''‘’“”()（）【】\[\]《》<>·…-]/g, '').toLowerCase();
      var seen = {}, out = [];
      for (var i = 0; i < t.length - 1; i++) { var g = t.substr(i, 2); if (!seen[g]) { seen[g] = 1; out.push(g); } }
      return out;
    }
    function overlap(a, b) {
      var A = bigrams(a), B = bigrams(b);
      if (!A.length || !B.length) return 0;
      var map = {};
      A.forEach(function (g) { map[g] = 1; });
      var hit = 0;
      B.forEach(function (g) { if (map[g]) hit++; });
      return hit / Math.min(A.length, B.length);
    }
    function trimTxt(text, maxLen) {
      var t = String(text || '').replace(/^[\s，,。.;；:：、]+/, '').replace(/[，,、；;：:\s]+$/, '').trim();
      if (t.length <= maxLen) return t;
      var cut = t.slice(0, maxLen);
      var m = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf(','), cut.lastIndexOf('；'), cut.lastIndexOf(';'), cut.lastIndexOf('。'), cut.lastIndexOf('.'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf(' '));
      if (m >= maxLen * 0.55) cut = cut.slice(0, m);
      cut = cut.replace(/[，,、；;：:\s]+$/, '');
      return cut + '…';
    }

    sents.forEach(function (s) {
      var lower = s.text.toLowerCase(), sc = 0;
      kwTop.forEach(function (w) {
        var wl = String(w.word || '').toLowerCase();
        if (wl && lower.indexOf(wl) >= 0) sc += Math.min(5, w.count || 1);
      });
      var len = s.text.length;
      sc = sc * 10 / Math.sqrt(Math.max(8, len));
      if (/^(?:所以|因此|总之|总的来说|综上|核心|关键|最重要的是|本质|结论|可见|换句话说|总而言之)/.test(s.text)) sc += 4;
      if (/(?:应该|需要|必须|建议|重点|核心|关键|本质|意味着|证明了|最重要的是|最重要的)/.test(s.text)) sc += 2;
      if (/(?:大家好|欢迎收看|欢迎来到|点赞|关注|订阅|一键三连|下期再见|下期视频|谢谢大家|谢谢观看|记得)/.test(s.text)) sc -= 18;
      if (len < 8) sc -= 6;
      else if (len < 12) sc -= 2;
      if (len > 100) sc -= 2;
      s.score = sc;
    });

    // 3) 一句话总结：得分最高句；过短则与下一高分句拼接
    var ranked = sents.slice().sort(function (a, b) { return b.score - a.score || a.from - b.from; });
    var top = ranked[0];
    var tldr = trimTxt(top.text, 64);
    if (tldr.replace(/…$/, '').length < 16 && ranked[1] && overlap(top.text, ranked[1].text) < 0.35) {
      var joined = trimTxt(top.text, 36).replace(/…$/, '') + '；' + trimTxt(ranked[1].text, 40);
      if (joined.length > 80) joined = joined.slice(0, 79) + '…';
      tldr = joined;
    }

    // 4) 核心要点：按得分贪心挑选 3–5 条去重句子，再按时间顺序排列
    var picked = [], pickedTexts = [];
    var maxPoints = sents.length >= 6 ? 5 : Math.min(3, sents.length);
    ranked.forEach(function (s) {
      if (picked.length >= maxPoints) return;
      if (s === top && sents.length >= 5) return;
      var txt = trimTxt(s.text, 54);
      if (!txt || txt.length < 6) return;
      for (var i = 0; i < pickedTexts.length; i++) if (overlap(txt, pickedTexts[i]) > 0.38) return;
      if (top && overlap(txt, tldr) > 0.72) return;
      picked.push(s); pickedTexts.push(txt);
    });
    if (!picked.length) { picked.push(top); pickedTexts.push(trimTxt(top.text, 54)); }
    var ordered = picked.slice().sort(function (a, b) { return a.from - b.from; });
    var points = ordered.map(function (s) { return trimTxt(s.text, 54); });

    // 5) 章节时间线：按字数均分 3–6 段，标题取该段高频词
    var totalChars = 0;
    sents.forEach(function (s) { totalChars += s.text.length; });
    var k = Math.round(totalChars / 260);
    if (k < 3) k = 3;
    if (k > 6) k = 6;
    if (sents.length < 9) k = Math.min(k, 3);
    if (sents.length < 6) k = Math.min(k, 2);
    k = Math.max(1, Math.min(k, sents.length));
    var target = totalChars / k;
    var chapters = [], i0 = 0, acc = 0, usedTitles = {};
    function clock(sec) {
      sec = Math.max(0, Math.round(sec));
      var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), ss = sec % 60;
      var p = function (n) { return n < 10 ? '0' + n : '' + n; };
      return h ? (h + ':' + p(m) + ':' + p(ss)) : (p(m) + ':' + p(ss));
    }
    for (var si = 0; si < sents.length; si++) {
      acc += sents[si].text.length;
      var after = k - chapters.length - 1;
      var left = sents.length - si - 1;
      var close = si === sents.length - 1;
      if (!close && after > 0 && left >= after && acc >= target) close = true;
      if (!close) continue;
      var chunk = sents.slice(i0, si + 1);
      i0 = si + 1; acc = 0;
      var cf = BUI.extractWordFreq(chunk.map(function (s) { return s.text; }), 6);
      var kwBadCh = /^(?:期|个|种|些|次|条|段|句|位|名|件|张|只|首|部|集|份|点|边|面)/;
      var title = cf.map(function (w) { return w.word; }).filter(function (w) { return !kwBadCh.test(w); }).slice(0, 2).join(' · ');
      if (!title || usedTitles[title]) {
        var fb = chunk.find(function (s) { return !/(?:一键三连|下期视频|下期再见|点赞|关注|订阅|谢谢观看|谢谢大家|欢迎收看)/.test(s.text); }) || chunk[0];
        title = trimTxt(fb.text, 16);
      }
      if (usedTitles[title]) title = title + '（' + (chapters.length + 1) + '）';
      usedTitles[title] = 1;
      chapters.push({ time: clock(chunk[0].from), title: title });
    }

    // 6) 关键词：全篇高频词 3–6 个（过滤残缺的“期视频”类碎片词）
    var kwBad = /^(?:期|个|种|些|次|条|段|句|位|名|件|张|只|首|部|集|份|点|边|面)/;
    var keywords = freq.map(function (w) { return w.word; })
      .filter(function (w) { return !(kwBad.test(w) && w.length >= 2); })
      .slice(0, 6);

    return { tldr: tldr, points: points, chapters: chapters, keywords: keywords, engine: 'local' };
  };

  /* ================= 通用视频操作行按钮与「更多」菜单 ================= */
  BUI.rowActions = function (bvid, title, pic, duration, compact) {
    var data = 'data-bvid="' + esc(bvid) + '" data-title="' + esc(title || '') + '" data-pic="' + esc(pic || '') + '" data-dur="' + esc(duration || 0) + '"';
    if (compact) {
      return '<div class="bui-row-acts compact">' +
        '<button type="button" class="bui-chip-act primary" data-act="sub" ' + data + '>字幕</button>' +
        '<button type="button" class="bui-chip-act" data-act="more" ' + data + '>更多</button></div>';
    }
    return '<div class="bui-row-acts">' +
      '<button type="button" class="bui-chip-act primary" data-act="sub" ' + data + ' title="在本页查看字幕、文稿、AI 总结与风格">字幕</button>' +
      '<button type="button" class="bui-chip-act" data-act="dm" ' + data + ' title="弹幕时间分布、峰值与词云分析">弹幕</button>' +
      '<button type="button" class="bui-chip-act" data-act="addmusic" ' + data + ' title="加入音乐库">+音乐</button>' +
      '<button type="button" class="bui-chip-act" data-act="more" data-bui-menu="1" ' + data + '>更多 ▾</button></div>';
  };

  BUI.videoMoreMenu = function (anchor, info) {
    var items = [
      { label: '▶ 播放音频（歌词同步）', onClick: function () { BUI.addToMusic(info, { autoplay: true }); } },
      { sep: true },
      { label: '⇩ 下载音频 m4a', onClick: function () { BUI.downloadAudioModal(info); } },
      { label: '字幕提取', onClick: function () { BUI.openSubtitle(info.bvid); } },
      { sep: true },
      { label: '复制视频标题', onClick: async function () { var ok = await copyText(info.title || ''); toast(ok ? '已复制标题' : '复制失败'); } },
      { label: '复制封面链接', onClick: async function () { var ok = await copyText(picUrl(info.pic || '')); toast(ok ? '已复制封面链接' : '复制失败'); } },
      { label: '复制「标题 + 封面」', onClick: async function () { var ok = await copyText(BUI.buildPairsText([info], false)); toast(ok ? '已复制标题与封面' : '复制失败'); } },
      { sep: true },
      { label: '在 B 站打开视频 ↗', onClick: function () { window.open('https://www.bilibili.com/video/' + encodeURIComponent(info.bvid), '_blank', 'noopener'); } },
      { label: '去「字幕提取」工具导出字幕 ↗', onClick: function () { window.open(subtitleUrl(info.bvid), '_blank', 'noopener'); } },
    ];
    if (BUI.musicLib && BUI.musicLib.tracks && BUI.musicLib.tracks[info.bvid] && BUI.removeMusicTrack) {
      items.push({ sep: true });
      items.push({ label: '✕ 从音乐库移出', onClick: function () { BUI.removeMusicTrack(info.bvid); } });
    }
    BUI.showMenu(anchor, items);
  };

  // 事件委托：处理所有 data-act 按钮
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn || !BUI) return;
    var act = btn.getAttribute('data-act');
    var info = { bvid: btn.getAttribute('data-bvid') || '', title: btn.getAttribute('data-title') || '', pic: btn.getAttribute('data-pic') || '', duration: Number(btn.getAttribute('data-dur')) || 0 };
    if (!info.bvid) return;
    if (act === 'sub') BUI.openSubtitle(info.bvid);
    else if (act === 'dm') BUI.openDanmaku(info.bvid);
    else if (act === 'addmusic') BUI.addToMusic(info, { autoplay: false });
    else if (act === 'playmusic') BUI.addToMusic(info, { autoplay: true });
    else if (act === 'more') { e.stopPropagation(); BUI.videoMoreMenu(btn, info); }
    else if (act === 'more-stop') { e.stopPropagation(); }
  });

  /* ================= 渲染 Markdown 预览（轻量、转义优先） ================= */
  BUI.renderMarkdownHtml = function (md) {
    var lines = String(md || '').split(/\r?\n/), out = [], inList = false;
    function inline(s) { return esc(s).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>'); }
    function closeList() { if (inList) { out.push('</ul>'); inList = false; } }
    lines.forEach(function (line) {
      if (/^###\s+/.test(line)) { closeList(); out.push('<h4>' + inline(line.replace(/^###\s+/, '')) + '</h4>'); }
      else if (/^##\s+/.test(line)) { closeList(); out.push('<h3>' + inline(line.replace(/^##\s+/, '')) + '</h3>'); }
      else if (/^#\s+/.test(line)) { closeList(); out.push('<h2>' + inline(line.replace(/^#\s+/, '')) + '</h2>'); }
      else if (/^>\s?/.test(line)) { closeList(); out.push('<blockquote>' + inline(line.replace(/^>\s?/, '')) + '</blockquote>'); }
      else if (/^\s*[-*]\s+/.test(line)) { if (!inList) { out.push('<ul>'); inList = true; } out.push('<li>' + inline(line.replace(/^\s*[-*]\s+/, '')) + '</li>'); }
      else if (/^\s*\d+\.\s+/.test(line)) { if (!inList) { out.push('<ul class="md-ol">'); inList = true; } out.push('<li>' + inline(line) + '</li>'); }
      else if (!line.trim()) { closeList(); }
      else { closeList(); out.push('<p>' + inline(line) + '</p>'); }
    });
    closeList();
    return '<div class="bui-md-preview">' + out.join('') + '</div>';
  };
})();
