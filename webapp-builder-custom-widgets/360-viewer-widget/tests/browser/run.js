'use strict';
// Browser check of the whole widget in headless Chrome: real Dojo and dijit, the real Widget.js, viewer,
// listing and stitcher, with stand-ins for jimu and the ArcGIS API (tests/browser/stubs) and two local
// web servers: one for the app, one on another port standing in for the IIS photo site (so CORS is real).
// Needs: npm install puppeteer dojo@1.17 dijit@1.17 (in tests/), python3 with numpy and pillow.
// Run:   node browser/run.js
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const assert = require('assert/strict');
const puppeteer = require('puppeteer');

const HERE = __dirname;
const WIDGET_ROOT = path.resolve(HERE, '..', '..');
const DOJO = path.dirname(require.resolve('dojo/package.json'));
const DIJIT = path.dirname(require.resolve('dijit/package.json'));
const APP_PORT = 8701;
const PHOTO_PORT = 8702;
const APP_ORIGIN = 'http://127.0.0.1:' + APP_PORT;
const PHOTO_ORIGIN = 'http://localhost:' + PHOTO_PORT; // another origin, like the IIS photo site

const TYPES = { '.js': 'application/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };

function sendFile (res, file, headers) {
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, headers); res.end('not found'); return; }
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream' }, headers));
    res.end(data);
  });
}

function within (root, rel) {
  const p = path.resolve(root, '.' + rel);
  return p.startsWith(root + path.sep) || p === root ? p : null;
}

function appServer () {
  return http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/' || url === '/page.html') {
      const html = fs.readFileSync(path.join(HERE, 'page.html'), 'utf8')
        .replace('<script>', '<script>window.PHOTO_BASE = ' + JSON.stringify(PHOTO_ORIGIN) + ';</script>\n<script>');
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(html);
      return;
    }
    const map = [['/lib/dojo/', DOJO], ['/lib/dijit/', DIJIT], ['/stubs/', path.join(HERE, 'stubs')], ['/widget/', WIDGET_ROOT]];
    for (const [prefix, root] of map) {
      if (url.startsWith(prefix)) {
        const file = within(root, '/' + url.slice(prefix.length));
        if (file) { sendFile(res, file, {}); return; }
      }
    }
    res.writeHead(404); res.end();
  });
}

/** A folder listing in the format IIS directory browsing writes. */
function iisListing (urlPath, dir) {
  let rows = '';
  for (const name of fs.readdirSync(dir).sort()) {
    const st = fs.statSync(path.join(dir, name));
    const href = urlPath + encodeURIComponent(name) + (st.isDirectory() ? '/' : '');
    rows += ' 12/20/2026  3:41 PM ' + (st.isDirectory() ? '       &lt;dir&gt;' : String(st.size).padStart(12)) + ' <A HREF="' + href + '">' + name + '</A><br>';
  }
  return '<html><head><title>localhost - ' + urlPath + '</title></head><body><H1>localhost - ' + urlPath + '</H1><hr>\n\n<pre><A HREF="/">[To Parent Directory]</A><br><br>' + rows + '</pre><hr></body></html>';
}

function photoServer (root) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    const cors = urlPath.includes('/NOCORS/') ? {} : { 'Access-Control-Allow-Origin': APP_ORIGIN, Vary: 'Origin' };
    const file = within(root, urlPath);
    if (!file || !fs.existsSync(file)) { res.writeHead(404, cors); res.end('not found'); return; }
    if (fs.statSync(file).isDirectory()) {
      if (urlPath.includes('/NOLIST/')) { res.writeHead(403, cors); res.end('403.14 directory listing denied'); return; }
      res.writeHead(200, Object.assign({ 'Content-Type': 'text/html' }, cors));
      res.end(iisListing(urlPath, file));
      return;
    }
    sendFile(res, file, cors);
  });
}

async function waitFor (page, fn, what, timeout = 30000) {
  try {
    await page.waitForFunction(fn, { timeout, polling: 50 });
  } catch (e) {
    const s = await page.evaluate(() => window.harness && window.harness.state());
    throw new Error('timed out waiting for ' + what + ': ' + JSON.stringify(s));
  }
}

/** Color at the center of the viewer, from a screenshot. */
async function centerColor (page) {
  const stage = await page.$('.pano360-stage');
  const box = await stage.boundingBox();
  const shot = await page.screenshot({ clip: { x: box.x + box.width / 2 - 2, y: box.y + box.height / 2 - 2, width: 4, height: 4 }, encoding: 'base64' });
  return page.evaluate(async b64 => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(1, 1, 1, 1).data.slice(0, 3));
  }, shot);
}

function near (actual, expected, tol, label) {
  const ok = actual.every((v, i) => Math.abs(v - expected[i]) <= tol);
  assert.ok(ok, label + ': got ' + actual + ', expected about ' + expected);
}

async function main () {
  const photos = fs.mkdtempSync(path.join(os.tmpdir(), 'pano360-photos-'));
  execFileSync('python3', [path.join(HERE, 'make_photos.py'), photos]);
  const app = appServer().listen(APP_PORT);
  const pics = photoServer(photos).listen(PHOTO_PORT);
  const browser = await puppeteer.launch({ headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--no-proxy-server'] });
  const results = [];
  const timings = [];
  const step = async (name, fn) => {
    try { await fn(); results.push('ok   ' + name); } catch (e) { results.push('FAIL ' + name + '\n     ' + e.message); }
  };
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => {
      if (m.type() !== 'error') return;
      const text = m.text();
      if (process.env.VERBOSE) console.log('console:', text);
      // The browser logs failed requests itself (the 403 and CORS cases are expected); anything else is a bug.
      if (!/Failed to load resource|blocked by CORS policy|ERR_FAILED/.test(text)) errors.push(text);
    });
    await page.setViewport({ width: 600, height: 500 });
    await page.goto(APP_ORIGIN + '/page.html');
    await waitFor(page, () => window.harnessReady, 'the widget to start', 15000);
    // The scene seen at 75 degrees is a little darker than the photos' horizon color (shade 0.75 at the horizon).
    const RED = [165, 30, 30]; const GREEN = [30, 135, 45]; const BLUE = [30, 52, 165]; const YELLOW = [172, 150, 30];

    await step('a feature with six photos is stitched in the browser and shown facing the first photo', async () => {
      const t0 = Date.now();
      await page.evaluate(() => window.harness.click('S12'));
      await waitFor(page, () => window.harness.state().overlayHidden, 'the stitched view');
      timings.push('six 640 x 480 photos listed, loaded and stitched in ' + (Date.now() - t0) + ' ms (software WebGL, one CPU core)');
      const s = await page.evaluate(() => window.harness.state());
      assert.match(s.footer, /Stitched 6 photos in the browser, listed by IIS directory browsing/);
      assert.equal(s.current.kind, 'stitch');
      assert.equal(s.saveDisabled, false);
      near(await centerColor(page), RED, 30, 'facing yaw 0');
    });

    await step('turning right with the arrow keys shows the second, third and fourth quarter', async () => {
      await page.evaluate(() => window.harness.key('ArrowRight', 18)); // 18 x 5 = 90 degrees
      near(await centerColor(page), GREEN, 30, 'yaw 90');
      await page.evaluate(() => window.harness.key('ArrowRight', 18));
      near(await centerColor(page), BLUE, 30, 'yaw 180');
      await page.evaluate(() => window.harness.key('ArrowRight', 18));
      near(await centerColor(page), YELLOW, 30, 'yaw 270');
      await page.evaluate(() => window.harness.key('Home'));
      near(await centerColor(page), RED, 30, 'back home');
    });

    await step('a folder whose manifest names pano.jpg shows it without stitching', async () => {
      await page.evaluate(() => window.harness.click('P7'));
      await waitFor(page, () => /pano\.jpg/.test(window.harness.state().footer) && window.harness.state().overlayHidden, 'the panorama');
      const s = await page.evaluate(() => window.harness.state());
      assert.match(s.footer, /Showing pano\.jpg, listed by manifest\.json/);
      assert.deepEqual(s.current.crop, { left: 0, top: 0, width: 1, height: 1 });
      assert.equal(s.saveDisabled, true);
      near(await centerColor(page), RED, 30, 'pano facing yaw 0');
    });

    await step('IIS refusing to list a folder gives the directory browsing message', async () => {
      await page.evaluate(() => window.harness.click('NOLIST'));
      await waitFor(page, () => /would not list/.test(window.harness.state().message), 'the listing message');
    });

    await step('a photo site without CORS gives the CORS message', async () => {
      await page.evaluate(() => window.harness.click('NOCORS'));
      await waitFor(page, () => /CORS/.test(window.harness.state().message), 'the CORS message');
    });

    await step('a click on empty map says there is no feature there', async () => {
      await page.evaluate(() => window.harness.click(null));
      await waitFor(page, () => /No feature here/.test(window.harness.state().message), 'the no-feature message');
    });

    await step('going back to the first feature uses the stitched panorama kept in memory', async () => {
      const t0 = Date.now();
      await page.evaluate(() => window.harness.click('S12'));
      await waitFor(page, () => window.harness.state().overlayHidden && /Stitched 6/.test(window.harness.state().footer), 'the cached view', 3000);
      assert.ok(Date.now() - t0 < 1500, 'took ' + (Date.now() - t0) + ' ms');
    });

    await step('the setting page shows the config and gives the same config back, and refuses a bad pattern', async () => {
      const r = await page.evaluate(() => new Promise(resolve => window.harness.settingRoundTrip(resolve)));
      assert.deepEqual(r.back, r.cfg);
      assert.equal(r.refused, false);
      assert.match(r.error, /not valid/);
      assert.equal(r.layerButtons, 1, 'one button for the map\'s feature layer');
    });

    await step('Save panorama hands the stitched panorama to the browser as a JPEG', async () => {
      await page.evaluate(() => window.harness.click('S12'));
      await waitFor(page, () => window.harness.state().overlayHidden && /Stitched 6/.test(window.harness.state().footer), 'the stitched view', 5000);
      const saved = await page.evaluate(() => new Promise(resolve => {
        const orig = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () {
          const a = this;
          HTMLAnchorElement.prototype.click = orig;
          fetch(a.href).then(r => r.blob()).then(b => resolve({ name: a.download, type: b.type, size: b.size }));
        };
        window.harness.widget.saveBtn.click();
      }));
      assert.equal(saved.name, 'S12_pano.jpg');
      assert.equal(saved.type, 'image/jpeg');
      assert.ok(saved.size > 10000);
    });

    await step('no script errors on the page', async () => { assert.deepEqual(errors, []); });
    await page.close();
  } finally {
    await browser.close();
    app.close();
    pics.close();
    fs.rmSync(photos, { recursive: true, force: true });
  }
  console.log(results.join('\n'));
  if (timings.length) console.log(timings.join('\n'));
  if (results.some(r => r.startsWith('FAIL'))) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
