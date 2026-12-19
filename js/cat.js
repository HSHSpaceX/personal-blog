/* 浮动看板猫：L2Dwidget + 2 种猫（黑/白）循环切换。
   猫在独立 iframe 里跑 widget 实例（单例引擎不可重 init）；底部锚定并水平跟随鼠标。
   鼠标移到猫上显示「🐾 换猫」按钮，点一下换下一只；触屏不跟随、按钮常显。 */
(function () {
  'use strict';
  var MODELS = [
    { name: '黑猫', model: 'hijiki/hijiki.model.json', eyes: [[42, 30], [58, 30]], lidColor: '#d8cfc4' },
    { name: '白猫', model: 'tororo/tororo.model.json', eyes: [[42, 30], [58, 30]], lidColor: '#8a7a6d' },
  ];
  var idx = 0, btn = null, wrap = null, hideTimer = null, bubble = null, sayTimer = null;
  /* 换猫选择持久化：跨页面保持上次选的猫。 */
  try {
    var storedIdx = parseInt(localStorage.getItem('catIdx'), 10);
    if (storedIdx >= 0 && storedIdx < MODELS.length) idx = storedIdx;
  } catch (e) {}
  var NAME = 'starcat';
  var touch = 'ontouchstart' in window;
  var RUNNER = 'vendor/l2dwidget/runner.html?v=202612193500&model=';
  var DEBUGQ = /catdebug=1/.test(location.search) ? '&debug=1' : '';
  function runnerUrl(model) { return RUNNER + encodeURIComponent(model) + DEBUGQ + '&t=' + Date.now(); }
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
    lastActivity = Date.now();
    if (sleeping) { removeLids(); addLids(); }
    try { localStorage.setItem('catIdx', String(idx)); } catch (e) {}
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
  /* —— 互动：气泡 / 爱心 / 闲聊（父页渲染，避免 iframe 裁剪）—— */
  var MEOWS = ['喵~', '咪?', NAME + ' 在此!', '蹭蹭', '喵呜——'];
  var IDLE = ['…zzZ', '摸摸我?', NAME + ' 陪你写代码', '鼠标Moving~', '喵?', '今天也要加油喵'];
  function say(text, ms) {
    if (!bubble) return;
    bubble.textContent = text;
    bubble.style.opacity = '1';
    clearTimeout(sayTimer);
    sayTimer = setTimeout(function () { bubble.style.opacity = '0'; }, ms || 2200);
  }
  /* —— 动作舞台效果：睡觉（变暗+zzZ）、打滚（360° 翻滚）—— */
  var fxStyle = document.createElement('style');
  fxStyle.textContent =
    '.cat-lid{position:absolute;z-index:3;width:16px;height:8px;border-bottom:3px solid #8a7a6d;border-radius:0 0 12px 12px;transform:translate(-50%,-50%);pointer-events:none;}' +
    '#catWrap.cat-sleep iframe{animation:catBob 3.2s ease-in-out infinite;}' +
    '@keyframes catBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}' +
    '#catWrap.cat-rolling{animation:catRoll .9s ease-in-out;}' +
    '@keyframes catRoll{0%{transform:rotate(0deg)}100%{transform:rotate(360deg)}}';
  document.head.appendChild(fxStyle);

  var lastActivity = Date.now();
  var sleeping = false, sleepZzz = null;
  function wake() {
    if (!sleeping) return;
    sleeping = false;
    var w = document.getElementById('catWrap');
    if (w) w.classList.remove('cat-sleep');
    removeLids();
    clearInterval(sleepZzz); sleepZzz = null;
    say('…?!', 1500);
  }
  function addLids() {
    var w = document.getElementById('catWrap');
    if (!w) return;
    var m = MODELS[idx] || {};
    (m.eyes || []).forEach(function (pt) {
      var lid = document.createElement('div');
      lid.className = 'cat-lid';
      lid.style.left = pt[0] + '%';
      lid.style.top = pt[1] + '%';
      lid.style.borderBottomColor = m.lidColor || '#8a7a6d';
      w.appendChild(lid);
    });
  }
  function removeLids() {
    var w = document.getElementById('catWrap');
    if (!w) return;
    w.querySelectorAll('.cat-lid').forEach(function (el) { el.remove(); });
  }
  function enterSleep() {
    if (sleeping) return;
    sleeping = true;
    var w = document.getElementById('catWrap');
    if (w) w.classList.add('cat-sleep');
    addLids();
    say('…zzZ', 2600);
    sleepZzz = setInterval(function () { if (sleeping) say('…zzZ', 2600); }, 4000);
  }
  setInterval(function () {
    if (!sleeping && Date.now() - lastActivity > 45000) enterSleep();
  }, 5000);
  function roll() {
    var w = document.getElementById('catWrap');
    if (!w || w.classList.contains('cat-rolling')) return;
    w.classList.add('cat-rolling');
    setTimeout(function () { w.classList.remove('cat-rolling'); }, 950);
  }

  function catInteract(kind) {
    lastActivity = Date.now();
    if (kind === 'dbl') { say('小鱼干! 🐟 打滚谢恩!', 2600); hearts(3); roll(); }
    else { wake(); say(MEOWS[Math.floor(Math.random() * MEOWS.length)]); hearts(1); }
  }
  function hearts(n) {
    var w = document.getElementById('catWrap');
    if (!w) return;
    var r = w.getBoundingClientRect();
    for (var i = 0; i < (n || 1); i++) {
      (function () {
        var h = document.createElement('span');
        h.textContent = '💗';
        h.style.cssText = 'position:fixed;left:' + (r.left + 20 + Math.random() * Math.max(40, r.width - 40)) + 'px;top:' + (r.top + 30) + 'px;z-index:9999;font-size:14px;pointer-events:none;transition:transform 1.2s ease-out,opacity 1.2s;';
        document.body.appendChild(h);
        requestAnimationFrame(function () { h.style.transform = 'translateY(-70px)'; h.style.opacity = '0'; });
        setTimeout(function () { h.remove(); }, 1300);
      })();
    }
  }
  function bindInteractions() {
    bubble = document.createElement('div');
    bubble.style.cssText = 'position:fixed;right:160px;bottom:250px;z-index:9999;max-width:60vw;padding:6px 12px;border:1px solid rgba(90,70,50,.25);border-radius:12px;background:rgba(255,253,248,.95);color:#5a4632;font-size:12px;opacity:0;transition:opacity .3s;pointer-events:none;white-space:nowrap;';
    document.body.appendChild(bubble);
    window.addEventListener('message', function (ev) {
      var d = ev.data || {};
      if (d.type !== 'catPing') return;
      catInteract(d.kind);
    });
    /* iframe 指针事件已穿透：猫区域点击/双击由父页按坐标判定。 */
    var lastTap = 0, tapTimer = null;
    function inCatRect(e) {
      if (!wrap) return false;
      var r = wrap.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    }
    document.addEventListener('click', function (e) {
      if (btn && (e.target === btn || btn.contains(e.target))) return;
      if (!inCatRect(e)) return;
      var now = Date.now();
      if (now - lastTap < 350) {
        if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
        lastTap = 0;
        catInteract('dbl');
      } else {
        lastTap = now;
        tapTimer = setTimeout(function () { tapTimer = null; catInteract('click'); }, 300);
      }
    });
    setInterval(function () { if (Math.random() < 0.6) say(IDLE[Math.floor(Math.random() * IDLE.length)], 2600); }, 20000);
    setTimeout(function () { say('我是 ' + NAME + '，点我有惊喜~', 3000); }, 4000);
  }
  function mount() {
    wrap = document.createElement('div');
    wrap.id = 'catWrap';
    wrap.style.cssText = 'position:fixed;right:0;bottom:0;width:150px;height:300px;z-index:9998;pointer-events:none;';
    var frame = document.createElement('iframe');
    frame.id = 'catFrame';
    frame.src = runnerUrl(MODELS[idx].model);
    frame.style.cssText = 'width:100%;height:100%;border:none;background:transparent;pointer-events:none;';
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

    bindInteractions();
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
    lastActivity = Date.now();
    if (sleeping) wake();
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