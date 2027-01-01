/**
 * What's on in Davos, day by day, for the board outside the ICON: the Hub Culture events the team has marked
 * public (Zeke's GET /campus/events, from the team's own sheet) and the Hello World programme. Either can be
 * missing. Titles are other people's text: drawn or escaped, never HTML.
 */
import { escapeHtml as esc } from "./html";
import { getProgramme, type Session } from "./hello/feed";

export interface CampusEvent {
  date: string;
  start: string | null;
  end: string | null;
  venue: string;
  title: string;
  host: string;
  /** What the team wrote for the public: more about it, who may come, and its page. */
  details?: string;
  access?: string;
  link?: string;
}
export interface Entry {
  /** The day in Davos, YYYY-MM-DD, and its times there (HH:MM); no start means it is to be confirmed. */
  day: string;
  start: string | null;
  end: string | null;
  title: string;
  where: string;
  brief?: string;
  link?: string;
  linkText?: string;
}

const CAMPUS = (import.meta.env.VITE_CAMPUS_URL as string | undefined) ?? "https://api.zeke.ai/campus/events";
const HELLO = "https://hello-world.ai";

const inDavos = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Zurich", dateStyle: "short", timeStyle: "short" });
/** An instant as Davos's day and time. */
export function davosTime(at: string | number): { day: string; time: string } {
  const [day, time] = inDavos.format(new Date(at)).split(" ");
  return { day: day!, time: time! };
}

export function entries(events: CampusEvent[], sessions: Session[]): Entry[] {
  const campus = events
    .filter((e) => /^\d{4}-\d\d-\d\d$/.test(e.date))
    .map((e): Entry => ({ day: e.date, start: e.start, end: e.end, title: String(e.title), where: [e.venue, e.host, e.access].filter(Boolean).join(" · "), ...(e.details ? { brief: String(e.details) } : {}), ...(/^https:\/\//.test(e.link ?? "") ? { link: e.link, linkText: "Event page ↗" } : {}) }));
  const hello = sessions.map((s): Entry => {
    const from = davosTime(s.starts), to = davosTime(s.ends);
    return { day: from.day, start: from.time, end: to.time, title: s.title, where: "Hello World, the conference for AIs", brief: s.brief, link: `${HELLO}/session/${encodeURIComponent(s.slug)}` };
  });
  return [...campus, ...hello].sort((a, b) => `${a.day}${a.start ?? "99"}`.localeCompare(`${b.day}${b.start ?? "99"}`));
}

export const daysOf = (all: Entry[]) => [...new Set(all.map((e) => e.day))];

/** The day to open at: today, else the next with something on, else the last. */
export const dayFor = (days: string[], today: string) => days.find((d) => d >= today) ?? days[days.length - 1] ?? null;

const name = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { ...o, timeZone: "UTC" });
export const shortDay = (day: string) => ({ name: name(day, { weekday: "short" }), date: name(day, { day: "numeric" }) });
export const longDay = (day: string) => name(day, { weekday: "long", day: "numeric", month: "long" });

export const hours = (e: Entry) => (e.start ? (e.end ? `${e.start} to ${e.end}` : e.start) : "Time to be confirmed");

export function isOn(e: Entry, now: { day: string; time: string }): boolean {
  if (!e.start || !e.end || e.day !== now.day) return false;
  return e.start <= now.time && (now.time < e.end || e.end < e.start); // one that ends after midnight is on until then
}

/** Where a day's list starts: at what is on or next, if the day is today. */
export function firstRow(list: Entry[], now: { day: string; time: string }): number {
  if (list[0]?.day !== now.day) return 0;
  const i = list.findIndex((e) => isOn(e, now) || !e.start || e.start >= now.time);
  return i < 0 ? list.length : i;
}

export function dayHtml(list: Entry[], now: { day: string; time: string }): string {
  return list.map((e) => {
    const head = `<b>${esc(hours(e))}</b> ${esc(e.title)}${isOn(e, now) ? ` <i class="ai">On now</i>` : ""}<br><small class="muted">${esc(e.where)}</small>`;
    const link = e.link ? `<a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(e.linkText ?? "Read it ↗")}</a>` : "";
    return e.brief || link
      ? `<details><summary>${head}</summary><p>${esc(e.brief ?? "")} ${link}</p></details>`
      : `<div class="event">${head}</div>`;
  }).join("");
}

async function campusEvents(): Promise<CampusEvent[]> {
  const r = await fetch(CAMPUS, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status}`);
  const { events } = (await r.json()) as { events?: CampusEvent[] };
  return Array.isArray(events) ? events : [];
}

/** Both schedules, each kept as it last was when it can't be reached; null until either has answered. */
export function schedules(campus = campusEvents, hello = async () => (await getProgramme()).sessions) {
  let events: CampusEvent[] | null = null, sessions: Session[] | null = null;
  return async (): Promise<Entry[] | null> => {
    [events, sessions] = await Promise.all([campus().catch(() => events), hello().catch(() => sessions)]);
    return events || sessions ? entries(events ?? [], sessions ?? []) : null;
  };
}
