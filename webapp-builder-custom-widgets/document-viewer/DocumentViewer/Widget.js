/*
 * Document Viewer widget for ArcGIS Web AppBuilder (Developer Edition, 2D,
 * ArcGIS API for JavaScript 3.x).
 *
 * - Pick a layer: every document of its features is listed, grouped by feature.
 * - Click a list item: the map zooms to that feature and highlights it.
 * - Click a feature on the map (while the widget is open): the list shows that
 *   feature's documents. "Show all" goes back to the whole layer.
 *
 * Documents come from link fields (URLs stored in attributes) and from feature
 * attachments. Written in ES5 for the Web AppBuilder Dojo build.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/lang',
  'dojo/_base/array',
  'dojo/on',
  'dojo/keys',
  'dojo/dom-construct',
  'dojo/dom-class',
  'jimu/BaseWidget',
  'jimu/LayerInfos/LayerInfos',
  'esri/tasks/query',
  'esri/tasks/QueryTask',
  'esri/request',
  'esri/kernel',
  'esri/layers/GraphicsLayer',
  'esri/graphic',
  'esri/geometry/Extent',
  'esri/symbols/SimpleMarkerSymbol',
  'esri/symbols/SimpleLineSymbol',
  'esri/symbols/SimpleFillSymbol',
  'esri/Color',
  './lib/docUtils',
  './lib/DocumentService'
], function (declare, lang, array, on, keys, domConstruct, domClass, BaseWidget, LayerInfos,
  Query, QueryTask, esriRequest, esriKernel, GraphicsLayer, Graphic, Extent,
  SimpleMarkerSymbol, SimpleLineSymbol, SimpleFillSymbol, Color, utils, DocumentService) {

  var RENDER_PAGE = 200;          // feature groups drawn at a time
  var CLICK_MAX_FEATURES = 50;    // features read for one map click

  return declare([BaseWidget], {
    baseClass: 'jimu-widget-document-viewer',

    _sources: null,          // [{ key, label, url, layerObject, objectIdField, ..., cfg }]
    _activeKey: '',
    _layerResults: null,     // key -> load result for the whole layer
    _shownGroups: null,      // groups the list is drawing now (after the filter)
    _mode: 'layer',          // 'layer' or 'click'
    _clickGroups: null,
    _renderCount: 0,
    _requestId: 0,
    _mapClickHandle: null,
    _highlightLayer: null,
    _selectedKey: '',
    _opened: false,

    postCreate: function () {
      this.inherited(arguments);
      this._layerResults = {};
      this._shownGroups = [];
      this._service = DocumentService.createDocumentService(this._createAdapters(), this.config);
      this._cfg = this._service.config;

      this._highlightLayer = new GraphicsLayer({ id: this.id + '_highlight' });
      this.map.addLayer(this._highlightLayer);

      this.own(
        on(this.layerSelect, 'change', lang.hitch(this, this._onLayerChange)),
        on(this.filterInput, 'input', lang.hitch(this, this._onFilter)),
        on(this.showAllNode, 'click', lang.hitch(this, this._showAll)),
        on(this.refreshNode, 'click', lang.hitch(this, this._refresh)),
        on(this.moreNode, 'click', lang.hitch(this, this._renderMore))
      );
    },

    startup: function () {
      this.inherited(arguments);
      this._setStatus(this.nls.loadingLayers);
      var self = this;
      this._ready = this._buildSources().then(function () {
        self._fillLayerSelect();
        if (!self._sources.length) {
          self._setStatus(self.nls.noLayers, true);
          return;
        }
        self._activeKey = self._sources[0].key;
        self.layerSelect.value = self._activeKey;
        if (self._opened) { self._loadActiveLayer(); }
      }, function (err) {
        console.error('Document Viewer: could not read the map layers', err);
        self._sources = [];
        self._setStatus(self.nls.noLayers, true);
      });
    },

    onOpen: function () {
      this._opened = true;
      if (!this._mapClickHandle) {
        this._mapClickHandle = on(this.map, 'click', lang.hitch(this, this._onMapClick));
      }
      if (this._cfg.disablePopupWhileOpen && this.map.setInfoWindowOnClick) {
        this.map.setInfoWindowOnClick(false);
      }
      if (this._sources && this._activeKey && !this._layerResults[this._activeKey]) {
        this._loadActiveLayer();
      }
    },

    onClose: function () {
      this._opened = false;
      if (this._mapClickHandle) {
        this._mapClickHandle.remove();
        this._mapClickHandle = null;
      }
      if (this._cfg.disablePopupWhileOpen && this.map.setInfoWindowOnClick) {
        this.map.setInfoWindowOnClick(true);
      }
      this._highlightLayer.clear();
      this._selectedKey = '';
    },

    destroy: function () {
      if (this._mapClickHandle) { this._mapClickHandle.remove(); }
      if (this._highlightLayer) { this.map.removeLayer(this._highlightLayer); }
      this.inherited(arguments);
    },

    /* ------------------------------------------------------------------ layers */

    // Reads the web map's layers through jimu LayerInfos, so feature layers and
    // map service sublayers are both found. With layers configured, only those are
    // offered, in that order. With none configured (and autoDetectLayers on), every
    // feature layer that has attachments or a link-looking text field is offered.
    _buildSources: function () {
      var self = this;
      return Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfosObj) {
        var picks = [];
        if (self._cfg.layers.length) {
          array.forEach(self._cfg.layers, function (cfg) {
            var info = layerInfosObj.getLayerInfoById(cfg.layerId);
            if (info) {
              picks.push({ info: info, cfg: cfg });
            } else {
              console.warn('Document Viewer: layer "' + cfg.layerId + '" is not in this map');
            }
          });
        } else if (self._cfg.autoDetectLayers) {
          layerInfosObj.traversal(function (info) {
            var subs = info.getSubLayers ? info.getSubLayers() : [];
            if (!subs || !subs.length) { picks.push({ info: info, cfg: null }); }
          });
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
      if (!layerObject || !layerObject.fields || !layerObject.objectIdField) { return null; }
      var fields = layerObject.fields;
      if (!cfg) {
        var docFields = utils.guessDocumentFields(fields);
        if (!docFields.length && !layerObject.hasAttachments) { return null; }
        cfg = utils.normalizeLayerConfig({
          layerId: info.id,
          titleField: utils.guessTitleField(fields, layerObject.displayField),
          documentFields: docFields,
          useAttachments: true
        });
      } else if (!cfg.titleField) {
        cfg = lang.mixin({}, cfg, { titleField: utils.guessTitleField(fields, layerObject.displayField) });
      }
      var aqc = layerObject.advancedQueryCapabilities || {};
      return {
        key: info.id,
        label: cfg.label || info.title || layerObject.name || info.id,
        url: layerObject.url || '',
        layerObject: layerObject,
        objectIdField: layerObject.objectIdField,
        hasAttachments: !!layerObject.hasAttachments,
        supportsQueryAttachments: !!(layerObject.supportsQueryAttachments || aqc.supportsQueryAttachments),
        maxRecordCount: layerObject.maxRecordCount || 0,
        cfg: cfg
      };
    },

    _fillLayerSelect: function () {
      domConstruct.empty(this.layerSelect);
      array.forEach(this._sources, function (s) {
        var opt = domConstruct.create('option', { value: s.key }, this.layerSelect);
        opt.appendChild(document.createTextNode(s.label));
      }, this);
      this.layerSelect.disabled = this._sources.length < 2;
    },

    _source: function (key) {
      for (var i = 0; i < this._sources.length; i++) {
        if (this._sources[i].key === key) { return this._sources[i]; }
      }
      return null;
    },

    /* ----------------------------------------------------------------- queries */

    _createAdapters: function () {
      var self = this;
      return {
        queryIds: function (source, where, geometry) {
          if (!source.url) {
            return self._clientIds(source, geometry);
          }
          var q = new Query();
          q.where = utils.combineWhere(where, self._definitionExpression(source.layerObject));
          if (geometry) {
            q.geometry = geometry;
            q.spatialRelationship = Query.SPATIAL_REL_INTERSECTS;
          }
          if (source.layerObject.gdbVersion) { q.gdbVersion = source.layerObject.gdbVersion; }
          return Promise.resolve(new QueryTask(source.url).executeForIds(q)).then(function (ids) {
            return ids || [];
          });
        },
        queryFeatures: function (source, objectIds, outFields) {
          if (!source.url) {
            return self._clientFeatures(source, objectIds);
          }
          var q = new Query();
          q.objectIds = objectIds;
          q.outFields = outFields;
          q.returnGeometry = true;
          q.outSpatialReference = self.map.spatialReference;
          if (source.layerObject.gdbVersion) { q.gdbVersion = source.layerObject.gdbVersion; }
          return Promise.resolve(new QueryTask(source.url).execute(q)).then(function (fs) {
            return (fs && fs.features) || [];
          });
        },
        requestJson: function (url, params) {
          return Promise.resolve(esriRequest({
            url: url,
            content: params,
            handleAs: 'json',
            callbackParamName: 'callback'
          }));
        },
        getToken: function (url) {
          var idManager = esriKernel.id;
          var cred = idManager && idManager.findCredential ? idManager.findCredential(url) : null;
          return cred && cred.token ? cred.token : null;
        }
      };
    },

    _definitionExpression: function (layerObject) {
      if (layerObject && layerObject.getDefinitionExpression) {
        return layerObject.getDefinitionExpression() || '';
      }
      return (layerObject && layerObject.definitionExpression) || '';
    },

    // Layers with no service behind them (feature collections, CSV): use the graphics in the browser.
    _clientIds: function (source, geometry) {
      var oidField = source.objectIdField;
      var ids = [];
      array.forEach(source.layerObject.graphics || [], function (g) {
        if (!g.attributes || !g.geometry) { return; }
        if (geometry && !this._intersects(g.geometry, geometry)) { return; }
        ids.push(g.attributes[oidField]);
      }, this);
      return Promise.resolve(ids);
    },

    _clientFeatures: function (source, objectIds) {
      var oidField = source.objectIdField;
      var wanted = {};
      array.forEach(objectIds, function (id) { wanted[id] = true; });
      return Promise.resolve(array.filter(source.layerObject.graphics || [], function (g) {
        return g.attributes && wanted[g.attributes[oidField]];
      }));
    },

    _intersects: function (geom, extent) {
      if (geom.type === 'point') { return extent.contains(geom); }
      var ext = geom.getExtent && geom.getExtent();
      return !!(ext && ext.intersects(extent));
    },

    /* -------------------------------------------------------------- list flow */

    _onLayerChange: function () {
      this._activeKey = this.layerSelect.value;
      this._mode = 'layer';
      this._clickGroups = null;
      this._highlightLayer.clear();
      this._selectedKey = '';
      if (this._layerResults[this._activeKey]) {
        this._requestId++;   // drop any load still running for the previous layer
        this._setBusy(false);
        this._renderLayerResult();
      } else {
        this._loadActiveLayer();
      }
    },

    _refresh: function () {
      delete this._layerResults[this._activeKey];
      this._mode = 'layer';
      this._clickGroups = null;
      this._loadActiveLayer();
    },

    _loadActiveLayer: function () {
      var source = this._source(this._activeKey);
      if (!source) { return null; }
      var requestId = ++this._requestId;
      var self = this;
      this._setBusy(true);
      domClass.add(this.showAllNode, 'dv-hidden');
      this._setStatus(utils.format(this.nls.loadingDocuments, { layer: source.label }));
      this._clearList();
      return this._service.loadLayer(source, source.cfg, {
        isCancelled: function () { return requestId !== self._requestId; }
      }).then(function (result) {
        if (requestId !== self._requestId) { return; }
        self._layerResults[source.key] = result;
        self._setBusy(false);
        if (self._mode === 'layer' && self._activeKey === source.key) { self._renderLayerResult(); }
      }, function (err) {
        if (err && err.name === 'CancelError') { return; }
        if (requestId !== self._requestId) { return; }
        console.error('Document Viewer: query failed', err);
        self._setBusy(false);
        self._setStatus(utils.format(self.nls.queryFailed, { layer: source.label }), true);
      });
    },

    _renderLayerResult: function () {
      var result = this._layerResults[this._activeKey];
      if (!result) { return; }
      domClass.add(this.showAllNode, 'dv-hidden');
      this._render(result.groups);
      var count = utils.countItems(result.groups);
      var msg = count
        ? utils.format(this.nls.documentCount, { docs: count, features: result.groups.length })
        : this.nls.noDocumentsInLayer;
      if (result.truncated) {
        msg += ' ' + utils.format(this.nls.truncated, { loaded: result.loaded, matching: result.matching });
      }
      if (result.attachmentWarning) {
        msg += ' ' + this.nls[result.attachmentWarning];
      }
      this._setStatus(msg, !count || result.truncated);
    },

    _onMapClick: function (evt) {
      if (!this._sources || !this._sources.length || !evt || !evt.mapPoint) { return null; }
      var res = this.map.extent.getWidth() / this.map.width;
      var e = utils.clickExtent(evt.mapPoint.x, evt.mapPoint.y, res, this._cfg.clickTolerance);
      var geometry = new Extent(e.xmin, e.ymin, e.xmax, e.ymax, this.map.spatialReference);
      var sources = this._cfg.clickAllLayers ? this._sources : [this._source(this._activeKey)];
      sources = array.filter(sources, function (s) { return !!s; });

      var requestId = ++this._requestId;
      var self = this;
      this._mode = 'click';
      this._setBusy(true);
      this._setStatus(this.nls.searchingAtClick);
      return Promise.all(array.map(sources, function (s) {
        return self._service.loadLayer(s, s.cfg, {
          geometry: geometry,
          maxFeatures: CLICK_MAX_FEATURES,
          isCancelled: function () { return requestId !== self._requestId; }
        }).then(null, function (err) {
          if (err && err.name === 'CancelError') { throw err; }
          console.error('Document Viewer: click query failed on ' + s.label, err);
          return { groups: [], failed: true };
        });
      })).then(function (results) {
        if (requestId !== self._requestId) { return; }
        var groups = [];
        var failed = false;
        array.forEach(results, function (r) { groups = groups.concat(r.groups); failed = failed || !!r.failed; });
        self._clickGroups = groups;
        self._setBusy(false);
        domClass.remove(self.showAllNode, 'dv-hidden');
        self._render(groups);
        var count = utils.countItems(groups);
        var msg = count
          ? utils.format(self.nls.clickDocumentCount, { docs: count, features: groups.length })
          : (failed ? self.nls.clickFailed : self.nls.noDocumentsAtClick);
        self._setStatus(msg, !count);
        if (groups.length === 1) {
          self._highlight(groups[0]);
          self._markSelected(groups[0]);
        } else {
          self._highlightLayer.clear();
        }
      }, function (err) {
        if (err && err.name === 'CancelError') { return; }
        self._setBusy(false);
      });
    },

    _showAll: function () {
      this._mode = 'layer';
      this._clickGroups = null;
      this._highlightLayer.clear();
      this._selectedKey = '';
      if (this._layerResults[this._activeKey]) {
        this._requestId++;
        this._setBusy(false);
        this._renderLayerResult();
      } else {
        this._loadActiveLayer();
      }
    },

    _onFilter: function () {
      var groups = this._mode === 'click'
        ? this._clickGroups
        : (this._layerResults[this._activeKey] || {}).groups;
      if (groups) { this._render(groups); }
    },

    /* --------------------------------------------------------------- drawing */

    _clearList: function () {
      domConstruct.empty(this.listNode);
      domClass.add(this.moreNode, 'dv-hidden');
      this._shownGroups = [];
      this._renderCount = 0;
    },

    _render: function (groups) {
      this._clearList();
      this._shownGroups = utils.filterGroups(groups || [], this.filterInput.value);
      if (!this._shownGroups.length && groups && groups.length && this.filterInput.value) {
        var empty = domConstruct.create('div', { 'class': 'dv-empty' }, this.listNode);
        empty.appendChild(document.createTextNode(this.nls.noFilterMatch));
        return;
      }
      this._renderMore();
    },

    _renderMore: function () {
      var end = Math.min(this._renderCount + RENDER_PAGE, this._shownGroups.length);
      var showLayer = this._mode === 'click' && this._cfg.clickAllLayers;
      for (var i = this._renderCount; i < end; i++) {
        this._renderGroup(this._shownGroups[i], showLayer);
      }
      this._renderCount = end;
      domClass[end < this._shownGroups.length ? 'remove' : 'add'](this.moreNode, 'dv-hidden');
    },

    _groupKey: function (group) {
      return group.layerKey + '|' + group.oid;
    },

    _renderGroup: function (group, showLayer) {
      var key = this._groupKey(group);
      var node = domConstruct.create('div', {
        'class': 'dv-group' + (key === this._selectedKey ? ' dv-selected' : ''),
        'data-key': key,
        role: 'group'
      }, this.listNode);

      var header = domConstruct.create('div', {
        'class': 'dv-group-header',
        tabindex: 0,
        role: 'button',
        title: this.nls.zoomTo
      }, node);
      var title = domConstruct.create('span', { 'class': 'dv-group-title' }, header);
      title.appendChild(document.createTextNode(group.title));
      if (showLayer) {
        var layer = domConstruct.create('span', { 'class': 'dv-group-layer' }, header);
        layer.appendChild(document.createTextNode(group.layerLabel));
      }
      this._bindZoom(header, group);

      if (!group.items.length) {
        var none = domConstruct.create('div', { 'class': 'dv-item dv-item-none', tabindex: 0 }, node);
        none.appendChild(document.createTextNode(this.nls.noDocumentsForFeature));
        this._bindZoom(none, group);
      }
      array.forEach(group.items, function (item) {
        this._renderItem(node, group, item);
      }, this);
    },

    _renderItem: function (parent, group, item) {
      var row = domConstruct.create('div', {
        'class': 'dv-item',
        role: 'listitem',
        tabindex: 0,
        title: this.nls.zoomTo
      }, parent);
      domConstruct.create('span', { 'class': 'dv-icon dv-type-' + item.type, 'aria-hidden': 'true' }, row);

      var text = domConstruct.create('span', { 'class': 'dv-item-text' }, row);
      var reasonText = this.nls['notLinkable_' + item.reason] || this.nls.notLinkable;
      var nameNode;
      if (item.linkable) {
        nameNode = domConstruct.create('a', {
          'class': 'dv-doc-link',
          href: item.href,
          target: '_blank',
          rel: 'noopener noreferrer',
          title: this.nls.openDocument
        }, text);
      } else {
        nameNode = domConstruct.create('span', {
          'class': 'dv-doc-nolink',
          title: reasonText + ': ' + item.raw
        }, text);
      }
      nameNode.appendChild(document.createTextNode(item.name));

      var metaText = item.source === 'attachment'
        ? this.nls.attachment + (item.size !== null && item.size !== undefined ? ' · ' + utils.formatSize(item.size) : '')
        : item.field;
      if (!item.linkable) { metaText += ' · ' + reasonText; }
      var meta = domConstruct.create('span', { 'class': 'dv-item-meta' }, text);
      meta.appendChild(document.createTextNode(metaText));

      this._bindZoom(row, group);
    },

    _bindZoom: function (node, group) {
      this.own(
        on(node, 'click', lang.hitch(this, function () { this._zoomTo(group); })),
        on(node, 'keydown', lang.hitch(this, function (evt) {
          if (evt.target !== node) { return; }   // Enter on the link opens the document instead
          if (evt.keyCode === keys.ENTER || evt.keyCode === keys.SPACE) {
            evt.preventDefault();
            this._zoomTo(group);
          }
        }))
      );
    },

    /* ----------------------------------------------------------------- zoom */

    _zoomTo: function (group) {
      var geom = group.feature && group.feature.geometry;
      this._markSelected(group);
      if (!geom) {
        this._setStatus(utils.format(this.nls.noGeometry, { feature: group.title }), true);
        return;
      }
      this._highlight(group);
      if (geom.type === 'point') {
        var map = this.map;
        var scale = this._cfg.zoomScale;
        Promise.resolve(map.centerAt(geom)).then(function () {
          if (scale > 0 && map.getScale() > scale) { map.setScale(scale); }
        });
        return;
      }
      var ext = geom.getExtent();
      if (!ext) { return; }
      var res = this.map.extent.getWidth() / this.map.width;
      var z = utils.zoomExtent(
        { xmin: ext.xmin, ymin: ext.ymin, xmax: ext.xmax, ymax: ext.ymax },
        this._cfg.zoomFactor,
        res * 40
      );
      this.map.setExtent(new Extent(z.xmin, z.ymin, z.xmax, z.ymax, ext.spatialReference || this.map.spatialReference), true);
    },

    _highlight: function (group) {
      this._highlightLayer.clear();
      var geom = group.feature && group.feature.geometry;
      if (!geom) { return; }
      var color = new Color([0, 255, 255]);
      var symbol;
      if (geom.type === 'point' || geom.type === 'multipoint') {
        symbol = new SimpleMarkerSymbol(SimpleMarkerSymbol.STYLE_CIRCLE, 16,
          new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, color, 3), new Color([0, 255, 255, 0.25]));
      } else if (geom.type === 'polyline') {
        symbol = new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, color, 5);
      } else {
        symbol = new SimpleFillSymbol(SimpleFillSymbol.STYLE_SOLID,
          new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, color, 3), new Color([0, 255, 255, 0.2]));
      }
      this._highlightLayer.add(new Graphic(geom, symbol));
    },

    _markSelected: function (group) {
      this._selectedKey = this._groupKey(group);
      array.forEach(this.listNode.childNodes, function (n) {
        var hit = n.getAttribute && n.getAttribute('data-key') === this._selectedKey;
        domClass[hit ? 'add' : 'remove'](n, 'dv-selected');
      }, this);
    },

    /* ---------------------------------------------------------------- status */

    _setStatus: function (text, isWarning) {
      domConstruct.empty(this.statusNode);
      this.statusNode.appendChild(document.createTextNode(text || ''));
      domClass[isWarning ? 'add' : 'remove'](this.statusNode, 'dv-warning');
    },

    _setBusy: function (busy) {
      domClass[busy ? 'add' : 'remove'](this.domNode, 'dv-busy');
    }
  });
});
