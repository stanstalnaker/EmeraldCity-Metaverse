import { describe, expect, it } from "vitest";
import { glassAtNight, isOpenWater } from "./after-dark";

const black = { r: 0, g: 0, b: 0 };

describe("glass at night", () => {
  it("keeps emerald and blue façades their own colour, not beige", () => {
    for (const tint of [{ r: 0, g: 0.52, b: 0.23 }, { r: 0.09, g: 0.43, b: 0.35 }]) {
      const g = glassAtNight(black, tint);
      expect(g.g).toBeGreaterThan(g.r * 3);
      expect(g.g).toBeCloseTo(0.07);
    }
    const blue = glassAtNight(black, { r: 0.04, g: 0.29, b: 0.47 });
    expect(blue.b).toBeGreaterThan(blue.r * 3);
  });
  it("lights clear windows warm", () => {
    for (const tint of [{ r: 0.18, g: 0.18, b: 0.18 }, { r: 0.22, g: 0.3, b: 0.32 }, { r: 0.27, g: 0.67, b: 0.34 }, black]) {
      const g = glassAtNight(black, tint);
      expect(g.r).toBeGreaterThan(g.b);
    }
  });
  it("never dims a light the model already has", () => {
    expect(glassAtNight({ r: 0.9, g: 0, b: 0 }, { r: 0, g: 0.52, b: 0.23 }).r).toBe(0.9);
  });
});

it("finds the lake and the channel, and leaves jellyfish and signs alone", () => {
  expect(["sea", "wellnes_center_sea_2", "arrival_sea~pbr"].every(isOpenWater)).toBe(true);
  expect(["wellnes_center_jellyfish", "seat", "research", "hello-seats", "sea_logo"].some(isOpenWater)).toBe(false);
});
