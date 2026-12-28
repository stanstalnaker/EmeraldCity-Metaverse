/**
 * Emerald City's glass villas, built in code four on each side of Villa Way, facing each other.
 *
 * Downstairs, behind clear glass: a living room round a stone fireplace, a dining table and a kitchen.
 * An open stair climbs the back wall to two bedrooms, a bathroom and a lounge that opens on the balcony;
 * the main bedroom has its own terrace. Outside are a pool, sun loungers, a shaded sitting place and planting.
 *
 * The door and the pool are on +z; y is up from the lawn. All villas share one model, a dozen draw calls each.
 * What you bump into is one unseen, simpler mesh.
 */
import { Color3, Mesh, PBRMaterial, StandardMaterial, TransformNode, Vector3, type Scene, type Texture } from "@babylonjs/core";
import { at, Kit, meshes, picture, round, type V3, type XZ } from "./kit";

export interface VillaLot {
  id: string;
  position: [number, number, number];
  rotationY: number;
}

export type VillaMaterial =
  | "white" | "plaster" | "stone" | "cedar" | "oak" | "tile" | "paving" | "bronze" | "pane" | "fabric" | "linen" | "rug" | "black" | "marble" | "steel"
  | "swim" | "leaf" | "hedge" | "bark" | "glow" | "fire" | "art" | "hull";

/** Main measures (m). */
export const VILLA = {
  /** Ground floor, its ceiling, the upper floor, its ceiling and the roof. */
  floor: 0.45, ceiling: 3.85, upper: 4.35, top: 7.45, roof: 7.9,
  ground: { x0: -17, x1: 17, z0: -7.5, z1: 7.5 },
  above: { x0: -13, x1: 21, z0: -7.5, z1: 5.5 },
  /** The edge of the slab between the floors: balcony in front, terrace on the left. */
  slab: { x0: -17.6, x1: 21.6, z0: -7.9, z1: 8.2 },
  door: 1.3,
  stair: { x0: -3, tread: 0.3, count: 24, z0: -7.3, z1: -5.9 },
  pool: { x0: -10, x1: 2, z0: 11.5, z1: 15.9 },
} as const;

/** Where visitors arrive: on the terrace beside the pool, facing the door. */
export function villaFront(lot: VillaLot): { position: Vector3; yaw: number } {
  const x = 6, z = 15.5, c = Math.cos(lot.rotationY), s = Math.sin(lot.rotationY);
  return {
    position: new Vector3(lot.position[0] + x * c + z * s, lot.position[1] + 0.3, lot.position[2] - x * s + z * c),
    yaw: lot.rotationY + Math.atan2(-3 - x, 4 - z),
  };
}

export function villaGeometry() {
  const kit = new Kit<VillaMaterial>(), { parts, face, flat, side, prism, box, ball } = kit;
  const V = VILLA, F = V.floor, C = V.ceiling, U = V.upper, T = V.top, G = V.ground, A = V.above, B = V.slab, S = V.stair;
  /** A block between two corners; `solid` blocks also stop visitors. */
  const block = (mat: VillaMaterial, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, solid = false) => {
    box(mat, (x0 + x1) / 2, (z0 + z1) / 2, y0, y1, x1 - x0, z1 - z0, 0, { bottom: y0 > 0.5 });
    if (solid) hull(x0, x1, y0, y1, z0, z1);
  };
  const hull = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) => box("hull", (x0 + x1) / 2, (z0 + z1) / 2, y0, y1, x1 - x0, z1 - z0, 0, { bottom: y0 > 1 });
  /** A glass wall along x or z, in dark bronze frames about 2.4 m apart. */
  const glazing = (a: XZ, b: XZ, y0: number, y1: number) => {
    const alongX = a[1] === b[1], l = Math.abs(alongX ? b[0] - a[0] : b[1] - a[1]), n = Math.max(1, Math.round(l / 2.4));
    side("pane", a, b, y0, y1, null);
    for (let i = 0; i <= n; i++) {
      const x = a[0] + ((b[0] - a[0]) * i) / n, z = a[1] + ((b[1] - a[1]) * i) / n;
      box("bronze", x, z, y0, y1, alongX ? 0.06 : 0.12, alongX ? 0.12 : 0.06, 0, { top: false });
    }
    const m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    for (const [p, q] of [[y0, y0 + 0.07], [y1 - 0.07, y1]] as const) box("bronze", ...m, p, q, alongX ? l : 0.12, alongX ? 0.12 : l, 0, { bottom: true });
    box("hull", ...m, y0, y1, alongX ? l : 0.12, alongX ? 0.12 : l);
  };
  /** A glass balustrade with a slim rail. */
  const railing = (a: XZ, b: XZ, y: number) => {
    const alongX = a[1] === b[1], l = Math.abs(alongX ? b[0] - a[0] : b[1] - a[1]), m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    side("pane", a, b, y, y + 1.02, null);
    box("bronze", ...m, y + 1.02, y + 1.07, alongX ? l : 0.05, alongX ? 0.05 : l, 0, { bottom: true });
    box("hull", ...m, y, y + 1.1, alongX ? l : 0.08, alongX ? 0.08 : l);
  };
  const rect = (x0: number, x1: number, z0: number, z1: number): XZ[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

  // ---- Ground floor: tiled, under a cedar ceiling, with solid walls only behind the fire, the stair and the kitchen.
  block("paving", G.x0 - 1, G.x1 + 5.2, -0.3, F - 0.04, G.z0 - 1, G.z1 + 1, true);
  flat("tile", rect(G.x0, G.x1, G.z0, G.z1), F, true);
  hull(G.x0, G.x1, 0, F, G.z0, G.z1);
  glazing([G.x0, G.z1], [-V.door, G.z1], F, C);
  glazing([V.door, G.z1], [G.x1, G.z1], F, C);
  for (const s of [-1, 1]) side("pane", [s * V.door, G.z1 - 0.09], [s * (V.door + 1.2), G.z1 - 0.09], F + 0.04, C - 0.05, null); // the doors, slid open
  glazing([G.x0, G.z0], [-4, G.z0], F, C);
  glazing([5.4, G.z0], [10.6, G.z0], F, C);
  glazing([G.x0, 3.2], [G.x0, G.z1], F, C);
  glazing([G.x1, 0.5], [G.x1, G.z1], F, C);
  block("stone", G.x0 - 0.35, G.x0 + 0.35, F, C, -3.2, 3.2, true);
  glazing([G.x0, G.z0], [G.x0, -3.2], F, C);
  block("stone", -4, 5.4, F, C, G.z0 - 0.15, G.z0 + 0.1, true);
  block("cedar", 10.6, G.x1, F, C, G.z0 - 0.15, G.z0 + 0.1, true);
  block("cedar", G.x1 - 0.1, G.x1 + 0.15, F, C, G.z0, 0.5, true);

  // ---- The slab between the floors, open over the stair.
  const well = { x0: S.x0 + 0.2, x1: S.x0 + S.count * S.tread, z0: G.z0 + 0.1, z1: S.z1 + 0.08 }, hole = rect(well.x0, well.x1, well.z0, well.z1);
  const plate = rect(B.x0, B.x1, B.z0, B.z1);
  flat("cedar", plate, C, false, [hole]);
  flat("paving", rect(B.x0, A.x0, B.z0, B.z1), U - 0.02, true);
  flat("paving", rect(A.x0, B.x1, A.z1, B.z1), U - 0.02, true);
  flat("oak", rect(A.x0, A.x1, A.z0, A.z1), U, true, [hole]);
  plate.forEach((p, i) => side("white", p, plate[(i + 1) % 4]!, C, U - 0.02, null));
  hole.forEach((p, i) => side("white", p, hole[(i + 1) % 4]!, C, U, [(well.x0 + well.x1) / 2, (well.z0 + well.z1) / 2]));
  for (const [y, up] of [[U, true], [C, false]] as const) flat("hull", plate, y, up, [hole]);
  hole.forEach((p, i) => side("hull", p, hole[(i + 1) % 4]!, C, U, [(well.x0 + well.x1) / 2, (well.z0 + well.z1) / 2]));
  plate.forEach((p, i) => side("hull", p, plate[(i + 1) % 4]!, C, U, null));
  // A line of light under the slab's front edge, and columns under the end that hangs over the garden.
  block("glow", B.x0 + 0.3, B.x1 - 0.3, C - 0.03, C, B.z1 - 0.35, B.z1 - 0.29);
  for (const z of [G.z0 + 0.5, G.z1 - 0.4]) block("bronze", 20.4, 20.62, F - 0.05, C, z - 0.11, z + 0.11, true);

  // ---- The stair: thick oak treads out of the stone wall, with a glass side.
  const rise = (U - F) / (S.count + 1);
  for (let k = 0; k < S.count; k++) {
    const x = S.x0 + k * S.tread, y = F + rise * (k + 1);
    block("oak", x, x + S.tread + 0.02, y - 0.07, y, S.z0 - 0.1, S.z1);
    hull(x, x + S.tread + 0.01, y - rise - 0.1, y, S.z0 - 0.1, S.z1);
    face("pane", [[x, y - 0.1, S.z1], [x + S.tread, y - 0.1 + rise, S.z1], [x + S.tread, y + 0.95 + rise, S.z1], [x, y + 0.95, S.z1]], [0, 0, 1]);
    face("bronze", [[x, y + 0.95, S.z1 - 0.03], [x + S.tread, y + 0.95 + rise, S.z1 - 0.03], [x + S.tread, y + 0.95 + rise, S.z1 + 0.03], [x, y + 0.95, S.z1 + 0.03]], [0, 1, 0]);
    hull(x, x + S.tread, y - rise, y + 1.1, S.z1, S.z1 + 0.06);
  }
  railing([well.x0, well.z1 + 0.06], [well.x1, well.z1 + 0.06], U);
  railing([well.x0 - 0.05, G.z0 + 0.1], [well.x0 - 0.05, well.z1 + 0.06], U);

  // ---- Upstairs: glass along the front, white and cedar walls behind, under a broad roof.
  const hall = -4.3;
  glazing([A.x0, A.z1], [1.8, A.z1], U, T);
  glazing([4.4, A.z1], [A.x1, A.z1], U, T);
  glazing([A.x0, 1.9], [A.x0, A.z1], U, T);
  block("cedar", A.x0 - 0.12, A.x0 + 0.1, U, T, A.z0, 0.4, true);
  block("cedar", A.x0 - 0.12, A.x0 + 0.1, U + 2.4, T, 0.4, 1.9, true);
  block("cedar", A.x1 - 0.1, A.x1 + 0.12, U, T, A.z0, -1, true);
  glazing([A.x1, -1], [A.x1, A.z1], U, T);
  block("plaster", A.x0, 5.2, U, T, A.z0 - 0.12, A.z0 + 0.1, true);
  glazing([5.2, A.z0], [9.4, A.z0], U, T);
  block("plaster", 9.4, A.x1, U, T, A.z0 - 0.12, A.z0 + 0.1, true);
  /** An inside wall with one doorway. */
  const partition = (alongX: boolean, c: number, a: number, b: number, d0: number, d1: number) => {
    for (const [p, q, y] of [[a, d0, U], [d1, b, U], [d0, d1, U + 2.3]] as const) if (q - p > 0.01) {
      if (alongX) block("plaster", p, q, y, T, c - 0.07, c + 0.07, true);
      else block("plaster", c - 0.07, c + 0.07, y, T, p, q, true);
    }
  };
  partition(true, hall, A.x0, -2, -4.2, -2.9);
  partition(true, hall, 8, A.x1, 8.4, 9.7);
  partition(false, -2, hall, A.z1, hall, hall);
  partition(false, 8, hall, A.z1, hall, hall);
  partition(false, 10.6, A.z0, hall, -6.1, -4.8);
  flat("plaster", rect(A.x0, A.x1, A.z0, A.z1), T, false);
  const eaves = rect(A.x0 - 0.9, A.x1 + 0.9, A.z0 - 0.5, B.z1 - 0.5);
  flat("cedar", eaves, T + 0.01, false, [rect(A.x0, A.x1, A.z0, A.z1)]);
  eaves.forEach((p, i) => side("white", p, eaves[(i + 1) % 4]!, T + 0.01, V.roof, null));
  flat("paving", eaves, V.roof, true);
  prism("hull", eaves, T, V.roof, { bottom: true });
  block("glow", A.x0 - 0.6, A.x1 + 0.6, T - 0.02, T + 0.01, B.z1 - 0.85, B.z1 - 0.79);
  // Balcony and terrace.
  railing([B.x0 + 0.1, B.z1 - 0.1], [B.x1 - 0.1, B.z1 - 0.1], U);
  railing([B.x1 - 0.1, A.z1], [B.x1 - 0.1, B.z1 - 0.1], U);
  railing([B.x0 + 0.1, B.z0 + 0.1], [B.x0 + 0.1, B.z1 - 0.1], U);
  railing([B.x0 + 0.1, B.z0 + 0.1], [A.x0, B.z0 + 0.1], U);

  // ---- The garden: paving round the pool, planters and lamps.
  prism("paving", rect(4.5, 7.5, 18, 28), -0.3, 0.12); // the path from the street
  const P = V.pool, yard = rect(-15, 13, G.z1 + 0.9, 18);
  prism("paving", yard, -0.3, 0.25);
  prism("hull", yard, -0.3, 0.25);
  block("stone", P.x0 - 0.35, P.x1 + 0.35, 0, 0.33, P.z0 - 0.35, P.z0);
  block("stone", P.x0 - 0.35, P.x1 + 0.35, 0, 0.33, P.z1, P.z1 + 0.35);
  block("stone", P.x0 - 0.35, P.x0, 0, 0.33, P.z0, P.z1);
  block("stone", P.x1, P.x1 + 0.35, 0, 0.33, P.z0, P.z1);
  flat("swim", rect(P.x0, P.x1, P.z0, P.z1), 0.29, true);
  for (const [x0, x1, z0, z1] of [[-14.8, -14, 9, 17.6], [12, 12.8, 9, 13.6], [-16.6, -4, -9.5, -8.8], [5.4, 16, -9.5, -8.8]] as const) {
    block("white", x0, x1, 0, 0.6, z0, z1, true);
    block("hedge", x0 + 0.08, x1 - 0.08, 0.6, 1.15, z0 + 0.08, z1 - 0.08);
  }
  for (const [x, z] of [[-13.2, 8.9], [-13.2, 17.2], [2.9, 17.2], [11.4, 17.2], [2, 9.2], [-2, 9.2]] as XZ[]) {
    box("bronze", x, z, 0.25, 0.85, 0.09, 0.09, 0, { top: false });
    box("glow", x, z, 0.85, 1.02, 0.11, 0.11);
  }
  // Olive trees in round beds.
  for (const [x, z, h] of [[10.6, 15.6, 3.6], [-15.9, 11.5, 3.9], [18.6, 11, 4.2]] as const) {
    prism("stone", round(x, z, 0.75, 16), 0, 0.62);
    prism("hull", round(x, z, 0.75, 8), 0, 2.4);
    for (const [dx, dz] of [[0.35, 0.1], [-0.3, 0.25], [0, -0.35]] as const) {
      const y = h * 0.62;
      for (let k = 0; k < 3; k++) box("bark", x + (dx * k) / 2, z + (dz * k) / 2, 0.5 + ((y - 0.5) * k) / 3, 0.52 + ((y - 0.5) * (k + 1)) / 3, 0.15 - k * 0.03, 0.15 - k * 0.03, k * 25);
    }
    for (let i = 0; i < 9; i++) {
      const [dx, dz] = at(i ? 0.75 + (i % 3) * 0.18 : 0, i * 137);
      ball("leaf", x + dx, h - 0.35 + (i ? ((i * 5) % 7) * 0.13 - 0.4 : 0.35), z + dz, 0.62 + (i % 3) * 0.1, 0.5, 8);
    }
  }

  // ---- Furniture.
  kit.near = true;
  /** Cushioned seating facing `deg` (0 = +x, 90 = +z), `w` wide. */
  const sofa = (x: number, z: number, y: number, w: number, deg: number, mat: VillaMaterial = "fabric") => {
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux], put = (f: number, s: number, y0: number, y1: number, d: number, l: number) => box(mat, x + ux * f + vx * s, z + uz * f + vz * s, y + y0, y + y1, d, l, deg, { bottom: true });
    put(0, 0, 0.1, 0.28, 0.95, w);
    const n = Math.max(1, Math.round(w / 0.85)), inner = w - 0.36;
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5) * (inner / n) - inner / 2;
      put(0.08, s, 0.29, 0.45, 0.78, inner / n - 0.03);
      put(-0.27, s, 0.46, 0.82, 0.2, inner / n - 0.05);
    }
    put(-0.41, 0, 0.28, 0.72, 0.13, w);
    for (const s of [-1, 1]) put(0.05, s * (w / 2 - 0.08), 0.28, 0.6, 0.86, 0.16);
    box("hull", x, z, y, y + 0.7, 0.95, w, deg);
  };
  const chair = (x: number, z: number, y: number, deg: number, high = 0.46, mat: VillaMaterial = "linen") => {
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux];
    box(mat, x, z, y + high - 0.06, y + high, 0.46, 0.46, deg, { bottom: true });
    box(mat, x - ux * 0.21, z - uz * 0.21, y + high, y + high + 0.4, 0.06, 0.46, deg);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) box("black", x + (ux * u + vx * v) * 0.19, z + (uz * u + vz * v) * 0.19, y, y + high - 0.06, 0.03, 0.03, deg, { top: false });
  };
  const plant = (x: number, z: number, y: number, h: number) => {
    prism("stone", round(x, z, 0.26, 12), y, y + 0.5);
    for (let i = 0; i < 26; i++) {
      const deg = i * 137.5, k = i / 25, [ux, uz] = at(1, deg), r = 0.35 + 0.42 * (1 - Math.abs(k - 0.4)), p = (o: number, v: number, e: number): V3 => [x + ux * o - uz * v, y + 0.55 + (h - 0.9) * k + e, z + uz * o + ux * v];
      face("leaf", [p(0.02, 0, 0), p(r * 0.55, 0.11, 0.3), p(r, 0, 0.26), p(r * 0.55, -0.11, 0.3)], [-ux * 0.45, 0.85, -uz * 0.45]);
    }
    prism("hull", round(x, z, 0.28, 8), y, y + 1.2);
  };
  const picture2 = (x: number, y: number, z: number, w: number, h: number, n: XZ) => {
    const t: XZ = [-n[1], n[0]], p = (u: number, v: number): V3 => [x + (t[0] * u * w) / 2 + n[0] * 0.03, y + (v * h) / 2, z + (t[1] * u * w) / 2 + n[1] * 0.03];
    face("art", [p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], [n[0], 0, n[1]], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    box("black", x, z, y - h / 2 - 0.03, y + h / 2 + 0.03, Math.abs(t[0]) * (w + 0.06) + 0.04, Math.abs(t[1]) * (w + 0.06) + 0.04, 0, { bottom: true });
  };
  const pendant = (x: number, z: number, y0: number, y1: number, r = 0.16) => {
    box("black", x, z, y0, y1, 0.015, 0.015, 0, { top: false });
    ball("glow", x, y0 - r * 0.8, z, r, r * 0.8, 10);
  };

  // Living room: sofas round a low table before the fire.
  block("black", -16.66, -16.62, F + 0.35, F + 1.05, -1.3, 1.3);
  block("fire", -16.62, -16.6, F + 0.42, F + 0.72, -1.15, 1.15);
  block("stone", -16.65, -16.2, F, F + 0.3, -2.4, 2.4, true);
  picture2(-16.62, F + 2.25, 0, 2.4, 1.2, [1, 0]);
  block("rug", -14.6, -7.4, F, F + 0.02, -2.9, 2.9);
  sofa(-8.2, 0, F, 3.6, 180);
  sofa(-11.4, -2.5, F, 2.8, 90);
  sofa(-12.6, 2.5, F, 1, 270, "linen");
  sofa(-10.6, 2.5, F, 1, 270, "linen");
  block("marble", -12.4, -10.4, F + 0.3, F + 0.38, -0.65, 0.65);
  block("black", -12.1, -10.7, F, F + 0.3, -0.35, 0.35);
  hull(-12.4, -10.4, F, F + 0.5, -0.65, 0.65);
  for (const [x, z] of [[-11.9, 0.2], [-11.7, -0.15]] as const) prism("linen", round(x, z, 0.1, 10), F + 0.38, F + 0.5);
  block("oak", -7.55, -7.05, F, F + 0.75, -1.8, 1.8, true); // a console behind the sofa, with lamps
  for (const z of [-1.4, 1.4]) {
    prism("black", round(-7.3, z, 0.07, 10), F + 0.75, F + 1.05);
    prism("glow", round(-7.3, z, 0.17, 12), F + 1.05, F + 1.35, { bottom: true });
  }
  plant(-15.9, 6.2, F, 2.3);
  plant(-15.9, -6.4, F, 2.5);
  plant(-4.9, -6.6, F, 2.1);
  // Dining: a table for eight under three lamps.
  block("oak", 5, 8.6, F + 0.71, F + 0.77, 1.6, 2.8);
  for (const x of [5.5, 8.1]) block("black", x - 0.05, x + 0.05, F, F + 0.71, 1.8, 2.6);
  hull(4.9, 8.7, F, F + 0.9, 1.2, 3.2);
  for (const x of [5.45, 6.35, 7.25, 8.15]) for (const s of [-1, 1]) chair(x, 2.2 + s * 0.95, F, s * -90);
  for (const x of [5.8, 6.8, 7.8]) pendant(x, 2.2, F + 1.75, C, 0.17);
  for (const x of [6.3, 7.3]) prism("linen", round(x, 2.2, 0.13, 12), F + 0.77, F + 0.86);
  // Kitchen: tall cedar units, a marble worktop along the back and an island with stools.
  block("white", 11, 16.1, F, F + 0.88, -7.3, -6.7);
  block("marble", 10.95, 16.1, F + 0.88, F + 0.93, -7.35, -6.66);
  block("marble", 11, 16.1, F + 0.93, F + 1.5, -7.4, -7.34);
  block("oak", 11, 16.1, F + 1.55, F + 1.6, -7.4, -7.1);
  for (let i = 0; i < 9; i++) prism(i % 3 ? "linen" : "stone", round(11.4 + i * 0.55, -7.24, 0.07, 8), F + 1.6, F + 1.75 + (i % 3) * 0.05);
  block("steel", 13, 13.9, F + 0.931, F + 0.945, -7.2, -6.8);
  hull(10.95, 16.9, F, F + 1, -7.4, -6.66);
  block("oak", 16.2, 16.88, F, F + 2.5, -7.3, -2.4, true);
  for (let z = -7.3; z < -2.5; z += 0.7) block("black", 16.19, 16.2, F, F + 2.5, z - 0.005, z + 0.005);
  block("black", 16.17, 16.2, F + 1, F + 1.6, -5.1, -4.6);
  block("white", 11.6, 15, F, F + 0.88, -4.5, -3.5);
  block("marble", 11.5, 15.1, F + 0.88, F + 0.94, -4.55, -3.1);
  hull(11.5, 15.1, F, F + 1, -4.55, -3.1);
  for (const x of [12.1, 13.3, 14.5]) (chair(x, -2.85, F, -90, 0.68), pendant(x, -3.85, F + 1.8, C, 0.13));
  // Shade under the overhang: two outdoor sofas and a table.
  sofa(19.2, -3.4, F - 0.04, 2.4, 90, "linen");
  sofa(19.2, 0.4, F - 0.04, 2.4, 270, "linen");
  block("stone", 18.7, 19.7, F - 0.04, F + 0.3, -2, -1, true);
  // Beside the pool: loungers under parasols.
  for (const [i, x] of [-8.6, -6.4, -2.2, 0].entries()) {
    const z = 17;
    block("oak", x - 0.35, x + 0.35, 0.45, 0.52, z - 0.75, z + 0.75);
    block("linen", x - 0.33, x + 0.33, 0.52, 0.6, z - 0.73, z + 0.4);
    face("linen", [[x - 0.33, 0.56, z + 0.38], [x + 0.33, 0.56, z + 0.38], [x + 0.33, 0.95, z + 0.85], [x - 0.33, 0.95, z + 0.85]], [0, 0.77, -0.64]);
    face("linen", [[x - 0.33, 0.55, z + 0.4], [x + 0.33, 0.55, z + 0.4], [x + 0.33, 0.94, z + 0.87], [x - 0.33, 0.94, z + 0.87]], [0, -0.77, 0.64]);
    for (const [u, v] of [[-0.3, -0.65], [0.3, -0.65], [0.3, 0.65], [-0.3, 0.65]] as const) box("oak", x + u, z + v, 0.25, 0.45, 0.05, 0.05, 0, { top: false });
    hull(x - 0.35, x + 0.35, 0.25, 0.7, z - 0.75, z + 0.8);
    if (i % 2) continue;
    const px = x + 1.1;
    box("bronze", px, z, 0.25, 2.65, 0.05, 0.05, 0, { top: false });
    for (let k = 0; k < 8; k++) {
      const [a, b] = [at(1.45, k * 45), at(1.45, k * 45 + 45)], [nx, nz] = at(0.3, k * 45 + 22.5);
      for (const s of [1, -1]) face("linen", [[px, 2.7, z], [px + a[0], 2.32, z + a[1]], [px + b[0], 2.32, z + b[1]]], [nx * s, 0.95 * s, nz * s]);
    }
  }

  // Main bedroom, with its own terrace.
  const bed = (x: number, z: number, deg: number) => {
    const [ux, uz] = at(1, deg), [vx, vz] = [-uz, ux], put = (mat: VillaMaterial, f: number, s: number, y0: number, y1: number, d: number, l: number) => box(mat, x + ux * f + vx * s, z + uz * f + vz * s, U + y0, U + y1, d, l, deg, { bottom: true });
    put("oak", 0, 0, 0.12, 0.3, 2.15, 1.95);
    put("linen", 0, 0, 0.3, 0.52, 2.05, 1.85);
    put("fabric", 0.35, 0, 0.5, 0.56, 1.36, 1.92);
    for (const s of [-0.46, 0.46]) put("linen", -0.72, s, 0.52, 0.68, 0.42, 0.72);
    put("cedar", -1.12, 0, 0, 1.25, 0.1, 3.6);
    for (const s of [-1.35, 1.35]) {
      put("oak", -0.85, s, 0.1, 0.48, 0.42, 0.48);
      put("glow", -0.85, s, 0.62, 0.86, 0.2, 0.2);
      put("black", -0.85, s, 0.48, 0.62, 0.05, 0.05);
    }
    box("hull", x, z, U, U + 0.7, 2.3, 2, deg);
  };
  block("rug", -9.4, -5.2, U, U + 0.02, -3, 2.4);
  bed(-7.3, -2.95, 90);
  sofa(-4, 3.6, U, 1, 210, "linen");
  block("oak", -2.65, -2.1, U, U + 2.5, -3.2, 1.6, true);
  picture2(-10.9, U + 1.6, hall + 0.1, 1.5, 1, [0, 1]);
  for (const z of [3, 5.4]) sofa(-15.4, z, U - 0.02, 1.9, 0, "linen");
  block("stone", -14.3, -13.6, U - 0.02, U + 0.32, 3.8, 4.6, true);
  plant(-16.7, -6.6, U, 1.9);
  // The lounge at the top of the stair, open to the balcony.
  sofa(0, 0.4, U, 2.6, 0);
  block("marble", 1.3, 2.3, U + 0.32, U + 0.38, -0.2, 1);
  block("black", 1.55, 2.05, U, U + 0.32, 0.1, 0.7);
  hull(1.3, 2.3, U, U + 0.5, -0.2, 1);
  block("rug", -0.6, 4, U, U + 0.02, -1.6, 2.4);
  block("oak", 7.5, 7.93, U, U + 2.3, -3.4, 1.4, true);
  for (let i = 0; i < 40; i++) {
    const shelf = i % 4, z = -3.2 + Math.floor(i / 4) * 0.44;
    block((["linen", "fabric", "bronze", "stone"] as const)[(i * 7) % 4]!, 7.44, 7.5, U + 0.3 + shelf * 0.5, U + 0.55 + shelf * 0.5 + (i % 3) * 0.04, z, z + 0.3);
  }
  plant(7.2, 4.6, U, 2.2);
  plant(-12.2, -6, U, 2);
  // Second bedroom and the bathroom behind it.
  block("rug", 13, 17.4, U, U + 0.02, -3, 2.4);
  bed(15.2, -2.95, 90);
  sofa(18.6, 3.6, U, 1, 250, "linen");
  block("oak", 20.2, 20.85, U, U + 2.4, -3.9, -1.2, true);
  picture2(11, U + 1.6, hall + 0.1, 1.4, 1, [0, 1]);
  prism("white", round(17, -5.9, 0.95, 20).map(([x, z]): XZ => [x, -5.9 + (z + 5.9) * 0.5]), U, U + 0.58);
  prism("swim", round(17, -5.9, 0.82, 20).map(([x, z]): XZ => [x, -5.9 + (z + 5.9) * 0.45]), U + 0.5, U + 0.585);
  hull(16.05, 17.95, U, U + 0.6, -6.4, -5.4);
  block("oak", 12, 14.4, U + 0.35, U + 0.8, -7.4, -6.9);
  block("marble", 11.95, 14.45, U + 0.8, U + 0.85, -7.4, -6.85);
  block("steel", 12.1, 14.3, U + 1.15, U + 2.05, -7.4, -7.36);
  hull(11.95, 14.45, U, U + 0.9, -7.4, -6.85);
  for (const [x, z] of [[-7.3, 1.5], [3, -1.5], [15.2, 1.5], [6, -5.9], [13.4, -5.8]] as const) block("glow", x - 0.09, x + 0.09, T - 0.02, T, z - 0.09, z + 0.09);
  for (const x of [-14, -10, -6, -2, 2, 14.5]) for (const z of [-4.6, 4.8]) block("glow", x - 0.07, x + 0.07, C - 0.02, C, z - 0.07, z + 0.07);
  kit.near = false;
  return parts;
}

export function buildVillas(scene: Scene, lots: VillaLot[]): Mesh[] {
  const pbr = (name: string, c: V3, roughness: number, o: { metallic?: number; alpha?: number; lit?: V3; night?: V3; map?: Texture; twoSided?: boolean } = {}) => {
    const m = new PBRMaterial(`villa-${name}`, scene);
    m.albedoColor = new Color3(...c);
    m.roughness = roughness;
    m.metallic = o.metallic ?? 0;
    if (o.map) m.albedoTexture = o.map;
    if (o.lit) m.emissiveColor = new Color3(...o.lit); // indoor surfaces, lit by the house's own lamps
    if (o.night) m.metadata = { nightGlow: o.night };
    if (o.alpha !== undefined) {
      m.alpha = o.alpha;
      m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
    }
    if (o.twoSided || o.alpha !== undefined) m.backFaceCulling = false;
    return m;
  };
  const glow = (name: string, c: V3) => {
    const m = new StandardMaterial(`villa-${name}`, scene);
    m.disableLighting = true;
    m.emissiveColor = new Color3(...c);
    return m;
  };
  /** Boards or slabs: `rows` by `cols` to a 2 m repeat, each a slightly different shade. */
  const tiles = (name: string, cols: number, rows: number, joint: string, vary: number, stagger = 0, grain = 0) => picture(scene, `villa-${name}-map`, 512, 512, (g) => {
    const w = 512 / cols, h = 512 / rows;
    for (let r = 0; r < rows; r++) for (let c = -1; c <= cols; c++) {
      const v = 255 * (1 - vary * (((r * 37 + (c + cols) % cols * 61) % 17) / 17)), x = c * w + (r % 2 ? stagger * w : 0);
      g.fillStyle = `rgb(${v | 0},${v | 0},${v | 0})`;
      g.fillRect(x, r * h, w, h);
      for (let k = 0; k < grain; k++) {
        g.fillStyle = `rgba(60,40,20,${0.03 + ((k * 7) % 5) * 0.012})`;
        if (w > h) g.fillRect(x, r * h + ((k * 29 + c * 11) % h), w, 1 + (k % 2));
        else g.fillRect(x + ((k * 29 + r * 11) % w), r * h, 1 + (k % 2), h);
      }
      g.fillStyle = joint;
      g.fillRect(x, r * h, w, 2);
      g.fillRect(x, r * h, 2, h);
    }
  });
  const make: Record<Exclude<VillaMaterial, "hull">, () => PBRMaterial | StandardMaterial> = {
    white: () => pbr("white", [0.86, 0.85, 0.82], 0.75, { lit: [0.06, 0.055, 0.045] }),
    plaster: () => pbr("plaster", [0.84, 0.8, 0.73], 0.85, { lit: [0.3, 0.235, 0.15] }),
    stone: () => pbr("stone", [0.6, 0.55, 0.48], 0.85, { map: tiles("stone", 2, 7, "rgba(50,42,32,0.6)", 0.28, 0.5, 5), lit: [0.13, 0.095, 0.055] }),
    cedar: () => pbr("cedar", [0.56, 0.34, 0.19], 0.65, { map: tiles("cedar", 14, 1, "rgba(30,16,8,0.75)", 0.25, 0, 5), lit: [0.17, 0.095, 0.042] }),
    oak: () => pbr("oak", [0.62, 0.45, 0.29], 0.55, { map: tiles("oak", 2, 10, "rgba(50,30,15,0.5)", 0.18, 0.5, 6), lit: [0.17, 0.11, 0.055] }),
    tile: () => pbr("tile", [0.72, 0.69, 0.64], 0.32, { map: tiles("tile", 2, 2, "rgba(90,84,76,0.6)", 0.06), lit: [0.22, 0.175, 0.115] }),
    paving: () => pbr("paving", [0.62, 0.6, 0.56], 0.8, { map: tiles("paving", 2, 3, "rgba(70,66,60,0.6)", 0.1, 0.5) }),
    bronze: () => pbr("bronze", [0.09, 0.08, 0.07], 0.45, { metallic: 0.4 }),
    pane: () => pbr("pane", [0.8, 0.9, 0.92], 0.06, { alpha: 0.13 }),
    fabric: () => pbr("fabric", [0.33, 0.36, 0.38], 0.95, { lit: [0.075, 0.068, 0.058] }),
    linen: () => pbr("linen", [0.8, 0.76, 0.69], 0.95, { lit: [0.21, 0.168, 0.11] }),
    rug: () => pbr("rug", [0.62, 0.57, 0.5], 1, { map: tiles("rug", 32, 32, "rgba(120,105,85,0.3)", 0.12), lit: [0.16, 0.125, 0.08] }),
    black: () => pbr("black", [0.03, 0.03, 0.032], 0.5),
    marble: () => pbr("marble", [0.85, 0.84, 0.82], 0.15, { lit: [0.2, 0.17, 0.125] }),
    steel: () => pbr("steel", [0.66, 0.68, 0.7], 0.2, { metallic: 0.7, lit: [0.08, 0.085, 0.09] }),
    swim: () => pbr("swim", [0.05, 0.42, 0.5], 0.05, { night: [0.02, 0.34, 0.4] }),
    leaf: () => pbr("leaf", [0.12, 0.2, 0.08], 0.8, { lit: [0.008, 0.014, 0.006], twoSided: true }),
    hedge: () => pbr("hedge", [0.09, 0.19, 0.06], 0.95, { map: tiles("hedge", 24, 24, "rgba(10,25,5,0.5)", 0.55, 0.5) }),
    bark: () => pbr("bark", [0.27, 0.22, 0.17], 0.95),
    glow: () => glow("glow", [1, 0.86, 0.62]),
    fire: () => glow("fire", [1, 0.45, 0.1]),
    art: () => {
      const m = pbr("art", [1, 1, 1], 0.8, { lit: [0.3, 0.3, 0.3] });
      m.albedoTexture = m.emissiveTexture = picture(scene, "villa-art-map", 512, 320, (g) => {
        g.fillStyle = "#e9e2d2";
        g.fillRect(0, 0, 512, 320);
        for (const [x, y, r, c] of [[150, 170, 118, "#0f6b57"], [300, 130, 86, "#d8a441"], [370, 215, 70, "#1c3b57"], [225, 235, 44, "#c4553b"]] as const) {
          g.fillStyle = c;
          g.globalAlpha = 0.88;
          g.beginPath();
          g.arc(x, y, r, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = 1;
      });
      return m;
    },
  };
  const made = new Map<string, PBRMaterial | StandardMaterial>(), out: Mesh[] = [], REACH = 90;
  let first: Mesh[] | undefined;
  for (const lot of lots) {
    const root = new TransformNode(lot.id, scene);
    root.position = new Vector3(...lot.position);
    root.rotation.y = lot.rotationY;
    if (!first) out.push(...(first = meshes(scene, lot.id, root, villaGeometry(), (mat) => made.get(mat) ?? made.set(mat, make[mat as Exclude<VillaMaterial, "hull">]()).get(mat)!, REACH)));
    else for (const m of first) {
      // The other villas share the first one's geometry.
      const twin = new Mesh(m.name.replace(lots[0]!.id, lot.id), scene, root);
      m.geometry!.applyToMesh(twin);
      twin.material = m.material;
      twin.isVisible = m.isVisible;
      twin.checkCollisions = m.checkCollisions;
      if (m.name.endsWith("-near")) twin.addLODLevel(REACH, null);
      out.push(twin);
    }
  }
  return out;
}
