'use strict';
/*
 * Drives the real Widget.js in a jsdom page, with stand-ins for Dojo, jimu and the
 * ArcGIS API 3.x (see harness/amd.js), against fake services. It checks what the
 * widget asks the services for, what it draws in the list, and what it does to the
 * map. It does not prove that the real ArcGIS API behaves like the stand-ins.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const H = require('./harness/amd');

const W = path.join(__dirname, '..', 'EarthquakeList');
const USGS = 'https://earthquake.usgs.gov/arcgis/rest/services/eq/Recent_Earthquakes/MapServer/0';
const OTHER = 'https://gis.example.com/arcgis/rest/services/Hazards/FeatureServer/2';
const HOUR = 3600000;
const flush = async (n = 15) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };

const USGS_FIELDS = [
  ['OBJECTID', 'OID'], ['mag', 'Double'], ['place', 'String'], ['url', 'String'], ['alert', 'String'], ['tsunami', 'SmallInteger'],
  ['magType', 'String'], ['title', 'String'], ['event_time_utc_date_fmt', 'Date'], ['depth', 'String'], ['depth_num', 'Double']
].map(([name, t]) => ({ name, type: 'esriFieldType' + t }));

function quakes(n, now) {
  return Array.from({ length: n }, (_, i) => ({
    attributes: {
      OBJECTID: i + 1,
      mag: i === 4 ? null : Math.round((2.5 + ((i * 1.37) % 5)) * 10) / 10,
      place: i === 2 ? '<b>Bold</b> place' : 'Place ' + (i + 1),
      url: 'https://earthquake.usgs.gov/earthquakes/eventpage/ev' + (i + 1),
      alert: i === 0 ? 'orange' : null,
      tsunami: i === 0 ? 1 : 0,
      magType: 'ml',
      event_time_utc_date_fmt: now - (i + 0.5) * HOUR,
      depth_num: 5 + i
    },
    geometry: { type: 'point', x: (i + 1) * 100, y: 50, spatialReference: { wkid: 3857 } }
  }));
}

function setup(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  global.window = dom.window;
  global.document = dom.window.document;
  const scrolled = [];
  dom.window.HTMLElement.prototype.scrollIntoView = function () { scrolled.push(this.getAttribute('data-oid')); };
  const now = Date.now();
  const log = [];
  const services = {
    [USGS]: {
      features: quakes(opts.count || 12, now), fields: USGS_FIELDS, objectIdField: 'OBJECTID', name: 'M2.5+ Recent Earthquakes',
      supportsPagination: true, supportsOrderBy: true, maxRecordCount: 2000, loadFail: opts.loadFail, fail: opts.queryFail
    },
    [OTHER]: {
      features: quakes(5, now).map((f) => ({ attributes: { OBJECTID: f.attributes.OBJECTID, MAGNITUDE: f.attributes.mag, LOCATION: f.attributes.place }, geometry: f.geometry })),
      fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'MAGNITUDE', type: 'esriFieldTypeDouble' }, { name: 'LOCATION', type: 'esriFieldTypeString' }],
      objectIdField: 'OBJECTID', maxRecordCount: 3
    }
  };
  const map = H.makeMap();
  const esri = H.makeEsri(services, log);
  const mapLayers = opts.mapLayers || [];
  const stubs = Object.assign(H.makeDojo(document), esri, {
    'jimu/BaseWidget': H.makeBase('BaseWidget'),
    'jimu/BaseWidgetSetting': H.makeBase('BaseWidgetSetting'),
    'jimu/LayerInfos/LayerInfos': H.makeLayerInfos(mapLayers)
  });
  return { dom, map, log, services, esri, scrolled, now, loader: H.createLoader(stubs) };
}

async function openWidget(env, config) {
  const Widget = env.loader.load(path.join(W, 'Widget.js'));
  const nls = H.pure(path.join(W, 'nls', 'strings.js')).root;
  const cfgRaw = JSON.parse(fs.readFileSync(path.join(W, 'config.json'), 'utf8'));
  const w = new Widget({ id: 'eql1', map: env.map, nls, config: Object.assign(cfgRaw, { refreshMinutes: 0 }, config || {}) });
  H.renderTemplate(document, w, fs.readFileSync(path.join(W, 'Widget.html'), 'utf8'));
  w.postCreate();
  w.startup();
  w.onOpen();
  await w._ready;
  await w._loading;
  await flush();
  return w;
}

const items = (w) => Array.from(w.listNode.querySelectorAll('.eql-item'));
const oids = (w) => items(w).map((li) => li.getAttribute('data-oid'));
const click = (node) => node.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));

test('default config, no earthquake layer in the map: adds the USGS layer, colored by class, and lists it biggest first', async () => {
  const env = setup();
  const w = await openWidget(env);
  const layer = env.map.getLayer('eql1_quakes');
  assert.ok(layer, 'USGS layer added');
  assert.equal(layer.url, USGS);
  assert.equal(layer.title, 'Earthquakes (USGS, M2.5+ recent)');
  assert.equal(layer.renderer.attributeField, 'mag');
  assert.equal(layer.renderer.breaks.length, 5);
  assert.equal(layer.renderer.pick(4.5).label, 'Moderate');
  assert.ok(layer.infoTemplate, 'popup template set');

  // Queried once with pagination, ordered biggest first, in the map's spatial reference.
  const ops = env.log.map((e) => e.op);
  assert.deepEqual(ops, ['count', 'features']);
  assert.deepEqual(env.log[1].orderByFields, ['mag DESC', 'OBJECTID ASC']);
  assert.deepEqual(env.log[1].outSpatialReference, { wkid: 3857 });
  assert.equal(env.log[1].returnGeometry, true);
  assert.deepEqual(env.log[1].outFields, ['OBJECTID', 'mag', 'place', 'event_time_utc_date_fmt', 'depth_num', 'url', 'alert', 'tsunami', 'magType']);

  assert.equal(items(w).length, 12);
  const mags = items(w).map((li) => li.getAttribute('aria-label').match(/^M ([\d.]+)/)).filter(Boolean).map((m) => Number(m[1]));
  assert.deepEqual(mags, mags.slice().sort((a, b) => b - a));
  assert.equal(oids(w)[11], '5', 'missing magnitude last');
  assert.match(w.statusNode.textContent, /^12 earthquakes/);
  assert.match(w.footerNode.textContent, /Earthquakes \(USGS, M2\.5\+ recent\) · Updated \d\d:\d\d/);
  w.destroy();
  assert.equal(env.map.getLayer('eql1_quakes'), null, 'layer removed on destroy');
});

test('list items: magnitude icon by class, escaped place, time, depth, alert, tsunami and event link', async () => {
  const env = setup();
  const w = await openWidget(env);
  const first = w.listNode.querySelector('.eql-item[data-oid="1"]');
  const svg = first.querySelector('.eql-icon svg');
  assert.ok(svg);
  assert.equal(svg.querySelector('text').textContent, '2.5');
  assert.equal(svg.querySelector('circle').getAttribute('fill'), '#4daf4a', 'M2.5 is Minor (green)');
  const third = w.listNode.querySelector('.eql-item[data-oid="3"]');
  assert.equal(third.querySelector('.eql-title').textContent, '<b>Bold</b> place');
  assert.equal(third.querySelector('.eql-title b'), null, 'place is text, not markup');
  assert.match(first.querySelector('.eql-meta').textContent, /min ago · \d{4}-\d\d-\d\d \d\d:\d\d · 5\.0 km deep/);
  assert.ok(first.querySelector('.eql-alert-orange'));
  assert.equal(first.querySelector('.eql-tsunami').textContent, 'Tsunami');
  assert.equal(first.querySelector('.eql-link').getAttribute('href'), 'https://earthquake.usgs.gov/earthquakes/eventpage/ev1');
  assert.equal(first.querySelector('.eql-link').getAttribute('rel'), 'noopener noreferrer');
  const unknown = w.listNode.querySelector('.eql-item[data-oid="5"] svg text');
  assert.equal(unknown.textContent, '?');
  // Legend counts add up, with an Unknown chip for the missing magnitude.
  const chips = Array.from(w.legendNode.querySelectorAll('.eql-chip'));
  assert.equal(chips.length, 6);
  assert.equal(chips.reduce((n, c) => n + Number(c.querySelector('.eql-chip-count').textContent), 0), 12);
  w.destroy();
});

test('clicking a list item zooms to it, rings it and opens its popup', async () => {
  const env = setup();
  const w = await openWidget(env);
  const li = w.listNode.querySelector('.eql-item[data-oid="7"]');
  click(li.querySelector('.eql-title'));
  await flush();
  const center = env.map.calls.find((c) => c[0] === 'centerAt');
  assert.deepEqual([center[1].x, center[1].y], [700, 50]);
  assert.deepEqual(env.map.calls.find((c) => c[0] === 'setScale'), ['setScale', 250000]);
  assert.equal(w._highlightLayer.graphics.length, 1);
  const ring = w._highlightLayer.graphics[0];
  assert.equal(ring.geometry.x, 700);
  assert.equal(ring.symbol.args[2].args[1].value, '#00e5ff', 'ring in the highlight color');
  const iw = env.map.infoWindow;
  assert.equal(iw.features.length, 1);
  assert.equal(iw.features[0].attributes.OBJECTID, 7);
  assert.equal(iw.shownAt.x, 700);
  const html = iw.features[0].infoTemplate.content(iw.features[0]);
  assert.match(html, /Magnitude<\/th><td>[\d.]+ ml/);
  assert.match(iw.features[0].infoTemplate.title(iw.features[0]), /^M [\d.]+ - Place 7$/);
  const sel = w.listNode.querySelector('.eql-selected');
  assert.equal(sel.getAttribute('data-oid'), '7');
  assert.equal(sel.getAttribute('aria-selected'), 'true');
  assert.equal(w.published.pop().earthquake.oid, 7);
  w.destroy();
});

test('zooming does not zoom out when already closer than the zoom scale', async () => {
  const env = setup();
  const w = await openWidget(env);
  env.map.scale = 50000;
  click(w.listNode.querySelector('.eql-item[data-oid="2"]'));
  await flush();
  assert.ok(env.map.calls.some((c) => c[0] === 'centerAt'));
  assert.ok(!env.map.calls.some((c) => c[0] === 'setScale'));
  w.destroy();
});

test('zoom and popup can be turned off; the event link does not select', async () => {
  const env = setup();
  const w = await openWidget(env, { zoomOnClick: false, showPopup: false });
  click(w.listNode.querySelector('.eql-item[data-oid="2"] .eql-link'));
  assert.equal(w.listNode.querySelector('.eql-selected'), null);
  click(w.listNode.querySelector('.eql-item[data-oid="2"]'));
  await flush();
  assert.equal(env.map.calls.length, 0);
  assert.equal(env.map.infoWindow.features.length, 0);
  assert.equal(w._highlightLayer.graphics.length, 1, 'still ringed');
  w.destroy();
});

test('clicking an earthquake on the map selects its item, draws it if needed and scrolls to it', async () => {
  const env = setup({ count: 30 });
  const w = await openWidget(env, { renderBatch: 20 });
  assert.equal(items(w).length, 20);
  assert.ok(!w.moreButton.classList.contains('eql-hidden'));
  assert.equal(w.moreButton.textContent, 'Show 10 more (10 left)');
  const last = oids(w).length ? w._view[25].oid : null;   // the 26th item, not drawn yet
  const layer = env.map.getLayer('eql1_quakes');
  layer.emit('click', { graphic: { attributes: { OBJECTID: String(last) } } });
  await flush();
  assert.equal(items(w).length, 30, 'drew the next batch');
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), String(last));
  assert.deepEqual(env.scrolled, [String(last)]);
  assert.equal(env.map.calls.length, 0, 'no zoom for a map click');
  assert.equal(w._highlightLayer.graphics.length, 1);
  // The popup the map then opens for that feature does not select it again.
  const g = new (env.esri['esri/graphic'])(null, null, { OBJECTID: last });
  g._layer = layer;
  env.map.infoWindow.userSelect(g);
  await flush();
  assert.deepEqual(env.scrolled, [String(last)]);
  w.destroy();
});

test('stepping through popup features on the map selects each one', async () => {
  const env = setup();
  const w = await openWidget(env);
  const layer = env.map.getLayer('eql1_quakes');
  const G = env.esri['esri/graphic'];
  for (const oid of [3, 9]) {
    const g = new G(null, null, { OBJECTID: oid });
    g._layer = layer;
    env.map.infoWindow.userSelect(g);
  }
  await flush();
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), '9');
  // A feature from another layer is ignored.
  env.map.infoWindow.userSelect(new G(null, null, { OBJECTID: 4 }));
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), '9');
  w.destroy();
});

test('a map click on a feature hidden by the filters says so', async () => {
  const env = setup();
  const w = await openWidget(env);
  w.searchInput.value = 'Place 1';
  w._applyView();
  env.map.getLayer('eql1_quakes').emit('click', { graphic: { attributes: { OBJECTID: 3 } } });
  assert.equal(w.statusNode.textContent, 'That earthquake is hidden by the filters above.');
  assert.equal(w._selectedOid, 3);
  env.map.getLayer('eql1_quakes').emit('click', { graphic: { attributes: { OBJECTID: 999 } } });
  assert.match(w.statusNode.textContent, /not in the list/);
  w.destroy();
});

test('layer not drawn: a map click near a loaded earthquake selects it', async () => {
  const env = setup();
  const w = await openWidget(env, { source: { type: 'url', url: USGS, addToMap: false } });
  assert.equal(env.map.getLayer('eql1_quakes'), null);
  assert.equal(env.map.handlerCount('click'), 1);
  // Map is 10,000 m across 1,000 px: 10 m per pixel, tolerance 8 px = 80 m.
  env.map.emit('click', { mapPoint: { x: 430, y: 90 } });
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), '4');
  env.map.emit('click', { mapPoint: { x: 450, y: 50 } });   // 50 m from quakes 4 and 5: either is a fair pick
  assert.ok(['4', '5'].includes(w.listNode.querySelector('.eql-selected').getAttribute('data-oid')));
  env.map.emit('click', { mapPoint: { x: 450, y: 400 } });  // nothing near: selection stays
  assert.ok(w.listNode.querySelector('.eql-selected'));
  w.destroy();
  assert.equal(env.map.handlerCount('click'), 0, 'handler removed on destroy');
});

test('search, minimum magnitude, time window, legend toggle and sort change the list', async () => {
  const env = setup();
  const w = await openWidget(env);
  w.searchInput.value = 'place 12';
  w.searchInput.dispatchEvent(new window.Event('input'));
  assert.equal(items(w).length, 12, 'search waits for typing to pause');
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(oids(w), ['12']);
  assert.match(w.statusNode.textContent, /^1 of 12 earthquakes/);
  w.searchInput.value = 'BOLD';
  w._applyView();
  assert.deepEqual(oids(w), ['3']);

  w.searchInput.value = '';
  w.minMagInput.value = '5';
  w.minMagInput.dispatchEvent(new window.Event('change'));
  const big = w._items.filter((i) => i.mag !== null && i.mag >= 5).length;
  assert.equal(items(w).length, big);

  w.minMagInput.value = '';
  w.timeSelect.value = '1';
  w.timeSelect.dispatchEvent(new window.Event('change'));
  assert.deepEqual(oids(w), ['1'], 'only the quake half an hour old');

  w.timeSelect.value = '0';
  w.timeSelect.dispatchEvent(new window.Event('change'));
  click(w.legendNode.querySelector('.eql-chip[data-key="unknown"]'));
  assert.equal(items(w).length, 11);
  assert.equal(w.legendNode.querySelector('.eql-chip[data-key="unknown"]').getAttribute('aria-pressed'), 'false');
  click(w.legendNode.querySelector('.eql-chip[data-key="unknown"]'));
  assert.equal(items(w).length, 12);

  w.sortSelect.value = 'timeDesc';
  w.sortSelect.dispatchEvent(new window.Event('change'));
  assert.deepEqual(oids(w).slice(0, 4), ['1', '2', '3', '4']);
  w.searchInput.value = 'nothing like this';
  w._applyView();
  assert.equal(w.listNode.querySelector('.eql-empty').textContent, 'No earthquakes match.');
  w.destroy();
});

test('config sets the opening sort, minimum magnitude and an unusual time window', async () => {
  const env = setup();
  const w = await openWidget(env, { defaultSort: 'timeAsc', minMagnitude: 3, timeWindowHours: 6 });
  assert.equal(w.sortSelect.value, 'timeAsc');
  assert.equal(w.minMagInput.value, '3');
  assert.equal(w.timeSelect.value, '6');
  assert.equal(w.timeSelect.selectedOptions[0].textContent, 'Past 6 hours');
  const shown = w._view.map((i) => i.time);
  assert.deepEqual(shown, shown.slice().sort((a, b) => a - b));
  assert.ok(w._view.every((i) => i.mag >= 3));
  w.destroy();
});

test('keyboard: arrows move between items, Enter selects and zooms', async () => {
  const env = setup();
  const w = await openWidget(env);
  const list = items(w);
  assert.equal(list[0].getAttribute('tabindex'), '0');
  list[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  assert.equal(document.activeElement, list[1]);
  list[1].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await flush();
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), list[1].getAttribute('data-oid'));
  assert.ok(env.map.calls.some((c) => c[0] === 'centerAt'));
  w.destroy();
});

test('refresh keeps the selection when the quake is still there, and drops it when it is gone', async () => {
  const env = setup();
  const w = await openWidget(env);
  click(w.listNode.querySelector('.eql-item[data-oid="6"]'));
  await flush();
  env.services[USGS].features.push({ attributes: { OBJECTID: 50, mag: 7.4, place: 'New big one', event_time_utc_date_fmt: env.now }, geometry: { x: 1, y: 1 } });
  click(w.refreshButton);
  await w._loading; await flush();
  assert.equal(oids(w)[0], '50');
  assert.equal(w.listNode.querySelector('.eql-selected').getAttribute('data-oid'), '6');
  env.services[USGS].features = env.services[USGS].features.filter((f) => f.attributes.OBJECTID !== 6);
  await w._reload(); await flush();
  assert.equal(w.listNode.querySelector('.eql-selected'), null);
  assert.equal(w._highlightLayer.graphics.length, 0);
  w.destroy();
});

test('a slow old load never overwrites a newer one', async () => {
  const env = setup();
  const w = await openWidget(env);
  env.services[USGS].delay = 30;
  const first = w._reload();
  env.services[USGS].delay = 0;
  env.services[USGS].features = env.services[USGS].features.slice(0, 3);
  await w._reload();
  await first; await flush();
  assert.equal(w._items.length, 3);
  w.destroy();
});

test('auto refresh runs only while open', async () => {
  const env = setup();
  const realSet = global.setInterval;
  const timers = [];
  global.setInterval = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
  global.clearInterval = () => {};
  try {
    const w = await openWidget(env, { refreshMinutes: 2 });
    assert.equal(timers[0].ms, 120000);
    const before = env.log.length;
    timers[0].fn();
    await w._loading; await flush();
    assert.ok(env.log.length > before);
    w.onClose();
    const after = env.log.length;
    timers[0].fn();
    await flush();
    assert.equal(env.log.length, after, 'no load while closed');
    assert.equal(w._highlightLayer.graphics.length, 0);
    w.destroy();
  } finally {
    global.setInterval = realSet;
  }
});

test('auto: uses an earthquake layer already in the web map instead of adding USGS', async () => {
  const mapLayer = {
    id: 'quakes_fl', url: OTHER, objectIdField: 'OBJECTID', loaded: true, maxRecordCount: 3,
    fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'MAGNITUDE', type: 'esriFieldTypeDouble' }, { name: 'LOCATION', type: 'esriFieldTypeString' }],
    getDefinitionExpression: () => 'MAGNITUDE > 0', on() { return { remove() {} }; }
  };
  const env = setup({
    mapLayers: [
      { id: 'pipes', title: 'Pipelines', layerObject: { loaded: true, fields: [{ name: 'DIAM', type: 'esriFieldTypeDouble' }] } },
      { id: 'quakes', title: 'Seismic events', layerObject: mapLayer }
    ]
  });
  const w = await openWidget(env);
  assert.equal(env.map.getLayer('eql1_quakes'), null, 'nothing added');
  assert.equal(w._source.layer, mapLayer);
  assert.equal(w._source.fields.magnitude, 'MAGNITUDE');
  assert.equal(w._source.fields.title, 'LOCATION');
  assert.equal(mapLayer.renderer, undefined, 'map layer keeps its own symbols');
  // No pagination: IDs first, then batches no bigger than the service's record limit (3).
  assert.deepEqual(env.log.map((e) => e.op), ['ids', 'features', 'features']);
  assert.equal(env.log[0].where, '(MAGNITUDE > 0)', "the layer's own filter is applied");
  assert.equal(items(w).length, 5);
  assert.match(w.statusNode.textContent, /no time field/);
  assert.equal(w.timeSelect.disabled, true);
  w.destroy();
});

test('map layer chosen in the settings: popup uses the layer template; missing layer is reported', async () => {
  const template = { title: 'from web map' };
  const mapLayer = {
    id: 'q', url: OTHER, objectIdField: 'OBJECTID', loaded: true, infoTemplate: template,
    fields: [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'MAGNITUDE', type: 'esriFieldTypeDouble' }]
  };
  const env = setup({ mapLayers: [{ id: 'q', title: 'My quakes', layerObject: mapLayer }] });
  const w = await openWidget(env, { source: { type: 'map', layerId: 'q' } });
  // The layer does not say its record limit: the service returns 3 of the 5 asked for,
  // and the other 2 are asked for again.
  assert.deepEqual(env.log.filter((e) => e.op === 'features').map((e) => e.objectIds.length), [5, 2]);
  assert.equal(items(w).length, 5);
  click(items(w)[0]);
  await flush();
  assert.equal(env.map.infoWindow.features[0].infoTemplate, template);
  assert.match(w.footerNode.textContent, /^My quakes/);
  w.destroy();

  const env2 = setup();
  const w2 = await openWidget(env2, { source: { type: 'map', layerId: 'gone' } });
  assert.match(w2.statusNode.textContent, /not in this map/);
  assert.ok(w2.statusNode.classList.contains('eql-error'));
  w2.destroy();
});

test('errors: layer that will not load, failed query, no magnitude field, settings field not on the layer', async () => {
  const a = setup({ loadFail: true });
  const wa = await openWidget(a, { source: { type: 'url', url: USGS } });
  assert.match(wa.statusNode.textContent, /could not be loaded/);
  wa.destroy();

  const b = setup({ queryFail: true });
  const wb = await openWidget(b);
  assert.match(wb.statusNode.textContent, /Could not load earthquakes from Earthquakes \(USGS/);
  wb.destroy();

  const c = setup();
  c.services[USGS].fields = [{ name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'NAME', type: 'esriFieldTypeString' }];
  const wc = await openWidget(c);
  assert.match(wc.statusNode.textContent, /No magnitude field/);
  wc.destroy();

  const d = setup();
  const wd = await openWidget(d, { fields: { magnitude: 'MAG_PREF' } });
  assert.match(wd.statusNode.textContent, /not on the layer, so others were used: magnitude/);
  assert.equal(wd._source.fields.magnitude, 'mag');
  wd.destroy();
});

test('more than the maximum: the biggest are kept and the status says how many', async () => {
  const env = setup({ count: 40 });
  const w = await openWidget(env, { maxFeatures: 25 });
  assert.equal(w._items.length, 25);
  assert.match(w.statusNode.textContent, /Only 25 of 40 earthquakes were loaded/);
  const minKept = Math.min(...w._items.filter((i) => i.mag !== null).map((i) => i.mag));
  const dropped = env.services[USGS].features.map((f) => f.attributes.mag).filter((m) => m !== null).sort((x, y) => y - x).slice(25);
  assert.ok(dropped.every((m) => m <= minKept));
  w.destroy();
});
