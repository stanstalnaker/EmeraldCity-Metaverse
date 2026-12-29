"""
The Ariel Sands tennis court (2017) on a level terrace.

The scene was made for flat ground; on the real island the court sits on a hillside, and seating each post,
net and board on the slope by itself bends it. So: grade a terrace into the hill, put every part of the court
back at its own height above it, and drop the practice props the 2017 scene kept out of sight at its origin.

build-bermuda.py calls this last. On its own it repairs the data in place (a second run changes nothing):
  python3 packages/world/scripts/bermuda_court.py
"""
import json
import math
import os

import numpy as np

DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../data/")
CX, CZ, TURN = 155.3835, 222.0014, 2 * math.asin(-0.3088)  # the court's floor in the scene
HALF_U, HALF_V, EASE = 10.5, 16.5, 13.0  # terrace, then the bank round it (stays inside the 256 m square)
WAS, LIFT = 5.42, 4.0  # the ground under the court, 5 cm below its boards; how far the terrace stands above it


def local(x, z):
    dx, dz = x - CX, z - CZ
    return dx * math.cos(TURN) - dz * math.sin(TURN), dx * math.sin(TURN) + dz * math.cos(TURN)


def on_court(p):
    u, v = local(p[0], p[2])
    return abs(u) < HALF_U and abs(v) < HALF_V


def level_court(world, scene):
    T = world["terrain"]
    n, top, base = T["resolution"], T["height"], T["origin"][1]
    path = DATA + T["heightmap"]
    h = np.fromfile(path, "<u2").reshape(n, n) / 65535 * top + base
    X, Z = np.meshgrid(np.arange(float(n)), np.arange(float(n))[::-1])
    U, V = local(X, Z)
    out = np.hypot(np.maximum(np.abs(U) - HALF_U, 0), np.maximum(np.abs(V) - HALF_V, 0))
    level = WAS + LIFT
    if np.abs(h[out == 0] - level).max() > 0.01:
        s = np.clip(out / EASE, 0, 1)
        s = s * s * (3 - 2 * s)
        h = level + (h - level) * s
        np.round((h - base) / top * 65535).astype("<u2").tofile(path)

    def ground(x, z):
        c, r = min(int(x), n - 2), min(int(n - 1 - z), n - 2)
        f, g = x - c, n - 1 - z - r
        return (h[r, c] * (1 - f) + h[r, c + 1] * f) * (1 - g) + (h[r + 1, c] * (1 - f) + h[r + 1, c + 1] * f) * g

    prop = lambda m: "Racket and ball" in m.get("file", "") or "TennisTutor" in m.get("file", "") or m["name"] in ("InteractionPoint", "ModalLayer1", "tennis")
    limit = lambda m: (m.get("material") or {}).get("name") == "TerrainLimit"  # the old scene's invisible walls
    was = {}
    for m in scene["primitives"]:
        was.setdefault((m["name"], round(m["position"][0], 2), round(m["position"][2], 2)), []).append(m["position"][1])
    world["meshes"] = [m for m in world["meshes"] if not prop(m)]
    world["primitives"] = [m for m in world["primitives"] if not prop(m) and not limit(m)]
    for m in world["primitives"]:
        p = m["position"]
        if on_court(p):
            p[1] = round(was[(m["name"], round(p[0], 2), round(p[2], 2))].pop(0) + LIFT, 3)
    near = lambda t: abs(local(t[0], t[2])[0]) < HALF_U + EASE and abs(local(t[0], t[2])[1]) < HALF_V + EASE
    world["trees"]["instances"] = [[t[0], round(float(ground(t[0], t[2])), 2) if near(t) else t[1], *t[2:]] for t in world["trees"]["instances"] if not on_court(t)]


def main():
    world = json.load(open(DATA + "bermuda.world.json"))
    level_court(world, json.load(open(DATA + "bermuda.unity-island.json")))
    json.dump(world, open(DATA + "bermuda.world.json", "w"), separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
