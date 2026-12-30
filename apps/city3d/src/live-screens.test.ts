import { describe, expect, it } from "vitest";
import davos from "@emerald-city/world/data/davos.world.json";
import town from "@emerald-city/world/data/davos.osm.json";
import type { LiveScreen, OsmTown, Pavilion } from "@emerald-city/world";
import { cover } from "./live-screens";

const screens = davos.liveScreens as unknown as LiveScreen[], pavilions = davos.pavilions as unknown as Pavilion[];
const square = screens.find((s) => !s.pavilion)!;

describe("live screens in Davos", () => {
  it("puts one in each Hub Culture venue and one in the public square", () => {
    expect(screens.map((s) => s.pavilion).filter(Boolean).sort()).toEqual(pavilions.map((p) => p.id).sort());
    expect(screens.filter((s) => !s.pavilion)).toHaveLength(1);
    expect(new Set(screens.map((s) => s.id)).size).toBe(screens.length);
  });

  it("stands the square's screen clear of houses, streets and paths, with its crowd in front of it", () => {
    const [x, , z] = square.position!, t = town as unknown as OsmTown;
    const away = (px: number, pz: number, a: [number, number], b: [number, number]) => {
      const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(px - a[0] - k * dx, pz - a[1] - k * dz);
    };
    for (const b of t.buildings) b.ring.forEach((p, i) => expect(away(x, z, p, b.ring[(i + 1) % b.ring.length]!)).toBeGreaterThan(10));
    for (const r of t.roads) for (let i = 1; i < r.p.length; i++) expect(away(x, z, r.p[i - 1]!, r.p[i]!) - r.w / 2).toBeGreaterThan(4.7);
    const stop = davos.teleports.find((s) => s.id === square.id)!, yaw = square.rotationY ?? 0;
    const ahead = (stop.position.x - x) * Math.sin(yaw) + (stop.position.z - z) * Math.cos(yaw);
    expect(ahead).toBeGreaterThan(8);
    expect(ahead).toBeLessThan(25);
  });

  it("fills a screen without stretching the picture", () => {
    expect(cover(16 / 9, 16 / 9)).toEqual({ u: [1, 0], v: [1, 0] });
    expect(cover(2, 1)).toEqual({ u: [0.5, 0.25], v: [1, 0] });
    expect(cover(9 / 16, 16 / 9).v[0]).toBeCloseTo(0.316, 3);
  });
});
