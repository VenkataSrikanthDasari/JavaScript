'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const TS = pure(path.join(LIB, 'TableService'));
const fu = pure(path.join(LIB, 'fieldUtils'));

const FIELDS = [
  { name: 'OBJECTID', type: 'esriFieldTypeOID' },
  { name: 'NAME', type: 'esriFieldTypeString' },
  { name: 'SIZE', type: 'esriFieldTypeInteger' }
];

function makeSource(over) {
  const fieldList = fu.buildFieldList(FIELDS, {}, 'OBJECTID');
  return Object.assign({
    label: 'Pipes', objectIdField: 'OBJECTID', supportsPagination: true, maxRecordCount: 3, clientSortLimit: 100,
    baseWhere: 'ACTIVE = 1', fieldList, fieldsByKey: fu.byKey(fieldList), searchFields: fu.searchFieldsOf(fieldList),
    outFields: fu.outFieldsOf(fieldList)
  }, over || {});
}

// 10 features; SIZE descending as OBJECTID rises, NAME with a null.
const DATA = Array.from({ length: 10 }, (_, i) => ({ OBJECTID: i + 1, NAME: i === 4 ? null : 'Line ' + (i + 1), SIZE: 100 - i * 10 }));

function fakeAdapters(log) {
  const pick = (q) => DATA.filter((a) => !q.objectIds || q.objectIds.includes(a.OBJECTID));
  return {
    count: (s, q) => { log.push(['count', q.where, q.objectIds]); return Promise.resolve(pick(q).length); },
    queryPage: (s, q) => { log.push(['page', q.where, q.orderBy, q.start, q.num]); return Promise.resolve(pick(q).slice(q.start, q.start + q.num)); },
    queryIds: (s, q) => { log.push(['ids', q.where]); return Promise.resolve(pick(q).map((a) => a.OBJECTID).reverse()); },
    queryByIds: (s, ids, f) => { log.push(['byIds', ids.slice(), f.slice()]); return Promise.resolve(DATA.filter((a) => ids.includes(a.OBJECTID)).reverse()); }
  };
}

test('paginated service: count + one page, sorted on the server, filters and search joined', async () => {
  const log = [];
  const svc = TS.createTableService(fakeAdapters(log));
  const res = await svc.read(makeSource(), {
    skip: 3, take: 3, sort: [{ field: 'f2', dir: 'desc' }],
    filter: { logic: 'and', filters: [{ field: 'f2', operator: 'gte', value: 20 }, { field: 'bogus', operator: 'eq', value: 1 }] }
  }, { searchText: 'line' });
  assert.equal(res.total, 10);
  assert.deepEqual(res.data.map((r) => r.__oid), [4, 5, 6]);
  assert.equal(res.skippedFilters, 1);
  const page = log.find((l) => l[0] === 'page');
  assert.equal(page[1], "(ACTIVE = 1) AND (UPPER(NAME) LIKE '%LINE%') AND (SIZE >= 20)");
  assert.deepEqual(page[2], ['SIZE DESC', 'OBJECTID ASC']);
  assert.deepEqual([page[3], page[4]], [3, 3]);
});

test('"selected only" with nothing selected asks the service nothing', async () => {
  const log = [];
  const res = await TS.createTableService(fakeAdapters(log)).read(makeSource(), { skip: 0, take: 5 }, { objectIds: [] });
  assert.deepEqual(res, { data: [], total: 0, skippedFilters: 0, sortIgnored: false });
  assert.equal(log.length, 0);
});

test('old service: IDs, then the page by ID, in the right order', async () => {
  const log = [];
  const svc = TS.createTableService(fakeAdapters(log));
  const res = await svc.read(makeSource({ supportsPagination: false }), { skip: 2, take: 3 }, {});
  assert.equal(res.total, 10);
  assert.deepEqual(res.data.map((r) => r.__oid), [3, 4, 5]);
  assert.deepEqual(log.map((l) => l[0]), ['ids', 'byIds']);
});

test('old service: sorting in the browser when small enough, and empty values last', async () => {
  const log = [];
  const svc = TS.createTableService(fakeAdapters(log));
  const res = await svc.read(makeSource({ supportsPagination: false }), { skip: 0, take: 4, sort: [{ field: 'f1', dir: 'desc' }] }, {});
  // NAME desc as text: Line 9, Line 8, Line 7, Line 6, ..., Line 10, Line 1, then the null.
  assert.deepEqual(res.data.map((r) => r.__oid), [9, 8, 7, 6]);
  assert.equal(res.sortIgnored, false);
  // Sort values read in chunks of maxRecordCount (3): 10 IDs = 4 chunks, then 1 page chunk... page of 4 = 2 chunks.
  assert.equal(log.filter((l) => l[0] === 'byIds').length, 4 + 2);
  assert.deepEqual(log[1][2], ['NAME', 'OBJECTID']);
  const all = await svc.readAll(makeSource({ supportsPagination: false }), { sort: [{ field: 'f1', dir: 'asc' }] }, {}, 100);
  assert.equal(all.rows[all.rows.length - 1].__oid, 5);   // the null NAME
});

test('old service: too many rows to sort in the browser keeps ID order and says so', async () => {
  const svc = TS.createTableService(fakeAdapters([]));
  const res = await svc.read(makeSource({ supportsPagination: false, clientSortLimit: 5 }), { skip: 0, take: 3, sort: [{ field: 'f2', dir: 'asc' }] }, {});
  assert.deepEqual(res.data.map((r) => r.__oid), [1, 2, 3]);
  assert.equal(res.sortIgnored, true);
});

test('export reads every page up to the limit', async () => {
  const log = [];
  const svc = TS.createTableService(fakeAdapters(log));
  const progress = [];
  const all = await svc.readAll(makeSource(), {}, {}, 7, (n, t) => progress.push([n, t]));
  assert.equal(all.rows.length, 7);
  assert.equal(all.total, 10);
  assert.equal(all.truncated, true);
  assert.deepEqual(log.filter((l) => l[0] === 'page').map((l) => [l[3], l[4]]), [[0, 3], [3, 3], [6, 1]]);
  assert.deepEqual(progress, [[3, 7], [6, 7], [7, 7]]);
  const full = await svc.readAll(makeSource(), {}, {}, 1000);
  assert.equal(full.truncated, false);
  assert.deepEqual(full.rows.map((r) => r.__oid), DATA.map((a) => a.OBJECTID));
});

test('export stops if the service returns no rows before the count is reached', async () => {
  const adapters = fakeAdapters([]);
  adapters.count = () => Promise.resolve(50);
  adapters.queryPage = (s, q) => Promise.resolve(q.start === 0 ? DATA.slice(0, 3) : []);
  const all = await TS.createTableService(adapters).readAll(makeSource(), {}, {}, 1000);
  assert.equal(all.rows.length, 3);
  assert.equal(all.truncated, true);
});

test('old-service export and helpers', async () => {
  const all = await TS.createTableService(fakeAdapters([])).readAll(makeSource({ supportsPagination: false }), {}, { objectIds: [2, 9] }, 1000);
  assert.deepEqual(all.rows.map((r) => r.__oid), [2, 9]);
  assert.deepEqual(TS.chunks([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepEqual(TS.orderByIds([{ objectid: 2 }, { objectid: 1 }], [1, 2, 3], 'OBJECTID').map((a) => a.objectid), [1, 2]);
  assert.deepEqual(TS.sortAttributes([{ A: 'b' }, { A: null }, { A: 'a' }], ['A DESC']).map((a) => a.A), ['b', 'a', null]);
});

test('a failing query rejects', async () => {
  const adapters = fakeAdapters([]);
  adapters.count = () => Promise.reject(new Error('500'));
  await assert.rejects(TS.createTableService(adapters).read(makeSource(), { skip: 0, take: 3 }, {}), /500/);
});
