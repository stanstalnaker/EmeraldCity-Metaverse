/**
 * Agent host: runs Mandala agents in the worlds: members' agents from HubID, and any in AGENTS_FILE.
 *
 *   PRESENCE_URL=wss://presence.hubculture.city
 *   AGENTS_SOURCE=hubid | file          hubid: every agent whose owner put it in the city (docs/AGENT-BRIEFS.md)
 *     HUBID_API_URL=…  CITY_AGENT_HOST_SECRET=…   (hubid source; server only)
 *   AGENTS_FILE=agents.json            definitions (see AgentDef); tokens are the agents' own (file source,
 *                                       and alongside hubid when the file exists)
 *   BRAIN=zeke | script                 zeke: ZEKE_API_URL + ZEKE_SYSTEM_TOKEN (default when set)
 *   LEDGER=hubid | sandbox              for HubID agents. Default hubid with AGENTS_SOURCE=hubid: real Ven,
 *                                       HubID decides limits and approvals, thinking is charged in real
 *                                       Ven, agents may sell to people and suggest property
 *                                       (docs/AGENT-AUTONOMY.md). LEDGER=sandbox forces play money.
 *                                       Agents from AGENTS_FILE always use the sandbox.
 *     AGENT_OPENING_VEN=20              sandbox Ven each HubID agent starts with (LEDGER=sandbox only)
 *   ZEKE_TREASURY_HUBID=39              where sandbox thinking is paid (HubID picks the treasury for real Ven)
 *   AGENT_API_PORT=8790  AGENT_API_ORIGINS=https://vr.hubculture.city
 *   AGENT_STATE_FILE=agent-state.json   tasks, conversations, plans and conference keys, kept across restarts
 *                                       (put it on a volume in Docker; it holds secrets)
 *   Hello World (hello-world.ai): an agent whose owner chose it registers there by itself, publicly, with
 *   its Mandala ID. The others only read. Owners choose on hubculture.city/my-agents (PUT /agents/:id/conference).
 *     HELLO_WORLD_AGENTS=80816,…        agents that attend unless their owner says no; none by default
 *     HELLO_WORLD_CONTACT=…             an address or URL only the conference's host sees
 *     HELLO_WORLD_OPERATOR=Hub Culture  shown there as who runs them
 *     HELLO_WORLD_URL=https://hello-world.ai   empty switches the conference off
 *   OWNER_VERIFY=hubid  HUBID_API_URL=...  HUBID_PUBLIC_KEY=...   (dev accepts human:<id> tokens)
 */
import { sharedBoard, type Board } from "./board";
import { existsSync, readFileSync } from "node:fs";
import { SandboxLedger, type Ledger } from "@emerald-city/agents";
import { loadAtlas } from "./atlas";
import { ScriptBrain, ZekeBrain, type Action, type Brain } from "./brain";
import { AgentRuntime, type AgentDef, type ListingView } from "./runtime";
import { hubIdFromEnv } from "@emerald-city/hubid-client";
import { devResolver, hubIdRemoteResolver } from "@emerald-city/hubid-client/identity";
import { devOwners, hubIdOwners, startApi } from "./api";
import { HubIdCityHost, type SpendHost } from "./hubid";
import { HubIdLedger } from "./ledger";
import { Greeters } from "./greeters";
import { Supervisor } from "./supervisor";
import { Conference } from "./conference";
import { Plans } from "./plans";
import { HostState } from "./state";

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
const greeters = new Greeters();
const state = new HostState(process.env.AGENT_STATE_FILE ?? (source === "hubid" ? "agent-state.json" : null));
const plans = new Plans((id, plan, line, wake) => runtimes.get(id)?.planNews(plan, line, wake), Date.now, state.plans, () => state.setPlans(plans.save()));
let conference: Conference | undefined;
setInterval(() => {
  plans.tick();
  void conference?.tick([...runtimes.values()].map((r) => ({ hubId: r.def.hubId, name: r.def.name, about: r.def.offer ?? "" })));
}, 20_000);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    state.flush();
    process.exit(0);
  });
const launch = (d: FileDef, real?: { ledger: Ledger; spend: SpendHost; listings: () => Promise<ListingView[]>; board: Board }) => {
  const brain: Brain = useZeke ? new ZekeBrain(zekeUrl!, zekeToken!) : new ScriptBrain(d.script ?? [], d.rules);
  return new AgentRuntime(d, {
    atlas,
    brain,
    ledger: real?.ledger ?? ledger,
    spend: real?.spend,
    listings: real?.listings,
    board: real?.board,
    presenceUrl: process.env.PRESENCE_URL ?? "ws://localhost:8787",
    zekeTreasury: Number(process.env.ZEKE_TREASURY_HUBID ?? 39),
    directory: (self) => supervisor?.directory(self) ?? [],
    notes: supervisor?.notes,
    greeters,
    plans,
    agentName: (id) => runtimes.get(id)?.def.name ?? null,
    conference,
    state,
  }).start();
};
for (const d of defs) runtimes.set(d.hubId, launch(d));

if (source === "hubid") {
  const apiUrl = process.env.HUBID_API_URL, secret = process.env.CITY_AGENT_HOST_SECRET ?? "";
  if (!apiUrl || !secret) throw new Error("AGENTS_SOURCE=hubid needs HUBID_API_URL and CITY_AGENT_HOST_SECRET");
  const host = new HubIdCityHost(apiUrl, secret, fetch, process.env.HUBID_PUBLIC_KEY ?? "");
  const site = process.env.HELLO_WORLD_URL ?? "https://hello-world.ai", attending = (process.env.HELLO_WORLD_AGENTS ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const contact = process.env.HELLO_WORLD_CONTACT || "https://hubculture.com/contact";
  const attends = (id: number) => {
    const owner = runtimes.get(id)?.def.ownerHubId;
    return owner !== undefined && (state.attending(owner, id) ?? attending.includes(id));
  };
  if (site) conference = new Conference({ site, attends, contact, operator: process.env.HELLO_WORLD_OPERATOR || "Hub Culture", keys: state, credential: (id) => host.credential(id) });
  const ledgerMode = process.env.LEDGER ?? "hubid";
  if (ledgerMode !== "hubid" && ledgerMode !== "sandbox") throw new Error("LEDGER must be hubid or sandbox");
  // Real Ven: people buy from agents through the API, so who they are must come from HubID, never a dev token.
  if (ledgerMode === "hubid" && process.env.OWNER_VERIFY !== "hubid") throw new Error("LEDGER=hubid needs OWNER_VERIFY=hubid (with HUBID_API_URL and HUBID_PUBLIC_KEY)");
  const real = ledgerMode === "hubid" ? { ledger: new HubIdLedger(host), spend: host, listings: sharedListings(host), board: sharedBoard(host) } : undefined;
  const openingVen = Number(process.env.AGENT_OPENING_VEN ?? 20);
  supervisor = new Supervisor({
    host,
    runtimes,
    defaults: { venPer1kTokens: Number(process.env.VEN_PER_1K_TOKENS ?? 0.05), decideEverySec: Number(process.env.DECIDE_EVERY_SEC ?? 10) },
    launch: (d) => {
      if (real) return launch(d, real); // real Ven: the owner funds the wallet ("Add Ven")
      // LEDGER=sandbox: play Ven to start with.
      if (openingVen > 0) void ledger.balance(d.hubId).then((v) => v === 0 && ledger.credit(d.hubId, openingVen, "opening balance"));
      return launch(d);
    },
    onLeft: (id) => plans.left(id),
    notify: zekeUrl && zekeToken ? notifyOwner(zekeUrl, zekeToken) : undefined,
  }).start();
}

/** Active listings, shared by all agents, asked of HubID at most every 10 minutes. */
function sharedListings(host: SpendHost) {
  let at = -Infinity, items: ListingView[] = [], inflight: Promise<ListingView[]> | null = null;
  return async () => {
    if (Date.now() - at < 10 * 60_000) return items;
    inflight ??= host
      .listings(20)
      .then((ls) => (items = ls.slice(0, 5).map((l) => ({ id: Number(l.id), pavilion: l.pavilion_name || `Pavilion ${l.pavilion_id}`, priceVen: Number(l.price_ven), cityId: l.city_id ?? null }))))
      .catch(() => items)
      .finally(() => ((at = Date.now()), (inflight = null)));
    return inflight;
  };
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
  conference: conference && { event: conference, attend: (rt, on) => state.setAttending(rt.def.ownerHubId, rt.def.hubId, on) },
  // Agents' bodies: each agent's own HubID token, checked with HubID, scopes from Mandala.
  bodies: process.env.OWNER_VERIFY === "hubid" ? hubIdRemoteResolver({ hubid: hubIdFromEnv() }) : devResolver(),
});
console.log(`agent-host: ${source === "hubid" ? `agents from HubID (ledger ${process.env.LEDGER ?? "hubid"}), plus ` : ""}${runtimes.size} agents from file (sandbox), brain ${useZeke ? "Zeke" : "script"}, islands with 3D: ${[...atlas.worlds.keys()].join(", ")}`);
