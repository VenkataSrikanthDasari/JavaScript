/*
 * Earthquake List widget: setting page (Web AppBuilder builder).
 *
 * - Earthquake layer: auto / a map layer / a service address, where clause.
 * - Fields: one box per field; empty means "find by name".
 * - Magnitude classes: label, upper bound, color and icon size per class.
 * - List and map behavior.
 *
 * ES5 only.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/array',
  'dojo/on',
  'dojo/dom-construct',
  'jimu/BaseWidgetSetting',
  'jimu/LayerInfos/LayerInfos',
  '../lib/configUtils',
  '../lib/magnitudeClasses'
], function (declare, array, on, domConstruct, BaseWidgetSetting, LayerInfos, configUtils, magnitudeClasses) {

  var FIELD_LABELS = {
    magnitude: 'fieldMagnitude', title: 'fieldTitle', time: 'fieldTime', depth: 'fieldDepth',
    url: 'fieldUrl', alert: 'fieldAlert', tsunami: 'fieldTsunami', magType: 'fieldMagType'
  };

  return declare([BaseWidgetSetting], {
    baseClass: 'jimu-widget-earthquake-list-setting',

    _classRows: null,
    _fieldInputs: null,
    _layerChoices: null,

    postCreate: function () {
      this.inherited(arguments);
      this._classRows = [];
      this._fieldInputs = {};
      array.forEach(configUtils.FIELD_KEYS, function (key) {
        var id = this.id + '_f_' + key;
        domConstruct.create('label', { 'for': id, innerHTML: this.nls[FIELD_LABELS[key]] }, this.fieldsNode);
        this._fieldInputs[key] = domConstruct.create('input', { type: 'text', id: id, 'class': 'eqls-input', placeholder: this.nls.auto }, this.fieldsNode);
      }, this);
      var self = this;
      this.own(
        on(this.addClassNode, 'click', function () {
          var last = self._classRows.length ? self._readClassRow(self._classRows[self._classRows.length - 1]) : null;
          self._addClassRow({ label: '', max: null, color: last ? last.color : '#b3001b', size: last && last.size ? last.size + 4 : 30 });
        }),
        on(this.resetClassesNode, 'click', function () { self._setClasses(magnitudeClasses.DEFAULT_CLASSES); }),
        on(this.sourceTypeNode, 'change', function () { self._syncSourceInputs(); })
      );
    },

    startup: function () {
      this.inherited(arguments);
      var self = this;
      this._choicesReady = Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfos) {
        var choices = [];
        layerInfos.traversal(function (info) {
          var subs = info.getSubLayers ? info.getSubLayers() : [];
          if (!subs || !subs.length) { choices.push({ id: info.id, title: self._fullTitle(info) }); }
        });
        self._layerChoices = choices;
      }, function () {
        self._layerChoices = [];
      });
      this._choicesReady.then(function () { self.setConfig(self.config); });
    },

    _fullTitle: function (info) {
      var names = [];
      var cur = info;
      while (cur) {
        names.unshift(cur.title || cur.id);
        cur = cur.parentLayerInfo;
      }
      return names.join(' / ');
    },

    setConfig: function (config) {
      this.config = config;
      if (!this._layerChoices) { return; }   // startup calls again once the layers are read
      var c = configUtils.normalizeConfig(config);

      domConstruct.empty(this.layerSelectNode);
      domConstruct.create('option', { value: '', innerHTML: this.nls.chooseLayer }, this.layerSelectNode);
      var known = false;
      array.forEach(this._layerChoices, function (ch) {
        if (ch.id === c.source.layerId) { known = true; }
        domConstruct.create('option', { value: ch.id, innerHTML: this._escape(ch.title) }, this.layerSelectNode);
      }, this);
      if (c.source.layerId && !known) {
        // Keep a layer that is no longer in the map, so saving doesn't silently drop it.
        domConstruct.create('option', { value: c.source.layerId, innerHTML: this._escape(c.source.layerId) }, this.layerSelectNode);
      }
      this.sourceTypeNode.value = c.source.type;
      this.layerSelectNode.value = c.source.layerId;
      this.urlNode.value = c.source.url;
      this.layerTitleNode.value = c.source.layerTitle;
      this.whereNode.value = c.where === '1=1' ? '' : c.where;
      this.addToMapNode.checked = c.source.addToMap;
      this.useRendererNode.checked = c.source.useClassRenderer;

      array.forEach(configUtils.FIELD_KEYS, function (key) { this._fieldInputs[key].value = c.fields[key]; }, this);
      this._setClasses(c.classes);

      this.sortNode.value = c.defaultSort;
      this.minMagNode.value = c.minMagnitude === null ? '' : String(c.minMagnitude);
      this.timeWindowNode.value = c.timeWindowHours;
      this.maxFeaturesNode.value = c.maxFeatures;
      this.renderBatchNode.value = c.renderBatch;
      this.refreshNode.value = c.refreshMinutes;
      this.showUtcNode.checked = c.showUtc;

      this.zoomScaleNode.value = c.zoomScale;
      this.highlightColorNode.value = this._sixDigit(c.highlightColor);
      this.toleranceNode.value = c.clickTolerance;
      this.zoomOnClickNode.checked = c.zoomOnClick;
      this.showPopupNode.checked = c.showPopup;
      this.selectOnMapClickNode.checked = c.selectOnMapClick;
      this._syncSourceInputs();
    },

    getConfig: function () {
      var fields = {};
      array.forEach(configUtils.FIELD_KEYS, function (key) { fields[key] = this._fieldInputs[key].value; }, this);
      return configUtils.normalizeConfig({
        source: {
          type: this.sourceTypeNode.value,
          layerId: this.layerSelectNode.value,
          url: this.urlNode.value,
          layerTitle: this.layerTitleNode.value,
          addToMap: this.addToMapNode.checked,
          useClassRenderer: this.useRendererNode.checked
        },
        where: this.whereNode.value,
        fields: fields,
        classes: array.map(this._classRows, this._readClassRow, this),
        defaultSort: this.sortNode.value,
        minMagnitude: this.minMagNode.value,
        timeWindowHours: this.timeWindowNode.value,
        maxFeatures: this.maxFeaturesNode.value,
        renderBatch: this.renderBatchNode.value,
        zoomScale: this.zoomScaleNode.value,
        zoomOnClick: this.zoomOnClickNode.checked,
        showPopup: this.showPopupNode.checked,
        selectOnMapClick: this.selectOnMapClickNode.checked,
        clickTolerance: this.toleranceNode.value,
        highlightColor: this.highlightColorNode.value,
        showUtc: this.showUtcNode.checked,
        refreshMinutes: this.refreshNode.value
      });
    },

    _syncSourceInputs: function () {
      var t = this.sourceTypeNode.value;
      this.layerSelectNode.disabled = t !== 'map';
      this.urlNode.disabled = t === 'map';
      this.layerTitleNode.disabled = t === 'map';
      this.addToMapNode.disabled = t === 'map';
      this.useRendererNode.disabled = t === 'map';
    },

    _setClasses: function (classes) {
      array.forEach(this._classRows, function (r) { domConstruct.destroy(r.node); });
      this._classRows = [];
      array.forEach(magnitudeClasses.normalizeClasses(classes), function (c) { this._addClassRow(c); }, this);
    },

    _addClassRow: function (c) {
      var tr = domConstruct.create('tr', {}, this.classRowsNode);
      var cell = function () { return domConstruct.create('td', {}, tr); };
      var row = {
        node: tr,
        label: domConstruct.create('input', { type: 'text', value: c.label || '', 'class': 'eqls-input' }, cell()),
        max: domConstruct.create('input', { type: 'number', step: '0.1', value: c.max === null || c.max === undefined ? '' : String(c.max) }, cell()),
        color: domConstruct.create('input', { type: 'color', value: this._sixDigit(c.color || '#888888') }, cell()),
        size: domConstruct.create('input', { type: 'number', min: '10', max: '48', value: String(c.size || 20) }, cell())
      };
      var remove = domConstruct.create('button', { type: 'button', 'class': 'eqls-btn', innerHTML: this.nls.removeClass }, cell());
      var self = this;
      this.own(on(remove, 'click', function () {
        domConstruct.destroy(tr);
        self._classRows = array.filter(self._classRows, function (r) { return r !== row; });
      }));
      this._classRows.push(row);
      return row;
    },

    _readClassRow: function (r) {
      return {
        label: r.label.value,
        max: r.max.value === '' ? null : r.max.value,
        color: r.color.value,
        size: r.size.value === '' ? null : Number(r.size.value)
      };
    },

    _sixDigit: function (hex) {
      var h = String(hex || '').trim().toLowerCase();
      if (/^#[0-9a-f]{3}$/.test(h)) { h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; }
      return /^#[0-9a-f]{6}$/.test(h) ? h : '#888888';
    },

    _escape: function (s) {
      return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
  });
});
