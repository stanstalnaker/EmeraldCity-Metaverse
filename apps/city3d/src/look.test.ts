import { describe, expect, it } from "vitest";
import { lookBy } from "./look";

describe("looking around by touch", () => {
  it("turns towards the drag, about half round for a swipe across a phone", () => {
    expect(lookBy({ x: 0, y: 0 }, 390, 0).y).toBeGreaterThan(2);
    expect(lookBy({ x: 0, y: 0 }, -10, 0).y).toBeLessThan(0);
  });
  it("never tips over backwards", () => {
    expect(lookBy({ x: 0, y: 0 }, 0, 5000).x).toBeLessThan(Math.PI / 2);
    expect(lookBy({ x: 0, y: 0 }, 0, -5000).x).toBeGreaterThan(-Math.PI / 2);
  });
});
