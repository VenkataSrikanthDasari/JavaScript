/*
 * Earthquake List widget: turns query results into list items, and filters,
 * sorts and formats them. Also finds the item nearest a map click.
 *
 * Pure module: no Dojo, jimu or Esri dependencies. ES5.
 */
define(['./magnitudeClasses'], function (magnitudeClasses) {

  var toNumber = magnitudeClasses.toNumber;

  /** A time value as epoch milliseconds, or null. Accepts epoch numbers (s or ms) and date strings. */
  function toTime(v) {
    if (v === null || v === undefined || v === '') { return null; }
    if (typeof v === 'number') {
      if (!isFinite(v)) { return null; }
      return Math.abs(v) < 1e11 ? v * 1000 : v;   // seconds -> ms
    }
    if (v instanceof Date) { return isNaN(v.getTime()) ? null : v.getTime(); }
    var s = String(v).trim();
    if (/^-?\d+(\.\d+)?$/.test(s)) { return toTime(parseFloat(s)); }
    var t = Date.parse(s);
    return isNaN(t) ? null : t;
  }

  function attr(attributes, name) {
    if (!name || !attributes) { return undefined; }
    if (name in attributes) { return attributes[name]; }
    var low = name.toLowerCase();
    for (var k in attributes) {
      if (Object.prototype.hasOwnProperty.call(attributes, k) && k.toLowerCase() === low) { return attributes[k]; }
    }
    return undefined;
  }

  /**
   * Builds list items from features ({ attributes, geometry }):
   * { oid, mag, title, time, depth, url, alert, tsunami, magType, classKey, geometry, attributes }.
   * Features without an object ID are skipped; a repeated object ID keeps the first.
   */
  function toItems(features, fields, oidField, classes) {
    var items = [];
    var seen = {};
    var list = features || [];
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      var a = (f && f.attributes) || {};
      var oid = attr(a, oidField);
      if (oid === null || oid === undefined || seen[oid]) { continue; }
      seen[oid] = true;
      var mag = toNumber(attr(a, fields.magnitude));
      var title = attr(a, fields.title);
      var tsu = attr(a, fields.tsunami);
      items.push({
        oid: oid,
        mag: mag,
        title: title === null || title === undefined || String(title).trim() === '' ? '' : String(title),
        time: fields.time ? toTime(attr(a, fields.time)) : null,
        depth: fields.depth ? toNumber(attr(a, fields.depth)) : null,
        url: fields.url ? safeUrl(attr(a, fields.url)) : '',
        alert: fields.alert ? alertLevel(attr(a, fields.alert)) : '',
        tsunami: !!(fields.tsunami && (tsu === 1 || tsu === '1' || tsu === true || String(tsu).toLowerCase() === 'yes')),
        magType: fields.magType && attr(a, fields.magType) ? String(attr(a, fields.magType)) : '',
        classKey: magnitudeClasses.classify(mag, classes).key,
        geometry: f.geometry || null,
        attributes: a
      });
    }
    return items;
  }

  /** Only http and https links are kept (an event page link is shown as a button). */
  function safeUrl(v) {
    var s = v === null || v === undefined ? '' : String(v).trim();
    return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : '';
  }

  /** USGS PAGER alert levels; anything else is dropped. */
  function alertLevel(v) {
    var s = String(v === null || v === undefined ? '' : v).trim().toLowerCase();
    return ['green', 'yellow', 'orange', 'red'].indexOf(s) >= 0 ? s : '';
  }

  /**
   * Filters items. opts: { minMagnitude, search, hoursBack, now, hiddenClasses: { key: true } }.
   * With a minimum magnitude, items with no magnitude are left out. With hoursBack, items
   * with no time are left out.
   */
  function filterItems(items, opts) {
    var o = opts || {};
    var minMag = toNumber(o.minMagnitude);
    var words = String(o.search || '').toLowerCase().split(/\s+/).filter(function (w) { return w; });
    var hours = toNumber(o.hoursBack);
    var since = hours && hours > 0 ? (o.now || Date.now()) - hours * 3600000 : null;
    var hidden = o.hiddenClasses || {};
    return items.filter(function (it) {
      if (hidden[it.classKey]) { return false; }
      if (minMag !== null && (it.mag === null || it.mag < minMag)) { return false; }
      if (since !== null && (it.time === null || it.time < since)) { return false; }
      if (words.length) {
        var hay = (it.title + ' ' + (it.mag === null ? '' : 'm' + it.mag.toFixed(1)) + ' ' + it.magType).toLowerCase();
        for (var i = 0; i < words.length; i++) { if (hay.indexOf(words[i]) < 0) { return false; } }
      }
      return true;
    });
  }

  function cmpNullLast(a, b, desc) {
    if (a === null && b === null) { return 0; }
    if (a === null) { return 1; }
    if (b === null) { return -1; }
    return desc ? b - a : a - b;
  }

  /**
   * Sorts a copy. 'magDesc' (biggest first, then newest), 'magAsc', 'timeDesc' (newest
   * first, then biggest), 'timeAsc'. Missing values go last; object ID breaks ties so
   * the order is stable between refreshes.
   */
  function sortItems(items, sort) {
    var copy = items.slice();
    copy.sort(function (x, y) {
      var c;
      switch (sort) {
        case 'magAsc': c = cmpNullLast(x.mag, y.mag, false) || cmpNullLast(x.time, y.time, true); break;
        case 'timeDesc': c = cmpNullLast(x.time, y.time, true) || cmpNullLast(x.mag, y.mag, true); break;
        case 'timeAsc': c = cmpNullLast(x.time, y.time, false) || cmpNullLast(x.mag, y.mag, true); break;
        default: c = cmpNullLast(x.mag, y.mag, true) || cmpNullLast(x.time, y.time, true);
      }
      if (c) { return c; }
      return x.oid < y.oid ? -1 : (x.oid > y.oid ? 1 : 0);
    });
    return copy;
  }

  /** "just now", "12 min ago", "3 h ago", "2 days ago"; future times read "in ..." */
  function relativeTime(t, now, words) {
    if (t === null || t === undefined) { return ''; }
    var w = words || {};
    var diff = (now || Date.now()) - t;
    var future = diff < 0;
    var s = Math.abs(diff) / 1000;
    var text;
    if (s < 60) { return w.justNow || 'just now'; }
    if (s < 3600) { text = Math.floor(s / 60) + ' ' + (w.min || 'min'); }
    else if (s < 86400 * 2) { text = Math.floor(s / 3600) + ' ' + (w.hours || 'h'); }
    else { text = Math.floor(s / 86400) + ' ' + (w.days || 'days'); }
    return future ? (w.inPrefix || 'in') + ' ' + text : text + ' ' + (w.agoSuffix || 'ago');
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /** "2026-12-26 07:43" in local time, or "2026-12-26 07:43 UTC". */
  function formatTime(t, utc) {
    if (t === null || t === undefined) { return ''; }
    var d = new Date(t);
    if (utc) {
      return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' +
        pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + ' UTC';
    }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** "10.0 km deep"; null when unknown. */
  function formatDepth(depth, unitText) {
    if (depth === null || depth === undefined) { return ''; }
    return (Math.round(depth * 10) / 10).toFixed(1) + ' ' + (unitText || 'km deep');
  }

  /** The point to zoom to for a geometry: a point itself, a multipoint's first point, or an extent's center. */
  function pointOf(geometry) {
    var g = geometry;
    if (!g) { return null; }
    if (typeof g.x === 'number' && typeof g.y === 'number') { return { x: g.x, y: g.y }; }
    if (g.points && g.points.length) { return { x: g.points[0][0], y: g.points[0][1] }; }
    if (typeof g.xmin === 'number') { return { x: (g.xmin + g.xmax) / 2, y: (g.ymin + g.ymax) / 2 }; }
    return null;
  }

  /**
   * The item nearest a map point within tolerance (map units), or null.
   * Items are searched in the order given, so on a tie the first wins.
   */
  function nearestItem(items, point, tolerance) {
    if (!point) { return null; }
    var best = null;
    var bestD = tolerance * tolerance;
    for (var i = 0; i < items.length; i++) {
      var p = pointOf(items[i].geometry);
      if (!p) { continue; }
      var dx = p.x - point.x;
      var dy = p.y - point.y;
      var d = dx * dx + dy * dy;
      if (d <= bestD && (best === null || d < bestD)) { best = items[i]; bestD = d; }
    }
    return best;
  }

  function indexOfOid(items, oid) {
    for (var i = 0; i < items.length; i++) {
      // Compare loosely: a map graphic can carry the ID as a string.
      if (String(items[i].oid) === String(oid)) { return i; }
    }
    return -1;
  }

  function htmlEscape(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  return {
    toTime: toTime,
    attr: attr,
    toItems: toItems,
    safeUrl: safeUrl,
    alertLevel: alertLevel,
    filterItems: filterItems,
    sortItems: sortItems,
    relativeTime: relativeTime,
    formatTime: formatTime,
    formatDepth: formatDepth,
    pointOf: pointOf,
    nearestItem: nearestItem,
    indexOfOid: indexOfOid,
    htmlEscape: htmlEscape
  };
});
