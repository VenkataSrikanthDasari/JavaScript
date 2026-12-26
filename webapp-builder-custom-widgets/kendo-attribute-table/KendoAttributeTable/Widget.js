/*
 * Kendo Attribute Table widget for ArcGIS Web AppBuilder (Developer Edition,
 * 2D, ArcGIS API for JavaScript 3.x).
 *
 * Shows a layer's attribute table in a Kendo UI for jQuery Grid:
 * - pick a layer; rows are read from the service a page at a time (paging, or
 *   virtual scrolling), with sorting, column filters, column menu (show/hide),
 *   resizing and reordering done by the grid and the query done by the service;
 * - search box over chosen fields; "Map extent only" and "Selected only" views;
 * - click rows to highlight them on the map and zoom; selections made on the
 *   map (feature layer selections) show up in the grid, and grid selections can
 *   select on the layer too (setting);
 * - export what the grid shows (all pages, current filter and sort) to CSV or
 *   Excel.
 *
 * Kendo UI is not bundled. kendoLoader loads jQuery, Kendo UI, the Telerik
 * license script and the theme from the URLs in config.json (see README).
 *
 * ES5 only: Web AppBuilder loads these files without a build step.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/lang',
  'dojo/_base/array',
  'dojo/on',
  'dojo/dom-construct',
  'dojo/dom-class',
  'jimu/BaseWidget',
  'jimu/LayerInfos/LayerInfos',
  'esri/tasks/query',
  'esri/tasks/QueryTask',
  'esri/layers/GraphicsLayer',
  'esri/layers/FeatureLayer',
  'esri/graphic',
  'esri/geometry/Extent',
  'esri/geometry/Point',
  'esri/symbols/SimpleMarkerSymbol',
  'esri/symbols/SimpleLineSymbol',
  'esri/symbols/SimpleFillSymbol',
  'esri/Color',
  './lib/configUtils',
  './lib/fieldUtils',
  './lib/sqlUtils',
  './lib/TableService',
  './lib/selectionUtils',
  './lib/geometryUtils',
  './lib/exportUtils',
  './lib/kendoLoader'
], function (declare, lang, array, on, domConstruct, domClass, BaseWidget, LayerInfos,
  Query, QueryTask, GraphicsLayer, FeatureLayer, Graphic, Extent, Point,
  SimpleMarkerSymbol, SimpleLineSymbol, SimpleFillSymbol, Color,
  configUtils, fieldUtils, sqlUtils, TableService, selectionUtils, geometryUtils, exportUtils, kendoLoader) {

  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (all, k) {
      return values && values[k] !== undefined ? values[k] : all;
    });
  }

  function htmlEscape(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function number(n) {
    try { return Number(n).toLocaleString(); } catch (e) { return String(n); }
  }

  return declare([BaseWidget], {
    baseClass: 'jimu-widget-kendo-attribute-table',

    _cfg: null,
    _sources: null,          // [{ key, label, url, layerObject, objectIdField, fieldList, ... }]
    _active: null,
    _grid: null,
    _jq: null,
    _kendo: null,
    _selectedIds: null,
    _lastRequest: null,
    _readSeq: 0,
    _highlightSeq: 0,
    _opened: false,
    _ready: null,
    _syncing: false,
    _pushingSelection: false,
    _additiveClick: false,
    _layerHandles: null,
    _extentHandle: null,
    _searchTimer: null,
    _extentTimer: null,
    _exporting: false,

    postCreate: function () {
      this.inherited(arguments);
      this._cfg = configUtils.normalizeConfig(this.config);
      this._selectedIds = [];
      this._layerHandles = [];
      this._service = TableService.createTableService(this._createAdapters());

      this._highlightLayer = new GraphicsLayer({ id: this.id + '_highlight' });
      this.map.addLayer(this._highlightLayer);

      this.extentToggle.checked = this._cfg.filterToExtent;
      this._setBusy(true);

      this.own(
        on(this.layerSelect, 'change', lang.hitch(this, this._onLayerChange)),
        on(this.searchInput, 'input', lang.hitch(this, this._onSearchInput)),
        on(this.searchInput, 'keydown', lang.hitch(this, function (e) {
          if (e.keyCode === 13) { this._clearTimer('_searchTimer'); this._reload(); }
        })),
        on(this.extentToggle, 'change', lang.hitch(this, this._onExtentToggle)),
        on(this.selectedToggle, 'change', lang.hitch(this, function () { this._reload(); })),
        on(this.zoomButton, 'click', lang.hitch(this, function () { this._showSelection(this._selectedIds, true); })),
        on(this.clearButton, 'click', lang.hitch(this, this._clearSelection)),
        on(this.refreshButton, 'click', lang.hitch(this, function () { this._reload(true); })),
        on(this.csvButton, 'click', lang.hitch(this, this._export, 'csv')),
        on(this.excelButton, 'click', lang.hitch(this, this._export, 'xlsx')),
        // Remember whether Ctrl / Cmd / Shift was held for the grid's next change event.
        on(this.gridWrap, 'mousedown', lang.hitch(this, this._noteModifier)),
        on(this.gridWrap, 'keydown', lang.hitch(this, this._noteModifier))
      );
    },

    onOpen: function () {
      this._opened = true;
      if (this._cfg.filterToExtent || this.extentToggle.checked) { this._watchExtent(true); }
      if (!this._ready) {
        this._ready = this._start();
      } else if (this._grid) {
        this.resize();
        this._reload();
        if (this._selectedIds.length) { this._showSelection(this._selectedIds, false); }
      }
    },

    onClose: function () {
      this._opened = false;
      this._watchExtent(false);
      this._highlightLayer.clear();
    },

    resize: function () {
      if (this._grid && this._grid.resize) { this._grid.resize(); }
    },

    destroy: function () {
      this._clearTimer('_searchTimer');
      this._clearTimer('_extentTimer');
      this._watchExtent(false);
      this._unwatchLayer();
      if (this._grid) { this._grid.destroy(); this._grid = null; }
      if (this._highlightLayer) { this.map.removeLayer(this._highlightLayer); }
      this.inherited(arguments);
    },

    /* ------------------------------------------------------------ queries */

    // The query functions TableService calls, on esri/tasks/QueryTask. Attributes only:
    // geometry is read separately, for highlighted rows.
    _createAdapters: function () {
      function baseQuery(source, q) {
        var query = new Query();
        query.where = q.where || '1=1';
        query.returnGeometry = false;
        if (q.geometry) {
          query.geometry = q.geometry;
          query.spatialRelationship = Query.SPATIAL_REL_INTERSECTS;
        }
        if (q.objectIds) { query.objectIds = q.objectIds; }
        if (source.gdbVersion) { query.gdbVersion = source.gdbVersion; }
        return query;
      }
      function attributesOf(featureSet) {
        return array.map((featureSet && featureSet.features) || [], function (f) { return f.attributes; });
      }
      return {
        count: function (source, q) {
          return Promise.resolve(new QueryTask(source.url).executeForCount(baseQuery(source, q)));
        },
        queryPage: function (source, q) {
          var query = baseQuery(source, q);
          query.outFields = q.outFields;
          query.orderByFields = q.orderBy;
          query.start = q.start;
          query.num = q.num;
          return Promise.resolve(new QueryTask(source.url).execute(query)).then(attributesOf);
        },
        queryIds: function (source, q) {
          return Promise.resolve(new QueryTask(source.url).executeForIds(baseQuery(source, q))).then(function (ids) {
            return ids || [];
          });
        },
        queryByIds: function (source, ids, outFields) {
          var query = new Query();
          query.where = '1=1';
          query.objectIds = ids;
          query.outFields = outFields;
          query.returnGeometry = false;
          if (source.gdbVersion) { query.gdbVersion = source.gdbVersion; }
          return Promise.resolve(new QueryTask(source.url).execute(query)).then(attributesOf);
        }
      };
    },

    /* ------------------------------------------------------------- start up */

    _start: function () {
      var self = this;
      this._setStatus(this.nls.loadingKendo);
      return kendoLoader.ensure(this._cfg.kendo).then(function (k) {
        self._jq = k.jQuery;
        self._kendo = k.kendo;
        self._setStatus(self.nls.loadingLayers);
        return self._buildSources();
      }, function (err) {
        console.error('Kendo Attribute Table: Kendo UI did not load', err);
        var msg = err && err.code === 'kendoMissing' ? self.nls.kendoMissing :
          (err && err.url ? fmt(self.nls.kendoLoadFailed, { url: err.url }) : self.nls.kendoNotConfigured);
        self._setStatus(msg, true);
        self._ready = null;   // try again on the next open
        throw err;
      }).then(function () {
        self._fillLayerSelect();
        if (!self._sources.length) {
          self._setStatus(self.nls.noLayers, true);
          return;
        }
        self._setBusy(false);
        self._activate(self._sources[0]);
      }).then(null, function (err) {
        if (err && (err.code || err.url)) { return; }   // already reported
        console.error('Kendo Attribute Table: could not start', err);
        self._setStatus(self.nls.noLayers, true);
      });
    },

    /* -------------------------------------------------------------- layers */

    // Map layers through jimu LayerInfos, so feature layers, map service sublayers and
    // (where the jimu version has them) web map tables are all found. Configured layers
    // come first, in their order; with none configured, every layer with fields is offered.
    _buildSources: function () {
      var self = this;
      return Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfos) {
        var picks = [];
        if (self._cfg.layers.length) {
          array.forEach(self._cfg.layers, function (cfg) {
            var info = layerInfos.getLayerInfoById(cfg.layerId) ||
              (layerInfos.getTableInfoById ? layerInfos.getTableInfoById(cfg.layerId) : null);
            if (info) { picks.push({ info: info, cfg: cfg }); } else {
              console.warn('Kendo Attribute Table: layer "' + cfg.layerId + '" is not in this map');
            }
          });
        } else if (self._cfg.autoDetectLayers) {
          layerInfos.traversal(function (info) {
            var subs = info.getSubLayers ? info.getSubLayers() : [];
            if (!subs || !subs.length) { picks.push({ info: info, cfg: null }); }
          });
          var tables = layerInfos.getTableInfoArray ? layerInfos.getTableInfoArray() : [];
          array.forEach(tables || [], function (t) { picks.push({ info: t, cfg: null, isTable: true }); });
        }
        return Promise.all(array.map(picks, function (p) {
          return Promise.resolve(p.info.getLayerObject()).then(function (layerObject) {
            return self._toSource(p.info, layerObject, p.cfg);
          }, function () { return null; });
        }));
      }).then(function (sources) {
        self._sources = array.filter(sources, function (s) { return !!s; });
      });
    },

    _toSource: function (info, layerObject, cfg) {
      if (!layerObject || !layerObject.fields || !layerObject.objectIdField || !layerObject.url) { return null; }
      var c = cfg || configUtils.normalizeLayerConfig({ layerId: info.id });
      var fieldList = fieldUtils.buildFieldList(layerObject.fields, c, layerObject.objectIdField);
      var aqc = layerObject.advancedQueryCapabilities || {};
      return {
        key: info.id,
        label: c.label || info.title || layerObject.name || info.id,
        url: layerObject.url,
        info: info,
        layerObject: layerObject,
        cfg: c,
        objectIdField: layerObject.objectIdField,
        hasGeometry: !!layerObject.geometryType,
        supportsPagination: !!aqc.supportsPagination,
        maxRecordCount: layerObject.maxRecordCount || 1000,
        clientSortLimit: this._cfg.clientSortLimit,
        gdbVersion: layerObject.gdbVersion || '',
        fieldList: fieldList,
        fieldsByKey: fieldUtils.byKey(fieldList),
        searchFields: fieldUtils.searchFieldsOf(fieldList),
        outFields: fieldUtils.outFieldsOf(fieldList),
        baseWhere: ''
      };
    },

    // The layer's own filter (definition expression) plus the where clause from the
    // settings. Read on every query, so a filter set by another widget is followed.
    _baseWhere: function (source) {
      var lo = source.layerObject;
      var def = '';
      if (source.info && typeof source.info.getFilter === 'function') {
        def = source.info.getFilter() || '';
      } else if (lo && typeof lo.getDefinitionExpression === 'function') {
        def = lo.getDefinitionExpression() || '';
      }
      return sqlUtils.combineWhere([def, source.cfg.where]);
    },

    _fillLayerSelect: function () {
      domConstruct.empty(this.layerSelect);
      array.forEach(this._sources, function (s) {
        var opt = domConstruct.create('option', { value: s.key }, this.layerSelect);
        opt.appendChild(document.createTextNode(s.label));
      }, this);
      this.layerSelect.disabled = this._sources.length < 2;
    },

    _sourceByKey: function (key) {
      for (var i = 0; i < this._sources.length; i++) {
        if (this._sources[i].key === key) { return this._sources[i]; }
      }
      return null;
    },

    _onLayerChange: function () {
      var s = this._sourceByKey(this.layerSelect.value);
      if (s && s !== this._active) { this._activate(s); }
    },

    _activate: function (source) {
      this._active = source;
      this.layerSelect.value = source.key;
      this._selectedIds = [];
      this._highlightLayer.clear();
      this.selectedToggle.checked = false;
      this._unwatchLayer();
      this._watchLayer(source);
      this._buildGrid(source);
      domClass.toggle(this.zoomButton, 'kat-hidden', !source.hasGeometry);
      this.extentToggle.disabled = !source.hasGeometry;
      // A layer that already has a selection on the map starts with it.
      if (this._cfg.syncMapSelection) { this._takeMapSelection(); }
    },

    /* ---------------------------------------------------------------- grid */

    _buildGrid: function (source) {
      var self = this;
      var $ = this._jq;
      var kendo = this._kendo;
      var cfg = this._cfg;

      if (this._grid) {
        this._grid.destroy();
        this._grid = null;
      }
      domConstruct.empty(this.gridWrap);
      this.gridNode = domConstruct.create('div', { 'class': 'kat-grid' }, this.gridWrap);
      this._readSeq++;

      var columns = fieldUtils.buildColumns(source.fieldList, cfg);
      array.forEach(columns, function (col) { col.title = htmlEscape(col.title); });

      var dataSource = new kendo.data.DataSource({
        transport: { read: function (options) { self._readPage(source, dataSource, options); } },
        schema: { data: 'data', total: 'total', model: fieldUtils.schemaModel(source.fieldList) },
        pageSize: cfg.pageSize,
        serverPaging: true,
        serverSorting: true,
        serverFiltering: true
      });

      var virtual = cfg.scrollMode === 'virtual';
      $(this.gridNode).kendoGrid({
        dataSource: dataSource,
        columns: columns,
        height: '100%',
        sortable: { mode: 'multiple', allowUnsort: true, showIndexes: true },
        filterable: { extra: true },
        columnMenu: { columns: true, filterable: true, sortable: true },
        resizable: true,
        reorderable: true,
        navigatable: true,
        selectable: 'multiple, row',
        scrollable: virtual ? { virtual: true } : true,
        pageable: virtual ? false : { pageSizes: cfg.pageSizes, refresh: true, buttonCount: 5 },
        messages: { noRecords: this.nls.noRows },
        noRecords: true,
        change: function () { self._onGridChange(); },
        dataBound: function () { self._onDataBound(); }
      });
      this._grid = $(this.gridNode).data('kendoGrid');
      this._dataSource = dataSource;
    },

    // transport.read for the grid's data source.
    _readPage: function (source, dataSource, options) {
      var self = this;
      var seq = ++this._readSeq;
      var data = options.data || {};
      source.baseWhere = this._baseWhere(source);
      this._lastRequest = { sort: data.sort, filter: data.filter };
      this._setStatus(this.nls.loadingRows);
      this._service.read(source, data, this._context()).then(function (res) {
        if (seq !== self._readSeq || dataSource !== self._dataSource) { return; }   // a newer read is on its way
        options.success({ data: res.data, total: res.total });
        self._lastTotal = res.total;
        self._lastNotes = res;
        self._updateStatus();
      }, function (err) {
        if (seq !== self._readSeq || dataSource !== self._dataSource) { return; }
        console.error('Kendo Attribute Table: query failed', err);
        self._setStatus(fmt(self.nls.queryFailed, { layer: source.label }), true);
        options.error(err);
      });
    },

    _context: function () {
      var c = { searchText: this.searchInput.value };
      if (this.extentToggle.checked && this._active && this._active.hasGeometry) { c.geometry = this.map.extent; }
      if (this.selectedToggle.checked) { c.objectIds = this._selectedIds.slice(); }
      return c;
    },

    // Back to page 1 with the current sort and filters (search, extent or view changed).
    _reload: function (keepPage) {
      if (!this._dataSource) { return; }
      var ds = this._dataSource;
      if (keepPage === true) { ds.read(); return; }
      ds.query({ page: 1, pageSize: ds.pageSize(), sort: ds.sort(), filter: ds.filter(), take: ds.pageSize(), skip: 0 });
    },

    _updateStatus: function () {
      var parts = [fmt(this.nls.rowCount, { count: number(this._lastTotal || 0) })];
      if (this._selectedIds.length) { parts.push(fmt(this.nls.selectedCount, { count: number(this._selectedIds.length) })); }
      var n = this._lastNotes || {};
      if (n.skippedFilters) { parts.push(this.nls.filterSkipped); }
      if (n.sortIgnored) { parts.push(fmt(this.nls.sortIgnored, { limit: number(this._cfg.clientSortLimit) })); }
      this._setStatus(parts.join(' '), !!(n.skippedFilters || n.sortIgnored));
    },

    _onSearchInput: function () {
      this._clearTimer('_searchTimer');
      this._searchTimer = setTimeout(lang.hitch(this, function () {
        this._searchTimer = null;
        this._reload();
      }), this._cfg.searchDelayMs);
    },

    _onExtentToggle: function () {
      this._watchExtent(this.extentToggle.checked && this._opened);
      this._reload();
    },

    _watchExtent: function (onOff) {
      if (onOff && !this._extentHandle && this.extentToggle.checked) {
        this._extentHandle = on(this.map, 'extent-change', lang.hitch(this, function () {
          this._clearTimer('_extentTimer');
          this._extentTimer = setTimeout(lang.hitch(this, function () {
            this._extentTimer = null;
            this._reload();
          }), this._cfg.extentDelayMs);
        }));
      } else if (!onOff && this._extentHandle) {
        this._extentHandle.remove();
        this._extentHandle = null;
        this._clearTimer('_extentTimer');
      }
    },

    _clearTimer: function (name) {
      if (this[name]) { clearTimeout(this[name]); this[name] = null; }
    },

    /* ----------------------------------------------------------- selection */

    _noteModifier: function (e) {
      this._additiveClick = !!(e && (e.ctrlKey || e.metaKey || e.shiftKey));
    },

    _pageIds: function () {
      var view = this._dataSource ? this._dataSource.view() : [];
      var ids = [];
      for (var i = 0; i < view.length; i++) { ids.push(view[i].__oid); }
      return ids;
    },

    _onGridChange: function () {
      if (this._syncing || !this._grid) { return; }
      var grid = this._grid;
      var rows = grid.select();
      var selectedOnPage = [];
      for (var i = 0; i < rows.length; i++) {
        var item = grid.dataItem(rows[i]);
        if (item) { selectedOnPage.push(item.__oid); }
      }
      this._selectedIds = selectionUtils.mergeSelection(this._selectedIds, this._pageIds(), selectedOnPage, this._additiveClick);
      this._additiveClick = false;
      this._updateStatus();
      this._showSelection(this._selectedIds, this._cfg.zoomOnRowClick);
      if (this._cfg.selectOnLayer) { this._pushSelectionToLayer(this._selectedIds); }
    },

    // After each page loads, select the rows on it that are in the selection.
    _onDataBound: function () {
      if (!this._grid) { return; }
      var grid = this._grid;
      var want = selectionUtils.onPage(this._selectedIds, this._pageIds());
      if (!want.length) { return; }
      var set = {};
      array.forEach(want, function (id) { set[id] = true; });
      var rows = [];
      var items = grid.items();
      for (var i = 0; i < items.length; i++) {
        var item = grid.dataItem(items[i]);
        if (item && set[item.__oid]) { rows.push(items[i]); }
      }
      if (!rows.length) { return; }
      this._syncing = true;
      try { grid.select(this._jq(rows)); } finally { this._syncing = false; }
    },

    _clearSelection: function () {
      this._selectedIds = [];
      this._highlightLayer.clear();
      if (this._grid) {
        this._syncing = true;
        try { this._grid.clearSelection(); } finally { this._syncing = false; }
      }
      if (this._cfg.selectOnLayer && this._selectableLayer()) {
        this._pushingSelection = true;
        this._selectableLayer().clearSelection();
        this._pushingSelection = false;
      }
      if (this.selectedToggle.checked) { this._reload(); } else { this._updateStatus(); }
    },

    // The map layer whose selection the widget follows: a feature layer in the map.
    _selectableLayer: function () {
      var lo = this._active && this._active.layerObject;
      if (!lo || typeof lo.selectFeatures !== 'function' || typeof lo.getSelectedFeatures !== 'function') { return null; }
      if (this.map.getLayer && lo.id && !this.map.getLayer(lo.id)) { return null; }
      return lo;
    },

    _watchLayer: function () {
      var lo = this._selectableLayer();
      if (!lo || !this._cfg.syncMapSelection || typeof lo.on !== 'function') { return; }
      this._layerHandles.push(
        lo.on('selection-complete', lang.hitch(this, this._takeMapSelection)),
        lo.on('selection-clear', lang.hitch(this, this._takeMapSelection))
      );
    },

    _unwatchLayer: function () {
      array.forEach(this._layerHandles, function (h) { h.remove(); });
      this._layerHandles = [];
    },

    // The layer's selection changed on the map (Select widget, another widget, or us).
    _takeMapSelection: function () {
      if (this._pushingSelection) { return; }
      var lo = this._selectableLayer();
      if (!lo) { return; }
      var oidField = this._active.objectIdField;
      var ids = selectionUtils.toIdList(array.map(lo.getSelectedFeatures() || [], function (g) {
        return g.attributes ? g.attributes[oidField] : null;
      }));
      if (selectionUtils.sameIds(ids, this._selectedIds)) { return; }
      this._selectedIds = ids;
      if (this._grid) {
        this._syncing = true;
        try { this._grid.clearSelection(); } finally { this._syncing = false; }
        this._onDataBound();
      }
      this._showSelection(ids, false);
      if (this.selectedToggle.checked) { this._reload(); } else { this._updateStatus(); }
    },

    _pushSelectionToLayer: function (ids) {
      var lo = this._selectableLayer();
      if (!lo) { return; }
      var self = this;
      this._pushingSelection = true;
      var done = function () { self._pushingSelection = false; };
      if (!ids.length) { lo.clearSelection(); done(); return; }
      var q = new Query();
      q.objectIds = ids.slice(0, this._cfg.maxHighlight);
      Promise.resolve(lo.selectFeatures(q, FeatureLayer.SELECTION_NEW)).then(done, function (err) {
        console.warn('Kendo Attribute Table: could not select on the layer', err);
        done();
      });
    },

    _symbolFor: function (kind) {
      var c = this._cfg.highlightColor;
      var line = new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, new Color(c), kind === 'polyline' ? 4 : 2);
      if (kind === 'point') {
        var fillP = new Color(c); fillP.a = 0.35;
        return new SimpleMarkerSymbol(SimpleMarkerSymbol.STYLE_CIRCLE, 14, line, fillP);
      }
      if (kind === 'polygon') {
        var fill = new Color(c); fill.a = 0.2;
        return new SimpleFillSymbol(SimpleFillSymbol.STYLE_SOLID, line, fill);
      }
      return line;
    },

    // Draws the selected features (up to maxHighlight) and, if zoom, zooms to them.
    _showSelection: function (ids, zoom) {
      var source = this._active;
      var self = this;
      var seq = ++this._highlightSeq;
      this._highlightLayer.clear();
      if (!source || !source.hasGeometry || !ids || !ids.length) { return Promise.resolve(); }
      var q = new Query();
      q.objectIds = ids.slice(0, this._cfg.maxHighlight);
      q.outFields = [source.objectIdField];
      q.returnGeometry = true;
      q.outSpatialReference = this.map.spatialReference;
      var offset = geometryUtils.pixelOffset(this.map.extent, this.map.width);
      if (offset > 0 && !zoom) { q.maxAllowableOffset = offset; }
      if (source.gdbVersion) { q.gdbVersion = source.gdbVersion; }
      return Promise.resolve(new QueryTask(source.url).execute(q)).then(function (fs) {
        if (seq !== self._highlightSeq) { return; }
        var geoms = [];
        array.forEach((fs && fs.features) || [], function (f) {
          if (!f.geometry) { return; }
          geoms.push(f.geometry);
          self._highlightLayer.add(new Graphic(f.geometry, self._symbolFor(geometryUtils.shapeKind(f.geometry))));
        });
        if (zoom) { self._zoomTo(geoms); }
      }, function (err) {
        console.warn('Kendo Attribute Table: could not read geometry', err);
      });
    },

    _zoomTo: function (geoms) {
      var plan = geometryUtils.zoomPlan(geoms, { zoomScale: this._cfg.zoomScale, expandFactor: 1.5 });
      if (!plan) { return; }
      var map = this.map;
      var sr = map.spatialReference;
      if (plan.kind === 'point') {
        var pt = new Point(plan.x, plan.y, sr);
        if (plan.scale && map.getScale() > plan.scale) {
          Promise.resolve(map.setScale(plan.scale)).then(function () { return map.centerAt(pt); });
        } else {
          map.centerAt(pt);
        }
      } else {
        map.setExtent(new Extent(plan.xmin, plan.ymin, plan.xmax, plan.ymax, sr), true);
      }
    },

    /* -------------------------------------------------------------- export */

    // The grid's visible columns, in the order the user has them.
    _exportFields: function () {
      var source = this._active;
      var out = [];
      array.forEach(this._grid.columns, function (col) {
        var f = source.fieldsByKey[col.field];
        if (f && !col.hidden) { out.push(f); }
      });
      return out;
    },

    _export: function (kind) {
      if (this._exporting || !this._grid || !this._active) { return; }
      var self = this;
      var source = this._active;
      var fields = this._exportFields();
      if (!fields.length) { this._setStatus(this.nls.exportNoColumns, true); return; }
      this._exporting = true;
      this._setExportButtons(false);
      source.baseWhere = this._baseWhere(source);
      var ready = kind === 'xlsx' ? this._ensureJsZip() : Promise.resolve();
      ready.then(function () {
        self._setStatus(self.nls.exportReading);
        return self._service.readAll(source, self._lastRequest || {}, self._context(), self._cfg.maxExportRecords, function (n, total) {
          self._setStatus(fmt(self.nls.exportProgress, { loaded: number(n), total: number(total) }));
        });
      }).then(function (res) {
        var name = exportUtils.exportFileName(source.label, kind === 'xlsx' ? 'xlsx' : 'csv');
        var saved = kind === 'xlsx' ? self._saveExcel(res.rows, fields, source, name) : self._saveCsv(res.rows, fields, name);
        return Promise.resolve(saved).then(function () {
          var msg = res.truncated ?
            fmt(self.nls.exportTruncated, { count: number(res.rows.length), total: number(res.total) }) :
            fmt(self.nls.exportDone, { count: number(res.rows.length) });
          self._setStatus(msg, res.truncated);
        });
      }).then(null, function (err) {
        console.error('Kendo Attribute Table: export failed', err);
        self._setStatus(err && err.code === 'noJsZip' ? self.nls.exportNoJsZip : self.nls.exportFailed, true);
      }).then(function () {
        self._exporting = false;
        self._setExportButtons(true);
      });
    },

    _ensureJsZip: function () {
      if (window.JSZip) { return Promise.resolve(); }
      var url = this._cfg.kendo.jszipUrl;
      var noZip = function () { var e = new Error('JSZip missing'); e.code = 'noJsZip'; throw e; };
      if (!url) { return Promise.resolve().then(noZip); }
      return kendoLoader.loadExtra(url, this._cfg.kendo).then(function () {
        if (!window.JSZip) { noZip(); }
      }, noZip);
    },

    _saveCsv: function (rows, fields, name) {
      var csv = exportUtils.toCsv(rows, fields, this._cfg);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      this._saveBlob(blob, name);
    },

    _saveExcel: function (rows, fields, source, name) {
      var kendo = this._kendo;
      var opts = exportUtils.toWorkbookOptions(rows, fields, { showDomainNames: this._cfg.showDomainNames, sheetTitle: source.label });
      var workbook = new kendo.ooxml.Workbook(opts);
      var toUri = workbook.toDataURLAsync ? workbook.toDataURLAsync() : Promise.resolve(workbook.toDataURL());
      return Promise.resolve(toUri).then(function (dataURI) {
        kendo.saveAs({ dataURI: dataURI, fileName: name });
      });
    },

    _saveBlob: function (blob, name) {
      if (window.navigator && window.navigator.msSaveOrOpenBlob) {
        window.navigator.msSaveOrOpenBlob(blob, name);
        return;
      }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(url);
        if (a.parentNode) { a.parentNode.removeChild(a); }
      }, 1000);
    },

    _setExportButtons: function (enabled) {
      this.csvButton.disabled = !enabled;
      this.excelButton.disabled = !enabled;
    },

    /* ------------------------------------------------------------------ ui */

    _setBusy: function (busy) {
      array.forEach([this.layerSelect, this.searchInput, this.extentToggle, this.selectedToggle,
        this.zoomButton, this.clearButton, this.refreshButton, this.csvButton, this.excelButton], function (n) {
        n.disabled = busy;
      });
      if (!busy) { this.layerSelect.disabled = !this._sources || this._sources.length < 2; }
    },

    _setStatus: function (text, isWarning) {
      this.statusNode.textContent = text || '';
      domClass.toggle(this.statusNode, 'kat-warning', !!isWarning);
    }
  });
});
