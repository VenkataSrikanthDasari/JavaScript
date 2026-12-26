/*
 * Document Viewer widget: setting page (Web AppBuilder builder).
 * One block per layer: the map layer, the title field, the fields that hold
 * document links, a link separator, attachments on or off, and a where clause.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/array',
  'dojo/on',
  'dojo/dom-construct',
  'jimu/BaseWidgetSetting',
  'jimu/LayerInfos/LayerInfos',
  '../lib/docUtils'
], function (declare, array, on, domConstruct, BaseWidgetSetting, LayerInfos, utils) {

  return declare([BaseWidgetSetting], {
    baseClass: 'jimu-widget-document-viewer-setting',

    _rows: null,
    _layerChoices: null,   // [{ id, title, info }]
    _fieldCache: null,     // layerId -> Promise<layerObject>

    postCreate: function () {
      this.inherited(arguments);
      this._rows = [];
      this._fieldCache = {};
      this.own(on(this.addLayerNode, 'click', this._addRowHandler()));
    },

    startup: function () {
      this.inherited(arguments);
      var self = this;
      this._choicesReady = Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfosObj) {
        var choices = [];
        layerInfosObj.traversal(function (info) {
          var subs = info.getSubLayers ? info.getSubLayers() : [];
          if (!subs || !subs.length) {
            choices.push({ id: info.id, title: self._fullTitle(info), info: info });
          }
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

    _addRowHandler: function () {
      var self = this;
      return function () { self._addRow(utils.normalizeLayerConfig({ useAttachments: true })); };
    },

    setConfig: function (config) {
      if (!this._layerChoices) { return; }   // startup calls again once layers are read
      var c = utils.normalizeConfig(config);
      array.forEach(this._rows, function (r) { domConstruct.destroy(r.node); });
      this._rows = [];
      array.forEach(c.layers, function (l) { this._addRow(l); }, this);
      this.autoDetectNode.checked = c.autoDetectLayers;
      this.maxFeaturesNode.value = c.maxFeatures;
      this.clickToleranceNode.value = c.clickTolerance;
      this.zoomScaleNode.value = c.zoomScale;
      this.clickAllLayersNode.checked = c.clickAllLayers;
      this.disablePopupNode.checked = c.disablePopupWhileOpen;
      this.showEmptyNode.checked = c.showFeaturesWithoutDocuments;
      this._loadedConfig = c;
    },

    getConfig: function () {
      var base = this._loadedConfig || utils.normalizeConfig(this.config);
      var layers = [];
      array.forEach(this._rows, function (r) {
        var layerId = r.layerSelect.value;
        if (!layerId) { return; }
        var docFields = [];
        array.forEach(r.fieldsNode.querySelectorAll('input[type=checkbox]'), function (cb) {
          if (cb.checked) { docFields.push(cb.value); }
        });
        if (!r.fieldsLoaded) { docFields = r.pendingDocFields; }
        layers.push({
          layerId: layerId,
          label: r.labelInput.value,
          titleField: r.fieldsLoaded ? r.titleSelect.value : r.pendingTitleField,
          documentFields: docFields,
          linkSeparator: r.separatorInput.value,
          useAttachments: r.attachmentsInput.checked,
          where: r.whereInput.value
        });
      });
      return utils.normalizeConfig({
        layers: layers,
        autoDetectLayers: this.autoDetectNode.checked,
        maxFeatures: this.maxFeaturesNode.value,
        pageSize: base.pageSize,
        clickTolerance: this.clickToleranceNode.value,
        clickAllLayers: this.clickAllLayersNode.checked,
        zoomScale: this.zoomScaleNode.value,
        zoomFactor: base.zoomFactor,
        disablePopupWhileOpen: this.disablePopupNode.checked,
        showFeaturesWithoutDocuments: this.showEmptyNode.checked,
        maxAttachmentRequests: base.maxAttachmentRequests,
        allowedProtocols: base.allowedProtocols
      });
    },

    _addRow: function (layerCfg) {
      var nls = this.nls;
      var row = { pendingDocFields: layerCfg.documentFields.slice(), pendingTitleField: layerCfg.titleField, fieldsLoaded: false };
      row.node = domConstruct.create('div', { 'class': 'dvs-layer' }, this.layerRowsNode);
      var grid = domConstruct.create('div', { 'class': 'dvs-grid' }, row.node);

      function label(text) {
        var l = domConstruct.create('label', {}, grid);
        l.appendChild(document.createTextNode(text));
        return l;
      }

      label(nls.layer);
      row.layerSelect = domConstruct.create('select', {}, grid);
      domConstruct.create('option', { value: '', innerHTML: '' }, row.layerSelect).appendChild(document.createTextNode(nls.chooseLayer));
      var known = false;
      array.forEach(this._layerChoices, function (c) {
        var opt = domConstruct.create('option', { value: c.id }, row.layerSelect);
        opt.appendChild(document.createTextNode(c.title));
        if (c.id === layerCfg.layerId) { known = true; }
      });
      if (layerCfg.layerId && !known) {
        // Keep a layer that is no longer in the map visible, so it isn't dropped silently.
        var missing = domConstruct.create('option', { value: layerCfg.layerId }, row.layerSelect);
        missing.appendChild(document.createTextNode(layerCfg.layerId + ' (not in map)'));
      }
      row.layerSelect.value = layerCfg.layerId;

      label(nls.label);
      row.labelInput = domConstruct.create('input', { type: 'text', value: layerCfg.label }, grid);

      label(nls.titleField);
      row.titleSelect = domConstruct.create('select', {}, grid);

      label(nls.documentFields);
      row.fieldsNode = domConstruct.create('div', { 'class': 'dvs-fields' }, grid);

      label(nls.separator);
      var sepWrap = domConstruct.create('div', {}, grid);
      row.separatorInput = domConstruct.create('input', { type: 'text', value: layerCfg.linkSeparator, maxlength: 5, style: 'width:80px' }, sepWrap);
      domConstruct.create('span', { 'class': 'dvs-small' }, sepWrap).appendChild(document.createTextNode(' ' + nls.separatorHelp));

      label(nls.where);
      row.whereInput = domConstruct.create('input', { type: 'text', value: layerCfg.where }, grid);

      var attLabel = domConstruct.create('label', { 'class': 'dvs-check' }, row.node);
      row.attachmentsInput = domConstruct.create('input', { type: 'checkbox' }, attLabel);
      row.attachmentsInput.checked = layerCfg.useAttachments;
      attLabel.appendChild(document.createTextNode(' ' + nls.useAttachments));

      var remove = domConstruct.create('button', { type: 'button', 'class': 'dvs-btn' }, row.node);
      remove.appendChild(document.createTextNode(nls.removeLayer));

      var self = this;
      this.own(
        on(row.layerSelect, 'change', function () {
          row.pendingDocFields = [];
          row.pendingTitleField = '';
          self._loadFields(row);
        }),
        on(remove, 'click', function () {
          domConstruct.destroy(row.node);
          self._rows = array.filter(self._rows, function (r) { return r !== row; });
        })
      );
      this._rows.push(row);
      this._loadFields(row);
    },

    _layerObject: function (layerId) {
      if (!this._fieldCache[layerId]) {
        var choice = null;
        array.forEach(this._layerChoices, function (c) { if (c.id === layerId) { choice = c; } });
        this._fieldCache[layerId] = choice ? Promise.resolve(choice.info.getLayerObject()) : Promise.resolve(null);
      }
      return this._fieldCache[layerId];
    },

    _loadFields: function (row) {
      var nls = this.nls;
      var layerId = row.layerSelect.value;
      row.fieldsLoaded = false;
      domConstruct.empty(row.titleSelect);
      domConstruct.empty(row.fieldsNode);
      if (!layerId) { return; }
      row.fieldsNode.appendChild(document.createTextNode(nls.loadingFields));
      this._layerObject(layerId).then(function (layerObject) {
        if (row.layerSelect.value !== layerId) { return; }
        domConstruct.empty(row.fieldsNode);
        var fields = (layerObject && layerObject.fields) || [];
        var textFields = array.filter(fields, function (f) { return f.type === 'esriFieldTypeString'; });

        var titleField = row.pendingTitleField || utils.guessTitleField(fields, layerObject && layerObject.displayField);
        domConstruct.create('option', { value: '' }, row.titleSelect).appendChild(document.createTextNode(nls.noTitleField));
        array.forEach(fields, function (f) {
          if (f.type === 'esriFieldTypeGeometry' || f.type === 'esriFieldTypeBlob' || f.type === 'esriFieldTypeRaster') { return; }
          var opt = domConstruct.create('option', { value: f.name }, row.titleSelect);
          opt.appendChild(document.createTextNode(f.alias && f.alias !== f.name ? f.alias + ' (' + f.name + ')' : f.name));
        });
        row.titleSelect.value = titleField;

        var chosen = row.pendingDocFields.length ? row.pendingDocFields : utils.guessDocumentFields(fields);
        var chosenLower = array.map(chosen, function (n) { return n.toLowerCase(); });
        if (!textFields.length) {
          row.fieldsNode.appendChild(document.createTextNode(nls.noTextFields));
        }
        array.forEach(textFields, function (f) {
          var l = domConstruct.create('label', {}, row.fieldsNode);
          var cb = domConstruct.create('input', { type: 'checkbox', value: f.name }, l);
          cb.checked = array.indexOf(chosenLower, f.name.toLowerCase()) !== -1;
          l.appendChild(document.createTextNode(' ' + (f.alias && f.alias !== f.name ? f.alias + ' (' + f.name + ')' : f.name)));
        });
        if (layerObject && !layerObject.hasAttachments) {
          row.attachmentsInput.checked = false;
        }
        row.fieldsLoaded = true;
      }, function () {
        domConstruct.empty(row.fieldsNode);
      });
    }
  });
});
