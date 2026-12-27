'use strict';
// Drives the real setting page (Setting.js + Setting.html) with jimu stand-ins.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const H = require('./harness/amd');

const W = path.join(__dirname, '..', 'EarthquakeList');
const flush = async (n = 10) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

async function openSetting(config, layers) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const stubs = Object.assign(H.makeDojo(document), {
    'jimu/BaseWidgetSetting': H.makeBase('BaseWidgetSetting'),
    'jimu/LayerInfos/LayerInfos': H.makeLayerInfos(layers || [
      { id: 'q1', title: 'Earthquakes', layerObject: {} },
      { id: 'p1', title: 'Pipes <main>', parent: 'Assets', layerObject: {} }
    ])
  });
  const Setting = H.createLoader(stubs).load(path.join(W, 'setting', 'Setting.js'));
  const nls = H.pure(path.join(W, 'setting', 'nls', 'strings.js')).root;
  const s = new Setting({ id: 'eqs', map: H.makeMap(), nls, config });
  H.renderTemplate(document, s, fs.readFileSync(path.join(W, 'setting', 'Setting.html'), 'utf8'));
  s.postCreate();
  s.startup();
  await s._choicesReady;
  await flush();
  return s;
}

const CONFIG = () => JSON.parse(fs.readFileSync(path.join(W, 'config.json'), 'utf8'));

test('the shipped config goes through the setting page unchanged', async () => {
  const s = await openSetting(CONFIG());
  const out = s.getConfig();
  assert.deepEqual(out, H.pure(path.join(W, 'lib', 'configUtils')).normalizeConfig(CONFIG()));
  assert.deepEqual(JSON.parse(JSON.stringify(out)), CONFIG());
  assert.equal(s.classRowsNode.querySelectorAll('tr').length, 5);
  assert.equal(s.layerSelectNode.disabled, true, 'map layer list off for "auto"');
});

test('layer list shows map layers with their group, escaped; choosing a map layer is saved', async () => {
  const s = await openSetting(CONFIG());
  const opts = Array.from(s.layerSelectNode.options).map((o) => [o.value, o.textContent]);
  assert.deepEqual(opts, [['', '(choose a layer)'], ['q1', 'Earthquakes'], ['p1', 'Assets / Pipes <main>']]);
  s.sourceTypeNode.value = 'map';
  s.sourceTypeNode.dispatchEvent(new window.Event('change'));
  assert.equal(s.layerSelectNode.disabled, false);
  assert.equal(s.urlNode.disabled, true);
  s.layerSelectNode.value = 'q1';
  const out = s.getConfig();
  assert.equal(out.source.type, 'map');
  assert.equal(out.source.layerId, 'q1');
});

test('a saved layer that is no longer in the map is kept', async () => {
  const cfg = CONFIG();
  cfg.source.type = 'map';
  cfg.source.layerId = 'old_layer';
  const s = await openSetting(cfg);
  assert.equal(s.layerSelectNode.value, 'old_layer');
  assert.equal(s.getConfig().source.layerId, 'old_layer');
});

test('fields, list and map options are read back', async () => {
  const s = await openSetting(CONFIG());
  s._fieldInputs.magnitude.value = 'MAG_PREF';
  s.whereNode.value = 'mag >= 2';
  s.sortNode.value = 'timeDesc';
  s.minMagNode.value = '3.5';
  s.timeWindowNode.value = '24';
  s.zoomScaleNode.value = '100000';
  s.highlightColorNode.value = '#ff00ff';
  s.showPopupNode.checked = false;
  s.refreshNode.value = '0';
  const out = s.getConfig();
  assert.equal(out.fields.magnitude, 'MAG_PREF');
  assert.equal(out.where, 'mag >= 2');
  assert.equal(out.defaultSort, 'timeDesc');
  assert.equal(out.minMagnitude, 3.5);
  assert.equal(out.timeWindowHours, 24);
  assert.equal(out.zoomScale, 100000);
  assert.equal(out.highlightColor, '#ff00ff');
  assert.equal(out.showPopup, false);
  assert.equal(out.refreshMinutes, 0);
  s.minMagNode.value = '';
  assert.equal(s.getConfig().minMagnitude, null);
});

test('magnitude classes: edit, add, remove, reset', async () => {
  const s = await openSetting(CONFIG());
  const rows = () => Array.from(s.classRowsNode.querySelectorAll('tr'));
  rows()[0].querySelector('input[type="number"]').value = '2.5';
  rows()[0].querySelector('input[type="color"]').value = '#123456';
  let out = s.getConfig();
  assert.equal(out.classes[0].max, 2.5);
  assert.equal(out.classes[0].color, '#123456');

  rows()[1].querySelector('button').dispatchEvent(new window.MouseEvent('click'));
  assert.equal(rows().length, 4);
  out = s.getConfig();
  assert.deepEqual(out.classes.map((c) => c.max), [2.5, 6, 7, null]);

  s.addClassNode.dispatchEvent(new window.MouseEvent('click'));
  const added = rows()[4];
  added.querySelector('input[type="number"]').value = '8';
  added.querySelector('input[type="text"]').value = 'Great';
  out = s.getConfig();
  assert.deepEqual(out.classes.map((c) => c.max), [2.5, 6, 7, 8, null]);
  assert.equal(out.classes[3].label, 'Great');

  s.resetClassesNode.dispatchEvent(new window.MouseEvent('click'));
  assert.deepEqual(s.getConfig().classes, CONFIG().classes);
});
