/* 狼人杀·面杀版 —— 阿里云 FC 中转接口封装
 * 所有响应都是 { ok: true, ... } 或 { ok: false, error: 'code', message? }
 */
window.WWApi = (function () {
  function base() {
    return (window.WW_CONFIG && window.WW_CONFIG.API_BASE) || '';
  }

  function post(path, body, timeoutMs, outerSignal) {
    timeoutMs = timeoutMs || 9000;
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs) : null;
    var onOuterAbort = null;
    if (ctrl && outerSignal) {
      if (outerSignal.aborted) ctrl.abort();
      else {
        onOuterAbort = function () { ctrl.abort(); };
        outerSignal.addEventListener('abort', onOuterAbort, { once: true });
      }
    }
    return fetch(base() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
      signal: ctrl ? ctrl.signal : undefined,
    }).then(function (r) {
      return r.text().then(function (txt) {
        var j = null;
        try { j = JSON.parse(txt); } catch (e) { j = null; }
        if (!j || typeof j !== 'object') return { ok: false, error: 'bad_response', status: r.status };
        return j;
      });
    }).catch(function (e) {
      var aborted = e && (e.name === 'AbortError');
      return { ok: false, error: aborted ? 'timeout' : 'network', message: String((e && e.message) || e) };
    }).finally(function () {
      if (timer) clearTimeout(timer);
      if (onOuterAbort && outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
    });
  }

  return {
    post: post,
    create: function (hostName, room) { return post('/api/create', { hostName: hostName || '', room: room || '' }); },
    join: function (room, name, token) { return post('/api/join', { room: room, name: name || '', token: token || '' }); },
    state: function (room, token, v) {
      var b = { room: room, token: token };
      if (v !== undefined && v !== null) b.v = v;
      return post('/api/state', b);
    },
    action: function (room, token, action, extra, opts) {
      return post('/api/action', Object.assign({ room: room, token: token, action: action }, extra || {}), opts && opts.timeoutMs, opts && opts.signal);
    },
  };
})();