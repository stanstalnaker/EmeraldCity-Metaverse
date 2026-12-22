import { expect, it } from "vitest";
import { standBy } from "./stand";

const ben = { x: 10, z: 20 };

it("stands in front of someone, facing them", () => {
  const s = standBy(ben, 0, []);
  expect(s.x).toBeCloseTo(10);
  expect(s.z).toBeCloseTo(22.2);
  expect(Math.abs(s.yaw)).toBeCloseTo(Math.PI);
});

it("steps to a clear side when Zeke is already standing in front of them", () => {
  const zeke = { x: 10, z: 22.8 };
  const s = standBy(ben, 0, [zeke]);
  expect(Math.hypot(s.x - zeke.x, s.z - zeke.z)).toBeGreaterThanOrEqual(1.6);
  expect(Math.hypot(s.x - ben.x, s.z - ben.z)).toBeCloseTo(2.2);
});

it("still picks the roomiest spot in a crowd", () => {
  const ring = Array.from({ length: 8 }, (_, k) => ({ x: 10 + Math.sin((k * Math.PI) / 4) * 2.2, z: 20 + Math.cos((k * Math.PI) / 4) * 2.2 }));
  const s = standBy(ben, 0, ring.slice(1));
  expect(s.z).toBeCloseTo(22.2);
});
