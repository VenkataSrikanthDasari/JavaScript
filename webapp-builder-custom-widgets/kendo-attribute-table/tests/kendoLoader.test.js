'use strict';
// Runs lib/kendoLoader.js in a jsdom page. No real script is downloaded: the test catches
// each <script> the loader adds and plays what the real file would do (set window.jQuery,
// window.JSZip or window.kendo), then fires its load or error event.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { JSDOM } = require('jsdom');
const { pure } = require('./harness/amd');

const LIB = path.join(__dirname, '..', 'KendoAttributeTable', 'lib');
const CFG = {
  jqueryUrl: 'https://cdn.example.com/jquery.min.js',
  scriptUrl: 'https://cdn.example.com/kendo.all.min.js',
  licenseScriptUrl: 'widgets/KendoAttributeTable/telerik-license.js',
  cssUrls: ['https://cdn.example.com/theme.css'],
  jszipUrl: 'https://cdn.example.com/jszip.min.js',
  reuseLoaded: true,
  loadTimeoutMs: 2000
};

function page(opts = {}) {
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>');
  const win = dom.window;
  const doc = win.document;
  const amd = { vendor: 'dojotoolkit.org' };
  win.define = function () {};
  win.define.amd = amd;
  const seen = [];
  const effects = {
    jquery: () => { const jq = function () {}; jq.fn = {}; jq.noConflict = () => { win.$ = opts.oldDollar; jq.released = true; return jq; }; win.jQuery = win.$ = jq; },
    jszip: () => { win.JSZip = function () {}; },
    kendo: () => { if (!opts.noGrid) { win.kendo = { ui: { Grid: function () {} } }; win.jQuery.fn.kendoGrid = function () {}; } else { win.kendo = { ui: {} }; } },
    license: () => { win.licensed = true; }
  };
  const realAppend = doc.head.appendChild.bind(doc.head);
  doc.head.appendChild = (el) => {
    realAppend(el);
    if (el.tagName === 'SCRIPT') {
      const url = el.src;
      const kind = /jquery/.test(url) ? 'jquery' : /jszip/.test(url) ? 'jszip' : /kendo\.all/.test(url) ? 'kendo' : 'license';
      seen.push({ kind, amdWhileLoading: win.define.amd, async: el.async });
      setTimeout(() => {
        if (opts.fail === kind) { el.onerror && el.onerror(new win.Event('error')); return; }
        if (opts.hang === kind) return;
        effects[kind]();
        el.onload && el.onload();
      }, 1);
    }
    return el;
  };
  if (opts.oldDollar) win.$ = opts.oldDollar;
  return { win, doc, amd, seen };
}

test('loads jQuery, JSZip, Kendo and the license script in order with define.amd hidden', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page();
  const res = await loader.load(CFG, { window: p.win, document: p.doc });
  assert.deepEqual(res.loaded, ['jquery', 'jszip', 'kendo', 'license']);
  assert.deepEqual(p.seen.map((s) => s.kind), ['jquery', 'jszip', 'kendo', 'license']);
  assert.ok(p.seen.every((s) => s.amdWhileLoading === undefined), 'define.amd is hidden while the scripts run');
  assert.ok(p.seen.every((s) => s.async === false));
  assert.equal(p.win.define.amd, p.amd, 'define.amd is put back');
  assert.equal(p.win.licensed, true);
  assert.equal(res.kendo, p.win.kendo);
  const links = p.doc.querySelectorAll('link[rel=stylesheet]');
  assert.equal(links.length, 1);
  assert.equal(links[0].getAttribute('href'), CFG.cssUrls[0]);
  await loader.load(CFG, { window: p.win, document: p.doc });
  assert.equal(p.doc.querySelectorAll('link[rel=stylesheet]').length, 1, 'CSS is not added twice');
});

test('reuses jQuery and Kendo already on the page (loaded in index.html)', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page();
  p.win.jQuery = function () {}; p.win.jQuery.fn = { kendoGrid() {} };
  p.win.kendo = { ui: { Grid() {} } };
  p.win.JSZip = function () {};
  const res = await loader.load(CFG, { window: p.win, document: p.doc });
  assert.deepEqual(res.loaded, []);
  assert.equal(p.seen.length, 0);
  // jQuery there, Kendo not: only Kendo and the license load.
  const q = page();
  q.win.jQuery = function () {}; q.win.jQuery.fn = {};
  const res2 = await loader.load(Object.assign({}, CFG, { jszipUrl: '' }), { window: q.win, document: q.doc });
  assert.deepEqual(res2.loaded, ['kendo', 'license']);
});

test('gives back a $ the page already had', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const other = function otherLib() {};
  const p = page({ oldDollar: other });
  await loader.load(CFG, { window: p.win, document: p.doc });
  assert.equal(p.win.$, other);
  assert.equal(p.win.jQuery.released, true);
});

test('a script that fails to load rejects with its URL, and define.amd is put back', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page({ fail: 'kendo' });
  await assert.rejects(loader.load(CFG, { window: p.win, document: p.doc }), (e) => e.url === CFG.scriptUrl && e.code === 'scriptFailed');
  assert.equal(p.win.define.amd, p.amd);
  assert.ok(!p.seen.some((s) => s.kind === 'license'), 'the license script is not loaded after a failure');
});

test('a script that never answers times out', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page({ hang: 'jquery' });
  await assert.rejects(loader.load(Object.assign({}, CFG, { loadTimeoutMs: 30 }), { window: p.win, document: p.doc }), (e) => e.code === 'scriptTimeout');
  assert.equal(p.win.define.amd, p.amd);
});

test('a Kendo build without the Grid is reported', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page({ noGrid: true });
  await assert.rejects(loader.load(CFG, { window: p.win, document: p.doc }), (e) => e.code === 'kendoMissing');
});

test('missing URLs are reported before anything loads', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page();
  await assert.rejects(loader.load(Object.assign({}, CFG, { scriptUrl: '' }), { window: p.win, document: p.doc }), (e) => e.code === 'noKendo');
  await assert.rejects(loader.load(Object.assign({}, CFG, { jqueryUrl: '' }), { window: p.win, document: p.doc }), (e) => e.code === 'noJquery');
  assert.equal(p.seen.length, 0);
});

test('ensure shares one load and allows a retry after a failure', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const bad = page({ fail: 'jquery' });
  await assert.rejects(loader.ensure(CFG, { window: bad.win, document: bad.doc }));
  const good = page();
  const a = loader.ensure(CFG, { window: good.win, document: good.doc });
  const b = loader.ensure(CFG, { window: good.win, document: good.doc });
  assert.equal(a, b);
  await a;
  assert.equal(good.seen.filter((s) => s.kind === 'kendo').length, 1);
  loader.reset();
});

test('loadExtra (JSZip later) hides define.amd too', async () => {
  const loader = pure(path.join(LIB, 'kendoLoader'));
  const p = page();
  await loader.loadExtra(CFG.jszipUrl, CFG, { window: p.win, document: p.doc });
  assert.equal(p.seen[0].amdWhileLoading, undefined);
  assert.equal(p.win.define.amd, p.amd);
  assert.ok(p.win.JSZip);
});
