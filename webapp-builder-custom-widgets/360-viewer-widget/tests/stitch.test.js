'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lib } = require('./amd');
const P = lib('projection');
const SP = lib('stitchPlan');
const SC = lib('stitchCore');

const DEG = Math.PI / 180;
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

// A smooth "scene" around the camera position: color as a function of direction.
const scene = (lon, lat) => [
  128 + 100 * Math.sin(lon * DEG * 3),
  128 + 100 * Math.cos(lat * DEG * 4),
  128 + 80 * Math.sin((lon + lat) * DEG * 2)
];

/** A photo of the scene, as a camera with these settings would take it. */
function photo (cam) {
  const c = P.prepareCamera(cam);
  const data = new Uint8ClampedArray(cam.width * cam.height * 4);
  for (let y = 0; y < cam.height; y++) {
    for (let x = 0; x < cam.width; x++) {
      const ll = P.toLonLat(P.unproject(c, x + 0.5, y + 0.5));
      const col = scene(ll.lon, ll.lat);
      const o = (y * cam.width + x) * 4;
      data[o] = col[0]; data[o + 1] = col[1]; data[o + 2] = col[2]; data[o + 3] = 255;
    }
  }
  return { width: cam.width, height: cam.height, data };
}

/** Mean color error between a stitched panorama and the scene, over pixels a photo covered. */
function error (plan, out) {
  let err = 0; let n = 0; let empty = 0;
  for (let y = 0; y < plan.height; y++) {
    for (let x = 0; x < plan.width; x++) {
      const o = (y * plan.width + x) * 4;
      if (out.data[o] === 34 && out.data[o + 1] === 34 && out.data[o + 2] === 34) { empty++; continue; }
      const lon = plan.lonLeft + (x + 0.5) / plan.width * plan.lonSpan;
      const lat = plan.latTop - (y + 0.5) / plan.height * plan.latSpan;
      const col = scene(lon, lat);
      err += Math.abs(out.data[o] - col[0]) + Math.abs(out.data[o + 1] - col[1]) + Math.abs(out.data[o + 2] - col[2]);
      n += 3;
    }
  }
  return { mean: err / n, emptyShare: empty / (plan.width * plan.height) };
}

function roundTrip (images, settings, photoSettings) {
  const plan = SP.buildPlan(images, settings);
  const sources = plan.cameras.map(c => photo(Object.assign({ projection: c.projection, yaw: c.yaw, pitch: c.pitch, hfov: c.hfov, width: c.width, height: c.height }, photoSettings || {})));
  return { plan, out: SC.stitch(plan, sources), sources };
}

test('project and unproject undo each other for every camera model', () => {
  for (const projection of ['rectilinear', 'cylindrical', 'equirect']) {
    const c = P.prepareCamera({ projection, yaw: 130, pitch: -20, hfov: 90, width: 640, height: 480 });
    for (const [px, py] of [[10, 10], [320, 240], [600, 400], [100, 470]]) {
      const d = P.unproject(c, px, py);
      const out = [0, 0];
      assert.ok(P.project(c, d[0], d[1], d[2], out), projection);
      close(out[0], px, 1e-6); close(out[1], py, 1e-6);
    }
  }
});

test('photos are spread evenly from startYaw, clockwise or not, with an automatic field of view', () => {
  const imgs = [1, 2, 3, 4].map(i => ({ name: 'p' + i, width: 400, height: 300 }));
  const placed = SP.placeCameras(imgs, Object.assign({}, SP.DEFAULTS, { startYaw: 10 }));
  assert.deepEqual(placed.cameras.map(c => c.yaw), [10, 100, -170, -80]);
  close(placed.cameras[0].hfov, 108); // 90 + 20%
  const ccw = SP.placeCameras(imgs, Object.assign({}, SP.DEFAULTS, { clockwise: false }));
  assert.deepEqual(ccw.cameras.map(c => c.yaw), [0, -90, 180, 90]);
  assert.equal(SP.autoHfov(2, 20, 'rectilinear'), 170);
});

test('directions from a manifest or names win; a partial set falls back to even steps with a warning', () => {
  const imgs = [{ name: 'a', width: 4, height: 3, yaw: 200 }, { name: 'b', width: 4, height: 3, yaw: 20 }];
  assert.deepEqual(SP.placeCameras(imgs, SP.DEFAULTS).cameras.map(c => c.yaw), [-160, 20]);
  const partial = SP.placeCameras([imgs[0], { name: 'c', width: 4, height: 3 }], SP.DEFAULTS);
  assert.deepEqual(partial.cameras.map(c => c.yaw), [0, 180]);
  assert.deepEqual(partial.warnings, ['some-directions-missing']);
});

test('six ordinary photos round the circle stitch back into the scene', () => {
  const imgs = [0, 1, 2, 3, 4, 5].map(i => ({ name: 'IMG_' + i, width: 400, height: 300 }));
  const { plan, out } = roundTrip(imgs, { projection: 'rectilinear', hfov: 80 });
  assert.equal(plan.crop.left, 0);
  assert.equal(plan.crop.width, 1);
  assert.deepEqual(plan.warnings, []);
  close(plan.latTop, -plan.latTop + plan.latSpan, 0.5); // symmetric band about the horizon
  const e = error(plan, out);
  assert.ok(e.mean < 1.5, 'mean error ' + e.mean);
  assert.ok(e.emptyShare < 0.06, 'empty ' + e.emptyShare);
});

test('feathering hides a brightness step between photos', () => {
  const imgs = [0, 1, 2, 3].map(i => ({ name: 'p' + i, width: 200, height: 200 }));
  const plan = SP.buildPlan(imgs, { hfov: 110, featherPercent: 25, outputWidth: 720 });
  const sources = plan.cameras.map((c, i) => {
    const data = new Uint8ClampedArray(200 * 200 * 4).fill(i % 2 ? 200 : 100);
    return { width: 200, height: 200, data };
  });
  const out = SC.stitch(plan, sources);
  const row = Math.floor(plan.height / 2);
  let maxJump = 0;
  for (let x = 1; x < plan.width; x++) {
    maxJump = Math.max(maxJump, Math.abs(out.data[(row * plan.width + x) * 4] - out.data[(row * plan.width + x - 1) * 4]));
  }
  assert.ok(maxJump < 10, 'largest step between neighbouring pixels ' + maxJump);
  const hard = SC.stitch(Object.assign({}, plan, { featherPercent: 0 }), sources);
  let hardJump = 0;
  for (let x = 1; x < plan.width; x++) {
    hardJump = Math.max(hardJump, Math.abs(hard.data[(row * plan.width + x) * 4] - hard.data[(row * plan.width + x - 1) * 4]));
  }
  assert.ok(hardJump >= 40, 'without feathering the overlap averages into hard steps: ' + hardJump);
});

test('a ring tilted up plus one down covers more of the sphere', () => {
  const imgs = [];
  for (let i = 0; i < 6; i++) imgs.push({ name: 'u' + i, width: 300, height: 300, yaw: i * 60, pitch: 30, hfov: 90 });
  for (let i = 0; i < 6; i++) imgs.push({ name: 'd' + i, width: 300, height: 300, yaw: i * 60 + 30, pitch: -30, hfov: 90 });
  const { plan, out } = roundTrip(imgs, { outputWidth: 1024 });
  assert.ok(plan.latTop > 70 && plan.latTop - plan.latSpan < -70, `lat ${plan.latTop} .. ${plan.latTop - plan.latSpan}`);
  assert.ok(error(plan, out).mean < 2);
});

test('a camera looking straight up covers the pole and the whole circle', () => {
  const imgs = [{ name: 'zenith', width: 300, height: 300, yaw: 0, pitch: 90, hfov: 100 }];
  const plan = SP.buildPlan(imgs, { outputWidth: 512 });
  close(plan.latTop, 90, 0.5);
  assert.equal(plan.crop.width, 1);
});

test('photos that cover only part of the circle get a matching crop', () => {
  const imgs = [0, 1, 2].map(i => ({ name: 'p' + i, width: 300, height: 200, yaw: -40 + i * 40, hfov: 60 }));
  const { plan, out } = roundTrip(imgs, { outputWidth: 1440 });
  assert.ok(plan.warnings.includes('not-full-circle'));
  close(plan.lonSpan, 140, 1.5);   // -70 .. 70
  close(plan.lonLeft, -70, 1);
  assert.ok(error(plan, out).mean < 2);
});

test('a partial crop that crosses the back (180 degrees) wraps', () => {
  const imgs = [0, 1].map(i => ({ name: 'p' + i, width: 300, height: 200, yaw: 160 + i * 40, hfov: 60 }));
  const plan = SP.buildPlan(imgs, { outputWidth: 1440 });
  close(plan.lonLeft, 130, 1);
  close(plan.lonSpan, 100, 1.5);
  assert.ok(plan.crop.left + plan.crop.width > 1, 'crop runs past the right edge and wraps');
});

test('cylindrical strips and equirectangular slices stitch back too', () => {
  for (const projection of ['cylindrical', 'equirect']) {
    const imgs = [0, 1, 2, 3].map(i => ({ name: 'p' + i, width: 300, height: 260 }));
    const { plan, out } = roundTrip(imgs, { projection, outputWidth: 1200 });
    assert.ok(error(plan, out).mean < 2, projection);
    assert.equal(plan.crop.width, 1, projection);
  }
});

test('the panorama size follows the photos, the settings, the GPU limit and the pixel budget', () => {
  const imgs = [0, 1, 2, 3, 4, 5].map(i => ({ name: 'p' + i, width: 4000, height: 3000 }));
  assert.equal(SP.buildPlan(imgs, {}).fullWidth, 8192);                      // capped by maxOutputWidth
  assert.equal(SP.buildPlan(imgs, { maxOutputWidth: 4096 }).fullWidth, 4096);
  assert.equal(SP.buildPlan(imgs, { outputWidth: 3000 }).fullWidth, 3000);
  assert.ok(SP.buildPlan(imgs, { maxTextureSize: 2048 }).width <= 2048);
  const budget = SP.buildPlan(imgs, { maxPixels: 1000000 });
  assert.ok(budget.width * budget.height <= 1000000 * 1.01);
  const small = [0, 1, 2, 3].map(i => ({ name: 'p' + i, width: 640, height: 480 }));
  const sharp = SP.buildPlan(small, {});
  // 640 px across 108 degrees: about 4 px per degree at the photo's center, so about 1460 px round.
  assert.ok(sharp.fullWidth > 1300 && sharp.fullWidth < 1700, 'matches the photos: ' + sharp.fullWidth);
  // Big photos are shrunk before stitching to about the panorama's sharpness.
  const plan = SP.buildPlan(imgs, { outputWidth: 2048 });
  assert.ok(plan.cameras[0].scale < 0.5);
});

test('stitching in bands gives the same panorama as in one go', () => {
  const imgs = [0, 1, 2, 3].map(i => ({ name: 'p' + i, width: 160, height: 120 }));
  const plan = SP.buildPlan(imgs, { hfov: 110, outputWidth: 512 });
  const sources = plan.cameras.map(c => photo({ projection: c.projection, yaw: c.yaw, pitch: c.pitch, hfov: c.hfov, width: 160, height: 120 }));
  const whole = SC.stitch(plan, sources);
  const state = SC.createState(plan, sources);
  let y = 0;
  while (y < plan.height) y = SC.stitchRows(state, y, y + 7);
  assert.deepEqual(Buffer.from(state.out.data), Buffer.from(whole.data));
  // Shrunk photos line up the same (only softer).
  const half = plan.cameras.map(c => photo({ projection: c.projection, yaw: c.yaw, pitch: c.pitch, hfov: c.hfov, width: 80, height: 60 }));
  assert.ok(error(plan, SC.stitch(plan, half)).mean < 3);
});

test('a missing source photo is skipped, not fatal', () => {
  const imgs = [0, 1, 2].map(i => ({ name: 'p' + i, width: 100, height: 100 }));
  const plan = SP.buildPlan(imgs, { hfov: 130, outputWidth: 360 });
  const sources = [photo({ projection: 'rectilinear', yaw: 0, pitch: 0, hfov: 130, width: 100, height: 100 }), null, undefined];
  const out = SC.stitch(plan, sources);
  assert.equal(out.width, plan.width);
});

test('panoramaCrop: whole sphere, band, partial with a direction, and a photo that is not 360', () => {
  assert.deepEqual(SP.panoramaCrop(8000, 4000).crop, { left: 0, top: 0, width: 1, height: 1 });
  const band = SP.panoramaCrop(8000, 2000).crop;
  close(band.height, 0.5); close(band.top, 0.25);
  const partial = SP.panoramaCrop(3000, 1000, { hfov: 120, yaw: 90 }).crop;
  close(partial.left, 0.5 + 30 / 360); close(partial.width, 1 / 3); close(partial.height, 40 / 180);
  const r = SP.panoramaCrop(4000, 3000);
  assert.deepEqual(r.warnings, ['not-360']);
  assert.equal(r.crop.height, 1);
  close(SP.panoramaCrop(8000, 2000, { hfov: 360, vfov: 120 }).crop.height, 120 / 180);
});
