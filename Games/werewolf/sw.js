/* 狼人杀·面杀版 —— 极简 Service Worker
 * 仅用于满足「添加到主屏幕 / 安装为应用」的条件；
 * 不缓存任何资源（空 fetch 监听 = 默认走网络），避免旧版本被缓存卡住。
 */
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () { /* 不调用 respondWith，交给浏览器默认网络请求 */ });