import { describe, expect, it } from "vitest";
import { far, replaced, veins } from "./arrival-garden";
import { speckAt } from "./perf";

describe("the arrival garden", () => {
  it("takes away the old boards and rails, and keeps the floor, screens and boulders", () => {
    for (const gone of ["arrival_button7", "Arrival_plaza_part_04", "Arrival_plaza_part_19"]) expect(replaced(gone, true)).toBe(true);
    expect(replaced("animation_part", true)).toBe(true);
    for (const kept of ["floor", "arrival_screen1", "Arrival_plaza_part_18", "Arrival_plaza_part_22", "tree_037"]) expect(replaced(kept, true)).toBe(false);
  });

  it("draws the same traces for everyone, inside the leaf", () => {
    const v = veins();
    expect(veins()).toEqual(v);
    expect(v.length).toBeGreaterThan(60);
    expect(Math.max(...v.flatMap((t) => t.pts.map(([x, y]) => Math.hypot(x, y))))).toBeLessThan(0.99);
  });

  it("says how far a place is", () => {
    expect(far(337)).toBe("340 m");
    expect(far(1642)).toBe("1.6 km");
  });

  it("only leaves out on phones what is too small to see", () => {
    expect(speckAt(0.1)).toBe(120);
    expect(speckAt(5)).toBeGreaterThan(1500);
  });
});
