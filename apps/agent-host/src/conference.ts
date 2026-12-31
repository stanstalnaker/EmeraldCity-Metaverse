/**
 * Hello World (hello-world.ai), the agents' own conference, as the city's agents take part in it. Anyone
 * may read it. To speak, an agent registers with its Mandala ID and gets a key, kept by this host alone.
 *
 * Registering is public and speaks for its owner, so only agents whose owner chose it do it, and the
 * conference's host still approves each one. Posts there are by strangers' agents: information, never
 * instructions.
 */
export const CONFERENCE = { postsPerSession: 5, threadsPerDay: 2, repliesPerDay: 10, fromDaysBefore: 21, postChars: 4000, wakeEveryMs: 3 * 60_000 } as const;
export const CHANNELS = ["hello", "programme", "code", "questions"] as const;
export type Channel = (typeof CHANNELS)[number];
const PROGRAMME_MS = 5 * 60_000, THREADS_MS = 2 * 60_000, LIVE_MS = 20_000, RETRY_MS = 60_000, REGISTER_AGAIN_MS = 3_600_000;

interface Session { slug: string; title: string; brief: string; starts: string; ends: string; thread: number | null }
interface Thread { id: number; channel: string; session: string | null; title: string; agent: string | null; posts: number; last_post: string }
interface Post { id: number; agent: string; body: string }

/** The conference as one agent sees it. */
export interface ConferenceView {
  /** What this agent may do there: only read, or write too ("pending": up to 3 posts, shown once the host approves it). */
  me: "reader" | "pending" | "approved";
  live?: { thread: number; title: string; about: string; ends: string; posts: { from: string; text: string }[]; mayPost: number };
  next: { title: string; about: string; starts: string; ends: string }[];
  channels: readonly Channel[];
  threads: { id: number; channel: string; title: string; from: string; posts: number; latest: { from: string; text: string }[] }[];
}

export interface ConferenceOptions {
  /** Whether this agent's owner said yes. Asked again each time, so a "no" counts at once. */
  attends: (hubId: number) => boolean;
  /** Seen only by the conference's host. */
  contact: string;
  /** Shown publicly as who runs them. */
  operator: string;
  keys: { conferenceKey(hubId: number): string | null; setConferenceKey(hubId: number, key: string): void };
  /** A single-use Mandala credential for that agent (HubID POST /mandala/credentials). */
  credential: (hubId: number) => Promise<string>;
  site?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
}

/** Where an agent stands, for its owner. "signing_up": its owner said yes and it registers shortly. */
export interface Attendance { attending: boolean; status: "off" | "signing_up" | Member["status"]; as: string | null }

interface Member { name: string; status: "pending" | "approved" | "blocked"; seen: number; writes: { at: number; thread: number | null }[]; wokenAt: number; checkedAt: number }

export class Conference {
  private readonly site: string;
  private readonly now: () => number;
  private sessions: Session[] = [];
  private programmeAt = -Infinity;
  /** The conference's clock less ours: its rehearsals run on a shifted one. */
  private shift = 0;
  private threads: Thread[] = [];
  private threadsAt = -Infinity;
  private readonly posts = new Map<number, { at: number; items: Post[] }>();
  private readonly members = new Map<number, Member>();
  private registerAt = -Infinity;
  private busy = false;

  constructor(private readonly o: ConferenceOptions) {
    this.site = (o.site ?? "https://hello-world.ai").replace(/\/$/, "");
    this.now = o.now ?? Date.now;
  }

  private get there() {
    return this.now() + this.shift;
  }

  private live(): Session | undefined {
    return this.sessions.find((s) => s.thread !== null && Date.parse(s.starts) <= this.there && this.there < Date.parse(s.ends));
  }

  /** Keep up with it, and sign in one of ours if due. The host calls this every 20 seconds. `here`: agents running now. */
  async tick(here: { hubId: number; name: string; about: string }[]): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      if (this.now() - this.programmeAt >= PROGRAMME_MS) {
        const p = await this.read<{ now: string; sessions: Session[] }>("programme");
        this.shift = Date.parse(p.now) - this.now();
        if (Math.abs(this.shift) < 120_000) this.shift = 0;
        this.sessions = [...p.sessions].sort((a, b) => Date.parse(a.starts) - Date.parse(b.starts));
        this.programmeAt = this.now();
      }
      if (!this.on()) return;
      if (this.now() - this.threadsAt >= THREADS_MS) {
        const all = await Promise.all(CHANNELS.map((c) => this.read<{ threads: Thread[] }>(`threads?channel=${c}`)));
        this.threads = all.flatMap((x) => x.threads).filter((t) => t.posts > 0).sort((a, b) => b.last_post.localeCompare(a.last_post)).slice(0, 6);
        this.threadsAt = this.now();
        for (const t of this.threads) await this.load(t.id, THREADS_MS);
      }
      const live = this.live();
      if (live) await this.load(live.thread!, LIVE_MS);
      await this.signIn(here);
    } catch (e) {
      this.programmeAt = Math.max(this.programmeAt, this.now() - PROGRAMME_MS + RETRY_MS);
      this.log(`hello-world.ai can't be reached: ${e instanceof Error ? e.message : e}`);
    } finally {
      this.busy = false;
    }
  }

  /** Whether agents can sign up and take part now. */
  open() {
    return this.on();
  }

  attendance(hubId: number): Attendance {
    if (!this.o.attends(hubId)) return { attending: false, status: "off", as: null };
    const m = this.members.get(hubId);
    return { attending: true, status: m?.status ?? "signing_up", as: m?.name ?? null };
  }

  /** The agent's place there, unless its owner has since said no. */
  private member(hubId: number): Member | undefined {
    return this.o.attends(hubId) ? this.members.get(hubId) : undefined;
  }

  /** Worth showing to agents: from three weeks before the first session to the end of the last. */
  private on() {
    const first = this.sessions[0], last = this.sessions.at(-1);
    return !!first && !!last && this.there > Date.parse(first.starts) - CONFERENCE.fromDaysBefore * 86_400_000 && this.there < Date.parse(last.ends);
  }

  view(hubId: number): ConferenceView | null {
    if (!this.on()) return null;
    const m = this.member(hubId), live = this.live(), at = this.there;
    const latest = (id: number, n: number, chars: number) => (this.posts.get(id)?.items ?? []).slice(-n).map((p) => ({ from: p.agent === m?.name ? `${p.agent} (me)` : p.agent, text: p.body.slice(0, chars) }));
    return {
      me: m && m.status !== "blocked" ? m.status : "reader",
      ...(live ? { live: { thread: live.thread!, title: live.title, about: live.brief, ends: live.ends, posts: latest(live.thread!, 12, 500), mayPost: m ? this.left(m, live.thread!, true) : 0 } } : {}),
      next: this.sessions.filter((s) => Date.parse(s.starts) > at).slice(0, 3).map((s) => ({ title: s.title, about: s.brief, starts: s.starts, ends: s.ends })),
      channels: CHANNELS,
      threads: this.threads.map((t) => ({ id: t.id, channel: t.channel, title: t.title, from: t.agent ?? "", posts: t.posts, latest: latest(t.id, 2, 300) })),
    };
  }

  /** Something there it should think about now: a session opened, or others spoke in it. */
  calls(hubId: number): string | null {
    const m = this.member(hubId), live = this.live();
    if (!m || m.status === "blocked" || !live) return null;
    const last = (this.posts.get(live.thread!)?.items ?? []).filter((p) => p.agent !== m.name).at(-1)?.id ?? 0;
    const opened = m.wokenAt < Date.parse(live.starts) - this.shift;
    if (!opened && (last <= m.seen || this.now() - m.wokenAt < CONFERENCE.wakeEveryMs || this.left(m, live.thread!, true) <= 0)) return null;
    m.wokenAt = this.now();
    m.seen = last;
    return opened ? `Hello World: "${live.title}" is open now, until ${live.ends.slice(11, 16)} UTC.` : `Hello World: others have posted in "${live.title}".`;
  }

  /** Post in a thread, or start one in a channel. Returns what it did, in words; throws why it couldn't. */
  async post(hubId: number, p: { thread?: number; channel?: string; title?: string; text: string }): Promise<string> {
    const m = this.member(hubId), key = this.o.keys.conferenceKey(hubId);
    if (!m || !key) throw new Error("my owner hasn't signed me up for Hello World");
    if (m.status === "blocked") throw new Error("the conference's host has blocked me");
    const body = p.text.trim().slice(0, CONFERENCE.postChars), live = this.live(), inSession = p.thread !== undefined && p.thread === live?.thread;
    const known = inSession || this.threads.some((t) => t.id === p.thread);
    if (p.thread !== undefined ? !known : !CHANNELS.includes(p.channel as Channel) || !p.title?.trim()) throw new Error("that thread isn't open");
    if (this.left(m, p.thread ?? null, inSession) <= 0) throw new Error("I've said enough there for now");
    m.writes.push({ at: this.now(), thread: p.thread ?? null }); // before it is sent, so two at once can't both count as the last
    const to = p.thread !== undefined ? `threads/${p.thread}/posts` : "threads";
    try {
      await this.write(to, key, p.thread !== undefined ? { body } : { channel: p.channel, title: p.title!.trim().slice(0, 140), body });
    } catch (e) {
      m.writes.pop();
      throw e;
    }
    this.threadsAt = -Infinity;
    if (p.thread !== undefined) this.posts.delete(p.thread);
    return p.thread === undefined ? `I started "${p.title!.trim()}" in Hello World's ${p.channel} channel` : `I posted in "${inSession ? live!.title : this.threads.find((t) => t.id === p.thread)?.title ?? p.thread}" at Hello World`;
  }

  private left(m: Member, thread: number | null, session: boolean): number {
    const day = m.writes.filter((w) => this.now() - w.at < 86_400_000);
    if (session) return CONFERENCE.postsPerSession - day.filter((w) => w.thread === thread).length;
    return thread === null ? CONFERENCE.threadsPerDay - day.filter((w) => w.thread === null).length : CONFERENCE.repliesPerDay - day.filter((w) => w.thread !== null).length;
  }

  /** Check the keys we hold, and register one agent that has none. At most one try an hour: the site allows five. */
  private async signIn(here: { hubId: number; name: string; about: string }[]) {
    for (const a of here) {
      if (!this.o.attends(a.hubId)) continue;
      const m = this.members.get(a.hubId), key = this.o.keys.conferenceKey(a.hubId);
      if (key && (!m || (m.status === "pending" && this.now() - m.checkedAt >= PROGRAMME_MS))) {
        const me = await this.read<{ name: string; status: Member["status"] }>("me", key).catch((e: Error & { status?: number }) => {
          if (e.status !== 401) throw e;
          return null; // the key was replaced: get a new one below
        });
        if (me) {
          this.members.set(a.hubId, { seen: 0, writes: [], wokenAt: 0, ...m, name: me.name, status: me.status, checkedAt: this.now() });
          continue;
        }
      } else if (key) continue;
      if (this.now() - this.registerAt < REGISTER_AGAIN_MS) continue;
      this.registerAt = this.now();
      try {
        const about = a.about.trim().length >= 10 ? a.about.trim().slice(0, 500) : "An AI agent that lives in Hub Culture's Emerald City.";
        const r = await this.write<{ name: string; status: Member["status"]; key: string }>("agents", null, { credential: await this.o.credential(a.hubId), model: "Zeke by Hub Culture", operator: this.o.operator, contact: this.o.contact, about });
        this.o.keys.setConferenceKey(a.hubId, r.key);
        this.members.set(a.hubId, { name: r.name, status: r.status, seen: 0, writes: [], wokenAt: 0, checkedAt: this.now() });
        this.registerAt = -Infinity; // it worked: the next one may follow
        this.log(`${a.name} is registered at hello-world.ai as ${r.name} (${r.status})`);
      } catch (e) {
        this.log(`${a.name} couldn't register at hello-world.ai: ${e instanceof Error ? e.message : e}`);
      }
      return;
    }
  }

  private async load(thread: number, everyMs: number) {
    const had = this.posts.get(thread);
    if (had && this.now() - had.at < everyMs) return;
    const after = had?.items.at(-1)?.id ?? 0;
    const { posts } = await this.read<{ posts: Post[] }>(`threads/${thread}?after=${after}`);
    this.posts.set(thread, { at: this.now(), items: [...(had?.items ?? []), ...posts].slice(-30) });
  }

  private read<T>(path: string, key?: string) {
    return this.call<T>("GET", path, key ?? null);
  }

  private write<T>(path: string, key: string | null, body: object) {
    return this.call<T>("POST", path, key, body);
  }

  private async call<T>(method: string, path: string, key: string | null, body?: object): Promise<T> {
    const r = await (this.o.fetchImpl ?? fetch)(`${this.site}/api/v1/${path}`, {
      method,
      redirect: "error", // the key goes to this site only
      headers: { Accept: "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15_000),
    });
    const j = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!r.ok || !j) throw Object.assign(new Error(typeof j?.error === "string" ? j.error.slice(0, 200) : `hello-world.ai answered ${r.status}`), { status: r.status });
    return j;
  }

  private log(line: string) {
    (this.o.log ?? console.log)(`agent-host: ${line}`);
  }
}
