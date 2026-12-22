process.env.AGENT_HOST_LOG = "quiet";
import { afterAll, beforeAll, expect, it } from "vitest";
import WebSocket from "ws";
import { SandboxLedger } from "@emerald-city/agents";
import type { ServerMessage } from "@emerald-city/core";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { loadAtlas } from "./atlas";
import { cleanActions, type Action, type Perception } from "./brain";
import { AgentRuntime } from "./runtime";

const PORT = 18811, URL = `ws://localhost:${PORT}`, ROOM = "world:emerald-city";
let wss: ReturnType<typeof startPresenceServer>;
beforeAll(() => { wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), moveIntervalMs: 0 }); });
afterAll(() => new Promise<void>((r) => { wss.clients.forEach((c) => c.terminate()); wss.close(() => r()); }));

const until = async (what: string, ok: () => boolean) => {
  for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error(`timed out: ${what}`);
};

it("comes to someone who was already standing still at the Beach, and works through tasks it set itself", async () => {
  // Stan is at the Beach and doesn't move again.
  const stan = new WebSocket(URL, { headers: { Authorization: "Bearer human:7:Stan" } });
  const inbox: ServerMessage[] = [];
  stan.on("message", (d) => inbox.push(JSON.parse(d.toString())));
  await new Promise((r) => stan.once("open", r));
  await until("welcome", () => inbox.some((m) => m.t === "welcome"));
  stan.send(JSON.stringify({ t: "join", room: ROOM }));
  await until("roster", () => inbox.some((m) => m.t === "roster"));
  stan.send(JSON.stringify({ t: "move", room: ROOM, pos: { local: { x: -1751, y: 0, z: 220 }, heading: 0 } }));

  const seen: Perception[] = [];
  const turns: Action[][] = [
    [{ do: "plan", tasks: ["Meet Stan", "meet stan", "See the Lotus"] }, { do: "come", to: 7 }, { do: "wait", seconds: 600 }],
    [{ do: "done", task: "t1", result: "Said hello" }, { do: "wait", seconds: 600 }],
    [{ do: "wait", seconds: 600 }],
  ];
  const rt = new AgentRuntime(
    { hubId: 50, token: "agent:50:7:Nova", ownerHubId: 7, name: "Nova", persona: "", instructions: "", island: "emerald-city", tokensPerDay: 1e6, venPer1kTokens: 0.05, maxAutoPayVen: 1 },
    { atlas: loadAtlas(), brain: { decide: async (p) => { seen.push(p); return { actions: turns[seen.length - 1] ?? [{ do: "wait", seconds: 600 }], tokens: 0 }; } }, ledger: new SandboxLedger({ 50: 10 }), presenceUrl: URL, zekeTreasury: 39 },
  );
  // Join first; decide once it has the roster, as the loop does a moment later.
  const known = new Promise<void>((r) => rt.agent.once("moved", () => r()));
  (rt as unknown as { nextDecision: number }).nextDecision = Date.now() + 1500;
  rt.start();
  try {
    await known;
    await until("Nova beside Stan", () => inbox.some((m) => m.t === "moved" && m.hubId === 50 && !!m.pos.local && Math.hypot(m.pos.local.x + 1751, m.pos.local.z - 220) < 5));
    await until("task done", () => rt.agenda.some((t) => t.status === "done"));
    expect(seen[0]!.nearby).toMatchObject([{ hubId: 7, kind: "human" }]);
    expect(seen[0]!.howToMove!.join()).toMatch(/teleport/);
    expect(seen[1]!.agenda!.map((t) => t.text)).toEqual(["Meet Stan", "See the Lotus"]);
    expect(seen[1]!.nearby[0]!.distance).toBeLessThan(5);
    expect(rt.agenda).toMatchObject([{ text: "See the Lotus", status: "open" }, { text: "Meet Stan", status: "done", result: "Said hello" }]);
  } finally {
    (rt as unknown as { stop: () => void }).stop();
    stan.close();
  }
}, 15_000);

it("keeps only well-formed moves and plans from the brain", () => {
  expect(cleanActions([{ do: "go", place: "Beach", mode: "fly" }, { do: "come", to: 7, mode: "warp" }, { do: "come", to: "x" }, { do: "plan", tasks: ["a", " ", 3, "b", "c", "d"] }, { do: "done", task: "t1" }]))
    .toEqual([{ do: "go", place: "Beach", mode: "fly" }, { do: "come", to: 7, mode: "auto" }, { do: "plan", tasks: ["a", "b", "c"] }, { do: "done", task: "t1" }]);
});
