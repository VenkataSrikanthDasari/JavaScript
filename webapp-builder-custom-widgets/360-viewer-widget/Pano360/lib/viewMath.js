/**
 * Camera math for the 360 viewer (ported from the Experience Builder 360 viewer's view-math.ts).
 * No browser, Dojo or ArcGIS code here, so it can be tested in Node.
 *
 * Conventions used everywhere in this widget:
 * - yaw: degrees, 0 = the center of the panorama, positive = turn right. Kept in (-180, 180].
 * - pitch: degrees, 0 = horizon, positive = look up. Kept inside +/- MAX_PITCH.
 * - fov: vertical field of view in degrees.
 * - Directions are unit vectors with x to the right, y up and z toward the center of the panorama.
 * - Texture coordinates: u = 0 at the left edge of the full 360 panorama, v = 0 at the top.
 * - crop: the part of the full 360 x 180 sphere the image covers, as fractions (left, top, width, height).
 */
define([], function () {
  'use strict';

  var MAX_PITCH = 89;
  var DEG = Math.PI / 180;
  var FULL_CROP = { left: 0, top: 0, width: 1, height: 1 };

  function isNum (n) { return typeof n === 'number' && isFinite(n); }

  function normalizeYaw (yaw) {
    if (!isNum(yaw)) { return 0; }
    var y = yaw % 360;
    if (y <= -180) { y += 360; }
    if (y > 180) { y -= 360; }
    return y;
  }

  function normalizeBearing (deg) {
    if (!isNum(deg)) { return 0; }
    var b = deg % 360;
    return b < 0 ? b + 360 : b;
  }

  function clampPitch (pitch) {
    if (!isNum(pitch)) { return 0; }
    return Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  }

  /** Sensible bounds on configured zoom limits: 10..150 degrees, min <= max. */
  function normalizeFovLimits (min, max) {
    var lo = isNum(min) ? Math.max(10, Math.min(150, min)) : 30;
    var hi = isNum(max) ? Math.max(10, Math.min(150, max)) : 110;
    return lo <= hi ? { min: lo, max: hi } : { min: hi, max: lo };
  }

  function clampFov (fov, limits) {
    if (!isNum(fov)) { return (limits.min + limits.max) / 2; }
    return Math.max(limits.min, Math.min(limits.max, fov));
  }

  function normalizeView (v, limits) {
    return { yaw: normalizeYaw(v.yaw), pitch: clampPitch(v.pitch), fov: clampFov(v.fov, limits) };
  }

  /** Direction through a screen point. sx, sy in [-1, 1], sy = 1 at the top. aspect = width / height. */
  function screenToDirection (sx, sy, view, aspect) {
    var t = Math.tan(view.fov * DEG / 2);
    var x = sx * t * aspect;
    var y = sy * t;
    var z = 1;
    var len = Math.sqrt(x * x + y * y + z * z);
    x /= len; y /= len; z /= len;
    var cp = Math.cos(view.pitch * DEG);
    var sp = Math.sin(view.pitch * DEG);
    var y1 = y * cp + z * sp;
    var z1 = -y * sp + z * cp;
    var cy = Math.cos(view.yaw * DEG);
    var sy2 = Math.sin(view.yaw * DEG);
    return { x: x * cy + z1 * sy2, y: y1, z: -x * sy2 + z1 * cy };
  }

  /** Equirectangular texture coordinates of a direction in the full panorama. */
  function directionToUv (d) {
    var lon = Math.atan2(d.x, d.z);
    var lat = Math.asin(Math.max(-1, Math.min(1, d.y)));
    return { u: 0.5 + lon / (2 * Math.PI), v: 0.5 - lat / Math.PI };
  }

  /** Maps full-panorama coordinates into the image's own coordinates, or null outside the crop. */
  function uvInCrop (u, v, crop) {
    var du = (u - crop.left) % 1;
    if (du < 0) { du += 1; }
    var dv = v - crop.top;
    if (du > crop.width || dv < 0 || dv > crop.height) { return null; }
    return { u: du / crop.width, v: dv / crop.height };
  }

  function horizontalFov (fov, aspect) {
    var a = isNum(aspect) && aspect > 0 ? aspect : 1;
    return 2 * Math.atan(Math.tan(fov * DEG / 2) * a) / DEG;
  }

  /** Drag: the panorama follows the pointer. dx, dy in CSS pixels, heightPx = viewer height. */
  function applyDrag (v, dx, dy, heightPx) {
    var perPx = v.fov / Math.max(1, heightPx);
    return { yaw: normalizeYaw(v.yaw - dx * perPx), pitch: clampPitch(v.pitch + dy * perPx), fov: v.fov };
  }

  /** factor < 1 zooms in, > 1 zooms out. */
  function applyZoom (v, factor, limits) {
    if (!isNum(factor) || factor <= 0) { return v; }
    return { yaw: v.yaw, pitch: v.pitch, fov: clampFov(v.fov * factor, limits) };
  }

  /** Mouse wheel: one notch (deltaY about 100) changes the fov by about 10%. */
  function wheelFactor (deltaY, deltaMode) {
    var px = deltaMode === 1 ? deltaY * 33 : deltaMode === 2 ? deltaY * 400 : deltaY;
    var clamped = Math.max(-300, Math.min(300, px));
    return Math.exp(clamped * 0.001);
  }

  /** Keyboard control. Returns null for keys the viewer does not use. */
  function applyKey (v, key, limits, home, shift) {
    var step = shift ? 15 : 5;
    switch (key) {
      case 'ArrowLeft': return { yaw: normalizeYaw(v.yaw - step), pitch: v.pitch, fov: v.fov };
      case 'ArrowRight': return { yaw: normalizeYaw(v.yaw + step), pitch: v.pitch, fov: v.fov };
      case 'ArrowUp': return { yaw: v.yaw, pitch: clampPitch(v.pitch + step), fov: v.fov };
      case 'ArrowDown': return { yaw: v.yaw, pitch: clampPitch(v.pitch - step), fov: v.fov };
      case '+': case '=': case 'PageUp': return applyZoom(v, 0.9, limits);
      case '-': case '_': case 'PageDown': return applyZoom(v, 1 / 0.9, limits);
      case 'Home': case '0': return { yaw: home.yaw, pitch: home.pitch, fov: home.fov };
      default: return null;
    }
  }

  /** Auto-turn: degrees per second times elapsed milliseconds (capped so a hidden tab doesn't jump). */
  function applyAutoRotate (v, degPerSecond, elapsedMs) {
    if (!isNum(degPerSecond) || !isNum(elapsedMs) || elapsedMs <= 0) { return v; }
    var ms = Math.min(elapsedMs, 100);
    return { yaw: normalizeYaw(v.yaw + degPerSecond * ms / 1000), pitch: v.pitch, fov: v.fov };
  }

  /** Size to upload as a texture: the image's size scaled down (keeping its shape) to fit maxSize. */
  function fitTextureSize (width, height, maxSize) {
    var w = Math.max(1, Math.round(width));
    var h = Math.max(1, Math.round(height));
    var max = Math.max(256, Math.floor(maxSize) || 4096);
    if (w <= max && h <= max) { return { width: w, height: h, scaled: false }; }
    var s = max / Math.max(w, h);
    return { width: Math.max(1, Math.floor(w * s)), height: Math.max(1, Math.floor(h * s)), scaled: true };
  }

  return {
    MAX_PITCH: MAX_PITCH,
    FULL_CROP: FULL_CROP,
    normalizeYaw: normalizeYaw,
    normalizeBearing: normalizeBearing,
    clampPitch: clampPitch,
    normalizeFovLimits: normalizeFovLimits,
    clampFov: clampFov,
    normalizeView: normalizeView,
    screenToDirection: screenToDirection,
    directionToUv: directionToUv,
    uvInCrop: uvInCrop,
    horizontalFov: horizontalFov,
    applyDrag: applyDrag,
    applyZoom: applyZoom,
    wheelFactor: wheelFactor,
    applyKey: applyKey,
    applyAutoRotate: applyAutoRotate,
    fitTextureSize: fitTextureSize
  };
});
