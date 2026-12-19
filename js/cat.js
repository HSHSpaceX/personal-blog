/* 浮动小猫：BongoCat（Apache-2.0）Live2D 模型 + l2d-widget（2D 动画引擎，自带 Cubism 运行时）。
   页面空闲后懒加载引擎并挂载模型；默认左下角，点猫会做动作。WebGL 不可用时静默跳过。 */
(function () {
  'use strict';
  function mount() {
    var s = document.createElement('script');
    s.src = 'vendor/l2d-widget/index.min.js';
    s.onload = function () {
      try {
        var W = window.L2D_WIDGET;
        if (!W || typeof W.createWidget !== 'function') return;
        W.createWidget({
          model: { path: 'vendor/bongo-model/cat.model3.json' },
          position: 'bottom-left',
          size: 220,
        });
      } catch (e) { /* WebGL 不可用则跳过 */ }
    };
    s.onerror = function () {};
    document.head.appendChild(s);
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();