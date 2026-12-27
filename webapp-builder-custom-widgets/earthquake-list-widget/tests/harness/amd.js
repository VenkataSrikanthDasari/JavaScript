'use strict';
/*
 * A tiny AMD loader plus stand-ins for the Dojo, jimu and ArcGIS API 3.x modules
 * the Earthquake List widget uses. They let Node load the real Widget.js,
 * Setting.js and lib files and drive them in a jsdom page against fake services.
 *
 * The stand-ins copy only the behavior the widget relies on. They are not Esri
 * code and prove nothing about the real Dojo, jimu or ArcGIS API.
 * (Adapted from the harness of the Kendo Attribute Table widget in this project.)
 */
const fs = require('fs');
const path = require('path');

function createLoader(stubs) {
  const cache = new Map();
  function load(file) {
    const abs = path.resolve(file.endsWith('.js') ? file : file + '.js');
    if (cache.has(abs)) return cache.get(abs);
    const src = fs.readFileSync(abs, 'utf8');
    let captured = null;
    let calls = 0;
    const define = function (deps, factory) {
      calls++;
      if (!Array.isArray(deps)) { factory = deps; deps = []; }
      captured = { deps, factory };
    };
    define.amd = {};
    // eslint-disable-next-line no-new-func
    new Function('define', 'module', 'require', src)(define, undefined, undefined);
    if (calls !== 1) throw new Error(path.basename(abs) + ' should call define once');
    let value;
    if (typeof captured.factory !== 'function') {
      value = captured.factory;
    } else {
      const args = captured.deps.map((dep) => {
        if (dep.startsWith('./') || dep.startsWith('../')) return load(path.resolve(path.dirname(abs), dep));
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

/** Loads a pure module (no non-relative dependencies). */
function pure(file) { return createLoader({}).load(file); }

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
    hitch(scope, fn) {
      const f = typeof fn === 'string' ? scope[fn] : fn;
      const extra = Array.prototype.slice.call(arguments, 2);
      return function () { return f.apply(scope, extra.concat(Array.prototype.slice.call(arguments))); };
    },
    mixin(target) { for (let i = 1; i < arguments.length; i++) Object.assign(target, arguments[i]); return target; }
  };
  const array = {
    forEach(a, fn, scope) { Array.prototype.forEach.call(a || [], fn, scope); },
    map(a, fn, scope) { return Array.prototype.map.call(a || [], fn, scope); },
    filter(a, fn, scope) { return Array.prototype.filter.call(a || [], fn, scope); },
    every(a, fn, scope) { return Array.prototype.every.call(a || [], fn, scope); },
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
        else if (['value', 'type', 'title', 'id', 'placeholder'].includes(k)) el[k] = v;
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
    remove(n, c) { n.classList.remove(c); },
    toggle(n, c, onOff) { n.classList.toggle(c, onOff); }
  };
  return {
    'dojo/_base/declare': declare,
    'dojo/_base/lang': lang,
    'dojo/_base/array': array,
    'dojo/on': on,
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
  Base.prototype.publishData = function (d) { this.published = (this.published || []).concat([d]); };
  Base.prototype.own = function () { this._owned = (this._owned || []).concat(Array.prototype.slice.call(arguments)); };
  Base.prototype.inherited = function (args) {
    const fn = args.callee;
    const parent = Object.getPrototypeOf(fn._owner.prototype)[fn.nom];
    return parent ? parent.apply(this, args) : undefined;
  };
  Base.displayName = name;
  return Base;
}

/** Builds the widget's DOM from its template the way dijit/_TemplatedMixin does. */
function renderTemplate(document, instance, html) {
  const filled = html.replace(/\$\{([\w.]+)\}/g, (m, key) => {
    const v = key.split('.').reduce((o, k) => (o == null ? o : o[k]), instance);
    if (v == null) throw new Error('Template uses ${' + key + '}, which is not defined');
    return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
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

function makeLayerInfos(layers, tables) {
  const toInfo = (l) => ({
    id: l.id,
    title: l.title,
    parentLayerInfo: l.parent ? { id: l.parent, title: l.parent } : null,
    getSubLayers: () => [],
    getFilter: l.filter ? () => l.filter() : undefined,
    getLayerObject: () => (l.fail ? Promise.reject(new Error('no layer')) : Promise.resolve(l.layerObject))
  });
  const infos = layers.map(toInfo);
  const tinfos = (tables || []).map(toInfo);
  return {
    getInstance: () => Promise.resolve({
      traversal(cb) { infos.forEach(cb); },
      getLayerInfoById(id) { return infos.find((i) => i.id === id) || null; },
      getTableInfoArray() { return tinfos; },
      getTableInfoById(id) { return tinfos.find((i) => i.id === id) || null; }
    })
  };
}

/* ------------------------------------------------------------------ esri */

function Extent(xmin, ymin, xmax, ymax, spatialReference) {
  Object.assign(this, { xmin, ymin, xmax, ymax, spatialReference, type: 'extent' });
}
function Point(x, y, spatialReference) { Object.assign(this, { x, y, spatialReference, type: 'point' }); }

/** A tiny evented object: on(type, fn) -> { remove }, emit(type, evt). */
function evented(obj) {
  const handlers = {};
  obj.on = function (type, fn) {
    (handlers[type] = handlers[type] || []).push(fn);
    return { remove() { handlers[type] = (handlers[type] || []).filter((f) => f !== fn); } };
  };
  obj.emit = function (type, evt) { return (handlers[type] || []).slice().map((fn) => fn(evt)); };
  obj.handlerCount = function (type) { return (handlers[type] || []).length; };
  return obj;
}

/**
 * Fake services keyed by URL:
 * { features: [{ attributes, geometry }], fields, objectIdField, supportsPagination,
 *   supportsOrderBy, maxRecordCount, fail, loadFail, delay }.
 * Every query is logged. The fake understands where '1=1' only (others are recorded),
 * objectIds, start/num and orderByFields on one or more fields.
 */
function makeEsri(services, log) {
  function Query() {}
  function svcFor(url) {
    const svc = services[url];
    if (!svc) throw new Error('No fake service at ' + url);
    return svc;
  }
  function later(svc, fn) {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (svc.fail) reject(new Error('service failed')); else resolve(fn());
    }, svc.delay || 0));
  }
  function matching(svc, q) {
    let list = svc.features.slice();
    if (q.objectIds) list = list.filter((f) => q.objectIds.includes(f.attributes.OBJECTID));
    if (svc.match) list = list.filter((f) => svc.match(q.where, f.attributes));
    return list;
  }
  function entry(op, url, q) {
    return {
      op, url, where: q.where, objectIds: q.objectIds ? q.objectIds.slice() : null, orderByFields: q.orderByFields || null,
      start: q.start, num: q.num, outFields: q.outFields || null, returnGeometry: q.returnGeometry,
      outSpatialReference: q.outSpatialReference || null
    };
  }
  function QueryTask(url) { this.url = url; }
  QueryTask.prototype.executeForCount = function (q) {
    log.push(entry('count', this.url, q));
    const svc = svcFor(this.url);
    return later(svc, () => matching(svc, q).length);
  };
  QueryTask.prototype.executeForIds = function (q) {
    log.push(entry('ids', this.url, q));
    const svc = svcFor(this.url);
    return later(svc, () => matching(svc, q).map((f) => f.attributes.OBJECTID).reverse());
  };
  QueryTask.prototype.execute = function (q) {
    log.push(entry('features', this.url, q));
    const svc = svcFor(this.url);
    return later(svc, () => {
      let list = matching(svc, q);
      if (q.orderByFields && q.orderByFields.length) {
        const keys = q.orderByFields.map((o) => o.split(' '));
        list.sort((a, b) => {
          for (const [name, dir] of keys) {
            const x = a.attributes[name]; const y = b.attributes[name];
            const c = x < y ? -1 : (x > y ? 1 : 0);
            if (c) return dir === 'DESC' ? -c : c;
          }
          return 0;
        });
      }
      if (typeof q.start === 'number') list = list.slice(q.start, q.start + q.num);
      const exceeded = !!(svc.maxRecordCount && list.length > svc.maxRecordCount);
      if (exceeded) list = list.slice(0, svc.maxRecordCount);   // as ArcGIS does: the first N, and a flag
      return {
        exceededTransferLimit: exceeded,
        features: list.map((f) => ({
          attributes: Object.assign({}, f.attributes),
          geometry: q.returnGeometry ? Object.assign({}, f.geometry) : undefined
        }))
      };
    });
  };

  function FeatureLayer(url, opts) {
    evented(this);
    this.url = url;
    this.id = opts && opts.id;
    this.options = opts;
    this.loaded = false;
    this.renderer = null;
    this.infoTemplate = null;
    this.defExp = '';
    this.redraws = 0;
    const svc = services[url];
    setTimeout(() => {
      if (!svc || svc.loadFail) { this.emit('error', { error: new Error('load failed') }); return; }
      this.fields = svc.fields;
      this.objectIdField = svc.objectIdField;
      this.name = svc.name;
      this.maxRecordCount = svc.maxRecordCount;
      this.advancedQueryCapabilities = { supportsPagination: !!svc.supportsPagination, supportsOrderBy: !!svc.supportsOrderBy };
      this.loaded = true;
      this.emit('load', { layer: this });
    }, 0);
  }
  FeatureLayer.MODE_ONDEMAND = 1;
  FeatureLayer.MODE_SNAPSHOT = 0;
  FeatureLayer.prototype.setRenderer = function (r) { this.renderer = r; };
  FeatureLayer.prototype.setInfoTemplate = function (t) { this.infoTemplate = t; };
  FeatureLayer.prototype.setDefinitionExpression = function (w) { this.defExp = w; };
  FeatureLayer.prototype.getDefinitionExpression = function () { return this.defExp; };
  FeatureLayer.prototype.redraw = function () { this.redraws++; };

  function GraphicsLayer(opts) { this.id = opts && opts.id; this.graphics = []; }
  GraphicsLayer.prototype.add = function (g) { this.graphics.push(g); };
  GraphicsLayer.prototype.clear = function () { this.graphics = []; };
  function Graphic(geometry, symbol, attributes, infoTemplate) {
    this.geometry = geometry; this.symbol = symbol; this.attributes = attributes; this.infoTemplate = infoTemplate;
  }
  Graphic.prototype.getLayer = function () { return this._layer; };
  function Sym(kind) {
    const S = function () { this.kind = kind; this.args = Array.prototype.slice.call(arguments); };
    S.STYLE_SOLID = 'solid'; S.STYLE_CIRCLE = 'circle';
    return S;
  }
  function Color(v) { this.value = v; this.a = 1; }
  function ClassBreaksRenderer(defaultSymbol, field) { this.defaultSymbol = defaultSymbol; this.attributeField = field; this.breaks = []; }
  ClassBreaksRenderer.prototype.addBreak = function (info) { this.breaks.push(info); };
  /** Picks a break the way a renderer with min <= v < max would (the widget's breaks must work either way). */
  ClassBreaksRenderer.prototype.pick = function (v, inclusiveMax) {
    return this.breaks.find((b) => (inclusiveMax ? (v > b.minValue && v <= b.maxValue) : (v >= b.minValue && v < b.maxValue))) || null;
  };
  function InfoTemplate(title, content) { this.title = title; this.content = content; }
  return {
    'esri/tasks/query': Query,
    'esri/tasks/QueryTask': QueryTask,
    'esri/layers/FeatureLayer': FeatureLayer,
    'esri/layers/GraphicsLayer': GraphicsLayer,
    'esri/graphic': Graphic,
    'esri/geometry/Extent': Extent,
    'esri/geometry/Point': Point,
    'esri/symbols/SimpleMarkerSymbol': Sym('marker'),
    'esri/symbols/SimpleLineSymbol': Sym('line'),
    'esri/renderers/ClassBreaksRenderer': ClassBreaksRenderer,
    'esri/InfoTemplate': InfoTemplate,
    'esri/Color': Color
  };
}

function makeMap() {
  const layersById = {};
  const infoWindow = evented({
    features: [], shownAt: null,
    setFeatures(fs) { this.features = fs; this.selected = fs[0] || null; this.emit('selection-change', {}); },
    show(pt) { this.shownAt = pt; },
    getSelectedFeature() { return this.selected || null; },
    /** What the map does when a user clicks a feature of a drawn layer. */
    userSelect(graphic) { this.features = [graphic]; this.selected = graphic; this.emit('selection-change', {}); }
  });
  return evented({
    spatialReference: { wkid: 3857 },
    width: 1000,
    extent: new Extent(0, 0, 10000, 10000, { wkid: 3857 }),
    itemInfo: {},
    layers: [],
    scale: 5000000,
    calls: [],
    infoWindow,
    addLayer(l) { this.layers.push(l); if (l.id) layersById[l.id] = l; },
    removeLayer(l) { this.layers = this.layers.filter((x) => x !== l); if (l.id && layersById[l.id] === l) delete layersById[l.id]; },
    getLayer(id) { return layersById[id] || null; },
    centerAt(p) { this.calls.push(['centerAt', p]); return Promise.resolve(); },
    getScale() { return this.scale; },
    setScale(s) { this.calls.push(['setScale', s]); this.scale = s; return Promise.resolve(); }
  });
}

module.exports = {
  createLoader, pure, makeDojo, makeBase, renderTemplate, makeLayerInfos, makeEsri, makeMap, Extent, Point
};
