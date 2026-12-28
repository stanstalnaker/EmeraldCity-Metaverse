import { describe, expect, it } from "vitest";
import { archetypeOf } from "./town";
import davos from "@emerald-city/world/data/davos.osm.json";
import venues from "@emerald-city/world/data/davos-venues.json";
import { matchVenues, type OsmBuilding } from "@emerald-city/world";

const b = (h: number, roof: "flat" | "pitched", extra: { kind?: "church"; hub?: string } = {}) => ({ id: 1, h, roof, ...extra });

describe("Davos building types", () => {
  it("reads each footprint as a kind of Davos building", () => {
    expect(archetypeOf(b(7, "pitched"), 140, 3)).toBe("chalet");
    expect(archetypeOf(b(12, "pitched"), 400, 5)).toBe("apartment");
    expect(archetypeOf(b(10, "flat"), 300, 5)).toBe("modern");
    expect(archetypeOf(b(16, "flat"), 1500, 5)).toBe("hotel");
    expect(archetypeOf(b(12, "pitched"), 400, 20)).toBe("commercial");
    expect(archetypeOf(b(6, "flat"), 900, 2)).toBe("shed");
    expect(archetypeOf(b(14, "pitched", { kind: "church" }), 500, 9)).toBe("church");
    expect(archetypeOf(b(9, "flat", { hub: "icon" }), 800, 9)).toBe("hub");
  });

  it("gives the real town a mix, not one kind", () => {
    const town = davos as unknown as { buildings: { id: number; h: number; roof: "flat" | "pitched"; ring: [number, number][] }[] };
    const area = (r: [number, number][]) => Math.abs(r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0)) / 2;
    const counts = new Map<string, number>();
    for (const x of town.buildings) {
      const k = archetypeOf(x, area(x.ring), 0);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    for (const k of ["chalet", "apartment", "modern", "hotel"]) expect(counts.get(k) ?? 0).toBeGreaterThan(50);
    expect(counts.get("shed") ?? 0).toBeGreaterThan(5);
    expect(counts.get("church") ?? 0).toBeGreaterThan(5);
    expect(Math.max(...counts.values()) / town.buildings.length).toBeLessThan(0.6);
  });

  it("finds a real building for every venue on the list", () => {
    const hosts = matchVenues((davos as unknown as { buildings: OsmBuilding[] }).buildings, venues.venues);
    expect([...hosts.values()].flat()).toHaveLength(venues.venues.length);
  });
});
