/*
 * Earthquake List widget for ArcGIS Web AppBuilder (Developer Edition, 2D,
 * ArcGIS API for JavaScript 3.x).
 *
 * Lists every earthquake from an earthquake layer:
 * - the layer is one in the web map (chosen in the settings, or found by name),
 *   or a feature or map service layer URL the widget adds to the map (by
 *   default the USGS "M2.5+ Recent Earthquakes" layer);
 * - each list item has an icon sized and colored by magnitude class, with the
 *   magnitude written in it; the same classes color the layer the widget adds;
 * - click an item (or press Enter on it) to zoom to the earthquake, ring it on
 *   the map and open its popup; click an earthquake on the map to select and
 *   scroll to its item;
 * - search by place, sort by magnitude or time, minimum magnitude, time window,
 *   hide classes from the legend, refresh on a timer.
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
  'esri/layers/FeatureLayer',
  'esri/layers/GraphicsLayer',
  'esri/graphic',
  'esri/geometry/Point',
  'esri/symbols/SimpleMarkerSymbol',
  'esri/symbols/SimpleLineSymbol',
  'esri/renderers/ClassBreaksRenderer',
  'esri/InfoTemplate',
  'esri/Color',
  './lib/configUtils',
  './lib/magnitudeClasses',
  './lib/quakeList',
  './lib/QuakeService'
], function (declare, lang, array, on, domConstruct, domClass, BaseWidget, LayerInfos,
  Query, QueryTask, FeatureLayer, GraphicsLayer, Graphic, Point,
  SimpleMarkerSymbol, SimpleLineSymbol, ClassBreaksRenderer, InfoTemplate, Color,
  configUtils, magnitudeClasses, quakeList, QuakeService) {

  var esc = quakeList.htmlEscape;

  function fmt(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (all, k) {
      return values && values[k] !== undefined ? values[k] : all;
    });
  }

  function number(n) {
    try { return Number(n).toLocaleString(); } catch (e) { return String(n); }
  }

  // Simple marker sizes are in points; the list icons are in pixels.
  var PX_TO_PT = 0.75;

  return declare([BaseWidget], {
    baseClass: 'jimu-widget-earthquake-list',

    _cfg: null,
    _classes: null,
    _classByKey: null,
    _iconBox: 0,
    _source: null,          // { layer, own, title, url, oidField, fields, defExp, ... }
    _items: null,           // every loaded earthquake
    _view: null,            // filtered and sorted
    _rendered: 0,
    _hidden: null,          // class keys hidden from the legend
    _selectedOid: null,
    _loadSeq: 0,
    _loading: null,
    _ready: null,
    _opened: false,
    _lastLoaded: 0,
    _total: 0,
    _truncated: false,
    _refreshTimer: null,
    _searchTimer: null,
    _note: '',
    _ownLayer: null,
    _infoTemplate: null,

    postCreate: function () {
      this.inherited(arguments);
      this._cfg = configUtils.normalizeConfig(this.config);
      this._classes = magnitudeClasses.normalizeClasses(this._cfg.classes);
      this._classByKey = {};
      this._iconBox = 0;
      array.forEach(this._classes, function (c) {
        this._classByKey[c.key] = c;
        this._iconBox = Math.max(this._iconBox, c.size + 2);
      }, this);
      this._classByKey[magnitudeClasses.UNKNOWN_CLASS.key] = magnitudeClasses.UNKNOWN_CLASS;
      this._items = [];
      this._view = [];
      this._hidden = {};

      this._highlightLayer = new GraphicsLayer({ id: this.id + '_highlight' });
      this.map.addLayer(this._highlightLayer);

      this.sortSelect.value = this._cfg.defaultSort;
      if (this._cfg.minMagnitude !== null) { this.minMagInput.value = String(this._cfg.minMagnitude); }
      this._setTimeWindow(this._cfg.timeWindowHours);

      this.own(
        on(this.searchInput, 'input', lang.hitch(this, this._onSearchInput)),
        on(this.sortSelect, 'change', lang.hitch(this, this._applyView)),
        on(this.minMagInput, 'change', lang.hitch(this, this._applyView)),
        on(this.minMagInput, 'input', lang.hitch(this, this._applyView)),
        on(this.timeSelect, 'change', lang.hitch(this, this._applyView)),
        on(this.refreshButton, 'click', lang.hitch(this, function () { this._reload(); })),
        on(this.moreButton, 'click', lang.hitch(this, this._showMore)),
        on(this.listNode, 'click', lang.hitch(this, this._onListClick)),
        on(this.listNode, 'keydown', lang.hitch(this, this._onListKey)),
        on(this.legendNode, 'click', lang.hitch(this, this._onLegendClick))
      );
    },

    onOpen: function () {
      this._opened = true;
      if (!this._ready) {
        this._ready = this._start();
      } else if (this._source) {
        var stale = this._cfg.refreshMinutes > 0 && (Date.now() - this._lastLoaded) > this._cfg.refreshMinutes * 60000;
        if (stale) { this._reload(); } else { this._renderList(); }
        var sel = this._itemByOid(this._selectedOid);
        if (sel) { this._highlight(sel); }
      }
      this._startTimer();
    },

    onClose: function () {
      this._opened = false;
      this._stopTimer();
      this._highlightLayer.clear();
    },

    destroy: function () {
      this._stopTimer();
      if (this._searchTimer) { clearTimeout(this._searchTimer); this._searchTimer = null; }
      if (this._highlightLayer) { this.map.removeLayer(this._highlightLayer); }
      if (this._ownLayer) { this.map.removeLayer(this._ownLayer); this._ownLayer = null; }
      this.inherited(arguments);
    },

    /* ------------------------------------------------------------- source */

    _start: function () {
      this._setStatus(this.nls.loadingLayer);
      var self = this;
      return this._resolveSource().then(function (src) {
        self._source = src;
        self._watchMap(src);
        self._renderFooter();
        return self._reload();
      }).then(null, function (err) {
        self._setStatus(err && err.userMessage ? err.userMessage : fmt(self.nls.layerFailed, { url: self._cfg.source.url }), true);
      });
    },

    _fail: function (message) {
      var e = new Error(message);
      e.userMessage = message;
      return e;
    },

    /** Finds or makes the earthquake layer and resolves with the source description. */
    _resolveSource: function () {
      var self = this;
      var s = this._cfg.source;
      if (s.type === 'url') { return this._ownSource(); }
      return Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfos) {
        if (s.type === 'map') {
          var info = s.layerId && layerInfos.getLayerInfoById(s.layerId);
          if (!info) { throw self._fail(self.nls.noMapLayer); }
          return Promise.resolve(info.getLayerObject()).then(function (layer) {
            return self._describe(layer, false, info.title);
          });
        }
        return self._findQuakeLayer(layerInfos).then(function (found) {
          return found || self._ownSource();
        });
      });
    },

    /** Source type "auto": the first leaf layer in the map whose title and fields look like earthquakes. */
    _findQuakeLayer: function (layerInfos) {
      var candidates = [];
      layerInfos.traversal(function (info) {
        var subs = info.getSubLayers ? info.getSubLayers() : [];
        if ((!subs || !subs.length) && /quake|seism|tremor|sismo/i.test(info.title || '')) { candidates.push(info); }
      });
      var self = this;
      var i = 0;
      function next() {
        if (i >= candidates.length) { return Promise.resolve(null); }
        var info = candidates[i++];
        return Promise.resolve(info.getLayerObject()).then(function (layer) {
          return self._whenLoaded(layer).then(function () {
            if (layer && configUtils.looksLikeQuakeLayer(info.title, layer.fields)) {
              return self._describe(layer, false, info.title);
            }
            return next();
          });
        }, next);
      }
      return next();
    },

    _whenLoaded: function (layer) {
      return new Promise(function (resolve, reject) {
        if (!layer) { reject(new Error('no layer')); return; }
        if (layer.loaded || (layer.fields && layer.fields.length)) { resolve(layer); return; }
        if (typeof layer.on !== 'function') { resolve(layer); return; }
        var h1, h2;
        h1 = layer.on('load', function () { h1.remove(); h2.remove(); resolve(layer); });
        h2 = layer.on('error', function (e) { h1.remove(); h2.remove(); reject(e && e.error ? e.error : e); });
      });
    },

    /** Adds the layer from the settings' URL (the USGS layer by default) to the map. */
    _ownSource: function () {
      var s = this._cfg.source;
      var layer = new FeatureLayer(s.url, {
        id: this.id + '_quakes',
        mode: FeatureLayer.MODE_ONDEMAND,
        outFields: ['*']
      });
      layer.title = s.layerTitle;
      if (this._cfg.where !== '1=1' && layer.setDefinitionExpression) { layer.setDefinitionExpression(this._cfg.where); }
      this._ownLayer = layer;
      if (s.addToMap) { this.map.addLayer(layer); }
      var self = this;
      return this._whenLoaded(layer).then(function () {
        return self._describe(layer, true, s.layerTitle);
      }, function () {
        throw self._fail(fmt(self.nls.layerFailed, { url: s.url }));
      });
    },

    _describe: function (layer, own, title) {
      var self = this;
      return this._whenLoaded(layer).then(function () {
        var fieldList = layer.fields || [];
        var oidField = layer.objectIdField;
        if (!oidField) {
          array.forEach(fieldList, function (f) { if (!oidField && f.type === 'esriFieldTypeOID') { oidField = f.name; } });
        }
        var resolved = configUtils.resolveFields(self._cfg.fields, fieldList);
        var name = title || layer.title || layer.name || layer.url;
        if (!resolved.fields.magnitude) { throw self._fail(fmt(self.nls.noMagnitudeField, { layer: name })); }
        var notes = [];
        if (resolved.missing.length) { notes.push(fmt(self.nls.fieldsMissing, { fields: resolved.missing.join(', ') })); }
        if (!resolved.fields.time) { notes.push(self.nls.noTimeField); }
        self._note = notes.join(' ');
        var adv = layer.advancedQueryCapabilities || {};
        var src = {
          layer: layer,
          own: own,
          title: name,
          url: layer.url,
          oidField: oidField || 'OBJECTID',
          fields: resolved.fields,
          supportsPagination: !!adv.supportsPagination,
          supportsOrderBy: !!adv.supportsOrderBy,
          maxRecordCount: layer.maxRecordCount || 0,
          defExp: own ? '' : (layer.getDefinitionExpression ? layer.getDefinitionExpression() || '' : '')
        };
        self._infoTemplate = self._makeInfoTemplate(src);
        if (own) {
          if (self._cfg.source.useClassRenderer && layer.setRenderer) { layer.setRenderer(self._makeRenderer(src.fields.magnitude)); }
          if (self._cfg.showPopup && layer.setInfoTemplate) { layer.setInfoTemplate(self._infoTemplate); }
          if (layer.redraw && self._cfg.source.addToMap) { layer.redraw(); }
        }
        self.timeSelect.disabled = !resolved.fields.time;
        return src;
      });
    },

    _makeRenderer: function (field) {
      var unknown = magnitudeClasses.UNKNOWN_CLASS;
      var r = new ClassBreaksRenderer(this._markerSymbol(unknown.color, unknown.size), field);
      array.forEach(magnitudeClasses.rendererBreaks(this._classes), function (b) {
        r.addBreak({ minValue: b.minValue, maxValue: b.maxValue, symbol: this._markerSymbol(b.color, b.size), label: b.label });
      }, this);
      return r;
    },

    _markerSymbol: function (hex, sizePx) {
      var fill = new Color(hex);
      fill.a = 0.85;
      var outline = new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, new Color([255, 255, 255, 0.95]), 1);
      return new SimpleMarkerSymbol(SimpleMarkerSymbol.STYLE_CIRCLE, Math.round(sizePx * PX_TO_PT), outline, fill);
    },

    _makeInfoTemplate: function (src) {
      var self = this;
      return new InfoTemplate(function (graphic) {
        return esc(self._popupTitle(self._itemFromAttributes(graphic.attributes, src)));
      }, function (graphic) {
        return self._popupHtml(self._itemFromAttributes(graphic.attributes, src));
      });
    },

    _itemFromAttributes: function (attributes, src) {
      return quakeList.toItems([{ attributes: attributes || {} }], src.fields, src.oidField, this._classes)[0] ||
        { mag: null, title: '', time: null, depth: null, url: '', alert: '', tsunami: false, magType: '' };
    },

    _popupTitle: function (item) {
      var m = item.mag === null ? '' : 'M ' + magnitudeClasses.magText(item.mag) + ' - ';
      return m + (item.title || this.nls.unknownPlace);
    },

    _popupHtml: function (item) {
      var n = this.nls;
      var rows = [[n.magnitudeLabel, magnitudeClasses.magText(item.mag) + (item.magType ? ' ' + item.magType : '')]];
      if (item.time !== null) { rows.push([n.timeLabel, quakeList.formatTime(item.time, this._cfg.showUtc)]); }
      if (item.depth !== null) { rows.push([n.depthLabel, quakeList.formatDepth(item.depth, n.kmDeep)]); }
      var html = '<table class="eql-popup">';
      array.forEach(rows, function (r) { html += '<tr><th>' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td></tr>'; });
      html += '</table>';
      if (item.alert) { html += '<div>' + esc(fmt(n.alertLabel, { level: item.alert })) + '</div>'; }
      if (item.tsunami) { html += '<div>' + esc(n.tsunamiTip) + '</div>'; }
      if (item.url) { html += '<div><a href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer">' + esc(n.eventPage) + '</a></div>'; }
      return html;
    },

    /** Map to list: a click on the layer's features, a popup selection, or a click near a loaded earthquake. */
    _watchMap: function (src) {
      var layer = src.layer;
      var drawn = this.map.getLayer && layer.id && this.map.getLayer(layer.id) === layer && typeof layer.on === 'function';
      if (drawn) {
        this.own(on(layer, 'click', lang.hitch(this, function (evt) {
          if (evt && evt.graphic) { this._fromMap(evt.graphic.attributes); }
        })));
      } else if (this._cfg.selectOnMapClick) {
        this.own(this.map.on('click', lang.hitch(this, this._onMapClick)));
      }
      var iw = this.map.infoWindow;
      if (iw && typeof iw.on === 'function') {
        this.own(iw.on('selection-change', lang.hitch(this, function () {
          var g = iw.getSelectedFeature && iw.getSelectedFeature();
          if (g && g.getLayer && g.getLayer() === layer) { this._fromMap(g.attributes); }
        })));
      }
    },

    _onMapClick: function (evt) {
      if (!this._opened || !evt || !evt.mapPoint) { return; }
      var ext = this.map.extent;
      var resolution = ext && this.map.width ? (ext.xmax - ext.xmin) / this.map.width : 0;
      if (!resolution) { return; }
      var hit = quakeList.nearestItem(this._items, evt.mapPoint, this._cfg.clickTolerance * resolution);
      if (hit) { this._selectItem(hit.oid, { fromMap: true }); }
    },

    _fromMap: function (attributes) {
      if (!this._source) { return; }
      var oid = quakeList.attr(attributes, this._source.oidField);
      if (oid === undefined || oid === null) { return; }
      if (String(oid) === String(this._selectedOid) && this._selectedFromMap) { return; }
      if (!this._itemByOid(oid)) { this._setStatus(this.nls.notInList); return; }
      this._selectItem(oid, { fromMap: true });
    },

    /* ------------------------------------------------------------ loading */

    _adapters: function () {
      function base(source, q) {
        var query = new Query();
        query.where = q.where || '1=1';
        query.returnGeometry = false;
        return query;
      }
      function features(fs) { return (fs && fs.features) || []; }
      return {
        count: function (source, q) {
          return Promise.resolve(new QueryTask(source.url).executeForCount(base(source, q)));
        },
        queryIds: function (source, q) {
          return Promise.resolve(new QueryTask(source.url).executeForIds(base(source, q)));
        },
        queryPage: function (source, q) {
          var query = base(source, q);
          query.outFields = q.outFields;
          query.orderByFields = q.orderBy;
          query.start = q.start;
          query.num = q.num;
          query.returnGeometry = true;
          if (q.outSpatialReference) { query.outSpatialReference = q.outSpatialReference; }
          return Promise.resolve(new QueryTask(source.url).execute(query)).then(features);
        },
        queryByIds: function (source, ids, q) {
          var query = new Query();
          query.where = '1=1';
          query.objectIds = ids;
          query.outFields = q.outFields;
          query.returnGeometry = true;
          if (q.outSpatialReference) { query.outSpatialReference = q.outSpatialReference; }
          return Promise.resolve(new QueryTask(source.url).execute(query)).then(features);
        }
      };
    },

    /** Reads every earthquake again. Later calls win over earlier ones still running. */
    _reload: function () {
      var src = this._source;
      if (!src) { return Promise.resolve(); }
      var seq = ++this._loadSeq;
      var self = this;
      domClass.add(this.domNode, 'eql-busy');
      if (!this._items.length) { this._setStatus(this.nls.loading); }
      this._loading = QuakeService.loadAll(this._adapters(), src, {
        where: configUtils.joinWhere(this._cfg.where, src.defExp),
        outFields: configUtils.outFieldsFor(src.oidField, src.fields),
        maxFeatures: this._cfg.maxFeatures,
        magnitudeField: src.fields.magnitude,
        outSpatialReference: this.map.spatialReference
      }).then(function (res) {
        if (seq !== self._loadSeq) { return; }
        self._items = quakeList.toItems(res.features, src.fields, src.oidField, self._classes);
        self._total = res.total;
        self._truncated = res.truncated;
        self._lastLoaded = Date.now();
        if (self._selectedOid !== null && !self._itemByOid(self._selectedOid)) {
          self._selectedOid = null;
          self._highlightLayer.clear();
        }
        self._applyView(true);
        self._renderFooter();
      }, function () {
        if (seq !== self._loadSeq) { return; }
        self._setStatus(fmt(self.nls.loadFailed, { layer: src.title }), true);
      }).then(function () {
        if (seq === self._loadSeq) { domClass.remove(self.domNode, 'eql-busy'); }
      });
      return this._loading;
    },

    _startTimer: function () {
      this._stopTimer();
      if (this._cfg.refreshMinutes > 0) {
        this._refreshTimer = setInterval(lang.hitch(this, function () {
          if (this._opened && this._source) { this._reload(); }
        }), this._cfg.refreshMinutes * 60000);
      }
    },

    _stopTimer: function () {
      if (this._refreshTimer) { clearInterval(this._refreshTimer); this._refreshTimer = null; }
    },

    /* --------------------------------------------------------------- view */

    _setTimeWindow: function (hours) {
      var v = String(hours || 0);
      var has = Array.prototype.some.call(this.timeSelect.options, function (o) { return o.value === v; });
      if (!has) {
        domConstruct.create('option', { value: v, innerHTML: esc(fmt(this.nls.timeHours, { hours: v })) }, this.timeSelect);
      }
      this.timeSelect.value = v;
    },

    _onSearchInput: function () {
      if (this._searchTimer) { clearTimeout(this._searchTimer); }
      this._searchTimer = setTimeout(lang.hitch(this, function () {
        this._searchTimer = null;
        this._applyView();
      }), 250);
    },

    _filterOptions: function () {
      return {
        minMagnitude: this.minMagInput.value,
        search: this.searchInput.value,
        hoursBack: this.timeSelect.disabled ? 0 : Number(this.timeSelect.value),
        hiddenClasses: this._hidden,
        now: Date.now()
      };
    },

    /** Filters, sorts and draws the list. keepLength keeps as many items drawn as before (refresh). */
    _applyView: function (keepLength) {
      var before = this._rendered;
      this._view = quakeList.sortItems(quakeList.filterItems(this._items, this._filterOptions()), this.sortSelect.value);
      var batch = this._cfg.renderBatch;
      this._rendered = Math.min(this._view.length, keepLength === true ? Math.max(batch, before) : batch);
      this._renderLegend();
      this._renderList();
    },

    _showMore: function () {
      this._rendered = Math.min(this._view.length, this._rendered + this._cfg.renderBatch);
      this._renderList();
    },

    _renderLegend: function () {
      var html = '';
      var box = 14;
      array.forEach(magnitudeClasses.legendCounts(this._items, this._classes), function (entry) {
        var c = entry.cls;
        var off = !!this._hidden[c.key];
        var dot = '<svg width="' + box + '" height="' + box + '" aria-hidden="true" focusable="false"><circle cx="7" cy="7" r="6" fill="' +
          c.color + '" stroke="#ffffff" stroke-width="1"/></svg>';
        html += '<button type="button" class="eql-chip' + (off ? ' eql-off' : '') + '" data-key="' + esc(c.key) + '" aria-pressed="' + (!off) +
          '" title="' + esc(fmt(this.nls.legendTip, { label: c.label, count: entry.count })) + '">' + dot +
          '<span class="eql-chip-label">' + esc(c.label) + '</span><span class="eql-chip-count">' + number(entry.count) + '</span></button>';
      }, this);
      this.legendNode.innerHTML = html;
    },

    _onLegendClick: function (evt) {
      var chip = this._closest(evt.target, 'eql-chip', this.legendNode);
      if (!chip) { return; }
      var key = chip.getAttribute('data-key');
      if (this._hidden[key]) { delete this._hidden[key]; } else { this._hidden[key] = true; }
      this._applyView();
    },

    _relWords: function () {
      var n = this.nls;
      return { justNow: n.justNow, min: n.minutesShort, hours: n.hoursShort, days: n.days, agoSuffix: n.agoSuffix, inPrefix: n.inPrefix };
    },

    _itemHtml: function (item, now, words) {
      var n = this.nls;
      var cls = this._classByKey[item.classKey] || magnitudeClasses.UNKNOWN_CLASS;
      var selected = String(item.oid) === String(this._selectedOid);
      var meta = [];
      if (item.time !== null) {
        meta.push('<span title="' + esc(quakeList.formatTime(item.time, true)) + '">' +
          esc(quakeList.relativeTime(item.time, now, words)) + ' &middot; ' + esc(quakeList.formatTime(item.time, this._cfg.showUtc)) + '</span>');
      }
      if (item.depth !== null) { meta.push('<span>' + esc(quakeList.formatDepth(item.depth, n.kmDeep)) + '</span>'); }
      var side = '';
      if (item.alert) { side += '<span class="eql-alert eql-alert-' + item.alert + '" title="' + esc(fmt(n.alertLabel, { level: item.alert })) + '"></span>'; }
      if (item.tsunami) { side += '<span class="eql-tsunami" title="' + esc(n.tsunamiTip) + '">' + esc(n.tsunami) + '</span>'; }
      if (item.url) {
        side += '<a class="eql-link" href="' + esc(item.url) + '" target="_blank" rel="noopener noreferrer" title="' + esc(n.eventPage) +
          '" aria-label="' + esc(n.eventPage) + '">&#x2197;</a>';
      }
      var label = (item.mag === null ? '' : 'M ' + magnitudeClasses.magText(item.mag) + ', ') + (item.title || n.unknownPlace);
      return '<li class="eql-item' + (selected ? ' eql-selected' : '') + '" role="option" aria-selected="' + selected +
        '" tabindex="' + (selected ? '0' : '-1') + '" data-oid="' + esc(item.oid) + '" aria-label="' + esc(label) + '">' +
        '<span class="eql-icon" title="' + esc(cls.label) + '">' + magnitudeClasses.iconSvg(item.mag, cls, this._iconBox) + '</span>' +
        '<span class="eql-main"><span class="eql-title">' + esc(item.title || n.unknownPlace) + '</span>' +
        '<span class="eql-meta">' + meta.join(' &middot; ') + '</span></span>' +
        (side ? '<span class="eql-side">' + side + '</span>' : '') + '</li>';
    },

    _renderList: function () {
      var now = Date.now();
      var words = this._relWords();
      var html = '';
      for (var i = 0; i < this._rendered; i++) { html += this._itemHtml(this._view[i], now, words); }
      if (!this._view.length) {
        html = '<li class="eql-empty">' + esc(this._items.length ? this.nls.noMatch : this.nls.noQuakes) + '</li>';
      }
      this.listNode.innerHTML = html;
      var first = this.listNode.querySelector('.eql-item');
      if (first && !this.listNode.querySelector('.eql-item[tabindex="0"]')) { first.setAttribute('tabindex', '0'); }
      var left = this._view.length - this._rendered;
      domClass.toggle(this.moreButton, 'eql-hidden', left <= 0);
      if (left > 0) {
        this.moreButton.innerHTML = esc(fmt(this.nls.showMore, { count: number(Math.min(left, this._cfg.renderBatch)), left: number(left) }));
      }
      this._renderCount();
    },

    _renderCount: function () {
      var total = this._items.length;
      var text = this._view.length === total ? fmt(this.nls.countAll, { total: number(total) })
        : fmt(this.nls.count, { shown: number(this._view.length), total: number(total) });
      if (this._truncated) { text += ' ' + fmt(this.nls.truncated, { loaded: number(total), total: number(this._total) }); }
      if (this._note) { text += ' ' + this._note; }
      this._setStatus(text);
    },

    _renderFooter: function () {
      var parts = [];
      if (this._source) { parts.push(esc(this._source.title)); }
      if (this._lastLoaded) { parts.push(esc(fmt(this.nls.updated, { time: quakeList.formatTime(this._lastLoaded, false).slice(11) }))); }
      this.footerNode.innerHTML = parts.join(' &middot; ');
    },

    _setStatus: function (text, isError) {
      this.statusNode.textContent = text || '';
      domClass.toggle(this.statusNode, 'eql-error', !!isError);
    },

    /* ---------------------------------------------------------- selection */

    _closest: function (node, cls, stop) {
      var n = node;
      while (n && n !== stop) {
        if (n.classList && n.classList.contains(cls)) { return n; }
        n = n.parentNode;
      }
      return null;
    },

    _onListClick: function (evt) {
      if (this._closest(evt.target, 'eql-link', this.listNode)) { return; }   // the event page link opens on its own
      var li = this._closest(evt.target, 'eql-item', this.listNode);
      if (li) { this._selectItem(li.getAttribute('data-oid'), { fromList: true }); }
    },

    _onListKey: function (evt) {
      var li = this._closest(evt.target, 'eql-item', this.listNode);
      if (!li) { return; }
      var key = evt.key;
      if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
        if (evt.preventDefault) { evt.preventDefault(); }
        this._selectItem(li.getAttribute('data-oid'), { fromList: true });
      } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Down' || key === 'Up') {
        if (evt.preventDefault) { evt.preventDefault(); }
        var down = key === 'ArrowDown' || key === 'Down';
        var to = down ? li.nextElementSibling : li.previousElementSibling;
        if (!to && down && this._rendered < this._view.length) {
          this._showMore();
          var again = this.listNode.querySelector('.eql-item[data-oid="' + this._cssValue(li.getAttribute('data-oid')) + '"]');
          to = again && again.nextElementSibling;
        }
        if (to && to.classList && to.classList.contains('eql-item')) {
          this._focusItem(to);
        }
      }
    },

    _cssValue: function (v) {
      return String(v).replace(/["\\]/g, '\\$&');
    },

    _focusItem: function (li) {
      array.forEach(this.listNode.querySelectorAll('.eql-item[tabindex="0"]'), function (n) { n.setAttribute('tabindex', '-1'); });
      li.setAttribute('tabindex', '0');
      if (li.focus) { li.focus(); }
    },

    _itemByOid: function (oid) {
      if (oid === null || oid === undefined) { return null; }
      var i = quakeList.indexOfOid(this._items, oid);
      return i >= 0 ? this._items[i] : null;
    },

    /**
     * Selects an earthquake. From the list: zoom, ring and popup (as set). From the map:
     * ring it, draw its item if it is further down the list, and scroll to it.
     */
    _selectItem: function (oid, opts) {
      var o = opts || {};
      var item = this._itemByOid(oid);
      if (!item) { return; }
      this._selectedOid = item.oid;
      this._selectedFromMap = !!o.fromMap;
      var vi = quakeList.indexOfOid(this._view, item.oid);
      if (vi >= this._rendered) {
        this._rendered = Math.min(this._view.length, Math.ceil((vi + 1) / this._cfg.renderBatch) * this._cfg.renderBatch);
      }
      this._renderList();
      if (vi < 0) { this._setStatus(this.nls.hiddenByFilter); }
      var li = this.listNode.querySelector('.eql-item[data-oid="' + this._cssValue(item.oid) + '"]');
      if (li) {
        if (o.fromMap && li.scrollIntoView) { li.scrollIntoView({ block: 'nearest' }); }
        if (o.fromList) { this._focusItem(li); }
      }
      this._highlight(item);
      if (o.fromList) {
        if (this._cfg.zoomOnClick) { this._zoomTo(item); }
        if (this._cfg.showPopup) { this._openPopup(item); }
      }
      if (this.publishData) { this.publishData({ earthquake: { oid: item.oid, magnitude: item.mag, place: item.title, time: item.time } }); }
    },

    _point: function (item) {
      var p = quakeList.pointOf(item.geometry);
      if (!p) { return null; }
      var sr = (item.geometry && item.geometry.spatialReference) || this.map.spatialReference;
      return new Point(p.x, p.y, sr);
    },

    _highlight: function (item) {
      this._highlightLayer.clear();
      var pt = this._point(item);
      if (!pt || !this._opened) { return; }
      var cls = this._classByKey[item.classKey] || magnitudeClasses.UNKNOWN_CLASS;
      var ring = new SimpleMarkerSymbol(SimpleMarkerSymbol.STYLE_CIRCLE, Math.round((cls.size + 14) * PX_TO_PT),
        new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, new Color(this._cfg.highlightColor), 3),
        new Color([0, 0, 0, 0]));
      this._highlightLayer.add(new Graphic(pt, ring));
    },

    _zoomTo: function (item) {
      var pt = this._point(item);
      if (!pt) { return; }
      var map = this.map;
      var scale = this._cfg.zoomScale;
      var moved = map.centerAt(pt);
      if (scale > 0 && map.getScale() > scale) {
        Promise.resolve(moved).then(function () { return map.setScale(scale); });
      }
    },

    _openPopup: function (item) {
      var iw = this.map.infoWindow;
      var pt = this._point(item);
      if (!iw || !pt || !iw.setFeatures) { return; }
      var layer = this._source.layer;
      var template = (!this._source.own && layer && layer.infoTemplate) || this._infoTemplate;
      var g = new Graphic(item.geometry && item.geometry.type ? item.geometry : pt, null, item.attributes, template);
      iw.setFeatures([g]);
      iw.show(pt);
    }
  });
});
