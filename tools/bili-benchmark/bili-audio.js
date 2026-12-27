/* bilibili-up-insight · 音频地址解析与 m4a 下载（经中继带 Referer 转发字节流） */
(function () {
  'use strict';
  var BUI = window.BUI || (window.BUI = {});
  var trackCache = {};

  function proxyCdn(u) {
    return WORKER_BASE + '/bili/cdn?url=' + encodeURIComponent(u);
  }
  BUI.audioProxyUrl = proxyCdn;

  BUI.resolveAudioTrack = async function (bvid, cidHint, force) {
    var key = bvid + '_' + (cidHint || '');
    if (!force && trackCache[key] && trackCache[key].exp > Date.now()) return trackCache[key];
    var cid = cidHint;
    if (!cid) { var info = await BUI.getVideoInfo(bvid); cid = info.cid; }
    var j = await biliFetch('api', 'x/player/playurl', { bvid: bvid, cid: cid, fnval: 16, qn: 80, fourk: 1 }, { timeout: 20000 });
    if (!j || j.code !== 0 || !j.data) throw new Error('音频地址解析失败：' + ((j && j.message) || ('code ' + (j && j.code))));
    var audios = (j.data.dash && Array.isArray(j.data.dash.audio)) ? j.data.dash.audio.slice() : [];
    audios.sort(function (a, b) { return (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0); });
    if (!audios.length) throw new Error('该视频没有可解析的音频轨（可能是特殊格式视频）');
    var urls = [];
    audios.forEach(function (a) {
      var u1 = a.baseUrl || a.base_url;
      var bs = a.backupUrl || a.backup_url || [];
      [u1].concat(bs).forEach(function (u) { if (u && urls.indexOf(u) < 0) urls.push(u); });
    });
    var topBw = Number(audios[0].bandwidth) || 0;
    var res = { bvid: bvid, cid: cid, bandwidth: topBw, rawUrls: urls, proxyUrls: urls.map(proxyCdn), exp: Date.now() + 25 * 60 * 1000 };
    trackCache[key] = res;
    return res;
  };

  // 流式读取音频为 Blob（带进度回调），供下载与本地语音识别使用
  BUI.fetchAudioBlob = async function (bvid, cid, opts) {
    opts = opts || {};
    var tr = await BUI.resolveAudioTrack(bvid, cid);
    var lastErr = null;
    for (var i = 0; i < tr.proxyUrls.length; i++) {
      if (opts.signal && opts.signal.aborted) throw new Error('已取消下载');
      try {
        var res = await fetch(tr.proxyUrls[i], { signal: opts.signal });
        if (!res.ok) throw new Error('音频源返回 HTTP ' + res.status);
        var total = Number(res.headers.get('Content-Length')) || 0;
        if (!res.body) {
          var blob = await res.blob();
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
      } catch (e) {
        lastErr = e;
        if (opts.signal && opts.signal.aborted) throw e;
      }
    }
    throw (lastErr || new Error('音频下载失败，已尝试全部备用节点'));
  };

  BUI.downloadAudioModal = function (info) {
    if (!info.cid) {
      BUI.getVideoInfo(info.bvid).then(function (v) {
        BUI.downloadAudioModal(Object.assign({}, info, { cid: v.cid, title: info.title || v.title, pic: info.pic || v.pic }));
      }).catch(function (e) { toast(e.message || '获取视频信息失败'); });
      return;
    }
    var ctrl = new AbortController();
    var m = BUI.openModal({
      size: 'sm',
      title: '下载音频 m4a',
      onClose: function () { ctrl.abort(); },
    });
    var loading = true, err = '', done = false, sizeText = '';

    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-dl]');
      if (!b) return;
      if (b.getAttribute('data-dl') === 'again') { run(); }
    });

    async function run() {
      loading = true; err = ''; done = false; sizeText = ''; ctrl = new AbortController();
      render(0, 0);
      try {
        var blob = await BUI.fetchAudioBlob(info.bvid, info.cid, {
          signal: ctrl.signal,
          onProgress: function (loaded, total) { render(loaded, total); },
        });
        sizeText = (blob.size / 1048576).toFixed(2) + ' MB';
        BUI.downloadBlob(blob, BUI.safeFileName(info.title || info.bvid) + '_音频.m4a');
        done = true;
      } catch (e) {
        if (!ctrl.signal.aborted) err = (e && e.message) || String(e);
        else if (!m.isClosed()) err = '已取消下载';
      }
      loading = false;
      if (!m.isClosed()) renderFinal();
    }

    function render(loaded, total) {
      if (m.isClosed()) return;
      var pct = total ? Math.min(100, Math.round(loaded / total * 100)) : (loaded ? 100 : 5);
      var lTxt = (loaded / 1048576).toFixed(1) + ' MB' + (total ? ' / ' + (total / 1048576).toFixed(1) + ' MB' : '');
      m.body.innerHTML = '<div class="bui-audio-meta">' + (info.pic ? '<img src="' + esc(picUrl(info.pic)) + '" referrerpolicy="no-referrer" alt="">' : '') + '<div><div class="bui-audio-t">' + esc(info.title || info.bvid) + '</div><div class="hint">' + esc(info.bvid) + ' · 最高码率 m4a · 经中继只读转发，不经过第三方网盘</div></div></div>'
        + '<div class="bui-sub-loading" style="padding:14px 0 6px"><span class="spinner"></span> 正在下载音频 ' + lTxt + '（' + (total ? pct + '%' : '') + '）</div>'
        + '<div class="bui-pbar"><i style="width:' + pct + '%"></i></div>';
    }

    function renderFinal() {
      if (done) {
        m.body.innerHTML = '<div class="bui-empty-box"><div class="bui-ok-big">✓ 音频已下载</div><p class="hint">文件已保存到浏览器下载目录（' + esc(sizeText) + '）</p><div style="margin-top:12px"><button type="button" class="btn ghost sm" data-dl="again">重新下载</button></div></div>';
      } else if (err) {
        m.body.innerHTML = '<div class="warn-box">' + esc(err) + '</div><p class="hint" style="margin-top:8px">若提示 403 或跨域错误，可能是中继尚未更新到支持音频转发的版本；稍后可重试。</p><div style="margin-top:12px"><button type="button" class="btn sm" data-dl="again">重试</button></div>';
      }
    }

    run();
  };
})();
