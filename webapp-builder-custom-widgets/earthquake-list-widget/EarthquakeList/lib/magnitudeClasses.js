/*
 * Magnitude classes for the Earthquake List widget: which class a magnitude
 * falls in, the list icon for it (an inline SVG circle sized and colored by
 * class, with the magnitude written inside), the legend counts and the class
 * breaks for the map renderer.
 *
 * A class list is ordered by its upper bound. A magnitude belongs to the first
 * class whose `max` is greater than it; the last class has no `max` and takes
 * everything above. So the default breaks 3, 4.5, 6, 7 give:
 *   M < 3, 3 <= M < 4.5, 4.5 <= M < 6, 6 <= M < 7, M >= 7.
 *
 * Pure module: no Dojo, jimu or Esri dependencies. ES5.
 */
define([], function () {

  var DEFAULT_CLASSES = [
    { label: 'Minor', max: 3, color: '#4daf4a', size: 18 },
    { label: 'Light', max: 4.5, color: '#f2c200', size: 22 },
    { label: 'Moderate', max: 6, color: '#ff8c1a', size: 26 },
    { label: 'Strong', max: 7, color: '#e8471c', size: 30 },
    { label: 'Major', max: null, color: '#b3001b', size: 34 }
  ];

  var UNKNOWN_CLASS = { key: 'unknown', label: 'Unknown', min: null, max: null, color: '#9e9e9e', size: 18 };

  var MIN_SIZE = 10;
  var MAX_SIZE = 48;

  function isHexColor(s) {
    return typeof s === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s.trim());
  }

  function toNumber(v) {
    if (v === null || v === undefined || v === '') { return null; }
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return isFinite(n) ? n : null;
  }

  function expandHex(hex) {
    var h = hex.trim().toLowerCase();
    if (h.length === 4) { h = '#' + h[1] + h[1] + h[2] + h[2] + h[3] + h[3]; }
    return h;
  }

  /**
   * Cleans a class list from config: drops entries without a usable bound,
   * sorts by `max`, removes duplicate bounds, keeps exactly one open-ended top
   * class, fixes colors and sizes, and adds `key` and `min` to each class.
   * Falls back to the default classes when nothing usable is left.
   */
  function normalizeClasses(list) {
    var src = Array.isArray(list) ? list : [];
    var bounded = [];
    var top = null;
    for (var i = 0; i < src.length; i++) {
      var c = src[i] || {};
      var max = toNumber(c.max);
      var cls = {
        label: c.label !== undefined && c.label !== null && String(c.label).trim() ? String(c.label).trim() : '',
        max: max,
        color: isHexColor(c.color) ? expandHex(c.color) : null,
        size: toNumber(c.size)
      };
      if (max === null) { if (!top) { top = cls; } } else { bounded.push(cls); }
    }
    bounded.sort(function (a, b) { return a.max - b.max; });
    var unique = [];
    for (var j = 0; j < bounded.length; j++) {
      if (!unique.length || unique[unique.length - 1].max !== bounded[j].max) { unique.push(bounded[j]); }
    }
    if (!unique.length && !top) { return normalizeClasses(DEFAULT_CLASSES); }
    if (!top) { top = { label: '', max: null, color: null, size: null }; }
    var all = unique.concat([top]);
    var lastSize = MIN_SIZE + 6;
    for (var k = 0; k < all.length; k++) {
      var d = DEFAULT_CLASSES[Math.min(k, DEFAULT_CLASSES.length - 1)];
      var cur = all[k];
      cur.key = 'c' + k;
      cur.min = k === 0 ? null : all[k - 1].max;
      if (!cur.color) { cur.color = d.color; }
      if (cur.size === null) { cur.size = Math.max(lastSize + 2, d.size); }
      cur.size = Math.max(MIN_SIZE, Math.min(MAX_SIZE, Math.round(cur.size)));
      lastSize = cur.size;
      if (!cur.label) { cur.label = rangeLabel(cur); }
    }
    return all;
  }

  function fmtMag(n) {
    return (Math.round(n * 10) / 10).toFixed(1);
  }

  /** "M < 3.0", "M 3.0 - 4.5", "M 7.0+" */
  function rangeLabel(cls) {
    if (cls.min === null && cls.max === null) { return 'All'; }
    if (cls.min === null) { return 'M < ' + fmtMag(cls.max); }
    if (cls.max === null) { return 'M ' + fmtMag(cls.min) + '+'; }
    return 'M ' + fmtMag(cls.min) + ' - ' + fmtMag(cls.max);
  }

  /** The class for a magnitude, or UNKNOWN_CLASS when it is missing or not a number. */
  function classify(magnitude, classes) {
    var m = toNumber(magnitude);
    if (m === null) { return UNKNOWN_CLASS; }
    for (var i = 0; i < classes.length; i++) {
      if (classes[i].max === null || m < classes[i].max) { return classes[i]; }
    }
    return classes[classes.length - 1];
  }

  /** Black or white, whichever reads better on the given background color. */
  function textColorFor(hex) {
    if (!isHexColor(hex)) { return '#ffffff'; }
    var h = expandHex(hex);
    var rgb = [1, 3, 5].map(function (p) {
      var v = parseInt(h.substr(p, 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    var lum = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    // Contrast with white is (1.05)/(lum+0.05); with black (lum+0.05)/0.05.
    return (1.05 / (lum + 0.05)) >= ((lum + 0.05) / 0.05) ? '#ffffff' : '#1a1a1a';
  }

  /** Magnitude as the icon shows it: one decimal, or "?" when missing. */
  function magText(magnitude) {
    var m = toNumber(magnitude);
    return m === null ? '?' : fmtMag(m);
  }

  /**
   * The list icon: an SVG circle in the class color, sized by class, with the
   * magnitude inside. `box` is the square the icon is drawn in, so icons of all
   * sizes line up in the list. Only numbers and validated colors go into the
   * markup.
   */
  function iconSvg(magnitude, cls, box) {
    var size = cls.size;
    var b = Math.max(box || MAX_SIZE, size + 2);
    var r = size / 2;
    var c = b / 2;
    var text = magText(magnitude);
    var fontSize = Math.max(8, Math.round(size * (text.length > 3 ? 0.34 : 0.4)));
    var color = isHexColor(cls.color) ? expandHex(cls.color) : UNKNOWN_CLASS.color;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + b + '" height="' + b +
      '" viewBox="0 0 ' + b + ' ' + b + '" aria-hidden="true" focusable="false">' +
      '<circle cx="' + c + '" cy="' + c + '" r="' + (r - 0.75) + '" fill="' + color +
      '" fill-opacity="0.9" stroke="#ffffff" stroke-width="1.5"/>' +
      '<text x="' + c + '" y="' + c + '" dy="0.35em" text-anchor="middle" font-family="Arial, sans-serif" font-weight="bold" font-size="' +
      fontSize + '" fill="' + textColorFor(color) + '">' + text + '</text></svg>';
  }

  /** The same icon as a data URL (for an img or a picture marker). */
  function iconDataUrl(magnitude, cls, box) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(iconSvg(magnitude, cls, box));
  }

  /** [{ cls, count }] in class order, plus the unknown class when any item has no magnitude. */
  function legendCounts(items, classes) {
    var counts = {};
    for (var i = 0; i < items.length; i++) {
      var k = items[i].classKey;
      counts[k] = (counts[k] || 0) + 1;
    }
    var out = classes.map(function (c) { return { cls: c, count: counts[c.key] || 0 }; });
    if (counts[UNKNOWN_CLASS.key]) { out.push({ cls: UNKNOWN_CLASS, count: counts[UNKNOWN_CLASS.key] }); }
    return out;
  }

  /**
   * Breaks for esri/renderers/ClassBreaksRenderer: [{ minValue, maxValue, label, color, size }].
   * The list puts a magnitude equal to a bound in the upper class. Renderers differ on
   * which end of a break is inclusive, so both ends are moved down by the same tiny
   * step: a value on a bound then lands in the upper class whichever end is inclusive.
   */
  function rendererBreaks(classes) {
    var EPS = 1e-9;
    return classes.map(function (c) {
      return {
        minValue: c.min === null ? -100 : c.min - EPS,
        maxValue: c.max === null ? 100 : c.max - EPS,
        label: c.label,
        color: c.color,
        size: c.size
      };
    });
  }

  return {
    DEFAULT_CLASSES: DEFAULT_CLASSES,
    UNKNOWN_CLASS: UNKNOWN_CLASS,
    normalizeClasses: normalizeClasses,
    rangeLabel: rangeLabel,
    classify: classify,
    textColorFor: textColorFor,
    magText: magText,
    iconSvg: iconSvg,
    iconDataUrl: iconDataUrl,
    legendCounts: legendCounts,
    rendererBreaks: rendererBreaks,
    isHexColor: isHexColor,
    toNumber: toNumber
  };
});
