import { describe, expect, it } from "vitest";
import davos from "@emerald-city/world/data/davos.world.json";
import { AGENT_PLAN, House } from "@emerald-city/agents/indoor";
import { AGENT, AGENT_TABLES, agentGeometry } from "./agent-pavilion";

const parts = agentGeometry(() => -AGENT.lift);
const triangles = (match: (k: string) => boolean) => [...parts].filter(([k]) => match(k)).flatMap(([, g]) =>
  Array.from({ length: g.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => g.positions.slice(g.indices[t * 3 + k]! * 3, g.indices[t * 3 + k]! * 3 + 3)) as [number[], number[], number[]]));

/** Heights of the floors under a point of the plan, from what visitors bump into. */
const hull = triangles((k) => k.startsWith("hull"));
const floors = (x: number, z: number): number[] => hull.flatMap(([a, b, c]) => {
  const d = (b[2]! - c[2]!) * (a[0]! - c[0]!) + (c[0]! - b[0]!) * (a[2]! - c[2]!);
  if (Math.abs(d) < 1e-9) return [];
  const u = ((b[2]! - c[2]!) * (x - c[0]!) + (c[0]! - b[0]!) * (z - c[2]!)) / d, v = ((c[2]! - a[2]!) * (x - c[0]!) + (a[0]! - c[0]!) * (z - c[2]!)) / d;
  return u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6 ? [] : [Math.round((u * a[1]! + v * b[1]! + (1 - u - v) * c[1]!) * 1000) / 1000 + 0];
});

describe("the AGENT", () => {
  it("is the round, two-storey drum of the plans, 13 m across", () => {
    const panel = parts.get("panel:far")!, r = panel.positions.filter((_, i) => i % 3 === 0).map((x, i) => Math.hypot(x, panel.positions[i * 3 + 2]!));
    expect(Math.max(...r)).toBeCloseTo(6.5, 3);
    expect(Math.min(...r)).toBeCloseTo(6.5, 3);
    expect(AGENT_TABLES).toHaveLength(9);
    const p = davos.pavilions.find((q) => q.id === "hub-agent")!;
    expect(p.size).toEqual([13, 13]);
    expect(p.rotationY).toBe(0); // the plans' north is north
  });

  it("has an upper floor open in the middle, and a skylight over it", () => {
    expect(floors(0, 0)).not.toContain(AGENT.upper);
    for (const deg of [30, 70, 120, 200, 300]) expect(floors(5 * Math.cos((deg * Math.PI) / 180), 5 * Math.sin((deg * Math.PI) / 180))).toEqual(expect.arrayContaining([0, AGENT.upper]));
  });

  it("can be climbed: every tread one small step above the last, up to the landing", () => {
    const { x, z, from, turn, treads } = AGENT.stair;
    let last = 0;
    for (let k = 0; k < treads; k++) {
      const a = ((from + ((k + 0.5) * turn) / treads) * Math.PI) / 180, y = Math.max(...floors(x + 0.65 * Math.cos(a), z + 0.65 * Math.sin(a)).filter((h) => h < last + 0.4));
      expect(y - last).toBeGreaterThan(0.1);
      expect(y - last).toBeLessThan(0.2);
      last = y;
    }
    const landing = floors(x - 0.5, z - 0.5);
    expect(landing.some((h) => Math.abs(h - AGENT.upper) < 0.001)).toBe(true);
    expect(AGENT.upper - last).toBeLessThan(0.2);
  });

  it("faces every surface outward, and stays light enough for a phone", () => {
    for (const g of parts.values())
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3)) as [number[], number[], number[]];
        const n = g.normals.slice(g.indices[t]! * 3, g.indices[t]! * 3 + 3), u = a.map((v, i) => v - b[i]!), w = c.map((v, i) => v - b[i]!);
        const dot = (u[1]! * w[2]! - u[2]! * w[1]!) * n[0]! + (u[2]! * w[0]! - u[0]! * w[2]!) * n[1]! + (u[0]! * w[1]! - u[1]! * w[0]!) * n[2]!;
        expect(dot).toBeGreaterThan(-1e-6);
      }
    expect(triangles((k) => k.endsWith("far") && !k.startsWith("hull")).length).toBeLessThan(9000);
    expect(triangles((k) => k.endsWith("near") && !k.startsWith("hull")).length).toBeLessThan(9000);
    expect(triangles((k) => k.startsWith("hull")).length).toBeLessThan(4000);
  });

  it("has the floor plan agents walk by: nowhere they may stand is inside a wall, the stair or the furniture", () => {
    const house = new House([0, 0], AGENT_PLAN);
    // Upright faces that cross knee to head height on the ground floor, as lines on the plan.
    const walls = hull.filter((t) => Math.min(...t.map((p) => p[1]!)) < 1.8 && Math.max(...t.map((p) => p[1]!)) > 0.3);
    const lines = walls.flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]] as [number[], number[]][]);
    const gap = (x: number, z: number) => Math.min(...lines.map(([a, b]) => {
      const dx = b[0]! - a[0]!, dz = b[2]! - a[2]!, l = dx * dx + dz * dz, t = l < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - a[0]!) * dx + (z - a[2]!) * dz) / l));
      return Math.hypot(x - a[0]! - dx * t, z - a[2]! - dz * t);
    }));
    let spots = 0;
    for (let x = -6; x < 6; x += 0.25) for (let z = -6; z < 6; z += 0.25) {
      if (!house.isFree(x, z) || Math.hypot(x, z) > 5.75) continue;
      spots++;
      expect(gap(x, z), `${x.toFixed(2)}, ${z.toFixed(2)}`).toBeGreaterThan(0.25);
    }
    expect(spots).toBeGreaterThan(300);
    // In over the bridge to the middle of the room, never through a wall.
    const way = house.route(house.foot, [0, 0]);
    expect(Math.hypot(...way.at(-1)!)).toBeLessThan(0.3);
    expect(way.length).toBeGreaterThan(3);
  });
});
