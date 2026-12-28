import { describe, expect, it } from "vitest";
import davos from "@emerald-city/world/data/davos.world.json";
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
    expect(tris).toBeLessThan(5000);
    expect(parts.size).toBeLessThan(16);
  });

  it("stands on the corner lawn, square to the Promenade", () => {
    const p = davos.pavilions.find((q) => q.id === "hub-techlodge")!;
    expect(p.size).toEqual([13.5, 16.1]);
    expect(p.rotationY).toBe(0);
  });
});
