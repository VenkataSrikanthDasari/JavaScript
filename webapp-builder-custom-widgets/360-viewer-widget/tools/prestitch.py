#!/usr/bin/env python3
"""
Prepares the photo folders on the IIS server for the 360 Photo Viewer widget, ahead of time.

For every folder under ROOT that holds photos it can:
  --manifest            write manifest.json (the photo list, so IIS needs no directory browsing or code).
  --stitch rig          stitch the photos into pano.jpg the same way the widget does in the browser
                        (directions from even steps round the circle, a manifest or the file names). Use it
                        for big folders, so users don't wait for the browser to stitch.
  --stitch features     stitch with OpenCV's feature matching (pip install opencv-python-headless). Use it for
                        photos taken freehand, where directions aren't known; slower, can fail on blank sky,
                        water or repeating patterns.
When a pano.jpg is made, manifest.json points to it and the widget shows it without stitching.

Examples:
  python prestitch.py \\\\gisfs01\\sitephotos --manifest
  python prestitch.py D:\\inetpub\\sitephotos --manifest --stitch rig --hfov 100
  python prestitch.py D:\\inetpub\\sitephotos --manifest --stitch features --only 12345
  python prestitch.py D:\\inetpub\\sitephotos --manifest --dry-run

Needs Python 3.8+, Pillow and numpy (pip install pillow numpy); OpenCV only for --stitch features.
"""
import argparse
import json
import math
import os
import re
import sys
import tempfile

IMAGE_EXTENSIONS = ('jpg', 'jpeg', 'png', 'webp')
DEFAULT_PRESTITCHED = r'(^|[_\-. ])(pano|panorama|equirect|equirectangular|stitched|360)([_\-. ]|$)'
DEFAULT_EXCLUDE = r'(^|[_\-. ])(thumb|thumbnail|tn)([_\-. ]|$)'
PROJECTIONS = ('rectilinear', 'cylindrical', 'equirect')


def natural_key(name):
    """IMG_2 before IMG_10, like the widget's naturalCompare."""
    return [(0, int(t), len(t)) if t.isdigit() else (1, t.lower(), 0) for t in re.findall(r'\d+|\D+', name)]


def is_prestitched(name, pattern):
    return re.search(pattern, os.path.splitext(name)[0], re.I) is not None


def list_photos(folder, extensions, include=None, exclude=None, prestitched=DEFAULT_PRESTITCHED):
    """(photos, panoramas) directly in a folder, sorted by name."""
    photos, panos = [], []
    for name in os.listdir(folder):
        path = os.path.join(folder, name)
        if not os.path.isfile(path) or name.startswith('.'):
            continue
        if name.rsplit('.', 1)[-1].lower() not in extensions or '.' not in name:
            continue
        if include and not re.search(include, name, re.I):
            continue
        if exclude and re.search(exclude, name, re.I):
            continue
        (panos if is_prestitched(name, prestitched) else photos).append(name)
    return sorted(photos, key=natural_key), sorted(panos, key=natural_key)


def yaw_from_name(name, pattern):
    if not pattern:
        return None
    m = re.search(pattern, name, re.I)
    if not m or m.group(1) is None:
        return None
    try:
        return float(m.group(1))
    except ValueError:
        return None


def read_json(path):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def write_json(path, data):
    """Writes through a temporary file, so IIS never serves half a manifest."""
    folder = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(prefix='.manifest-', suffix='.tmp', dir=folder)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(data, f, indent=2)
            f.write('\n')
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def build_manifest(photos, args, existing=None, panorama=None):
    """Manifest for a folder. A hand-edited existing manifest keeps its images and settings unless --overwrite."""
    if existing and not args.overwrite and isinstance(existing, dict) and existing.get('images'):
        data = dict(existing)
    else:
        images = []
        for name in photos:
            yaw = yaw_from_name(name, args.yaw_from_name)
            images.append({'file': name, 'yaw': yaw} if yaw is not None else name)
        data = {'generator': 'prestitch.py', 'images': images}
        if args.projection:
            data['projection'] = args.projection
        if args.hfov:
            data['hfov'] = args.hfov
        if args.start_yaw:
            data['startYaw'] = args.start_yaw
    if panorama:
        data['panorama'] = panorama
    return data


# ---------------------------------------------------------------------------------------------------------
# Rig stitching: the same camera math as the widget's projection.js / stitchCore.js, with numpy.

def auto_hfov(count, overlap_percent, projection):
    h = 360.0 / max(1, count) * (1 + max(0.0, min(100.0, overlap_percent)) / 100.0)
    return min(h, 170.0) if projection == 'rectilinear' else min(h, 360.0)


def camera(width, height, yaw, pitch, hfov, projection):
    hf = math.radians(min(hfov, 179.0) if projection == 'rectilinear' else hfov)
    if projection == 'rectilinear':
        f = (width / 2.0) / math.tan(hf / 2.0)
    elif projection == 'cylindrical':
        f = (width / 2.0) / (hf / 2.0)
    else:
        f = width / hf
    return {
        'w': width, 'h': height, 'cx': width / 2.0, 'cy': height / 2.0, 'f': f, 'proj': projection, 'hf': hf,
        'sy': math.sin(math.radians(yaw)), 'cyaw': math.cos(math.radians(yaw)),
        'sp': math.sin(math.radians(pitch)), 'cp': math.cos(math.radians(pitch)),
    }


def project(cam, x, y, z):
    """Pixel coordinates of unit directions (arrays) on a photo, and which of them land on it."""
    import numpy as np
    x1 = x * cam['cyaw'] - z * cam['sy']
    z1 = x * cam['sy'] + z * cam['cyaw']
    vy = y * cam['cp'] - z1 * cam['sp']
    vz = y * cam['sp'] + z1 * cam['cp']
    with np.errstate(divide='ignore', invalid='ignore'):
        if cam['proj'] == 'rectilinear':
            ok = vz > 1e-6
            px = cam['cx'] + cam['f'] * x1 / vz
            py = cam['cy'] - cam['f'] * vy / vz
        elif cam['proj'] == 'cylindrical':
            r = np.sqrt(x1 * x1 + vz * vz)
            theta = np.arctan2(x1, vz)
            ok = (r > 1e-9) & (np.abs(theta) <= cam['hf'] / 2)
            px = cam['cx'] + cam['f'] * theta
            py = cam['cy'] - cam['f'] * vy / r
        else:
            ok = np.ones_like(x, dtype=bool)
            px = cam['cx'] + cam['f'] * np.arctan2(x1, vz)
            py = cam['cy'] - cam['f'] * np.arcsin(np.clip(vy, -1, 1))
    ok &= (px >= 0) & (py >= 0) & (px < cam['w']) & (py < cam['h'])
    return np.where(ok, px, 0), np.where(ok, py, 0), ok


def unproject_lat(cam, px, py):
    """Latitude (degrees) of photo pixels, to find how far up and down the panorama has to reach."""
    if cam['proj'] == 'rectilinear':
        x, y, z = (px - cam['cx']) / cam['f'], (cam['cy'] - py) / cam['f'], 1.0
    elif cam['proj'] == 'cylindrical':
        t = (px - cam['cx']) / cam['f']
        x, y, z = math.sin(t), (cam['cy'] - py) / cam['f'], math.cos(t)
    else:
        lon, lat = (px - cam['cx']) / cam['f'], (cam['cy'] - py) / cam['f']
        x, y, z = math.sin(lon) * math.cos(lat), math.sin(lat), math.cos(lon) * math.cos(lat)
    n = math.sqrt(x * x + y * y + z * z)
    y, z = y / n, z / n
    wy = y * cam['cp'] + z * cam['sp']
    return math.degrees(math.asin(max(-1.0, min(1.0, wy))))


def stitch_rig(images, yaws, pitches, hfovs, projection, out_width, feather_percent=15.0, background=(34, 34, 34)):
    """
    images: list of RGB numpy arrays (h, w, 3). Returns (panorama uint8 array, vfov degrees).
    The panorama covers 360 degrees across and a band symmetric about the horizon, as the widget expects
    from a manifest panorama with hfov 360 and the returned vfov.
    """
    import numpy as np
    cams = [camera(im.shape[1], im.shape[0], yaws[i], pitches[i], hfovs[i], projection) for i, im in enumerate(images)]
    lat_extent = 0.0
    for cam in cams:
        for t in np.linspace(0, 1, 49):
            for px, py in ((t * cam['w'], 0.001), (t * cam['w'], cam['h'] - 0.001),
                           (0.001, t * cam['h']), (cam['w'] - 0.001, t * cam['h'])):
                lat_extent = max(lat_extent, abs(unproject_lat(cam, px, py)))
    lat_extent = min(90.0, lat_extent)
    width = int(out_width) // 2 * 2
    height = max(1, int(round(width / 360.0 * 2 * lat_extent)))
    lon = np.radians(-180.0 + (np.arange(width) + 0.5) / width * 360.0)
    lat = np.radians(lat_extent - (np.arange(height) + 0.5) / height * 2 * lat_extent)
    lon, lat = np.meshgrid(lon, lat)
    dx, dy, dz = np.cos(lat) * np.sin(lon), np.sin(lat), np.cos(lat) * np.cos(lon)
    acc = np.zeros((height, width, 3), dtype=np.float64)
    wsum = np.zeros((height, width), dtype=np.float64)
    for cam, im in zip(cams, images):
        px, py, ok = project(cam, dx, dy, dz)
        if not ok.any():
            continue
        w = np.ones_like(px)
        if feather_percent > 0:
            fx, fy = max(1.0, cam['w'] * feather_percent / 100.0), max(1.0, cam['h'] * feather_percent / 100.0)
            w = np.clip(np.minimum(px, cam['w'] - px) / fx, 0, 1) * np.clip(np.minimum(py, cam['h'] - py) / fy, 0, 1)
            w = np.maximum(w, 1e-4)
        w = np.where(ok, w, 0.0)
        # Bilinear lookup with pixel centers at +0.5, like stitchCore.js.
        fxp, fyp = px - 0.5, py - 0.5
        x0, y0 = np.floor(fxp).astype(np.int64), np.floor(fyp).astype(np.int64)
        ax, ay = (fxp - x0)[..., None], (fyp - y0)[..., None]
        xa, xb = np.clip(x0, 0, cam['w'] - 1), np.clip(x0 + 1, 0, cam['w'] - 1)
        ya, yb = np.clip(y0, 0, cam['h'] - 1), np.clip(y0 + 1, 0, cam['h'] - 1)
        src = im.astype(np.float64)
        sample = (src[ya, xa] * (1 - ax) * (1 - ay) + src[ya, xb] * ax * (1 - ay) +
                  src[yb, xa] * (1 - ax) * ay + src[yb, xb] * ax * ay)
        acc += sample * w[..., None]
        wsum += w
    out = np.empty((height, width, 3), dtype=np.uint8)
    filled = wsum > 0
    out[filled] = np.clip(acc[filled] / wsum[filled][:, None], 0, 255).astype(np.uint8)
    out[~filled] = background
    return out, 2 * lat_extent


def stitch_features(paths, max_width):
    """OpenCV feature-matching stitch. Returns an RGB numpy array, or raises RuntimeError."""
    try:
        import cv2
    except ImportError:
        raise RuntimeError('OpenCV is not installed (pip install opencv-python-headless)')
    import numpy as np
    imgs = []
    for p in paths:
        im = cv2.imread(p, cv2.IMREAD_COLOR)
        if im is None:
            raise RuntimeError('could not read ' + os.path.basename(p))
        imgs.append(im)
    stitcher = cv2.Stitcher_create(cv2.Stitcher_PANORAMA)
    status, pano = stitcher.stitch(imgs)
    if status != cv2.Stitcher_OK:
        names = {1: 'not enough overlap or features', 2: 'could not match the photos', 3: 'camera adjustment failed'}
        raise RuntimeError('OpenCV could not stitch: ' + names.get(status, 'status %d' % status))
    if pano.shape[1] > max_width:
        s = max_width / float(pano.shape[1])
        pano = cv2.resize(pano, (max_width, max(1, int(pano.shape[0] * s))), interpolation=cv2.INTER_AREA)
    return np.ascontiguousarray(pano[:, :, ::-1])


def save_jpeg(array, path, quality=92):
    from PIL import Image
    folder = os.path.dirname(path)
    fd, tmp = tempfile.mkstemp(prefix='.pano-', suffix='.jpg', dir=folder)
    os.close(fd)
    try:
        Image.fromarray(array).save(tmp, 'JPEG', quality=quality)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def load_rgb(path, scale_to_width=None):
    import numpy as np
    from PIL import Image, ImageOps
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGB')
    if scale_to_width and im.width > scale_to_width:
        im = im.resize((scale_to_width, max(1, round(im.height * scale_to_width / im.width))), Image.LANCZOS)
    return np.asarray(im)


def rig_settings(photos, manifest, args):
    """Directions and field of view for each photo: manifest entries, then file names, then even steps."""
    entries = {}
    defaults = {}
    if isinstance(manifest, dict):
        for item in manifest.get('images') or []:
            if isinstance(item, dict) and item.get('file'):
                entries[item['file']] = item
        defaults = manifest
    projection = args.projection or defaults.get('projection') or 'rectilinear'
    if projection not in PROJECTIONS:
        projection = 'rectilinear'
    n = len(photos)
    hfov_default = args.hfov or defaults.get('hfov') or auto_hfov(n, args.overlap, projection)
    start = args.start_yaw if args.start_yaw else (defaults.get('startYaw') or 0.0)
    step = 360.0 / n * (-1 if args.counterclockwise else 1)
    yaws, pitches, hfovs = [], [], []
    given = []
    for name in photos:
        e = entries.get(name, {})
        y = e.get('yaw')
        if y is None:
            y = yaw_from_name(name, args.yaw_from_name)
        given.append(y)
        pitches.append(float(e.get('pitch') or 0.0))
        hfovs.append(float(e.get('hfov') or hfov_default))
    if all(v is not None for v in given):
        yaws = [float(v) for v in given]
    else:
        yaws = [start + i * step for i in range(n)]
    return yaws, pitches, hfovs, projection


def process_folder(folder, args, log):
    photos, panos = list_photos(folder, args.extensions, args.include, args.exclude, args.prestitched_pattern)
    if not photos and not panos:
        return False
    manifest_path = os.path.join(folder, args.manifest_name)
    existing = read_json(manifest_path)
    panorama = None
    pano_path = os.path.join(folder, args.pano_name)

    if args.stitch and len(photos) >= 2:
        if os.path.exists(pano_path) and not args.overwrite:
            log('  %s exists, not stitched again (use --overwrite)' % args.pano_name)
        elif args.dry_run:
            log('  would stitch %d photos into %s (%s)' % (len(photos), args.pano_name, args.stitch))
        else:
            paths = [os.path.join(folder, p) for p in photos]
            try:
                if args.stitch == 'features':
                    pano = stitch_features(paths, args.max_width)
                    vfov = None
                else:
                    yaws, pitches, hfovs, projection = rig_settings(photos, existing, args)
                    first = load_rgb(paths[0])
                    px_per_deg = (first.shape[1] / 2.0) / math.tan(math.radians(min(hfovs[0], 179) / 2.0)) * math.pi / 180 \
                        if projection == 'rectilinear' else first.shape[1] / hfovs[0]
                    out_width = int(min(args.max_width, args.width or round(360 * px_per_deg)))
                    shrink = min(1.0, out_width / 360.0 * 1.25 / max(1e-6, px_per_deg))
                    target_w = max(64, int(first.shape[1] * shrink)) if shrink < 1 else None
                    images = [load_rgb(p, target_w) for p in paths]
                    pano, vfov = stitch_rig(images, yaws, pitches, hfovs, projection, out_width, args.feather)
                save_jpeg(pano, pano_path)
                panorama = {'file': args.pano_name, 'hfov': 360}
                if vfov:
                    panorama['vfov'] = round(vfov, 3)
                log('  stitched %d photos into %s (%dx%d)' % (len(photos), args.pano_name, pano.shape[1], pano.shape[0]))
            except Exception as e:  # keep going with the other folders
                log('  could not stitch: %s' % e)
    if panorama is None and os.path.exists(pano_path):
        panorama = (existing or {}).get('panorama') if isinstance(existing, dict) and existing.get('panorama') else args.pano_name
    elif panorama is None and panos:
        panorama = panos[0]

    if args.manifest:
        data = build_manifest(photos, args, existing, panorama)
        if args.dry_run:
            log('  would write %s (%d photos%s)' % (args.manifest_name, len(photos), ', panorama ' + str(panorama) if panorama else ''))
        else:
            write_json(manifest_path, data)
            log('  wrote %s (%d photos)' % (args.manifest_name, len(photos)))
    return True


def main(argv=None):
    p = argparse.ArgumentParser(description='Prepare IIS photo folders for the 360 Photo Viewer widget.')
    p.add_argument('root', help='folder that holds one sub-folder of photos per feature (a UNC path works)')
    p.add_argument('--manifest', action='store_true', help='write manifest.json in each folder')
    p.add_argument('--stitch', choices=('rig', 'features'), help='also make pano.jpg (see the top of this file)')
    p.add_argument('--only', action='append', default=[], help='only this sub-folder name (repeatable)')
    p.add_argument('--no-recurse', action='store_true', help='only ROOT and its direct sub-folders')
    p.add_argument('--extensions', default=','.join(IMAGE_EXTENSIONS))
    p.add_argument('--include', default='', help='only files whose name matches this regular expression')
    p.add_argument('--exclude', default=DEFAULT_EXCLUDE, help='leave out files whose name matches')
    p.add_argument('--prestitched-pattern', default=DEFAULT_PRESTITCHED)
    p.add_argument('--yaw-from-name', default='', help=r'regular expression whose first group is the direction, e.g. _(\d{1,3})\.jpe?g$')
    p.add_argument('--projection', choices=PROJECTIONS, default=None)
    p.add_argument('--hfov', type=float, default=0.0, help='degrees across one photo (0 = 360/N plus --overlap)')
    p.add_argument('--overlap', type=float, default=20.0)
    p.add_argument('--start-yaw', type=float, default=0.0)
    p.add_argument('--counterclockwise', action='store_true')
    p.add_argument('--feather', type=float, default=15.0)
    p.add_argument('--width', type=int, default=0, help='panorama width (0 = as sharp as the photos)')
    p.add_argument('--max-width', type=int, default=8192)
    p.add_argument('--manifest-name', default='manifest.json')
    p.add_argument('--pano-name', default='pano.jpg')
    p.add_argument('--overwrite', action='store_true', help='replace existing manifest.json and pano.jpg')
    p.add_argument('--dry-run', action='store_true', help='only say what would be done')
    args = p.parse_args(argv)
    args.extensions = tuple(e.strip().lstrip('.').lower() for e in args.extensions.split(',') if e.strip())
    if not args.manifest and not args.stitch:
        p.error('choose --manifest, --stitch or both')
    for pattern in (args.include, args.exclude, args.prestitched_pattern, args.yaw_from_name):
        if pattern:
            try:
                re.compile(pattern)
            except re.error as e:
                p.error('bad regular expression %r: %s' % (pattern, e))
    if not os.path.isdir(args.root):
        p.error('not a folder: ' + args.root)
    if os.path.splitext(args.pano_name)[0] and not is_prestitched(args.pano_name, args.prestitched_pattern):
        print('note: %s does not match the panorama name pattern; the manifest still points to it' % args.pano_name)

    done = 0
    for current, dirs, _files in os.walk(args.root):
        dirs[:] = sorted((d for d in dirs if not d.startswith('.')), key=natural_key)
        depth = os.path.relpath(current, args.root).count(os.sep) + (0 if current == args.root else 1)
        if args.no_recurse and depth >= 1:
            dirs[:] = []
        if args.only and os.path.basename(current) not in args.only:
            continue
        lines = []
        if process_folder(current, args, lines.append):
            done += 1
            print(current)
            for line in lines:
                print(line)
    print('%d folder(s) with photos' % done)
    return 0


if __name__ == '__main__':
    sys.exit(main())
