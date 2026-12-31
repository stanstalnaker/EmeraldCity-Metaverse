/**
 * Zeke host process: connects Zeke's HubID agent identity to presence and
 * relays in-world questions to the Zeke API.
 *
 *   ZEKE_HUBID_TOKEN=...  ZEKE_API_URL=...  ZEKE_SYSTEM_TOKEN=...  ZEKE_ROOMS=map,property:209
 *
 * In every world room he hosts (world:<slug>), Zeke stands at the arrival point (rounds.ts), greets
 * people arriving, answers anyone from there and comes over when asked. ZEKE_STROLL=1 has him walk rounds
 * of the world instead; ZEKE_WALK=0 keeps him still. He also speaks with
 * the other agents (agents.ts). ZEKE_LEADS=0 keeps him from starting those conversations.
 */
import { CityAgent } from "@emerald-city/agents";
import { createServer } from "node:http";
import { handleBodyRequest } from "@emerald-city/agents";
import { hubIdFromEnv } from "@emerald-city/hubid-client";
import { devResolver, hubIdRemoteResolver, parseServiceKeys, withServiceKeys } from "@emerald-city/hubid-client/identity";
import { zekeBody } from "./body";
import { zekeFromEnv } from "@emerald-city/zeke-client";
import { loadWorld, type WorldInfo } from "@emerald-city/agents/atlas";
import { ZekeAgents } from "./agents";
import { startZekeHost } from "./host";
import { ZekeRounds } from "./rounds";

const zeke = zekeFromEnv();
if (!zeke) {
  console.warn("ZEKE_API_URL / ZEKE_SYSTEM_TOKEN not set: Zeke host not started (the city will say Zeke isn't online)");
  process.exit(0);
}

const agent = new CityAgent({
  presenceUrl: process.env.PRESENCE_URL ?? "ws://localhost:8787",
  // Live: a presence service key (PRESENCE_SERVICE_KEYS=zeke:39:<secret> → ZEKE_PRESENCE_TOKEN=service:zeke:<secret>).
  // Dev default matches PRESENCE_SERVICES=zeke:39 with the presence dev resolver.
  token: process.env.ZEKE_PRESENCE_TOKEN ?? process.env.ZEKE_HUBID_TOKEN ?? "agent:39:1:Zeke",
});
const hubid = hubIdFromEnv();

const rooms = (process.env.ZEKE_ROOMS ?? "map,world:emerald-city,world:davos,world:bermuda").split(",").map((s) => s.trim()).filter(Boolean);
const worlds = rooms
  .filter((r) => r.startsWith("world:"))
  .map((r) => loadWorld(r.slice(6)))
  .filter((w): w is WorldInfo => !!w);
const rounds = process.env.ZEKE_WALK === "0" ? undefined : new ZekeRounds({ agent, worlds, stroll: process.env.ZEKE_STROLL === "1", selfHubId: () => agent.identity?.hubId });
if (rounds) {
  let last = Date.now();
  setInterval(() => {
    const t = Date.now();
    rounds.tick(Math.min(2, (t - last) / 1000));
    last = t;
  }, 500);
}

// Zeke with the other agents: he passes on questions, welcomes newcomers and guides them. ZEKE_LEADS=0
// keeps him from speaking to an agent first; he still passes on what people ask him to.
const agents = new ZekeAgents({ agent, brain: zeke, rooms, rounds });
if (process.env.ZEKE_LEADS !== "0") setInterval(() => void agents.tick(), 60_000);

startZekeHost({
  agent,
  zeke,
  agents,
  getProperty: (id) => hubid.getProperty(id),
  rooms,
  rounds,
  worldNames: Object.fromEntries(worlds.map((w) => [w.room, w.name])),
});

// Zeke's body for his brain (packages/agents body.ts). His brain (zeke-ai-server) calls it with his
// presence service key, the same credential his body connects with; HubID tokens of other agents
// are refused (they aren't his body). ZEKE_BODY_PORT=0 turns it off.
const bodyPort = Number(process.env.ZEKE_BODY_PORT ?? 8792);
if (rounds && bodyPort > 0) {
  const body = zekeBody({ rounds, say: (room, text) => agent.say(room, text), online: () => !!agent.identity });
  const services = parseServiceKeys(process.env.PRESENCE_SERVICE_KEYS);
  const identify = withServiceKeys(services, process.env.NODE_ENV === "production" ? hubIdRemoteResolver({ hubid }) : devResolver());
  createServer((req, res) => {
    void handleBodyRequest(req, res, { identify, body: (id) => (id === agent.identity?.hubId ? body : undefined) }).then((handled) => {
      if (!handled) res.writeHead(404).end();
    });
  }).listen(bodyPort, process.env.ZEKE_BODY_HOST ?? "127.0.0.1", () => console.log(`Zeke's body API on :${bodyPort}`));
}

agent.on("ready", (self) => console.log(`Zeke online as HubID ${self.hubId}`));
agent.on("error", (code, msg) => console.error(`[${code}] ${msg}`));
agent.connect();
