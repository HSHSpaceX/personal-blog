/* Vditor 适配层：对外暴露和 ContentEditor.create 完全一致的接口，
 * 内部用隐藏的旧编辑器做 HTML → 结构化 JSON 的转换，保证存储格式不变。
 *
 * 映射规则（schema 只接受这些块）：
 *   段落 / H2 / H3 / 引用 / 代码 / 有序·无序列表 / 资源块
 * 图片与附件仍走「资源管理」，正文里显示为可读的资源标记。 */
(function (root) {
  'use strict';

  var ASSET_TOKEN = /^\s*\[\[asset:([0-9a-f-]{36})\]\]\s*$/i;
  var ALLOWED = ['P', 'H2', 'H3', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'LI', 'STRONG', 'EM', 'A', 'BR', 'SPAN'];

  function Editor_EscapeText(value) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  /* Vditor 输出的 HTML 里有很多 schema 不认识的标签/属性，先净化成受控子集。 */
  function sanitize(html, resolveAsset) {
    var parsed = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
    function walk(node) {
      var out = '';
      Array.prototype.forEach.call(node.childNodes, function (child) {
        if (child.nodeType === 3) { out += Editor_EscapeText(child.nodeValue); return; }
        if (child.nodeType !== 1) return;
        var tag = child.tagName;
        if (tag === 'IMG') {
          var src = child.getAttribute('src') || '';
          var title = child.getAttribute('title') || '';
          var byTitle = /^asset:([0-9a-f-]{36})$/i.exec(title);
          var resolved = byTitle ? byTitle[1] : (resolveAsset ? resolveAsset(src) : null);
          /* 资源中心插入的图片：按签名地址找回资源 id，原位还原成资源块。 */
          if (resolved) { out += '<p>[[' + 'asset:' + resolved + ']]</p>'; return; }
          out += '<span></span>';
          return;
        }
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TABLE' || tag === 'HR' || tag === 'IFRAME') {
          return;
        }
        var mapped = tag;
        if (tag === 'H1') mapped = 'H2';
        else if (['H4', 'H5', 'H6'].includes(tag)) mapped = 'H3';
        else if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') mapped = 'P';
        else if (tag === 'B') mapped = 'STRONG';
        else if (tag === 'I') mapped = 'EM';
        else if (tag === 'CODE') mapped = 'SPAN';
        else if (tag === 'PRE') {
          out += '<pre>' + Editor_EscapeText(child.textContent) + '</pre>';
          return;
        }
        if (ALLOWED.indexOf(mapped) < 0) { out += walk(child); return; }
        var attrs = '';
        if (mapped === 'A') {
          var href = child.getAttribute('href') || '';
          var label = (child.textContent || '').trim();
          /* 只保留文字正常、地址是 ASCII 的链接；粘贴产生的 [](中文句子) 一律丢弃。 */
          var okHref = /^(https?:\/\/|mailto:)[A-Za-z0-9._~:\/?#\[\]@!$&'()*+,;=%-]+$/i.test(href);
          if (!label || !okHref) { out += walk(child); return; }
          attrs = ' href="' + href.replace(/"/g, '&quot;') + '" rel="noopener noreferrer nofollow"';
        }
        out += '<' + mapped + attrs + '>' + walk(child) + '</' + mapped + '>';
      });
      return out;
    }
    return walk(parsed.body);
  }

  /* 结构化 JSON → Markdown（资源块转成占位标记）。 */
  function toMarkdown(document) {
    function runs(list) {
      return (list || []).map(function (run) {
        var text = String(run.text == null ? '' : run.text);
        var marks = run.marks || [];
        if (marks.indexOf('bold') >= 0) text = '**' + text + '**';
        if (marks.indexOf('italic') >= 0) text = '*' + text + '*';
        if (run.href) text = '[' + text + '](' + run.href + ')';
        return text;
      }).join('');
    }
    return (document.blocks || []).map(function (block) {
      if (block.type === 'asset') return '[[asset:' + block.asset_id + ']]';
      if (block.type === 'heading') return (block.level === 3 ? '### ' : '## ') + runs(block.runs);
      if (block.type === 'quote') return '> ' + runs(block.runs);
      if (block.type === 'code') return '```\n' + (block.runs || []).map(function (r) { return r.text; }).join('') + '\n```';
      if (block.type === 'list') {
        return (block.items || []).map(function (item, index) {
          return (block.ordered ? (index + 1) + '. ' : '- ') + runs(item);
        }).join('\n');
      }
      return runs(block.runs);
    }).join('\n\n');
  }

  function createVditor(options) {
    var host = options.editor;
    var toolbar = options.toolbar;
    var max = options.maxLength || 100000;
    var schema = root.CommunitySchema;

    /* 隐藏的旧编辑器只当 HTML → JSON 的转换器（不带 textarea，避免互相覆盖）。 */
    var converter = root.ContentEditor.create({
      editor: host,
      toolbar: toolbar,
      textarea: null,
      maxLength: max,
      onChange: options.onChange,
      onError: options.onError,
      onTool: options.onTool
    });

    var mount = document.createElement('div');
    mount.className = 'vditor-mount';
    mount.setAttribute('aria-busy', 'true');
    var loading = document.createElement('p');
    loading.className = 'article-editor-loading';
    loading.setAttribute('role', 'status');
    loading.textContent = '正在加载文章编辑器…';
    mount.appendChild(loading);
    host.parentNode.insertBefore(mount, host.nextSibling);
    host.hidden = true;
    if (toolbar) toolbar.hidden = true;

    var vditor = null, ready = false, failed = false, queued = null, warned = false;
    /* 签名图片地址 → 资源 id，保存时据此把图片还原成资源块。 */
    var assetUrls = {};
    var lastDocument = { version: 1, blocks: [] };

    /* Markdown/HTML → 结构化 JSON；独占一段的资源标记升级为资源块。 */
    function readDocument() {
      if (!ready || !vditor) return lastDocument;
      var html;
      try { html = vditor.getHTML(); } catch (error) { return lastDocument; }
      /* 只有确实认不出来源的图片（真正的外链图）才提示；资源中心插入的图片有 asset 标记。 */
      if (!warned) {
        var stray = 0;
        try {
          var probe = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
          Array.prototype.forEach.call(probe.body.querySelectorAll('img'), function (img) {
            var title = img.getAttribute('title') || '';
            var src = img.getAttribute('src') || '';
            if (/^asset:[0-9a-f-]{36}$/i.test(title)) return;
            if (assetUrls[src]) return;
            stray += 1;
          });
        } catch (error) { stray = 0; }
        if (stray > 0) {
          warned = true;
          if (options.onError) options.onError('正文不支持外链图片，请用「＋ 插入资源」从资源中心选图。');
        }
      }
      try {
        host.innerHTML = sanitize(html, function (src) { return assetUrls[src] || null; });
        var document = converter.getDocument();
        var blocks = [];
        (document.blocks || []).forEach(function (block) {
          if (block.type === 'paragraph') {
            var text = (block.runs || []).map(function (r) { return r.text; }).join('');
            var match = ASSET_TOKEN.exec(text);
            if (match) { blocks.push({ type: 'asset', asset_id: match[1].toLowerCase() }); return; }
          }
          blocks.push(block);
        });
        /* 去掉 Markdown 空行转出来的空段落，避免文档里堆无用块。 */
        blocks = blocks.filter(function (block) {
          if (block.type !== 'paragraph') return true;
          var text = (block.runs || []).map(function (run) { return run.text; }).join('');
          return text.trim() !== '';
        });
        lastDocument = { version: 1, blocks: blocks };
        return lastDocument;
      } catch (error) {
        /* 转换失败时保留上一次可用的文档，避免把正文清空。 */
        return lastDocument;
      }
    }

    function pushBody(body) {
      if (!ready || !vditor) return;
      var document = body && body.document ? body.document : null;
      if (!document) {
        vditor.setValue(String((body && (body.text || body.description)) || ''), true);
        lastDocument = { version: 1, blocks: [] };
        return;
      }
      lastDocument = document;
      vditor.setValue(toMarkdown(document), true);
      paintAssets(document);
    }

    /* 重新打开草稿时把已保存的资源块重新画回可见图片：逐个签名后原位替换占位符。
     * 签名失败时保留 [[asset:id]] 占位——保存仍按占位符还原资源块，图片位置不丢。 */
    function paintAssets(document) {
      if (!ready || !vditor || !root.CommunityData || typeof root.CommunityData.signedAsset !== 'function') return;
      var queue = (document.blocks || []).filter(function (block) { return block.type === 'asset'; });
      if (!queue.length) return;
      function next() {
        if (!queue.length) return;
        var block = queue.shift(), token = '[[asset:' + block.asset_id + ']]';
        root.CommunityData.signedAsset(block.asset_id).then(function (signed) {
          if (!ready || !vditor) return;
          if (!signed || !signed.url) { next(); return; }
          var name = String((signed.asset && signed.asset.original_name) || '附件').replace(/[[\]()\r\n]/g, ' ').trim() || '附件';
          var url = String(signed.url).replace(/"/g, '%22').replace(/\s/g, '%20');
          assetUrls[url] = block.asset_id;
          try {
            var value = vditor.getValue();
            if (value.indexOf(token) < 0) { next(); return; }
            /* 同一资源可能被引用多次：全部占位符都换成图片。 */
            var image = '![' + name + '](' + url + ' "asset:' + block.asset_id + '")';
            vditor.setValue(value.split(token).join(image), false);
          } catch (error) { /* 绘制失败保留占位符，不影响保存 */ }
          next();
        }).catch(next);
      }
      next();
    }

    root.EditorEngine.load().then(function (Vditor) {
      var reserved = { pin: true, exclude: ['upload', 'record', 'fullscreen', 'outline', 'devtools', 'info', 'help', 'emoji', 'insert'] };
      vditor = new Vditor(mount, {
        height: 360,
        mode: 'ir',
        value: '',
        lang: 'zh_CN',
        icon: 'ant',
        theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'classic',
        cdn: root.EditorEngine.CDN,
        cache: { enable: false },
        placeholder: options.label || '正文…',
        toolbarConfig: reserved,
        input: function () {
          lastDocument = readDocument();
          if (options.onChange) options.onChange();
        },
        after: function () {
          ready = true;
          mount.removeAttribute('aria-busy');
          if (vditor && typeof vditor.setTheme === 'function') {
            vditor.setTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'classic');
          }
          if (queued) { pushBody(queued); queued = null; }
        }
      });
      document.addEventListener('blog-theme-change', function (event) {
        if (ready && typeof vditor.setTheme === 'function') vditor.setTheme(event.detail.theme === 'dark' ? 'dark' : 'classic');
      });
    }).catch(function () {
      /* 加载失败：退回现有编辑器，写作不受影响。 */
      failed = true;
      mount.hidden = true;
      if (queued) { converter.setBody(queued); queued = null; }
      host.hidden = false;
      if (toolbar) toolbar.hidden = false;
      if (options.onFallback) options.onFallback();
      if (options.onError) options.onError('文章编辑器加载失败，已打开备用编辑器。');
    });

    return {
      get engine() { return failed ? 'legacy' : 'vditor'; },
      setBody: function (body) {
        if (failed) { converter.setBody(body); return; }
        if (!ready) {
          queued = body;
          if (body.document) lastDocument = body.document;
          else { converter.setBody(body); lastDocument = converter.getDocument(); }
          return;
        }
        pushBody(body);
      },
      getDocument: function () {
        if (failed) return converter.getDocument();
        return readDocument();
      },
      getSource: function () {
        if (failed) return converter.getSource();
        var document = readDocument();
        return schema ? schema.renderDocument(document, [], max) : '';
      },
      parseSource: function (source, ids, limit) { return converter.parseSource(source, ids, limit); },
      clear: function () {
        lastDocument = { version: 1, blocks: [] };
        if (failed) { converter.clear(); return; }
        if (ready && vditor) vditor.setValue('', true); else queued = null;
      },
      getHTML: function () { return readDocument(); },
      setHTML: function () { throw Error('Community 不接受 HTML。'); },
      insertText: function (value) {
        if (failed) { converter.insertText(value); return; }
        if (ready && vditor) vditor.insertValue(String(value == null ? '' : value));
      },
      insertHTML: function () { throw Error('Community 不接受 HTML。'); },
      insertAsset: function (id, asset) {
        if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(String(id || ''))) throw Error('无效资源 UUID。');
        if (failed) { converter.insertAsset(id, asset); return null; }
        var name = asset && asset.original_name ? asset.original_name : '附件';
        var putToken = function () { if (ready && vditor) vditor.insertValue('\n\n[[asset:' + id + ']]\n\n'); };
        if (ready && vditor && root.CommunityData && typeof root.CommunityData.signedAsset === 'function') {
          root.CommunityData.signedAsset(id).then(function (signed) {
            if (!signed || !signed.url) { putToken(); return; }
            /* 编辑器里直接显示图片；保存时按这条地址还原成资源块，位置不变。 */
            assetUrls[signed.url] = id;
            /* 图片里带一个稳定的资源标记（title），保存时不依赖地址是否被改写。 */
            vditor.insertValue('\n\n![' + name + '](' + signed.url + ' "asset:' + id + '")\n\n');
          }).catch(putToken);
        } else {
          putToken();
        }
        /* 返回一个游离节点：调用方会拿它做内联预览，游离节点会被安全跳过。 */
        return document.createElement('span');
      },
      removeAsset: function (id) {
        if (failed) { converter.removeAsset(id); return; }
        if (!ready || !vditor) return;
        /* 占位符与已签名的图片 markdown 两种形态都要能移除。 */
        var token = '[[asset:' + id + ']]', marker = '"asset:' + id + '"';
        var value = vditor.getValue().split('\n').filter(function (line) { return line.indexOf(token) < 0 && line.indexOf(marker) < 0; }).join('\n');
        vditor.setValue(value, false);
      }
    };
  }

  if (!root.ContentEditor) root.ContentEditor = {};
  root.ContentEditor.createVditor = createVditor;
  if (typeof module === 'object' && module.exports) module.exports = { createVditor: createVditor, sanitize: sanitize, toMarkdown: toMarkdown, ASSET_TOKEN: ASSET_TOKEN };
})(typeof window === 'object' ? window : globalThis);
