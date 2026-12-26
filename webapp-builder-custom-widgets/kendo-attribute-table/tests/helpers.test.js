'use strict';
// geometryUtils, configUtils and selectionUtils.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const geo = pure(path.join(LIB, 'geometryUtils'));
const cfgU = pure(path.join(LIB, 'configUtils'));
const sel = pure(path.join(LIB, 'selectionUtils'));

test('zoom plan: one point centers at the zoom scale', () => {
  assert.deepEqual(geo.zoomPlan([{ x: 5, y: 6 }], { zoomScale: 2400 }), { kind: 'point', x: 5, y: 6, scale: 2400 });
  assert.deepEqual(geo.zoomPlan([{ x: 5, y: 6 }, { x: 5, y: 6 }], {}), { kind: 'point', x: 5, y: 6, scale: 0 });
  assert.equal(geo.zoomPlan([], {}), null);
  assert.equal(geo.zoomPlan([null, {}], {}), null);
});

test('zoom plan: shapes get an expanded extent; straight lines get some width', () => {
  const p = geo.zoomPlan([{ paths: [[[0, 0], [100, 0]]] }, { rings: [[[0, 50], [20, 50], [20, 100], [0, 50]]] }], { expandFactor: 2 });
  assert.equal(p.kind, 'extent');
  assert.deepEqual([p.xmin, p.ymin, p.xmax, p.ymax], [-50, -50, 150, 150]);
  const ns = geo.zoomPlan([{ paths: [[[10, 0], [10, 1000]]] }], { expandFactor: 1 });
  assert.ok(ns.xmax - ns.xmin > 0);
  assert.deepEqual(geo.extentOf({ points: [[1, 2], [3, -4]] }), { xmin: 1, ymin: -4, xmax: 3, ymax: 2 });
  assert.deepEqual(geo.extentOf({ xmin: 1, ymin: 2, xmax: 3, ymax: 4 }), { xmin: 1, ymin: 2, xmax: 3, ymax: 4 });
});

test('shape kinds and pixel offset', () => {
  assert.equal(geo.shapeKind({ x: 1, y: 2 }), 'point');
  assert.equal(geo.shapeKind({ paths: [] }), 'polyline');
  assert.equal(geo.shapeKind({ rings: [] }), 'polygon');
  assert.equal(geo.shapeKind({ points: [] }), 'point');
  assert.equal(geo.pixelOffset({ xmin: 0, xmax: 1000 }, 500), 2);
  assert.equal(geo.pixelOffset(null, 500), 0);
});

test('config defaults fill every key', () => {
  const c = cfgU.normalizeConfig({});
  assert.equal(c.pageSize, 50);
  assert.deepEqual(c.pageSizes, [25, 50, 100, 250]);
  assert.equal(c.scrollMode, 'paging');
  assert.equal(c.kendo.licenseScriptUrl, '');
  assert.match(c.kendo.scriptUrl, /kendo\.all\.min\.js$/);
  assert.equal(c.kendo.reuseLoaded, true);
  assert.equal(c.highlightColor, '#00b4ff');
  assert.deepEqual(c.layers, []);
});

test('config cleaning: bad URLs dropped, numbers clamped, page size added to the choices', () => {
  const c = cfgU.normalizeConfig({
    kendo: { scriptUrl: 'javascript:alert(1)', licenseScriptUrl: 'widgets/KendoAttributeTable/telerik-license.js', cssUrls: 'https://a/x.css\n\ndata:text/css,x\nhttps://a/x.css\n//cdn/y.css' },
    pageSize: '75', pageSizes: [25, 'x', 100], maxExportRecords: -5, scrollMode: 'virtual', highlightColor: 'red',
    layers: [{ layerId: 'L1', fields: ['A', { name: 'B', alias: 'Bee', visible: false }, { name: 'a' }], searchFields: ['A', 'A', ''] }, { layerId: '' }]
  });
  assert.equal(c.kendo.scriptUrl, '');
  assert.equal(c.kendo.licenseScriptUrl, 'widgets/KendoAttributeTable/telerik-license.js');
  assert.deepEqual(c.kendo.cssUrls, ['https://a/x.css', '//cdn/y.css']);
  assert.equal(c.pageSize, 75);
  assert.deepEqual(c.pageSizes, [25, 75, 100]);
  assert.equal(c.maxExportRecords, 1);
  assert.equal(c.scrollMode, 'virtual');
  assert.equal(c.highlightColor, '#00b4ff');
  assert.equal(c.layers.length, 1);
  assert.deepEqual(c.layers[0].fields, [{ name: 'A', alias: '', visible: true }, { name: 'B', alias: 'Bee', visible: false }]);
  assert.deepEqual(c.layers[0].searchFields, ['A']);
});

test('selection: a plain click replaces, a modifier click keeps other pages', () => {
  // Selected: 1, 2 (page 1) and 30 (page 3). Now on page 1 (IDs 1-5).
  const prev = [1, 2, 30];
  const page = [1, 2, 3, 4, 5];
  assert.deepEqual(sel.mergeSelection(prev, page, [4], false), [4]);
  assert.deepEqual(sel.mergeSelection(prev, page, [1, 2, 4], true), [30, 1, 2, 4]);
  assert.deepEqual(sel.mergeSelection(prev, page, [2], true), [30, 2]);
  assert.deepEqual(sel.onPage(prev, page), [1, 2]);
  assert.deepEqual(sel.toIdList(['3', 3, null, '', 4]), [3, 4]);
  assert.equal(sel.sameIds([1, 2], [2, 1]), true);
  assert.equal(sel.sameIds([1, 2], [1]), false);
});
