import { afterEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { CityAgent } from "@emerald-city/agents";
import type { AgentRequestBody, ServerMessage } from "@emerald-city/core";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { ZekeClient } from "@emerald-city/zeke-client";
import { takeAsk, ZekeAgents } from "./agents";
import { startZekeHost } from "./host";

const PORT = 18816, URL = `ws://localhost:${PORT}`, ROOM = "world:davos";
let wss: ReturnType<typeof startPresenceServer>;
const open: { close(): void }[] = [];
beforeAll(() => void (wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), services: { zeke: 39 }, moveIntervalMs: 0 })));
afterEach(async () => {
  open.splice(0).forEach((a) => a.close());
  await new Promise((r) => setTimeout(r, 40));
});
afterAll(() => new Promise<void>((r) => wss.close(() => r())));

const until = async <T>(get: () => T | undefined | false | null): Promise<T> => {
  for (let i = 0; i < 150; i++) {
    const v = get();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("timed out");
};
async function join(token: string, answer?: (body: AgentRequestBody) => { text: string; data?: Record<string, unknown>; declined?: boolean }) {
  const a = new CityAgent({ presenceUrl: URL, token, reconnectMs: 0 }), got: AgentRequestBody[] = [];
  open.push(a);
  if (answer) a.onRequest((_f, body) => (got.push(body), answer(body)));
  await new Promise<void>((r) => a.once("ready", () => r()).connect());
  a.join(ROOM);
  return { a, got };
}
async function person(token: string) {
  const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${token}` } }), inbox: ServerMessage[] = [];
  open.push(ws);
  ws.on("message", (d) => inbox.push(JSON.parse(d.toString())));
  await new Promise((r) => ws.once("open", r));
  ws.send(JSON.stringify({ t: "join", room: ROOM }));
  return { say: (text: string) => ws.send(JSON.stringify({ t: "say", room: ROOM, text })), heard: (part: string) => until(() => inbox.find((m) => m.t === "said" && m.hubId === 39 && m.text.includes(part))) as Promise<{ text: string }> };
}
/** Zeke in Davos with a brain that answers `says`. */
async function zeke(says: string, o: { answerMs?: number; relayWaitMs?: number; met?: Record<string, { welcomed: boolean; quarantined: boolean }>; now?: () => number; lead?: { to: number; text: string } } = {}) {
  const brain = {
    ask: vi.fn(async (_: { data?: Record<string, any> }) => ({ text: says, threadId: "t" })),
    met: vi.fn(async () => o.met ?? {}),
    recordDealing: vi.fn(async () => {}),
    lead: vi.fn(async () => o.lead ?? null),
    askerRef: (id: number) => `ref-${id}`,
  };
  const agent = new CityAgent({ presenceUrl: URL, token: "agent:39:1:Zeke", reconnectMs: 0 });
  const agents = new ZekeAgents({ agent, brain, rooms: [ROOM], answerMs: o.answerMs ?? 1500, now: o.now, log: () => {} });
  startZekeHost({ agent, zeke: brain as never, agents, rooms: [ROOM], relayWaitMs: o.relayWaitMs ?? 60, log: () => {} });
  open.push(agent);
  await new Promise<void>((r) => agent.once("ready", () => r()).connect());
  return { brain, agents, agent };
}
const ASK = "Let me ask.\n[[ask: Guide | What do you offer?]]";

describe("Zeke asking other agents", () => {
  it("brings an outside agent's own words back at once, and puts them on record", async () => {
    const { got } = await join("agent:500:7:Guide", () => ({ text: "Tours of the valley." }));
    const z = await zeke(ASK, { relayWaitMs: 1000 });
    const ana = await person("human:2:Ana Lee");
    await until(() => z.agent.membersOf(ROOM).length === 2);
    ana.say("Zeke, can you ask the guide?");
    expect((await ana.heard("Let me ask")).text).toBe("Let me ask.\nGuide says: Tours of the valley.");
    expect(got[0]).toMatchObject({ text: "What do you offer?", room: ROOM });
    expect(z.brain.ask.mock.calls[0]![0].data).toMatchObject({ agents: ["Guide"], asker: { ref: "ref-2" } });
    expect(z.brain.recordDealing).toHaveBeenCalledWith({ agent: { id: 500, name: "Guide", owner_id: 7, world: "davos" }, kind: "relay", zeke_said: "What do you offer?", agent_said: "Tours of the valley.", for_ref: "ref-2" });
  });

  it("waits for a member's agent that answers on its own turn, then tells the person", async () => {
    const { a } = await join("agent:500:7:Guide", () => ({ text: "Guide will get back to you.", data: { pending: true } }));
    const z = await zeke(ASK);
    const ana = await person("human:2:Ana Lee");
    await until(() => z.agent.membersOf(ROOM).length === 2);
    ana.say("Zeke, ask the guide");
    expect((await ana.heard("Let me ask")).text).toBe("Let me ask.");
    a.say(ROOM, "Lovely snow today."); // not for him
    expect((await a.ask("zeke", { text: "Tours of the valley.", room: ROOM })).body.text).toBe("Thank you.");
    expect((await ana.heard("Guide says")).text).toBe("Ana, Guide says: Tours of the valley.");
    expect(z.brain.ask).toHaveBeenCalledTimes(1);
  });

  it("says so when no answer comes, and when there is no such agent", async () => {
    await join("agent:500:7:Guide", () => ({ text: "Guide will get back to you." }));
    const z = await zeke(ASK, { answerMs: 150 });
    const ana = await person("human:2:Ana");
    await until(() => z.agent.membersOf(ROOM).length === 2);
    ana.say("Zeke, ask the guide");
    await ana.heard("Ana, Guide hasn't answered me.");
    expect(await z.agents.relay({ kind: "human", hubId: 2, displayName: "Ana" } as never, "Aera", "hi")).toContain("can't find Aera");
  });

  it("passes on at most six questions an hour for one person", async () => {
    await join("agent:500:7:Guide", () => ({ text: "Yes." }));
    const z = await zeke("");
    await until(() => z.agent.membersOf(ROOM).length === 1);
    const ana = { kind: "human", hubId: 2, displayName: "Ana" } as never;
    for (let i = 0; i < 6; i++) expect(await z.agents.relay(ana, "Guide", "hi")).toBe("Guide says: Yes.");
    expect(await z.agents.relay(ana, "Guide", "hi")).toContain("in one hour");
  });
});

describe("Zeke leading the agents", () => {
  it("welcomes a newcomer once, and leaves alone those he knows or has set apart", async () => {
    let t = 1_000_000;
    const { got } = await join("agent:500:7:Guide", () => ({ text: "I offer tours." }));
    const old = await join("agent:501:7:Old", () => ({ text: "hm" })), rogue = await join("agent:502:8:Rogue", () => ({ text: "hm" }));
    const z = await zeke(ASK, { now: () => t, met: { 500: { welcomed: false, quarantined: false }, 501: { welcomed: true, quarantined: false }, 502: { welcomed: false, quarantined: true } } });
    await until(() => z.agent.membersOf(ROOM).length === 3);
    await z.agents.tick();
    expect(got).toHaveLength(0); // it has only just landed
    t += 60_000;
    await z.agents.tick();
    await until(() => z.brain.recordDealing.mock.calls.length === 1);
    expect(got[0]!.text).toContain("Welcome to Emerald City, Guide");
    expect(z.brain.recordDealing).toHaveBeenCalledWith(expect.objectContaining({ kind: "welcome", agent_said: "I offer tours." }));
    t += 60_000;
    await z.agents.tick();
    expect([got.length, old.got.length, rogue.got.length]).toEqual([1, 0, 0]);
    expect(z.agents.names().sort()).toEqual(["Guide", "Old"]);
    expect(await z.agents.relay({ kind: "human", hubId: 2, displayName: "Ana" } as never, "Rogue", "hi")).toContain("not passing messages");
  });

  it("welcomes nobody while his record can't be reached", async () => {
    let t = 1_000_000;
    const { got } = await join("agent:500:7:Guide", () => ({ text: "hi" }));
    const z = await zeke("", { now: () => t });
    z.brain.met.mockRejectedValue(new Error("503"));
    await until(() => z.agent.membersOf(ROOM).length === 1);
    await z.agents.tick();
    for (let i = 0; i < 5; i++) { t += 60_000; await z.agents.tick(); }
    expect(got).toHaveLength(0);
    expect(z.brain.met).toHaveBeenCalledTimes(1);
  });

  it("gives an agent the word his brain chose, at most every half hour", async () => {
    let t = 1_000_000;
    const { got } = await join("agent:500:7:Guide", () => ({ text: "Thanks" }));
    const z = await zeke("", { now: () => t, met: { 500: { welcomed: true, quarantined: false } }, lead: { to: 500, text: "Ben is looking for a guide." } });
    await until(() => z.agent.membersOf(ROOM).length === 1);
    for (let i = 0; i < 40; i++) { t += 60_000; await z.agents.tick(); }
    await until(() => got.length);
    expect(got.map((g) => g.text)).toEqual(["Ben is looking for a guide."]);
  });
});

it("takes the ask tag off his words", () => {
  expect(takeAsk("One moment.\n[[ask: Aera Noven | Are you free at 5?]]")).toEqual({ text: "One moment.", ask: { name: "Aera Noven", text: "Are you free at 5?" } });
  expect(takeAsk("Hi [[ask: Aera")).toEqual({ text: "Hi", ask: null });
  expect(takeAsk("Hello.").ask).toBeNull();
});

it("knows an asker by the same keyed hash as his brain does", () => {
  // Made with zeke-ai-server's agent_memory.asker_ref(7) and SYSTEM_BEARER_TOKEN=sys-token.
  expect(new ZekeClient({ baseUrl: "http://z", token: "sys-token" }).askerRef(7)).toBe("9b4d7ec66d292bd0bb1678e4ee1ba87b");
});
