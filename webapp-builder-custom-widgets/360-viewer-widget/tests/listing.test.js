'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { lib } = require('./amd');
const ls = lib('listing');

const FOLDER = 'https://gisweb.example.com/sitephotos/SITE%2012/';
const html = fs.readFileSync(path.join(__dirname, 'fixtures', 'iis-listing.html'), 'utf8');

test('reads an IIS directory browsing page: files only, no parent link or sub-folders', () => {
  const files = ls.parseDirectoryListing(html, FOLDER);
  assert.deepEqual(files.map(f => f.name), ['IMG_0010.JPG', 'IMG_0002.JPG', 'IMG_0001.JPG', 'IMG_0001_tn.jpg', 'notes.txt', 'R&D view.jpg']);
  assert.equal(files[0].url, FOLDER + 'IMG_0010.JPG');
  assert.equal(files[5].url, FOLDER + 'R%26D%20view.jpg');
  assert.equal(files[0].size, 482114);
});

test('reads relative links (Apache / nginx index pages) and ignores other sites', () => {
  const page = '<a href="../">Parent</a><a href="a.jpg">a</a><a href=\'b%20c.png\'>b</a><a href=sub/>sub</a>' +
    '<a href="https://evil.example.com/sitephotos/SITE%2012/x.jpg">x</a><a href="?C=M;O=A">sort</a>';
  assert.deepEqual(ls.parseDirectoryListing(page, FOLDER).map(f => f.name), ['a.jpg', 'b c.png']);
});

test('filters by type and name, then sorts the way people count', () => {
  const files = ls.parseDirectoryListing(html, FOLDER);
  const kept = ls.sortByName(ls.filterImages(files, { exclude: '(^|[_\\-. ])(thumb|thumbnail|tn)([_\\-. ]|$)' }));
  assert.deepEqual(kept.map(f => f.name), ['IMG_0001.JPG', 'IMG_0002.JPG', 'IMG_0010.JPG', 'R&D view.jpg']);
  assert.deepEqual(ls.sortByName([{ name: 'p10.jpg' }, { name: 'p2.jpg' }, { name: 'P1.jpg' }]).map(f => f.name), ['P1.jpg', 'p2.jpg', 'p10.jpg']);
  assert.deepEqual(ls.filterImages(files, { include: '^IMG_000[12]\\.' }).map(f => f.name), ['IMG_0002.JPG', 'IMG_0001.JPG']);
});

test('reads manifests in both shapes and refuses names outside the folder', () => {
  const m = ls.parseManifest({
    projection: 'perspective', hfov: '95', startYaw: 10,
    images: ['a.jpg', { file: 'b.jpg', yaw: 90, pitch: -5 }, { file: '../etc/passwd' }, 'sub/c.jpg'],
    panorama: { file: 'pano.jpg', vfov: 120 }
  }, FOLDER);
  assert.deepEqual(m.images.map(i => i.name), ['a.jpg', 'b.jpg']);
  assert.equal(m.images[1].yaw, 90);
  assert.equal(m.images[1].pitch, -5);
  assert.equal(m.defaults.projection, 'rectilinear');
  assert.equal(m.defaults.hfov, 95);
  assert.equal(m.panorama.url, FOLDER + 'pano.jpg');
  assert.equal(m.panorama.vfov, 120);
  assert.deepEqual(ls.parseManifest('["x.jpg"]', FOLDER).images.map(i => i.name), ['x.jpg']);
  assert.throws(() => ls.parseManifest('{not json', FOLDER));
});

test('reads the listing service answer and builds its URL', () => {
  const files = ls.parseEndpointResponse('{"folder":"/x/","files":[{"name":"a.jpg","size":10},{"name":"..\\\\b.jpg"}]}', FOLDER);
  assert.deepEqual(files, [{ name: 'a.jpg', url: FOLDER + 'a.jpg', size: 10 }]);
  assert.equal(ls.buildEndpointUrl('https://gisweb.example.com/sitephotos/list.ashx?folder={folderPath}', FOLDER),
    'https://gisweb.example.com/sitephotos/list.ashx?folder=%2Fsitephotos%2FSITE%2012%2F');
});

test('reads a direction from the file name', () => {
  assert.equal(ls.yawFromName('STA1200_090.jpg', '_(\\d{1,3})\\.jpe?g$'), 90);
  assert.equal(ls.yawFromName('STA1200.jpg', '_(\\d{1,3})\\.jpe?g$'), null);
  assert.equal(ls.yawFromName('x', '(['), null);
});

test('decide: prefers a stitched panorama, else stitches, else shows a single photo', () => {
  const e = n => ({ name: n, url: FOLDER + n });
  const photos = [e('IMG_2.jpg'), e('IMG_1.jpg'), e('IMG_3.jpg')];
  assert.equal(ls.decide({ images: photos.concat(e('site12_pano.jpg')) }, {}).kind, 'prestitched');
  assert.equal(ls.decide({ images: photos.concat(e('site12_pano.jpg')) }, {}).image.name, 'site12_pano.jpg');
  const st = ls.decide({ images: photos.concat(e('site12_pano.jpg')) }, { mode: 'stitch' });
  assert.equal(st.kind, 'stitch');
  assert.deepEqual(st.images.map(i => i.name), ['IMG_1.jpg', 'IMG_2.jpg', 'IMG_3.jpg']);
  assert.equal(ls.decide({ images: [e('only.jpg')] }, {}).kind, 'single');
  assert.equal(ls.decide({ images: [e('notes.txt')] }, {}).kind, 'empty');
  assert.equal(ls.decide({ images: [], panorama: e('pano.jpg') }, {}).kind, 'prestitched');
  // "360" counts as a panorama name only as a whole word, not inside a number.
  assert.equal(ls.decide({ images: [e('IMG_13601.jpg'), e('IMG_13602.jpg')] }, {}).kind, 'stitch');
});

test('decide keeps manifest order, caps the count and reads directions from names', () => {
  const e = n => ({ name: n, url: FOLDER + n, yaw: null });
  const imgs = ['s_270.jpg', 's_000.jpg', 's_090.jpg', 's_180.jpg'].map(e);
  const d = ls.decide({ images: imgs, fromManifest: true }, { yawFromName: '_(\\d{3})\\.jpg$', maxImages: 3 });
  assert.deepEqual(d.images.map(i => i.yaw), [270, 0, 90]);
  assert.deepEqual(d.warnings, ['too-many-images']);
  assert.equal(imgs[0].yaw, null, 'the listing entries are not changed');
});
