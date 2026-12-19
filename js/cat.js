/* 浮动小猫：0xdhrv/oneko（MIT，vendor/oneko）页面空闲后按需懒加载。
   经典像素白猫：追光标、idle 打盹、冒猫语气泡、可以摸、双击给小鱼干。 */
(function () {
  'use strict';
  function mount() {
    import('../vendor/oneko/vanilla.js').then(function (m) {
      m.createOneko({
        skin: 'classic',
        bubbleText: ['喵~', '这页挺好看', '有小鱼干吗？', '我抓到光标了！', '摸我一下？'],
      });
    }).catch(function () {});
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();