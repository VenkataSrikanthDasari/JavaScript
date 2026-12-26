/*
 * Document Viewer widget: loads features and their documents for one layer.
 * Talks to the map and the services only through the adapters passed in, so the
 * same code runs in Web AppBuilder (adapters built on the ArcGIS API for
 * JavaScript 3.x) and in Node tests (fake adapters).
 *
 * adapters = {
 *   queryIds(source, where, geometry)          -> Promise<number[]>
 *   queryFeatures(source, objectIds, outFields) -> Promise<[{ attributes, geometry }]>
 *   requestJson(url, params)                   -> Promise<object>
 *   getToken(url)                              -> string | null
 * }
 * source = { key, url, label, objectIdField, hasAttachments, supportsQueryAttachments, maxRecordCount }
 */
(function (factory) {
  if (typeof define === 'function' && define.amd) {
    define(['./docUtils'], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./docUtils'));
  }
})(function (utils) {
  'use strict';

  var CONCURRENCY = 3;
  var ATTACHMENT_CONCURRENCY = 4;
  var QUERY_ATTACHMENTS_BATCH = 100;

  /** Run fn over items with at most limit calls in flight. Keeps the input order. */
  function mapLimit(items, limit, fn, isCancelled) {
    return new Promise(function (resolve, reject) {
      var results = new Array(items.length);
      var next = 0;
      var running = 0;
      var done = 0;
      var failed = false;
      if (!items.length) { resolve(results); return; }
      function launch() {
        while (running < limit && next < items.length && !failed) {
          if (isCancelled && isCancelled()) { failed = true; reject(cancelError()); return; }
          (function (i) {
            running++;
            Promise.resolve().then(function () { return fn(items[i], i); }).then(function (r) {
              results[i] = r;
              running--;
              done++;
              if (done === items.length) { resolve(results); } else { launch(); }
            }, function (err) {
              if (!failed) { failed = true; reject(err); }
            });
          })(next++);
        }
      }
      launch();
    });
  }

  function cancelError() {
    var e = new Error('cancelled');
    e.name = 'CancelError';
    return e;
  }

  function createDocumentService(adapters, rawConfig) {
    var config = utils.normalizeConfig(rawConfig);

    /**
     * Load documents for one layer.
     * opts.geometry   - only features that intersect this geometry (map click)
     * opts.isCancelled - return true to stop (a newer request replaced this one)
     * opts.maxFeatures - override config.maxFeatures
     * Resolves { groups, matching, loaded, truncated, attachmentWarning }.
     */
    function loadLayer(source, layerCfg, opts) {
      opts = opts || {};
      var isCancelled = opts.isCancelled || function () { return false; };
      var maxFeatures = opts.maxFeatures || config.maxFeatures;
      var oidField = source.objectIdField;
      var pageSize = Math.min(config.pageSize, source.maxRecordCount || config.pageSize);
      var result = { groups: [], matching: 0, loaded: 0, truncated: false, attachmentWarning: '' };

      return Promise.resolve(adapters.queryIds(source, layerCfg.where, opts.geometry || null))
        .then(function (ids) {
          if (isCancelled()) { throw cancelError(); }
          ids = (ids || []).slice().sort(function (a, b) { return a - b; });
          result.matching = ids.length;
          if (ids.length > maxFeatures) {
            ids = ids.slice(0, maxFeatures);
            result.truncated = true;
          }
          var outFields = utils.outFieldsFor(layerCfg, oidField);
          return mapLimit(utils.chunk(ids, pageSize), CONCURRENCY, function (page) {
            return adapters.queryFeatures(source, page, outFields);
          }, isCancelled);
        })
        .then(function (pages) {
          if (isCancelled()) { throw cancelError(); }
          var features = [];
          pages.forEach(function (p) { features = features.concat(p || []); });
          result.loaded = features.length;
          var byOid = {};
          var groups = features.map(function (f) {
            var attrs = f.attributes || {};
            var oid = utils.getAttribute(attrs, oidField);
            var group = {
              layerKey: source.key,
              layerLabel: source.label,
              oid: oid,
              title: utils.featureTitle(attrs, layerCfg.titleField, oidField, source.label),
              feature: f,
              items: utils.linkItemsForFeature(attrs, oid, layerCfg, config.allowedProtocols)
            };
            byOid[oid] = group;
            return group;
          });
          if (!layerCfg.useAttachments || !source.hasAttachments || !source.url || !groups.length) {
            return groups;
          }
          return loadAttachments(source, groups, isCancelled).then(function (info) {
            var token = adapters.getToken ? adapters.getToken(source.url) : null;
            Object.keys(info.attachments).forEach(function (oid) {
              var g = byOid[oid];
              if (g) {
                g.items = g.items.concat(utils.attachmentItems(source.url, g.oid, info.attachments[oid], token));
              }
            });
            result.attachmentWarning = info.warning;
            return groups;
          });
        })
        .then(function (groups) {
          if (isCancelled()) { throw cancelError(); }
          if (!config.showFeaturesWithoutDocuments) {
            groups = groups.filter(function (g) { return g.items.length > 0; });
          }
          result.groups = utils.sortGroups(groups);
          return result;
        });
    }

    /**
     * Attachments for the loaded features. Uses the layer's queryAttachments
     * operation when the service supports it (one request per 100 features);
     * otherwise asks feature by feature, up to config.maxAttachmentRequests.
     */
    function loadAttachments(source, groups, isCancelled) {
      var oids = groups.map(function (g) { return g.oid; });
      var base = String(source.url).split('?')[0].replace(/\/+$/, '');
      var attachments = {};

      if (source.supportsQueryAttachments) {
        return mapLimit(utils.chunk(oids, QUERY_ATTACHMENTS_BATCH), CONCURRENCY, function (batch) {
          return adapters.requestJson(base + '/queryAttachments', {
            objectIds: batch.join(','),
            returnMetadata: false,
            f: 'json'
          });
        }, isCancelled).then(function (responses) {
          responses.forEach(function (r) {
            var g = utils.groupAttachments(r);
            Object.keys(g).forEach(function (k) { attachments[k] = (attachments[k] || []).concat(g[k]); });
          });
          return { attachments: attachments, warning: '' };
        });
      }

      var limit = config.maxAttachmentRequests;
      var asked = oids.slice(0, limit);
      var warning = oids.length > asked.length ? 'attachmentsCapped' : '';
      return mapLimit(asked, ATTACHMENT_CONCURRENCY, function (oid) {
        return Promise.resolve(adapters.requestJson(base + '/' + encodeURIComponent(oid) + '/attachments', { f: 'json' }))
          .then(function (r) { return { oid: oid, response: r }; }, function () { return { oid: oid, response: null, failed: true }; });
      }, isCancelled).then(function (list) {
        var failures = 0;
        list.forEach(function (x) {
          if (x.failed) { failures++; return; }
          var g = utils.groupAttachments(x.response, x.oid);
          Object.keys(g).forEach(function (k) { attachments[k] = g[k]; });
        });
        if (failures && !warning) { warning = 'attachmentsFailed'; }
        return { attachments: attachments, warning: warning };
      });
    }

    return {
      config: config,
      loadLayer: loadLayer
    };
  }

  return {
    createDocumentService: createDocumentService,
    mapLimit: mapLimit
  };
});
