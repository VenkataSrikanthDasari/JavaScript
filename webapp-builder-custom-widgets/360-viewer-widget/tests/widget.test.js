'use strict';
// Runs Widget.js with stand-ins for Dojo, jimu, the ArcGIS API, the browser and the network, to check how it
// reacts to a chosen feature: which folder it opens, what it stitches or shows, the messages, and that a slow
// answer for an older feature can't replace a newer one. The real Web AppBuilder was not available here.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, loadWith, LIB } = require('./amd');

const W = path.resolve(__dirname, '..', 'Pano360');
const nls = load(path.join(W, 'nls', 'strings.js')).root;
const baseConfig = JSON.parse(fs.readFileSync(path.join(W, 'config.json'), 'utf8'));

function fakeElement (tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    textContent: '', title: '', className: '', href: '', style: {}, disabled: false,
    children: [], classes: new Set(), clientHeight: 300, clientWidth: 400,
    appendChild (c) { this.children.push(c); return c; },
    removeChild (c) { this.children = this.children.filter(x => x !== c); },
    set innerHTML (v) { this.children = []; },
    focus () {}, setPointerCapture () {}, click () {}
  };
}
const allText = node => [node.textContent].concat(node.children.map(allText)).join(' ');

global.document = {
  createElement: fakeElement,
  createTextNode: t => Object.assign(fakeElement('#text'), { textContent: t }),
  body: fakeElement('body'),
  fullscreenElement: null
};
global.window = { requestAnimationFrame: () => 1, cancelAnimationFrame () {}, devicePixelRatio: 1 };

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };

function deferred () {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function setup (configOverrides) {
  const calls = { list: [], stitch: [], load: [], setImage: [], highlight: 0 };
  const net = { list: null, stitch: null, load: null };
  const stubs = {
    'dojo/_base/declare': (bases, proto) => {
      const C = function () {};
      C.prototype = Object.assign({ inherited () {}, own () {} }, proto);
      return C;
    },
    'dojo/_base/lang': {
      mixin: (t, ...srcs) => Object.assign(t, ...srcs),
      hitch: (scope, fn) => (typeof fn === 'string' ? scope[fn] : fn).bind(scope),
      replace: (tpl, map, re) => tpl.replace(re, (all, k) => map[k])
    },
    'dojo/on': () => ({ remove () {} }),
    'dojo/dom-class': {
      add: (n, c) => n.classes.add(c),
      remove: (n, c) => n.classes.delete(c),
      toggle: (n, c, on) => (on ? n.classes.add(c) : n.classes.delete(c))
    },
    'jimu/BaseWidget': {},
    './lib/viewMath': load(path.join(LIB, 'viewMath')),
    './lib/folderUrl': load(path.join(LIB, 'folderUrl')),
    './lib/listing': load(path.join(LIB, 'listing')),
    './lib/stitchPlan': load(path.join(LIB, 'stitchPlan')),
    './lib/folderLister': { listFolder: (folder, opts) => { calls.list.push({ folder, opts }); return net.list(folder); } },
    './lib/imageLoader': {
      loadImage: url => { calls.load.push(url); return net.load(url); },
      forTexture: img => ({ source: img, scaled: false })
    },
    './lib/stitcher': { run: (images, settings, opts) => { calls.stitch.push({ images, settings }); return net.stitch(images, opts); } },
    './lib/panoRenderer': function () {
      return { maxTextureSize: () => 4096, setImage: (s, c) => calls.setImage.push({ s, c }), clearImage () {}, render () {}, destroy () {} };
    },
    './lib/featurePicker': function () {
      return {
        highlight () { calls.highlight++; }, clear () {}, destroy () {},
        completeAttributes: f => Promise.resolve(f.attributes),
        pickAt: () => Promise.resolve(null)
      };
    }
  };
  const Widget = loadWith(path.join(W, 'Widget.js'), stubs);
  const w = new Widget();
  const html = fs.readFileSync(path.join(W, 'Widget.html'), 'utf8');
  for (const m of html.matchAll(/data-dojo-attach-point="(\w+)"/g)) w[m[1]] = fakeElement(/Btn$/.test(m[1]) ? 'button' : 'div');
  w.nls = nls;
  w.config = Object.assign({}, baseConfig, { folderUrlTemplate: 'https://gisweb.example.com/sitephotos/{SITE_ID}/' }, configOverrides || {});
  let popupFeature = null;
  w.map = { on: () => ({ remove () {} }), infoWindow: { on: () => ({ remove () {} }), getSelectedFeature: () => popupFeature } };
  w.postCreate();
  w.onOpen();
  return { w, calls, net, setPopup: f => { popupFeature = f; } };
}

const feature = (attrs) => ({ attributes: attrs, geometry: { type: 'point' } });
const entry = n => ({ name: n, url: 'https://gisweb.example.com/sitephotos/S12/' + encodeURIComponent(n) });
const hidden = w => w.overlayNode.classes.has('pano360-hidden');

test('a feature\'s photos are listed, filtered, sorted and stitched, then shown', async () => {
  const { w, calls, net } = setup({ startYaw: 15 });
  net.list = () => Promise.resolve({ images: ['IMG_10.jpg', 'IMG_2.jpg', 'IMG_1.jpg', 'IMG_1_tn.jpg', 'notes.txt'].map(entry), source: 'directory', defaults: {} });
  const canvas = { toBlob () {} };
  net.stitch = () => Promise.resolve({ canvas, crop: { left: 0, top: 0.3, width: 1, height: 0.4 }, warnings: [], failed: [] });
  w._showFeature(feature({ SITE_ID: 'S12', OBJECTID: 7 }), 'Photo points');
  await flush();
  assert.equal(calls.list[0].folder, 'https://gisweb.example.com/sitephotos/S12/');
  assert.deepEqual(calls.stitch[0].images.map(i => i.name), ['IMG_1.jpg', 'IMG_2.jpg', 'IMG_10.jpg']);
  assert.equal(calls.stitch[0].settings.startYaw, 15);
  assert.equal(calls.stitch[0].settings.maxTextureSize, 4096);
  assert.equal(calls.setImage[0].s, canvas);
  assert.equal(calls.setImage[0].c.top, 0.3);
  assert.ok(hidden(w), 'message overlay hidden');
  assert.match(allText(w.footerNode), /Stitched 3 photos in the browser, listed by IIS directory browsing/);
  assert.equal(w.saveBtn.disabled, false);
  assert.equal(w.titleNode.textContent, 'Photo points 7');
  assert.equal(calls.highlight, 1);
});

test('the same feature again (map click, then popup) does not load the folder twice', async () => {
  const { w, calls, net } = setup();
  const pending = deferred();
  net.list = () => pending.promise;
  const f = feature({ SITE_ID: 'S12' });
  w._showFeature(f, 'L');
  await flush();
  w._showFeature(f, 'L');
  await flush();
  assert.equal(calls.list.length, 1);
  pending.resolve({ images: [entry('a_pano.jpg')], source: 'manifest', defaults: {} });
  net.load = () => Promise.resolve({ naturalWidth: 8000, naturalHeight: 4000 });
  await flush();
  assert.equal(calls.load.length, 1);
  assert.deepEqual(calls.setImage[0].c, { left: 0, top: 0, width: 1, height: 1 });
  w._showFeature(f, 'L');
  await flush();
  assert.equal(calls.list.length, 1, 'still shown, nothing reloaded');
  assert.match(allText(w.footerNode), /Showing a_pano\.jpg, listed by manifest\.json/);
  assert.equal(w.saveBtn.disabled, true, 'nothing to save for a file that is already a panorama');
});

test('a slow answer for an older feature does not replace the newer one', async () => {
  const { w, calls, net } = setup();
  const slow = deferred();
  net.list = folder => (folder.includes('/A/') ? slow.promise : Promise.resolve({ images: [entry('only.jpg')], source: 'endpoint', defaults: {} }));
  net.load = url => Promise.resolve({ naturalWidth: 4000, naturalHeight: 2000, url });
  w._showFeature(feature({ SITE_ID: 'A' }), 'L');
  await flush();
  w._showFeature(feature({ SITE_ID: 'B' }), 'L');
  await flush();
  slow.resolve({ images: [entry('x_pano.jpg')], source: 'manifest', defaults: {} });
  await flush();
  assert.equal(calls.setImage.length, 1);
  assert.match(allText(w.footerNode), /Only one photo in the folder: showing only\.jpg/);
  assert.equal(w.subNode.textContent, 'https://gisweb.example.com/sitephotos/B/');
});

test('messages for a missing field, a folder IIS won\'t list, an empty folder and blocked photos', async () => {
  const { w, net } = setup();
  w._showFeature(feature({ OTHER: 1 }), 'L');
  await flush();
  assert.equal(w.messageNode.textContent, 'This feature has no value in SITE_ID, so its photo folder is unknown.');

  net.list = () => Promise.reject(Object.assign(new Error('x'), { code: 'browsing-off' }));
  w._showFeature(feature({ SITE_ID: 'S1' }), 'L');
  await flush();
  assert.match(w.messageNode.textContent, /would not list the photo folder/);

  net.list = () => Promise.resolve({ images: [entry('readme.txt')], source: 'directory', defaults: {} });
  w._showFeature(feature({ SITE_ID: 'S2' }), 'L');
  await flush();
  assert.equal(w.messageNode.textContent, nls.errors.empty);

  net.list = () => Promise.resolve({ images: ['1.jpg', '2.jpg'].map(entry), source: 'directory', defaults: {} });
  net.stitch = () => Promise.reject(Object.assign(new Error('x'), { code: 'all-images-failed' }));
  w._showFeature(feature({ SITE_ID: 'S3' }), 'L');
  await flush();
  assert.match(w.messageNode.textContent, /CORS/);
  assert.ok(!hidden(w));

  // After a failure the same feature can be tried again.
  net.stitch = () => Promise.resolve({ canvas: {}, crop: { left: 0, top: 0, width: 1, height: 1 }, warnings: ['some-images-failed'], failed: ['2.jpg'] });
  w._showFeature(feature({ SITE_ID: 'S3' }), 'L');
  await flush();
  assert.ok(hidden(w));
  assert.match(allText(w.footerNode), /Some photos could not be loaded and were left out: 2\.jpg/);
});

test('a manifest\'s projection, field of view and start direction are passed to the stitcher', async () => {
  const { w, calls, net } = setup({ projection: 'cylindrical', hfov: 0 });
  net.list = () => Promise.resolve({
    images: ['b.jpg', 'a.jpg'].map(entry), fromManifest: true, source: 'manifest',
    defaults: { projection: 'rectilinear', hfov: 95, startYaw: 30 }
  });
  net.stitch = () => new Promise(() => {});
  w._showFeature(feature({ SITE_ID: 'S12' }), 'L');
  await flush();
  assert.deepEqual(calls.stitch[0].images.map(i => i.name), ['b.jpg', 'a.jpg'], 'manifest order kept');
  assert.equal(calls.stitch[0].settings.projection, 'rectilinear');
  assert.equal(calls.stitch[0].settings.hfov, 95);
  assert.equal(calls.stitch[0].settings.startYaw, 30);
});

test('the popup\'s selected feature is followed', async () => {
  const { w, calls, net, setPopup } = setup();
  net.list = () => new Promise(() => {});
  setPopup(Object.assign(feature({ SITE_ID: 'P9' }), { getLayer: () => ({ name: 'Sites', url: 'https://x/FeatureServer/0' }) }));
  w._onPopupSelection();
  await flush();
  assert.equal(calls.list[0].folder, 'https://gisweb.example.com/sitephotos/P9/');
});
