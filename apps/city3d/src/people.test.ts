import { describe, expect, it } from "vitest";
import { distanceToSegment } from "./people";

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
