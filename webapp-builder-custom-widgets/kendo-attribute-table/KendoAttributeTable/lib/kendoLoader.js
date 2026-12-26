/*
 * Loads jQuery, JSZip, Kendo UI for jQuery and the Telerik license script from
 * the URLs in the widget config, plus the Kendo theme CSS. Nothing is bundled
 * with the widget: Kendo UI is a commercial Telerik product, and each app points
 * this at Telerik's CDN or at its own licensed copy.
 *
 * Why the define.amd dance: Web AppBuilder runs on Dojo's AMD loader, so a
 * global define() with define.amd set exists. jQuery, JSZip and Kendo's UMD
 * bundle all check define.amd and, if it is there, register as AMD modules
 * instead of setting window.jQuery / window.JSZip / window.kendo. A plain
 * script tag that calls an anonymous define() confuses Dojo's loader. While
 * these scripts load, define.amd is cleared so they take their "plain
 * browser" path and set the globals; it is put back right after. Dojo's own
 * define() doesn't look at define.amd, so modules Dojo loads meanwhile are not
 * affected.
 *
 * If the app's index.html already loads jQuery and Kendo before the ArcGIS API
 * (the other supported setup), nothing is loaded twice: reuseLoaded is on by
 * default.
 *
 * Testable module: everything touches the window and document passed in.
 */
define([], function () {

  var pending = null;   // one load per page, shared by every widget instance

  function hasKendoGrid(win) {
    return !!(win.kendo && win.kendo.ui && win.kendo.ui.Grid && win.jQuery && win.jQuery.fn && win.jQuery.fn.kendoGrid);
  }

  function addCss(doc, url) {
    var links = doc.getElementsByTagName('link');
    for (var i = 0; i < links.length; i++) {
      if (links[i].getAttribute('href') === url) { return; }
    }
    var link = doc.createElement('link');
    link.rel = 'stylesheet';
    link.type = 'text/css';
    link.setAttribute('href', url);
    link.setAttribute('data-kendo-attribute-table', 'css');
    (doc.head || doc.getElementsByTagName('head')[0]).appendChild(link);
  }

  function loadScript(doc, url, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var s = doc.createElement('script');
      var done = false;
      var timer = null;
      function finish(err) {
        if (done) { return; }
        done = true;
        if (timer) { clearTimeout(timer); }
        s.onload = s.onerror = null;
        if (err) { reject(err); } else { resolve(); }
      }
      s.type = 'text/javascript';
      s.async = false;
      s.setAttribute('data-kendo-attribute-table', 'script');
      s.onload = function () { finish(null); };
      s.onerror = function () {
        var e = new Error('Could not load ' + url);
        e.url = url;
        e.code = 'scriptFailed';
        finish(e);
      };
      if (timeoutMs) {
        timer = setTimeout(function () {
          var e = new Error('Timed out loading ' + url);
          e.url = url;
          e.code = 'scriptTimeout';
          finish(e);
        }, timeoutMs);
      }
      s.src = url;
      (doc.head || doc.getElementsByTagName('head')[0]).appendChild(s);
    });
  }

  /** The scripts that still have to load, in order, for this page. */
  function planScripts(cfg, win) {
    var list = [];
    var reuse = cfg.reuseLoaded !== false;
    var kendoThere = reuse && hasKendoGrid(win);
    if (!(reuse && win.jQuery && win.jQuery.fn) && !kendoThere) {
      if (!cfg.jqueryUrl) { throw codeError('noJquery', 'No jQuery URL is set and jQuery is not on the page.'); }
      list.push({ url: cfg.jqueryUrl, kind: 'jquery' });
    }
    // JSZip has to be on the page for Kendo's Excel export. Load it before Kendo, as
    // Telerik's samples do.
    if (cfg.jszipUrl && !win.JSZip) { list.push({ url: cfg.jszipUrl, kind: 'jszip' }); }
    if (!kendoThere) {
      if (!cfg.scriptUrl) { throw codeError('noKendo', 'No Kendo UI script URL is set and Kendo UI is not on the page.'); }
      list.push({ url: cfg.scriptUrl, kind: 'kendo' });
      // The license script must come right after the Kendo scripts and before any
      // Kendo component is created (Telerik's licensing docs).
      if (cfg.licenseScriptUrl) { list.push({ url: cfg.licenseScriptUrl, kind: 'license' }); }
    }
    return list;
  }

  function codeError(code, msg) {
    var e = new Error(msg);
    e.code = code;
    return e;
  }

  /**
   * Loads what is missing. Resolves to { jQuery, kendo, loaded: [kinds] }.
   * env = { window, document } (the real ones in the browser).
   */
  function load(cfg, env) {
    var win = (env && env.window) || window;
    var doc = (env && env.document) || document;
    var c = cfg || {};
    var i;

    for (i = 0; i < (c.cssUrls || []).length; i++) { addCss(doc, c.cssUrls[i]); }

    var scripts;
    try {
      scripts = planScripts(c, win);
    } catch (e) {
      return Promise.reject(e);
    }
    if (!scripts.length) {
      return Promise.resolve({ jQuery: win.jQuery, kendo: win.kendo, loaded: [] });
    }

    var def = win.define;
    var hadAmd = !!(def && Object.prototype.hasOwnProperty.call(def, 'amd'));
    var savedAmd = def ? def.amd : undefined;
    var prevDollar = win.$;
    var loadsJquery = scripts[0].kind === 'jquery';
    if (def) { def.amd = undefined; }

    function restore() {
      if (def) {
        if (hadAmd) { def.amd = savedAmd; } else { delete def.amd; }
      }
    }

    var chain = Promise.resolve();
    var loaded = [];
    scripts.forEach(function (s) {
      chain = chain.then(function () {
        return loadScript(doc, s.url, c.loadTimeoutMs).then(function () { loaded.push(s.kind); });
      });
    });

    return chain.then(function () {
      restore();
      // Give back a $ the page had before (another library, or another jQuery).
      if (loadsJquery && prevDollar !== undefined && win.$ !== prevDollar && win.jQuery && win.jQuery.noConflict) {
        win.jQuery.noConflict();
      }
      if (!hasKendoGrid(win)) {
        throw codeError('kendoMissing', 'Kendo UI loaded, but the Grid is not in it.');
      }
      return { jQuery: win.jQuery, kendo: win.kendo, loaded: loaded };
    }, function (err) {
      restore();
      throw err;
    });
  }

  /** Shared load for the page: a second widget (or a reopen) waits on the first. */
  function ensure(cfg, env) {
    if (!pending) {
      pending = load(cfg, env).then(null, function (err) {
        pending = null;   // let the next open try again
        throw err;
      });
    }
    return pending;
  }

  /** Loads one more script later (JSZip for Excel, when it wasn't loaded up front). */
  function loadExtra(url, cfg, env) {
    var win = (env && env.window) || window;
    var doc = (env && env.document) || document;
    var def = win.define;
    var hadAmd = !!(def && Object.prototype.hasOwnProperty.call(def, 'amd'));
    var savedAmd = def ? def.amd : undefined;
    if (def) { def.amd = undefined; }
    function restore() { if (def) { if (hadAmd) { def.amd = savedAmd; } else { delete def.amd; } } }
    return loadScript(doc, url, (cfg && cfg.loadTimeoutMs) || 30000).then(function () { restore(); }, function (e) { restore(); throw e; });
  }

  function reset() { pending = null; }

  return {
    load: load,
    ensure: ensure,
    loadExtra: loadExtra,
    planScripts: planScripts,
    hasKendoGrid: hasKendoGrid,
    reset: reset
  };
});
