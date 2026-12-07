/* 客户端图片压缩：上传前把大图压成 WebP/JPEG，降低 Supabase Storage 占用。
 * 任何一步失败（无 canvas、格式不支持、结果更大）都原样返回原文件，上传永不因压缩失败。
 * 规则：只压 JPEG/PNG 且 >10KB；WebP 跳过（通常已压缩，且 canvas 会丢失动画）。 */
(function (root) {
  'use strict';
  var MAX_SIDE = 1600, QUALITY = 0.6, MIN_BYTES = 10 * 1024;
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

  /* 画布是否含透明像素。读取失败时保守返回 true（视为有透明，避免误把透明图压成 JPEG 丢失通道）。 */
  function canvasHasAlpha(context, w, h) {
    try {
      var data = context.getImageData(0, 0, w, h).data;
      for (var i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
      return false;
    } catch (error) { return true; }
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
      /* WebP 优先（保透明、体积小）。但 WebKit（所有 iOS 浏览器）的 canvas.toBlob 在请求 WebP 时
       * 会静默返回 PNG，故必须校验返回类型，否则会把巨大的无损 PNG 当成结果。WebP 不可用时回退
       * JPEG（用目标质量，确保真能压小）。PNG 源仅在不含透明像素时才回退 JPEG（JPEG 会丢透明通道）。 */
      var attempts = [['image/webp', QUALITY]];
      if (file.type === 'image/jpeg' || !canvasHasAlpha(context, canvas.width, canvas.height)) attempts.push(['image/jpeg', QUALITY]);
      var best = null, bestType = '';
      for (var i = 0; i < attempts.length; i++) {
        var blob = await encode(canvas, attempts[i][0], attempts[i][1]);
        if (blob && blob.type === attempts[i][0] && blob.size > 0 && (!best || blob.size < best.size)) { best = blob; bestType = attempts[i][0]; }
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
