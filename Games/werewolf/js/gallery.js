/* 狼人杀·面杀版 —— 全部卡牌查看（图鉴弹窗）
 * 用法：
 *   1) 任意带 data-open-gallery 属性的元素点击即可打开（如 <button data-open-gallery>全部卡牌</button>）；
 *   2) 或直接调用 window.WWGallery.open() / .close()。
 * 弹窗：九宫格式展示全部 9 张角色卡 + 卡背；点击任意卡片放大查看，再点一下返回。
 */
(function () {
  'use strict';

  var CARDS = [
    { key: 'werewolf', name: '狼人', src: 'assets/cards/werewolf.webp', desc: '每晚与同伴一起睁眼，商议并刀掉一名玩家；白天伪装成好人，混淆视听。' },
    { key: 'white_wolf_king', name: '白狼王', src: 'assets/cards/white_wolf_king.webp', desc: '狼人阵营。白天可自爆并带走一名玩家；夜晚与狼人一起睁眼行动。' },
    { key: 'seer', name: '预言家', src: 'assets/cards/seer.webp', desc: '每晚查验一名玩家，得知其是好人还是狼人，是好人阵营的眼睛。' },
    { key: 'witch', name: '女巫', src: 'assets/cards/witch.webp', desc: '拥有解药和毒药各一瓶，每晚最多使用一瓶：可救回被刀者，或毒杀一名玩家。' },
    { key: 'hunter', name: '猎人', src: 'assets/cards/hunter.webp', desc: '出局时可开枪带走一名玩家，被女巫毒死时无法开枪。' },
    { key: 'guard', name: '守卫', src: 'assets/cards/guard.webp', desc: '每晚守护一名玩家使其免受狼人袭击，不能连续两晚守护同一人。' },
    { key: 'knight', name: '骑士', src: 'assets/cards/knight.webp', desc: '好人阵营。白天投票前可翻牌决斗一名玩家：对方是狼人则对方出局，否则骑士出局。' },
    { key: 'wolf_child', name: '狼孩子', src: 'assets/cards/wolf_child.webp', desc: '开局属于好人阵营，首夜选择一名榜样；榜样出局后，下一夜变成狼人并加入狼队。' },
    { key: 'villager', name: '平民', src: 'assets/cards/villager.webp', desc: '没有特殊技能，凭发言与推理找出狼人，用投票把狼人放逐出局。' },
    { key: 'back', name: '卡背', src: 'assets/cards/back.webp', desc: '身份牌盖住时的背面，轻触卡牌可随时翻开查看自己的身份。' },
  ];

  var root = null, grid = null, view = null, viewImg = null, viewName = null, viewDesc = null;
  var viewing = false;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ensure() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'galleryModal';
    root.className = 'modal hidden';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', '全部卡牌');
    root.innerHTML =
      '<div class="modal-card gallery-card">' +
        '<div class="modal-head">' +
          '<h2>全部卡牌</h2>' +
          '<button type="button" class="icon-btn" id="galleryClose" aria-label="关闭">✕</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<div class="gallery-grid" id="galleryGrid">' +
            CARDS.map(function (c) {
              return '<button type="button" class="gallery-item" data-card="' + esc(c.key) + '">' +
                '<img src="' + esc(c.src) + '" alt="' + esc(c.name) + '" draggable="false">' +
                '<span>' + esc(c.name) + '</span></button>';
            }).join('') +
          '</div>' +
          '<div class="gallery-view hidden" id="galleryView">' +
            '<img id="galleryViewImg" alt="" draggable="false">' +
            '<div class="gallery-view-name" id="galleryViewName"></div>' +
            '<div class="gallery-view-desc" id="galleryViewDesc"></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);
    grid = root.querySelector('#galleryGrid');
    view = root.querySelector('#galleryView');
    viewImg = root.querySelector('#galleryViewImg');
    viewName = root.querySelector('#galleryViewName');
    viewDesc = root.querySelector('#galleryViewDesc');

    root.addEventListener('click', function (ev) {
      if (ev.target === root) { close(); return; }
      if (ev.target.closest('#galleryClose')) { close(); return; }
      var item = ev.target.closest('.gallery-item');
      if (item) { showCard(item.getAttribute('data-card')); return; }
      if (viewing && ev.target.closest('#galleryView')) { backToGrid(); }
    });
  }

  function showCard(key) {
    var c = CARDS.filter(function (x) { return x.key === key; })[0];
    if (!c) return;
    viewing = true;
    viewImg.src = c.src;
    viewImg.alt = c.name;
    viewName.textContent = c.name;
    viewDesc.textContent = c.desc || '';
    grid.classList.add('hidden');
    view.classList.remove('hidden');
  }

  function backToGrid() {
    viewing = false;
    view.classList.add('hidden');
    grid.classList.remove('hidden');
  }

  function open() {
    ensure();
    backToGrid();
    root.classList.remove('hidden');
  }

  function close() {
    if (!root) return;
    root.classList.add('hidden');
    backToGrid();
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target.closest && ev.target.closest('[data-open-gallery]');
    if (t) { ev.preventDefault(); open(); }
  });

  document.addEventListener('keydown', function (ev) {
    if (!root || root.classList.contains('hidden')) return;
    if (ev.key === 'Escape') { if (viewing) backToGrid(); else close(); }
  });

  window.WWGallery = { open: open, close: close };
})();