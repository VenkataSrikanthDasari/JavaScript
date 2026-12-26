/*
 * Works out where to zoom for a set of geometries (plain JSON shapes as the
 * ArcGIS API returns them: points, multipoints, polylines, polygons, extents).
 *
 * Pure module: no Dojo, jimu or esri code.
 */
define([], function () {

  function extentOf(g) {
    if (!g) { return null; }
    var xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
    function add(x, y) {
      if (typeof x !== 'number' || typeof y !== 'number' || isNaN(x) || isNaN(y)) { return; }
      if (x < xmin) { xmin = x; }
      if (y < ymin) { ymin = y; }
      if (x > xmax) { xmax = x; }
      if (y > ymax) { ymax = y; }
    }
    function addPaths(paths) {
      for (var i = 0; i < (paths || []).length; i++) {
        for (var j = 0; j < paths[i].length; j++) { add(paths[i][j][0], paths[i][j][1]); }
      }
    }
    if (typeof g.xmin === 'number' && typeof g.xmax === 'number') {
      add(g.xmin, g.ymin); add(g.xmax, g.ymax);
    } else if (typeof g.x === 'number') {
      add(g.x, g.y);
    } else if (g.points) {
      addPaths([g.points]);
    } else if (g.paths) {
      addPaths(g.paths);
    } else if (g.rings) {
      addPaths(g.rings);
    }
    if (xmin === Infinity) { return null; }
    return { xmin: xmin, ymin: ymin, xmax: xmax, ymax: ymax };
  }

  function unionExtents(list) {
    var out = null;
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e) { continue; }
      if (!out) {
        out = { xmin: e.xmin, ymin: e.ymin, xmax: e.xmax, ymax: e.ymax };
      } else {
        out.xmin = Math.min(out.xmin, e.xmin);
        out.ymin = Math.min(out.ymin, e.ymin);
        out.xmax = Math.max(out.xmax, e.xmax);
        out.ymax = Math.max(out.ymax, e.ymax);
      }
    }
    return out;
  }

  /**
   * What the map should do to show these geometries:
   * - { kind: 'point', x, y, scale }  one spot (a point, or shapes that collapse to one):
   *   center there and zoom in to opts.zoomScale if the map is further out.
   * - { kind: 'extent', xmin, ymin, xmax, ymax }  everything else, grown by
   *   opts.expandFactor (1.5 by default) so the shapes aren't on the map edge.
   * - null  nothing to zoom to.
   */
  function zoomPlan(geometries, opts) {
    var o = opts || {};
    var exts = [];
    for (var i = 0; i < (geometries || []).length; i++) { exts.push(extentOf(geometries[i])); }
    var u = unionExtents(exts);
    if (!u) { return null; }
    var w = u.xmax - u.xmin;
    var h = u.ymax - u.ymin;
    if (w === 0 && h === 0) {
      return { kind: 'point', x: u.xmin, y: u.ymin, scale: o.zoomScale || 0 };
    }
    var f = o.expandFactor || 1.5;
    var cx = (u.xmin + u.xmax) / 2;
    var cy = (u.ymin + u.ymax) / 2;
    // A straight north-south or east-west line has no width or height; give it some.
    var hw = Math.max(w, h * 0.1) * f / 2;
    var hh = Math.max(h, w * 0.1) * f / 2;
    return { kind: 'extent', xmin: cx - hw, ymin: cy - hh, xmax: cx + hw, ymax: cy + hh };
  }

  /** Geometry type name the highlight symbol depends on. */
  function shapeKind(g) {
    if (!g) { return ''; }
    if (g.rings || g.type === 'polygon' || g.type === 'extent' || typeof g.xmin === 'number') { return 'polygon'; }
    if (g.paths || g.type === 'polyline') { return 'polyline'; }
    if (g.points || g.type === 'multipoint') { return 'point'; }
    if (typeof g.x === 'number' || g.type === 'point') { return 'point'; }
    return '';
  }

  /**
   * maxAllowableOffset for highlight geometries: about one screen pixel at the
   * current map scale, so long pipelines come back generalized and small.
   */
  function pixelOffset(mapExtent, mapWidthPx) {
    if (!mapExtent || !mapWidthPx) { return 0; }
    var w = mapExtent.xmax - mapExtent.xmin;
    return w > 0 ? w / mapWidthPx : 0;
  }

  return {
    extentOf: extentOf,
    unionExtents: unionExtents,
    zoomPlan: zoomPlan,
    shapeKind: shapeKind,
    pixelOffset: pixelOffset
  };
});
