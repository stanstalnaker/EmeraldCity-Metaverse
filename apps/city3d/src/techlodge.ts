/**
 * The Hub Culture Techlodge at Promenade 95, from the architect's elevations (1:100, November 2026):
 * a timber hall in translucent panels under a flat roof, standing on posts on the sloping lawn; a
 * timber-clad wing on the north side; a covered porch on the west with the entrance; and stairs with
 * lit timber sides down to the corner of Promenade and Scalettastrasse.
 *
 * Every shape is a flat outline pushed to a thickness, gathered into one mesh per material, so the
 * whole house costs about a dozen draw calls. x is east, z north, y up from the finished floor (0).
 */
import { Color3, Mesh, PBRMaterial, StandardMaterial, Texture, TransformNode, VertexData, type Scene } from "./babylon";

import { boardMaterial } from "./live-screens";

export type LodgeMaterial = "timber" | "pine" | "panel" | "carpet" | "dark" | "bench" | "warm" | "red" | "white" | "clear" | "signs" | "screen";
export interface LodgePart {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}
type Solid = "solid" | "open";
type V3 = [number, number, number];

/**
 * The floor stands this far above our ground at the hall's south wall: the plans' 1.55 m, plus what
 * easing the ground towards the street takes off the surveyed lawn there.
 */
export const LODGE_LIFT = 2;
/** Hall and wing outlines on the plan (m), centred on the pavilion's position. */
const HALL = { w: -6.75, e: 6.75, s: -8.05, n: 2.15 };
const WING = { w: -6.33, e: 5.19, n: 8.05 };
const PORCH = { w: -8.85, roofS: -2.96, stairN: -4.43, s: -6.9 };
const DOOR = { s: -0.72, n: 1.15, top: 2.1 };
/** Where the stairs meet the street, and the bend where they turn towards it. */
const FOOT: [number, number] = [-29.2, -12.7], BEND: [number, number] = [-14.9, -5.665];
/** Pictures on the sign sheet (brand/techlodge-signs.png, 1024 x 512): left, top, width, height. */
const SIGN = {
  stack: [0, 0, 404, 262],
  wide: [406, 0, 484, 180],
  name: [0, 268, 490, 102],
  welcome: [0, 377, 440, 70],
  mark: [558, 188, 312, 224],
  sunA: [900, 190, 120, 120],
  sunB: [900, 320, 120, 120],
  mastercard: [406, 0, 292, 180],
  pearson: [0, 194, 248, 56],
  aon: [254, 194, 148, 56],
} as const;
/**
 * The four offices, west to east: whose, the middle of the room and of its door, and the timber wall
 * with its pictures. The plan numbers the rooms but doesn't name them: change `who` to swap them.
 */
export const LODGE_OFFICES: { who: "mastercard" | "pearson" | "aon"; mid: number; door: number; art: number }[] = [
  { who: "mastercard", mid: -4.97, door: -4, art: -3.3 },
  { who: "mastercard", mid: -1.65, door: -0.8, art: -3.3 },
  { who: "pearson", mid: 1.65, door: 2.6, art: 0 },
  { who: "aon", mid: 4.97, door: 5.8, art: 3.3 },
];
/** Doorways are 0.9 m on the plan; 1.1 here, since a visitor is 0.9 m wide. */
const LODGE_DOOR = 1.1;
/** The middle of the office tables, north to south. */
const OFFICE_TABLE = -5.75;

/** Heights of the walking line from the porch down to the street, for tests and for the builder. */
export interface LodgeStep {
  x: number;
  z: number;
  y: number;
}

/** The whole house as plain geometry; `ground` gives the lawn's height at a plan point, from the floor. */
export function lodgeGeometry(ground: (x: number, z: number) => number) {
  const parts = new Map<string, LodgePart>();
  const steps: LodgeStep[] = [];
  const part = (mat: LodgeMaterial, solid: Solid) => {
    const k = `${mat}:${solid}`;
    return parts.get(k) ?? parts.set(k, { positions: [], normals: [], uvs: [], indices: [] }).get(k)!;
  };
  const face = (mat: LodgeMaterial, solid: Solid, pts: V3[], n: V3, uv: (p: V3, i: number) => [number, number]) => {
    const g = part(mat, solid), at = g.positions.length / 3;
    pts.forEach((p, i) => {
      g.positions.push(...p);
      g.normals.push(...n);
      g.uvs.push(...uv(p, i));
    });
    // Wound so the outside is the front, for drawing and for bumping into.
    let turn = 0;
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      turn += (p[1] * q[2] - p[2] * q[1]) * n[0] + (p[2] * q[0] - p[0] * q[2]) * n[1] + (p[0] * q[1] - p[1] * q[0]) * n[2];
    });
    const out = turn < 0;
    for (let i = 1; i < pts.length - 1; i++) g.indices.push(at, at + (out ? i : i + 1), at + (out ? i + 1 : i));
  };
  /** A convex upright outline of (along, height) points from `o` in direction `d`, made `thick` metres deep to its left. */
  const wall = (mat: LodgeMaterial, solid: Solid, o: [number, number], d: [number, number], outline: [number, number][], thick: number) => {
    const l = Math.hypot(...d), dx = d[0] / l, dz = d[1] / l, nx = -dz, nz = dx;
    const at = ([s, y]: [number, number], t: number): V3 => [o[0] + dx * s + nx * t, y, o[1] + dz * s + nz * t];
    const flat = (p: V3): [number, number] => [(p[0] - o[0]) * dx + (p[2] - o[1]) * dz, p[1]];
    face(mat, solid, outline.map((q) => at(q, 0)), [-nx, 0, -nz], flat);
    face(mat, solid, outline.map((q) => at(q, thick)), [nx, 0, nz], flat);
    let area = 0;
    outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]!; area += p[0] * q[1] - q[0] * p[1]; });
    outline.forEach((p, i) => {
      const q = outline[(i + 1) % outline.length]!, len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len < 1e-6) return;
      const k = Math.sign(area) / len, a = (q[1] - p[1]) * k, y = -(q[0] - p[0]) * k;
      face(mat, solid, [at(p, 0), at(q, 0), at(q, thick), at(p, thick)], [dx * a, y, dz * a], (_, j) => {
        return [j > 1 ? thick : 0, j === 1 || j === 2 ? len : 0]; // boards upright on the ends, too
      });
    });
  };
  const box = (mat: LodgeMaterial, solid: Solid, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    wall(mat, solid, [x0, z0], [1, 0], [[0, y0], [x1 - x0, y0], [x1 - x0, y1], [0, y1]], z1 - z0);
  /** A slim bar between two points of an upright plane (braces, rails, light lines). */
  const bar = (mat: LodgeMaterial, o: [number, number], d: [number, number], a: [number, number], b: [number, number], w: number, thick: number) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), px = (-(b[1] - a[1]) / l) * (w / 2), py = ((b[0] - a[0]) / l) * (w / 2);
    wall(mat, "open", o, d, [[a[0] - px, a[1] - py], [b[0] - px, b[1] - py], [b[0] + px, b[1] + py], [a[0] + px, a[1] + py]], thick);
  };
  /** A picture off the sign sheet, centred at (x, y, z), facing along n (a level direction). */
  const sign = (pic: keyof typeof SIGN, x: number, y: number, z: number, n: [number, number], h: number) => {
    const [px, py, pw, ph] = SIGN[pic], w = (h * pw) / ph, l = Math.hypot(...n), nx = n[0] / l, nz = n[1] / l;
    const rx = -nz, rz = nx; // to the right, for someone facing it
    const p = (r: number, u: number): V3 => [x + (rx * r * w) / 2, y + (u * h) / 2, z + (rz * r * w) / 2];
    const uv: [number, number][] = [[px, py + ph], [px + pw, py + ph], [px + pw, py], [px, py]].map(([a, b]) => [a! / 1024, 1 - b! / 512]);
    face("signs", "open", [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], [nx, 0, nz], (_, i) => uv[i]!);
  };
  const post = (x: number, z: number, w: number, top: number) => box("timber", "open", x - w / 2, x + w / 2, ground(x, z) - 0.4, top, z - w / 2, z + w / 2);

  // ---- The hall: floor on posts, panels between timber beams, crossed braces, the roof.
  box("timber", "solid", HALL.w, HALL.e, -0.27, -0.02, HALL.s, HALL.n);
  box("carpet", "solid", HALL.w + 0.1, HALL.e - 0.1, -0.03, 0, HALL.s + 0.1, HALL.n - 0.1);
  for (const x of [HALL.w + 0.12, -2.25, 2.25, HALL.e - 0.12]) for (const z of [HALL.s + 0.12, -2.95, HALL.n - 0.12]) post(x, z, x * x > 20 && z < -8 ? 0.24 : 0.14, -0.27);
  const sides: { o: [number, number]; d: [number, number]; len: number; door?: [number, number] }[] = [
    { o: [HALL.w, HALL.s], d: [1, 0], len: HALL.e - HALL.w },
    { o: [HALL.e, HALL.s], d: [0, 1], len: HALL.n - HALL.s },
    { o: [HALL.w, HALL.n], d: [0, -1], len: HALL.n - HALL.s, door: [HALL.n - DOOR.n, HALL.n - DOOR.s] },
  ];
  for (const { o, d, len, door } of sides) {
    const strip = (mat: LodgeMaterial, a: number, b: number, y0: number, y1: number, t: number) => wall(mat, mat === "panel" ? "solid" : "open", o, d, [[a, y0], [b, y0], [b, y1], [a, y1]], t);
    for (const [a, b] of door ? [[0, door[0]], [door[1], len]] : [[0, len]]) {
      strip("panel", a!, b!, 0.1, 2.85, 0.05);
      strip("timber", a!, b!, 0, 0.1, 0.12);
    }
    if (door) {
      strip("panel", door[0], door[1], DOOR.top + 0.1, 2.85, 0.05);
      strip("timber", door[0] - 0.1, door[1] + 0.1, DOOR.top, DOOR.top + 0.12, 0.16);
      for (const s of [door[0] - 0.1, door[1]]) strip("timber", s, s + 0.1, 0, DOOR.top, 0.16);
    }
    strip("timber", 0, len, 2.85, 2.95, 0.16);
    strip("panel", 0, len, 2.95, 3.68, 0.05);
    strip("timber", 0, len, 3.68, 3.78, 0.16);
    const bays = Math.round(len / 3.4), bay = len / bays;
    for (let i = 0; i <= bays; i++) strip("timber", Math.min(len - 0.14, Math.max(0, i * bay - 0.07)), Math.max(0.14, Math.min(len, i * bay + 0.07)), 0, 3.7, 0.2);
    for (let i = 0; i < bays; i++) {
      if (door && i * bay < door[1] && (i + 1) * bay > door[0]) continue;
      const m = (i + 0.5) * bay;
      bar("timber", [o[0] - d[1] * 0.07, o[1] + d[0] * 0.07], d, [i * bay + 0.1, 2.85], [m, 0.12], 0.12, 0.1);
      bar("timber", [o[0] - d[1] * 0.07, o[1] + d[0] * 0.07], d, [m, 0.12], [(i + 1) * bay - 0.1, 2.85], 0.12, 0.1);
    }
  }
  // The wall towards the wing: solid timber below, panels above.
  box("pine", "solid", HALL.w, HALL.e, 0, 2.95, HALL.n - 0.12, HALL.n);
  box("panel", "solid", HALL.w, HALL.e, 2.95, 3.68, HALL.n - 0.06, HALL.n - 0.01);
  box("timber", "open", HALL.w, HALL.e, 3.68, 3.78, HALL.n - 0.16, HALL.n);
  box("timber", "solid", -8.25, HALL.e + 0.12, 3.78, 4.13, HALL.s - 0.14, HALL.n + 0.14);
  // Double doors, folded back against the inside.
  for (const z of [DOOR.s, DOOR.n - 0.06]) box("timber", "solid", HALL.w + 0.2, HALL.w + 1.1, 0.02, DOOR.top, z, z + 0.06);

  // ---- The wing, clad down to the lawn, with a lean-to and its service door at the east end.
  const low = Math.min(ground(WING.w, WING.n), ground(HALL.e, WING.n), ground(WING.w, HALL.n), ground(HALL.e, HALL.n)) - 0.3;
  box("timber", "solid", WING.w, WING.e, low, 2.8, HALL.n, WING.n);
  wall("timber", "solid", [WING.e, HALL.n], [1, 0], [[0, low], [HALL.e - WING.e, low], [HALL.e - WING.e, 2.15], [0, 2.8]], WING.n - HALL.n);
  box("dark", "open", 5.48, 6.38, 0, 2.05, WING.n, WING.n + 0.03);
  box("timber", "open", 5.54, 6.32, 0.05, 1.99, WING.n + 0.02, WING.n + 0.05);

  /** Stairs and landings along a line of (x, z, height) points, with lit timber sides that meet at every bend. */
  const stairs = (line: V3[], width: number) => {
    const T = 0.16, RAIL = 0.97;
    const dir = (i: number): [number, number] => {
      const a = line[i]!, b = line[i + 1]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
    };
    /** Point i moved t metres to the left of the line, on the bend's bisector. */
    const beside = (i: number, t: number): [number, number] => {
      const u = dir(Math.max(0, i - 1)), v = dir(Math.min(line.length - 2, i)), k = t / (1 + u[0] * v[0] + u[1] * v[1]);
      return [line[i]![0] - (u[1] + v[1]) * k, line[i]![1] + (u[0] + v[0]) * k];
    };
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az, y0] = line[i]!, [bx, bz, y1] = line[i + 1]!, d = dir(i), len = Math.hypot(bx - ax, bz - az);
      const rise = y0 - y1, level = rise < 0.01, count = level ? 1 : Math.max(1, Math.round(rise / 0.16)), tread = len / count, lap = level ? 0.27 : 0;
      const edge: [number, number] = [ax + d[1] * (width / 2), az - d[0] * (width / 2)];
      for (let k = 0; k < count; k++) {
        const y = level ? y0 : y0 - (rise * (k + 1)) / count;
        wall("dark", "solid", edge, d, [[k * tread - (i ? lap : 0), y - 0.22], [(k + 1) * tread + 0.02 + lap, y - 0.22], [(k + 1) * tread + 0.02 + lap, y], [k * tread - (i ? lap : 0), y]], width);
        steps.push({ x: ax + d[0] * (k + 0.5) * tread, z: az + d[1] * (k + 0.5) * tread, y });
      }
      for (const s of [-1, 1]) {
        /** A strip following this side, its middle t metres from the centre line. */
        const strip = (mat: LodgeMaterial, t: number, thick: number, low: number, high: number, grow: number) => {
          const a = beside(i, s * t), b = beside(i + 1, s * t), l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          wall(mat, "open", [a[0] + (d[1] * thick) / 2, a[1] - (d[0] * thick) / 2], d, [[-grow, y0 + low], [l + grow, y1 + low], [l + grow, y1 + high], [-grow, y0 + high]], thick);
        };
        const a = beside(i, s * (width / 2 + T / 2)), b = beside(i + 1, s * (width / 2 + T / 2)), l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const under = (k: number) => Math.min(y0 + (y1 - y0) * k, ground(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k)) - 0.3;
        for (const [k, m] of [[0, 0.5], [0.5, 1]] as const) {
          const x0 = k * l - (k ? 0 : 0.02), x1 = m * l + (m === 1 ? 0.02 : 0);
          wall("timber", "solid", [a[0] + (d[1] * T) / 2, a[1] - (d[0] * T) / 2], d, [[x0, under(k)], [x1, under(m)], [x1, y0 + (y1 - y0) * m + RAIL], [x0, y0 + (y1 - y0) * k + RAIL]], T);
        }
        strip("dark", width / 2 + T / 2, T + 0.06, RAIL, RAIL + 0.05, 0.03);
        strip(s > 0 ? "red" : "warm", width / 2 - 0.015, 0.03, RAIL - 0.09, RAIL - 0.04, 0);
        strip("timber", width / 2 - 0.07, 0.045, RAIL - 0.23, RAIL - 0.185, 0);
      }
    }
  };

  // ---- The porch: deck, solid balustrade, sloping canopy, back steps, and the stairs to the street.
  box("dark", "solid", PORCH.w, HALL.w, -0.12, 0, PORCH.s, HALL.n - 0.05);
  box("timber", "solid", PORCH.w - 0.14, PORCH.w, -0.3, 0.97, PORCH.stairN, HALL.n - 0.05);
  box("timber", "solid", PORCH.w - 0.14, HALL.w, -0.3, 0.97, PORCH.s - 0.14, PORCH.s);
  box("dark", "open", PORCH.w - 0.17, PORCH.w + 0.03, 0.97, 1.02, PORCH.stairN, HALL.n - 0.05);
  box("dark", "open", PORCH.w - 0.17, HALL.w, 0.97, 1.02, PORCH.s - 0.17, PORCH.s + 0.03);
  box("warm", "open", PORCH.w, PORCH.w + 0.03, 0.88, 0.93, PORCH.stairN, HALL.n - 0.05);
  box("red", "open", PORCH.w, HALL.w, 0.88, 0.93, PORCH.s, PORCH.s + 0.03);
  for (const z of [2, PORCH.roofS, PORCH.s + 0.1]) post(PORCH.w + 0.08, z, 0.16, z < -5 ? 0.9 : 2.62);
  wall("timber", "solid", [PORCH.w - 0.1, PORCH.roofS - 0.1], [1, 0], [[0, 2.62], [HALL.w - PORCH.w + 0.1, 2.88], [HALL.w - PORCH.w + 0.1, 2.98], [0, 2.74]], HALL.n - PORCH.roofS + 0.1);
  const back = ground(-7.8, 3.6), depth = Math.max(0.3, Math.round(-back / 0.16) * 0.26);
  stairs([[-7.8, HALL.n - 0.05, 0], [-7.8, HALL.n - 0.05 + depth, back]], 1.9);
  const mid = (PORCH.stairN + PORCH.s) / 2, width = PORCH.stairN - PORCH.s - 0.3, landing = -1.6;
  // Down from the porch, round the bend, a short flight, a long landing, then to the pavement.
  const L = Math.hypot(FOOT[0] - BEND[0], FOOT[1] - BEND[1]), dir = [(FOOT[0] - BEND[0]) / L, (FOOT[1] - BEND[1]) / L];
  const street = ground(...FOOT) + 0.02, on = (s: number, y: number): V3 => [BEND[0] + dir[0]! * s, BEND[1] + dir[1]! * s, y];
  const drop = landing - street, first = Math.min(1.28, drop / 3), last = Math.round((drop - first) / 0.16) * 0.3;
  stairs([[PORCH.w, mid, 0], [PORCH.w - 2.4, mid, landing], [...BEND, landing], on(0.7, landing), on(3.1, landing - first), on(L - last, landing - first), [...FOOT, street]], width);

  // ---- Signs, in the places and sizes the plans give them (areas 1 to 6), and the lit welcome.
  sign("stack", HALL.w - 0.03, 1.15, -5.6, [-1, 0], 1.75);
  sign("stack", PORCH.w - 0.16, 0.3, -2, [-1, 0], 1.12);
  sign("stack", WING.w - 0.03, 1.3, 5.9, [-1, 0], 2.2);
  sign("wide", -2.4, 1.2, WING.n + 0.03, [0, 1], 1.7);
  sign("name", 2.8, 1.2, WING.n + 0.03, [0, 1], 0.72);
  sign("wide", HALL.e + 0.03, 3.31, -6.9, [1, 0], 0.68);
  const near = on(L - last - 1.4, 0);
  sign("stack", near[0] + dir[1]! * (width / 2 + 0.19), landing - first + 0.12, near[1] - dir[0]! * (width / 2 + 0.19), [dir[1]!, -dir[0]!], 1.15);
  sign("welcome", HALL.w - 0.18, 2.5, 0.2, [-1, 0], 0.42);
  box("white", "open", HALL.w - 0.17, HALL.w - 0.14, 2.27, 2.73, -1.2, 1.6);

  // ---- Inside, from the floor plan: four offices side by side along the south wall, the open space north of them.
  const OFFICE = { s: HALL.s + 0.05, n: -3.05, wall: -2.85, top: 3.74, doorTop: 2.1, half: 0.08 };
  const table = (x: number, z: number, lx: number, lz: number, h: number) => {
    box("pine", "solid", x - lx / 2, x + lx / 2, h - 0.05, h, z - lz / 2, z + lz / 2);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box("pine", "open", x + sx * (lx / 2 - 0.06) - 0.035, x + sx * (lx / 2 - 0.06) + 0.035, 0, h - 0.05, z + sz * (lz / 2 - 0.06) - 0.035, z + sz * (lz / 2 - 0.06) + 0.035);
  };
  /** A clear chair whose back is on its (dx, dz) side. */
  const seat = (x: number, z: number, dx: number, dz: number) => {
    const at = (a0: number, a1: number, b0: number, b1: number, y0: number, y1: number) => {
      // a: from the table outwards; b: along the table.
      const xs = [x + dx * a0 + dz * b0, x + dx * a1 + dz * b1].sort((p, q) => p - q), zs = [z + dz * a0 + dx * b0, z + dz * a1 + dx * b1].sort((p, q) => p - q);
      box("clear", "open", xs[0]!, xs[1]!, y0, y1, zs[0]!, zs[1]!);
    };
    at(-0.22, 0.22, -0.22, 0.22, 0.42, 0.46);
    at(0.18, 0.22, -0.2, 0.2, 0.46, 0.92);
    for (const b of [-0.2, 0.17]) at(-0.2, 0.2, b, b + 0.03, 0, 0.42);
  };
  for (const x of [-3.3, 0, 3.3]) box("pine", "solid", x - OFFICE.half, x + OFFICE.half, 0, OFFICE.top, OFFICE.s, OFFICE.n);
  let from = HALL.w + 0.05;
  for (const { who, mid, door, art } of LODGE_OFFICES) {
    const [d0, d1] = [door - LODGE_DOOR / 2, door + LODGE_DOOR / 2];
    box("pine", "solid", from, d0, 0, OFFICE.top, OFFICE.n, OFFICE.wall);
    box("pine", "solid", d0, d1, OFFICE.doorTop, OFFICE.top, OFFICE.n, OFFICE.wall);
    from = d1;
    // The door, open against the office's east side.
    box("pine", "solid", d1, d1 + 0.05, 0.02, OFFICE.doorTop - 0.02, OFFICE.n - 0.95, OFFICE.n);
    // The partner's screen beside the door.
    const x = door - 1.62;
    box("dark", "open", x - 0.8, x + 0.8, 1.15, 2.09, OFFICE.wall, OFFICE.wall + 0.05);
    box("white", "open", x - 0.76, x + 0.76, 1.19, 2.05, OFFICE.wall + 0.03, OFFICE.wall + 0.06);
    sign(who, x, 1.62, OFFICE.wall + 0.07, [0, 1], who === "mastercard" ? 0.62 : 0.3);
    table(mid, OFFICE_TABLE, 1, 2.4, 0.75);
    for (const s of [-1, 1]) {
      for (const z of [-0.9, -0.3, 0.3, 0.9]) seat(mid + s * 0.6, OFFICE_TABLE + z, s, 0);
      seat(mid, OFFICE_TABLE + s * 1.3, 0, s);
    }
    box("white", "open", mid - 0.06, mid + 0.06, 3.68, 3.74, -7.3, -3.6);
    // Pictures on a timber wall of the office: the lodge's suns for Mastercard, the partner's name for the others.
    const face: [number, number] = [Math.sign(mid - art), 0], at = art + face[0] * (OFFICE.half + 0.03);
    if (who === "mastercard") sign("sunA", at, 1.65, -6.4, face, 0.8), sign("sunB", at, 1.65, -5.1, face, 0.8);
    else sign(who, at, 1.65, OFFICE_TABLE, face, 0.42);
  }
  box("pine", "solid", from, HALL.e - 0.05, 0, OFFICE.top, OFFICE.n, OFFICE.wall);

  // The lodge's own screen, on the east wall of the open space, facing the door.
  const TV = { x: HALL.e - 0.36, z: -1.05, y: 1.95, w: 2.88, h: 1.62 };
  box("dark", "open", TV.x, HALL.e - 0.05, TV.y - TV.h / 2 - 0.05, TV.y + TV.h / 2 + 0.05, TV.z - TV.w / 2 - 0.05, TV.z + TV.w / 2 + 0.05);
  face("screen", "open", [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]): V3 => [TV.x - 0.02, TV.y + (v! - 0.5) * TV.h, TV.z - (u! - 0.5) * TV.w]), [-1, 0, 0], (_, i) => [i === 1 || i === 2 ? 1 : 0, i > 1 ? 1 : 0]);

  // The open space: benches in the lodge's colours round low tables, and the bar under the TL mark.
  sign("mark", 4.5, 2.15, HALL.n - 0.15, [0, -1], 1.4);
  sign("name", 0.6, 2.1, HALL.n - 0.15, [0, -1], 0.5);
  sign("stack", -3, 1.7, HALL.n - 0.15, [0, -1], 1.3);
  for (const z of [-1.7, 0.7]) box("white", "open", -5.8, 5.8, 3.7, 3.76, z - 0.06, z + 0.06);
  for (const x of [-3, 0.6]) {
    table(x, 0, 0.7, 1.4, 0.4);
    for (const s of [-1, 1]) {
      box("bench", "solid", x + s * 1.05 - 0.3, x + s * 1.05 + 0.3, 0.08, 0.42, -0.9, 0.9);
      box("bench", "open", x + s * 1.32 - 0.06, x + s * 1.32 + 0.06, 0.42, 0.8, -0.9, 0.9);
    }
  }
  box("pine", "solid", 3, 6, 0, 1.05, 0.75, 1.3);
  box("dark", "open", 2.95, 6.05, 1.05, 1.1, 0.7, 1.35);
  box("warm", "open", 3, 6, 0.96, 1, 0.72, 0.74);
  return { parts, steps };
}

/** Build the lodge under `root`, which stands at finished-floor height. */
export function buildTechlodge(scene: Scene, id: string, root: TransformNode, timberBoards: Texture, ground: (x: number, z: number) => number): Mesh[] {
  const pbr = (name: string, c: [number, number, number], roughness: number, alpha = 1) => {
    const m = new PBRMaterial(`lodge-${name}`, scene);
    m.albedoColor = new Color3(...c);
    m.roughness = roughness;
    m.metallic = 0;
    if (alpha < 1) {
      m.alpha = alpha;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    }
    return m;
  };
  const lit = (name: string, c: [number, number, number]) => {
    const m = new StandardMaterial(`lodge-${name}`, scene);
    m.disableLighting = true;
    m.emissiveColor = new Color3(...c);
    return m;
  };
  const make: Record<LodgeMaterial, () => PBRMaterial | StandardMaterial> = {
    timber: () => {
      const m = pbr("timber", [1, 1, 1], 0.78);
      m.albedoTexture = timberBoards;
      return m;
    },
    // Indoors: the same boards, warmer, and never as dark as unlit wood would be.
    pine: () => {
      const m = pbr("pine", [1, 0.84, 0.62], 0.7);
      m.albedoTexture = timberBoards;
      m.emissiveTexture = timberBoards;
      m.emissiveColor = new Color3(0.2, 0.13, 0.07);
      return m;
    },
    // Milky, like the real ones: they hold some of the light that falls on them.
    panel: () => {
      const m = pbr("panel", [0.9, 0.92, 0.93], 0.5, 0.78);
      m.emissiveColor = new Color3(0.16, 0.17, 0.18);
      return m;
    },
    carpet: () => pbr("carpet", [0.09, 0.1, 0.11], 0.95),
    dark: () => pbr("dark", [0.07, 0.07, 0.08], 0.7),
    bench: () => pbr("bench", [0.62, 0.07, 0.03], 0.8),
    clear: () => pbr("clear", [0.85, 0.92, 0.95], 0.08, 0.4),
    warm: () => lit("warm", [1, 0.72, 0.2]),
    red: () => lit("red", [1, 0.16, 0.08]),
    white: () => lit("white", [0.86, 0.88, 1]),
    screen: () => boardMaterial(scene, "lodge-screen", "The Techlodge", ["Promenade 95, Davos Platz"]),
    signs: () => {
      const m = new PBRMaterial("lodge-signs", scene);
      const t = new Texture(`${import.meta.env.BASE_URL}brand/techlodge-signs.png`, scene);
      t.hasAlpha = true;
      t.anisotropicFilteringLevel = 8;
      m.albedoTexture = t;
      m.useAlphaFromAlbedoTexture = true;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATESTANDBLEND;
      m.unlit = true; // lit from behind, so the names read in their own colours day and night
      m.zOffset = -1;
      return m;
    },
  };
  const made = new Map<LodgeMaterial, PBRMaterial | StandardMaterial>(), out: Mesh[] = [];
  for (const [key, g] of lodgeGeometry(ground).parts) {
    const [mat, solid] = key.split(":") as [LodgeMaterial, Solid];
    const m = new Mesh(`${id}-${mat}-${solid}`, scene), v = new VertexData();
    Object.assign(v, g);
    v.applyToMesh(m);
    m.material = made.get(mat) ?? made.set(mat, make[mat]()).get(mat)!;
    m.checkCollisions = solid === "solid";
    m.parent = root;
    out.push(m);
  }
  return out;
}
