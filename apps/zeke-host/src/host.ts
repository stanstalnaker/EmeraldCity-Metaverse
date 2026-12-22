import { isAgent, type Actor, type AgentReplyBody, type AgentRequestBody, type Property } from "@emerald-city/core";
import type { CityAgent } from "@emerald-city/agents";
import { buildCityContext, type ZekeClient } from "@emerald-city/zeke-client";
import { travelMode, type TravelRequest } from "@emerald-city/agents";
import type { ZekeRounds } from "./rounds";

export interface ZekeHostOptions {
  /** CityAgent connected with Zeke's own HubID agent token. */
  agent: CityAgent;
  zeke: Pick<ZekeClient, "ask">;
  /** Looks up a property for context; failures are ignored. */
  getProperty?: (id: number) => Promise<Property>;
  /** Rooms Zeke hosts, e.g. ["map", "property:209"]. */
  rooms: string[];
  /** How long a conversation thread with one asker stays open. */
  threadTtlMs?: number;
  /** Minimum gap between greetings to the same person in the same room. */
  greetEveryMs?: number;
  now?: () => number;
  /** Zeke walking the world rooms (see rounds.ts); without it he stays put. */
  rounds?: ZekeRounds;
  /** World names by room, for greetings ("Welcome to Davos"). */
  worldNames?: Record<string, string>;
}

/**
 * Zeke as the city's host:
 *  - help desk: answers `request`s from agents and people (agents reach it as "zeke")
 *  - concierge: greets people arriving in hosted property rooms
 *  - conversation: replies when a person addresses "Zeke" in room chat
 */
export function startZekeHost(o: ZekeHostOptions): { stop: () => void } {
  const { agent, zeke } = o;
  const now = o.now ?? Date.now;
  const threadTtl = o.threadTtlMs ?? 30 * 60_000;
  const greetEvery = o.greetEveryMs ?? 60 * 60_000;
  const threads = new Map<string, { id: string; at: number }>();
  const greeted = new Map<string, number>();
  /** People who just arrived in a world: Zeke walks over to meet them once he sees where they are. */
  const arriving = new Map<string, number>();
  const propertyCache = new Map<number, { p: Property | null; at: number }>();

  const propertyFor = async (room?: string): Promise<Property | null> => {
    const id = room?.startsWith("property:") ? Number(room.slice(9)) : NaN;
    if (!Number.isInteger(id) || !o.getProperty) return null;
    const hit = propertyCache.get(id);
    if (hit && now() - hit.at < 5 * 60_000) return hit.p;
    const p = await o.getProperty(id).catch(() => null);
    propertyCache.set(id, { p, at: now() });
    return p;
  };

  const askZeke = async (asker: Actor, text: string, room?: string, intent?: string): Promise<string> => {
    // One thread per asker (and room), so follow-ups keep context.
    const key = `${asker.hubId}|${room ?? ""}`;
    const t = threads.get(key);
    const threadId = t && now() - t.at < threadTtl ? t.id : undefined;
    const property = await propertyFor(room);
    const answer = await zeke.ask({
      message: text,
      threadId,
      caller: asker.kind,
      data: buildCityContext({
        asker: { kind: asker.kind, hubId: asker.hubId, displayName: asker.displayName, ownerHubId: isAgent(asker) ? asker.ownerHubId : undefined },
        room,
        property: property ? { id: property.id, name: property.name, message: property.message } : null,
        present: room ? agent.membersOf(room).map((m) => m.displayName) : undefined,
        intent,
        body: o.rounds && room?.startsWith("world:") ? o.rounds.body(room, asker.hubId) ?? undefined : undefined,
      }),
    });
    if (answer.threadId) threads.set(key, { id: answer.threadId, at: now() });
    // His brain moves his body with a walk tag (zeke-ai-server prompts/system.py CITY_BODY_GUIDE).
    const { text: said, walk, mode } = takeWalk(answer.text);
    if (walk && room && o.rounds) {
      // If he can't actually go, he says so rather than leave someone waiting.
      if (walk === "you") {
        if (!o.rounds.attend(room, asker.hubId, { maxDistance: Infinity, mode, requested: true })) return `${said}\n(I can't see where you are just yet. Take a step or two and ask me again.)`.trim();
      } else if (!o.rounds.goToPlace(room, walk, 300, mode)) return `${said}\n(I couldn't find a place called ${walk} in this world.)`.trim();
    }
    return said;
  };

  agent.onRequest(async (from: Actor, body: AgentRequestBody): Promise<AgentReplyBody> => {
    // Asked from the world (the Ask Zeke box): walk over to them while answering.
    if (from.kind === "human" && body.room) o.rounds?.attend(body.room, from.hubId);
    const text = await askZeke(from, body.text, body.room, body.intent);
    return text ? { text } : { text: "I don't have an answer for that yet.", declined: true };
  });

  const onReady = () => o.rooms.forEach((r) => agent.join(r));
  const onJoined = async (room: string, who: Actor) => {
    if (who.kind !== "human") return;
    const world = room.startsWith("world:");
    if (!world && !room.startsWith("property:")) return;
    const key = `${room}|${who.hubId}`;
    if (now() - (greeted.get(key) ?? -Infinity) < greetEvery) return;
    greeted.set(key, now());
    if (world) {
      arriving.set(key, now());
      const where = o.rounds?.whereIs(room);
      const name = o.worldNames?.[room] ?? "the city";
      agent.say(room, `Welcome to ${name}, ${who.displayName}. I'm Zeke${where ? `, ${where}` : ""}. Say "Zeke" with your question, or click me.`);
      return;
    }
    const property = await propertyFor(room);
    agent.say(room, `Welcome${property ? ` to ${property.name}` : ""}, ${who.displayName}. I'm Zeke. Ask me anything about the city.`);
  };
  const onSaid = async (room: string, from: Actor | undefined, text: string) => {
    // Only people, and only when addressed, so agents can't loop Zeke through room chat.
    if (!from || from.kind !== "human" || !/\bzeke\b/i.test(text)) return;
    o.rounds?.attend(room, from.hubId);
    try {
      const reply = await askZeke(from, text, room);
      if (reply) agent.say(room, reply);
    } catch {
      agent.say(room, `Sorry ${from.displayName}, I can't reach my knowledge right now.`);
    }
  };

  const onMoved = (room: string, hubId: number, pos: Parameters<ZekeRounds["saw"]>[2]) => {
    o.rounds?.saw(room, hubId, pos);
    const key = `${room}|${hubId}`;
    const at = arriving.get(key);
    if (at === undefined) return;
    arriving.delete(key);
    // Come and meet them (if they're within walking distance and it was a fresh arrival).
    if (now() - at < 60_000) o.rounds?.attend(room, hubId);
  };
  const onLeft = (room: string, hubId: number) => {
    arriving.delete(`${room}|${hubId}`);
    o.rounds?.left(room, hubId);
  };

  agent.on("ready", onReady);
  agent.on("joined", onJoined);
  agent.on("said", onSaid);
  agent.on("moved", onMoved);
  agent.on("left", onLeft);
  if (agent.identity) onReady();

  return {
    stop() {
      agent.off("ready", onReady);
      agent.off("joined", onJoined);
      agent.off("said", onSaid);
      agent.off("moved", onMoved);
      agent.off("left", onLeft);
    },
  };
}

/**
 * Splits Zeke's move tag off his answer: "[[go: Arrival]]", "[[fly: City Hall]]",
 * "[[teleport: you]]", "[[walk: you]]". "go" picks the way by distance. Only the last tag counts.
 */
export function takeWalk(answer: string): { text: string; walk: string | null; mode: TravelRequest } {
  let walk: string | null = null;
  let mode: TravelRequest = "auto";
  const text = answer
    .replace(/\[\[\s*(go|walk|fly|teleport)\s*:\s*([^\]\n]{1,80}?)\s*\]\]/gi, (_m, how: string, to: string) => {
      walk = /^(you|me|them|the person)$/i.test(to.trim()) ? "you" : to.trim();
      mode = travelMode(how);
      return "";
    })
    .replace(/[ \t]+\n/g, "\n")
    .trim();
  return { text, walk, mode };
}
