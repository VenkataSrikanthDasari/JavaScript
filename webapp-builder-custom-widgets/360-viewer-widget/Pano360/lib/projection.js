/**
 * Camera models for stitching: how a direction in space lands on a source photo, and back.
 * Pure math, no browser code.
 *
 * A camera looks along its yaw (degrees clockwise from the panorama's center, which is yaw 0) and pitch
 * (degrees up). Directions use the same axes as viewMath.js: x right, y up, z toward yaw 0.
 * Projections:
 *   rectilinear - an ordinary photo (pinhole lens). hfov must be under 180.
 *   cylindrical - a phone or "sweep" panorama strip: x is proportional to the angle, y is straight.
 *   equirect    - a slice of an equirectangular panorama: x proportional to longitude, y to latitude.
 */
define([], function () {
  'use strict';

  var DEG = Math.PI / 180;

  /** Precomputes what the per-pixel functions need. */
  function prepareCamera (cam) {
    var w = cam.width;
    var h = cam.height;
    var hfov = cam.hfov * DEG;
    var c = {
      projection: cam.projection || 'rectilinear',
      width: w,
      height: h,
      cx: w / 2,
      cy: h / 2,
      sinY: Math.sin(cam.yaw * DEG),
      cosY: Math.cos(cam.yaw * DEG),
      sinP: Math.sin((cam.pitch || 0) * DEG),
      cosP: Math.cos((cam.pitch || 0) * DEG),
      hfovRad: hfov,
      vfovRad: 0,
      f: 0
    };
    if (c.projection === 'rectilinear') {
      c.f = (w / 2) / Math.tan(Math.min(hfov, 179 * DEG) / 2);
      c.vfovRad = 2 * Math.atan((h / 2) / c.f);
    } else if (c.projection === 'cylindrical') {
      c.f = (w / 2) / (hfov / 2);
      c.vfovRad = 2 * Math.atan((h / 2) / c.f);
    } else {
      c.f = w / hfov; // pixels per radian
      c.vfovRad = h / c.f;
    }
    return c;
  }

  /** World direction into the camera's frame (camera looks along +z). */
  function toCameraFrame (c, x, y, z) {
    // Undo the yaw (turn around y), then undo the pitch (tilt around x).
    var x1 = x * c.cosY - z * c.sinY;
    var z1 = x * c.sinY + z * c.cosY;
    var y2 = y * c.cosP - z1 * c.sinP;
    var z2 = y * c.sinP + z1 * c.cosP;
    return [x1, y2, z2];
  }

  function fromCameraFrame (c, x, y, z) {
    var y1 = y * c.cosP + z * c.sinP;
    var z1 = -y * c.sinP + z * c.cosP;
    return [x * c.cosY + z1 * c.sinY, y1, -x * c.sinY + z1 * c.cosY];
  }

  /**
   * Pixel position (px, py) of a unit direction on the photo, written into out[0], out[1].
   * Returns false when the direction is not on the photo. Pixel centers are at +0.5.
   */
  function project (c, x, y, z, out) {
    // Same as toCameraFrame, written out so the stitch loop doesn't allocate for every pixel.
    var x1 = x * c.cosY - z * c.sinY;
    var z1 = x * c.sinY + z * c.cosY;
    var vy = y * c.cosP - z1 * c.sinP;
    var vz = y * c.sinP + z1 * c.cosP;
    var px, py;
    if (c.projection === 'rectilinear') {
      if (vz <= 1e-6) { return false; }
      px = c.cx + c.f * x1 / vz;
      py = c.cy - c.f * vy / vz;
    } else if (c.projection === 'cylindrical') {
      var r = Math.sqrt(x1 * x1 + vz * vz);
      if (r <= 1e-9) { return false; }
      var theta = Math.atan2(x1, vz);
      if (Math.abs(theta) > c.hfovRad / 2) { return false; }
      px = c.cx + c.f * theta;
      py = c.cy - c.f * vy / r;
    } else {
      px = c.cx + c.f * Math.atan2(x1, vz);
      py = c.cy - c.f * Math.asin(Math.max(-1, Math.min(1, vy)));
    }
    if (px < 0 || py < 0 || px >= c.width || py >= c.height) { return false; }
    out[0] = px;
    out[1] = py;
    return true;
  }

  /** Unit world direction through a photo pixel. */
  function unproject (c, px, py) {
    var x, y, z;
    if (c.projection === 'rectilinear') {
      x = (px - c.cx) / c.f;
      y = (c.cy - py) / c.f;
      z = 1;
    } else if (c.projection === 'cylindrical') {
      var theta = (px - c.cx) / c.f;
      x = Math.sin(theta);
      z = Math.cos(theta);
      y = (c.cy - py) / c.f;
    } else {
      var lon = (px - c.cx) / c.f;
      var lat = (c.cy - py) / c.f;
      x = Math.sin(lon) * Math.cos(lat);
      y = Math.sin(lat);
      z = Math.cos(lon) * Math.cos(lat);
    }
    var len = Math.sqrt(x * x + y * y + z * z);
    return fromCameraFrame(c, x / len, y / len, z / len);
  }

  /** Longitude / latitude in degrees of a unit direction (longitude 0 = the panorama's center). */
  function toLonLat (d) {
    return {
      lon: Math.atan2(d[0], d[2]) / DEG,
      lat: Math.asin(Math.max(-1, Math.min(1, d[1]))) / DEG
    };
  }

  return {
    toCameraFrame: toCameraFrame,
    prepareCamera: prepareCamera,
    project: project,
    unproject: unproject,
    toLonLat: toLonLat
  };
});
