process.env.AGENT_HOST_LOG = "quiet";
import { afterAll, beforeAll, expect, it } from "vitest";
import WebSocket from "ws";
import { SandboxLedger } from "@emerald-city/agents";
import type { ServerMessage } from "@emerald-city/core";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { loadAtlas } from "./atlas";
import type { Action, Perception } from "./brain";
import { Greeters } from "./greeters";
import { idleWaitMs } from "./pace";
import { AgentRuntime } from "./runtime";

const PORT = 18812, URL = `ws://localhost:${PORT}`, ROOM = "world:emerald-city";
let wss: ReturnType<typeof startPresenceServer>;
beforeAll(() => { wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), moveIntervalMs: 0 }); });
afterAll(() => new Promise<void>((r) => { wss.clients.forEach((c) => c.terminate()); wss.close(() => r()); }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 240; i++) { if (ok()) return; await sleep(25); }
  throw new Error(`timed out: ${what}`);
};
const atlas = loadAtlas();

async function visitor(token: string) {
  const ws = new WebSocket(URL, { headers: { Authorization: `Bearer ${token}` } });
  const inbox: ServerMessage[] = [];
  ws.on("message", (d) => inbox.push(JSON.parse(d.toString())));
  await until("welcome", () => inbox.some((m) => m.t === "welcome"));
  ws.send(JSON.stringify({ t: "join", room: ROOM }));
  await until("roster", () => inbox.some((m) => m.t === "roster"));
  return { inbox, close: () => ws.close(), at: (x: number, z: number) => ws.send(JSON.stringify({ t: "move", room: ROOM, pos: { local: { x, y: 0, z }, heading: 0 } })) };
}

function agent(hubId: number, name: string, greeters: Greeters, reply: (p: Perception) => Action[], over: { tokensPerDay?: number } = {}) {
  const seen: Perception[] = [], reports: string[] = [];
  const rt = new AgentRuntime(
    { hubId, token: `agent:${hubId}:7:${name}`, ownerHubId: 7, name, persona: "", instructions: "", island: "emerald-city", place: "Beach", tokensPerDay: over.tokensPerDay ?? 50_000, venPer1kTokens: 0.05, maxAutoPayVen: 1, decideEverySec: 10 },
    { atlas, brain: { decide: async (p) => { seen.push(p); return { actions: reply(p), tokens: 4000 }; } }, ledger: new SandboxLedger({ [hubId]: 100 }), presenceUrl: URL, zekeTreasury: 39, greeters, notes: { save: async (_d, _k, text) => void reports.push(text) } },
  );
  return { rt, seen, reports };
}

it("greets whoever comes to its post, once, and only one agent does", async () => {
  const greeters = new Greeters();
  const greet = (p: Perception): Action[] => (p.arrived ? [{ do: "come", to: p.arrived[0]!.hubId }, { do: "say", text: `Welcome, ${p.arrived[0]!.name}` }] : [{ do: "wait", seconds: 2 }]);
  const nova = agent(50, "Nova", greeters, greet), kai = agent(51, "Kai", greeters, greet);
  nova.rt.start();
  kai.rt.start();
  const ana = await visitor("human:8:Ana");
  const welcomes = () => ana.inbox.filter((m) => m.t === "said" && /Welcome, Ana/.test(m.text));
  try {
    await until("both thought once", () => nova.seen.length > 0 && kai.seen.length > 0);
    ana.at(55, 391); // at Arrival, 1.8 km from the Beach
    await sleep(2600);
    expect(welcomes()).toHaveLength(0);
    ana.at(-1745, 225);
    await until("a welcome", () => welcomes().length > 0);
    ana.at(-1744, 226); // moving about isn't arriving again
    await sleep(2800);
    expect(welcomes()).toHaveLength(1);
    const all = [...nova.seen, ...kai.seen];
    expect(all.filter((p) => p.arrived?.some((x) => x.hubId === 8))).toHaveLength(1);
    expect(all.every((p) => p.post === "Beach")).toBe(true);
    // Resting, not deciding every few seconds: a handful of thoughts for the whole scene.
    expect(all.length).toBeLessThan(9);
  } finally {
    nova.rt.stop();
    kai.rt.stop();
    ana.close();
  }
}, 20_000);

it("goes to a new post when its owner moves it, and tells its owner when it has to stop", async () => {
  const nova = agent(52, "Nova", new Greeters(), () => [{ do: "wait", seconds: 2 }], { tokensPerDay: 4000 });
  const ana = await visitor("human:9:Ana");
  nova.rt.start();
  try {
    await until("first thought", () => nova.seen.length === 1);
    nova.rt.updateBrief({ place: "City Hall" });
    await until("at City Hall", () => nova.rt.activity.some((e) => e.kind === "moved" && e.text === "At City Hall"));
    await until("told its owner", () => nova.reports.length > 0);
    await sleep(300);
    expect(nova.reports).toHaveLength(1);
    expect(nova.reports[0]).toMatch(/I've stopped for now\. Used today's thinking limit/);
    expect(nova.seen).toHaveLength(1);
  } finally {
    nova.rt.stop();
    ana.close();
  }
}, 20_000);

it("spreads idle thoughts over the day and keeps the rest for company", () => {
  const midnight = Date.UTC(2026, 11, 23), o = { now: midnight, allowance: 50_000, used: 0, perThought: 4000, atLeastMs: 10_000 };
  expect(idleWaitMs(o)).toBe(Math.round(86_400_000 / 7)); // 7 idle thoughts, 5 kept back
  expect(idleWaitMs({ ...o, used: 30_000 })).toBeGreaterThan(86_400_000); // idle share spent: tomorrow
  expect(idleWaitMs({ ...o, allowance: 200_000 })).toBe(Math.round(86_400_000 / 30));
  expect(idleWaitMs({ ...o, allowance: 1e9 })).toBe(10_000);
});

it("lets one agent open when two meet, and frees the turn later", () => {
  let t = 0;
  const g = new Greeters(() => t);
  expect(g.claim("r", 50, 51, "agent")).toBe(true);
  expect(g.claim("r", 51, 50, "agent")).toBe(false);
  expect(g.claim("r", 50, 8, "human")).toBe(true);
  expect(g.claim("r", 51, 8, "human")).toBe(false);
  t = 121_000;
  expect(g.claim("r", 51, 8, "human")).toBe(true);
});
