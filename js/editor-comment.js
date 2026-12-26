/* 评论输入框的 Vditor 封装：把 <textarea> 换成 Vditor，
 * 但始终把 Markdown 同步回原 textarea，所以提交/校验逻辑完全不用改。 */
(function (root) {
  'use strict';

  var IMAGE_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5z"/></svg>';

  function currentTheme() {
    return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'classic';
  }

  function enhance(textarea, options) {
    if (!textarea || textarea.dataset.vditorComment) return null;
    if (root.__editorEngine === 'legacy') return null;
    if (!root.EditorEngine || !root.EditorEngine.use || !root.EditorEngine.use()) return null;

    var opts = options || {};
    /* 评论草稿：离开页面后回来文字还在。
     * draftKey 由调用方给出（如文章 slug / 动态 id），没有则用页面+用户+控件名兜底。 */
    var draftKey = opts.draftKey;
    if (draftKey !== false && !draftKey && root.DraftStore) {
      var who = (root.BlogAuth && root.BlogAuth.user && root.BlogAuth.user() && root.BlogAuth.user().id) || 'anon';
      var pageKey = (location.pathname || '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
      var fieldKey = textarea.id || textarea.name || 'comment';
      draftKey = root.DraftStore.scope('comment', pageKey, fieldKey, who);
    }
    if (draftKey) textarea.dataset.draftKey = draftKey;

    var mount = document.createElement('div');
    mount.className = 'vditor-mount vditor-comment';
    mount.hidden = true;
    textarea.parentNode.insertBefore(mount, textarea.nextSibling);
    textarea.dataset.vditorComment = '1';

    var vditor = null;
    var ready = false;
    var descriptor = Object.getOwnPropertyDescriptor(root.HTMLTextAreaElement.prototype, 'value');

    function sync() {
      if (!ready) return;
      var text = vditor.getValue();
      if (descriptor.get.call(textarea) === text) return;
      descriptor.set.call(textarea, text);
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
    // Vditor batches its input callback. Capture native edits before fast navigation or submit.
    mount.addEventListener('input', sync, true);

    function insertImage(image) {
      if (!vditor || !image || !image.url) return;
      var alt = String(image.name || '图片').replace(/[\[\]()\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || '图片';
      var markdown = '![' + alt + '](' + image.url + ')';
      try {
        if (typeof vditor.insertValue === 'function') vditor.insertValue('\n' + markdown + '\n');
        else vditor.setValue(String(vditor.getValue() || '').replace(/\s*$/, '') + '\n\n' + markdown + '\n', true);
      } catch (error) {
        try { vditor.setValue(String(vditor.getValue() || '') + '\n\n' + markdown + '\n', true); } catch (ignore) { /* 忽略 */ }
      }
      try { vditor.focus(); } catch (error) { /* 忽略 */ }
      sync();
    }

    function openPicker() {
      /* 游客不能上传图片：只有登录用户才会打开资源中心。 */
      if (opts.allowImages === false && !(root.BlogAuth && root.BlogAuth.user && root.BlogAuth.user())) {
        if (root.alert) root.alert('游客评论不能上传图片，登录后即可在评论中插入图片。');
        return;
      }
      if (!root.CommentAssetPicker) {
        if (root.alert) root.alert('图片选择器未加载，请刷新页面后重试。');
        return;
      }
      try {
        root.CommentAssetPicker.open({ onSelect: insertImage });
      } catch (error) {
        if (root.alert) root.alert('无法打开资源中心：' + (error.message || error));
      }
    }

    /* 外部脚本常直接给 textarea 赋值（例如清空草稿），这里转发给编辑器。 */
    Object.defineProperty(textarea, 'value', {
      configurable: true,
      get: function () { return descriptor.get.call(this); },
      set: function (next) {
        descriptor.set.call(this, next);
        var text = descriptor.get.call(this);
        if (ready && text !== vditor.getValue()) vditor.setValue(text, true);
      }
    });

    function CommentEditor_Fallback() {
      ready = false;
      textarea.hidden = false;
      mount.remove();
      delete textarea.dataset.vditorComment;
      delete textarea.value;
    }

    if (draftKey && root.DraftStore) {
      var saved = root.DraftStore.load(draftKey);
      if (saved && saved.payload && saved.payload.text && !textarea.value.trim()) textarea.value = saved.payload.text;
      function saveDraft() {
        if (!textarea.isConnected) return;
        if (textarea.value.trim()) root.DraftStore.save(draftKey, { text: textarea.value });
        else root.DraftStore.clear(draftKey);
      }
      textarea.addEventListener('input', root.DraftStore.debounce(saveDraft, 500));
      root.addEventListener('pagehide', saveDraft);
    }

    root.EditorEngine.load().then(function (Vditor) {
      vditor = new Vditor(mount, {
        height: opts.height || 240,
        mode: 'ir',
        value: textarea.value || '',
        lang: 'zh_CN',
        icon: 'ant',
        theme: currentTheme(),
        cdn: root.EditorEngine.CDN,
        cache: { enable: false },
        placeholder: opts.placeholder || '写下你的想法…',
        toolbarConfig: { pin: false },
        toolbar: (function () {
          var items = [
            'bold', 'italic', 'strike', '|',
            'inline-code', 'code', 'link', '|',
            'list', 'quote', '|'
          ];
          /* 游客评论（allowImages:false）不显示「插入图片」按钮。 */
          if (opts.allowImages !== false || (root.BlogAuth && root.BlogAuth.user && root.BlogAuth.user())) {
            items.push({ name: 'comment-image', tip: '插入图片', tipPosition: 's', icon: IMAGE_ICON, click: function () { openPicker(); } }, '|');
          }
          items.push('undo', 'redo');
          return items;
        })(),
        input: sync,
        after: function () {
          Promise.resolve().then(function () {
            if (!mount.isConnected) return;
            // Users can type and the page can restore a draft while Vditor loads.
            if (textarea.value !== vditor.getValue()) vditor.setValue(textarea.value, true);
            if (vditor.setTheme) vditor.setTheme(currentTheme());
            ready = true;
            var focused = document.activeElement === textarea;
            mount.hidden = false;
            textarea.hidden = true;
            if (focused) vditor.focus();
          }).catch(CommentEditor_Fallback);
        }
      });
      document.addEventListener('blog-theme-change', function () {
        if (!ready || typeof vditor.setTheme !== 'function') return;
        try {
          vditor.setTheme(currentTheme());
        } catch (error) { /* 忽略 */ }
      });
    }).catch(CommentEditor_Fallback);

    return {
      setValue: function (value) {
        textarea.value = value || '';
      },
      getValue: function () { return textarea.value; },
      focus: function () { if (ready) vditor.focus(); else textarea.focus(); }
    };
  }

  function enhanceById(id, options) {
    var el = document.getElementById(id);
    return el ? enhance(el, options) : null;
  }

  root.CommentEditor = { enhance: enhance, enhanceById: enhanceById };

})(typeof window === 'object' ? window : globalThis);
