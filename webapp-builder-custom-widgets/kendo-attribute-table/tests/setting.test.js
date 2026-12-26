'use strict';
// Drives setting/Setting.js in a jsdom page with a fake jimu LayerInfos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const H = require('./harness/amd');

const W = path.join(__dirname, '..', 'KendoAttributeTable');
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

const FIELDS = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID' },
  { name: 'LINE_NAME', type: 'esriFieldTypeString', alias: 'Line' },
  { name: 'DIAMETER', type: 'esriFieldTypeDouble' },
  { name: 'STATUS', type: 'esriFieldTypeString', domain: { codedValues: [{ code: 'A', name: 'Active' }] } },
  { name: 'SHAPE', type: 'esriFieldTypeGeometry' }
];

async function openSetting(config) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const stubs = Object.assign(H.makeDojo(document), {
    'jimu/BaseWidgetSetting': H.makeBase('BaseWidgetSetting'),
    'jimu/LayerInfos/LayerInfos': H.makeLayerInfos(
      [{ id: 'Pipes_1', title: 'Pipelines', layerObject: { fields: FIELDS, objectIdField: 'OBJECTID' }, parent: 'Gas' }],
      [{ id: 'Insp_9', title: 'Inspections', layerObject: { fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }], objectIdField: 'OBJECTID' } }]
    )
  });
  const loader = H.createLoader(stubs);
  const Setting = loader.load(path.join(W, 'setting', 'Setting.js'));
  const nls = loader.load(path.join(W, 'setting', 'nls', 'strings.js')).root;
  const s = new Setting({ id: 'kats', map: { itemInfo: {} }, nls, config });
  H.renderTemplate(document, s, fs.readFileSync(path.join(W, 'setting', 'Setting.html'), 'utf8'));
  s.postCreate();
  s.startup();
  await flush();
  return s;
}

test('defaults round-trip unchanged', async () => {
  const base = JSON.parse(fs.readFileSync(path.join(W, 'config.json'), 'utf8'));
  const s = await openSetting(base);
  assert.equal(s.scriptUrlNode.value, base.kendo.scriptUrl);
  assert.equal(s.cssUrlsNode.value, base.kendo.cssUrls.join('\n'));
  assert.deepEqual(s.getConfig(), base);
});

test('layer choices include sublayer paths and tables', async () => {
  const s = await openSetting({});
  s.addLayerNode.click();
  const opts = [...s._rows[0].layerSelect.options].map((o) => o.textContent);
  assert.deepEqual(opts, ['Choose a layer', 'Gas / Pipelines', 'Inspections (table)']);
});

test('editing a layer: fields, aliases, hidden columns, search fields and order', async () => {
  const s = await openSetting({});
  s.addLayerNode.click();
  const row = s._rows[0];
  row.layerSelect.value = 'Pipes_1';
  row.layerSelect.dispatchEvent(new window.Event('change'));
  await flush();
  assert.deepEqual(row.fieldRows.map((f) => f.name), ['OBJECTID', 'LINE_NAME', 'DIAMETER', 'STATUS']);
  // Untouched: store no field list, default search on the plain text field.
  let cfg = s.getConfig();
  assert.deepEqual(cfg.layers[0].fields, []);
  assert.deepEqual(cfg.layers[0].searchFields, ['LINE_NAME']);

  const by = Object.fromEntries(row.fieldRows.map((f) => [f.name, f]));
  by.OBJECTID.include.checked = false;
  by.DIAMETER.alias.value = 'Size (in)';
  by.STATUS.visible.checked = false;
  by.DIAMETER.search.checked = true;
  by.DIAMETER.tr.querySelectorAll('button')[0].click();   // move up
  row.labelInput.value = 'Gas lines';
  row.whereInput.value = "STATUS = 'A'";
  s.licenseUrlNode.value = 'widgets/KendoAttributeTable/telerik-license.js';
  s.pageSizesNode.value = '10, 20 40';
  s.pageSizeNode.value = '20';
  s.scrollModeNode.value = 'virtual';
  s.selectOnLayerNode.checked = true;
  cfg = s.getConfig();
  assert.deepEqual(cfg.layers[0], {
    layerId: 'Pipes_1', label: 'Gas lines', where: "STATUS = 'A'",
    fields: [{ name: 'DIAMETER', alias: 'Size (in)', visible: true }, { name: 'LINE_NAME', alias: '', visible: true }, { name: 'STATUS', alias: '', visible: false }],
    searchFields: ['DIAMETER', 'LINE_NAME']
  });
  assert.equal(cfg.kendo.licenseScriptUrl, 'widgets/KendoAttributeTable/telerik-license.js');
  assert.deepEqual(cfg.pageSizes, [10, 20, 40]);
  assert.equal(cfg.scrollMode, 'virtual');
  assert.equal(cfg.selectOnLayer, true);

  // Load it again: the saved choices come back.
  const s2 = await openSetting(cfg);
  await flush();
  const r2 = s2._rows[0];
  assert.deepEqual(r2.fieldRows.map((f) => [f.name, f.include.checked, f.visible.checked, f.search.checked]), [
    ['DIAMETER', true, true, true], ['LINE_NAME', true, true, true], ['STATUS', true, false, false], ['OBJECTID', false, true, false]
  ]);
  assert.deepEqual(s2.getConfig().layers[0], cfg.layers[0]);
});

test('removing a layer block, and rows with no layer are dropped', async () => {
  const s = await openSetting({ layers: [{ layerId: 'Pipes_1' }, { layerId: 'Insp_9' }] });
  assert.equal(s._rows.length, 2);
  s._rows[0].node.querySelector('.kats-remove').click();
  s.addLayerNode.click();
  const cfg = s.getConfig();
  assert.deepEqual(cfg.layers.map((l) => l.layerId), ['Insp_9']);
});
