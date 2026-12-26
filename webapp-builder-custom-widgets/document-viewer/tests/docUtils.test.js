'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const u = require('../DocumentViewer/lib/docUtils.js');

test('normalizeConfig fills defaults and drops layers with no id', () => {
  const c = u.normalizeConfig({ layers: [{ layerId: ' Pipes_1 ', documentFields: 'DOC_URL, DRAWING ,' }, { layerId: '' }], maxFeatures: '25', clickTolerance: 999 });
  assert.equal(c.layers.length, 1);
  assert.deepEqual(c.layers[0].documentFields, ['DOC_URL', 'DRAWING']);
  assert.equal(c.layers[0].layerId, 'Pipes_1');
  assert.equal(c.layers[0].where, '1=1');
  assert.equal(c.layers[0].useAttachments, true);
  assert.equal(c.maxFeatures, 25);
  assert.equal(c.clickTolerance, 50);
  assert.equal(c.zoomScale, 2000);
  assert.deepEqual(c.allowedProtocols, ['https:', 'http:']);
});

test('normalizeConfig never allows javascript: or data: links', () => {
  const c = u.normalizeConfig({ allowedProtocols: ['https', 'javascript:', 'data:', 'FILE'] });
  assert.deepEqual(c.allowedProtocols, ['https:', 'file:']);
});

test('splitLinks splits on ; | and line breaks but not commas', () => {
  assert.deepEqual(u.splitLinks('https://a/x.pdf; https://b/y.pdf|https://c/z.pdf\nhttps://d/w.pdf'),
    ['https://a/x.pdf', 'https://b/y.pdf', 'https://c/z.pdf', 'https://d/w.pdf']);
  assert.deepEqual(u.splitLinks('https://a/x?ids=1,2,3'), ['https://a/x?ids=1,2,3']);
  assert.deepEqual(u.splitLinks('a.pdf,b.pdf', ','), ['a.pdf', 'b.pdf']);
  assert.deepEqual(u.splitLinks(null), []);
  assert.deepEqual(u.splitLinks('   '), []);
});

test('resolveLink allows http(s) and blocks script links', () => {
  assert.deepEqual(u.resolveLink('https://docs.example.com/a.pdf'), { href: 'https://docs.example.com/a.pdf', linkable: true, reason: '' });
  assert.equal(u.resolveLink('javascript:alert(1)').linkable, false);
  assert.equal(u.resolveLink(' JaVaScRiPt:alert(1)').reason, 'blocked');
  assert.equal(u.resolveLink('java\tscript:alert(1)').reason, 'blocked');
  assert.equal(u.resolveLink('data:text/html,hi').reason, 'blocked');
  assert.equal(u.resolveLink('www.example.com/a.pdf').href, 'https://www.example.com/a.pdf');
  assert.equal(u.resolveLink('//cdn.example.com/a.pdf').href, 'https://cdn.example.com/a.pdf');
  assert.equal(u.resolveLink('ftp://x/a.pdf').reason, 'protocol');
  assert.equal(u.resolveLink('C:\\docs\\a.pdf').reason, 'localPath');
  assert.equal(u.resolveLink('docs/a.pdf').reason, 'relative');
});

test('resolveLink turns UNC paths into file links only when file: is allowed', () => {
  assert.equal(u.resolveLink('\\\\fileserver\\pipeline docs\\P-101.pdf').reason, 'unc');
  const r = u.resolveLink('\\\\fileserver\\pipeline docs\\P-101#2.pdf', ['https:', 'file:']);
  assert.equal(r.linkable, true);
  assert.equal(r.href, 'file://fileserver/pipeline%20docs/P-101%232.pdf');
});

test('docNameFromUrl gives the decoded file name', () => {
  assert.equal(u.docNameFromUrl('https://x.com/docs/Alignment%20Sheet%2012.pdf?token=abc#page=2'), 'Alignment Sheet 12.pdf');
  assert.equal(u.docNameFromUrl('\\\\srv\\share\\As-Built.dwg'), 'As-Built.dwg');
  assert.equal(u.docNameFromUrl('https://x.com/'), 'x.com');
  assert.equal(u.docNameFromUrl('https://x.com/%E0%A4%A'), '%E0%A4%A');
});

test('docType from extension and content type', () => {
  assert.equal(u.docType('a.PDF'), 'pdf');
  assert.equal(u.docType('sheet.xlsx'), 'excel');
  assert.equal(u.docType('As-Built.dwg'), 'cad');
  assert.equal(u.docType('photo', 'image/jpeg'), 'image');
  assert.equal(u.docType('noext'), 'other');
});

test('featureTitle falls back to layer label and object id', () => {
  assert.equal(u.featureTitle({ LINE_NAME: ' Line 7 ', OBJECTID: 3 }, 'LINE_NAME', 'OBJECTID', 'Pipelines'), 'Line 7');
  assert.equal(u.featureTitle({ LINE_NAME: '', OBJECTID: 3 }, 'LINE_NAME', 'OBJECTID', 'Pipelines'), 'Pipelines 3');
  assert.equal(u.featureTitle({ OBJECTID: 0 }, '', 'OBJECTID', 'Valves'), 'Valves 0');
});

test('linkItemsForFeature reads several fields, ignores duplicates and keeps unlinkable values', () => {
  const cfg = u.normalizeLayerConfig({ layerId: 'x', documentFields: ['DOC_URL', 'drawing'] });
  const items = u.linkItemsForFeature(
    { OBJECTID: 9, DOC_URL: 'https://d/a.pdf;https://d/b.docx', DRAWING: 'https://d/a.pdf | \\\\srv\\c.dwg' },
    9, cfg, ['https:', 'http:']);
  assert.deepEqual(items.map((i) => i.name), ['a.pdf', 'b.docx', 'c.dwg']);
  assert.deepEqual(items.map((i) => i.linkable), [true, true, false]);
  assert.equal(items[2].reason, 'unc');
  assert.equal(items[2].field, 'drawing');
  assert.equal(new Set(items.map((i) => i.key)).size, 3);
});

test('attachment URLs and tokens', () => {
  assert.equal(u.attachmentUrl('https://s/arcgis/rest/services/P/FeatureServer/0/?x=1', 12, 5), 'https://s/arcgis/rest/services/P/FeatureServer/0/12/attachments/5');
  const items = u.attachmentItems('https://s/FS/0', 12, [{ id: 5, name: 'Inspection.pdf', contentType: 'application/pdf', size: 2048 }], 'tok en');
  assert.equal(items[0].href, 'https://s/FS/0/12/attachments/5?token=tok%20en');
  assert.equal(items[0].type, 'pdf');
  assert.equal(items[0].size, 2048);
  assert.equal(u.addToken('https://a/b?x=1#p', 't'), 'https://a/b?x=1&token=t#p');
  assert.equal(u.addToken('https://a/b?token=old', 't'), 'https://a/b?token=old');
  assert.equal(u.addToken('https://a/b', null), 'https://a/b');
});

test('groupAttachments reads queryAttachments and per-feature responses', () => {
  const g = u.groupAttachments({ attachmentGroups: [
    { parentObjectId: 1, attachmentInfos: [{ id: 10 }] },
    { parentObjectId: 2, attachmentInfos: [{ id: 20 }, { id: 21 }] },
    { parentObjectId: 1, attachmentInfos: [{ id: 11 }] }
  ] });
  assert.deepEqual(Object.keys(g).sort(), ['1', '2']);
  assert.equal(g[1].length, 2);
  assert.deepEqual(u.groupAttachments({ attachmentInfos: [{ id: 3 }] }, 7), { 7: [{ id: 3 }] });
  assert.deepEqual(u.groupAttachments(null), {});
});

test('filterGroups matches feature titles and document names', () => {
  const groups = [
    { oid: 1, title: 'Line 7', items: [{ name: 'Alignment.pdf', raw: 'x' }, { name: 'Permit.pdf', raw: 'y' }] },
    { oid: 2, title: 'Valve 12', items: [{ name: 'Inspection.pdf', raw: 'https://d/permit/Inspection.pdf' }] }
  ];
  assert.equal(u.filterGroups(groups, '').length, 2);
  const byTitle = u.filterGroups(groups, 'line 7');
  assert.equal(byTitle.length, 1);
  assert.equal(byTitle[0].items.length, 2);
  const byDoc = u.filterGroups(groups, 'permit');
  assert.equal(byDoc.length, 2);
  assert.equal(byDoc[0].items.length, 1);
  assert.equal(groups[0].items.length, 2, 'input is not changed');
  assert.equal(u.countItems(byDoc), 2);
});

test('sortGroups uses natural order', () => {
  const s = u.sortGroups([{ title: 'P-10', oid: 1 }, { title: 'P-2', oid: 2 }, { title: 'p-2', oid: 0 }, { title: 'Alpha', oid: 3 }]);
  assert.deepEqual(s.map((g) => g.title + ':' + g.oid), ['Alpha:3', 'p-2:0', 'P-2:2', 'P-10:1']);
});

test('clickExtent and zoomExtent', () => {
  assert.deepEqual(u.clickExtent(100, 200, 2, 6), { xmin: 88, ymin: 188, xmax: 112, ymax: 212 });
  assert.deepEqual(u.zoomExtent({ xmin: 0, ymin: 0, xmax: 10, ymax: 20 }, 2, 0), { xmin: -5, ymin: -10, xmax: 15, ymax: 30 });
  // A horizontal line has no height: it still gets minSize
  assert.deepEqual(u.zoomExtent({ xmin: 0, ymin: 5, xmax: 10, ymax: 5 }, 1, 4), { xmin: 0, ymin: 3, xmax: 10, ymax: 7 });
});

test('guessDocumentFields and guessTitleField', () => {
  const fields = [
    { name: 'OBJECTID', type: 'esriFieldTypeOID' },
    { name: 'LINE_NAME', type: 'esriFieldTypeString' },
    { name: 'DOC_URL', type: 'esriFieldTypeString' },
    { name: 'HYPERLINK', type: 'esriFieldTypeString' },
    { name: 'X', type: 'esriFieldTypeString', alias: 'Drawing link' },
    { name: 'DOC_COUNT', type: 'esriFieldTypeInteger' }
  ];
  assert.deepEqual(u.guessDocumentFields(fields), ['DOC_URL', 'HYPERLINK', 'X']);
  assert.equal(u.guessTitleField(fields, ''), 'LINE_NAME');
  assert.equal(u.guessTitleField(fields, 'DOC_URL'), 'DOC_URL');
});

test('outFieldsFor, combineWhere, chunk, formatSize, format', () => {
  assert.deepEqual(u.outFieldsFor({ titleField: 'NAME', documentFields: ['DOC', 'NAME'] }, 'OBJECTID'), ['OBJECTID', 'NAME', 'DOC']);
  assert.equal(u.combineWhere('1=1', "STATUS = 'Active'"), "STATUS = 'Active'");
  assert.equal(u.combineWhere("TYPE = 'X'", "STATUS = 'Active'"), "(TYPE = 'X') AND (STATUS = 'Active')");
  assert.equal(u.combineWhere('', ''), '1=1');
  assert.deepEqual(u.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.equal(u.formatSize(500), '500 B');
  assert.equal(u.formatSize(2048), '2 KB');
  assert.equal(u.formatSize(5 * 1024 * 1024), '5.0 MB');
  assert.equal(u.format('{a} of {b} {c}', { a: 1, b: 2 }), '1 of 2 {c}');
});
