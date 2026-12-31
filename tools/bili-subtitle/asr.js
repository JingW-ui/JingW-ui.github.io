/* B站字幕提取 · 本地 ASR 兜底
 * 复用 bili-benchmark 的 SenseVoice Small int8 + Silero VAD（sherpa-onnx WASM），
 * 全程在浏览器本机 CPU 识别，音频不上传服务器；模型缓存与 bili-benchmark 共用 IndexedDB。
 */
(function () {
  'use strict';

  var WORKER_URL = '../bili-benchmark/asr-worker.js?v=20261231';
  var ASSET_BASE = '../bili-benchmark/vendor/asr/';
  var MODEL_URLS = [
    'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
    'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx',
  ];
  var MODEL_SIZE = 239233841; // model.int8.onnx 精确字节数
  var DB_NAME = 'bui-asr-db', STORE = 'kv', MODEL_KEY = 'sense-voice-int8-model';
  var LS_CACHE = 'bili-sub-asr-v1';
  var CACHE_MAX = 6;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /* ================= IndexedDB：模型缓存（与 bili-benchmark 共用） ================= */

  function openDb() {
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('当前浏览器不支持 IndexedDB'));
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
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

  async function isModelCached() {
    try {
      var m = await idbGet(MODEL_KEY);
      return !!(m && m.buf && m.buf.byteLength === MODEL_SIZE);
    } catch (e) { return false; }
  }

  /* ================= 字幕结果缓存（localStorage，按 bvid:cid 保存） ================= */

  function cacheKey(bvid, cid) { return bvid + ':' + cid; }

  function readCacheMap() {
    try {
      var m = JSON.parse(localStorage.getItem(LS_CACHE) || '{}');
      return m && typeof m === 'object' ? m : {};
    } catch (e) { return {}; }
  }

  function getCached(bvid, cid) {
    var m = readCacheMap();
    var e = m[cacheKey(bvid, cid)];
    if (e && Array.isArray(e.cues) && e.cues.length) return e;
    return null;
  }

  function saveCached(bvid, cid, title, cues, text) {
    var m = readCacheMap();
    m[cacheKey(bvid, cid)] = {
      bvid: bvid,
      cid: cid,
      title: title || bvid,
      cues: cues,
      text: text || '',
      ts: Date.now(),
    };
    var keys = Object.keys(m);
    keys.sort(function (a, b) { return (m[b].ts || 0) - (m[a].ts || 0); });
    keys.slice(CACHE_MAX).forEach(function (k) { delete m[k]; });
    try {
      localStorage.setItem(LS_CACHE, JSON.stringify(m));
    } catch (e) {
      // 配额不足时只保留当前这一条
      try {
        var one = {};
        one[cacheKey(bvid, cid)] = m[cacheKey(bvid, cid)];
        localStorage.setItem(LS_CACHE, JSON.stringify(one));
      } catch (e2) { /* 忽略，本次仍可在内存使用 */ }
    }
  }

  /* ================= 模型下载 ================= */

  async function fetchRangeBuf(url, start, end, signal) {
    var lastErr;
    for (var att = 1; att <= 3; att++) {
      try {
        var res = await fetch(url, {
          headers: { Range: 'bytes=' + start + '-' + end },
          signal: signal, mode: 'cors', credentials: 'omit',
        });
        if (res.status === 206) {
          var buf = await res.arrayBuffer();
          if (buf.byteLength === end - start + 1) return buf;
          throw new Error('分段字节数不符（' + buf.byteLength + '）');
        }
        if (res.status === 200) return { full200: await res.arrayBuffer() };
        throw new Error('模型下载 HTTP ' + res.status);
      } catch (e) {
        lastErr = e;
        if (signal && signal.aborted) throw e;
        await sleep(500 * att);
      }
    }
    throw lastErr || new Error('模型分段下载失败');
  }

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
        var loaded = 0, failedOver = false;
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
        for (var k = 0; k < results.length; k++) {
          if (results[k] && results[k].whole) return results[k].whole;
        }
        return fullBuf;
      } catch (e) {
        lastErr = e;
        if (signal && signal.aborted) throw e;
      }
    }
    try {
      return await singleStreamDownload(MODEL_URLS[0], signal, onProgress);
    } catch (e2) {
      throw new Error('语音识别模型下载失败（网络较慢或被拦截，可稍后重试）：' + ((e2 && e2.message) || lastErr));
    }
  }

  async function loadModelBuffer(onProgress, signal) {
    try {
      var m = await idbGet(MODEL_KEY);
      if (m && m.buf && m.buf.byteLength === MODEL_SIZE) {
        onProgress(MODEL_SIZE, MODEL_SIZE, 'cache');
        return m.buf;
      }
    } catch (e) { /* 忽略缓存读取异常 */ }
    var buf = await downloadModel(onProgress, signal);
    if (buf.byteLength !== MODEL_SIZE) throw new Error('模型文件不完整（' + buf.byteLength + ' 字节）');
    try {
      await idbSet(MODEL_KEY, { size: MODEL_SIZE, buf: buf.slice(0), ts: Date.now() });
      if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
    } catch (e) { /* 配额不足时本次仍可在内存中运行 */ }
    return buf;
  }

  /* ================= 音频获取与解码 ================= */

  function proxyCdn(u) { return WORKER_BASE + '/bili/cdn?url=' + encodeURIComponent(u); }

  async function resolveAudioProxyUrls(bvid, cid) {
    var j = await biliFetch('api', 'x/player/playurl', { bvid: bvid, cid: cid, fnval: 16, qn: 80, fourk: 1 });
    if (!j || j.code !== 0 || !j.data) {
      throw new Error('音频地址解析失败：' + ((j && j.message) || ('code ' + (j && j.code))));
    }
    var audios = (j.data.dash && Array.isArray(j.data.dash.audio)) ? j.data.dash.audio.slice() : [];
    audios.sort(function (a, b) { return (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0); });
    if (!audios.length) throw new Error('该视频没有可解析的音频轨（可能是特殊格式视频）');
    var urls = [];
    audios.forEach(function (a) {
      var u1 = a.baseUrl || a.base_url;
      var bs = a.backupUrl || a.backup_url || [];
      [u1].concat(bs).forEach(function (u) { if (u && urls.indexOf(u) < 0) urls.push(u); });
    });
    return urls.map(proxyCdn);
  }

  async function streamAudioFromProxy(proxyUrl, opts) {
    var res = await fetch(proxyUrl, { signal: opts.signal });
    if (!res.ok) throw new Error('音频源返回 HTTP ' + res.status);
    var ctype = (res.headers.get('Content-Type') || '').toLowerCase();
    if (ctype.includes('application/json')) throw new Error('音频节点暂不可用');
    var total = Number(res.headers.get('Content-Length')) || 0;
    if (!res.body) {
      var blob = await res.blob();
      if (blob.size < 512) throw new Error('下载到的音频为空');
      if (opts.onProgress) opts.onProgress(blob.size, total || blob.size);
      return blob;
    }
    var reader = res.body.getReader();
    var chunks = [], loaded = 0;
    for (;;) {
      var r = await reader.read();
      if (r.done) break;
      chunks.push(r.value); loaded += r.value.length;
      if (opts.onProgress) opts.onProgress(loaded, total);
    }
    var out = new Blob(chunks, { type: 'audio/mp4' });
    if (out.size < 512) throw new Error('下载到的音频为空');
    return out;
  }

  async function resolveDurlProxyUrl(bvid, cid) {
    // DASH 音频节点不可用时，退回 MP4 合流地址（低清晰度即可，只为取音轨）
    var j = await biliFetch('api', 'x/player/playurl', { bvid: bvid, cid: cid, fnval: 1, qn: 16 });
    var d = j && j.code === 0 && j.data && j.data.durl && j.data.durl[0];
    if (!d) return '';
    var raw = [d.url].concat(d.backup_url || d.backupUrl || []).filter(Boolean);
    for (var i = 0; i < raw.length; i++) {
      var host = '';
      try { host = new URL(raw[i]).hostname; } catch (e) {}
      if (host.endsWith('.bilivideo.com')) return proxyCdn(raw[i]);
    }
    return raw[0] ? proxyCdn(raw[0]) : '';
  }

  async function fetchAudioBlob(bvid, cid, opts) {
    opts = opts || {};
    var proxyUrls = await resolveAudioProxyUrls(bvid, cid);
    var lastErr = null;
    for (var i = 0; i < proxyUrls.length; i++) {
      if (opts.signal && opts.signal.aborted) throw new Error('已取消下载');
      try {
        return await streamAudioFromProxy(proxyUrls[i], opts);
      } catch (e) {
        lastErr = e;
        if (opts.signal && opts.signal.aborted) throw e;
      }
    }
    if (opts.signal && opts.signal.aborted) throw new Error('已取消下载');
    try {
      var durlProxy = await resolveDurlProxyUrl(bvid, cid);
      if (durlProxy) return await streamAudioFromProxy(durlProxy, opts);
    } catch (e) {
      lastErr = e;
      if (opts.signal && opts.signal.aborted) throw e;
    }
    throw (lastErr || new Error('音频下载失败，已尝试全部备用节点'));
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
        var r2 = await fetch(proxyCdn(durl));
        if (!r2.ok) throw e1;
        decoded = await ctx.decodeAudioData(await r2.arrayBuffer());
      }
      var sr = 16000, len = Math.max(sr, Math.ceil(decoded.duration * sr));
      var off = new OfflineAudioContext(1, len, sr);
      var src = off.createBufferSource();
      src.buffer = decoded; src.connect(off.destination); src.start(0);
      var rendered = await off.startRendering();
      return new Float32Array(rendered.getChannelData(0));
    } finally {
      ctx.close().catch(function () {});
    }
  }

  /* ================= Worker 管理 ================= */

  var worker = null, initPromise = null, currentJob = null;
  var ctrl = null, running = false;

  function getWorker(assets, onStatus) {
    if (worker && initPromise) return initPromise;
    worker = new Worker(WORKER_URL);
    initPromise = new Promise(function (resolve, reject) {
      var to = setTimeout(function () { reject(new Error('语音识别引擎初始化超时')); }, 120000);
      worker._readyResolve = function () { clearTimeout(to); resolve(); };
      worker._initReject = function (msg) {
        clearTimeout(to); worker = null; initPromise = null;
        reject(new Error(msg || '语音识别引擎初始化失败'));
      };
      worker.onerror = function (e) {
        clearTimeout(to); worker = null; initPromise = null;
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
      if (msg.type === 'ready' && worker && worker._readyResolve) {
        worker._readyResolve(); worker._readyResolve = null;
      } else if (msg.type === 'status' && onStatus) {
        onStatus(msg.text);
      } else if (msg.type === 'error' && !currentJob && worker && worker._initReject) {
        worker._initReject(msg.message);
      } else if (currentJob) {
        if (msg.type === 'progress') currentJob.onProgress(msg);
        else if (msg.type === 'done') { var j = currentJob; currentJob = null; j.resolve(msg); }
        else if (msg.type === 'error') { var j2 = currentJob; currentJob = null; j2.reject(new Error(msg.message || '识别失败')); }
      }
    });
    return initPromise;
  }

  function killWorker() {
    if (worker) { try { worker.terminate(); } catch (e) { /* 忽略 */ } }
    worker = null; initPromise = null; currentJob = null;
  }

  async function fetchAssetBufs() {
    var r1 = await fetch(ASSET_BASE + 'tokens.txt'), r2 = await fetch(ASSET_BASE + 'silero_vad.onnx');
    if (!r1.ok || !r2.ok) throw new Error('本地 ASR 词表或 VAD 文件缺失');
    return {
      tokensBuf: await r1.arrayBuffer(),
      sileroBuf: await r2.arrayBuffer(),
    };
  }

  /* ================= 对外接口 ================= */

  function cancel() {
    if (ctrl) { try { ctrl.abort(); } catch (e) { /* 忽略 */ } ctrl = null; }
    if (currentJob) {
      try { currentJob.reject(new Error('已取消')); } catch (e) { /* 忽略 */ }
      currentJob = null;
    }
    killWorker();
    running = false;
  }

  async function run(info, onProgress) {
    if (running) throw new Error('正在识别中');
    running = true;
    ctrl = new AbortController();

    function report(frac, stage, detail) {
      if (onProgress) onProgress({
        pct: Math.max(0, Math.min(100, Math.round(frac * 100))),
        stage: stage || '',
        detail: detail || '',
      });
    }

    try {
      var t0 = Date.now(), lastLoaded = 0, lastTs = Date.now(), speedBps = 0;
      report(0, '准备语音识别模型', '检查本地模型缓存…');
      var modelBuf = await loadModelBuffer(function (loaded, total, phase) {
        var now = Date.now(), dt = Math.max(1, now - lastTs) / 1000;
        if (now - lastTs > 400) { speedBps = (loaded - lastLoaded) / dt; lastLoaded = loaded; lastTs = now; }
        var mb = (loaded / 1048576).toFixed(0) + ' / ' + (total / 1048576).toFixed(0) + ' MB';
        var sp = speedBps > 0 && phase !== 'cache' ? ' · ' + (speedBps / 1048576).toFixed(1) + ' MB/s' : '';
        report(loaded / total * 0.35, '准备语音识别模型',
          phase === 'cache' ? '已从本机缓存读取模型' : ('正在下载模型（分块并行）' + mb + sp));
      }, ctrl.signal);
      if (ctrl.signal.aborted) throw new Error('已取消');

      report(0.36, '正在拉取并解码音频', '下载视频音轨…');
      var audioBlob = await fetchAudioBlob(info.bvid, info.cid, {
        signal: ctrl.signal,
        onProgress: function (l, t) {
          report(0.36 + (t ? l / t * 0.12 : 0.05), '正在拉取并解码音频',
            '正在拉取音频字节流（' + (l / 1048576).toFixed(1) + (t ? ' / ' + (t / 1048576).toFixed(1) : '') + ' MB）');
        },
      });
      if (ctrl.signal.aborted) throw new Error('已取消');
      audioBlob._cid = info.cid || 0;
      audioBlob._bvid = info.bvid || '';

      report(0.48, '正在拉取并解码音频', '正在解码为 16kHz 单声道 PCM…');
      var pcm = await decodeToPcm16k(audioBlob);
      if (pcm.length < 16000) throw new Error('音频解码后时长过短，无法识别');
      if (ctrl.signal.aborted) throw new Error('已取消');

      report(0.5, '正在加载本地识别引擎', '初始化 SenseVoice WASM 与 Silero VAD…');
      var assets = await fetchAssetBufs();
      assets.modelBuf = modelBuf;
      await getWorker(assets, null);
      modelBuf = null; assets.modelBuf = null; // 释放主线程模型引用
      if (ctrl.signal.aborted) throw new Error('已取消');

      report(0.52, '正在本地识别语音', 'Silero VAD 人声切分中…');
      var jobP = new Promise(function (resolve, reject) {
        currentJob = {
          onProgress: function (p) {
            if (p.phase === 'vad') {
              report(0.52, '正在本地识别语音', '已切分出 ' + p.segments + ' 个人声段，开始逐段识别…');
            } else if (p.phase === 'asr') {
              var frac = p.total ? p.done / p.total : 0;
              report(0.52 + frac * 0.47, '正在本地识别语音',
                '已识别人声段 ' + p.done + ' / ' + p.total + (p.text ? ' · 最新：' + p.text : ''));
            }
          },
          resolve: resolve,
          reject: reject,
        };
        worker.postMessage({ type: 'transcribe', pcm: pcm.buffer }, [pcm.buffer]);
      });
      var res = await jobP;
      if (ctrl.signal.aborted) throw new Error('已取消');
      var cues = res.cues || [];
      if (!cues.length) throw new Error('没有识别到清晰人声（纯音乐或无对白音频无法生成字幕）');

      saveCached(info.bvid, info.cid, info.title, cues, res.text || '');
      report(1, '识别完成', '共生成 ' + cues.length + ' 条字幕');
      return { cues: cues, text: res.text || '' };
    } finally {
      running = false;
      ctrl = null;
    }
  }

  window.SubASR = {
    isModelCached: isModelCached,
    getCached: getCached,
    run: run,
    cancel: cancel,
  };
})();
