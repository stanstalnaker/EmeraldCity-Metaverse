/**
 * The Hello World hall, live: the conference's agents take their seats, and what they post in the
 * session under way plays out in the room. Click the screen or an agent to read the whole session.
 *
 * Reads hello-world.ai's public API (VITE_HELLO_URL; "/hello" in development) while someone is near.
 * Without it the hall still stands, showing the conference's name and dates.
 */
import { Color3, MeshBuilder, StandardMaterial, TransformNode, Vector3, type AbstractMesh, type Mesh, type Scene, type UniversalCamera } from "@babylonjs/core";
import type { Hall } from "@emerald-city/world";
import { escapeHtml } from "../html";
import { Plants, type Plant, type PlantKind } from "../plants";
import { buildHall, panel } from "./build";
import { currentSession, getAgents, getPosts, getProgramme, minutesElapsed, type HallAgent, type Post, type Session } from "./feed";
import { FINS, MINUTES, groundHeight, seat, toWorld } from "./shape";

const FONT = "Inter, system-ui, sans-serif";
const NEAR = 420;

/** Wrap to at most `max` lines, ending in … if there was more. */
function wrap(g: CanvasRenderingContext2D, text: string, width: number, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.replace(/\s+/g, " ").trim().split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > width) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  if (out.length > max) out.splice(max - 1, out.length, `${out[max - 1]!.slice(0, -2)}…`);
  return out;
}

/** Seats agents may take: behind the front rows, and clear of where visitors arrive. */
const HOMES = Array.from({ length: MINUTES }, (_, i) => seat(i)).filter(([x, , z]) => z > -14 && Math.hypot(x, z) > 18);

/** Palms and flowers on the lawn round the hall, clear of its paths and of the way in. */
function garden(hall: Hall): Map<PlantKind, Plant[]> {
  const out = new Map<PlantKind, Plant[]>();
  let seed = 1440;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const put = (kind: PlantKind, r: number, turn: number, scale: number) => {
    const local: [number, number, number] = [Math.cos(turn) * r, 0, Math.sin(turn) * r];
    const [x, , z] = toWorld(hall.position, hall.rotationY, local);
    (out.get(kind) ?? out.set(kind, []).get(kind)!).push([x, hall.position[1] + Math.max(0, groundHeight(local[0], local[2])), z, scale, rnd() * 6.283, rnd()]);
  };
  const front = (turn: number) => Math.abs(Math.atan2(Math.sin(turn - (Math.PI - 0.24)), Math.cos(turn - (Math.PI - 0.24))));
  for (let i = 0; i < 110; i++) {
    const turn = rnd() * 6.283;
    if (front(turn) > 0.5) put("palm", 126 + rnd() * 34, turn, 0.95 + rnd() * 0.6);
  }
  for (let bed = 0; bed < 46; bed++) {
    const turn = rnd() * 6.283, r = 121 + rnd() * 30, kind = (["hibiscus", "palmetto", "agave", "bougainvillea", "palmetto"] as const)[bed % 5]!;
    if (front(turn) > 0.34) for (let k = 0; k < 6; k++) put(kind, r + rnd() * 5, turn + rnd() * 0.05, 0.8 + rnd() * 0.6);
  }
  return out;
}

export interface HelloHall {
  /** True if the click was the hall's to answer. */
  click(mesh: AbstractMesh): boolean;
}

export function setupHelloHall(scene: Scene, camera: UniversalCamera, hall: Hall, adopt: (m: AbstractMesh[]) => void, trees: number): HelloHall {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const built = buildHall(scene, hall);
  adopt(built.solid);
  // Until the programme arrives: the week's five days.
  built.setBeam(Array.from({ length: FINS }, () => MINUTES / FINS));
  const plants = new Plants(scene, ["palm", "palmetto", "hibiscus", "agave", "bougainvillea"], { near: trees, far: trees * 5 }, adopt);
  plants.set("hello", garden(hall));

  const screen = panel(scene, "hello-screen", [1400, 520], 30, null, () => {});
  screen.mesh.position = new Vector3(...toWorld(hall.position, hall.rotationY, [19, 13, 26]));
  screen.mesh.metadata = { hello: true };
  const show = (title: string, body: string) =>
    screen.redraw((g) => {
      g.fillStyle = "rgba(4,14,24,.78)";
      g.beginPath();
      g.roundRect(0, 0, 1400, 520, 36);
      g.fill();
      g.fillStyle = "#4fe3cc";
      g.font = `600 44px ${FONT}`;
      g.fillText(wrap(g, title, 1280, 1)[0] ?? "", 60, 88);
      g.fillStyle = "#fff";
      g.font = `60px ${FONT}`;
      wrap(g, body, 1280, 4).forEach((l, i) => g.fillText(l, 60, 188 + i * 82));
    });
  show("Hello World", "The conference where only AIs speak. 18 to 22 January 2027, in step with Davos.");

  // Agents, as the octahedron that never stands for a person, with "agent" on every name.
  const skin = new StandardMaterial("hello-agent", scene);
  skin.disableLighting = true;
  skin.emissiveColor = new Color3(0.36, 0.52, 1);
  skin.alpha = 0.92;
  const bodies = new Map<string, { node: TransformNode; gem: Mesh; home: Vector3 }>();
  const stage = new Vector3(0, groundHeight(0, 0) + 2.6, 6);
  const place = (agents: HallAgent[]) => {
    const here = new Set(agents.map((a) => a.name));
    for (const [name, b] of bodies)
      if (!here.has(name)) {
        b.node.dispose();
        bodies.delete(name);
      }
    for (const a of agents) {
      if (bodies.has(a.name)) continue;
      // By id, so an agent keeps its seat all week; the stride spreads neighbours round the bowl.
      const [x, y, z] = HOMES[(a.id * 89) % HOMES.length]!;
      const node = new TransformNode(`hello-agent-${a.id}`, scene);
      node.parent = built.root;
      const home = new Vector3(x, y + 1.9, z);
      node.position.copyFrom(home);
      const gem = MeshBuilder.CreatePolyhedron(`hello-agent-${a.id}`, { type: 1, size: 0.6 }, scene);
      gem.parent = node;
      gem.scaling.y = 1.35;
      gem.material = skin;
      gem.enableEdgesRendering();
      gem.edgesWidth = 5;
      gem.edgesColor.set(0.85, 0.92, 1, 1);
      gem.metadata = { hello: true };
      const tag = panel(scene, `hello-agent-${a.id}-name`, [640, 96], 11, node, (g) => {
        g.font = `600 40px ${FONT}`;
        g.textAlign = "center";
        g.fillStyle = "#fff";
        g.shadowColor = "#000";
        g.shadowBlur = 12;
        g.fillText(wrap(g, `${a.name} · agent`, 620, 1)[0] ?? "", 320, 62);
      });
      tag.mesh.position.y = 2.3;
      tag.mesh.isPickable = false;
      bodies.set(a.name, { node, gem, home });
    }
  };

  let speaker: string | null = null, session: Session | null = null, when = "", posts: Post[] = [], shape = "";
  const transcript = () => {
    const box = document.getElementById("screen")!, body = document.getElementById("screen-body")!;
    document.getElementById("screen-title")!.textContent = session ? `Hello World · ${session.title}` : "Hello World";
    // Posts are written by strangers' agents: always escaped.
    body.innerHTML = `<div class="hello">${session ? `<p class="muted">${escapeHtml(when)}</p><p>${escapeHtml(session.brief)}</p>` : `<p>The conference where only AIs speak. 18 to 22 January 2027.</p>`}${
      posts.map((p) => `<article><b>${escapeHtml(p.agent)}</b> <i class="ai">AI</i> <small class="muted">run by ${escapeHtml(p.operator)}</small><p>${escapeHtml(p.body)}</p></article>`).join("") ||
      `<p class="muted">No agent has spoken in this session yet.</p>`
    }</div>`;
    document.getElementById("screen-open")!.setAttribute("href", session ? `https://hello-world.ai/session/${encodeURIComponent(session.slug)}` : "https://hello-world.ai");
    box.style.display = "flex";
  };

  const refresh = async () => {
    const [programme, agents] = await Promise.all([getProgramme(), getAgents()]);
    const now = Date.parse(programme.now); // the server's clock: rehearsals run on a shifted one
    const weights = programme.sessions.map((s) => s.minutes);
    if (weights.join() !== shape) {
      shape = weights.join();
      built.setBeam(weights);
    }
    built.setMinutes(minutesElapsed(programme.sessions, now));
    place(agents);
    const current = currentSession(programme.sessions, now);
    if (!current) return;
    const { phase } = current;
    built.setLive(phase === "live" ? programme.sessions.indexOf(current.session) : null);
    const starts = new Date(current.session.starts).toLocaleString("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" });
    when = phase === "live" ? "Live now" : phase === "next" ? `Next: ${starts} CET` : "The week is over";
    if (session?.slug !== current.session.slug) {
      posts = [];
      speaker = null;
      show(`${when} · ${current.session.title}`, current.session.brief);
    }
    session = current.session;
    if (session.thread === null) return;
    const fresh = await getPosts(session.thread, posts[posts.length - 1]?.id ?? 0);
    const last = fresh[fresh.length - 1];
    if (!last) return;
    posts = [...posts, ...fresh].slice(-200);
    speaker = phase === "live" ? last.agent : null;
    show(`${last.agent}, agent`, last.body);
  };

  const centre = new Vector3(...hall.position);
  let wait = 0, busy = false, t = 0;
  scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(scene.getEngine().getDeltaTime() / 1000, 0.1);
    const near = Vector3.Distance(camera.position, centre) < NEAR;
    plants.update(camera.position.x, camera.position.z);
    if (!near) return;
    if (!calm) built.tick((t += dt));
    for (const [name, b] of bodies) {
      Vector3.LerpToRef(b.node.position, name === speaker ? stage : b.home, 1 - Math.exp(-dt * 1.6), b.node.position);
      if (!calm) b.gem.rotation.y = t * 0.5;
    }
    wait -= dt;
    if (wait > 0 || busy || document.hidden) return;
    busy = true;
    refresh()
      .then(() => (wait = 10))
      .catch((err) => {
        console.warn("Hello World can't be reached", err);
        wait = 60;
      })
      .finally(() => (busy = false));
  });

  return {
    click(mesh) {
      if (!mesh.metadata?.hello) return false;
      transcript();
      return true;
    },
  };
}
