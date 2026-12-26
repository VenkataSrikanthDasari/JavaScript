/**
 * Runs a stitch in the browser: loads the photos, plans, scales them, then fills the panorama a band of
 * rows at a time so the map and the page stay responsive. Result is a canvas for the viewer (and for the
 * "Save panorama" button).
 */
define(['dojo/Deferred', './imageLoader', './stitchPlan', './stitchCore'], function (Deferred, imageLoader, stitchPlan, stitchCore) {
  'use strict';

  var BUDGET_MS = 30;

  function now () { return (window.performance && performance.now) ? performance.now() : Date.now(); }

  /**
   * images: [{ name, url, yaw?, pitch?, hfov?, projection? }] in order.
   * settings: stitchPlan settings (projection, hfov, overlapPercent, ...; maxTextureSize from the viewer).
   * opts: { withCredentials, onProgress(phase, done, total), isCancelled() }
   * Resolves { canvas, plan, crop, warnings, failed: [names] }.
   */
  function run (images, settings, opts) {
    var o = opts || {};
    var d = new Deferred();
    var cancelled = function () { return o.isCancelled && o.isCancelled(); };
    var progress = function (phase, done, total) { if (o.onProgress) { o.onProgress(phase, done, total); } };
    var urls = images.map(function (im) { return im.url; });

    imageLoader.loadAll(urls, o.withCredentials, 4, function (done, total) {
      progress('loading', done, total);
    }).then(function (results) {
      if (cancelled()) { d.reject(new Error('cancelled')); return; }
      var failed = [];
      var loaded = [];
      var imgs = [];
      results.forEach(function (r, i) {
        if (!r.ok) { failed.push(images[i].name); return; }
        var im = {};
        for (var k in images[i]) { if (Object.prototype.hasOwnProperty.call(images[i], k)) { im[k] = images[i][k]; } }
        im.width = r.img.naturalWidth;
        im.height = r.img.naturalHeight;
        loaded.push(im);
        imgs.push(r.img);
      });
      if (!loaded.length) { d.reject(new imageLoader.ImageError('all-images-failed')); return; }

      var plan = stitchPlan.buildPlan(loaded, settings);
      var sources;
      try {
        sources = plan.cameras.map(function (cam, i) { return imageLoader.toPixels(imgs[i], cam.scale); });
      } catch (e) {
        d.reject(e);
        return;
      }
      var canvas = document.createElement('canvas');
      canvas.width = plan.width;
      canvas.height = plan.height;
      var ctx = canvas.getContext('2d');
      var out = ctx.createImageData(plan.width, plan.height);
      var state = stitchCore.createState(plan, sources, out);
      var y = 0;
      var step = function () {
        if (cancelled()) { d.reject(new Error('cancelled')); return; }
        var t0 = now();
        var rows = 8;
        while (y < plan.height && now() - t0 < BUDGET_MS) {
          y = stitchCore.stitchRows(state, y, y + rows);
        }
        progress('stitching', y, plan.height);
        if (y < plan.height) {
          setTimeout(step, 0);
          return;
        }
        ctx.putImageData(out, 0, 0);
        sources = null;
        state = null;
        var warnings = plan.warnings.slice();
        if (failed.length) { warnings.push('some-images-failed'); }
        d.resolve({ canvas: canvas, plan: plan, crop: plan.crop, warnings: warnings, failed: failed });
      };
      setTimeout(step, 0);
    }, function (err) {
      d.reject(err);
    });
    return d.promise;
  }

  return { run: run };
});
