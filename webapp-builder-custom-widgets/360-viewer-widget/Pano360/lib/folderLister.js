/**
 * Requests a feature's folder listing from IIS and hands the answer to listing.js.
 * Uses XMLHttpRequest directly (not esri/request): the photo folder is a plain web folder, not an ArcGIS
 * service, and its listing must not be sent through the ArcGIS proxy or get a token added.
 */
define(['dojo/Deferred', './listing'], function (Deferred, listing) {
  'use strict';

  function ListingError (code, detail) {
    this.name = 'ListingError';
    this.code = code;
    this.detail = detail || '';
    this.message = code + (detail ? ': ' + detail : '');
  }
  ListingError.prototype = Object.create(Error.prototype);
  ListingError.prototype.constructor = ListingError;

  /** GET a URL as text. Resolves { status, text, contentType } for any HTTP answer; rejects on network or CORS failure. */
  function getText (url, withCredentials, timeoutMs) {
    var d = new Deferred();
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.withCredentials = !!withCredentials;
    xhr.timeout = timeoutMs || 20000;
    xhr.onload = function () {
      d.resolve({ status: xhr.status, text: xhr.responseText || '', contentType: xhr.getResponseHeader('Content-Type') || '' });
    };
    xhr.onerror = function () { d.reject(new ListingError('network', url)); };
    xhr.ontimeout = function () { d.reject(new ListingError('timeout', url)); };
    try {
      xhr.send();
    } catch (e) {
      d.reject(new ListingError('network', url));
    }
    return d.promise;
  }

  function looksLikeJson (r) {
    return /json/i.test(r.contentType) || /^\s*[\[{]/.test(r.text);
  }

  function fromManifest (folder, opts) {
    var url = folder + encodeURIComponent(opts.manifestName || 'manifest.json');
    return getText(url, opts.withCredentials).then(function (r) {
      if (r.status === 404) { return null; }
      if (r.status === 401 || r.status === 403) { throw new ListingError('forbidden', url); }
      if (r.status < 200 || r.status >= 300) { throw new ListingError('http-' + r.status, url); }
      if (!looksLikeJson(r)) { return null; }
      var m;
      try { m = listing.parseManifest(r.text, folder); } catch (e) { throw new ListingError('bad-manifest', url); }
      return { images: m.images, panorama: m.panorama, defaults: m.defaults, fromManifest: true, source: 'manifest' };
    });
  }

  function fromEndpoint (folder, opts) {
    var url = listing.buildEndpointUrl(opts.endpointUrl, folder);
    return getText(url, opts.withCredentials).then(function (r) {
      if (r.status === 404) { throw new ListingError('not-found', folder); }
      if (r.status === 401 || r.status === 403) { throw new ListingError('forbidden', url); }
      if (r.status < 200 || r.status >= 300) { throw new ListingError('http-' + r.status, url); }
      var files;
      try { files = listing.parseEndpointResponse(r.text, folder); } catch (e) { throw new ListingError('bad-endpoint-answer', url); }
      return { images: files, panorama: null, defaults: {}, fromManifest: false, source: 'endpoint' };
    });
  }

  function fromDirectory (folder, opts) {
    return getText(folder, opts.withCredentials).then(function (r) {
      if (r.status === 404) { throw new ListingError('not-found', folder); }
      // IIS answers 403.14 when directory browsing is off.
      if (r.status === 403) { throw new ListingError('browsing-off', folder); }
      if (r.status === 401) { throw new ListingError('forbidden', folder); }
      if (r.status < 200 || r.status >= 300) { throw new ListingError('http-' + r.status, folder); }
      return {
        images: listing.parseDirectoryListing(r.text, folder),
        panorama: null,
        defaults: {},
        fromManifest: false,
        source: 'directory'
      };
    });
  }

  /**
   * Lists a folder. opts: { mode: 'auto'|'manifest'|'endpoint'|'directory', manifestName, endpointUrl, withCredentials }.
   * Resolves { images, panorama, defaults, fromManifest, source }. Rejects with a ListingError.
   */
  function listFolder (folder, opts) {
    var o = opts || {};
    var mode = o.mode || 'auto';
    if (mode === 'manifest') {
      return fromManifest(folder, o).then(function (res) {
        if (!res) { throw new ListingError('no-manifest', folder); }
        return res;
      });
    }
    if (mode === 'endpoint') { return fromEndpoint(folder, o); }
    if (mode === 'directory') { return fromDirectory(folder, o); }
    // auto: manifest, then the listing service if one is set, then directory browsing.
    return fromManifest(folder, o).then(function (res) {
      if (res) { return res; }
      return o.endpointUrl ? fromEndpoint(folder, o) : fromDirectory(folder, o);
    }, function (err) {
      // A network or CORS error on the manifest will hit the other requests too; don't hide it.
      if (err && (err.code === 'network' || err.code === 'forbidden')) { throw err; }
      return o.endpointUrl ? fromEndpoint(folder, o) : fromDirectory(folder, o);
    });
  }

  return { ListingError: ListingError, getText: getText, listFolder: listFolder };
});
