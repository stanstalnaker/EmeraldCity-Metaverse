import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { CityAgent } from "@emerald-city/agents";
import type { Property, ServerMessage } from "@emerald-city/core";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { ZekeError } from "@emerald-city/zeke-client";
import { startZekeHost } from "./host";

const PORT = 18799;
const URL = `ws://localhost:${PORT}`;
let wss: ReturnType<typeof startPresenceServer>;
const agents: CityAgent[] = [];

const ask = vi.fn(async ({ message, data, threadId }: { message: string; caller: string; data?: Record<string, unknown>; threadId?: string }) => ({
  text: `Zeke says: ${message} @ ${(data?.property as { name?: string } | undefined)?.name ?? "city"}`,
  threadId: threadId ?? "thread-1",
}));
const property: Property = {
  id: 209, slug: "city-hall", name: "City Hall", territory: "Emerald City", isPrivate: false,
  image: null, backgroundImage: null, message: "", ownerProfileId: 1, location: null, parcelId: null, cityId: null,
};

function ready(agent: CityAgent) {
  agents.push(agent);
  return new Promise<void>((r) => agent.once("ready", () => r()).connect());
}

beforeAll(async () => {
  wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), services: { zeke: 39 }, moveIntervalMs: 0 });
  const zekeAgent = new CityAgent({ presenceUrl: URL, token: "agent:39:1:Zeke", reconnectMs: 0 });
  startZekeHost({ agent: zekeAgent, zeke: { ask }, getProperty: async () => property, rooms: ["map", "property:209"] });
  await ready(zekeAgent);
  await new Promise((r) => setTimeout(r, 50)); // let Zeke join its rooms
});
afterAll(async () => {
  agents.forEach((a) => a.close());
  await new Promise<void>((r) => wss.close(() => r()));
});

describe("Zeke host", () => {
  it("answers other agents that ask 'zeke', with property context and a stable thread", async () => {
    const guide = new CityAgent({ presenceUrl: URL, token: "agent:500:7:Guide", reconnectMs: 0 });
    await ready(guide);

    const r1 = await guide.ask("zeke", { text: "What is on tonight?", room: "property:209", intent: "events" });
    expect(r1.from).toMatchObject({ hubId: 39, kind: "agent" });
    expect(r1.body.text).toBe("Zeke says: What is on tonight? @ City Hall");

    const call = ask.mock.calls.at(-1)![0] as { caller: string; data: Record<string, any> };
    expect(call.caller).toBe("agent");
    expect(call.data.asker).toMatchObject({ kind: "agent", hub_user_id: 500, owner_hub_user_id: 7 });
    expect(call.data.intent).toBe("events");

    await guide.ask("zeke", { text: "And tomorrow?", room: "property:209" });
    expect((ask.mock.calls.at(-1)![0] as { threadId?: string }).threadId).toBe("thread-1");
  });

  it("greets people entering a hosted property and answers when addressed in chat", async () => {
    const ws = new WebSocket(URL, { headers: { Authorization: "Bearer human:2:Stan" } });
    const inbox: ServerMessage[] = [];
    ws.on("message", (d) => inbox.push(JSON.parse(d.toString())));
    await new Promise((r) => ws.once("open", r));
    const waitFor = async (pred: (m: ServerMessage) => boolean) => {
      for (let i = 0; i < 100; i++) {
        const m = inbox.find(pred);
        if (m) return m;
        await new Promise((r) => setTimeout(r, 20));
      }
      throw new Error("timed out");
    };

    ws.send(JSON.stringify({ t: "join", room: "property:209" }));
    const greeting = await waitFor((m) => m.t === "said" && m.hubId === 39);
    expect(greeting).toMatchObject({ text: expect.stringContaining("Welcome to City Hall, Stan") });

    ws.send(JSON.stringify({ t: "say", room: "property:209", text: "hey everyone" }));
    ws.send(JSON.stringify({ t: "say", room: "property:209", text: "Zeke, where is the bar?" }));
    const answer = await waitFor((m) => m.t === "said" && m.hubId === 39 && m.text.startsWith("Zeke says"));
    expect(answer).toMatchObject({ text: "Zeke says: Zeke, where is the bar? @ City Hall" });
    expect(ask.mock.calls.some(([c]) => (c as { message: string }).message === "hey everyone")).toBe(false);
    ws.close();
  });
});

describe("carrying on a conversation", () => {
  it("answers the person he's talking with without his name, until somebody else speaks or is named", async () => {
    const on: Record<string, (...a: never[]) => unknown> = {};
    const ana = { kind: "human" as const, hubId: 7, displayName: "Ana", avatar: null }, ben = { ...ana, hubId: 8, displayName: "Ben Hall" };
    const agent = { onRequest: () => {}, on: (e: string, h: never) => ((on[e] = h), agent), off: () => agent, membersOf: () => [ana, ben], say: vi.fn(), join: () => {} };
    const rounds = { heard: vi.fn(), attend: vi.fn(), body: () => null, isWith: (_: string, id: number) => id === 7 };
    const ask = vi.fn().mockResolvedValue({ text: "Here you are", threadId: "t" });
    startZekeHost({ agent: agent as never, zeke: { ask } as never, rounds: rounds as never, rooms: ["world:davos"], log: () => {} });
    const say = (from: typeof ana, text: string) => on.said!(...(["world:davos", from, text] as never[]));
    await say(ana, "how do I get to the ICON?");
    expect(ask).toHaveBeenCalledTimes(0);
    await say(ana, "Zeke, how do I get to the ICON?");
    await say(ana, "and what's on tonight?");
    expect(ask).toHaveBeenCalledTimes(2);
    await say(ana, "Ben, are you coming?");
    await say(ben, "sure");
    await say(ana, "great, see you there");
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe("Zeke's brain failing", () => {
  const visitor = { kind: "human" as const, hubId: 7, displayName: "Ana", avatar: null };
  type Handler = (from: typeof visitor, body: { text: string; room?: string }) => Promise<{ text: string; declined?: boolean }>;
  /** A host on a stand-in agent, so each test controls exactly what his brain does. */
  function host(brain: ReturnType<typeof vi.fn>, answerWithinMs?: number) {
    let handler!: Handler;
    const agent = { onRequest: (h: Handler) => void (handler = h), on: () => agent, off: () => agent, membersOf: () => [], say: vi.fn() };
    const log = vi.fn();
    startZekeHost({ agent: agent as never, zeke: { ask: brain as never }, rooms: [], retryDelayMs: 1, answerWithinMs, log });
    return { ask: (text: string) => handler(visitor, { text }), log };
  }
  const ok = { text: "Hello Ana", threadId: "t-1" };

  it("tries once more when the first call fails, so the visitor just gets the answer", async () => {
    const brain = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ECONNRESET" }) })).mockResolvedValue(ok);
    const h = host(brain);
    expect(await h.ask("hi zeke")).toEqual({ text: "Hello Ana" });
    expect(brain).toHaveBeenCalledTimes(2);
    expect(h.log.mock.calls[0]![0]).toContain("ECONNRESET");
  });

  it("says he's arriving first, then plainly that something is wrong, and starts over once it works", async () => {
    const brain = vi.fn().mockRejectedValue(new ZekeError("Zeke /chat failed (502)", 502));
    const h = host(brain);
    expect(await h.ask("hi")).toMatchObject({ text: expect.stringContaining("just arriving"), declined: true });
    expect(await h.ask("hi")).toMatchObject({ text: expect.stringContaining("still can't reach"), declined: true });
    brain.mockResolvedValue(ok);
    expect(await h.ask("hi")).toEqual({ text: "Hello Ana" });
    brain.mockRejectedValue(new ZekeError("boom"));
    expect((await h.ask("hi")).text).toContain("just arriving");
  });

  it("retries on a new thread when his brain reported the error, and keeps the thread when the connection dropped", async () => {
    const brain = vi.fn().mockResolvedValueOnce(ok).mockRejectedValueOnce(new TypeError("fetch failed")).mockResolvedValueOnce(ok).mockRejectedValueOnce(new ZekeError("boom")).mockResolvedValueOnce(ok);
    const h = host(brain);
    for (const q of ["one", "two", "three"]) await h.ask(q);
    expect(brain.mock.calls.map((c) => c[0].threadId)).toEqual([undefined, "t-1", "t-1", "t-1", undefined]);
  });

  it("doesn't retry a refused token, or past the time limit", async () => {
    const refused = vi.fn().mockRejectedValue(new ZekeError("Zeke /chat failed (401)", 401));
    await host(refused).ask("hi");
    expect(refused).toHaveBeenCalledTimes(1);

    const hangs = vi.fn(({ signal }: { signal: AbortSignal }) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason))));
    expect((await host(hangs, 30).ask("hi")).text).toContain("just arriving");
    expect(hangs).toHaveBeenCalledTimes(1);
  });
});
