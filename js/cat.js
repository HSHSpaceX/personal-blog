/* 浮动看板猫：L2Dwidget + 2 种猫（黑/白）循环切换。
   猫在独立 iframe 里跑 widget 实例（单例引擎不可重 init）；底部锚定并水平跟随鼠标。
   鼠标移到猫上显示「🐾 换猫」按钮，点一下换下一只；触屏不跟随、按钮常显。 */
(function () {
  'use strict';
  var MODELS = [
    { name: '黑猫', model: 'hijiki/hijiki.model.json' },
    { name: '白猫', model: 'tororo/tororo.model.json' },
  ];
  var idx = 0, btn = null, wrap = null, hideTimer = null;
  var touch = 'ontouchstart' in window;
  var RUNNER = 'vendor/l2dwidget/runner.html?model=';
  var DEBUGQ = /catdebug=1/.test(location.search) ? '&debug=1' : '';
  function runnerUrl(model) { return RUNNER + encodeURIComponent(model) + DEBUGQ; }
  var W = 150;
  var targetX = null, curX = null;

  function showBtn(v) {
    clearTimeout(hideTimer);
    if (touch) return;
    if (v) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
    else hideTimer = setTimeout(function () { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }, 400);
  }
  function switchCat() {
    idx = (idx + 1) % MODELS.length;
    var frame = document.getElementById('catFrame');
    if (frame) frame.src = runnerUrl(MODELS[idx].model);
    btn.textContent = '🐾 ' + MODELS[idx].name;
  }
  function followLoop() {
    if (!touch && targetX != null) {
      var x = Math.min(Math.max(targetX - W / 2, 0), window.innerWidth - W);
      curX = curX == null ? x : curX + (x - curX) * 0.08;
      if (Math.abs(curX - x) < 0.5) curX = x;
      wrap.style.left = curX + 'px';
    }
    requestAnimationFrame(followLoop);
  }
  function mount() {
    wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;right:0;bottom:0;width:150px;height:300px;z-index:9998;';
    var frame = document.createElement('iframe');
    frame.id = 'catFrame';
    frame.src = runnerUrl(MODELS[idx].model);
    frame.style.cssText = 'width:100%;height:100%;border:none;background:transparent;';
    frame.setAttribute('title', '看板猫');
    frame.setAttribute('scrolling', 'no');
    wrap.appendChild(frame);

    btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = '🐾 ' + MODELS[idx].name;
    btn.setAttribute('aria-label', '换一只猫');
    btn.style.cssText = 'position:absolute;right:100%;margin-right:8px;top:50%;transform:translateY(-50%);padding:6px 12px;border:1px solid rgba(90,70,50,.25);border-radius:999px;background:rgba(255,253,248,.95);color:#5a4632;font-size:12px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.12);transition:opacity .25s;white-space:nowrap;';
    if (touch) { btn.style.opacity = '1'; btn.style.pointerEvents = 'auto'; }
    else { btn.style.opacity = '0'; btn.style.pointerEvents = 'none'; }
    btn.addEventListener('mouseenter', function () { showBtn(true); });
    btn.addEventListener('mouseleave', function () { showBtn(false); });
    btn.addEventListener('click', switchCat);
    wrap.appendChild(btn);
    document.body.appendChild(wrap);

    wrap.addEventListener('mouseenter', function () { showBtn(true); });
    wrap.addEventListener('mouseleave', function () { showBtn(false); });

    if (!touch) {
      document.addEventListener('mousemove', function (e) { targetX = e.clientX; });
      requestAnimationFrame(followLoop);
    }
  }
  /* 调试徽章（?catdebug=1）：显示 iframe 收到的坐标状态。 */
  if (DEBUGQ) {
    var badge = document.createElement('div');
    badge.style.cssText = 'position:fixed;top:8px;right:8px;z-index:10000;background:rgba(255,255,255,.92);border:1px solid #caa;font:11px/1.5 monospace;color:#333;padding:6px 8px;border-radius:8px;white-space:pre;pointer-events:none;';
    badge.textContent = 'cat debug: waiting…';
    document.body.appendChild(badge);
    window.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.type !== 'catStats') return;
      badge.textContent = 'real:' + d.d.real + ' syn:' + d.d.syn + ' mode:' + d.d.mode + '\nx:' + d.d.x + ' y:' + d.d.y;
    });
  }
  /* 父页鼠标坐标转发进 iframe（50ms 节流）→ 猫眼神/头部跟随鼠标。 */
  var lastSent = 0;
  document.addEventListener('mousemove', function (e) {
    var now = Date.now();
    if (now - lastSent < 50) return;
    lastSent = now;
    var f = document.getElementById('catFrame');
    if (!f || !f.contentWindow) return;
    var r = f.getBoundingClientRect();
    var cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    /* 方向投影：鼠标方向单位向量 × 4000px，恒落在画布外 → 引擎按方向映射，无死区。 */
    var dx = e.clientX - cx, dy = e.clientY - cy;
    var len = Math.sqrt(dx * dx + dy * dy);
    if (len < 1) { dx = 0; dy = -1; len = 1; }
    var S = 4000;
    var nx = cx + (dx / len) * S - r.left;
    var ny = cy + (dy / len) * S - r.top;
    try { f.contentWindow.postMessage({ type: 'catMouse', x: nx, y: ny }, '*'); } catch (err) {}
  }, { passive: true });
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });
})();