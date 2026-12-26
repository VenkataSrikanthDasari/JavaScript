# Document Viewer widget for ArcGIS Web AppBuilder

A custom widget for **Web AppBuilder for ArcGIS (Developer Edition), 2D apps**, ArcGIS API for JavaScript 3.x. It lists the documents attached to a layer's features, zooms to a feature when you click one of its documents, and shows a feature's documents when you click it on the map.

> **Status:** written, syntax-checked as ES5, and tested in Node against stand-ins for Dojo, jimu and the ArcGIS API (37 tests passing). **Not yet run inside Web AppBuilder or against a live service.** See [What was tested](#what-was-tested) and [What to test first](#what-to-test-first).

## What it does

- **Layer drop-down.** Pick a layer, and every document of its features is listed, grouped by feature (the feature's title on top, its documents under it). Groups are sorted in natural order, so "Line 2" comes before "Line 10".
- **Click a list item** (a document row or the feature title): the map zooms to that feature and highlights it in cyan. Lines and polygons zoom to their extent with some room around them; points are centered and zoomed in to a set scale (1:2,000 by default). Enter or Space does the same from the keyboard.
- **Click the document name** to open it in a new browser tab. Because the name sits on the row, the map zooms to the feature too.
- **Click a feature on the map** while the widget is open: the list shows only the documents of the feature(s) at that spot, and a **Show all** link takes you back to the whole layer without reading it again. A single hit is highlighted. Map pop-ups are turned off while the widget is open (a setting), so the click goes to the widget.
- **Filter box.** Type part of a feature title or document name to narrow the list.
- **Status line.** "42 documents on 30 features.", plus a warning if the read stopped at the maximum feature count or some attachments couldn't be read.
- **Reload** button (↻) reads the layer again.

### Where the documents come from

1. **Link fields.** Text fields that hold a URL, such as `DOC_URL` or `HYPERLINK`. One field can hold several links separated by `;`, `|` or line breaks (or a separator you set; commas aren't split by default because they show up inside real URLs). You can pick several fields per layer.
2. **Attachments.** Feature attachments on the layer. When the service supports the layer's `queryAttachments` operation (ArcGIS Online / hosted, ArcGIS Enterprise 10.8+), attachments are read 100 features per request. Otherwise the widget asks feature by feature, for the first 200 features (setting), and says so.

Each document shows a small type badge (PDF, DOC, XLS, IMG, CAD and so on) and, under the name, the field it came from or "Attachment · 200 KB".

**Links that browsers won't open are still listed, as plain text**, with the reason under them, so nothing stored on the feature is hidden:

| Stored value | How it's shown |
|---|---|
| `https://…`, `http://…` | Link |
| `www.example.com/a.pdf`, `//server/a.pdf` | Link (https) |
| `\\fileserver\share\Line7.pdf` (UNC path) | Text: "Network path". Browsers block `file://` links from web pages. If your users' browsers are set up to allow them, add `"file:"` to `allowedProtocols` and the widget turns UNC paths into `file://` links. |
| `C:\docs\a.pdf`, `docs/a.pdf` | Text: local or relative path |
| `javascript:…`, `data:…`, `vbscript:…` | Text: blocked link type. These can never be turned on. |

Feature titles and document names are always written as text, never as HTML.

### Secured services

Queries go through the ArcGIS API, so they use the user's sign-in as usual. A link opened in a new tab doesn't carry the sign-in, so for **attachments on a secured service** the widget adds the user's current token to the link (taken from the identity manager). Links stored in fields are left as they are.

## Install

**In the builder (for new apps):**
1. Copy the `DocumentViewer` folder into `client/stemapp/widgets/` of your Web AppBuilder Developer Edition install. The folder name must stay `DocumentViewer`, matching `name` in `manifest.json`.
2. Restart Web AppBuilder (or reload the builder page), create or open a 2D app, and add **Document Viewer** to a widget controller or as an on-screen widget.

**Into an app you already made:** also copy the folder into `server/apps/<app id>/widgets/`, then add it in that app's builder.

**Into a downloaded / deployed app:** copy the folder into the app's `widgets/` folder and add an entry to the app's `config.json` under a widget pool, for example:

```json
{ "name": "DocumentViewer", "uri": "widgets/DocumentViewer/Widget", "config": "configs/DocumentViewer/config_DocumentViewer.json" }
```

(or `"config": { …same keys as DocumentViewer/config.json… }` inline).

Target: Web AppBuilder 2.x (`wabVersion` 2.24 in `manifest.json`). It uses `jimu/BaseWidget`, `jimu/BaseWidgetSetting`, `jimu/LayerInfos/LayerInfos` and the API 3.x modules `esri/tasks/query`, `esri/tasks/QueryTask`, `esri/request`, `esri/kernel`, `esri/layers/GraphicsLayer`, `esri/graphic`, `esri/geometry/Extent`, the simple symbols and `esri/Color`. Nothing to install. The code is ES5 (no arrow functions or `let`) so the Web AppBuilder Dojo build accepts it, but it uses the browser's native `Promise`, so **it won't run in Internet Explorer 11**.

## Settings

In the builder, open the widget's settings:

**Layers.** Add one block per layer:
- **Layer:** any layer in the web map, including map service sublayers ("Facilities / Valves").
- **Name shown** in the drop-down (defaults to the layer title).
- **Feature title field:** what each group is called. Guessed from the layer's display field or a name/ID-looking field; falls back to "Layer name + object ID".
- **Document link fields:** tick the text fields that hold links. Fields named like `url`, `link`, `doc`, `file`, `path`, `drawing` are ticked for you.
- **Separator** for several links in one field (leave empty for `;`, `|` and line breaks).
- **Only features where:** a SQL where clause (default `1=1`). The layer's own filter from the web map (definition expression) is always added to it.
- **Include attachments** (turned off automatically for layers without attachments).

If you choose **no layers** and leave "offer every layer that has attachments or link-like fields" ticked, the widget offers every feature layer in the map that has attachments or a link-looking text field.

**Behavior:**

| Setting | config.json key | Default |
|---|---|---|
| Maximum features read per layer | `maxFeatures` | 1000 |
| Map click tolerance (pixels) | `clickTolerance` | 6 |
| Zoom scale for points (0 keeps the current scale) | `zoomScale` | 2000 |
| Map click searches all listed layers | `clickAllLayers` | off (only the chosen layer) |
| Turn off map pop-ups while open | `disablePopupWhileOpen` | on |
| List features that have no documents | `showFeaturesWithoutDocuments` | off |

Only in `config.json`: `pageSize` (features per request, 1000, lowered to the service's max record count), `zoomFactor` (1.5, room around a line or polygon), `maxAttachmentRequests` (200), `allowedProtocols` (`["https:", "http:"]`).

### How it reads a layer

1. Object ids that match the where clause (and the click spot, for a map click), with `executeForIds`, which isn't capped by the max record count.
2. Features in pages of object ids (the smaller of `pageSize` and the service's max record count), three requests at a time, only the object id, title and link fields, geometry in the map's spatial reference. Branch versions (`gdbVersion`) are kept.
3. Attachments, as above.
4. A map click reads at most 50 features at the spot.

Results are kept per layer, so switching back to a layer or pressing Show all doesn't read it again. Reload does. A newer request (another layer, another click) always wins over an older one still running.

Layers with no service behind them (feature collections, CSV added to the map) are read from the graphics already in the browser.

## Files

```
DocumentViewer/
  manifest.json, config.json
  Widget.js, Widget.html          the panel, list, zoom and map click
  lib/docUtils.js                 pure helpers: link parsing, safety checks, titles, sorting, extents
  lib/DocumentService.js          reads ids, features and attachments through adapters
  nls/strings.js, css/style.css, images/icon.png
  setting/Setting.js, Setting.html, nls/strings.js, css/style.css
tests/
  docUtils.test.js                link parsing, URL safety, names, types, sorting, extents (16 tests)
  documentService.test.js         paging, attachments, caps, errors, cancel (10 tests)
  widget.test.js                  the real Widget.js and Setting.js in a jsdom page (11 tests)
  harness/amd.js                  tiny AMD loader and stand-ins for Dojo, jimu and the API
```

`lib/` uses a small wrapper so the same files load as AMD modules in Web AppBuilder and as CommonJS in Node.

## What was tested

Run the tests with Node 18 or later:

```
cd tests
npm install      # installs jsdom, used only by the tests
npm test
```

- **Pure logic** (`docUtils`, `DocumentService`) is tested directly: link splitting, which values become links (including `javascript:` with spaces or tabs hidden in it), UNC handling, file names, type badges, natural sort, filter, click and zoom extents, paging by max record count, `queryAttachments` vs per-feature attachments, the attachment cap, failed attachment requests, maximum features, query errors and cancelled requests.
- **The real `Widget.js` and `setting/Setting.js`** are loaded with a small AMD loader into a jsdom page, against stand-ins for `dojo/*`, `jimu/*` and `esri/*` and fake services. These check the layer drop-down (auto-detect and configured layers), the grouped list, link targets, that feature text isn't parsed as HTML, zoom extents for lines and points, highlight, keyboard zoom, map click with Show all, the filter box, pop-ups off and back on, the click handler removed on close, the where clause combined with the layer filter, a slow load for a layer you left not overwriting the list, the truncation message, and the setting page's field lists, config round-trip and add/remove layer.
- All widget files parse as ES5.

The stand-ins copy only the behavior the widget relies on. They are not Esri's code, so they don't prove that the real `jimu` and API 3.x modules behave the same way. Esri's SDK wasn't downloaded here, since that means accepting Esri's license terms.

## What to test first

These are the parts the stand-ins can't vouch for:

1. **Map service sublayers.** The widget relies on `layerInfo.getLayerObject()` returning a queryable layer (with `url`, `fields`, `objectIdField`) for a sublayer of a map image service. Check that a dynamic service sublayer shows up and lists its documents.
2. **Attachments on your Enterprise version.** Check `supportsQueryAttachments` is picked up from your service (it's read from the layer or its `advancedQueryCapabilities`). If it isn't, the widget falls back to one request per feature, capped at 200.
3. **Token on attachment links** for a secured service: open one from the list in a new tab.
4. **Pop-ups.** The widget turns map pop-ups off while open and back on when closed. If your app normally has them off, untick that setting.
5. **Map click inside a widget controller** (Foldable or Launchpad theme): the widget listens only while open; check that closing the panel stops it.
6. **Large layers.** Try a layer with more than `maxFeatures` features and check the warning, then raise the limit if needed.
