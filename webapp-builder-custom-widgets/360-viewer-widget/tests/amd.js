'use strict';
// Loads the widget's AMD modules (define([...], factory)) in Node, for the pure-logic tests.
// Only relative dependencies are allowed: the pure modules use no Dojo, jimu or esri code.
const fs = require('fs');
const path = require('path');

const LIB = path.resolve(__dirname, '..', 'Pano360', 'lib');
const cache = new Map();

function load (file) {
  const full = path.resolve(file.endsWith('.js') ? file : file + '.js');
  if (cache.has(full)) return cache.get(full);
  const code = fs.readFileSync(full, 'utf8');
  let exported;
  let called = 0;
  const define = function (deps, factory) {
    called++;
    if (typeof deps === 'function') { factory = deps; deps = []; }
    if (!Array.isArray(deps)) { exported = deps; return; } // define({ ... }) as in nls files
    const resolved = deps.map(d => {
      if (!d.startsWith('.')) throw new Error(path.basename(full) + ' depends on ' + d + ', which is not a pure module');
      return load(path.resolve(path.dirname(full), d));
    });
    exported = factory.apply(null, resolved);
  };
  define.amd = true;
  // eslint-disable-next-line no-new-func
  new Function('define', code)(define);
  if (called !== 1) throw new Error(path.basename(full) + ' should call define once');
  cache.set(full, exported);
  return exported;
}

/**
 * Loads one module with some dependencies replaced (by their exact string in define([...])).
 * Other relative dependencies load for real. Not cached.
 */
function loadWith (file, stubs) {
  const full = path.resolve(file.endsWith('.js') ? file : file + '.js');
  const code = fs.readFileSync(full, 'utf8');
  let exported;
  const define = function (deps, factory) {
    if (typeof deps === 'function') { factory = deps; deps = []; }
    const resolved = deps.map(d => {
      if (Object.prototype.hasOwnProperty.call(stubs, d)) return stubs[d];
      if (!d.startsWith('.')) throw new Error(path.basename(full) + ' depends on ' + d + ', which has no stub');
      return load(path.resolve(path.dirname(full), d));
    });
    exported = factory.apply(null, resolved);
  };
  // eslint-disable-next-line no-new-func
  new Function('define', code)(define);
  return exported;
}

module.exports = { load, loadWith, lib: name => load(path.join(LIB, name)), LIB };
