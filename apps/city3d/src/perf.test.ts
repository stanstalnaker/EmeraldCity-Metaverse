import { describe, expect, it } from "vitest";
import { nextPixels, stillSlow } from "./perf";

describe("sharpness follows the frame rate", () => {
  const q = { pixels: 2, minPixels: 1 };
  it("softens when frames are slow, never below the least", () => {
    expect(nextPixels(2, 20, q)).toBe(1.6);
    expect(nextPixels(1.1, 20, q)).toBe(1);
  });
  it("sharpens with room to spare, never past the most", () => {
    expect(nextPixels(1.6, 60, q)).toBe(1.79);
    expect(nextPixels(1.95, 60, q)).toBe(2);
  });
  it("stays put in between", () => expect(nextPixels(1.6, 40, q)).toBe(1.6));
});

describe("Light mode when the device stays slow", () => {
  it("counts slow checks only at the lowest sharpness", () => {
    expect(stillSlow(0, 15, 1, 1)).toBe(1);
    expect(stillSlow(2, 15, 1, 1)).toBe(3);
    expect(stillSlow(2, 15, 1.2, 1)).toBe(0); // can still soften first
  });
  it("starts over after a smooth check", () => expect(stillSlow(2, 40, 1, 1)).toBe(0));
});
