/**
 * Builds the URL of a feature's photo folder from a template and the feature's attributes.
 * Pure functions: no browser, Dojo or ArcGIS code, so they can be tested in Node.
 *
 * Template tokens (field names are matched without regard to case):
 *   {FIELD}       the value, URL-encoded as one path segment ("A/B" becomes "A%2FB")
 *   {FIELD|raw}   the value as a relative path: "\" and "/" both separate folders, each part is encoded,
 *                 "." and ".." are refused
 *   {FIELD|url}   the value is the whole folder location: an http(s) URL, or a UNC / drive path that one of
 *                 the path mappings turns into a URL (e.g. \\gisfs01\photos -> https://gisfs01/photos)
 * Examples:
 *   https://gisweb.example.com/sitephotos/{SITE_ID}/
 *   https://gisweb.example.com/inspections/{YEAR}/{LINE_ID}/{STATION}/
 *   https://gisweb.example.com/photos/{PHOTO_PATH|raw}/
 *   {PHOTO_FOLDER|url}
 */
define([], function () {
  'use strict';

  var TOKEN = /\{([^{}|]+)(?:\|(raw|url))?\}/g;

  function FolderUrlError (code, detail) {
    this.name = 'FolderUrlError';
    this.code = code;
    this.detail = detail || '';
    this.message = code + (detail ? ': ' + detail : '');
  }
  FolderUrlError.prototype = Object.create(Error.prototype);
  FolderUrlError.prototype.constructor = FolderUrlError;

  /** Attribute value by field name, ignoring case. Returns undefined when there is no such field. */
  function fieldValue (attributes, name) {
    if (!attributes) { return undefined; }
    var wanted = String(name).trim();
    if (Object.prototype.hasOwnProperty.call(attributes, wanted)) { return attributes[wanted]; }
    var lower = wanted.toLowerCase();
    for (var key in attributes) {
      if (Object.prototype.hasOwnProperty.call(attributes, key) && key.toLowerCase() === lower) {
        return attributes[key];
      }
    }
    return undefined;
  }

  function isEmpty (v) {
    return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
  }

  function valueToString (v) {
    // Numbers (12345, also 12345 from a double field) print without a decimal point.
    return typeof v === 'number' ? String(v) : String(v).trim();
  }

  /** Encodes each folder of a relative path. Refuses "." and ".." so a value can't leave the base folder. */
  function encodeSegments (path) {
    var parts = String(path).replace(/\\/g, '/').split('/');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (p === '') { continue; }
      if (p === '.' || p === '..') { throw new FolderUrlError('unsafe-path', path); }
      out.push(encodeURIComponent(p));
    }
    return out.join('/');
  }

  function normalizeSlashes (s) {
    return String(s).replace(/\\/g, '/');
  }

  /**
   * Turns a UNC or drive path into a URL with the first matching mapping (longest "from" first).
   * mappings: [{ from: "\\\\gisfs01\\photos", to: "https://gisfs01.example.com/photos" }]
   */
  function mapPath (value, mappings) {
    var v = normalizeSlashes(value).trim();
    var list = (mappings || []).filter(function (m) { return m && m.from && m.to; }).slice();
    list.sort(function (a, b) { return String(b.from).length - String(a.from).length; });
    for (var i = 0; i < list.length; i++) {
      var from = normalizeSlashes(list[i].from).replace(/\/+$/, '');
      if (v.toLowerCase() === from.toLowerCase() || v.toLowerCase().indexOf(from.toLowerCase() + '/') === 0) {
        var rest = v.slice(from.length);
        var base = String(list[i].to).replace(/\/+$/, '');
        var encoded = encodeSegments(rest);
        return encoded ? base + '/' + encoded : base;
      }
    }
    return null;
  }

  function isHttpUrl (s) {
    return /^https?:\/\/[^\/\s?#]+/i.test(String(s));
  }

  /** Splits an http(s) URL into origin and path without the URL class (works in every browser WAB runs in). */
  function splitUrl (url) {
    var m = /^(https?:\/\/[^\/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i.exec(String(url));
    if (!m) { return null; }
    return { origin: m[1], path: m[2] || '/', query: m[3] || '', hash: m[4] || '' };
  }

  /** Makes an http(s) URL typed by a person safe to request: spaces and other unsafe characters encoded once. */
  function cleanUrl (url) {
    var parts = splitUrl(url);
    if (!parts) { throw new FolderUrlError('not-a-url', url); }
    var segs = parts.path.split('/');
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i];
      var decoded = s;
      try { decoded = decodeURIComponent(s); } catch (e) { decoded = s; }
      if (decoded === '..' || decoded === '.') { throw new FolderUrlError('unsafe-path', url); }
      segs[i] = encodeURIComponent(decoded);
    }
    return parts.origin + segs.join('/');
  }

  function withTrailingSlash (url) {
    return /\/$/.test(url) ? url : url + '/';
  }

  /**
   * Folder URL for a feature. Throws FolderUrlError with code:
   *   no-template, missing-field (detail = field name), unsafe-path, not-a-url
   */
  function buildFolderUrl (template, attributes, options) {
    var opts = options || {};
    var tpl = String(template || '').trim();
    if (!tpl) { throw new FolderUrlError('no-template'); }

    var wholeUrlToken = /^\{([^{}|]+)\|url\}\/?$/.exec(tpl);
    if (wholeUrlToken) {
      var raw = fieldValue(attributes, wholeUrlToken[1]);
      if (isEmpty(raw)) { throw new FolderUrlError('missing-field', wholeUrlToken[1].trim()); }
      var str = valueToString(raw);
      var mapped = mapPath(str, opts.pathMappings);
      if (mapped) { return withTrailingSlash(cleanUrl(mapped)); }
      if (isHttpUrl(str)) { return withTrailingSlash(cleanUrl(str)); }
      throw new FolderUrlError('not-a-url', str);
    }

    var missing = null;
    var filled = tpl.replace(TOKEN, function (all, name, modifier) {
      var value = fieldValue(attributes, name);
      if (isEmpty(value)) {
        if (!missing) { missing = name.trim(); }
        return '';
      }
      var s = valueToString(value);
      if (modifier === 'url') {
        // {FIELD|url} is only allowed as the whole template.
        throw new FolderUrlError('url-token-not-alone', name.trim());
      }
      if (modifier === 'raw') { return encodeSegments(s); }
      if (s === '.' || s === '..') { throw new FolderUrlError('unsafe-path', s); }
      return encodeURIComponent(s);
    });
    if (missing) { throw new FolderUrlError('missing-field', missing); }

    var mappedTemplate = mapPath(filled, opts.pathMappings);
    if (mappedTemplate) { filled = mappedTemplate; }
    if (!isHttpUrl(filled)) { throw new FolderUrlError('not-a-url', filled); }
    // The tokens are already encoded; only check the static parts for "..".
    var parts = splitUrl(filled);
    var segs = parts.path.split('/');
    for (var i = 0; i < segs.length; i++) {
      if (segs[i] === '..' || segs[i] === '.') { throw new FolderUrlError('unsafe-path', filled); }
    }
    return withTrailingSlash(parts.origin + parts.path.replace(/ /g, '%20'));
  }

  /** URL of a file inside a folder URL. The name may not contain a slash or be "." / "..". */
  function fileUrl (folderUrl, name) {
    var n = String(name);
    if (!n || /[\/\\]/.test(n) || n === '.' || n === '..') { throw new FolderUrlError('unsafe-path', n); }
    return withTrailingSlash(folderUrl) + encodeURIComponent(n);
  }

  /** Field names used in a template, for the setting page and for outFields. */
  function templateFields (template) {
    var names = [];
    String(template || '').replace(TOKEN, function (all, name) {
      var n = name.trim();
      if (names.indexOf(n) < 0) { names.push(n); }
      return all;
    });
    return names;
  }

  return {
    FolderUrlError: FolderUrlError,
    fieldValue: fieldValue,
    encodeSegments: encodeSegments,
    mapPath: mapPath,
    splitUrl: splitUrl,
    cleanUrl: cleanUrl,
    buildFolderUrl: buildFolderUrl,
    fileUrl: fileUrl,
    templateFields: templateFields
  };
});
