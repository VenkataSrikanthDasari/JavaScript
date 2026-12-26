'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const fu = pure(path.join(LIB, 'fieldUtils'));

const FIELDS = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID', alias: 'OBJECTID' },
  { name: 'SDE.PIPE.LINE_NAME', type: 'esriFieldTypeString', alias: 'Line <name>', length: 50 },
  { name: 'DIAMETER', type: 'esriFieldTypeDouble', alias: 'Diameter (in)' },
  { name: 'INSTALL_DATE', type: 'esriFieldTypeDate', alias: 'Installed' },
  { name: 'STATUS', type: 'esriFieldTypeString', alias: 'Status', domain: { type: 'codedValue', codedValues: [{ code: 'ACT', name: 'Active' }, { code: 'ABD', name: 'Abandoned' }] } },
  { name: 'SHAPE', type: 'esriFieldTypeGeometry' },
  { name: 'GlobalID', type: 'esriFieldTypeGlobalID' },
  { name: 'DOC', type: 'esriFieldTypeBlob' },
  { name: 'Shape__Length', type: 'esriFieldTypeDouble' }
];

test('with no field list, every displayable field is shown, keyed f0, f1, ...', () => {
  const list = fu.buildFieldList(FIELDS, {}, 'OBJECTID');
  assert.deepEqual(list.map((f) => f.name), ['OBJECTID', 'SDE.PIPE.LINE_NAME', 'DIAMETER', 'INSTALL_DATE', 'STATUS', 'GlobalID', 'Shape__Length']);
  assert.deepEqual(list.map((f) => f.key), ['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6']);
  assert.equal(list[0].isObjectId, true);
  assert.equal(list[3].kendoType, 'date');
  assert.equal(list[4].hasDomain, true);
  assert.deepEqual(list[4].domainValues, [{ text: 'Active', value: 'ACT' }, { text: 'Abandoned', value: 'ABD' }]);
  // Default search fields: visible text fields without a domain.
  assert.deepEqual(list.filter((f) => f.searchable).map((f) => f.name), ['SDE.PIPE.LINE_NAME', 'GlobalID']);
});

test('a configured field list sets order, aliases and hidden columns; the object ID is always there', () => {
  const list = fu.buildFieldList(FIELDS, {
    fields: [{ name: 'status' }, { name: 'DIAMETER', alias: 'Size', visible: false }, { name: 'SHAPE' }, { name: 'MISSING' }],
    searchFields: ['STATUS', 'diameter']
  }, 'OBJECTID');
  assert.deepEqual(list.map((f) => [f.name, f.alias, f.visible]), [
    ['OBJECTID', 'OBJECTID', false],
    ['STATUS', 'Status', true],
    ['DIAMETER', 'Size', false]
  ]);
  assert.deepEqual(list.filter((f) => f.searchable).map((f) => f.name), ['STATUS', 'DIAMETER']);
});

test('columns carry formats and domain values; schema keys rows on __oid', () => {
  const list = fu.buildFieldList(FIELDS, {}, 'OBJECTID');
  const cols = fu.buildColumns(list, { dateFormat: 'MM/dd/yyyy' });
  const byField = Object.fromEntries(cols.map((c) => [c.field, c]));
  assert.equal(byField.f3.format, '{0:MM/dd/yyyy}');
  assert.equal(byField.f2.format, '{0:n2}');
  assert.equal(byField.f0.format, undefined);
  assert.deepEqual(byField.f4.values, list[4].domainValues);
  assert.equal(fu.buildColumns(list, { showDomainNames: false })[4].values, undefined);
  const model = fu.schemaModel(list);
  assert.equal(model.id, '__oid');
  assert.equal(model.fields.f3.type, 'date');
  assert.equal(model.fields.f4.type, 'string');
  assert.equal(model.fields.f2.type, 'number');
});

test('rows: dates become Date objects, missing values null, names match in any case', () => {
  const list = fu.buildFieldList(FIELDS, {}, 'OBJECTID');
  const row = fu.rowFromAttributes({ objectid: 7, 'SDE.PIPE.LINE_NAME': 'Line 7', INSTALL_DATE: Date.UTC(2020, 0, 2), STATUS: 'ACT' }, list, 'OBJECTID');
  assert.equal(row.__oid, 7);
  assert.equal(row.f0, 7);
  assert.equal(row.f1, 'Line 7');
  assert.ok(row.f3 instanceof Date);
  assert.equal(row.f3.getTime(), Date.UTC(2020, 0, 2));
  assert.equal(row.f2, null);
  assert.equal(row.f4, 'ACT');
  assert.equal(fu.rowFromAttributes({ OBJECTID: 1, INSTALL_DATE: 'garbage' }, list, 'OBJECTID').f3, null);
});

test('helper lists', () => {
  const list = fu.buildFieldList(FIELDS, {}, 'OBJECTID');
  assert.equal(fu.byKey(list).f2.name, 'DIAMETER');
  assert.deepEqual(fu.outFieldsOf(list).slice(0, 2), ['OBJECTID', 'SDE.PIPE.LINE_NAME']);
  assert.equal(fu.kendoType('esriFieldTypeBigInteger'), 'number');
  assert.equal(fu.kendoType('esriFieldTypeDateOnly'), 'string');
});
