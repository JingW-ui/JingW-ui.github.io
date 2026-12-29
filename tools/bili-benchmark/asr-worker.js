/* bilibili-up-insight · 浏览器本地语音识别 Worker
 * 基于 sherpa-onnx 单线程 WASM（SenseVoice Small int8 + Silero VAD），全程本地 CPU 计算，音频不上传服务器。
 * 模型文件在运行时通过 Module.ASR_FILES 写入 Emscripten 内存文件系统（MEMFS），不下载预打包 .data。
 */
/* global importScripts, Module */

(function () {
  var BASE_DIR = self.location.href.slice(0, self.location.href.lastIndexOf('/') + 1);
  var recognizer = null;
  var vad = null;

  self.onmessage = function (ev) {
    var msg = ev.data || {};
    if (msg.type === 'init') {
      initEngine(msg).catch(function (err) {
        self.postMessage({ type: 'error', message: String((err && err.message) || err) });
      });
    } else if (msg.type === 'transcribe') {
      try {
        transcribe(msg.pcm);
      } catch (err) {
        self.postMessage({ type: 'error', message: String((err && err.message) || err) });
      }
    }
  };

  function initEngine(msg) {
    if (recognizer && vad) {
      self.postMessage({ type: 'ready' });
      return Promise.resolve();
    }
    return new Promise(function (resolve, reject) {
      self.Module = {
        ASR_FILES: {
          '/sense-voice.onnx': new Uint8Array(msg.modelBuf),
          '/silero_vad.onnx': new Uint8Array(msg.sileroBuf),
          '/tokens.txt': new Uint8Array(msg.tokensBuf),
        },
        locateFile: function (path) { return BASE_DIR + 'vendor/asr/' + path; },
        setStatus: function (s) {
          if (s) self.postMessage({ type: 'status', text: String(s) });
        },
        onRuntimeInitialized: function () {
          try {
            var createVad = globalThis[Symbol.for('sherpaOnnx.createVad')];
            vad = createVad(Module, {
              sileroVad: {
                model: 'silero_vad.onnx',
                threshold: 0.5,
                minSpeechDuration: 0.25,
                minSilenceDuration: 0.5,
                maxSpeechDuration: 15,
                windowSize: 512,
              },
              tenVad: { model: '', minSilenceDuration: 0.25 },
              fireRedVad: { model: '', minSilenceDuration: 0.25 },
              numThreads: 1,
              provider: 'cpu',
              bufferSizeInSeconds: 60,
            });

            var OfflineRecognizerClass = globalThis[Symbol.for('sherpaOnnx.OfflineRecognizer')];
            recognizer = new OfflineRecognizerClass({
              featConfig: { sampleRate: 16000, featureDim: 80 },
              modelConfig: {
                debug: 0,
                tokens: './tokens.txt',
                senseVoice: {
                  model: './sense-voice.onnx',
                  language: 'auto',
                  useInverseTextNormalization: 1,
                },
              },
              numThreads: 1,
              provider: 'cpu',
            }, Module);
            self.postMessage({ type: 'ready' });
            resolve();
          } catch (e) {
            reject(e);
          }
        },
      };
      try {
        importScripts(
          BASE_DIR + 'vendor/asr/sherpa-onnx-online-stream.js',
          BASE_DIR + 'vendor/asr/sherpa-onnx-asr.js',
          BASE_DIR + 'vendor/asr/sherpa-onnx-vad.js',
          BASE_DIR + 'vendor/asr/sherpa-onnx-wasm-main-vad-asr.js'
        );
      } catch (e) { reject(e); }
    });
  }

  function transcribe(pcm) {
    if (!recognizer || !vad) throw new Error('识别引擎尚未初始化完成');
    pcm = pcm instanceof Float32Array ? pcm : new Float32Array(pcm);
    var sr = 16000;
    var vStream = vad.createStream();
    var segs = [];
    // 一次送入 1 秒音频，减少 WASM malloc/free 与 isReady 轮询次数
    var chunkSize = 16000;

    function drain() {
      while (vad.isReady(vStream)) {
        vad.process(vStream);
        while (!vad.isEmpty(vStream)) {
          var seg = vad.front(vStream);
          vad.pop(vStream);
          if (seg.samples && seg.samples.length >= sr * 0.2) {
            segs.push(seg);
          }
        }
      }
    }

    for (var pos = 0; pos < pcm.length; pos += chunkSize) {
      vStream.acceptWaveform(sr, pcm.subarray(pos, Math.min(pcm.length, pos + chunkSize)));
      drain();
    }
    vad.flush(vStream);
    drain();
    vStream.free();

    self.postMessage({ type: 'progress', phase: 'vad', done: 0, total: segs.length, segments: segs.length });

    var timed = [];
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var startSec = Math.max(0, s.start / sr);
      var endSec = startSec + s.samples.length / sr;
      var stream = recognizer.createStream();
      stream.acceptWaveform(sr, s.samples);
      recognizer.decode(stream);
      var r = recognizer.getResult(stream) || {};
      stream.free();
      timed.push({
        start: startSec,
        end: endSec,
        text: String(r.text || ''),
        tokens: Array.isArray(r.tokens) ? r.tokens : [],
        timestamps: Array.isArray(r.timestamps) ? r.timestamps : [],
      });
      self.postMessage({ type: 'progress', phase: 'asr', done: i + 1, total: segs.length, text: String(r.text || '').slice(0, 40) });
    }

    var cues = buildLocalAsrCues(timed);
    var fullText = cues.map(function (c) { return c.content; }).join('');
    self.postMessage({ type: 'done', cues: cues, text: fullText });
  }

  /* ---------- 以下移植自移动端 lib/features/subtitle/domain/local_asr_cues.dart ---------- */

  var STRONG_PUNCT = '。！？!?；;…';
  var WEAK_PUNCT = '，,、：:';
  var VISIBLE_RE = /[0-9A-Za-z\u3400-\u9fff]/;

  function visibleLen(t) { return (String(t).match(/[0-9A-Za-z\u3400-\u9fff]/g) || []).length; }
  function normText(t) { return String(t || '').replace(/\u3000/g, ' ').replace(/[ \t]+/g, ' ').trim(); }
  function lastVisibleChar(t) { t = String(t).trim(); return t ? t.charAt(t.length - 1) : ''; }

  function buildLocalAsrCues(segments) {
    var cues = [];
    for (var i = 0; i < segments.length; i++) {
      cues = cues.concat(buildSegmentCues(segments[i]));
    }
    cues.sort(function (a, b) { return a.from - b.from; });
    var out = [];
    for (var j = 0; j < cues.length; j++) {
      var c = cues[j];
      var content = normText(c.content);
      if (!content || visibleLen(content) === 0) continue;
      var from = Math.max(0, c.from);
      var to = Math.max(from + 0.12, c.to);
      if (out.length && from < out[out.length - 1].to) {
        from = out[out.length - 1].to;
        if (to <= from + 0.08) to = from + 0.25;
      }
      out.push({ from: from, to: to, content: content });
    }
    for (var k = 0; k < out.length - 1; k++) {
      if (out[k].to > out[k + 1].from) {
        out[k] = { from: out[k].from, to: Math.max(out[k].from + 0.08, out[k + 1].from), content: out[k].content };
      }
    }
    return out;
  }

  function buildSegmentCues(seg) {
    var segStart = Math.max(0, seg.start);
    var segEnd = Math.max(segStart, seg.end);
    var dur = segEnd - segStart;
    var hasTokenTimes = seg.tokens.length > 0 && seg.tokens.length === seg.timestamps.length;
    if (!hasTokenTimes) return fallbackCues(seg.text, segStart, segEnd);

    var units = [];
    var lastTime = 0;
    for (var i = 0; i < seg.tokens.length; i++) {
      var raw = String(seg.tokens[i]).replace(/\u2581/g, ' ');
      var token = raw.trim();
      if (!token || token.indexOf('<|') === 0) continue;
      var t = Number(seg.timestamps[i]);
      if (!isFinite(t)) t = lastTime;
      t = Math.max(0, t);
      if (dur > 0 && t > dur) t = dur;
      if (t < lastTime) t = lastTime;
      lastTime = t;
      units.push({ token: raw, seconds: t });
    }
    if (!units.length) return [];

    var out = [], cur = [];
    function curText() { return normText(cur.map(function (e) { return e.token; }).join('')); }
    function emit(nextIndex) {
      if (!cur.length) return;
      var content = curText();
      if (!content || visibleLen(content) === 0) { cur = []; return; }
      var start = segStart + cur[0].seconds;
      var lastRel = cur[cur.length - 1].seconds;
      var chars = visibleLen(content);
      var extra = Math.min(2.8, Math.max(0.45, chars * 0.28));
      var estimatedEnd = segStart + lastRel + extra;
      var end = nextIndex < units.length ? Math.min(segStart + units[nextIndex].seconds, estimatedEnd) : estimatedEnd;
      var limit = Math.max(segEnd, start + 0.25);
      end = Math.min(end, limit);
      if (end <= start + 0.08) end = Math.min(limit, start + 0.3);
      out.push({ from: start, to: end, content: content });
      cur = [];
    }

    for (var u = 0; u < units.length; u++) {
      var unit = units[u];
      if (cur.length) {
        var gap = unit.seconds - cur[cur.length - 1].seconds;
        var span = unit.seconds - cur[0].seconds;
        var uTail = lastVisibleChar(unit.token);
        var uIsPunct = STRONG_PUNCT.indexOf(uTail) >= 0 || WEAK_PUNCT.indexOf(uTail) >= 0;
        if (!uIsPunct && (gap > 1.6 || span > 12)) emit(u);
      }
      cur.push(unit);
      var text = curText();
      var cLen = visibleLen(text);
      var tail = lastVisibleChar(unit.token);
      if (STRONG_PUNCT.indexOf(tail) >= 0 || (WEAK_PUNCT.indexOf(tail) >= 0 && cLen >= 16) || cLen >= 30) emit(u + 1);
    }
    emit(units.length);
    return out;
  }

  function fallbackCues(text, segStart, segEnd) {
    var normalized = normText(String(text || '').replace(/<\|[^|]*\|>/g, '').replace(/\s+/g, ' '));
    if (!normalized) return [];
    var dur = Math.max(0.2, segEnd - segStart);
    var parts = [], buf = '', bufVisible = 0;
    for (var i = 0; i < normalized.length; i++) {
      var ch = normalized.charAt(i);
      buf += ch;
      if (VISIBLE_RE.test(ch)) bufVisible++;
      if (STRONG_PUNCT.indexOf(ch) >= 0 || (WEAK_PUNCT.indexOf(ch) >= 0 && bufVisible >= 16) || bufVisible >= 30) {
        if (buf.trim()) parts.push(buf.trim());
        buf = ''; bufVisible = 0;
      }
    }
    if (buf.trim()) parts.push(buf.trim());
    if (!parts.length) return [];
    var totalChars = parts.reduce(function (s, p) { return s + Math.max(1, visibleLen(p)); }, 0);
    var cues = [], cursor = 0;
    for (var j = 0; j < parts.length; j++) {
      var weight = Math.max(1, visibleLen(parts[j])) / totalChars;
      var from = segStart + dur * cursor;
      cursor += weight;
      var to = j === parts.length - 1 ? segEnd : segStart + dur * cursor;
      if (to <= from + 0.08) to = Math.min(segEnd, from + 0.25);
      cues.push({ from: from, to: to, content: parts[j] });
    }
    return cues;
  }
})();
