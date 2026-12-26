'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const sql = pure(path.join(LIB, 'sqlUtils'));

const F = {
  f0: { key: 'f0', name: 'OBJECTID', kendoType: 'number' },
  f1: { key: 'f1', name: 'LINE_NAME', kendoType: 'string' },
  f2: { key: 'f2', name: 'DIAMETER', kendoType: 'number' },
  f3: { key: 'f3', name: 'INSTALL_DATE', kendoType: 'date' },
  f4: { key: 'f4', name: 'STATUS', kendoType: 'string', hasDomain: true },
  f5: { key: 'f5', name: 'MATERIAL_CD', kendoType: 'number', hasDomain: true }
};

test('strings are quoted with doubled apostrophes', () => {
  assert.equal(sql.quoteString("O'Brien"), "'O''Brien'");
  assert.equal(sql.quoteString("x'; DROP TABLE t; --"), "'x''; DROP TABLE t; --'");
});

test('timestamps are written in UTC', () => {
  assert.equal(sql.timestampLiteral(new Date(Date.UTC(2024, 4, 1, 13, 5, 9))), "timestamp '2024-05-01 13:05:09'");
  assert.equal(sql.timestampLiteral('not a date'), null);
});

test('numbers are checked before they reach the SQL', () => {
  assert.equal(sql.toNumber('1,250.5'), 1250.5);
  assert.equal(sql.toNumber('12abc'), null);
  assert.equal(sql.toNumber('1 OR 1=1'), null);
  assert.equal(sql.toNumber(Infinity), null);
  assert.equal(sql.conditionToSql({ field: 'f2', operator: 'gt', value: '1; DELETE' }, F), null);
});

test('text operators ignore case and use LIKE', () => {
  const c = (operator, value) => sql.conditionToSql({ field: 'f1', operator, value }, F);
  assert.equal(c('contains', 'line'), "UPPER(LINE_NAME) LIKE '%LINE%'");
  assert.equal(c('startswith', "o'b"), "UPPER(LINE_NAME) LIKE 'O''B%'");
  assert.equal(c('endswith', 'x'), "UPPER(LINE_NAME) LIKE '%X'");
  assert.equal(c('doesnotcontain', 'a'), "(LINE_NAME IS NULL OR NOT UPPER(LINE_NAME) LIKE '%A%')");
  assert.equal(c('eq', 'Line 7'), "UPPER(LINE_NAME) = 'LINE 7'");
  assert.equal(c('neq', 'Line 7'), "(LINE_NAME IS NULL OR UPPER(LINE_NAME) <> 'LINE 7')");
  assert.equal(sql.conditionToSql({ field: 'f1', operator: 'eq', value: 'Ab', ignoreCase: false }, F), "LINE_NAME = 'Ab'");
  assert.equal(c('isempty'), "(LINE_NAME IS NULL OR LINE_NAME = '')");
  assert.equal(c('isnotnullorempty'), "(LINE_NAME IS NOT NULL AND LINE_NAME <> '')");
});

test('number and null operators', () => {
  assert.equal(sql.conditionToSql({ field: 'f2', operator: 'gte', value: 12 }, F), 'DIAMETER >= 12');
  assert.equal(sql.conditionToSql({ field: 'f2', operator: 'neq', value: 12 }, F), '(DIAMETER <> 12 OR DIAMETER IS NULL)');
  assert.equal(sql.conditionToSql({ field: 'f2', operator: 'isnull' }, F), 'DIAMETER IS NULL');
  assert.equal(sql.conditionToSql({ field: 'f2', operator: 'contains', value: 1 }, F), null);
});

test('a date picker value means the whole local day', () => {
  const day = new Date(2024, 4, 1, 15, 30);   // local
  const from = sql.timestampLiteral(new Date(2024, 4, 1));
  const to = sql.timestampLiteral(new Date(2024, 4, 2));
  assert.equal(sql.conditionToSql({ field: 'f3', operator: 'eq', value: day }, F), '(INSTALL_DATE >= ' + from + ' AND INSTALL_DATE < ' + to + ')');
  assert.equal(sql.conditionToSql({ field: 'f3', operator: 'lte', value: day }, F), 'INSTALL_DATE < ' + to);
  assert.equal(sql.conditionToSql({ field: 'f3', operator: 'gt', value: day }, F), 'INSTALL_DATE >= ' + to);
  assert.equal(sql.conditionToSql({ field: 'f3', operator: 'lt', value: day }, F), 'INSTALL_DATE < ' + from);
  assert.match(sql.conditionToSql({ field: 'f3', operator: 'neq', value: day }, F), /IS NULL\)$/);
});

test('coded value domains are filtered by code', () => {
  assert.equal(sql.conditionToSql({ field: 'f4', operator: 'eq', value: 'ACT' }, F), "STATUS = 'ACT'");
  assert.equal(sql.conditionToSql({ field: 'f5', operator: 'eq', value: 3 }, F), 'MATERIAL_CD = 3');
});

test('unknown fields never reach the SQL', () => {
  assert.equal(sql.conditionToSql({ field: 'OBJECTID) OR (1=1', operator: 'eq', value: 1 }, F), null);
  const r = sql.filterToWhere({ logic: 'and', filters: [{ field: 'nope', operator: 'eq', value: 1 }, { field: 'f2', operator: 'eq', value: 8 }] }, F);
  assert.equal(r.where, 'DIAMETER = 8');
  assert.equal(r.skipped, 1);
});

test('nested filters keep their logic', () => {
  const r = sql.filterToWhere({
    logic: 'and',
    filters: [
      { logic: 'or', filters: [{ field: 'f2', operator: 'eq', value: 8 }, { field: 'f2', operator: 'eq', value: 12 }] },
      { field: 'f1', operator: 'startswith', value: 'L' }
    ]
  }, F);
  assert.equal(r.where, "((DIAMETER = 8 OR DIAMETER = 12) AND UPPER(LINE_NAME) LIKE 'L%')");
  assert.equal(sql.filterToWhere(null, F).where, '');
  assert.equal(sql.filterToWhere({ logic: 'and', filters: [] }, F).where, '');
});

test('sort becomes orderByFields with the object ID last', () => {
  assert.deepEqual(sql.sortToOrderBy([{ field: 'f2', dir: 'desc' }, { field: 'f1', dir: 'asc' }], F, 'OBJECTID'), ['DIAMETER DESC', 'LINE_NAME ASC', 'OBJECTID ASC']);
  assert.deepEqual(sql.sortToOrderBy(undefined, F, 'OBJECTID'), ['OBJECTID ASC']);
  assert.deepEqual(sql.sortToOrderBy([{ field: 'f0', dir: 'desc' }], F, 'OBJECTID'), ['OBJECTID DESC']);
  assert.deepEqual(sql.sortToOrderBy([{ field: 'evil', dir: 'asc' }, { field: 'f2' }], F, 'OBJECTID'), ['OBJECTID ASC']);
  assert.deepEqual(sql.sortToOrderBy({ field: 'f2', dir: 'asc' }, F, 'OBJECTID'), ['DIAMETER ASC', 'OBJECTID ASC']);
});

test('search looks in text fields, and in number fields when the text is a number', () => {
  const fields = [F.f1, F.f2];
  assert.equal(sql.searchToWhere('  ', fields), '');
  assert.equal(sql.searchToWhere("o'b", fields), "UPPER(LINE_NAME) LIKE '%O''B%'");
  assert.equal(sql.searchToWhere('12', fields), "(UPPER(LINE_NAME) LIKE '%12%' OR DIAMETER = 12)");
  assert.equal(sql.searchToWhere('abc', [F.f2]), '1=0');
});

test('where parts are joined with AND', () => {
  assert.equal(sql.combineWhere(['', null, '1=1']), '1=1');
  assert.equal(sql.combineWhere(['A = 1']), 'A = 1');
  assert.equal(sql.combineWhere(['A = 1 OR B = 2', 'C = 3']), '(A = 1 OR B = 2) AND (C = 3)');
});
