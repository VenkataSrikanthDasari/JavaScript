'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lib } = require('./amd');
const vm = lib('viewMath');

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('yaw wraps into (-180, 180] and pitch is clamped', () => {
  close(vm.normalizeYaw(190), -170);
  close(vm.normalizeYaw(-180), 180);
  close(vm.normalizeYaw(540), 180);
  assert.equal(vm.normalizeYaw(NaN), 0);
  assert.equal(vm.clampPitch(120), vm.MAX_PITCH);
  assert.equal(vm.clampPitch(-120), -vm.MAX_PITCH);
});

test('zoom limits are put in order and bounded', () => {
  assert.deepEqual(vm.normalizeFovLimits(120, 20), { min: 20, max: 120 });
  assert.deepEqual(vm.normalizeFovLimits(1, 400), { min: 10, max: 150 });
  const l = vm.normalizeFovLimits(30, 110);
  assert.equal(vm.applyZoom({ yaw: 0, pitch: 0, fov: 100 }, 2, l).fov, 110);
  assert.equal(vm.applyZoom({ yaw: 0, pitch: 0, fov: 40 }, 0.1, l).fov, 30);
});

test('screen center looks along the view, and maps to the right texture spot', () => {
  const d = vm.screenToDirection(0, 0, { yaw: 90, pitch: 0, fov: 75 }, 1.5);
  close(d.x, 1); close(d.y, 0); close(d.z, 0, 1e-12);
  const uv = vm.directionToUv(d);
  close(uv.u, 0.75); close(uv.v, 0.5);
  const up = vm.directionToUv(vm.screenToDirection(0, 0, { yaw: 0, pitch: 45, fov: 75 }, 1));
  close(up.v, 0.25);
});

test('uvInCrop handles a crop that wraps past the right edge', () => {
  const crop = { left: 0.9, top: 0.25, width: 0.2, height: 0.5 };
  const inside = vm.uvInCrop(0.95, 0.5, crop);
  close(inside.u, 0.25); close(inside.v, 0.5);
  const wrapped = vm.uvInCrop(0.05, 0.5, crop);
  close(wrapped.u, 0.75);
  assert.equal(vm.uvInCrop(0.5, 0.5, crop), null);
  assert.equal(vm.uvInCrop(0.95, 0.1, crop), null);
});

test('drag, keys, wheel and auto-turn', () => {
  const l = vm.normalizeFovLimits(30, 110);
  const v = { yaw: 0, pitch: 0, fov: 60 };
  const dragged = vm.applyDrag(v, 100, -50, 600);
  close(dragged.yaw, -10); close(dragged.pitch, -5);
  assert.equal(vm.applyKey(v, 'ArrowRight', l, v, true).yaw, 15);
  assert.equal(vm.applyKey(v, 'x', l, v), null);
  assert.deepEqual(vm.applyKey({ yaw: 30, pitch: 10, fov: 40 }, 'Home', l, v), v);
  assert.ok(vm.wheelFactor(100) > 1 && vm.wheelFactor(-100) < 1);
  close(vm.applyAutoRotate(v, 10, 50).yaw, 0.5);
  close(vm.applyAutoRotate(v, 10, 5000).yaw, 1); // capped at 100 ms
});

test('textures larger than the GPU limit are scaled down keeping their shape', () => {
  assert.deepEqual(vm.fitTextureSize(16384, 8192, 8192), { width: 8192, height: 4096, scaled: true });
  assert.deepEqual(vm.fitTextureSize(4000, 2000, 8192), { width: 4000, height: 2000, scaled: false });
});
