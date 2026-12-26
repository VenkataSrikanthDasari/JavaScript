'use strict';
/*
 * Drives the real Widget.js and setting/Setting.js in a jsdom page, with stand-ins
 * for Dojo, jimu and the ArcGIS API 3.x (see harness/amd.js) and fake services.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const H = require('./harness/amd.js');

const WIDGET_DIR = path.join(__dirname, '..', 'DocumentViewer');
const PIPE_URL = 'https://gis.example.com/arcgis/rest/services/Pipeline/FeatureServer/0';
const VALVE_URL = 'https://gis.example.com/arcgis/rest/services/secure/Valves/FeatureServer/1';

const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

function pipeFeatures() {
  return [
    { attributes: { OBJECTID: 1, LINE_NAME: 'Line 10', DOC_URL: 'https://docs.example.com/Line10_Alignment.pdf' }, geometry: H.polyline([[1000, 1000], [3000, 1000]]) },
    { attributes: { OBJECTID: 2, LINE_NAME: 'Line 2', DOC_URL: 'https://docs.example.com/L2.pdf;\\\\fs01\\docs\\L2.dwg' }, geometry: H.polyline([[5000, 5000], [6000, 6000]]) },
    { attributes: { OBJECTID: 3, LINE_NAME: '<img src=x onerror=alert(1)>', DOC_URL: 'javascript:alert(1)' }, geometry: H.polyline([[8000, 8000], [9000, 9000]]) },
    { attributes: { OBJECTID: 4, LINE_NAME: 'Line 4', DOC_URL: null }, geometry: H.polyline([[100, 9000], [200, 9100]]) }
  ];
}

function setup(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  global.document = dom.window.document;
  const log = [];
  const services = {
    [PIPE_URL]: { features: pipeFeatures(), attachments: { 4: [{ id: 9, name: 'Inspection 2024.pdf', contentType: 'application/pdf', size: 204800 }] }, delay: opts.pipeDelay || 0 },
    [VALVE_URL]: { features: [{ attributes: { OBJECTID: 7, VALVE_ID: 'V-7' }, geometry: H.point(2000, 1000) }], attachments: { 7: [{ id: 1, name: 'valve.jpg', contentType: 'image/jpeg' }] } }
  };
  const pipeLayer = {
    url: PIPE_URL, name: 'Pipelines', objectIdField: 'OBJECTID', displayField: '', hasAttachments: true,
    advancedQueryCapabilities: { supportsQueryAttachments: true }, maxRecordCount: 2,
    getDefinitionExpression: () => opts.defExp || '',
    fields: [
      { name: 'OBJECTID', type: 'esriFieldTypeOID' },
      { name: 'LINE_NAME', type: 'esriFieldTypeString', alias: 'Line name' },
      { name: 'DOC_URL', type: 'esriFieldTypeString', alias: 'Document' },
      { name: 'STATUS', type: 'esriFieldTypeString' }
    ]
  };
  const valveLayer = {
    url: VALVE_URL, name: 'Valves', objectIdField: 'OBJECTID', displayField: 'VALVE_ID', hasAttachments: true,
    maxRecordCount: 1000, fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'VALVE_ID', type: 'esriFieldTypeString' }]
  };
  const roadsLayer = { url: 'https://x/roads/0', objectIdField: 'OBJECTID', hasAttachments: false, fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'NAME', type: 'esriFieldTypeString' }] };
  const stubs = Object.assign(
    H.makeDojo(document),
    H.makeEsri(services, log),
    {
      'jimu/BaseWidget': H.makeBase('BaseWidget'),
      'jimu/BaseWidgetSetting': H.makeBase('BaseWidgetSetting'),
      'jimu/LayerInfos/LayerInfos': H.makeLayerInfos([
        { id: 'Pipes_1', title: 'Pipelines', layerObject: pipeLayer },
        { id: 'Valves_2', title: 'Valves', layerObject: valveLayer, parent: 'Facilities' },
        { id: 'Roads_3', title: 'Roads', layerObject: roadsLayer }
      ])
    }
  );
  const loader = H.createLoader(stubs);
  const map = H.makeMap();
  return { dom, log, services, map, loader, pipeLayer };
}

async function openWidget(env, config) {
  const Widget = env.loader.load(path.join(WIDGET_DIR, 'Widget.js'));
  const nls = env.loader.load(path.join(WIDGET_DIR, 'nls', 'strings.js')).root;
  const baseConfig = JSON.parse(fs.readFileSync(path.join(WIDGET_DIR, 'config.json'), 'utf8'));
  const w = new Widget({ id: 'dv1', map: env.map, nls, config: Object.assign(baseConfig, config || {}) });
  H.renderTemplate(document, w, fs.readFileSync(path.join(WIDGET_DIR, 'Widget.html'), 'utf8'));
  w.postCreate();
  w.startup();
  w.onOpen();
  await flush(10);
  return w;
}

const groupTitles = (w) => Array.from(w.listNode.querySelectorAll('.dv-group-title')).map((n) => n.textContent);
const status = (w) => w.statusNode.textContent;

test('auto-detects layers with documents and lists them grouped by feature', async () => {
  const env = setup();
  const w = await openWidget(env);
  const options = Array.from(w.layerSelect.options).map((o) => o.textContent);
  assert.deepEqual(options, ['Pipelines', 'Valves'], 'Roads has no link fields or attachments, so it is not offered');
  assert.deepEqual(groupTitles(w), ['<img src=x onerror=alert(1)>', 'Line 2', 'Line 4', 'Line 10']);
  assert.equal(w.listNode.querySelector('img'), null, 'feature text is never parsed as HTML');
  assert.equal(status(w), '5 documents on 4 features.');
  assert.equal(env.map.popupOnClick, false, 'pop-ups are off while the widget is open');
  // Paged by the layer's maxRecordCount (2), and only the needed fields requested
  const featureCalls = env.log.filter((l) => l.op === 'features');
  assert.deepEqual(featureCalls.map((c) => c.objectIds), [[1, 2], [3, 4]]);
  assert.deepEqual(featureCalls[0].outFields, ['OBJECTID', 'LINE_NAME', 'DOC_URL']);
  assert.deepEqual(featureCalls[0].outSR, { wkid: 3857 });
});

test('links open in a new tab; values that are not web links are listed as text', async () => {
  const env = setup();
  const w = await openWidget(env);
  const links = Array.from(w.listNode.querySelectorAll('a.dv-doc-link'));
  assert.deepEqual(links.map((a) => a.textContent), ['L2.pdf', 'Inspection 2024.pdf', 'Line10_Alignment.pdf']);
  assert.equal(links[0].href, 'https://docs.example.com/L2.pdf');
  assert.equal(links[0].target, '_blank');
  assert.equal(links[0].rel, 'noopener noreferrer');
  assert.equal(links[1].href, PIPE_URL + '/4/attachments/9');
  const plain = Array.from(w.listNode.querySelectorAll('.dv-doc-nolink')).map((n) => n.textContent);
  assert.deepEqual(plain, ['javascript:alert(1)', 'L2.dwg'], 'shown as plain text, never as a link');
  assert.equal(w.listNode.querySelectorAll('a[href^="javascript"]').length, 0);
  const metas = Array.from(w.listNode.querySelectorAll('.dv-item-meta')).map((n) => n.textContent);
  assert.ok(metas.includes('Attachment · 200 KB'));
  assert.ok(metas.some((m) => m.startsWith('DOC_URL · Network path')));
});

test('clicking a list item zooms to the feature and highlights it', async () => {
  const env = setup();
  const w = await openWidget(env);
  const line10 = Array.from(w.listNode.querySelectorAll('.dv-group')).find((g) => g.textContent.includes('Line 10'));
  line10.querySelector('.dv-item').dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
  const e = env.map.lastExtent;
  // Line 10 runs x 1000..3000 at y 1000: expanded 1.5x, height raised to 40 px of map (400 units)
  assert.deepEqual([e.xmin, e.ymin, e.xmax, e.ymax], [500, 800, 3500, 1200]);
  assert.equal(w._highlightLayer.graphics.length, 1);
  assert.equal(w._highlightLayer.graphics[0].symbol.kind, 'line');
  assert.ok(line10.classList.contains('dv-selected'));
  // Keyboard: Enter on the feature header zooms too
  env.map.lastExtent = null;
  const header = w.listNode.querySelector('.dv-group-header');
  header.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { keyCode: 13, bubbles: true }));
  assert.ok(env.map.lastExtent);
});

test('point features zoom to the configured scale', async () => {
  const env = setup();
  const w = await openWidget(env);
  w.layerSelect.value = 'Valves_2';
  w.layerSelect.dispatchEvent(new env.dom.window.Event('change'));
  await flush(10);
  assert.deepEqual(groupTitles(w), ['V-7']);
  const reqs = env.log.filter((l) => l.op === 'request');
  assert.equal(reqs[reqs.length - 1].url, VALVE_URL + '/7/attachments', 'no queryAttachments support: asks per feature');
  const link = w.listNode.querySelector('a.dv-doc-link');
  assert.equal(link.href, VALVE_URL + '/7/attachments/1?token=tok123', 'secured service: token added so the new tab can open it');
  w.listNode.querySelector('.dv-item').dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
  await flush();
  assert.deepEqual(env.map.center, { type: 'point', x: 2000, y: 1000 });
  assert.equal(env.map.scale, 2000);
  assert.equal(w._highlightLayer.graphics[0].symbol.kind, 'marker');
});

test('map click shows the clicked feature documents; Show all goes back', async () => {
  const env = setup();
  const w = await openWidget(env);
  assert.ok(w.showAllNode.classList.contains('dv-hidden'));
  await env.map.emit('click', { mapPoint: { x: 5500, y: 5500 } })[0];
  await flush();
  assert.deepEqual(groupTitles(w), ['Line 2']);
  assert.equal(status(w), '2 documents on 1 features at the spot you clicked.');
  assert.ok(!w.showAllNode.classList.contains('dv-hidden'));
  assert.equal(w._highlightLayer.graphics.length, 1, 'a single hit is highlighted');
  const ids = env.log.filter((l) => l.op === 'ids').pop();
  assert.deepEqual([ids.geometry.xmin, ids.geometry.xmax], [5440, 5560], '6 px tolerance at 10 map units per pixel');

  await env.map.emit('click', { mapPoint: { x: 100, y: 100 } })[0];
  await flush();
  assert.equal(groupTitles(w).length, 0);
  assert.equal(status(w), 'No feature with documents at the spot you clicked.');

  w.showAllNode.dispatchEvent(new env.dom.window.MouseEvent('click'));
  await flush();
  assert.equal(groupTitles(w).length, 4);
  assert.ok(w.showAllNode.classList.contains('dv-hidden'));
  assert.equal(env.log.filter((l) => l.op === 'ids' && !l.geometry).length, 1, 'whole layer is not read again');
});

test('the filter box narrows the list by feature or document name', async () => {
  const env = setup();
  const w = await openWidget(env);
  w.filterInput.value = 'inspection';
  w.filterInput.dispatchEvent(new env.dom.window.Event('input'));
  assert.deepEqual(groupTitles(w), ['Line 4']);
  w.filterInput.value = 'zzz';
  w.filterInput.dispatchEvent(new env.dom.window.Event('input'));
  assert.equal(w.listNode.textContent, 'Nothing matches the filter.');
  w.filterInput.value = '';
  w.filterInput.dispatchEvent(new env.dom.window.Event('input'));
  assert.equal(groupTitles(w).length, 4);
});

test('closing the widget restores pop-ups and stops listening to map clicks', async () => {
  const env = setup();
  const w = await openWidget(env);
  assert.equal(env.map.handlerCount('click'), 1);
  w.onClose();
  assert.equal(env.map.popupOnClick, true);
  assert.equal(env.map.handlerCount('click'), 0);
  w.onOpen();
  assert.equal(env.map.handlerCount('click'), 1, 'one handler again, not two');
  w.destroy();
  assert.equal(env.map.layers.length, 0, 'highlight layer removed');
});

test('configured layers: only those are offered, and the layer filter is kept', async () => {
  const env = setup({ defExp: "STATUS = 'Active'" });
  const w = await openWidget(env, {
    layers: [{ layerId: 'Pipes_1', label: 'Gas lines', titleField: 'LINE_NAME', documentFields: ['DOC_URL'], useAttachments: false, where: "LINE_NAME LIKE 'Line%'" }, { layerId: 'Gone_9' }]
  });
  assert.deepEqual(Array.from(w.layerSelect.options).map((o) => o.textContent), ['Gas lines']);
  assert.equal(w.layerSelect.disabled, true, 'one layer: nothing to choose');
  const ids = env.log.find((l) => l.op === 'ids');
  assert.equal(ids.where, "(LINE_NAME LIKE 'Line%') AND (STATUS = 'Active')");
  assert.equal(env.log.filter((l) => l.op === 'request').length, 0, 'attachments turned off');
  assert.equal(status(w), '4 documents on 3 features.');
});

test('a slow load for a layer the user left does not overwrite the new list', async () => {
  const env = setup({ pipeDelay: 30 });
  const w = await openWidget(env);   // Pipelines still loading
  w.layerSelect.value = 'Valves_2';
  w.layerSelect.dispatchEvent(new env.dom.window.Event('change'));
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(groupTitles(w), ['V-7']);
  assert.equal(status(w), '1 documents on 1 features.');
});

test('the status line says when the read stopped at Maximum features', async () => {
  const env = setup();
  const w = await openWidget(env, { maxFeatures: 2 });
  assert.match(status(w), /Only the first 2 of 4 features were read/);
  assert.ok(w.statusNode.classList.contains('dv-warning'));
});

test('setting page: reads fields, round-trips the config, adds and removes layers', async () => {
  const env = setup();
  const Setting = env.loader.load(path.join(WIDGET_DIR, 'setting', 'Setting.js'));
  const nls = env.loader.load(path.join(WIDGET_DIR, 'setting', 'nls', 'strings.js')).root;
  const config = {
    layers: [{ layerId: 'Pipes_1', label: 'Gas lines', titleField: 'LINE_NAME', documentFields: ['DOC_URL'], linkSeparator: ';', useAttachments: true, where: '1=1' }],
    maxFeatures: 500, clickTolerance: 8, zoomScale: 1000, clickAllLayers: true, disablePopupWhileOpen: false
  };
  const s = new Setting({ id: 'dvs1', map: env.map, nls, config });
  H.renderTemplate(document, s, fs.readFileSync(path.join(WIDGET_DIR, 'setting', 'Setting.html'), 'utf8'));
  s.postCreate();
  s.startup();
  await flush(10);

  const row = s._rows[0];
  assert.deepEqual(Array.from(row.layerSelect.options).map((o) => o.textContent), ['Choose a layer', 'Pipelines', 'Facilities / Valves', 'Roads']);
  assert.equal(row.titleSelect.value, 'LINE_NAME');
  const boxes = Array.from(row.fieldsNode.querySelectorAll('input[type=checkbox]'));
  assert.deepEqual(boxes.map((b) => b.value + ':' + b.checked), ['LINE_NAME:false', 'DOC_URL:true', 'STATUS:false']);

  const out = s.getConfig();
  assert.deepEqual(out.layers, [{ layerId: 'Pipes_1', label: 'Gas lines', titleField: 'LINE_NAME', documentFields: ['DOC_URL'], linkSeparator: ';', useAttachments: true, where: '1=1' }]);
  assert.equal(out.maxFeatures, 500);
  assert.equal(out.clickTolerance, 8);
  assert.equal(out.zoomScale, 1000);
  assert.equal(out.clickAllLayers, true);
  assert.equal(out.disablePopupWhileOpen, false);

  // Add the Valves layer: its fields load, the guessed title is the display field
  s.addLayerNode.dispatchEvent(new env.dom.window.MouseEvent('click'));
  const row2 = s._rows[1];
  row2.layerSelect.value = 'Valves_2';
  row2.layerSelect.dispatchEvent(new env.dom.window.Event('change'));
  await flush();
  assert.equal(row2.titleSelect.value, 'VALVE_ID');
  assert.equal(s.getConfig().layers.length, 2);
  assert.equal(s.getConfig().layers[1].documentFields.length, 0);

  // Remove the first layer
  row.node.querySelector('button').dispatchEvent(new env.dom.window.MouseEvent('click'));
  assert.deepEqual(s.getConfig().layers.map((l) => l.layerId), ['Valves_2']);
});
