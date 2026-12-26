/**
 * Plans a stitch: where each photo points, how big the panorama will be and which part of the sphere it
 * covers. Pure math, no browser code.
 *
 * Without directions in a manifest or the file names, the photos are taken to be in capture order, spread
 * evenly around the circle starting at startYaw (photo 1 at startYaw, photo 2 at startYaw + 360/N, ...).
 * That fits a fixed camera rig or a tripod turned in equal steps, which is the usual setup for site and
 * right-of-way photos. Photos taken freehand need feature matching: use tools/prestitch.py ahead of time.
 */
define(['./projection'], function (projection) {
  'use strict';

  var DEG = Math.PI / 180;
  var DEFAULTS = {
    projection: 'rectilinear',
    hfov: 0,              // degrees across one photo; 0 = 360 / N plus the overlap
    overlapPercent: 20,   // used only when hfov is 0
    startYaw: 0,
    clockwise: true,
    featherPercent: 15,   // width of the blend at each photo's edge, as a share of the photo's size
    outputWidth: 0,       // width of the full 360 panorama in pixels; 0 = match the photos' sharpness
    maxOutputWidth: 8192,
    maxTextureSize: 8192, // the GPU's limit, from the viewer
    maxPixels: 8192 * 4096
  };

  function isNum (n) { return typeof n === 'number' && isFinite(n); }

  function wrap180 (d) {
    var y = d % 360;
    if (y <= -180) { y += 360; }
    if (y > 180) { y -= 360; }
    return y;
  }

  function merge (settings) {
    var s = {};
    var k;
    for (k in DEFAULTS) { if (Object.prototype.hasOwnProperty.call(DEFAULTS, k)) { s[k] = DEFAULTS[k]; } }
    for (k in settings || {}) {
      if (Object.prototype.hasOwnProperty.call(settings, k) && settings[k] !== undefined && settings[k] !== null && settings[k] !== '') {
        s[k] = settings[k];
      }
    }
    return s;
  }

  function median (values) {
    var v = values.slice().sort(function (a, b) { return a - b; });
    if (!v.length) { return 0; }
    var mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  /** Default width of one photo in degrees: an even share of the circle plus the overlap. */
  function autoHfov (count, overlapPercent, projectionName) {
    var n = Math.max(1, count);
    var o = isNum(overlapPercent) ? Math.max(0, Math.min(100, overlapPercent)) : 20;
    var h = 360 / n * (1 + o / 100);
    return projectionName === 'rectilinear' ? Math.min(h, 170) : Math.min(h, 360);
  }

  /** Where each photo points and how wide it is. */
  function placeCameras (images, s) {
    var n = images.length;
    var allHaveYaw = images.every(function (im) { return isNum(im.yaw); });
    var warnings = [];
    if (!allHaveYaw && images.some(function (im) { return isNum(im.yaw); })) { warnings.push('some-directions-missing'); }
    var step = 360 / n * (s.clockwise === false ? -1 : 1);
    var cams = images.map(function (im, i) {
      var proj = im.projection || s.projection || 'rectilinear';
      var hfov = isNum(im.hfov) && im.hfov > 0 ? im.hfov
        : (isNum(s.hfov) && s.hfov > 0 ? s.hfov : autoHfov(n, s.overlapPercent, proj));
      if (proj === 'rectilinear' && hfov >= 179) { hfov = 170; warnings.push('rectilinear-hfov-capped'); }
      return {
        index: i,
        name: im.name,
        url: im.url,
        width: im.width,
        height: im.height,
        projection: proj,
        yaw: wrap180(allHaveYaw ? im.yaw : (s.startYaw || 0) + i * step),
        pitch: isNum(im.pitch) ? Math.max(-90, Math.min(90, im.pitch)) : 0,
        hfov: hfov
      };
    });
    return { cameras: cams, warnings: warnings };
  }

  /** Longitude interval (relative to the camera's yaw) and latitude range a photo covers, from its border. */
  function cameraExtent (cam) {
    var c = projection.prepareCamera(cam);
    var tmp = [0, 0];
    var steps = 48;
    var minRel = 180;
    var maxRel = -180;
    var minLat = 90;
    var maxLat = -90;
    var pts = [];
    for (var i = 0; i <= steps; i++) {
      var t = i / steps;
      pts.push([t * cam.width, 0.001], [t * cam.width, cam.height - 0.001]);
      pts.push([0.001, t * cam.height], [cam.width - 0.001, t * cam.height]);
    }
    for (var j = 0; j < pts.length; j++) {
      var ll = projection.toLonLat(projection.unproject(c, pts[j][0], pts[j][1]));
      var rel = wrap180(ll.lon - cam.yaw);
      if (rel < minRel) { minRel = rel; }
      if (rel > maxRel) { maxRel = rel; }
      if (ll.lat < minLat) { minLat = ll.lat; }
      if (ll.lat > maxLat) { maxLat = ll.lat; }
    }
    var north = projection.project(c, 0, 1, 0, tmp);
    var south = projection.project(c, 0, -1, 0, tmp);
    var fullCircle = north || south || cam.hfov >= 359.9;
    if (north) { maxLat = 90; }
    if (south) { minLat = -90; }
    return {
      fullCircle: fullCircle,
      lonMin: cam.yaw + minRel,
      lonMax: cam.yaw + maxRel,
      latMin: minLat,
      latMax: maxLat,
      pxPerDeg: c.f * DEG
    };
  }

  /** Which part of the 360 x 180 sphere the photos cover, as a crop in texture units. */
  function coverage (extents) {
    var BINS = 720;
    var covered = new Array(BINS);
    var latMin = 90;
    var latMax = -90;
    var full = false;
    var i, b;
    for (i = 0; i < extents.length; i++) {
      var e = extents[i];
      latMin = Math.min(latMin, e.latMin);
      latMax = Math.max(latMax, e.latMax);
      if (e.fullCircle) { full = true; continue; }
      for (b = 0; b < BINS; b++) {
        var lon = -180 + (b + 0.5) * 360 / BINS;
        var rel = wrap180(lon - e.lonMin);
        if (rel < 0) { rel += 360; }
        if (rel <= e.lonMax - e.lonMin) { covered[b] = true; }
      }
    }
    var left = 0;
    var width = 1;
    if (!full) {
      // Largest run of uncovered bins (going round the circle) is the part left out.
      var bestStart = -1;
      var bestLen = 0;
      var allCovered = true;
      for (b = 0; b < BINS; b++) { if (!covered[b]) { allCovered = false; break; } }
      if (!allCovered) {
        for (b = 0; b < BINS; b++) {
          if (covered[b]) { continue; }
          var len = 0;
          while (len < BINS && !covered[(b + len) % BINS]) { len++; }
          if (len > bestLen) { bestLen = len; bestStart = b; }
        }
        var startBin = (bestStart + bestLen) % BINS; // first covered bin after the gap
        left = startBin / BINS;
        width = (BINS - bestLen) / BINS;
      }
    }
    latMin = Math.max(-90, latMin);
    latMax = Math.min(90, latMax);
    return {
      fullCircle: width >= 1,
      crop: { left: left, top: 0.5 - latMax / 180, width: width, height: Math.max(0.001, (latMax - latMin) / 180) },
      latMin: latMin,
      latMax: latMax
    };
  }

  /**
   * Full plan. images: [{ name, url, width, height, yaw?, pitch?, hfov?, projection? }] in order.
   * Returns { cameras, width, height, fullWidth, crop, lonLeft, lonSpan, latTop, latSpan, warnings }.
   * Each camera gets scale: how much to shrink the photo before stitching, to save memory and time.
   */
  function buildPlan (images, settings) {
    if (!images || images.length < 1) { throw new Error('no-images'); }
    var s = merge(settings);
    var placed = placeCameras(images, s);
    var cams = placed.cameras;
    var warnings = placed.warnings.filter(function (w, i, a) { return a.indexOf(w) === i; });
    var extents = cams.map(cameraExtent);
    var cov = coverage(extents);

    var fullWidth = isNum(s.outputWidth) && s.outputWidth > 0
      ? s.outputWidth
      : Math.round(360 * median(extents.map(function (e) { return e.pxPerDeg; })));
    fullWidth = Math.min(fullWidth, s.maxOutputWidth > 0 ? s.maxOutputWidth : DEFAULTS.maxOutputWidth);
    var maxTex = s.maxTextureSize > 0 ? s.maxTextureSize : DEFAULTS.maxTextureSize;
    var maxPixels = s.maxPixels > 0 ? s.maxPixels : DEFAULTS.maxPixels;
    // Keep inside the GPU's limit and the pixel budget.
    fullWidth = Math.min(fullWidth, maxTex / cov.crop.width, 2 * maxTex / cov.crop.height);
    var pixels = fullWidth * cov.crop.width * fullWidth / 2 * cov.crop.height;
    if (pixels > maxPixels) { fullWidth = fullWidth * Math.sqrt(maxPixels / pixels); }
    fullWidth = Math.max(256, 2 * Math.floor(fullWidth / 2));

    var width = Math.max(1, Math.round(fullWidth * cov.crop.width));
    var height = Math.max(1, Math.round(fullWidth / 2 * cov.crop.height));
    var crop = {
      left: cov.crop.left,
      top: cov.crop.top,
      width: width / fullWidth,
      height: Math.min(1, height / (fullWidth / 2))
    };
    var outPxPerDeg = fullWidth / 360;
    cams.forEach(function (cam, i) {
      // Shrink photos that are much sharper than the panorama (keep 25% extra for the resampling).
      cam.scale = Math.min(1, outPxPerDeg * 1.25 / Math.max(1e-6, extents[i].pxPerDeg));
    });
    if (!cov.fullCircle) { warnings.push('not-full-circle'); }
    return {
      cameras: cams,
      width: width,
      height: height,
      fullWidth: fullWidth,
      crop: crop,
      lonLeft: (crop.left - 0.5) * 360,
      lonSpan: crop.width * 360,
      latTop: (0.5 - crop.top) * 180,
      latSpan: crop.height * 180,
      featherPercent: isNum(s.featherPercent) ? Math.max(0, Math.min(50, s.featherPercent)) : 15,
      warnings: warnings
    };
  }

  /**
   * Crop for one image shown as it is (already stitched, or the only photo in the folder).
   * meta: { hfov, vfov, yaw } from a manifest; all optional. Without them: a 2:1 image is the whole sphere,
   * a wider one is a band around the horizon, a narrower one is stretched round (warning 'not-360').
   */
  function panoramaCrop (width, height, meta) {
    var m = meta || {};
    var aspect = width / Math.max(1, height);
    var warnings = [];
    var hfov = isNum(m.hfov) && m.hfov > 0 ? Math.min(360, m.hfov) : 360;
    var vfov = isNum(m.vfov) && m.vfov > 0 ? Math.min(180, m.vfov) : hfov / aspect;
    if (vfov > 180) {
      vfov = 180;
      if (!(isNum(m.vfov) && m.vfov > 0)) { warnings.push('not-360'); }
    }
    var yaw = isNum(m.yaw) ? m.yaw : 0;
    var left = hfov >= 360 ? 0 : 0.5 + wrap180(yaw - hfov / 2) / 360;
    if (left < 0) { left += 1; }
    return {
      crop: { left: left, top: 0.5 - vfov / 360, width: hfov / 360, height: vfov / 180 },
      warnings: warnings
    };
  }

  return {
    DEFAULTS: DEFAULTS,
    autoHfov: autoHfov,
    placeCameras: placeCameras,
    cameraExtent: cameraExtent,
    coverage: coverage,
    buildPlan: buildPlan,
    panoramaCrop: panoramaCrop
  };
});
