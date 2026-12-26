'use strict';
/*
 * A tiny AMD loader plus stand-ins for the Dojo, jimu and ArcGIS API 3.x modules
 * the widget uses, and a fake jQuery + Kendo UI. They let Node load the real
 * Widget.js, Setting.js and lib files and drive them in a jsdom page against fake
 * services.
 *
 * The stand-ins copy only the behavior the widget relies on. They are not Esri or
 * Telerik code and prove nothing about the real Dojo, jimu, ArcGIS API or Kendo UI.
 * (Adapted from the harness of the Document Viewer widget in this project.)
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

/**
 * Fake feature services keyed by URL: { features: [{ attributes, geometry }], delay, fail }.
 * Queries are logged. The fake understands objectIds, start/num and orderByFields on one
 * field; where clauses are only recorded (svc.match(where, attrs) can filter if given).
 */
function makeEsri(services, log) {
  function Query() {}
  Query.SPATIAL_REL_INTERSECTS = 'esriSpatialRelIntersects';

  function svcFor(url) {
    const svc = services[url];
    if (!svc) throw new Error('No fake service at ' + url);
    return svc;
  }
  function matching(svc, q) {
    let list = svc.features.slice();
    if (q.objectIds) list = list.filter((f) => q.objectIds.includes(f.attributes.OBJECTID));
    if (svc.match) list = list.filter((f) => svc.match(q.where, f.attributes, q));
    return list;
  }
  function later(svc, fn) {
    return new Promise((resolve, reject) => setTimeout(() => {
      if (svc.fail) reject(new Error('service failed')); else resolve(fn());
    }, typeof svc.delay === 'function' ? svc.delay() : (svc.delay || 0)));
  }
  function entry(op, url, q) {
    return {
      op, url, where: q.where, geometry: q.geometry || null, objectIds: q.objectIds ? q.objectIds.slice() : null,
      orderByFields: q.orderByFields || null, start: q.start, num: q.num, outFields: q.outFields || null,
      returnGeometry: q.returnGeometry, outSpatialReference: q.outSpatialReference || null, maxAllowableOffset: q.maxAllowableOffset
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
    // Services hand IDs back in any order; reverse them so the widget has to sort.
    return later(svc, () => matching(svc, q).map((f) => f.attributes.OBJECTID).reverse());
  };
  QueryTask.prototype.execute = function (q) {
    log.push(entry('features', this.url, q));
    const svc = svcFor(this.url);
    return later(svc, () => {
      let list = matching(svc, q);
      if (q.orderByFields && q.orderByFields.length) {
        const [name, dir] = q.orderByFields[0].split(' ');
        list.sort((a, b) => {
          const x = a.attributes[name]; const y = b.attributes[name];
          const c = x < y ? -1 : (x > y ? 1 : 0);
          return dir === 'DESC' ? -c : c;
        });
      } else if (q.objectIds) {
        list = list.reverse();   // any order
      }
      if (typeof q.start === 'number') list = list.slice(q.start, q.start + q.num);
      return {
        features: list.map((f) => ({
          attributes: Object.assign({}, f.attributes),
          geometry: q.returnGeometry ? f.geometry : undefined
        }))
      };
    });
  };
  function GraphicsLayer(opts) { this.id = opts && opts.id; this.graphics = []; }
  GraphicsLayer.prototype.add = function (g) { this.graphics.push(g); };
  GraphicsLayer.prototype.clear = function () { this.graphics = []; };
  function Graphic(geometry, symbol) { this.geometry = geometry; this.symbol = symbol; }
  function Sym(kind) {
    const S = function () { this.kind = kind; this.args = Array.prototype.slice.call(arguments); };
    S.STYLE_SOLID = 'solid'; S.STYLE_CIRCLE = 'circle';
    return S;
  }
  function Color(v) { this.value = v; this.a = 1; }
  return {
    'esri/tasks/query': Query,
    'esri/tasks/QueryTask': QueryTask,
    'esri/layers/GraphicsLayer': GraphicsLayer,
    'esri/layers/FeatureLayer': { SELECTION_NEW: 3, SELECTION_ADD: 4 },
    'esri/graphic': Graphic,
    'esri/geometry/Extent': Extent,
    'esri/geometry/Point': Point,
    'esri/symbols/SimpleMarkerSymbol': Sym('marker'),
    'esri/symbols/SimpleLineSymbol': Sym('line'),
    'esri/symbols/SimpleFillSymbol': Sym('fill'),
    'esri/Color': Color
  };
}

function makeMap() {
  const handlers = {};
  const layersById = {};
  return {
    spatialReference: { wkid: 3857 },
    width: 1000,
    extent: new Extent(0, 0, 10000, 10000, { wkid: 3857 }),
    itemInfo: {},
    layers: [],
    scale: 50000,
    calls: [],
    addLayer(l) { this.layers.push(l); if (l.id) layersById[l.id] = l; },
    removeLayer(l) { this.layers = this.layers.filter((x) => x !== l); },
    getLayer(id) { return layersById[id] || null; },
    registerLayer(l) { layersById[l.id] = l; },
    on(type, fn) { (handlers[type] = handlers[type] || []).push(fn); return { remove() { handlers[type] = handlers[type].filter((f) => f !== fn); } }; },
    emit(type, evt) { return (handlers[type] || []).map((fn) => fn(evt)); },
    handlerCount(type) { return (handlers[type] || []).length; },
    centerAt(p) { this.calls.push(['centerAt', p]); return Promise.resolve(); },
    getScale() { return this.scale; },
    setScale(s) { this.calls.push(['setScale', s]); this.scale = s; return Promise.resolve(); },
    setExtent(e, fit) { this.calls.push(['setExtent', e, fit]); return Promise.resolve(); }
  };
}

/** A map feature layer with a selection, as esri/layers/FeatureLayer has. */
function makeSelectableLayer(base) {
  const handlers = {};
  const layer = Object.assign({
    id: 'pipes_fl',
    selected: [],
    selectCalls: [],
    on(type, fn) { (handlers[type] = handlers[type] || []).push(fn); return { remove() { handlers[type] = handlers[type].filter((f) => f !== fn); } }; },
    emit(type) { (handlers[type] || []).forEach((fn) => fn({})); },
    getSelectedFeatures() { return this.selected.map((id) => ({ attributes: { OBJECTID: id } })); },
    selectFeatures(q, method) {
      this.selectCalls.push({ ids: q.objectIds.slice(), method });
      this.selected = q.objectIds.slice();
      this.emit('selection-complete');
      return Promise.resolve([]);
    },
    clearSelection() { this.selected = []; this.emit('selection-clear'); },
    handlerCount(type) { return (handlers[type] || []).length; }
  }, base);
  return layer;
}

/* ------------------------------------------------------- fake jQuery + Kendo */

/**
 * Just enough of jQuery and Kendo UI for the widget: $(node).kendoGrid(options),
 * $(node).data('kendoGrid'), kendo.data.DataSource with a custom transport and server
 * operations, grid selection, kendo.ooxml.Workbook and kendo.saveAs. Rows are plain
 * objects, not DOM rows.
 */
function makeKendo() {
  const saved = [];
  const workbooks = [];
  const grids = [];

  function DataSource(opts) {
    this.options = opts;
    this._page = 1;
    this._pageSize = opts.pageSize;
    this._sort = undefined;
    this._filter = undefined;
    this._view = [];
    this._total = 0;
    this.reads = [];
    this.errors = [];
    this.listeners = [];
  }
  DataSource.prototype.pageSize = function () { return this._pageSize; };
  DataSource.prototype.sort = function () { return this._sort; };
  DataSource.prototype.filter = function () { return this._filter; };
  DataSource.prototype.page = function (p) { if (p) { this._page = p; return this.read(); } return this._page; };
  DataSource.prototype.view = function () { return this._view; };
  DataSource.prototype.total = function () { return this._total; };
  DataSource.prototype.query = function (o) {
    if (o.page) this._page = o.page;
    if (o.pageSize) this._pageSize = o.pageSize;
    this._sort = o.sort;
    this._filter = o.filter;
    return this.read();
  };
  DataSource.prototype.read = function () {
    const ds = this;
    const data = { page: this._page, pageSize: this._pageSize, skip: (this._page - 1) * this._pageSize, take: this._pageSize, sort: this._sort, filter: this._filter };
    return new Promise((resolve) => {
      const call = { data };
      ds.reads.push(call);
      ds.options.transport.read({
        data,
        success(res) {
          call.result = res;
          ds._view = res[ds.options.schema.data].map((r) => Object.assign({}, r));
          ds._total = res[ds.options.schema.total];
          ds.listeners.forEach((fn) => fn());
          resolve(res);
        },
        error(e) { call.error = e; ds.errors.push(e); resolve(null); }
      });
    });
  };

  function Grid(node, opts) {
    this.element = node;
    this.options = opts;
    this.columns = opts.columns.map((c) => Object.assign({}, c));
    this.dataSource = opts.dataSource;
    this.selected = [];
    this.destroyed = false;
    this.resized = 0;
    const g = this;
    this.dataSource.listeners.push(() => {
      g.selected = [];
      if (g.options.dataBound) g.options.dataBound.call(g, {});
    });
    grids.push(this);
    this.dataSource.read();   // autoBind
  }
  Grid.prototype.items = function () { return this.dataSource.view().map((item, i) => ({ row: i, item })); };
  Grid.prototype.dataItem = function (row) { return row && row.item; };
  Grid.prototype.select = function (rows) {
    if (rows === undefined) return this.selected.slice();
    Array.prototype.forEach.call(rows, (r) => { if (!this.selected.includes(r)) this.selected.push(r); });
    return undefined;   // the real grid doesn't fire change for a call from code
  };
  Grid.prototype.clearSelection = function () { this.selected = []; };
  Grid.prototype.destroy = function () { this.destroyed = true; };
  Grid.prototype.resize = function () { this.resized++; };
  Grid.prototype.selectedIds = function () { return this.selected.map((r) => r.item.__oid); };
  /** A user click: Kendo has set the page's selection to these IDs, then fires change. */
  Grid.prototype.userSelect = function (ids) {
    this.selected = this.items().filter((r) => ids.includes(r.item.__oid));
    if (this.options.change) this.options.change.call(this, {});
  };

  function wrap(target) {
    const list = Array.isArray(target) ? target : [target];
    const w = {
      length: list.length,
      kendoGrid(opts) { list[0].__kendoGrid = new Grid(list[0], opts); return w; },
      data(name) { return name === 'kendoGrid' ? list[0].__kendoGrid : undefined; }
    };
    list.forEach((x, i) => { w[i] = x; });
    return w;
  }
  const jQuery = function (t) { return wrap(t); };
  jQuery.fn = { kendoGrid() {} };
  jQuery.noConflict = function () { jQuery.noConflictCalls = (jQuery.noConflictCalls || 0) + 1; return jQuery; };

  function Workbook(opts) { this.options = opts; workbooks.push(this); }
  Workbook.prototype.toDataURLAsync = function () { return Promise.resolve('data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,AAA'); };

  const kendo = {
    data: { DataSource },
    ui: { Grid },
    ooxml: { Workbook },
    saveAs(o) { saved.push(o); }
  };
  return { jQuery, kendo, saved, workbooks, grids };
}

module.exports = {
  createLoader, pure, makeDojo, makeBase, renderTemplate, makeLayerInfos, makeEsri, makeMap,
  makeSelectableLayer, makeKendo, Extent, Point
};
