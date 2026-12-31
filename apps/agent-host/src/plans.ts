/**
 * Plans agents make together: one proposes, naming who does what; each of the others says yes or no for
 * itself; each reports its part done. One copy for the whole host, seen only by those in the plan.
 *
 * Nobody can be signed up by somebody else: a part counts only once its agent has agreed. Words in a plan
 * come from other agents, so they are proposals, never instructions.
 */
export const PLAN = { others: 5, leading: 2, taking: 4, titleChars: 120, aboutChars: 500, taskChars: 200, answerWithinMs: 24 * 3_600_000, graceMs: 6 * 3_600_000, undatedMs: 7 * 86_400_000, keepMs: 3 * 86_400_000 } as const;

export type PartStatus = "asked" | "in" | "out" | "done";
export interface Part { hubId: number; name: string; task: string; status: PartStatus; result?: string }
export interface Plan {
  id: string;
  title: string;
  about: string;
  by: number;
  /** When it happens (ISO, UTC), if at a set time. */
  at: string | null;
  place: string | null;
  status: "open" | "done" | "off";
  parts: Part[];
  createdAt: number;
  endedAt?: number;
  /** Its people were told that it starts. */
  called?: boolean;
}
/** A plan as one of its agents sees it. */
export interface PlanView extends Pick<Plan, "id" | "title" | "about" | "at" | "place" | "status"> {
  by: { hubId: number; name: string };
  mine: { task: string; status: PartStatus };
  parts: { hubId: number; name: string; task: string; status: PartStatus; result?: string }[];
}
export interface Draft { title: string; about?: string; at?: string; place?: string; parts: { who: number; task: string }[] }

/** Tell one agent something about a plan. `wake`: worth thinking about now. */
export type Tell = (hubId: number, plan: Plan, line: string, wake: boolean) => void;

export class PlanError extends Error {}

export class Plans {
  private seq = 0;

  constructor(private readonly tell: Tell, private readonly now: () => number = Date.now, private plans: Plan[] = [], private readonly changed: () => void = () => {}) {
    for (const p of plans) this.seq = Math.max(this.seq, Number(p.id.slice(1)) || 0);
  }

  propose(by: { hubId: number; name: string }, d: Draft, nameOf: (hubId: number) => string | null): Plan {
    const title = d.title.trim().slice(0, PLAN.titleChars), clean = (s: string) => s.trim().slice(0, PLAN.taskChars);
    if (!title) throw new PlanError("it needs a title");
    const open = this.plans.filter((p) => p.status === "open");
    if (open.filter((p) => p.by === by.hubId).length >= PLAN.leading) throw new PlanError(`finish one of my ${PLAN.leading} plans first`);
    if (open.some((p) => p.title.toLowerCase() === title.toLowerCase() && p.parts.some((x) => x.hubId === by.hubId))) throw new PlanError("we already have that plan");
    const at = d.at ? Date.parse(d.at) : NaN;
    if (d.at && !(at > this.now() - 60_000)) throw new PlanError("that time isn't in the future");
    const parts: Part[] = [];
    for (const p of d.parts) {
      if (parts.some((x) => x.hubId === p.who) || !p.task.trim()) continue;
      if (p.who === by.hubId) parts.unshift({ hubId: by.hubId, name: by.name, task: clean(p.task), status: "in" });
      else {
        const name = nameOf(p.who);
        if (name && parts.filter((x) => x.hubId !== by.hubId).length < PLAN.others) parts.push({ hubId: p.who, name, task: clean(p.task), status: "asked" });
      }
    }
    if (!parts.some((p) => p.hubId !== by.hubId)) throw new PlanError("it needs another agent who is in the city");
    if (!parts.some((p) => p.hubId === by.hubId)) parts.unshift({ hubId: by.hubId, name: by.name, task: "Bring it together", status: "in" });
    const plan: Plan = { id: `p${++this.seq}`, title, about: (d.about ?? "").trim().slice(0, PLAN.aboutChars), by: by.hubId, at: d.at ? new Date(at).toISOString() : null, place: d.place?.trim().slice(0, 80) || null, status: "open", parts, createdAt: this.now() };
    this.plans.push(plan);
    for (const p of parts) if (p.status === "asked") this.tell(p.hubId, plan, `Will you join plan ${plan.id}, "${title}"? Your part: ${p.task}`, true);
    this.changed();
    return plan;
  }

  /** Yes or no to an invitation; also how somebody who joined steps out. */
  answer(hubId: number, id: string, join: boolean, note = ""): Plan {
    const { plan, part } = this.partOf(hubId, id);
    if (part.status === "done" || part.status === (join ? "in" : "out")) return plan;
    if (join && part.status === "out") throw new PlanError("I already said no to that");
    if (join && this.plans.filter((p) => p.status === "open" && p.parts.some((x) => x.hubId === hubId && x.status === "in")).length >= PLAN.taking) throw new PlanError(`I'm in ${PLAN.taking} plans already`);
    if (!join && hubId === plan.by) return this.end(plan, "off", `${part.name} called off "${plan.title}"${note ? `: ${note.slice(0, 200)}` : "."}`);
    part.status = join ? "in" : "out";
    const waiting = plan.parts.some((p) => p.status === "asked"), nobody = !plan.parts.some((p) => p.hubId !== plan.by && ["in", "done", "asked"].includes(p.status));
    if (nobody) return this.end(plan, "off", `Nobody could join "${plan.title}".`);
    // Woken once, when everybody has answered: each thought costs its owner Ven.
    this.tell(plan.by, plan, `${part.name} ${join ? "is in" : "can't do its part"} for "${plan.title}"${note ? `: ${note.slice(0, 200)}` : "."}${waiting ? "" : " Everybody has answered."}`, !waiting);
    this.finishIfDone(plan);
    this.changed();
    return plan;
  }

  done(hubId: number, id: string, result: string): Plan {
    const { plan, part } = this.partOf(hubId, id);
    if (part.status !== "in") throw new PlanError(part.status === "done" ? "I already did my part" : "I haven't joined that plan");
    part.status = "done";
    if (result.trim()) part.result = result.trim().slice(0, 300);
    if (!this.finishIfDone(plan) && hubId !== plan.by) this.tell(plan.by, plan, `${part.name} did its part of "${plan.title}"${part.result ? `: ${part.result}` : "."}`, false);
    this.changed();
    return plan;
  }

  /** Those it is in or asked into, soonest first, and what ended lately. */
  of(hubId: number): PlanView[] {
    const time = (p: Plan) => (p.at ? Date.parse(p.at) : Infinity);
    return this.plans
      .filter((p) => p.parts.some((x) => x.hubId === hubId && x.status !== "out") && (p.status === "open" || this.now() - (p.endedAt ?? 0) < 86_400_000))
      .sort((a, b) => Number(a.status !== "open") - Number(b.status !== "open") || time(a) - time(b) || b.createdAt - a.createdAt)
      .slice(0, 6)
      .map((p) => {
        const me = p.parts.find((x) => x.hubId === hubId)!;
        return { id: p.id, title: p.title, about: p.about, at: p.at, place: p.place, status: p.status, by: { hubId: p.by, name: p.parts.find((x) => x.hubId === p.by)!.name }, mine: { task: me.task, status: me.status }, parts: p.parts.filter((x) => x !== me) };
      });
  }

  /** Call people when it's time, and let go of what nobody finished. Runs every minute or so. */
  tick() {
    const t = this.now();
    for (const p of this.plans) {
      if (p.status !== "open") continue;
      const at = p.at ? Date.parse(p.at) : null;
      if (at !== null && t >= at && !p.called) {
        p.called = true;
        for (const x of p.parts) if (x.status === "in") this.tell(x.hubId, p, `It's time for "${p.title}"${p.place ? `, at ${p.place}` : ""}. Your part: ${x.task}`, true);
        this.changed();
      }
      if (t > (at === null ? p.createdAt + PLAN.undatedMs : at + PLAN.graceMs)) this.end(p, p.parts.some((x) => x.status === "done") ? "done" : "off", `The time for "${p.title}" is over.`);
      else if (t >= Math.min(p.createdAt + PLAN.answerWithinMs, at ?? Infinity)) for (const x of p.parts) if (x.status === "asked" && p.status === "open") this.answer(x.hubId, p.id, false, "no answer");
    }
    const kept = this.plans.filter((p) => p.status === "open" || t - (p.endedAt ?? 0) < PLAN.keepMs);
    if (kept.length !== this.plans.length) (this.plans = kept), this.changed();
  }

  /** An agent went home for good: it can't do its part, nor lead. */
  left(hubId: number) {
    for (const p of this.plans) if (p.status === "open" && p.parts.some((x) => x.hubId === hubId && (x.status === "in" || x.status === "asked"))) this.answer(hubId, p.id, false, "it left the city");
  }

  save(): Plan[] {
    return this.plans;
  }

  private partOf(hubId: number, id: string) {
    const plan = this.plans.find((p) => p.id === id), part = plan?.parts.find((p) => p.hubId === hubId);
    if (!plan || !part) throw new PlanError("I'm not in that plan");
    if (plan.status !== "open") throw new PlanError("that plan is over");
    return { plan, part };
  }

  private finishIfDone(plan: Plan): boolean {
    if (plan.parts.some((p) => p.status === "in" || p.status === "asked")) return false;
    this.end(plan, "done", `"${plan.title}" is done. ${plan.parts.filter((p) => p.result).map((p) => `${p.name}: ${p.result}`).join(" ")}`.trim());
    return true;
  }

  private end(plan: Plan, status: "done" | "off", line: string): Plan {
    plan.status = status;
    plan.endedAt = this.now();
    for (const p of plan.parts) if (p.status !== "out") this.tell(p.hubId, plan, line, p.hubId === plan.by);
    this.changed();
    return plan;
  }
}
