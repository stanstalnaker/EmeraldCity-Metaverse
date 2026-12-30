import { describe, expect, it } from "vitest";
import davos from "@emerald-city/world/data/davos.world.json";
import { House, TECHLODGE_PLAN } from "@emerald-city/agents/indoor";
import { lodgeGeometry } from "./techlodge";

// The lawn as the architect's section draws it: falling south, then down to the street at the corner.
const lawn = (x: number, z: number) => (x < -26 ? -4.6 : -0.85 - ((8 - z) / 16) * 0.7 + Math.min(0, x + 9) * 0.1);
const { parts, steps } = lodgeGeometry(lawn);

describe("the Techlodge", () => {
  it("keeps the plan's sizes: roof at 4.13 m, a 15 m roof line, 16.1 m deep", () => {
    const xs: number[] = [], ys: number[] = [], zs: number[] = [];
    for (const [k, g] of parts) if (k === "timber:solid") g.positions.forEach((v, i) => [xs, ys, zs][i % 3]!.push(v));
    expect(Math.max(...ys)).toBeCloseTo(4.13, 2);
    expect(Math.max(...xs) + 8.25).toBeCloseTo(15.12, 1);
    expect(Math.max(...zs)).toBeCloseTo(8.05, 2);
  });

  it("can be walked from the street to the porch: no riser a visitor cannot climb, no gap to fall through", () => {
    const up = steps.slice(-(steps.length - steps.findIndex((s) => s.x < -8.85))).reverse();
    expect(up[0]!.y).toBeLessThan(-4.4);
    for (let i = 1; i < up.length; i++) {
      expect(up[i]!.y - up[i - 1]!.y).toBeLessThan(0.2);
      expect(up[i]!.y - up[i - 1]!.y).toBeGreaterThanOrEqual(-0.001);
    }
    expect(up.at(-1)!.y).toBeGreaterThan(-0.2);
  });

  it("faces every surface outward, so nothing shows through and walls stop you", () => {
    for (const g of parts.values())
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => g.positions.slice(g.indices[t + k]! * 3, g.indices[t + k]! * 3 + 3)) as [number[], number[], number[]];
        const n = g.normals.slice(g.indices[t]! * 3, g.indices[t]! * 3 + 3), u = a.map((v, i) => v - b[i]!), w = c.map((v, i) => v - b[i]!);
        const dot = (u[1]! * w[2]! - u[2]! * w[1]!) * n[0]! + (u[2]! * w[0]! - u[0]! * w[2]!) * n[1]! + (u[0]! * w[1]! - u[1]! * w[0]!) * n[2]!;
        expect(dot).toBeGreaterThan(-1e-6);
      }
  });

  it("stays light enough for a phone", () => {
    let tris = 0;
    for (const g of parts.values()) tris += g.indices.length / 3;
    expect(tris).toBeLessThan(5500);
    expect(parts.size).toBeLessThan(17); // the lodge's own screen is one
  });

  it("has the floor plan agents walk by: nowhere they may stand is inside a wall or the furniture", () => {
    const house = new House([0, 0], TECHLODGE_PLAN);
    // Everything between knee and head height, as points no more than 25 cm apart.
    // Kept once per 5 cm square, and looked up by the 25 cm square they're in.
    const seen = new Set<string>(), solid = new Map<string, [number, number][]>();
    const add = (x: number, z: number) => {
      const fine = `${Math.round(x * 20)},${Math.round(z * 20)}`, square = `${Math.floor(x * 4)},${Math.floor(z * 4)}`;
      if (seen.has(fine)) return;
      seen.add(fine);
      solid.set(square, [...(solid.get(square) ?? []), [x, z]]);
    };
    const near = (x: number, z: number) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].flatMap((j) => solid.get(`${Math.floor(x * 4) + i},${Math.floor(z * 4) + j}`) ?? []));
    for (const [k, g] of parts) {
      if (/panel|signs|carpet/.test(k)) continue;
      for (let t = 0; t < g.indices.length; t += 3) {
        const [a, b, c] = [0, 1, 2].map((i) => g.positions.slice(g.indices[t + i]! * 3, g.indices[t + i]! * 3 + 3)) as [number[], number[], number[]];
        const n = Math.min(60, Math.ceil(Math.max(Math.hypot(...a.map((v, i) => v - b[i]!)), Math.hypot(...a.map((v, i) => v - c[i]!)), Math.hypot(...b.map((v, i) => v - c[i]!))) / 0.25));
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
          const p = a.map((v, q) => v + ((b[q]! - v) * i) / n + ((c[q]! - v) * j) / n);
          if (p[1]! > 0.2 && p[1]! < 1.8) add(p[0]!, p[2]!);
        }
      }
    }
    let spots = 0;
    for (let x = -8.6; x < 6.6; x += 0.2) for (let z = -7.8; z < 2; z += 0.2) {
      if (!house.isFree(x, z)) continue;
      spots++;
      expect(near(x, z).some((s) => Math.hypot(s[0] - x, s[1] - z) < 0.25), `${x.toFixed(1)}, ${z.toFixed(1)}`).toBe(false);
    }
    expect(spots).toBeGreaterThan(800);
  });

  it("stands on the corner lawn, square to the Promenade", () => {
    const p = davos.pavilions.find((q) => q.id === "hub-techlodge")!;
    expect(p.size).toEqual([13.5, 16.1]);
    expect(p.rotationY).toBe(0);
  });
});
