'use strict';
/*
 * Drives the real Widget.js in a jsdom page, with stand-ins for Dojo, jimu, the
 * ArcGIS API 3.x and a fake jQuery + Kendo UI (see harness/amd.js), against fake
 * feature services. It checks what the widget asks the services for and what it
 * does with the answers. It does not prove that the real Kendo Grid or the real
 * ArcGIS API behave like the stand-ins.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const H = require('./harness/amd');

const W = path.join(__dirname, '..', 'KendoAttributeTable');
const PIPE_URL = 'https://gis.example.com/arcgis/rest/services/Pipeline/FeatureServer/0';
const VALVE_URL = 'https://gis.example.com/arcgis/rest/services/Legacy/MapServer/3';
const INSP_URL = 'https://gis.example.com/arcgis/rest/services/Pipeline/FeatureServer/5';

const flush = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

const PIPE_FIELDS = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID' },
  { name: 'LINE_NAME', type: 'esriFieldTypeString', alias: 'Line <b>name</b>' },
  { name: 'DIAMETER', type: 'esriFieldTypeDouble', alias: 'Diameter' },
  { name: 'STATUS', type: 'esriFieldTypeString', alias: 'Status', domain: { codedValues: [{ code: 'ACT', name: 'Active' }, { code: 'ABD', name: 'Abandoned' }] } },
  { name: 'INSTALL_DATE', type: 'esriFieldTypeDate', alias: 'Installed' },
  { name: 'SHAPE', type: 'esriFieldTypeGeometry' }
];

function pipeFeatures() {
  return Array.from({ length: 12 }, (_, i) => ({
    attributes: { OBJECTID: i + 1, LINE_NAME: 'Line ' + (i + 1), DIAMETER: 4 + i, STATUS: i % 3 ? 'ACT' : 'ABD', INSTALL_DATE: Date.UTC(2000 + i, 0, 1) },
    geometry: { type: 'polyline', paths: [[[i * 100, 0], [i * 100 + 50, 40]]] }
  }));
}

function setup(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const K = H.makeKendo();
  dom.window.jQuery = K.jQuery;
  dom.window.kendo = K.kendo;
  if (opts.jszip !== false) dom.window.JSZip = function () {};
  const clicks = [];
  dom.window.HTMLAnchorElement.prototype.click = function () { clicks.push({ href: this.href, download: this.download }); };

  const log = [];
  const services = {
    [PIPE_URL]: { features: pipeFeatures(), delay: opts.pipeDelay },
    [VALVE_URL]: { features: Array.from({ length: 7 }, (_, i) => ({ attributes: { OBJECTID: 101 + i, VALVE_ID: 'V-' + (i + 1) }, geometry: { type: 'point', x: 10 * i, y: 5 } })) },
    [INSP_URL]: { features: [{ attributes: { OBJECTID: 1, NOTE: 'ok' } }] }
  };
  const map = H.makeMap();
  const pipeLayer = H.makeSelectableLayer({
    id: 'pipes_fl', url: PIPE_URL, name: 'Pipelines', objectIdField: 'OBJECTID', geometryType: 'esriGeometryPolyline',
    fields: PIPE_FIELDS, advancedQueryCapabilities: { supportsPagination: true }, maxRecordCount: 1000,
    getDefinitionExpression: () => opts.defExp || ''
  });
  map.registerLayer(pipeLayer);
  const valveLayer = {
    url: VALVE_URL, name: 'Valves', objectIdField: 'OBJECTID', geometryType: 'esriGeometryPoint', maxRecordCount: 5,
    fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'VALVE_ID', type: 'esriFieldTypeString' }]
  };
  const inspTable = { url: INSP_URL, name: 'Inspections', objectIdField: 'OBJECTID', fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'NOTE', type: 'esriFieldTypeString' }], advancedQueryCapabilities: { supportsPagination: true } };
  const brokenLayer = { name: 'Basemap tiles' };   // no fields: not offered

  const stubs = Object.assign(H.makeDojo(document), H.makeEsri(services, log), {
    'jimu/BaseWidget': H.makeBase('BaseWidget'),
    'jimu/BaseWidgetSetting': H.makeBase('BaseWidgetSetting'),
    'jimu/LayerInfos/LayerInfos': H.makeLayerInfos([
      { id: 'Pipes_1', title: 'Pipelines', layerObject: pipeLayer, filter: opts.infoFilter },
      { id: 'Valves_2', title: 'Valves', layerObject: valveLayer, parent: 'Legacy' },
      { id: 'Tiles_3', title: 'Tiles', layerObject: brokenLayer }
    ], [{ id: 'Insp_9', title: 'Inspections', layerObject: inspTable }])
  });
  return { dom, K, log, services, map, pipeLayer, clicks, loader: H.createLoader(stubs) };
}

async function openWidget(env, config) {
  const Widget = env.loader.load(path.join(W, 'Widget.js'));
  const nls = env.loader.load(path.join(W, 'nls', 'strings.js')).root;
  const base = JSON.parse(fs.readFileSync(path.join(W, 'config.json'), 'utf8'));
  const w = new Widget({ id: 'kat1', map: env.map, nls, config: Object.assign(base, { searchDelayMs: 0, extentDelayMs: 0 }, config || {}) });
  H.renderTemplate(document, w, fs.readFileSync(path.join(W, 'Widget.html'), 'utf8'));
  w.postCreate();
  w.startup();
  w.onOpen();
  await flush();
  return w;
}

const ofOp = (log, op, url) => log.filter((l) => l.op === op && (!url || l.url === url));
const grid = (env) => env.K.grids[env.K.grids.length - 1];

test('opens: layer list, Kendo theme, grid columns and the first page from the service', async () => {
  const env = setup({ defExp: "REGION = 'N'" });
  const w = await openWidget(env);
  const opts = [...w.layerSelect.options].map((o) => o.textContent);
  assert.deepEqual(opts, ['Pipelines', 'Valves', 'Inspections']);
  assert.equal(w.layerSelect.disabled, false);
  assert.equal(document.querySelectorAll('link[rel=stylesheet]').length, 1);

  const g = grid(env);
  assert.deepEqual(g.columns.map((c) => c.title), ['OBJECTID', 'Line &lt;b&gt;name&lt;/b&gt;', 'Diameter', 'Status', 'Installed']);
  assert.equal(g.columns[0].hidden, false);
  assert.deepEqual(g.columns[3].values, [{ text: 'Active', value: 'ACT' }, { text: 'Abandoned', value: 'ABD' }]);
  assert.equal(g.options.selectable, 'multiple, row');
  assert.equal(g.options.pageable.pageSizes.length, 4);
  assert.ok(g.options.columnMenu && g.options.filterable && g.options.sortable);
  assert.equal(g.dataSource.options.serverPaging, true);
  assert.equal(g.dataSource.options.serverFiltering, true);
  assert.equal(g.dataSource.options.serverSorting, true);

  const page = ofOp(env.log, 'features', PIPE_URL)[0];
  assert.equal(page.where, "REGION = 'N'");
  assert.deepEqual(page.orderByFields, ['OBJECTID ASC']);
  assert.equal(page.start, 0);
  assert.equal(page.num, 50);
  assert.equal(page.returnGeometry, false);
  assert.equal(ofOp(env.log, 'count', PIPE_URL).length, 1);
  assert.equal(g.dataSource.view().length, 12);
  assert.ok(g.dataSource.view()[0].f4 instanceof Date);
  assert.equal(w.statusNode.textContent, '12 rows.');
});

test('the layer filter from jimu (getFilter) is used when there is one', async () => {
  const env = setup({ infoFilter: () => 'DIAMETER > 6' });
  await openWidget(env, { layers: [{ layerId: 'Pipes_1', where: "STATUS = 'ACT'" }] });
  assert.equal(ofOp(env.log, 'features', PIPE_URL)[0].where, "(DIAMETER > 6) AND (STATUS = 'ACT')");
});

test('configured layers: only those, in order, with their columns', async () => {
  const env = setup();
  const w = await openWidget(env, {
    layers: [
      { layerId: 'Valves_2', label: 'Valves (legacy)' },
      { layerId: 'Pipes_1', fields: [{ name: 'LINE_NAME', alias: 'Line' }, { name: 'DIAMETER', visible: false }] },
      { layerId: 'Gone_7' }
    ]
  });
  assert.deepEqual([...w.layerSelect.options].map((o) => o.textContent), ['Valves (legacy)', 'Pipelines']);
  w.layerSelect.value = 'Pipes_1';
  w.layerSelect.dispatchEvent(new window.Event('change'));
  await flush();
  const g = grid(env);
  assert.deepEqual(g.columns.map((c) => [c.title, c.hidden]), [['OBJECTID', true], ['Line', false], ['Diameter', true]]);
  assert.deepEqual(ofOp(env.log, 'features', PIPE_URL)[0].outFields, ['OBJECTID', 'LINE_NAME', 'DIAMETER']);
  assert.equal(env.K.grids[0].destroyed, true, 'the old grid is destroyed');
});

test('sort and filter from the grid become orderByFields and a where clause', async () => {
  const env = setup();
  await openWidget(env);
  const ds = grid(env).dataSource;
  env.log.length = 0;
  await ds.query({ page: 2, pageSize: 5, sort: [{ field: 'f2', dir: 'desc' }], filter: { logic: 'and', filters: [{ field: 'f3', operator: 'eq', value: 'ACT' }, { field: 'f1', operator: 'contains', value: "o'b" }] } });
  await flush();
  const page = ofOp(env.log, 'features', PIPE_URL)[0];
  assert.deepEqual(page.orderByFields, ['DIAMETER DESC', 'OBJECTID ASC']);
  assert.equal(page.where, "(STATUS = 'ACT' AND UPPER(LINE_NAME) LIKE '%O''B%')");
  assert.equal(page.start, 5);
  assert.equal(page.num, 5);
});

test('search box, map extent and refresh', async () => {
  const env = setup();
  const w = await openWidget(env);
  env.log.length = 0;
  w.searchInput.value = 'line 1';
  w.searchInput.dispatchEvent(new window.Event('input'));
  await flush();
  assert.equal(ofOp(env.log, 'features', PIPE_URL)[0].where, "UPPER(LINE_NAME) LIKE '%LINE 1%'");

  env.log.length = 0;
  w.extentToggle.checked = true;
  w.extentToggle.dispatchEvent(new window.Event('change'));
  await flush();
  assert.equal(ofOp(env.log, 'features', PIPE_URL)[0].geometry, env.map.extent);
  assert.equal(env.map.handlerCount('extent-change'), 1);
  env.log.length = 0;
  env.map.emit('extent-change', {});
  await flush();
  assert.equal(ofOp(env.log, 'features', PIPE_URL).length, 1, 'a map move reloads the table');

  w.onClose();
  assert.equal(env.map.handlerCount('extent-change'), 0, 'not followed while closed');
  w.onOpen();
  await flush();
  assert.equal(env.map.handlerCount('extent-change'), 1);

  env.log.length = 0;
  w.refreshButton.click();
  await flush();
  assert.equal(ofOp(env.log, 'features', PIPE_URL).length, 1);
});

test('clicking rows highlights them and zooms; a Ctrl click adds', async () => {
  const env = setup();
  const w = await openWidget(env);
  env.log.length = 0;
  grid(env).userSelect([3]);
  await flush();
  const geo = ofOp(env.log, 'features', PIPE_URL).find((l) => l.returnGeometry);
  assert.deepEqual(geo.objectIds, [3]);
  assert.equal(geo.outSpatialReference, env.map.spatialReference);
  assert.equal(w._highlightLayer.graphics.length, 1);
  assert.equal(w._highlightLayer.graphics[0].symbol.kind, 'line');
  const zoom = env.map.calls.find((c) => c[0] === 'setExtent');
  assert.ok(zoom && zoom[2] === true);
  assert.match(w.statusNode.textContent, /1 selected/);

  w._noteModifier({ ctrlKey: true });
  grid(env).userSelect([3, 5]);
  await flush();
  assert.deepEqual(w._selectedIds, [3, 5]);
  assert.equal(w._highlightLayer.graphics.length, 2);

  w.clearButton.click();
  assert.deepEqual(w._selectedIds, []);
  assert.equal(w._highlightLayer.graphics.length, 0);
});

test('points zoom to the set scale', async () => {
  const env = setup();
  const w = await openWidget(env, { layers: [{ layerId: 'Valves_2' }], zoomScale: 2400 });
  grid(env).userSelect([102]);
  await flush();
  assert.deepEqual(env.map.calls.map((c) => c[0]), ['setScale', 'centerAt']);
  assert.equal(env.map.calls[0][1], 2400);
  assert.equal(w._highlightLayer.graphics[0].symbol.kind, 'marker');
});

test('a map selection on the layer shows in the grid, and "Selected only" lists it', async () => {
  const env = setup();
  const w = await openWidget(env);
  env.pipeLayer.selected = [2, 4];
  env.pipeLayer.emit('selection-complete');
  await flush();
  assert.deepEqual(grid(env).selectedIds(), [2, 4]);
  assert.match(w.statusNode.textContent, /2 selected/);
  assert.equal(w._highlightLayer.graphics.length, 2);
  assert.equal(env.map.calls.length, 0, 'a map selection does not move the map');

  env.log.length = 0;
  w.selectedToggle.checked = true;
  w.selectedToggle.dispatchEvent(new window.Event('change'));
  await flush();
  assert.deepEqual(ofOp(env.log, 'features', PIPE_URL).find((l) => !l.returnGeometry).objectIds, [2, 4]);
  assert.equal(grid(env).dataSource.view().length, 2);

  env.pipeLayer.clearSelection();
  await flush();
  assert.equal(grid(env).dataSource.view().length, 0);
});

test('with "select on the layer" on, grid clicks select on the map layer once', async () => {
  const env = setup();
  const w = await openWidget(env, { selectOnLayer: true });
  grid(env).userSelect([6, 7]);
  await flush();
  assert.deepEqual(env.pipeLayer.selectCalls, [{ ids: [6, 7], method: 3 }]);
  assert.deepEqual(w._selectedIds, [6, 7], 'the layer echo does not change the selection');
  w.clearButton.click();
  assert.deepEqual(env.pipeLayer.selected, []);
  w.destroy();
  assert.equal(env.pipeLayer.handlerCount('selection-complete'), 0, 'layer handlers are removed');
});

test('a layer selection made before opening is picked up', async () => {
  const env = setup();
  env.pipeLayer.selected = [1];
  const w = await openWidget(env);
  assert.deepEqual(w._selectedIds, [1]);
  assert.deepEqual(grid(env).selectedIds(), [1]);
});

test('old map service: IDs first, then the page, sorted by ID', async () => {
  const env = setup();
  await openWidget(env, { layers: [{ layerId: 'Valves_2' }], pageSize: 25 });
  const ids = ofOp(env.log, 'ids', VALVE_URL);
  assert.equal(ids.length, 1);
  const byId = ofOp(env.log, 'features', VALVE_URL);
  assert.deepEqual(byId.map((l) => l.objectIds), [[101, 102, 103, 104, 105], [106, 107]]);
  assert.deepEqual(grid(env).dataSource.view().map((r) => r.__oid), [101, 102, 103, 104, 105, 106, 107]);
});

test('a web map table works without geometry: no zoom button, no extent filter', async () => {
  const env = setup();
  const w = await openWidget(env, { layers: [{ layerId: 'Insp_9' }] });
  assert.ok(w.zoomButton.classList.contains('kat-hidden'));
  assert.equal(w.extentToggle.disabled, true);
  env.log.length = 0;
  grid(env).userSelect([1]);
  await flush();
  assert.equal(ofOp(env.log, 'features').length, 0, 'no geometry query for a table');
});

test('a slow answer for an older read does not replace a newer one', async () => {
  let n = 0;
  const env = setup({ pipeDelay: () => (n++ < 2 ? 40 : 0) });   // first count + page are slow
  const w = await openWidget(env);
  w.searchInput.value = 'Line 12';
  w.searchInput.dispatchEvent(new window.Event('input'));
  env.services[PIPE_URL].match = (where, a) => !/LINE 12/.test(where) || a.LINE_NAME === 'Line 12';
  await new Promise((r) => setTimeout(r, 80));
  await flush();
  const view = grid(env).dataSource.view();
  assert.deepEqual(view.map((r) => r.__oid), [12]);
  assert.equal(w.statusNode.textContent, '1 rows.');
});

test('a failed query shows a message and tells the grid', async () => {
  const env = setup();
  env.services[PIPE_URL].fail = true;
  const w = await openWidget(env);
  assert.match(w.statusNode.textContent, /Could not read Pipelines/);
  assert.ok(w.statusNode.classList.contains('kat-warning'));
  assert.equal(grid(env).dataSource.errors.length, 1);
});

test('CSV export: every matching row, visible columns in grid order, domain names', async () => {
  const env = setup();
  const w = await openWidget(env, { maxExportRecords: 10 });
  const g = grid(env);
  g.columns[2].hidden = true;                      // user hid Diameter
  g.columns = [g.columns[1], g.columns[0], g.columns[2], g.columns[3], g.columns[4]];   // and moved Line name first
  let blob = null;
  const realCreate = URL.createObjectURL;
  URL.createObjectURL = (b) => { blob = b; return 'blob:test'; };
  try {
    w.csvButton.click();
    await flush(30);
  } finally { URL.createObjectURL = realCreate; }
  assert.equal(env.clicks.length, 1);
  assert.match(env.clicks[0].download, /^Pipelines_\d{4}-\d\d-\d\d_\d{4}\.csv$/);
  const text = await blob.text();
  const lines = text.replace(/^\ufeff/, '').trim().split('\r\n');
  assert.equal(lines[0], 'Line <b>name</b>,OBJECTID,Status,Installed');
  assert.equal(lines.length, 11);
  assert.match(lines[1], /^Line 1,1,Abandoned,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.match(w.statusNode.textContent, /first 10 of 12/);
  assert.equal(w.csvButton.disabled, false);
});

test('Excel export builds a Kendo workbook and saves it', async () => {
  const env = setup();
  const w = await openWidget(env);
  w.excelButton.click();
  await flush(30);
  assert.equal(env.K.workbooks.length, 1);
  const sheet = env.K.workbooks[0].options.sheets[0];
  assert.equal(sheet.title, 'Pipelines');
  assert.equal(sheet.rows.length, 13);
  assert.equal(sheet.rows[1].cells[3].value, 'Abandoned');
  assert.ok(sheet.rows[1].cells[4].value instanceof Date);
  assert.equal(env.K.saved.length, 1);
  assert.match(env.K.saved[0].fileName, /\.xlsx$/);
  assert.equal(w.statusNode.textContent, 'Exported 12 rows.');
});

test('Excel export without JSZip says what is missing', async () => {
  const env = setup({ jszip: false });
  const w = await openWidget(env, { kendo: { jszipUrl: '' } });
  w.excelButton.click();
  await flush(30);
  assert.match(w.statusNode.textContent, /JSZip/);
  assert.equal(env.K.workbooks.length, 0);
});

test('Kendo UI that cannot load: a message naming the address, and a retry on the next open', async () => {
  const env = setup();
  delete window.jQuery;
  delete window.kendo;
  const realAppend = document.head.appendChild.bind(document.head);
  document.head.appendChild = (el) => { realAppend(el); if (el.tagName === 'SCRIPT') setTimeout(() => el.onerror(), 0); return el; };
  const w = await openWidget(env, { kendo: { jqueryUrl: 'https://cdn.example.com/jq.js', scriptUrl: 'https://cdn.example.com/kendo.js', jszipUrl: '' } });
  assert.match(w.statusNode.textContent, /could not be loaded from https:\/\/cdn\.example\.com\/jq\.js/);
  assert.equal(w._grid, null);
  assert.equal(w._ready, null, 'the next open tries again');
});

test('close clears the highlight; resize reaches the grid; destroy cleans up', async () => {
  const env = setup();
  const w = await openWidget(env);
  grid(env).userSelect([1]);
  await flush();
  w.onClose();
  assert.equal(w._highlightLayer.graphics.length, 0);
  w.resize();
  assert.equal(grid(env).resized, 1);
  w.destroy();
  assert.equal(grid(env).destroyed, true);
  assert.ok(!env.map.layers.includes(w._highlightLayer));
});
