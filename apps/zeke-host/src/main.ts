/**
 * Zeke host process: connects Zeke's HubID agent identity to presence and
 * relays in-world questions to the Zeke API.
 *
 *   ZEKE_HUBID_TOKEN=...  ZEKE_API_URL=...  ZEKE_SYSTEM_TOKEN=...  ZEKE_ROOMS=map,property:209
 *
 * In every world room he hosts (world:<slug>), Zeke walks his rounds (rounds.ts), greets people
 * arriving and walks over to anyone who speaks to him. ZEKE_WALK=0 keeps him still.
 */
import { CityAgent } from "@emerald-city/agents";
import { hubIdFromEnv } from "@emerald-city/hubid-client";
import { zekeFromEnv } from "@emerald-city/zeke-client";
import { loadWorld, type WorldInfo } from "@emerald-city/agents/atlas";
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
const rounds = process.env.ZEKE_WALK === "0" ? undefined : new ZekeRounds({ agent, worlds });
if (rounds) {
  let last = Date.now();
  setInterval(() => {
    const t = Date.now();
    rounds.tick(Math.min(2, (t - last) / 1000));
    last = t;
  }, 500);
}

startZekeHost({
  agent,
  zeke,
  getProperty: (id) => hubid.getProperty(id),
  rooms,
  rounds,
  worldNames: Object.fromEntries(worlds.map((w) => [w.room, w.name])),
});

agent.on("ready", (self) => console.log(`Zeke online as HubID ${self.hubId}`));
agent.on("error", (code, msg) => console.error(`[${code}] ${msg}`));
agent.connect();
