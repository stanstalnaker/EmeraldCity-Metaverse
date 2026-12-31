import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { OsmTown } from "@emerald-city/world";
import { Addresses } from "./addresses";

const town = (w: string) => new Addresses((JSON.parse(readFileSync(new URL(`../../../packages/world/data/${w}.osm.json`, import.meta.url), "utf8")) as OsmTown).buildings);
const davos = town("davos"), bermuda = town("bermuda");
const first = (a: Addresses, q: string) => a.find(q)[0]?.label;

describe("typing an address", () => {
  it("knows the real addresses of Davos and Bermuda", () => {
    expect(davos.size).toBeGreaterThan(1500);
    expect(bermuda.size).toBeGreaterThan(2000);
  });
  it("finds a house by street and number, either way round", () => {
    expect(first(davos, "promenade 72")).toMatch(/Promenade 72$/);
    expect(first(bermuda, "29 Church Street")).toMatch(/Church Street 29$/);
  });
  it("puts the whole number before numbers that only start with it", () => {
    expect(first(davos, "promenade 4")).toMatch(/Promenade 4$/);
  });
  it("doesn't mind accents, ß or a short Strasse", () => {
    const label = first(davos, "talstr. 4");
    expect(label).toMatch(/Talstrasse 4/);
    expect(first(davos, "Talstraße 4")).toBe(label);
    expect(first(davos, "grüenialpweg 8")).toMatch(/Grüenialpweg/);
  });
  it("finds buildings by name, and nothing for nonsense or a letter or two", () => {
    expect(first(davos, "pauluskirche")).toMatch(/^Pauluskirche/);
    expect(davos.find("zzzz 9")).toEqual([]);
    expect(davos.find("pr")).toEqual([]);
  });
});
