'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { lib } = require('./amd');
const fu = lib('folderUrl');

const code = fn => { try { fn(); } catch (e) { return e.code; } return 'no error'; };

test('fills fields without regard to case and encodes each value as one folder', () => {
  const url = fu.buildFolderUrl('https://gis.example.com/sitephotos/{site_id}/{Line}', { SITE_ID: 'SITE 12', LINE: 'A/B' });
  assert.equal(url, 'https://gis.example.com/sitephotos/SITE%2012/A%2FB/');
});

test('numbers print without a decimal point', () => {
  assert.equal(fu.buildFolderUrl('https://h/p/{OBJECTID}/', { OBJECTID: 12345 }), 'https://h/p/12345/');
});

test('|raw keeps folders, turns backslashes into slashes and refuses ..', () => {
  assert.equal(fu.buildFolderUrl('https://h/photos/{P|raw}/', { P: '2024\\Line 7\\STA 1200' }), 'https://h/photos/2024/Line%207/STA%201200/');
  assert.equal(code(() => fu.buildFolderUrl('https://h/photos/{P|raw}/', { P: '2024/../../secret' })), 'unsafe-path');
  assert.equal(code(() => fu.buildFolderUrl('https://h/photos/{P}/', { P: '..' })), 'unsafe-path');
});

test('|url takes a whole folder from a field, with UNC path mappings', () => {
  const opts = { pathMappings: [{ from: '\\\\gisfs01\\photos', to: 'https://gisfs01.example.com/photos/' }, { from: '\\\\gisfs01', to: 'https://wrong.example.com' }] };
  assert.equal(fu.buildFolderUrl('{FOLDER|url}', { FOLDER: '\\\\GISFS01\\Photos\\Site 12' }, opts), 'https://gisfs01.example.com/photos/Site%2012/');
  assert.equal(fu.buildFolderUrl('{FOLDER|url}', { FOLDER: 'https://h.example.com/a b/c' }), 'https://h.example.com/a%20b/c/');
  assert.equal(fu.buildFolderUrl('{FOLDER|url}', { FOLDER: 'https://h.example.com/a%20b/' }), 'https://h.example.com/a%20b/');
  assert.equal(code(() => fu.buildFolderUrl('{FOLDER|url}', { FOLDER: 'D:\\photos\\12' })), 'not-a-url');
  assert.equal(code(() => fu.buildFolderUrl('https://h/{FOLDER|url}', { FOLDER: 'x' })), 'url-token-not-alone');
});

test('a template that maps from a UNC base works too', () => {
  const opts = { pathMappings: [{ from: '\\\\gisfs01\\photos', to: 'https://gisfs01.example.com/photos' }] };
  assert.equal(fu.buildFolderUrl('\\\\gisfs01\\photos\\{ID}', { ID: 7 }, opts), 'https://gisfs01.example.com/photos/7/');
});

test('missing or empty values name the field', () => {
  let err;
  try { fu.buildFolderUrl('https://h/{SITE_ID}/', { SITE_ID: '  ' }); } catch (e) { err = e; }
  assert.equal(err.code, 'missing-field');
  assert.equal(err.detail, 'SITE_ID');
  assert.equal(code(() => fu.buildFolderUrl('', {})), 'no-template');
  assert.equal(code(() => fu.buildFolderUrl('ftp://h/{A}', { A: 1 })), 'not-a-url');
});

test('file URLs refuse names with slashes', () => {
  assert.equal(fu.fileUrl('https://h/a/', 'R&D view.jpg'), 'https://h/a/R%26D%20view.jpg');
  assert.equal(code(() => fu.fileUrl('https://h/a/', '../x.jpg')), 'unsafe-path');
});

test('templateFields lists each field once', () => {
  assert.deepEqual(fu.templateFields('https://h/{A}/{B|raw}/{A}'), ['A', 'B']);
});
