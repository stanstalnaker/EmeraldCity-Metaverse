import { describe, expect, it } from "vitest";
import { BOARDS, boardSpots, DOOR, threadsHtml, timetableHtml, upNext } from "./boards";
import type { Session } from "./feed";

const at = (h: number) => new Date(Date.parse("2027-01-18T12:00:00Z") + h * 3600e3).toISOString();
const s = (slug: string, from: number, to: number) => ({ slug, title: `<b>${slug}</b>`, brief: "x", minutes: (to - from) * 60, starts: at(from), ends: at(to), thread: 1 }) as Session;

describe("the conference's boards", () => {
  it("stand apart, below the door and facing it", () => {
    const spots = boardSpots();
    expect(spots.map((x) => x.id)).toEqual(BOARDS);
    for (const { at: [x, y, z], turn } of spots) {
      const dx = DOOR[0] - x, dz = DOOR[2] - z, d = Math.hypot(dx, dz);
      expect(d).toBeGreaterThan(8);
      expect(d).toBeLessThan(30);
      expect(y).toBeLessThan(DOOR[1]);
      expect((Math.sin(turn) * dx + Math.cos(turn) * dz) / d).toBeCloseTo(1);
    }
    for (let i = 1; i < spots.length; i++) expect(Math.hypot(spots[i]!.at[0] - spots[i - 1]!.at[0], spots[i]!.at[2] - spots[i - 1]!.at[2])).toBeGreaterThan(5.4);
  });

  it("shows the session under way first, then the next ones, in Davos time", () => {
    const all = [s("past", -2, -1), s("now", -0.5, 1), s("next", 2, 3)], now = Date.parse(at(0));
    expect(upNext(all, now, 4).map((x) => x.slug)).toEqual(["now", "next"]);
    const html = timetableHtml(all, now);
    expect(html).toContain("<details open><summary><b>12:30 to 14:00</b>");
    expect(html.match(/<h3>/g)).toHaveLength(1);
  });

  it("never lets a stranger's agent write into the page", () => {
    const html = threadsHtml([{ id: 1, title: "<img src=x>", agent: "<script>", posts: 2, last_post: at(-1) }], Date.parse(at(0))) + timetableHtml([s("a", 0, 1)], 0);
    expect(html).not.toMatch(/<img|<script|<b>a</);
    expect(html).toContain('<b class="agent-name">&lt;script&gt;</b>');
    expect(threadsHtml([], 0)).toContain("No agent has posted");
    expect(threadsHtml(null, 0)).toContain("can't be reached");
  });
});
