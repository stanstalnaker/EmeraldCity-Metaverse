import { describe, expect, it } from "vitest";
import { FLIGHT, flightAt, wantsFlight } from "./arrival";

describe("arrival flight", () => {
  it("starts out at sea and ends just behind the arrival plaza", () => {
    expect(flightAt(0).pos).toEqual(FLIGHT[0]![0]);
    const end = flightAt(1).pos;
    FLIGHT.at(-1)![0].forEach((v, i) => expect(end[i]).toBeCloseTo(v, 1));
  });

  it("only descends toward the city", () => {
    let last = Infinity;
    for (let u = 0; u <= 1; u += 0.05) {
      const z = flightAt(u).pos[2];
      expect(z).toBeLessThanOrEqual(last + 1e-6);
      last = z;
    }
  });

  it("plays once, in Emerald City, unless a link asks for a particular spot", () => {
    const p = (q: string) => new URLSearchParams(q);
    expect(wantsFlight(p(""), "emerald-city", false)).toBe(true);
    expect(wantsFlight(p(""), "emerald-city", true)).toBe(false);
    expect(wantsFlight(p(""), "davos", false)).toBe(false);
    for (const q of ["pavilion_id=209", "pos=1,2,3", "skip_intro", "fly", "shot", "place=lotus"]) expect(wantsFlight(p(q), "emerald-city", false)).toBe(false);
    expect(wantsFlight(p("intro"), "emerald-city", true)).toBe(true);
  });
});
