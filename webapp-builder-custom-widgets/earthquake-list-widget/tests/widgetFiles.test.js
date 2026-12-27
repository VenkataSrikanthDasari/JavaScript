'use strict';
// Checks the widget folder the way Web AppBuilder will read it: the files the manifest
// promises, valid JSON, plain ES5 JavaScript (WAB loads the files as they are, with no
// build step), and that the templates, the code and the strings agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pure } = require('./harness/amd');

const W = path.join(__dirname, '..', 'EarthquakeList');
const read = (f) => fs.readFileSync(path.join(W, f), 'utf8');

let acorn = null;
try { acorn = require('acorn'); } catch (e) { acorn = null; }

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : (e.name.endsWith('.js') ? [p] : []);
  });
}

test('manifest promises only files that exist', () => {
  const m = JSON.parse(read('manifest.json'));
  const p = m.properties;
  const need = {
    hasConfig: 'config.json', hasUIFile: 'Widget.html', hasStyle: 'css/style.css', hasLocale: 'nls/strings.js',
    hasSettingPage: 'setting/Setting.js', hasSettingUIFile: 'setting/Setting.html',
    hasSettingLocale: 'setting/nls/strings.js', hasSettingStyle: 'setting/css/style.css'
  };
  for (const k of Object.keys(need)) {
    if (p[k]) assert.ok(fs.existsSync(path.join(W, need[k])), need[k]);
  }
  assert.ok(fs.existsSync(path.join(W, 'Widget.js')));
  assert.ok(fs.readFileSync(path.join(W, 'images', 'icon.png')).subarray(1, 4).toString() === 'PNG');
  assert.equal(m.name, 'EarthquakeList');
  assert.equal(path.basename(W), m.name, 'folder name must match manifest name');
});

test('config.json is valid and already normal', () => {
  const raw = JSON.parse(read('config.json'));
  const norm = pure(path.join(W, 'lib', 'configUtils')).normalizeConfig(raw);
  assert.deepEqual(JSON.parse(JSON.stringify(norm)), raw);
});

test('every JavaScript file is ES5 and calls define once', { skip: !acorn && 'npm install first (acorn)' }, () => {
  for (const f of jsFiles(W)) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5, sourceType: 'script' }), path.relative(W, f));
    assert.equal((src.match(/^define\(/mg) || []).length, 1, path.relative(W, f));
  }
});

test('every nls key the code and templates use exists', () => {
  const pairs = [
    [['Widget.js', 'Widget.html'], 'nls/strings.js'],
    [['setting/Setting.js', 'setting/Setting.html'], 'setting/nls/strings.js']
  ];
  for (const [files, nlsFile] of pairs) {
    const strings = pure(path.join(W, nlsFile)).root;
    for (const f of files) {
      const src = read(f);
      const used = new Set([...src.matchAll(/nls\.(\w+)/g)].map((m) => m[1]));
      for (const k of used) assert.ok(k in strings, f + ' uses nls.' + k);
    }
    // Field labels are looked up by name in Setting.js.
    if (nlsFile.startsWith('setting')) {
      for (const k of ['fieldMagnitude', 'fieldTitle', 'fieldTime', 'fieldDepth', 'fieldUrl', 'fieldAlert', 'fieldTsunami', 'fieldMagType']) assert.ok(k in strings, k);
    }
  }
});

test('attach points in the templates are the ones the code uses', () => {
  const pairs = [['Widget.html', 'Widget.js'], ['setting/Setting.html', 'setting/Setting.js']];
  for (const [html, js] of pairs) {
    const points = [...read(html).matchAll(/data-dojo-attach-point="(\w+)"/g)].map((m) => m[1]);
    const src = read(js);
    for (const p of points) assert.ok(src.includes('this.' + p), js + ' never uses ' + p);
  }
});

test('no Esri or Dojo code is bundled and the widget stays small', () => {
  const size = jsFiles(W).reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(size < 150 * 1024, 'widget code stays small');
  for (const f of jsFiles(W)) assert.ok(!/esri|dojo|jimu/i.test(path.basename(f)), f);
});
