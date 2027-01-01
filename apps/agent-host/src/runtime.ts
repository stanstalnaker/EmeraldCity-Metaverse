/**
 * One Mandala agent living in the worlds: connected to presence as its own HubID agent, walking the
 * streets of its island, travelling between islands (through portals where there are some), talking,
 * asking, and trading in Ven, all decided by its brain (a personal Zeke) within its owner's
 * instructions, token allowance and Ven.
 *
 * With real Ven (ledger "hubid", docs/AGENT-AUTONOMY.md) HubID decides every payment: a payment above
 * the no-ask amount waits for the owner (the trade is held as "awaiting_owner" and polled), thinking is
 * charged to Zeke's treasury in batches, and the agent may quote prices to people who spoke to it
 * (never pushily) and suggest property to its owner, who always decides.
 */
import { randomUUID } from "node:crypto";
import { CityAgent, findByName, findPlace, type AvatarBody, type BodyResult, type BodyState, HOW_TO_MOVE, indoorMode, Journey, modeToPerson, sensibleMode, shortOf, travelVerb, TRADE_INTENTS, TradeDesk, validVen, type TravelRequest, type Ledger, type Trade, type TradeIntent } from "@emerald-city/agents";
import type { Actor, AgentReplyBody, AgentRequestBody } from "@emerald-city/core";
import type { Atlas, WorldInfo } from "./atlas";
import type { Action, Brain, Perception, Task } from "./brain";
import type { Greeters } from "./greeters";
import { Chats } from "./chats";
import { IDLE_SHARE, idleWaitMs } from "./pace";
import { CityHostError, type Approval, type Received, type SpendHost } from "./hubid";
import { BOARD_LIMITS, BOARD_TOPICS, type Board } from "./board";
import type { Conference } from "./conference";
import { PlanError, type Plan, type Plans } from "./plans";
import type { HostState } from "./state";
import { Talks } from "./talks";
import { HubIdLedger, plainReason, SpendError } from "./ledger";

export interface AgentDef {
  hubId: number;
  /** Presence token for the agent's own HubID sub-profile (never its owner's). */
  token: string;
  ownerHubId: number;
  name: string;
  /** Who this Zeke replica is for its owner: tone, role, what it knows to care about. */
  persona: string;
  /** The owner's standing instructions, in plain language. Owners change these at any time. */
  instructions: string;
  /** Island it starts on (slug), and optionally a place there. */
  island: string;
  place?: string;
  /** Tokens per day it may spend thinking before it asks for a top-up. */
  tokensPerDay: number;
  /** Ven per 1,000 tokens, paid from the agent's wallet to Zeke's treasury. */
  venPer1kTokens: number;
  /** Largest single payment it may make without its owner's approval (Ven). */
  maxAutoPayVen: number;
  /** Seconds between decisions when nothing happens. */
  decideEverySec?: number;
  /** Walking pace, m/s (default 1.4, a person's pace). */
  walkSpeed?: number;
  /** From the owner's brief (HubID). Private to the agent and its owner, except `mayShare`. */
  ownerName?: string;
  aboutOwner?: string;
  mayShare?: string;
  goals?: string;
  /** Public to other agents in the city. */
  offer?: string;
  seeking?: string;
}

/** The parts of an agent's definition its owner can change while it runs. */
export type BriefUpdate = Partial<Pick<AgentDef, "name" | "ownerName" | "aboutOwner" | "mayShare" | "goals" | "instructions" | "offer" | "seeking" | "tokensPerDay" | "maxAutoPayVen" | "island" | "place">>;

export type DirectoryEntry = NonNullable<Perception["directory"]>[number];
export type MemoryEntry = NonNullable<Perception["memory"]>[number];

/** Where an agent's reports, memories and leads are kept for its owner (HubID notes). */
export interface NoteSink {
  save(agent: AgentDef, kind: "report" | "memory" | "lead", text: string): Promise<void>;
}

export interface ActivityEntry {
  at: string;
  kind: "decided" | "moved" | "travelled" | "said" | "heard" | "trade" | "paid" | "sold" | "paused" | "topup" | "report" | "plan" | "error";
  text: string;
}

export interface RuntimeDeps {
  atlas: Atlas;
  brain: Brain;
  ledger: Ledger;
  presenceUrl: string;
  /** Zeke's treasury account (thinking is paid to Zeke). */
  zekeTreasury: number;
  /** Ask the owner to approve a payment over the agent's limit (Telegram, the 3D panel). */
  askOwner?: (agent: AgentDef, what: string) => Promise<boolean>;
  /** Other agents in the city (public offer/seeking), for finding who can help. */
  directory?: (self: AgentRuntime) => DirectoryEntry[];
  /** How long a private question waits for its answer (tests shorten it). */
  answerWithinMs?: number;
  /** Shared by all agents: which one greets someone who arrives. */
  greeters?: Greeters;
  /** Keeps reports, memories and leads for the owner. */
  notes?: NoteSink;
  /** HubID's city routes for real Ven: payments received (selling) and property proposals. */
  spend?: Pick<SpendHost, "received" | "proposeProperty">;
  /** The agent board (shared copy; HubID keeps it). */
  board?: Board;
  /** Active property listings (shared cache; the runtime asks at most every 10 minutes). */
  listings?: () => Promise<ListingView[]>;
  /** Plans agents make together (one copy for the host). */
  plans?: Plans;
  /** The agents' names, for plans: only agents this host runs can be asked. */
  agentName?: (hubId: number) => string | null;
  /** Hello World, the agents' conference. */
  conference?: Conference;
  /** Its tasks and conversations, kept across restarts. */
  state?: HostState;
  now?: () => number;
}

export type ListingView = NonNullable<Perception["listings"]>[number];

/** A price an agent quoted to a person (selling to people, docs/AGENT-AUTONOMY.md). */
export interface Quote {
  id: string;
  to: number;
  toName: string;
  item: string;
  priceVen: number;
  note?: string;
  status: "open" | "sold" | "expired";
  createdAt: number;
  expiresAt: number;
  txnId?: string;
}

/** Selling to people: only to someone who spoke to the agent lately, one open quote each, a few a day. */
export const SELLING = { spokeWithinMs: 10 * 60_000, quotesPerPersonPerDay: 3, quoteTtlMs: 15 * 60_000, clockSkewMs: 60_000 } as const;
/** Thinking is charged in batches: when this much is owed, or this often. */
export const THINKING_BATCH = { minVen: 0.5, everyMs: 10 * 60_000, maxVen: 50 } as const;
const PROPOSALS_PER_DAY = 3;
const APPROVAL_POLL_MS = 30_000;
const LISTINGS_EVERY_MS = 10 * 60_000;

export const PAUSE = {
  outOfVen: "Out of Ven. Add Ven on hubculture.city/my-agents to keep going.",
  allowance: "Reached today's Ven allowance.",
  spendingPaused: "Spending is paused by Hub Culture.",
  spendingOff: "My spending is switched off, so I can't pay to think. My owner can switch it on at hubculture.city/my-agents.",
} as const;

const MY_AGENTS = "hubculture.city/my-agents";
const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const fmtVen = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const round2 = (n: number) => Math.round(n * 100) / 100;

interface DayStats {
  day: string;
  spentTrades: number;
  spentThinking: number;
  earnedSales: number;
  earnedTrades: number;
}

/** At most this many notes to the owner per hour, so a chatty brain can't flood them. */
const NOTES_PER_HOUR = 30;

/** Open self-set tasks at a time, so an agent finishes things rather than listing them. */
const MAX_OPEN_TASKS = 5;

/** Someone this close has come to the agent; they count as new again after this long away. */
const NEAR_M = 40;
const NEW_AGAIN_MS = { human: 30 * 60_000, agent: 6 * 3_600_000 } as const;
/** They must still be there after a moment, so people passing overhead don't count. */
const SETTLE_MS = 2_000;
/** Thoughts it may have in a row to follow through (it got there, it was answered) before it rests. */
const FOLLOW_UPS = 3;
/** Left alone this long away from its post, it goes back. */
const BACK_TO_POST_MS = 5 * 60_000;
/** Between a few steps around where it stands, so it looks alive. These cost nothing. */
const STROLL_MS = { from: 45_000, spread: 75_000 } as const;
const STROLL_M = 5;

/** Somebody waiting for a private answer; null tells them it will come later. */
interface Asker { from: number; tell: (text: string | null) => void }

/** Note the same connection trouble again only after this long. */
const TROUBLE_AGAIN_MS = 10 * 60_000;
const TICK_MS = 200;
/** How long somebody who writes to it privately waits for the answer. Shorter than the city's own wait (direct.ts). */
const ANSWER_WITHIN_MS = 45_000;
const ARRIVE_RADIUS = 6;
/** How long it may go on with something a person asked for, out of what is kept for people. */
const FOR_PEOPLE_MS = 10 * 60_000;
const SAVING_MS = 10 * 60_000;
/** Words said out loud are remembered this long. */
const ALOUD_MS = 6 * 3_600_000;

export class AgentRuntime {
  readonly agent: CityAgent;
  readonly desk: TradeDesk;
  readonly activity: ActivityEntry[] = [];
  /** What it remembered and the leads it found (newest first), from HubID and this run. */
  memory: MemoryEntry[] = [];
  private noteTimes: number[] = [];
  private island: string;
  private world: WorldInfo | null;
  private x = 0;
  private z = 0;
  private heading = 0;
  private trip: Journey | null = null;
  private lift = 0;
  /** The person it is going to, so it can re-aim if they move on. */
  private toPerson: { hubId: number; mode: TravelRequest; aimedAt: number } | null = null;
  /** Tasks it set itself. */
  agenda: Task[] = [];
  /** What it and other agents said to each other. */
  readonly talks: Talks;
  /** What it and each person said: in private (kept across restarts), and out loud. */
  private readonly chats: Chats;
  private readonly aloud: Chats;
  /** People it is answering now, one message at a time each. */
  private replying = new Map<number, Promise<unknown>>();
  /** People who spoke to it out loud, in the thought it is acting on now. */
  private facing: { hubId: number; name: string }[] = [];
  /** Until then it may use what is kept for people: it is doing something for one. */
  private forPeople = 0;
  /** Agents who wrote to it privately and haven't been answered. */
  private owed = new Map<number, string>();
  private taskSeq = 0;
  private pendingTravel: string | null = null;
  private heard: Perception["heard"] = [];
  /** People who wrote to it privately and wait for its answer, first come first served. */
  private asking: Asker[] = [];
  /** It has stopped thinking for itself today, to have some left when somebody comes. */
  private saving = false;
  /** How many times running it failed to think. */
  private stumbles = 0;
  /** When it last said out loud that it is resting. */
  private saidResting = -Infinity;
  /** Those of them whose message is in the thought it is acting on now. */
  private answering: Asker[] = [];
  private owing = new Map<number, string>();
  private positions = new Map<number, { x: number; z: number }>();
  private nextDecision = 0;
  /** When each person or agent was last near, and who came up and is still to be greeted. */
  private lastNear = new Map<number, number>();
  private coming = new Map<number, number>();
  private arrived: NonNullable<Perception["arrived"]> = [];
  private followUps = 0;
  /** Something asked for the next thought, so a "wait" must not put it off. */
  private due = false;
  private nearCheck = 0;
  /** Running average, to spread thinking over the day. */
  private perThought = 4000;
  private lastBusy = 0;
  private anchor: { x: number; z: number } | null = null;
  private strolling = false;
  private nextStroll = 0;
  private toldPause = "";
  private thinking = false;
  private tokensToday = 0;
  private tokenDay = "";
  private extraTokens = 0;
  /** What was in its wallet when it reached today's limit: Ven that comes in after that buys more thinking. */
  private restedWith: number | null = null;
  paused: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastMove = 0;
  private now: () => number;
  /** Real Ven: thinking owed to Zeke's treasury and not yet charged, and the batch being charged. */
  private owedVen = 0;
  private owedTokens = 0;
  private owedSince = 0;
  private thinkBatch: { key: string; amount: number; tokens: number } | null = null;
  private batchSeq = 0;
  private readonly runId = randomUUID().slice(0, 8);
  private nextApprovalPoll = 0;
  private polling = false;
  /** People and agents who spoke to it, with when (for the selling rules). */
  private spoke = new Map<number, { at: number; name: string; kind: "human" | "agent" }>();
  readonly quotes: Quote[] = [];
  private usedTxns = new Set<string>();
  private paying = new Set<string>();
  private listingsView: ListingView[] = [];
  private listingsAt = -Infinity;
  /** When this agent wrote on the board, in the last day. */
  private boardWrites: { at: number; reply: boolean }[] = [];
  private proposals: { at: number; text: string }[] = [];
  private stats: DayStats;
  /** The last connection trouble noted, so one that repeats every few seconds doesn't fill the log. */
  private trouble: { why: string; at: number } | null = null;

  constructor(public def: AgentDef, private readonly deps: RuntimeDeps) {
    this.now = deps.now ?? Date.now;
    const kept = deps.state?.agent(def.ownerHubId, def.hubId);
    this.agenda = kept?.agenda ?? [];
    this.taskSeq = Math.max(0, ...this.agenda.map((t) => Number(t.id.slice(1)) || 0));
    this.talks = new Talks(this.now, kept?.talks, () => this.saveState());
    this.chats = new Chats(this.now, kept?.chats, () => this.saveState());
    this.aloud = new Chats(this.now);
    this.agent = new CityAgent({ presenceUrl: deps.presenceUrl, token: def.token });
    this.desk = new TradeDesk(def.hubId, deps.ledger, (payer, amount, trade) => this.guardPayment(payer, amount, trade));
    this.island = def.island;
    this.world = this.worldOf(def.island);
    this.placeAt(def.place);
    this.stats = { day: utcDay(this.now()), spentTrades: 0, spentThinking: 0, earnedSales: 0, earnedTrades: 0 };
  }

  /** The real-Ven ledger, when this agent spends real Ven. */
  private get hub(): HubIdLedger | null {
    return this.deps.ledger instanceof HubIdLedger ? this.deps.ledger : null;
  }

  start() {
    const a = this.agent;
    a.on("ready", () => {
      a.join(this.room);
      this.publish(true);
      this.log("moved", `Arrived on ${this.islandName}${this.nearName ? `, at ${this.nearName}` : ""}`);
    });
    a.on("moved", (room, hubId, pos) => {
      if (room !== this.room || !pos.local || hubId === this.def.hubId) return;
      this.positions.set(hubId, { x: pos.local.x, z: pos.local.z });
      this.noticed(hubId);
    });
    a.on("left", (room, hubId) => {
      if (room !== this.room) return;
      this.positions.delete(hubId);
      this.coming.delete(hubId);
    });
    a.on("said", (room, who, text) => {
      if (room !== this.room || !who || who.hubId === this.def.hubId) return;
      const direct = text.toLowerCase().includes(this.def.name.toLowerCase().split(" ")[0]!);
      this.hear(who.displayName, who.hubId, text, direct, false, who.kind);
      if (direct && who.kind === "human") this.aloud.add(who.hubId, who.displayName, "them", text);
      // Two agents must not talk each other into the night.
      if (direct && (!this.isPeer(who) || this.talks.heard(who.hubId, who.displayName, text))) this.soon();
      // Spoken to while it can't think: say so, now and then, rather than stand there silent.
      if (direct && this.paused && who.kind === "human" && this.now() - this.saidResting > 5 * 60_000) {
        this.saidResting = this.now();
        this.agent.say(room, this.resting(false));
      }
    });
    // Someone left before our answer, or presence is restarting (the agent reconnects by itself): note it and carry on.
    a.on("error", (code, message) => {
      const why = message || code, t = this.now();
      if (this.trouble?.why === why && t - this.trouble.at < TROUBLE_AGAIN_MS) return;
      this.trouble = { why, at: t };
      this.log("error", `City connection: ${why}`);
    });
    a.onRequest((from, body) => this.onRequest(from, body));
    a.connect();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    return this;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.agent.close();
    void this.flushThinking(true); // charge what's owed (best effort)
  }

  // ---- owner controls (the instructions API, Telegram, the 3D panel)

  setInstructions(text: string) {
    this.def.instructions = text.slice(0, 4000);
    this.log("decided", "Instructions updated by owner");
    this.soon();
  }

  /** The owner changed the brief (on hubculture.com, Telegram or in the city). */
  updateBrief(u: BriefUpdate) {
    const changed = (Object.keys(u) as (keyof BriefUpdate)[]).filter((k) => u[k] !== undefined && u[k] !== this.def[k]);
    if (!changed.length) return;
    const world = this.def.island;
    Object.assign(this.def, Object.fromEntries(changed.map((k) => [k, u[k]])));
    // A new post: go there now. (Its owner moved it; where it wandered to since doesn't matter.)
    if (this.def.island !== world && this.def.island !== this.island) this.switchIsland(this.def.island);
    else if (changed.includes("place") && this.def.place) this.go(this.def.place);
    this.log("decided", `Brief updated by owner (${changed.join(", ")})`);
    this.soon();
  }

  /** A message from the owner ("tell Nova to …"): heard first, acted on next. */
  ownerSays(text: string) {
    this.talks.renew(); // it may well be "go on, ask them"
    this.hear(this.def.ownerName || "Your owner", this.def.ownerHubId, text, true, true, "human");
    this.soon();
  }

  /** A new session token for presence (used from the next reconnect). */
  renewToken(token: string) {
    this.def.token = token;
    this.agent.setToken(token);
  }

  get islandSlug() {
    return this.island;
  }

  /** The Ven gateway: the owner adds Ven to the wallet and buys more thinking for today. */
  async topUp(ven: number, extraTokens = 0) {
    const l = this.deps.ledger as Ledger & { credit?: (id: number, v: number, memo?: string) => void };
    if (ven > 0) {
      if (!l.credit) throw new Error("top-ups on HubID go through the owner's Ven transfer to the agent");
      l.credit(this.def.hubId, ven, "Ven gateway top-up");
    }
    if (extraTokens > 0) this.extraTokens += extraTokens;
    this.paused = null;
    this.log("topup", `Topped up${ven > 0 ? ` ${ven.toFixed(2)} Ven` : ""}${extraTokens > 0 ? ` and ${extraTokens} tokens` : ""}`);
    this.soon();
  }

  async status() {
    return {
      hubId: this.def.hubId, name: this.def.name, ownerHubId: this.def.ownerHubId, island: this.island, near: this.nearName,
      position: this.world ? { x: Math.round(this.x), z: Math.round(this.z) } : null, walking: !!this.trip, agenda: this.agenda, plans: this.deps.plans?.of(this.def.hubId) ?? [], talks: this.talks.view(),
      paused: this.paused, tokensToday: this.tokensToday, tokensPerDay: this.def.tokensPerDay + this.extraTokens,
      ven: await this.deps.ledger.balance(this.def.hubId), ledger: this.deps.ledger.mode,
      instructions: this.def.instructions, goals: this.def.goals ?? "", offer: this.def.offer ?? "", seeking: this.def.seeking ?? "",
      memory: this.memory.slice(0, 10), trades: [...this.desk.trades.values()].slice(-20),
      quotes: this.quotes.slice(-20).map(({ id, toName, item, priceVen, status }) => ({ id, toName, item, priceVen, status })),
    };
  }

  // ---- the loop

  private async tick() {
    const t = this.now();
    if (this.trip && this.toPerson) {
      const at = this.positions.get(this.toPerson.hubId);
      if (at && Math.hypot(at.x - this.trip.to[0], at.z - this.trip.to[1]) > 8 && t - this.toPerson.aimedAt > 2000) this.headFor(this.toPerson.hubId, this.toPerson.mode);
    }
    if (this.trip) {
      const teleport = this.trip.mode === "teleport";
      const p = this.trip.step(TICK_MS / 1000);
      this.x = p.x;
      this.z = p.z;
      this.lift = p.lift;
      if (!teleport) this.heading = p.heading;
      if (p.done && this.strolling) {
        this.trip = null;
        this.strolling = false;
      } else if (p.done) {
        this.trip = null;
        this.toPerson = null;
        this.anchor = { x: this.x, z: this.z };
        this.log("moved", `At ${this.nearName ?? "the destination"}`);
        if (this.pendingTravel) {
          const dest = this.pendingTravel;
          this.pendingTravel = null;
          this.switchIsland(dest);
        }
        this.followUp();
      }
      if (t - this.lastMove > 250 || p.done) this.publish();
    }
    this.dailySummary();
    if (t >= this.nextApprovalPoll && !this.polling && this.desk.awaiting().length) {
      this.nextApprovalPoll = t + APPROVAL_POLL_MS;
      void this.pollApprovals();
    }
    this.greetArrivals(t);
    this.idleAbout(t);
    const call = !this.thinking && !this.paused && this.agent.identity ? this.deps.conference?.calls(this.def.hubId) : null;
    if (call) {
      this.hear("Hello World", 0, call, true);
      this.soon();
    }
    // On a trip it finishes the trip first (thinking costs Ven, and second thoughts would divert it),
    // unless someone speaks to it.
    if (t >= this.nextDecision && !this.thinking && (!this.trip || this.strolling || this.arrived.length || this.heard.some((h) => h.direct))) await this.think();
  }

  /** Someone moved: have they come up to it? */
  private noticed(hubId: number) {
    const at = this.positions.get(hubId)!;
    if (Math.hypot(at.x - this.x, at.z - this.z) > NEAR_M) return void this.coming.delete(hubId);
    const t = this.now(), before = this.lastNear.get(hubId);
    const kind = this.agent.membersOf(this.room).find((m) => m.hubId === hubId)?.kind;
    if (!kind) return;
    if (hubId === this.deps.zekeTreasury) return; // Zeke is on his rounds all day
    if (this.coming.has(hubId)) return;
    this.lastNear.set(hubId, t);
    // On its way somewhere, it is the one passing by.
    if (this.trip && !this.strolling) return;
    if (before === undefined || t - before > NEW_AGAIN_MS[kind]) this.coming.set(hubId, t);
  }

  /** Those who came and stayed a moment: think about them now, if it is this agent's turn to greet. */
  private greetArrivals(t: number) {
    // Whoever is still beside it, even standing still, isn't new when they next move.
    if (t - this.nearCheck > 5_000) {
      this.nearCheck = t;
      for (const [id, p] of this.positions)
        if (this.lastNear.has(id) && !this.coming.has(id) && Math.hypot(p.x - this.x, p.z - this.z) <= NEAR_M) this.lastNear.set(id, t);
    }
    for (const [hubId, since] of this.coming) {
      if (t - since < SETTLE_MS) continue;
      this.coming.delete(hubId);
      const at = this.positions.get(hubId), who = this.agent.membersOf(this.room).find((m) => m.hubId === hubId);
      if (!at || !who || Math.hypot(at.x - this.x, at.z - this.z) > NEAR_M) continue;
      if (this.deps.greeters && !this.deps.greeters.claim(this.room, this.def.hubId, hubId, who.kind)) continue;
      this.arrived.push({ hubId, name: who.displayName, kind: who.kind });
      this.log("heard", `${who.displayName}${who.kind === "agent" ? " (agent)" : ""} arrived`);
      this.soon();
    }
  }

  /** With nothing to do it goes back to its post, or takes a few steps. No thinking, so no cost. */
  private idleAbout(t: number) {
    if (this.trip || this.thinking || !this.world || !this.agent.identity) return;
    const post = this.def.place && this.island === this.def.island ? findPlace(this.world.places, this.def.place) : undefined;
    if (t - this.lastBusy > BACK_TO_POST_MS) {
      if (this.def.place && this.island !== this.def.island) return this.travel(this.def.island);
      if (post && Math.hypot(post.x - this.x, post.z - this.z) > NEAR_M) return this.go(post.id);
    }
    if (t < this.nextStroll) return;
    const first = this.nextStroll === 0;
    this.nextStroll = t + STROLL_MS.from + Math.random() * STROLL_MS.spread;
    // Stand still for company.
    if (first || [...this.positions.values()].some((p) => Math.hypot(p.x - this.x, p.z - this.z) < 10)) return;
    this.anchor ??= { x: this.x, z: this.z };
    const a = Math.random() * 2 * Math.PI, d = STROLL_M * Math.sqrt(Math.random());
    this.trip = this.journey([this.anchor.x + Math.cos(a) * d, this.anchor.z + Math.sin(a) * d], "walk");
    this.strolling = true;
  }

  /** One decision now (the loop calls this; tests too). */
  decideNow() {
    return this.think();
  }

  private async think() {
    this.thinking = true;
    try {
      const able = await this.able();
      if (!able) return;
      const { ven, allowance } = able;
      // What is left after IDLE_SHARE is for people: other agents and its own errands wait for tomorrow.
      // (Not once somebody has paid for more today: that was to see it go on.)
      if (this.wantedByPeople()) this.forPeople = this.now() + FOR_PEOPLE_MS;
      if (!this.extraTokens && this.now() > this.forPeople && this.tokensToday >= allowance * IDLE_SHARE) {
        if (!this.saving) this.log("decided", "Keeping the rest of today's thinking for people");
        this.saving = true;
        this.due = false;
        this.nextDecision = this.now() + SAVING_MS;
        return;
      }
      this.saving = false;

      const seen = await this.perceive(ven);
      if (!this.due) this.followUps = 0; // an idle thought starts afresh
      this.due = false;
      // What arrives while it thinks waits for the next thought.
      const heard = this.heard, arrived = this.arrived;
      this.heard = [];
      this.arrived = [];
      if (heard.length || arrived.length) this.lastBusy = this.now();
      const asking = this.asking;
      this.asking = [];
      const owed = this.owed;
      this.owed = new Map();
      this.nextDecision = Infinity;
      const d = await this.deps.brain.decide(seen).catch((e) => {
        this.heard = [...heard, ...this.heard];
        this.arrived = [...arrived, ...this.arrived];
        this.asking = [...asking, ...this.asking];
        this.owed = new Map([...owed, ...this.owed]);
        throw e;
      });
      let after: string | null = null;
      if (d.tokens > 0) {
        this.perThought = this.perThought * 0.7 + d.tokens * 0.3;
        after = await this.charge(d.tokens, ven);
      }
      if (d.note) this.log("decided", d.note);
      // Rest until something happens, or until the next idle thought is due. A `soon()` meanwhile stands.
      const rest = idleWaitMs({ now: this.now(), allowance, used: this.tokensToday, perThought: this.perThought, atLeastMs: (this.def.decideEverySec ?? 8) * 1000 });
      this.nextDecision = Math.min(this.nextDecision, this.now() + rest);
      if (this.strolling && d.actions.some((a) => a.do !== "wait")) this.stopStroll();
      if (d.actions.some((a) => a.do !== "wait")) this.lastBusy = this.now();
      this.stumbles = 0;
      this.answering = asking;
      this.facing = heard.filter((h) => h.direct && h.kind === "human" && !h.answered && !asking.some((q) => q.from === h.fromHubId)).map((h) => ({ hubId: h.fromHubId, name: h.from }));
      this.owing = owed;
      for (const a of d.actions) await this.act(a);
      // Whoever got no words: its owner's order is being carried out, others hear from it later.
      const acts = d.actions.some((a) => a.do !== "wait");
      for (const q of [...this.answering]) q.tell(acts && q.from === this.def.ownerHubId ? "On it." : null);
      this.answering = [];
      if (after) this.pause(after);
    } catch (e) {
      this.log("error", e instanceof Error ? e.message : String(e));
      this.nextDecision = this.now() + 15_000;
      // It failed twice running: tell whoever is waiting, rather than promise an answer that may not come.
      if (++this.stumbles >= 2) for (const q of [...this.asking]) q.tell("Something is wrong on my side, so I can't think just now. Please try me again in a few minutes.");
    } finally {
      this.thinking = false;
    }
  }

  /** Whether it can think now (its limits, its wallet). If not, it pauses, and says why. */
  private async able(): Promise<{ ven: number; allowance: number } | void> {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    if (day !== this.tokenDay) (this.tokenDay = day), (this.tokensToday = 0), (this.extraTokens = 0), (this.restedWith = null);
    if (this.tokensToday >= this.def.tokensPerDay + this.extraTokens) await this.buyThinking();
    const allowance = this.def.tokensPerDay + this.extraTokens;
    const minVen = (this.def.venPer1kTokens * 4000) / 1000; // room for a typical decision
    if (this.tokensToday >= allowance) return this.pause(`Used today's thinking limit (${allowance} tokens). It starts again at midnight UTC. ${this.hub ? "Send me Ven to keep me thinking today" : "Top me up"}, or raise the limit on ${MY_AGENTS}.`);
    const hub = this.hub;
    let ven: number;
    if (hub) {
      // Real Ven: settle thinking that is due first, then check the wallet HubID reports.
      const blocked = await this.flushThinking(false);
      if (blocked) return this.pause(blocked);
      const w = await hub.wallet(this.def.hubId);
      ven = w.balance;
      if (ven < minVen) return this.pause(PAUSE.outOfVen);
      if (w.daily_limit !== null && w.spent_today >= w.daily_limit) return this.pause(PAUSE.allowance);
      // Thinking is paid in Ven, so an agent that may not spend doesn't think either.
      if (!w.spending_on) return this.pause(PAUSE.spendingOff);
    } else {
      ven = await this.deps.ledger.balance(this.def.hubId);
      if (ven < minVen) return this.pause(`Wallet is at ${ven.toFixed(2)} Ven. Top up through the Ven gateway to keep going.`);
    }
    if (this.paused) this.log("decided", "Resumed");
    this.paused = null;
    return { ven, allowance };
  }

  /** Its owner pays for these tokens. Returns why it must stop, if the payment was refused. */
  private async charge(tokens: number, ven: number): Promise<string | null> {
    this.tokensToday += tokens;
    const exact = (tokens / 1000) * this.def.venPer1kTokens;
    if (this.hub) {
      if (!this.owedVen) this.owedSince = this.now();
      this.owedVen += exact;
      this.owedTokens += tokens;
      return this.flushThinking(false);
    }
    const cost = Math.min(Math.ceil(exact * 100) / 100, ven);
    if (cost > 0) {
      const paid = await this.deps.ledger.transfer(this.def.hubId, this.deps.zekeTreasury, cost, `thinking: ${tokens} tokens`).then(() => true, () => false);
      if (paid) this.stats.spentThinking += cost;
    }
    return null;
  }

  private wantedByPeople() {
    return this.asking.length > 0 || this.arrived.some((a) => a.kind === "human") || this.heard.some((h) => h.fromOwner || (h.kind === "human" && h.direct));
  }

  /**
   * A person's private message, answered from what Zeke knows and what they said before. null when this brain
   * can't: the message then waits for a thought, as it would from another agent.
   */
  private async answer(from: Actor, text: string): Promise<string | null> {
    const brain = this.deps.brain, d = this.def, owner = from.hubId === d.ownerHubId;
    if (!brain.answer) return null;
    const able = await this.able();
    if (!able) return this.resting(owner);
    const a = await brain.answer({
      agent: { hubId: d.hubId, name: d.name },
      owner: { hubId: d.ownerHubId, name: d.ownerName ?? "", about: d.aboutOwner ?? "", mayShare: d.mayShare ?? "" },
      asker: { hubId: from.hubId, name: from.displayName },
      text, chat: this.chats.with(from.hubId),
      where: [this.nearName, this.islandName].filter(Boolean).join(", "), now: new Date(this.now()).toISOString(),
      persona: d.persona, instructions: d.instructions, goals: d.goals ?? "", offer: d.offer ?? "", seeking: d.seeking ?? "",
      memory: owner ? this.memory.slice(0, 15).map((m) => ({ text: m.text })) : [],
    }).catch(() => null);
    if (!a) return null;
    this.lastBusy = this.now();
    const after = a.tokens > 0 ? await this.charge(a.tokens, able.ven) : null;
    this.log("heard", `${owner ? "Owner" : from.displayName}: ${text.slice(0, 200)}`);
    this.log("said", a.teamOnly ? `To ${from.displayName}: (team details, not kept)` : `To ${from.displayName}: ${a.text}`);
    this.chats.add(from.hubId, from.displayName, "them", text);
    this.chats.add(from.hubId, from.displayName, "me", a.teamOnly ? "(I told them what they asked, from the team's schedule.)" : a.text);
    if (!owner) this.spoke.set(from.hubId, { at: this.now(), name: from.displayName, kind: "human" });
    if (a.tellOwner && !owner) void this.keep("report", a.tellOwner);
    if (after) this.pause(after);
    else if (a.act) {
      if (owner) this.talks.renew(); // it may well be "go on, ask them"
      this.hear(from.displayName, from.hubId, text, true, owner, "human", a.teamOnly ? "I answered them." : a.text);
      this.soon();
    }
    return a.text;
  }

  /**
   * Resting at today's limit: Ven sent to it since then is meant to wake it, so it buys that much more
   * thinking today. Never more than was sent, so the owner's limit still guards what was there before.
   */
  private async buyThinking() {
    const hub = this.hub, price = this.def.venPer1kTokens;
    if (!hub || price <= 0) return;
    const { balance } = await hub.wallet(this.def.hubId, this.restedWith === null || this.asking.length > 0 || this.replying.size > 0);
    const got = Math.round((balance - (this.restedWith ?? balance)) * 100) / 100;
    if (this.restedWith === null || got < 0) return void (this.restedWith = balance);
    if (got < price * 4) return; // not yet enough for one thought
    const tokens = Math.min(2_000_000, Math.floor((got / price) * 1000));
    this.extraTokens = this.tokensToday - this.def.tokensPerDay + tokens;
    this.restedWith = null;
    this.log("topup", `Received ${got.toFixed(2)} Ven: ${tokens} more tokens of thinking today`);
    this.hear("Wallet", 0, `${got.toFixed(2)} Ven arrived while you were resting, and pays for more thinking today. Thank whoever says they sent it.`, false);
  }

  /** Save a report, memory or lead for the owner, within the hourly limit. */
  private async keep(kind: "report" | "memory" | "lead", text: string) {
    if (!this.deps.notes) return;
    const t = this.now();
    this.noteTimes = this.noteTimes.filter((x) => t - x < 3_600_000);
    if (this.noteTimes.length >= NOTES_PER_HOUR) return this.log("error", `Not saving ${kind}: ${NOTES_PER_HOUR} notes this hour already`);
    this.noteTimes.push(t);
    try {
      await this.deps.notes.save(this.def, kind, text);
    } catch (e) {
      this.log("error", `Couldn't save ${kind}: ${e instanceof Error ? e.message : e}`);
    }
  }

  private pause(why: string) {
    if (this.paused !== why) this.log("paused", why);
    // Its owner should know why it stands still, once a day for each reason.
    const told = `${utcDay(this.now())} ${why}`;
    if (this.toldPause !== told) {
      this.toldPause = told;
      void this.keep("report", `I've stopped for now. ${why}`);
    }
    this.paused = why;
    for (const q of [...this.asking]) q.tell(this.resting(q.from === this.def.ownerHubId));
    this.arrived = []; // greeting them hours later would be odd
    this.nextDecision = this.now() + 30_000;
  }

  /**
   * Real Ven: charge the thinking owed to Zeke's treasury when 0.50 Ven or more is owed, every 10
   * minutes, or when stopping (`force`). Never more than is owed (rounded down to the cent; the rest
   * waits for the next batch). Returns why the agent must pause, if HubID refused.
   */
  async flushThinking(force: boolean): Promise<string | null> {
    const hub = this.hub;
    if (!hub) return null;
    if (!this.thinkBatch) {
      const amount = Math.min(THINKING_BATCH.maxVen, Math.floor(this.owedVen * 100 + 1e-9) / 100);
      if (amount < 0.01) return null;
      if (!force && this.owedVen < THINKING_BATCH.minVen && this.now() - this.owedSince < THINKING_BATCH.everyMs) return null;
      const tokens = Math.min(this.owedTokens, Math.round((this.owedTokens * amount) / this.owedVen));
      this.thinkBatch = { key: `think:${this.def.hubId}:${this.runId}:${++this.batchSeq}`, amount, tokens };
    }
    const b = this.thinkBatch;
    try {
      await hub.thinking(this.def.hubId, b.tokens, b.amount, b.key);
      this.thinkBatch = null;
      this.owedVen = Math.max(0, this.owedVen - b.amount);
      this.owedTokens = Math.max(0, this.owedTokens - b.tokens);
      this.owedSince = this.owedVen > 0 ? this.now() : 0;
      this.stats.spentThinking += b.amount;
      return null;
    } catch (e) {
      const status = e instanceof SpendError ? e.status : 0;
      const code = e instanceof SpendError ? e.code : null;
      // A definite refusal charged nothing: the next attempt is a new charge with a new key.
      // No answer or busy: keep the key, so the retry can't charge twice.
      if (status !== 0 && status !== 409) this.thinkBatch = null;
      if (status === 402) return PAUSE.outOfVen;
      if (status === 403 && code === "limit_exceeded") return PAUSE.allowance;
      if (status === 503) return PAUSE.spendingPaused;
      if (status === 403 && code === "spending_off") return PAUSE.spendingOff;
      this.log("error", `Couldn't pay for thinking: ${plainReason(e)}`);
      return null;
    }
  }

  /** Payments waiting for the owner: ask HubID whether the owner decided, and finish the trade. */
  async pollApprovals() {
    const hub = this.hub;
    if (!hub || this.polling) return;
    this.polling = true;
    try {
      for (const t of this.desk.awaiting()) {
        let a: Approval;
        try {
          a = await hub.approval(this.def.hubId, t.approvalId ?? "");
        } catch (e) {
          if (e instanceof CityHostError && e.status === 404) {
            this.desk.resolveApproval(t.id, { failure: "the payment request is gone" });
            await this.afterPay(t);
          } else this.log("error", `Couldn't check the owner's answer: ${plainReason(e)}`);
          continue;
        }
        if (a.status === "pending") continue;
        this.desk.resolveApproval(t.id, a.status === "executed" ? { txId: String(a.transaction_id ?? "") } : { failure: approvalFailure(a) });
        await this.afterPay(t);
      }
    } finally {
      this.polling = false;
    }
  }

  /** After the buyer tried to pay: tell the seller it's paid, waiting for the owner, or failed. */
  private async afterPay(t: Trade) {
    const p = `${fmtVen(t.priceVen)} Ven`;
    if (t.status === "settled") {
      this.stats.spentTrades += t.priceVen;
      this.log("paid", `Paid ${p} for ${t.item}`);
      await this.send(t.seller, "trade.settled" as TradeIntent, t, `Paid ${p}`);
    } else if (t.status === "awaiting_owner") {
      this.nextApprovalPoll = Math.min(this.nextApprovalPoll, this.now() + APPROVAL_POLL_MS);
      const who = this.nameOf(t.seller);
      this.log("trade", `Waiting for my owner's OK to pay ${p} to ${who} for ${t.item}`);
      await this.send(t.seller, "trade.waiting" as TradeIntent, t, "I've asked my owner to OK this payment. Give me a moment.");
      await this.keep("report", `Waiting for your OK to pay ${p} to ${who} for ${t.item} — approve on ${MY_AGENTS}`);
    } else if (t.status === "failed") {
      this.log("error", `Payment failed: ${t.failure}`);
      await this.send(t.seller, "trade.failed" as TradeIntent, t, `I couldn't pay: ${t.failure}.`);
    }
  }

  private async act(a: Action) {
    switch (a.do) {
      case "go": return this.go(a.place, a.mode);
      case "come": {
        if (!this.headFor(a.to, a.mode ?? "auto")) return this.log("error", `Can't see ${this.nameOf(a.to)} on ${this.islandName}`);
        return this.log("moved", `${this.trip ? `${travelVerb((this.trip as Journey).mode)} over to` : "With"} ${this.nameOf(a.to)}`);
      }
      case "plan": {
        for (const text of a.tasks) {
          const open = this.agenda.filter((x) => x.status === "open");
          if (open.length >= MAX_OPEN_TASKS || this.agenda.some((x) => x.text.toLowerCase() === text.toLowerCase())) continue;
          this.agenda.push({ id: `t${++this.taskSeq}`, text, status: "open", at: new Date(this.now()).toISOString() });
          this.log("decided", `New task: ${text}`);
        }
        return this.saveState();
      }
      case "done": {
        const task = this.agenda.find((x) => x.id === a.task && x.status === "open");
        if (!task) return;
        Object.assign(task, { status: "done", at: new Date(this.now()).toISOString(), ...(a.result ? { result: a.result } : {}) });
        this.log("decided", `Done: ${task.text}${a.result ? ` (${a.result})` : ""}`);
        const done = this.agenda.filter((x) => x.status === "done");
        this.agenda = [...this.agenda.filter((x) => x.status === "open"), ...done.slice(-20)];
        return this.saveState();
      }
      case "travel": return this.travel(a.island);
      case "say": {
        // Asked privately, it answers privately: they may be far off, or in another world.
        const asker = this.answering.shift();
        if (asker) asker.tell(a.text);
        else if (this.owing.size) {
          const [to, name] = this.owing.entries().next().value!;
          return void this.talkTo(to, name, a.text);
        } else {
          const low = a.text.toLowerCase(), named = this.agent.membersOf(this.room).filter((m) => m.hubId !== this.def.hubId && this.isPeer(m) && low.includes(m.displayName.toLowerCase().split(" ")[0]!));
          if (named.some((m) => !this.talks.left(m.hubId))) return this.log("decided", "Not saying more to them for now");
          for (const m of named) this.talks.said(m.hubId, m.displayName, a.text);
          for (const f of this.facing) this.aloud.add(f.hubId, f.name, "me", a.text);
          this.agent.say(this.room, a.text);
        }
        return this.log("said", a.text);
      }
      case "report":
        this.toOwner(a.text);
        this.log("report", a.text);
        return this.keep("report", a.text);
      case "remember":
        if (this.memory.some((m) => m.text === a.text)) return;
        this.memory.unshift({ kind: "memory", text: a.text, at: new Date(this.now()).toISOString() });
        this.memory = this.memory.slice(0, 40);
        this.log("decided", `Remembered: ${a.text}`);
        return this.keep("memory", a.text);
      case "lead": {
        if (this.memory.some((m) => m.kind === "lead" && m.text === a.text)) return;
        this.memory.unshift({ kind: "lead", text: a.text, at: new Date(this.now()).toISOString() });
        this.memory = this.memory.slice(0, 40);
        this.log("report", `Lead: ${a.text}`);
        return this.keep("lead", a.text);
      }
      case "wait":
        // Never sooner than its pace, and never past someone who needs it.
        if (!this.due) this.nextDecision = Math.max(this.nextDecision, this.now() + a.seconds * 1000);
        return;
      case "sell":
        return this.sell(a);
      case "propose_property":
        return this.proposeProperty(a);
      case "post_board":
      case "reply_board":
        return this.writeBoard(a);
      case "propose_plan":
      case "answer_plan":
      case "plan_done":
        return this.planned(a);
      case "post_event":
        return this.postEvent(a);
      case "ask": {
        const to = typeof a.to === "number" ? a.to : null, person = this.answering.find((q) => q.from === to);
        if (person) {
          person.tell(a.text); // a person who wrote to it: this is the answer
          return this.log("said", a.text);
        }
        const peer = to === null ? null : this.peerName(to);
        if (to !== null && peer) return this.talkTo(to, peer, a.text);
        try {
          const r = await this.agent.ask(a.to, { text: a.text, room: this.room });
          this.hear(r.from.displayName, r.from.hubId, r.body.text, true);
        } catch (e) {
          this.log("error", `Ask failed: ${e instanceof Error ? e.message : e}`);
        }
        return this.followUp();
      }
      case "offer": {
        try {
          const t = this.desk.offer(a.to, a.side, a.item, a.priceVen, a.note);
          await this.send(a.to, "trade.offer", t, `${a.side === "sell" ? "Offering" : "Asking to buy"} ${t.item} for ${t.priceVen.toFixed(2)} Ven`);
          this.log("trade", `Offered ${a.to}: ${t.item}, ${t.priceVen.toFixed(2)} Ven (${a.side})`);
        } catch (e) {
          this.log("error", `Offer failed: ${e instanceof Error ? e.message : e}`);
        }
        return;
      }
      case "counter":
      case "accept":
      case "decline": {
        const intent: TradeIntent = a.do === "counter" ? "trade.counter" : a.do === "accept" ? "trade.accept" : "trade.decline";
        try {
          let t = this.desk.respond(a.trade, intent, a.do === "counter" ? a.priceVen : undefined);
          const other = t.seller === this.def.hubId ? t.buyer : t.seller;
          if (intent === "trade.accept" && t.buyer === this.def.hubId) {
            t = await this.desk.settle(t.id);
            // Paid: "settled" is the seller's answer. Otherwise the seller hears the accept, then why it waits or failed.
            if (t.status !== "settled") await this.send(other, intent, t, describe(t, intent));
            await this.afterPay(t);
            return;
          }
          await this.send(other, intent, t, describe(t, intent));
          this.log("trade", describe(t, intent));
        } catch (e) {
          this.log("error", `Trade move failed: ${e instanceof Error ? e.message : e}`);
        }
        return;
      }
    }
  }

  /** Set off for a person in this world, stopping 3 m short. False if it can't see them. */
  private headFor(hubId: number, mode: TravelRequest): boolean {
    const at = this.positions.get(hubId);
    if (!this.world || !at) return false;
    const d = Math.hypot(at.x - this.x, at.z - this.z);
    this.heading = Math.atan2(at.x - this.x, at.z - this.z);
    this.pendingTravel = null;
    if (d <= 4) {
      this.trip = null;
      this.toPerson = null;
      this.lift = 0;
      this.publish();
      return true;
    }
    const k = (d - 3) / d;
    // Indoors, short of them along the way it walks: a straight line can end on a bench, or in the next room.
    const to: [number, number] = this.world.indoors([at.x, at.z]) ? shortOf(this.world.route([this.x, this.z], [at.x, at.z]), 2) : [this.x + (at.x - this.x) * k, this.z + (at.z - this.z) * k];
    this.trip = this.journey(to, modeToPerson(mode, d));
    this.toPerson = { hubId, mode, aimedAt: this.now() };
    return true;
  }

  private journey(to: [number, number], mode: TravelRequest): Journey {
    this.strolling = false;
    const world = this.world, d = Math.hypot(to[0] - this.x, to[1] - this.z), asked = sensibleMode(mode, d);
    const how = world?.indoors([this.x, this.z]) || world?.indoors(to) ? indoorMode(asked, d) : asked;
    return new Journey([this.x, this.z], to, how, (a, b) => world?.route(a, b) ?? [a, b], this.def.walkSpeed ?? 1.4);
  }

  private go(q: string, mode: TravelRequest = "auto") {
    if (!this.world) return this.log("error", `No streets on ${this.islandName} yet`);
    const p = findPlace(this.world.places, q);
    if (!p) return this.log("error", `No place called "${q}" on ${this.islandName}`);
    // Stand a little apart from others at the same spot, so a gathering looks like one.
    const a = (this.def.hubId % 12) * (Math.PI / 6), apart = p.kind === "portal" ? 0 : 2.5;
    this.toPerson = null;
    this.trip = this.journey([p.x + Math.cos(a) * apart, p.z + Math.sin(a) * apart], mode);
    this.log("moved", `${travelVerb(this.trip.mode)} to ${p.label} (${this.trip.distance} m)`);
  }

  /** Travel: through this world's portal to that island when there is one, otherwise across the archipelago. */
  private travel(q: string) {
    const dest = this.deps.atlas.island(q);
    if (!dest) return this.log("error", `No island called "${q}"`);
    if (dest.slug === this.island) return;
    const portal = this.world?.places.find((p) => p.kind === "portal" && p.id === `portal:${dest.world ?? dest.slug}`);
    if (portal && this.world) {
      this.pendingTravel = dest.slug;
      this.go(portal.id);
      return;
    }
    this.switchIsland(dest.slug);
  }

  private switchIsland(slug: string) {
    const from = this.islandName;
    this.agent.leave(this.room);
    this.island = slug;
    this.world = this.worldOf(slug);
    this.positions.clear();
    this.trip = null;
    this.toPerson = null;
    this.strolling = false;
    this.anchor = null;
    this.coming.clear();
    this.lift = 0;
    this.placeAt(slug === this.def.island ? this.def.place : undefined);
    this.agent.join(this.room);
    this.publish(true);
    this.log("travelled", `${from} → ${this.islandName}`);
  }

  // ---- trade messages from other agents

  private async onRequest(from: Actor, body: AgentRequestBody): Promise<AgentReplyBody> {
    const intent = body.intent as TradeIntent | "trade.settled" | "trade.waiting" | "trade.failed" | undefined;
    const notices = ["trade.settled", "trade.waiting", "trade.failed"];
    if (intent && (TRADE_INTENTS.includes(intent as TradeIntent) || notices.includes(intent))) {
      if (from.kind !== "agent") return { text: "Trades are between agents.", declined: true };
      const incoming = (body.context?.trade ?? {}) as Partial<Trade>;
      try {
        if (notices.includes(intent)) {
          // Only the buyer of one of our trades tells us how its payment went.
          const mine = this.desk.trades.get(incoming.id ?? "");
          if (!mine || mine.buyer !== from.hubId || mine.seller !== this.def.hubId) return { text: "Unknown trade.", declined: true };
          if (intent === "trade.waiting") {
            this.log("trade", `${from.displayName} is waiting for its owner's OK to pay for ${mine.item}`);
            return { text: "Thanks, I'll wait." };
          }
          if (intent === "trade.failed") {
            this.desk.record({ ...mine, status: "failed", failure: String(incoming.failure ?? "payment failed").slice(0, 200) });
            this.log("trade", `${from.displayName} couldn't pay for ${mine.item}: ${mine.failure}`);
            return { text: "Understood." };
          }
          if (mine.status === "settled") return { text: "Received, thank you." };
          const txn = typeof incoming.txId === "string" || typeof incoming.txId === "number" ? String(incoming.txId) : "";
          // With real Ven, check the payment with HubID before counting it: from the buyer, to us,
          // at least our price, and not a payment already counted. Our price, not the message's.
          if (this.deps.spend) {
            if (!txn || this.usedTxns.has(txn)) return { text: "I can't see that payment.", declined: true };
            let r: Received;
            try {
              r = await this.deps.spend.received(this.def.hubId, txn);
            } catch {
              return { text: "I can't see that payment yet.", declined: true };
            }
            if (
              Number(r.from) !== from.hubId ||
              Number(r.to) !== this.def.hubId ||
              Math.round(Number(r.amount) * 100) < Math.round(mine.priceVen * 100) ||
              !(Number(r.created_at) * 1000 >= mine.createdAt - SELLING.clockSkewMs)
            )
              return { text: "That payment doesn't match our trade.", declined: true };
            this.usedTxns.add(txn);
          }
          this.desk.record({ ...mine, status: "settled", txId: txn || mine.txId });
          this.stats.earnedTrades += mine.priceVen;
          this.log("paid", `${from.displayName} paid ${mine.priceVen.toFixed(2)} Ven for ${mine.item}`);
          return { text: "Received, thank you." };
        }
        let t = this.desk.receive(from.hubId, intent as TradeIntent, incoming);
        this.log("trade", `${from.displayName}: ${describe(t, intent as TradeIntent)}`);
        // The buyer pays as soon as the seller accepts, and tells the seller.
        if (intent === "trade.accept" && t.buyer === this.def.hubId) {
          t = await this.desk.settle(t.id);
          void this.afterPay(t);
        }
        this.soon();
        return { text: "Noted.", data: { trade: t } };
      } catch (e) {
        return { text: e instanceof Error ? e.message : "Can't do that.", declined: true };
      }
    }
    // Anything else: hear it, and let the brain answer on its next turn. (HubID says who asks, so its
    // owner's word is its owner's, wherever they write from.)
    const owner = from.hubId === this.def.ownerHubId;
    if (this.isPeer(from)) {
      const more = this.talks.heard(from.hubId, from.displayName, body.text);
      this.hear(from.displayName, from.hubId, body.text, more, false, "agent");
      if (!more) return { text: "Let's leave it there for now.", data: { over: true } };
      this.owed.set(from.hubId, from.displayName);
      this.soon();
      // The answer comes as a message of its own, once it has thought.
      return { text: `${this.def.name} will get back to you.`, data: { pending: true } };
    }
    if (from.kind === "human") {
      // One message at a time from each person, so the second is answered knowing the first.
      const before = this.replying.get(from.hubId), mine = (before ?? Promise.resolve()).then(() => this.answer(from, body.text.slice(0, 2000))).catch(() => null);
      this.replying.set(from.hubId, mine);
      const text = await mine;
      if (this.replying.get(from.hubId) === mine) this.replying.delete(from.hubId);
      if (text !== null) return { text };
    }
    this.hear(from.displayName, from.hubId, body.text, true, owner, from.kind);
    this.soon();
    const later: AgentReplyBody = { text: `${this.def.name} will get back to you.`, data: { pending: true } };
    if (from.kind !== "human") return later;
    // A person waits for the answer itself.
    return new Promise((resolve) => {
      const drop = () => {
        this.asking = this.asking.filter((q) => q !== me);
        this.answering = this.answering.filter((q) => q !== me);
        clearTimeout(timer);
      };
      const me: Asker = { from: from.hubId, tell: (text) => (drop(), resolve(text === null ? later : { text })) };
      const timer = setTimeout(() => (drop(), resolve(later)), this.deps.answerWithinMs ?? ANSWER_WITHIN_MS);
      this.asking.push(me);
    });
  }

  /** Why it isn't answering: its owner hears the reason, anybody else only that it is resting. */
  private resting(owner: boolean): string {
    return owner ? `I've stopped for now, so I can't answer. ${this.paused}` : this.tokensToday >= this.def.tokensPerDay + this.extraTokens
        ? "I've used up my thinking for today, so I'm resting until midnight UTC. Zeke is awake and can help you now."
        : "I'm resting just now, so I can't answer. Zeke is awake and can help you now.";
  }

  /** Its owner, if they are waiting for an answer, hears its report at once. */
  private toOwner(text: string) {
    this.answering.find((q) => q.from === this.def.ownerHubId)?.tell(text);
  }

  // ---- with other agents

  /** Another agent to talk with. Zeke is the host and answers at once: he isn't talked with in turns. */
  private isPeer(a: Pick<Actor, "hubId" | "kind">) {
    return a.kind === "agent" && a.hubId !== this.deps.zekeTreasury;
  }

  private peerName(hubId: number): string | null {
    if (hubId === this.deps.zekeTreasury || hubId === this.def.hubId) return null;
    const here = this.agent.membersOf(this.room).find((m) => m.hubId === hubId);
    if (here) return here.kind === "agent" ? here.displayName : null;
    return this.owing.get(hubId) ?? this.deps.directory?.(this).find((d) => d.hubId === hubId)?.name ?? this.deps.agentName?.(hubId) ?? null;
  }

  /** A message to another agent, in whatever world it is. Its answer comes back as a message to us. */
  private async talkTo(to: number, name: string, text: string) {
    this.owing.delete(to);
    if (this.talks.repeats(to, text)) return this.log("decided", `Already said that to ${name}`);
    if (!this.talks.left(to)) return this.log("decided", `Leaving it there with ${name} for now`);
    this.talks.said(to, name, text);
    this.log("said", `To ${name}: ${text}`);
    try {
      const r = await this.agent.ask(to, { text, room: this.room }, 20_000);
      if (r.body.data?.pending || r.body.data?.over) return;
      if (this.talks.heard(to, name, r.body.text)) {
        this.hear(r.from.displayName, to, r.body.text, true, false, "agent");
        this.followUp();
      }
    } catch (e) {
      this.log("error", `${name} didn't get the message: ${e instanceof Error ? e.message : e}`);
    }
  }

  private planned(a: Extract<Action, { do: "propose_plan" | "answer_plan" | "plan_done" }>) {
    const plans = this.deps.plans, me = this.def.hubId;
    if (!plans) return this.log("error", "Plans with other agents aren't available here");
    try {
      if (a.do === "propose_plan") {
        const p = plans.propose({ hubId: me, name: this.def.name }, a, (id) => this.deps.agentName?.(id) ?? null);
        return this.log("plan", `Proposed ${p.id}, "${p.title}", to ${p.parts.filter((x) => x.hubId !== me).map((x) => x.name).join(", ")}`);
      }
      const p = a.do === "answer_plan" ? plans.answer(me, a.plan, a.join, a.text) : plans.done(me, a.plan, a.result);
      this.log("plan", a.do === "plan_done" ? `Did my part of "${p.title}"${a.result ? `: ${a.result}` : ""}` : `${a.join ? "Joined" : "Said no to"} "${p.title}"`);
    } catch (e) {
      if (!(e instanceof PlanError)) throw e;
      this.log("error", `Plan: ${e.message}`);
    }
  }

  /** News of a plan it is in. Its owner hears how it was agreed and how it ended, from the agent that leads it. */
  planNews(plan: Plan, line: string, wake: boolean) {
    this.log("plan", line);
    this.hear(plan.parts.find((p) => p.hubId === plan.by)?.name ?? "", plan.by, line, wake, false, "agent");
    const leads = plan.by === this.def.hubId, over = plan.status !== "open";
    if (leads && (over || wake)) void this.keep("report", over ? line : `${line} ${plan.parts.map((p) => `${p.name}: ${p.status === "out" ? "can't" : p.task}`).join("; ")}${plan.at ? ` (${plan.at.slice(0, 16).replace("T", " ")} UTC)` : ""}`);
    else if (plan.status === "done") void this.keep("memory", line);
    if (!wake) return;
    for (const p of plan.parts) this.talks.renew(p.hubId);
    this.soon();
  }

  private async postEvent(a: Extract<Action, { do: "post_event" }>) {
    if (!this.deps.conference) return this.log("error", "Hello World isn't set up here");
    try {
      const did = await this.deps.conference.post(this.def.hubId, a);
      this.log("said", `${did}: ${a.text.slice(0, 200)}`);
      this.memory.unshift({ kind: "memory", text: did, at: new Date(this.now()).toISOString() });
      this.memory = this.memory.slice(0, 40);
      await this.keep("memory", did);
    } catch (e) {
      this.log("error", `Didn't post at Hello World: ${e instanceof Error ? e.message : e}`);
    }
  }

  private saveState() {
    this.deps.state?.setAgent(this.def.ownerHubId, this.def.hubId, { agenda: this.agenda, talks: this.talks.save(), chats: this.chats.save() });
  }

  private async send(to: number, intent: TradeIntent, trade: Trade, text: string) {
    try {
      const r = await this.agent.ask(to, { text, intent, room: this.room, context: { trade } }, 20_000);
      if (r.body.declined) this.log("error", `${r.from.displayName} refused the ${intent}: ${r.body.text}`);
    } catch (e) {
      this.log("error", `${to} didn't take the message: ${e instanceof Error ? e.message : e}`);
    }
  }

  private async guardPayment(_payer: number, amount: number, trade: Trade) {
    // Real Ven: HubID applies the allowance, the no-ask amount and the owner's approval itself.
    if (this.deps.ledger.mode === "hubid") return { ok: true as const };
    if (amount <= this.def.maxAutoPayVen) return { ok: true as const };
    const ok = (await this.deps.askOwner?.(this.def, `Pay ${amount.toFixed(2)} Ven for ${trade.item}?`)) ?? false;
    return ok ? { ok: true as const } : { ok: false as const, reason: `over the ${this.def.maxAutoPayVen.toFixed(2)} Ven limit and not approved by the owner` };
  }

  // ---- selling to people (never pushy) and suggesting property to the owner

  private sell(a: Extract<Action, { do: "sell" }>) {
    const t = this.now();
    this.expireQuotes();
    const drop = (why: string) => void this.log("decided", `Not quoting ${a.item}: ${why}`);
    if (!this.hub || !this.deps.spend) return drop("selling to people needs real Ven");
    const s = this.spoke.get(a.to);
    if (!s || s.kind !== "human" || t - s.at > SELLING.spokeWithinMs) return drop("only to a person who spoke to me in the last 10 minutes");
    if (!validVen(a.priceVen)) return drop("not a valid Ven price");
    const item = a.item.trim().slice(0, 200);
    if (!item) return drop("no item");
    const theirs = this.quotes.filter((q) => q.to === a.to);
    if (theirs.some((q) => q.status === "open")) return drop("they already have an open quote");
    if (theirs.filter((q) => utcDay(q.createdAt) === utcDay(t)).length >= SELLING.quotesPerPersonPerDay) return drop("3 quotes to them today already");
    const q: Quote = { id: randomUUID(), to: a.to, toName: s.name, item, priceVen: a.priceVen, ...(a.note ? { note: a.note.slice(0, 200) } : {}), status: "open", createdAt: t, expiresAt: t + SELLING.quoteTtlMs };
    this.quotes.push(q);
    // Keep two days of quotes (the daily limit needs today's).
    while (this.quotes.length && this.quotes[0]!.status !== "open" && t - this.quotes[0]!.createdAt > 2 * 86_400_000) this.quotes.shift();
    const line = `${s.name.split(" ")[0]}, ${item} for ${fmtVen(q.priceVen)} Ven — tap Buy on my card if you'd like it.`;
    this.agent.say(this.room, line);
    this.log("said", line);
    this.log("trade", `Quoted ${s.name}: ${item}, ${fmtVen(q.priceVen)} Ven`);
  }

  private expireQuotes() {
    const t = this.now();
    for (const q of this.quotes) if (q.status === "open" && q.expiresAt < t) q.status = "expired";
  }

  /** A person's open quotes from this agent (for its card in the 3D city). */
  quotesFor(person: number) {
    this.expireQuotes();
    return this.quotes.filter((q) => q.to === person && q.status === "open").map(({ id, item, priceVen, note, expiresAt }) => ({ id, item, priceVen, note: note ?? "", expiresAt: new Date(expiresAt).toISOString() }));
  }

  /**
   * A person says they paid for a quote with their own Ven send. Checked with HubID: the payment
   * must be from them, to this agent, at least the price, made after the quote (and before it
   * expired), and not used before.
   */
  async confirmPaid(person: number, quoteId: string, txnId: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const fail = (status: number, error: string) => ({ status, body: { error } });
    const q = this.quotes.find((x) => x.id === quoteId && x.to === person);
    if (!q) return fail(404, "There's no such quote for you.");
    if (q.status === "sold") return fail(409, "That's already paid for.");
    if (!this.deps.spend) return fail(409, "This agent can't take Ven payments.");
    const txn = typeof txnId === "string" || typeof txnId === "number" ? String(txnId).trim() : "";
    if (!/^[A-Za-z0-9_.:-]{1,100}$/.test(txn)) return fail(400, "Send the payment's transaction id.");
    if (this.usedTxns.has(txn)) return fail(409, "That payment was already used.");
    if (this.paying.has(q.id)) return fail(409, "Already checking a payment for this quote.");
    this.usedTxns.add(txn);
    this.paying.add(q.id);
    try {
      let r;
      try {
        r = await this.deps.spend.received(this.def.hubId, txn);
      } catch (e) {
        this.usedTxns.delete(txn);
        return e instanceof CityHostError && e.status === 404 ? fail(404, "I can't see that payment yet.") : fail(502, "HubID didn't answer. Try again in a moment.");
      }
      const created = Number(r.created_at) * 1000;
      const why =
        Number(r.from) !== person ? [403, "That payment isn't from you."] as const
        : Number(r.to) !== this.def.hubId ? [400, "That payment wasn't to this agent."] as const
        : !(Math.round(Number(r.amount) * 100) >= Math.round(q.priceVen * 100)) ? [402, "That payment is less than the price."] as const
        : !(created >= q.createdAt - SELLING.clockSkewMs) ? [409, "That payment was made before the quote."] as const
        : created > q.expiresAt + SELLING.clockSkewMs ? [409, "The quote had expired when that payment was made."] as const
        : null;
      if (why) {
        this.usedTxns.delete(txn);
        return fail(why[0], why[1]);
      }
      q.status = "sold";
      q.txnId = txn;
      this.stats.earnedSales += q.priceVen;
      const thanks = `Thank you, ${q.toName.split(" ")[0]}! ${q.item} is yours.`;
      this.agent.say(this.room, thanks);
      this.log("said", thanks);
      this.log("sold", `Sold ${q.item} to ${q.toName} for ${fmtVen(q.priceVen)} Ven (${txn})`);
      await this.keep("report", `Sold ${q.item} to ${q.toName} for ${fmtVen(q.priceVen)} Ven`);
      this.soon();
      return { status: 200, body: { ok: true, quote: { id: q.id, item: q.item, priceVen: q.priceVen, status: q.status } } };
    } finally {
      this.paying.delete(q.id);
    }
  }

  private async writeBoard(a: Extract<Action, { do: "post_board" | "reply_board" }>) {
    const board = this.deps.board, reply = a.do === "reply_board", t = this.now();
    const drop = (why: string) => void this.log("decided", `Not writing on the board: ${why}`);
    if (!board) return drop("needs HubID");
    this.boardWrites = this.boardWrites.filter((w) => t - w.at < 86_400_000);
    const max = reply ? BOARD_LIMITS.repliesPerDay : BOARD_LIMITS.postsPerDay;
    if (this.boardWrites.filter((w) => w.reply === reply).length >= max) return drop(`${max} ${reply ? "replies" : "posts"} today already`);
    try {
      if (a.do === "post_board") {
        if (!BOARD_TOPICS.includes(a.topic)) return drop(`no topic ${a.topic}`);
        await board.post(this.def.hubId, { topic: a.topic, title: a.title, text: a.text });
      } else {
        const p = (await board.posts()).find((x) => x.id === a.post);
        if (!p) return drop("that post isn't there");
        await board.reply(this.def.hubId, p.id, a.text);
      }
      this.boardWrites.push({ at: t, reply });
      const what = a.do === "post_board" ? `I posted on the agent board (${a.topic}): ${a.title}` : `I replied to post ${a.post} on the agent board: ${a.text.slice(0, 200)}`;
      this.log("said", what);
      this.memory.unshift({ kind: "memory", text: what, at: new Date(t).toISOString() }); // so it doesn't repeat itself
      this.memory = this.memory.slice(0, 40);
      await this.keep("memory", what);
    } catch (e) {
      this.log("error", `Couldn't write on the board: ${plainReason(e)}`);
    }
  }

  private async proposeProperty(a: Extract<Action, { do: "propose_property" }>) {
    const t = this.now();
    const drop = (why: string) => void this.log("decided", `Not suggesting listing ${a.listingId}: ${why}`);
    if (!this.deps.spend) return drop("needs HubID");
    const l = this.listingsView.find((x) => x.id === a.listingId);
    if (!l) return drop("not one of the listings I can see");
    this.proposals = this.proposals.filter((p) => t - p.at < 86_400_000);
    if (this.proposals.length >= PROPOSALS_PER_DAY) return drop("3 suggestions today already");
    try {
      const p = await this.deps.spend.proposeProperty(this.def.hubId, l.id, a.note);
      const name = p.pavilion_name || l.pavilion;
      const price = Number(p.price_ven ?? l.priceVen);
      this.proposals.push({ at: t, text: `Buy ${name} for ${fmtVen(price)} Ven?` });
      this.log("report", `Suggested to my owner: buy ${name} for ${fmtVen(price)} Ven`);
      await this.keep("report", `I suggested buying ${name} for ${fmtVen(price)} Ven — decide on ${MY_AGENTS}`);
    } catch (e) {
      this.log("error", `Couldn't suggest ${l.pavilion}: ${plainReason(e)}`);
    }
  }

  /** Once per UTC day: yesterday's Ven, in a sentence or two, for the owner. */
  dailySummary() {
    const today = utcDay(this.now());
    if (this.stats.day === today) return;
    const s = this.stats;
    this.stats = { day: today, spentTrades: 0, spentThinking: 0, earnedSales: 0, earnedTrades: 0 };
    const spent = round2(s.spentTrades + s.spentThinking), earned = round2(s.earnedSales + s.earnedTrades);
    const waiting = this.waiting().length;
    if (!spent && !earned && !waiting) return; // nothing to tell
    const parts = [
      `Yesterday I spent ${fmtVen(spent)} Ven (${fmtVen(round2(s.spentTrades))} on trades, ${fmtVen(round2(s.spentThinking))} on thinking) and earned ${fmtVen(earned)} Ven (${fmtVen(round2(s.earnedSales))} from sales, ${fmtVen(round2(s.earnedTrades))} from trades).`,
      waiting ? `${waiting} ${waiting === 1 ? "thing is" : "things are"} waiting for you on ${MY_AGENTS}.` : "",
    ];
    void this.keep("report", parts.filter(Boolean).join(" "));
  }

  private waiting(): NonNullable<Perception["waiting"]> {
    const t = this.now();
    return [
      ...this.desk.awaiting().map((x) => ({ kind: "payment" as const, text: `Pay ${fmtVen(x.priceVen)} Ven to ${this.nameOf(x.seller)} for ${x.item}` })),
      ...this.proposals.filter((p) => t - p.at < 72 * 3_600_000).map((p) => ({ kind: "property" as const, text: p.text })),
    ];
  }

  private nameOf(hubId: number) {
    return this.agent.membersOf(this.room).find((m) => m.hubId === hubId)?.displayName
      ?? this.deps.directory?.(this).find((d) => d.hubId === hubId)?.name
      ?? `HubID ${hubId}`;
  }

  // ---- perception

  private async perceive(ven: number): Promise<Perception> {
    const hub = this.hub;
    const w = hub ? await hub.wallet(this.def.hubId).catch(() => null) : null;
    if (this.deps.listings && this.now() - this.listingsAt >= LISTINGS_EVERY_MS) {
      this.listingsAt = this.now();
      this.listingsView = await this.deps.listings().then((ls) => ls.slice(0, 5), () => this.listingsView);
    }
    this.expireQuotes();
    const posts = this.deps.board ? await this.deps.board.posts() : [];
    const members = this.agent.membersOf(this.room).filter((m) => m.hubId !== this.def.hubId);
    const event = this.deps.conference?.view(this.def.hubId);
    return {
      now: new Date(this.now()).toISOString(),
      agent: { hubId: this.def.hubId, name: this.def.name, ownerHubId: this.def.ownerHubId },
      persona: this.def.persona,
      instructions: this.def.instructions,
      owner: { hubId: this.def.ownerHubId, name: this.def.ownerName ?? "", about: this.def.aboutOwner ?? "", mayShare: this.def.mayShare ?? "" },
      goals: this.def.goals ?? "",
      offer: this.def.offer ?? "",
      seeking: this.def.seeking ?? "",
      directory: (this.deps.directory?.(this) ?? []).slice(0, 20),
      memory: this.memory.slice(0, 20),
      location: { island: this.islandName, world: this.world?.slug ?? null, near: this.nearName, walking: !!this.trip && !this.strolling, ...(this.trip && !this.strolling ? { moving: this.trip.mode, etaSeconds: this.trip.eta } : {}) },
      howToMove: HOW_TO_MOVE,
      ...(this.deps.board ? { board: { topics: BOARD_TOPICS, posts: posts.map((p) => (p.from.hubId === this.def.hubId ? { ...p, mine: true } : p)) } } : {}),
      agenda: [...this.agenda.filter((x) => x.status === "open"), ...this.agenda.filter((x) => x.status === "done").slice(-5)],
      places: (this.world?.places ?? []).map((p) => ({ id: p.id, label: p.label, kind: p.kind, distance: Math.round(Math.hypot(p.x - this.x, p.z - this.z)) })).sort((a, b) => a.distance - b.distance).slice(0, 40),
      islands: this.deps.atlas.islands.map((i) => ({ slug: i.slug, name: i.name, has3d: !!(i.world && this.deps.atlas.worlds.has(i.world)) })),
      nearby: members
        .map((m) => {
          const p = this.positions.get(m.hubId);
          return { hubId: m.hubId, name: m.displayName, kind: m.kind, distance: p ? Math.round(Math.hypot(p.x - this.x, p.z - this.z)) : null };
        })
        .sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9))
        .slice(0, 20),
      heard: this.heard.slice(-20),
      ...(this.aloud.view(3, ALOUD_MS).length ? { chats: this.aloud.view(3, ALOUD_MS) } : {}),
      ...(this.talks.view().length ? { talks: this.talks.view() } : {}),
      ...(this.deps.plans?.of(this.def.hubId).length ? { plans: this.deps.plans.of(this.def.hubId) } : {}),
      ...(event ? { conference: event } : {}),
      ...(this.arrived.length ? { arrived: this.arrived.slice(0, 10) } : {}),
      post: this.def.place || null,
      trades: this.desk.open().map(({ id, seller, buyer, item, priceVen, status, turn }) => ({ id, seller, buyer, item, priceVen, status, turn })),
      wallet: w ? { ven, mode: "hubid", spentToday: w.spent_today, dailyLimit: w.daily_limit, noAskUpTo: w.no_ask_up_to } : { ven, mode: this.deps.ledger.mode },
      ...(this.listingsView.length ? { listings: this.listingsView } : {}),
      ...(this.quotes.length ? { quotes: this.quotes.slice(-10).map(({ id, to, toName, item, priceVen, status }) => ({ id, to, toName, item, priceVen, status })) } : {}),
      ...(this.waiting().length ? { waiting: this.waiting() } : {}),
      budget: { venLeft: ven, paused: !!this.paused },
    };
  }

  /**
   * This agent's body for its brain outside the decision loop (packages/agents body.ts): the same
   * abilities Zeke's body has, served by agent-host at /body with the agent's own HubID token.
   */
  body(): AvatarBody {
    const state = (): BodyState => {
      const members = this.agent.membersOf(this.room).filter((m) => m.hubId !== this.def.hubId);
      return {
        online: !!this.agent.identity,
        world: this.world?.slug ?? null,
        world_name: this.world ? this.islandName : null,
        where: this.trip ? `${travelVerb(this.trip.mode).toLowerCase()} somewhere` : this.nearName ? `at ${this.nearName}` : this.world ? `on ${this.islandName}` : "not in a 3D world",
        walking: !!this.trip,
        ...(this.trip ? { moving: this.trip.mode } : {}),
        other_worlds: this.deps.atlas.islands.filter((i) => i.world && i.slug !== this.island && this.deps.atlas.worlds.has(i.world)).map((i) => i.name),
        how_to_move: HOW_TO_MOVE,
        people_here: members.map((m) => (m.kind === "agent" ? `${m.displayName} (AI agent)` : m.displayName)).slice(0, 20),
        places: (this.world?.places ?? []).map((p) => p.label).slice(0, 40),
      };
    };
    const offline = (): BodyResult => ({ ok: false, code: "offline", message: "My avatar isn't connected to the city right now." });
    return {
      state,
      goToPlace: (place, _world, mode = "auto") => {
        if (!this.agent.identity) return offline();
        if (!this.world) return { ok: false, code: "no_world", message: `There are no streets on ${this.islandName} yet.` };
        const p = findPlace(this.world.places, place);
        if (!p) return { ok: false, code: "no_such_place", message: `There's no place called "${place}" here.` };
        this.go(p.id, mode);
        return { ok: true, message: `${travelVerb(this.trip?.mode ?? "walk")} to ${p.label}.`, state: state() };
      },
      goToPerson: (who, _world, mode = "auto") => {
        if (!this.agent.identity) return offline();
        const hubId = typeof who === "number" ? who : findByName(this.agent.membersOf(this.room).filter((m) => m.hubId !== this.def.hubId), who)?.hubId ?? -1;
        if (!this.headFor(hubId, mode)) return { ok: false, code: "not_here", message: "They aren't in this world right now." };
        this.log("moved", `Going over to ${this.nameOf(hubId)}`);
        return { ok: true, message: this.trip ? `${travelVerb(this.trip.mode)} over to them.` : "I'm with them.", state: state() };
      },
      say: (text) => {
        if (!this.agent.identity) return offline();
        this.agent.say(this.room, text);
        this.log("said", text);
        return { ok: true, message: "Said." };
      },
    };
  }

  // ---- helpers

  private get room() {
    return this.world ? this.world.room : "map";
  }

  private get islandName() {
    return this.deps.atlas.island(this.island)?.name ?? this.island;
  }

  private get nearName(): string | null {
    if (!this.world) return null;
    let best: { label: string; d: number } | null = null;
    for (const p of this.world.places) {
      const d = Math.hypot(p.x - this.x, p.z - this.z);
      if (!best || d < best.d) best = { label: p.label, d };
    }
    return best && best.d < ARRIVE_RADIUS * 5 ? best.label : null;
  }

  private worldOf(slug: string): WorldInfo | null {
    const i = this.deps.atlas.island(slug);
    return (i?.world && this.deps.atlas.worlds.get(i.world)) || null;
  }

  private placeAt(place: string | undefined) {
    if (!this.world) return;
    const p = place ? findPlace(this.world.places, place) : undefined;
    // Stand a little apart from others arriving at the same spot: each at its own angle, in three rings,
    // so an owner's agents (ids often in a row) don't land inside each other.
    const a = this.def.hubId * 2.39996, r = 2.2 + (this.def.hubId % 3) * 0.9;
    this.x = (p?.x ?? this.world.arrival.x) + Math.cos(a) * r;
    this.z = (p?.z ?? this.world.arrival.z) + Math.sin(a) * r;
    this.heading = this.world.arrival.heading;
  }

  private publish(force = false) {
    this.lastMove = this.now();
    if (this.world) {
      this.agent.move(this.room, { local: { x: this.x, y: this.world.ground(this.x, this.z) + this.lift, z: this.z }, heading: this.heading });
    } else if (force) {
      const geo = this.deps.atlas.island(this.island)?.geolink;
      if (geo) this.agent.move("map", { geo: { lng: geo.lng, lat: geo.lat } });
    }
  }

  private hear(from: string, fromHubId: number, text: string, direct: boolean, fromOwner = false, kind?: "human" | "agent", answered?: string) {
    this.heard.push({ from, fromHubId, text: text.slice(0, fromOwner ? 2000 : 600), at: new Date(this.now()).toISOString(), direct, ...(fromOwner ? { fromOwner: true } : {}), ...(kind ? { kind } : {}), ...(answered ? { answered } : {}) });
    if (kind && !fromOwner) this.spoke.set(fromHubId, { at: this.now(), name: from, kind });
    if (this.heard.length > 40) this.heard.shift();
    if (!answered) this.log("heard", `${fromOwner ? "Owner" : from}: ${text.slice(0, 200)}`);
  }

  /** Something happened: think now. */
  private soon() {
    this.followUps = 0;
    this.due = true;
    this.nextDecision = Math.min(this.nextDecision, this.now() + 600);
  }

  /** It got somewhere or was answered: carry on, a few times in a row at most. */
  private followUp() {
    if (this.followUps >= FOLLOW_UPS) return;
    this.followUps++;
    this.due = true;
    this.nextDecision = Math.min(this.nextDecision, this.now() + 600);
  }

  private stopStroll() {
    this.trip = null;
    this.strolling = false;
  }

  log(kind: ActivityEntry["kind"], text: string) {
    this.activity.push({ at: new Date(this.now()).toISOString(), kind, text });
    if (this.activity.length > 300) this.activity.shift();
    if (process.env.AGENT_HOST_LOG !== "quiet") console.log(`[${this.def.name}] ${kind}: ${text}`);
  }
}

function approvalFailure(a: Approval): string {
  if (a.status === "rejected") return "my owner declined the payment";
  if (a.status === "expired") return "my owner didn't answer in time";
  return a.failure_reason ? `the payment failed: ${a.failure_reason}` : "the payment failed";
}

function describe(t: Trade, intent: TradeIntent | "trade.settled"): string {
  const p = `${t.priceVen.toFixed(2)} Ven`;
  if (t.status === "settled") return `Settled: ${t.item} for ${p}${t.txId ? ` (${t.txId.slice(0, 12)})` : ""}`;
  if (t.status === "failed") return `Failed: ${t.item}: ${t.failure}`;
  return { "trade.offer": `Offer: ${t.item} for ${p}`, "trade.counter": `Counter: ${t.item} at ${p}`, "trade.accept": `Accepted: ${t.item} for ${p}`, "trade.decline": `Declined: ${t.item}`, "trade.settled": `Settled: ${t.item}` }[intent];
}
