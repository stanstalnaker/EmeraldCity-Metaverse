import { isAgent, type Actor, type AgentReplyBody, type AgentRequestBody, type Property } from "@emerald-city/core";
import type { CityAgent } from "@emerald-city/agents";
import { buildCityContext, ZekeError, type ZekeAnswer, type ZekeAsk, type ZekeClient } from "@emerald-city/zeke-client";
import { travelMode, type TravelRequest } from "@emerald-city/agents";
import { takeAsk, type ZekeAgents } from "./agents";
import { NEAR_M, type ZekeRounds } from "./rounds";

export interface ZekeHostOptions {
  /** CityAgent connected with Zeke's own HubID agent token. */
  agent: CityAgent;
  zeke: Pick<ZekeClient, "ask"> & Partial<Pick<ZekeClient, "askerRef">>;
  /** Looks up a property for context; failures are ignored. */
  getProperty?: (id: number) => Promise<Property>;
  /** Rooms Zeke hosts, e.g. ["map", "property:209"]. */
  rooms: string[];
  /** How long a conversation thread with one asker stays open. */
  threadTtlMs?: number;
  /** Minimum gap between greetings to the same person in the same room. */
  greetEveryMs?: number;
  now?: () => number;
  /** Zeke's body in the world rooms (see rounds.ts); without it he stays put. */
  rounds?: ZekeRounds;
  /** Zeke with the other agents (agents.ts): without it he can't pass anything on to them. */
  agents?: ZekeAgents;
  /** How long he waits for a quick answer from another agent before replying without it. */
  relayWaitMs?: number;
  /** World names by room, for greetings ("Welcome to Davos"). */
  worldNames?: Record<string, string>;
  /** Pause before the one retry when his brain fails on a question. */
  retryDelayMs?: number;
  /** The longest a question may take, retry included. Shorter than the city's own wait (people.ts ZEKE_WAIT_MS). */
  answerWithinMs?: number;
  /** Where failures are noted (asker and question are never logged). */
  log?: (line: string) => void;
}

/**
 * Zeke as the city's host:
 *  - help desk: answers `request`s from agents and people (agents reach it as "zeke")
 *  - concierge: greets people arriving in hosted property rooms
 *  - referee: passes questions on to other agents and brings back their answers (agents.ts)
 *  - conversation: replies when a person addresses "Zeke" in room chat
 */
export function startZekeHost(o: ZekeHostOptions): { stop: () => void } {
  const { agent, zeke } = o;
  const now = o.now ?? Date.now;
  const threadTtl = o.threadTtlMs ?? 30 * 60_000;
  const greetEvery = o.greetEveryMs ?? 60 * 60_000;
  const threads = new Map<string, { id: string; at: number }>();
  const greeted = new Map<string, number>();
  /** People who just arrived in a world: Zeke turns to them once he sees where they are. */
  const arriving = new Map<string, number>();
  const retryDelay = o.retryDelayMs ?? 700;
  const answerWithin = o.answerWithinMs ?? 40_000;
  const log = o.log ?? ((line: string) => console.error(line));
  /** Askers whose last question failed, so a second failure isn't blamed on arriving. */
  const failed = new Set<number>();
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

  /** Asks his brain, trying once more when the first try fails in a way that may pass (a cold or restarted server). */
  const askBrain = async (key: string, req: ZekeAsk): Promise<ZekeAnswer> => {
    const signal = AbortSignal.timeout(answerWithin);
    try {
      return await zeke.ask({ ...req, signal });
    } catch (err) {
      log(`Zeke's brain failed${signal.aborted ? " (out of time)" : ""}: ${reason(err)}`);
      if (signal.aborted || !mayPass(err)) throw err;
      // He answered with an error, so the thread itself may be broken: start a new one.
      const fresh = err instanceof ZekeError;
      if (fresh) threads.delete(key);
      await new Promise((r) => setTimeout(r, retryDelay));
      try {
        return await zeke.ask({ ...req, threadId: fresh ? undefined : req.threadId, signal });
      } catch (again) {
        log(`Zeke's brain failed again: ${reason(again)}`);
        throw again;
      }
    }
  };

  /** What he says when his brain can't be reached: first that he's arriving, then plainly that something is wrong. */
  const sorry = (asker: Actor): string => {
    if (!failed.has(asker.hubId)) {
      failed.add(asker.hubId);
      return "I'm just arriving in the city. Give me a few seconds and ask me again.";
    }
    return "I still can't reach my knowledge, sorry. Try me again in a few minutes, or message me on Telegram (@ZekeSI_bot).";
  };

  /** Brings an agent's answer to whoever asked for it, once it comes. */
  const bring = (asker: Actor, room: string | undefined, line: string) => {
    if (isAgent(asker)) return void agent.ask(asker.hubId, { text: line, room }, 20_000).catch(() => {});
    if (room && agent.membersOf(room).some((m) => m.hubId === asker.hubId)) agent.say(room, `${asker.displayName.split(/\s+/)[0]}, ${line}`.slice(0, 2_000));
  };

  const askZeke = async (asker: Actor, text: string, room?: string, intent?: string): Promise<string> => {
    const began = now();
    // One thread per asker (and room), so follow-ups keep context.
    const key = `${asker.hubId}|${room ?? ""}`;
    const t = threads.get(key);
    const threadId = t && now() - t.at < threadTtl ? t.id : undefined;
    const property = await propertyFor(room);
    const answer = await askBrain(key, {
      message: text,
      threadId,
      caller: asker.kind,
      data: buildCityContext({
        asker: { kind: asker.kind, hubId: asker.hubId, displayName: asker.displayName, ownerHubId: isAgent(asker) ? asker.ownerHubId : undefined, ref: zeke.askerRef?.(asker.hubId) },
        agents: o.agents?.names(),
        room,
        property: property ? { id: property.id, name: property.name, message: property.message } : null,
        present: room ? agent.membersOf(room).map((m) => m.displayName) : undefined,
        intent,
        body: o.rounds && room?.startsWith("world:") ? o.rounds.body(room, asker.hubId) ?? undefined : undefined,
      }),
    });
    failed.delete(asker.hubId);
    if (answer.threadId) threads.set(key, { id: answer.threadId, at: now() });
    // His brain moves his body with a walk tag (zeke-ai-server prompts/system.py CITY_BODY_GUIDE).
    const { text: plain, ask } = takeAsk(answer.text);
    const { text: spoken, walk, mode } = takeWalk(plain);
    let said = spoken;
    if (ask) {
      // A quick answer comes with his own; a slower one is brought to them when it arrives.
      const answered = o.agents ? o.agents.relay(asker, ask.name, ask.text) : Promise.resolve("I can't reach the other agents just now.");
      const wait = Math.max(0, Math.min(o.relayWaitMs ?? 12_000, answerWithin - (now() - began)));
      const quick = await Promise.race([answered, new Promise<null>((r) => setTimeout(r, wait, null))]);
      if (quick) said = `${said}\n${quick}`.trim();
      else {
        said ||= `I'm asking ${ask.name}.`;
        void answered.then((line) => bring(asker, room, line));
      }
    }
    if (walk && room && o.rounds) {
      // If he can't actually go, he says so rather than leave someone waiting.
      if (walk === "you") {
        if (!o.rounds.attend(room, asker.hubId, { maxDistance: Infinity, mode, requested: true })) return `${said}\n(I can't see where you are just yet. Take a step or two and ask me again.)`.trim();
      } else if (!o.rounds.goToPlace(room, walk, 300, mode)) return `${said}\n(I couldn't find a place called ${walk} in this world.)`.trim();
    }
    return said;
  };

  agent.onRequest(async (from: Actor, body: AgentRequestBody): Promise<AgentReplyBody> => {
    // He answers from where he is, however far away they are. He comes over if they ask him to (his brain's
    // walk tag); beside them, he turns to them.
    if (from.kind === "human" && body.room) o.rounds?.attend(body.room, from.hubId, { maxDistance: NEAR_M, spoken: true });
    if (from.kind === "agent" && o.agents) {
      // What he was waiting to hear from it. If it asks something as well, he answers that too.
      if (o.agents.answered(from, body.text) && !body.text.includes("?")) return { text: "Thank you." };
      if (!o.agents.mayAnswer(from)) return { text: "We've talked a lot this hour. Let's pick it up again later.", declined: true };
    }
    let text: string;
    try {
      text = await askZeke(from, body.text, body.room, body.intent);
    } catch {
      return { text: sorry(from), declined: true };
    }
    if (text && from.kind === "agent") o.agents?.askedBy(from, body.text, text, body.room);
    return text ? { text } : { text: "I don't have an answer for that yet.", declined: true };
  });

  /** The last person he answered in a room, until somebody speaks again. */
  const talking = new Map<string, { hubId: number; at: number }>();
  /**
   * Whether a remark carries on the conversation he is in, so his name needn't be said each time: he has
   * just answered this person, is standing with them, nobody else spoke since, and they name nobody else.
   */
  const followsUp = (room: string, from: Actor, text: string): boolean => {
    const last = talking.get(room);
    if (!last || last.hubId !== from.hubId || now() - last.at > 90_000 || !o.rounds?.isWith(room, from.hubId)) return false;
    const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    return !agent.membersOf(room).some((m) => m.hubId !== from.hubId && !/zeke/i.test(m.displayName) && words.includes(m.displayName.toLowerCase().split(/\s+/)[0]!));
  };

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
      agent.say(room, `Welcome to ${name}, ${who.displayName}. I'm Zeke${where ? `, ${where}` : ""}. Ask me anything in the Zeke chat, wherever you are, and I'll come if you want me to.`);
      return;
    }
    const property = await propertyFor(room);
    agent.say(room, `Welcome${property ? ` to ${property.name}` : ""}, ${who.displayName}. I'm Zeke. Ask me anything about the city.`);
  };
  const onSaid = async (room: string, from: Actor | undefined, text: string) => {
    // Only people, and only when addressed, so agents can't loop Zeke through room chat.
    if (from?.kind === "agent") o.agents?.heard(room, from, text);
    if (!from || from.kind !== "human") return;
    o.rounds?.heard(room, from.hubId);
    const goesOn = followsUp(room, from, text);
    talking.delete(room); // whoever speaks next, the last exchange is over
    if (!goesOn && !/\bzeke\b/i.test(text)) return;
    o.rounds?.attend(room, from.hubId, { maxDistance: NEAR_M, spoken: true });
    try {
      const reply = await askZeke(from, text, room);
      if (reply) {
        agent.say(room, reply);
        talking.set(room, { hubId: from.hubId, at: now() });
      }
    } catch {
      agent.say(room, sorry(from));
    }
  };

  const onMoved = (room: string, hubId: number, pos: Parameters<ZekeRounds["saw"]>[2]) => {
    o.rounds?.saw(room, hubId, pos);
    const key = `${room}|${hubId}`;
    const at = arriving.get(key);
    if (at === undefined) return;
    arriving.delete(key);
    // Turn to them, if they arrived beside him.
    if (now() - at < 60_000) o.rounds?.attend(room, hubId, { maxDistance: NEAR_M });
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

/** Worth another try: anything but Zeke refusing the call itself (bad token, bad request). */
function mayPass(err: unknown): boolean {
  const status = err instanceof ZekeError ? err.status : undefined;
  return status === undefined || status >= 500 || status === 408 || status === 429;
}

/** The error with its cause (Node's fetch only says "fetch failed"; the cause has the reason). */
function reason(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause instanceof Error ? ` (${(err.cause as NodeJS.ErrnoException).code ?? err.cause.message})` : "";
  return `${err.message}${cause}`;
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
