/**
 * Finds the feature the user clicked (ArcGIS API for JavaScript 3.x, as used by Web AppBuilder 2D) and
 * highlights it. Looks in the layers named in the widget's settings, or in every visible feature layer.
 *
 * A layer entry in the settings can be:
 *   - a layer id in the web map (a feature layer),
 *   - "<map service layer id>/<sub-layer index>" for a sub-layer of a map image (dynamic) layer, or
 *   - the REST URL of a layer (https://.../MapServer/3 or .../FeatureServer/0).
 */
define([
  'dojo/_base/declare',
  'dojo/_base/array',
  'dojo/Deferred',
  'dojo/promise/all',
  'esri/geometry/Extent',
  'esri/tasks/query',
  'esri/tasks/QueryTask',
  'esri/graphic',
  'esri/layers/GraphicsLayer',
  'esri/symbols/SimpleMarkerSymbol',
  'esri/symbols/SimpleLineSymbol',
  'esri/symbols/SimpleFillSymbol',
  'esri/Color'
], function (declare, array, Deferred, all, Extent, Query, QueryTask, Graphic, GraphicsLayer,
  SimpleMarkerSymbol, SimpleLineSymbol, SimpleFillSymbol, Color) {
  // No 'use strict' in modules made with dojo/_base/declare: this.inherited(arguments) needs sloppy mode.

  return declare(null, {
    map: null,
    layers: null,
    tolerance: 6,
    highlightColor: null,
    _highlightLayer: null,

    constructor: function (map, options) {
      var o = options || {};
      this.map = map;
      this.layers = o.layers || [];
      this.tolerance = o.tolerance > 0 ? o.tolerance : 6;
      var c = o.highlightColor || [232, 89, 12];
      this.highlightColor = c;
      this._highlightLayer = new GraphicsLayer({ id: 'pano360-highlight-' + new Date().getTime() });
      map.addLayer(this._highlightLayer);
    },

    /** Targets to query: [{ title, query(q) -> Deferred FeatureSet }], in settings order. */
    _targets: function () {
      var map = this.map;
      var scale = map.getScale();
      var targets = [];
      var self = this;
      var addFeatureLayer = function (layer) {
        if (!layer || !layer.queryFeatures || layer === self._highlightLayer) { return; }
        if (layer.visible === false) { return; }
        if (layer.isVisibleAtScale && !layer.isVisibleAtScale(scale)) { return; }
        targets.push({ title: layer.name || layer.id, layer: layer, query: function (q) { return layer.queryFeatures(q); } });
      };
      var addUrl = function (url, title) {
        var task = new QueryTask(url);
        targets.push({ title: title || url, layer: null, url: url, query: function (q) { return task.execute(q); } });
      };
      if (this.layers.length) {
        array.forEach(this.layers, function (entry) {
          var e = String(entry || '').trim();
          if (!e) { return; }
          if (/^https?:\/\//i.test(e)) { addUrl(e); return; }
          var layer = map.getLayer(e);
          if (layer) { addFeatureLayer(layer); return; }
          var m = /^(.+)\/(\d+)$/.exec(e);
          var parent = m && map.getLayer(m[1]);
          if (parent && parent.url && parent.visible !== false) { addUrl(parent.url.replace(/\/+$/, '') + '/' + m[2], e); }
        });
      } else {
        array.forEach(map.graphicsLayerIds, function (id) { addFeatureLayer(map.getLayer(id)); });
      }
      return targets;
    },

    /** Feature under a map click. Resolves { feature, title } or null. */
    pickAt: function (mapPoint) {
      var map = this.map;
      var d = new Deferred();
      var targets = this._targets();
      if (!targets.length || !mapPoint) { d.resolve(null); return d.promise; }
      var half = this.tolerance * (map.extent.getWidth() / map.width);
      var extent = new Extent(mapPoint.x - half, mapPoint.y - half, mapPoint.x + half, mapPoint.y + half, map.spatialReference);
      var runs = array.map(targets, function (t) {
        var q = new Query();
        q.geometry = extent;
        q.spatialRelationship = Query.SPATIAL_REL_INTERSECTS;
        q.outFields = ['*'];
        q.returnGeometry = true;
        q.outSpatialReference = map.spatialReference;
        var r = new Deferred();
        try {
          t.query(q).then(function (fs) { r.resolve(fs); }, function () { r.resolve(null); });
        } catch (e) {
          r.resolve(null);
        }
        return r.promise;
      });
      all(runs).then(function (sets) {
        for (var i = 0; i < sets.length; i++) {
          var feats = sets[i] && sets[i].features;
          if (feats && feats.length) {
            d.resolve({ feature: feats[0], title: targets[i].title, url: targets[i].url || (targets[i].layer && targets[i].layer.url) });
            return;
          }
        }
        d.resolve(null);
      });
      return d.promise;
    },

    /**
     * All of a feature's attributes. A popup feature may carry only the popup's fields; when a field the folder
     * template needs is missing, fetch the feature again by its object id with every field.
     */
    completeAttributes: function (feature, neededFields, layerUrl) {
      var d = new Deferred();
      var attrs = feature.attributes || {};
      var keys = {};
      for (var k in attrs) { if (Object.prototype.hasOwnProperty.call(attrs, k)) { keys[k.toLowerCase()] = true; } }
      var missing = array.filter(neededFields || [], function (f) { return !keys[String(f).toLowerCase()]; });
      var layer = feature.getLayer ? feature.getLayer() : null;
      var url = layerUrl || (layer && layer.url);
      var oidField = layer && layer.objectIdField;
      if (!missing.length || !url || !oidField || attrs[oidField] === undefined) { d.resolve(attrs); return d.promise; }
      var q = new Query();
      q.objectIds = [attrs[oidField]];
      q.outFields = ['*'];
      q.returnGeometry = false;
      new QueryTask(url).execute(q).then(function (fs) {
        var f = fs && fs.features && fs.features[0];
        d.resolve(f ? f.attributes : attrs);
      }, function () { d.resolve(attrs); });
      return d.promise;
    },

    highlight: function (feature) {
      this.clear();
      if (!feature || !feature.geometry) { return; }
      var c = this.highlightColor;
      var line = new SimpleLineSymbol(SimpleLineSymbol.STYLE_SOLID, new Color([c[0], c[1], c[2], 1]), 3);
      var symbol;
      switch (feature.geometry.type) {
        case 'point':
        case 'multipoint':
          symbol = new SimpleMarkerSymbol(SimpleMarkerSymbol.STYLE_CIRCLE, 16, line, new Color([c[0], c[1], c[2], 0.35]));
          break;
        case 'polyline':
          symbol = line;
          break;
        default:
          symbol = new SimpleFillSymbol(SimpleFillSymbol.STYLE_SOLID, line, new Color([c[0], c[1], c[2], 0.2]));
      }
      this._highlightLayer.add(new Graphic(feature.geometry, symbol));
    },

    clear: function () {
      if (this._highlightLayer) { this._highlightLayer.clear(); }
    },

    destroy: function () {
      if (this._highlightLayer) {
        this.map.removeLayer(this._highlightLayer);
        this._highlightLayer = null;
      }
    }
  });
});
