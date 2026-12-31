import { describe, expect, it } from "vitest";
import { TECHLODGE_PLAN } from "@emerald-city/agents";
import { loadWorld } from "@emerald-city/agents/atlas";
import type { Actor, Position } from "@emerald-city/core";
import { NEAR_M, postOf, ROUNDS, ZekeRounds } from "./rounds";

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
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t, speed: 50, stroll: true });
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
    expect(r.whereIs("world:emerald-city")).toBe("walking to Emerald Plaza");
  });

  it("walks Davos between the Hub Culture pavilions along the streets", () => {
    const davos = loadWorld("davos")!;
    let t = 0;
    const agent = fakeAgent();
    const r = new ZekeRounds({ agent, worlds: [davos], now: () => t, speed: 20, stroll: true });
    for (let i = 0; i < 600; i++) {
      t += 1000;
      r.tick(1);
    }
    const labels = new Set<string>();
    expect(agent.moves.length).toBeGreaterThan(10);
    expect(agent.moves.every((m) => m.room === "world:davos" && Number.isFinite(m.pos.local!.y))).toBe(true);
    labels.add(r.whereIs("world:davos")!);
    expect([...labels][0]).toMatch(/ICON|Germany|Techlodge|Arrival/);
    // Nobody there: no announcements.
    expect(agent.said).toHaveLength(0);
  });

  it("walks over to someone who asks him to and stops short of them", () => {
    const ec = loadWorld("emerald-city")!;
    let t = 0;
    const agent = fakeAgent([human]);
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t, speed: 10 });
    r.saw("world:emerald-city", 7, { local: { x: 100, y: 3.6, z: 392 } });
    r.attend("world:emerald-city", 7, { maxDistance: Infinity, requested: true });
    for (let i = 0; i < 20; i++) {
      t += 1000;
      r.tick(1);
    }
    const p = agent.moves.at(-1)!.pos.local!;
    const d = Math.hypot(p.x - 100, p.z - 392);
    expect(d).toBeGreaterThan(3);
    expect(d).toBeLessThan(5);
    expect(r.whereIs("world:emerald-city")).toBe("with Stan");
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

  it("comes to someone in the Techlodge round the benches, and stops beside them on free floor", () => {
    const davos = loadWorld("davos")!, X = -502.25, Z = -133.25;
    let t = 0;
    const agent = fakeAgent([human]);
    const r = new ZekeRounds({ agent, worlds: [davos], now: () => t });
    const benches = TECHLODGE_PLAN.blocked;
    const to = (x: number, z: number) => {
      r.saw("world:davos", 7, { local: { x: X + x, y: 373, z: Z + z } });
      expect(r.attend("world:davos", 7, { maxDistance: Infinity, requested: true })).toBe(true);
      for (let i = 0; i < 200; i++) (t += 500), r.tick(0.5);
      return r.body("world:davos", 7)!.distance_to_asker_m as number;
    };
    to(-6, 0.2);
    agent.moves.length = 0;
    // From the door to the far side of the lounge, then into each of the four offices.
    for (const [x, z] of [[2.4, 0.2], [-4.97, -3.6], [-1.65, -3.6], [1.65, -3.6], [4.97, -3.6]] as const) expect(to(x, z)).toBeLessThanOrEqual(3);
    expect(agent.moves.length).toBeGreaterThan(10);
    for (const m of agent.moves) {
      const x = m.pos.local!.x - X, z = m.pos.local!.z - Z;
      expect(benches.some(([a, b, c, d]) => x > a - 0.3 && x < b + 0.3 && z > c - 0.3 && z < d + 0.3), `${x.toFixed(2)}, ${z.toFixed(2)}`).toBe(false);
    }
  });

  it("reaches anyone who calls within seconds, however far, and keeps up with someone flying off", () => {
    const ec = loadWorld("emerald-city")!;
    const sent: { x: number; z: number }[] = [];
    let t = 1_000_000;
    const agent = { move: (_r: string, p: Position) => void sent.push(p.local!), say: () => {}, membersOf: () => [] as Actor[] };
    const near = (d: number) => {
      const r = new ZekeRounds({ agent, worlds: [ec], now: () => t });
      r.saw(ec.room, 7, { local: { x: 55 + d, y: 0, z: 391 } });
      expect(r.attend(ec.room, 7, { maxDistance: Infinity, requested: true })).toBe(true);
      let s = 0;
      for (; s < 60 && r.body(ec.room, 7)!.distance_to_asker_m !== 3; s += 0.5) (t += 500), r.tick(0.5);
      return s;
    };
    for (const d of [20, 60, 140, 240, 700, 1500]) expect(near(d), `${d} m`).toBeLessThan(10);
    // Someone flying away faster than he does: after a few seconds he teleports to them.
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t });
    let x = 155;
    r.saw(ec.room, 7, { local: { x, y: 0, z: 391 } });
    r.attend(ec.room, 7, { maxDistance: Infinity, requested: true });
    let closest = Infinity;
    for (let k = 0; k < 40; k++) {
      t += 500; x += 30;
      r.saw(ec.room, 7, { local: { x, y: 0, z: 391 } });
      r.tick(0.5);
      closest = Math.min(closest, r.body(ec.room, 7)!.distance_to_asker_m as number);
    }
    expect(closest).toBeLessThan(40);
  });
});

describe("Zeke stays with people", () => {
  const room = "world:emerald-city", ritesh: Actor = { ...human, hubId: 8, displayName: "Ritesh" };
  function setup() {
    const clock = { t: 0 }, agent = fakeAgent([human, ritesh]);
    const r = new ZekeRounds({ agent, worlds: [loadWorld("emerald-city")!], now: () => clock.t, speed: 10 });
    const run = (s: number) => { for (let i = 0; i < s; i++) (clock.t += 1000), r.tick(1); };
    const at = (id: number, x: number) => r.saw(room, id, { local: { x, y: 3.6, z: 392 } });
    return { clock, r, run, at };
  }

  it("stays as long as they are about, and goes back to his rounds once they go quiet or leave", () => {
    const { r, run, at } = setup();
    at(7, 90);
    r.attend(room, 7, { spoken: true });
    for (let m = 0; m < 20; m++) run(60), r.heard(room, 7);
    expect(r.whereIs(room)).toBe("with Stan");
    run(6 * 60);
    expect(r.whereIs(room)).not.toBe("with Stan");
  });

  it("isn't pulled out of a conversation by somebody arriving, but goes to whoever asks for him", () => {
    const { r, run, at } = setup();
    at(7, 90);
    r.attend(room, 7, { spoken: true });
    run(20);
    at(8, 200);
    expect(r.attend(room, 8)).toBe(false);
    run(60);
    expect(r.whereIs(room)).toBe("with Stan");
    expect(r.attend(room, 8, { maxDistance: Infinity, spoken: true })).toBe(true);
    run(60);
    expect(r.whereIs(room)).toBe("with Ritesh");
  });
});

describe("Zeke at his post", () => {
  const W = "world:emerald-city";
  const setup = () => {
    const ec = loadWorld("emerald-city")!, agent = fakeAgent([human]);
    let t = 0;
    const r = new ZekeRounds({ agent, worlds: [ec], now: () => t });
    const post = postOf(ec);
    const away = () => { const p = agent.moves.at(-1)!.pos.local!; return Math.hypot(p.x - post.x, p.z - post.z); };
    return { r, agent, away, post, run: (s: number) => { for (let i = 0; i < s; i++) { t += 1000; r.tick(1); } } };
  };

  it("stays at Arrival, facing whoever arrives, in every world", () => {
    const { r, agent, away, run, post } = setup();
    run(1800);
    expect(away()).toBeLessThan(0.1);
    expect(r.whereIs(W)).toBe("at Arrival");
    expect(agent.moves.at(-1)!.pos.heading).toBeCloseTo(post.heading, 2);
    expect(agent.said).toHaveLength(0); // the greeting is host.ts's, once a person
    expect(r.body(W)!.places).toEqual(expect.arrayContaining(["City Hall", "the Nightclub"]));
    for (const slug of ["emerald-city", "davos", "bermuda"]) {
      const w = loadWorld(slug)!, p = postOf(w);
      expect(Math.hypot(p.x - w.arrival.x, p.z - w.arrival.z)).toBeLessThan(5);
      // On the same ground: Davos rises evenly to the ICON, so he is a little up the bank there.
      expect(Math.abs(w.ground(p.x, p.z) - w.ground(w.arrival.x, w.arrival.z))).toBeLessThan(1.75);
    }
  });

  it("greets somebody without trailing after them, but goes along once they talk", () => {
    const { r, away, run } = setup();
    r.saw(W, 7, { local: { x: 52, y: 0, z: 388 } });
    r.attend(W, 7, { maxDistance: NEAR_M });
    run(5);
    expect(r.whereIs(W)).toBe("with Stan");
    r.saw(W, 7, { local: { x: 120, y: 0, z: 450 } });
    run(20);
    expect(r.whereIs(W)).toBe("at Arrival");
    expect(away()).toBeLessThan(1);
    r.saw(W, 7, { local: { x: 60, y: 0, z: 395 } });
    r.attend(W, 7, { maxDistance: NEAR_M, spoken: true });
    run(5);
    r.saw(W, 7, { local: { x: 120, y: 0, z: 450 } });
    run(60);
    expect(r.whereIs(W)).toBe("with Stan");
    expect(away()).toBeGreaterThan(50);
  });

  it("stays put for a question from across the city, comes when asked to, and hurries back after", () => {
    const { r, away, run } = setup();
    r.saw(W, 7, { local: { x: -1700, y: 0, z: 220 } });
    expect(r.attend(W, 7, { maxDistance: NEAR_M, spoken: true })).toBe(false);
    run(30);
    expect(r.whereIs(W)).toBe("at Arrival");
    r.goToPerson(7, W);
    run(60);
    expect(r.whereIs(W)).toBe("with Stan");
    expect(away()).toBeGreaterThan(1700);
    r.left(W, 7);
    run(300);
    expect(r.whereIs(W)).toBe("at Arrival");
    expect(away()).toBeLessThan(1);
  });
});
