import { describe, expect, it } from "vitest";
import { castersInCascade, type Caster, type SidePlane } from "./shadow-culling";

const at = (x: number, z: number, r: number): Caster & { id: string } => ({
  id: `${x},${z},${r}`,
  getBoundingInfo: () => ({ boundingSphere: { centerWorld: { x, y: 0, z }, radiusWorld: r } }),
});
// A cascade covering -10..10 in x and z (sun straight down).
const square: SidePlane[] = [
  { normal: { x: 1, y: 0, z: 0 }, d: 10 },
  { normal: { x: -1, y: 0, z: 0 }, d: 10 },
  { normal: { x: 0, y: 0, z: 1 }, d: 10 },
  { normal: { x: 0, y: 0, z: -1 }, d: 10 },
];

describe("shadow casters per cascade", () => {
  it("keeps casters inside or touching the cascade, drops the rest", () => {
    const list = [at(0, 0, 1), at(11, 0, 2), at(30, 0, 5), at(0, -40, 1)];
    expect(castersInCascade(square, list, list.length, 0, []).map((m) => m.id)).toEqual(["0,0,1", "11,0,2"]);
  });
  it("skips small casters when asked (far cascades)", () => {
    const list = [at(0, 0, 1), at(0, 0, 3)];
    expect(castersInCascade(square, list, list.length, 2, []).map((m) => m.id)).toEqual(["0,0,3"]);
  });
  it("only looks at the first `length` entries and reuses the output array", () => {
    const out = [at(99, 99, 1)];
    const list = [at(0, 0, 1), at(1, 1, 1)];
    expect(castersInCascade(square, list, 1, 0, out)).toBe(out);
    expect(out.length).toBe(1);
  });
});
