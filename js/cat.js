/* 浮动看板猫：L2Dwidget（xiazeyu live2d-widget.js）+ 5 种猫模型循环切换。
   鼠标移到猫身上显示「🐾 换猫」按钮，点一下换下一只；触屏设备按钮常显。 */
(function () {
  'use strict';
  var MODELS = [
    { name: '黑猫', json: 'vendor/l2dwidget/model/hijiki/hijiki.model.json' },
    { name: '白猫', json: 'vendor/l2dwidget/model/tororo/tororo.model.json' },
    { name: '橘猫', json: 'vendor/l2dwidget/model/cat-orange/model.json' },
    { name: '灰猫', json: 'vendor/l2dwidget/model/cat-gray/model.json' },
    { name: '巧克力猫', json: 'vendor/l2dwidget/model/cat-choco/model.json' },
  ];
  var idx = 0, btn = null, hideTimer = null;
  var touch = 'ontouchstart' in window;

  function canvasEl() { return document.getElementById('live2dcanvas'); }
  function placeButton() {
    var c = canvasEl();
    if (!btn || !c) return;
    var r = c.getBoundingClientRect();
    btn.style.left = Math.max(4, r.left - 52) + 'px';
    btn.style.top = (r.top + r.height / 2 - 16) + 'px';
  }
  function showBtn(v) {
    clearTimeout(hideTimer);
    if (touch) return;
    if (v) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
    else hideTimer = setTimeout(function () { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }, 400);
  }
  function bindCanvas() {
    var c = canvasEl();
    if (!c || c.dataset.catBound) { placeButton(); return; }
    c.dataset.catBound = '1';
    c.addEventListener('mouseenter', function () { showBtn(true); });
    c.addEventListener('mouseleave', function () { showBtn(false); });
    placeButton();
  }
  function switchCat() {
    idx = (idx + 1) % MODELS.length;
    ['live2d-widget', 'live2dcanvas'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    btn.textContent = '🐾 ' + MODELS[idx].name;
    initModel();
  }
  function initModel() {
    if (!window.L2Dwidget) return;
    try {
      window.L2Dwidget.init({
        pluginRootPath: 'vendor/l2dwidget/',
        pluginJsPath: 'lib/',
        pluginModelPath: 'model/',
        model: { jsonPath: MODELS[idx].json },
        display: { position: 'right', width: 150, height: 300 },
        mobile: { show: true },
        log: false,
      });
    } catch (e) {}
    setTimeout(bindCanvas, 600);
    setTimeout(placeButton, 1500);
  }
  function mount() {
    var s = document.createElement('script');
    s.src = 'vendor/l2dwidget/lib/L2Dwidget.min.js';
    s.onload = function () {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '🐾 ' + MODELS[idx].name;
      btn.setAttribute('aria-label', '换一只猫');
      btn.style.cssText = 'position:fixed;z-index:9999;padding:6px 12px;border:1px solid rgba(90,70,50,.25);border-radius:999px;background:rgba(255,253,248,.95);color:#5a4632;font-size:12px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.12);transition:opacity .25s;';
      if (touch) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
      else { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }
      btn.addEventListener('mouseenter', function () { showBtn(true); });
      btn.addEventListener('mouseleave', function () { showBtn(false); });
      btn.addEventListener('click', switchCat);
      document.body.appendChild(btn);
      window.addEventListener('resize', placeButton);
      initModel();
    };
    document.head.appendChild(s);
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();