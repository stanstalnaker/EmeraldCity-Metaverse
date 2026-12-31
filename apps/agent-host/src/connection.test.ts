process.env.AGENT_HOST_LOG = "quiet";
import { afterEach, expect, it, vi } from "vitest";
import { CityAgent, SandboxLedger } from "@emerald-city/agents";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { loadAtlas } from "./atlas";
import { AgentRuntime } from "./runtime";

/**
 * One host runs every resident agent, so trouble on one connection must never stop the process. Node throws
 * when an "error" event has no listener: that is how agent-host went down on 29 December 2026.
 */
const PORT = 18841;
let wss: ReturnType<typeof startPresenceServer> | undefined;
let rt: AgentRuntime | undefined;
const city = () => (wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), moveIntervalMs: 0 }));
const closeCity = () => new Promise<void>((r) => { if (!wss) return r(); wss.clients.forEach((c) => c.terminate()); wss.close(() => r()); wss = undefined; });
const until = async (ok: () => boolean, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end && !ok();) await new Promise((r) => setTimeout(r, 20)); return ok(); };
afterEach(async () => { rt?.stop(); rt = undefined; await closeCity(); });

const resident = () => (rt = new AgentRuntime(
  { hubId: 50, token: "agent:50:7:Nova", ownerHubId: 7, name: "Nova", persona: "", instructions: "", island: "emerald-city", place: "Beach", tokensPerDay: 50_000, venPer1kTokens: 0.05, maxAutoPayVen: 1, decideEverySec: 60 },
  { atlas: loadAtlas(), ledger: new SandboxLedger({ 50: 100 }), presenceUrl: `ws://localhost:${PORT}`, zekeTreasury: 39, brain: { decide: async () => ({ actions: [{ do: "wait", seconds: 60 }], tokens: 1 }) } },
).start());
const errors = () => rt!.activity.filter((a) => a.kind === "error").map((a) => a.text);
const arrived = () => rt!.activity.filter((a) => a.text.startsWith("Arrived")).length;

async function ask(text: string) {
  const other = new CityAgent({ presenceUrl: `ws://localhost:${PORT}`, token: "agent:60:7:Ada", reconnectMs: 0 });
  other.on("error", () => {});
  await new Promise<void>((r) => { other.on("ready", () => r()); other.connect(); });
  try { return (await other.ask(50, { text }, 2000)).body.text; } finally { other.close(); }
}

it("carries on when someone it is answering has already left", async () => {
  city();
  resident();
  expect(await until(() => arrived() === 1)).toBe(true);
  const gone = JSON.stringify({ t: "error", code: "unavailable", message: "requester is no longer online", id: "x1" });
  for (let i = 0; i < 3; i++) wss!.clients.forEach((c) => c.send(gone));
  expect(await until(() => errors().length > 0, 1000)).toBe(true);
  expect(await ask("Are you still there?")).toContain("Nova");
  expect(errors()).toEqual(["City connection: requester is no longer online"]); // said once, not three times
});

it("comes back by itself when the presence server restarts", async () => {
  city();
  resident();
  expect(await until(() => arrived() === 1)).toBe(true);
  await closeCity();
  expect(await until(() => errors().length > 0)).toBe(true); // it tried while the server was away
  city();
  expect(await until(() => arrived() === 2)).toBe(true);
  expect(await ask("Back again?")).toContain("Nova");
}, 20_000);

it("an agent nobody listens to for errors warns instead of throwing", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const lone = new CityAgent({ presenceUrl: `ws://localhost:${PORT}`, token: "agent:70:7:Lone", reconnectMs: 0 }).connect();
  try {
    expect(await until(() => warn.mock.calls.length > 0, 2000)).toBe(true);
    expect(String(warn.mock.calls[0]![0])).toContain("[socket]");
  } finally { lone.close(); warn.mockRestore(); }
});
