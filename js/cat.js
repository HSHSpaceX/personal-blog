/* 浮动看板猫：L2Dwidget + 3 种猫（黑/白/三花）循环切换。
   每只猫在独立 iframe 里跑一个 widget 实例（单例引擎不可重 init，iframe 隔离最稳）。
   鼠标移到猫上显示「🐾 换猫」按钮，点一下换下一只；触屏设备按钮常显。 */
(function () {
  'use strict';
  var MODELS = [
    { name: '黑猫', model: 'hijiki/hijiki.model.json' },
    { name: '白猫', model: 'tororo/tororo.model.json' },
    { name: '三花', model: 'cat-calico/model.json' },
  ];
  var idx = 0, btn = null, hideTimer = null;
  var touch = 'ontouchstart' in window;
  var RUNNER = 'vendor/l2dwidget/runner.html?model=';

  function showBtn(v) {
    clearTimeout(hideTimer);
    if (touch) return;
    if (v) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
    else hideTimer = setTimeout(function () { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }, 400);
  }
  function switchCat() {
    idx = (idx + 1) % MODELS.length;
    var frame = document.getElementById('catFrame');
    if (frame) frame.src = RUNNER + encodeURIComponent(MODELS[idx].model);
    btn.textContent = '🐾 ' + MODELS[idx].name;
  }
  function mount() {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;right:0;top:50%;transform:translateY(-50%);width:150px;height:300px;z-index:9998;';
    var frame = document.createElement('iframe');
    frame.id = 'catFrame';
    frame.src = RUNNER + encodeURIComponent(MODELS[idx].model);
    frame.style.cssText = 'width:100%;height:100%;border:none;background:transparent;pointer-events:auto;';
    frame.setAttribute('title', '看板猫');
    frame.setAttribute('scrolling', 'no');
    wrap.appendChild(frame);
    document.body.appendChild(wrap);

    btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '🐾 ' + MODELS[idx].name;
    btn.setAttribute('aria-label', '换一只猫');
    btn.style.cssText = 'position:fixed;right:158px;top:50%;transform:translateY(-50%);z-index:9999;padding:6px 12px;border:1px solid rgba(90,70,50,.25);border-radius:999px;background:rgba(255,253,248,.95);color:#5a4632;font-size:12px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.12);transition:opacity .25s;';
    if (touch) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
    else { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }
    btn.addEventListener('mouseenter', function () { showBtn(true); });
    btn.addEventListener('mouseleave', function () { showBtn(false); });
    btn.addEventListener('click', switchCat);
    document.body.appendChild(btn);

    wrap.addEventListener('mouseenter', function () { showBtn(true); });
    wrap.addEventListener('mouseleave', function () { showBtn(false); });
  }
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();