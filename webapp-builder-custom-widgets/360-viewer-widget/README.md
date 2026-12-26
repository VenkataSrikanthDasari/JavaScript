# 360 Photo Viewer widget for Web AppBuilder (Pano360)

A custom widget for **ArcGIS Web AppBuilder Developer Edition** (2D apps, ArcGIS API for JavaScript 3.x). The user clicks a feature on the map. The widget finds that feature's photo folder on your IIS server, lists the photos in it, stitches them into one 360 panorama and shows it in a viewer the user can drag around and zoom.

> **Status:** written and tested outside Web AppBuilder. The whole widget ran in headless Chrome with real Dojo 1.17 and dijit, with stand-ins for `jimu` and the ArcGIS API, against a local web server that behaves like IIS directory browsing on another site (so CORS was real). Not yet run inside Web AppBuilder or against your IIS server. See [What was tested](#what-was-tested) and [What to test first](#what-to-test-first).

## What it does

1. **Pick a feature.** Click it on the map (the widget queries the photo layers around the click), or open it in the map popup. The feature is highlighted.
2. **Find its folder.** A URL template with field names, for example `https://gisweb.example.com/sitephotos/{SITE_ID}/`. A field can also hold the whole folder as a URL or a UNC path (`\\gisfs01\photos\Site 12`), which a path mapping turns into a web address.
3. **List the photos** in that folder: a `manifest.json`, a small listing service (`list.ashx`), or IIS directory browsing (see [Listing the photos](#listing-the-photos-on-iis)). Thumbnails (`_tn`, `thumb`) and non-images are left out; names are sorted the way people count (`IMG_2` before `IMG_10`).
4. **Show a panorama:**
   - If the folder already has a stitched panorama (a file named like `pano.jpg`, `*_panorama.jpg`, `*_360.jpg`, or one a manifest names), it is shown as it is.
   - Otherwise the photos are **stitched in the browser** into an equirectangular panorama.
   - A folder with one photo shows that photo.
5. **Look around:** drag (mouse, touch, pen), pinch or wheel to zoom, the arrow keys (Shift for bigger steps), `+` / `−`, `Home` or double-click to go back to the start, full screen, optional slow turning. **Save panorama** downloads the stitched result as a JPEG. Put it back in the folder as `pano.jpg` and the next user gets it without stitching.

The last two stitched panoramas stay in memory, so going back to a feature is instant.

## Stitching: in the browser, or ahead of time

**Decision: the widget stitches in the browser from known camera directions. Photos taken freehand, or very big folders, are stitched ahead of time with `tools/prestitch.py`, and the widget then shows that file.**

How the browser stitch works: each photo is treated as a camera pointing in a known direction. Without other information, the photos are taken in capture order, spread evenly round the circle (photo 1 at the start direction, photo 2 at 360/N degrees, and so on), each as wide as 360/N plus an overlap (20% by default). That is what a fixed camera rig, a pole-mounted camera or a tripod turned in equal steps produces. Directions can also come from the file names (`STA1200_090.jpg`) or from a manifest, which can also hold a tilt (pitch) and field of view per photo, so a ring tilted up plus a ring tilted down works too. For every pixel of the panorama the widget finds which photos see that direction, reprojects them properly (ordinary lens, cylindrical strip or equirectangular slice) and blends the overlaps with feathered edges, so seams fade instead of cutting. This is a real stitch, not photos pasted side by side, but it does not look for matching details between photos.

Why not feature-matching stitching in the browser:

- It would mean loading OpenCV compiled to WebAssembly (about 8 to 10 MB) into the app, and seconds to minutes of CPU per folder on every click, plus a lot of memory, which tablets in the field don't have.
- It fails unpredictably on what pipeline and site photos are full of: sky, gravel, water, pipe, repeating fences. A failed match leaves the user with nothing.
- The photos on IIS don't change after they're uploaded, so stitching each folder once on the server costs less than stitching it on every click.

The direction-based stitch is quick and gives the same result every time. In the browser test, six 640 × 480 photos were listed, loaded and stitched in about 0.3 s. Eight 12-megapixel photos stitch into an 8192-pixel-wide panorama in about 0.5 s of CPU, plus the time to download and decode the photos. If your photos were taken freehand (no fixed directions), run `prestitch.py --stitch features` on the server once, and the widget shows the result.

## Install

1. Copy the `Pano360` folder into `client/stemapp/widgets/` of your Web AppBuilder Developer Edition install (for new apps). For an app you already made, also copy it into `server/apps/<app id>/widgets/`.
2. Restart Web AppBuilder (or refresh the builder), open the app, and add **360 Photo Viewer** from the widget list (a panel widget).
3. In its settings, set the **folder URL template** and pick the photo layer(s). Save the app.
4. Make the photo folders listable and readable from the app's site (next section).

Written for Web AppBuilder Developer Edition 2.24 (`wabVersion` in `manifest.json`), 2D apps. It uses only Dojo, dijit and ArcGIS API 3.x modules that Web AppBuilder already loads, plus `jimu/BaseWidget` and `jimu/BaseWidgetSetting`. Nothing is loaded from a CDN, and there is no third-party library. The code is plain ES5 so it loads without a build step. It needs a browser with WebGL (every current browser; Internet Explorer 11 is not tested).

## Listing the photos on IIS

A browser can't list a folder by itself, so the server has to help. Pick one (the widget's default, **Automatic**, tries them in this order):

| Way | What to do on the server | Notes |
|---|---|---|
| **manifest.json** in each folder | Run `tools/prestitch.py ROOT --manifest` (once, and again when photos are added), or write the files yourself | Works on any static site, nothing to switch on. Can hold each photo's direction. Recommended |
| **Listing service** | Copy `server/iis/list.ashx` into the root of the photo site, set the widget's listing service URL to `https://gisweb.example.com/sitephotos/list.ashx?folder={folderPath}` | Needs the ASP.NET 4.x feature in IIS. Lists only images, only below `Pano360.RootVirtualPath`, refuses `..`. Not compiled here: test it first |
| **IIS directory browsing** | Turn on Directory Browsing for the photo folder (IIS Manager, or `<directoryBrowse enabled="true" />`) | No files to keep up to date, but anyone who can reach the site can browse every folder |

**CORS.** The widget reads the photos' pixels (to stitch them and to draw them with WebGL) and reads the listing. If the Web AppBuilder app and the photos are on different sites (scheme, host or port differ), the photo site has to send `Access-Control-Allow-Origin` with the app's address. `server/iis/web.config.sample` has the lines to add. Without it, the widget says the server does not allow this app to read the photos. Same site, nothing to do.

**Windows Authentication.** If the photo site requires Windows sign-in, turn on "Send the user's Windows sign-in" in the widget settings and add `Access-Control-Allow-Credentials: true` (sample in the web.config). `Access-Control-Allow-Origin` must then be the app's exact address, not `*`.

### manifest.json

```json
{
  "images": [
    "IMG_0001.jpg",
    { "file": "IMG_0002.jpg", "yaw": 60, "pitch": 0, "hfov": 80 }
  ],
  "projection": "rectilinear",
  "hfov": 80,
  "startYaw": 0,
  "panorama": { "file": "pano.jpg", "hfov": 360, "vfov": 120 }
}
```

All keys are optional, and a plain list of names works too: `["a.jpg", "b.jpg"]`. The photos are stitched in the order listed. `yaw` is degrees clockwise from the panorama's center (use compass headings and the viewer opens facing north). `panorama` makes the widget show that file instead of stitching; `vfov` is how many degrees it covers top to bottom (default: worked out from its shape, centered on the horizon). File names must be plain names in the same folder.

## Settings

| Setting | Default | Notes |
|---|---|---|
| Layers to pick features from | empty (every visible feature layer) | Layer ids, `mapServiceLayerId/3` for a map image sub-layer, or REST URLs. The setting page lists the map's layers as buttons |
| Pick the feature the user clicks | on | |
| Follow the map popup | on | The click and the popup often report the same feature; it is loaded once |
| Click tolerance | 6 px | |
| Field that names the feature | empty | Shown in the header. Empty = layer name and object id |
| Highlight color | `#e8590c` | |
| Folder URL template | `https://gisweb.example.com/sitephotos/{SITE_ID}/` | `{FIELD}` one folder, `{FIELD\|raw}` a path with `/` or `\`, `{FIELD\|url}` alone = the field holds the whole folder. Field names in any case. `.` and `..` are refused |
| Path mappings | none | One per line: `\\gisfs01\photos => https://gisfs01.example.com/photos` |
| How to list the photos | Automatic | manifest.json, then the listing service (if set), then directory browsing |
| Manifest file name | `manifest.json` | |
| Listing service URL | empty | `{folderPath}` = the folder's path on the server, `{folderUrl}` = the whole URL |
| Send the user's Windows sign-in | off | |
| File types | `jpg,jpeg,png,webp` | |
| Only / leave out files matching | empty / thumbnails | Regular expressions, any case |
| Read each photo's direction from its name | empty | First group = degrees, e.g. `_(\d{1,3})\.jpe?g$` |
| Most photos to stitch | 36 | |
| When to stitch | use a stitched panorama if there is one | Or always stitch, or never stitch |
| Name of a stitched panorama | `pano`, `panorama`, `equirect`, `stitched` or `360` as a word in the name | Regular expression |
| Photo type | ordinary photos | Or cylindrical strips, or equirectangular slices |
| Field of view across one photo | 0 (360 / N plus the overlap) | Set it if you know your lens: much better results |
| Overlap | 20% | Used only when the field of view is 0 |
| Direction of the first photo | 0 | |
| Photos go round clockwise | on | |
| Blend width at photo edges | 15% | 0 = hard seams |
| Panorama width | 0 (as sharp as the photos) | |
| Largest panorama width | 8192 px | Also limited by the device's GPU and a 33-megapixel budget (8192 × 4096) |
| Let users save the stitched panorama | on | |
| Starting field of view / most zoomed in / out | 75° / 30° / 110° | |
| Turn slowly until the user moves | off, 3° per second | |

## tools/prestitch.py

Runs on the server (or any machine that can reach the photo share). Needs Python 3.8+, `pip install pillow numpy`, and `opencv-python-headless` only for `--stitch features`.

```
python prestitch.py D:\inetpub\sitephotos --manifest                       # manifest.json in every photo folder
python prestitch.py D:\inetpub\sitephotos --manifest --stitch rig --hfov 80 # also pano.jpg, the same way the widget stitches
python prestitch.py D:\inetpub\sitephotos --manifest --stitch features     # pano.jpg with OpenCV feature matching (freehand photos)
python prestitch.py \\gisfs01\sitephotos --manifest --only 12345 --dry-run  # one folder, only say what would happen
```

A manifest you edited by hand (with directions) is kept, unless you pass `--overwrite`; a new `pano.jpg` is added to it. An existing `pano.jpg` is not stitched again without `--overwrite`. Files are written through a temporary file, so IIS never serves half a file. `--stitch features` assumes the photos go all the way round (OpenCV made exactly a 360-degree strip in the test); check one result before running it on everything.

## Limits

- The browser stitch uses the directions it is given; it does not find them. Photos that weren't taken in even steps (or with directions in the names or a manifest) need `prestitch.py --stitch features`.
- No exposure or color matching between photos: the edge blending hides small differences, not big ones (one photo into the sun).
- Parallax: objects close to the camera can show doubled edges where photos overlap, as with any stitch from a rig whose lenses aren't at one point.
- The sky and ground above and below what the photos cover are left dark.
- Map image layer features picked through the popup carry only the popup's fields. If the folder field isn't in the popup, list that sub-layer (`layerId/3`) in "Layers to pick features from", so the widget queries it with every field.
- One panorama at a time per widget; no hotspots, tours, video or multi-resolution tiles.
- Stitching runs on the page's main thread in short slices (about 30 ms each), so the map stays usable, but a very large panorama on a slow tablet can take a few seconds.
- Very large panoramas are scaled down to the device's GPU limit (often 8192 or 16384 pixels wide; less on older phones).

## What was tested

- **Headless Chrome, whole widget** (`tests/browser/run.js`): real Dojo 1.17 and dijit loading the unchanged widget folder, the real viewer (software WebGL), listing, image loading and stitcher; `jimu/BaseWidget`, `jimu/BaseWidgetSetting` and the ArcGIS API modules replaced by small stand-ins. A local server played the IIS photo site on another origin, writing directory listings in IIS's format. Checked: a feature with six photos is listed, filtered, stitched and shown facing the first photo; turning right shows the second, third and fourth quarter of the scene in the right colors; a manifest that names `pano.jpg` shows it without stitching; IIS refusing to list a folder (403) and a site without CORS give the right messages; a click on empty map; going back to a feature uses the panorama in memory; the setting page loads the config and gives the same config back, and refuses a bad regular expression; Save panorama produces a JPEG; no script errors. This run found two bugs that are now fixed: `'use strict'` breaks Dojo's `this.inherited()` (the widget would not have started in Web AppBuilder), and Dojo promises can't take extra properties.
- **Logic tests** (`node --test` in `tests/`, 47 tests): camera math, folder URL templates (encoding, `|raw`, `|url`, UNC mappings, `..` refused), IIS and Apache listing pages, manifests, the listing service answer, filtering and natural sort, what to show for a folder, the stitch plan (directions, field of view, coverage, crops that wrap, poles, size limits) and a round trip: photos rendered from a known scene with each camera model are stitched back and compared with the scene. Also checks the widget folder itself: files the manifest promises, plain ES5 JavaScript, templates, code and strings agree, every error has a message, the setting page covers every config key. Widget.js also runs with stand-ins to check the order of events (a slow answer for an older feature can't replace a newer one; the same feature from click and popup loads once).
- **prestitch.py** (`python3 -m unittest` in `tests/`, 9 tests): manifests, keeping a hand-edited manifest, dry run, the rig stitch against a known scene, the rig stitch against the widget's own browser stitch (they agree to within one color level), and an OpenCV feature-matching stitch of eight textured photos (OpenCV 5.1).
- **Not run:** inside Web AppBuilder; the real `jimu` and ArcGIS API 3.x (the map click query, popup selection, highlight graphics, and the setting page's layer buttons ran only against stand-ins written from the documented API); `list.ashx` (not compiled; written for .NET Framework 4.x); your IIS server, its CORS and Windows Authentication; real camera photos; phones and tablets; Esri's SDK was not downloaded.

## What to test first

1. The widget appears in the builder's widget list, its settings open, and saving them works.
2. Set the template to a folder you know, with directory browsing on, on the same site as the app. Click that feature: photos load and stitch.
3. Compare the result with the photos. If seams don't line up, set the real field of view of your camera in degrees across one photo, and check the start direction and clockwise setting. These three matter most.
4. Put the app and the photos on different sites and add the CORS header from `web.config.sample`.
5. Try a folder with a `pano.jpg`, an empty folder, a feature with no value in the folder field.
6. Click a feature from a map image layer through the popup.
7. Run `prestitch.py --manifest --dry-run` against a copy of the photo share, then for real, and set the listing to manifest.json.
8. If you use `list.ashx`: open `list.ashx?folder=/sitephotos/<one folder>/` in a browser first.
9. A secured photo site with Windows Authentication, if you have one.
10. A tablet, with a folder of full-size photos.

## Files

```
Pano360/                       copy this folder into client/stemapp/widgets/
  manifest.json, config.json, Widget.html, Widget.js, css/style.css, images/icon.png, nls/strings.js
  setting/Setting.html, Setting.js, css/style.css, nls/strings.js
  lib/folderUrl.js             folder URL from the template and the feature's fields
  lib/listing.js               reads manifests, listing service answers and IIS listing pages; decides what to show
  lib/folderLister.js          the listing requests (XMLHttpRequest, not through the ArcGIS proxy)
  lib/projection.js            camera models: ordinary photo, cylindrical, equirectangular slice
  lib/stitchPlan.js            directions, fields of view, panorama size and coverage
  lib/stitchCore.js            the stitch itself, on plain pixel arrays
  lib/stitcher.js              loads photos and runs the stitch in slices in the browser
  lib/imageLoader.js           loads photos with CORS, scales them
  lib/panoRenderer.js          WebGL 360 viewer (from the Experience Builder 360 viewer)
  lib/viewMath.js              camera math for the viewer (same origin)
  lib/featurePicker.js         map click query, popup feature fields, highlight (ArcGIS API 3.x)
server/iis/list.ashx           optional listing service
server/iis/web.config.sample   directory browsing, MIME types, CORS
tools/prestitch.py             manifests and pano.jpg ahead of time
tests/                         logic tests (node --test), prestitch tests (python3 -m unittest),
                               browser check (npm install, then node browser/run.js; downloads Chrome)
```

The viewer's renderer and camera math come from the Experience Builder 360 Image Viewer widget in this project, rewritten as plain ES5 AMD modules for Web AppBuilder.
