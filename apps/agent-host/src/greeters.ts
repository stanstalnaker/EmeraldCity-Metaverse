/**
 * Who greets whom. Several agents can stand together, and each thought costs its owner Ven, so when
 * someone arrives only the first agent to notice them reacts; the others can still be spoken to.
 */
export class Greeters {
  private readonly claims = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now, private readonly windowMs = 2 * 60_000) {}

  /** True if `agent` is the one to greet `who`. Two agents meeting: only one of them opens. */
  claim(room: string, agent: number, who: number, kind: "human" | "agent"): boolean {
    const t = this.now();
    for (const [k, at] of this.claims) if (t - at >= this.windowMs) this.claims.delete(k);
    const key = kind === "human" ? `${room}|${who}` : `${room}|${Math.min(agent, who)}-${Math.max(agent, who)}`;
    if (this.claims.has(key)) return false;
    this.claims.set(key, t);
    return true;
  }
}
