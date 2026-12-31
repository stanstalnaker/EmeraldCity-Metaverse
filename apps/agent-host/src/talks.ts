/**
 * An agent's conversations with other agents. Each thought starts from nothing, so without this an agent
 * would answer a line without knowing what it had said before. It also ends conversations: two polite
 * agents could thank each other for ever, and their owners pay for every turn.
 */
export const TALK = { linesPerRun: 6, runEndsMs: 20 * 60_000, linesPerDay: 60, shown: 8, talks: 4 } as const;

export interface TalkLine { me: boolean; text: string; at: number }
export interface Talk { hubId: number; name: string; lines: TalkLine[]; /** What this agent has said since the conversation began. */ mine: number }
/** A conversation as the brain sees it. */
export interface TalkView { with: { hubId: number; name: string }; lines: { from: "me" | "them"; text: string }[]; turnsLeft: number }

export class Talks {
  private readonly talks = new Map<number, Talk>();
  private sent: number[] = [];

  constructor(private readonly now: () => number, saved: Talk[] = [], private readonly changed: () => void = () => {}) {
    for (const t of saved) this.talks.set(t.hubId, t);
  }

  /** They said something. False when this conversation has run its course: remember it, don't answer. */
  heard(hubId: number, name: string, text: string): boolean {
    const t = this.open(hubId, name);
    this.add(t, false, text);
    return this.left(hubId) > 0;
  }

  said(hubId: number, name: string, text: string) {
    const t = this.open(hubId, name);
    this.add(t, true, text);
    t.mine++;
    this.sent.push(this.now());
  }

  /** How many more lines it may say to them now. */
  left(hubId: number): number {
    const t = this.talks.get(hubId), day = this.now() - 86_400_000;
    this.sent = this.sent.filter((at) => at > day);
    return Math.max(0, Math.min(TALK.linesPerRun - (t && !this.over(t) ? t.mine : 0), TALK.linesPerDay - this.sent.length));
  }

  /** It already said just that to them in this conversation. */
  repeats(hubId: number, text: string): boolean {
    const t = this.talks.get(hubId), same = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    return !!t && !this.over(t) && t.lines.some((l) => l.me && same(l.text) === same(text));
  }

  /** Its owner asked for something, or a plan moved: there is something new to talk about. */
  renew(hubId?: number) {
    for (const t of this.talks.values()) if (hubId === undefined || t.hubId === hubId) t.mine = 0;
  }

  /** The latest conversations, newest first. */
  view(): TalkView[] {
    return [...this.talks.values()]
      .filter((t) => t.lines.length && this.now() - t.lines.at(-1)!.at < 86_400_000)
      .sort((a, b) => b.lines.at(-1)!.at - a.lines.at(-1)!.at)
      .slice(0, TALK.talks)
      .map((t) => ({ with: { hubId: t.hubId, name: t.name }, lines: t.lines.map((l) => ({ from: l.me ? "me" : "them", text: l.text })), turnsLeft: this.left(t.hubId) }));
  }

  save(): Talk[] {
    return [...this.talks.values()].slice(-20);
  }

  private over(t: Talk) {
    return this.now() - (t.lines.at(-1)?.at ?? 0) > TALK.runEndsMs;
  }

  private open(hubId: number, name: string): Talk {
    const t = this.talks.get(hubId) ?? { hubId, name, lines: [], mine: 0 };
    if (this.over(t)) t.mine = 0;
    t.name = name || t.name;
    this.talks.delete(hubId); // the newest goes last
    this.talks.set(hubId, t);
    return t;
  }

  private add(t: Talk, me: boolean, text: string) {
    t.lines.push({ me, text: text.slice(0, 400), at: this.now() });
    t.lines = t.lines.slice(-TALK.shown);
    this.changed();
  }
}
