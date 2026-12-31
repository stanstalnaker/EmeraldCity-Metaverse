import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import bermuda from "../data/bermuda.world.json";
import { groundHeight, TileGround, terrainHeight, type WorldManifest } from "./index";

const w = bermuda as unknown as WorldManifest;
const raw = readFileSync(resolve(import.meta.dirname, "../data/bermuda.r16"));
const heights = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
const ground = (x: number, z: number) => terrainHeight(w.terrain!, heights, x, z);

describe("Ariel Sands terrain", () => {
  it("puts every palm from the Unity scene on the ground", () => {
    const palms = w.trees!.instances;
    expect(palms.length).toBeGreaterThan(40);
    for (const [x, y, z] of palms) expect(Math.abs(ground(x, z) - y)).toBeLessThan(0.05);
  });

  it("keeps the tennis court level on its terrace, with every post on the ground", () => {
    const posts = w.primitives!.filter((p) => p.name?.startsWith("Column") && p.scale[1] === 2 && Math.hypot(p.position[0] - 155.4, p.position[2] - 222) < 20);
    expect(posts.length).toBe(48);
    for (const p of posts) {
      expect(Math.abs(p.position[1] - posts[0]!.position[1])).toBeLessThan(0.05);
      expect(Math.abs(p.position[1] - 2 - ground(p.position[0], p.position[2]))).toBeLessThan(0.15);
    }
    // Its boards stand clear of the grass.
    const floor = w.primitives!.find((p) => p.name === "Floor")!.position;
    expect(floor[1] + 0.5 - ground(floor[0], floor[2])).toBeGreaterThan(0.03);
  });

  it("keeps the portals and the arrival point above the sea", () => {
    const sea = w.environment!.water![0]!.center[1];
    for (const p of w.portals ?? []) expect(ground(p.position[0], p.position[2])).toBeGreaterThan(sea + 0.5);
    const s = w.defaultSpawn.position;
    expect(ground(s.x, s.z)).toBeGreaterThan(sea + 0.5);
  });
});

import davos from "../data/davos.world.json";
import davosTown from "../data/davos.osm.json";
import type { OsmTown } from "./index";

describe("Bermuda, the whole island", () => {
  const bin = readFileSync(resolve(import.meta.dirname, "../data/bermuda.tiles.bin"));
  const tiles = new TileGround(w.terrain!.tiles!, gunzipSync(bin));
  const at = (x: number, z: number) => groundHeight(w.terrain!, heights, tiles, x, z)!;
  const sea = w.environment!.water![0]!.center[1];

  it("goes to Hamilton, Flatts, Devonshire and the beaches, all on dry land", () => {
    const ids = w.teleports.map((t) => t.id);
    for (const id of ["hub-ariel-sands", "hamilton", "flatts", "devonshire", "horseshoe", "elbow", "somerset", "dockyard", "st-georges"]) expect(ids).toContain(id);
    for (const t of w.teleports) {
      const y = at(t.position.x, t.position.z);
      expect(y, t.id).toBeGreaterThan(sea + 0.3);
      expect(Math.abs(y - t.position.y), t.id).toBeLessThan(0.6);
    }
  });

  it("refuses a ground file that was cut short", () => {
    expect(() => new TileGround(w.terrain!.tiles!, gunzipSync(bin).subarray(0, 1000))).toThrow(/incomplete/);
  });

  it("joins the fine Ariel Sands ground to the island without a step", () => {
    const [ox, , oz] = w.terrain!.origin, [sx, sz] = w.terrain!.size;
    for (let k = 4; k < sx - 4; k += 8)
      for (const [x, z, dx, dz] of [[ox + k, oz, 0, -0.5], [ox + k, oz + sz, 0, 0.5], [ox, oz + k, -0.5, 0], [ox + sx, oz + k, 0.5, 0]] as const) {
        const a = at(x - dx, z - dz), b = at(x + dx, z + dz);
        expect(Math.abs(a - b)).toBeLessThan(1);
      }
  });
});

describe("Davos from OpenStreetMap", () => {
  const town = davosTown as unknown as OsmTown;
  const world = davos as unknown as WorldManifest;

  it("has the real town and replaces the generated one", () => {
    expect(town.buildings.length).toBeGreaterThan(2000);
    expect(town.roads.length).toBeGreaterThan(1000);
    expect(town.attribution).toMatch(/OpenStreetMap/);
    expect(world.osm).toBe("davos.osm.json");
    expect(world.generated ?? []).toHaveLength(0);
  });

  it("stands the ICON, the AGENT and the Techlodge on their open ground, with a teleport to each", () => {
    const kinds = Object.fromEntries((world.pavilions ?? []).map((p) => [p.kind, p]));
    expect(kinds.icon?.address).toMatch(/^Symondsstrasse 7/);
    expect(kinds.agent?.address).toMatch(/^Promenade 107/);
    expect(kinds.techlodge?.address).toMatch(/^Promenade 95/);
    for (const p of world.pavilions ?? []) {
      expect(world.teleports.find((t) => t.id === p.id)).toBeTruthy();
      // no town building stands on the pavilion's centre
      const [x, , z] = p.position;
      for (const b of town.buildings) {
        let inside = false;
        for (let i = 0, j = b.ring.length - 1; i < b.ring.length; j = i++) {
          const [xi, zi] = b.ring[i]!, [xj, zj] = b.ring[j]!;
          if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
        }
        expect(inside).toBe(false);
      }
    }
    // Visitors arrive across the street from the ICON, with its steps and the schedule board before them.
    const icon = kinds.icon!;
    const s = world.defaultSpawn.position;
    expect(Math.hypot(s.x - icon.position[0], s.z - icon.position[2])).toBeLessThan(25);
  });

  it("stores footprints counter-clockwise seen from above (walls face outward)", () => {
    for (const b of town.buildings.slice(0, 200)) {
      let a = 0;
      for (let i = 0; i < b.ring.length; i++) {
        const p = b.ring[i]!, q = b.ring[(i + 1) % b.ring.length]!;
        a += p[0] * q[1] - q[0] * p[1];
      }
      expect(a).toBeGreaterThan(0);
    }
  });

  it("buries nothing: every roof clears the ground around it, and no pavilion meets the hill", () => {
    const bin = readFileSync(resolve(import.meta.dirname, "../data/davos.tiles.bin")), hb = readFileSync(resolve(import.meta.dirname, "../data/davos.r16"));
    const tiles = new TileGround(world.terrain!.tiles!, gunzipSync(bin));
    const h = new Uint16Array(hb.buffer, hb.byteOffset, hb.byteLength / 2);
    const at = (x: number, z: number) => groundHeight(world.terrain!, h, tiles, x, z)!;
    const buried: number[] = [];
    let measured = 0;
    for (const b of town.buildings) {
      if (!b.m) continue; // raised above their highest corner when built
      measured++;
      const top = b.m.o[1] + Math.max(...b.m.r.flatMap((f) => f[0]!.filter((_, i) => i % 3 === 2))) / 10;
      const g = b.ring.map(([x, z]) => at(x, z)).sort((p, q) => p - q);
      if (top < g[Math.floor(g.length / 2)]! + 1.5) buried.push(b.id);
    }
    expect(measured).toBeGreaterThan(2400);
    expect(buried).toEqual([]);
    for (const p of world.pavilions ?? []) {
      const [x, y, z] = p.position;
      if (p.kind === "techlodge") {
        // On posts over its own slope: the floor is 2 m above our ground at the south wall, its beams 0.27 m deep.
        const beams = at(x, z - p.size[1] / 2) + 2 - 0.27;
        for (let i = -5; i <= 5; i++) for (let j = -5; j <= 5; j++) expect(at(x + (i / 10) * p.size[0], z + (j / 10) * p.size[1]), p.id).toBeLessThan(beams);
        continue;
      }
      for (let a = 0; a < 12; a++) expect(Math.abs(at(x + Math.cos(a) * p.size[0] * 0.5, z + Math.sin(a) * p.size[1] * 0.5) - y), p.id).toBeLessThan(0.5);
    }
  });
});
