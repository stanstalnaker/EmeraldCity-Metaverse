/**
 * The schedule board outside the ICON. Click a day or an arrow on it, or turn the mouse wheel over it, to look
 * through the week where you stand; click anywhere else on it (or tap its button) to read it in the panel.
 */
import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, StandardMaterial, TransformNode, Vector3, type Scene, type UniversalCamera } from "./babylon";
import type { Pavilion } from "@emerald-city/world";
import { dayFor, dayHtml, davosTime, daysOf, firstRow, hours, isOn, longDay, schedules, shortDay, type Entry } from "./schedule";
import { openPanel, opens } from "./screen-panel";

const W = 2.2, H = 3.3, FOOT = 0.45, PX: [number, number] = [768, 1152];
const FONT = "Montserrat, Helvetica, Arial, sans-serif", NEAR = 70, EVERY_S = 300;
/** Beside the carpet to the ICON's steps, turned to whoever walks up to them (its own frame: the door is at +z). */
export const SPOT = { x: 3.1, z: 15.2, turn: -0.35 };

const TABS = { y: 196, h: 104 }, LIST = { y: 372, row: 128 }, FOOTER = { y: 1024, h: 92 };
export const ROWS = 5, MAX_DAYS = 7;

export type Hit = { day: number } | { by: number } | null;
/** What is at a point of the picture (pixels from its top left): a day, an arrow, or just the board. */
export function hitAt(px: number, py: number, days: number): Hit {
  if (days && py >= TABS.y - 12 && py <= TABS.y + TABS.h + 12) {
    const i = Math.floor((px - 40) / ((PX[0] - 80) / days));
    return i >= 0 && i < days ? { day: i } : null;
  }
  if (py >= FOOTER.y - 10 && py <= FOOTER.y + FOOTER.h + 10) {
    if (px >= 30 && px <= 300) return { by: -1 };
    if (px >= PX[0] - 300 && px <= PX[0] - 30) return { by: 1 };
  }
  return null;
}

export const clampRow = (row: number, count: number) => Math.max(0, Math.min(row, count - ROWS));

function fit(g: CanvasRenderingContext2D, t: string, max: number) {
  let s = t.replace(/\s+/g, " ").trim();
  if (g.measureText(s).width <= max) return s;
  while (s && g.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function draw(g: CanvasRenderingContext2D, all: Entry[] | null, days: string[], day: string | null, row: number, now: { day: string; time: string }) {
  const [w, h] = PX, back = g.createLinearGradient(0, 0, w, h);
  back.addColorStop(0, "#04211c");
  back.addColorStop(1, "#0a3d6b");
  g.fillStyle = back;
  g.fillRect(0, 0, w, h);
  const text = (s: string, x: number, y: number, size: number, colour: string, weight = 600, align: CanvasTextAlign = "left", max = w - 80) => {
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = colour;
    g.textAlign = align;
    g.fillText(fit(g, s, max), x, y);
  };
  text("HUB CULTURE · DAVOS 2027", 40, 74, 28, "#17c38b", 700);
  text("What's on", 40, 148, 66, "#ffffff", 800);
  if (!day || !all) {
    text(all ? "The schedule will be here soon." : "Reading the schedule…", 40, 440, 34, "#d6efff");
    return;
  }
  const tab = (w - 80) / days.length;
  days.forEach((d, i) => {
    const on = d === day, s = shortDay(d), mid = 40 + tab * (i + 0.5);
    g.fillStyle = on ? "#17c38b" : "rgba(255,255,255,.1)";
    g.fillRect(40 + tab * i + 4, TABS.y, tab - 8, TABS.h);
    text(s.name, mid, TABS.y + 42, 30, on ? "#04211c" : "#d6efff", 600, "center");
    text(s.date, mid, TABS.y + 86, 40, on ? "#04211c" : "#ffffff", 800, "center");
  });
  text(longDay(day), 40, 350, 32, "#8ff0cd", 700);
  const list = all.filter((e) => e.day === day);
  list.slice(row, row + ROWS).forEach((e, i) => {
    const y = LIST.y + i * LIST.row, lit = isOn(e, now);
    g.fillStyle = lit ? "rgba(23,195,139,.32)" : "rgba(255,255,255,.07)";
    g.fillRect(40, y, w - 80, LIST.row - 12);
    text(lit ? `${hours(e)} · on now` : hours(e), 60, y + 32, 24, "#8ff0cd", 700, "left", w - 120);
    text(e.title, 60, y + 71, 33, "#ffffff", 700, "left", w - 120);
    text(e.where, 60, y + 102, 22, "#d6efff", 500, "left", w - 120);
  });
  const arrow = (x: number, label: string, live: boolean) => {
    g.fillStyle = live ? "rgba(255,255,255,.18)" : "rgba(255,255,255,.05)";
    g.fillRect(x, FOOTER.y, 250, FOOTER.h);
    text(label, x + 125, FOOTER.y + 58, 32, live ? "#ffffff" : "rgba(255,255,255,.35)", 700, "center");
  };
  arrow(40, "▲ Earlier", row > 0);
  arrow(w - 290, "▼ Later", row + ROWS < list.length);
  text(list.length > ROWS ? `${row + 1}–${Math.min(row + ROWS, list.length)} of ${list.length}` : `${list.length}`, w / 2, FOOTER.y + 58, 26, "#d6efff", 600, "center", 170);
}

export function buildScheduleBoard(scene: Scene, camera: UniversalCamera, icon: Pavilion, ground: (x: number, z: number) => number, winter: boolean, read = schedules()): Mesh[] {
  const c = Math.cos(icon.rotationY), s = Math.sin(icon.rotationY), yaw = icon.rotationY + SPOT.turn;
  const x = icon.position[0] + SPOT.x * c + SPOT.z * s, z = icon.position[2] - SPOT.x * s + SPOT.z * c;
  const legs = [-0.75, 0.75].map((lx) => ({ lx, y: ground(x + lx * Math.cos(yaw), z - lx * Math.sin(yaw)) }));
  const root = new TransformNode("icon-schedule-root", scene), base = Math.max(...legs.map((l) => l.y));
  root.position.set(x, base, z);
  root.rotation.y = yaw;

  const paint = (name: string, col: Color3) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = col;
    m.specularColor = new Color3(0.05, 0.05, 0.05);
    return m;
  };
  const box = (w: number, h: number, d: number, at: [number, number, number]) => {
    const b = MeshBuilder.CreateBox("part", { width: w, height: h, depth: d }, scene);
    b.position.set(...at);
    return b;
  };
  const frame = Mesh.MergeMeshes([
    box(W + 0.24, H + 0.24, 0.2, [0, FOOT + H / 2, 0]),
    ...legs.map((l) => {
      const deep = base - l.y + 0.4;
      return box(0.16, FOOT + deep, 0.16, [l.lx, (FOOT - deep) / 2, 0]);
    }),
  ], true)!; // one draw
  frame.name = "icon-schedule-frame";
  frame.material = paint("icon-schedule-frame", new Color3(0.62, 0.46, 0.3));
  frame.checkCollisions = true;
  const out = [frame];
  if (winter) {
    const snow = box(W + 0.3, 0.09, 0.28, [0, FOOT + H + 0.16, 0]);
    snow.name = "icon-schedule-snow";
    snow.material = paint("icon-schedule-snow", new Color3(0.95, 0.97, 1));
    snow.isPickable = false;
    out.push(snow);
  }
  const face = MeshBuilder.CreatePlane("icon-schedule", { width: W, height: H }, scene);
  face.position.set(0, FOOT + H / 2, 0.11);
  face.rotation.y = Math.PI;
  const texture = new DynamicTexture("icon-schedule", { width: PX[0], height: PX[1] }, scene, true);
  texture.anisotropicFilteringLevel = 8;
  const m = new StandardMaterial("icon-schedule", scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.Black(); // the picture alone
  m.emissiveTexture = texture;
  face.material = m;
  out.push(face);
  for (const o of out) o.parent = root;

  let all: Entry[] | null = null, days: string[] = [], day: string | null = null, row = 0, chosen = false, drawn = "";
  const now = () => davosTime(Date.now());
  const list = (d = day) => (all ?? []).filter((e) => e.day === d);
  const show = () => {
    const t = now(), key = JSON.stringify([all === null, days, day, row, list().map((e) => [e, isOn(e, t)])]);
    if (key === drawn) return;
    drawn = key;
    draw(texture.getContext() as CanvasRenderingContext2D, all, days, day, row, t);
    texture.update();
  };
  const goTo = (d: string | null) => {
    day = d;
    row = clampRow(firstRow(list(), now()), list().length);
    show();
  };
  const scroll = (by: number) => {
    chosen = true;
    row = clampRow(row + by, list().length);
    show();
  };
  show();

  const open = () => {
    const body = openPanel({ title: "What's on in Davos", html: `<div class="hello boards"><nav role="tablist">${days.map((d) => `<button class="btn mini" role="tab" data-day="${d}">${shortDay(d).name} ${shortDay(d).date}</button>`).join("")}</nav><div role="tabpanel"></div><p class="muted">Times in Davos (CET). They may change.</p></div>` });
    const page = body.querySelector<HTMLElement>("[role=tabpanel]")!;
    const turn = () => {
      body.querySelectorAll<HTMLElement>("[data-day]").forEach((b) => (b.classList.toggle("on", b.dataset.day === day), b.setAttribute("aria-selected", String(b.dataset.day === day))));
      page.innerHTML = day ? `<h3>${longDay(day)}</h3>${dayHtml(list(), now())}` : `<p>${all ? "The schedule will be here soon." : "The schedule can't be reached just now."}</p>`;
      page.parentElement!.scrollTop = 0;
    };
    body.firstElementChild!.addEventListener("click", (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>("[data-day]")?.dataset.day;
      if (!d) return;
      chosen = true;
      goTo(d); // the board outside turns to it too
      turn();
    });
    turn();
  };
  opens([face], {
    label: "What's on in Davos",
    open,
    tap(point) {
      const p = Vector3.TransformCoordinates(point, Matrix.Invert(face.getWorldMatrix()));
      const hit = hitAt((p.x / W + 0.5) * PX[0], (0.5 - p.y / H) * PX[1], days.length);
      if (!hit) return false;
      if ("day" in hit) (chosen = true), goTo(days[hit.day]!);
      else scroll(hit.by * (ROWS - 1));
      return true;
    },
    wheel: scroll,
  });

  let wait = 0, busy = false;
  const centre = new Vector3(x, base, z);
  scene.onBeforeRenderObservable.add(() => {
    wait -= scene.getEngine().getDeltaTime() / 1000;
    if (wait > 0 || busy || document.hidden || Vector3.Distance(camera.position, centre) > NEAR) return;
    busy = true;
    void read().then((got) => {
      if (!got) return;
      all = got;
      days = daysOf(got).slice(-MAX_DAYS);
      if (!chosen || !day || !days.includes(day)) goTo(dayFor(days, now().day));
      else (row = clampRow(row, list().length)), show();
    }).finally(() => ((busy = false), (wait = all ? EVERY_S : 30)));
  });
  return out;
}
