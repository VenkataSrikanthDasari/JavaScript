/*
 * Kendo Attribute Table widget: setting page (Web AppBuilder builder).
 *
 * - Kendo UI: where jQuery, Kendo UI, the Telerik license script, the theme CSS
 *   and JSZip are loaded from.
 * - Layers: one block per layer with a label, a where clause and its fields
 *   (shown or hidden, alias, searched or not, order).
 * - Table and map behavior.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/array',
  'dojo/on',
  'dojo/dom-construct',
  'jimu/BaseWidgetSetting',
  'jimu/LayerInfos/LayerInfos',
  '../lib/configUtils',
  '../lib/fieldUtils'
], function (declare, array, on, domConstruct, BaseWidgetSetting, LayerInfos, configUtils, fieldUtils) {

  return declare([BaseWidgetSetting], {
    baseClass: 'jimu-widget-kendo-attribute-table-setting',

    _rows: null,
    _layerChoices: null,   // [{ id, title, info }]
    _fieldCache: null,     // layerId -> Promise<fields>

    postCreate: function () {
      this.inherited(arguments);
      this._rows = [];
      this._fieldCache = {};
      var self = this;
      this.own(on(this.addLayerNode, 'click', function () {
        self._addRow(configUtils.normalizeLayerConfig({}));
      }));
    },

    startup: function () {
      this.inherited(arguments);
      var self = this;
      this._choicesReady = Promise.resolve(LayerInfos.getInstance(this.map, this.map.itemInfo)).then(function (layerInfos) {
        var choices = [];
        layerInfos.traversal(function (info) {
          var subs = info.getSubLayers ? info.getSubLayers() : [];
          if (!subs || !subs.length) { choices.push({ id: info.id, title: self._fullTitle(info), info: info }); }
        });
        var tables = layerInfos.getTableInfoArray ? layerInfos.getTableInfoArray() : [];
        array.forEach(tables || [], function (t) {
          choices.push({ id: t.id, title: self._fullTitle(t) + ' ' + self.nls.tableSuffix, info: t });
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
      array.forEach(this._rows, function (r) { domConstruct.destroy(r.node); });
      this._rows = [];
      array.forEach(c.layers, function (l) { this._addRow(l); }, this);

      this.jqueryUrlNode.value = c.kendo.jqueryUrl;
      this.scriptUrlNode.value = c.kendo.scriptUrl;
      this.licenseUrlNode.value = c.kendo.licenseScriptUrl;
      this.cssUrlsNode.value = c.kendo.cssUrls.join('\n');
      this.jszipUrlNode.value = c.kendo.jszipUrl;
      this.reuseLoadedNode.checked = c.kendo.reuseLoaded;

      this.autoDetectNode.checked = c.autoDetectLayers;
      this.pageSizeNode.value = c.pageSize;
      this.pageSizesNode.value = c.pageSizes.join(', ');
      this.scrollModeNode.value = c.scrollMode;
      this.maxExportNode.value = c.maxExportRecords;
      this.dateFormatNode.value = c.dateFormat;
      this.showDomainNamesNode.checked = c.showDomainNames;

      this.zoomScaleNode.value = c.zoomScale;
      this.highlightColorNode.value = c.highlightColor;
      this.zoomOnRowClickNode.checked = c.zoomOnRowClick;
      this.syncMapSelectionNode.checked = c.syncMapSelection;
      this.selectOnLayerNode.checked = c.selectOnLayer;
      this.filterToExtentNode.checked = c.filterToExtent;
      this._loaded = c;
    },

    getConfig: function () {
      var base = this._loaded || configUtils.normalizeConfig(this.config);
      var layers = [];
      array.forEach(this._rows, function (r) {
        var layerId = r.layerSelect.value;
        if (!layerId) { return; }
        var fields = r.fieldsLoaded ? this._readFieldRows(r) : r.pending.fields;
        var search = r.fieldsLoaded ? this._readSearch(r) : r.pending.searchFields;
        layers.push({
          layerId: layerId,
          label: r.labelInput.value,
          where: r.whereInput.value,
          fields: fields,
          searchFields: search
        });
      }, this);
      return configUtils.normalizeConfig({
        kendo: {
          jqueryUrl: this.jqueryUrlNode.value,
          scriptUrl: this.scriptUrlNode.value,
          licenseScriptUrl: this.licenseUrlNode.value,
          cssUrls: this.cssUrlsNode.value,
          jszipUrl: this.jszipUrlNode.value,
          reuseLoaded: this.reuseLoadedNode.checked,
          loadTimeoutMs: base.kendo.loadTimeoutMs
        },
        layers: layers,
        autoDetectLayers: this.autoDetectNode.checked,
        pageSize: this.pageSizeNode.value,
        pageSizes: String(this.pageSizesNode.value).split(/[,\s]+/),
        scrollMode: this.scrollModeNode.value,
        maxExportRecords: this.maxExportNode.value,
        clientSortLimit: base.clientSortLimit,
        maxHighlight: base.maxHighlight,
        zoomScale: this.zoomScaleNode.value,
        zoomOnRowClick: this.zoomOnRowClickNode.checked,
        syncMapSelection: this.syncMapSelectionNode.checked,
        selectOnLayer: this.selectOnLayerNode.checked,
        filterToExtent: this.filterToExtentNode.checked,
        showDomainNames: this.showDomainNamesNode.checked,
        dateFormat: this.dateFormatNode.value,
        highlightColor: this.highlightColorNode.value,
        searchDelayMs: base.searchDelayMs,
        extentDelayMs: base.extentDelayMs
      });
    },

    _readFieldRows: function (r) {
      var out = [];
      array.forEach(r.fieldRows, function (fr) {
        if (fr.include.checked) {
          out.push({ name: fr.name, alias: fr.alias.value, visible: fr.visible.checked });
        }
      });
      // Every field ticked, none renamed or hidden, original order: store nothing, so
      // fields added to the service later show up too.
      var plain = out.length === r.fieldRows.length && array.every(out, function (f, i) {
        return !f.alias && f.visible && f.name === r.originalOrder[i];
      });
      return plain ? [] : out;
    },

    _readSearch: function (r) {
      var out = [];
      array.forEach(r.fieldRows, function (fr) {
        if (fr.include.checked && fr.search.checked) { out.push(fr.name); }
      });
      return out;
    },

    _addRow: function (layerCfg) {
      var nls = this.nls;
      var self = this;
      var row = { pending: layerCfg, fieldsLoaded: false, fieldRows: [], originalOrder: [] };
      row.node = domConstruct.create('div', { 'class': 'kats-layer' }, this.layerRowsNode);
      var grid = domConstruct.create('div', { 'class': 'kats-grid' }, row.node);

      domConstruct.create('label', { innerHTML: '' }, grid).appendChild(document.createTextNode(nls.layer));
      row.layerSelect = domConstruct.create('select', {}, grid);
      domConstruct.create('option', { value: '' }, row.layerSelect).appendChild(document.createTextNode(nls.chooseLayer));
      array.forEach(this._layerChoices, function (ch) {
        domConstruct.create('option', { value: ch.id }, row.layerSelect).appendChild(document.createTextNode(ch.title));
      });
      row.layerSelect.value = layerCfg.layerId || '';

      domConstruct.create('label', {}, grid).appendChild(document.createTextNode(nls.label));
      row.labelInput = domConstruct.create('input', { type: 'text', placeholder: nls.labelPlaceholder }, grid);
      row.labelInput.value = layerCfg.label || '';

      domConstruct.create('label', {}, grid).appendChild(document.createTextNode(nls.where));
      row.whereInput = domConstruct.create('input', { type: 'text', placeholder: nls.wherePlaceholder }, grid);
      row.whereInput.value = layerCfg.where || '';

      row.fieldsNode = domConstruct.create('div', { 'class': 'kats-fields' }, row.node);
      var remove = domConstruct.create('button', { type: 'button', 'class': 'kats-btn kats-remove' }, row.node);
      remove.appendChild(document.createTextNode(nls.removeLayer));

      this.own(
        on(row.layerSelect, 'change', function () {
          row.pending = configUtils.normalizeLayerConfig({ layerId: row.layerSelect.value });
          self._loadFields(row);
        }),
        on(remove, 'click', function () {
          domConstruct.destroy(row.node);
          self._rows = array.filter(self._rows, function (r) { return r !== row; });
        })
      );
      this._rows.push(row);
      if (row.layerSelect.value) { this._loadFields(row); }
      return row;
    },

    _fieldsFor: function (layerId) {
      if (!this._fieldCache[layerId]) {
        var choice = null;
        array.forEach(this._layerChoices, function (c) { if (c.id === layerId) { choice = c; } });
        this._fieldCache[layerId] = choice ?
          Promise.resolve(choice.info.getLayerObject()).then(function (lo) {
            return { fields: (lo && lo.fields) || [], objectIdField: lo && lo.objectIdField };
          }) :
          Promise.resolve({ fields: [], objectIdField: '' });
      }
      return this._fieldCache[layerId];
    },

    _loadFields: function (row) {
      var self = this;
      var nls = this.nls;
      var layerId = row.layerSelect.value;
      domConstruct.empty(row.fieldsNode);
      row.fieldRows = [];
      row.fieldsLoaded = false;
      if (!layerId) { return Promise.resolve(); }
      row.fieldsNode.appendChild(document.createTextNode(nls.loadingFields));
      return this._fieldsFor(layerId).then(function (res) {
        if (row.layerSelect.value !== layerId) { return; }
        domConstruct.empty(row.fieldsNode);
        var all = array.filter(res.fields, fieldUtils.isDisplayable);
        row.originalOrder = array.map(all, function (f) { return f.name; });
        if (!all.length) {
          row.fieldsNode.appendChild(document.createTextNode(nls.noFields));
          return;
        }
        var cfgFields = row.pending.fields || [];
        var cfgSearch = row.pending.searchFields || [];
        var byName = {};
        array.forEach(cfgFields, function (f) { byName[f.name.toLowerCase()] = f; });
        // Configured fields first, in their order, then the rest (unticked when a list exists).
        var ordered = [];
        array.forEach(cfgFields, function (cf) {
          array.forEach(all, function (f) { if (f.name.toLowerCase() === cf.name.toLowerCase()) { ordered.push(f); } });
        });
        array.forEach(all, function (f) { if (!byName[f.name.toLowerCase()]) { ordered.push(f); } });

        var table = domConstruct.create('table', { 'class': 'kats-field-table' }, row.fieldsNode);
        var head = domConstruct.create('tr', {}, domConstruct.create('thead', {}, table));
        array.forEach([nls.colInclude, nls.colField, nls.colAlias, nls.colVisible, nls.colSearch, nls.colOrder], function (t) {
          domConstruct.create('th', {}, head).appendChild(document.createTextNode(t));
        });
        row.tbody = domConstruct.create('tbody', {}, table);
        var searchSet = {};
        array.forEach(cfgSearch, function (n) { searchSet[String(n).toLowerCase()] = true; });
        array.forEach(ordered, function (f) {
          var cf = byName[f.name.toLowerCase()];
          var included = cfgFields.length ? !!cf : true;
          var searched = cfgSearch.length ? !!searchSet[f.name.toLowerCase()] :
            (fieldUtils.kendoType(f.type) === 'string' && !(f.domain && f.domain.codedValues));
          self._addFieldRow(row, f, {
            include: included,
            alias: cf ? cf.alias : '',
            visible: cf ? cf.visible : true,
            search: searched,
            isOid: f.name === res.objectIdField
          });
        });
        row.fieldsLoaded = true;
      }, function () {
        domConstruct.empty(row.fieldsNode);
        row.fieldsNode.appendChild(document.createTextNode(nls.noFields));
      });
    },

    _addFieldRow: function (row, f, state) {
      var nls = this.nls;
      var tr = domConstruct.create('tr', {}, row.tbody);
      var fr = { name: f.name, tr: tr };
      fr.include = domConstruct.create('input', { type: 'checkbox', title: nls.colInclude }, domConstruct.create('td', {}, tr));
      fr.include.checked = state.include;
      var nameCell = domConstruct.create('td', { 'class': 'kats-field-name' }, tr);
      nameCell.appendChild(document.createTextNode(f.name + (state.isOid ? ' (' + nls.objectId + ')' : '')));
      fr.alias = domConstruct.create('input', { type: 'text', placeholder: f.alias || f.name }, domConstruct.create('td', {}, tr));
      fr.alias.value = state.alias || '';
      fr.visible = domConstruct.create('input', { type: 'checkbox', title: nls.colVisible }, domConstruct.create('td', {}, tr));
      fr.visible.checked = state.visible !== false;
      fr.search = domConstruct.create('input', { type: 'checkbox', title: nls.colSearch }, domConstruct.create('td', {}, tr));
      fr.search.checked = state.search;
      var orderCell = domConstruct.create('td', { 'class': 'kats-order' }, tr);
      var up = domConstruct.create('button', { type: 'button', 'class': 'kats-mini', title: nls.moveUp }, orderCell);
      up.appendChild(document.createTextNode('\u2191'));
      var down = domConstruct.create('button', { type: 'button', 'class': 'kats-mini', title: nls.moveDown }, orderCell);
      down.appendChild(document.createTextNode('\u2193'));
      var self = this;
      this.own(
        on(up, 'click', function () { self._move(row, fr, -1); }),
        on(down, 'click', function () { self._move(row, fr, 1); })
      );
      row.fieldRows.push(fr);
    },

    _move: function (row, fr, delta) {
      var i = array.indexOf(row.fieldRows, fr);
      var j = i + delta;
      if (i < 0 || j < 0 || j >= row.fieldRows.length) { return; }
      var other = row.fieldRows[j];
      row.fieldRows[j] = fr;
      row.fieldRows[i] = other;
      if (delta < 0) { row.tbody.insertBefore(fr.tr, other.tr); } else { row.tbody.insertBefore(other.tr, fr.tr); }
    }
  });
});
