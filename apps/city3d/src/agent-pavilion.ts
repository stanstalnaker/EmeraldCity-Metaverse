/**
 * The AGENT at Promenade 107, from the architect's floor plans (1:50, August 2026): a round drum 13 m
 * across, its 24 sides clad in tall frosted panels between thin metal ribs, under a soft metal rim.
 *
 * Ground floor: the Rotunda, with a curved LED wall, bar, buffet and round tables under a wide opening
 * to the skylight. A spiral stair climbs to a balcony round that opening, with two meeting rooms, a
 * studio, an office and a coffee room behind frosted glass. Guests come in over a curved bridge.
 *
 * x is east, z north, y up from the ground floor (0); angles are degrees from east, turning to north.
 * What you see is gathered into one mesh per material; what you bump into is one unseen, simpler mesh.
 */
import { Color3, DynamicTexture, Mesh, PBRMaterial, StandardMaterial, Texture, VertexData, type Scene, type TransformNode } from "@babylonjs/core";
import earcut from "earcut";

type XZ = [number, number];
type V3 = [number, number, number];
export type AgentMaterial =
  | "panel" | "steel" | "roof" | "concrete" | "inner" | "ceiling" | "floor" | "timber" | "walnut" | "frost" | "glass"
  | "acrylic" | "alu" | "black" | "deck" | "stone" | "snow" | "led" | "sign" | "hull";
export interface AgentPart {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

/** Main measures (m). */
export const AGENT = {
  /** Ground floor above the garden: the bridge's eight steps. */
  lift: 1.25,
  radius: 6.5,
  inside: 6.38,
  upper: 3.5,
  slab: 0.3,
  top: 6.5,
  /** The opening between the floors, and the ring of rooms round its balcony. */
  opening: 2.22,
  rooms: 3.37,
  door: [-30, -15] as [number, number],
  /** A little wider than drawn (1.08 m), so visitors can turn on it. */
  stair: { x: 4.88, z: 0, r: 1.42, from: 265, turn: 275, treads: 19 },
  bridge: { x: 4.03, z: -6.67, r: 4.63, half: 0.87, from: 65, steps: 24, count: 8 },
  led: { r: 3, from: 115, to: 192, low: 0.45, high: 2.95 },
  kitchen: [120, 180] as [number, number],
} as const;

/** Round tables on the ground floor (their middles), each with six chairs. */
export const AGENT_TABLES: XZ[] = [[2.18, 4.54], [3.78, 3.33], [1.73, 2.27], [-1.75, -2.26], [0.35, -2.83], [-3.85, -3.37], [-2.27, -4.6], [-0.34, -5.12], [1.64, -4.85]];
/** The upper rooms' walls (degrees), and the doorways and the stair's opening in the ring round the balcony. */
const WALLS = [18, 45, 90, 165, 255, 342];
const DOORS: XZ[] = [[-18, 8], [20, 40], [47, 67], [143, 163], [167, 187], [257, 277], [321, 340]];

const SIDES = 24;
const at = (r: number, deg: number): XZ => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];

/** The whole pavilion as plain geometry; `ground` gives the garden's height at a plan point, from the floor. */
export function agentGeometry(ground: (x: number, z: number) => number, winter = true) {
  const parts = new Map<string, AgentPart>();
  /** Furniture is left out from afar. */
  let near = false;
  const part = (mat: AgentMaterial) => {
    const k = `${mat}:${near ? "near" : "far"}`;
    return parts.get(k) ?? parts.set(k, { positions: [], normals: [], uvs: [], indices: [] }).get(k)!;
  };
  const face = (mat: AgentMaterial, pts: V3[], n: V3, uv?: [number, number][], tris?: number[]) => {
    const g = part(mat), from = g.positions.length / 3;
    pts.forEach((p, i) => {
      g.positions.push(...p);
      g.normals.push(...n);
      // One repeat of a texture is 2 m, along whatever direction the face runs.
      g.uvs.push(...(uv?.[i] ?? (Math.abs(n[1]) > 0.7 ? [p[0] / 2, p[2] / 2] : [(p[0] * -n[2] + p[2] * n[0]) / 2, p[1] / 2])));
    });
    const list = tris ?? pts.slice(2).flatMap((_, i) => [0, i + 1, i + 2]);
    for (let i = 0; i < list.length; i += 3) {
      const [a, b, c] = [list[i]!, list[i + 1]!, list[i + 2]!], [p, q, r] = [pts[a]!, pts[b]!, pts[c]!];
      const e: V3 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], f: V3 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
      const turn = (e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2];
      // Wound so the outside is the front, for drawing and for bumping into.
      g.indices.push(from + a, from + (turn < 0 ? b : c), from + (turn < 0 ? c : b));
    }
  };
  /** A flat shape, perhaps with holes, facing up or down. */
  const flat = (mat: AgentMaterial, ring: XZ[], y: number, up: boolean, holes: XZ[][] = []) => {
    const all = [ring, ...holes].flat(), starts: number[] = [];
    let k = ring.length;
    for (const h of holes) (starts.push(k), (k += h.length));
    face(mat, all.map(([x, z]) => [x, y, z]), [0, up ? 1 : -1, 0], undefined, earcut(all.flat(), starts.length ? starts : undefined));
  };
  const side = (mat: AgentMaterial, a: XZ, b: XZ, y0: number | XZ, y1: number | XZ, toward: XZ | null, uv?: [number, number][]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) return;
    let n: V3 = [(b[1] - a[1]) / l, 0, -(b[0] - a[0]) / l];
    if (toward && (toward[0] - a[0]) * n[0] + (toward[1] - a[1]) * n[2] < 0) n = [-n[0], 0, -n[2]];
    const [la, lb] = typeof y0 === "number" ? [y0, y0] : y0, [ha, hb] = typeof y1 === "number" ? [y1, y1] : y1;
    face(mat, [[a[0], la, a[1]], [b[0], lb, b[1]], [b[0], hb, b[1]], [a[0], ha, a[1]]], n, uv);
  };
  /** An upright solid over a counter-clockwise outline. */
  const prism = (mat: AgentMaterial, ring: XZ[], y0: number, y1: number, o: { bottom?: boolean; top?: boolean } = {}) => {
    ring.forEach((a, i) => side(mat, a, ring[(i + 1) % ring.length]!, y0, y1, null));
    if (o.top !== false) flat(mat, ring, y1, true);
    if (o.bottom) flat(mat, ring, y0, false);
  };
  /** A box turned `deg` about its middle. */
  const box = (mat: AgentMaterial, x: number, z: number, y0: number, y1: number, w: number, d: number, deg = 0, o?: { bottom?: boolean; top?: boolean }) => {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
    prism(mat, ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as XZ[]).map(([u, v]): XZ => [x + (u * w * c - v * d * s) / 2, z + (u * w * s + v * d * c) / 2]), y0, y1, o);
  };
  const round = (x: number, z: number, r: number, n: number, turn = 0): XZ[] => Array.from({ length: n }, (_, i) => at(r, turn + (i * 360) / n)).map(([a, b]) => [x + a, z + b]);
  /** The outline between two radii and two angles. */
  const sector = (r0: number, r1: number, a: number, b: number, step = 7.5): XZ[] => {
    const n = Math.max(1, Math.ceil((b - a) / step)), arc = (r: number) => Array.from({ length: n + 1 }, (_, i) => at(r, a + ((b - a) * i) / n));
    return [...arc(r1), ...arc(r0).reverse()];
  };
  const ringAt = (r: number) => round(0, 0, r, SIDES);
  const { radius: R, inside: I, upper: U, top: T, opening: O, rooms: B } = AGENT, under = U - AGENT.slab;
  const [d0, d1] = AGENT.door;
  const low = Math.min(...round(0, 0, R, 12).map(([x, z]) => ground(x, z))) - 0.4;

  // ---- The drum: panels a storey high, ribs, and level bands at the floors.
  const bandAt = [-0.18, 3.34, 6.62] as const;
  for (let i = 0; i < SIDES; i++) {
    const a = i * 15, b = a + 15, mid = a + 7.5, p = at(R, a), q = at(R, b), pi = at(I, a), qi = at(I, b), out = at(R + 9, mid);
    const doorway = (a + 360 + 0.1) % 360 > 360 + d0 - 0.2 && (a + 360 + 0.1) % 360 < 360 + d1 - 0.2, sill = doorway ? 2.55 : 0;
    const flutes = (y0: number, y1: number): [number, number][] => [[0, y0 / 3.5], [1, y0 / 3.5], [1, y1 / 3.5], [0, y1 / 3.5]];
    side("panel", p, q, doorway ? 2.55 : bandAt[0], bandAt[1], out, flutes(0, 3.5));
    side("panel", p, q, bandAt[1], bandAt[2], out, flutes(0, 3.5));
    side("inner", pi, qi, sill, under, [0, 0]);
    side("inner", pi, qi, U, T, [0, 0]);
    if (doorway) {
      face("inner", [[p[0], 2.55, p[1]], [q[0], 2.55, q[1]], [qi[0], 2.55, qi[1]], [pi[0], 2.55, pi[1]]], [0, -1, 0]);
      for (const [e, f] of [[p, pi], [q, qi]] as [XZ, XZ][]) side("steel", e, f, -0.18, 2.55, at(R, mid));
      // Glass doors, folded back into the room.
      for (const [e, k] of [[a, 1], [b, -1]] as const) {
        const h = at(I - 0.04, e + k * 0.6), l = at(I - 0.86, e + k * 2);
        side("glass", h, l, 0.02, 2.45, null);
      }
    }
    prism("hull", [pi, p, q, qi].reverse(), doorway ? 2.55 : -0.3, T + 0.6);
    const [rx, rz] = at(R + 0.03, a), [hx, hz] = at(R * Math.cos(Math.PI / SIDES) + 0.015, mid);
    box("steel", rx, rz, bandAt[0], bandAt[2], 0.1, 0.075, a, { top: false });
    if (!doorway) box("steel", hx, hz, bandAt[0], bandAt[2], 0.04, 0.035, mid, { top: false });
    else box("steel", hx, hz, bandAt[1], bandAt[2], 0.04, 0.035, mid, { top: false });
    for (const [y0, y1] of [[-0.24, -0.14], [3.3, 3.39], [6.58, 6.68]] as const) {
      if (doorway && y0 < 0) continue;
      const e = at(R + 0.05, a), f = at(R + 0.05, b);
      side("steel", e, f, y0, y1, out);
      for (const [y, up] of [[y1, 1], [y0, -1]] as const) face("steel", [[e[0], y, e[1]], [f[0], y, f[1]], [q[0], y, q[1]], [p[0], y, p[1]]], [0, up, 0]);
    }
    side("concrete", at(R - 0.25, a), at(R - 0.25, b), low, -0.14, out);
    side("hull", at(R - 0.02, a), at(R - 0.02, b), low, -0.3, out);
    // The rim: metal curving in to the flat roof.
    const steps = 5, rim = (k: number, deg: number): V3 => {
      const t = (k / steps) * (Math.PI / 2), [x, z] = at(R - 0.62 + 0.67 * Math.cos(t), deg);
      return [x, 6.66 + 0.62 * Math.sin(t), z];
    };
    for (let k = 0; k < steps; k++) {
      const t = ((k + 0.5) / steps) * (Math.PI / 2), [nx, nz] = at(Math.cos(t), mid);
      face("roof", [rim(k, a), rim(k, b), rim(k + 1, b), rim(k + 1, a)], [nx, Math.sin(t), nz]);
    }
  }
  flat("roof", ringAt(R - 0.62), 7.28, true, [ringAt(O)]);
  if (winter) {
    flat("snow", ringAt(R - 0.85), 7.4, true, [ringAt(O + 0.25)]);
    ringAt(R - 0.85).forEach((p, i, r) => side("snow", p, r[(i + 1) % SIDES]!, 7.27, 7.4, [p[0] * 2, p[1] * 2]));
  }
  flat("hull", ringAt(R - 0.1), 7.28, true);
  // The skylight: a low glass cone.
  ringAt(O).forEach((p, i, r) => {
    const q = r[(i + 1) % SIDES]!, [nx, nz] = at(0.25, i * 15 + 7.5);
    face("glass", [[p[0], 7.42, p[1]], [q[0], 7.42, q[1]], [0, 7.95, 0]], [nx, 0.97, nz]);
    side("steel", p, q, 7.2, 7.44, [p[0] * 2, p[1] * 2]);
    side("inner", p, q, T, 7.42, [0, 0]);
    side("alu", p, q, under, U, [0, 0]);
  });

  // ---- Floors and ceilings, open in the middle and round the stair.
  const S = AGENT.stair, spin = (deg: number, r: number = S.r + 0.02): XZ => [S.x + r * Math.cos((deg * Math.PI) / 180), S.z + r * Math.sin((deg * Math.PI) / 180)];
  const well: XZ[] = [...Array.from({ length: 24 }, (_, i) => spin(S.from + (S.turn * i) / 23)), [S.x, S.z]];
  const inner = ringAt(I);
  flat("floor", inner, 0, true);
  flat("floor", inner, U, true, [ringAt(O), well]);
  flat("ceiling", inner, under, false, [ringAt(O), well]);
  flat("ceiling", inner, T, false, [ringAt(O)]);
  flat("hull", inner, 0, true);
  flat("hull", inner, U, true, [ringAt(O), well]);
  flat("hull", inner, under, false, [ringAt(O), well]);
  flat("hull", inner, T, false);
  well.forEach((p, i) => {
    const q = well[(i + 1) % well.length]!, mid = spin(S.from + S.turn / 2, 0.4);
    side("inner", p, q, under, U, mid);
    side("hull", p, q, under, U, mid);
  });
  ringAt(O).forEach((p, i, r) => side("hull", p, r[(i + 1) % SIDES]!, under, U, [0, 0]));

  // ---- Timber posts on both floors, with beams to the skylight.
  for (let i = 0; i < 16; i++) {
    const deg = 7.5 + i * 22.5, [x, z] = at(6.12, deg), [bx, bz] = at(4.2, deg);
    if (i) box("timber", x, z, 0, T, 0.16, 0.16, deg, { top: false }); // the stair stands where the first would
    box("timber", bx, bz, T - 0.2, T, 3.7, 0.1, deg, { bottom: true, top: false });
  }
  for (const deg of [30, 75, 120, 165, 210, 255, 300, 345]) {
    const [x, z] = at(B + 0.1, deg);
    const h = deg === 30 ? under : T; // the coffee room's doorway is above this one
    box("timber", x, z, 0, h, 0.15, 0.15, deg, { top: false });
    if (deg !== 120 && deg !== 165) box("hull", x, z, 0, h, 0.15, 0.15, deg);
  }

  // ---- The spiral stair.
  const rise = U / (S.treads + 1), wedge = S.turn / S.treads;
  prism("alu", round(S.x, S.z, 0.05, 8), 0, U + 1);
  prism("hull", round(S.x, S.z, 0.05, 6), 0, U + 1);
  for (let k = 0; k < S.treads; k++) {
    const a = S.from + k * wedge, b = a + wedge, y = rise * (k + 1);
    const tread: XZ[] = [spin(a, 0.04), spin(a, S.r - 0.02), spin((a + b) / 2, S.r - 0.02), spin(b, S.r - 0.02), spin(b, 0.04)];
    prism("walnut", tread, y - 0.05, y, { bottom: true });
    prism("hull", tread, y - rise - 0.05, y, { bottom: true });
    const [p, q] = [spin(a, S.r), spin(b, S.r)], outer: XZ = spin((a + b) / 2, 3);
    for (const t of [outer, [S.x, S.z] as XZ]) {
      side("walnut", p, q, [y + 0.88, y + 0.88 + rise], [y + 0.95, y + 0.95 + rise], t);
      side("hull", p, q, y - 0.5, y + 1.9, t);
    }
    box("alu", p[0], p[1], y - 0.05, y + 0.9, 0.025, 0.025, a, { top: false });
  }
  // Glass round the well upstairs, and across its open end over the first steps.
  const guard = (a: XZ, b: XZ) => {
    side("glass", a, b, U, U + 1, null);
    side("steel", a, b, U + 0.98, U + 1.03, null);
    side("steel", b, a, U + 0.98, U + 1.03, null);
    side("hull", a, b, U, U + 1.05, null);
    side("hull", b, a, U, U + 1.05, null);
  };
  for (let i = 0; i < 18; i++) guard(spin(S.from + (S.turn * i) / 18, S.r + 0.03), spin(S.from + (S.turn * (i + 1)) / 18, S.r + 0.03));
  guard([S.x, S.z], spin(S.from, S.r + 0.03));

  // ---- Upstairs: the balustrade, the frosted ring and the walls between the rooms.
  for (let i = 0; i < SIDES * 2; i++) {
    const a = i * 7.5, [x, z] = at(O + 0.06, a + 3.75);
    box("alu", x, z, U + 0.1, U + 0.98, 0.02, 0.24, a + 3.75);
  }
  for (let i = 0; i < SIDES; i++) {
    const ring = sector(O + 0.02, O + 0.1, i * 15, i * 15 + 15, 15);
    prism("walnut", ring, U + 1, U + 1.05, { bottom: true });
    prism("hull", ring, U, U + 1.05);
  }
  const doors = [...DOORS].map(([a, b]): XZ => [(a + 360) % 360, ((a + 360) % 360) + b - a]).sort((p, q) => p[0] - q[0]);
  doors.forEach(([, from], i) => {
    const to = i + 1 < doors.length ? doors[i + 1]![0] : doors[0]![0] + 360, n = Math.max(1, Math.round((to - from) / 7.5));
    for (let k = 0; k < n; k++) {
      const a = from + ((to - from) * k) / n, b = from + ((to - from) * (k + 1)) / n, [x, z] = at(B, a);
      side("frost", at(B, a), at(B, b), U, T, null);
      box("alu", x, z, U, T, 0.05, 0.03, a, { top: false });
      if (k === n - 1) box("alu", ...at(B, b), U, T, 0.05, 0.03, b, { top: false });
      prism("hull", sector(B - 0.03, B + 0.03, a, b, 8), U, T);
    }
  });
  for (const [a, b] of doors) side("frost", at(B, a), at(B, b), U + 2.3, T, null);
  for (const deg of WALLS) {
    const [x, z] = at((B + I) / 2, deg);
    box("inner", x, z, U, T, I - B, 0.1, deg, { top: false });
    box("hull", x, z, U, T, I - B, 0.1, deg);
  }

  // ---- Ground floor: the kitchen's walls and the curved LED wall in front of them.
  const [k0, k1] = AGENT.kitchen, L = AGENT.led;
  for (const deg of [k0, k1]) {
    const [x, z] = at((B + I) / 2, deg);
    box("inner", x, z, 0, under, I - B, 0.12, deg, { top: false });
    const [dx, dz] = at(deg === k0 ? 5.2 : 5.5, deg);
    box("walnut", dx, dz, 0, 2.1, 0.86, 0.16, deg);
  }
  for (const s of [sector(B - 0.03, I, k0 - 1, k1 + 1), sector(L.r, L.r + 0.33, L.from - 2, L.to + 2)]) prism("hull", s, 0, under);
  prism("inner", sector(L.r + 0.03, L.r + 0.33, L.from - 2, L.to + 2), 0, under, { top: false });
  const cols = 16;
  for (let i = 0; i < cols; i++) {
    const [a, b] = [L.from + ((L.to - L.from) * i) / cols, L.from + ((L.to - L.from) * (i + 1)) / cols];
    // Seen from the middle of the room, the picture runs from the higher angle to the lower.
    side("led", at(L.r, a), at(L.r, b), L.low, L.high, [0, 0], [[1 - i / cols, 0], [1 - (i + 1) / cols, 0], [1 - (i + 1) / cols, 1], [1 - i / cols, 1]]);
  }
  // Walls beside the entrance, and the cloakroom behind one of them.
  for (const deg of [d1 + 1, d0 - 1, d0 - 18]) {
    const long = deg === d1 + 1 ? 0.62 : 1, [x, z] = at(I - long / 2, deg); // clear of the stair
    box("walnut", x, z, 0, 2.55, long, 0.1, deg);
    box("hull", x, z, 0, 2.55, long, 0.1, deg);
  }
  prism("hull", sector(5.4, I, d0 - 18, d0 - 1), 0, 2.2);

  // ---- Furniture.
  near = true;
  const chair = (mat: AgentMaterial, x: number, z: number, y: number, deg: number) => {
    // `deg` is the way the sitter faces.
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux];
    box(mat, x, z, y + 0.43, y + 0.47, 0.42, 0.44, deg, { bottom: true });
    box(mat, x - ux * 0.21, z - uz * 0.21, y + 0.47, y + 0.86, 0.03, 0.42, deg);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) box(mat === "acrylic" ? "alu" : mat, x + (ux * u * 0.19 + vx * v * 0.2), z + (uz * u * 0.19 + vz * v * 0.2), y, y + 0.43, 0.025, 0.025, deg, { top: false });
  };
  const table = (x: number, z: number, y: number, seat: AgentMaterial, turn: number) => {
    prism("walnut", round(x, z, 0.65, 20), y + 0.71, y + 0.75, { bottom: true });
    prism("black", round(x, z, 0.04, 6), y, y + 0.71, { top: false });
    for (const d of [0, 90]) box("black", x, z, y, y + 0.04, 0.8, 0.06, d + turn);
    for (let i = 0; i < 6; i++) {
      const [cx, cz] = at(0.84, turn + i * 60);
      chair(seat, x + cx, z + cz, y, turn + i * 60 + 180);
    }
    prism("hull", round(x, z, 0.95, 10), y, y + 1);
  };
  AGENT_TABLES.forEach(([x, z], i) => table(x, z, 0, "acrylic", (i * 23) % 60));
  // The bar, turned into the room, the buffet, and a high table at the door.
  for (const [mat, y0, y1, g] of [["walnut", 0, 1.05, 0], ["alu", 1.05, 1.1, 0.06], ["hull", 0, 1.1, 0.02]] as const) {
    box(mat, -0.82, 4.15, y0, y1, 0.6 + g, 1.85 + g, 14);
    box(mat, -1.15, 3.55, y0, y1, 0.9 + g, 0.5 + g, 14);
    box(mat, -5.68, -1.92, y0, y1 - 0.15, 0.55 + g, 1.9 + g, 18);
  }
  box("frost", -5.68, -1.92, 0.96, 1.3, 0.4, 1.7, 18);
  for (let i = 0; i < 6; i++) box("frost", -0.95 + 0.02 * i, 4.75 - i * 0.2, 1.1, 1.32, 0.07, 0.07, 14);
  prism("walnut", round(3.3, -2.45, 0.3, 14), 1.05, 1.09, { bottom: true });
  prism("black", round(3.3, -2.45, 0.03, 6), 0, 1.05, { top: false });
  prism("hull", round(3.3, -2.45, 0.28, 8), 0, 1.09);
  // Coats on their rail.
  const [cx, cz] = at(5.95, d0 - 9.5);
  box("steel", cx, cz, 1.78, 1.81, 0.03, 1.55, d0 - 9.5);
  for (let i = 0; i < 9; i++) {
    const [ox, oz] = at((i - 4) * 0.16, d0 - 9.5 + 90);
    box(i % 3 === 1 ? "walnut" : "black", cx + ox, cz + oz, 0.75 + (i % 4) * 0.08, 1.75, 0.46, 0.09, d0 - 9.5 + (i % 2) * 6);
  }
  // Upstairs: two meeting tables of ten, the office's round table, the studio's two rows and the coffee bar.
  for (const [x, z, deg] of [[-4.11, -2.37, -60], [2.38, -4.11, 30]] as const) {
    box("walnut", x, z, U + 0.71, U + 0.76, 2.8, 0.9, deg, { bottom: true });
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux];
    for (const s of [-1, 1]) box("black", x + ux * s * 1, z + uz * s * 1, U, U + 0.71, 0.08, 0.6, deg, { top: false });
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) chair("black", x + ux * (i - 2) * 0.54 + vx * s * 0.68, z + uz * (i - 2) * 0.54 + vz * s * 0.68, U, deg - s * 90);
    box("hull", x, z, U, U + 1, 2.8, 1.6, deg);
  }
  table(1.84, 4.54, U, "black", 8);
  for (const [r, n] of [[5.55, 8], [4.75, 8]] as const) for (let i = 0; i < n; i++) {
    const deg = 105 + (i * 50) / (n - 1), [x, z] = at(r, deg);
    chair("black", x, z, U, deg + 180);
  }
  prism("hull", sector(4.5, 5.85, 102, 158), U, U + 0.9);
  const [px, pz] = at(3.9, 122), [qx, qz] = at(4.95, 40.5);
  box("walnut", px, pz, U, U + 1.12, 0.35, 0.5, 122);
  box("hull", px, pz, U, U + 1.12, 0.35, 0.5, 122);
  box("walnut", qx, qz, U, U + 0.92, 2.2, 0.5, 45);
  box("alu", qx, qz, U + 0.92, U + 0.96, 2.24, 0.54, 45);
  box("black", qx + 0.3, qz + 0.3, U + 0.96, U + 1.35, 0.5, 0.36, 45);
  box("hull", qx, qz, U, U + 1, 2.24, 0.54, 45);
  near = false;

  // ---- The bridge: level from the door, then eight steps down to the garden.
  const G = AGENT.bridge, along = (deg: number, r: number): XZ => [G.x + r * Math.cos((deg * Math.PI) / 180), G.z + r * Math.sin((deg * Math.PI) / 180)];
  const foot = ground(...along(0, G.r)), drop = -foot / G.count;
  const spans: { a: number; b: number; y: number }[] = [];
  for (let i = 0; i < 6; i++) spans.push({ a: G.from - ((G.from - G.steps) * (i + 1)) / 6, b: G.from - ((G.from - G.steps) * i) / 6, y: 0 });
  for (let k = 0; k < G.count - 1; k++) spans.push({ a: G.steps - (G.steps * (k + 1)) / (G.count - 1), b: G.steps - (G.steps * k) / (G.count - 1), y: -drop * (k + 1) });
  spans.forEach(({ a, b, y }, i) => {
    const ring: XZ[] = [along(a, G.r - G.half), along(a, G.r + G.half), along(b, G.r + G.half), along(b, G.r - G.half)];
    prism("deck", ring, y - 0.16, y, { bottom: true });
    prism("hull", ring, y - 0.6, y);
    const next = spans[i + 1]?.y ?? -drop * G.count, ya = i < 6 ? 0 : next, yb = i < 6 ? 0 : y + (i === 6 ? drop : 0);
    for (const r of [G.r - G.half, G.r + G.half]) {
      const p = along(a, r), q = along(b, r);
      side("glass", p, q, [ya + 0.08, yb + 0.08], [ya + 0.98, yb + 0.98], null);
      for (const t of [along((a + b) / 2, r + 3), along((a + b) / 2, r - 3)]) {
        side("steel", p, q, [ya + 0.98, yb + 0.98], [ya + 1.03, yb + 1.03], t);
        side("steel", p, q, y - 0.18, y + 0.02, t);
        side("hull", p, q, y - 0.3, y + 1.05, t);
      }
      if (i % 2) box("steel", p[0], p[1], Math.min(ground(...p), y) - 0.3, ya + 1, 0.05, 0.05, a);
    }
  });
  // From the door sill to the bridge.
  flat("deck", [at(I, d0 + 0.3), at(R + 0.3, d0 + 0.3), at(R + 0.3, d1 - 0.3), at(I, d1 - 0.3)], 0.004, true);
  prism("hull", sector(I - 0.2, R + 0.35, d0, d1), -0.5, 0);

  // ---- The garden: low stone walls and a lit sign by the pavement.
  for (const [r, a, b] of [[9.6, 188, 236], [9.6, 250, 282]] as const) {
    const n = Math.round((b - a) / 6);
    for (let i = 0; i < n; i++) {
      const s = a + ((b - a) * i) / n, e = a + ((b - a) * (i + 1)) / n, ring = sector(r - 0.22, r + 0.22, s, e, 7);
      const y = Math.max(...ring.map(([x, z]) => ground(x, z))) + 0.5;
      prism("stone", ring, y - 1.2, y, { top: !winter });
      if (winter) prism("snow", sector(r - 0.25, r + 0.25, s, e, 7), y, y + 0.09);
      prism("hull", ring, y - 1.2, y);
    }
  }
  const [sx, sz] = [2.9, -11.2], sy = ground(sx, sz);
  box("sign", sx, sz, sy, sy + 1.9, 0.86, 0.16, 0);
  box("hull", sx, sz, sy, sy + 1.9, 0.86, 0.16, 0);
  // The sign's front carries the picture once; its other faces are plain.
  const g = parts.get("sign:far")!;
  for (let i = 0; i < g.uvs.length / 2; i++) {
    const front = g.normals[i * 3 + 2]! < -0.5;
    g.uvs[i * 2] = front ? (g.positions[i * 3]! - sx) / 0.86 + 0.5 : 0.02;
    g.uvs[i * 2 + 1] = front ? (g.positions[i * 3 + 1]! - sy) / 1.9 : 0.02;
  }
  return parts;
}

/** Pictures drawn in code: the LED wall's rings, the sign, and the panels' fine flutes. */
function picture(scene: Scene, name: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): DynamicTexture {
  const t = new DynamicTexture(name, { width: w, height: h }, scene, true);
  draw(t.getContext() as CanvasRenderingContext2D);
  t.update();
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

/** Build the AGENT under `root`, which stands at ground-floor height. */
export function buildAgent(scene: Scene, id: string, root: TransformNode, ground: (x: number, z: number) => number, winter: boolean): Mesh[] {
  const pbr = (name: string, c: V3, roughness: number, o: { metallic?: number; alpha?: number; lit?: V3; night?: V3; map?: Texture } = {}) => {
    const m = new PBRMaterial(`agent-${name}`, scene);
    m.albedoColor = new Color3(...c);
    m.roughness = roughness;
    m.metallic = o.metallic ?? 0;
    if (o.map) m.albedoTexture = o.map;
    if (o.lit) m.emissiveColor = new Color3(...o.lit); // its lamps are always on
    if (o.night) m.metadata = { nightGlow: o.night };
    if (o.alpha !== undefined) {
      m.alpha = o.alpha;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
      m.backFaceCulling = false;
    }
    return m;
  };
  const flutes = () => picture(scene, "agent-flutes", 256, 64, (g) => {
    for (let x = 0; x < 256; x++) {
      const v = 236 + 10 * Math.sin((x / 256) * Math.PI * 2 * 32) + 8 * Math.sin((x / 256) * Math.PI);
      g.fillStyle = `rgb(${v | 0},${(v + 1) | 0},${(v + 3) | 0})`;
      g.fillRect(x, 0, 1, 64);
    }
  });
  /** Upright joints between wall panels, half a metre apart. */
  const seams = () => picture(scene, "agent-seams", 256, 16, (g) => {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 256, 16);
    g.fillStyle = "#b9ab95";
    for (let x = 0; x < 256; x += 64) g.fillRect(x, 0, 2, 16);
  });
  const make: Record<Exclude<AgentMaterial, "hull">, () => PBRMaterial | StandardMaterial> = {
    panel: () => pbr("panel", [0.8, 0.81, 0.82], 0.38, { map: flutes(), night: [1, 0.52, 0.17] }),
    steel: () => pbr("steel", [0.62, 0.64, 0.66], 0.38, { metallic: 0.75 }),
    roof: () => pbr("roof", [0.76, 0.78, 0.8], 0.42, { metallic: 0.35 }),
    alu: () => pbr("alu", [0.74, 0.73, 0.71], 0.5, { metallic: 0.05, lit: [0.13, 0.12, 0.1] }),
    concrete: () => pbr("concrete", [0.3, 0.3, 0.31], 0.9),
    inner: () => pbr("inner", [0.9, 0.84, 0.74], 0.75, { map: seams(), lit: [0.52, 0.42, 0.29] }),
    ceiling: () => {
      const m = pbr("ceiling", [0.7, 0.58, 0.42], 0.85, { lit: [0.34, 0.25, 0.14] });
      m.emissiveTexture = picture(scene, "agent-downlights", 128, 128, (g) => {
        const glow = g.createRadialGradient(64, 64, 2, 64, 64, 64);
        for (const [at, c] of [[0, "#fff6e0"], [0.1, "#ffe9c0"], [0.3, "#b98f58"], [1, "#4a3822"]] as const) glow.addColorStop(at, c);
        g.fillStyle = glow;
        g.fillRect(0, 0, 128, 128);
      });
      return m;
    },
    floor: () => pbr("floor", [0.78, 0.69, 0.55], 0.5, { lit: [0.24, 0.19, 0.125] }),
    timber: () => pbr("timber", [0.72, 0.47, 0.24], 0.7, { lit: [0.15, 0.085, 0.035] }),
    walnut: () => pbr("walnut", [0.3, 0.13, 0.06], 0.4, { lit: [0.045, 0.018, 0.008] }),
    frost: () => pbr("frost", [0.95, 0.92, 0.85], 0.5, { alpha: 0.74, lit: [0.34, 0.28, 0.2] }),
    glass: () => pbr("glass", [0.85, 0.92, 0.95], 0.08, { alpha: 0.22 }),
    acrylic: () => pbr("acrylic", [0.92, 0.95, 0.97], 0.15, { alpha: 0.42 }),
    black: () => pbr("black", [0.05, 0.05, 0.055], 0.6),
    deck: () => pbr("deck", [0.62, 0.54, 0.44], 0.85),
    stone: () => pbr("stone", [0.42, 0.4, 0.37], 0.95),
    snow: () => pbr("snow", [0.9, 0.93, 0.97], 0.85),
    led: () => {
      const m = new StandardMaterial("agent-led", scene);
      m.disableLighting = true;
      m.emissiveColor = Color3.Black(); // the picture alone
      m.emissiveTexture = picture(scene, "agent-led-picture", 1024, 640, (g) => {
        const sweep = g.createLinearGradient(0, 0, 1024, 260);
        sweep.addColorStop(0, "#0a2fd0");
        sweep.addColorStop(0.55, "#0f86dc");
        sweep.addColorStop(1, "#4fd3dc");
        g.fillStyle = sweep;
        g.fillRect(0, 0, 1024, 640);
        for (let i = 1; i <= 6; i++) {
          g.strokeStyle = `rgba(255,255,255,${0.75 - i * 0.09})`;
          g.lineWidth = 5;
          g.beginPath();
          g.arc(512, 270, i * 36, 0, Math.PI * 2);
          g.stroke();
        }
        g.fillStyle = "#ffffff";
        g.font = "700 54px Montserrat, Arial, sans-serif";
        g.textAlign = "center";
        g.fillText("THE AGENT · DAVOS 2027", 512, 572);
      });
      return m;
    },
    sign: () => {
      const m = pbr("sign", [1, 1, 1], 0.6, { night: [0.8, 0.74, 0.62] });
      m.albedoTexture = picture(scene, "agent-sign", 256, 560, (g) => {
        g.fillStyle = "#f4efe4";
        g.fillRect(0, 0, 256, 560);
        g.strokeStyle = "#12a5e8";
        g.lineWidth = 16;
        g.beginPath();
        g.arc(128, 130, 44, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = "#1d2327";
        g.textAlign = "center";
        g.font = "700 38px Montserrat, Arial, sans-serif";
        g.fillText("The AGENT", 128, 246);
        g.font = "500 22px Montserrat, Arial, sans-serif";
        g.fillText("Promenade 107", 128, 286);
      });
      m.emissiveTexture = m.albedoTexture;
      return m;
    },
  };
  const made = new Map<string, PBRMaterial | StandardMaterial>(), out: Mesh[] = [];
  for (const [key, g] of agentGeometry(ground, winter)) {
    const [mat, reach] = key.split(":") as [AgentMaterial, "near" | "far"];
    const m = new Mesh(`${id}-${mat}-${reach}`, scene), v = new VertexData();
    Object.assign(v, g);
    v.applyToMesh(m);
    m.parent = root;
    if (mat === "hull") {
      m.isVisible = false;
      m.checkCollisions = true;
    } else {
      m.material = made.get(mat) ?? made.set(mat, make[mat]()).get(mat)!;
      if (reach === "near") m.addLODLevel(45, null); // furniture behind frosted walls: only from close by
    }
    out.push(m);
  }
  return out;
}
