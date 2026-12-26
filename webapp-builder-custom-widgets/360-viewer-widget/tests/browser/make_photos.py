"""Makes the test photo folders for the browser harness. Usage: python3 make_photos.py OUT_DIR"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image

COLORS = {'front': (220, 40, 40), 'right': (40, 180, 60), 'back': (40, 70, 220), 'left': (230, 200, 40)}


def scene(lon, lat):
    """Four colored quarters round the horizon (front = red at yaw 0, right = green, ...), lighter upward."""
    out = np.zeros(lon.shape + (3,))
    q = ((lon + 45) % 360) // 90  # 0 front, 1 right, 2 back, 3 left
    for i, name in enumerate(['front', 'right', 'back', 'left']):
        out[q == i] = COLORS[name]
    shade = 0.75 + 0.25 * (lat / 90.0)
    return np.clip(out * shade[..., None], 0, 255).astype(np.uint8)


def photo(w, h, yaw, hfov):
    f = (w / 2.0) / math.tan(math.radians(hfov) / 2)
    px, py = np.meshgrid(np.arange(w) + 0.5, np.arange(h) + 0.5)
    x, y, z = (px - w / 2.0) / f, (h / 2.0 - py) / f, np.ones_like(px)
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    wx, wz = x * c + z * s, -x * s + z * c
    lon = np.degrees(np.arctan2(wx, wz))
    lat = np.degrees(np.arctan2(y, np.sqrt(wx * wx + wz * wz)))
    return scene(lon, lat)


def main(out):
    s12 = os.path.join(out, 'sitephotos', 'S12')
    os.makedirs(s12, exist_ok=True)
    for i in range(6):
        Image.fromarray(photo(640, 480, i * 60, 80)).save(os.path.join(s12, 'IMG_%d.jpg' % (i + 1)), quality=92)
    Image.fromarray(photo(64, 48, 0, 80)).save(os.path.join(s12, 'IMG_1_tn.jpg'))
    p7 = os.path.join(out, 'sitephotos', 'P7')
    os.makedirs(p7, exist_ok=True)
    W, H = 2048, 1024
    lon = -180 + (np.arange(W) + 0.5) / W * 360
    lat = 90 - (np.arange(H) + 0.5) / H * 180
    lon, lat = np.meshgrid(lon, lat)
    Image.fromarray(scene(lon, lat)).save(os.path.join(p7, 'pano.jpg'), quality=92)
    with open(os.path.join(p7, 'manifest.json'), 'w') as f:
        json.dump({'images': [], 'panorama': 'pano.jpg'}, f)
    for name in ('NOLIST', 'NOCORS'):
        d = os.path.join(out, 'sitephotos', name)
        os.makedirs(d, exist_ok=True)
        Image.fromarray(photo(320, 240, 0, 80)).save(os.path.join(d, 'IMG_1.jpg'))
        Image.fromarray(photo(320, 240, 180, 80)).save(os.path.join(d, 'IMG_2.jpg'))


if __name__ == '__main__':
    main(sys.argv[1])
