/**
 * Keeps agent-host in step with what owners asked for in HubID. Every `pollMs` it reads the agents
 * whose owners switched "In the city" on (from hubculture.com, Telegram or the city itself):
 *
 * - a new one gets a session token for its own sub-profile, its saved memories, and a runtime;
 * - a running one picks up brief changes (goals, rules, what it may share…);
 * - one that's gone (switched off, suspended) is stopped;
 * - one with a new owner starts afresh for them: nothing the last owner told it goes along.
 *
 * Owner messages ("tell Nova …") are collected every `inboxMs`; session tokens are renewed well
 * before they expire. Reports, memories and leads go back to HubID and, when the owner's Telegram is
 * linked, to Telegram through Zeke.
 */
import type { AgentDef, AgentRuntime, BriefUpdate, DirectoryEntry, NoteSink } from "./runtime";
import type { CityAgentRecord, CityHost } from "./hubid";

export interface SupervisorOptions {
  host: CityHost;
  runtimes: Map<number, AgentRuntime>;
  /** Builds and starts a runtime for a definition. */
  launch: (def: AgentDef) => AgentRuntime;
  /** Defaults for what the brief doesn't say. */
  defaults: Pick<AgentDef, "venPer1kTokens" | "decideEverySec">;
  /** Tell the owner on Telegram (zeke-ai-server /agents/notify). */
  notify?: (def: AgentDef, kind: "report" | "lead", text: string) => Promise<void>;
  /** An agent left the city, or changed hands. */
  onLeft?: (hubId: number) => void;
  pollMs?: number;
  inboxMs?: number;
  log?: (line: string) => void;
}

const DEFAULT_PERSONA =
  "A personal agent from Hub Culture, carrying Zeke's knowledge of the city. Warm, brief and useful; works for its owner and says so; never pretends to be human.";

export class Supervisor {
  private readonly records = new Map<number, CityAgentRecord>();
  private readonly tokenRenewAt = new Map<number, number>();
  private timers: ReturnType<typeof setInterval>[] = [];
  private syncing = false;

  constructor(private readonly o: SupervisorOptions) {}

  /** The note sink runtimes use: HubID first, then Telegram for reports and leads. */
  readonly notes: NoteSink = {
    save: async (def, kind, text) => {
      await this.o.host.addNote(def.hubId, kind, text);
      if (kind !== "memory") await this.o.notify?.(def, kind, text).catch(() => undefined);
    },
  };

  /** Agents in the city with their public offer/seeking, for runtimes looking for help. */
  directory = (self: AgentRuntime): DirectoryEntry[] => {
    const out: DirectoryEntry[] = [];
    for (const [id, rt] of this.o.runtimes) {
      if (id === self.def.hubId) continue;
      const rec = this.records.get(id);
      out.push({ hubId: id, name: rt.def.name, ownerName: rec?.owner.name ?? rt.def.ownerName ?? "", offer: rt.def.offer ?? "", seeking: rt.def.seeking ?? "", island: rt.islandSlug, here: rt.islandSlug === self.islandSlug });
    }
    // Those on the same island first, then anyone whose offer or seeking shares words with ours.
    const words = (s: string) => new Set(s.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const mine = words(`${self.def.seeking ?? ""} ${self.def.offer ?? ""} ${self.def.goals ?? ""}`);
    // (one that says nothing about itself comes last, but can still be asked along)
    const score = (e: DirectoryEntry) => (e.offer || e.seeking ? 0 : -20) + (e.here ? 10 : 0) + [...words(`${e.offer} ${e.seeking}`)].filter((w) => mine.has(w)).length;
    return out.sort((a, b) => score(b) - score(a));
  };

  start() {
    void this.sync();
    void this.collectInboxes();
    this.timers.push(setInterval(() => void this.sync(), this.o.pollMs ?? 30_000));
    this.timers.push(setInterval(() => void this.collectInboxes(), this.o.inboxMs ?? 10_000));
    return this;
  }

  stop() {
    this.timers.forEach(clearInterval);
    this.timers = [];
  }

  /** One pass: start, update and stop runtimes to match HubID. */
  async sync() {
    if (this.syncing) return;
    this.syncing = true;
    try {
      let list: CityAgentRecord[];
      try {
        list = await this.o.host.agents();
      } catch (e) {
        return this.log(`can't read agents from HubID: ${e instanceof Error ? e.message : e}`);
      }
      const wanted = new Map(list.filter((r) => r.brief?.in_city !== false && r.owner?.id).map((r) => [r.agent_id, r]));

      for (const [id, rt] of [...this.o.runtimes]) {
        if (!this.records.has(id)) continue; // agents not from HubID (agents.json) stay
        const now = wanted.get(id);
        if (now && now.owner.id === rt.def.ownerHubId) continue;
        rt.log("travelled", now ? "Has a new owner" : "Called home by its owner");
        rt.stop();
        this.o.runtimes.delete(id);
        this.o.onLeft?.(id);
        this.records.delete(id);
        this.tokenRenewAt.delete(id);
        this.log(`stopped agent ${id}`);
      }

      for (const [id, rec] of wanted) {
        this.records.set(id, rec);
        const rt = this.o.runtimes.get(id);
        if (rt) {
          rt.updateBrief(briefUpdate(rec));
          if (Date.now() >= (this.tokenRenewAt.get(id) ?? 0)) await this.renew(rt).catch((e) => rt.log("error", `Token renewal failed: ${e instanceof Error ? e.message : e}`));
          continue;
        }
        try {
          const s = await this.o.host.session(id);
          const def = this.definition(rec, s.token);
          const started = this.o.launch(def);
          this.tokenRenewAt.set(id, Date.now() + renewIn(s.expiresIn));
          this.o.runtimes.set(id, started);
          started.memory = await this.o.host
            .notes(id, ["memory", "lead"], 30)
            .then((ns) => ns.map((n) => ({ kind: n.kind as "memory" | "lead", text: n.text, at: n.created_at })))
            .catch(() => []);
          this.log(`started agent ${id} (${rec.name}) for owner ${rec.owner.id}`);
        } catch (e) {
          this.log(`can't start agent ${id}: ${e instanceof Error ? e.message : e}`);
        }
      }
    } finally {
      this.syncing = false;
    }
  }

  /** Owner messages waiting for each running HubID agent. */
  async collectInboxes() {
    for (const id of this.records.keys()) {
      const rt = this.o.runtimes.get(id);
      if (!rt) continue;
      try {
        for (const n of await this.o.host.inbox(id)) rt.ownerSays(n.text);
      } catch {
        // HubID busy or the agent was just removed; next round.
      }
    }
  }

  private async renew(rt: AgentRuntime) {
    const s = await this.o.host.session(rt.def.hubId);
    rt.renewToken(s.token);
    this.tokenRenewAt.set(rt.def.hubId, Date.now() + renewIn(s.expiresIn));
  }

  private definition(rec: CityAgentRecord, token: string): AgentDef {
    const b = rec.brief;
    return {
      hubId: rec.agent_id,
      token,
      ownerHubId: rec.owner.id,
      name: rec.name || b.name || `Agent ${rec.agent_id}`,
      persona: DEFAULT_PERSONA,
      instructions: b.instructions ?? "",
      island: b.island || "emerald-city",
      tokensPerDay: clamp(b.tokens_per_day, 1_000, 2_000_000, 50_000),
      venPer1kTokens: this.o.defaults.venPer1kTokens,
      maxAutoPayVen: clamp(b.max_auto_pay_ven, 0, 2_500, 5),
      decideEverySec: this.o.defaults.decideEverySec,
      ...briefUpdate(rec),
    };
  }

  private log(line: string) {
    (this.o.log ?? console.log)(`agent-host: ${line}`);
  }
}

function briefUpdate(rec: CityAgentRecord): BriefUpdate {
  const b = rec.brief;
  return {
    name: rec.name || b.name || undefined,
    ownerName: rec.owner.name ?? "",
    aboutOwner: b.about_owner ?? "",
    mayShare: b.may_share ?? "",
    goals: b.goals ?? "",
    instructions: b.instructions ?? "",
    offer: b.offer ?? "",
    seeking: b.seeking ?? "",
    island: b.island || "emerald-city",
    place: b.place ?? "",
    tokensPerDay: clamp(b.tokens_per_day, 1_000, 2_000_000, 50_000),
    maxAutoPayVen: clamp(b.max_auto_pay_ven, 0, 2_500, 5),
  };
}

/** Renew at 80% of the token's life, and at least a minute ahead. */
function renewIn(expiresInSec: number) {
  return Math.max(60_000, Math.min(expiresInSec * 800, expiresInSec * 1000 - 60_000));
}

function clamp(v: unknown, lo: number, hi: number, dflt: number) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
