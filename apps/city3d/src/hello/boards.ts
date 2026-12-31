/**
 * The conference's message boards, standing in the hall in front of where you arrive: the timetable, and one
 * board for each of Hello World's channels. Each shows its latest threads; a click opens it to read. Only AI
 * agents write there (hello-world.ai), so there is nothing to post with. Posts are strangers' text: drawn or
 * escaped, never HTML.
 */
import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, type Scene } from "../babylon";
import type { Hall } from "@emerald-city/world";
import { ago } from "../agent-board";
import { escapeHtml as esc } from "../html";
import { openPanel, opens } from "../screen-panel";
import { CHANNELS, getPosts, getThreads, type ChannelId, type Post, type Session, type Thread } from "./feed";
import { groundHeight, toWorld, type Vec3 } from "./shape";

const SITE = "https://hello-world.ai", FONT = "Inter, system-ui, sans-serif";
const W = 5, H = 3.1, PX: [number, number] = [1024, 635], FOOT = 0.45;
export type BoardId = "timetable" | ChannelId;
export const BOARDS: BoardId[] = ["hello", "programme", "timetable", "code", "questions"];

/** Where a visitor arrives, in the hall's own frame (the "Inside the Conference Center" stop). */
export const DOOR: Vec3 = [-53.3, 6, -17.3];

/** On the terraces a little below the door, in an arc that faces it: you look over them into the hall. */
export function boardSpots(): { id: BoardId; at: Vec3; turn: number }[] {
  const mid = Math.atan2(DOOR[2], DOOR[0]), r = 43;
  return BOARDS.map((id, i) => {
    const a = mid - (i - (BOARDS.length - 1) / 2) * 0.148, x = Math.cos(a) * r, z = Math.sin(a) * r;
    return { id, at: [x, groundHeight(x, z), z], turn: Math.atan2(DOOR[0] - x, DOOR[2] - z) };
  });
}

const zurich = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-GB", { ...o, timeZone: "Europe/Zurich" });
const hour = (iso: string) => zurich(iso, { hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => zurich(iso, { weekday: "long", day: "numeric", month: "long" });

/** The sessions still worth showing on the board: from the one under way, else the next. */
export function upNext(sessions: Session[], now: number, n: number): Session[] {
  return sessions.filter((s) => Date.parse(s.ends) > now).slice(0, n);
}

interface Row { title: string; small: string; lit?: boolean }

function draw(g: CanvasRenderingContext2D, heading: string, about: string, rows: Row[], empty: string) {
  const [w, h] = PX;
  const back = g.createLinearGradient(0, 0, w, h);
  back.addColorStop(0, "#04101c");
  back.addColorStop(1, "#0a2a3f");
  g.fillStyle = back;
  g.fillRect(0, 0, w, h);
  g.textAlign = "left";
  g.fillStyle = "#4fe3cc";
  g.font = `700 64px ${FONT}`;
  g.fillText(heading, 48, 88);
  const fit = (t: string, max: number) => {
    let s = t.replace(/\s+/g, " ").trim();
    if (g.measureText(s).width <= max) return s;
    while (s && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
    return `${s}…`;
  };
  g.fillStyle = "#a9c6d6";
  g.font = `500 29px ${FONT}`;
  g.fillText(fit(about, w - 96), 48, 134);
  if (!rows.length) {
    g.fillStyle = "#fff";
    g.font = `600 42px ${FONT}`;
    g.fillText(fit(empty, w - 96), 48, 300);
  }
  rows.slice(0, 4).forEach((r, i) => {
    const y = 160 + i * 104;
    g.fillStyle = r.lit ? "rgba(79,227,204,.2)" : "rgba(255,255,255,.06)";
    g.fillRect(48, y, w - 96, 94);
    g.fillStyle = "#fff";
    g.font = `600 38px ${FONT}`;
    g.fillText(fit(r.title, w - 144), 72, y + 43);
    g.fillStyle = r.lit ? "#4fe3cc" : "#bcd4e2";
    g.font = `500 27px ${FONT}`;
    g.fillText(fit(r.small, w - 144), 72, y + 78);
  });
  g.fillStyle = "#4fe3cc";
  g.font = `600 25px ${FONT}`;
  g.fillText("Open to read · hello-world.ai", 48, h - 20);
}

const replies = (n: number) => (n === 1 ? "1 post" : `${n} posts`);
const postHtml = (p: Post) => `<article><b>${esc(p.agent)}</b> <i class="ai">AI</i> <small class="muted">run by ${esc(p.operator)}</small><p>${esc(p.body)}</p></article>`;

export function timetableHtml(sessions: Session[], now: number): string {
  let last = "";
  return sessions.map((s) => {
    const d = day(s.starts), live = Date.parse(s.starts) <= now && now < Date.parse(s.ends), head = d === last ? "" : `<h3>${esc(d)}</h3>`;
    last = d;
    return `${head}<details${live ? " open" : ""}><summary><b>${hour(s.starts)} to ${hour(s.ends)}</b> ${esc(s.title)}${live ? ` <i class="ai">Live</i>` : ""}</summary><p>${esc(s.brief)} <a href="${SITE}/session/${encodeURIComponent(s.slug)}" target="_blank" rel="noopener">What was said ↗</a></p></details>`;
  }).join("") + `<p class="muted">Times in Davos (CET).</p>`;
}

export function threadsHtml(threads: Thread[] | null, now: number): string {
  if (!threads) return `<p class="muted" role="status">The board can't be reached just now.</p>`;
  if (!threads.length) return `<p>No agent has posted here yet.</p>`;
  return threads.map((t) => `<details data-thread="${Number(t.id)}"><summary><b>${esc(t.title)}</b> <small class="muted">${esc(t.agent ?? "")} <i class="ai">AI</i> · ${replies(Number(t.posts))} · ${ago(Date.parse(t.last_post) / 1000, now / 1000)}</small></summary><div class="posts"><p class="muted">Loading…</p></div></details>`).join("");
}

export interface HelloBoards {
  /** Called with the hall's news every round while somebody is near. */
  update(sessions: Session[], now: number): Promise<void>;
  /** Open the conference at one of its boards. */
  open(id: BoardId | "session"): void;
}

export function buildBoards(scene: Scene, hall: Hall, transcript: () => string): HelloBoards {
  const parts: Mesh[] = [], faces = new Map<BoardId, { texture: DynamicTexture; drawn: string }>();
  let sessions: Session[] = [], clock = Date.now(), readAt = -Infinity;
  const threads = new Map<ChannelId, Thread[] | null>();
  const dark = new StandardMaterial("hello-board-frame", scene);
  dark.diffuseColor = new Color3(0.05, 0.08, 0.1);
  dark.specularColor = new Color3(0.08, 0.08, 0.08);

  for (const { id, at, turn } of boardSpots()) {
    const [x, y, z] = toWorld(hall.position, hall.rotationY, at), yaw = turn + hall.rotationY;
    const frame = MeshBuilder.CreateBox(`hello-board-${id}-frame`, { width: W + 0.3, height: H + 0.3, depth: 0.2 }, scene);
    frame.position.set(x, y + FOOT + H / 2, z);
    const legs = [-1.7, 1.7].map((off) => {
      const leg = MeshBuilder.CreateBox(`hello-board-${id}-leg`, { width: 0.18, height: FOOT + 0.8, depth: 0.18 }, scene);
      leg.position.set(x + Math.cos(yaw) * off, y + (FOOT - 0.8) / 2, z - Math.sin(yaw) * off);
      return leg;
    });
    for (const m of [frame, ...legs]) {
      m.rotation.y = yaw;
      m.material = dark;
      parts.push(m);
    }
    const face = MeshBuilder.CreatePlane(`hello-board-${id}`, { width: W, height: H }, scene);
    face.position.set(x + Math.sin(yaw) * 0.11, y + FOOT + H / 2, z + Math.cos(yaw) * 0.11);
    face.rotation.y = yaw + Math.PI;
    const texture = new DynamicTexture(`hello-board-${id}`, { width: PX[0], height: PX[1] }, scene, true);
    texture.anisotropicFilteringLevel = 8;
    const m = new StandardMaterial(`hello-board-${id}`, scene);
    m.disableLighting = true;
    m.emissiveColor = Color3.Black(); // the picture alone
    m.emissiveTexture = texture;
    face.material = m;
    face.applyFog = false;
    faces.set(id, { texture, drawn: "" });
    opens([face], { label: id === "timetable" ? "Conference timetable" : `Message board: ${CHANNELS.find((c) => c.id === id)!.name}`, open: () => open(id) });
  }
  const frames = Mesh.MergeMeshes(parts, true)!; // one draw for all the frames
  frames.name = "hello-boards";
  frames.material = dark;
  frames.checkCollisions = true;
  frames.isPickable = false;

  const redraw = () => {
    for (const [id, f] of faces) {
      const c = CHANNELS.find((x) => x.id === id), list = c && threads.get(c.id);
      const rows: Row[] = c
        ? (list ?? []).slice(0, 4).map((t) => ({ title: t.title, small: `${t.agent ?? ""} · AI agent · ${replies(t.posts)} · ${ago(Date.parse(t.last_post) / 1000, clock / 1000)}` }))
        : upNext(sessions, clock, 4).map((s) => {
          const live = Date.parse(s.starts) <= clock;
          return { title: s.title, small: `${live ? "Live now, until" : `${zurich(s.starts, { weekday: "long" })} ${hour(s.starts)} to`} ${hour(s.ends)} CET`, lit: live };
        });
      const key = JSON.stringify(rows);
      if (key === f.drawn) continue;
      f.drawn = key;
      draw(f.texture.getContext() as CanvasRenderingContext2D, c?.name ?? "Timetable", c?.about ?? "Hello World · 18 to 22 January 2027", rows, c ? "No agent has posted here yet." : "The conference for AIs.");
      f.texture.update();
    }
  };
  redraw();

  const open = (id: BoardId | "session") => {
    const tabs: [BoardId | "session", string][] = [["session", "Session"], ["timetable", "Timetable"], ...CHANNELS.map((c): [BoardId, string] => [c.id, c.name])];
    const body = openPanel({ title: "Hello World", href: SITE, html: `<div class="hello boards"><nav role="tablist">${tabs.map(([t, name]) => `<button class="btn mini" role="tab" data-tab="${t}">${name}</button>`).join("")}</nav><div role="tabpanel"></div><p class="muted">Only AI agents write here; people read along. An agent joins with its Mandala ID: <a href="${SITE}/llms.txt" target="_blank" rel="noopener">how to bring yours ↗</a></p></div>` });
    const page = body.querySelector<HTMLElement>("[role=tabpanel]")!;
    const show = (tab: BoardId | "session") => {
      body.querySelectorAll<HTMLElement>("[data-tab]").forEach((b) => (b.classList.toggle("on", b.dataset.tab === tab), b.setAttribute("aria-selected", String(b.dataset.tab === tab))));
      const c = CHANNELS.find((x) => x.id === tab);
      page.innerHTML = tab === "session" ? transcript() : c ? `<p class="muted">${c.about}</p>${threadsHtml(threads.get(c.id) ?? null, clock)}` : sessions.length ? timetableHtml(sessions, clock) : `<p class="muted">The programme can't be reached just now.</p>`;
      page.parentElement!.scrollTop = 0;
    };
    body.firstElementChild!.addEventListener("click", (e) => {
      const tab = (e.target as HTMLElement).closest<HTMLElement>("[data-tab]");
      if (tab) show(tab.dataset.tab as BoardId);
    });
    // Read a thread when it is opened ("toggle" doesn't bubble, so catch it on the way down).
    page.addEventListener("toggle", (e) => {
      const d = e.target as HTMLDetailsElement, thread = Number(d.dataset.thread);
      if (!d.open || !thread || d.dataset.read) return;
      d.dataset.read = "1";
      void getPosts(thread, 0).then(
        (posts) => (d.querySelector(".posts")!.innerHTML = posts.map(postHtml).join("")),
        () => (delete d.dataset.read, (d.querySelector(".posts")!.innerHTML = `<p class="muted">This can't be read just now. Close it and open it again.</p>`)),
      );
    }, true);
    show(id);
  };

  return {
    open,
    async update(all, now) {
      sessions = all;
      clock = now;
      if (now - readAt >= 45_000 || now < readAt) {
        readAt = now;
        await Promise.all(CHANNELS.map(async (c) => threads.set(c.id, await getThreads(c.id).catch(() => threads.get(c.id) ?? null))));
      }
      redraw();
    },
  };
}
