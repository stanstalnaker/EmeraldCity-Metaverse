import { expect, it } from "vitest";
import { CLOSE, OPEN, nearFor } from "./near";

it("draws from close up beside a wall, and from further out in the open, never cutting into what it can see", () => {
  expect(nearFor(0.4)).toBe(CLOSE);
  expect(nearFor(Infinity)).toBe(OPEN);
  // The corner of a wide view reaches further than its middle: anything it could cut is still "close".
  const corner = OPEN * Math.hypot(1, Math.tan(0.4), Math.tan(0.4) * 2.4);
  expect(nearFor(corner)).toBe(CLOSE);
});
