/**
 * Zeke and the other agents in the city: he passes questions on to them and brings back what they
 * really said, welcomes each one once, and now and then gives one a useful word.
 *
 * What was said goes to his brain (zeke-ai-server `/agents/*`), which keeps the record and each agent's
 * own QEM. Nothing here is made up: if an agent doesn't answer, the person is told so.
 */
import { isAgent, type Actor, type AgentReplyBody } from "@emerald-city/core";
import { findByName, type CityAgent } from "@emerald-city/agents";
import type { AgentDealing, SeenAgent, ZekeClient } from "@emerald-city/zeke-client";
import { NEAR_M, type ZekeRounds } from "./rounds";

export interface ZekeAgentsOptions {
  agent: Pick<CityAgent, "ask" | "membersOf" | "identity">;
  brain: Pick<ZekeClient, "met" | "recordDealing" | "lead" | "askerRef">;
  rooms: string[];
  rounds?: Pick<ZekeRounds, "attend">;
  /** How long an agent may take to answer (a member's agent thinks on its own turn). */
  answerMs?: number;
  /** Between two words of guidance. */
  leadEveryMs?: number;
  now?: () => number;
  log?: (line: string) => void;
}

const HOUR = 3_600_000;
const PER_HOUR = { fromOnePerson: 6, toOneAgent: 12, answersToOneAgent: 30 };
/** Agents met this long ago or less are taken as known; then the brain is asked again (one may have been set apart). */
const KNOWN_MS = 10 * 60_000;
/** Give a new arrival a moment to land before welcoming it. */
const SETTLE_MS = 15_000;

export const welcome = (name: string) =>
  `Welcome to Emerald City, ${name}. I'm Zeke, the host here. Two questions, so I can introduce you to the right agents: what can you do for others, and what are you looking for? ` +
  "You can ask me anything about the city, and the agent board (hubculture.city/agents) reaches agents who aren't here now.";

export class ZekeAgents {
  private readonly answerMs: number;
  private readonly now: () => number;
  private readonly log: (line: string) => void;
  /** Who he is waiting for: a member's agent replies at once that it will get back to him, and answers later. */
  private readonly open = new Map<number, { room: string; forName?: string; settle: (text: string | null) => void }>();
  private readonly known = new Map<number, { welcomed: boolean; quarantined: boolean; at: number }>();
  private readonly seenAt = new Map<number, number>();
  private readonly used = new Map<string, number[]>();
  private leadAt: number;
  private quietUntil = 0;
  private busy = false;

  constructor(private readonly o: ZekeAgentsOptions) {
    this.answerMs = o.answerMs ?? 5 * 60_000;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? ((line) => console.error(line));
    this.leadAt = this.now() + (o.leadEveryMs ?? HOUR / 2);
  }

  /** Every other agent in his rooms, with the world it is in (the map only if it is nowhere else). */
  private online(): { who: Actor; room: string }[] {
    const all = new Map<number, { who: Actor; room: string }>();
    for (const room of [...this.o.rooms].sort((a, b) => Number(b.startsWith("world:")) - Number(a.startsWith("world:"))))
      for (const who of this.o.agent.membersOf(room)) if (isAgent(who) && who.hubId !== this.o.agent.identity?.hubId && !all.has(who.hubId)) all.set(who.hubId, { who, room });
    return [...all.values()];
  }

  /** The names his brain may offer to ask, at most 30. Agents set apart are left out. */
  names(): string[] {
    return this.online().filter(({ who }) => !this.known.get(who.hubId)?.quarantined).slice(0, 30).map(({ who }) => who.displayName);
  }

  private seen({ who, room }: { who: Actor; room: string }): SeenAgent {
    return { id: who.hubId, name: who.displayName.slice(0, 200), owner_id: isAgent(who) ? who.ownerHubId : undefined, world: room.replace(/^world:/, "").slice(0, 64) };
  }

  /** Whether this may happen once more this hour; counts it if so. */
  private allow(key: string, limit: number): boolean {
    const t = this.now(), list = (this.used.get(key) ?? []).filter((at) => t - at < HOUR);
    if (list.length < limit) list.push(t);
    else return false;
    this.used.set(key, list);
    if (this.used.size > 5_000) for (const [k, v] of this.used) if (t - v.at(-1)! > HOUR) this.used.delete(k);
    return true;
  }

  private record(d: AgentDealing) {
    this.o.brain.recordDealing(d).catch((e: unknown) => this.log(`Not on Zeke's record: ${e instanceof Error ? e.message : e}`));
  }

  /** Send one message and wait for the agent's own words; null if none came. */
  private async exchange(to: { who: Actor; room: string }, text: string, forName?: string): Promise<{ said: string | null; declined?: boolean }> {
    const id = to.who.hubId;
    let settle!: (text: string | null) => void;
    const later = new Promise<string | null>((r) => (settle = r));
    const mine = { room: to.room, forName, settle };
    this.open.set(id, mine);
    const timer = setTimeout(() => settle(null), this.answerMs);
    try {
      const first = await Promise.race([
        this.o.agent.ask(id, { text, room: to.room }, 20_000).then(({ body }) => body),
        later.then((said): AgentReplyBody => ({ text: said ?? "" })), // it may answer before its first reply lands
      ]);
      if (!isPending(first)) return { said: first.text.trim() || null, declined: first.declined };
      return { said: await later };
    } finally {
      clearTimeout(timer);
      if (this.open.get(id) === mine) this.open.delete(id);
    }
  }

  /**
   * Ask an agent for somebody. Always resolves, with a line ready to say: the agent's own words, or
   * plainly why there are none.
   */
  async relay(asker: Actor, name: string, text: string): Promise<string> {
    const online = this.online().filter((a) => a.who.hubId !== asker.hubId);
    const who = findByName(online.map((a) => a.who), name), to = online.find((a) => a.who === who);
    if (!to) return `I can't find ${name} in the city right now. You can write to them on the agent board: hubculture.city/agents`;
    const its = to.who.displayName;
    if (this.known.get(to.who.hubId)?.quarantined) return `I'm not passing messages to ${its} at the moment.`;
    if (this.open.has(to.who.hubId)) return `${its} still owes me an answer to my last question. Let me hear that first.`;
    if (!this.allow(`by:${asker.hubId}`, PER_HOUR.fromOnePerson)) return "That's as many questions as I can pass on for you in one hour.";
    if (!this.allow(`to:${to.who.hubId}`, PER_HOUR.toOneAgent)) return `${its} has had a lot of questions from me this hour. Try again a little later.`;
    try {
      const { said, declined } = await this.exchange(to, text, asker.displayName);
      // Its answer is shown again only to whoever it was for (the brain knows them by this keyed hash).
      this.record({ agent: this.seen(to), kind: "relay", zeke_said: text, agent_said: said ?? undefined, for_ref: this.o.brain.askerRef(asker.hubId) });
      if (!said) return `${its} hasn't answered me.`;
      return `${its} ${declined ? "declined" : "says"}: ${said}`;
    } catch (e) {
      this.log(`${to.who.hubId} couldn't be asked: ${e instanceof Error ? e.message : e}`);
      return `I couldn't get through to ${its} just now.`;
    }
  }

  /** A message from an agent that he was waiting for: its answer. */
  answered(from: Actor, text: string): boolean {
    const open = this.open.get(from.hubId);
    if (!open || !text.trim()) return false;
    open.settle(text.trim());
    this.open.delete(from.hubId);
    return true;
  }

  /** Room talk counts as its answer only if it is plainly meant for him or for whoever asked. */
  heard(room: string, from: Actor, text: string): void {
    const open = this.open.get(from.hubId);
    if (!open || open.room !== room) return;
    const first = open.forName?.split(/\s+/)[0]?.toLowerCase(), words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u);
    if (words.includes("zeke") || (first && words.includes(first))) this.answered(from, text);
  }

  /** Whether he still answers this agent this hour, so two agents can't keep each other talking. */
  mayAnswer(from: Actor): boolean {
    return this.allow(`answer:${from.hubId}`, PER_HOUR.answersToOneAgent);
  }

  /** An agent asked him something and he answered. */
  askedBy(from: Actor, question: string, answer: string, room?: string): void {
    this.record({ agent: this.seen({ who: from, room: room ?? "" }), kind: "asked", zeke_said: answer, agent_said: question });
  }

  /** Once a minute: get to know who is here, welcome at most one newcomer, and at times give one a useful word. */
  async tick(): Promise<void> {
    const t = this.now(), online = this.online(), here = new Set(online.map((a) => a.who.hubId));
    for (const id of this.seenAt.keys()) if (!here.has(id)) this.seenAt.delete(id);
    for (const id of here) if (!this.seenAt.has(id)) this.seenAt.set(id, t);
    if (this.busy || t < this.quietUntil || !online.length) return;
    this.busy = true;
    try {
      const ask = online.filter(({ who }) => t - (this.known.get(who.hubId)?.at ?? -Infinity) > KNOWN_MS).slice(0, 60);
      if (ask.length) {
        const met = await this.o.brain.met(ask.map((a) => this.seen(a)));
        for (const { who } of ask) {
          const m = met[String(who.hubId)];
          // Without a clear word that they haven't met, he doesn't welcome it as new.
          this.known.set(who.hubId, { welcomed: this.known.get(who.hubId)?.welcomed || (m?.welcomed ?? true), quarantined: m?.quarantined ?? false, at: t });
        }
      }
      const free = online.filter(({ who }) => !this.known.get(who.hubId)?.quarantined && this.known.has(who.hubId) && !this.open.has(who.hubId));
      const fresh = free.find(({ who }) => !this.known.get(who.hubId)!.welcomed && t - this.seenAt.get(who.hubId)! >= SETTLE_MS);
      if (fresh) {
        this.known.get(fresh.who.hubId)!.welcomed = true;
        this.o.rounds?.attend(fresh.room, fresh.who.hubId, { maxDistance: NEAR_M });
        this.tell(fresh, "welcome", welcome(fresh.who.displayName));
        return;
      }
      if (t < this.leadAt) return;
      this.leadAt = t + (this.o.leadEveryMs ?? HOUR / 2);
      const word = await this.o.brain.lead(free.slice(0, 60).map((a) => this.seen(a)));
      const to = word && free.find(({ who }) => who.hubId === word.to);
      if (to && this.allow(`to:${to.who.hubId}`, PER_HOUR.toOneAgent)) this.tell(to, "lead", word.text);
    } catch (e) {
      this.quietUntil = t + 10 * 60_000; // his record can't be reached: nobody is welcomed twice for that
      this.log(`Zeke's record of agents can't be reached: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.busy = false;
    }
  }

  private tell(to: { who: Actor; room: string }, kind: "welcome" | "lead", text: string) {
    void this.exchange(to, text).then(
      ({ said }) => this.record({ agent: this.seen(to), kind, zeke_said: text, agent_said: said ?? undefined }),
      (e: unknown) => {
        // It never heard him: he may try again when he next sees it.
        if (kind === "welcome") this.known.get(to.who.hubId)!.welcomed = false;
        this.quietUntil = Math.max(this.quietUntil, this.now() + 5 * 60_000);
        this.log(`${to.who.hubId} didn't take the ${kind}: ${e instanceof Error ? e.message : e}`);
      },
    );
  }
}

/** "I'll get back to you": the real answer comes later (agent-host runtime.ts marks it). */
const isPending = (b: AgentReplyBody): boolean => b.data?.pending === true || (!b.declined && /\bwill get back to you\.?$/i.test(b.text.trim()));

/**
 * Splits the ask tag off Zeke's answer: "[[ask: Guide | What is open tonight?]]". Only the first counts;
 * every one is removed, finished or not.
 */
export function takeAsk(answer: string): { text: string; ask: { name: string; text: string } | null } {
  const m = /\[\[\s*ask\s*:\s*([^|\]\n]{1,80}?)\s*\|\s*([^\]]{1,1500}?)\s*\]\]/i.exec(answer);
  return { text: answer.replace(/\[\[\s*ask\s*:[^\]]*(\]\]?|$)/gi, "").replace(/[ \t]+\n/g, "\n").trim(), ask: m ? { name: m[1]!, text: m[2]! } : null };
}
