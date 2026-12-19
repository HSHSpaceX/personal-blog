/* 浮动布偶猫（真实照片，源自 ragdoll-cat-game 项目，作者同意复用）。
   状态：main 待机 / play 被摸 / sleep 打盹 / sakura 彩蛋；会追光标走动。
   页面空闲后挂载，照片已压缩至 assets/cat/（约 100KB 总量）。 */
(function () {
  'use strict';
  if (window.requestIdleCallback) window.requestIdleCallback(mount, { timeout: 6000 });
  else window.addEventListener('load', function () { setTimeout(mount, 2000); });

  var BASE = 'assets/cat/';
  var LINES = ['喵~', '摸我一下', '有小鱼干吗？', '布偶猫路过', '这页挺好看'];

  var CSS = [
    '.cat-widget{position:fixed;right:24px;bottom:18px;z-index:2147483645;cursor:pointer;transition:left .6s ease,right .6s ease;}',
    '.cat-photo{display:block;width:120px;height:120px;object-fit:cover;border-radius:26px;border:3px solid rgba(255,255,255,.75);box-shadow:0 10px 28px rgba(40,26,18,.22);background:#f3ead9;}',
    '.cat-widget.cat-bounce{animation:catBounce .45s ease;}',
    '@keyframes catBounce{0%{transform:scale(1)}35%{transform:scale(1.08) rotate(2deg)}70%{transform:scale(.97)}100%{transform:scale(1)}}',
    '.cat-bubble{position:absolute;right:0;bottom:128px;background:rgba(255,253,248,.96);border:1px solid rgba(120,90,70,.35);color:#4a382c;border-radius:14px;padding:6px 12px;font-size:13px;white-space:nowrap;box-shadow:0 4px 14px rgba(40,26,18,.15);opacity:0;transition:opacity .25s;pointer-events:none;}',
    '.cat-bubble.cat-show{opacity:1;}',
    '@media (max-width:640px){.cat-photo{width:92px;height:92px;border-radius:20px;}.cat-bubble{bottom:100px;}}',
    '@media (prefers-reduced-motion:reduce){.cat-widget{transition:none;}.cat-widget.cat-bounce{animation:none;}}'
  ].join('');

  function mount() {
    var style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    var wrap = document.createElement('div');
    wrap.className = 'cat-widget';
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', '布偶猫');
    wrap.innerHTML = '<img class="cat-photo" src="' + BASE + 'main.jpg" alt="布偶猫">' +
      '<div class="cat-bubble"></div>';
    document.body.appendChild(wrap);
    ['main', 'play', 'sleep', 'sakura'].forEach(function (s) {
      var img = new Image(); img.src = BASE + s + '.jpg';
    });

    var photo = wrap.querySelector('.cat-photo');
    var bubble = wrap.querySelector('.cat-bubble');
    var state = 'main', lastPointer = Date.now(), lastBubble = 0;
    var walkTimer = null;

    function setPhoto(next) {
      if (state === next) return;
      state = next;
      photo.src = BASE + next + '.jpg';
      wrap.classList.remove('cat-bounce');
      void wrap.offsetWidth;
      wrap.classList.add('cat-bounce');
    }
    function say(text) {
      bubble.textContent = text;
      bubble.classList.add('cat-show');
      clearTimeout(say._t);
      say._t = setTimeout(function () { bubble.classList.remove('cat-show'); }, 2600);
    }
    function stopWalk() {
      if (walkTimer) { clearInterval(walkTimer); walkTimer = null; }
    }
    function walkTo(clientX) {
      // 用 left 定位接管（从默认 right 布局切换到绝对 left）
      if (!wrap.style.left) {
        var rect = wrap.getBoundingClientRect();
        wrap.style.left = rect.left + 'px';
        wrap.style.right = 'auto';
      }
      var target = Math.max(8, Math.min(window.innerWidth - 140, clientX - 60));
      stopWalk();
      walkTimer = setInterval(function () {
        var cur = parseFloat(wrap.style.left);
        var diff = target - cur;
        if (Math.abs(diff) < 4) { stopWalk(); return; }
        wrap.style.left = cur + (diff > 0 ? 6 : -6) + 'px';
      }, 30);
    }
    function wake() {
      lastPointer = Date.now();
      if (state === 'sleep') {
        setPhoto(Math.random() < 0.2 ? 'sakura' : 'main');
        if (state === 'sakura') setTimeout(function () { if (state === 'sakura') setPhoto('main'); }, 3000);
      }
    }

    window.addEventListener('pointermove', function (e) {
      wake();
      if (e.pointerType === 'touch') return;
      var px = e.clientX;
      var cur = wrap.style.left ? parseFloat(wrap.style.left) : wrap.getBoundingClientRect().left;
      if (Math.abs(px - cur - 60) > 120 && !walkTimer) walkTo(px);
    }, { passive: true });

    window.addEventListener('pointerdown', function (e) {
      wake();
      if (e.target === photo || (e.target.closest && e.target.closest('.cat-widget'))) {
        setPhoto('play');
        say(LINES[Math.floor(Math.random() * LINES.length)]);
        setTimeout(function () { if (state === 'play') setPhoto('main'); }, 2200);
        return;
      }
      walkTo(e.clientX);
    }, { passive: true });

    setInterval(function () {
      if (state !== 'sleep' && Date.now() - lastPointer > 20000) {
        setPhoto('sleep');
        say('Zzz…');
        stopWalk();
      }
      if (state !== 'sleep' && Date.now() - lastBubble > 30000 && Math.random() < 0.3) {
        say(LINES[Math.floor(Math.random() * LINES.length)]);
        lastBubble = Date.now();
      }
    }, 1000);
  }
})();