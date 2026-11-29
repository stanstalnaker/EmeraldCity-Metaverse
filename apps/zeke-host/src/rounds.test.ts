import { describe, expect, it } from "vitest";
import { loadWorld } from "@emerald-city/agents/atlas";
import type { Actor, Position } from "@emerald-city/core";
import { ROUNDS, ZekeRounds } from "./rounds";

function fakeAgent(people: Actor[] = []) {
  const moves: { room: string; pos: Position }[] = [];
  const said: { room: string; text: string }[] = [];
  return {
    moves,
    said,
    move: (room: string, pos: Position) => moves.push({ room, pos }),
    say: (room: string, text: string) => said.push({ room, text }),
    membersOf: () => people,
  };
}
const human: Actor = { kind: "human", hubId: 7, displayName: "Stan", avatarUrl: null, sigil: { type: "user", value: "7" } };

describe("Zeke's rounds", () => {
  it("walks Emerald City's stops in order and announces at Arrival when people are there", () => {
    const ec = loadWorld("emerald-city")!;
    let t = 0;
    const agent = fakeAgent([human]);
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t, speed: 50 });
    for (let i = 0; i < 40; i++) {
      t += 1000;
      r.tick(1);
    }
    // Reached Arrival (first stop), said the welcome, and is waiting there.
    expect(agent.said[0]?.text).toMatch(/Welcome to Emerald City/);
    expect(r.whereIs("world:emerald-city")).toBe("at Arrival");
    const last = agent.moves.at(-1)!.pos.local!;
    expect(Math.hypot(last.x - ROUNDS["emerald-city"]![0]!.x, last.z - ROUNDS["emerald-city"]![0]!.z)).toBeLessThan(1);
    // After the stay he heads for Emerald Plaza.
    t += 200_000;
    r.tick(1);
    expect(r.whereIs("world:emerald-city")).toBe("on my way to Emerald Plaza");
  });

  it("walks Davos between the Hub Culture pavilions along the streets", () => {
    const davos = loadWorld("davos")!;
    let t = 0;
    const agent = fakeAgent();
    const r = new ZekeRounds({ agent, worlds: [davos], now: () => t, speed: 20 });
    for (let i = 0; i < 600; i++) {
      t += 1000;
      r.tick(1);
    }
    const labels = new Set<string>();
    expect(agent.moves.length).toBeGreaterThan(10);
    expect(agent.moves.every((m) => m.room === "world:davos" && Number.isFinite(m.pos.local!.y))).toBe(true);
    labels.add(r.whereIs("world:davos")!);
    expect([...labels][0]).toMatch(/ICON|AGENT|Techlodge|Arrival/);
    // Nobody there: no announcements.
    expect(agent.said).toHaveLength(0);
  });

  it("walks over to someone who speaks to him and stops short of them", () => {
    const ec = loadWorld("emerald-city")!;
    let t = 0;
    const agent = fakeAgent([human]);
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t, speed: 10 });
    r.saw("world:emerald-city", 7, { local: { x: 100, y: 3.6, z: 392 } });
    r.attend("world:emerald-city", 7);
    for (let i = 0; i < 20; i++) {
      t += 1000;
      r.tick(1);
    }
    const p = agent.moves.at(-1)!.pos.local!;
    const d = Math.hypot(p.x - 100, p.z - 392);
    expect(d).toBeGreaterThan(1.5);
    expect(d).toBeLessThan(3.5);
    expect(r.whereIs("world:emerald-city")).toBe("with someone just now");
  });

  it("ignores people too far away or not seen", () => {
    const ec = loadWorld("emerald-city")!;
    const agent = fakeAgent();
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => 0 });
    r.attend("world:emerald-city", 99);
    r.saw("world:emerald-city", 8, { local: { x: -1700, y: 0, z: -1700 } });
    r.attend("world:emerald-city", 8);
    expect(agent.moves).toHaveLength(0);
  });
});
