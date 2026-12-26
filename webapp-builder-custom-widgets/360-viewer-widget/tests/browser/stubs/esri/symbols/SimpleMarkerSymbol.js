// Stand-in for the ArcGIS API for JavaScript 3.x module esri/symbols/SimpleMarkerSymbol (only what the widget uses).
define(['dojo/Deferred'], function (Deferred) {
  function C (a, b, c, d, e) {
    this.args = [a, b, c, d, e];
    this.graphics = [];
  }
  C.prototype.add = function (g) { this.graphics.push(g); };
  C.prototype.clear = function () { this.graphics = []; };
  C.prototype.execute = function () { var d = new Deferred(); d.resolve({ features: [] }); return d.promise; };
  C.STYLE_SOLID = 'solid';
  C.STYLE_CIRCLE = 'circle';
  return C;
});
