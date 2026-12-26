define([
  'dojo/_base/declare',
  'dojo/_base/lang',
  'dojo/_base/array',
  'dojo/on',
  'jimu/BaseWidgetSetting'
], function (declare, lang, array, on, BaseWidgetSetting) {
  // No 'use strict' in modules made with dojo/_base/declare: this.inherited(arguments) needs sloppy mode.

  var TEXT = ['labelField', 'folderUrlTemplate', 'manifestName', 'endpointUrl', 'extensions', 'includePattern',
    'excludePattern', 'yawFromName', 'prestitchedPattern'];
  var NUMBERS = { clickTolerance: 6, maxImages: 36, hfov: 0, overlapPercent: 20, startYaw: 0, featherPercent: 15,
    outputWidth: 0, maxOutputWidth: 8192, viewerFov: 75, minFov: 30, maxFov: 110, autoRotateSpeed: 3 };
  var CHECKS = ['useMapClick', 'followPopup', 'withCredentials', 'clockwise', 'allowSave', 'autoRotate'];
  var SELECTS = ['listingMode', 'stitchMode', 'projection'];
  var PATTERNS = ['includePattern', 'excludePattern', 'yawFromName', 'prestitchedPattern'];

  /** "from => to" lines to [{ from, to }]. Throws with the bad line. */
  function parseMappings (text) {
    var out = [];
    array.forEach(String(text || '').split(/\r?\n/), function (line) {
      var l = line.trim();
      if (!l) { return; }
      var parts = l.split('=>');
      if (parts.length !== 2 || !parts[0].trim() || !/^https?:\/\//i.test(parts[1].trim())) { throw new Error(l); }
      out.push({ from: parts[0].trim(), to: parts[1].trim() });
    });
    return out;
  }

  return declare([BaseWidgetSetting], {
    baseClass: 'jimu-widget-pano360-setting',

    startup: function () {
      this.inherited(arguments);
      this._listMapLayers();
      this.setConfig(this.config);
    },

    /** Buttons for the web map's feature and map image layers, to add their ids to the layer list. */
    _listMapLayers: function () {
      var map = this.map;
      if (!map) { return; }
      var ids = (map.graphicsLayerIds || []).concat(map.layerIds || []);
      array.forEach(ids, lang.hitch(this, function (id) {
        var layer = map.getLayer(id);
        if (!layer || (!layer.queryFeatures && !layer.layerInfos)) { return; }
        var add = lang.hitch(this, function (value) {
          var current = this.layersNode.value.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; });
          if (current.indexOf(value) < 0) { current.push(value); }
          this.layersNode.value = current.join(', ');
        });
        if (layer.queryFeatures) {
          this._layerButton(layer.name || id, function () { add(id); });
        } else {
          array.forEach(layer.layerInfos, lang.hitch(this, function (info) {
            if (info.subLayerIds) { return; }
            this._layerButton((layer.name || id) + ': ' + info.name, function () { add(id + '/' + info.id); });
          }));
        }
      }));
    },

    _layerButton: function (label, onClick) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      this.own(on(b, 'click', onClick));
      this.layerListNode.appendChild(b);
    },

    setConfig: function (config) {
      var c = config || {};
      this.layersNode.value = (c.layers || []).join(', ');
      array.forEach(TEXT, lang.hitch(this, function (k) { this[k + 'Node'].value = c[k] === undefined || c[k] === null ? '' : c[k]; }));
      for (var k in NUMBERS) {
        if (Object.prototype.hasOwnProperty.call(NUMBERS, k)) {
          this[k + 'Node'].value = c[k] === undefined || c[k] === null || c[k] === '' ? NUMBERS[k] : c[k];
        }
      }
      array.forEach(CHECKS, lang.hitch(this, function (key) {
        var def = key === 'useMapClick' || key === 'followPopup' || key === 'clockwise' || key === 'allowSave';
        this[key + 'Node'].checked = c[key] === undefined ? def : !!c[key];
      }));
      array.forEach(SELECTS, lang.hitch(this, function (key) { if (c[key]) { this[key + 'Node'].value = c[key]; } }));
      this.highlightColorNode.value = /^#[0-9a-f]{6}$/i.test(c.highlightColor || '') ? c.highlightColor : '#e8590c';
      this.pathMappingsNode.value = array.map(c.pathMappings || [], function (m) { return m.from + ' => ' + m.to; }).join('\n');
    },

    getConfig: function () {
      this.errorNode.textContent = '';
      var c = {
        layers: this.layersNode.value.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return s; }),
        highlightColor: this.highlightColorNode.value || '#e8590c'
      };
      array.forEach(TEXT, lang.hitch(this, function (k) { c[k] = this[k + 'Node'].value.trim(); }));
      for (var k in NUMBERS) {
        if (Object.prototype.hasOwnProperty.call(NUMBERS, k)) {
          var n = parseFloat(this[k + 'Node'].value);
          c[k] = isFinite(n) ? n : NUMBERS[k];
        }
      }
      array.forEach(CHECKS, lang.hitch(this, function (key) { c[key] = !!this[key + 'Node'].checked; }));
      array.forEach(SELECTS, lang.hitch(this, function (key) { c[key] = this[key + 'Node'].value; }));
      if (!c.folderUrlTemplate) { return this._fail(this.nls.noTemplate); }
      for (var i = 0; i < PATTERNS.length; i++) {
        var p = c[PATTERNS[i]];
        if (p) {
          try { new RegExp(p, 'i'); } catch (e) { return this._fail(this.nls.badPattern + p); }
        }
      }
      try {
        c.pathMappings = parseMappings(this.pathMappingsNode.value);
      } catch (e) {
        return this._fail(this.nls.badMapping + e.message);
      }
      return c;
    },

    _fail: function (text) {
      this.errorNode.textContent = text;
      return false;
    }
  });
});
