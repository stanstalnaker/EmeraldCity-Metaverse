import { describe, expect, it } from "vitest";
import davos from "@emerald-city/world/data/davos.world.json";
import { House, ICON_PLAN } from "@emerald-city/agents/indoor";
import { ICON, ICON_BAR, ICON_TABLES, iconGeometry, OFFICES } from "./icon-pavilion";

const parts = iconGeometry(() => -ICON.lift - 0.1);
type P = [number, number, number];
const triangles = (match: (k: string) => boolean) => [...parts].filter(([k]) => match(k)).flatMap(([, g]) =>
  Array.from({ length: g.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => g.positions.slice(g.indices[t * 3 + k]! * 3, g.indices[t * 3 + k]! * 3 + 3)) as [P, P, P]));
const hull = triangles((k) => k.startsWith("hull"));
const at = (r: number, deg: number) => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)] as const;

/** Heights of the surfaces visitors bump into, over a point of the plan. */
const floors = (x: number, z: number): number[] => hull.flatMap(([a, b, c]) => {
  const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
  if (Math.abs(d) < 1e-9) return [];
  const u = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, v = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
  return u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6 ? [] : [Math.round((u * a[1] + v * b[1] + (1 - u - v) * c[1]) * 1000) / 1000 + 0];
});
/** How far a point is, on the plan, from anything upright between two heights. */
const clear = (x: number, z: number, low: number, high: number) => Math.min(...hull.filter((t) => Math.min(...t.map((p) => p[1])) < high && Math.max(...t.map((p) => p[1])) > low)
  .flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]] as [P, P][]).map(([a, b]) => {
    const dx = b[0] - a[0], dz = b[2] - a[2], l = dx * dx + dz * dz, t = l < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / l));
    return Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t);
  }));

describe("the ICON", () => {
  it("is the 16-sided drum of the component list, 13 m across", () => {
    const p = davos.pavilions.find((q) => q.id === "hub-icon")!;
    expect(p.size).toEqual([13, 13]);
    // Façade panels are 1.272 m wide, two to a side.
    expect(2 * ICON.radius * Math.sin(Math.PI / 16)).toBeCloseTo(2 * 1.272, 1);
  });

  it("has a walkway all the way round, with an office behind it on every side but the lounge and the stair", () => {
    for (let deg = 0; deg < 360; deg += 11.25) {
      const [x, z] = at(2.77, deg);
      expect(floors(x, z), `${deg}°`).toContain(ICON.upper);
      expect(clear(x, z, ICON.upper + 0.3, ICON.upper + 1.7), `${deg}°`).toBeGreaterThan(0.45);
    }
    expect(floors(0, 0)).not.toContain(ICON.upper);
    expect(OFFICES).toHaveLength(6);
    // Every office can be walked into.
    for (const start of OFFICES) for (let r = 2.8; r < 4.2; r += 0.1) {
      const [x, z] = at(r, start + 11.25);
      expect(clear(x, z, ICON.upper + 0.3, ICON.upper + 1.7), `${start}° at ${r.toFixed(1)}`).toBeGreaterThan(0.45);
    }
  });

  it("shows the LED wall the right way up and round", () => {
    const g = parts.get("led:far")!;
    const corner = (left: boolean, top: boolean) => {
      // From the middle of the room facing -z, +x is on the left.
      let best = 0, score = -Infinity;
      for (let i = 0; i < g.positions.length / 3; i++) {
        const s = (left ? 1 : -1) * g.positions[i * 3]! + (top ? 1 : -1) * g.positions[i * 3 + 1]!;
        if (s > score) (score = s), (best = i);
      }
      return [g.uvs[best * 2]!, g.uvs[best * 2 + 1]!].map((v) => Math.round(v) + 0);
    };
    expect(corner(true, true)).toEqual([0, 1]);
    expect(corner(false, true)).toEqual([1, 1]);
    expect(corner(true, false)).toEqual([0, 0]);
  });

  it("can be climbed: every tread one small step above the last, up to the walkway", () => {
    const { x, z, from, turn, treads, deg } = ICON.stair;
    let last = 0;
    for (let k = 0; k < treads; k++) {
      const [dx, dz] = at(0.7, deg - from - ((k + 0.5) * turn) / treads), y = Math.max(...floors(x + dx, z + dz).filter((h) => h < last + 0.4));
      expect(y - last).toBeGreaterThan(0.1);
      expect(y - last).toBeLessThan(0.2);
      last = y;
    }
    expect(ICON.upper - last).toBeLessThan(0.2);
  });

  it("faces every surface outward, and stays light enough for a phone", () => {
    for (const [k, g] of parts) for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3)) as [P, P, P];
      const n = g.normals.slice(g.indices[t]! * 3, g.indices[t]! * 3 + 3), u = a.map((v, i) => v - b[i]!), w = c.map((v, i) => v - b[i]!);
      const dot = (u[1]! * w[2]! - u[2]! * w[1]!) * n[0]! + (u[2]! * w[0]! - u[0]! * w[2]!) * n[1]! + (u[0]! * w[1]! - u[1]! * w[0]!) * n[2]!;
      expect(dot, k).toBeGreaterThan(-1e-6);
    }
    expect(triangles((k) => k.endsWith("far") && !k.startsWith("hull")).length).toBeLessThan(11000);
    expect(triangles((k) => k.endsWith("near") && !k.startsWith("hull")).length).toBeLessThan(9000);
    expect(hull.length).toBeLessThan(4000);
  });

  it("has the floor plan agents walk by, turned as the ICON stands in Davos", () => {
    const p = davos.pavilions.find((q) => q.id === "hub-icon")!, house = new House([0, 0], ICON_PLAN);
    const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
    const world = (x: number, z: number): [number, number] => [x * c + z * s, -x * s + z * c];
    let spots = 0;
    for (let x = -6; x < 6; x += 0.25) for (let z = -6; z < 6; z += 0.25) {
      if (Math.hypot(x, z) > 5.6 || !house.isFree(...world(x, z))) continue;
      spots++;
      expect(clear(x, z, 0.3, 1.8), `${x}, ${z}`).toBeGreaterThan(0.25);
    }
    expect(spots).toBeGreaterThan(200);
    // In by the steps and the door to the middle of the room.
    const way = house.route(house.foot, [0, 0]);
    expect(Math.hypot(...way.at(-1)!)).toBeLessThan(0.4);
    for (const t of ICON_TABLES) expect(house.isFree(...world(...t))).toBe(false);
    expect(house.isFree(...world(...at((ICON_BAR.r0 + ICON_BAR.r1) / 2, 197)))).toBe(false);
  });
});
