/* 客户端图片压缩：上传前把大图压成 WebP/JPEG，降低 Supabase Storage 占用。
 * 任何一步失败（无 canvas、格式不支持、结果更大）都原样返回原文件，上传永不因压缩失败。
 * 规则：只压 JPEG/PNG 且 >100KB；WebP 跳过（通常已压缩，且 canvas 会丢失动画）。 */
(function (root) {
  'use strict';
  var MAX_SIDE = 1920, QUALITY = 0.82, MIN_BYTES = 100 * 1024;
  var COMPRESSIBLE = { 'image/jpeg': true, 'image/png': true };

  function shouldCompress(file) {
    return !!file && Object.prototype.hasOwnProperty.call(COMPRESSIBLE, file.type) && file.size > MIN_BYTES;
  }

  async function decode(file) {
    if (typeof root.createImageBitmap === 'function') {
      try { return await root.createImageBitmap(file); } catch (error) { /*  fall through to <img> */ }
    }
    if (typeof root.Image === 'function' && root.URL && root.URL.createObjectURL) {
      var url = root.URL.createObjectURL(file);
      try {
        var image = new root.Image();
        await new Promise(function (resolve, reject) { image.onload = resolve; image.onerror = reject; image.src = url; });
        return image;
      } finally { root.URL.revokeObjectURL(url); }
    }
    return null;
  }

  function encode(canvas, type, quality) {
    return new Promise(function (resolve) {
      try { canvas.toBlob(function (blob) { resolve(blob); }, type, quality); }
      catch (error) { resolve(null); }
    });
  }

  async function compress(file) {
    if (!shouldCompress(file)) return file;
    try {
      var bitmap = await decode(file);
      if (!bitmap) return file;
      var width = bitmap.width || bitmap.naturalWidth || 0, height = bitmap.height || bitmap.naturalHeight || 0;
      if (!width || !height) { if (bitmap.close) bitmap.close(); return file; }
      var scale = Math.min(1, MAX_SIDE / Math.max(width, height));
      var canvas = root.document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      var context = canvas.getContext('2d');
      if (!context) { if (bitmap.close) bitmap.close(); return file; }
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      if (bitmap.close) bitmap.close();
      /* WebP 优先（保透明、体积小）；PNG 源不回退 JPEG（会丢透明通道）。 */
      var attempts = file.type === 'image/jpeg' ? [['image/webp', QUALITY], ['image/jpeg', 0.85]] : [['image/webp', QUALITY]];
      var best = null, bestType = '';
      for (var i = 0; i < attempts.length; i++) {
        var blob = await encode(canvas, attempts[i][0], attempts[i][1]);
        if (blob && blob.size > 0 && (!best || blob.size < best.size)) { best = blob; bestType = attempts[i][0]; }
      }
      if (!best || best.size >= file.size) return file;
      var name = String(file.name || 'image').replace(/\.[^.]+$/, '') || 'image';
      var extension = bestType === 'image/webp' ? 'webp' : 'jpg';
      return new root.File([best], name + '.' + extension, { type: bestType });
    } catch (error) {
      return file;
    }
  }

  var api = { compress: compress, shouldCompress: shouldCompress, MAX_SIDE: MAX_SIDE, QUALITY: QUALITY, MIN_BYTES: MIN_BYTES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ImageCompress = api;
})(typeof window === 'object' ? window : globalThis);
