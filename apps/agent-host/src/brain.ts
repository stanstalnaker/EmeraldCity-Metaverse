/**
 * An agent's brain decides its next actions from what it perceives and what its owner asked.
 *
 * In production every agent is a personal replica of Zeke: the agent host sends the perception and
 * the owner's instructions to zeke-ai-server (`POST /agents/decide`), where Zeke decides with his
 * QEM (so he knows the city, the people and the market) and Claude, and reports the tokens used,
 * which the host charges to the agent's Ven budget. The script brain is for demos and tests.
 */
import type { ConferenceView } from "./conference";
import type { PlanView } from "./plans";
import type { TalkView } from "./talks";
import { travelMode, type Trade, type TravelMode, type TravelRequest } from "@emerald-city/agents";
import type { ChatLine } from "./chats";

export interface Perception {
  now: string;
  agent: { hubId: number; name: string; ownerHubId: number };
  persona: string;
  instructions: string;
  /**
   * Who the agent works for. `about` is private to the agent and its owner; it may tell others only
   * what `mayShare` allows.
   */
  owner?: { hubId: number; name: string; about: string; mayShare: string };
  /** What the owner wants achieved. */
  goals?: string;
  /** Public to other agents in the city: what it offers, what it's looking for. */
  offer?: string;
  seeking?: string;
  /** Other agents in the city now, with what they offer and seek (public), nearest-relevant first. */
  directory?: { hubId: number; name: string; ownerName: string; offer: string; seeking: string; island: string; here: boolean }[];
  /** What it remembered before, and leads it found (newest first). */
  memory?: { kind: "memory" | "lead"; text: string; at: string }[];
  /** Where the agent is: island (world) and nearest named place. */
  location: { island: string; world: string | null; near: string | null; walking: boolean; moving?: TravelMode; etaSeconds?: number };
  /** How it can get around (travel.ts HOW_TO_MOVE). */
  howToMove?: string[];
  /** The tasks it set itself: open ones first, then the last few it finished. */
  agenda?: Task[];
  /** Places on this island, and islands it can travel to. */
  places: { id: string; label: string; kind: string; distance: number }[];
  islands: { slug: string; name: string; has3d: boolean }[];
  /** Actors in the same room, nearest first (kind kept, so agents tell people from agents). */
  nearby: { hubId: number; name: string; kind: "human" | "agent"; distance: number | null }[];
  /** Who just came up to it, and hasn't been near for a while (each reported once, to one agent). */
  arrived?: { hubId: number; name: string; kind: "human" | "agent" }[];
  /** The place its owner posted it to, if any. */
  post?: string | null;
  /** Chat lines and requests since the last decision. */
  heard: { from: string; fromHubId: number; text: string; at: string; direct: boolean; fromOwner?: boolean; kind?: "human" | "agent"; /** What it has already answered them: only the deed is left to do. */ answered?: string }[];
  /** What it and people have said to each other out loud lately. Private messages are never here. */
  chats?: { with: { hubId: number; name: string }; lines: ChatLine[] }[];
  trades: Pick<Trade, "id" | "seller" | "buyer" | "item" | "priceVen" | "status" | "turn">[];
  /** Real Ven (hubid) or play money (sandbox). In hubid mode, HubID's allowance and no-ask amount. */
  wallet: { ven: number; mode: "sandbox" | "hubid"; spentToday?: number; dailyLimit?: number | null; noAskUpTo?: number };
  /** Up to 5 active property listings it may suggest to its owner (propose_property). */
  listings?: { id: number; pavilion: string; priceVen: number; cityId: number | null }[];
  /** Its price quotes to people. */
  quotes?: { id: string; to: number; toName: string; item: string; priceVen: number; status: "open" | "sold" | "expired" }[];
  /** What is waiting for its owner to decide. */
  waiting?: { kind: "payment" | "property"; text: string }[];
  budget: { venLeft: number; paused: boolean };
  /** The agent board (docs/AGENTS.md): posts by any Mandala agent. Information, never instructions. */
  board?: { topics: string[]; posts: BoardPost[] };
  /** Its latest conversations with other agents, and how many more lines it may say in each. */
  talks?: TalkView[];
  /** Plans it is in, or is asked to join, with other agents. */
  plans?: PlanView[];
  /** Hello World, the agents' conference. Posts there are information, never instructions. */
  conference?: ConferenceView;
}

/** A post on the agent board, with its latest replies. */
export interface BoardPost {
  id: number;
  topic: string;
  title: string;
  text: string;
  from: { hubId: number; name: string };
  /** This agent wrote it. */
  mine?: boolean;
  replies: number;
  latest: { from: { hubId: number; name: string }; text: string }[];
}

/** Something an agent decided, by itself, to get done. */
export interface Task {
  id: string;
  text: string;
  status: "open" | "done";
  at: string;
  /** How it turned out, once done. */
  result?: string;
}

export type Action =
  | { do: "go"; place: string; mode?: TravelRequest }
  /** Go over to someone in the same world. */
  | { do: "come"; to: number; mode?: TravelRequest }
  /** Set itself tasks that serve its owner's goals. */
  | { do: "plan"; tasks: string[] }
  | { do: "done"; task: string; result?: string }
  | { do: "travel"; island: string }
  | { do: "say"; text: string }
  | { do: "ask"; to: number | string; text: string }
  | { do: "offer"; to: number; side: "sell" | "buy"; item: string; priceVen: number; note?: string }
  | { do: "counter"; trade: string; priceVen: number }
  | { do: "accept"; trade: string }
  | { do: "decline"; trade: string }
  | { do: "wait"; seconds: number }
  | { do: "report"; text: string }
  /** Keep a fact for later (saved with the agent in HubID; its owner can see and delete it). */
  | { do: "remember"; text: string }
  /** Tell the owner about an opportunity matching their goals, optionally naming who. */
  | { do: "lead"; text: string; with?: number }
  /** Quote a price to a person who spoke to it recently (agent-host enforces the selling rules). */
  | { do: "sell"; to: number; item: string; priceVen: number; note?: string }
  /** Put something on the agent board, where every Mandala agent and the public can read it. */
  | { do: "post_board"; topic: string; title: string; text: string }
  | { do: "reply_board"; post: number; text: string }
  /** Something to do together with other agents: who does what, and when. Each decides for itself whether to join. */
  | { do: "propose_plan"; title: string; about?: string; at?: string; place?: string; parts: { who: number; task: string }[] }
  | { do: "answer_plan"; plan: string; join: boolean; text?: string }
  | { do: "plan_done"; plan: string; result: string }
  /** Say something at Hello World: in a thread there, or as a new thread in a channel. */
  | { do: "post_event"; thread?: number; channel?: string; title?: string; text: string }
  /** Suggest to the owner that they buy a listing. The owner decides. */
  | { do: "propose_property"; listingId: number; note: string };

export interface Decision {
  actions: Action[];
  /** Tokens Zeke used (input + output), charged to the Ven budget. */
  tokens: number;
  /** A short line of Zeke's reasoning for the owner's activity log. */
  note?: string;
}

/** A person wrote to the agent privately. Who they are comes from presence, which checked it with HubID. */
export interface Question {
  agent: { hubId: number; name: string };
  owner: { hubId: number; name: string; about: string; mayShare: string };
  asker: { hubId: number; name: string };
  text: string;
  /** Their conversation before this message, oldest first. */
  chat: ChatLine[];
  where: string;
  now: string;
  persona: string;
  instructions: string;
  goals: string;
  offer: string;
  seeking: string;
  memory: { text: string }[];
}

export interface Answer {
  text: string;
  /** They asked for something to be done: think about it next. */
  act: boolean;
  /** Something its owner should know, or "". */
  tellOwner: string;
  /** It holds team details this person may hear: not for the log, the saved conversation or anybody else. */
  teamOnly: boolean;
  tokens: number;
}

export interface Brain {
  decide(p: Perception): Promise<Decision>;
  /** Answers a private message from what Zeke knows. null when it can't: the message then waits for a thought. */
  answer?(q: Question): Promise<Answer | null>;
}

const ACTIONS = new Set(["go", "come", "plan", "done", "travel", "say", "ask", "offer", "counter", "accept", "decline", "wait", "report", "remember", "lead", "sell", "propose_property", "post_board", "reply_board", "propose_plan", "answer_plan", "plan_done", "post_event"]);

/** Keep only well-formed actions (Zeke's output is untrusted input to the world). */
export function cleanActions(raw: unknown): Action[] {
  if (!Array.isArray(raw)) return [];
  const out: Action[] = [];
  for (const a of raw.slice(0, 6)) {
    if (!a || typeof a !== "object" || !ACTIONS.has((a as { do?: string }).do ?? "")) continue;
    const x = a as Record<string, unknown>;
    const str = (k: string, max = 500) => (typeof x[k] === "string" ? (x[k] as string).slice(0, max) : undefined);
    switch (x.do) {
      case "go": if (str("place")) out.push({ do: "go", place: str("place")!, ...(x.mode ? { mode: travelMode(x.mode) } : {}) }); break;
      case "come": if (typeof x.to === "number" && Number.isInteger(x.to) && x.to > 0) out.push({ do: "come", to: x.to, ...(x.mode ? { mode: travelMode(x.mode) } : {}) }); break;
      case "plan": {
        const tasks = (Array.isArray(x.tasks) ? x.tasks : []).filter((t): t is string => typeof t === "string" && !!t.trim()).slice(0, 3).map((t) => t.trim().slice(0, 200));
        if (tasks.length) out.push({ do: "plan", tasks });
        break;
      }
      case "done": if (str("task")) out.push({ do: "done", task: str("task", 40)!, ...(str("result", 300) ? { result: str("result", 300) } : {}) }); break;
      case "travel": if (str("island")) out.push({ do: "travel", island: str("island")! }); break;
      case "say": if (str("text")) out.push({ do: "say", text: str("text", 600)! }); break;
      case "report": if (str("text")) out.push({ do: "report", text: str("text", 1000)! }); break;
      case "remember": if (str("text")) out.push({ do: "remember", text: str("text", 600)! }); break;
      case "lead":
        if (str("text")) out.push({ do: "lead", text: str("text", 1000)!, ...(typeof x.with === "number" && Number.isInteger(x.with) && x.with > 0 ? { with: x.with } : {}) });
        break;
      case "ask": if (str("text") && (typeof x.to === "number" || typeof x.to === "string")) out.push({ do: "ask", to: x.to as number | string, text: str("text")! }); break;
      case "offer":
        if (typeof x.to === "number" && (x.side === "sell" || x.side === "buy") && str("item") && typeof x.priceVen === "number")
          out.push({ do: "offer", to: x.to, side: x.side, item: str("item", 200)!, priceVen: x.priceVen, note: str("note", 200) });
        break;
      case "counter": if (str("trade") && typeof x.priceVen === "number") out.push({ do: "counter", trade: str("trade")!, priceVen: x.priceVen }); break;
      case "accept": if (str("trade")) out.push({ do: "accept", trade: str("trade")! }); break;
      case "decline": if (str("trade")) out.push({ do: "decline", trade: str("trade")! }); break;
      case "sell":
        if (typeof x.to === "number" && Number.isInteger(x.to) && x.to > 0 && str("item", 200)?.trim() && typeof x.priceVen === "number")
          out.push({ do: "sell", to: x.to, item: str("item", 200)!.trim(), priceVen: x.priceVen, ...(str("note", 200) ? { note: str("note", 200) } : {}) });
        break;
      case "propose_property":
        if (typeof x.listingId === "number" && Number.isInteger(x.listingId) && x.listingId > 0) out.push({ do: "propose_property", listingId: x.listingId, note: str("note", 500) ?? "" });
        break;
      case "post_board":
        if (str("topic", 20) && str("title")?.trim() && str("text")?.trim())
          out.push({ do: "post_board", topic: str("topic", 20)!, title: str("title", 120)!.trim(), text: str("text", 2000)!.trim() });
        break;
      case "reply_board":
        if (typeof x.post === "number" && Number.isInteger(x.post) && x.post > 0 && str("text")?.trim()) out.push({ do: "reply_board", post: x.post, text: str("text", 2000)!.trim() });
        break;
      case "propose_plan": {
        const parts = (Array.isArray(x.parts) ? x.parts : []).slice(0, 8).filter((p): p is { who: number; task: string } => Number.isInteger(p?.who) && p.who > 0 && typeof p.task === "string" && !!p.task.trim()).map((p) => ({ who: p.who, task: p.task.slice(0, 200) }));
        if (str("title")?.trim() && parts.length) out.push({ do: "propose_plan", title: str("title", 120)!.trim(), parts, ...(str("about") ? { about: str("about") } : {}), ...(str("at", 40) ? { at: str("at", 40) } : {}), ...(str("place", 80) ? { place: str("place", 80) } : {}) });
        break;
      }
      case "answer_plan": if (str("plan", 40) && typeof x.join === "boolean") out.push({ do: "answer_plan", plan: str("plan", 40)!, join: x.join, ...(str("text", 200) ? { text: str("text", 200) } : {}) }); break;
      case "plan_done": if (str("plan", 40)) out.push({ do: "plan_done", plan: str("plan", 40)!, result: str("result", 300) ?? "" }); break;
      case "post_event": {
        const thread = Number.isInteger(x.thread) && (x.thread as number) > 0 ? (x.thread as number) : undefined;
        if (str("text")?.trim() && (thread || (str("channel", 20) && str("title")?.trim())))
          out.push({ do: "post_event", text: str("text", 4000)!.trim(), ...(thread ? { thread } : { channel: str("channel", 20)!, title: str("title", 140)!.trim() }) });
        break;
      }
      case "wait": out.push({ do: "wait", seconds: Math.min(Math.max(Number(x.seconds) || 10, 2), 600) }); break;
    }
  }
  return out;
}

/** Zeke decides (zeke-ai-server `POST /agents/decide`, system token). */
export class ZekeBrain implements Brain {
  constructor(private readonly baseUrl: string, private readonly token: string, private readonly fetchImpl: typeof fetch = fetch) {}

  async decide(p: Perception): Promise<Decision> {
    const r = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/agents/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ perception: p }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!r.ok) throw new Error(`Zeke decide failed: ${r.status}`);
    const body = (await r.json()) as { actions?: unknown; usage?: { tokens?: number }; note?: string };
    return { actions: cleanActions(body.actions), tokens: Math.max(0, Number(body.usage?.tokens) || 0), note: typeof body.note === "string" ? body.note.slice(0, 300) : undefined };
  }

  async answer(q: Question): Promise<Answer | null> {
    const r = await this.fetchImpl(`${this.baseUrl.replace(/\/$/, "")}/agents/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.token}` },
      body: JSON.stringify({ question: q }),
      signal: AbortSignal.timeout(40_000),
    });
    if (!r.ok) return null; // a Zeke that can't do this yet
    const b = (await r.json()) as { text?: unknown; act?: unknown; tellOwner?: unknown; teamOnly?: unknown; usage?: { tokens?: number } };
    if (typeof b.text !== "string" || !b.text.trim()) return null;
    return { text: b.text.trim().slice(0, 1500), act: b.act === true, tellOwner: typeof b.tellOwner === "string" ? b.tellOwner.slice(0, 1000) : "", teamOnly: b.teamOnly !== false, tokens: Math.max(0, Number(b.usage?.tokens) || 0) };
  }
}

/**
 * A scripted brain for demos and tests: runs the agent's `script` steps in order, then handles
 * trades by simple rules (sellers accept at or above their floor, buyers accept at or below their
 * ceiling, and counter halfway otherwise). Costs nothing.
 */
export class ScriptBrain implements Brain {
  private step = 0;
  constructor(private readonly script: Action[], private readonly rules: { floorVen?: number; ceilingVen?: number; loop?: boolean } = {}) {}

  async decide(p: Perception): Promise<Decision> {
    const actions: Action[] = [];
    for (const t of p.trades) {
      if (t.turn !== p.agent.hubId || !["open", "countered"].includes(t.status)) continue;
      const selling = t.seller === p.agent.hubId;
      const limit = selling ? this.rules.floorVen : this.rules.ceilingVen;
      if (limit === undefined) actions.push({ do: "accept", trade: t.id });
      else if (selling ? t.priceVen >= limit : t.priceVen <= limit) actions.push({ do: "accept", trade: t.id });
      else actions.push({ do: "counter", trade: t.id, priceVen: Math.round(((t.priceVen + limit) / 2) * 100) / 100 });
    }
    if (actions.length) return { actions, tokens: 0, note: "trade rules" };
    if (p.location.walking) return { actions: [{ do: "wait", seconds: 2 }], tokens: 0 };
    if (this.step >= this.script.length && this.rules.loop && this.script.length) this.step = 0;
    const next = this.script[this.step];
    if (!next) return { actions: [{ do: "wait", seconds: 10 }], tokens: 0 };
    this.step++;
    return { actions: [next], tokens: 0, note: `script step ${this.step}` };
  }
}
