/**
 * 360 Photo Viewer for Web AppBuilder (Developer Edition, 2D, ArcGIS API for JavaScript 3.x).
 *
 * Click a feature on the map (or open it in the popup). The widget works out the feature's photo folder on
 * the IIS server from a URL template and the feature's attributes, lists the photos there, and either
 *   - shows a panorama that is already stitched (a file named like pano.jpg, or one a manifest names), or
 *   - stitches the photos in the browser from their directions (even steps round the circle, or the
 *     directions in a manifest or the file names),
 * and shows the result in a WebGL 360 viewer: drag, pinch, wheel, keys, full screen.
 */
define([
  'dojo/_base/declare',
  'dojo/_base/lang',
  'dojo/on',
  'dojo/dom-class',
  'jimu/BaseWidget',
  './lib/viewMath',
  './lib/folderUrl',
  './lib/listing',
  './lib/stitchPlan',
  './lib/folderLister',
  './lib/imageLoader',
  './lib/stitcher',
  './lib/panoRenderer',
  './lib/featurePicker'
], function (declare, lang, on, domClass, BaseWidget, viewMath, folderUrl, listing, stitchPlan, folderLister,
  imageLoader, stitcher, PanoRenderer, FeaturePicker) {
  // No 'use strict' in modules made with dojo/_base/declare: this.inherited(arguments) needs sloppy mode.

  var DEFAULT_CONFIG = {
    layers: [],
    useMapClick: true,
    followPopup: true,
    clickTolerance: 6,
    labelField: '',
    highlightColor: '#e8590c',
    folderUrlTemplate: '',
    pathMappings: [],
    listingMode: 'auto',
    manifestName: 'manifest.json',
    endpointUrl: '',
    withCredentials: false,
    extensions: 'jpg,jpeg,png,webp',
    includePattern: '',
    excludePattern: '',
    yawFromName: '',
    maxImages: 36,
    stitchMode: 'auto',
    prestitchedPattern: '',
    projection: 'rectilinear',
    hfov: 0,
    overlapPercent: 20,
    startYaw: 0,
    clockwise: true,
    featherPercent: 15,
    outputWidth: 0,
    maxOutputWidth: 8192,
    allowSave: true,
    viewerFov: 75,
    minFov: 30,
    maxFov: 110,
    autoRotate: false,
    autoRotateSpeed: 3
  };
  var CACHE_SIZE = 2;
  var SUBST = /\$\{([^\}]+)\}/g;

  function hexToRgb (hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(hex || ''));
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [232, 89, 12];
  }

  function toList (v) {
    if (Array.isArray(v)) { return v; }
    return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  }

  return declare([BaseWidget], {
    baseClass: 'jimu-widget-pano360',
    name: 'Pano360',

    postCreate: function () {
      this.inherited(arguments);
      this.cfg = lang.mixin({}, DEFAULT_CONFIG, this.config || {});
      this._limits = viewMath.normalizeFovLimits(+this.cfg.minFov, +this.cfg.maxFov);
      this._home = { yaw: 0, pitch: 0, fov: viewMath.clampFov(+this.cfg.viewerFov, this._limits) };
      this._view = lang.mixin({}, this._home);
      this._token = 0;        // bumped when a new folder starts loading; late results of older loads are dropped
      this._clickReq = 0;
      this._featureReq = 0;
      this._activeFolder = null; // folder loading or shown
      this._cache = [];
      this._pointers = {};
      this._pinch = null;
      this._frame = null;
      this._lastTime = 0;
      this._userMoved = false;
      this._current = null; // { folder, source, crop, kind, info }
      this._mapHandles = [];

      try {
        this._renderer = new PanoRenderer(this.canvasNode);
        this._renderer.onContextRestored = lang.hitch(this, this._requestDraw);
      } catch (e) {
        this._renderer = null;
        this._showMessage(this._error('webgl-unavailable'));
      }
      this._picker = new FeaturePicker(this.map, {
        layers: toList(this.cfg.layers),
        tolerance: +this.cfg.clickTolerance,
        highlightColor: hexToRgb(this.cfg.highlightColor)
      });
      this._wireViewer();
      this._updateButtons();
    },

    onOpen: function () {
      var map = this.map;
      if (this.cfg.useMapClick) {
        this._mapHandles.push(map.on('click', lang.hitch(this, this._onMapClick)));
      }
      if (this.cfg.followPopup && map.infoWindow && map.infoWindow.on) {
        this._mapHandles.push(map.infoWindow.on('selection-change', lang.hitch(this, this._onPopupSelection)));
      }
      this._requestDraw();
    },

    onClose: function () {
      this._removeMapHandles();
      this._token++; // drop work still running for the last feature
      this._clickReq++;
      this._featureReq++;
      this._activeFolder = this._current ? this._current.folder : null;
      this._stopFrame();
      if (this._picker) { this._picker.clear(); }
    },

    resize: function () {
      this._requestDraw();
    },

    destroy: function () {
      this._removeMapHandles();
      this._stopFrame();
      if (this._renderer) { this._renderer.destroy(); }
      if (this._picker) { this._picker.destroy(); }
      this._cache = [];
      this.inherited(arguments);
    },

    _removeMapHandles: function () {
      for (var i = 0; i < this._mapHandles.length; i++) { this._mapHandles[i].remove(); }
      this._mapHandles = [];
    },

    /* ---------------- choosing a feature ---------------- */

    _onMapClick: function (evt) {
      if (!evt || !evt.mapPoint) { return; }
      var req = ++this._clickReq;
      var loading = this._activeFolder && !this._current;
      if (!loading) { this._showMessage(this.nls.searching); }
      this._picker.pickAt(evt.mapPoint).then(lang.hitch(this, function (hit) {
        if (req !== this._clickReq) { return; }
        if (!hit) {
          // The popup may still pick a feature (map image layers); only say "nothing here" if nothing else is shown.
          if (this._current) { this._hideMessage(); } else if (!loading) { this._showMessage(this.nls.nothingHere); }
          return;
        }
        this._showFeature(hit.feature, hit.title, hit.url);
      }));
    },

    _onPopupSelection: function () {
      var feature = this.map.infoWindow.getSelectedFeature && this.map.infoWindow.getSelectedFeature();
      if (!feature) { return; }
      var layer = feature.getLayer ? feature.getLayer() : null;
      this._showFeature(feature, layer ? (layer.name || layer.id) : '', layer && layer.url);
    },

    _featureLabel: function (attrs, layerTitle) {
      var cfg = this.cfg;
      if (cfg.labelField) {
        var v = folderUrl.fieldValue(attrs, cfg.labelField);
        if (v !== undefined && v !== null && v !== '') { return String(v); }
      }
      var oid = folderUrl.fieldValue(attrs, 'OBJECTID');
      return (layerTitle || '') + (oid !== undefined ? ' ' + oid : '');
    },

    _showFeature: function (feature, layerTitle, layerUrl) {
      var req = ++this._featureReq;
      var cfg = this.cfg;
      this._picker.highlight(feature);
      var needed = folderUrl.templateFields(cfg.folderUrlTemplate);
      if (cfg.labelField) { needed.push(cfg.labelField); }
      this._picker.completeAttributes(feature, needed, layerUrl).then(lang.hitch(this, function (attrs) {
        if (req !== this._featureReq) { return; }
        var label = this._featureLabel(attrs, layerTitle);
        var folder;
        try {
          folder = folderUrl.buildFolderUrl(cfg.folderUrlTemplate, attrs, { pathMappings: cfg.pathMappings });
        } catch (e) {
          this._token++;
          this._activeFolder = null;
          this._setHeader(label, '');
          this._clearImage();
          this._showMessage(this._error(e.code || 'generic', e.detail || e.message));
          return;
        }
        this._setHeader(label, folder);
        // The map click and the popup often report the same feature: keep the load already running.
        if (folder === this._activeFolder) {
          if (this._current) { this._hideMessage(); }
          return;
        }
        var token = ++this._token;
        this._activeFolder = folder;
        var cached = this._fromCache(folder);
        if (cached) { this._present(cached); return; }
        this._loadFolder(folder, token);
      }));
    },

    /* ---------------- reading the folder ---------------- */

    _loadFolder: function (folder, token) {
      var cfg = this.cfg;
      this._clearImage();
      this._setFooter(null);
      this._showMessage(this.nls.listing);
      folderLister.listFolder(folder, {
        mode: cfg.listingMode,
        manifestName: cfg.manifestName,
        endpointUrl: cfg.endpointUrl,
        withCredentials: cfg.withCredentials
      }).then(lang.hitch(this, function (list) {
        if (token !== this._token) { return; }
        var decision = listing.decide(list, {
          mode: cfg.stitchMode,
          extensions: toList(cfg.extensions),
          include: cfg.includePattern,
          exclude: cfg.excludePattern,
          prestitchedPattern: cfg.prestitchedPattern,
          yawFromName: cfg.yawFromName,
          maxImages: +cfg.maxImages
        });
        var base = { folder: folder, listedBy: list.source, warnings: decision.warnings || [] };
        if (decision.kind === 'empty') {
          this._activeFolder = null;
          this._showMessage(this._error('empty'));
          this._setFooter(lang.mixin(base, { info: '' }));
          return;
        }
        if (decision.kind === 'prestitched' || decision.kind === 'single') {
          this._loadSingle(decision, base, token);
          return;
        }
        this._stitch(decision.images, list.defaults || {}, base, token);
      }), lang.hitch(this, function (err) {
        if (token !== this._token) { return; }
        this._activeFolder = null;
        this._showMessage(this._error(err && err.code ? err.code : 'generic', err && (err.detail || err.message)));
        this._setFooter({ folder: folder, warnings: [], info: '' });
      }));
    },

    _loadSingle: function (decision, base, token) {
      var cfg = this.cfg;
      var entry = decision.image;
      this._showMessage(this.nls.loadingPano);
      imageLoader.loadImage(entry.url, cfg.withCredentials).then(lang.hitch(this, function (img) {
        if (token !== this._token) { return; }
        var placed = stitchPlan.panoramaCrop(img.naturalWidth, img.naturalHeight, { hfov: entry.hfov, vfov: entry.vfov, yaw: entry.yaw });
        var tex = imageLoader.forTexture(img, this._renderer ? this._renderer.maxTextureSize() : 4096);
        var info = lang.replace(decision.kind === 'single' ? this.nls.singleInfo : this.nls.prestitchedInfo, { name: entry.name }, SUBST);
        var item = lang.mixin(base, {
          kind: decision.kind,
          source: tex.source,
          crop: placed.crop,
          info: info,
          warnings: base.warnings.concat(placed.warnings),
          savable: false
        });
        this._remember(item);
        this._present(item);
      }), lang.hitch(this, function (err) {
        if (token !== this._token) { return; }
        this._activeFolder = null;
        this._showMessage(this._error(err && err.code ? err.code : 'image-failed'));
      }));
    },

    _stitch: function (images, defaults, base, token) {
      var cfg = this.cfg;
      var self = this;
      var count = images.length;
      var settings = {
        projection: defaults.projection || cfg.projection,
        hfov: defaults.hfov || +cfg.hfov,
        overlapPercent: +cfg.overlapPercent,
        startYaw: defaults.startYaw !== null && defaults.startYaw !== undefined ? defaults.startYaw : +cfg.startYaw,
        clockwise: cfg.clockwise !== false,
        featherPercent: +cfg.featherPercent,
        outputWidth: +cfg.outputWidth,
        maxOutputWidth: +cfg.maxOutputWidth,
        maxTextureSize: this._renderer ? this._renderer.maxTextureSize() : 4096
      };
      this._showProgress(0);
      stitcher.run(images, settings, {
        withCredentials: cfg.withCredentials,
        isCancelled: function () { return token !== self._token; },
        onProgress: function (phase, done, total) {
          if (token !== self._token) { return; }
          if (phase === 'loading') {
            self._showMessage(lang.replace(self.nls.loadingPhotos, { done: done, total: total }, SUBST), true);
            self._showProgress(done / total * 0.4);
          } else {
            var pct = Math.round(done / Math.max(1, total) * 100);
            self._showMessage(lang.replace(self.nls.stitching, { count: count, percent: pct }, SUBST), true);
            self._showProgress(0.4 + done / Math.max(1, total) * 0.6);
          }
        }
      }).then(function (res) {
        if (token !== self._token) { return; }
        var warnings = base.warnings.concat(res.warnings);
        var item = lang.mixin(base, {
          kind: 'stitch',
          source: res.canvas,
          crop: res.crop,
          info: lang.replace(self.nls.stitchedInfo, { count: count - res.failed.length }, SUBST),
          warnings: warnings,
          failed: res.failed,
          savable: true
        });
        self._remember(item);
        self._present(item);
      }, function (err) {
        if (token !== self._token || (err && err.message === 'cancelled')) { return; }
        self._activeFolder = null;
        self._showMessage(self._error(err && err.code ? err.code : 'generic', err && (err.detail || err.message)));
      });
    },

    /* ---------------- showing ---------------- */

    _present: function (item) {
      this._current = item;
      if (!this._renderer) { return; }
      try {
        this._renderer.setImage(item.source, item.crop);
      } catch (e) {
        this._showMessage(this._error('generic', e.message));
        return;
      }
      this._view = lang.mixin({}, this._home);
      this._userMoved = false;
      this._hideMessage();
      this._setFooter(item);
      this._updateButtons();
      this._requestDraw();
    },

    _clearImage: function () {
      this._current = null;
      if (this._renderer) { this._renderer.clearImage(); }
      this._updateButtons();
      this._requestDraw();
    },

    _remember: function (item) {
      this._cache = this._cache.filter(function (c) { return c.folder !== item.folder; });
      this._cache.unshift(item);
      if (this._cache.length > CACHE_SIZE) { this._cache.length = CACHE_SIZE; }
    },

    _fromCache: function (folder) {
      for (var i = 0; i < this._cache.length; i++) { if (this._cache[i].folder === folder) { return this._cache[i]; } }
      return null;
    },

    _error: function (code, detail) {
      var text = this.nls.errors[code] || this.nls.errors.generic;
      return lang.replace(text, { detail: detail || code }, SUBST);
    },

    _showMessage: function (text, keepProgress) {
      this.messageNode.textContent = text;
      domClass.remove(this.overlayNode, 'pano360-hidden');
      if (!keepProgress) { domClass.remove(this.progressWrap, 'pano360-show'); }
    },

    _hideMessage: function () {
      domClass.add(this.overlayNode, 'pano360-hidden');
      domClass.remove(this.progressWrap, 'pano360-show');
    },

    _showProgress: function (fraction) {
      domClass.add(this.progressWrap, 'pano360-show');
      this.progressBar.style.width = Math.round(Math.max(0, Math.min(1, fraction)) * 100) + '%';
    },

    _setHeader: function (title, folder) {
      this.titleNode.textContent = title || '';
      this.subNode.textContent = folder ? decodeURI(folder) : '';
      this.subNode.title = folder || '';
    },

    _setFooter: function (item) {
      var node = this.footerNode;
      node.innerHTML = '';
      if (!item) { return; }
      var nls = this.nls;
      var line = document.createElement('div');
      var text = item.info || '';
      if (item.listedBy && nls.listedBy[item.listedBy]) { text += (text ? ', ' : '') + nls.listedBy[item.listedBy]; }
      if (text) { line.appendChild(document.createTextNode(text + '. ')); }
      if (item.folder) {
        var a = document.createElement('a');
        a.href = item.folder;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = nls.folderLink;
        line.appendChild(a);
      }
      node.appendChild(line);
      var cfg = this.cfg;
      (item.warnings || []).forEach(function (w) {
        var t = nls.warnings[w];
        if (!t) { return; }
        var div = document.createElement('div');
        div.className = 'pano360-warning';
        div.textContent = lang.replace(t, { max: cfg.maxImages, names: (item.failed || []).join(', ') }, SUBST);
        node.appendChild(div);
      });
    },

    _updateButtons: function () {
      var has = !!(this._current && this._renderer);
      this.zoomInBtn.disabled = this.zoomOutBtn.disabled = this.resetBtn.disabled = !has;
      var canFull = !!(this.stageNode.requestFullscreen || this.stageNode.webkitRequestFullscreen);
      domClass.toggle(this.fullscreenBtn, 'pano360-hidden', !canFull);
      domClass.toggle(this.saveBtn, 'pano360-hidden', !this.cfg.allowSave);
      this.saveBtn.disabled = !(has && this._current.savable);
    },

    /* ---------------- viewer interaction ---------------- */

    _wireViewer: function () {
      var stage = this.stageNode;
      this.own(
        on(stage, 'pointerdown', lang.hitch(this, this._onPointerDown)),
        on(stage, 'pointermove', lang.hitch(this, this._onPointerMove)),
        on(stage, 'pointerup', lang.hitch(this, this._onPointerUp)),
        on(stage, 'pointercancel', lang.hitch(this, this._onPointerUp)),
        on(stage, 'wheel', lang.hitch(this, function (e) {
          if (!this._current) { return; }
          e.preventDefault();
          this._setView(viewMath.applyZoom(this._view, viewMath.wheelFactor(e.deltaY, e.deltaMode), this._limits));
        })),
        on(stage, 'dblclick', lang.hitch(this, function () { this._setView(this._home); })),
        on(stage, 'keydown', lang.hitch(this, function (e) {
          if (!this._current) { return; }
          var next = viewMath.applyKey(this._view, e.key, this._limits, this._home, e.shiftKey);
          if (next) { e.preventDefault(); this._setView(next); }
        })),
        on(this.zoomInBtn, 'click', lang.hitch(this, function () { this._setView(viewMath.applyZoom(this._view, 0.8, this._limits)); })),
        on(this.zoomOutBtn, 'click', lang.hitch(this, function () { this._setView(viewMath.applyZoom(this._view, 1.25, this._limits)); })),
        on(this.resetBtn, 'click', lang.hitch(this, function () { this._setView(this._home); })),
        on(this.fullscreenBtn, 'click', lang.hitch(this, this._toggleFullscreen)),
        on(this.saveBtn, 'click', lang.hitch(this, this._savePanorama)),
        on(document, 'fullscreenchange', lang.hitch(this, this._requestDraw)),
        on(document, 'webkitfullscreenchange', lang.hitch(this, this._requestDraw))
      );
    },

    _onPointerDown: function (e) {
      if (!this._current || e.target.tagName === 'BUTTON') { return; }
      try { this.stageNode.setPointerCapture(e.pointerId); } catch (err) { /* not supported */ }
      this._pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      this.canvasNode.style.cursor = 'grabbing';
      this.stageNode.focus();
    },

    _onPointerMove: function (e) {
      var prev = this._pointers[e.pointerId];
      if (!prev) { return; }
      this._pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(this._pointers);
      if (ids.length >= 2) {
        var a = this._pointers[ids[0]];
        var b = this._pointers[ids[1]];
        var dist = Math.sqrt(Math.pow(a.x - b.x, 2) + Math.pow(a.y - b.y, 2));
        if (this._pinch) {
          this._setView(viewMath.applyZoom(this._view, this._pinch / Math.max(1, dist), this._limits));
        }
        this._pinch = dist;
        return;
      }
      this._setView(viewMath.applyDrag(this._view, e.clientX - prev.x, e.clientY - prev.y, this.stageNode.clientHeight));
    },

    _onPointerUp: function (e) {
      delete this._pointers[e.pointerId];
      if (Object.keys(this._pointers).length < 2) { this._pinch = null; }
      if (!Object.keys(this._pointers).length) { this.canvasNode.style.cursor = 'grab'; }
    },

    _setView: function (v) {
      this._view = viewMath.normalizeView(v, this._limits);
      this._userMoved = true;
      this._requestDraw();
    },

    _toggleFullscreen: function () {
      var doc = document;
      var stage = this.stageNode;
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        (doc.exitFullscreen || doc.webkitExitFullscreen).call(doc);
      } else {
        (stage.requestFullscreen || stage.webkitRequestFullscreen).call(stage);
      }
    },

    _savePanorama: function () {
      var item = this._current;
      if (!item || !item.savable || !item.source.toBlob) { return; }
      var name = (decodeURIComponent(item.folder.replace(/\/+$/, '').split('/').pop() || 'panorama') + '_pano.jpg')
        .replace(/[\\\/:*?"<>|]/g, '_');
      var footer = this.footerNode;
      var hint = this.nls.saveHint;
      item.source.toBlob(function (blob) {
        if (!blob) { return; }
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        var div = document.createElement('div');
        div.textContent = hint;
        footer.appendChild(div);
      }, 'image/jpeg', 0.92);
    },

    /* ---------------- drawing ---------------- */

    _requestDraw: function () {
      if (!this._renderer || this._frame !== null) { return; }
      this._frame = window.requestAnimationFrame(lang.hitch(this, this._draw));
    },

    _stopFrame: function () {
      if (this._frame !== null) { window.cancelAnimationFrame(this._frame); }
      this._frame = null;
    },

    _draw: function (time) {
      this._frame = null;
      if (!this._renderer) { return; }
      var turning = this.cfg.autoRotate && !this._userMoved && this._current;
      if (turning && this._lastTime) {
        this._view = viewMath.applyAutoRotate(this._view, +this.cfg.autoRotateSpeed, time - this._lastTime);
      }
      this._lastTime = time;
      this._renderer.render(this._view);
      if (turning) { this._requestDraw(); }
    }
  });
});
