/* 浮动小猫：BongoCat（Apache-2.0）Live2D 模型 + l2d-widget 引擎，空闲后懒加载。
   若模型加载失败：捕获控制台错误、12 秒后收走残破的小猫并弹错误气泡，便于定位。 */
(function () {
  'use strict';
  var errors = [];
  var origError = console.error;
  console.error = function () {
    try { errors.push(Array.prototype.map.call(arguments, String).join(' ')); } catch (e) {}
    return origError.apply(console, arguments);
  };

  function mount() {
    var s = document.createElement('script');
    s.src = 'vendor/l2d-widget/index.min.js';
    s.onload = function () {
      try {
        var W = window.L2D_WIDGET;
        if (!W || typeof W.createWidget !== 'function') return;
        var widget = W.createWidget({
          model: { path: 'vendor/bongo-model/cat.model3.json' },
          position: 'bottom-left',
          size: 220,
        });
        var loaded = false;
        try {
          if (widget && widget.l2d && widget.l2d.on) widget.l2d.on('loaded', function () { loaded = true; });
        } catch (e) {}
        var ticks = 0;
        var check = setInterval(function () {
          ticks++;
          if (loaded) { clearInterval(check); return; }
          if (ticks > 12) {
            clearInterval(check);
            console.error = origError;
            try { if (widget && widget.destroy) widget.destroy(); } catch (e) {}
            var b = document.createElement('div');
            b.textContent = '小猫加载失败：' + (errors[0] ? errors[0].slice(0, 160) : '（无错误日志）');
            b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483647;max-width:70vw;background:rgba(255,253,248,.97);border:1px solid rgba(180,80,60,.5);color:#7a2e1f;border-radius:12px;padding:8px 12px;font-size:12px;box-shadow:0 6px 18px rgba(0,0,0,.15);';
            document.body.appendChild(b);
            setTimeout(function () { b.remove(); }, 30000);
          }
        }, 1000);
      } catch (e) {}
    };
    s.onerror = function () {};
    document.head.appendChild(s);
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();