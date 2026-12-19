/* 浮动小猫：页面空闲后按需懒加载 oneko（MIT，vendor/oneko）。
   经典白猫会追光标、 idle 打盹、冒猫语气泡、可以摸。加载失败静默放弃。 */
(function () {
  'use strict';
  function mount() {
    import('../vendor/oneko/vanilla.js').then(function (m) {
      m.createOneko({
        skin: 'classic',
        bubbleText: ['喵~', '这页挺好看', '有小鱼干吗？', '我抓到光标了！'],
      });
    }).catch(function () {});
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();