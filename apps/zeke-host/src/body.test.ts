import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { handleBodyRequest } from "@emerald-city/agents";
import { loadWorld } from "@emerald-city/agents/atlas";
import type { Actor, Position } from "@emerald-city/core";
import { matchPlace, ZekeRounds } from "./rounds";
import { zekeBody } from "./body";

const human: Actor = { kind: "human", hubId: 7, displayName: "Stan", avatarUrl: null, sigil: { type: "user", value: "7" } };
const zekeActor = (scopes: string[]): Actor =>
  ({ kind: "agent", hubId: 39, ownerHubId: 1, displayName: "Zeke", avatarUrl: null, sigil: { type: "user", value: "39" }, variant: "ai__ai", scopes }) as Actor;

function setup(opts: { speed?: number; attendS?: number } = {}) {
  const ec = loadWorld("emerald-city")!;
  const said: string[] = [];
  const moves: Position[] = [];
  const agent = { move: (_r: string, p: Position) => moves.push(p), say: (_r: string, t: string) => said.push(t), membersOf: () => [human] };
  let t = 0;
  const rounds = new ZekeRounds({ agent, worlds: [ec], now: () => t, speed: opts.speed ?? 100, attendS: opts.attendS, selfHubId: () => 39 });
  const run = (n: number) => { for (let i = 0; i < n; i++) { t += 1000; rounds.tick(1); } };
  const body = zekeBody({ rounds, say: (_r, text) => said.push(text), online: () => true });
  return { rounds, body, said, moves, run };
}

describe("matchPlace", () => {
  const places = [{ label: "Arrival" }, { label: "Emerald Plaza" }, { label: "the Nightclub" }];
  it("reads welcome / arrival words as Arrival and matches labels loosely", () => {
    expect(matchPlace(places, "the Welcome Center")?.label).toBe("Arrival");
    expect(matchPlace(places, "nightclub")?.label).toBe("the Nightclub");
    expect(matchPlace(places, "Plaza")?.label).toBe("Emerald Plaza");
    expect(matchPlace(places, "Mars")).toBeNull();
  });
});

describe("Zeke's body", () => {
  it("reports where he is, who is here and where he can go", () => {
    const { body, run } = setup();
    run(30);
    const s = body.state();
    expect(s).toMatchObject({ online: true, world: "emerald-city", where: "at Arrival", walking: false, people_here: ["Stan"] });
    expect(s.places).toContain("City Hall");
  });

  it("walks to the Welcome Center when his brain asks, and stays", () => {
    const { body, run, rounds } = setup();
    run(30);
    expect(body.goToPlace("City Hall").ok).toBe(true);
    run(40);
    expect(rounds.whereIs("world:emerald-city")).toBe("at City Hall");
    const r = body.goToPlace("the welcome center");
    expect(r).toMatchObject({ ok: true, message: expect.stringMatching(/to Arrival\.$/) });
    run(40);
    expect(body.state().where).toBe("at Arrival");
    expect(body.goToPlace("Mars")).toMatchObject({ ok: false, code: "no_such_place" });
  });

  it("walks over to a person anywhere in the world, and says when they aren't in it", () => {
    const { body, run, rounds } = setup();
    rounds.saw("world:emerald-city", 7, { local: { x: -600, y: 0, z: 200 } });
    expect(body.goToPerson(7)).toMatchObject({ ok: true });
    run(60);
    expect(body.state().with).toBe("Stan");
    expect(body.goToPerson(999)).toMatchObject({ ok: false, code: "not_here" });
  });
});

describe("the body API", () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function start(actor: Actor | null) {
    const { body } = setup();
    server = createServer((req, res) => {
      void handleBodyRequest(req, res, {
        identify: async (tok) => { if (tok !== "good" || !actor) throw new Error("bad"); return actor; },
        body: (id) => (id === 39 ? body : undefined),
      }).then((h) => { if (!h) res.writeHead(404).end(); });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", () => r()));
    const port = (server.address() as { port: number }).port;
    return (path: string, init: RequestInit = {}, tok = "good") =>
      fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers: { Authorization: `Bearer ${tok}`, "Content-Type": "application/json" } });
  }

  it("needs the agent's own token, and city:move to move or speak", async () => {
    const call = await start(zekeActor(["presence:write"]));
    expect((await call("/body", {}, "nope")).status).toBe(401);
    const g = await call("/body");
    expect(g.status).toBe(200);
    expect(((await g.json()) as { state: { world: string } }).state.world).toBe("emerald-city");
    expect((await call("/body/go", { method: "POST", body: JSON.stringify({ place: "Arrival" }) })).status).toBe(403);
  });

  it("walks and speaks with city:move", async () => {
    const call = await start(zekeActor(["presence:write", "city:move"]));
    const r = await call("/body/go", { method: "POST", body: JSON.stringify({ place: "Nightclub" }) });
    expect(await r.json()).toMatchObject({ ok: true, message: expect.stringMatching(/to the Nightclub\.$/) });
    expect((await call("/body/say", { method: "POST", body: JSON.stringify({ text: "On my way." }) })).status).toBe(200);
    expect((await call("/body/go", { method: "POST", body: "{}" })).status).toBe(422);
  });

  it("refuses people and other agents' tokens", async () => {
    expect((await (await start(human))("/body")).status).toBe(403);
    (server as Server | undefined)?.close();
    const other = { ...zekeActor(["city:move"]), hubId: 77 } as Actor;
    expect((await (await start(other))("/body")).status).toBe(404);
  });
});

describe("meeting arrivals", () => {
  it("walks over to someone who just arrived in a world, once he sees where they are", async () => {
    const { EventEmitter } = await import("node:events");
    const { startZekeHost } = await import("./host");
    const { rounds, run } = setup();
    const said: string[] = [];
    const agent = Object.assign(new EventEmitter(), {
      identity: { hubId: 39 },
      onRequest: () => {},
      join: () => {},
      membersOf: () => [human],
      say: (_r: string, t: string) => said.push(t),
    });
    startZekeHost({ agent: agent as never, zeke: { ask: async () => ({ text: "" }) } as never, rooms: ["world:emerald-city"], rounds });
    run(30);
    agent.emit("joined", "world:emerald-city", human);
    expect(said[0]).toMatch(/Welcome to the city, Stan/);
    agent.emit("moved", "world:emerald-city", 7, { local: { x: 120, y: 0, z: 391 } });
    run(5);
    expect(rounds.whereIs("world:emerald-city")).toBe("with Stan");
  });
});

describe("his brain moving his body", () => {
  it("takes the walk tag off the answer", async () => {
    const { takeWalk } = await import("./host");
    expect(takeWalk("I'm on my way to Arrival.\n[[walk: Arrival]]")).toEqual({ text: "I'm on my way to Arrival.", walk: "Arrival", mode: "walk" });
    expect(takeWalk("Coming over. [[ walk : you ]]")).toEqual({ text: "Coming over.", walk: "you", mode: "walk" });
    expect(takeWalk("Flying over! [[fly: you]]")).toMatchObject({ walk: "you", mode: "fly" });
    expect(takeWalk("Be right there. [[teleport: the Beach]]")).toMatchObject({ walk: "the Beach", mode: "teleport" });
    expect(takeWalk("[[go: City Hall]]")).toMatchObject({ walk: "City Hall", mode: "auto" });
    expect(takeWalk("Just talk.")).toEqual({ text: "Just talk.", walk: null, mode: "auto" });
  });

  it("walks where his answer says, when asked in the world", async () => {
    const { EventEmitter } = await import("node:events");
    const { startZekeHost } = await import("./host");
    const { rounds, run } = setup();
    let handler: ((from: Actor, body: { text: string; room?: string }) => Promise<{ text: string }>) | undefined;
    const agent = Object.assign(new EventEmitter(), {
      identity: { hubId: 39 },
      onRequest: (h: typeof handler) => (handler = h),
      join: () => {},
      membersOf: () => [human],
      say: () => {},
    });
    const ask = async () => ({ text: "Sure, I'll meet you at City Hall.\n[[walk: City Hall]]", threadId: "t" });
    startZekeHost({ agent: agent as never, zeke: { ask } as never, rooms: ["world:emerald-city"], rounds });
    run(30);
    const reply = await handler!(human, { text: "meet me at city hall", room: "world:emerald-city" });
    expect(reply.text).toBe("Sure, I'll meet you at City Hall.");
    run(60);
    expect(rounds.whereIs("world:emerald-city")).toBe("at City Hall");
  });
});

describe("going to someone by name", () => {
  it("finds them by first name, and says when nobody has that name", () => {
    const { body, rounds } = setup();
    rounds.saw("world:emerald-city", 7, { local: { x: 100, y: 0, z: 391 } });
    expect(body.goToPerson("stan")).toMatchObject({ ok: true });
    expect(body.goToPerson("Ana")).toMatchObject({ ok: false, code: "not_here" });
  });
});

describe("coming to meet someone (the Beach bug)", () => {
  const W = "world:emerald-city";
  it("stays with them once he arrives, even after a long trip, instead of going back to his rounds", () => {
    // The trip takes ~30 s; he stays 5 s. The old code started those 5 s when he set off, so he
    // reached them and left for his rounds at once.
    const { rounds, run } = setup({ speed: 50, attendS: 5 });
    run(30);
    rounds.saw(W, 7, { local: { x: -400, y: 0, z: 391 } });
    rounds.goToPerson(7, W, "fly");
    run(8);
    expect(rounds.whereIs(W)).toBe("on my way to Stan");
    let arrivedAt = -1;
    for (let i = 0; i < 40 && arrivedAt < 0; i++) { run(1); if (rounds.whereIs(W) === "with Stan") arrivedAt = i; }
    expect(arrivedAt).toBeGreaterThan(0);
    run(3);
    expect(rounds.whereIs(W)).toBe("with Stan");
  });

  it("re-aims at them when they move on while he's coming, and follows them after", () => {
    const { rounds, run, moves } = setup();
    run(30);
    rounds.saw(W, 7, { local: { x: 200, y: 0, z: 391 } });
    rounds.goToPerson(7, W, "walk");
    run(1);
    rounds.saw(W, 7, { local: { x: -600, y: 0, z: 600 } }); // they teleported to the beach
    run(60);
    const at = moves.at(-1)!.local!;
    expect(Math.hypot(at.x + 600, at.z - 600)).toBeLessThan(6);
    expect(rounds.whereIs(W)).toBe("with Stan");
    rounds.saw(W, 7, { local: { x: -500, y: 0, z: 600 } }); // they walk off
    run(10);
    const after = moves.at(-1)!.local!;
    expect(Math.hypot(after.x + 500, after.z - 600)).toBeLessThan(6);
  });

  it("flies across town (off the ground) and teleports when asked", () => {
    const { body, run, moves, rounds } = setup();
    run(30);
    rounds.saw(W, 7, { local: { x: -400, y: 0, z: 391 } });
    const r = body.goToPerson(7, undefined, "auto");
    expect(r).toMatchObject({ ok: true, state: { moving: "fly" } });
    run(5);
    expect(moves.at(-1)!.local!.y).toBeGreaterThan(5);
    expect(body.goToPlace("Arrival", undefined, "teleport")).toMatchObject({ ok: true });
    run(1);
    expect(body.state()).toMatchObject({ where: "at Arrival", walking: false });
  });

  it("tells his brain how he can move and which other worlds he is in", () => {
    const { body } = setup();
    const s = body.state();
    expect(s.how_to_move?.join(" ")).toMatch(/fly/);
    expect(s.other_worlds).toEqual([]);
  });

  it("reaches someone at the Beach (1.8 km away) at once, even when his brain says walk", () => {
    const { rounds, run, body, moves } = setup({ speed: 1.6 });
    run(30);
    rounds.saw(W, 7, { local: { x: -1751, y: 0, z: 220 } });
    expect(rounds.body(W, 7)!.distance_to_asker_m).toBeGreaterThan(1700);
    expect(body.goToPerson(7, undefined, "walk")).toMatchObject({ ok: true });
    run(2);
    const at = moves.at(-1)!.local!;
    expect(Math.hypot(at.x + 1751, at.z - 220)).toBeLessThan(6);
    expect(rounds.body(W, 7)!.distance_to_asker_m).toBeLessThan(6);
    expect(body.goToPlace("Beach")).toMatchObject({ ok: true });
  });

  it("isn't pulled off a trip he was asked to make by other people talking or arriving", () => {
    const { rounds, run } = setup({ speed: 1.6 });
    run(30);
    rounds.saw(W, 7, { local: { x: -400, y: 0, z: 391 } });
    rounds.saw(W, 8, { local: { x: 60, y: 0, z: 391 } });
    rounds.goToPerson(7, W);
    run(3);
    expect(rounds.attend(W, 8)).toBe(false);
    run(60);
    expect(rounds.whereIs(W)).toBe("with Stan");
    expect(rounds.attend(W, 999)).toBe(false);
  });
});
