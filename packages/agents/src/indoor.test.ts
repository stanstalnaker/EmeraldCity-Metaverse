import { describe, expect, it } from "vitest";
import { loadWorld } from "./atlas";
import { House, shortOf, TECHLODGE_PLAN, wayBetween } from "./indoor";
import { Journey, indoorMode } from "./travel";
import type { XZ } from "./nav";

const lodge = new House([0, 0], TECHLODGE_PLAN);
/** Every 5 cm along a path. */
const along = (path: XZ[]) => path.slice(1).flatMap((b, i) => {
  const a = path[i]!, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
  return Array.from({ length: n + 1 }, (_, k): XZ => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
});
const hits = (path: XZ[]) => along(path).filter(([x, z]) => TECHLODGE_PLAN.blocked.some(([x0, x1, z0, z1]) => x > x0 - 0.35 && x < x1 + 0.35 && z > z0 - 0.35 && z < z1 + 0.35));

describe("finding the way inside the Techlodge", () => {
  it("goes round the walls and furniture between any two rooms", () => {
    const spots: XZ[] = [[-6, 0.2], [1.2, 1.4], [6, 0], [-7.8, -6], [-4, -3.7], [-0.8, -3.7], [2.6, -3.7], [5.8, -3.7]];
    for (const a of spots) for (const b of spots) {
      const path = lodge.route(a, b);
      expect(hits(path), `${a} to ${b}`).toEqual([]);
      expect(Math.hypot(path.at(-1)![0] - b[0], path.at(-1)![1] - b[1])).toBeLessThan(0.6);
    }
  });

  it("stands beside a bench, not in it, when that's where someone is", () => {
    const end = lodge.route([-6, 0.2], [-1.95, 0]).at(-1)!;
    expect(hits([end, end])).toEqual([]);
    expect(shortOf([[0, 0], [10, 0], [10, 1]], 2)).toEqual([9, 0]);
  });

  it("comes from the street by the stairs and the door", () => {
    const path = wayBetween([-40, -14], [1.2, 0], [lodge], null);
    expect(path.some(([x, z]) => Math.hypot(x + 14.9, z + 5.665) < 1.5)).toBe(true);
    const crossing = along(path).filter(([x]) => Math.abs(x + 6.65) < 0.1);
    expect(crossing.length).toBeGreaterThan(0);
    for (const [, z] of crossing) expect(z > -0.6 && z < 1.05).toBe(true);
  });

  it("works in Davos itself, and nobody flies through the roof", () => {
    const w = loadWorld("davos")!, p = w.places.find((q) => q.id === "hub-techlodge")!;
    const inside: XZ = [-502.25 + 1.2, -133.25 + 0.5];
    expect(w.indoors(inside)).toBe(true);
    expect(w.indoors([p.x, p.z])).toBe(false);
    expect(new Journey([p.x, p.z], inside, "walk", w.route).distance).toBeLessThan(90);
    expect(indoorMode("fly", 40)).toBe("walk");
    expect(indoorMode("auto", 400)).toBe("teleport");
  });
});
