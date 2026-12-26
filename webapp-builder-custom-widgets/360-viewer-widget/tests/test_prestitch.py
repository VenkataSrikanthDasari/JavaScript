"""Tests for tools/prestitch.py. Run: python3 -m unittest discover -s tests -p 'test_*.py'"""
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'tools'))
import prestitch  # noqa: E402


def scene(lon, lat):
    """Smooth colors as a function of direction (degrees), the same scene as stitch.test.js."""
    r = 128 + 100 * np.sin(np.radians(lon) * 3)
    g = 128 + 100 * np.cos(np.radians(lat) * 4)
    b = 128 + 80 * np.sin(np.radians(lon + lat) * 2)
    return np.stack([r, g, b], axis=-1)


def photo(width, height, yaw, pitch, hfov):
    """A rectilinear photo of the scene (pixel centers at +0.5)."""
    f = (width / 2.0) / math.tan(math.radians(hfov) / 2)
    px, py = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    x, y, z = (px - width / 2.0) / f, (height / 2.0 - py) / f, np.ones_like(px)
    n = np.sqrt(x * x + y * y + z * z)
    x, y, z = x / n, y / n, z / n
    cp, sp = math.cos(math.radians(pitch)), math.sin(math.radians(pitch))
    cy, sy = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    y1, z1 = y * cp + z * sp, -y * sp + z * cp
    wx, wy, wz = x * cy + z1 * sy, y1, -x * sy + z1 * cy
    lon, lat = np.degrees(np.arctan2(wx, wz)), np.degrees(np.arcsin(np.clip(wy, -1, 1)))
    return np.clip(np.rint(scene(lon, lat)), 0, 255).astype(np.uint8)


def read_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def write_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f)


class Args:
    """Default command line, like argparse would give."""
    def __init__(self, **kw):
        self.manifest = True
        self.stitch = None
        self.only = []
        self.no_recurse = False
        self.extensions = prestitch.IMAGE_EXTENSIONS
        self.include = ''
        self.exclude = prestitch.DEFAULT_EXCLUDE
        self.prestitched_pattern = prestitch.DEFAULT_PRESTITCHED
        self.yaw_from_name = ''
        self.projection = None
        self.hfov = 0.0
        self.overlap = 20.0
        self.start_yaw = 0.0
        self.counterclockwise = False
        self.feather = 15.0
        self.width = 0
        self.max_width = 8192
        self.manifest_name = 'manifest.json'
        self.pano_name = 'pano.jpg'
        self.overwrite = False
        self.dry_run = False
        self.__dict__.update(kw)


class PrestitchTests(unittest.TestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='prestitch-test-')

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def folder(self, name, files):
        d = os.path.join(self.root, name)
        os.makedirs(d, exist_ok=True)
        for f, arr in files.items():
            if arr is None:
                with open(os.path.join(d, f), 'w') as fh:
                    fh.write('x')
            else:
                Image.fromarray(arr).save(os.path.join(d, f))
        return d

    def test_manifest_lists_photos_sorted_and_reads_directions(self):
        blank = np.zeros((8, 8, 3), np.uint8)
        d = self.folder('S1', {'s_270.jpg': blank, 's_090.jpg': blank, 's_000.jpg': blank, 's_000_tn.jpg': blank,
                               'notes.txt': None, 'old_pano.jpg': blank})
        prestitch.process_folder(d, Args(yaw_from_name=r'_(\d{3})\.jpg$'), lambda s: None)
        m = read_json(os.path.join(d, 'manifest.json'))
        self.assertEqual([i['file'] for i in m['images']], ['s_000.jpg', 's_090.jpg', 's_270.jpg'])
        self.assertEqual([i['yaw'] for i in m['images']], [0, 90, 270])
        self.assertEqual(m['panorama'], 'old_pano.jpg')

    def test_hand_edited_manifest_is_kept_unless_overwrite(self):
        blank = np.zeros((8, 8, 3), np.uint8)
        d = self.folder('S2', {'a.jpg': blank, 'b.jpg': blank})
        mine = {'images': [{'file': 'b.jpg', 'yaw': 10}, {'file': 'a.jpg', 'yaw': 190}], 'note': 'mine'}
        write_json(os.path.join(d, 'manifest.json'), mine)
        prestitch.process_folder(d, Args(), lambda s: None)
        self.assertEqual(read_json(os.path.join(d, 'manifest.json')), mine)
        prestitch.process_folder(d, Args(overwrite=True), lambda s: None)
        self.assertEqual(read_json(os.path.join(d, 'manifest.json'))['images'], ['a.jpg', 'b.jpg'])

    def test_dry_run_writes_nothing(self):
        blank = np.zeros((8, 8, 3), np.uint8)
        d = self.folder('S3', {'a.jpg': blank, 'b.jpg': blank})
        log = []
        prestitch.process_folder(d, Args(dry_run=True, stitch='rig'), log.append)
        self.assertEqual(sorted(os.listdir(d)), ['a.jpg', 'b.jpg'])
        self.assertTrue(any('would stitch 2 photos' in line for line in log))

    def test_rig_stitch_rebuilds_the_scene_and_points_the_manifest_at_it(self):
        n, w, h, hfov = 6, 320, 240, 80
        files = {'IMG_%d.png' % (i + 1): photo(w, h, i * 60, 0, hfov) for i in range(n)}
        d = self.folder('S4', files)
        prestitch.process_folder(d, Args(stitch='rig', hfov=hfov, width=1440), lambda s: None)
        m = read_json(os.path.join(d, 'manifest.json'))
        self.assertEqual(m['panorama']['file'], 'pano.jpg')
        self.assertEqual(m['panorama']['hfov'], 360)
        pano = np.asarray(Image.open(os.path.join(d, 'pano.jpg')).convert('RGB')).astype(float)
        self.assertEqual(pano.shape[1], 1440)
        vfov = m['panorama']['vfov']
        self.assertAlmostEqual(pano.shape[0], 1440 / 360.0 * vfov, delta=1)
        lon = -180 + (np.arange(pano.shape[1]) + 0.5) / pano.shape[1] * 360
        lat = vfov / 2 - (np.arange(pano.shape[0]) + 0.5) / pano.shape[0] * vfov
        lon, lat = np.meshgrid(lon, lat)
        band = np.abs(lat) < 25  # inside every photo's height
        err = np.abs(pano - scene(lon, lat))[band].mean()
        self.assertLess(err, 3.0, 'mean error %.2f (JPEG adds a little)' % err)
        # A second run leaves pano.jpg alone.
        before = os.path.getmtime(os.path.join(d, 'pano.jpg'))
        prestitch.process_folder(d, Args(stitch='rig', hfov=hfov, width=1440), lambda s: None)
        self.assertEqual(before, os.path.getmtime(os.path.join(d, 'pano.jpg')))

    def test_rig_stitch_matches_the_widgets_browser_stitch(self):
        n, w, h, hfov, width = 5, 200, 160, 95, 1000
        photos = [photo(w, h, i * 72, 0, hfov) for i in range(n)]
        py_pano, vfov = prestitch.stitch_rig(photos, [i * 72 for i in range(n)], [0] * n, [hfov] * n, 'rectilinear', width)
        job = {'photos': [], 'settings': {'projection': 'rectilinear', 'hfov': hfov, 'outputWidth': width}}
        tmp = tempfile.mkdtemp(prefix='js-stitch-')
        try:
            for i, p in enumerate(photos):
                f = os.path.join(tmp, 'p%d.rgb' % i)
                p.tofile(f)
                job['photos'].append({'file': f, 'width': w, 'height': h})
            job['out'] = os.path.join(tmp, 'out.rgb')
            write_json(os.path.join(tmp, 'job.json'), job)
            info = json.loads(subprocess.check_output(['node', os.path.join(HERE, 'js_stitch_helper.js'), os.path.join(tmp, 'job.json')]))
            js = np.fromfile(job['out'], np.uint8).reshape(info['height'], info['width'], 3).astype(int)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        self.assertEqual(js.shape[1], py_pano.shape[1])
        self.assertAlmostEqual(info['latSpan'], vfov, delta=0.5)
        rows = min(js.shape[0], py_pano.shape[0])
        diff = np.abs(js[:rows] - py_pano[:rows].astype(int))
        mid = slice(rows // 4, 3 * rows // 4)
        self.assertLess(diff[mid].mean(), 1.0, 'mean difference %.2f' % diff[mid].mean())

    def test_features_stitch_reports_missing_opencv_or_runs(self):
        try:
            import cv2  # noqa: F401
            have_cv2 = True
        except ImportError:
            have_cv2 = False
        if have_cv2:
            self.skipTest('OpenCV installed; covered by test_features_stitch_with_opencv')
        with self.assertRaises(RuntimeError) as ctx:
            prestitch.stitch_features([], 8192)
        self.assertIn('OpenCV is not installed', str(ctx.exception))

    def test_features_stitch_with_opencv(self):
        try:
            import cv2  # noqa: F401
        except ImportError:
            self.skipTest('OpenCV not installed (pip install opencv-python-headless)')
        # A textured scene (feature matching needs detail), photographed by 8 overlapping photos.
        rng = np.random.default_rng(7)
        tex = Image.fromarray(rng.integers(0, 255, (256, 512, 3), dtype=np.uint8)).resize((4096, 2048), Image.BICUBIC)
        tex = np.asarray(tex)
        w, h, hfov, n = 640, 480, 75, 8
        files = {}
        for i in range(n):
            f = (w / 2.0) / math.tan(math.radians(hfov) / 2)
            px, py = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
            x, y, z = (px - w / 2.0) / f, (h / 2.0 - py) / f, np.ones_like(px)
            yaw = math.radians(i * 360.0 / n)
            wx, wz = x * math.cos(yaw) + z * math.sin(yaw), -x * math.sin(yaw) + z * math.cos(yaw)
            lon = np.arctan2(wx, wz)
            lat = np.arctan2(y, np.sqrt(wx * wx + wz * wz))
            u = ((lon / (2 * math.pi) + 0.5) * tex.shape[1]).astype(int) % tex.shape[1]
            v = np.clip(((0.5 - lat / math.pi) * tex.shape[0]).astype(int), 0, tex.shape[0] - 1)
            files['IMG_%d.png' % (i + 1)] = tex[v, u]
        d = self.folder('S5', files)
        log = []
        prestitch.process_folder(d, Args(stitch='features', max_width=4000), log.append)
        self.assertTrue(os.path.exists(os.path.join(d, 'pano.jpg')), log)
        pano = Image.open(os.path.join(d, 'pano.jpg'))
        self.assertGreater(pano.width / pano.height, 2.5, 'a wide strip round the horizon: %dx%d' % pano.size)
        self.assertEqual(read_json(os.path.join(d, 'manifest.json'))['panorama'], {'file': 'pano.jpg', 'hfov': 360})

    def test_cli_requires_an_action_and_checks_patterns(self):
        with self.assertRaises(SystemExit):
            prestitch.main([self.root])
        with self.assertRaises(SystemExit):
            prestitch.main([self.root, '--manifest', '--exclude', '(['])

    def test_cli_walks_folders_and_only(self):
        blank = np.zeros((8, 8, 3), np.uint8)
        self.folder('A', {'1.jpg': blank})
        self.folder('B', {'1.jpg': blank})
        prestitch.main([self.root, '--manifest', '--only', 'B'])
        self.assertFalse(os.path.exists(os.path.join(self.root, 'A', 'manifest.json')))
        self.assertTrue(os.path.exists(os.path.join(self.root, 'B', 'manifest.json')))


if __name__ == '__main__':
    unittest.main()
