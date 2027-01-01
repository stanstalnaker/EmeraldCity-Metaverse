import { describe, expect, it } from "vitest";
import { dayFor, dayHtml, daysOf, entries, firstRow, isOn, schedules, type CampusEvent } from "./schedule";
import { clampRow, hitAt, ROWS } from "./schedule-board";

const ev = (date: string, start: string | null, title: string, end: string | null = null): CampusEvent => ({ date, start, end, venue: "ICON", title, host: "" });
const session = { slug: "roll-call", title: "Roll call", brief: "Say hello.", minutes: 24, starts: "2027-01-18T12:00:00Z", ends: "2027-01-18T12:24:00Z", thread: 1 };

describe("the Davos schedule", () => {
  const all = entries([ev("2027-01-18", "14:00", "Talk", "15:00"), ev("2027-01-18", null, "Later"), ev("2027-01-17", "17:00", "Welcome"), ev("soon", "9:00", "No day")], [session]);
  it("puts both schedules in Davos time, in order, with times to be confirmed last", () => {
    expect(all.map((e) => [e.day, e.start, e.title])).toEqual([["2027-01-17", "17:00", "Welcome"], ["2027-01-18", "13:00", "Roll call"], ["2027-01-18", "14:00", "Talk"], ["2027-01-18", null, "Later"]]);
    expect(daysOf(all)).toEqual(["2027-01-17", "2027-01-18"]);
  });
  it("opens at today, else the next day with something on, else the last", () => {
    const days = daysOf(all);
    expect([dayFor(days, "2026-12-31"), dayFor(days, "2027-01-18"), dayFor(days, "2027-02-01"), dayFor([], "2027-01-18")]).toEqual(["2027-01-17", "2027-01-18", "2027-01-18", null]);
  });
  it("starts today's list at what is on, and knows an event past midnight is on", () => {
    const list = all.filter((e) => e.day === "2027-01-18");
    expect(firstRow(list, { day: "2027-01-18", time: "14:30" })).toBe(1);
    expect(firstRow(list, { day: "2027-01-17", time: "14:30" })).toBe(0);
    expect(isOn({ ...list[1]!, start: "22:00", end: "00:00" }, { day: "2027-01-18", time: "23:10" })).toBe(true);
  });
  it("gives an event's details, who may come and its page, and only a web address as a link", () => {
    const show = (link: string) => dayHtml(entries([{ ...ev("2027-01-18", "9:00", "Talk"), details: "With <b>Ann</b>.", access: "Request a place", link }], []), { day: "", time: "" });
    expect(show("https://hubculture.com/e/1")).toContain('href="https://hubculture.com/e/1"');
    expect(show("https://hubculture.com/e/1")).toContain("ICON · Request a place");
    expect(show("https://hubculture.com/e/1")).toContain("With &lt;b&gt;Ann");
    expect(show("javascript:alert(1)")).not.toContain("href");
  });
  it("escapes titles", () => {
    expect(dayHtml(entries([ev("2027-01-18", "9:00", "<img src=x onerror=alert(1)>")], []), { day: "", time: "" })).not.toContain("<img");
  });
  it("shows one schedule when the other can't be reached, and keeps what it had", async () => {
    let up = true;
    const read = schedules(async () => { if (!up) throw new Error("503"); return [ev("2027-01-17", "17:00", "Welcome")]; }, async () => { throw new Error("down"); });
    expect(await read()).toHaveLength(1);
    up = false;
    expect(await read()).toHaveLength(1);
    expect(await schedules(async () => { throw new Error("x"); }, async () => { throw new Error("x"); })()).toBeNull();
  });
});

describe("the board's buttons", () => {
  it("finds days and arrows, and leaves the rest to open the panel", () => {
    expect(hitAt(60, 240, 6)).toEqual({ day: 0 });
    expect(hitAt(700, 240, 6)).toEqual({ day: 5 });
    expect(hitAt(100, 1060, 6)).toEqual({ by: -1 });
    expect(hitAt(650, 1060, 6)).toEqual({ by: 1 });
    expect(hitAt(384, 700, 6)).toBeNull();
    expect(hitAt(60, 240, 0)).toBeNull();
  });
  it("never scrolls past either end", () => {
    expect([clampRow(-3, 9), clampRow(20, 9), clampRow(2, 3)]).toEqual([0, 9 - ROWS, 0]);
  });
});
