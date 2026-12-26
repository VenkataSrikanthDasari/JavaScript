/*
 * Fills in and cleans the widget config, so the widget and the setting page
 * can rely on every key being there with a sensible type.
 *
 * Pure module: no Dojo, jimu or esri code.
 */
define([], function () {

  var DEFAULT_KENDO = {
    jqueryUrl: 'https://code.jquery.com/jquery-3.7.1.min.js',
    scriptUrl: 'https://cdn.jsdelivr.net/npm/@progress/kendo-ui@2026.3.811/umd/kendo.all.min.js',
    licenseScriptUrl: '',
    cssUrls: ['https://cdn.jsdelivr.net/npm/@progress/kendo-theme-default@14.5.0/dist/default-ocean-blue.css'],
    jszipUrl: 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
    reuseLoaded: true,
    loadTimeoutMs: 30000
  };

  function bool(v, dflt) {
    if (v === true || v === false) { return v; }
    if (v === 'true') { return true; }
    if (v === 'false') { return false; }
    return dflt;
  }

  function int(v, dflt, min, max) {
    var n = parseInt(v, 10);
    if (isNaN(n)) { return dflt; }
    if (typeof min === 'number' && n < min) { n = min; }
    if (typeof max === 'number' && n > max) { n = max; }
    return n;
  }

  function str(v, dflt) {
    if (v === null || v === undefined) { return dflt; }
    return String(v).trim();
  }

  /** Only http(s) and relative URLs; anything else (javascript:, data:) is dropped. */
  function url(v, dflt) {
    var s = str(v, dflt);
    if (!s) { return ''; }
    if (/^(https?:)?\/\//i.test(s)) { return s; }
    if (/^[a-z][a-z0-9+.\-]*:/i.test(s)) { return ''; }
    return s;
  }

  function urlList(v, dflt) {
    var list = v;
    if (typeof v === 'string') { list = v.split(/[\r\n]+/); }
    if (!list || list.length === undefined) { list = dflt; }
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var u = url(list[i], '');
      if (u && out.indexOf(u) === -1) { out.push(u); }
    }
    return out;
  }

  function color(v, dflt) {
    var s = str(v, '');
    return /^#[0-9a-f]{6}$/i.test(s) ? s : dflt;
  }

  function normalizeLayerConfig(l) {
    var c = l || {};
    var fields = [];
    var seen = {};
    for (var i = 0; i < (c.fields || []).length; i++) {
      var f = c.fields[i];
      var name = typeof f === 'string' ? f : f && f.name;
      if (!name || seen[name.toLowerCase()]) { continue; }
      seen[name.toLowerCase()] = true;
      fields.push({
        name: name,
        alias: typeof f === 'string' ? '' : str(f.alias, ''),
        visible: typeof f === 'string' ? true : f.visible !== false
      });
    }
    var search = [];
    for (var j = 0; j < (c.searchFields || []).length; j++) {
      var s = str(c.searchFields[j], '');
      if (s && search.indexOf(s) === -1) { search.push(s); }
    }
    return {
      layerId: str(c.layerId, ''),
      label: str(c.label, ''),
      fields: fields,
      searchFields: search,
      where: str(c.where, '')
    };
  }

  function normalizeConfig(config) {
    var c = config || {};
    var k = c.kendo || {};
    var layers = [];
    for (var i = 0; i < (c.layers || []).length; i++) {
      var l = normalizeLayerConfig(c.layers[i]);
      if (l.layerId) { layers.push(l); }
    }
    var pageSizes = [];
    var ps = c.pageSizes && c.pageSizes.length ? c.pageSizes : [25, 50, 100, 250];
    for (var j = 0; j < ps.length; j++) {
      var n = int(ps[j], 0, 1, 2000);
      if (n && pageSizes.indexOf(n) === -1) { pageSizes.push(n); }
    }
    var pageSize = int(c.pageSize, 50, 1, 2000);
    if (pageSizes.indexOf(pageSize) === -1) {
      pageSizes.push(pageSize);
      pageSizes.sort(function (a, b) { return a - b; });
    }
    return {
      kendo: {
        jqueryUrl: url(k.jqueryUrl, DEFAULT_KENDO.jqueryUrl),
        scriptUrl: url(k.scriptUrl, DEFAULT_KENDO.scriptUrl),
        licenseScriptUrl: url(k.licenseScriptUrl, DEFAULT_KENDO.licenseScriptUrl),
        cssUrls: urlList(k.cssUrls, DEFAULT_KENDO.cssUrls),
        jszipUrl: url(k.jszipUrl, DEFAULT_KENDO.jszipUrl),
        reuseLoaded: bool(k.reuseLoaded, DEFAULT_KENDO.reuseLoaded),
        loadTimeoutMs: int(k.loadTimeoutMs, DEFAULT_KENDO.loadTimeoutMs, 1000, 300000)
      },
      layers: layers,
      autoDetectLayers: bool(c.autoDetectLayers, true),
      pageSize: pageSize,
      pageSizes: pageSizes,
      scrollMode: c.scrollMode === 'virtual' ? 'virtual' : 'paging',
      maxExportRecords: int(c.maxExportRecords, 20000, 1, 1000000),
      clientSortLimit: int(c.clientSortLimit, 5000, 0, 100000),
      maxHighlight: int(c.maxHighlight, 500, 1, 5000),
      zoomScale: int(c.zoomScale, 2400, 0),
      zoomOnRowClick: bool(c.zoomOnRowClick, true),
      syncMapSelection: bool(c.syncMapSelection, true),
      selectOnLayer: bool(c.selectOnLayer, false),
      filterToExtent: bool(c.filterToExtent, false),
      showDomainNames: bool(c.showDomainNames, true),
      dateFormat: str(c.dateFormat, 'yyyy-MM-dd HH:mm') || 'yyyy-MM-dd HH:mm',
      highlightColor: color(c.highlightColor, '#00b4ff'),
      searchDelayMs: int(c.searchDelayMs, 400, 0, 5000),
      extentDelayMs: int(c.extentDelayMs, 500, 0, 5000)
    };
  }

  return {
    DEFAULT_KENDO: DEFAULT_KENDO,
    normalizeConfig: normalizeConfig,
    normalizeLayerConfig: normalizeLayerConfig,
    url: url,
    urlList: urlList
  };
});
