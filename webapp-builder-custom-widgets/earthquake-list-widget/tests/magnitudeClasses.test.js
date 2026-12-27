'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const mc = pure(path.join(__dirname, '..', 'EarthquakeList', 'lib', 'magnitudeClasses'));
const CLASSES = mc.normalizeClasses(mc.DEFAULT_CLASSES);

test('default classes: five classes with bounds 3, 4.5, 6, 7 and an open top', () => {
  assert.deepEqual(CLASSES.map((c) => [c.key, c.min, c.max]), [
    ['c0', null, 3], ['c1', 3, 4.5], ['c2', 4.5, 6], ['c3', 6, 7], ['c4', 7, null]
  ]);
  assert.deepEqual(CLASSES.map((c) => c.label), ['Minor', 'Light', 'Moderate', 'Strong', 'Major']);
  const sizes = CLASSES.map((c) => c.size);
  assert.deepEqual(sizes, sizes.slice().sort((a, b) => a - b), 'icons grow with magnitude');
});

test('classify: a magnitude on a bound goes to the upper class', () => {
  const key = (m) => mc.classify(m, CLASSES).key;
  assert.equal(key(-0.8), 'c0');
  assert.equal(key(2.99), 'c0');
  assert.equal(key(3), 'c1');
  assert.equal(key(4.49), 'c1');
  assert.equal(key(4.5), 'c2');
  assert.equal(key(6), 'c3');
  assert.equal(key(6.99), 'c3');
  assert.equal(key(7), 'c4');
  assert.equal(key(9.5), 'c4');
  assert.equal(key('5.1'), 'c2', 'text numbers are read');
  assert.equal(key('5,1'), 'c2', 'decimal comma is read');
});

test('classify: missing or junk magnitude is the unknown class', () => {
  for (const v of [null, undefined, '', 'abc', NaN]) {
    assert.equal(mc.classify(v, CLASSES), mc.UNKNOWN_CLASS, String(v));
  }
});

test('normalizeClasses: sorts, drops duplicates, keeps one open top class, fixes colors and sizes', () => {
  const out = mc.normalizeClasses([
    { label: 'Big', max: null, color: 'red', size: 99 },
    { label: 'Small', max: '2.5', color: '#abc', size: 4 },
    { label: 'Dup', max: 2.5, color: '#000000' },
    { label: '', max: 5 },
    { label: 'Second top', max: '' }
  ]);
  assert.deepEqual(out.map((c) => c.max), [2.5, 5, null]);
  assert.equal(out[0].label, 'Small');
  assert.equal(out[0].color, '#aabbcc', 'short hex expanded');
  assert.equal(out[0].size, 10, 'size clamped up');
  assert.equal(out[1].label, 'M 2.5 - 5.0', 'empty label becomes the range');
  assert.equal(out[2].label, 'Big');
  assert.match(out[2].color, /^#[0-9a-f]{6}$/, 'bad color replaced by a default');
  assert.equal(out[2].size, 48, 'size clamped down');
  assert.equal(out[2].min, 5);
});

test('normalizeClasses: nothing usable falls back to the defaults; no top class gets one added', () => {
  assert.equal(mc.normalizeClasses([]).length, 5);
  assert.equal(mc.normalizeClasses('nope').length, 5);
  const out = mc.normalizeClasses([{ label: 'A', max: 4 }]);
  assert.deepEqual(out.map((c) => c.max), [4, null]);
  assert.equal(out[1].label, 'M 4.0+');
});

test('rangeLabel', () => {
  assert.equal(mc.rangeLabel({ min: null, max: 3 }), 'M < 3.0');
  assert.equal(mc.rangeLabel({ min: 3, max: 4.5 }), 'M 3.0 - 4.5');
  assert.equal(mc.rangeLabel({ min: 7, max: null }), 'M 7.0+');
});

test('iconSvg: circle in the class color and size, magnitude inside, fixed box', () => {
  const svg = mc.iconSvg(6.04, CLASSES[3], 40);
  assert.match(svg, /^<svg [^>]*width="40" height="40"/);
  assert.match(svg, /fill="#e8471c"/);
  assert.match(svg, /r="14.25"/, 'radius from size 30');
  assert.match(svg, />6\.0<\/text>/);
  assert.match(mc.iconSvg(null, mc.UNKNOWN_CLASS, 40), />\?<\/text>/);
  // The box grows to fit a class bigger than the box asked for.
  assert.match(mc.iconSvg(8, { size: 46, color: '#000' }, 20), /width="48"/);
});

test('iconSvg: a bad color in a hand-made class never reaches the markup', () => {
  const svg = mc.iconSvg(5, { size: 20, color: '"/><script>x</script>' }, 30);
  assert.ok(!/script/.test(svg));
  assert.match(svg, /fill="#9e9e9e"/);
});

test('iconDataUrl is an encoded SVG', () => {
  const url = mc.iconDataUrl(4.2, CLASSES[1], 30);
  assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,%3Csvg'));
  assert.match(decodeURIComponent(url.split(',')[1]), /4\.2/);
});

test('textColorFor picks the more readable of black and white', () => {
  assert.equal(mc.textColorFor('#ffffff'), '#1a1a1a');
  assert.equal(mc.textColorFor('#000000'), '#ffffff');
  assert.equal(mc.textColorFor('#f2c200'), '#1a1a1a');
  assert.equal(mc.textColorFor('#b3001b'), '#ffffff');
  assert.equal(mc.textColorFor('junk'), '#ffffff');
});

test('legendCounts counts per class and adds unknown only when present', () => {
  const items = [{ classKey: 'c0' }, { classKey: 'c0' }, { classKey: 'c4' }];
  const counts = mc.legendCounts(items, CLASSES);
  assert.deepEqual(counts.map((e) => e.count), [2, 0, 0, 0, 1]);
  const withUnknown = mc.legendCounts(items.concat([{ classKey: 'unknown' }]), CLASSES);
  assert.equal(withUnknown.length, 6);
  assert.equal(withUnknown[5].cls, mc.UNKNOWN_CLASS);
});

test('rendererBreaks put a value on a bound in the upper class, whichever end is inclusive', () => {
  const breaks = mc.rendererBreaks(CLASSES);
  const pick = (v, inclusiveMax) => breaks.findIndex((b) => (inclusiveMax ? (v > b.minValue && v <= b.maxValue) : (v >= b.minValue && v < b.maxValue)));
  for (const inclusiveMax of [false, true]) {
    assert.equal(pick(2.9, inclusiveMax), 0);
    assert.equal(pick(3, inclusiveMax), 1);
    assert.equal(pick(4.5, inclusiveMax), 2);
    assert.equal(pick(7, inclusiveMax), 4);
    assert.equal(pick(9.9, inclusiveMax), 4);
    assert.equal(pick(-1, inclusiveMax), 0);
  }
  assert.deepEqual(breaks.map((b) => b.color), CLASSES.map((c) => c.color));
});
