/* 站点访问统计：每次页面加载向 EdgeOne 中继上报一次访问，并在左下角显示累计访问 / 独立访客 */
(function () {
  'use strict';
  var RELAY_BASE = 'https://bili-edge.jingweb.me';
  var el = document.getElementById('siteStats');
  if (!el) return;

  function fmt(n) {
    return (Number(n) || 0).toLocaleString('zh-CN');
  }

  function show(data) {
    if (!data || typeof data.pv === 'undefined') return;
    el.textContent = '累计访问 ' + fmt(data.pv) + ' · 独立访客 ' + fmt(data.uv);
    el.hidden = false;
  }

  try {
    fetch(RELAY_BASE + '/stats/hit', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      cache: 'no-store',
      credentials: 'omit',
      keepalive: true,
      body: ''
    }).then(function (resp) {
      if (!resp.ok) throw new Error('stats http ' + resp.status);
      return resp.json();
    }).then(function (json) {
      if (json && json.code === 0) show(json.data);
    }).catch(function () {});
  } catch (e) {}
})();