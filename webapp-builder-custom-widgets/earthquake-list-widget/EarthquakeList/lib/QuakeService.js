/*
 * Earthquake List widget: reads every earthquake from the layer's service.
 *
 * Two ways, picked by what the service supports:
 * - Paged: the service supports pagination and ordering. The count is read,
 *   then pages ordered by magnitude, biggest first, so when there are more
 *   than `maxFeatures` the ones left out are the smallest. If that fails, the
 *   load is tried again by ID.
 * - By ID: everything else. All object IDs are read, then the features in
 *   batches by ID (IDs a service leaves out of a batch because of its record
 *   limit are asked for again). When there are more than `maxFeatures`, the
 *   highest IDs (usually the newest events) are kept.
 *
 * The query calls themselves come in as `adapters` (esri/tasks/QueryTask in
 * the widget, fakes in the tests):
 *   count(source, { where })                      -> Promise<number>
 *   queryPage(source, { where, outFields, orderBy, start, num, outSpatialReference }) -> Promise<features>
 *   queryIds(source, { where })                   -> Promise<ids>
 *   queryByIds(source, ids, { outFields, outSpatialReference }) -> Promise<features>
 *
 * Pure module. ES5, uses the browser's Promise.
 */
define([], function () {

  var MAX_PAGE = 2000;
  var ID_BATCH = 500;
  var PARALLEL = 3;

  /** Runs promise-returning jobs, at most `limit` at a time; resolves with results in job order. */
  function runLimited(jobs, limit) {
    return new Promise(function (resolve, reject) {
      var results = new Array(jobs.length);
      var next = 0;
      var running = 0;
      var done = 0;
      var failed = false;
      if (!jobs.length) { resolve(results); return; }
      function launch() {
        while (!failed && running < limit && next < jobs.length) {
          (function (i) {
            running++;
            Promise.resolve().then(jobs[i]).then(function (r) {
              results[i] = r;
              running--;
              done++;
              if (done === jobs.length) { resolve(results); } else { launch(); }
            }, function (e) {
              if (!failed) { failed = true; reject(e); }
            });
          })(next++);
        }
      }
      launch();
    });
  }

  function flatten(lists) {
    var out = [];
    for (var i = 0; i < lists.length; i++) { out = out.concat(lists[i] || []); }
    return out;
  }

  function pageSizeFor(source) {
    var m = source && source.maxRecordCount;
    return m && m > 0 ? Math.min(m, MAX_PAGE) : 1000;
  }

  function oidFieldOf(source) {
    return (source && (source.oidField || source.objectIdField)) || '';
  }

  /**
   * Reads features by ID. A service may return fewer than asked for (its record limit
   * is lower than the batch); the IDs it left out are asked for again, until it
   * returns nothing more (IDs of deleted features never come back).
   */
  function byIds(adapters, source, ids, q) {
    var oidField = oidFieldOf(source);
    return Promise.resolve(adapters.queryByIds(source, ids, q)).then(function (features) {
      var got = features || [];
      if (!oidField || !got.length || got.length >= ids.length) { return got; }
      var seen = {};
      for (var i = 0; i < got.length; i++) {
        var a = got[i] && got[i].attributes;
        if (a) { seen[a[oidField]] = true; }
      }
      var rest = [];
      for (var j = 0; j < ids.length; j++) { if (!seen[ids[j]]) { rest.push(ids[j]); } }
      if (!rest.length || rest.length === ids.length) { return got; }
      return byIds(adapters, source, rest, q).then(function (more) { return got.concat(more); });
    });
  }

  function canPage(source, opts) {
    return !!(source && source.supportsPagination && source.supportsOrderBy && opts.magnitudeField);
  }

  /**
   * Resolves with { features, total, truncated, method: 'paged' | 'ids' }.
   * opts: { where, outFields, maxFeatures, magnitudeField, outSpatialReference }.
   */
  function loadAll(adapters, source, opts) {
    var o = opts || {};
    var max = o.maxFeatures > 0 ? o.maxFeatures : 5000;
    var where = o.where || '1=1';
    if (canPage(source, o)) {
      // If the ordered paging fails (a service can claim support it doesn't have), read by ID.
      return loadPaged(adapters, source, o, where, max).then(null, function () {
        return loadByIds(adapters, source, o, where, max);
      });
    }
    return loadByIds(adapters, source, o, where, max);
  }

  function loadPaged(adapters, source, o, where, max) {
    return Promise.resolve(adapters.count(source, { where: where })).then(function (total) {
      total = total || 0;
      var want = Math.min(total, max);
      var size = pageSizeFor(source);
      var jobs = [];
      var order = [o.magnitudeField + ' DESC'];
      var oidField = oidFieldOf(source);
      if (oidField) { order.push(oidField + ' ASC'); }
      for (var start = 0; start < want; start += size) {
        (function (s) {
          jobs.push(function () {
            return adapters.queryPage(source, {
              where: where, outFields: o.outFields, orderBy: order, start: s,
              num: Math.min(size, want - s), outSpatialReference: o.outSpatialReference
            });
          });
        })(start);
      }
      return runLimited(jobs, PARALLEL).then(function (pages) {
        var features = flatten(pages).slice(0, want);
        return { features: features, total: total, truncated: total > want, method: 'paged' };
      });
    });
  }

  function loadByIds(adapters, source, o, where, max) {
    return Promise.resolve(adapters.queryIds(source, { where: where })).then(function (ids) {
      var all = (ids || []).slice().sort(function (a, b) { return a - b; });
      var total = all.length;
      var keep = total > max ? all.slice(total - max) : all;
      var batch = Math.min(ID_BATCH, pageSizeFor(source));
      var jobs = [];
      for (var i = 0; i < keep.length; i += batch) {
        (function (chunk) {
          jobs.push(function () {
            return byIds(adapters, source, chunk, { outFields: o.outFields, outSpatialReference: o.outSpatialReference });
          });
        })(keep.slice(i, i + batch));
      }
      return runLimited(jobs, PARALLEL).then(function (lists) {
        return { features: flatten(lists), total: total, truncated: total > keep.length, method: 'ids' };
      });
    });
  }

  return {
    loadAll: loadAll,
    runLimited: runLimited,
    pageSizeFor: pageSizeFor,
    MAX_PAGE: MAX_PAGE,
    ID_BATCH: ID_BATCH
  };
});
