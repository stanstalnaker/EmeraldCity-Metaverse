#!/usr/bin/env python3
"""
Davos on its real ground, from swisstopo's open surveys.

  python3 fetch-worlds.py <cache>            # once, about 350 MB
  python3 build-davos-terrain.py <cache>     # half a minute; safe to run again

Writes, in ../data:
  davos.r16          the 14 km valley every 27 m, 513x513
  davos.tiles.bin    the town's ground every 4.6 m, with ground cover (see TerrainTiles)
  davos.osm.json     buildings gain their surveyed walls and roofs (`m`), height and roof kind;
                     surveyed buildings OpenStreetMap doesn't have get negative ids
  davos.world.json   pavilions, portals, stops, chalet and forest re-seated on the new ground

Frame: x east, z north, metres from 46.8027 N 9.8360 E; y = 0 is 1182.5 m above sea (terrain.base).
"""
import glob
import json
import math
import os
import sys
from multiprocessing import Pool

import numpy as np
import tifffile
from PIL import Image, ImageDraw
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

import tilefile

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data") + "/"
LAT0, LON0, BASE = 46.8027, 9.8360, 1182.5
ML, MO = 110574.0, 111320.0 * math.cos(math.radians(LAT0))
SIZE, RES = 14000.0, 513
MESH = SIZE / 512  # the valley mesh's cell (27.34 m)
N = 48
CELL = MESH / 6  # 4.557 m: a tile covers exactly 8 x 8 cells of the valley mesh
TILE = N * CELL


# ---- Swiss grid (LV95) <-> our frame, with swisstopo's published approximations (within a metre).
def to_frame(e, n):
    y, x = (e - 2600000) / 1e6, (n - 1200000) / 1e6
    lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y ** 3
    lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.0140 * x ** 3
    return (lon * 100 / 36 - LON0) * MO, (lat * 100 / 36 - LAT0) * ML


def to_swiss(x, z):
    p, l = ((LAT0 + z / ML) * 3600 - 169028.66) / 1e4, ((LON0 + x / MO) * 3600 - 26782.5) / 1e4
    e = 2600072.37 + 211455.93 * l - 10938.51 * l * p - 0.36 * l * p * p - 44.54 * l ** 3
    n = 1200147.07 + 308807.95 * p + 3745.25 * l * l + 76.63 * p * p - 194.56 * l * l * p + 119.79 * p ** 3
    return e, n


class Dem:
    """The 2 m ground survey as one picture, sampled in our frame."""

    def __init__(self, cache):
        files = sorted(glob.glob(cache + "alti/*.tif"))
        keys = [tuple(map(int, os.path.basename(f).split("_")[2].split("-"))) for f in files]
        self.e0, self.n1 = min(k[0] for k in keys), max(k[1] for k in keys) + 1
        w, h = max(k[0] for k in keys) + 1 - self.e0, self.n1 - min(k[1] for k in keys)
        self.a = np.full((h * 500, w * 500), np.nan, np.float32)
        for f, (e, n) in zip(files, keys):
            t = tifffile.imread(f)
            r, c = (self.n1 - 1 - n) * 500, (e - self.e0) * 500
            self.a[r:r + 500, c:c + 500] = np.where(t < -1000, np.nan, t)
        self.a -= BASE
        self.hole = np.isnan(self.a)
        if self.hole.any():
            i = distance_transform_edt(self.hole, return_distances=False, return_indices=True)
            self.a = self.a[tuple(i)]

    def blurred(self, s):
        d = object.__new__(Dem)
        d.e0, d.n1, d.a = self.e0, self.n1, gaussian_filter(self.a, s)
        return d

    def __call__(self, x, z):
        e, n = to_swiss(np.asarray(x, float), np.asarray(z, float))
        at = [(self.n1 * 1000 - n) / 2 - 0.5, (e - self.e0 * 1000) / 2 - 0.5]
        return map_coordinates(self.a, [np.atleast_1d(v) for v in at], order=1, mode="nearest").reshape(np.shape(x))


# ---- Surveyed buildings.
def parse_dxf(path):
    """The solids of one sheet: (vertices in our frame, faces as vertex numbers)."""
    out, pts, faces, cur, kind = [], [], [], {}, None

    def close():
        if kind == "VERTEX" and cur:
            flag = int(cur.get("70", 0))
            if flag & 64:
                pts.append((float(cur["10"]), float(cur["20"]), float(cur["30"])))
            elif flag & 128:
                f = [abs(int(cur[k])) - 1 for k in ("71", "72", "73", "74") if int(cur.get(k, 0))]
                if len(f) > 2:
                    faces.append(f)

    with open(path, errors="replace") as fh:
        for code in fh:
            code, val = code.strip(), next(fh, "").strip()
            if code == "0":
                close()
                if val in ("POLYLINE", "SEQEND"):
                    if pts and faces:
                        p = np.array(pts)
                        x, z = to_frame(p[:, 0], p[:, 1])
                        if -5000 < x.mean() < 5000 and -5000 < z.mean() < 5000:
                            out.append((np.column_stack([x, p[:, 2] - BASE, z]), faces))
                    pts, faces = [], []
                kind, cur = val, {}
            elif kind == "VERTEX":
                cur[code] = val
    return out


def polys(g):
    return [p for p in getattr(g, "geoms", [g]) if isinstance(p, Polygon) and p.area > 0.3]


def solid(raw):
    """Turn a triangle soup into roof planes and wall panels."""
    v, faces = raw
    tris = [(f[0], f[i], f[i + 1]) for f in faces for i in range(1, len(f) - 1)]
    c = v.mean(0)
    vol = sum(float(np.dot(v[a] - c, np.cross(v[b] - c, v[d] - c))) for a, b, d in tris)
    # In this frame (x, y up, z north) a solid whose faces turn outwards has one sign: flip if not.
    sign = 1 if vol > 0 else -1
    planes, walls = {}, []
    for a, b, d in tris:
        n = np.cross(v[b] - v[a], v[d] - v[a]) * sign
        area = float(np.linalg.norm(n)) / 2
        if area < 0.01:
            continue
        n = n / (2 * area)
        if n[1] > 0.08:
            pa, pb = -n[0] / n[1], -n[2] / n[1]
            pc = v[a][1] - pa * v[a][0] - pb * v[a][2]
            y = pa * c[0] + pb * c[2] + pc
            key = (round(pa * 25), round(pb * 25), round(y * 4))
            planes.setdefault(key, []).append((area, (pa, pb, pc), Polygon([(v[i][0], v[i][2]) for i in (a, b, d)])))
        elif abs(n[1]) <= 0.08:
            l = math.hypot(n[0], n[2])
            nx, nz = n[0] / l, n[2] / l
            walls.append((area, nx, nz, nx * (v[a][0] - c[0]) + nz * (v[a][2] - c[2]), (a, b, d)))
    roofs = []
    for group in planes.values():
        best = max(group, key=lambda g: g[0])[1]
        for p in polys(unary_union([g[2].buffer(0.02, join_style=2) for g in group if g[2].is_valid and g[2].area > 0.005])):
            roofs.append((p.simplify(0.2), best))
    if not roofs:
        return None
    # A wall is every piece lying in one upright plane, give or take the survey's own wobble: the
    # largest piece sets the plane, so two halves of a facade can't end up in different walls.
    sides = []
    for t in sorted(walls, key=lambda t: -t[0]):
        for side in sides:
            _, nx, nz, off, _ = side[0]
            if t[1] * nx + t[2] * nz > 0.998 and all(abs(nx * (v[i][0] - c[0]) + nz * (v[i][2] - c[2]) - off) < 0.2 for i in t[4]):
                side.append(t)
                break
        else:
            sides.append([t])
    panels = []
    for group in sides:
        _, nx, nz, off, _ = group[0]
        # Along the wall with its outside on the right: direction (dx, dz) with normal (dz, -dx).
        dx, dz = -nz, nx
        flat = []
        for *_, t in group:
            q = Polygon([((v[i][0] - c[0]) * dx + (v[i][2] - c[2]) * dz, v[i][1]) for i in t])
            if q.is_valid and q.area > 0.005:
                flat.append(q.buffer(0.02, join_style=2))
        # Shrunk back after joining, or the grown corners leave spikes that read as sloping wall ends.
        for q in polys(unary_union(flat).buffer(-0.02, join_style=2)):
            q = q.simplify(0.12)
            xs = sorted({round(s, 2) for s, _ in q.exterior.coords})
            cuts = [xs[0]]
            for s in xs[1:]:
                if s - cuts[-1] > 0.25:
                    cuts.append(s)
            cuts[-1] = xs[-1]
            lo, hi = q.bounds[1] - 1, q.bounds[3] + 1
            for s0, s1 in zip(cuts, cuts[1:]):
                e = min(0.04, (s1 - s0) / 4)
                ends = []
                for s in (s0 + e, s1 - e):
                    cut = q.intersection(LineString([(s, lo), (s, hi)]))
                    ends.append(None if cut.is_empty else (cut.bounds[1], cut.bounds[3]))
                if None in ends or max(ends[0][1] - ends[0][0], ends[1][1] - ends[1][0]) < 0.3:
                    continue
                at = lambda s: (c[0] + nx * off + dx * s, c[2] + nz * off + dz * s)
                panels.append([*at(s0), *at(s1), ends[0][1], ends[1][1], min(ends[0][0], ends[1][0])])
    foot = unary_union([p for p, _ in roofs]).buffer(0)
    return {"roofs": roofs, "walls": merge(panels), "foot": foot, "area": foot.area}


def merge(panels):
    """Join panels that run on in a straight line with the same top and bottom."""
    out = []
    for p in panels:
        if out:
            q = out[-1]
            if math.dist(q[2:4], p[:2]) < 0.06 and abs(q[4] - q[5]) < 0.1 and abs(p[4] - p[5]) < 0.1 and abs(q[5] - p[4]) < 0.1 and abs(q[6] - p[6]) < 0.4:
                a, b = math.atan2(q[3] - q[1], q[2] - q[0]), math.atan2(p[3] - p[1], p[2] - p[0])
                if abs(math.remainder(a - b, 2 * math.pi)) < 0.05:
                    out[-1] = [*q[:2], *p[2:4], q[4], p[5], min(q[6], p[6])]
                    continue
        out.append(p)
    return out


def encode(m, ring, ground):
    """Decimetres from a corner, small enough to send to a phone."""
    gs = [ground(x, z) for x, z in ring]
    ox, oy, oz = round(ring[0][0], 1), round(min(gs), 1), round(ring[0][1], 1)
    d = lambda v, o: int(round((v - o) * 10))
    roofs = []
    for p, (a, b, c) in m["roofs"]:
        loops = []
        for k, loop in enumerate([p.exterior, *p.interiors]):
            if k and Polygon(loop).area < 0.8:
                continue
            loops.append([v for x, z in list(loop.coords)[:-1] for v in (d(x, ox), d(z, oz), d(a * x + b * z + c, oy))])
        if len(loops[0]) >= 9:
            roofs.append(loops)
    walls = []
    for x0, z0, x1, z1, t0, t1, lo in m["walls"]:
        g = min(ground(x0, z0), ground(x1, z1))
        if max(t0, t1) < g - 0.5:
            continue  # a cellar wall
        w = [d(x0, ox), d(z0, oz), d(x1, ox), d(z1, oz), d(t0, oy), d(t1, oy)]
        walls.append(w + [d(lo, oy)] if lo > g + 0.7 else w)
    return {"o": [ox, oy, oz], "r": roofs, "w": walls}


def share(foot, rings):
    """Divide a surveyed block between the footprints standing in it: every part goes to the nearest."""
    area = foot.buffer(0.3)
    # Where footprints overlap, the smaller one (a wing or an annexe drawn on its own) keeps the overlap.
    order = sorted(range(len(rings)), key=lambda k: rings[k].area)
    parts, taken = [None] * len(rings), Polygon()
    for k in order:
        parts[k] = rings[k].intersection(area).difference(taken)
        taken = taken.union(rings[k])
    # Grow them all together, half a metre at a time, until they meet or the block is used up.
    for _ in range(40):
        if area.difference(unary_union(parts).buffer(0.05)).area < 0.5:
            break
        for k in order:
            rest = unary_union([p for j, p in enumerate(parts) if j != k])
            parts[k] = parts[k].buffer(0.5, join_style=2).intersection(area).difference(rest)
    return parts


def within(wall, part):
    """The pieces of a wall that stand on one building's share, with their heights."""
    x0, z0, x1, z1, t0, t1, lo = wall
    line = LineString([(x0, z0), (x1, z1)])
    if line.length < 0.05:
        return []
    cut, out = line.intersection(part.buffer(0.35)), []
    for g in getattr(cut, "geoms", [cut]):
        if g.geom_type != "LineString" or g.length < 0.2:
            continue
        s, e = sorted(line.project(Point(g.coords[i])) / line.length for i in (0, -1))
        at = lambda t: (x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)
        out.append([*at(s), *at(e), t0 + (t1 - t0) * s, t0 + (t1 - t0) * e, lo])
    return out


def measured(b, buildings, solids, tree, owners, shares):
    """The survey's walls and roofs for one footprint, shared solids divided between their footprints."""
    ring = Polygon(b["ring"]).buffer(0)
    roofs, walls, hits, cover = [], [], [], 0.0
    for i in tree.query(ring):
        s = solids[i]
        over = s["foot"].intersection(ring).area
        if over < 0.3 * min(s["area"], ring.area):
            continue
        hits.append(i)
        cover += over
        if all(buildings[k] is b for k in owners[i]):
            roofs += s["roofs"]
            walls += s["walls"]
            continue
        if i not in shares:
            shares[i] = share(s["foot"], [Polygon(buildings[k]["ring"]).buffer(0) for k in owners[i]])
        mine = shares[i][next(j for j, k in enumerate(owners[i]) if buildings[k] is b)]
        for p, pl in s["roofs"]:
            roofs += [(q.simplify(0.1), pl) for q in polys(p.intersection(mine)) if q.area > 0.8]
        walls += [q for w in s["walls"] for q in within(w, mine)]
    if cover < 0.5 * ring.area or not roofs or not walls:
        return None, hits
    return {"roofs": roofs, "walls": walls}, hits


def ridge(m):
    return max(a * x + b * z + c for p, (a, b, c) in m["roofs"] for x, z in p.exterior.coords)


def median(pairs):
    pairs = sorted(pairs)
    half, run = sum(l for _, l in pairs) / 2, 0
    for y, l in pairs:
        run += l
        if run >= half:
            return y
    return 0.0


def eaves(m, ys):
    """Typical height of the eaves above the lowest ground: from the walls, or from the roof where a
    house in a row has few tall walls of its own."""
    walls = median((min(q[4], q[5]), math.dist(q[:2], q[2:4])) for q in m["walls"])
    low = [(min(a * x + b * z + c for x, z in p.exterior.coords), p.area) for p, (a, b, c) in m["roofs"]]
    roof = median((y, area * max(y - min(ys), 0.5)) for y, area in low)  # the house, not its garage deck
    return round(max(2.5, (roof if roof > walls + 3 else walls) - min(ys)), 1)


def roof_kind(m):
    area = sum(p.area for p, _ in m["roofs"])
    return "pitched" if sum(p.area for p, (a, b, _) in m["roofs"] if math.hypot(a, b) > 0.12) > 0.45 * area else "flat"


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    cache = sys.argv[1].rstrip("/") + "/"
    town, world = json.load(open(DATA + "davos.osm.json")), json.load(open(DATA + "davos.world.json"))
    first = "tiles" not in world["terrain"]
    T0 = dict(world["terrain"])
    old = np.fromfile(DATA + "davos.r16", "<u2").reshape(T0["resolution"], -1) / 65535 * T0["height"] + T0["origin"][1]

    def old_base(x, z):
        return float(map_coordinates(old, [[(1 - (z + 7000) / SIZE) * (len(old) - 1)], [(x + 7000) / SIZE * (len(old) - 1)]], order=1)[0])

    dem = Dem(cache)
    soft = dem.blurred(0.8)

    # ---- The valley.
    ax = np.linspace(-7000, 7000, RES)
    X, Z = np.meshgrid(ax, ax[::-1])
    valley = dem.blurred(5)(X, Z)
    floor = float(math.floor(valley.min()) - 1)
    height = float(math.ceil(valley.max() - floor) + 1)
    valley_q = np.round((valley - floor) / height * 65535).astype("<u2")
    drawn = valley_q / 65535 * height + floor

    def valley_mesh(x, z):
        c, r = (np.asarray(x, float) + 7000) / MESH, (7000 - np.asarray(z, float)) / MESH
        j, i = np.clip(c.astype(int), 0, 511), np.clip(r.astype(int), 0, 511)
        fc, fr = c - j, r - i
        a, b, d, e = drawn[i, j], drawn[i, j + 1], drawn[i + 1, j], drawn[i + 1, j + 1]
        return np.where(fr + fc <= 1, a + (b - a) * fc + (d - a) * fr, e + (d - e) * (1 - fc) + (b - e) * (1 - fr))

    # ---- Fine ground where the town is.
    ti = lambda v: int((v + 7000) // TILE)
    keep = [b for b in town["buildings"] if b["id"] > 0]
    tiles = {(ti(x + dx), ti(z + dz)) for b in keep for x, z in b["ring"] for dx in (-25, 25) for dz in (-25, 25)}
    unity = world["meshes"] + world["primitives"]
    uc = np.median([[p["position"][0], p["position"][2]] for p in unity], 0)
    near = np.array([[p["position"][0], p["position"][2]] for p in unity if math.dist((p["position"][0], p["position"][2]), uc) < 90])
    ub = [*near.min(0), *near.max(0)]
    tiles |= {(ti(x), ti(z)) for x in (ub[0] - 25, ub[2] + 25) for z in (ub[1] - 25, ub[3] + 25)}
    around = ((1, 0), (-1, 0), (0, 1), (0, -1))
    for _ in range(3):  # fill holes and notches, so the edge stays simple
        gaps = {(a + d, b + e) for a, b in tiles for d, e in around} - tiles
        tiles |= {(a, b) for a, b in gaps if sum((a + d, b + e) in tiles for d, e in around) >= 3}
    i0, j0 = min(t[0] for t in tiles), min(t[1] for t in tiles)
    w, h = max(t[0] for t in tiles) - i0 + 1, max(t[1] for t in tiles) - j0 + 1
    gx, gz = -7000 + i0 * TILE, -7000 + j0 * TILE
    GX, GZ = np.meshgrid(gx + np.arange(w * N + 1) * CELL, gz + np.arange(h * N + 1) * CELL)
    fine = soft(GX, GZ).astype(float)
    covered = np.zeros((h * N, w * N), bool)
    for i, j in tiles:
        covered[(j - j0) * N:(j - j0 + 1) * N, (i - i0) * N:(i - i0 + 1) * N] = True

    # Even out the ground along the streets, so tarmac lies on it without grass poking through.
    street = np.zeros(fine.shape, bool)
    for r in town["roads"]:
        if r["w"] < 3:
            continue
        for (x0, z0), (x1, z1) in zip(r["p"], r["p"][1:]):
            k = max(1, int(math.dist((x0, z0), (x1, z1)) / 2))
            c = np.round((np.linspace(x0, x1, k + 1) - gx) / CELL).astype(int)
            q = np.round((np.linspace(z0, z1, k + 1) - gz) / CELL).astype(int)
            ok = (c >= 0) & (q >= 0) & (c < fine.shape[1]) & (q < fine.shape[0])
            street[q[ok], c[ok]] = True
    near_street = np.clip(1.6 - distance_transform_edt(~street) / 2, 0, 1)
    fine = fine * (1 - near_street) + gaussian_filter(fine, 1.6) * near_street

    # Level ground under Hub Culture's pavilions and the imported chalet, easing out into the slope.
    def pad(cx, cz, hx, hz, yaw, y, ease):
        nonlocal fine
        c, s = math.cos(yaw), math.sin(yaw)
        lx, lz = (GX - cx) * c - (GZ - cz) * s, (GX - cx) * s + (GZ - cz) * c
        d = np.hypot(np.maximum(np.abs(lx) - hx, 0), np.maximum(np.abs(lz) - hz, 0))
        t = np.clip(1 - d / ease, 0, 1)
        t = t * t * (3 - 2 * t)
        fine = fine * (1 - t) + y * t

    turn = np.linspace(0, 2 * math.pi, 24, endpoint=False)
    for p in world["pavilions"]:
        x, _, z = p["position"]
        if p["kind"] == "techlodge":  # stands on posts on its own slope, as drawn
            continue
        pad(x, z, p["size"][0] / 2 + 4, p["size"][1] / 2 + 4, p["rotationY"], float(np.mean(dem(x + np.cos(turn) * 7, z + np.sin(turn) * 7))), 11)
    ucx, ucz = (ub[0] + ub[2]) / 2, (ub[1] + ub[3]) / 2
    chalet_y = float(dem([ucx], [ucz])[0])
    pad(ucx, ucz, (ub[2] - ub[0]) / 2 + 3, (ub[3] - ub[1]) / 2 + 3, 0, chalet_y, 14)

    # Ease the outermost cells into the valley mesh; the very edge lies exactly on it.
    pd = np.pad(covered, 1)
    inside = pd[:-1, :-1] & pd[1:, :-1] & pd[:-1, 1:] & pd[1:, 1:]
    t = np.clip(distance_transform_edt(inside) / 5, 0, 1)
    fine = fine * t + valley_mesh(GX, GZ) * (1 - t)
    ty = float(math.floor(fine.min()) - 1)
    th = tilefile.RANGE
    fq = np.round((fine - ty) / tilefile.UNIT).astype("<u2")
    fv = fq / 65535 * th + ty

    def ground(x, z):
        c, r = (x - gx) / CELL, (z - gz) / CELL
        i, j = int(r // 1), int(c // 1)
        if 0 <= i < h * N and 0 <= j < w * N and covered[i, j]:
            fr, fc = r - i, c - j
            a, b, d, e = fv[i, j], fv[i, j + 1], fv[i + 1, j], fv[i + 1, j + 1]
            return float(a + (b - a) * fc + (d - a) * fr if fr + fc <= 1 else e + (d - e) * (1 - fc) + (b - e) * (1 - fr))
        return float(valley_mesh(x, z))

    # ---- Ground cover per sample (COVER): 0 meadow, 2 wood, 4 pitch or park, 5 paved.
    im = Image.new("L", (w * N + 1, h * N + 1), 0)
    dr = ImageDraw.Draw(im)
    forest, water = [], []
    todo = []
    for e in json.load(open(cache + "dv.json"))["elements"]:
        tg = e.get("tags", {})
        rings = [e["geometry"]] if e["type"] == "way" and e.get("geometry") else [m["geometry"] for m in e.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
        kind = 2 if tg.get("landuse") == "forest" or tg.get("natural") == "wood" else 4 if tg.get("leisure") else 5 if tg.get("landuse") or tg.get("amenity") == "parking" else 0
        for g in rings:
            pts = [((p["lon"] - LON0) * MO, (p["lat"] - LAT0) * ML) for p in g]
            if len(pts) < 4:
                continue
            if tg.get("natural") == "water":
                water.append(Polygon(pts).buffer(0))
            elif kind:
                todo.append((kind, pts))
                if kind == 2 and pts[0] == pts[-1]:
                    forest.append(Polygon(pts).buffer(0))
    for kind, pts in sorted(todo, key=lambda q: (q[0] != 2, q[0])):
        dr.polygon([((x - gx) / CELL, (z - gz) / CELL) for x, z in pts], fill=kind)
    cover = np.asarray(im)
    index = sorted(tiles, key=lambda t: (t[1], t[0]))
    cut = lambda a, i, j: a[(j - j0) * N:(j - j0 + 1) * N + 1, (i - i0) * N:(i - i0 + 1) * N + 1]
    tilefile.write(DATA + "davos.tiles.bin", *(np.stack([cut(a, i, j) for i, j in index]) for a in (fq, cover)))
    valley_q.tofile(DATA + "davos.r16")

    # ---- Buildings: each OpenStreetMap footprint takes its surveyed walls and roof.
    with Pool(4) as pool:
        raw = sum(pool.map(parse_dxf, sorted(glob.glob(cache + "bld/*.dxf"), key=os.path.getsize, reverse=True), chunksize=1), [])
        solids = [s for s in pool.map(solid, raw, chunksize=60) if s]
    tree = STRtree([s["foot"] for s in solids])
    # The map has a few houses twice, on the same outline: keep the first.
    seen = {}
    for b in keep:
        seen.setdefault(tuple(sorted(map(tuple, b["ring"]))), b)
    keep[:] = [b for b in keep if seen[tuple(sorted(map(tuple, b["ring"])))] is b]
    owners = [[] for _ in solids]
    for k, b in enumerate(keep):
        ring = Polygon(b["ring"]).buffer(0)
        for i in tree.query(ring):
            if solids[i]["foot"].intersection(ring).area > 0.3 * min(solids[i]["area"], ring.area):
                owners[i].append(k)
    used, n_m, shares = set(), 0, {}
    for b in keep:
        b.pop("m", None)
        m, hits = measured(b, keep, solids, tree, owners, shares)
        used.update(hits)
        gs = sorted(ground(x, z) for x, z in b["ring"])
        # Where the survey has only a cellar or garage deck, raise the house from its footprint instead.
        if m and ridge(m) > gs[len(gs) // 2] + 1.6:
            b.update(m=encode(m, b["ring"], ground), h=eaves(m, gs), roof=roof_kind(m))
            n_m += 1
    # Surveyed buildings OpenStreetMap doesn't have yet, on the fine ground.
    pads = [Point(p["position"][0], p["position"][2]).buffer(max(p["size"]) / 2 + 3) for p in world["pavilions"]]
    pads.append(Point(ucx, ucz).buffer(max(ub[2] - ub[0], ub[3] - ub[1]) / 2 + 6))
    known = STRtree([Polygon(b["ring"]).buffer(0) for b in keep])
    extra = 0
    for i, s in enumerate(solids):
        c = s["foot"].centroid
        r, q = (c.y - gz) / CELL, (c.x - gx) / CELL
        if i in used or s["area"] < 12 or not s["walls"] or not (0 <= q < w * N and 0 <= r < h * N and covered[int(r), int(q)]) or any(s["foot"].intersects(p) for p in pads):
            continue
        hull = max(polys(s["foot"]), key=lambda g: g.area).simplify(0.3)
        ring = [(round(x, 1), round(z, 1)) for x, z in list(hull.exterior.coords)[:-1]]
        if len(ring) < 3 or any(known.geometries[k].intersection(hull).area > 5 for k in known.query(hull)):
            continue
        if sum(p[0] * q_[1] - q_[0] * p[1] for p, q_ in zip(ring, ring[1:] + ring[:1])) < 0:
            ring.reverse()
        gs = sorted(ground(x, z) for x, z in ring)
        if ridge(s) < gs[len(gs) // 2] + 1.6:
            continue  # underground
        extra += 1
        keep.append({"id": -extra, "ring": [list(p) for p in ring], "h": eaves(s, gs), "roof": roof_kind(s), "m": encode(s, ring, ground)})
    town["buildings"] = keep
    town["attribution"] = "Map data © OpenStreetMap contributors (ODbL) · Buildings: swissBUILDINGS3D 2.0 © swisstopo"
    json.dump(town, open(DATA + "davos.osm.json", "w"), separators=(",", ":"), ensure_ascii=False)

    # ---- Re-seat the world.
    world["terrain"].update({"resolution": RES, "height": height, "origin": [-7000, floor, -7000],
        "tiles": {"file": "davos.tiles.bin", "cell": CELL, "n": N, "origin": [gx, gz], "base": ty, "height": th, "over": True, "index": [[i - i0, j - j0] for i, j in index]}})
    world["source"] = "Real ground: swissALTI3D (swisstopo). Buildings: OpenStreetMap footprints with swissBUILDINGS3D walls and roofs. Chalet, ski area, Zeke and portals from hub/VR-HubCulture (2017)."
    world["attribution"] = "Elevation and buildings © swisstopo (swissALTI3D, swissBUILDINGS3D) · Map data © OpenStreetMap contributors (ODbL)"
    if first:  # the 2017 models keep their places relative to the ground
        lift = chalet_y - old_base(ucx, ucz)
        for p in unity:
            x, _, z = p["position"]
            p["position"][1] = round(p["position"][1] + (lift if math.dist((x, z), uc) < 90 else ground(x, z) - old_base(x, z)), 3)
    for p in world["pavilions"] + world["portals"]:
        p["position"][1] = round(ground(p["position"][0], p["position"][2]), 2)
    lodge = next(p for p in world["pavilions"] if p["id"] == "hub-techlodge")["position"]
    lake = max((p for p in water if p.area > 1e5), key=lambda p: p.area)
    c = lake.centroid
    level = float(np.percentile(dem(*np.array(lake.exterior.coords).T), 20)) + 0.3
    ring = lake.simplify(6).exterior.coords[:-1]
    world["environment"]["water"] = [{"kind": "lake", "center": [round(c.x, 1), round(level, 2), round(c.y, 1)], "radius": round(math.sqrt(lake.area / math.pi)), "ring": [[round(x, 1), round(z, 1)] for x, z in ring]}]
    for t in world["teleports"]:
        if t["id"] == "hub-techlodge":  # arrive across Scalettastrasse, with the stairs and the entrance in view
            t["position"].update(x=lodge[0] - 29, z=lodge[2] + 2)
            t["rotationY"] = round(math.atan2(29, -5), 3)
        if t["id"] == "lake":  # on the shore nearest the town, looking over the water
            bx, bz = min(ring, key=lambda p: math.hypot(*p))
            d = math.dist((bx, bz), (c.x, c.y))
            x, z = bx + (bx - c.x) / d * 14, bz + (bz - c.y) / d * 14
            t["position"].update(x=round(x, 1), z=round(z, 1))
            t["rotationY"] = round(math.atan2(c.x - x, c.y - z), 3)
    for p in [t["position"] for t in world["teleports"]] + [world["defaultSpawn"]["position"]] + [s["position"] for s in world["spawns"].values()]:
        p["y"] = round(ground(p["x"], p["z"]), 2)

    # ---- Forests where they really are: dense near town, thinning with distance.
    rnd = np.random.default_rng(7)
    cand = rnd.uniform([-4800, -5200], [5200, 6000], (420000, 2))
    dd = np.min([np.hypot(*(cand - q).T) for q in ([-1000, -900], [-200, -50], [600, 900])], 0)
    cand = cand[rnd.random(len(cand)) < np.clip(1.25 - dd / 2600, 0.05, 1)]
    P = [Point(*q) for q in cand]
    within = lambda shapes: set(STRtree(shapes).query(P, predicate="within")[0].tolist())
    free = within(forest) - within([Polygon(b["ring"]).buffer(3) for b in keep]) - within([LineString(r["p"]).buffer(r["w"] / 2 + 2) for r in town["roads"]])
    trees = []
    for k in sorted(free):
        x, z = map(float, cand[k])
        y = ground(x, z)
        if y + BASE < 2100:  # the treeline
            trees.append([round(x, 1), round(y, 1), round(z, 1), round(float(rnd.uniform(0.85, 1.75)), 2)])
        if len(trees) >= 36000:
            break
    # The tall spruces on the Techlodge's lawn, towards the Promenade, from its plans.
    for dx, dz, k in ((5.8, -11.2, 0.62), (-1.4, -11.4, 0.8), (-3.8, -11.2, 0.6), (-14.2, -10.6, 0.68), (-17, -11.6, 0.66)):
        x, z = lodge[0] + dx, lodge[2] + dz
        trees.append([round(x, 1), round(ground(x, z), 1), round(z, 1), k])
    world["trees"] = {"kind": "conifer", "instances": trees}
    json.dump(world, open(DATA + "davos.world.json", "w"), separators=(",", ":"), ensure_ascii=False)

    print(f"tiles {len(index)} · solids {len(solids)} · measured {n_m}/{len([b for b in keep if b['id'] > 0])} + {extra} new · trees {len(trees)} · survey gaps {int(dem.hole.sum())}")
    for n in ("davos.tiles.bin", "davos.osm.json", "davos.world.json", "davos.r16"):
        print(n, round(os.path.getsize(DATA + n) / 1e6, 2), "MB")
    for p in world["pavilions"]:
        x, _, z = p["position"]
        r = [ground(x + dx, z + dz) for dx in (-8, 0, 8) for dz in (-8, 0, 8)]
        print(p["id"], "ground", round(min(r), 2), "to", round(max(r), 2))


if __name__ == "__main__":
    main()
