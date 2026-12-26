'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocumentService, mapLimit } = require('../DocumentViewer/lib/DocumentService.js');

// A fake feature service: features keyed by object id, with optional attachments.
function fakeService(features, attachments, opts = {}) {
  const calls = { ids: [], features: [], requests: [] };
  const adapters = {
    queryIds(source, where, geometry) {
      calls.ids.push({ where, geometry });
      let list = features;
      if (geometry) list = list.filter((f) => f.geometry && f.geometry.x >= geometry.xmin && f.geometry.x <= geometry.xmax);
      return Promise.resolve(list.map((f) => f.attributes.OBJECTID).reverse());
    },
    queryFeatures(source, oids, outFields) {
      calls.features.push({ oids: oids.slice(), outFields });
      if (opts.maxPage && oids.length > opts.maxPage) return Promise.reject(new Error('page too big'));
      return Promise.resolve(features.filter((f) => oids.includes(f.attributes.OBJECTID)));
    },
    requestJson(url, params) {
      calls.requests.push({ url, params });
      if (opts.failAttachments) return Promise.reject(new Error('403'));
      const m = /\/(\d+)\/attachments$/.exec(url);
      if (m) return Promise.resolve({ attachmentInfos: attachments[m[1]] || [] });
      const ids = String(params.objectIds).split(',').map(Number);
      return Promise.resolve({ attachmentGroups: ids.filter((i) => attachments[i]).map((i) => ({ parentObjectId: i, attachmentInfos: attachments[i] })) });
    },
    getToken: () => opts.token || null
  };
  return { adapters, calls };
}

const source = {
  key: 'Pipes_1', label: 'Pipelines', url: 'https://gis/arcgis/rest/services/Pipe/FeatureServer/0',
  objectIdField: 'OBJECTID', hasAttachments: true, supportsQueryAttachments: true, maxRecordCount: 2
};
const layerCfg = { layerId: 'Pipes_1', titleField: 'NAME', documentFields: ['DOC_URL'], linkSeparator: '', useAttachments: true, where: '1=1' };

function feat(oid, name, doc, x) {
  return { attributes: { OBJECTID: oid, NAME: name, DOC_URL: doc }, geometry: { type: 'point', x: x === undefined ? oid : x, y: 0 } };
}

test('loads link fields and attachments, sorted by title, paged by maxRecordCount', async () => {
  const features = [feat(1, 'Line 10', 'https://d/a.pdf'), feat(2, 'Line 2', null), feat(3, 'Line 3', 'https://d/b.pdf;https://d/c.pdf'), feat(4, 'Line 4', null)];
  const { adapters, calls } = fakeService(features, { 2: [{ id: 7, name: 'Inspection.pdf', size: 10 }] }, { token: 'abc' });
  const svc = createDocumentService(adapters, {});
  const r = await svc.loadLayer(source, layerCfg);
  assert.equal(r.matching, 4);
  assert.equal(r.loaded, 4);
  assert.equal(r.truncated, false);
  assert.deepEqual(r.groups.map((g) => g.title), ['Line 2', 'Line 3', 'Line 10'], 'feature 4 has no documents, so it is left out');
  assert.equal(r.groups[0].items[0].href, 'https://gis/arcgis/rest/services/Pipe/FeatureServer/0/2/attachments/7?token=abc');
  assert.equal(r.groups[1].items.length, 2);
  // Pages of 2 (service maxRecordCount), object ids in order
  assert.deepEqual(calls.features.map((c) => c.oids), [[1, 2], [3, 4]]);
  assert.deepEqual(calls.features[0].outFields, ['OBJECTID', 'NAME', 'DOC_URL']);
  // One queryAttachments request for all four features
  assert.equal(calls.requests.length, 1);
  assert.match(calls.requests[0].url, /FeatureServer\/0\/queryAttachments$/);
  assert.equal(calls.requests[0].params.objectIds, '1,2,3,4');
});

test('showFeaturesWithoutDocuments keeps empty features', async () => {
  const { adapters } = fakeService([feat(1, 'A', null)], {});
  const r = await createDocumentService(adapters, { showFeaturesWithoutDocuments: true }).loadLayer(source, layerCfg);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].items.length, 0);
});

test('maxFeatures caps the read and says so', async () => {
  const features = [1, 2, 3, 4, 5].map((i) => feat(i, 'L' + i, 'https://d/' + i + '.pdf'));
  const { adapters } = fakeService(features, {});
  const r = await createDocumentService(adapters, { maxFeatures: 3 }).loadLayer(source, layerCfg);
  assert.equal(r.truncated, true);
  assert.equal(r.matching, 5);
  assert.equal(r.loaded, 3);
  assert.deepEqual(r.groups.map((g) => g.oid), [1, 2, 3]);
});

test('map click passes the geometry and reads only features there', async () => {
  const features = [feat(1, 'A', 'https://d/a.pdf', 100), feat(2, 'B', 'https://d/b.pdf', 500)];
  const { adapters, calls } = fakeService(features, {});
  const r = await createDocumentService(adapters, {}).loadLayer(source, layerCfg, { geometry: { xmin: 90, xmax: 110 }, maxFeatures: 50 });
  assert.deepEqual(r.groups.map((g) => g.title), ['A']);
  assert.deepEqual(calls.ids[0].geometry, { xmin: 90, xmax: 110 });
});

test('without queryAttachments support, asks per feature up to the cap', async () => {
  const features = [1, 2, 3].map((i) => feat(i, 'L' + i, null));
  const { adapters, calls } = fakeService(features, { 1: [{ id: 5, name: 'x.pdf' }], 3: [{ id: 6, name: 'y.jpg', contentType: 'image/jpeg' }] });
  const src = Object.assign({}, source, { supportsQueryAttachments: false });
  const r = await createDocumentService(adapters, { maxAttachmentRequests: 2 }).loadLayer(src, layerCfg);
  assert.equal(calls.requests.length, 2);
  assert.equal(r.attachmentWarning, 'attachmentsCapped');
  assert.deepEqual(r.groups.map((g) => g.oid), [1]);
});

test('failed attachment requests do not lose link-field documents', async () => {
  const { adapters } = fakeService([feat(1, 'A', 'https://d/a.pdf')], {}, { failAttachments: true });
  const src = Object.assign({}, source, { supportsQueryAttachments: false });
  const r = await createDocumentService(adapters, {}).loadLayer(src, layerCfg);
  assert.equal(r.groups[0].items.length, 1);
  assert.equal(r.attachmentWarning, 'attachmentsFailed');
});

test('attachments are skipped when the layer has none or the layer config turns them off', async () => {
  const { adapters, calls } = fakeService([feat(1, 'A', 'https://d/a.pdf')], {});
  const svc = createDocumentService(adapters, {});
  await svc.loadLayer(Object.assign({}, source, { hasAttachments: false }), layerCfg);
  await svc.loadLayer(source, Object.assign({}, layerCfg, { useAttachments: false }));
  assert.equal(calls.requests.length, 0);
});

test('a query error rejects so the widget can show it', async () => {
  const { adapters } = fakeService([feat(1, 'A', 'x'), feat(2, 'B', 'y'), feat(3, 'C', 'z')], {}, { maxPage: 1 });
  await assert.rejects(createDocumentService(adapters, {}).loadLayer(source, layerCfg), /page too big/);
});

test('cancelled loads stop with a CancelError', async () => {
  const { adapters } = fakeService([feat(1, 'A', 'https://d/a.pdf')], {});
  await assert.rejects(createDocumentService(adapters, {}).loadLayer(source, layerCfg, { isCancelled: () => true }), { name: 'CancelError' });
});

test('mapLimit keeps order and limits concurrency', async () => {
  let running = 0, peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    running++; peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, n * 3));
    running--;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
  assert.deepEqual(await mapLimit([], 3, async () => 1), []);
});
