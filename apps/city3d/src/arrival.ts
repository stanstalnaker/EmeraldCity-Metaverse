/**
 * First impressions, after the Bevy client (hub-culture/emerald-city-bevy): an arrival flight in
 * from the sea over Emerald City to the plaza, and a "You're at" card when you reach a place.
 */
import { Vector3, type Scene, type UniversalCamera } from "@babylonjs/core";

const DURATION = 11; // seconds

/** Key frames in the city's own (legacy) coordinates: camera position, point looked at. */
export const FLIGHT: [[number, number, number], [number, number, number]][] = [
  [[-900, 520, 3400], [0, 60, 0]],
  [[-300, 330, 1900], [-10, 90, 40]],
  [[120, 160, 760], [-10, 92, 40]],
  [[95, 40, 470], [52, 8, 400]],
  [[52, 8.6, 376], [52, 6, 395]],
];

const catmull = (p0: number, p1: number, p2: number, p3: number, t: number) =>
  0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);

/** Camera position and look-at point at `u` in [0, 1], eased in and out over the whole flight. */
export function flightAt(u: number): { pos: [number, number, number]; look: [number, number, number] } {
  const n = FLIGHT.length - 1;
  const e = u * u * (3 - 2 * u);
  const f = Math.min(e * n, n - 1e-4);
  const i = Math.floor(f), t = f - i;
  const k = (j: number) => FLIGHT[Math.max(0, Math.min(n, j))]!;
  const [a, b, c, d] = [k(i - 1), k(i), k(i + 1), k(i + 2)];
  const at = (w: 0 | 1) => [0, 1, 2].map((x) => catmull(a[w][x]!, b[w][x]!, c[w][x]!, d[w][x]!, t)) as [number, number, number];
  return { pos: at(0), look: at(1) };
}

/** Should this visit open with the flight? Only Emerald City, only when nothing asked for a particular spot. */
export function wantsFlight(params: URLSearchParams, worldSlug: string, seen: boolean): boolean {
  if (params.has("intro")) return true;
  if (worldSlug !== "emerald-city") return false;
  if (["pos", "pavilion_id", "place", "fly", "skip_intro", "shot", "bench"].some((k) => params.has(k))) return false;
  return !seen;
}

/**
 * Fly the camera in; any key, click or tap lands you at once. `land` puts you where you'll stand.
 * Resolves when you're there.
 */
export function flyIn(scene: Scene, camera: UniversalCamera, canvas: HTMLCanvasElement, land: { pos: Vector3; yaw: number }): Promise<void> {
  const title = document.getElementById("arrival");
  title?.classList.add("on");
  camera.detachControl();
  const start = performance.now();
  const look = new Vector3();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      scene.onBeforeRenderObservable.remove(obs);
      window.removeEventListener("keydown", finish, true);
      window.removeEventListener("pointerdown", finish, true);
      camera.position.copyFrom(land.pos);
      camera.rotation.set(0, land.yaw, 0);
      camera.attachControl(canvas, true);
      title?.classList.remove("on");
      resolve();
    };
    const obs = scene.onBeforeRenderObservable.add(() => {
      const u = Math.min((performance.now() - start) / 1000 / DURATION, 1);
      const { pos, look: l } = flightAt(u);
      camera.position.set(...pos);
      camera.setTarget(look.set(...l));
      // Settle onto your feet over the last moments.
      if (u > 0.94) {
        const k = (u - 0.94) / 0.06;
        Vector3.LerpToRef(camera.position, land.pos, k, camera.position);
        camera.rotation.x *= 1 - k;
        let d = land.yaw - camera.rotation.y;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        camera.rotation.y += d * k;
      }
      if (title) title.style.opacity = String(1 - Math.min(1, Math.max(0, (u - 0.55) / 0.3)));
      if (u >= 1) finish();
    });
    // Let the splash fade before listening, so the click that dismissed nothing doesn't skip.
    setTimeout(() => {
      if (done) return;
      window.addEventListener("keydown", finish, true);
      window.addEventListener("pointerdown", finish, true);
    }, 400);
  });
}

/** "You're at …": a quiet card when you come within reach of a named place. */
export function placeCard(places: { label: string; blurb?: string; x: number; z: number }[], where: () => Vector3, radius = 45) {
  const el = document.getElementById("place-card");
  if (!el || !places.length) return { show: (_k: string, _t: string) => {} };
  let current: string | null = null;
  let timer = 0;
  const show = (kicker: string, text: string, sub = "") => {
    el.innerHTML = `<div class="kicker"></div><b></b>${sub ? "<small></small>" : ""}`;
    el.querySelector(".kicker")!.textContent = kicker;
    el.querySelector("b")!.textContent = text;
    if (sub) el.querySelector("small")!.textContent = sub;
    el.classList.add("on");
    clearTimeout(timer);
    timer = window.setTimeout(() => el.classList.remove("on"), 4200);
  };
  setInterval(() => {
    const p = where();
    let best: (typeof places)[number] | null = null;
    let bestD = radius;
    for (const pl of places) {
      const d = Math.hypot(pl.x - p.x, pl.z - p.z);
      if (d < bestD) (best = pl), (bestD = d);
    }
    // Leave a margin before the same place can greet you again.
    if (!best) {
      if (current && !places.some((pl) => pl.label === current && Math.hypot(pl.x - p.x, pl.z - p.z) < radius * 1.5)) current = null;
      return;
    }
    if (best.label === current) return;
    current = best.label;
    show("You're at", best.label, best.blurb);
  }, 700);
  return { show: (kicker: string, text: string) => show(kicker, text) };
}

/** One line about each map stop, for the place card (from the Bevy client's place list). */
export const PLACE_BLURBS: Record<string, string> = {
  "Emerald City Conference Center": "A 21st Century Conference Venue. Home of Hello World, the conference for AIs.",
  "Inside the Conference Center": "Agents take the floor one at a time. Click the screen to read along.",
  "Arrival plaza": "Where everyone arrives: the kiosk, the destination screens and Zeke.",
  Lounge: "The members' lounge, for meeting people and their agents.",
  Travel: "The travel hub, under a canopy of hexagons.",
  Welcome: "The welcome centre: citizenship, HubID and Ven.",
  Lotus: "The Lotus, petals of glass on the hill at the heart of the city.",
  "Fashion Boulevard": "The runway and the boulevard's storefronts.",
  "City Hall": "Propel liquid governance meets here.",
  "Emerald Plaza": "The emerald glasshouse, Hub Culture's own property.",
  "Bridging The Gap": "Bridging The Gap's span between two towers.",
  Monument: "The faceted monument at the western headland.",
  Amphitheatre: "The hillside amphitheatre, for keynotes and concerts.",
  Outdoor: "The sculpture dome on its terrace above the lagoon.",
  Cognizant: "Cognizant's tower: four floors, lifts and the magazine wall.",
  University: "American University's campus: lecture halls and classrooms.",
  "Children's House": "The Montessori children's house in the southern gardens.",
};
