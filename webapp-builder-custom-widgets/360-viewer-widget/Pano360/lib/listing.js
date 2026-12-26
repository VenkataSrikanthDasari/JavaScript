/**
 * Reads the list of photos in a feature's folder. Three ways, tried in this order in "auto" mode:
 *   1. manifest  - a manifest.json in the folder (tools/prestitch.py writes one). Works on any static IIS
 *                  site, needs nothing switched on, and can carry each photo's direction.
 *   2. endpoint  - a small listing service (server/iis/list.ashx) that answers with JSON.
 *   3. directory - IIS directory browsing switched on for the photo folder; the HTML page it serves is parsed.
 * Pure functions: parsing, filtering, sorting and choosing what to show. The requests are in folderLister.js.
 */
define(['./folderUrl'], function (folderUrl) {
  'use strict';

  var DEFAULT_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
  var DEFAULT_PRESTITCHED = '(^|[_\\-. ])(pano|panorama|equirect|equirectangular|stitched|360)([_\\-. ]|$)';

  function decodeName (s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }

  function decodeEntities (s) {
    return String(s)
      .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'").replace(/&#(\d+);/g, function (a, n) { return String.fromCharCode(+n); })
      .replace(/&amp;/gi, '&');
  }

  /** Resolves an href from a listing page against the folder URL. Returns null for other origins. */
  function resolveHref (href, folder) {
    var base = folderUrl.splitUrl(folder);
    if (!base) { return null; }
    var h = decodeEntities(href).trim();
    if (!h || h.charAt(0) === '#' || /^(mailto|javascript|data):/i.test(h)) { return null; }
    var path;
    if (/^https?:\/\//i.test(h)) {
      var abs = folderUrl.splitUrl(h);
      if (!abs || abs.origin.toLowerCase() !== base.origin.toLowerCase()) { return null; }
      path = abs.path;
    } else if (h.charAt(0) === '/') {
      path = h.replace(/[?#].*$/, '');
    } else {
      if (h.charAt(0) === '?') { return null; }
      path = base.path.replace(/[^\/]*$/, '') + h.replace(/[?#].*$/, '');
    }
    return base.origin + path;
  }

  /**
   * Files directly inside the folder, from an IIS directory browsing page (also Apache / nginx index pages).
   * Skips "[To Parent Directory]", sub-folders and links to anywhere else. Returns [{ name, url, size }].
   */
  function parseDirectoryListing (html, folder) {
    var folderPath = folderUrl.splitUrl(folder);
    if (!folderPath) { return []; }
    var prefix = decodeName(folderPath.origin + folderPath.path.replace(/[^\/]*$/, ''));
    var prefixLower = prefix.toLowerCase();
    var re = /<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;
    var out = [];
    var seen = {};
    var m;
    var text = String(html || '');
    while ((m = re.exec(text)) !== null) {
      var href = m[1] !== undefined ? m[1] : m[2] !== undefined ? m[2] : m[3];
      var url = resolveHref(href, folder);
      if (!url) { continue; }
      var decoded = decodeName(url);
      if (decoded.toLowerCase().indexOf(prefixLower) !== 0) { continue; }
      var rest = decoded.slice(prefix.length);
      if (!rest || rest.indexOf('/') >= 0) { continue; }
      if (seen[rest.toLowerCase()]) { continue; }
      seen[rest.toLowerCase()] = true;
      // IIS writes the size just before the link: " 12/20/2026  3:41 PM       482114 <A HREF=...".
      var before = text.slice(Math.max(0, m.index - 40), m.index);
      var size = /(\d+)\s*$/.exec(before.replace(/<br\s*\/?>/gi, '\n').split('\n').pop());
      out.push({ name: rest, url: folderUrl.fileUrl(folder, rest), size: size ? +size[1] : null });
    }
    return out;
  }

  function num (v) {
    if (v === null || v === undefined || v === '') { return null; }
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : null;
  }

  var PROJECTIONS = ['rectilinear', 'cylindrical', 'equirect'];

  function projectionOf (v) {
    var p = String(v || '').toLowerCase();
    if (p === 'equirectangular' || p === 'spherical') { p = 'equirect'; }
    if (p === 'perspective' || p === 'pinhole') { p = 'rectilinear'; }
    return PROJECTIONS.indexOf(p) >= 0 ? p : null;
  }

  function safeFileEntry (folder, name) {
    var n = String(name || '').trim();
    if (!n || /[\/\\]/.test(n) || n === '.' || n === '..') { return null; }
    return { name: n, url: folderUrl.fileUrl(folder, n) };
  }

  /**
   * Reads a manifest.json. Accepted shapes:
   *   ["IMG_0001.jpg", "IMG_0002.jpg"]
   *   { "images": ["a.jpg", { "file": "b.jpg", "yaw": 90, "pitch": 0, "hfov": 100 }],
   *     "projection": "rectilinear", "hfov": 100, "startYaw": 0,
   *     "panorama": "pano.jpg"  or  { "file": "pano.jpg", "hfov": 360, "vfov": 120, "yaw": 0 } }
   * File names must be plain names in the same folder. Returns { images, panorama, defaults }.
   */
  function parseManifest (json, folder) {
    var data = json;
    if (typeof json === 'string') {
      data = JSON.parse(json);
    }
    var result = { images: [], panorama: null, defaults: {} };
    var list = Array.isArray(data) ? data : (data && (data.images || data.files || data.photos)) || [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var name = typeof item === 'string' ? item : item && (item.file || item.name);
      var entry = safeFileEntry(folder, name);
      if (!entry) { continue; }
      if (item && typeof item === 'object') {
        entry.yaw = num(item.yaw !== undefined ? item.yaw : item.heading);
        entry.pitch = num(item.pitch);
        entry.hfov = num(item.hfov);
        entry.projection = projectionOf(item.projection);
      }
      result.images.push(entry);
    }
    if (data && !Array.isArray(data)) {
      result.defaults.projection = projectionOf(data.projection);
      result.defaults.hfov = num(data.hfov);
      result.defaults.startYaw = num(data.startYaw);
      var pano = data.panorama;
      var panoName = typeof pano === 'string' ? pano : pano && (pano.file || pano.name);
      var p = safeFileEntry(folder, panoName);
      if (p) {
        p.hfov = pano && typeof pano === 'object' ? num(pano.hfov) : null;
        p.vfov = pano && typeof pano === 'object' ? num(pano.vfov) : null;
        p.yaw = pano && typeof pano === 'object' ? num(pano.yaw) : null;
        result.panorama = p;
      }
    }
    return result;
  }

  /** Reads the listing service's answer: { files: [{ name, size }] } or a plain array of names. */
  function parseEndpointResponse (json, folder) {
    var data = typeof json === 'string' ? JSON.parse(json) : json;
    var list = Array.isArray(data) ? data : (data && data.files) || [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var entry = safeFileEntry(folder, typeof item === 'string' ? item : item && item.name);
      if (!entry) { continue; }
      entry.size = item && typeof item === 'object' ? num(item.size) : null;
      out.push(entry);
    }
    return out;
  }

  /** Listing service URL: {folderPath} is the folder's path on the server, {folderUrl} the whole URL. */
  function buildEndpointUrl (template, folder) {
    var parts = folderUrl.splitUrl(folder);
    if (!parts) { throw new folderUrl.FolderUrlError('not-a-url', folder); }
    return String(template)
      .replace(/\{folderPath\}/g, encodeURIComponent(decodeName(parts.path)))
      .replace(/\{folderUrl\}/g, encodeURIComponent(folder));
  }

  function extensionOf (name) {
    var m = /\.([a-z0-9]+)$/i.exec(String(name));
    return m ? m[1].toLowerCase() : '';
  }

  function toRegExp (pattern) {
    if (!pattern) { return null; }
    try { return new RegExp(pattern, 'i'); } catch (e) { return null; }
  }

  /** Keeps photos: allowed extensions, optional include / exclude patterns (regular expressions, any case). */
  function filterImages (entries, options) {
    var opts = options || {};
    var exts = (opts.extensions && opts.extensions.length ? opts.extensions : DEFAULT_EXTENSIONS)
      .map(function (e) { return String(e).replace(/^\./, '').toLowerCase(); });
    var include = toRegExp(opts.include);
    var exclude = toRegExp(opts.exclude);
    return (entries || []).filter(function (e) {
      if (exts.indexOf(extensionOf(e.name)) < 0) { return false; }
      if (include && !include.test(e.name)) { return false; }
      if (exclude && exclude.test(e.name)) { return false; }
      return true;
    });
  }

  /** Compares names the way people count: IMG_2 before IMG_10. */
  function naturalCompare (a, b) {
    var ax = String(a).toLowerCase().match(/(\d+|\D+)/g) || [];
    var bx = String(b).toLowerCase().match(/(\d+|\D+)/g) || [];
    for (var i = 0; i < Math.min(ax.length, bx.length); i++) {
      var x = ax[i];
      var y = bx[i];
      if (x === y) { continue; }
      var xn = /^\d/.test(x);
      var yn = /^\d/.test(y);
      if (xn && yn) {
        var d = parseInt(x, 10) - parseInt(y, 10);
        if (d !== 0) { return d; }
        if (x.length !== y.length) { return x.length - y.length; }
      } else {
        return x < y ? -1 : 1;
      }
    }
    return ax.length - bx.length;
  }

  function sortByName (entries) {
    return (entries || []).slice().sort(function (a, b) { return naturalCompare(a.name, b.name); });
  }

  /**
   * Direction from a file name, with a pattern whose first group is the yaw in degrees.
   * E.g. pattern "_(\d{1,3})\.jpe?g$" reads 90 from "STA1200_090.jpg". Returns null if it doesn't match.
   */
  function yawFromName (name, pattern) {
    var re = toRegExp(pattern);
    if (!re) { return null; }
    var m = re.exec(String(name));
    if (!m || m[1] === undefined) { return null; }
    var n = parseFloat(m[1]);
    return isFinite(n) ? n : null;
  }

  /** A file in the list that looks already stitched (name contains pano, panorama, 360, ...), or null. */
  function findPrestitched (entries, pattern) {
    var re = toRegExp(pattern || DEFAULT_PRESTITCHED);
    if (!re) { return null; }
    var hits = (entries || []).filter(function (e) { return re.test(e.name.replace(/\.[^.]*$/, '')); });
    return hits.length ? sortByName(hits)[0] : null;
  }

  /**
   * Decides what to show for a folder.
   *   listing: { images: [...entries], panorama: entry|null (from a manifest), defaults: {...} }
   *   options: { mode: 'auto'|'stitch'|'prestitched', extensions, include, exclude, prestitchedPattern,
   *              yawFromName, maxImages }
   * Returns one of:
   *   { kind: 'prestitched', image: entry }       show this one file as the panorama
   *   { kind: 'stitch', images: [entries] }       stitch these, in this order (yaw filled from names if asked)
   *   { kind: 'single', image: entry }            only one photo: show it as it is
   *   { kind: 'empty' }                           no photos
   * plus warnings: ['too-many-images', ...]
   */
  function decide (listing, options) {
    var opts = options || {};
    var mode = opts.mode || 'auto';
    var warnings = [];
    var all = filterImages(listing.images, opts);
    var fromManifest = !!listing.fromManifest;
    // A manifest keeps its own order (it may be the capture order); other listings are sorted by name.
    var images = fromManifest ? all : sortByName(all);

    if (mode !== 'stitch') {
      if (listing.panorama) {
        return { kind: 'prestitched', image: listing.panorama, warnings: warnings };
      }
      var pre = findPrestitched(images, opts.prestitchedPattern);
      if (pre) { return { kind: 'prestitched', image: pre, warnings: warnings }; }
      if (mode === 'prestitched') {
        if (images.length) { return { kind: 'prestitched', image: images[0], warnings: ['no-prestitched-name'] }; }
        return { kind: 'empty', warnings: warnings };
      }
    }

    // Leave out a stitched file when stitching the source photos ourselves.
    if (mode === 'stitch') {
      var preRe = toRegExp(opts.prestitchedPattern || DEFAULT_PRESTITCHED);
      if (preRe) { images = images.filter(function (e) { return !preRe.test(e.name.replace(/\.[^.]*$/, '')); }); }
    }

    if (!images.length) { return { kind: 'empty', warnings: warnings }; }
    if (images.length === 1) { return { kind: 'single', image: images[0], warnings: warnings }; }

    var max = opts.maxImages > 0 ? opts.maxImages : 36;
    if (images.length > max) {
      warnings.push('too-many-images');
      images = images.slice(0, max);
    }
    if (opts.yawFromName) {
      images = images.map(function (e) {
        if (e.yaw !== null && e.yaw !== undefined) { return e; }
        var copy = {};
        for (var k in e) { if (Object.prototype.hasOwnProperty.call(e, k)) { copy[k] = e[k]; } }
        copy.yaw = yawFromName(e.name, opts.yawFromName);
        return copy;
      });
    }
    return { kind: 'stitch', images: images, warnings: warnings };
  }

  return {
    DEFAULT_EXTENSIONS: DEFAULT_EXTENSIONS,
    DEFAULT_PRESTITCHED: DEFAULT_PRESTITCHED,
    resolveHref: resolveHref,
    parseDirectoryListing: parseDirectoryListing,
    parseManifest: parseManifest,
    parseEndpointResponse: parseEndpointResponse,
    buildEndpointUrl: buildEndpointUrl,
    filterImages: filterImages,
    naturalCompare: naturalCompare,
    sortByName: sortByName,
    yawFromName: yawFromName,
    findPrestitched: findPrestitched,
    decide: decide
  };
});
