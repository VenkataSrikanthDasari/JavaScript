'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'EarthquakeList', 'lib');
const ql = pure(path.join(LIB, 'quakeList'));
const mc = pure(path.join(LIB, 'magnitudeClasses'));
const CLASSES = mc.normalizeClasses(mc.DEFAULT_CLASSES);
const FIELDS = { magnitude: 'mag', title: 'place', time: 'time', depth: 'depth_num', url: 'url', alert: 'alert', tsunami: 'tsunami', magType: 'magType' };
const NOW = Date.UTC(2026, 11, 26, 12, 0, 0);
const H = 3600000;

function feat(oid, mag, place, hoursAgo, extra) {
  return { attributes: Object.assign({ OBJECTID: oid, mag, place, time: hoursAgo === null ? null : NOW - hoursAgo * H, depth_num: 10 }, extra || {}), geometry: { x: oid * 100, y: 0 } };
}

test('toItems reads the fields, classes and cleans links and alerts', () => {
  const items = ql.toItems([
    feat(1, 6.4, '12 km S of Somewhere', 2, { url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us1', alert: 'Yellow', tsunami: 1, magType: 'mww' }),
    feat(2, '2.7', '', 5, { url: 'javascript:alert(1)', alert: 'purple', tsunami: 0 }),
    feat(3, null, 'Nowhere', null)
  ], FIELDS, 'OBJECTID', CLASSES);
  assert.equal(items.length, 3);
  assert.deepEqual([items[0].mag, items[0].classKey, items[0].alert, items[0].tsunami, items[0].magType], [6.4, 'c3', 'yellow', true, 'mww']);
  assert.equal(items[0].url, 'https://earthquake.usgs.gov/earthquakes/eventpage/us1');
  assert.equal(items[0].time, NOW - 2 * H);
  assert.equal(items[0].depth, 10);
  assert.deepEqual([items[1].mag, items[1].title, items[1].url, items[1].alert, items[1].tsunami], [2.7, '', '', '', false]);
  assert.deepEqual([items[2].mag, items[2].classKey, items[2].time], [null, 'unknown', null]);
});

test('toItems skips features without an ID and repeated IDs, and reads attributes in any case', () => {
  const items = ql.toItems([
    { attributes: { objectid: 7, MAG: 3.1 } },
    { attributes: { objectid: 7, MAG: 9 } },
    { attributes: { MAG: 4 } },
    null
  ], { magnitude: 'mag' }, 'OBJECTID', CLASSES);
  assert.equal(items.length, 1);
  assert.equal(items[0].mag, 3.1);
});

test('toTime reads epoch ms, epoch seconds and date strings', () => {
  assert.equal(ql.toTime(1766750400000), 1766750400000);
  assert.equal(ql.toTime(1766750400), 1766750400000);
  assert.equal(ql.toTime('1766750400000'), 1766750400000);
  assert.equal(ql.toTime('2026-12-26T12:00:00Z'), Date.UTC(2026, 11, 26, 12));
  assert.equal(ql.toTime('yesterday-ish'), null);
  assert.equal(ql.toTime(null), null);
});

const ITEMS = ql.toItems([
  feat(1, 6.4, 'Kermadec Islands', 30),
  feat(2, 2.7, 'Central California', 0.5),
  feat(3, 4.5, 'Puerto Rico', 100),
  feat(4, null, 'Unknown magnitude', 1),
  feat(5, 4.5, 'Oklahoma', 3),
  feat(6, 7.1, 'Japan', null)
], FIELDS, 'OBJECTID', CLASSES);

test('filterItems: minimum magnitude leaves out items with no magnitude', () => {
  assert.deepEqual(ql.filterItems(ITEMS, { minMagnitude: '4.5' }).map((i) => i.oid), [1, 3, 5, 6]);
  assert.equal(ql.filterItems(ITEMS, { minMagnitude: '' }).length, 6);
});

test('filterItems: time window leaves out items with no time', () => {
  assert.deepEqual(ql.filterItems(ITEMS, { hoursBack: 24, now: NOW }).map((i) => i.oid), [2, 4, 5]);
  assert.deepEqual(ql.filterItems(ITEMS, { hoursBack: 1, now: NOW }).map((i) => i.oid), [2, 4]);
  assert.equal(ql.filterItems(ITEMS, { hoursBack: 0, now: NOW }).length, 6);
});

test('filterItems: search matches every word in place, magnitude text or type', () => {
  assert.deepEqual(ql.filterItems(ITEMS, { search: 'california' }).map((i) => i.oid), [2]);
  assert.deepEqual(ql.filterItems(ITEMS, { search: '  PUERTO   rico ' }).map((i) => i.oid), [3]);
  assert.deepEqual(ql.filterItems(ITEMS, { search: 'm4.5' }).map((i) => i.oid), [3, 5]);
  assert.deepEqual(ql.filterItems(ITEMS, { search: 'japan oklahoma' }), []);
});

test('filterItems: hidden classes', () => {
  assert.deepEqual(ql.filterItems(ITEMS, { hiddenClasses: { c0: true, unknown: true } }).map((i) => i.oid), [1, 3, 5, 6]);
});

test('sortItems: biggest first, ties by newest, missing magnitude last', () => {
  assert.deepEqual(ql.sortItems(ITEMS, 'magDesc').map((i) => i.oid), [6, 1, 5, 3, 2, 4]);
  assert.deepEqual(ql.sortItems(ITEMS, 'unknown-sort').map((i) => i.oid), [6, 1, 5, 3, 2, 4], 'unknown sort means biggest first');
});

test('sortItems: smallest first, newest first, oldest first', () => {
  assert.deepEqual(ql.sortItems(ITEMS, 'magAsc').map((i) => i.oid), [2, 5, 3, 1, 6, 4]);
  assert.deepEqual(ql.sortItems(ITEMS, 'timeDesc').map((i) => i.oid), [2, 4, 5, 1, 3, 6]);
  assert.deepEqual(ql.sortItems(ITEMS, 'timeAsc').map((i) => i.oid), [3, 1, 5, 4, 2, 6]);
});

test('sortItems does not change the input and breaks full ties by object ID', () => {
  const before = ITEMS.map((i) => i.oid);
  const twins = [{ oid: 9, mag: 5, time: 1 }, { oid: 3, mag: 5, time: 1 }];
  assert.deepEqual(ql.sortItems(twins, 'magDesc').map((i) => i.oid), [3, 9]);
  assert.deepEqual(ITEMS.map((i) => i.oid), before);
});

test('relativeTime', () => {
  assert.equal(ql.relativeTime(NOW - 20000, NOW), 'just now');
  assert.equal(ql.relativeTime(NOW - 12 * 60000, NOW), '12 min ago');
  assert.equal(ql.relativeTime(NOW - 3 * H, NOW), '3 h ago');
  assert.equal(ql.relativeTime(NOW - 47 * H, NOW), '47 h ago');
  assert.equal(ql.relativeTime(NOW - 72 * H, NOW), '3 days ago');
  assert.equal(ql.relativeTime(NOW + 2 * H, NOW), 'in 2 h');
  assert.equal(ql.relativeTime(null, NOW), '');
  assert.equal(ql.relativeTime(NOW - 3 * H, NOW, { hours: 'Std.', agoSuffix: 'her' }), '3 Std. her');
});

test('formatTime and formatDepth', () => {
  assert.equal(ql.formatTime(Date.UTC(2026, 0, 5, 3, 7), true), '2026-01-05 03:07 UTC');
  assert.match(ql.formatTime(Date.UTC(2026, 0, 5, 3, 7), false), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(ql.formatTime(null), '');
  assert.equal(ql.formatDepth(10.04), '10.0 km deep');
  assert.equal(ql.formatDepth(null), '');
});

test('pointOf handles points, multipoints and extents', () => {
  assert.deepEqual(ql.pointOf({ x: 1, y: 2 }), { x: 1, y: 2 });
  assert.deepEqual(ql.pointOf({ points: [[5, 6], [7, 8]] }), { x: 5, y: 6 });
  assert.deepEqual(ql.pointOf({ xmin: 0, ymin: 0, xmax: 10, ymax: 4 }), { x: 5, y: 2 });
  assert.equal(ql.pointOf(null), null);
  assert.equal(ql.pointOf({ paths: [] }), null);
});

test('nearestItem finds the closest item within tolerance', () => {
  assert.equal(ql.nearestItem(ITEMS, { x: 290, y: 5 }, 20).oid, 3);
  assert.equal(ql.nearestItem(ITEMS, { x: 250, y: 0 }, 20), null);
  assert.equal(ql.nearestItem(ITEMS, { x: 250, y: 0 }, 60).oid, 2, 'tie: first in order');
  assert.equal(ql.nearestItem(ITEMS, null, 60), null);
});

test('indexOfOid compares as text; htmlEscape escapes markup', () => {
  assert.equal(ql.indexOfOid(ITEMS, '3'), 2);
  assert.equal(ql.indexOfOid(ITEMS, 99), -1);
  assert.equal(ql.htmlEscape('<a href="x">&\'</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
  assert.equal(ql.htmlEscape(null), '');
});
