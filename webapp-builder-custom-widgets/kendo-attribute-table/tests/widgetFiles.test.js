'use strict';
// Checks the widget folder the way Web AppBuilder will read it: the files the manifest
// promises, valid JSON, plain ES5 JavaScript (WAB loads the files as they are, with no
// build step), and that the templates, the code and the strings agree.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { pure } = require('./harness/amd');

const W = path.join(__dirname, '..', 'KendoAttributeTable');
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
  assert.ok(fs.existsSync(path.join(W, 'images', 'icon.png')));
  assert.equal(m.name, 'KendoAttributeTable');
  assert.equal(path.basename(W), m.name, 'folder name must match manifest name');
});

test('config.json is valid and already normal', () => {
  const raw = JSON.parse(read('config.json'));
  const norm = pure(path.join(W, 'lib', 'configUtils')).normalizeConfig(raw);
  assert.deepEqual(Object.keys(raw).sort(), Object.keys(norm).sort());
  assert.deepEqual(norm.kendo, raw.kendo);
});

test('every JavaScript file is ES5 and calls define once', { skip: !acorn && 'npm install first (acorn)' }, () => {
  for (const f of jsFiles(W)) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5, sourceType: 'script' }), path.relative(W, f));
    assert.equal((src.match(/^define\(/mg) || []).length, 1, path.relative(W, f));
  }
});

test('no Kendo, jQuery or Esri code is bundled', () => {
  const all = jsFiles(W).map((f) => path.basename(f));
  for (const name of all) assert.ok(!/kendo\.|jquery|jszip|telerik-license/i.test(name), name);
  const size = jsFiles(W).reduce((n, f) => n + fs.statSync(f).size, 0);
  assert.ok(size < 200 * 1024, 'widget code stays small');
});

function attachPoints(html) { return [...html.matchAll(/data-dojo-attach-point="(\w+)"/g)].map((m) => m[1]); }
function nlsKeys(html) { return [...html.matchAll(/\$\{nls\.(\w+)\}/g)].map((m) => m[1]); }

test('Widget.html, Widget.js and nls agree', () => {
  const html = read('Widget.html');
  const js = read('Widget.js');
  const nls = pure(path.join(W, 'nls', 'strings.js')).root;
  for (const ap of attachPoints(html)) assert.ok(js.includes('this.' + ap), 'attach point not used: ' + ap);
  for (const k of nlsKeys(html)) assert.ok(k in nls, 'missing nls key ' + k);
  for (const m of js.matchAll(/nls\.(\w+)/g)) assert.ok(m[1] in nls, 'missing nls key ' + m[1]);
  for (const k of Object.keys(nls)) {
    if (k === '_widgetLabel') continue;
    assert.ok(html.includes('nls.' + k) || js.includes('nls.' + k), 'unused nls key ' + k);
  }
});

test('Setting.html, Setting.js and setting nls agree', () => {
  const html = read('setting/Setting.html');
  const js = read('setting/Setting.js');
  const nls = pure(path.join(W, 'setting', 'nls', 'strings.js')).root;
  for (const ap of attachPoints(html)) assert.ok(js.includes('this.' + ap), 'attach point not used: ' + ap);
  for (const k of nlsKeys(html)) assert.ok(k in nls, 'missing nls key ' + k);
  for (const m of js.matchAll(/nls\.(\w+)/g)) assert.ok(m[1] in nls, 'missing nls key ' + m[1]);
});

test('CSS is scoped to the widget', () => {
  for (const f of ['css/style.css', 'setting/css/style.css']) {
    const css = read(f);
    const selectors = css.replace(/\{[^}]*\}/g, '\n').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    for (const s of selectors) assert.match(s, /^\.jimu-widget-kendo-attribute-table/, f + ': ' + s);
  }
});
