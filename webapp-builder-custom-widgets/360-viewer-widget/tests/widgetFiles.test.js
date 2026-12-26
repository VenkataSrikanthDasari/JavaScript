'use strict';
// Checks the widget folder the way Web AppBuilder will read it: files the manifest promises, valid JSON,
// plain ES5 JavaScript (WAB loads the files as they are, with no build step), and that the HTML templates,
// the code and the strings agree with each other.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('./amd');

const W = path.resolve(__dirname, '..', 'Pano360');
const read = f => fs.readFileSync(path.join(W, f), 'utf8');
const nlsOf = f => load(path.join(W, f)).root;

let acorn = null;
try { acorn = require('acorn'); } catch (e) { acorn = null; }

function jsFiles (dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(p) : (e.name.endsWith('.js') ? [p] : []);
  });
}

test('manifest promises only files that exist', () => {
  const m = JSON.parse(read('manifest.json'));
  JSON.parse(read('config.json'));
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
  assert.equal(m.name, 'Pano360');
});

test('all JavaScript is plain ES5', { skip: acorn ? false : 'npm install in tests/ to run this check' }, () => {
  for (const f of jsFiles(W)) {
    assert.doesNotThrow(() => acorn.parse(fs.readFileSync(f, 'utf8'), { ecmaVersion: 5, sourceType: 'script' }), path.relative(W, f));
  }
});

function attachPoints (html) {
  return new Set([...html.matchAll(/data-dojo-attach-point="(\w+)"/g)].map(m => m[1]));
}

test('Widget.js uses only nodes that Widget.html defines, and every string it names exists', () => {
  const html = read('Widget.html');
  const js = read('Widget.js');
  const points = attachPoints(html);
  const used = new Set([...js.matchAll(/this\.(\w+(?:Node|Btn|Wrap|Bar))\b/g)].map(m => m[1]));
  for (const u of used) assert.ok(points.has(u), 'Widget.html has no ' + u);
  const nls = nlsOf('nls/strings.js');
  for (const m of html.matchAll(/\$\{nls\.(\w+)\}/g)) assert.ok(nls[m[1]], 'nls.' + m[1]);
  for (const m of js.matchAll(/nls\.(\w+)/g)) assert.ok(nls[m[1]] !== undefined, 'nls.' + m[1]);
  // Every error and warning code the libraries can produce has a message.
  const codes = new Set();
  for (const f of jsFiles(path.join(W, 'lib'))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:Error|warnings\.push)\('([a-z\-]+)'/g)) codes.add(m[1]);
  }
  for (const m of read('lib/listing.js').matchAll(/warnings: \['([a-z\-]+)'\]/g)) codes.add(m[1]);
  const ignore = new Set(['no-images', 'output-size-mismatch', 'cancelled', 'webgl-link', 'webgl-compile', 'webgl-texture']);
  for (const c of codes) {
    if (ignore.has(c) || /^http-/.test(c)) continue;
    assert.ok(nls.errors[c] || nls.warnings[c], 'no message for ' + c);
  }
});

test('the setting page covers every key of config.json', () => {
  const html = read('setting/Setting.html');
  const js = read('setting/Setting.js');
  const points = attachPoints(html);
  const lists = {};
  for (const name of ['TEXT', 'CHECKS', 'SELECTS']) {
    const m = new RegExp('var ' + name + ' = \\[([^\\]]*)\\]').exec(js);
    lists[name] = [...m[1].matchAll(/'(\w+)'/g)].map(x => x[1]);
  }
  const numbers = [...(/var NUMBERS = \{([^}]*)\}/.exec(js)[1]).matchAll(/(\w+):/g)].map(x => x[1]);
  const handled = new Set([...lists.TEXT, ...lists.CHECKS, ...lists.SELECTS, ...numbers, 'layers', 'highlightColor', 'pathMappings']);
  for (const k of handled) {
    if (k === 'layers') { assert.ok(points.has('layersNode')); continue; }
    assert.ok(points.has(k + 'Node'), 'Setting.html has no ' + k + 'Node');
  }
  const config = JSON.parse(read('config.json'));
  for (const k of Object.keys(config)) assert.ok(handled.has(k), 'Setting.js does not edit ' + k);
  const nls = nlsOf('setting/nls/strings.js');
  for (const m of html.matchAll(/\$\{nls\.(\w+)\}/g)) assert.ok(nls[m[1]], 'setting nls.' + m[1]);
  for (const m of js.matchAll(/nls\.(\w+)/g)) assert.ok(nls[m[1]], 'setting nls.' + m[1]);
  // The widget's own defaults list the same keys.
  const wjs = read('Widget.js');
  const defaults = /var DEFAULT_CONFIG = \{([\s\S]*?)\n  \};/.exec(wjs)[1];
  for (const k of Object.keys(config)) assert.ok(new RegExp('\\b' + k + ':').test(defaults), 'DEFAULT_CONFIG lacks ' + k);
});

test('the default exclude pattern in config.json is a valid regular expression and drops thumbnails', () => {
  const config = JSON.parse(read('config.json'));
  const re = new RegExp(config.excludePattern, 'i');
  assert.ok(re.test('IMG_0001_tn.jpg') && re.test('thumb.IMG.jpg') && !re.test('IMG_0001.jpg') && !re.test('Tnt_site.jpg'));
});
