/*
 * Keeps one list of selected object IDs across grid pages and the map.
 *
 * Pure module: no Dojo, jimu, esri or Kendo code.
 *
 * The Kendo grid only knows the rows on the page it shows. When the user clicks
 * rows, the widget learns which rows of this page are selected now and whether
 * Ctrl, Cmd or Shift was held:
 * - plain click: the selection becomes just what is selected on this page
 *   (Kendo has already unselected the other rows on the page);
 * - with a modifier: rows on other pages stay selected, this page's rows are
 *   replaced by what is selected on it now.
 */
define([], function () {

  function toIdList(list) {
    var out = [];
    var seen = {};
    for (var i = 0; i < (list || []).length; i++) {
      var v = list[i];
      if (v === null || v === undefined || v === '') { continue; }
      var n = typeof v === 'number' ? v : Number(v);
      var id = isNaN(n) ? v : n;
      if (!seen[id]) { seen[id] = true; out.push(id); }
    }
    return out;
  }

  function asSet(list) {
    var s = {};
    for (var i = 0; i < list.length; i++) { s[list[i]] = true; }
    return s;
  }

  /**
   * New selection after a click in the grid.
   * prev: selected IDs before; pageIds: IDs of every row on this page;
   * selectedOnPage: IDs selected on this page now; additive: a modifier key was held.
   */
  function mergeSelection(prev, pageIds, selectedOnPage, additive) {
    var now = toIdList(selectedOnPage);
    if (!additive) { return now; }
    var page = asSet(toIdList(pageIds));
    var out = [];
    var p = toIdList(prev);
    for (var i = 0; i < p.length; i++) {
      if (!page[p[i]]) { out.push(p[i]); }
    }
    var have = asSet(out);
    for (var j = 0; j < now.length; j++) {
      if (!have[now[j]]) { out.push(now[j]); }
    }
    return out;
  }

  /** IDs from list that are on this page, in page order. */
  function onPage(selected, pageIds) {
    var s = asSet(toIdList(selected));
    var out = [];
    var ids = toIdList(pageIds);
    for (var i = 0; i < ids.length; i++) {
      if (s[ids[i]]) { out.push(ids[i]); }
    }
    return out;
  }

  function sameIds(a, b) {
    var x = toIdList(a);
    var y = toIdList(b);
    if (x.length !== y.length) { return false; }
    var s = asSet(x);
    for (var i = 0; i < y.length; i++) { if (!s[y[i]]) { return false; } }
    return true;
  }

  return { toIdList: toIdList, mergeSelection: mergeSelection, onPage: onPage, sameIds: sameIds };
});
