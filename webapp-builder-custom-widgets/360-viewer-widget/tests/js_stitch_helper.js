'use strict';
// Used by test_prestitch.py: stitches raw RGB photos with the widget's own stitchPlan.js / stitchCore.js,
// so the Python rig stitch can be compared with what the browser would make.
// Usage: node js_stitch_helper.js job.json   (job: { photos: [{ file, width, height }], settings, out })
const fs = require('fs');
const { lib } = require('./amd');
const SP = lib('stitchPlan');
const SC = lib('stitchCore');

const job = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const images = job.photos.map((p, i) => ({ name: 'p' + i, width: p.width, height: p.height }));
const plan = SP.buildPlan(images, job.settings);
const sources = job.photos.map(p => {
  const rgb = fs.readFileSync(p.file);
  const data = new Uint8ClampedArray(p.width * p.height * 4);
  for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) {
    data[j] = rgb[i]; data[j + 1] = rgb[i + 1]; data[j + 2] = rgb[i + 2]; data[j + 3] = 255;
  }
  return { width: p.width, height: p.height, data };
});
const out = SC.stitch(plan, sources);
const rgb = Buffer.alloc(plan.width * plan.height * 3);
for (let i = 0, j = 0; j < out.data.length; i += 3, j += 4) {
  rgb[i] = out.data[j]; rgb[i + 1] = out.data[j + 1]; rgb[i + 2] = out.data[j + 2];
}
fs.writeFileSync(job.out, rgb);
process.stdout.write(JSON.stringify({ width: plan.width, height: plan.height, latTop: plan.latTop, latSpan: plan.latSpan }));
