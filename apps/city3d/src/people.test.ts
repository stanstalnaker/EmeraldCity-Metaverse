import { describe, expect, it } from "vitest";
import { distanceToSegment, signScale, wrapWords } from "./people";

// Clicking beside a slim avatar still reaches them: the click is measured against their figure,
// a segment from feet to head on screen.
describe("distanceToSegment", () => {
  it("is zero on the figure", () => {
    expect(distanceToSegment(100, 150, 100, 200, 100, 100)).toBe(0);
  });
  it("measures sideways from the figure", () => {
    expect(distanceToSegment(112, 150, 100, 200, 100, 100)).toBeCloseTo(12);
  });
  it("measures from the nearest end above the head or below the feet", () => {
    expect(distanceToSegment(100, 80, 100, 200, 100, 100)).toBeCloseTo(20);
    expect(distanceToSegment(103, 204, 100, 200, 100, 100)).toBeCloseTo(5);
  });
  it("handles a figure seen as a point", () => {
    expect(distanceToSegment(3, 4, 0, 0, 0, 0)).toBeCloseTo(5);
  });
});

describe("names and speech over people's heads", () => {
  it("never cover the view, however near they are, on a desktop or an upright phone", () => {
    for (const aspect of [16 / 9, 9 / 19.5]) for (const d of [0.7, 1.5, 3, 6, 20]) {
      const across = 2 * d * Math.tan(0.4) * aspect, limit = aspect < 1 ? 0.84 : 0.42;
      expect((3.2 * signScale(d, 3.2, 0.8, aspect, 0.42)) / across).toBeLessThanOrEqual(limit + 1e-9);
    }
    expect(signScale(20, 3.2, 0.8, 16 / 9, 0.42)).toBe(1);
  });
  it("break into short lines, and say when there was more", () => {
    expect(wrapWords("I'm here", 30, 3)).toEqual(["I'm here"]);
    const long = wrapWords("I'm here, right beside you and Ritesh in Emerald City. What would you like to talk about? We could go to the beach.", 30, 3);
    expect(long).toHaveLength(3);
    expect(long[2]).toMatch(/…$/);
    for (const l of long) expect(l.length).toBeLessThanOrEqual(31);
  });
});
