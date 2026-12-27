'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const cu = pure(path.join(__dirname, '..', 'EarthquakeList', 'lib', 'configUtils'));

// Field list of the USGS "M2.5+ Recent Earthquakes" layer (MapServer/0), as its REST page lists it.
const USGS_FIELDS = [
  ['OBJECTID', 'OID'], ['Shape', 'Geometry'], ['id', 'String'], ['mag', 'Double'], ['place', 'String'], ['url', 'String'],
  ['detail', 'String'], ['felt', 'Integer'], ['cdi', 'Double'], ['mmi', 'Double'], ['alert', 'String'], ['status', 'String'],
  ['tsunami', 'SmallInteger'], ['sig', 'Integer'], ['net', 'String'], ['ids', 'String'], ['sources', 'String'], ['types', 'String'],
  ['nst', 'Integer'], ['dmin', 'Double'], ['rms', 'Double'], ['gap', 'Integer'], ['magType', 'String'], ['title', 'String'],
  ['event_time_utc_date_fmt', 'Date'], ['last_update_utc_date_fmt', 'Date'], ['longitude', 'String'], ['latitude', 'String'],
  ['depth', 'String'], ['longitude_num', 'Double'], ['latitude_num', 'Double'], ['depth_num', 'Double']
].map(([name, t]) => ({ name, type: 'esriFieldType' + t }));

test('normalizeConfig fills every default', () => {
  const c = cu.normalizeConfig({});
  assert.equal(c.source.type, 'auto');
  assert.equal(c.source.url, cu.USGS_URL);
  assert.equal(c.where, '1=1');
  assert.equal(c.classes.length, 5);
  assert.equal(c.defaultSort, 'magDesc');
  assert.equal(c.minMagnitude, null);
  assert.equal(c.zoomScale, 250000);
  assert.equal(c.refreshMinutes, 5);
  assert.deepEqual(Object.keys(c.fields), cu.FIELD_KEYS);
  assert.deepEqual(cu.normalizeConfig(null), c);
});

test('normalizeConfig cleans bad values', () => {
  const c = cu.normalizeConfig({
    source: { type: 'ftp', url: 'javascript:alert(1)', addToMap: 'false' },
    where: '   ',
    defaultSort: 'random',
    minMagnitude: '4,5',
    maxFeatures: -3,
    renderBatch: '1e9',
    clickTolerance: 'x',
    highlightColor: 'blue',
    refreshMinutes: '2.5',
    fields: { magnitude: '  MAG ', bogus: 'x' }
  });
  assert.equal(c.source.type, 'auto');
  assert.equal(c.source.url, cu.USGS_URL, 'non-http address replaced');
  assert.equal(c.source.addToMap, false);
  assert.equal(c.where, '1=1');
  assert.equal(c.defaultSort, 'magDesc');
  assert.equal(c.minMagnitude, 4.5);
  assert.equal(c.maxFeatures, 1);
  assert.equal(c.renderBatch, 5000);
  assert.equal(c.clickTolerance, 8);
  assert.equal(c.highlightColor, '#00e5ff');
  assert.equal(c.refreshMinutes, 2.5);
  assert.equal(c.fields.magnitude, 'MAG');
  assert.ok(!('bogus' in c.fields));
});

test('normalizeConfig strips a trailing slash from the address and keeps the config stable', () => {
  const c = cu.normalizeConfig({ source: { url: 'https://gis.example.com/arcgis/rest/services/Quakes/FeatureServer/0/' } });
  assert.equal(c.source.url, 'https://gis.example.com/arcgis/rest/services/Quakes/FeatureServer/0');
  assert.deepEqual(cu.normalizeConfig(c), c, 'normalizing twice changes nothing');
});

test('guessFields finds the USGS fields, numeric depth over text depth', () => {
  assert.deepEqual(cu.guessFields(USGS_FIELDS), {
    magnitude: 'mag', title: 'place', time: 'event_time_utc_date_fmt', depth: 'depth_num',
    url: 'url', alert: 'alert', tsunami: 'tsunami', magType: 'magType'
  });
});

test('guessFields works with other naming and skips wrong types', () => {
  const g = cu.guessFields([
    { name: 'OBJECTID', type: 'esriFieldTypeOID' },
    { name: 'Magnitude', type: 'esriFieldTypeString' },     // text: not a magnitude
    { name: 'EQ_MAGNITUDE', type: 'esriFieldTypeDouble' },
    { name: 'Location_Name', type: 'esriFieldTypeString' },
    { name: 'Event Date', type: 'esriFieldTypeDate' },
    { name: 'Depth_km', type: 'esriFieldTypeDouble' }
  ]);
  assert.equal(g.magnitude, 'EQ_MAGNITUDE');
  assert.equal(g.title, 'Location_Name');
  assert.equal(g.time, 'Event Date');
  assert.equal(g.depth, 'Depth_km');
  assert.equal(g.url, '');
  assert.deepEqual(cu.guessFields(undefined).magnitude, '');
});

test('resolveFields: settings win when the field exists (any case); missing ones fall back and are reported', () => {
  const r = cu.resolveFields({ magnitude: 'MAG', title: 'title', depth: 'no_such' }, USGS_FIELDS);
  assert.equal(r.fields.magnitude, 'mag');
  assert.equal(r.fields.title, 'title');
  assert.equal(r.fields.depth, 'depth_num');
  assert.deepEqual(r.missing, ['depth']);
});

test('resolveFields trusts the settings when the layer gave no field list', () => {
  const r = cu.resolveFields({ magnitude: 'M' }, []);
  assert.equal(r.fields.magnitude, 'M');
  assert.deepEqual(r.missing, []);
});

test('looksLikeQuakeLayer needs both an earthquake-like title and a magnitude field', () => {
  assert.equal(cu.looksLikeQuakeLayer('Recent Earthquakes', USGS_FIELDS), true);
  assert.equal(cu.looksLikeQuakeLayer('Seismic events', USGS_FIELDS), true);
  assert.equal(cu.looksLikeQuakeLayer('Pipelines', USGS_FIELDS), false);
  assert.equal(cu.looksLikeQuakeLayer('Earthquake zones', [{ name: 'ZONE', type: 'esriFieldTypeString' }]), false);
});

test('outFieldsFor and joinWhere', () => {
  assert.deepEqual(cu.outFieldsFor('OBJECTID', { magnitude: 'mag', title: 'place', time: '', depth: 'depth_num', url: 'url', alert: '', tsunami: '', magType: 'mag' }),
    ['OBJECTID', 'mag', 'place', 'depth_num', 'url']);
  assert.equal(cu.joinWhere('1=1', ''), '1=1');
  assert.equal(cu.joinWhere('mag >= 4', ' 1 = 1 ', "net = 'us'"), "(mag >= 4) AND (net = 'us')");
});
