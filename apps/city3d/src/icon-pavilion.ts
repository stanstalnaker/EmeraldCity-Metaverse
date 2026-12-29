/**
 * The ICON at Symondsstrasse 7, from its component list (Skrein Studios, March 2025) and the photographs
 * on hubicon.co: a drum of 16 flat sides clad in pale timber shingles, curving in at the top and bottom,
 * raised off the garden, with a round blue window over a timber porch.
 *
 * Inside is the Rotunda, two storeys high under a round skylight. A walkway with a steel balustrade runs
 * all the way round it, over the curved LED wall, and behind the walkway are six glazed offices, an open
 * lounge and the spiral stair. The component list gives the sizes (façade panels 1.27 m wide and 3.29 m
 * high, floor wedges 4.19 m deep, rooms 3 m deep, skylight 4.85 m); which rooms are used for what is ours.
 *
 * The door is at 90° (+z); y is up from the ground floor. What you bump into is one unseen, simpler mesh.
 */
import { Color3, PBRMaterial, StandardMaterial, type DynamicTexture, type Mesh, type Scene, type Texture, type TransformNode } from "@babylonjs/core";
import { drawSlide, LED_SIZE, medallion } from "./icon-screen";
import { at, Kit, meshes, pane, picture, pill, round, sector, type V3, type XZ } from "./kit";

export type IconMaterial =
  | "shingle" | "timber" | "inner" | "warm" | "ceiling" | "perforated" | "carpet" | "floor" | "galv" | "black" | "marble" | "mesh" | "white"
  | "post" | "birch" | "birchTeal" | "glass" | "leaf" | "strip" | "violet" | "blue" | "green" | "lamp" | "led" | "medallion" | "snow" | "hull";

/** Main measures (m); radii are to the corners of the 16 sides. */
export const ICON = {
  /** Least height of the ground floor above the garden. */
  lift: 1.4,
  radius: 6.5,
  inside: 6.33,
  /** Upper floor, its thickness, and the upper ceiling. */
  upper: 3.29,
  slab: 0.34,
  top: 6.24,
  roof: 7.44,
  /** The opening between the floors, and the ring of rooms: the walkway is a little wider than built (1 m), so visitors can pass. */
  opening: 2.2,
  rooms: 3.4,
  skylight: 2.47,
  door: { half: 0.85, top: 2.5 },
  /** Spiral stair, a little wider than built (1.73 m across), climbing clockwise from the entrance side. */
  stair: { x: 4.786, z: -0.952, r: 1.42, from: 265, turn: 275, treads: 18, deg: -11.25 },
  /** 16:9, as its test card says. */
  led: { r: 3.05, from: 226.5, to: 313.5, low: 0.22, high: 2.82 },
  porch: { half: 1.12, landing: 7.5, tread: 0.3 },
} as const;

const SIDES = 16, STEP = 360 / SIDES;
/** The rooms upstairs, each two sides wide, by the angle they start at; the stair is in the last, at 326.25°. */
const LOUNGE = 11.25;
export const OFFICES = [56.25, 101.25, 146.25, 191.25, 236.25, 281.25];
/** The sides (by the angle of their middle) with pairs of tall windows on both storeys. */
const WINDOWED = [22.5, 45, 135, 157.5, 202.5, 225, 270, 292.5];
/** Round tables on the ground floor. */
export const ICON_TABLES: XZ[] = [...[40, 136, 162].map((d) => at(5.12, d)), [-1.72, 0.95], [1.72, 0.95]];
export const ICON_BAR = { r0: 4.75, r1: 5.3, from: 184, to: 210 };

/** The whole pavilion as plain geometry; `ground` gives the garden's height at a plan point, from the floor. */
export function iconGeometry(ground: (x: number, z: number) => number, winter = true) {
  const kit = new Kit<IconMaterial>(), { parts, face, flat, side, prism, box, wall, reveal, ball } = kit;
  const ringAt = (r: number) => round(0, 0, r, SIDES, STEP / 2);
  const { radius: R, inside: I, upper: U, top: T, opening: O, rooms: B, skylight: K, roof: TOP } = ICON, under = U - ICON.slab;
  const flatOf = Math.cos((STEP / 2) * (Math.PI / 180)), D = ICON.door;
  const cladding = (u: number, y: number): [number, number] => [u / 1.268, y / 1.268];

  // ---- The drum, side by side.
  /** The shingles curve 0.77 m in over the last metre, above and below. */
  const curl = (k: number, deg: number, up: boolean): V3 => {
    const t = (k / 6) * (Math.PI / 2), [x, z] = at(R - 0.77 + 0.77 * Math.cos(t), deg);
    return [x, up ? 6.4 + 1.04 * Math.sin(t) : -0.17 - 1.04 * Math.sin(t), z];
  };
  for (let i = 0; i < SIDES; i++) {
    const mid = i * STEP, a = mid - STEP / 2, b = mid + STEP / 2, p = at(R, a), q = at(R, b), pi = at(I, a), qi = at(I, b), out = at(R + 9, mid);
    const door = mid === 90, windows = WINDOWED.includes(mid);
    const pills = (y: number) => [-0.52, 0.52].map((u) => pill(u, y, 0.5, 2));
    const low = windows ? pills(1.5) : [], high = windows ? pills(4.75) : [];
    if (door) {
      // Beside and over the doorway; from inside too.
      for (const [ring, mat, y0, uv] of [[[p, q], "shingle", -0.17, cladding], [[pi, qi], "inner", 0, undefined]] as const) {
        const [e, f] = ring as [XZ, XZ], l = Math.hypot(f[0] - e[0], f[1] - e[1]), along = (u: number): XZ => [e[0] + (f[0] - e[0]) * (0.5 + u / l), e[1] + (f[1] - e[1]) * (0.5 + u / l)];
        const to: XZ = mat === "shingle" ? out : [0, 0];
        for (const [u0, u1, v0] of [[-l / 2, -D.half, y0], [D.half, l / 2, y0], [-D.half, D.half, D.top]] as const)
          wall(mat, along(u0), along(u1), v0, mat === "shingle" ? 6.4 : under, [], to, uv && ((u, y) => uv(u + (u0 + u1) / 2, y)));
      }
      wall("warm", pi, qi, U, T, [], [0, 0]);
      const m = at(R * flatOf, 90), n: XZ = [0, -1];
      reveal("timber", m, n, pane(-D.half, D.half, -0.1, D.top), (R - I) * flatOf);
      // Glass doors, folded back into the room.
      for (const s of [-1, 1]) {
        side("glass", [s * (D.half + 0.02), I * flatOf - 0.03], [s * (D.half + 0.1), I * flatOf - 0.83], 0.02, 2.4, null);
        box("black", s * (D.half + 0.1), I * flatOf - 0.84, 0, 2.42, 0.05, 0.04);
      }
      for (const s of [-1, 1]) prism("hull", (([[D.half, R], [1.36, R], [1.36, I], [D.half, I]] as XZ[]).map(([x, z]): XZ => [s * x, z * flatOf])).sort((g, h) => Math.atan2(g[1] - 6.29, g[0] - s) - Math.atan2(h[1] - 6.29, h[0] - s)), -1.2, TOP);
      prism("hull", [pi, p, q, qi].reverse(), D.top, TOP);
    } else {
      wall("shingle", p, q, -0.17, 6.4, [...low, ...high], out, cladding);
      wall("inner", pi, qi, 0, under, low, [0, 0]);
      wall(OFFICES.some((o) => mid > o && mid < o + 45) ? "warm" : "inner", pi, qi, U, T, high, [0, 0]);
      prism("hull", [pi, p, q, qi].reverse(), -1.2, TOP);
      const n = at(-1, mid), m = at(R * flatOf, mid), deep = (R - I) * flatOf;
      for (const h of [...low, ...high]) {
        reveal("timber", m, n, h, deep);
        const t: XZ = [-n[1], n[0]];
        face("glass", h.map(([u, y]): V3 => [m[0] + n[0] * 0.08 + t[0] * u, y, m[1] + n[1] * 0.08 + t[1] * u]), [-n[0], 0, -n[1]]);
      }
    }
    for (const up of [true, false]) for (let k = 0; k < 6; k++) {
      const bend = (j: number): V3 => {
        const t = (j / 6) * (Math.PI / 2), [nx, nz] = at(Math.cos(t), mid);
        return [nx, (up ? 1 : -1) * Math.sin(t), nz];
      };
      const y = (j: number) => (up ? 6.4 + j * 0.24 : -0.17 - j * 0.24);
      const half = (j: number) => Math.hypot(...at(R, 0).map((v, w) => v - at(R, STEP)[w]!)) / 2 * (Math.hypot(curl(j, a, up)[0], curl(j, a, up)[2]) / R);
      face("shingle", [curl(k, a, up), curl(k, b, up), curl(k + 1, b, up), curl(k + 1, a, up)], bend(k + 0.5),
        [cladding(-half(k), y(k)), cladding(half(k), y(k)), cladding(half(k + 1), y(k + 1)), cladding(-half(k + 1), y(k + 1))], undefined, [bend(k), bend(k), bend(k + 1), bend(k + 1)]);
    }
  }
  // The round blue window over the door.
  const face0 = R * flatOf;
  face("medallion", round(0, 0, 0.62, 28).map(([u, v]): V3 => [u, 4.55 + v, face0 + 0.05]), [0, 0, 1], round(0, 0, 0.5, 28).map(([u, v]) => [0.5 - u, 0.5 + v]));
  round(0, 0, 0.66, 28).forEach((p, i, r) => {
    const q = r[(i + 1) % 28]!, w = 0.62 / 0.66, m: XZ = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    face("timber", [[p[0], 4.55 + p[1], face0], [q[0], 4.55 + q[1], face0], [q[0], 4.55 + q[1], face0 + 0.09], [p[0], 4.55 + p[1], face0 + 0.09]], [m[0] / 0.66, m[1] / 0.66, 0]);
    face("timber", [[p[0], 4.55 + p[1], face0 + 0.09], [q[0], 4.55 + q[1], face0 + 0.09], [q[0] * w, 4.55 + q[1] * w, face0 + 0.09], [p[0] * w, 4.55 + p[1] * w, face0 + 0.09]], [0, 0, 1]);
  });
  // Roof, snow and the underside, on steel legs down to the ground.
  flat("shingle", ringAt(R - 0.77), TOP, true, [ringAt(K + 0.1)]);
  flat("black", ringAt(R - 0.77), -1.21, false);
  flat("hull", ringAt(R), TOP, true);
  if (winter) {
    flat("snow", ringAt(R - 0.7), TOP + 0.16, true, [ringAt(K + 0.3)]);
    ringAt(R - 0.7).forEach((p, i, r) => side("snow", p, r[(i + 1) % SIDES]!, TOP - 0.06, TOP + 0.16, [p[0] * 2, p[1] * 2]));
  }
  for (let i = 0; i < 12; i++) {
    const [x, z] = at(4.9, i * 30 + 15), y = ground(x, z);
    if (y < -1.25) box("galv", x, z, y - 0.3, -1.2, 0.14, 0.14, i * 30, { top: false });
  }
  const deepest = Math.min(...round(0, 0, R, 12).map(([x, z]) => ground(x, z))) - 0.4;
  prism("hull", ringAt(R - 0.5), deepest, -0.2, { top: false });

  // ---- The skylight: a timber-lined well, four beams across it and glass on top.
  ringAt(K).forEach((p, i, r) => {
    const q = r[(i + 1) % SIDES]!;
    side("ceiling", p, q, T, TOP + 0.2, [0, 0]);
    side("galv", at(K + 0.1, i * STEP + STEP / 2), at(K + 0.1, (i + 1) * STEP + STEP / 2), TOP, TOP + 0.22, [p[0] * 2, p[1] * 2]);
  });
  flat("glass", ringAt(K + 0.1), TOP + 0.22, true);
  for (const x of [-1.38, -0.46, 0.46, 1.38]) box("timber", x, 0, TOP - 0.25, TOP + 0.08, 0.1, 2 * Math.sqrt(K * K - x * x) - 0.08, 0, { bottom: true });

  // ---- Floors and ceilings, open in the middle and round the stair.
  const S = ICON.stair;
  /** Around the stair, `t` degrees on from its foot's side. */
  const spin = (t: number, r: number = S.r + 0.02): XZ => { const [x, z] = at(r, S.deg - t); return [S.x + x, S.z + z]; };
  const well: XZ[] = [...Array.from({ length: 24 }, (_, i) => spin(S.from + (S.turn * i) / 23)), [S.x, S.z]];
  const inner = ringAt(I);
  flat("carpet", inner, 0, true);
  flat("floor", inner, U, true, [ringAt(O), well]);
  flat("perforated", inner, under, false, [ringAt(O), well]);
  flat("ceiling", inner, T, false, [ringAt(K)]);
  flat("hull", inner, 0, true);
  flat("hull", inner, U, true, [ringAt(O), well]);
  flat("hull", inner, under, false, [ringAt(O), well]);
  flat("hull", inner, T, false);
  well.forEach((p, i) => {
    const q = well[(i + 1) % well.length]!, mid = spin(S.from + S.turn / 2, 0.4);
    side("timber", p, q, under, U, mid);
    side("hull", p, q, under, U, mid);
  });

  // ---- The walkway's rim: corrugated steel, a bright line of light under it, and the balustrade of upright bars.
  for (let i = 0; i < SIDES; i++) {
    const a = i * STEP + STEP / 2, b = a + STEP, p = at(O, a), q = at(O, b), mid = a + STEP / 2;
    side("galv", p, q, under + 0.06, U + 0.02, [0, 0]);
    side("strip", at(O - 0.02, a), at(O - 0.02, b), under - 0.03, under + 0.06, [0, 0]);
    prism("strip", [at(O - 0.02, a), at(O + 0.05, a), at(O + 0.05, b), at(O - 0.02, b)], under - 0.03, under, { bottom: true, top: false });
    prism("blue", [at(K, a), at(K + 0.05, a), at(K + 0.05, b), at(K, b)], T - 0.04, T, { bottom: true, top: false });
    side("hull", p, q, under, U, [0, 0]);
    const rail: XZ[] = [at(O, a), at(O + 0.05, a), at(O + 0.05, b), at(O, b)];
    prism("hull", rail, U, U + 1.12);
    const c = at(O * flatOf + 0.025, mid), [tx, tz] = at(1, mid + 90);
    // One framed panel to a side, with a gap at each corner.
    for (const y of [0.08, 1.08]) box("galv", ...c, U + y, U + y + 0.04, 0.045, 0.8, mid, { bottom: true });
    for (const k of [-0.385, 0.385]) box("galv", c[0] + tx * k, c[1] + tz * k, U - 0.12, U + 1.08, 0.045, 0.03, mid, { top: false });
    for (let k = -2; k <= 2; k++) box("galv", c[0] + tx * k * 0.122, c[1] + tz * k * 0.122, U + 0.1, U + 1.08, 0.018, 0.018, mid, { top: false });
  }
  // Blue light strips on the ceiling downstairs: from the rim out to each post, and from post to post.
  const clearOfStair = (ring: XZ[]) => ring.every(([x, z]) => Math.hypot(x - S.x, z - S.z) > S.r + 0.05);
  for (let i = 0; i < SIDES; i++) {
    const a = i * STEP + STEP / 2, [x, z] = at((O + 0.12 + 3.28) / 2, a), ring: XZ[] = [at(3.55, a), at(3.61, a), at(3.61, a + STEP), at(3.55, a + STEP)];
    box("blue", x, z, under - 0.03, under, 3.28 - O - 0.12, 0.05, a, { bottom: true, top: false });
    if (clearOfStair(ring)) prism("blue", ring, under - 0.03, under, { bottom: true, top: false });
  }

  // ---- Square posts under the walkway: none where the stair or the LED wall stands.
  const L = ICON.led;
  for (let i = 0; i < SIDES; i++) {
    const deg = i * STEP + STEP / 2, [x, z] = at(B - 0.02, deg);
    if (i === SIDES - 1 || (deg > L.from - 4 && deg < L.to + 4)) continue;
    box("post", x, z, 0, under, 0.14, 0.14, deg, { top: false });
    box("hull", x, z, 0, under, 0.14, 0.14, deg);
  }

  // ---- The LED wall below the walkway, and the closed kitchen behind it.
  const cols = 24;
  for (let i = 0; i < cols; i++) {
    const [a, b] = [L.from + ((L.to - L.from) * i) / cols, L.from + ((L.to - L.from) * (i + 1)) / cols];
    // Seen from the middle of the room, the picture runs from the higher angle to the lower.
    side("led", at(L.r, a), at(L.r, b), L.low, L.high, [0, 0], [[1 - i / cols, 0], [1 - (i + 1) / cols, 0], [1 - (i + 1) / cols, 1], [1 - i / cols, 1]]);
  }
  prism("black", sector(L.r + 0.01, L.r + 0.3, L.from - 1.5, L.to + 1.5, 5), 0, under, { top: false });
  prism("hull", sector(L.r - 0.02, L.r + 0.3, L.from - 1.5, L.to + 1.5), 0, under);
  for (const deg of [L.from, L.to]) {
    const [x, z] = at((L.r + 0.25 + I) / 2, deg), l = I - L.r - 0.3;
    box("inner", x, z, 0, under, l, 0.1, deg, { top: false });
    box("hull", x, z, 0, under, l, 0.1, deg);
    box("black", ...at(5, deg), 0, 2.1, 0.86, 0.14, deg);
  }

  // ---- The spiral stair, in galvanized steel.
  const rise = U / (S.treads + 1), wedge = S.turn / S.treads;
  prism("galv", round(S.x, S.z, 0.05, 8), 0, U + 1.1);
  prism("hull", round(S.x, S.z, 0.05, 6), 0, U + 1.1);
  for (let k = 0; k < S.treads; k++) {
    const a = S.from + k * wedge, b = a + wedge, y = rise * (k + 1);
    const tread: XZ[] = [spin(a, 0.04), spin(a, S.r - 0.02), spin((a + b) / 2, S.r - 0.02), spin(b, S.r - 0.02), spin(b, 0.04)].reverse();
    prism("galv", tread, y - 0.05, y, { bottom: true });
    prism("hull", tread, y - rise - 0.05, y, { bottom: true });
    const [p, q] = [spin(a, S.r), spin(b, S.r)], outer = spin((a + b) / 2, 3);
    for (const t of [outer, [S.x, S.z] as XZ]) {
      side("galv", p, q, [y + 0.93, y + 0.93 + rise], [y + 0.97, y + 0.97 + rise], t);
      side("hull", p, q, y - 0.5, y + 1.9, t);
    }
    for (const t of [a, a + wedge / 3, a + (2 * wedge) / 3]) box("galv", ...spin(t, S.r), y - 0.05, y + 0.95 + ((t - a) / wedge) * rise, 0.018, 0.018, S.deg - t, { top: false });
  }
  // Bars round the well upstairs, and across its open end over the first steps.
  const guard = (a: XZ, b: XZ) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(l / 0.13)), deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI, m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    box("galv", ...m, U + 1.08, U + 1.12, l, 0.04, deg, { bottom: true });
    for (let i = 0; i < n; i++) box("galv", a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n, U, U + 1.08, 0.018, 0.018, deg, { top: false });
    for (const [p, q] of [[a, b], [b, a]] as const) side("hull", p, q, U, U + 1.12, null);
  };
  for (let i = 0; i < 18; i++) guard(spin(S.from + (S.turn * i) / 18, S.r + 0.03), spin(S.from + (S.turn * (i + 1)) / 18, S.r + 0.03));
  guard([S.x, S.z], spin(S.from, S.r + 0.03));

  // ---- Upstairs: walls between the rooms, and each office's glazed door and windows on the walkway.
  for (let i = 0; i < 8; i++) {
    const deg = LOUNGE + i * 45, [x, z] = at((B + I) / 2, deg);
    box("warm", x, z, U, T, I - B, 0.1, deg, { top: false });
    box("hull", x, z, U, T, I - B, 0.1, deg);
  }
  /** A pane or solid standing in a room's front, between two places along it (m from its middle). */
  const front = (mid: number, r: number, thick: number, u0: number, u1: number): XZ[] => {
    const [cx, cz] = at(r * flatOf, mid), [nx, nz] = at(1, mid), [tx, tz] = [-nz, nx];
    return ([[u0, 0], [u0, thick], [u1, thick], [u1, 0]] as XZ[]).map(([u, d]): XZ => [cx + tx * u + nx * d, cz + tz * u + nz * d]).reverse();
  };
  const half = B * Math.sin((STEP / 2) * (Math.PI / 180));
  for (const start of OFFICES) {
    // The door's side: a dark frame, the glass door open against the wall, timber above.
    const d = start + STEP / 2, w = d + STEP, jamb = [-half + 0.05, half - 0.03] as const, height = 2.2;
    prism("black", front(d, B, 0.1, -half, half), U + height, U + 2.6, { bottom: true });
    prism("timber", front(d, B, 0.1, -half, half), U + 2.6, T, { top: false });
    prism("hull", front(d, B, 0.1, -half, half), U + height, T, { bottom: true });
    // The slim posts don't stop anyone, so the door is easy to get through on a phone.
    for (const u of jamb) prism("black", front(d, B, 0.1, u - 0.03, u + 0.03), U, U + height, { top: false });
    const [ux, uz] = at(1, start), [vx, vz] = [-uz * 0.12, ux * 0.12], hinge = at(B + 0.12, start), leaf = (k: number): XZ => [hinge[0] + vx + ux * k, hinge[1] + vz + uz * k];
    side("glass", leaf(0), leaf(1.05), U + 0.04, U + height - 0.04, null);
    for (const k of [0.13, 0.92]) box("black", ...leaf(k), U + 0.02, U + height, 0.26, 0.045, start);
    for (const y of [0.02, height - 0.14]) box("black", ...leaf(0.525), U + y, U + y + 0.14, 1.05, 0.04, start, { bottom: true });
    // The windows' side: one tall window and two small ones, one above the other.
    const panes = [pane(-half + 0.12, -half + 0.5, U + 0.2, U + 2.2), pane(0.06, 0.42, U + 0.35, U + 1.05), pane(0.06, 0.42, U + 1.4, U + 2.1)];
    const n = at(1, w), m = at(B * flatOf, w), ends = [at(B, w - STEP / 2), at(B, w + STEP / 2)] as const, back = ends.map(([x, z]): XZ => [x + n[0] * 0.1, z + n[1] * 0.1]) as [XZ, XZ];
    wall("timber", ...ends, U, T, panes, [0, 0]);
    wall("warm", ...back, U, T, panes, at(9, w));
    const t: XZ = [-n[1], n[0]];
    for (const h of panes) {
      reveal("black", m, n, h, 0.1);
      face("glass", h.map(([u, y]): V3 => [m[0] + n[0] * 0.05 + t[0] * u, y, m[1] + n[1] * 0.05 + t[1] * u]), [-n[0], 0, -n[1]]);
    }
    prism("hull", front(w, B, 0.1, -half, half), U, T);
  }
  // The open lounge beside the stair keeps its post.
  box("timber", ...at(B, LOUNGE + STEP), U, T, 0.14, 0.14, LOUNGE + STEP, { top: false });
  box("hull", ...at(B, LOUNGE + STEP), U, T, 0.14, 0.14, LOUNGE + STEP);

  // ---- The porch: a timber frame, a landing, and a straight stair between solid sloping sides.
  const P = ICON.porch, z0 = face0 - 0.02;
  prism("timber", [[-P.half - 0.16, z0], [P.half + 0.16, z0], [P.half + 0.16, z0 + 0.42], [-P.half - 0.16, z0 + 0.42]], D.top + 0.1, D.top + 0.28, { bottom: true });
  prism("hull", [[-P.half - 0.16, z0], [P.half + 0.16, z0], [P.half + 0.16, z0 + 0.42], [-P.half - 0.16, z0 + 0.42]], D.top + 0.1, D.top + 0.28, { bottom: true });
  // As many steps as the garden's slope needs.
  let count = 4;
  while (count < 24 && -ground(0, P.landing + count * P.tread) / (count + 1) > 0.165) count++;
  const foot = ground(0, P.landing + count * P.tread), drop = -foot / (count + 1), end = P.landing + count * P.tread;
  const treads = [{ z: I * flatOf, to: P.landing, y: 0 }, ...Array.from({ length: count }, (_, k) => ({ z: P.landing + k * P.tread, to: P.landing + (k + 1) * P.tread, y: -drop * (k + 1) }))];
  for (const { z, to, y } of treads) {
    const ring: XZ[] = [[-P.half, z], [P.half, z], [P.half, to], [-P.half, to]];
    // Dark steel grating, open between the steps.
    prism("black", ring, y - 0.06, y, { bottom: true });
    prism("hull", ring, y - 0.7, y);
  }
  for (const s of [-1, 1]) {
    const x0 = s * P.half, x1 = s * (P.half + 0.16), bottom = (z: number) => Math.min(ground(x1, z), foot, -1.1) - 0.4;
    // Full height at the frame, then handrail height along the landing and down the stair.
    const top: XZ[] = [[z0, D.top + 0.1], [z0 + 0.42, D.top + 0.1], [z0 + 0.42, 1], [P.landing, 1], [end, -drop * count + 0.9], [end + 0.35, -drop * count + 0.9]];
    for (let i = 0; i + 1 < top.length; i++) {
      const [za, ya] = top[i]!, [zb, yb] = top[i + 1]!;
      if (zb - za < 1e-6) {
        face("timber", [[x0, yb, za], [x1, yb, za], [x1, ya, za], [x0, ya, za]], [0, 0, 1]);
        continue;
      }
      for (const [x, n] of [[x0, -s], [x1, s]] as const) {
        for (const mat of ["timber", "hull"] as const) face(mat, [[x, bottom(za), za], [x, bottom(zb), zb], [x, yb, zb], [x, ya, za]], [n, 0, 0]);
      }
      const slope = (yb - ya) / (zb - za), l = Math.hypot(1, slope);
      for (const mat of ["timber", "hull"] as const) face(mat, [[x0, ya, za], [x1, ya, za], [x1, yb, zb], [x0, yb, zb]], [0, 1 / l, -slope / l]);
    }
    const [ze, ye] = top.at(-1)!;
    for (const mat of ["timber", "hull"] as const) face(mat, [[x0, bottom(ze), ze], [x1, bottom(ze), ze], [x1, ye, ze], [x0, ye, ze]], [0, 0, 1]);
    side("green", [x0 - s * 0.005, P.landing], [x0 - s * 0.005, end], [0.06, -drop * count + 0.02], [0.09, -drop * count + 0.05], [0, 9]);
  }
  // A black carpet over the snow to the stair, lit green, between two potted trees.
  for (let k = 0; k < 9; k++) {
    const a = end + k * 0.6, b = a + 0.6, y = (x: number, z: number) => ground(x, z) + 0.12;
    for (const [l, r] of [[-0.95, 0], [0, 0.95]] as const) face("carpet", [[l, y(l, a), a], [r, y(r, a), a], [r, y(r, b), b], [l, y(l, b), b]], [0, 1, 0]);
    if (k % 3 === 1) for (const s of [-1, 1]) box("green", s * 1.02, a, ground(s * 1.02, a), ground(s * 1.02, a) + 0.12, 0.08, 0.3);
  }
  for (const s of [-1, 1]) {
    const x = s * 1.75, z = end + 0.4, y = ground(x, z);
    prism("black", round(x, z, 0.34, 12), y - 0.1, y + 0.55);
    box("timber", x, z, y + 0.5, y + 1.6, 0.07, 0.07, 20, { top: false });
    ball("leaf", x, y + 2, z, 0.52, 0.56, 14);
    prism("hull", round(x, z, 0.36, 8), y - 0.2, y + 2);
  }

  // The birches by the steps, floodlit violet and teal.
  const bz: XZ = [-3.2, end + 1.1], by = ground(...bz) - 0.2;
  const limb = (mat: IconMaterial, a: V3, b: V3, r0: number, r1: number, n: number) => {
    const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d), u: V3 = [d[0] / l, d[1] / l, d[2] / l];
    const flat = Math.hypot(u[0], u[2]) || 1, s: V3 = flat === 1 && !u[0] && !u[2] ? [1, 0, 0] : [-u[2] / flat, 0, u[0] / flat];
    const t: V3 = [u[1] * s[2] - u[2] * s[1], u[2] * s[0] - u[0] * s[2], u[0] * s[1] - u[1] * s[0]];
    const out = (i: number): V3 => { const [c, k] = at(1, (i * 360) / n); return [s[0] * c + t[0] * k, s[1] * c + t[1] * k, s[2] * c + t[2] * k]; };
    for (let i = 0; i < n; i++) {
      const [p, q, m] = [out(i), out(i + 1), out(i + 0.5)], on = (c: V3, v: V3, r: number): V3 => [c[0] + v[0] * r, c[1] + v[1] * r, c[2] + v[2] * r];
      face(mat, [on(a, p, r0), on(a, q, r0), on(b, q, r1), on(b, p, r1)], m, [[i / n, a[1] / 2], [(i + 1) / n, a[1] / 2], [(i + 1) / n, b[1] / 2], [i / n, b[1] / 2]], undefined, [p, q, q, p]);
    }
  };
  for (const [k, [lean, way, high, thick]] of ([[1.9, 150, 9.5, 0.17], [1.1, 95, 10.5, 0.15], [0.5, 250, 11.5, 0.2], [2.4, 215, 9.8, 0.16]] as const).entries()) {
    const mat = k === 3 ? "birchTeal" : "birch", [dx, dz] = at(1, way), [ox, oz] = at(0.3, way);
    const on = (t: number): V3 => [bz[0] + ox + dx * lean * t * (1.25 - 0.25 * t) + 0.1 * Math.sin(t * 9 + k), by + high * t, bz[1] + oz + dz * lean * t * (1.25 - 0.25 * t)];
    const r = (t: number) => thick * (1 - t) ** 0.8 + 0.012;
    for (let i = 0; i < 7; i++) limb(mat, on(i / 7), on((i + 1) / 7), r(i / 7), r((i + 1) / 7), 7);
    for (let i = 0; i < 13; i++) {
      const t = 0.26 + i * 0.054, turn = i * 137 + k * 40, l = 2.3 * (1.1 - t), [ux, uz] = at(l, turn), a = on(t), b: V3 = [a[0] + ux * 0.6, a[1] + l * 0.42, a[2] + uz * 0.6], c: V3 = [a[0] + ux, a[1] + l * 0.5, a[2] + uz];
      limb(mat, a, b, 0.035 * (1.2 - t), 0.018, 3);
      limb(mat, b, c, 0.018, 0.005, 3);
      for (const w of [-35, 40]) {
        const [vx, vz] = at(l * 0.55, turn + w);
        limb(mat, b, [b[0] + vx, b[1] + l * 0.1, b[2] + vz], 0.012, 0.004, 3);
      }
    }
  }
  prism("hull", round(...bz, 0.5, 8), by, by + 3);
  for (const [x, z, deg] of [[-2.2, end + 2.2, 120], [-4.6, end + 2.4, 60]] as const) {
    const y = ground(x, z);
    box("black", x, z, y, y + 0.24, 0.34, 0.22, deg);
    box("violet", x, z, y + 0.24, y + 0.25, 0.28, 0.16, deg);
  }

  // ---- Furniture.
  kit.near = true;
  /** A chair of clear woven mesh; `deg` is the way the sitter faces. */
  const chair = (x: number, z: number, y: number, deg: number) => {
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux];
    box("mesh", x, z, y + 0.43, y + 0.47, 0.44, 0.44, deg, { bottom: true });
    box("mesh", x - ux * 0.21, z - uz * 0.21, y + 0.47, y + 0.88, 0.04, 0.44, deg);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) box("galv", x + (ux * u + vx * v) * 0.19, z + (uz * u + vz * v) * 0.19, y, y + 0.43, 0.02, 0.02, deg, { top: false });
  };
  const plant = (x: number, z: number, y: number, h: number) => {
    prism("white", round(x, z, 0.24, 12), y, y + 0.5);
    box("black", x, z, y + 0.5, y + h, 0.04, 0.04, 0, { top: false });
    for (let i = 0; i < 34; i++) {
      const deg = i * 137.5, k = i / 33, [ux, uz] = at(1, deg), ly = y + 0.8 + (h - 0.85) * k, r = 0.52 - 0.24 * Math.abs(k - 0.35), lift = 0.12 + 0.2 * k;
      const p = (o: number, v: number, e: number): V3 => [x + ux * o - uz * v, ly + e, z + uz * o + ux * v];
      face("leaf", [p(0.05, 0, 0), p(r * 0.55, 0.15, lift * 0.75), p(r, 0, lift * 0.7), p(r * 0.55, -0.15, lift * 0.75)], [-ux * 0.4, 0.9, -uz * 0.4]);
    }
    prism("hull", round(x, z, 0.26, 8), y, y + 1.2);
  };
  ICON_TABLES.forEach(([x, z], t) => {
    prism("marble", round(x, z, 0.62, 24), 0.71, 0.75, { bottom: true });
    prism("black", round(x, z, 0.04, 6), 0, 0.71, { top: false });
    for (const d of [0, 60, 120]) box("black", x, z, 0, 0.03, 0.75, 0.04, d);
    for (let i = 0; i < 5; i++) {
      const deg = t * 31 + i * 72, [cx, cz] = at(0.82, deg);
      chair(x + cx, z + cz, 0, deg + 180);
    }
    prism("hull", round(x, z, 0.9, 10), 0, 1);
  });
  // White sofa and tub chairs before the LED wall, facing the room.
  const shift = (ring: XZ[], x: number, z: number): XZ[] => ring.map(([a, b]) => [a + x, b + z]);
  const seat = (x: number, z: number, r0: number, r1: number, from: number, to: number) => {
    prism("white", shift(sector(r0, r1, from, to, 12), x, z), 0.08, 0.42);
    prism("white", shift(sector(r1 - 0.16, r1, from, to, 12), x, z), 0.42, 0.78);
    prism("hull", shift(sector(r0, r1, from, to, 20), x, z), 0, 0.8);
  };
  seat(0, 0.1, 1.55, 2.3, 243, 297);
  for (const s of [-1, 1]) {
    const x = s * 1.75, z = -1.15, way = s < 0 ? 215 : 325;
    prism("white", round(x, z, 0.38, 16), 0.08, 0.42);
    prism("white", shift(sector(0.3, 0.42, way - 100, way + 100, 20), x, z), 0.08, 0.76);
    prism("hull", round(x, z, 0.4, 8), 0, 0.8);
  }
  // The bar, with its shelves on the wall behind.
  const bar = ICON_BAR;
  prism("timber", sector(bar.r0, bar.r1, bar.from, bar.to), 0, 1.05, { top: false });
  prism("marble", sector(bar.r0 - 0.04, bar.r1 + 0.04, bar.from - 0.5, bar.to + 0.5), 1.05, 1.1, { bottom: true });
  prism("hull", sector(bar.r0, I, bar.from, bar.to), 0, 1.1);
  for (let i = 0; i < 12; i++) box(i % 3 ? "glass" : "green", ...at(5.12, bar.from + 3 + i * 1.7), 1.1, 1.36 + (i % 4) * 0.02, 0.07, 0.07, i * 20);
  // Coats by the door, and rubber plants.
  box("black", ...at(6.05, 66), 1.72, 1.76, 0.04, 1.7, 67.5);
  for (let i = 0; i < 8; i++) box(i % 3 === 1 ? "timber" : "black", ...at(6.03, 60.5 + i * 1.75), 0.7 + (i % 3) * 0.1, 1.72, 0.3, 0.1, 67 + i * 3);
  prism("hull", sector(5.85, I, 59, 74), 0, 1.8);
  for (const [r, deg, h] of [[2.72, 218, 2.4], [2.72, 322, 2.4], [5.75, 118, 2.2], [5.8, 322, 2.1]] as const) plant(...at(r, deg), 0, h);

  // Upstairs, in every office: a table for six across from the door, a screen and hanging lamps.
  for (const start of OFFICES) {
    const deg = start + 25, [x, z] = at(5.2, deg), [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux];
    box("timber", x, z, U + 0.71, U + 0.75, 1.65, 0.75, deg, { bottom: true });
    for (const s of [-0.7, 0.7]) box("black", x + ux * s, z + uz * s, U, U + 0.71, 0.05, 0.6, deg, { top: false });
    for (const k of [-0.52, 0, 0.52]) for (const s of [-1, 1]) chair(x + ux * k + vx * s * 0.58, z + uz * k + vz * s * 0.58, U, deg - s * 90);
    box("hull", x, z, U, U + 0.9, 1.65, 1.2, deg);
    const [tx, tz] = at(5.2, start + 45), [wx, wz] = at(1, start + 45);
    box("black", tx + wz * 0.08, tz - wx * 0.08, U + 1.05, U + 1.75, 1.2, 0.05, start + 45, { bottom: true });
    side("blue", [tx + wz * 0.112 - wx * 0.56, tz - wx * 0.112 - wz * 0.56], [tx + wz * 0.112 + wx * 0.56, tz - wx * 0.112 + wz * 0.56], U + 1.09, U + 1.71, [x, z]);
    for (const k of [-0.42, 0.42]) {
      box("black", x + ux * k, z + uz * k, U + 2, T, 0.012, 0.012, 0, { top: false });
      ball("lamp", x + ux * k, U + 1.93, z + uz * k, 0.09, 0.09, 8);
    }
  }
  // The lounge: a coffee counter by the windows and a high table.
  const c = LOUNGE + 22.5;
  prism("timber", sector(5.55, 6.1, c - 15, c + 15), U, U + 0.92, { top: false });
  prism("marble", sector(5.52, 6.1, c - 15.5, c + 15.5), U + 0.92, U + 0.96, { bottom: true });
  prism("hull", sector(5.55, I, c - 15, c + 15), U, U + 1);
  box("black", ...at(5.8, c + 6), U + 0.96, U + 1.36, 0.36, 0.5, c + 6);
  for (let i = 0; i < 6; i++) prism("white", round(...at(5.75, c - 10 + i * 2), 0.04, 8), U + 0.96, U + 1.05);
  prism("marble", round(...at(4.45, c + 10), 0.33, 18), U + 1.02, U + 1.06, { bottom: true });
  prism("black", round(...at(4.45, c + 10), 0.03, 6), U, U + 1.02, { top: false });
  prism("hull", round(...at(4.45, c + 10), 0.3, 8), U, U + 1.06);
  kit.near = false;
  return parts;
}

/** Build the ICON under `root`, which stands at ground-floor height; `screen` is its LED wall's picture. */
export function buildIcon(scene: Scene, id: string, root: TransformNode, ground: (x: number, z: number) => number, winter: boolean): Mesh[] {
  const pbr = (name: string, c: V3, roughness: number, o: { metallic?: number; alpha?: number; lit?: V3; night?: V3; map?: Texture; twoSided?: boolean } = {}) => {
    const m = new PBRMaterial(`icon-${name}`, scene);
    m.albedoColor = new Color3(...c);
    m.roughness = roughness;
    m.metallic = o.metallic ?? 0;
    if (o.map) m.albedoTexture = o.map;
    if (o.lit) m.emissiveColor = new Color3(...o.lit); // its lamps are always on
    if (o.night) m.metadata = { nightGlow: o.night };
    if (o.alpha !== undefined) {
      m.alpha = o.alpha;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    }
    if (o.twoSided || o.alpha !== undefined) m.backFaceCulling = false;
    return m;
  };
  const glow = (name: string, c: V3, map?: DynamicTexture) => {
    const m = new StandardMaterial(`icon-${name}`, scene);
    m.disableLighting = true;
    m.emissiveColor = map ? Color3.Black() : new Color3(...c); // a picture shines by itself
    if (map) m.emissiveTexture = map;
    return m;
  };
  /** Pale shingles in a dozen courses to a panel, each course throwing a thin shadow on the next. */
  const shingles = () => picture(scene, "icon-shingles", 512, 512, (g) => {
    const rows = 14, h = 512 / rows;
    for (let r = 0; r < rows; r++) {
      let x = -((r * 53) % 60);
      for (let k = 0; x < 512; k++) {
        const w = 38 + ((r * 37 + k * 23) % 34), v = 0.88 + (((r * 13 + k * 29) % 17) / 17) * 0.14;
        g.fillStyle = `rgb(${(226 * v) | 0},${(203 * v) | 0},${(166 * v) | 0})`;
        g.fillRect(x, r * h, w - 1.5, h);
        g.fillStyle = "rgba(70,50,28,0.35)";
        g.fillRect(x + w - 1.5, r * h, 1.5, h);
        x += w;
      }
      const shade = g.createLinearGradient(0, r * h, 0, r * h + h);
      shade.addColorStop(0, "rgba(50,34,18,0.6)");
      shade.addColorStop(0.16, "rgba(50,34,18,0.12)");
      shade.addColorStop(1, "rgba(255,246,225,0.1)");
      g.fillStyle = shade;
      g.fillRect(0, r * h, 512, h);
    }
    g.fillStyle = "rgba(60,42,24,0.55)"; // the joint between two panels
    g.fillRect(0, 0, 3, 512);
  });
  /** Pale spruce boards: joints half a metre apart, with a little grain. */
  const boards = () => picture(scene, "icon-boards", 512, 512, (g) => {
    for (let i = 0; i < 4; i++) {
      const v = 0.95 + ((i * 37) % 11) / 180;
      g.fillStyle = `rgb(${(250 * v) | 0},${(236 * v) | 0},${(208 * v) | 0})`;
      g.fillRect(i * 128, 0, 128, 512);
      for (let k = 0; k < 22; k++) {
        g.fillStyle = `rgba(150,110,60,${0.05 + ((k * 7) % 5) * 0.014})`;
        g.fillRect(i * 128 + ((k * 47) % 126), 0, 1 + (k % 3), 512);
      }
      g.fillStyle = "rgba(110,80,45,0.55)";
      g.fillRect(i * 128, 0, 2, 512);
    }
  });
  const holes = () => picture(scene, "icon-perforated", 512, 512, (g) => {
    g.fillStyle = "#efe2c8";
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = "#6b5b45";
    for (let x = 12; x < 512; x += 25.6) for (let y = 12; y < 512; y += 25.6) {
      g.beginPath();
      g.arc(x, y, 3.4, 0, Math.PI * 2);
      g.fill();
    }
  });
  /** White bark with dark flecks across it. */
  let barkTexture: Texture | undefined;
  const bark = () => (barkTexture ??= picture(scene, "icon-bark", 128, 256, (g) => {
    g.fillStyle = "#f1eee8";
    g.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 46; i++) {
      g.fillStyle = `rgba(30,26,24,${0.35 + (i % 4) * 0.17})`;
      g.fillRect((i * 47) % 128, (i * 83) % 256, 8 + (i * 13) % 30, 1 + (i % 4));
    }
  }));
  let wood: Texture | undefined;
  const grain = () => (wood ??= boards());
  const make: Record<Exclude<IconMaterial, "hull">, () => PBRMaterial | StandardMaterial> = {
    shingle: () => {
      const m = pbr("shingle", [1, 1, 1], 0.9, { map: shingles(), night: [1.5, 1.5, 1.5] });
      // After dark the drum is washed in colour from the ground: amber at the door, red and violet round the back.
      m.emissiveTexture = picture(scene, "icon-wash", 512, 128, (g) => {
        const round = g.createLinearGradient(0, 0, 512, 0);
        for (const [at, c] of [[0, "#e0361c"], [0.12, "#ff7a1c"], [0.25, "#ff9c2e"], [0.38, "#ff7a1c"], [0.5, "#e02c3c"], [0.65, "#a01c9c"], [0.75, "#4a24d8"], [0.88, "#b01c80"], [1, "#e0361c"]] as const) round.addColorStop(at, c);
        g.fillStyle = round;
        g.fillRect(0, 0, 512, 128);
        const up = g.createLinearGradient(0, 0, 0, 128);
        up.addColorStop(0, "rgba(0,0,0,0.9)");
        up.addColorStop(0.75, "rgba(0,0,0,0.45)");
        up.addColorStop(1, "rgba(0,0,0,0.3)");
        g.fillStyle = up;
        g.fillRect(0, 0, 512, 128);
        // Floodlights close to the wall leave pink spots.
        for (let x = 16; x < 512; x += 32) {
          const spot = g.createRadialGradient(x, 128, 0, x, 128, 26);
          spot.addColorStop(0, "rgba(255,90,220,0.8)");
          spot.addColorStop(1, "rgba(255,90,220,0)");
          g.fillStyle = spot;
          g.fillRect(x - 26, 100, 52, 28);
        }
      });
      m.emissiveTexture.coordinatesIndex = 1;
      return m;
    },
    timber: () => pbr("timber", [0.84, 0.72, 0.54], 0.75, { map: grain(), lit: [0.13, 0.1, 0.065] }),
    inner: () => pbr("inner", [0.86, 0.78, 0.66], 0.8, { map: grain(), lit: [0.29, 0.25, 0.22] }),
    warm: () => pbr("warm", [0.9, 0.76, 0.54], 0.8, { map: grain(), lit: [0.46, 0.29, 0.12] }),
    ceiling: () => pbr("ceiling", [0.84, 0.73, 0.57], 0.85, { map: grain(), lit: [0.24, 0.19, 0.15] }),
    perforated: () => pbr("perforated", [0.8, 0.75, 0.68], 0.85, { map: holes(), lit: [0.21, 0.2, 0.23] }),
    carpet: () => pbr("carpet", [0.03, 0.055, 0.045], 0.95, { lit: [0.008, 0.016, 0.02] }),
    floor: () => pbr("floor", [0.16, 0.17, 0.17], 0.9, { lit: [0.035, 0.034, 0.034] }),
    galv: () => pbr("galv", [0.6, 0.62, 0.64], 0.42, { metallic: 0.55, lit: [0.05, 0.055, 0.07] }),
    black: () => pbr("black", [0.035, 0.038, 0.045], 0.55),
    marble: () => {
      const m = pbr("marble", [0.12, 0.12, 0.14], 0.08);
      m.albedoTexture = picture(scene, "icon-marble", 256, 256, (g) => {
        g.fillStyle = "#5a5a64";
        g.fillRect(0, 0, 256, 256);
        g.strokeStyle = "rgba(255,255,255,0.75)";
        for (let i = 0; i < 9; i++) {
          g.lineWidth = 0.6 + (i % 3);
          g.beginPath();
          g.moveTo((i * 71) % 256, 0);
          g.bezierCurveTo((i * 113) % 256, 80, (i * 37) % 256, 170, (i * 151) % 256, 256);
          g.stroke();
        }
      });
      return m;
    },
    mesh: () => pbr("mesh", [0.86, 0.92, 0.96], 0.2, { alpha: 0.42, lit: [0.05, 0.06, 0.08] }),
    white: () => pbr("white", [0.92, 0.91, 0.89], 0.7, { lit: [0.13, 0.13, 0.16] }),
    post: () => {
      // Lit blue from a lamp at the top of each post.
      const m = pbr("post", [0.84, 0.72, 0.54], 0.75, { map: grain(), lit: [1, 1, 1] });
      const t = picture(scene, "icon-post", 4, 256, (g) => {
        const fade = g.createLinearGradient(0, 0, 0, 256);
        for (const [at, c] of [[0, "#2f6bff"], [0.12, "#1238ff"], [0.55, "#1a2690"], [1, "#211b22"]] as const) fade.addColorStop(at, c);
        g.fillStyle = fade;
        g.fillRect(0, 0, 4, 256);
      });
      t.vScale = 2 / (ICON.upper - ICON.slab); // textures run 2 m to a repeat
      m.emissiveTexture = t;
      return m;
    },
    birch: () => pbr("birch", [0.86, 0.84, 0.82], 0.85, { map: bark(), night: [0.3, 0.16, 0.85] }),
    birchTeal: () => pbr("birch-teal", [0.86, 0.84, 0.82], 0.85, { map: bark(), night: [0.06, 0.5, 0.46] }),
    glass: () => pbr("pane", [0.85, 0.92, 0.95], 0.06, { alpha: 0.16 }),
    leaf: () => pbr("leaf", [0.045, 0.13, 0.05], 0.5, { lit: [0.01, 0.028, 0.014], twoSided: true }),
    strip: () => glow("strip", [0.5, 0.78, 1]),
    violet: () => glow("violet", [0.55, 0.4, 1]),
    blue: () => glow("blue", [0.1, 0.34, 1]),
    green: () => glow("green", [0.12, 0.85, 0.4]),
    lamp: () => glow("lamp", [1, 0.82, 0.5]),
    led: () => glow("led", [0, 0, 0], picture(scene, "icon-ledwall", ...LED_SIZE, (g) => drawSlide(g, 0))),
    medallion: () => glow("medallion", [0, 0, 0], picture(scene, "icon-medallion", 256, 256, medallion)),
    snow: () => pbr("snow", [0.9, 0.93, 0.97], 0.85),
  };
  const made = new Map<string, PBRMaterial | StandardMaterial>(), parts = iconGeometry(ground, winter);
  const out = meshes(scene, id, root, parts, (mat) => made.get(mat) ?? made.set(mat, make[mat as Exclude<IconMaterial, "hull">]()).get(mat)!);
  for (const m of out) {
    if (m.name === `${id}-shingle-far`) {
      // Once round and once up, for the colour wash.
      const p = parts.get("shingle:far")!.positions;
      m.setVerticesData("uv2", Array.from({ length: p.length / 3 }, (_, i) => [((Math.atan2(p[i * 3 + 2]!, p[i * 3]!) / (2 * Math.PI)) + 1) % 1, (p[i * 3 + 1]! + 1.3) / 8.8]).flat());
    }
    if (m.name === `${id}-led-far`) m.metadata = { iconGallery: true };
  }
  return out;
}
