# Kendo Attribute Table widget for ArcGIS Web AppBuilder

A custom widget for **Web AppBuilder for ArcGIS (Developer Edition), 2D apps**, ArcGIS API for JavaScript 3.x. It shows a layer's attribute table in a **Kendo UI for jQuery Grid**: the service does the paging, sorting and filtering, the grid gives you column menus, filters, show/hide, resize and reorder, and the widget ties rows to the map (highlight, zoom, selection sync) and exports to CSV or Excel.

> **Status:** written, parsed as ES5, and tested in Node against stand-ins for Dojo, jimu, the ArcGIS API and Kendo UI (75 tests passing). **Not yet run inside Web AppBuilder, with the real Kendo UI, or against a live service.** Kendo UI is not included: it is a commercial Telerik product and needs your license (see [Kendo UI and the license key](#kendo-ui-and-the-license-key)). See [What was not verified](#what-was-not-verified) and [What to test first](#what-to-test-first).

## What it does

- **Layer drop-down.** Every layer in the web map with attributes is offered (feature layers, map service sublayers, and web map tables where your jimu version lists them), or only the layers you choose in the settings, in your order.
- **Server-side paging.** Rows are read one page at a time (25 / 50 / 100 / 250 per page, you choose), or with **virtual scrolling** where rows load as you scroll. The total row count is always shown.
- **Sorting** on any column, several columns at once (click a second header; the grid shows the sort order). Sorting is done by the service.
- **Column filters** from the grid's filter menu: contains, starts with, equal, greater than, is empty and so on for text; number and date comparisons; a drop-down of descriptions for coded-value domain fields. Filters are turned into a where clause and run on the service.
- **Column menu:** show or hide columns, sort, filter. Columns can be resized and dragged into a new order.
- **Search box** over the fields you pick (by default, the visible text fields). Text fields match "contains", any case; number fields match when you type a number.
- **Map extent only:** only rows whose features are in the current map extent. The table follows the map as you pan and zoom.
- **Row click:** the feature is highlighted on the map and the map zooms to it (lines and polygons zoom to their extent with some room; points center and zoom in to 1:2,400 by default). Ctrl, Cmd or Shift click to select several rows, also across pages.
- **Map selection sync:** when features of the layer are selected on the map (Select widget, another widget, a query), the same rows are selected in the grid. Optionally, rows you click in the grid are selected on the layer too, so other widgets see them.
- **Selected only:** shows just the selected rows. **Zoom to** and **Clear** act on the selection.
- **Export:** **CSV** or **Excel** with every row that matches the current search, filters and extent (not just the page), in the current sort, with the columns you can see, in your column order. Domain codes are written as their descriptions, dates as dates. Capped at 20,000 rows by default.
- **The layer's own filter** (its definition expression, read through jimu's layer filter where the layer info offers one) is always applied, plus an optional where clause per layer from the settings.

## Install

**In the builder (for new apps):**
1. Copy the `KendoAttributeTable` folder into `client/stemapp/widgets/` of your Web AppBuilder Developer Edition install. The folder name must stay `KendoAttributeTable`, matching `name` in `manifest.json`.
2. Restart Web AppBuilder (or reload the builder page), create or open a 2D app, and add **Attribute Table (Kendo)** to a widget controller or as an on-screen widget.
3. Open its settings and set up Kendo UI (next section).

**Into an app you already made:** also copy the folder into `server/apps/<app id>/widgets/`, then add it in that app's builder.

**Into a downloaded / deployed app:** copy the folder into the app's `widgets/` folder and add an entry to the app's `config.json` under a widget pool, for example:

```json
{ "name": "KendoAttributeTable", "uri": "widgets/KendoAttributeTable/Widget", "config": "configs/KendoAttributeTable/config_KendoAttributeTable.json" }
```

**Give it room.** A table needs width and height. Put it in a large panel (the grid fills whatever height the panel gives it and resizes with it), or make it an off-panel widget with a wide `position` in the app config.

Target: Web AppBuilder 2.x (`wabVersion` 2.24 in `manifest.json`). It uses `jimu/BaseWidget`, `jimu/BaseWidgetSetting`, `jimu/LayerInfos/LayerInfos` and the API 3.x modules `esri/tasks/query`, `esri/tasks/QueryTask`, `esri/layers/GraphicsLayer`, `esri/layers/FeatureLayer`, `esri/graphic`, `esri/geometry/Extent`, `esri/geometry/Point`, the simple symbols and `esri/Color`. The code is ES5 so Web AppBuilder loads it as is, but it uses the browser's native `Promise`, so **it won't run in Internet Explorer 11**.

## Kendo UI and the license key

Kendo UI for jQuery is not bundled with the widget. The widget loads it at run time from the addresses in its settings, so you decide which licensed copy and version is used.

### 1. Get a license

You need a Kendo UI for jQuery license from Telerik (a paid license, or their 30-day trial while you evaluate). Nothing in this widget accepts or works around Telerik's terms.

### 2. Choose where Kendo UI loads from

The settings page (section **Kendo UI**) has these addresses. The defaults are:

| Setting | Default | Notes |
|---|---|---|
| jQuery script | `https://code.jquery.com/jquery-3.7.1.min.js` | Telerik lists jQuery 3.7.x as supported by the 2025 and 2026 Kendo releases. |
| Kendo UI script | `https://cdn.jsdelivr.net/npm/@progress/kendo-ui@2026.3.811/umd/kendo.all.min.js` | The address pattern on Telerik's CDN page. **Change the version to the release your license covers.** It must be a build that includes the Grid (`kendo.all.min.js` does). |
| Telerik license script | empty | See step 3. **Required for Kendo UI 2025 Q1 (2025.1.211) and later.** |
| Kendo theme CSS | `https://cdn.jsdelivr.net/npm/@progress/kendo-theme-default@14.5.0/dist/default-ocean-blue.css` | From Telerik's CDN page. One address per line; use the theme version that matches your Kendo release. |
| JSZip script | `https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js` | Only needed for Excel export. Leave empty to turn Excel export off (CSV still works). |
| Use jQuery and Kendo UI already on the page | on | If the app page already loads them (option B below), they are used and nothing is loaded twice. |

To use **your own copy** instead of a CDN (for example on an internal network), put `kendo.all.min.js`, the theme CSS and jQuery on your web server, say under the app's folder in `libs/kendo/`, and enter those addresses. Relative addresses work (they are relative to the app's `index.html`).

### 3. Add the license key

Since Kendo UI 2025 Q1, Telerik requires a license key in every app. For script-tag setups like this one, Telerik's documentation says to:

1. Sign in to your Telerik account, open **License Keys**, choose **View Script Keys**, and pick **Progress Kendo UI for jQuery**.
2. Paste the snippet you get into a new file, for example `telerik-license.js`.
3. Load that file **right after** `kendo.all.min.js` and before any Kendo component is created.

The widget does step 3 for you: put the file on your web server (for example `widgets/KendoAttributeTable/telerik-license.js` in the app, or anywhere your app can reach), and enter its address as **Telerik license script**. The widget loads it straight after the Kendo script and before it builds the grid. The file goes to the browser with the app, just like the Kendo script itself. Keep it out of public code repositories.

If the license script is missing or the key doesn't match the Kendo version, Kendo UI shows its own license warning; see Telerik's "License Activation Errors and Warnings" page.

### 4. (Option B) Load Kendo UI in the app's index.html instead

The widget loads the scripts itself, while it briefly hides Dojo's `define.amd` so jQuery, JSZip and Kendo set their normal globals instead of trying to register with Dojo's AMD loader (see [How Kendo UI is loaded](#how-kendo-ui-is-loaded)). If you prefer the classic setup, or that approach clashes with something else in your app, load everything in the app's `index.html` **before** the ArcGIS API is loaded (before the `init.js` script tag):

```html
<link rel="stylesheet" href="libs/kendo/default-ocean-blue.css" />
<script src="libs/kendo/jquery.min.js"></script>
<script src="libs/kendo/jszip.min.js"></script>
<script src="libs/kendo/kendo.all.min.js"></script>
<script src="libs/kendo/telerik-license.js"></script>
```

Keep **Use jQuery and Kendo UI already on the page** ticked; the widget then loads nothing.

## Settings

**Layers.** Add a block per layer to offer only those layers, in that order. Per layer:
- **Label:** the name in the drop-down (default: the layer's name in the map).
- **Where clause:** always applied, on top of the layer's own filter, for example `STATUS = 'ACTIVE'`.
- **Fields:** tick **Include** for each column, set a **Column title**, untick **Shown** to start a column hidden (users can still show it from the column menu), tick **Search** for the fields the search box looks in, and use ↑ ↓ to set the order. If you leave every field ticked, untouched and in its original order, nothing is stored, so fields added to the service later appear too. The object ID is always read (hidden if you leave it out), because rows are keyed on it.

With no layer blocks, every layer with attributes is offered (untick **When no layers are chosen...** to offer none).

**Table.** Rows per page, page size choices, paging or virtual scrolling, maximum rows to export (20,000), date format (Kendo format, `yyyy-MM-dd HH:mm`), and descriptions instead of codes for coded-value domains.

**Map.** Zoom scale for points, highlight color, zoom on row click, follow the layer's map selection, select clicked rows on the layer too, and whether "Map extent only" starts on.

A few more keys exist only in `config.json`: `clientSortLimit` (5,000, see below), `maxHighlight` (500 features drawn and selected at most), `searchDelayMs` and `extentDelayMs` (pauses before the table reloads while typing or panning), and `kendo.loadTimeoutMs`.

## How the queries work

- **Paging.** Services that support pagination (ArcGIS Server 10.3 and later, ArcGIS Online, Enterprise hosted layers) are read with `resultOffset` / `resultRecordCount` and a count query, sorted on the server. The object ID is always added as the last sort field, so pages don't overlap when sorted values repeat.
- **Older services** (no pagination) are read through their object IDs: all matching IDs first, then the page's rows by ID, put back in order. Sorting there is done in the browser when no more than 5,000 rows match (`clientSortLimit`); above that, rows stay in object ID order and the status line says so.
- **Filters** become standardized SQL. Text comparisons ignore case (`UPPER(FIELD) LIKE '%TEXT%'`). A date picker value means the whole day in the user's time zone, sent to the service in UTC as `timestamp 'YYYY-MM-DD HH:MM:SS'`: "Installed is equal to May 1" matches any time on May 1, "is after May 1" starts on May 2. Domain columns filter by code. A filter value that doesn't fit its column (letters in a number filter) is left out, and the status line says so.
- **Only real fields reach the SQL.** The grid works with keys (`f0`, `f1`, ...) for the columns, and the widget looks each key up in the layer's field list; a value is always written as a quoted literal, a checked number or a timestamp. Column titles are HTML-escaped, and cell values are encoded by the grid.
- **Geometry** is not read for the table. It is read only for the rows you select, generalized to about one screen pixel for drawing (and in full detail for zooming), in the map's spatial reference.

## Selection

- A plain click selects one row; Ctrl / Cmd click adds or removes a row; Shift click selects a range. A Ctrl / Cmd / Shift click keeps rows selected on other pages; a plain click starts a new selection.
- When **Show the layer's map selection in the table** is on and the layer is a feature layer in the map, selections on the map replace the grid's selection (and are drawn, without moving the map). Map service sublayers have no selection of their own, so for them only the grid selects.
- When **Select clicked rows on the layer too** is on, grid clicks call the layer's `selectFeatures` (new selection), so the Select widget and others see the same features.

## Export

- Every row that matches the current search, filters, extent and "Selected only", in the current sort, up to **Maximum rows to export**. The status line counts rows as they are read and says if the export was cut off.
- Only the visible columns, in the grid's current column order, with their titles.
- **CSV:** UTF-8 with a byte order mark (Excel opens accented names correctly), domain descriptions, dates as `yyyy-MM-dd HH:mm:ss` local time. Text that starts with `=`, `+`, `-` or `@` gets a leading apostrophe so spreadsheet programs don't run it as a formula.
- **Excel:** built with `kendo.ooxml.Workbook` (needs JSZip) and saved with `kendo.saveAs`. Numbers and dates stay numbers and dates, the header row is bold and frozen, with filter buttons.

## How Kendo UI is loaded

`lib/kendoLoader.js` runs once per page, the first time the widget opens:
1. Adds the theme CSS links (once).
2. Works out what's missing: jQuery, JSZip, Kendo UI (if Kendo is already there with its Grid, nothing loads).
3. Clears `define.amd` and loads the scripts one after another: jQuery, JSZip, Kendo UI, then the license script. jQuery, JSZip and Kendo's UMD bundle check `define.amd`; with it cleared they set `window.jQuery`, `window.JSZip` and `window.kendo` instead of calling Dojo's `define()`. Dojo's own `define()` doesn't check `define.amd`, so modules Dojo loads meanwhile aren't affected.
4. Puts `define.amd` back, returns a `$` the page had before (`jQuery.noConflict()`), and checks that the Grid is there.

If a script fails or times out (30 s), the widget names its address in the status line and tries again the next time it opens.

## What was not verified

- **Not run in Web AppBuilder** or a browser, and **not against a live ArcGIS service.** The tests use stand-ins for Dojo, jimu and the ArcGIS API copied from the behavior the widget relies on.
- **Not run with the real Kendo UI.** I did not download or install Kendo UI. The tests use a fake jQuery and Kendo that copy the parts the widget calls (`kendoGrid`, `DataSource` with a custom transport and server operations, `select`, `clearSelection`, `kendo.ooxml.Workbook`, `kendo.saveAs`). Things to watch in the real grid: whether column titles are already encoded (they are escaped here, so a title with `&` could show as `&amp;`), and how the pager and virtual scrolling look in a narrow panel.
- **The `define.amd` approach** is the standard way to load UMD libraries next to Dojo, but it was tested only against a fake page. If it causes trouble in your app, use option B (load in `index.html`).
- **The default addresses** for the Kendo script and theme come from Telerik's CDN documentation page and the jQuery version from Telerik's jQuery support page; I didn't open the files themselves. The JSZip address is the usual cdnjs one and wasn't checked either. Your license may cover a different Kendo version.
- **SQL dialect.** Filters use standardized SQL (`UPPER`, `LIKE`, `timestamp '...'`). ArcGIS Online, hosted layers and Enterprise services with standardized queries on accept it. An older ArcGIS Server with standardized queries turned off may need date literals in its database's own form.
- The Excel options for a frozen header row and filter buttons (`freezePane`, `filter`) are as I understand Kendo's Workbook API; if your Kendo version ignores them, the file is still valid.
- `esriFieldTypeDateOnly`, `TimeOnly` and `TimestampOffset` fields are shown and filtered as text.

## What to test first

1. Kendo UI loads (status line moves past "Loading Kendo UI...") and **no license warning** appears once the license script is set.
2. A large layer (10,000+ rows): paging, page size change, a two-column sort, a date filter, a domain filter, the search box.
3. Map extent only, while panning.
4. Click rows (plain, Ctrl, Shift), on a line layer and a point layer; check the zoom.
5. Select features with the Select widget; they should show selected in the grid. Turn on "Select clicked rows on the layer too" and check the Select widget sees grid clicks.
6. CSV and Excel export with a filter on, and with a column hidden and another moved.
7. A map service sublayer from an older ArcGIS Server, if you have one (the no-pagination path).
8. Switching layers, closing and reopening the widget, resizing its panel.

## Tests

The tests are not part of the widget. To run them (Node 18 or later):

```
cd tests
npm install
npm test
```

They cover the SQL building (filters, dates, domains, search, sort, injection attempts), field lists and columns, CSV and Excel data, zoom math, config cleaning, selection merging, paging and export against fake services (paginated and old services), the Kendo loader in a jsdom page, the widget itself with fake Dojo / jimu / ArcGIS / Kendo, the setting page, and checks that the widget folder is valid ES5 and its templates, code and strings agree.

## Files

```
KendoAttributeTable/
  Widget.js, Widget.html, config.json, manifest.json
  css/style.css, images/icon.png, nls/strings.js
  setting/Setting.js, Setting.html, css/style.css, nls/strings.js
  lib/
    kendoLoader.js     loads jQuery, JSZip, Kendo UI and the license script
    TableService.js    pages and exports through query functions
    sqlUtils.js        Kendo filter / sort / search -> where clause and orderByFields
    fieldUtils.js      field list, Kendo columns and schema, rows
    exportUtils.js     CSV text and Excel sheet data
    selectionUtils.js  selection across pages
    geometryUtils.js   zoom extent, highlight symbol type
    configUtils.js     config defaults and cleaning
tests/                 Node tests and stand-ins (not part of the widget)
```

## Sources

- Telerik, [Setting Up the License Key](https://www.telerik.com/kendo-jquery-ui/documentation/intro/installation/licensing/adding-the-license-key) (license script after `kendo.all.min.js`)
- Telerik, [Kendo UI CDN service](https://www.telerik.com/kendo-jquery-ui/documentation/intro/installation/cdn-service) (script and theme addresses)
- Telerik, [jQuery Support](https://www.telerik.com/kendo-jquery-ui/documentation/intro/supporting/jquery-support) (supported jQuery versions)
