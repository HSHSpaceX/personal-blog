/* 浮动看板猫：经典 L2Dwidget（xiazeyu live2d-widget.js，博客圈用得最多的 Live2D 组件）+ hijiki 模型。
   与 blog.dairoot.cn 同款实现；页面空闲后懒加载，右侧 150×300 展示。 */
(function () {
  'use strict';
  function mount() {
    var s = document.createElement('script');
    s.src = 'vendor/l2dwidget/lib/L2Dwidget.min.js';
    s.onload = function () {
      if (!window.L2Dwidget || !window.L2Dwidget.init) return;
      try {
        window.L2Dwidget.init({
          pluginRootPath: 'vendor/l2dwidget/',
          pluginJsPath: 'lib/',
          pluginModelPath: 'model/',
          model: { jsonPath: 'vendor/l2dwidget/model/hijiki/hijiki.model.json' },
          display: { position: 'right', width: 150, height: 300 },
          mobile: { show: true },
          log: false,
        });
      } catch (e) { /* 加载失败静默 */ }
    };
    s.onerror = function () {};
    document.head.appendChild(s);
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();