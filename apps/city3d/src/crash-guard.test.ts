import { expect, it } from "vitest";
import { crashesBefore } from "./crash-guard";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const MIN = 60_000, DAY = 1440 * MIN, t = 1_800_000_000_000;

it("counts only visits that were cut short, and forgets them after two weeks", () => {
  const s = store();
  expect(crashesBefore(s, t)).toBe(0);
  s.setItem("ec-visit", String(t));
  expect(crashesBefore(s, t + MIN)).toBe(1); // the page died and came straight back
  expect(crashesBefore(s, t + 2 * MIN)).toBe(1); // left properly: still remembered, not counted again
  s.setItem("ec-visit", String(t + 3 * MIN));
  expect(crashesBefore(s, t + 4 * MIN)).toBe(2);
  expect(crashesBefore(s, t + 15 * DAY)).toBe(0);
});

it("ignores an old mark", () => {
  const s = store();
  s.setItem("ec-visit", String(t));
  expect(crashesBefore(s, t + DAY)).toBe(0);
});
