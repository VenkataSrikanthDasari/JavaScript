/*
 * Reads pages of a layer's table for the Kendo grid, and whole tables for
 * export, through query functions the widget passes in (adapters). The widget's
 * adapters use esri/tasks/QueryTask; the tests use fakes.
 *
 * Pure module: no Dojo, jimu or esri code.
 *
 * A source (one layer) looks like:
 *   { label, objectIdField, supportsPagination, maxRecordCount, baseWhere,
 *     fieldList, fieldsByKey, searchFields, outFields }
 *
 * Adapters, each returning a Promise:
 *   count(source, q)           -> number of features matching q
 *   queryPage(source, q)       -> attribute objects for q.start .. q.start + q.num, in q.orderBy order
 *   queryIds(source, q)        -> object IDs matching q
 *   queryByIds(source, ids, f) -> attribute objects for those IDs (any order), fields f
 * where q = { where, geometry, objectIds, orderBy, start, num, outFields }.
 *
 * Services that support pagination (ArcGIS Server 10.3+, ArcGIS Online) are read
 * one page at a time with resultOffset / resultRecordCount, sorted on the server.
 * Older services are read through their object IDs: IDs first, then the page's
 * features by ID. Sorting there is done in the browser when the result is small
 * enough (clientSortLimit); otherwise the rows stay in object ID order and the
 * result says sortIgnored.
 */
define(['./sqlUtils', './fieldUtils'], function (sql, fieldUtils) {

  var ID_CHUNK = 500;

  function chunkSize(source) {
    var m = source.maxRecordCount || 1000;
    return Math.max(1, Math.min(m, ID_CHUNK));
  }

  function chunks(list, size) {
    var out = [];
    for (var i = 0; i < list.length; i += size) { out.push(list.slice(i, i + size)); }
    return out;
  }

  function getAttr(attrs, name) {
    if (!attrs) { return undefined; }
    if (Object.prototype.hasOwnProperty.call(attrs, name)) { return attrs[name]; }
    var lower = String(name).toLowerCase();
    for (var k in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, k) && k.toLowerCase() === lower) { return attrs[k]; }
    }
    return undefined;
  }

  /** Attribute objects put back in the order of ids (services return them in any order). */
  function orderByIds(attrList, ids, objectIdField) {
    var byId = {};
    for (var i = 0; i < attrList.length; i++) {
      byId[getAttr(attrList[i], objectIdField)] = attrList[i];
    }
    var out = [];
    for (var j = 0; j < ids.length; j++) {
      if (byId[ids[j]] !== undefined) { out.push(byId[ids[j]]); }
    }
    return out;
  }

  function compareValues(a, b) {
    var an = a === null || a === undefined;
    var bn = b === null || b === undefined;
    if (an || bn) { return an === bn ? 0 : (an ? 1 : -1); }   // empty values last
    if (typeof a === 'number' && typeof b === 'number') { return a - b; }
    var as = String(a).toLowerCase();
    var bs = String(b).toLowerCase();
    return as < bs ? -1 : (as > bs ? 1 : 0);
  }

  /**
   * Sorts attribute objects by "FIELD ASC/DESC" clauses (orderByFields syntax).
   * Ties keep their earlier order. Empty values sort last in either direction.
   */
  function sortAttributes(attrList, orderBy) {
    var keys = [];
    for (var i = 0; i < orderBy.length; i++) {
      var m = /^(.+?)\s+(ASC|DESC)$/i.exec(orderBy[i]);
      keys.push(m ? { name: m[1], desc: m[2].toUpperCase() === 'DESC' } : { name: orderBy[i], desc: false });
    }
    var indexed = [];
    for (var j = 0; j < attrList.length; j++) { indexed.push({ a: attrList[j], i: j }); }
    indexed.sort(function (x, y) {
      for (var k = 0; k < keys.length; k++) {
        var xv = getAttr(x.a, keys[k].name);
        var yv = getAttr(y.a, keys[k].name);
        var xe = xv === null || xv === undefined;
        var ye = yv === null || yv === undefined;
        var c = (xe || ye) ? compareValues(xv, yv) : (keys[k].desc ? -compareValues(xv, yv) : compareValues(xv, yv));
        if (c !== 0) { return c; }
      }
      return x.i - y.i;
    });
    var out = [];
    for (var n = 0; n < indexed.length; n++) { out.push(indexed[n].a); }
    return out;
  }

  /** Field names an orderBy list sorts on. */
  function sortFieldNames(orderBy) {
    var out = [];
    for (var i = 0; i < orderBy.length; i++) { out.push(orderBy[i].replace(/\s+(ASC|DESC)$/i, '')); }
    return out;
  }

  function createTableService(adapters) {

    /**
     * The query for what the grid asks: request = { sort, filter } (Kendo's read
     * options), context = { searchText, geometry, objectIds }.
     * context.objectIds limits the table to those IDs (the "selected only" view);
     * an empty array means nothing matches.
     */
    function buildQuery(source, request, context) {
      var r = request || {};
      var c = context || {};
      var filter = sql.filterToWhere(r.filter, source.fieldsByKey);
      var where = sql.combineWhere([
        source.baseWhere,
        sql.searchToWhere(c.searchText, source.searchFields),
        filter.where
      ]);
      return {
        where: where,
        geometry: c.geometry || null,
        objectIds: c.objectIds ? c.objectIds.slice() : null,
        orderBy: sql.sortToOrderBy(r.sort, source.fieldsByKey, source.objectIdField),
        userSorted: !!(r.sort && (r.sort.length === undefined || r.sort.length)),
        outFields: source.outFields,
        skippedFilters: filter.skipped
      };
    }

    function toRows(source, attrList) {
      var rows = [];
      for (var i = 0; i < attrList.length; i++) {
        rows.push(fieldUtils.rowFromAttributes(attrList[i], source.fieldList, source.objectIdField));
      }
      return rows;
    }

    function byIdsInChunks(source, ids, outFields, onChunk) {
      var parts = chunks(ids, chunkSize(source));
      var results = [];
      var p = Promise.resolve();
      parts.forEach(function (part) {
        p = p.then(function () {
          return adapters.queryByIds(source, part, outFields).then(function (list) {
            results = results.concat(list || []);
            if (onChunk) { onChunk(results.length); }
          });
        });
      });
      return p.then(function () { return results; });
    }

    /** IDs matching q, sorted as asked when it can be done in the browser. */
    function sortedIds(source, q) {
      return Promise.resolve(adapters.queryIds(source, q)).then(function (ids) {
        ids = (ids || []).slice().sort(function (a, b) { return a - b; });
        var wantsSort = q.orderBy.length > 1 || (q.orderBy.length === 1 && q.orderBy[0] !== source.objectIdField + ' ASC');
        if (!wantsSort || !q.userSorted) { return { ids: ids, sortIgnored: false }; }
        if (ids.length > (source.clientSortLimit || 0)) { return { ids: ids, sortIgnored: true }; }
        var names = sortFieldNames(q.orderBy);
        if (names.indexOf(source.objectIdField) === -1) { names.push(source.objectIdField); }
        return byIdsInChunks(source, ids, names).then(function (attrs) {
          var sorted = sortAttributes(attrs, q.orderBy);
          var out = [];
          for (var i = 0; i < sorted.length; i++) { out.push(getAttr(sorted[i], source.objectIdField)); }
          return { ids: out, sortIgnored: false };
        });
      });
    }

    /**
     * One page for the grid: request = Kendo's read options ({ skip, take, sort, filter }).
     * Resolves to { data: rows, total, skippedFilters, sortIgnored }.
     */
    function read(source, request, context) {
      var r = request || {};
      var q = buildQuery(source, r, context);
      var skip = Math.max(0, r.skip || 0);
      var take = r.take > 0 ? r.take : (r.pageSize || 50);

      if (q.objectIds && !q.objectIds.length) {
        return Promise.resolve({ data: [], total: 0, skippedFilters: q.skippedFilters, sortIgnored: false });
      }

      if (source.supportsPagination) {
        var pageQ = {
          where: q.where, geometry: q.geometry, objectIds: q.objectIds, orderBy: q.orderBy,
          start: skip, num: take, outFields: q.outFields
        };
        return Promise.all([adapters.count(source, q), adapters.queryPage(source, pageQ)]).then(function (res) {
          return { data: toRows(source, res[1] || []), total: res[0] || 0, skippedFilters: q.skippedFilters, sortIgnored: false };
        });
      }

      return sortedIds(source, q).then(function (s) {
        var pageIds = s.ids.slice(skip, skip + take);
        var done = pageIds.length ? byIdsInChunks(source, pageIds, q.outFields) : Promise.resolve([]);
        return done.then(function (attrs) {
          return {
            data: toRows(source, orderByIds(attrs, pageIds, source.objectIdField)),
            total: s.ids.length,
            skippedFilters: q.skippedFilters,
            sortIgnored: s.sortIgnored
          };
        });
      });
    }

    /**
     * Every row that matches the grid's current filter, search, extent and sort, up to
     * maxRecords, for export. onProgress(loaded, total) is called as batches arrive.
     * Resolves to { rows, total, truncated, sortIgnored }.
     */
    function readAll(source, request, context, maxRecords, onProgress) {
      var q = buildQuery(source, request, context);
      var max = maxRecords > 0 ? maxRecords : 20000;
      if (q.objectIds && !q.objectIds.length) {
        return Promise.resolve({ rows: [], total: 0, truncated: false, sortIgnored: false });
      }

      if (source.supportsPagination) {
        var batch = source.maxRecordCount > 0 ? Math.min(source.maxRecordCount, 2000) : 1000;
        return Promise.resolve(adapters.count(source, q)).then(function (total) {
          var want = Math.min(total || 0, max);
          var all = [];
          function next() {
            if (all.length >= want) { return Promise.resolve(); }
            var num = Math.min(batch, want - all.length);
            return Promise.resolve(adapters.queryPage(source, {
              where: q.where, geometry: q.geometry, objectIds: q.objectIds, orderBy: q.orderBy,
              start: all.length, num: num, outFields: q.outFields
            })).then(function (list) {
              list = list || [];
              all = all.concat(list.slice(0, want - all.length));
              if (onProgress) { onProgress(all.length, want); }
              // A service that returns fewer rows than asked (its own cap) still moves on;
              // one that returns none would loop forever, so stop there.
              if (!list.length) { return null; }
              return next();
            });
          }
          return next().then(function () {
            return { rows: toRows(source, all), total: total || 0, truncated: (total || 0) > all.length, sortIgnored: false };
          });
        });
      }

      return sortedIds(source, q).then(function (s) {
        var ids = s.ids.slice(0, max);
        return byIdsInChunks(source, ids, q.outFields, function (n) {
          if (onProgress) { onProgress(n, ids.length); }
        }).then(function (attrs) {
          return {
            rows: toRows(source, orderByIds(attrs, ids, source.objectIdField)),
            total: s.ids.length,
            truncated: s.ids.length > ids.length,
            sortIgnored: s.sortIgnored
          };
        });
      });
    }

    return { buildQuery: buildQuery, read: read, readAll: readAll };
  }

  return {
    createTableService: createTableService,
    orderByIds: orderByIds,
    sortAttributes: sortAttributes,
    chunks: chunks
  };
});
