# Earthquake List widget for ArcGIS Web AppBuilder

A custom widget for **Web AppBuilder for ArcGIS (Developer Edition), 2D apps**, ArcGIS API for JavaScript 3.x. It lists every earthquake from an earthquake layer, gives each one an icon sized and colored by magnitude, zooms to an earthquake when you click its item, and finds the item when you click the earthquake on the map.

> **Status:** written, parsed as ES5, and tested in Node against stand-ins for Dojo, jimu and the ArcGIS API (75 tests passing). **Not yet run inside Web AppBuilder or against the live USGS service.** No Esri SDK or Web AppBuilder files were downloaded or used. See [What was not verified](#what-was-not-verified) and [What to test first](#what-to-test-first).

## What it does

- **Lists all earthquakes** from the layer (up to 5,000 by default). When the service supports paging and ordering, earthquakes are read biggest first, so if there are more than the maximum, the ones left out are the smallest. Otherwise the widget reads all object IDs, then the features in batches.
- **Magnitude icons.** Each item has a circle in its class color and size, with the magnitude written inside. Default classes:

  | Class | Magnitude | Color | Icon size |
  |---|---|---|---|
  | Minor | under 3.0 | green `#4daf4a` | 18 px |
  | Light | 3.0 to 4.4 | yellow `#f2c200` | 22 px |
  | Moderate | 4.5 to 5.9 | orange `#ff8c1a` | 26 px |
  | Strong | 6.0 to 6.9 | red-orange `#e8471c` | 30 px |
  | Major | 7.0 and up | dark red `#b3001b` | 34 px |
  | Unknown | no magnitude | gray | 18 px |

  A magnitude on a bound goes to the upper class (4.5 is Moderate). Labels, bounds, colors and sizes are all editable in the settings, and you can add or remove classes.
- **Same classes on the map.** When the widget adds the earthquake layer itself, it colors that layer with the same classes (a class breaks renderer), so the map and the list match. A layer that is already in your web map keeps its own symbols.
- **Click an item** (or press Enter on it): the map centers on the earthquake and zooms in to 1:250,000 if it's further out (it never zooms out), a ring is drawn around it, and its popup opens.
- **Click an earthquake on the map:** its item is selected and the list scrolls to it, drawing more of the list first if the item was further down. Paging through a popup with several earthquakes selects each one in turn.
- **Each item shows** the place, how long ago and the date and time (local, or UTC in the settings), depth, the USGS PAGER alert color when there is one, a Tsunami tag when the tsunami flag is set, and a link to the USGS event page (opens in a new tab).
- **Filters and sort:** search by place, minimum magnitude, time window (past hour, day, 7 days, 30 days), and a legend of the classes with counts where a click hides or shows a class. Sort biggest first, smallest first, newest first or oldest first. The count line shows "N of M earthquakes".
- **Long lists** draw 200 items at a time with a "Show more" button, so a few thousand earthquakes don't slow the panel down.
- **Refresh** button, and an automatic refresh every 5 minutes while the panel is open. The selected earthquake stays selected if it's still in the new data.
- **Keyboard:** arrow keys move through the list, Enter or Space selects.
- When an earthquake is selected, the widget publishes `{ earthquake: { oid, magnitude, place, time } }` with `publishData`, so another widget can listen for it.

## Where the earthquakes come from

The settings offer three choices:

1. **An earthquake layer in the map, or else the service address** (default). The widget looks through the web map for a layer whose name mentions earthquakes or seismic events and that has a magnitude field, and uses the first one it finds. If there is none, it adds the layer from the service address below.
2. **A layer in the map** that you pick from a list.
3. **The service address**, always added by the widget.

The default service address is the USGS's own **M2.5+ Recent Earthquakes** layer:

`https://earthquake.usgs.gov/arcgis/rest/services/eq/Recent_Earthquakes/MapServer/0`

Its REST page lists it as a point layer in Web Mercator, with paging and ordering support and a 2,000 record limit, and fields `mag`, `place`, `title`, `event_time_utc_date_fmt` (date), `depth_num`, `url`, `alert`, `tsunami` and `magType`. Any other point feature layer or map service layer with a magnitude field works too, such as an Esri Living Atlas earthquake layer or your own.

A where clause in the settings filters what is read (for example `mag >= 4`). For a layer from the web map, the layer's own filter (definition expression) is also applied.

### Fields

Leave a field empty and the widget finds it by name, ignoring case, spaces and underscores:

| Field | Names tried, in order |
|---|---|
| Magnitude (number fields only) | mag, magnitude, eq_magnitude, prefmag, ml, mw |
| Place / title | place, location, location_name, title, name, region |
| Time | event_time_utc_date_fmt, eventtime, time, datetime, origin_time, event_date, date |
| Depth (km) | depth_num, depth, depth_km |
| Event page link | url, link, event_url, detail_url |
| PAGER alert | alert, pager_alert, alert_level |
| Tsunami flag | tsunami |
| Magnitude type | magtype, magnitude_type |

A field you type that isn't on the layer is reported in the widget's status line, and the guessed field is used instead. Without a magnitude field the widget says so and lists nothing. Without a time field, the time filter is turned off.

## Install

**In the builder (for new apps):**
1. Copy the `EarthquakeList` folder into `client/stemapp/widgets/` of your Web AppBuilder Developer Edition install. The folder name must stay `EarthquakeList`, matching `name` in `manifest.json`.
2. Restart Web AppBuilder (or reload the builder page), create or open a 2D app, and add **Earthquake List** to a widget controller or as an on-screen widget.
3. Open its settings if you want a different layer, fields or classes. The defaults work with no changes.

**Into an app you already made:** also copy the folder into `server/apps/<app id>/widgets/`, then add it in that app's builder.

**Into a downloaded / deployed app:** copy the folder into the app's `widgets/` folder and add an entry to the app's `config.json` under a widget pool, for example:

```json
{ "name": "EarthquakeList", "uri": "widgets/EarthquakeList/Widget", "config": "configs/EarthquakeList/config_EarthquakeList.json" }
```

and copy `config.json` to that config path.

Target: Web AppBuilder 2.x (`wabVersion` 2.24). It uses `jimu/BaseWidget`, `jimu/BaseWidgetSetting`, `jimu/LayerInfos/LayerInfos` and the API 3.x modules `esri/tasks/query`, `esri/tasks/QueryTask`, `esri/layers/FeatureLayer`, `esri/layers/GraphicsLayer`, `esri/graphic`, `esri/geometry/Point`, `esri/symbols/SimpleMarkerSymbol`, `esri/symbols/SimpleLineSymbol`, `esri/renderers/ClassBreaksRenderer`, `esri/InfoTemplate` and `esri/Color`. The code is ES5 so Web AppBuilder loads it as is, but it uses the browser's native `Promise`, so **it won't run in Internet Explorer 11**.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Where the earthquakes come from | Layer in the map, or else the address | See above. |
| Layer in the map | none | Used with "A layer in the map". |
| Service address | USGS M2.5+ Recent Earthquakes | Feature service or map service layer URL. |
| Title for the added layer | Earthquakes (USGS, M2.5+ recent) | Shown in the layer list and the widget's footer. |
| Where clause | `1=1` | |
| Draw the added layer on the map | on | Off: the widget still lists the earthquakes and still selects them when you click near one on the map. |
| Color the added layer by the magnitude classes | on | |
| Fields | all automatic | See the table above. |
| Magnitude classes | five classes above | Label, upper bound, color, icon size (10 to 48 px). The last class has no upper bound. |
| Sort order when opened | Biggest first | |
| Minimum magnitude when opened | any | |
| Time window when opened | all | Hours; values other than 1, 24, 168, 720 get their own entry in the drop-down. |
| Maximum earthquakes to load | 5,000 | |
| Items drawn at a time | 200 | |
| Refresh every | 5 minutes | 0 turns it off. Only runs while the panel is open. |
| Show times in UTC | off | Hovering over a time always shows UTC. |
| Zoom-in scale | 1:250,000 | 0 only centers. |
| Highlight ring color | `#00e5ff` | |
| Map click tolerance | 8 px | Used when the layer isn't drawn as a feature layer the widget can listen to. |
| Zoom on item click / open popup / select on map click | on | |

## How map clicks reach the list

- When the earthquake layer is a feature layer drawn on the map (the layer the widget adds, or a feature layer in the web map), the widget listens to clicks on its features, and to the popup's selection as you page through it.
- Otherwise (for example a map service sublayer drawn as one image), it finds the loaded earthquake nearest the click, within 8 pixels.

## Tests

The `tests` folder is not part of the widget. It needs Node 18 or later:

```
cd tests
npm install
npm test
```

`npm install` gets two test-only packages from npm: `jsdom` (a page in Node) and `acorn` (checks the code is ES5). The tests load the real widget files through a small AMD loader, with stand-ins for Dojo, jimu and the ArcGIS API 3.x (`tests/harness/amd.js`), and fake services. They cover:

- magnitude classes: bounds, cleaning bad class settings, icons, text contrast, legend counts, renderer breaks;
- config cleaning and field matching against the USGS field list;
- building, filtering, sorting and formatting list items, and the nearest earthquake to a click;
- loading: ordered pages with a cap, by ID in batches, retrying IDs a service leaves out, falling back to by ID when paging fails, failures;
- the widget in a page: the USGS layer added and colored, list order and content, click to zoom, ring and popup, map click to select and scroll, filters, legend, sort, keyboard, refresh, auto refresh, a map layer found by name, errors;
- the setting page round trip and class editing;
- the widget folder itself: manifest, ES5, strings and attach points.

## What was not verified

- **Nothing was run inside Web AppBuilder**, with the real Dojo, jimu or ArcGIS API 3.x. The stand-ins copy only the behavior the widget relies on.
- **The live USGS service was not queried.** Its field list and capabilities come from its REST page. If the USGS renames fields, the automatic field matching or the settings take care of it.
- `FeatureLayer` on a **map service** layer URL (the USGS default is `MapServer/0`): the 3.x API supports it, and the service's REST page says it supports paging and ordering, but a real ordered, paged query against it was not run. If that query fails, the widget reads the earthquakes again by ID, so the list still fills; only the "biggest first when over the maximum" choice is lost.
- Which end of a break the 3.x `ClassBreaksRenderer` treats as inclusive. The breaks are set so a magnitude on a bound lands in the upper class either way, matching the list.
- jimu's `LayerInfos` for a map service sublayer: `getLayerObject()` should give an object with `url`, `fields` and `objectIdField`; not checked on a real web map.
- The look of the panel in the real Web AppBuilder themes.

## What to test first

1. Add the widget to a new 2D app with any basemap and open it. You should see the USGS layer appear in color and the list fill, biggest first. Open the browser's network tab: the first requests should be a count query and one or more `query` requests with `orderByFields=mag DESC,OBJECTID ASC`.
2. Click an item: the map should center and zoom in, with a cyan ring and the popup.
3. Click an earthquake on the map: its item should highlight and scroll into view.
4. Try the minimum magnitude box, the time window and a legend chip.
5. If you have an earthquake layer in a web map, open the settings, choose "A layer in the map", pick it, and check that fields are found (the status line says when a field from the settings isn't on the layer).
