/* bilibili-up-insight · 浏览器本地语音识别（SenseVoice WASM + IndexedDB 模型缓存） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var MODEL_URLS = [
    'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
    'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
  ];
  var MODEL_SIZE = 239233841; // SenseVoice Small int8 model.int8.onnx 精确字节数
  var DB_NAME = 'bui-asr-db', STORE = 'kv', MODEL_KEY = 'sense-voice-int8-model';

  function openDb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('当前浏览器不支持 IndexedDB'));
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = function () { res(req.result); };
      req.onerror = function () { rej(req.error || new Error('IndexedDB 打开失败')); };
    });
  }
  async function idbGet(key) {
    var db = await openDb();
    return new Promise(function (res, rej) {
      var tx = db.transaction(STORE, 'readonly'), r = tx.objectStore(STORE).get(key);
      r.onsuccess = function () { res(r.result || null); db.close(); };
      r.onerror = function () { rej(r.error); db.close(); };
    });
  }
  async function idbSet(key, val) {
    var db = await openDb();
    return new Promise(function (res, rej) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(val, key);
      tx.oncomplete = function () { res(true); db.close(); };
      tx.onerror = function () { rej(tx.error); db.close(); };
    });
  }

  BUI.isModelCached = async function () {
    try { var m = await idbGet(MODEL_KEY); return !!(m && m.buf && m.buf.byteLength === MODEL_SIZE); } catch (e) { return false; }
  };
  BUI.clearModelCache = async function () {
    try { await idbSet(MODEL_KEY, null); return true; } catch (e) { return false; }
  };

  async function fetchRangeBuf(url, start, end, signal) {
    var lastErr;
    for (var att = 1; att <= 3; att++) {
      try {
        var res = await fetch(url, { headers: { Range: 'bytes=' + start + '-' + end }, signal: signal, mode: 'cors', credentials: 'omit' });
        if (res.status === 206) {
          var buf = await res.arrayBuffer();
          if (buf.byteLength === end - start + 1) return buf;
          throw new Error('分段字节数不符（' + buf.byteLength + '）');
        }
        if (res.status === 200) return { full200: bufOrNull(await res.arrayBuffer()) };
        throw new Error('模型下载 HTTP ' + res.status);
      } catch (e) {
        lastErr = e;
        if (signal && signal.aborted) throw e;
        await sleep(500 * att);
      }
    }
    throw lastErr || new Error('模型分段下载失败');
  }
  function bufOrNull(b) { return b; }

  async function singleStreamDownload(url, signal, onProgress) {
    var res = await fetch(url, { signal: signal, mode: 'cors', credentials: 'omit' });
    if (!res.ok) throw new Error('模型下载 HTTP ' + res.status);
    var total = Number(res.headers.get('Content-Length')) || MODEL_SIZE;
    var reader = res.body.getReader(), chunks = [], loaded = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      chunks.push(r.value); loaded += r.value.length;
      onProgress(Math.min(loaded, total), total);
    }
    var out = new Uint8Array(loaded), pos = 0;
    for (var i = 0; i < chunks.length; i++) { out.set(chunks[i], pos); pos += chunks[i].length; }
    return out.buffer;
  }

  async function downloadModel(onProgress, signal) {
    var lastErr = null;
    for (var u = 0; u < MODEL_URLS.length; u++) {
      var url = MODEL_URLS[u];
      try {
        var numChunks = 32, chunkSize = Math.ceil(MODEL_SIZE / numChunks), nextIdx = 0;
        var fullBuf = new ArrayBuffer(MODEL_SIZE), u8 = new Uint8Array(fullBuf);
        var loaded = 0, startAt = Date.now(), failedOver = false;
        var workers = [];
        for (var w = 0; w < 4; w++) {
          workers.push((async function () {
            while (nextIdx < numChunks) {
              if (signal && signal.aborted) throw new Error('已取消模型下载');
              var i = nextIdx++;
              var s = i * chunkSize, e = Math.min(MODEL_SIZE, s + chunkSize) - 1;
              var res = await fetchRangeBuf(url, s, e, signal);
              if (res && res.full200) {
                if (i !== 0 || failedOver) throw new Error('RANGE_UNSUPPORTED');
                failedOver = true;
                var b = await singleStreamDownload(url, signal, onProgress);
                return { whole: b };
              }
              u8.set(new Uint8Array(res), s);
              loaded += res.byteLength;
              onProgress(Math.min(loaded, MODEL_SIZE), MODEL_SIZE);
            }
          })());
        }
        var results = await Promise.all(workers);
        for (var k = 0; k < results.length; k++) if (results[k] && results[k].whole) return results[k].whole;
        return fullBuf;
      } catch (e) {
        lastErr = e;
        if (signal && signal.aborted) throw e;
      }
    }
    // 兜底单流下载
    try { return await singleStreamDownload(MODEL_URLS[0], signal, onProgress); }
    catch (e2) { throw new Error('语音识别模型下载失败（网络较慢或被拦截，可稍后重试）：' + ((e2 && e2.message) || lastErr)); }
  }

  async function loadModelBuffer(onProgress, signal) {
    try {
      var m = await idbGet(MODEL_KEY);
      if (m && m.buf && m.buf.byteLength === MODEL_SIZE) { onProgress(MODEL_SIZE, MODEL_SIZE, 'cache'); return m.buf; }
    } catch (e) { /* 忽略缓存读取异常 */ }
    var buf = await downloadModel(onProgress, signal);
    if (buf.byteLength !== MODEL_SIZE) throw new Error('模型文件不完整（' + buf.byteLength + ' 字节）');
    try {
      await idbSet(MODEL_KEY, { size: MODEL_SIZE, buf: buf.slice(0), ts: Date.now() });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    } catch (e) { /* 配额不足时本次仍可在内存中运行 */ }
    return buf;
  }

  async function decodeToPcm16k(blob) {
    var arrayBuf = await blob.arrayBuffer();
    var AC = window.AudioContext || window.webkitAudioContext;
    var ctx = new AC();
    try {
      var decoded;
      try {
        decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      } catch (e1) {
        // 部分 DASH 分片容器解码失败时，退回 MP4 合流地址再解码音频轨
        var cid = blob._cid || 0, bvid = blob._bvid || '';
        if (!bvid) throw e1;
        var j = await biliFetch('api', 'x/player/playurl', { bvid: bvid, cid: cid, fnval: 1, qn: 64 });
        var durl = j && j.data && j.data.durl && j.data.durl[0] && (j.data.durl[0].url || (j.data.durl[0].backup_url && j.data.durl[0].backup_url[0]));
        if (!durl) throw e1;
        var r2 = await fetch(BUI.audioProxyUrl(durl));
        if (!r2.ok) throw e1;
        decoded = await ctx.decodeAudioData(await r2.arrayBuffer());
      }
      var sr = 16000, len = Math.max(sr, Math.ceil(decoded.duration * sr));
      var off = new OfflineAudioContext(1, len, sr);
      var src = off.createBufferSource();
      src.buffer = decoded; src.connect(off.destination); src.start(0);
      var rendered = await off.startRendering();
      var ch = rendered.getChannelData(0);
      return new Float32Array(ch);
    } finally {
      ctx.close().catch(function () {});
    }
  }

  /* ================= Worker 单例管理 ================= */
  var worker = null, initPromise = null, currentJob = null, workerReady = false;

  function getWorker(assets, onStatus) {
    if (worker && initPromise) return initPromise;
    worker = new Worker('asr-worker.js?v=20261229fast');
    workerReady = false;
    initPromise = new Promise(function (resolve, reject) {
      var to = setTimeout(function () { reject(new Error('语音识别引擎初始化超时')); }, 120000);
      worker._readyResolve = function () { clearTimeout(to); workerReady = true; resolve(); };
      worker._initReject = function (msg) {
        clearTimeout(to); worker = null; initPromise = null; workerReady = false;
        reject(new Error(msg || '语音识别引擎初始化失败'));
      };
      worker.onerror = function (e) {
        clearTimeout(to); worker = null; initPromise = null; workerReady = false;
        reject(new Error('语音识别 Worker 异常：' + (e.message || '加载失败')));
      };
      worker.postMessage({
        type: 'init',
        modelBuf: assets.modelBuf,
        tokensBuf: assets.tokensBuf,
        sileroBuf: assets.sileroBuf,
      }, [assets.modelBuf, assets.tokensBuf, assets.sileroBuf]);
    });
    worker.addEventListener('message', function (ev) {
      var msg = ev.data || {};
      if (msg.type === 'ready' && worker && worker._readyResolve) { worker._readyResolve(); worker._readyResolve = null; }
      else if (msg.type === 'status' && onStatus) onStatus(msg.text);
      else if (msg.type === 'error' && !currentJob && worker && worker._initReject) { worker._initReject(msg.message); }
      else if (currentJob) {
        if (msg.type === 'progress') currentJob.onProgress(msg);
        else if (msg.type === 'done') { var j = currentJob; currentJob = null; j.resolve(msg); }
        else if (msg.type === 'error') { var j2 = currentJob; currentJob = null; j2.reject(new Error(msg.message || '识别失败')); }
      }
    });
    return initPromise;
  }

  function killWorker() {
    if (worker) { try { worker.terminate(); } catch (e) {} worker = null; initPromise = null; currentJob = null; workerReady = false; }
  }

  async function fetchAssetBufs() {
    var base = 'vendor/asr/';
    var r1 = await fetch(base + 'tokens.txt'), r2 = await fetch(base + 'silero_vad.onnx');
    if (!r1.ok || !r2.ok) throw new Error('本地 ASR 词表或 VAD 文件缺失');
    var ab1 = await r1.arrayBuffer(), ab2 = await r2.arrayBuffer();
    return { tokensBuf: ab1, sileroBuf: ab2 };
  }

  BUI.openAsrModal = function (info, onDone) {
    var st = { running: false, stage: '', pct: 0, detail: '', done: false, err: '', cues: null, text: '' };
    var ctrl = new AbortController();
    var m = BUI.openModal({
      size: 'sm',
      title: '本地语音识别',
      onClose: function () {
        ctrl.abort();
        if (st.running && currentJob) { currentJob.reject(new Error('已取消')); currentJob = null; }
        killWorker();
      },
    });

    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-asr]');
      if (!b) return;
      var a = b.getAttribute('data-asr');
      if (a === 'start') run();
      else if (a === 'cancel') m.close();
      else if (a === 'retry') { st.err = ''; run(); }
      else if (a === 'view' && st.cues) { m.close(); BUI.openSubtitle(info.bvid, { tab: 'timeline' }); }
    });

    BUI.isModelCached().then(function (cached) {
      st.modelCached = cached;
      if (!st.running && !st.done && !m.isClosed()) render(0, '准备开始');
    });

    function render(frac, text) {
      st.pct = Math.max(0, Math.min(100, Math.round(frac * 100)));
      st.detail = text || st.detail;
      if (m.isClosed()) return;
      if (st.err) {
        m.body.innerHTML = '<div class="warn-box">' + esc(st.err) + '</div><div style="margin-top:14px"><button type="button" class="btn sm" data-asr="retry">重试</button></div>';
        return;
      }
      if (st.done) {
        m.body.innerHTML = '<div class="bui-empty-box"><div class="bui-ok-big">✓ 本地语音字幕已生成</div><p class="hint">共 ' + (st.cues ? st.cues.length : 0) + ' 条字幕，已作为独立「本地语音识别」字幕轨保存在本浏览器，不会覆盖 B 站原字幕。</p><div class="bui-text-plain" style="max-height:160px;margin-top:12px;text-align:left">' + esc(st.text.slice(0, 260)) + (st.text.length > 260 ? '…' : '') + '</div><div style="margin-top:14px"><button type="button" class="btn" data-asr="view">查看字幕 / 时间轴</button></div></div>';
        return;
      }
      if (!st.running) {
        m.body.innerHTML = '<div class="bui-audio-meta">' + (info.pic ? '<img src="' + esc(picUrl(info.pic)) + '" referrerpolicy="no-referrer" alt="">' : '') + '<div><div class="bui-audio-t">' + esc(info.title || info.bvid) + '</div><div class="hint">SenseVoice Small int8 + Silero VAD · 全程本机 CPU 离线识别，音频不上传服务器</div></div></div>'
          + '<ul class="bui-asr-notes"><li>模型大小约 <b>228 MB</b>，仅在首次使用时下载；下载后会缓存到浏览器 IndexedDB，之后再次使用无需重新下载。</li><li>当前模型状态：<b>' + (st.modelCached ? '已缓存在本机，将直接加载' : '未缓存，首次需下载模型') + '</b></li><li>建议使用电脑端 Chrome / Edge 在接通电源时转写；长视频转写耗时取决于电脑 CPU 性能（约为音频时长的 0.3–1.5 倍）。</li><li>识别结果单独保存为「本地语音识别」字幕轨，不覆盖 B 站原字幕。</li></ul>'
          + '<div style="text-align:center;margin-top:14px"><button type="button" class="btn" data-asr="start">开始提取字幕</button></div>';
        return;
      }
      m.body.innerHTML = '<div class="bui-audio-meta">' + (info.pic ? '<img src="' + esc(picUrl(info.pic)) + '" referrerpolicy="no-referrer" alt="">' : '') + '<div><div class="bui-audio-t">' + esc(st.stage) + '</div><div class="hint">' + esc(st.detail) + '</div></div></div>'
        + '<div class="bui-pbar"><i style="width:' + st.pct + '%"></i></div>'
        + '<div style="text-align:right;font-size:.78rem;color:var(--muted);margin-bottom:10px">' + st.pct + '%</div>'
        + '<div style="text-align:center"><button type="button" class="btn ghost sm" data-asr="cancel">取消转写</button></div>';
    }

    async function run() {
      if (st.running) return;
      st.running = true; st.err = ''; st.done = false;
      ctrl = new AbortController();
      try {
        var t0 = Date.now(), lastLoaded = 0, lastTs = Date.now(), speedBps = 0;
        st.stage = '准备语音识别模型';
        render(0, '检查本地模型缓存…');
        var modelBuf = await loadModelBuffer(function (loaded, total, phase) {
          var now = Date.now(), dt = Math.max(1, now - lastTs) / 1000;
          if (now - lastTs > 400) { speedBps = (loaded - lastLoaded) / dt; lastLoaded = loaded; lastTs = now; }
          var mb = (loaded / 1048576).toFixed(0) + ' / ' + (total / 1048576).toFixed(0) + ' MB';
          var sp = speedBps > 0 && phase !== 'cache' ? ' · ' + (speedBps / 1048576).toFixed(1) + ' MB/s' : '';
          render(loaded / total * 0.35, phase === 'cache' ? '已从本机缓存读取模型' : ('正在下载模型（分块并行）' + mb + sp + '，可最小化窗口等待'));
        }, ctrl.signal);
        if (ctrl.signal.aborted) throw new Error('已取消');

        st.stage = '正在拉取并解码音频';
        render(0.36, '下载视频音轨…');
        var audioBlob = await BUI.fetchAudioBlob(info.bvid, info.cid, {
          signal: ctrl.signal,
          onProgress: function (l, t) { render(0.36 + (t ? l / t * 0.12 : 0.05), '正在拉取音频字节流（' + (l / 1048576).toFixed(1) + (t ? ' / ' + (t / 1048576).toFixed(1) : '') + ' MB）'); },
        });
        if (ctrl.signal.aborted) throw new Error('已取消');
        audioBlob._cid = info.cid || 0; audioBlob._bvid = info.bvid || '';
        render(0.48, '正在解码为 16kHz 单声道 PCM…');
        var pcm = await decodeToPcm16k(audioBlob);
        if (pcm.length < 16000) throw new Error('音频解码后时长过短，无法识别');

        st.stage = '正在加载本地识别引擎';
        render(0.5, '初始化 SenseVoice WASM 与 Silero VAD…');
        var assets = await fetchAssetBufs();
        assets.modelBuf = modelBuf;
        await getWorker(assets, null);
        modelBuf = null; assets.modelBuf = null; // 释放主线程模型引用
        if (ctrl.signal.aborted) throw new Error('已取消');

        st.stage = '正在本地识别语音';
        render(0.52, 'Silero VAD 人声切分中…');
        var jobP = new Promise(function (resolve, reject) {
          currentJob = {
            onProgress: function (p) {
              if (p.phase === 'vad') render(0.52, '已切分出 ' + p.segments + ' 个人声段，开始逐段识别…');
              else if (p.phase === 'asr') {
                var frac = p.total ? p.done / p.total : 0;
                render(0.52 + frac * 0.47, '已识别人声段 ' + p.done + ' / ' + p.total + (p.text ? ' · 最新：' + p.text : ''));
              }
            },
            resolve: resolve, reject: reject,
          };
          worker.postMessage({ type: 'transcribe', pcm: pcm.buffer }, [pcm.buffer]);
        });
        var res = await jobP;
        if (ctrl.signal.aborted) throw new Error('已取消');
        var cues = res.cues || [];
        if (!cues.length) throw new Error('没有识别到清晰人声（纯音乐或无对白音频适合直接加入音乐库）');
        BUI.saveCues({ bvid: info.bvid, cid: info.cid || 0, title: info.title || info.bvid, pic: info.pic || '', lan: 'local-sensevoice', lanDoc: '本地语音识别', cues: cues, ts: Date.now() });
        st.cues = cues; st.text = res.text || '';
        st.running = false; st.done = true;
        render(1, '完成');
        if (onDone) onDone(cues);
      } catch (e) {
        st.running = false;
        st.err = (e && e.message) || String(e);
        render(0, st.err);
      }
    }

    render(0, '准备开始');
  };
  /* ================= 内嵌式本地语音识别（用于字幕独立页，不弹窗） ================= */
  var inlineAsr = { running: false, stage: '', pct: 0, detail: '', done: false, err: '', cues: null, text: '', modelCached: null, bvid: '', title: '', seq: 0 };
  var inlineCtrl = null, inlineHost = null;

  function drawInline() {
    if (inlineHost && !document.contains(inlineHost)) inlineHost = document.getElementById('buiAutoAsrHost') || document.getElementById('buiInlineAsrHost');
    if (!inlineHost) return;
    var st = inlineAsr;
    var html = '';
    if (st.err) {
      html = '<div class="sub-asr-err">'
        + '<div class="sub-asr-err-ico" aria-hidden="true">!</div>'
        + '<div class="sub-asr-err-txt"><b>字幕提取未完成</b><span>' + esc(st.err) + '</span></div>'
        + '<button type="button" class="btn sm" data-inline-asr="retry">重新提取字幕</button></div>';
    } else if (st.done) {
      var n = st.cues ? st.cues.length : 0;
      var preview = (st.text || '').slice(0, 1200);
      html = '<div class="sub-asr-done">'
        + '<div class="sub-asr-status">'
        + '<div class="sub-asr-badge" aria-hidden="true">✓</div>'
        + '<div class="sub-asr-status-txt"><h4>字幕已提取完成</h4><p>共 ' + n + ' 条字幕，已保存到本机，后续打开可直接查看</p></div>'
        + '<div class="sub-asr-actions"><button type="button" class="btn sm" data-inline-asr="view">查看字幕 →</button><button type="button" class="btn ghost sm" data-inline-asr="start">重新识别</button></div>'
        + '</div>'
        + '<div class="sub-asr-preview"><div class="sub-asr-preview-head"><span>字幕预览</span><span class="hint">本机离线识别' + ((st.text || '').length > 1200 ? ' · 仅展示前 1200 字' : '') + '</span></div>'
        + '<div class="sub-asr-preview-body">' + esc(preview || '（暂无预览文本，点击「查看字幕」查看全部）') + ((st.text || '').length > 1200 ? '…' : '') + '</div></div>'
        + '</div>';
    } else if (st.running) {
      var detailRaw = st.detail || '';
      var latestTxt = '', detailTxt = detailRaw;
      var latestIdx = detailRaw.indexOf(' · 最新：');
      if (latestIdx >= 0) { detailTxt = detailRaw.slice(0, latestIdx); latestTxt = detailRaw.slice(latestIdx + 6); }
      var stepDefs = ['准备模型', '处理音频', '初始化引擎', '识别语音'];
      var stepIdx = st.pct < 36 ? 0 : st.pct < 50 ? 1 : st.pct < 52 ? 2 : 3;
      var stagesHtml = '<div class="sub-asr-stages" aria-hidden="true">' + stepDefs.map(function (s, i) {
        return '<span class="' + (i < stepIdx ? 'done ' : '') + (i === stepIdx ? 'active' : '') + '"><i></i>' + s + '</span>';
      }).join('') + '</div>';
      html = '<div class="sub-asr-run">'
        + '<div class="sub-asr-ring" style="--pct:' + st.pct + '"><div class="sub-asr-ring-in"><span class="sub-asr-pct">' + st.pct + '%</span><em>完成度</em></div></div>'
        + '<div class="sub-asr-info">'
        + stagesHtml
        + '<div class="sub-asr-stage"><span class="spinner sub-asr-spinner"></span><span>' + esc(st.stage || '正在准备') + '</span></div>'
        + (detailTxt ? '<div class="sub-asr-detail hint">' + esc(detailTxt) + '</div>' : '')
        + '<div class="bui-pbar"><i style="width:' + st.pct + '%"></i></div>'
        + (latestTxt ? '<div class="sub-asr-latest"><span>最新识别</span><p>' + esc(latestTxt) + '</p></div>' : '')
        + '<div class="sub-asr-run-foot"><span class="hint">本机离线处理，可切换其它页面等待完成</span><button type="button" class="btn ghost sm" data-inline-asr="cancel">取消提取</button></div>'
        + '</div></div>';
    } else {
      var cached = st.modelCached == null ? '检测中…' : (st.modelCached ? '已缓存，无需重复下载' : '未缓存，首次需下载');
      html = '<ol class="sub-asr-steps">'
        + '<li><b>下载识别模型</b><span>SenseVoice Small int8 + Silero VAD，约 228 MB；仅首次下载，之后缓存在本机浏览器离线可用。</span></li>'
        + '<li><b>拉取并解码音轨</b><span>经中继下载音频后在浏览器本机解码为 16kHz 单声道 PCM，不上传任何音频到识别服务器。</span></li>'
        + '<li><b>离线识别并生成字幕轨</b><span>自动切分人声段逐段识别，结果保存为字幕，后续打开可直接查看。</span></li>'
        + '</ol>'
        + '<div class="sub-asr-start"><div class="sub-asr-start-info"><span class="sub-asr-chip">模型缓存：<b>' + cached + '</b></span><span class="hint">适合没有现成字幕的视频；建议接通电源运行</span></div>'
        + '<button type="button" class="btn" data-inline-asr="start">开始提取字幕</button></div>';
    }
    inlineHost.innerHTML = html;
  }

  async function runInline(info, onDone) {
    if (inlineAsr.running || !info || !info.bvid) return;
    var mySeq = ++inlineAsr.seq;
    inlineAsr.running = true; inlineAsr.err = ''; inlineAsr.done = false; inlineAsr.bvid = info.bvid;
    inlineAsr.stage = '准备识别模型'; inlineAsr.pct = 0; inlineAsr.detail = '';
    inlineCtrl = new AbortController();
    drawInline();
    try {
      var lastLoaded = 0, lastTs = Date.now(), speedBps = 0;
      // 词表 / VAD 资源与模型读取并行；识别引擎初始化也与音频下载、解码并行，减少串行等待
      var initAssetsPromise = !workerReady
        ? fetchAssetBufs().then(function (a) { return { ok: true, assets: a }; }, function (e) { return { ok: false, err: e }; })
        : Promise.resolve(null);
      var modelBuf = await loadModelBuffer(function (loaded, total, phase) {
        if (inlineAsr.seq !== mySeq) return;
        var now = Date.now(), dt = Math.max(1, now - lastTs) / 1000;
        if (now - lastTs > 400) { speedBps = (loaded - lastLoaded) / dt; lastLoaded = loaded; lastTs = now; }
        var mb = (loaded / 1048576).toFixed(0) + ' / ' + (total / 1048576).toFixed(0) + ' MB';
        var sp = speedBps > 0 && phase !== 'cache' ? ' · ' + (speedBps / 1048576).toFixed(1) + ' MB/s' : '';
        inlineAsr.pct = Math.round(loaded / total * 35);
        inlineAsr.detail = phase === 'cache' ? '已从本机缓存读取模型' : ('正在下载模型（分块并行）' + mb + sp);
        drawInline();
      }, inlineCtrl.signal);
      if (inlineAsr.seq !== mySeq) return;
      if (inlineCtrl.signal.aborted) throw new Error('已取消字幕提取');

      var enginePromise = !workerReady
        ? initAssetsPromise.then(function (r) {
            if (!r.ok) throw r.err || new Error('语音识别资源加载失败');
            if (inlineAsr.seq !== mySeq || (inlineCtrl.signal && inlineCtrl.signal.aborted)) return null;
            var assets = r.assets;
            assets.modelBuf = modelBuf;
            return getWorker(assets, null).then(function () { modelBuf = null; assets.modelBuf = null; });
          })
        : Promise.resolve();
      enginePromise.catch(function () { /* 统一在音频阶段之后 await 时抛出 */ });

      inlineAsr.stage = '正在处理视频音频';
      inlineAsr.pct = 36; drawInline();
      var audioBlob = await BUI.fetchAudioBlob(info.bvid, info.cid, {
        signal: inlineCtrl.signal,
        onProgress: function (l, t) {
          if (inlineAsr.seq !== mySeq) return;
          inlineAsr.pct = Math.round((0.36 + (t ? l / t * 0.12 : 0.05)) * 100);
          inlineAsr.detail = '下载音轨字节流（' + (l / 1048576).toFixed(1) + (t ? ' / ' + (t / 1048576).toFixed(1) : '') + ' MB）';
          drawInline();
        },
      });
      if (inlineAsr.seq !== mySeq) return;
      if (inlineCtrl.signal.aborted) throw new Error('已取消字幕提取');
      audioBlob._cid = info.cid || 0; audioBlob._bvid = info.bvid || '';
      inlineAsr.detail = '正在解码为 16kHz 单声道 PCM…'; drawInline();
      var pcm = await decodeToPcm16k(audioBlob);
      if (inlineAsr.seq !== mySeq) return;
      if (pcm.length < 16000) throw new Error('音频解码后时长过短，无法识别');

      inlineAsr.stage = '正在初始化识别引擎';
      inlineAsr.pct = 50; inlineAsr.detail = ''; drawInline();
      await enginePromise;
      if (inlineAsr.seq !== mySeq) return;
      if (inlineCtrl.signal.aborted) throw new Error('已取消字幕提取');

      inlineAsr.stage = '正在识别语音并生成字幕';
      inlineAsr.pct = 52; inlineAsr.detail = ''; drawInline();
      var jobP = new Promise(function (resolve, reject) {
        currentJob = {
          onProgress: function (p) {
            if (inlineAsr.seq !== mySeq) return;
            if (p.phase === 'vad') {
              inlineAsr.pct = 52; inlineAsr.detail = '已切分出 ' + p.segments + ' 个人声段，开始逐段识别…';
            } else if (p.phase === 'asr') {
              inlineAsr.pct = Math.round((0.52 + (p.total ? p.done / p.total : 0) * 0.47) * 100);
              inlineAsr.detail = '已识别 ' + p.done + ' / ' + p.total + ' 段' + (p.text ? ' · 最新：' + p.text : '');
            }
            drawInline();
          },
          resolve: resolve, reject: reject,
        };
        worker.postMessage({ type: 'transcribe', pcm: pcm.buffer }, [pcm.buffer]);
      });
      var res = await jobP;
      if (inlineAsr.seq !== mySeq) return;
      if (inlineCtrl.signal.aborted) throw new Error('已取消字幕提取');
      var cues = res.cues || [];
      if (!cues.length) throw new Error('没有识别到清晰人声（纯音乐或无对白视频可能无法生成字幕）');
      BUI.saveCues({ bvid: info.bvid, cid: info.cid || 0, title: info.title || info.bvid, pic: info.pic || '', lan: 'local-sensevoice', lanDoc: '本地语音识别', cues: cues, ts: Date.now() });
      inlineAsr.cues = cues; inlineAsr.text = res.text || '';
      inlineAsr.running = false; inlineAsr.done = true; inlineAsr.pct = 100;
      drawInline();
      if (onDone) onDone(cues);
    } catch (e) {
      if (inlineAsr.seq !== mySeq) return;
      inlineAsr.running = false;
      inlineAsr.err = (e && e.message) || String(e);
      drawInline();
    }
  }

  BUI.inlineAsr = {
    state: inlineAsr,
    mount: function (host, info, onDone) {
      inlineHost = host;
      inlineAsr.lastInfo = info; inlineAsr.onDone = onDone;
      var newBvid = info && info.bvid;
      if (newBvid && inlineAsr.bvid && inlineAsr.bvid !== newBvid && !inlineAsr.running) {
        inlineAsr.done = false; inlineAsr.err = ''; inlineAsr.stage = ''; inlineAsr.pct = 0; inlineAsr.detail = ''; inlineAsr.cues = null; inlineAsr.text = '';
      }
      if (newBvid) inlineAsr.bvid = newBvid;
      drawInline();
      if (inlineAsr.modelCached === null) BUI.isModelCached().then(function (c) { inlineAsr.modelCached = c; drawInline(); });
    },
    start: function (info, onDone) {
      if (info) inlineAsr.lastInfo = info;
      if (onDone) inlineAsr.onDone = onDone;
      runInline(inlineAsr.lastInfo, inlineAsr.onDone);
    },
    cancel: function () {
      if (inlineCtrl) inlineCtrl.abort();
      if (inlineAsr.running) {
        inlineAsr.seq++;
        inlineAsr.running = false;
        inlineAsr.err = '已取消字幕提取';
        if (currentJob) { var j = currentJob; currentJob = null; try { j.reject(new Error('已取消字幕提取')); } catch (e) {} }
        drawInline();
      }
    }
  };

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-inline-asr]');
    if (!b) return;
    var act = b.getAttribute('data-inline-asr');
    if (act === 'start' || act === 'retry') { inlineAsr.err = ''; BUI.inlineAsr.start(inlineAsr.lastInfo, inlineAsr.onDone); }
    else if (act === 'cancel') BUI.inlineAsr.cancel();
    else if (act === 'view' && BUI.openSubtitle && inlineAsr.bvid) BUI.openSubtitle(inlineAsr.bvid, { track: 'local-sensevoice', tab: 'timeline' });
  });

})();
