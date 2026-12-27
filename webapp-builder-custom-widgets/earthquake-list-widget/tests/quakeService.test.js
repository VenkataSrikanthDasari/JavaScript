'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pure } = require('./harness/amd');

const qs = pure(path.join(__dirname, '..', 'EarthquakeList', 'lib', 'QuakeService'));

function fakeService(n) {
  const rows = Array.from({ length: n }, (_, i) => ({ attributes: { OBJECTID: i + 1, mag: ((i * 37) % 70) / 10 } }));
  const calls = [];
  const sorted = () => rows.slice().sort((a, b) => (b.attributes.mag - a.attributes.mag) || (a.attributes.OBJECTID - b.attributes.OBJECTID));
  return {
    calls,
    adapters: {
      count(src, q) { calls.push(['count', q.where]); return Promise.resolve(n); },
      queryPage(src, q) { calls.push(['page', q.start, q.num, q.orderBy.join(',')]); return Promise.resolve(sorted().slice(q.start, q.start + q.num)); },
      queryIds(src, q) { calls.push(['ids', q.where]); return Promise.resolve(rows.map((r) => r.attributes.OBJECTID).reverse()); },
      queryByIds(src, ids, q) { calls.push(['byIds', ids.length, ids[0], q.outFields]); return Promise.resolve(rows.filter((r) => ids.includes(r.attributes.OBJECTID))); }
    }
  };
}

test('paged: count, then pages ordered by magnitude; keeps the biggest when capped', async () => {
  const s = fakeService(4500);
  const src = { supportsPagination: true, supportsOrderBy: true, maxRecordCount: 2000, objectIdField: 'OBJECTID' };
  const res = await qs.loadAll(s.adapters, src, { where: 'mag > 0', magnitudeField: 'mag', maxFeatures: 3000, outFields: ['OBJECTID', 'mag'] });
  assert.equal(res.method, 'paged');
  assert.equal(res.total, 4500);
  assert.equal(res.truncated, true);
  assert.equal(res.features.length, 3000);
  assert.deepEqual(s.calls, [['count', 'mag > 0'], ['page', 0, 2000, 'mag DESC,OBJECTID ASC'], ['page', 2000, 1000, 'mag DESC,OBJECTID ASC']]);
  const mags = res.features.map((f) => f.attributes.mag);
  assert.deepEqual(mags, mags.slice().sort((a, b) => b - a));
  assert.equal(mags[0], 6.9);
});

test('paged: no features means no page requests', async () => {
  const s = fakeService(0);
  const res = await qs.loadAll(s.adapters, { supportsPagination: true, supportsOrderBy: true }, { magnitudeField: 'mag' });
  assert.deepEqual(res, { features: [], total: 0, truncated: false, method: 'paged' });
  assert.deepEqual(s.calls, [['count', '1=1']]);
});

test('by ID: used without pagination or ordering; batches of 500 (or the record limit)', async () => {
  const s = fakeService(1200);
  const res = await qs.loadAll(s.adapters, { supportsPagination: true, supportsOrderBy: false }, { magnitudeField: 'mag', outFields: ['x'] });
  assert.equal(res.method, 'ids');
  assert.equal(res.features.length, 1200);
  assert.equal(res.truncated, false);
  assert.deepEqual(s.calls.filter((c) => c[0] === 'byIds').map((c) => c[1]), [500, 500, 200]);
  assert.deepEqual(s.calls[1][3], ['x']);

  const small = fakeService(450);
  await qs.loadAll(small.adapters, { maxRecordCount: 200 }, {});
  assert.deepEqual(small.calls.filter((c) => c[0] === 'byIds').map((c) => c[1]), [200, 200, 50]);
});

test('by ID: keeps the highest IDs when capped', async () => {
  const s = fakeService(1000);
  const res = await qs.loadAll(s.adapters, {}, { maxFeatures: 300 });
  assert.equal(res.total, 1000);
  assert.equal(res.truncated, true);
  const ids = res.features.map((f) => f.attributes.OBJECTID);
  assert.equal(ids.length, 300);
  assert.equal(Math.min(...ids), 701);
});

test('a failed request rejects the whole load', async () => {
  const s = fakeService(1200);
  s.adapters.queryByIds = () => Promise.reject(new Error('boom'));
  await assert.rejects(qs.loadAll(s.adapters, {}, {}), /boom/);
});

test('runLimited keeps order and never runs more than the limit at once', async () => {
  let running = 0;
  let peak = 0;
  const jobs = Array.from({ length: 10 }, (_, i) => () => {
    running++; peak = Math.max(peak, running);
    return new Promise((r) => setTimeout(() => { running--; r(i * 2); }, 5 - (i % 3)));
  });
  const out = await qs.runLimited(jobs, 3);
  assert.deepEqual(out, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
  assert.equal(peak, 3);
  assert.deepEqual(await qs.runLimited([], 3), []);
});

test('pageSizeFor caps at 2000 and defaults to 1000', () => {
  assert.equal(qs.pageSizeFor({ maxRecordCount: 32000 }), 2000);
  assert.equal(qs.pageSizeFor({ maxRecordCount: 250 }), 250);
  assert.equal(qs.pageSizeFor({}), 1000);
});

test('by ID: IDs a service leaves out of a batch are asked for again; deleted IDs end the retries', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ attributes: { OBJECTID: i + 1 } }));
  const asked = [];
  const adapters = {
    queryIds: () => Promise.resolve(rows.map((r) => r.attributes.OBJECTID).concat([99])),   // 99 was deleted
    queryByIds: (src, ids) => { asked.push(ids.length); return Promise.resolve(rows.filter((r) => ids.includes(r.attributes.OBJECTID)).slice(0, 4)); }
  };
  const res = await qs.loadAll(adapters, { oidField: 'OBJECTID' }, {});
  assert.deepEqual(res.features.map((f) => f.attributes.OBJECTID), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.deepEqual(asked, [11, 7, 3, 1]);
});

test('paged load that fails is tried again by ID', async () => {
  const s = fakeService(30);
  s.adapters.queryPage = () => Promise.reject(new Error('pagination not really supported'));
  const res = await qs.loadAll(s.adapters, { supportsPagination: true, supportsOrderBy: true }, { magnitudeField: 'mag' });
  assert.equal(res.method, 'ids');
  assert.equal(res.features.length, 30);
});
