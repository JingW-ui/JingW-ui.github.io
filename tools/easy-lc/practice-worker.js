/* LeetCode 练习区 Web Worker：按需加载 Pyodide（Python 3 / WebAssembly），在本地执行判题脚本。
 * 代码不会上传到任何服务器；页面可以通过 terminate() 终止超时的运行。 */
/* global importScripts, loadPyodide */
'use strict';

var PYODIDE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.7/full/';
var pyodidePromise = null;

self.onmessage = function (e) {
  var msg = e.data || {};
  var id = msg.id;
  var script = msg.script;
  Promise.resolve().then(function () {
    if (!pyodidePromise) {
      self.postMessage({ id: id, status: 'loading' });
      importScripts(PYODIDE_URL + 'pyodide.js');
      pyodidePromise = loadPyodide({ indexURL: PYODIDE_URL });
    }
    return pyodidePromise.then(function (pyodide) {
      self.postMessage({ id: id, status: 'running' });
      return pyodide.runPythonAsync(script);
    });
  }).then(function (out) {
    self.postMessage({ id: id, ok: true, output: String(out == null ? '' : out) });
  }).catch(function (err) {
    pyodidePromise = null;
    self.postMessage({ id: id, ok: false, error: String((err && err.message) || err) });
  });
};