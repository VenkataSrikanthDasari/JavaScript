/**
 * Stitches decoded photos into one equirectangular panorama, using the camera directions from the plan
 * (no feature matching). Works on plain RGBA arrays, so it runs the same in the browser and in Node tests.
 *
 * For each panorama pixel: find the direction it stands for, look it up in every photo that sees that
 * direction (bilinear), and blend the photos with weights that fall off toward each photo's edges
 * ("feathering"), so seams in the overlap fade instead of cutting.
 * The work can be done a band of rows at a time (stitchRows) so the page stays responsive.
 */
define(['./projection'], function (projection) {
  'use strict';

  var DEG = Math.PI / 180;

  /**
   * plan: from stitchPlan.buildPlan. sources[i]: { width, height, data } for plan.cameras[i], at any size
   * (the camera keeps its field of view, so a photo shrunk by plan.cameras[i].scale lines up the same).
   * out: optional { width, height, data } to draw into; must be plan.width x plan.height.
   */
  function createState (plan, sources, out) {
    var W = plan.width;
    var H = plan.height;
    var cams = [];
    for (var i = 0; i < plan.cameras.length; i++) {
      var src = sources[i];
      if (!src || !src.data || src.width < 2 || src.height < 2) { continue; }
      var cam = plan.cameras[i];
      var c = projection.prepareCamera({
        projection: cam.projection, yaw: cam.yaw, pitch: cam.pitch, hfov: cam.hfov,
        width: src.width, height: src.height
      });
      c.src = src;
      var fwd = projection.unproject(c, src.width / 2, src.height / 2);
      c.fx = fwd[0]; c.fy = fwd[1]; c.fz = fwd[2];
      // Quick reject: directions further from the photo's center than its farthest corner.
      var minDot = 1;
      var corners = [[0, 0], [src.width, 0], [0, src.height], [src.width, src.height],
        [src.width / 2, 0], [src.width / 2, src.height], [0, src.height / 2], [src.width, src.height / 2]];
      for (var k = 0; k < corners.length; k++) {
        var d = projection.unproject(c, corners[k][0], corners[k][1]);
        minDot = Math.min(minDot, d[0] * c.fx + d[1] * c.fy + d[2] * c.fz);
      }
      c.cosLimit = c.projection === 'rectilinear' ? Math.max(-1, minDot - 0.02) : -2;
      var pct = (plan.featherPercent === undefined ? 15 : plan.featherPercent) / 100;
      c.featherX = pct > 0 ? Math.max(1, src.width * pct) : 0;
      c.featherY = pct > 0 ? Math.max(1, src.height * pct) : 0;
      cams.push(c);
    }
    var sinLon = new Float64Array(W);
    var cosLon = new Float64Array(W);
    for (var x = 0; x < W; x++) {
      var lon = (plan.lonLeft + (x + 0.5) / W * plan.lonSpan) * DEG;
      sinLon[x] = Math.sin(lon);
      cosLon[x] = Math.cos(lon);
    }
    var sinLat = new Float64Array(H);
    var cosLat = new Float64Array(H);
    for (var y = 0; y < H; y++) {
      var lat = (plan.latTop - (y + 0.5) / H * plan.latSpan) * DEG;
      sinLat[y] = Math.sin(lat);
      cosLat[y] = Math.cos(lat);
    }
    var target = out || { width: W, height: H, data: new Uint8ClampedArray(W * H * 4) };
    if (target.width !== W || target.height !== H) { throw new Error('output-size-mismatch'); }
    return { plan: plan, cams: cams, W: W, H: H, sinLon: sinLon, cosLon: cosLon, sinLat: sinLat, cosLat: cosLat, out: target, filled: 0 };
  }

  /** Draws rows y0 (included) to y1 (excluded). background: [r, g, b] for directions no photo sees. */
  function stitchRows (state, y0, y1, background) {
    var bg = background || [34, 34, 34];
    var W = state.W;
    var cams = state.cams;
    var nc = cams.length;
    var data = state.out.data;
    var tmp = [0, 0];
    var end = Math.min(y1, state.H);
    for (var y = Math.max(0, y0); y < end; y++) {
      var sLat = state.sinLat[y];
      var cLat = state.cosLat[y];
      var row = y * W * 4;
      for (var x = 0; x < W; x++) {
        var dx = cLat * state.sinLon[x];
        var dy = sLat;
        var dz = cLat * state.cosLon[x];
        var r = 0; var g = 0; var b = 0; var wsum = 0;
        for (var i = 0; i < nc; i++) {
          var c = cams[i];
          if (dx * c.fx + dy * c.fy + dz * c.fz < c.cosLimit) { continue; }
          if (!projection.project(c, dx, dy, dz, tmp)) { continue; }
          var px = tmp[0];
          var py = tmp[1];
          var w = 1;
          if (c.featherX) {
            var ex = Math.min(px, c.width - px) / c.featherX;
            var ey = Math.min(py, c.height - py) / c.featherY;
            w = (ex < 1 ? ex : 1) * (ey < 1 ? ey : 1);
            if (w < 1e-4) { w = 1e-4; }
          }
          // Bilinear lookup; pixel centers are at +0.5.
          var src = c.src;
          var sw = src.width;
          var sh = src.height;
          var fxp = px - 0.5;
          var fyp = py - 0.5;
          var x0 = Math.floor(fxp);
          var y0i = Math.floor(fyp);
          var ax = fxp - x0;
          var ay = fyp - y0i;
          var xa = x0 < 0 ? 0 : x0;
          var xb = x0 + 1 >= sw ? sw - 1 : x0 + 1;
          var ya = y0i < 0 ? 0 : y0i;
          var yb = y0i + 1 >= sh ? sh - 1 : y0i + 1;
          var sd = src.data;
          var i00 = (ya * sw + xa) * 4;
          var i10 = (ya * sw + xb) * 4;
          var i01 = (yb * sw + xa) * 4;
          var i11 = (yb * sw + xb) * 4;
          var w00 = (1 - ax) * (1 - ay) * w;
          var w10 = ax * (1 - ay) * w;
          var w01 = (1 - ax) * ay * w;
          var w11 = ax * ay * w;
          r += sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
          g += sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
          b += sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
          wsum += w;
        }
        var o = row + x * 4;
        if (wsum > 0) {
          data[o] = r / wsum;
          data[o + 1] = g / wsum;
          data[o + 2] = b / wsum;
          state.filled++;
        } else {
          data[o] = bg[0];
          data[o + 1] = bg[1];
          data[o + 2] = bg[2];
        }
        data[o + 3] = 255;
      }
    }
    return end;
  }

  /** Whole stitch in one go (tests, small panoramas). */
  function stitch (plan, sources, background) {
    var state = createState(plan, sources);
    stitchRows(state, 0, state.H, background);
    return state.out;
  }

  return {
    createState: createState,
    stitchRows: stitchRows,
    stitch: stitch
  };
});
