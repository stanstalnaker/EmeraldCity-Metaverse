import { describe, expect, it } from "vitest";
import { moodAt, sunHeight } from "./daylight";

const DAVOS: [number, number] = [46.8, 9.84], BERMUDA: [number, number] = [32.3, -64.78];

describe("local time", () => {
  it("knows how high the sun stands", () => {
    // Noon on the equator at the March equinox, midsummer noon on the Tropic of Cancer.
    expect(sunHeight(new Date("2027-03-20T12:07:00Z"), [0, 0])).toBeGreaterThan(89);
    expect(sunHeight(new Date("2027-06-21T12:02:00Z"), [23.44, 0])).toBeGreaterThan(89);
    // Davos: sunrise about 8:05 and sunset about 17:05 in the third week of January.
    expect(Math.abs(sunHeight(new Date("2027-01-19T07:01:00Z"), DAVOS))).toBeLessThan(1.6);
    expect(Math.abs(sunHeight(new Date("2027-01-19T16:08:00Z"), DAVOS))).toBeLessThan(1.6);
  });

  it("gives each world its own hour", () => {
    const now = new Date("2027-01-19T20:00:00Z"); // nine in the evening in Davos, four in the afternoon in Bermuda
    expect(moodAt(now, DAVOS)).toBe("night");
    expect(moodAt(now, BERMUDA)).toBe("day");
    expect(moodAt(new Date("2027-01-19T11:00:00Z"), DAVOS)).toBe("day");
    expect(moodAt(new Date("2027-01-19T16:00:00Z"), DAVOS)).toBe("golden");
    expect(moodAt(new Date("2027-07-01T18:30:00Z"), DAVOS)).toBe("golden"); // half past eight on a summer evening
  });

  it("follows the visitor's clock where a world has no place on Earth", () => {
    expect(moodAt(new Date(2027, 0, 19, 12))).toBe("day");
    expect(moodAt(new Date(2027, 0, 19, 18))).toBe("golden");
    expect(moodAt(new Date(2027, 0, 19, 23))).toBe("night");
  });
});
