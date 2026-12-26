/**
 * Loads photos from the IIS folder and turns them into pixels the stitcher and the viewer can use.
 * The photos are read through a canvas, so the IIS site must allow cross-origin requests (CORS) from the
 * Web AppBuilder app's site, unless both are on the same site. See the README.
 */
define(['dojo/Deferred', './viewMath'], function (Deferred, viewMath) {
  'use strict';

  function ImageError (code, detail) {
    this.name = 'ImageError';
    this.code = code;
    this.detail = detail || '';
    this.message = code + (detail ? ': ' + detail : '');
  }
  ImageError.prototype = Object.create(Error.prototype);
  ImageError.prototype.constructor = ImageError;

  /** Resolves the loaded <img>. Rejects with 'image-failed' (missing file, not an image, or blocked by CORS). */
  function loadImage (url, withCredentials) {
    var d = new Deferred();
    var img = new Image();
    // Ask for CORS so the canvas isn't "tainted"; IIS must answer with Access-Control-Allow-Origin.
    img.crossOrigin = withCredentials ? 'use-credentials' : 'anonymous';
    img.onload = function () {
      if (!img.naturalWidth || !img.naturalHeight) { d.reject(new ImageError('image-failed', url)); return; }
      d.resolve(img);
    };
    img.onerror = function () { d.reject(new ImageError('image-failed', url)); };
    img.src = url;
    return d.promise;
  }

  /** Loads several images, a few at a time. Resolves [{ ok, img, error }] in the same order. */
  function loadAll (urls, withCredentials, concurrency, onEach) {
    var d = new Deferred();
    var results = new Array(urls.length);
    var next = 0;
    var running = 0;
    var done = 0;
    var limit = Math.max(1, concurrency || 4);
    if (!urls.length) { d.resolve(results); return d.promise; }
    function startOne () {
      if (next >= urls.length) { return; }
      var i = next++;
      running++;
      loadImage(urls[i], withCredentials).then(function (img) {
        results[i] = { ok: true, img: img };
      }, function (err) {
        results[i] = { ok: false, error: err };
      }).always(function () {
        running--;
        done++;
        if (onEach) { onEach(done, urls.length); }
        if (done === urls.length) { d.resolve(results); } else { startOne(); }
      });
    }
    for (var k = 0; k < limit; k++) { startOne(); }
    return d.promise;
  }

  /** Draws an image into a new canvas at the given size. */
  function toCanvas (img, width, height) {
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width));
    canvas.height = Math.max(1, Math.round(height));
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) { ctx.imageSmoothingQuality = 'high'; }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** Pixels of an image, scaled. Rejects with 'cors' when the server didn't allow the read. */
  function toPixels (img, scale) {
    var s = scale > 0 && scale < 1 ? scale : 1;
    var canvas = toCanvas(img, img.naturalWidth * s, img.naturalHeight * s);
    try {
      return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    } catch (e) {
      throw new ImageError('cors', img.src);
    } finally {
      canvas.width = canvas.height = 0;
    }
  }

  /** Something WebGL can upload: the image itself, or a scaled copy when it is larger than the GPU takes. */
  function forTexture (img, maxTextureSize) {
    var fit = viewMath.fitTextureSize(img.naturalWidth, img.naturalHeight, maxTextureSize);
    return { source: fit.scaled ? toCanvas(img, fit.width, fit.height) : img, scaled: fit.scaled, width: fit.width, height: fit.height };
  }

  return { ImageError: ImageError, loadImage: loadImage, loadAll: loadAll, toCanvas: toCanvas, toPixels: toPixels, forTexture: forTexture };
});
