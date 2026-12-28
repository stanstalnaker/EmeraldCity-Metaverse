#!/usr/bin/env python3
"""
Download the open data that build-davos-terrain.py and build-bermuda.py read (about 350 MB, no key).

  python3 fetch-worlds.py <cache-dir>

  alti/      swissALTI3D 2 m ground, 1 km GeoTIFFs     © swisstopo
  bld/       swissBUILDINGS3D 2.0 walls and roofs, DXF  © swisstopo
  dv.json    Davos forest, water and land use           © OpenStreetMap contributors (ODbL)
  bm.json    all of Bermuda                             © OpenStreetMap contributors (ODbL)
  bm_el13.npz  Bermuda heights, AWS Terrain Tiles       (Mapzen/Tilezen; SRTM and others)

Files already in the cache are kept, so an interrupted run can be repeated.
"""
import io
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

UA = {"User-Agent": "emerald-city-worldbuilder/1.0"}
STAC = "https://data.geo.admin.ch/api/stac/v0.9/collections/"
VALLEY = (9.738, 46.735, 9.934, 46.871)  # west, south, east, north: the 14 km Davos heightmap and a margin
TOWN = (9.798, 46.780, 9.880, 46.828)
BERMUDA = (32.235, -64.905, 32.405, -64.625)  # south, west, north, east
OVERPASS = ("https://overpass.kumi.systems/api/interpreter", "https://overpass-api.de/api/interpreter")


def get(url, data=None, timeout=240):
    for k in range(5):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, data=data, headers=UA), timeout=timeout).read()
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if k == 4:
                raise
            time.sleep(4 * (k + 1))


def save(path, data):
    """Write whole files only: a broken download never looks finished."""
    with open(path + ".part", "wb") as f:
        f.write(data)
    os.replace(path + ".part", path)


def stac(collection, bbox):
    url = f"{STAC}{collection}/items?limit=100&bbox={','.join(map(str, bbox))}"
    while url:
        page = json.loads(get(url))
        yield from page["features"]
        url = next((l["href"] for l in page.get("links", []) if l["rel"] == "next"), None)


def newest(items):
    """One item per map sheet: the latest survey year."""
    out = {}
    for it in items:
        parts = it["id"].split("_")
        sheet = parts[-1]
        year = next((p for p in parts if p.isdigit() and len(p) == 4), "0")
        if sheet not in out or year > out[sheet][0]:
            out[sheet] = (year, it)
    return [v[1] for v in out.values()]


def swiss(cache):
    os.makedirs(cache + "/alti", exist_ok=True)
    os.makedirs(cache + "/bld", exist_ok=True)

    def ground(it):
        href = next(a["href"] for n, a in it["assets"].items() if "_2_2056" in n and n.endswith(".tif"))
        path = f"{cache}/alti/{href.rsplit('/', 1)[1]}"
        if not os.path.exists(path):
            save(path, get(href))

    def houses(it):
        href = next((a["href"] for n, a in it["assets"].items() if n.endswith(".dxf.zip")), None)
        if not href or os.path.exists(f"{cache}/bld/{it['id']}.dxf"):
            return
        with zipfile.ZipFile(io.BytesIO(get(href))) as z:
            name = next(n for n in z.namelist() if n.lower().endswith(".dxf"))
            save(f"{cache}/bld/{it['id']}.dxf", z.read(name))

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(ground, newest(stac("ch.swisstopo.swissalti3d", VALLEY))))
        list(pool.map(houses, newest(stac("ch.swisstopo.swissbuildings3d_2", TOWN))))
    print("swisstopo:", len(os.listdir(cache + "/alti")), "ground tiles,", len(os.listdir(cache + "/bld")), "building sheets")


def osm(path, query):
    if os.path.exists(path):
        return
    body = urllib.parse.urlencode({"data": query}).encode()
    for k in range(8):
        try:
            data = urllib.request.urlopen(urllib.request.Request(OVERPASS[k % 2], data=body, headers=UA), timeout=300).read()
            if json.loads(data)["elements"]:
                return save(path, data)
        except (urllib.error.URLError, TimeoutError, ConnectionError, ValueError):
            pass
        time.sleep(10 + 5 * k)
    sys.exit(f"OpenStreetMap is busy: run again later for {path}")


def maps(cache):
    w, s, e, n = TOWN
    box = f"{s - .02},{w - .03},{n + .03},{e + .03}"
    keys = '["landuse"~"forest|commercial|retail|industrial|railway"]', '["natural"~"wood|water"]', '["leisure"~"pitch|golf_course|park"]', '["amenity"="parking"]'
    osm(cache + "/dv.json", "[out:json][timeout:180];(" + "".join(f"way{k}({box});relation{k}({box});" for k in keys) + ");out geom;")
    box = ",".join(map(str, BERMUDA))
    keys = ('["building"]', '["highway"]', '["natural"]', '["landuse"]', '["leisure"]', '["man_made"="pier"]', '["amenity"="parking"]', '["golf"]')
    osm(cache + "/bm.json", "[out:json][timeout:240];(" + "".join(f"way{k}({box});" for k in keys) + "".join(f"relation{k}({box});" for k in keys if k != '["highway"]') + ");out geom;")
    print("OpenStreetMap: done")


def heights(cache, z=13):
    path = cache + "/bm_el13.npz"
    if os.path.exists(path):
        return
    s, w, n, e = BERMUDA
    k = 2 ** z
    tx = lambda lon: (lon + 180) / 360 * k
    ty = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * k
    x0, x1, y0, y1 = int(tx(w)), int(tx(e)), int(ty(n)), int(ty(s))
    def one(p):
        im = np.asarray(Image.open(io.BytesIO(get(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{p[0]}/{p[1]}.png"))).convert("RGB"), np.float32)
        return p, im[..., 0] * 256 + im[..., 1] + im[..., 2] / 256 - 32768
    out = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    with ThreadPoolExecutor(8) as pool:
        for (x, y), a in pool.map(one, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]):
            out[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a
    np.savez_compressed(path[:-4], e=out, x0=x0, y0=y0, z=z)
    print("Bermuda heights:", out.shape)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    cache = sys.argv[1].rstrip("/")
    os.makedirs(cache, exist_ok=True)
    with ThreadPoolExecutor(3) as pool:
        for job in [pool.submit(f, cache) for f in (swiss, maps, heights)]:
            job.result()
