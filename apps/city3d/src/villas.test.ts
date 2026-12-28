import { describe, expect, it } from "vitest";
import { VILLA, villaFront, villaGeometry } from "./villas";

const parts = villaGeometry();
type P = [number, number, number];
const triangles = (match: (k: string) => boolean) => [...parts].filter(([k]) => match(k)).flatMap(([, g]) =>
  Array.from({ length: g.indices.length / 3 }, (_, t) => [0, 1, 2].map((k) => g.positions.slice(g.indices[t * 3 + k]! * 3, g.indices[t * 3 + k]! * 3 + 3)) as [P, P, P]));
const hull = triangles((k) => k.startsWith("hull"));
/** How far a point is, on the plan, from anything upright between two heights. */
const clear = (x: number, z: number, low: number, high: number) => Math.min(...hull.filter((t) => Math.min(...t.map((p) => p[1])) < high && Math.max(...t.map((p) => p[1])) > low)
  .flatMap(([a, b, c]) => [[a, b], [b, c], [c, a]] as [P, P][]).map(([a, b]) => {
    const dx = b[0] - a[0], dz = b[2] - a[2], l = dx * dx + dz * dz, t = l < 1e-9 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / l));
    return Math.hypot(x - a[0] - dx * t, z - a[2] - dz * t);
  }));
const way = (pts: [number, number][], floor: number) => {
  for (let i = 1; i < pts.length; i++) for (let t = 0; t <= 1; t += 0.05) {
    const x = pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * t, z = pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * t;
    expect(clear(x, z, floor + 0.35, floor + 1.7), `${x.toFixed(2)}, ${z.toFixed(2)}`).toBeGreaterThan(0.46);
  }
};

describe("the glass villas", () => {
  it("can be walked through: from the terrace to every room on both floors", () => {
    way([[6, 15.5], [6, 10.2], [0, 10], [0, 4], [-6.2, 4.2], [-6.2, -4.5], [-4.2, -4.8], [-4.2, -6.3]], VILLA.floor);
    way([[0, 4], [0, -1.5], [10, -1.5], [10.4, -3]], VILLA.floor);
    const U = VILLA.upper;
    way([[5.2, -6.4], [5.2, -5], [3.5, -4.6], [3.1, 4.6], [3.1, 6.8], [-14, 6.8], [-14, 1.1], [-11.6, 1.1], [-10.9, -2.8], [-10.9, 1.1]], U);
    way([[3.5, -4.9], [-3.55, -5], [-3.55, -3.7]], U);
    way([[5.2, -5.5], [9.05, -5.5], [9.05, -3], [9.05, 3]], U);
    way([[9.05, -5.5], [11.3, -5.5]], U);
  });

  it("has an even stair up to the landing", () => {
    const rise = (VILLA.upper - VILLA.floor) / (VILLA.stair.count + 1);
    expect(rise).toBeLessThan(0.18);
    for (let k = 0; k < VILLA.stair.count; k++) {
      const x = VILLA.stair.x0 + (k + 0.5) * VILLA.stair.tread, y = VILLA.floor + rise * (k + 1);
      expect(hull.some((t) => t.every((p) => Math.abs(p[1] - y) < 1e-6) && Math.min(...t.map((p) => p[0])) < x && Math.max(...t.map((p) => p[0])) > x)).toBe(true);
    }
  });

  it("brings visitors to the terrace beside the pool, facing the house", () => {
    const { position, yaw } = villaFront({ id: "a", position: [0, 0, 0], rotationY: 0 }), p = VILLA.pool;
    expect(position.x > p.x1 + 0.5 || position.z > p.z1 + 0.5).toBe(true);
    expect(Math.cos(yaw)).toBeLessThan(0);
  });

  it("faces every surface outward, and stays light enough for a phone", () => {
    for (const [k, g] of parts) for (let t = 0; t < g.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3)) as [P, P, P];
      const n = g.normals.slice(g.indices[t]! * 3, g.indices[t]! * 3 + 3), u = a.map((v, i) => v - b[i]!), w = c.map((v, i) => v - b[i]!);
      const dot = (u[1]! * w[2]! - u[2]! * w[1]!) * n[0]! + (u[2]! * w[0]! - u[0]! * w[2]!) * n[1]! + (u[0]! * w[1]! - u[1]! * w[0]!) * n[2]!;
      expect(dot, k).toBeGreaterThan(-1e-6);
    }
    expect(triangles((k) => k.endsWith("far") && !k.startsWith("hull")).length).toBeLessThan(6000);
    expect(triangles((k) => k.endsWith("near") && !k.startsWith("hull")).length).toBeLessThan(9000);
    expect(hull.length).toBeLessThan(4000);
  });
});
