import { describe, expect, it } from "vitest";
import { currentSession, minutesElapsed, type Session } from "./feed";
import { BOWL, FINS, FOOT, MINUTES, RIM, finPoint, groundAt, groundHeight, seat, toWorld } from "./shape";

describe("shape", () => {
  it("rises from the lawn to an open eye well above head height", () => {
    for (let k = 0; k < FINS; k++) {
      for (const u of [0, 0.25, 0.5]) expect(finPoint(k, u, 0)[1]).toBeLessThan(0);
      const [x, y, z] = finPoint(k, 0.5, 1);
      expect(y).toBeGreaterThan(30);
      expect(Math.hypot(x, z)).toBeGreaterThan(5);
    }
  });
  it("keeps the shell clear of the seats", () => {
    for (let k = 0; k < FINS; k++)
      for (let u = 0; u <= 1; u += 0.1)
        for (let v = 0; v <= 1; v += 0.05) {
          const [x, y, z] = finPoint(k, u, v);
          if (Math.hypot(x, z) < BOWL) expect(y).toBeGreaterThan(RIM + 3);
        }
  });
  it("can be walked into from the lawn", () => {
    // Flood fill over 1 m cells from outside, blocked wherever the shell is within a person's height.
    const N = 140, blocked = new Set<number>(), key = (x: number, z: number) => (x + N) * 1000 + z + N;
    for (let k = 0; k < FINS; k++)
      for (let u = 0; u <= 1; u += 0.004)
        for (let v = 0; v <= 0.6; v += 0.003) {
          const [x, y, z] = finPoint(k, u, v);
          const g = Math.max(0, groundHeight(x, z));
          if (y > g - 0.5 && y < g + 2.6) blocked.add(key(Math.round(x), Math.round(z)));
        }
    const seen = new Set([key(-N, -N)]), queue: [number, number][] = [[-N, -N]];
    let inside = false;
    for (const [x, z] of queue) {
      if (Math.hypot(x, z) < BOWL) inside = true;
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const n = key(x + a, z + b);
        if (Math.abs(x + a) > N || Math.abs(z + b) > N || seen.has(n) || blocked.has(n)) continue;
        seen.add(n);
        queue.push([x + a, z + b]);
      }
    }
    expect(blocked.size).toBeGreaterThan(100);
    expect(inside).toBe(true);
  });
  it("meets the lawn, with no step a walker can't climb", () => {
    expect(groundHeight(FOOT, 0)).toBeLessThan(0);
    for (let r = 0; r < FOOT; r += 0.25) expect(Math.abs(groundHeight(r + 0.25, 0) - groundHeight(r, 0))).toBeLessThan(0.25);
  });
  it("gives walkers in the city the same ground", () => {
    const at: [number, number, number] = [890, 0, 1260];
    const [x, , z] = toWorld(at, -1.204, [30, 0, 41]);
    expect(groundAt(at, -1.204, x, z)).toBeCloseTo(groundHeight(30, 41), 6);
    expect(groundAt(at, -1.204, 890 + FOOT + 1, 1260)).toBe(0);
    expect(groundAt(at, -1.204, 1100, 1260)).toBeNull();
  });
  it("gives every minute its own seat inside the bowl", () => {
    const seats = Array.from({ length: MINUTES }, (_, i) => seat(i));
    for (const [x, y, z] of seats) {
      expect(Math.hypot(x, z)).toBeLessThan(BOWL);
      expect(y).toBeCloseTo(groundHeight(x, z));
    }
    expect(new Set(seats.map(([x, , z]) => `${x.toFixed(2)},${z.toFixed(2)}`)).size).toBe(MINUTES);
  });
});

describe("timing", () => {
  const s = (slug: string, starts: string, minutes: number): Session => ({
    slug, title: slug, brief: "", minutes, thread: 1, starts,
    ends: new Date(Date.parse(starts) + minutes * 60_000).toISOString(),
  });
  const list = [s("a", "2027-01-18T12:00:00Z", 24), s("b", "2027-01-18T13:00:00Z", 96)];
  const at = (t: string) => Date.parse(`2027-01-18T${t}:00Z`);
  it("counts only minutes in session", () => {
    expect(minutesElapsed(list, at("11:00"))).toBe(0);
    expect(minutesElapsed(list, at("12:40"))).toBe(24);
    expect(minutesElapsed(list, at("13:10"))).toBe(34);
    expect(minutesElapsed(list, at("20:00"))).toBe(120);
  });
  it("picks the live session, then the next, then the last", () => {
    expect(currentSession(list, at("12:10"))).toMatchObject({ phase: "live", session: { slug: "a" } });
    expect(currentSession(list, at("12:40"))).toMatchObject({ phase: "next", session: { slug: "b" } });
    expect(currentSession(list, at("20:00"))).toMatchObject({ phase: "over", session: { slug: "b" } });
    expect(currentSession([], 0)).toBeNull();
  });
});
