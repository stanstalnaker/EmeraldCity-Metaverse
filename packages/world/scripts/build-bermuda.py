#!/usr/bin/env python3
"""
The whole of Bermuda around the 2017 Ariel Sands scene.

  python3 fetch-worlds.py <cache>        # once
  python3 build-bermuda.py <cache>       # half a minute; safe to run again

The first run keeps the original scene as data/bermuda.unity-island.{r16,json}; every run starts from it.
Writes, in ../data:
  bermuda.r16         the Ariel Sands ground, 257x257 at 1 m, blended into the island at its edges
  bermuda.tiles.bin   the island and its shallows every 8 m, with ground cover (see TerrainTiles)
  bermuda.osm.json    buildings, roads, pools and piers from OpenStreetMap
  bermuda.world.json  the scene re-seated, with places to go and the lighthouses

Frame: x east, z north, metres; the scene's 256 m square is 0..256 and its beach faces south in Cox's
Bay, on the South Shore of Devonshire Parish, where Ariel Sands is. The sea is at y = 3.
"""
import json
import math
import os
import shutil
import sys

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates, percentile_filter
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import linemerge
from shapely.strtree import STRtree

import tilefile
from bermuda_court import level_court

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data") + "/"
BAY = (32.2967, -64.7488)
R = math.radians(32.3)
ML = 111132.92 - 559.82 * math.cos(2 * R) + 1.175 * math.cos(4 * R)
MO = 111412.84 * math.cos(R) - 93.5 * math.cos(3 * R)
LON0, LAT0 = BAY[1] - 128 / MO, BAY[0] - 75 / ML
SEA, F, CELL, N = 3.0, 4, 8, 64  # sea level, working grid (m), tile cell (m), cells per tile
TILE = CELL * N
GX, GZ, W, H = -26 * TILE, -12 * TILE, 46, 33  # the area in tiles
BASE, HEIGHT = -5.0, tilefile.RANGE

ROADS = {"trunk": 8, "primary": 7.5, "secondary": 7, "secondary_link": 6, "tertiary": 6, "unclassified": 5, "residential": 4.6, "living_street": 4.6, "pedestrian": 5,
         "service": 3.2, "track": 2.8, "footway": 1.8, "path": 1.5, "cycleway": 2, "steps": 1.8}
DRIVE = {"trunk", "primary", "secondary", "secondary_link", "tertiary", "unclassified", "residential", "living_street", "pedestrian"}


def xz(lat, lon):
    return ((lon - LON0) * MO, (lat - LAT0) * ML)


def geo(p):
    return xz(p["lat"], p["lon"])


def smooth(a, b, v):
    t = np.clip((v - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def rnd(i):
    s = math.sin(i * 127.1 + 311.7) * 43758.5453
    return s - math.floor(s)


def num(t):
    try:
        return float(str(t).replace("m", "").split(";")[0])
    except ValueError:
        return None


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    cache = sys.argv[1].rstrip("/") + "/"
    if not os.path.exists(DATA + "bermuda.unity-island.json"):
        shutil.copy(DATA + "bermuda.world.json", DATA + "bermuda.unity-island.json")
        shutil.copy(DATA + "bermuda.r16", DATA + "bermuda.unity-island.r16")
    world = json.load(open(DATA + "bermuda.unity-island.json"))
    el = json.load(open(cache + "bm.json"))["elements"]
    w, h = W * TILE // F + 1, H * TILE // F + 1
    px = lambda x, z: ((x - GX) / F, (z - GZ) / F)

    # ---- Coastline: land lies on the left of each way, so a ring round land runs anticlockwise.
    lines = [LineString([geo(p) for p in e["geometry"]]) for e in el if e["type"] == "way" and e.get("tags", {}).get("natural") == "coastline"]
    joined = linemerge(lines)
    rings = [Polygon(l.coords) for l in getattr(joined, "geoms", [joined]) if l.is_ring and len(l.coords) > 3]
    im = Image.new("L", (w, h), 0)
    dr = ImageDraw.Draw(im)
    for p in sorted(rings, key=lambda p: -p.area):
        dr.polygon([px(*c) for c in p.exterior.coords], fill=1 if p.exterior.is_ccw else 0)
    land = np.asarray(im).astype(bool)
    sd = np.where(land, distance_transform_edt(land), -distance_transform_edt(~land)) * F  # metres inland, or out to sea
    sd = gaussian_filter(sd, 0.8)

    # ---- What the ground is made of (COVER), and where it is built up.
    cover_im, built_im = Image.new("L", (w, h), 0), Image.new("L", (w, h), 0)
    dc, db = ImageDraw.Draw(cover_im), ImageDraw.Draw(built_im)

    def kind_of(t):
        if t.get("natural") in ("beach", "sand") or t.get("golf") == "bunker":
            return 1
        if t.get("natural") in ("wood", "scrub") or t.get("landuse") == "forest":
            return 2
        if t.get("natural") in ("bare_rock", "cliff", "shingle") or t.get("landuse") == "quarry":
            return 3
        if t.get("landuse") in ("farmland", "orchard", "plant_nursery"):
            return 6
        if t.get("amenity") == "parking" or t.get("landuse") in ("commercial", "retail", "industrial") or t.get("man_made") == "pier" or t.get("highway") == "pedestrian":
            return 5
        if t.get("golf") in ("fairway", "green", "tee") or t.get("leisure") in ("pitch", "park", "golf_course", "garden", "playground") or t.get("landuse") in ("grass", "recreation_ground", "cemetery", "meadow", "village_green"):
            return 4

    def outlines(e):
        if e["type"] == "way":
            return [e["geometry"]] if e.get("geometry") else []
        return [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]

    order = {4: 0, 2: 1, 6: 2, 5: 3, 3: 4, 1: 5}
    areas = []
    for e in el:
        t = e.get("tags", {})
        k = kind_of(t)
        if k is None or "building" in t:
            continue
        for g in outlines(e):
            pts = [geo(p) for p in g]
            if len(pts) > 3 and math.dist(pts[0], pts[-1]) < 0.5:
                areas.append((0 if t.get("leisure") == "golf_course" else 1, order[k], k, pts))
    for _, _, k, pts in sorted(areas, key=lambda a: a[:2]):
        dc.polygon([px(*p) for p in pts], fill=k)
    cover = np.array(cover_im)

    # ---- Buildings, roads, pools and piers.
    scene = [p["position"] for p in world["meshes"] + world["primitives"] + world["portals"]]
    scene = MultiPoint([(p[0], p[2]) for p in scene if 4 < p[0] < 252 and 4 < p[2] < 252]).convex_hull.buffer(12)
    buildings, roads, pools, piers, towers = [], [], [], [], {}
    for e in el:
        t = e.get("tags", {})
        if "building" in t and t["building"] not in ("ruins", "construction"):
            for g in outlines(e):
                pg = Polygon([geo(p) for p in g]).buffer(0) if len(g) > 3 else None
                if pg is None or pg.geom_type != "Polygon" or pg.area < 12 or pg.intersects(scene):
                    continue
                pg = pg.simplify(0.35)
                ring = [[round(x, 1), round(z, 1)] for x, z in list(pg.exterior.coords)[:-1]]
                if len(ring) < 3:
                    continue
                if not pg.exterior.is_ccw:
                    ring.reverse()
                db.polygon([px(*p) for p in ring], fill=1)
                if t.get("name") in ("Gibbs Hill Lighthouse", "St. David's Lighthouse"):
                    towers[t["name"]] = (pg.centroid.x, pg.centroid.y)  # drawn as a real tower instead
                    continue
                k, A, bid = t["building"], pg.area, int(e["id"])
                levels, tall = num(t.get("building:levels", "")), num(t.get("height", ""))
                town_c = math.hypot(pg.centroid.x + 3150, pg.centroid.y + 200) < 620
                if tall or levels:
                    hh = tall or levels * 3.1 + 0.2
                elif k in ("garage", "garages", "shed", "hut", "roof", "carport", "greenhouse", "toilets"):
                    hh = 2.8
                elif k in ("hotel", "apartments", "office", "hospital", "government"):
                    hh = 9.5 if A > 300 else 6.4
                elif town_c and A > 160:
                    hh = 6.4 + 3.1 * (rnd(bid) < 0.55) + 3.1 * (A > 500 and rnd(bid + 1) < 0.35)
                else:
                    hh = 6.4 if A > 60 and rnd(bid) < (0.2 if A < 170 else 0.42) else 3.3
                b = {"id": bid, "ring": ring, "h": round(hh, 1), "roof": "flat" if A > 1400 or k in ("roof", "storage_tank", "industrial", "warehouse") else "pitched"}
                if k in ("church", "cathedral", "chapel") or t.get("amenity") == "place_of_worship":
                    b["kind"], b["h"] = "church", max(b["h"], 7)
                if t.get("name"):
                    b["name"] = t["name"]
                if t.get("addr:housenumber") and t.get("addr:street"):
                    b["addr"] = f'{t["addr:street"]} {t["addr:housenumber"]}'
                buildings.append(b)
        elif t.get("leisure") == "swimming_pool" and e["type"] == "way":
            pg = Polygon([geo(p) for p in e["geometry"]]).buffer(0) if len(e["geometry"]) > 3 else None
            if pg is None or pg.geom_type != "Polygon" or pg.area < 8 or pg.intersects(scene):
                continue
            ring = [[round(x, 1), round(z, 1)] for x, z in list(pg.simplify(0.3).exterior.coords)[:-1]]
            pools.append(ring if pg.exterior.is_ccw else ring[::-1])
        elif (t.get("highway") in ROADS or t.get("man_made") == "pier") and e["type"] == "way" and t.get("tunnel") != "yes":
            pts = [geo(p) for p in e["geometry"]]
            closed = len(pts) > 3 and math.dist(pts[0], pts[-1]) < 0.5
            pier = t.get("man_made") == "pier"
            if closed and (pier or t.get("area") == "yes"):
                pg = Polygon(pts).buffer(0)
                if pier and pg.geom_type == "Polygon" and pg.area > 6:
                    ring = [[round(x, 1), round(z, 1)] for x, z in list(pg.simplify(0.3).exterior.coords)[:-1]]
                    piers.append(ring if pg.exterior.is_ccw else ring[::-1])
                continue
            line = LineString(pts).simplify(0.3) if len(pts) > 1 else None
            if line is None or line.length < 3 or line.intersects(scene):
                continue
            c = "pier" if pier else t["highway"]
            r = {"c": c, "w": 2.6 if pier else ROADS[c], "p": [[round(x, 1), round(z, 1)] for x, z in line.coords]}
            if t.get("bridge") == "yes":
                r["bridge"] = 1
            roads.append(r)

    # ---- Heights. The open elevation data sees rooftops and treetops, so take its lower values, most in town.
    q = np.load(cache + "bm_el13.npz")
    k = 2.0 ** int(q["z"]) * 256
    gx = GX + np.arange(w) * F
    lon, lat = LON0 + gx / MO, LAT0 + (GZ + np.arange(h) * F) / ML
    col = (lon + 180) / 360 * k - int(q["x0"]) * 256 - 0.5
    row = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * k - int(q["y0"]) * 256 - 0.5
    e0 = np.maximum(q["e"], 0)
    low, mid = gaussian_filter(percentile_filter(e0, 12, 7), 1.2), gaussian_filter(e0, 0.9)
    at_px = np.meshgrid(row, col, indexing="ij")
    low, mid = (map_coordinates(a, at_px, order=1, mode="nearest") for a in (low, mid))
    dense = np.clip(gaussian_filter(np.asarray(built_im).astype(np.float32), 12) * 6, 0, 1)
    hill = np.maximum(mid * (1 - dense) + low * dense - 1.5, 0)
    X, Z = np.meshgrid(gx, GZ + np.arange(h) * F)
    beach = gaussian_filter((cover == 1).astype(np.float32), 3)
    shore = 0.35 + np.clip(sd, 0, 30) * (0.07 * beach + 0.12 * (1 - beach))  # a gentle beach, a steeper bank
    dry = SEA + shore + hill * smooth(4, 60, sd)
    patch = 0.75 + 0.35 * np.sin(X * 0.011 + 1.3 * np.sin(Z * 0.007)) * np.cos(Z * 0.013)  # sand and reef patches
    wet = SEA - 0.1 - np.clip(-sd * 0.03 * np.clip(patch, 0.3, 1.2), 0, 7.6)
    g = np.where(sd > 0, dry, wet)
    g = np.maximum(gaussian_filter(g, 0.9), BASE + 0.05)

    cover[(cover == 0) & (sd > -40) & (sd < 7)] = 3  # limestone where the shore isn't beach
    cover[(sd <= 2) & (beach > 0.02)] = 1
    cover[sd < -6] = 1  # sand under water
    step = CELL // F
    gt, ct, st = g[::step, ::step], cover[::step, ::step], sd[::step, ::step]
    index = []
    for j in range(H):
        for i in range(W):
            if st[j * N:(j + 1) * N + 1, i * N:(i + 1) * N + 1].max() > -230:
                index.append((i, j))
    gq = np.round((gt - BASE) / HEIGHT * 65535).astype("<u2")
    gv = gq / 65535 * HEIGHT + BASE
    cut = lambda a, i, j: a[j * N:(j + 1) * N + 1, i * N:(i + 1) * N + 1]
    tilefile.write(DATA + "bermuda.tiles.bin", *(np.stack([cut(a, i, j) for i, j in index]) for a in (gq, ct)))

    def island(x, z):
        """The drawn island surface (same triangles as TileGround)."""
        u, v = (np.asarray(x, float) - GX) / CELL, (np.asarray(z, float) - GZ) / CELL
        c, r = np.clip(u.astype(int), 0, gv.shape[1] - 2), np.clip(v.astype(int), 0, gv.shape[0] - 2)
        fc, fr = u - c, v - r
        a, b, d, e = gv[r, c], gv[r, c + 1], gv[r + 1, c], gv[r + 1, c + 1]
        return np.where(fr + fc <= 1, a + (b - a) * fc + (d - a) * fr, e + (d - e) * (1 - fc) + (b - e) * (1 - fr))

    # ---- The Ariel Sands square at 1 m, its own ground in the middle, the island's at the edges.
    T = world["terrain"]
    u16 = np.fromfile(DATA + "bermuda.unity-island.r16", "<u2").reshape(1025, 1025) / 65535 * T["height"] + T["origin"][1]
    own = lambda x, z: map_coordinates(u16, [(1 - np.asarray(x, float) / 256) * 1024, np.asarray(z, float) / 256 * 1024], order=1, mode="nearest")
    ax = np.arange(257.0)
    PX, PZ = np.meshgrid(ax, ax[::-1])
    edge = np.minimum(np.minimum(PX, 256 - PX), np.minimum(PZ, 256 - PZ))
    blend = smooth(0, 42, edge)
    square = own(PX, PZ) * blend + island(PX, PZ) * (1 - blend)
    sb, sh = float(math.floor(square.min())), float(math.ceil(square.max()) - math.floor(square.min()))
    sq = np.round((square - sb) / sh * 65535).astype("<u2")
    sq.tofile(DATA + "bermuda.r16")
    sv = sq / 65535 * sh + sb

    def ground(x, z):
        if 0 <= x <= 256 and 0 <= z <= 256:
            return float(map_coordinates(sv, [[256 - z], [x]], order=1, mode="nearest")[0])
        return float(island([x], [z])[0])

    T = world["terrain"] = {"heightmap": "bermuda.r16", "resolution": 257, "size": [256, 256], "height": sh, "origin": [0, sb, 0], "style": "tropical",
        "tiles": {"file": "bermuda.tiles.bin", "cell": float(CELL), "n": N, "origin": [float(GX), float(GZ)], "base": BASE, "height": HEIGHT, "over": False, "index": [list(t) for t in index]}}
    for p in world["meshes"] + world["primitives"] + world["portals"]:
        x, y, z = p["position"]
        if 0 <= x <= 256 and 0 <= z <= 256:
            p["position"][1] = round(y + ground(x, z) - float(own([x], [z])[0]), 3)
    palms = [t for t in world["trees"]["instances"] if ground(t[0], t[2]) > SEA + 0.6]
    world["trees"]["instances"] = [[x, round(ground(x, z), 2), z, s] for x, _, z, s in palms]
    s = world["defaultSpawn"]["position"]
    s["y"] = round(ground(s["x"], s["z"]), 2)
    world["environment"] = {"style": "tropical", "place": [32.3, -64.78], "fog": 0.00016, "water": [{"kind": "ocean", "center": [0, SEA, 0], "radius": 26000}]}

    json.dump({"attribution": "Map data © OpenStreetMap contributors (ODbL)", "center": [LAT0, LON0], "buildings": buildings, "roads": roads, "rail": [], "rivers": [], "pools": pools, "piers": piers},
              open(DATA + "bermuda.osm.json", "w"), separators=(",", ":"), ensure_ascii=False)

    # ---- Places to go.
    dots = []
    for r in roads:
        if r["c"] in DRIVE:
            for a, b in zip(r["p"], r["p"][1:]):
                n = max(1, int(math.dist(a, b) / 4))
                dots += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
    dots = np.array(dots)
    at = lambda a, x, z: float(a[min(max(int(round((z - GZ) / F)), 0), h - 1), min(max(int(round((x - GX) / F)), 0), w - 1)])
    gv_sd, gu_sd = np.gradient(gaussian_filter(sd, 5))

    shapes = [Polygon(b["ring"]).buffer(0) for b in buildings]
    shape_tree = STRtree(shapes)

    def stop(id_, label, la, lo, mode, name=None):
        x, z = xz(la, lo)
        if name:  # a building in the data: the nearest street spot that sees it past its neighbours
            k = min((i for i, b in enumerate(buildings) if b.get("name") == name), key=lambda i: shapes[i].distance(Point(x, z)))
            c = shapes[k].centroid
            x, z = c.x, c.y
            seen = lambda p: all(i == k for i in shape_tree.query(LineString([p, (x, z)]), predicate="intersects"))
            near = [tuple(map(float, p)) for p in dots[np.argsort(np.hypot(dots[:, 0] - x, dots[:, 1] - z))[:600]]]
            spot = next((p for p in near if shapes[k].distance(Point(p)) > mode and seen(p)), None)
            if spot is None:
                sys.exit(f"no street sees {name}")
        if mode == "beach":  # on the dry sand, with the beach running away beside the sea
            spots = ((x + r * math.sin(a), z + r * math.cos(a)) for r in range(0, 160, 4) for a in np.linspace(0, 2 * math.pi, 24, endpoint=False))
            px_, pz_ = next((p for p in spots if 9 < at(sd, *p) < 18), (x, z))
            yaw = math.atan2(-at(gu_sd, px_, pz_), -at(gv_sd, px_, pz_)) + 0.95
        else:  # on the nearest street, facing the place from at least `mode` metres
            d = np.hypot(dots[:, 0] - x, dots[:, 1] - z)
            px_, pz_ = spot if name else map(float, dots[int(np.argmin(d + (d < mode) * 1000))])
            yaw = math.atan2(x - px_, z - pz_) - (0.95 if id_ == "hamilton" else 0)  # Front Street: along the shopfronts
        yaw = math.atan2(math.sin(yaw), math.cos(yaw))
        world["teleports"].append({"id": id_, "label": label, "position": {"x": round(px_, 1), "y": round(max(ground(px_, pz_), SEA + 0.3), 2), "z": round(pz_, 1)}, "rotationY": round(yaw, 3), "group": "kiosk", "theme": "Beaches" if mode == "beach" else "Towns and sights"})

    world["teleports"] = [{"id": "hub-ariel-sands", "label": "Hub Culture · Ariel Sands, Devonshire", "position": dict(s), "rotationY": world["defaultSpawn"]["rotationY"], "group": "kiosk"}]
    for a in [("hamilton", "Hamilton · Front Street", 32.2925, -64.7853, 6), ("cathedral", "Hamilton Cathedral", 32.2952, -64.7823, 24, "Cathedral of the Most Holy Trinity"), ("princess", "Hamilton Princess", 32.2906, -64.7923, 16, "Fairmont Hamilton Princess"),
              ("flatts", "Flatts Village", 32.3222, -64.7378, 8), ("devonshire", "Devonshire · Old Church", 32.3042, -64.7536, 20, "Old Devonshire Church"), ("devonshire-bay", "Devonshire Bay Beach", 32.3008, -64.7447, "beach"),
              ("elbow", "Elbow Beach", 32.2723, -64.778, "beach"), ("warwick", "Warwick Long Bay", 32.2585, -64.808, "beach"), ("jobsons", "Jobson's Cove", 32.256, -64.8125, "beach"),
              ("horseshoe", "Horseshoe Bay", 32.2522, -64.8211, "beach"), ("gibbs", "Gibbs Hill Lighthouse", 32.2528, -64.8347, 34), ("somerset", "Somerset Village", 32.3021, -64.8694, 14, "The MarketPlace"),
              ("dockyard", "Royal Naval Dockyard", 32.3251, -64.8352, 20), ("johnsmiths", "John Smith's Bay", 32.3192, -64.7129, "beach"), ("shelly", "Shelly Bay", 32.3329, -64.7392, "beach"),
              ("st-georges", "St George's · King's Square", 32.3811, -64.6768, 16, "Town Hall"), ("tobacco", "Tobacco Bay", 32.3884, -64.6803, "beach"), ("st-catherine", "Fort St Catherine", 32.3906, -64.6745, 14, "Fort St. Catherine"),
              ("st-davids", "St David's Lighthouse", 32.364, -64.6517, 30), ("clearwater", "Clearwater Beach", 32.3557, -64.6598, "beach")]:
        stop(*a)
    light = lambda label, name, tall, band: {"kind": "lighthouse", "label": label, "position": [round(towers[name][0], 1), round(ground(*towers[name]), 2), round(towers[name][1], 1)], "height": tall, "band": band}
    world["landmarks"] = [light("Gibbs Hill Lighthouse", "Gibbs Hill Lighthouse", 36, False), light("St David's Lighthouse", "St. David's Lighthouse", 17, True)]
    world["osm"] = "bermuda.osm.json"
    world["source"] = "Whole island: OpenStreetMap and AWS Terrain Tiles. Ariel Sands beach house, pool and tennis court: hub/VR-HubCulture (2017-18), placed at Cox's Bay."
    world["attribution"] = "Map data © OpenStreetMap contributors (ODbL) · Elevation: AWS Terrain Tiles (Mapzen/Tilezen; SRTM and others)"
    level_court(world, json.load(open(DATA + "bermuda.unity-island.json")))
    json.dump(world, open(DATA + "bermuda.world.json", "w"), separators=(",", ":"), ensure_ascii=False)

    print(f"rings {len(rings)} land {land.sum() * F * F / 1e6:.1f} km2 · tiles {len(index)} · buildings {len(buildings)} roads {len(roads)} pools {len(pools)} piers {len(piers)} · high {g.max() - SEA:.0f} m")
    for n in ("bermuda.tiles.bin", "bermuda.osm.json", "bermuda.world.json", "bermuda.r16"):
        print(n, round(os.path.getsize(DATA + n) / 1e6, 2), "MB")
    for t in world["teleports"]:
        p = t["position"]
        print(f'  {t["label"]:40s} {p["x"]:9.1f} {p["y"]:6.1f} {p["z"]:9.1f}  yaw {t["rotationY"]}')


if __name__ == "__main__":
    main()
