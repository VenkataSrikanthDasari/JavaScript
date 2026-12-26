/*
 * Document Viewer widget: pure helpers (no Dojo, no ArcGIS API).
 * Loads as an AMD module in Web AppBuilder and as a CommonJS module in Node tests.
 * Written in ES5 so the Web AppBuilder Dojo build and older tooling accept it.
 */
(function (factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  }
})(function () {
  'use strict';

  var DEFAULT_SEPARATORS = [';', '|', '\n', '\r'];
  var ALWAYS_BLOCKED = ['javascript:', 'data:', 'vbscript:', 'blob:'];
  var DOC_FIELD_PATTERN = /(url|link|hyperlink|doc|document|file|path|pdf|drawing|dwg)/i;

  var DEFAULTS = {
    layers: [],
    autoDetectLayers: true,
    maxFeatures: 1000,
    pageSize: 1000,
    clickTolerance: 6,
    zoomScale: 2000,
    zoomFactor: 1.5,
    disablePopupWhileOpen: true,
    clickAllLayers: false,
    allowedProtocols: ['https:', 'http:'],
    maxAttachmentRequests: 200,
    showFeaturesWithoutDocuments: false
  };

  var LAYER_DEFAULTS = {
    layerId: '',
    label: '',
    titleField: '',
    documentFields: [],
    linkSeparator: '',
    useAttachments: true,
    where: '1=1'
  };

  function isArray(v) {
    return Object.prototype.toString.call(v) === '[object Array]';
  }

  function trim(s) {
    return String(s).replace(/^\s+|\s+$/g, '');
  }

  function clampInt(value, fallback, min, max) {
    var n = parseInt(value, 10);
    if (isNaN(n)) { return fallback; }
    if (typeof min === 'number' && n < min) { n = min; }
    if (typeof max === 'number' && n > max) { n = max; }
    return n;
  }

  function toFieldList(value) {
    if (isArray(value)) {
      return value.map(trim).filter(function (f) { return f.length > 0; });
    }
    if (typeof value === 'string') {
      return value.split(',').map(trim).filter(function (f) { return f.length > 0; });
    }
    return [];
  }

  /** Fill in defaults and clean up a widget config (from config.json or the setting page). */
  function normalizeConfig(config) {
    var c = config || {};
    var out = {};
    var k;
    for (k in DEFAULTS) {
      if (DEFAULTS.hasOwnProperty(k)) {
        out[k] = c.hasOwnProperty(k) && c[k] !== null && c[k] !== undefined ? c[k] : DEFAULTS[k];
      }
    }
    out.maxFeatures = clampInt(out.maxFeatures, DEFAULTS.maxFeatures, 1, 100000);
    out.pageSize = clampInt(out.pageSize, DEFAULTS.pageSize, 1, 5000);
    out.clickTolerance = clampInt(out.clickTolerance, DEFAULTS.clickTolerance, 0, 50);
    out.zoomScale = clampInt(out.zoomScale, DEFAULTS.zoomScale, 0);
    out.maxAttachmentRequests = clampInt(out.maxAttachmentRequests, DEFAULTS.maxAttachmentRequests, 0);
    var zf = parseFloat(out.zoomFactor);
    out.zoomFactor = isNaN(zf) || zf < 1 ? DEFAULTS.zoomFactor : zf;
    out.allowedProtocols = (isArray(out.allowedProtocols) ? out.allowedProtocols : DEFAULTS.allowedProtocols)
      .map(function (p) {
        p = trim(p).toLowerCase();
        return p.charAt(p.length - 1) === ':' ? p : p + ':';
      })
      .filter(function (p) { return ALWAYS_BLOCKED.indexOf(p) === -1; });
    out.autoDetectLayers = !!out.autoDetectLayers;
    out.disablePopupWhileOpen = !!out.disablePopupWhileOpen;
    out.clickAllLayers = !!out.clickAllLayers;
    out.showFeaturesWithoutDocuments = !!out.showFeaturesWithoutDocuments;
    out.layers = (isArray(c.layers) ? c.layers : [])
      .map(normalizeLayerConfig)
      .filter(function (l) { return l.layerId.length > 0; });
    return out;
  }

  function normalizeLayerConfig(layer) {
    var l = layer || {};
    return {
      layerId: trim(l.layerId || ''),
      label: trim(l.label || ''),
      titleField: trim(l.titleField || ''),
      documentFields: toFieldList(l.documentFields),
      linkSeparator: typeof l.linkSeparator === 'string' ? l.linkSeparator : LAYER_DEFAULTS.linkSeparator,
      useAttachments: l.useAttachments === undefined ? LAYER_DEFAULTS.useAttachments : !!l.useAttachments,
      where: trim(l.where || '') || LAYER_DEFAULTS.where
    };
  }

  /**
   * Split one field value into links. A field may hold several links separated by
   * the configured separator, or by ; | or line breaks when none is set.
   * Commas are not a default separator because they appear inside real URLs.
   */
  function splitLinks(value, separator) {
    if (value === null || value === undefined) { return []; }
    var text = String(value);
    var seps = separator ? [separator] : DEFAULT_SEPARATORS;
    var parts = [text];
    seps.forEach(function (sep) {
      var next = [];
      parts.forEach(function (p) { next = next.concat(p.split(sep)); });
      parts = next;
    });
    return parts.map(trim).filter(function (p) { return p.length > 0; });
  }

  /** Turn a UNC path (\\server\share\file.pdf) into a file:// URL. */
  function uncToFileUrl(path) {
    var rest = path.replace(/^\\\\/, '').replace(/\\/g, '/');
    return 'file://' + encodeURI(rest).replace(/#/g, '%23');
  }

  function protocolOf(url) {
    var m = /^([a-z][a-z0-9+.\-]*:)/i.exec(url);
    return m ? m[1].toLowerCase() : '';
  }

  /**
   * Decide whether a stored value can be shown as a clickable link.
   * Returns { href, linkable, reason }. Values that are not linkable are still
   * listed (as text), so nothing stored on the feature is hidden from the user.
   */
  function resolveLink(raw, allowedProtocols) {
    var allowed = allowedProtocols || DEFAULTS.allowedProtocols;
    var value = trim(raw || '');
    // Strip control characters and whitespace that browsers ignore inside schemes.
    var compact = value.replace(/[\u0000-\u001f\u007f\s]/g, '');
    if (!value) { return { href: '', linkable: false, reason: 'empty' }; }

    if (/^[a-z]:[\\\/]/i.test(value)) {
      return { href: '', linkable: false, reason: 'localPath' };
    }
    var proto = protocolOf(compact);
    if (ALWAYS_BLOCKED.indexOf(proto) !== -1) {
      return { href: '', linkable: false, reason: 'blocked' };
    }
    if (/^\\\\[^\\]/.test(value)) {
      if (allowed.indexOf('file:') === -1) { return { href: '', linkable: false, reason: 'unc' }; }
      return { href: uncToFileUrl(value), linkable: true, reason: '' };
    }
    if (/^\/\//.test(compact)) {
      // Protocol-relative: treat as https.
      return allowed.indexOf('https:') === -1
        ? { href: '', linkable: false, reason: 'protocol' }
        : { href: 'https:' + value, linkable: true, reason: '' };
    }
    if (!proto) {
      if (/^www\./i.test(value)) {
        return allowed.indexOf('https:') === -1
          ? { href: '', linkable: false, reason: 'protocol' }
          : { href: 'https://' + value, linkable: true, reason: '' };
      }
      return { href: '', linkable: false, reason: 'relative' };
    }
    if (allowed.indexOf(proto) === -1) {
      return { href: '', linkable: false, reason: 'protocol' };
    }
    return { href: value, linkable: true, reason: '' };
  }

  /** A readable name for a document: the last path segment, decoded, without the query. */
  function docNameFromUrl(url) {
    if (!url) { return ''; }
    var s = String(url).split('#')[0].split('?')[0];
    s = s.replace(/[\\\/]+$/, '');
    var parts = s.split(/[\\\/]/);
    var last = parts[parts.length - 1] || s;
    try {
      last = decodeURIComponent(last);
    } catch (e) { /* keep as is */ }
    if (/^[a-z][a-z0-9+.\-]*:$/i.test(last) || !last) { return String(url); }
    return last;
  }

  var TYPE_BY_EXT = {
    pdf: 'pdf',
    doc: 'word', docx: 'word', rtf: 'word', odt: 'word', txt: 'text',
    xls: 'excel', xlsx: 'excel', xlsm: 'excel', csv: 'excel', ods: 'excel',
    ppt: 'powerpoint', pptx: 'powerpoint',
    jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', tif: 'image', tiff: 'image', bmp: 'image', webp: 'image',
    dwg: 'cad', dxf: 'cad', dgn: 'cad',
    zip: 'archive', '7z': 'archive', rar: 'archive',
    mp4: 'video', mov: 'video', avi: 'video',
    htm: 'web', html: 'web', aspx: 'web'
  };

  /** Rough document type, used for the icon and the type label. */
  function docType(name, contentType) {
    var ct = (contentType || '').toLowerCase();
    if (ct.indexOf('pdf') !== -1) { return 'pdf'; }
    if (ct.indexOf('image/') === 0) { return 'image'; }
    if (ct.indexOf('video/') === 0) { return 'video'; }
    var m = /\.([a-z0-9]{1,5})$/i.exec(trim(name || ''));
    if (m && TYPE_BY_EXT[m[1].toLowerCase()]) { return TYPE_BY_EXT[m[1].toLowerCase()]; }
    if (/^https?:\/\//i.test(name || '') && !m) { return 'web'; }
    return 'other';
  }

  /** The title shown for a feature in the list. */
  function featureTitle(attributes, titleField, oidField, layerLabel) {
    var a = attributes || {};
    var v = titleField ? a[titleField] : null;
    if (v !== null && v !== undefined && trim(v) !== '') { return trim(v); }
    var oid = oidField ? a[oidField] : null;
    return (layerLabel || 'Feature') + (oid !== null && oid !== undefined ? ' ' + oid : '');
  }

  /** Case-insensitive lookup of an attribute by field name. */
  function getAttribute(attributes, field) {
    if (!attributes || !field) { return undefined; }
    if (attributes.hasOwnProperty(field)) { return attributes[field]; }
    var lower = field.toLowerCase();
    for (var k in attributes) {
      if (attributes.hasOwnProperty(k) && k.toLowerCase() === lower) { return attributes[k]; }
    }
    return undefined;
  }

  /**
   * Build document items for one feature from its link fields.
   * Each item: { key, oid, field, name, href, linkable, reason, source:'field', type }
   */
  function linkItemsForFeature(attributes, oid, layerCfg, allowedProtocols) {
    var items = [];
    var seen = {};
    (layerCfg.documentFields || []).forEach(function (field) {
      splitLinks(getAttribute(attributes, field), layerCfg.linkSeparator).forEach(function (raw) {
        if (seen[raw]) { return; }
        seen[raw] = true;
        var link = resolveLink(raw, allowedProtocols);
        var name = docNameFromUrl(raw);
        items.push({
          key: oid + '|f|' + field + '|' + items.length,
          oid: oid,
          field: field,
          name: name,
          raw: raw,
          href: link.href,
          linkable: link.linkable,
          reason: link.reason,
          source: 'field',
          type: docType(name)
        });
      });
    });
    return items;
  }

  /** REST URL of one attachment. */
  function attachmentUrl(layerUrl, oid, attachmentId) {
    return stripSlash(stripQuery(layerUrl)) + '/' + encodeURIComponent(oid) + '/attachments/' + encodeURIComponent(attachmentId);
  }

  function stripQuery(url) {
    return String(url || '').split('?')[0];
  }

  function stripSlash(url) {
    return String(url || '').replace(/\/+$/, '');
  }

  /** Items for attachments of one feature. */
  function attachmentItems(layerUrl, oid, attachmentInfos, token) {
    return (attachmentInfos || []).map(function (info, i) {
      var name = info.name || ('Attachment ' + info.id);
      return {
        key: oid + '|a|' + info.id,
        oid: oid,
        field: '',
        name: name,
        raw: name,
        href: addToken(attachmentUrl(layerUrl, oid, info.id), token),
        linkable: true,
        reason: '',
        source: 'attachment',
        size: typeof info.size === 'number' ? info.size : null,
        type: docType(name, info.contentType || info.contenttype)
      };
    });
  }

  /**
   * Turn a queryAttachments response into { oid: [attachmentInfo] }.
   * Handles both attachmentGroups (layer /queryAttachments) and a plain
   * attachmentInfos array (per-feature /{oid}/attachments).
   */
  function groupAttachments(response, oidForPlainList) {
    var out = {};
    if (!response) { return out; }
    if (isArray(response.attachmentGroups)) {
      response.attachmentGroups.forEach(function (g) {
        var key = g.parentObjectId !== undefined ? g.parentObjectId : g.parentGlobalId;
        out[key] = (out[key] || []).concat(g.attachmentInfos || []);
      });
    } else if (isArray(response.attachmentInfos) && oidForPlainList !== undefined) {
      out[oidForPlainList] = response.attachmentInfos.slice();
    }
    return out;
  }

  /** Append a token to a URL (for links to secured services opened in a new tab). */
  function addToken(url, token) {
    if (!token) { return url; }
    var hashIdx = url.indexOf('#');
    var hash = hashIdx === -1 ? '' : url.slice(hashIdx);
    var base = hashIdx === -1 ? url : url.slice(0, hashIdx);
    if (/[?&]token=/.test(base)) { return url; }
    return base + (base.indexOf('?') === -1 ? '?' : '&') + 'token=' + encodeURIComponent(token) + hash;
  }

  function chunk(list, size) {
    var out = [];
    var n = Math.max(1, size | 0);
    for (var i = 0; i < list.length; i += n) { out.push(list.slice(i, i + n)); }
    return out;
  }

  /** Keep the items whose document name, field value or feature title contains the text. */
  function filterGroups(groups, text) {
    var q = trim(text || '').toLowerCase();
    if (!q) { return groups; }
    var out = [];
    groups.forEach(function (g) {
      var titleHit = String(g.title || '').toLowerCase().indexOf(q) !== -1;
      var docs = titleHit ? g.items : g.items.filter(function (it) {
        return String(it.name).toLowerCase().indexOf(q) !== -1 ||
          String(it.raw).toLowerCase().indexOf(q) !== -1;
      });
      if (titleHit || docs.length) {
        out.push(shallowCopy(g, { items: docs }));
      }
    });
    return out;
  }

  function shallowCopy(obj, extra) {
    var o = {};
    var k;
    for (k in obj) { if (obj.hasOwnProperty(k)) { o[k] = obj[k]; } }
    for (k in extra) { if (extra.hasOwnProperty(k)) { o[k] = extra[k]; } }
    return o;
  }

  function countItems(groups) {
    var n = 0;
    groups.forEach(function (g) { n += g.items.length; });
    return n;
  }

  /** Sort groups by title (natural order, so P-2 comes before P-10). */
  function sortGroups(groups) {
    return groups.slice().sort(function (a, b) {
      return naturalCompare(String(a.title), String(b.title)) || (a.oid - b.oid);
    });
  }

  function naturalCompare(a, b) {
    var ax = a.toLowerCase().match(/(\d+|\D+)/g) || [];
    var bx = b.toLowerCase().match(/(\d+|\D+)/g) || [];
    for (var i = 0; i < Math.min(ax.length, bx.length); i++) {
      var x = ax[i];
      var y = bx[i];
      if (x === y) { continue; }
      var xn = /^\d/.test(x);
      var yn = /^\d/.test(y);
      if (xn && yn) { return parseInt(x, 10) - parseInt(y, 10) || x.length - y.length; }
      return x < y ? -1 : 1;
    }
    return ax.length - bx.length;
  }

  /**
   * Map extent around a click, tolerancePx screen pixels on each side.
   * resolution = map extent width / map width in pixels.
   */
  function clickExtent(x, y, resolution, tolerancePx) {
    var d = Math.max(0, resolution) * Math.max(0, tolerancePx);
    return { xmin: x - d, ymin: y - d, xmax: x + d, ymax: y + d };
  }

  /**
   * Extent to zoom to for a feature extent. Expands by factor around the center.
   * Zero-width or zero-height extents (points, straight lines along an axis)
   * get at least minSize in that direction.
   */
  function zoomExtent(ext, factor, minSize) {
    var f = factor && factor >= 1 ? factor : 1;
    var cx = (ext.xmin + ext.xmax) / 2;
    var cy = (ext.ymin + ext.ymax) / 2;
    var w = Math.max((ext.xmax - ext.xmin) * f, minSize || 0);
    var h = Math.max((ext.ymax - ext.ymin) * f, minSize || 0);
    return { xmin: cx - w / 2, ymin: cy - h / 2, xmax: cx + w / 2, ymax: cy + h / 2 };
  }

  /** Field names that look like they hold document links (for auto-detected layers). */
  function guessDocumentFields(fields) {
    return (fields || []).filter(function (f) {
      var t = f.type || '';
      var isText = t === 'esriFieldTypeString' || t === 'string';
      return isText && (DOC_FIELD_PATTERN.test(f.name || '') || DOC_FIELD_PATTERN.test(f.alias || ''));
    }).map(function (f) { return f.name; });
  }

  /** A display field to use as the title when none is configured. */
  function guessTitleField(fields, displayField) {
    if (displayField) { return displayField; }
    var names = (fields || []).filter(function (f) {
      return (f.type === 'esriFieldTypeString' || f.type === 'string');
    }).map(function (f) { return f.name; });
    var prefs = [/^name$/i, /line_?name/i, /pipe.*(id|name)/i, /_id$/i, /name/i, /id$/i];
    for (var i = 0; i < prefs.length; i++) {
      for (var j = 0; j < names.length; j++) {
        if (prefs[i].test(names[j])) { return names[j]; }
      }
    }
    return '';
  }

  /** Fields to request from the service. */
  function outFieldsFor(layerCfg, oidField) {
    var list = [];
    function add(f) { if (f && list.indexOf(f) === -1) { list.push(f); } }
    add(oidField);
    add(layerCfg.titleField);
    (layerCfg.documentFields || []).forEach(add);
    return list.length ? list : ['*'];
  }

  /** Combine the widget's where clause with the layer's own filter (definition expression). */
  function combineWhere(where, definitionExpression) {
    var a = trim(where || '');
    var b = trim(definitionExpression || '');
    if (a === '1=1' || a === '1 = 1') { a = ''; }
    if (a && b) { return '(' + a + ') AND (' + b + ')'; }
    return a || b || '1=1';
  }

  function formatSize(bytes) {
    if (typeof bytes !== 'number' || bytes < 0) { return ''; }
    if (bytes < 1024) { return bytes + ' B'; }
    if (bytes < 1024 * 1024) { return (bytes / 1024).toFixed(0) + ' KB'; }
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  /** Fill {placeholders} in an nls string. */
  function format(template, values) {
    return String(template).replace(/\{(\w+)\}/g, function (m, k) {
      return values && values.hasOwnProperty(k) ? values[k] : m;
    });
  }

  return {
    DEFAULTS: DEFAULTS,
    normalizeConfig: normalizeConfig,
    normalizeLayerConfig: normalizeLayerConfig,
    splitLinks: splitLinks,
    resolveLink: resolveLink,
    docNameFromUrl: docNameFromUrl,
    docType: docType,
    featureTitle: featureTitle,
    getAttribute: getAttribute,
    linkItemsForFeature: linkItemsForFeature,
    attachmentUrl: attachmentUrl,
    attachmentItems: attachmentItems,
    groupAttachments: groupAttachments,
    addToken: addToken,
    chunk: chunk,
    filterGroups: filterGroups,
    countItems: countItems,
    sortGroups: sortGroups,
    naturalCompare: naturalCompare,
    clickExtent: clickExtent,
    zoomExtent: zoomExtent,
    guessDocumentFields: guessDocumentFields,
    guessTitleField: guessTitleField,
    outFieldsFor: outFieldsFor,
    combineWhere: combineWhere,
    formatSize: formatSize,
    format: format
  };
});
