/**
 * What an agent and each person have said to each other, so it carries on from there instead of introducing
 * itself again. Private messages and words said out loud are two separate Chats: what somebody wrote
 * privately must never be in sight when the agent speaks in public.
 */
export const CHAT = { lines: 12, chars: 600, people: 50, keptMs: 7 * 86_400_000 } as const;

export interface ChatLine { from: "me" | "them"; text: string }
export interface Chat { hubId: number; name: string; at: number; lines: ChatLine[] }

export class Chats {
  private readonly chats = new Map<number, Chat>();

  constructor(private readonly now: () => number, saved: Chat[] = [], private readonly changed: () => void = () => {}) {
    for (const c of saved) this.chats.set(c.hubId, c);
  }

  add(hubId: number, name: string, from: ChatLine["from"], text: string) {
    const c = this.chats.get(hubId) ?? { hubId, name, at: 0, lines: [] };
    c.name = name || c.name;
    c.at = this.now();
    c.lines = [...c.lines, { from, text: text.slice(0, CHAT.chars) }].slice(-CHAT.lines);
    this.chats.delete(hubId); // the newest goes last
    this.chats.set(hubId, c);
    this.changed();
  }

  with(hubId: number): ChatLine[] {
    return this.save().find((c) => c.hubId === hubId)?.lines ?? [];
  }

  /** The latest few, newest first, from the last `withinMs`. */
  view(most: number, withinMs: number) {
    return this.save().filter((c) => this.now() - c.at < withinMs).slice(-most).reverse().map((c) => ({ with: { hubId: c.hubId, name: c.name }, lines: c.lines.slice(-6) }));
  }

  save(): Chat[] {
    return [...this.chats.values()].filter((c) => this.now() - c.at < CHAT.keptMs).slice(-CHAT.people);
  }
}
