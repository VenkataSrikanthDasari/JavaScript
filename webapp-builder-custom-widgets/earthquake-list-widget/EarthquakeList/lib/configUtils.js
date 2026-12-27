/*
 * Earthquake List widget: config defaults, cleaning, and field matching.
 *
 * Pure module: no Dojo, jimu or Esri dependencies. ES5.
 */
define(['./magnitudeClasses'], function (magnitudeClasses) {

  var USGS_URL = 'https://earthquake.usgs.gov/arcgis/rest/services/eq/Recent_Earthquakes/MapServer/0';

  var FIELD_KEYS = ['magnitude', 'title', 'time', 'depth', 'url', 'alert', 'tsunami', 'magType'];

  // Field names tried, in order, when a field is left empty in the settings.
  // Compared without case, and ignoring spaces and underscores.
  var FIELD_GUESSES = {
    magnitude: ['mag', 'magnitude', 'eqmagnitude', 'prefmag', 'ml', 'mw', 'magnitud'],
    title: ['place', 'location', 'locationname', 'title', 'name', 'region', 'flinnengdahl', 'description'],
    time: ['eventtimeutcdatefmt', 'eventtime', 'time', 'datetime', 'origintime', 'eventdate', 'date', 'utctime', 'timeutc'],
    depth: ['depthnum', 'depth', 'depthkm', 'eqdepth'],
    url: ['url', 'link', 'eventurl', 'detailurl', 'webpage'],
    alert: ['alert', 'pageralert', 'alertlevel'],
    tsunami: ['tsunami'],
    magType: ['magtype', 'magnitudetype']
  };

  var SORTS = ['magDesc', 'magAsc', 'timeDesc', 'timeAsc'];
  var SOURCE_TYPES = ['auto', 'map', 'url'];

  var DEFAULTS = {
    source: {
      type: 'auto',
      layerId: '',
      url: USGS_URL,
      layerTitle: 'Earthquakes (USGS, M2.5+ recent)',
      addToMap: true,
      useClassRenderer: true
    },
    where: '1=1',
    fields: { magnitude: '', title: '', time: '', depth: '', url: '', alert: '', tsunami: '', magType: '' },
    classes: magnitudeClasses.DEFAULT_CLASSES,
    defaultSort: 'magDesc',
    minMagnitude: null,
    timeWindowHours: 0,
    maxFeatures: 5000,
    renderBatch: 200,
    zoomScale: 250000,
    zoomOnClick: true,
    showPopup: true,
    selectOnMapClick: true,
    clickTolerance: 8,
    highlightColor: '#00e5ff',
    showUtc: false,
    refreshMinutes: 5
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function str(v, fallback) {
    return typeof v === 'string' ? v.trim() : (v === null || v === undefined ? fallback : String(v).trim());
  }

  function bool(v, fallback) {
    if (v === true || v === false) { return v; }
    if (v === 'true') { return true; }
    if (v === 'false') { return false; }
    return fallback;
  }

  function num(v, fallback, min, max) {
    var n = magnitudeClasses.toNumber(v);
    if (n === null) { return fallback; }
    if (min !== undefined && n < min) { n = min; }
    if (max !== undefined && n > max) { n = max; }
    return n;
  }

  function oneOf(v, list, fallback) {
    return list.indexOf(v) >= 0 ? v : fallback;
  }

  /** Fills defaults and cleans every value, so the widget can trust the result. */
  function normalizeConfig(raw) {
    var c = raw && typeof raw === 'object' ? raw : {};
    var d = DEFAULTS;
    var s = c.source && typeof c.source === 'object' ? c.source : {};
    var f = c.fields && typeof c.fields === 'object' ? c.fields : {};
    var fields = {};
    for (var i = 0; i < FIELD_KEYS.length; i++) {
      fields[FIELD_KEYS[i]] = str(f[FIELD_KEYS[i]], '');
    }
    var url = str(s.url, d.source.url);
    var minMag = magnitudeClasses.toNumber(c.minMagnitude);
    return {
      source: {
        type: oneOf(s.type, SOURCE_TYPES, d.source.type),
        layerId: str(s.layerId, ''),
        url: /^https?:\/\//i.test(url) ? url.replace(/\/+$/, '') : d.source.url,
        layerTitle: str(s.layerTitle, d.source.layerTitle) || d.source.layerTitle,
        addToMap: bool(s.addToMap, d.source.addToMap),
        useClassRenderer: bool(s.useClassRenderer, d.source.useClassRenderer)
      },
      where: str(c.where, d.where) || '1=1',
      fields: fields,
      classes: magnitudeClasses.normalizeClasses(c.classes === undefined ? clone(d.classes) : c.classes)
        .map(function (k) { return { label: k.label, max: k.max, color: k.color, size: k.size }; }),
      defaultSort: oneOf(c.defaultSort, SORTS, d.defaultSort),
      minMagnitude: minMag === null ? null : Math.max(-2, Math.min(10, minMag)),
      timeWindowHours: num(c.timeWindowHours, d.timeWindowHours, 0, 24 * 366),
      maxFeatures: Math.round(num(c.maxFeatures, d.maxFeatures, 1, 50000)),
      renderBatch: Math.round(num(c.renderBatch, d.renderBatch, 20, 5000)),
      zoomScale: num(c.zoomScale, d.zoomScale, 0),
      zoomOnClick: bool(c.zoomOnClick, d.zoomOnClick),
      showPopup: bool(c.showPopup, d.showPopup),
      selectOnMapClick: bool(c.selectOnMapClick, d.selectOnMapClick),
      clickTolerance: Math.round(num(c.clickTolerance, d.clickTolerance, 1, 50)),
      highlightColor: magnitudeClasses.isHexColor(c.highlightColor) ? c.highlightColor.trim() : d.highlightColor,
      showUtc: bool(c.showUtc, d.showUtc),
      refreshMinutes: num(c.refreshMinutes, d.refreshMinutes, 0, 1440)
    };
  }

  function squash(name) { return String(name || '').toLowerCase().replace(/[\s_\-.]/g, ''); }

  var NUMERIC = ['esriFieldTypeDouble', 'esriFieldTypeSingle', 'esriFieldTypeInteger', 'esriFieldTypeSmallInteger', 'esriFieldTypeBigInteger'];

  function typeFits(key, field) {
    var t = field.type;
    if (!t) { return true; }
    if (t === 'esriFieldTypeGeometry' || t === 'esriFieldTypeOID' || t === 'esriFieldTypeGlobalID') { return false; }
    if (key === 'magnitude') { return NUMERIC.indexOf(t) >= 0; }
    if (key === 'time') { return t === 'esriFieldTypeDate' || t === 'esriFieldTypeTimestampOffset' || NUMERIC.indexOf(t) >= 0 || t === 'esriFieldTypeString'; }
    return true;
  }

  /**
   * Picks fields by name from a layer's field list: { magnitude: 'mag', title: 'place', ... }.
   * Keys with no match are ''. For depth, a numeric field wins over a text one with the
   * same idea (the USGS service has both depth and depth_num).
   */
  function guessFields(layerFields) {
    var list = Array.isArray(layerFields) ? layerFields : [];
    var out = {};
    var used = {};
    for (var i = 0; i < FIELD_KEYS.length; i++) {
      var key = FIELD_KEYS[i];
      var guesses = FIELD_GUESSES[key];
      out[key] = '';
      for (var g = 0; g < guesses.length && !out[key]; g++) {
        for (var j = 0; j < list.length; j++) {
          var fld = list[j];
          if (!used[fld.name] && squash(fld.name) === guesses[g] && typeFits(key, fld)) {
            out[key] = fld.name;
            used[fld.name] = true;
            break;
          }
        }
      }
    }
    return out;
  }

  function findField(layerFields, name) {
    if (!name) { return null; }
    var list = Array.isArray(layerFields) ? layerFields : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i].name === name) { return list[i]; }
    }
    var low = String(name).toLowerCase();
    for (var j = 0; j < list.length; j++) {
      if (String(list[j].name).toLowerCase() === low) { return list[j]; }
    }
    return null;
  }

  /**
   * The fields the widget uses: the ones set in the settings where they exist on the
   * layer (matched without case), guesses for the rest. Returns
   * { fields, missing: [keys set in settings but not on the layer] }.
   */
  function resolveFields(configured, layerFields) {
    var guessed = guessFields(layerFields);
    var out = {};
    var missing = [];
    var hasList = Array.isArray(layerFields) && layerFields.length > 0;
    for (var i = 0; i < FIELD_KEYS.length; i++) {
      var key = FIELD_KEYS[i];
      var want = configured && configured[key];
      if (want) {
        var f = hasList ? findField(layerFields, want) : { name: want };
        if (f) { out[key] = f.name; } else { out[key] = guessed[key]; missing.push(key); }
      } else {
        out[key] = guessed[key];
      }
    }
    return { fields: out, missing: missing };
  }

  /** Whether a layer looks like an earthquake layer (for source type "auto"). */
  function looksLikeQuakeLayer(title, layerFields) {
    var name = String(title || '').toLowerCase();
    if (!/quake|seism|tremor|sismo/.test(name)) { return false; }
    return !!guessFields(layerFields).magnitude;
  }

  /** The out fields to ask the service for: the object ID and the fields in use, no repeats. */
  function outFieldsFor(oidField, fields) {
    var out = [];
    var add = function (n) { if (n && out.indexOf(n) < 0) { out.push(n); } };
    add(oidField);
    for (var i = 0; i < FIELD_KEYS.length; i++) { add(fields[FIELD_KEYS[i]]); }
    return out;
  }

  /** Joins where clauses with AND, skipping empty ones and 1=1. */
  function joinWhere() {
    var parts = [];
    for (var i = 0; i < arguments.length; i++) {
      var w = str(arguments[i], '');
      if (w && w.replace(/\s/g, '') !== '1=1') { parts.push('(' + w + ')'); }
    }
    return parts.length ? parts.join(' AND ') : '1=1';
  }

  return {
    USGS_URL: USGS_URL,
    FIELD_KEYS: FIELD_KEYS,
    SORTS: SORTS,
    DEFAULTS: DEFAULTS,
    normalizeConfig: normalizeConfig,
    guessFields: guessFields,
    findField: findField,
    resolveFields: resolveFields,
    looksLikeQuakeLayer: looksLikeQuakeLayer,
    outFieldsFor: outFieldsFor,
    joinWhere: joinWhere
  };
});
