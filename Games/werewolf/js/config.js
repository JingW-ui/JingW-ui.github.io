/* 狼人杀·面杀版 —— 前端配置
 * 中转服务：阿里云函数计算 FC（杭州）HTTP 触发器，数据存 Tablestore。
 * 若更换 FC 触发器地址，只改这里即可（Flutter 版也请读同一约定，见 docs/PROTOCOL.md）。
 */
window.WW_CONFIG = {
  API_BASE: 'https://werewolf-relay-xskskkyfad.cn-hangzhou.fcapp.run',
  SITE_BASE: 'https://jingw-ui.github.io/Games/werewolf/',
  POLL_MS: 1200,
  CARD_FRONT_MS: 3000,
};