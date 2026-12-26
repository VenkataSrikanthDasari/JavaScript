'use strict';
/*
 * A tiny AMD loader plus stand-ins for the Dojo, jimu and ArcGIS API 3.x modules the
 * widget uses. It lets Node load the real Widget.js, Setting.js and lib files and
 * drive them against a jsdom page and fake services. The stand-ins copy only the
 * behavior the widget relies on; they are not Esri code and prove nothing about
 * Esri's own modules.
 */
const fs = require('fs');
const path = require('path');

function createLoader(stubs) {
  const cache = new Map();
  function load(file) {
    const abs = path.resolve(file);
    if (cache.has(abs)) return cache.get(abs);
    const src = fs.readFileSync(abs, 'utf8');
    let captured = null;
    const define = function (deps, factory) {
      if (!Array.isArray(deps)) { factory = deps; deps = []; }
      captured = { deps, factory };
    };
    define.amd = {};
    // eslint-disable-next-line no-new-func
    new Function('define', 'module', 'require', src)(define, undefined, undefined);
    if (!captured) throw new Error('No define() in ' + abs);
    let value;
    if (typeof captured.factory !== 'function') {
      value = captured.factory;               // define({ ... }) as nls files do
    } else {
      const args = captured.deps.map((dep) => {
        if (dep.startsWith('./') || dep.startsWith('../')) return load(path.resolve(path.dirname(abs), dep + '.js'));
        if (!(dep in stubs)) throw new Error('No stand-in for ' + dep + ' (needed by ' + abs + ')');
        return stubs[dep];
      });
      value = captured.factory.apply(null, args);
    }
    cache.set(abs, value);
    return value;
  }
  return { load };
}

/* ------------------------------------------------------------------ dojo */

function makeDojo(document) {
  function declare(bases, props) {
    const Base = Array.isArray(bases) ? bases[0] : bases;
    function Ctor(args) { if (args) Object.assign(this, args); }
    Ctor.prototype = Object.create(Base.prototype);
    Ctor.prototype.constructor = Ctor;
    Object.keys(props).forEach((name) => {
      const v = props[name];
      if (typeof v === 'function') { v.nom = name; v._owner = Ctor; }
      Ctor.prototype[name] = v;
    });
    return Ctor;
  }
  const lang = {
    hitch(scope, fn) { const f = typeof fn === 'string' ? scope[fn] : fn; return function () { return f.apply(scope, arguments); }; },
    mixin(target) { for (let i = 1; i < arguments.length; i++) Object.assign(target, arguments[i]); return target; }
  };
  const array = {
    forEach(a, fn, scope) { Array.prototype.forEach.call(a || [], fn, scope); },
    map(a, fn, scope) { return Array.prototype.map.call(a || [], fn, scope); },
    filter(a, fn, scope) { return Array.prototype.filter.call(a || [], fn, scope); },
    indexOf(a, v) { return Array.prototype.indexOf.call(a || [], v); }
  };
  function on(target, type, fn) {
    if (target.addEventListener) {
      target.addEventListener(type, fn);
      return { remove() { target.removeEventListener(type, fn); } };
    }
    return target.on(type, fn);
  }
  const domConstruct = {
    create(tag, attrs, ref) {
      const el = document.createElement(tag);
      Object.keys(attrs || {}).forEach((k) => {
        const v = attrs[k];
        if (k === 'class') el.className = v;
        else if (k === 'innerHTML') el.innerHTML = v;
        else if (k === 'value' || k === 'href' || k === 'target' || k === 'rel' || k === 'type' || k === 'title' || k === 'id') el[k] = v;
        else el.setAttribute(k, v);
      });
      if (ref) ref.appendChild(el);
      return el;
    },
    empty(n) { while (n.firstChild) n.removeChild(n.firstChild); },
    destroy(n) { if (n && n.parentNode) n.parentNode.removeChild(n); }
  };
  const domClass = {
    add(n, c) { n.classList.add(c); },
    remove(n, c) { n.classList.remove(c); }
  };
  return {
    'dojo/_base/declare': declare,
    'dojo/_base/lang': lang,
    'dojo/_base/array': array,
    'dojo/on': on,
    'dojo/keys': { ENTER: 13, SPACE: 32 },
    'dojo/dom-construct': domConstruct,
    'dojo/dom-class': domClass
  };
}

/* ------------------------------------------------------------------ jimu */

function makeBase(name) {
  function Base() {}
  Base.prototype.postCreate = function () {};
  Base.prototype.startup = function () {};
  Base.prototype.destroy = function () { (this._owned || []).forEach((h) => h.remove()); };
  Base.prototype.own = function () { this._owned = (this._owned || []).concat(Array.prototype.slice.call(arguments)); };
  Base.prototype.inherited = function (args) {
    const fn = args.callee;
    const parent = Object.getPrototypeOf(fn._owner.prototype)[fn.nom];
    return parent ? parent.apply(this, args) : undefined;
  };
  Base.displayName = name;
  return Base;
}

/** Build the widget's DOM from its template the way dijit/_TemplatedMixin does. */
function renderTemplate(document, instance, html) {
  const filled = html.replace(/\$\{([\w.]+)\}/g, (m, key) => {
    const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), instance);
    return v == null ? '' : String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  });
  const wrap = document.createElement('div');
  wrap.innerHTML = filled.trim();
  const root = wrap.firstElementChild;
  const outer = document.createElement('div');
  outer.className = instance.baseClass;
  outer.appendChild(root);
  instance.domNode = outer;
  outer.querySelectorAll('[data-dojo-attach-point]').forEach((n) => { instance[n.getAttribute('data-dojo-attach-point')] = n; });
  document.body.appendChild(outer);
}

function makeLayerInfos(layers) {
  // layers: [{ id, title, layerObject, parent? }]
  const infos = layers.map((l) => ({
    id: l.id,
    title: l.title,
    parentLayerInfo: l.parent ? { id: l.parent, title: l.parent } : null,
    getSubLayers: () => [],
    getLayerObject: () => (l.fail ? Promise.reject(new Error('no layer')) : Promise.resolve(l.layerObject))
  }));
  return {
    getInstance: () => Promise.resolve({
      traversal(cb) { infos.forEach(cb); },
      getLayerInfoById(id) { return infos.find((i) => i.id === id) || null; }
    })
  };
}

/* ------------------------------------------------------------------ esri */

function Extent(xmin, ymin, xmax, ymax, spatialReference) {
  Object.assign(this, { xmin, ymin, xmax, ymax, spatialReference, type: 'extent' });
}
Extent.prototype.getWidth = function () { return this.xmax - this.xmin; };
Extent.prototype.contains = function (p) { return p.x >= this.xmin && p.x <= this.xmax && p.y >= this.ymin && p.y <= this.ymax; };
Extent.prototype.intersects = function (e) { return !(e.xmin > this.xmax || e.xmax < this.xmin || e.ymin > this.ymax || e.ymax < this.ymin); };

function point(x, y) { return { type: 'point', x, y }; }
function polyline(coords) {
  const xs = coords.map((c) => c[0]);
  const ys = coords.map((c) => c[1]);
  return { type: 'polyline', paths: [coords], getExtent: () => new Extent(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), { wkid: 3857 }) };
}

/** Fake services keyed by URL: { features, attachments, delay } */
function makeEsri(services, log) {
  function Query() {}
  Query.SPATIAL_REL_INTERSECTS = 'esriSpatialRelIntersects';

  function matches(svc, q) {
    return svc.features.filter((f) => {
      if (q.geometry) {
        const g = f.geometry;
        if (!g) return false;
        if (g.type === 'point' && !q.geometry.contains(g)) return false;
        if (g.type !== 'point' && !q.geometry.intersects(g.getExtent())) return false;
      }
      if (svc.filter && !svc.filter(f, q.where)) return false;
      return true;
    });
  }
  function later(svc, value) {
    return new Promise((resolve) => setTimeout(() => resolve(value), (svc && svc.delay) || 0));
  }
  function QueryTask(url) { this.url = url; }
  QueryTask.prototype.executeForIds = function (q) {
    log.push({ op: 'ids', url: this.url, where: q.where, geometry: q.geometry || null, gdbVersion: q.gdbVersion });
    const svc = services[this.url];
    return later(svc, matches(svc, q).map((f) => f.attributes.OBJECTID));
  };
  QueryTask.prototype.execute = function (q) {
    log.push({ op: 'features', url: this.url, objectIds: q.objectIds.slice(), outFields: q.outFields, outSR: q.outSpatialReference });
    const svc = services[this.url];
    return later(svc, { features: svc.features.filter((f) => q.objectIds.includes(f.attributes.OBJECTID)) });
  };
  function esriRequest(args) {
    log.push({ op: 'request', url: args.url, content: args.content });
    const base = Object.keys(services).find((u) => args.url.startsWith(u + '/'));
    const svc = services[base];
    const rest = args.url.slice(base.length);
    if (rest === '/queryAttachments') {
      const ids = String(args.content.objectIds).split(',').map(Number);
      return Promise.resolve({ attachmentGroups: ids.filter((i) => svc.attachments[i]).map((i) => ({ parentObjectId: i, attachmentInfos: svc.attachments[i] })) });
    }
    const m = /^\/(\d+)\/attachments$/.exec(rest);
    return Promise.resolve({ attachmentInfos: (m && svc.attachments[m[1]]) || [] });
  }
  function GraphicsLayer(opts) { this.id = opts && opts.id; this.graphics = []; }
  GraphicsLayer.prototype.add = function (g) { this.graphics.push(g); };
  GraphicsLayer.prototype.clear = function () { this.graphics = []; };
  function Graphic(geometry, symbol) { this.geometry = geometry; this.symbol = symbol; }
  function Sym(kind) { const S = function () { this.kind = kind; this.args = Array.prototype.slice.call(arguments); }; S.STYLE_SOLID = 'solid'; S.STYLE_CIRCLE = 'circle'; return S; }
  function Color(v) { this.value = v; }
  return {
    'esri/tasks/query': Query,
    'esri/tasks/QueryTask': QueryTask,
    'esri/request': esriRequest,
    'esri/kernel': { id: { findCredential: (url) => (url.indexOf('secure') !== -1 ? { token: 'tok123' } : null) } },
    'esri/layers/GraphicsLayer': GraphicsLayer,
    'esri/graphic': Graphic,
    'esri/geometry/Extent': Extent,
    'esri/symbols/SimpleMarkerSymbol': Sym('marker'),
    'esri/symbols/SimpleLineSymbol': Sym('line'),
    'esri/symbols/SimpleFillSymbol': Sym('fill'),
    'esri/Color': Color
  };
}

function makeMap() {
  const handlers = {};
  const map = {
    spatialReference: { wkid: 3857 },
    width: 1000,
    extent: new Extent(0, 0, 10000, 10000, { wkid: 3857 }),
    itemInfo: {},
    layers: [],
    popupOnClick: true,
    scale: 50000,
    addLayer(l) { this.layers.push(l); },
    removeLayer(l) { this.layers = this.layers.filter((x) => x !== l); },
    setInfoWindowOnClick(v) { this.popupOnClick = v; },
    on(type, fn) { (handlers[type] = handlers[type] || []).push(fn); return { remove() { handlers[type] = handlers[type].filter((f) => f !== fn); } }; },
    emit(type, evt) { return (handlers[type] || []).map((fn) => fn(evt)); },
    handlerCount(type) { return (handlers[type] || []).length; },
    centerAt(p) { this.center = p; return Promise.resolve(); },
    getScale() { return this.scale; },
    setScale(s) { this.scale = s; },
    setExtent(e) { this.lastExtent = e; }
  };
  return map;
}

module.exports = { createLoader, makeDojo, makeBase, renderTemplate, makeLayerInfos, makeEsri, makeMap, Extent, point, polyline };
