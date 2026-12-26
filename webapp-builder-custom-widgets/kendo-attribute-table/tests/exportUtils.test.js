'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const ex = pure(path.join(LIB, 'exportUtils'));

const FIELDS = [
  { key: 'f0', name: 'OBJECTID', alias: 'ID', kendoType: 'number' },
  { key: 'f1', name: 'NAME', alias: 'Line, name', kendoType: 'string' },
  { key: 'f2', name: 'STATUS', alias: 'Status', kendoType: 'string', hasDomain: true, domainValues: [{ text: 'Active', value: 'ACT' }] },
  { key: 'f3', name: 'D', alias: 'Installed', kendoType: 'date' },
  { key: 'f4', name: 'P', alias: 'Pressure', kendoType: 'number' }
];
const when = new Date(2024, 4, 1, 9, 5, 0);
const ROWS = [
  { f0: 1, f1: 'Line "A"', f2: 'ACT', f3: when, f4: -12.5 },
  { f0: 2, f1: '=HYPERLINK("http://x")', f2: 'ZZZ', f3: null, f4: null },
  { f0: 3, f1: 'two\nlines', f2: null, f3: when, f4: 0 }
];

test('CSV: quoted where needed, domain names, local dates, formula guard, BOM', () => {
  const csv = ex.toCsv(ROWS, FIELDS, {});
  assert.ok(csv.startsWith('\ufeff'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines[0], 'ID,"Line, name",Status,Installed,Pressure');
  assert.equal(lines[1], '1,"Line ""A""",Active,2024-05-01 09:05:00,-12.5');
  assert.equal(lines[2], '2,"\'=HYPERLINK(""http://x"")",ZZZ,,');
  assert.equal(csv.slice(1).split('\r\n')[3], '3,"two\nlines",,2024-05-01 09:05:00,0');
  assert.ok(csv.includes('"two\nlines"'));
  assert.ok(csv.endsWith('\r\n'));
  const codes = ex.toCsv(ROWS, FIELDS, { showDomainNames: false });
  assert.ok(codes.includes(',ACT,'));
});

test('formula guard only touches text', () => {
  assert.equal(ex.guardFormula('+1'), "'+1");
  assert.equal(ex.guardFormula('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(ex.guardFormula(-3), -3);
  assert.equal(ex.guardFormula('Line 1'), 'Line 1');
});

test('Excel sheet keeps numbers and dates typed, bold header, safe title', () => {
  const wb = ex.toWorkbookOptions(ROWS, FIELDS, { sheetTitle: 'Gas/Lines: [2024]' });
  const sheet = wb.sheets[0];
  assert.equal(sheet.title, 'Gas Lines   2024 ');
  assert.equal(sheet.rows.length, 4);
  assert.deepEqual(sheet.rows[0].cells.map((c) => c.value), ['ID', 'Line, name', 'Status', 'Installed', 'Pressure']);
  assert.equal(sheet.rows[0].cells[0].bold, true);
  const r1 = sheet.rows[1].cells;
  assert.equal(r1[0].value, 1);
  assert.equal(r1[2].value, 'Active');
  assert.ok(r1[3].value instanceof Date);
  assert.equal(r1[3].format, 'yyyy-mm-dd hh:mm');
  assert.equal(r1[4].value, -12.5);
  assert.equal(sheet.rows[2].cells[1].value, '\'=HYPERLINK("http://x")');
  assert.equal(sheet.rows[2].cells[3].value, null);
  assert.deepEqual(sheet.filter, { from: 0, to: 4 });
  assert.equal(ex.toWorkbookOptions([], [], { sheetTitle: 'x'.repeat(50) }).sheets[0].title.length, 31);
});

test('file names', () => {
  assert.equal(ex.exportFileName('Gas Pipelines / Main', 'csv', new Date(2026, 11, 26, 14, 5)), 'Gas_Pipelines_Main_2026-12-26_1405.csv');
  assert.equal(ex.exportFileName('???', 'xlsx', new Date(2026, 0, 1, 0, 0)), 'table_2026-01-01_0000.xlsx');
});
