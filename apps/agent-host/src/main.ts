/**
 * Agent host: runs the Mandala agents listed in AGENTS_FILE in the worlds.
 *
 *   PRESENCE_URL=wss://presence.hubculture.city
 *   AGENTS_SOURCE=hubid | file          hubid: every agent whose owner put it in the city (docs/AGENT-BRIEFS.md)
 *     HUBID_API_URL=…  CITY_AGENT_HOST_SECRET=…   (hubid source; server only)
 *     AGENT_OPENING_VEN=20              sandbox Ven each HubID agent starts with
 *   AGENTS_FILE=agents.json            definitions (see AgentDef); tokens are the agents' own (file source,
 *                                       and alongside hubid when the file exists)
 *   BRAIN=zeke | script                 zeke: ZEKE_API_URL + ZEKE_SYSTEM_TOKEN (default when set)
 *   LEDGER=sandbox                      (hubid once agents hold ven:send)
 *   ZEKE_TREASURY_HUBID=39              where thinking is paid
 *   AGENT_API_PORT=8790  AGENT_API_ORIGINS=https://vr.hubculture.city
 *   OWNER_VERIFY=hubid  HUBID_API_URL=...  HUBID_PUBLIC_KEY=...   (dev accepts human:<id> tokens)
 */
import { existsSync, readFileSync } from "node:fs";
import { SandboxLedger } from "@emerald-city/agents";
import { loadAtlas } from "./atlas";
import { ScriptBrain, ZekeBrain, type Action, type Brain } from "./brain";
import { AgentRuntime, type AgentDef } from "./runtime";
import { devOwners, hubIdOwners, startApi } from "./api";
import { HubIdCityHost } from "./hubid";
import { Supervisor } from "./supervisor";

type FileDef = AgentDef & { openingVen?: number; script?: Action[]; rules?: { floorVen?: number; ceilingVen?: number; loop?: boolean } };

const source = process.env.AGENTS_SOURCE ?? "file";
const agentsFile = process.env.AGENTS_FILE ?? "agents.json";
const defs = (source === "file" || existsSync(agentsFile) ? JSON.parse(readFileSync(agentsFile, "utf8")) : []) as FileDef[];
const atlas = loadAtlas();
const ledger = new SandboxLedger(Object.fromEntries(defs.map((d) => [d.hubId, d.openingVen ?? 0])));
const zekeUrl = process.env.ZEKE_API_URL, zekeToken = process.env.ZEKE_SYSTEM_TOKEN;
const useZeke = (process.env.BRAIN ?? (zekeUrl && zekeToken ? "zeke" : "script")) === "zeke";
if (useZeke && !(zekeUrl && zekeToken)) throw new Error("BRAIN=zeke needs ZEKE_API_URL and ZEKE_SYSTEM_TOKEN");

const runtimes = new Map<number, AgentRuntime>();
let supervisor: Supervisor | null = null;
const launch = (d: FileDef) => {
  const brain: Brain = useZeke ? new ZekeBrain(zekeUrl!, zekeToken!) : new ScriptBrain(d.script ?? [], d.rules);
  return new AgentRuntime(d, {
    atlas,
    brain,
    ledger,
    presenceUrl: process.env.PRESENCE_URL ?? "ws://localhost:8787",
    zekeTreasury: Number(process.env.ZEKE_TREASURY_HUBID ?? 39),
    directory: (self) => supervisor?.directory(self) ?? [],
    notes: supervisor?.notes,
  }).start();
};
for (const d of defs) runtimes.set(d.hubId, launch(d));

if (source === "hubid") {
  const apiUrl = process.env.HUBID_API_URL, secret = process.env.CITY_AGENT_HOST_SECRET ?? "";
  if (!apiUrl || !secret) throw new Error("AGENTS_SOURCE=hubid needs HUBID_API_URL and CITY_AGENT_HOST_SECRET");
  const openingVen = Number(process.env.AGENT_OPENING_VEN ?? 20);
  supervisor = new Supervisor({
    host: new HubIdCityHost(apiUrl, secret),
    runtimes,
    defaults: { venPer1kTokens: Number(process.env.VEN_PER_1K_TOKENS ?? 0.05), decideEverySec: Number(process.env.DECIDE_EVERY_SEC ?? 10) },
    launch: (d) => {
      // Sandbox Ven to start with (real Ven once agents hold ven:send).
      if (ledger.mode === "sandbox" && openingVen > 0) void ledger.balance(d.hubId).then((v) => v === 0 && ledger.credit(d.hubId, openingVen, "opening balance"));
      return launch(d);
    },
    notify: zekeUrl && zekeToken ? notifyOwner(zekeUrl, zekeToken) : undefined,
  }).start();
}

/** Reports and leads reach the owner on Telegram when it's linked (zeke-ai-server POST /agents/notify). */
function notifyOwner(baseUrl: string, token: string) {
  return async (d: FileDef | AgentRuntime["def"], kind: "report" | "lead", text: string) => {
    await fetch(`${baseUrl.replace(/\/$/, "")}/agents/notify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ owner_hub_id: d.ownerHubId, agent_id: d.hubId, agent_name: d.name, kind, text }),
      signal: AbortSignal.timeout(15_000),
    });
  };
}

startApi({
  port: Number(process.env.AGENT_API_PORT ?? 8790),
  runtimes,
  ledger,
  owners: process.env.OWNER_VERIFY === "hubid" ? hubIdOwners(process.env.HUBID_API_URL!, process.env.HUBID_PUBLIC_KEY!) : devOwners(),
  corsOrigins: (process.env.AGENT_API_ORIGINS ?? "http://localhost:5174").split(",").map((s) => s.trim()),
});
console.log(`agent-host: ${source === "hubid" ? "agents from HubID, plus " : ""}${runtimes.size} agents from file, brain ${useZeke ? "Zeke" : "script"}, ledger ${ledger.mode}, islands with 3D: ${[...atlas.worlds.keys()].join(", ")}`);
