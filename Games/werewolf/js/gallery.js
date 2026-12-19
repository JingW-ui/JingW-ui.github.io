/* 狼人杀·面杀版 —— 全部卡牌查看（图鉴弹窗）
 * 用法：
 *   1) 任意带 data-open-gallery 属性的元素点击即可打开（如 <button data-open-gallery>全部卡牌</button>）；
 *   2) 或直接调用 window.WWGallery.open() / .close()。
 * 弹窗：九宫格式展示全部 7 张角色卡 + 卡背；点击任意卡片放大查看，再点一下返回。
 */
(function () {
  'use strict';

  var CARDS = [
    { key: 'werewolf', name: '狼人', src: 'assets/cards/werewolf.webp' },
    { key: 'white_wolf_king', name: '白狼王', src: 'assets/cards/white_wolf_king.webp' },
    { key: 'seer', name: '预言家', src: 'assets/cards/seer.webp' },
    { key: 'witch', name: '女巫', src: 'assets/cards/witch.webp' },
    { key: 'hunter', name: '猎人', src: 'assets/cards/hunter.webp' },
    { key: 'guard', name: '守卫', src: 'assets/cards/guard.webp' },
    { key: 'villager', name: '平民', src: 'assets/cards/villager.webp' },
    { key: 'back', name: '卡背', src: 'assets/cards/back.webp' },
  ];

  var root = null, grid = null, view = null, viewImg = null, viewName = null;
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
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);
    grid = root.querySelector('#galleryGrid');
    view = root.querySelector('#galleryView');
    viewImg = root.querySelector('#galleryViewImg');
    viewName = root.querySelector('#galleryViewName');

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