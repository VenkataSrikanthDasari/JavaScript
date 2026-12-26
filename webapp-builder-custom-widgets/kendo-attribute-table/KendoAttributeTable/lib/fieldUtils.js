/*
 * Builds the grid's field list, Kendo columns and data-source schema from a
 * layer's ArcGIS fields, and turns features into grid rows.
 *
 * Pure module: no Dojo, jimu or esri code.
 *
 * Every field gets a safe key (f0, f1, ...). Kendo treats field names as
 * JavaScript paths, so names like "SDE.PIPE.DIAMETER" or "2024_INSP" would
 * break it; the grid only ever sees the keys.
 */
define([], function () {

  var SKIP_TYPES = {
    esriFieldTypeGeometry: true,
    esriFieldTypeBlob: true,
    esriFieldTypeRaster: true,
    esriFieldTypeXML: true
  };

  var NUMBER_TYPES = {
    esriFieldTypeOID: true,
    esriFieldTypeSmallInteger: true,
    esriFieldTypeInteger: true,
    esriFieldTypeBigInteger: true,
    esriFieldTypeSingle: true,
    esriFieldTypeDouble: true
  };

  var DATE_TYPES = {
    esriFieldTypeDate: true,
    esriFieldTypeTimestampOffset: false, // sent as strings by the service; shown as text
    esriFieldTypeDateOnly: false,
    esriFieldTypeTimeOnly: false
  };

  function kendoType(esriType) {
    if (NUMBER_TYPES[esriType]) { return 'number'; }
    if (DATE_TYPES[esriType]) { return 'date'; }
    return 'string';
  }

  function isDisplayable(field) {
    return !!field && !!field.name && !SKIP_TYPES[field.type];
  }

  function codedValues(field) {
    var d = field && field.domain;
    if (!d || !d.codedValues || !d.codedValues.length) { return null; }
    var out = [];
    for (var i = 0; i < d.codedValues.length; i++) {
      var cv = d.codedValues[i];
      out.push({ text: cv.name === undefined || cv.name === null ? String(cv.code) : String(cv.name), value: cv.code });
    }
    return out;
  }

  function findByName(fields, name) {
    var lower = String(name || '').toLowerCase();
    for (var i = 0; i < fields.length; i++) {
      if (String(fields[i].name).toLowerCase() === lower) { return fields[i]; }
    }
    return null;
  }

  /**
   * The fields the grid shows, in order.
   * - layerFields: the layer's ArcGIS fields.
   * - layerCfg.fields: [{ name, alias, visible }] from the settings. When given, only
   *   these fields are offered, in this order (visible: false = hidden column the user
   *   can switch on). When empty, every displayable field is shown.
   * - layerCfg.searchFields: names searched by the search box. When empty, the text
   *   fields that are visible are searched.
   * - objectIdField: always included (hidden unless configured visible), because rows
   *   are keyed on it.
   */
  function buildFieldList(layerFields, layerCfg, objectIdField) {
    var cfg = layerCfg || {};
    var fields = layerFields || [];
    var picked = [];
    var i;

    if (cfg.fields && cfg.fields.length) {
      for (i = 0; i < cfg.fields.length; i++) {
        var fc = cfg.fields[i];
        var f = findByName(fields, fc.name);
        if (isDisplayable(f)) {
          picked.push({ src: f, alias: fc.alias, visible: fc.visible !== false });
        }
      }
    } else {
      for (i = 0; i < fields.length; i++) {
        if (isDisplayable(fields[i])) {
          picked.push({ src: fields[i], alias: '', visible: true });
        }
      }
    }

    var oid = objectIdField ? findByName(fields, objectIdField) : null;
    var hasOid = false;
    for (i = 0; i < picked.length; i++) {
      if (oid && picked[i].src === oid) { hasOid = true; }
    }
    if (oid && !hasOid) {
      picked.unshift({ src: oid, alias: '', visible: false });
    }

    var out = [];
    var seen = {};
    for (i = 0; i < picked.length; i++) {
      var p = picked[i];
      if (seen[p.src.name]) { continue; }
      seen[p.src.name] = true;
      var values = codedValues(p.src);
      out.push({
        key: 'f' + out.length,
        name: p.src.name,
        alias: p.alias || p.src.alias || p.src.name,
        esriType: p.src.type,
        kendoType: kendoType(p.src.type),
        visible: p.visible,
        isObjectId: !!(oid && p.src === oid),
        hasDomain: !!values,
        domainValues: values,
        length: p.src.length || 0
      });
    }

    var searchSet = null;
    if (cfg.searchFields && cfg.searchFields.length) {
      searchSet = {};
      for (i = 0; i < cfg.searchFields.length; i++) { searchSet[String(cfg.searchFields[i]).toLowerCase()] = true; }
    }
    for (i = 0; i < out.length; i++) {
      var fl = out[i];
      if (searchSet) {
        fl.searchable = !!searchSet[fl.name.toLowerCase()];
      } else {
        fl.searchable = fl.visible && fl.kendoType === 'string' && !fl.hasDomain;
      }
    }
    return out;
  }

  function byKey(fieldList) {
    var map = {};
    for (var i = 0; i < fieldList.length; i++) { map[fieldList[i].key] = fieldList[i]; }
    return map;
  }

  function searchFieldsOf(fieldList) {
    var out = [];
    for (var i = 0; i < fieldList.length; i++) {
      if (fieldList[i].searchable) { out.push(fieldList[i]); }
    }
    return out;
  }

  function outFieldsOf(fieldList) {
    var out = [];
    for (var i = 0; i < fieldList.length; i++) { out.push(fieldList[i].name); }
    return out;
  }

  /** schema.model for the Kendo DataSource. Rows are keyed on __oid. */
  function schemaModel(fieldList) {
    var fields = { __oid: { type: 'number', editable: false } };
    for (var i = 0; i < fieldList.length; i++) {
      var f = fieldList[i];
      fields[f.key] = { type: f.hasDomain ? (f.kendoType === 'number' ? 'number' : 'string') : f.kendoType, editable: false };
    }
    return { id: '__oid', fields: fields };
  }

  function columnWidth(f) {
    if (f.kendoType === 'date') { return 160; }
    if (f.kendoType === 'number') { return 110; }
    var n = Math.max(String(f.alias).length * 9 + 40, 120);
    return Math.min(n, 260);
  }

  /**
   * Kendo grid columns. Titles are set as text (encoded) by Kendo; coded-value domains
   * use the column "values" option, so the grid shows the names and filters by code.
   */
  function buildColumns(fieldList, opts) {
    var o = opts || {};
    var cols = [];
    for (var i = 0; i < fieldList.length; i++) {
      var f = fieldList[i];
      var col = {
        field: f.key,
        title: f.alias,
        hidden: !f.visible,
        width: columnWidth(f),
        encoded: true
      };
      if (f.hasDomain && o.showDomainNames !== false) {
        col.values = f.domainValues;
      } else if (f.kendoType === 'date') {
        col.format = '{0:' + (o.dateFormat || 'yyyy-MM-dd HH:mm') + '}';
      } else if (f.kendoType === 'number' && !f.isObjectId && /Single|Double/.test(f.esriType)) {
        col.format = '{0:' + (o.numberFormat || 'n2') + '}';
      }
      cols.push(col);
    }
    return cols;
  }

  /** One grid row from a feature's attributes. Dates come as epoch milliseconds. */
  function rowFromAttributes(attributes, fieldList, objectIdField) {
    var a = attributes || {};
    var lowerMap = null;
    function get(name) {
      if (Object.prototype.hasOwnProperty.call(a, name)) { return a[name]; }
      if (!lowerMap) {
        lowerMap = {};
        for (var k in a) {
          if (Object.prototype.hasOwnProperty.call(a, k)) { lowerMap[k.toLowerCase()] = a[k]; }
        }
      }
      return lowerMap[String(name).toLowerCase()];
    }
    var row = { __oid: get(objectIdField) };
    for (var i = 0; i < fieldList.length; i++) {
      var f = fieldList[i];
      var v = get(f.name);
      if (v === undefined) { v = null; }
      if (f.kendoType === 'date' && v !== null && !f.hasDomain) {
        var d = new Date(typeof v === 'number' ? v : Date.parse(v));
        v = isNaN(d.getTime()) ? null : d;
      }
      row[f.key] = v;
    }
    return row;
  }

  return {
    kendoType: kendoType,
    isDisplayable: isDisplayable,
    codedValues: codedValues,
    buildFieldList: buildFieldList,
    byKey: byKey,
    searchFieldsOf: searchFieldsOf,
    outFieldsOf: outFieldsOf,
    schemaModel: schemaModel,
    buildColumns: buildColumns,
    rowFromAttributes: rowFromAttributes
  };
});
