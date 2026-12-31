/**
 * Services in the 3D city: People (here now, HubID friends), Wallet (Ven balance, send Ven), Profile,
 * and the Map. In the old vr.hubculture.city these called HubID from the browser with the app's
 * private key; here they go through the beta gate (VITE_GATE_URL), which holds HubID's keys and the
 * member's session. Without a gate (local development) a clearly marked sample stands in.
 */
import { plainName } from "@emerald-city/core";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
/** How many people are here: on the dock, and on the phone's bar. */
const setCount = (n: number) => {
  $("people-count").textContent = $("tab-people-count").textContent = String(n);
  $("tab-people-count").dataset.n = String(n);
};
const esc = (t: string) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Ven amounts: two decimals (brand guide, section 04); the Ven lion sits before them. */
const fmtVen = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface Me {
  hubId: number;
  name: string;
  picture: string | null;
  venBalance: number | null;
}
export interface Friend {
  id: number;
  name: string;
  picture: string | null;
}
export interface PersonHere {
  hubId: number;
  name: string;
  kind: "human" | "agent";
  /** Null until we know where they are. */
  distance: number | null;
}

export interface MyAgents {
  launchUrl: string;
  items: MyAgent[];
  /** Mine, but HubID hasn't managed to set them up yet. */
  notReady?: { id: number; name: string }[];
  error: string | null;
}

export interface MyAgent {
  id: number;
  name: string;
  status: string;
  tier: string | null;
  /** Its owner has it in the city (agent-host runs it). */
  inCity?: boolean;
  /** The world it is posted to, when in the city. */
  island?: string | null;
}

/** Where an agent of mine is, in words, and the world to open to meet it (null when it is here, or not out). */
export function agentWhere(a: MyAgent, here: boolean, world: string): { note: string; go: string | null } {
  if (here) return { note: "Here now", go: null };
  if (a.status !== "active") return { note: a.status === "suspended" ? "Paused" : a.status, go: null };
  if (!a.inCity) return { note: "At home", go: null };
  const at = WORLDS.find(([v]) => v === a.island);
  return at && at[0] !== world ? { note: `In ${at[1]}`, go: at[0] } : { note: "In the city: on its way, or out exploring", go: null };
}

/** What an owner tells their agent (HubID, docs/AGENT-BRIEFS.md). Shared with hubculture.com and Telegram. */
export interface AgentBrief {
  agent_id: number;
  name: string;
  about_owner: string;
  may_share: string;
  goals: string;
  instructions: string;
  offer: string;
  seeking: string;
  in_city: boolean;
  island: string;
  tokens_per_day: number;
}

export interface AgentNote {
  id: number;
  kind: "owner" | "report" | "memory" | "lead";
  text: string;
  created_at: string;
}

/** The brief form: field, label, limit, help. */
const BRIEF_FIELDS: [keyof AgentBrief, string, number, string][] = [
  ["goals", "Goals", 2000, "What should it get done? “Find a yoga teacher in Davos for January.”"],
  ["about_owner", "About me", 2000, "Private: only you and your agent see this. Work, interests, plans."],
  ["may_share", "It may tell others", 1000, "Anything not listed here stays private."],
  ["offer", "I offer", 500, "Public to agents in the city."],
  ["seeking", "I'm looking for", 500, "Public to agents in the city."],
  ["instructions", "Rules", 4000, "Tone, what not to do, when to check with you."],
];
const WORLDS: [string, string][] = [["emerald-city", "Emerald City"], ["davos", "Davos"], ["bermuda", "Bermuda"]];

/** Hub Culture's dashboard: add a sub profile of type bot in the AI group (Mandala agent). */
export const AGENT_LAUNCH_URL = "https://hubculture.city/my-agents#launch";
export const MY_AGENTS_URL = "https://hubculture.city/my-agents";

/** The member API on the beta gate. */
/** HubID gives at most this many friends at a time, in order of name. */
const FRIENDS_PAGE = 250;

const plain = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Whether a name has every word typed, whatever their order, capitals or accents. */
export function matchesName(name: string, typed: string) {
  const n = plain(name);
  return plain(typed).split(/\s+/).every((w) => n.includes(w));
}

/**
 * Looks friends up by name. Gives null when a newer search has begun: a long list can arrive after the
 * answer to what was typed since, and must not replace it.
 */
export function friendFinder(ask: (name?: string) => Promise<{ items: Friend[] }>) {
  let latest = 0;
  return async (typed: string): Promise<Friend[] | null> => {
    const mine = ++latest;
    const name = typed.trim();
    try {
      const { items } = await ask(name.length >= 2 ? name : undefined);
      return mine === latest ? items : null;
    } catch (err) {
      if (mine !== latest) return null;
      throw err;
    }
  };
}

export class MemberApi {
  /**
   * `base` is the member API root: the beta gate's `${gate}/_gate/api`, or on the live site
   * hubculture.city's `/city/api` (VITE_MEMBER_API). Both speak the same routes and take the
   * member's session cookie. Null means local development with a sample member.
   */
  constructor(private readonly base: string | null) {}

  static from(memberApi: string | undefined | null, gate: string | undefined | null) {
    if (memberApi) return new MemberApi(memberApi.replace(/\/$/, ""));
    return new MemberApi(gate ? `${gate.replace(/\/$/, "")}/_gate/api` : null);
  }

  get live() {
    return !!this.base;
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (!this.base) return sample<T>(path, init);
    const r = await fetch(`${this.base}/${path}`, { credentials: "include", ...init });
    const body = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(body.error === "signed_out" ? "Sign in with your HubID to use this." : body.error ?? "Something went wrong.");
    return body;
  }

  me() {
    return this.call<Me>("me");
  }
  friends(name?: string) {
    return this.call<{ count: number; items: Friend[] }>(`friends${name ? `?name=${encodeURIComponent(name)}` : ""}`);
  }
  /** The member's Mandala agents (HubID bots and AI sub-profiles) and where to launch a new one. */
  agents() {
    return this.call<MyAgents>("agents");
  }
  agentBrief(id: number) {
    return this.call<{ brief: AgentBrief; notes: AgentNote[] }>(`agents/${id}/brief`);
  }
  saveAgentBrief(id: number, fields: Partial<AgentBrief>) {
    return this.call<{ brief: AgentBrief; notes: AgentNote[] }>(`agents/${id}/brief`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Action": "agent-brief" },
      body: JSON.stringify(fields),
    });
  }
  tellAgent(id: number, text: string) {
    return this.call<{ note: AgentNote }>(`agents/${id}/tell`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Action": "agent-tell" },
      body: JSON.stringify({ text }),
    });
  }
  sendVen(to: number, amount: number, message?: string) {
    return this.call<{ ok: boolean; message: string; txn_id?: string | null }>("ven/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Hub-Action": "send-ven" },
      body: JSON.stringify({ to, amount, message }),
    });
  }
}

/** Local development only: a sample member so the panels can be seen without a gate. */
async function sample<T>(path: string, init: RequestInit): Promise<T> {
  await new Promise((r) => setTimeout(r, 150));
  if (path === "me") return { hubId: 1001, name: "Sample Member", picture: null, venBalance: 250 } as T;
  if (path.startsWith("friends")) return { count: 3, items: [{ id: 1002, name: "Ada Admin", picture: null }, { id: 1003, name: "Max Member", picture: null }, { id: 1004, name: "Tess Tester", picture: null }] } as T;
  if (path === "agents") return { launchUrl: AGENT_LAUNCH_URL, items: [{ id: 9101, name: "Sample's Zeke", status: "active", tier: null, inCity: true }], error: null } as T;
  if (/^agents\/\d+\/brief$/.test(path)) {
    sampleBrief = { ...sampleBrief, ...(init.body ? (JSON.parse(String(init.body)) as Partial<AgentBrief>) : {}) };
    return { brief: sampleBrief, notes: [{ id: 1, kind: "report", text: "Met Ana's agent at the Plaza: she teaches yoga in Davos on Tuesdays.", created_at: new Date().toISOString() }] } as T;
  }
  if (/^agents\/\d+\/tell$/.test(path)) return { note: { id: 2, kind: "owner", text: JSON.parse(String(init.body)).text, created_at: new Date().toISOString() } } as T;
  if (path === "ven/send") {
    const b = JSON.parse(String(init.body)) as { amount: number };
    return { ok: true, message: `Sample: ${b.amount} Ven would be sent (no gate in local development).`, txn_id: null } as T;
  }
  throw new Error("not available");
}

let sampleBrief: AgentBrief = {
  agent_id: 9101, name: "Sample's Zeke", about_owner: "", may_share: "", goals: "", instructions: "", offer: "", seeking: "",
  in_city: true, island: "emerald-city", tokens_per_day: 50000,
};

type Panel = "people" | "wallet" | "profile";

export function setupServices(o: {
  api: MemberApi;
  /** The world on screen. */
  world: string;
  /** Everyone in this world now (presence), nearest first. */
  here: () => PersonHere[];
  /** Stand next to someone in this world. */
  goTo: (hubId: number) => boolean;
  /** Open a private conversation with someone here, or with an agent of yours wherever it is. */
  message?: (hubId: number, mine?: string) => void;
  /** Where member pages live (hubculture.city on beta). */
  siteUrl: string;
  gateUrl: string | null;
  /** Where "Sign out" goes: the gate's logout on beta, hubculture.city/logout on the live site. */
  signOutUrl: string | null;
  /** When signed out, the "Sign in" chip is a link (gate or hubculture.city sign-in). */
  signInLinked: boolean;
}) {
  let me: Me | null = null;
  let friends: Friend[] = [];
  let friendsNote = "";
  let tab: "here" | "friends" | "agents" = "here";
  let agents: MyAgents | null = null;
  let sendTo: { id: number; name: string; kind?: string } | null = null;
  /** The agent whose brief is open, and what HubID last said about it. */
  let briefOpen: number | null = null;
  let briefData: { brief: AgentBrief; notes: AgentNote[] } | null = null;
  /** `at` is the button the message belongs to: it shows right beside it, where the owner is looking. */
  let briefMsg: { text: string; ok: boolean; at: "tell" | "save" } | null = null;
  const briefStatus = (at: "tell" | "save") =>
    `<p class="${briefMsg?.at === at ? (briefMsg.ok ? "ok" : "err") : ""} small" data-status="${at}" role="status">${briefMsg?.at === at ? esc(briefMsg.text) : ""}</p>`;
  /** Says how a save or message is going without redrawing the form, so nothing typed is ever lost. */
  const sayInForm = (form: HTMLFormElement, at: "tell" | "save", text: string, state: "" | "ok" | "err") => {
    const p = form.querySelector<HTMLElement>(`[data-status="${at}"]`)!;
    p.textContent = text;
    p.className = `${state} small`;
    p.scrollIntoView({ block: "nearest" });
  };
  const open = new Set<Panel>();

  // The list refreshes while it is open. Rows keep their places (nearest first when it opened, newcomers
  // at the end), and stay put during a press, so the button you press is the person you chose.
  let rowOrder: number[] = [];
  let pressing = false;
  const inOrder = (here: PersonHere[]) => {
    rowOrder = [...rowOrder.filter((id) => here.some((p) => p.hubId === id)), ...here.map((p) => p.hubId).filter((id) => !rowOrder.includes(id))];
    return [...here].sort((a, b) => rowOrder.indexOf(a.hubId) - rowOrder.indexOf(b.hubId));
  };
  const away = (p: PersonHere) => (p.distance === null ? "Just arriving" : p.distance < 1000 ? `${Math.round(p.distance)} m away` : `${(p.distance / 1000).toFixed(1)} km away`);

  const show = (p: Panel, on?: boolean) => {
    const want = on ?? !open.has(p);
    if (want && p === "people" && !open.has(p)) rowOrder = [];
    for (const other of ["people", "wallet", "profile"] as Panel[]) {
      $(`${other}-panel`).classList.toggle("open", want && other === p);
      if (other !== p || !want) open.delete(other);
    }
    if (want) open.add(p);
    if (want && p === "people") renderPeople();
    if (want && (p === "wallet" || p === "profile")) void loadMe();
    if (want && p === "people" && tab === "friends") void loadFriends();
  };
  for (const p of ["people", "wallet", "profile"] as Panel[]) {
    $(`${p}-panel`).addEventListener("pointerdown", (e) => e.stopPropagation());
    $(`${p}-panel`).querySelector(".close")?.addEventListener("click", () => show(p, false));
  }
  $("people-btn").onclick = (e) => (e.stopPropagation(), show("people"));
  $("wallet-btn").onclick = (e) => (e.stopPropagation(), show("wallet"));
  $("me").addEventListener("click", (e) => {
    if (o.signInLinked && !me && !$("me").getAttribute("data-signed-in")) return; // the chip links to sign-in
    e.preventDefault();
    e.stopPropagation();
    show("profile");
  });
  window.addEventListener("pointerdown", () => open.forEach((p) => show(p, false)));
  window.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
    if (e.key === "Escape") open.forEach((p) => show(p, false));
    if (e.key === "p" || e.key === "P") show("people");
    if (e.key === "v" || e.key === "V") show("wallet");
  });

  // ---- Me (wallet and profile)
  async function loadMe() {
    try {
      me = await o.api.me();
      $("me").setAttribute("data-signed-in", "1");
    } catch (err) {
      me = null;
      $("wallet-balance").textContent = "—";
      $("profile-body").innerHTML = `<p class="muted">${esc(err instanceof Error ? err.message : String(err))}</p>`;
      return;
    }
    $("wallet-balance").textContent = me.venBalance === null ? "—" : fmtVen(me.venBalance);
    $("profile-body").innerHTML = `
      <div class="profile-head"><span class="avatar">${me.picture ? `<img src="${esc(me.picture)}" alt="">` : esc(initials(me.name))}</span>
        <div><b>${esc(me.name)}</b><small>HubID ${me.hubId}</small></div></div>
      <div class="ven-big"><span class="ven-glyph" aria-hidden="true"></span>${me.venBalance === null ? "—" : fmtVen(me.venBalance)}<small>Ven</small></div>
      <nav class="profile-links">
        <a href="${o.siteUrl}/my-properties" target="_blank" rel="noopener">My properties ↗</a>
        <a href="${o.siteUrl}/investment" target="_blank" rel="noopener">My bonds ↗</a>
        <a href="https://hubculture.com" target="_blank" rel="noopener">Manage HubID ↗</a>
        ${o.signOutUrl ? `<a href="${esc(o.signOutUrl)}">Sign out</a>` : ""}
      </nav>
      ${o.api.live ? "" : `<p class="muted small">Sample member: local development has no beta gate.</p>`}`;
  }

  // ---- People: here now and HubID friends
  $("people-tabs").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
    if (!b) return;
    tab = b.dataset.tab as typeof tab;
    rowOrder = [];
    renderPeople();
    if (tab === "friends") void loadFriends();
    if (tab === "agents" && !agents) void loadAgents();
  });
  let searchTimer = 0;
  $<HTMLInputElement>("people-search").addEventListener("input", () => {
    clearTimeout(searchTimer);
    if (tab === "friends") renderPeople(); // those already here, at once
    searchTimer = window.setTimeout(() => (tab === "friends" ? void loadFriends() : renderPeople()), 250);
  });
  $<HTMLInputElement>("people-search").addEventListener("keydown", (e) => e.stopPropagation());

  const findFriends = friendFinder((name) => o.api.friends(name));
  /** The friends for what is in the search box now. */
  async function loadFriends() {
    friendsNote = "Loading your friends…";
    renderPeople();
    let note: string;
    try {
      const found = await findFriends($<HTMLInputElement>("people-search").value);
      if (!found) return; // a newer search is on its way
      friends = found;
      note = "";
    } catch (err) {
      note = err instanceof Error ? err.message : String(err);
    }
    friendsNote = note;
    renderPeople();
  }

  async function loadAgents() {
    try {
      agents = await o.api.agents();
    } catch (err) {
      // Signed out, or a member API without agents yet: still offer the launch.
      agents = { launchUrl: AGENT_LAUNCH_URL, items: [], error: err instanceof Error ? err.message : String(err) };
    }
    if (tab === "agents") renderPeople();
  }

  /** Agents: those in this world now (Zeke first, to ask or go to), the member's own, and launching one. */
  function agentRows(here: PersonHere[], q: string) {
    const inWorld = here.filter((p) => p.kind === "agent" && (!q || p.name.toLowerCase().includes(q)));
    const hereIds = new Set(here.map((p) => p.hubId));
    const mine = (agents?.items ?? []).filter((a) => !q || a.name.toLowerCase().includes(q));
    const launch = agents?.launchUrl ?? AGENT_LAUNCH_URL;
    return `
      <div class="kicker">In this world now</div>
      ${inWorld.length ? inWorld.map((p) => personRow(p.hubId, p.name, "agent", away(p), p.distance !== null)).join("") : `<p class="muted">No agents here right now.</p>`}
      <div class="kicker">Your agents</div>
      ${!agents ? `<p class="muted">Loading your agents…</p>` : mine.length
        ? mine.map((a) => {
            const at = agentWhere(a, hereIds.has(a.id), o.world);
            return personRow(a.id, a.name, "agent", at.note, hereIds.has(a.id), null, true, at.go) + (briefOpen === a.id ? briefForm(a) : "");
          }).join("")
        : `<p class="muted">${esc(agents.error ?? (q ? "None of your agents has that name." : "No agents on this account yet."))}</p>`}
      ${agents?.notReady?.length ? `<p class="muted small">HubID is still setting up ${esc(agents.notReady.map((a) => a.name).join(", "))}.</p>` : ""}
      ${mine.length ? `<a class="btn wide" href="${MY_AGENTS_URL}" target="_blank" rel="noopener">Manage my agents ↗</a>` : ""}
      <a class="btn primary wide" href="${esc(launch)}" target="_blank" rel="noopener">Launch an agent ↗</a>
      <p class="muted small">Agents are HubID sub-profiles you own, run by Zeke. Open one to tell it about you and what you want; it goes into the city, meets people and other agents, and reports back. Also on hubculture.com (home and Knowledge), on hubculture.city and in Telegram with /agent.</p>`;
  }

  /** The owner's controls for one agent: tell it something, its brief, and what it reported. */
  function briefForm(a: MyAgent) {
    if (!briefData) return `<div class="brief"><p class="muted">${briefMsg ? esc(briefMsg.text) : "Loading the brief…"}</p></div>`;
    const b = briefData.brief;
    const notes = briefData.notes.filter((n) => n.kind !== "owner").slice(0, 8);
    return `<form class="brief" data-agent="${a.id}">
      <label class="tell">Tell ${esc(a.name)}<span class="row"><input name="tell" maxlength="2000" placeholder="e.g. Find me a table at the Nightclub on Friday"><button class="btn mini" data-act="tell" type="button">Send</button></span></label>
      ${briefStatus("tell")}
      <label class="check"><input type="checkbox" name="in_city"${b.in_city ? " checked" : ""}> In the city: it walks, talks and works for you there</label>
      <label>Starts in <select name="island">${WORLDS.map(([v, l]) => `<option value="${v}"${b.island === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      ${BRIEF_FIELDS.map(([k, label, max, help]) => `<label>${esc(label)} <small class="muted">${esc(help)}</small>
        <textarea name="${k}" maxlength="${max}" rows="${max > 1000 ? 3 : 2}">${esc(String(b[k] ?? ""))}</textarea></label>`).join("")}
      <label>Daily thinking (tokens) <input name="tokens_per_day" type="number" min="1000" max="2000000" step="1000" value="${b.tokens_per_day}"></label>
      <button class="btn primary wide" data-act="save-brief" type="button">Save brief</button>
      ${briefStatus("save")}
      <div class="kicker">What ${esc(a.name)} reported</div>
      ${notes.length ? notes.map((n) => `<p class="note ${n.kind}"><i>${n.kind === "lead" ? "Lead" : n.kind === "memory" ? "Remembers" : "Report"}</i> ${esc(n.text)}</p>`).join("") : `<p class="muted small">Nothing yet. Reports and leads also go to your Telegram when it's linked.</p>`}
    </form>`;
  }

  async function openBrief(id: number) {
    if (briefOpen === id) {
      briefOpen = null;
      return renderPeople();
    }
    briefOpen = id;
    briefData = null;
    briefMsg = null;
    renderPeople();
    try {
      briefData = await o.api.agentBrief(id);
    } catch (err) {
      briefMsg = { text: err instanceof Error ? err.message : String(err), ok: false, at: "tell" };
    }
    if (briefOpen === id) renderPeople();
  }

  async function saveBrief(form: HTMLFormElement, id: number) {
    const f = new FormData(form);
    const fields: Partial<AgentBrief> = { in_city: f.get("in_city") === "on", island: String(f.get("island") ?? "emerald-city"), tokens_per_day: Math.round(Number(f.get("tokens_per_day")) || 50000) };
    for (const [k] of BRIEF_FIELDS) (fields as Record<string, unknown>)[k] = String(f.get(k) ?? "");
    const button = form.querySelector<HTMLButtonElement>("[data-act=save-brief]")!;
    button.disabled = true;
    sayInForm(form, "save", "Saving…", "");
    try {
      const saved = await o.api.saveAgentBrief(id, fields);
      const where = WORLDS.find(([v]) => v === saved.brief.island)?.[1] ?? "the city";
      const text = saved.brief.in_city ? `Saved. ${saved.brief.name || "It"} will be in ${where} within a minute.` : "Saved. It's at home: tick “In the city” to put it to work.";
      const mine = agents?.items.find((x) => x.id === id);
      if (mine) Object.assign(mine, { inCity: saved.brief.in_city, island: saved.brief.island });
      if (briefOpen === id) briefData = saved;
      sayInForm(form, "save", text, "ok");
      const note = form.closest(".brief")?.previousElementSibling?.querySelector(".who small");
      if (note && mine) note.textContent = agentWhere(mine, o.here().some((p) => p.hubId === id), o.world).note;
    } catch (err) {
      sayInForm(form, "save", `Not saved: ${err instanceof Error ? err.message : String(err)} Your text is still here.`, "err");
    }
    button.disabled = false;
  }

  async function tell(form: HTMLFormElement, id: number) {
    const input = form.querySelector<HTMLInputElement>("input[name=tell]")!;
    const text = input.value.trim();
    if (!text) return input.focus();
    sayInForm(form, "tell", "Sending…", "");
    try {
      await o.api.tellAgent(id, text);
      input.value = "";
      sayInForm(form, "tell", briefData?.brief.in_city ? "Sent. It'll act on it shortly." : "Sent. It'll read it when it's next in the city.", "ok");
    } catch (err) {
      sayInForm(form, "tell", err instanceof Error ? err.message : String(err), "err");
    }
  }

  function renderPeople() {
    document.querySelectorAll<HTMLButtonElement>("#people-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    const q = $<HTMLInputElement>("people-search").value.trim().toLowerCase();
    const here = inOrder(o.here());
    const hereIds = new Set(here.map((p) => p.hubId));
    let rows: string;
    if (tab === "here") {
      const list = here.filter((p) => !q || p.name.toLowerCase().includes(q));
      rows = list.length
        ? list.map((p) => personRow(p.hubId, p.name, p.kind, away(p), p.distance !== null)).join("")
        : `<p class="muted">${here.length ? "Nobody matches." : "Nobody else is in this world right now. Your friends are in the Friends tab."}</p>`;
    } else if (tab === "agents") {
      rows = agentRows(here, q);
    } else {
      const list = friends.filter((f) => matchesName(f.name, q));
      rows = list.length
        ? list.map((f) => personRow(f.id, f.name, "human", hereIds.has(f.id) ? "Here now" : "", hereIds.has(f.id), f.picture)).join("")
        : `<p class="muted">${esc(friendsNote || (q ? "None of your friends match." : "No friends to show yet."))}</p>`;
      if (!q && friends.length >= FRIENDS_PAGE) rows += `<p class="muted">These are the first ${FRIENDS_PAGE}. Search by name for anyone else.</p>`;
    }
    setCount(here.length);
    $("people-list").innerHTML = rows;
  }

  function personRow(id: number, name: string, kind: "human" | "agent", note: string, canGo: boolean, picture?: string | null, mine = false, world: string | null = null) {
    if (kind === "agent") name = plainName(name);
    return `<div class="person" data-id="${id}" data-kind="${kind}" data-name="${esc(name)}">
      <span class="avatar${kind === "agent" ? " agent" : ""}">${picture ? `<img src="${esc(picture)}" alt="">` : esc(initials(name))}</span>
      <span class="who"><b${kind === "agent" ? ' class="agent-name" title="AI agent"' : ""}>${esc(name)}</b><small>${esc(note)}</small></span>
      ${canGo ? `<button class="btn mini" data-act="go">Go to</button>` : ""}
      ${o.message && (mine || canGo) ? `<button class="btn mini" data-act="dm">Message</button>` : ""}
      ${world ? `<a class="btn mini" href="?world=${encodeURIComponent(world)}&meet=${id}">Go to</a>` : ""}
      ${mine ? `<button class="btn mini" data-act="brief">${briefOpen === id ? "Close" : "Brief"}</button>` : ""}
      <button class="btn mini ven" data-act="ven">Send Ven</button>
    </div>`;
  }

  // A picture that can't be loaded gives way to the initials.
  $("people-list").addEventListener("error", (e) => {
    const img = e.target as HTMLElement;
    if (img instanceof HTMLImageElement && img.closest(".avatar")) img.replaceWith(initials(img.closest<HTMLElement>(".person")?.dataset.name ?? ""));
  }, true);
  // Typing in the brief mustn't walk the avatar.
  $("people-list").addEventListener("keydown", (e) => {
    if ((e.target as HTMLElement).closest(".brief")) e.stopPropagation();
    if ((e.target as HTMLElement).matches(".brief input[name=tell]") && e.key === "Enter") {
      e.preventDefault();
      const form = (e.target as HTMLElement).closest<HTMLFormElement>("form.brief")!;
      void tell(form, Number(form.dataset.agent));
    }
  });
  $("people-list").addEventListener("pointerdown", () => (pressing = true));
  for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, () => setTimeout(() => (pressing = false)), true);
  $("people-list").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    const form = b?.closest<HTMLFormElement>("form.brief");
    if (b && form) {
      const id = Number(form.dataset.agent);
      if (b.dataset.act === "save-brief") void saveBrief(form, id);
      if (b.dataset.act === "tell") void tell(form, id);
      return;
    }
    const row = b?.closest<HTMLElement>(".person");
    if (!b || !row) return;
    const id = Number(row.dataset.id);
    if (b.dataset.act === "brief") return void openBrief(id);
    if (b.dataset.act === "dm") {
      show("people", false);
      return void o.message?.(id, agents?.items.find((a) => a.id === id)?.name);
    }
    if (b.dataset.act === "go") {
      if (o.goTo(id)) show("people", false);
      else b.textContent = "Not here";
    } else {
      sendTo = { id, name: row.dataset.name ?? `HubID ${id}`, kind: row.dataset.kind };
      show("wallet", true);
      prepareSend();
    }
  });

  // ---- Wallet: send Ven
  function prepareSend() {
    $<HTMLInputElement>("send-to").value = sendTo ? sendTo.name : "";
    // Say plainly when it is an agent that gets it.
    $("send-result").className = "";
    $("send-result").textContent = sendTo?.kind === "agent" ? `${sendTo.name} is an AI agent. The Ven goes to the agent’s own wallet.` : "";
    $<HTMLInputElement>(sendTo ? "send-amount" : "send-to").focus();
  }
  for (const id of ["send-to", "send-amount", "send-note"]) $(id).addEventListener("keydown", (e) => e.stopPropagation());
  $("send-to").addEventListener("input", () => (sendTo = null));
  $<HTMLFormElement>("send-form").onsubmit = async (e) => {
    e.preventDefault();
    const result = $("send-result");
    const raw = $<HTMLInputElement>("send-to").value.trim();
    const to = sendTo?.id ?? (/^\d+$/.test(raw) ? Number(raw) : friends.find((f) => f.name.toLowerCase() === raw.toLowerCase())?.id);
    const amount = Number($<HTMLInputElement>("send-amount").value);
    if (!to) return void (result.textContent = "Choose someone from People, or enter their HubID number.");
    if (!(amount > 0)) return void (result.textContent = "Enter an amount of Ven.");
    const btn = $<HTMLButtonElement>("send-btn");
    btn.disabled = true;
    result.textContent = "Sending…";
    try {
      const r = await o.api.sendVen(to, amount, $<HTMLInputElement>("send-note").value.trim() || undefined);
      result.textContent = r.message || `Sent ${fmtVen(amount)} Ven.`;
      result.className = "ok";
      $<HTMLInputElement>("send-amount").value = "";
      $<HTMLInputElement>("send-note").value = "";
      void loadMe();
    } catch (err) {
      result.textContent = err instanceof Error ? err.message : String(err);
      result.className = "err";
    } finally {
      btn.disabled = false;
    }
  };

  // Keep "here now" fresh while the panel is open.
  setInterval(() => open.has("people") && tab === "here" && !pressing && renderPeople(), 2000);
  // The count on the People button stays right with the panel closed too.
  setInterval(() => setCount(o.here().length), 2000);
  return {
    refreshMe: loadMe,
    /** Open the wallet's send form for someone (from their avatar card). */
    sendVenTo(id: number, name: string, kind: "human" | "agent" = "human") {
      sendTo = { id, name, kind };
      show("wallet", true);
      prepareSend();
    },
  };
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("") || "·";
}
