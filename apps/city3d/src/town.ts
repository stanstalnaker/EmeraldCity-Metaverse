/**
 * A real town from OpenStreetMap (Davos), built to look like Davos: each footprint becomes one of the
 * town's building types, read from its size, height, roof and neighbourhood:
 *
 *   chalet      small pitched houses: a stone base under dark larch boarding, deep eaves
 *   apartment   pitched plaster houses with wooden shutters and balconies
 *   modern      the flat-roofed "Davoser Flachdach" houses: ribbon windows and glass balconies
 *   hotel       big sanatoria and hotels: rows of deep wooden balconies
 *   commercial  dense streets (the Promenade): shopfronts on the ground floor
 *   shed        large low halls: ribbed metal cladding
 *   church      arched windows and a tower with a spire
 *
 * Facades come from one painted atlas (a row per facade style, two window bays per row), drawn a
 * storey at a time so the texture only repeats sideways; a matching roughness map makes the glass
 * glossy, and an emissive map lights some windows at night (realism.ts: metadata.nightGlow).
 * Geometry is merged per 250 m chunk (walls, roofs, ways and water separately; lamps are thin
 * instances), so the town stays at a few dozen draw calls and collisions only test nearby chunks.
 * Map data © OpenStreetMap contributors, ODbL (credited in the world's attribution).
 */
import { Color3, DynamicTexture, Matrix, Mesh, MeshBuilder, PBRMaterial, Quaternion, Texture, Vector3, VertexData, type Scene } from "@babylonjs/core";
import earcut from "earcut";
import type { OsmBuilding, OsmTown } from "@emerald-city/world";
import { makeConifer } from "./landscape";

type Ground = (x: number, z: number) => number;
type RGB = [number, number, number];
type P3 = [number, number, number];

const CHUNK = 250;
const ROOF_PITCH = Math.tan((22 * Math.PI) / 180); // Davos roofs are low: snow stays on as insulation
const STOREY = 3.0;
const BAY = 3.2; // one window bay along a facade (m)

/** Facade atlas: ROWS styles stacked vertically, each two bays wide (u: one bay = 0.5). */
const ROWS = 16;
const ROW_PX = 128;
const ATLAS_W = 512;
const R = {
  PLAIN: 0, WIN_GREEN: 1, WIN_BROWN: 2, WIN_MODERN: 3, RIBBON: 4, TIMBER: 5, STONE_BASE: 6, GROUND_RES: 7,
  SHOP: 8, HOTEL: 9, METAL: 10, CHURCH: 11, RAIL_WOOD: 12, RAIL_GLASS: 13, TIMBER_PLAIN: 14, SHOP_AWNING: 15,
} as const;
/** v range of an atlas row, inset a couple of pixels so neighbouring rows don't bleed in. */
const rowV = (r: number): [number, number] => [1 - (r + 1) / ROWS + 2 / (ROWS * ROW_PX), 1 - r / ROWS - 2 / (ROWS * ROW_PX)];

/** Roof atlas rows: standing-seam metal (grey, oxide red), slate courses, flat-roof gravel. */
const ROOF_ROWS = 4;
const RR = { SEAM_GREY: 0, SEAM_RED: 1, SLATE: 2, GRAVEL: 3 } as const;
const roofV = (r: number): [number, number] => [1 - (r + 1) / ROOF_ROWS + 0.01, 1 - r / ROOF_ROWS - 0.01];

/** Plaster colours of the town (multiplied into the white plaster of the atlas). */
const PLASTER: RGB[] = [
  [1, 1, 0.98], [0.99, 0.97, 0.92], [0.98, 0.93, 0.8], [0.95, 0.95, 0.94], [0.99, 0.92, 0.86], [0.93, 0.9, 0.84],
  [0.97, 0.89, 0.85], [0.9, 0.94, 0.9], [1, 0.95, 0.82], [0.9, 0.9, 0.92], [0.97, 0.96, 0.9], [0.99, 0.99, 0.97],
];
const WHITE: RGB = [1, 1, 1];
const HUB_ROOF: RGB = [0.0, 0.55, 0.47]; // the Emerald City stone: Hub Culture pavilions read from the slopes
const WAYS: Record<string, RGB> = {
  motorway: [0.22, 0.22, 0.23], trunk: [0.22, 0.22, 0.23], primary: [0.24, 0.24, 0.25], secondary: [0.25, 0.25, 0.26],
  tertiary: [0.27, 0.27, 0.28], unclassified: [0.29, 0.29, 0.3], residential: [0.29, 0.29, 0.3], living_street: [0.33, 0.32, 0.31],
  service: [0.32, 0.32, 0.32], pedestrian: [0.58, 0.55, 0.5], footway: [0.6, 0.56, 0.48], path: [0.5, 0.49, 0.4],
  steps: [0.55, 0.53, 0.5], cycleway: [0.42, 0.35, 0.34], track: [0.47, 0.46, 0.37],
};
/** Streets that get pavements and street lamps. */
const URBAN = new Set(["primary", "secondary", "tertiary", "residential", "living_street", "unclassified"]);
const LIT = new Set(["primary", "secondary", "tertiary", "pedestrian", "living_street"]);
const PAVEMENT: RGB = [0.56, 0.55, 0.53];

export type Archetype = "chalet" | "apartment" | "modern" | "hotel" | "commercial" | "shed" | "church" | "hub";

class Builder {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  uvs: number[] = [];
  indices: number[] = [];

  vertex(x: number, y: number, z: number, n: [number, number, number], c: [number, number, number], u = 0, v = 0) {
    this.positions.push(x, y, z);
    this.normals.push(...n);
    this.colors.push(c[0], c[1], c[2], 1);
    this.uvs.push(u, v);
    return this.positions.length / 3 - 1;
  }

  /** A flat quad or triangle fan with one normal; both windings are drawn (backFaceCulling off). */
  face(pts: [number, number, number][], n: [number, number, number], c: [number, number, number], uv?: [number, number][]) {
    const base = pts.map((p, i) => this.vertex(p[0], p[1], p[2], n, c, uv?.[i]?.[0] ?? 0, uv?.[i]?.[1] ?? 0));
    for (let i = 1; i < base.length - 1; i++) this.indices.push(base[0]!, base[i]!, base[i + 1]!);
  }

  mesh(name: string, scene: Scene): Mesh | null {
    if (!this.indices.length) return null;
    const m = new Mesh(name, scene);
    const vd = new VertexData();
    vd.positions = this.positions;
    vd.normals = this.normals;
    vd.colors = this.colors;
    vd.uvs = this.uvs;
    vd.indices = this.indices;
    vd.applyToMesh(m);
    m.isPickable = false;
    m.freezeWorldMatrix();
    return m;
  }
}

/** Three canvases painted in step: colour, roughness/metal (G = roughness, B = metal) and night light. */
class Painter {
  readonly albedo: DynamicTexture;
  readonly rough: DynamicTexture;
  readonly glow: DynamicTexture;
  private readonly a: CanvasRenderingContext2D;
  private readonly r: CanvasRenderingContext2D;
  private readonly g: CanvasRenderingContext2D;
  constructor(scene: Scene, name: string, w: number, h: number) {
    this.albedo = new DynamicTexture(`${name}-albedo`, { width: w, height: h }, scene, true);
    this.rough = new DynamicTexture(`${name}-rough`, { width: w, height: h }, scene, true);
    this.glow = new DynamicTexture(`${name}-glow`, { width: w, height: h }, scene, true);
    this.a = this.albedo.getContext() as CanvasRenderingContext2D;
    this.r = this.rough.getContext() as CanvasRenderingContext2D;
    this.g = this.glow.getContext() as CanvasRenderingContext2D;
    this.r.fillStyle = "rgb(0,235,0)"; // matte, dielectric
    this.r.fillRect(0, 0, w, h);
    this.g.fillStyle = "#000";
    this.g.fillRect(0, 0, w, h);
  }
  /** Fill a rectangle: colour, roughness 0..1, metal 0..1, and an optional night glow colour. */
  rect(x: number, y: number, w: number, h: number, colour: string | CanvasGradient, rough = 0.92, metal = 0, glow?: string | CanvasGradient) {
    this.a.fillStyle = colour;
    this.a.fillRect(x, y, w, h);
    this.r.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`;
    this.r.fillRect(x, y, w, h);
    if (glow) {
      this.g.fillStyle = glow;
      this.g.fillRect(x, y, w, h);
    }
  }
  /** Fine speckle in the colour map only (plaster, stone, gravel). */
  noise(x: number, y: number, w: number, h: number, n: number, light: number, dark: number, seed: number) {
    let s = seed;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const v = rnd() < 0.5 ? `rgba(255,255,255,${light * rnd()})` : `rgba(0,0,0,${dark * rnd()})`;
      this.a.fillStyle = v;
      this.a.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  }
  get ctx() {
    return this.a;
  }
  done() {
    for (const t of [this.albedo, this.rough, this.glow]) {
      t.update();
      t.wrapU = Texture.WRAP_ADDRESSMODE;
      t.wrapV = Texture.CLAMP_ADDRESSMODE;
      t.anisotropicFilteringLevel = 8;
    }
  }
}

/**
 * A window in a bay: frame, glass with the sky in it, optional shutters, sill. (x, y) is the
 * opening's top-left in pixels; lit windows glow warm at night, some behind curtains.
 */
function paintWindow(p: Painter, x: number, y: number, w: number, h: number, o: { frame?: string; shutters?: string; lit?: boolean; mullion?: boolean; sill?: boolean; curtain?: boolean }) {
  const frame = o.frame ?? "#ece8df";
  p.rect(x - 4, y - 4, w + 8, h + 8, frame, 0.6);
  const sky = p.ctx.createLinearGradient(0, y, 0, y + h);
  sky.addColorStop(0, "#8fa6b8");
  sky.addColorStop(0.45, "#4c5d6c");
  sky.addColorStop(1, "#27313b");
  const warm = p.ctx.createLinearGradient(0, y, 0, y + h);
  warm.addColorStop(0, o.curtain ? "#c98a4a" : "#ffd79a");
  warm.addColorStop(1, o.curtain ? "#8c5a2c" : "#e7a75c");
  p.rect(x, y, w, h, sky, 0.06, 0, o.lit ? warm : undefined);
  if (o.mullion !== false) {
    p.rect(x + w / 2 - 2, y, 4, h, frame, 0.6, 0, o.lit ? "#3a2a18" : undefined);
    p.rect(x, y + h * 0.38, w, 3, frame, 0.6, 0, o.lit ? "#3a2a18" : undefined);
  }
  if (o.shutters) {
    const sw = Math.round(w * 0.42);
    for (const sx of [x - sw - 6, x + w + 6]) {
      p.rect(sx, y - 3, sw, h + 6, o.shutters, 0.8);
      for (let k = y + 3; k < y + h; k += 6) p.rect(sx + 3, k, sw - 6, 2, "rgba(0,0,0,0.22)", 0.8);
    }
  }
  if (o.sill !== false) p.rect(x - 8, y + h + 4, w + 16, 5, "#cfc8bb", 0.7);
}

/** The facade atlas: one row per style, each two bays (256 px = 3.2 m) by one storey (128 px = 3 m). */
function facadeAtlas(scene: Scene) {
  const p = new Painter(scene, "town-facade", ATLAS_W, ROWS * ROW_PX);
  const plaster = (y: number, seed: number) => {
    p.rect(0, y, ATLAS_W, ROW_PX, "#f3f1ec", 0.95);
    p.noise(0, y, ATLAS_W, ROW_PX, 900, 0.25, 0.06, seed);
  };
  const boards = (y: number, h = ROW_PX) => {
    p.rect(0, y, ATLAS_W, h, "#6b4a2f", 0.85);
    for (let x = 0; x < ATLAS_W; x += 14) {
      p.rect(x, y, 2, h, "rgba(30,18,8,0.55)", 0.85);
      p.rect(x + 2, y, 5, h, `rgba(${120 + ((x * 7) % 30)},${80 + ((x * 3) % 20)},45,0.35)`, 0.85);
    }
  };
  for (let row = 0; row < ROWS; row++) {
    const y = row * ROW_PX;
    for (let bay = 0; bay < 2; bay++) {
      const x0 = bay * 256;
      const lit = (row + bay) % 3 !== 0; // not every window is lit
      switch (row) {
        case R.PLAIN:
          if (bay === 0) plaster(y, 3);
          break;
        case R.WIN_GREEN:
        case R.WIN_BROWN:
          if (bay === 0) plaster(y, 5 + row);
          paintWindow(p, x0 + 88, y + 26, 80, 66, { shutters: row === R.WIN_GREEN ? "#3f6a4a" : "#6a4a32", lit, curtain: bay === 1 });
          break;
        case R.WIN_MODERN:
          if (bay === 0) plaster(y, 11);
          paintWindow(p, x0 + 52, y + 24, 152, 70, { frame: "#5b6066", lit, curtain: bay === 0 });
          break;
        case R.RIBBON:
          if (bay === 0) {
            plaster(y, 13);
            // A continuous band of glass, then a glass balustrade with a slim top rail.
            const sky = p.ctx.createLinearGradient(0, y + 18, 0, y + 78);
            sky.addColorStop(0, "#9fb4c4");
            sky.addColorStop(1, "#2f3a45");
            p.rect(0, y + 18, ATLAS_W, 60, sky, 0.05, 0.1);
          }
          if (lit) p.rect(x0 + 20, y + 18, 120, 60, "rgba(0,0,0,0)", 0.05, 0.1, "#ffd08e");
          p.rect(x0 + 252, y + 18, 4, 60, "#3c4146", 0.4, 0.6);
          break;
        case R.TIMBER:
        case R.TIMBER_PLAIN:
          if (bay === 0) boards(y);
          if (row === R.TIMBER) paintWindow(p, x0 + 96, y + 30, 64, 56, { frame: "#efe9dc", shutters: "#2f5a3c", lit, curtain: true });
          break;
        case R.STONE_BASE:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#d9d5cc", 0.95);
            p.noise(0, y, ATLAS_W, ROW_PX, 1600, 0.25, 0.12, 17);
            p.rect(0, y + ROW_PX - 22, ATLAS_W, 22, "#9a958c", 0.95); // rubble plinth
            p.noise(0, y + ROW_PX - 22, ATLAS_W, 22, 500, 0.2, 0.3, 19);
          }
          paintWindow(p, x0 + 104, y + 40, 48, 44, { frame: "#e8e2d6", lit: bay === 0, mullion: false, curtain: true });
          break;
        case R.GROUND_RES:
          if (bay === 0) {
            plaster(y, 23);
            p.rect(0, y + ROW_PX - 18, ATLAS_W, 18, "#a9a59d", 0.9);
          }
          if (bay === 0) paintWindow(p, x0 + 90, y + 34, 76, 60, { shutters: "#55606a", lit, curtain: true });
          else {
            p.rect(x0 + 104, y + 40, 48, ROW_PX - 58, "#5c4330", 0.7); // a door
            p.rect(x0 + 100, y + 36, 56, 4, "#cfc8bb", 0.7);
          }
          break;
        case R.SHOP:
        case R.SHOP_AWNING:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#3b3f44", 0.5, 0.3); // dark frame and fascia
            p.rect(0, y, ATLAS_W, 22, row === R.SHOP ? "#e9e4da" : "#8a2f2a", 0.8, 0, row === R.SHOP ? undefined : "#2a0d0b"); // sign band / awning
          }
          {
            const glass = p.ctx.createLinearGradient(0, y + 28, 0, y + ROW_PX - 8);
            glass.addColorStop(0, "#90a3b1");
            glass.addColorStop(1, "#1f2830");
            const shop = p.ctx.createLinearGradient(0, y + 28, 0, y + ROW_PX - 8);
            shop.addColorStop(0, "#fff1d6");
            shop.addColorStop(1, "#e3b67a");
            p.rect(x0 + 10, y + 28, 236, ROW_PX - 38, glass, 0.04, 0, shop);
            p.rect(x0 + 126, y + 28, 4, ROW_PX - 38, "#3b3f44", 0.5, 0.3);
          }
          break;
        case R.HOTEL:
          if (bay === 0) plaster(y, 29);
          paintWindow(p, x0 + 40, y + 14, 70, ROW_PX - 22, { frame: "#e8e2d6", lit, sill: false }); // balcony door
          paintWindow(p, x0 + 150, y + 26, 70, 62, { frame: "#e8e2d6", lit: !lit, curtain: true });
          break;
        case R.METAL:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#a7abad", 0.5, 0.35);
            for (let x = 0; x < ATLAS_W; x += 16) p.rect(x, y, 4, ROW_PX, "#7f8487", 0.45, 0.4);
          }
          if (bay === 1) p.rect(x0, y + 10, 256, 18, "#3d4a55", 0.1, 0, "#d9e6f0"); // high strip of windows
          break;
        case R.CHURCH:
          if (bay === 0) plaster(y, 31);
          {
            const cx = x0 + 128, w = 52, top = y + 22, h = 84;
            p.rect(cx - w / 2 - 5, top + 20, w + 10, h - 16, "#ddd6c8", 0.8);
            p.ctx.fillStyle = "#ddd6c8";
            p.ctx.beginPath();
            p.ctx.arc(cx, top + 26, w / 2 + 5, Math.PI, 0);
            p.ctx.fill();
            const glass = p.ctx.createLinearGradient(0, top, 0, top + h);
            glass.addColorStop(0, "#6f87a8");
            glass.addColorStop(1, "#2c3a4f");
            p.rect(cx - w / 2, top + 26, w, h - 26, glass, 0.1, 0, "#f6c46a");
            p.ctx.fillStyle = glass;
            p.ctx.beginPath();
            p.ctx.arc(cx, top + 26, w / 2, Math.PI, 0);
            p.ctx.fill();
          }
          break;
        case R.RAIL_WOOD:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#2a221b", 0.9); // gaps between the balusters
            for (let x = 0; x < ATLAS_W; x += 16) p.rect(x, y, 11, ROW_PX, "#7a5636", 0.85);
            p.rect(0, y, ATLAS_W, 14, "#5f4128", 0.8);
          }
          break;
        case R.RAIL_GLASS:
          if (bay === 0) {
            const g = p.ctx.createLinearGradient(0, y, 0, y + ROW_PX);
            g.addColorStop(0, "#b9cbd2");
            g.addColorStop(1, "#5f7680");
            p.rect(0, y, ATLAS_W, ROW_PX, g, 0.05, 0.1);
            p.rect(0, y, ATLAS_W, 10, "#5a5f64", 0.35, 0.8);
          }
          break;
      }
    }
  }
  p.done();
  return p;
}

/** Roofs: standing-seam metal (the Davos roof), slate courses, gravel; each a row repeating along u. */
function roofAtlas(scene: Scene) {
  const p = new Painter(scene, "town-roof", 512, ROOF_ROWS * ROW_PX);
  for (let row = 0; row < ROOF_ROWS; row++) {
    const y = row * ROW_PX;
    if (row === RR.SEAM_GREY || row === RR.SEAM_RED) {
      p.rect(0, y, 512, ROW_PX, row === RR.SEAM_GREY ? "#6c7175" : "#7a4636", 0.45, 0.55);
      for (let x = 0; x < 512; x += 32) {
        p.rect(x, y, 3, ROW_PX, row === RR.SEAM_GREY ? "#9aa0a4" : "#9a6050", 0.35, 0.6);
        p.rect(x + 3, y, 2, ROW_PX, "rgba(0,0,0,0.35)", 0.5, 0.5);
      }
    } else if (row === RR.SLATE) {
      p.rect(0, y, 512, ROW_PX, "#4a4d52", 0.75);
      for (let x = 0; x < 512; x += 21) p.rect(x, y, 3, ROW_PX, "rgba(0,0,0,0.45)", 0.8);
      p.noise(0, y, 512, ROW_PX, 900, 0.12, 0.2, 41);
    } else {
      p.rect(0, y, 512, ROW_PX, "#8d8a84", 0.95); // gravel: one even colour (flat roofs take a single sample)
    }
  }
  p.done();
  return p;
}

function hash(n: number) {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** Minimum-area rectangle around a footprint (tested along each edge's direction). */
function orientedBox(ring: [number, number][]) {
  let best = { area: Infinity, ux: 1, uz: 0, cx: 0, cz: 0, hu: 0, hv: 0 };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
    }
    const area = (maxU - minU) * (maxV - minV);
    if (area < best.area) {
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      best = { area, ux, uz, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux, hu: (maxU - minU) / 2, hv: (maxV - minV) / 2 };
    }
  }
  // Ridge along the long side.
  if (best.hv > best.hu) best = { ...best, ux: -best.uz, uz: best.ux, hu: best.hv, hv: best.hu };
  return best;
}

function polygonArea(ring: [number, number][]) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

/** How many other buildings stand within 70 m of each one (the town centre is dense). */
function density(buildings: OsmBuilding[]): Map<number, number> {
  const cell = 70;
  const grid = new Map<string, [number, number][]>();
  const centre = (b: OsmBuilding): [number, number] => {
    let x = 0, z = 0;
    for (const p of b.ring) (x += p[0]), (z += p[1]);
    return [x / b.ring.length, z / b.ring.length];
  };
  const cs = buildings.map(centre);
  cs.forEach(([x, z]) => {
    const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
    (grid.get(k) ?? grid.set(k, []).get(k)!).push([x, z]);
  });
  const out = new Map<number, number>();
  buildings.forEach((b, i) => {
    const [x, z] = cs[i]!;
    let n = 0;
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++)
        for (const [px, pz] of grid.get(`${Math.floor(x / cell) + dx},${Math.floor(z / cell) + dz}`) ?? []) if (Math.hypot(px - x, pz - z) < 70) n++;
    out.set(b.id, n - 1);
  });
  return out;
}

/** Which kind of Davos building a footprint is. */
export function archetypeOf(b: Pick<OsmBuilding, "id" | "h" | "roof" | "kind" | "hub">, area: number, neighbours: number): Archetype {
  if (b.hub) return "hub";
  if (b.kind === "church") return "church";
  if (area > 600 && b.h < 9) return "shed";
  if (area > 700 && b.h >= 12) return "hotel";
  if (neighbours >= 14 && b.h >= 8.5 && area > 120) return "commercial";
  if (b.roof === "flat") return "modern";
  if (b.h < 9 && area < 260) return "chalet";
  return "apartment";
}

interface Style {
  ground: number; // atlas row of the ground floor
  upper: number; // atlas row of the storeys above
  gable: number;
  groundH: number; // ground storey height (m)
  tint: RGB; // plaster colour
  upperTint: RGB;
  eaves: number;
  roofRow: number;
  roofTint: RGB;
  balconies: "none" | "wood" | "glass";
  parapet: boolean;
}

function styleOf(kind: Archetype, b: OsmBuilding): Style {
  const r = (k: number) => hash(b.id + k);
  const plaster = PLASTER[Math.floor(r(1) * PLASTER.length)]!;
  const shutters = r(2) < 0.55 ? R.WIN_GREEN : R.WIN_BROWN;
  const metalRoof = r(3) < 0.78 ? (r(4) < 0.8 ? RR.SEAM_GREY : RR.SEAM_RED) : RR.SLATE;
  const base: Style = {
    ground: R.GROUND_RES, upper: shutters, gable: R.PLAIN, groundH: STOREY, tint: plaster, upperTint: plaster, eaves: 0.6,
    roofRow: metalRoof, roofTint: WHITE, balconies: "none", parapet: b.roof === "flat",
  };
  switch (kind) {
    case "chalet":
      return { ...base, ground: R.STONE_BASE, upper: R.TIMBER, gable: R.TIMBER_PLAIN, tint: WHITE, upperTint: WHITE, eaves: 1.3, balconies: r(5) < 0.5 ? "wood" : "none" };
    case "apartment":
      return { ...base, balconies: r(5) < 0.6 ? "wood" : "none" };
    case "modern":
      return { ...base, ground: r(6) < 0.5 ? R.WIN_MODERN : R.GROUND_RES, upper: r(6) < 0.6 ? R.RIBBON : R.WIN_MODERN, roofRow: RR.GRAVEL, balconies: r(5) < 0.45 ? "glass" : "none" };
    case "hotel":
      return { ...base, ground: R.WIN_MODERN, upper: R.HOTEL, groundH: 4, tint: r(7) < 0.6 ? [1, 0.99, 0.96] : plaster, upperTint: r(7) < 0.6 ? [1, 0.99, 0.96] : plaster, balconies: "wood", roofRow: b.roof === "flat" ? RR.GRAVEL : metalRoof };
    case "commercial":
      return { ...base, ground: r(8) < 0.7 ? R.SHOP : R.SHOP_AWNING, groundH: 4, upper: r(9) < 0.72 ? shutters : R.WIN_MODERN, balconies: r(5) < 0.5 ? "wood" : r(5) < 0.7 ? "glass" : "none", roofRow: b.roof === "flat" ? RR.GRAVEL : metalRoof };
    case "shed":
      return { ...base, ground: R.METAL, upper: R.METAL, gable: R.METAL, groundH: Math.max(b.h, 3), tint: WHITE, upperTint: WHITE, eaves: 0.3, roofRow: RR.SEAM_GREY, parapet: false };
    case "church":
      return { ...base, ground: R.CHURCH, upper: R.CHURCH, groundH: Math.max(b.h, 3), tint: [1, 0.99, 0.95], upperTint: [1, 0.99, 0.95], roofRow: RR.SLATE, eaves: 0.5 };
    case "hub":
      return { ...base, ground: R.WIN_MODERN, upper: R.RIBBON, tint: [0.97, 0.97, 0.96], upperTint: [0.97, 0.97, 0.96], roofTint: HUB_ROOF, roofRow: RR.GRAVEL };
  }
}

/** A vertical strip of wall (one storey or the ground floor) along one edge, from an atlas row. */
function strip(walls: Builder, a: [number, number], b: [number, number], y0: number, y1: number, n: P3, row: number, tint: RGB, u0: number, u1: number) {
  const [vb, vt] = rowV(row);
  walls.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], n, tint, [[u0, vb], [u1, vb], [u1, vt], [u0, vt]]);
}

/** A box (all six faces) from one atlas row; used for balcony slabs and the church tower. */
function slab(walls: Builder, c: P3, ux: number, uz: number, hu: number, hv: number, hy: number, row: number, tint: RGB) {
  const [vb, vt] = rowV(row);
  const P = (su: number, sv: number, sy: number): P3 => [c[0] + ux * su * hu - uz * sv * hv, c[1] + sy * hy, c[2] + uz * su * hu + ux * sv * hv];
  const uv = (w: number): [number, number][] => [[0, vb], [w, vb], [w, vt], [0, vt]];
  const L = (2 * hu) / BAY / 2, D = (2 * hv) / BAY / 2;
  walls.face([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], [0, 1, 0], tint, uv(L));
  walls.face([P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1)], [0, -1, 0], tint, uv(L));
  walls.face([P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1)], [-uz, 0, ux], tint, uv(L));
  walls.face([P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)], [uz, 0, -ux], tint, uv(L));
  walls.face([P(-1, -1, -1), P(-1, 1, -1), P(-1, 1, 1), P(-1, -1, 1)], [-ux, 0, -uz], tint, uv(D));
  walls.face([P(1, -1, -1), P(1, 1, -1), P(1, 1, 1), P(1, -1, 1)], [ux, 0, uz], tint, uv(D));
}

function addBuilding(b: OsmBuilding, kind: Archetype, ground: Ground, walls: Builder, roofs: Builder) {
  let ring = b.ring;
  if (signedArea(ring) < 0) ring = [...ring].reverse(); // counter-clockwise, so edge normals point out
  const gs = ring.map(([x, z]) => ground(x, z));
  const minG = Math.min(...gs), maxG = Math.max(...gs);
  const base = minG - 0.6; // into the slope, so no gap shows on the downhill side
  // On a slope the downhill side shows a storey or so more; cap it so hillside houses don't become towers.
  const top = minG + b.h + Math.min(maxG - minG, 3);
  const s = styleOf(kind, b);
  const bay = BAY * (0.9 + 0.3 * hash(b.id + 3)); // window spacing differs from house to house
  const storey = STOREY * (0.96 + 0.1 * hash(b.id + 5));
  const groundTop = Math.min(top, minG + s.groundH);
  // Storeys above the ground floor; a last part-storey stretches the one below it.
  const uppers = Math.max(0, Math.round((top - groundTop) / storey));
  const parapet = s.parapet ? 0.7 : 0;

  // Walls, a storey at a time (u along the facade in bays, two bays per atlas row width).
  let run = 0;
  let longest = { len: 0, i: 0 };
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.05) continue;
    if (len > longest.len) longest = { len, i };
    const n: P3 = [(c[1] - a[1]) / len, 0, -(c[0] - a[0]) / len];
    const u0 = run / bay / 2, u1 = (run + len) / bay / 2;
    run += len;
    strip(walls, a, c, base, groundTop, n, s.ground, s.tint, u0, u1);
    if (uppers === 0 && top > groundTop + 0.05) strip(walls, a, c, groundTop, top, n, R.PLAIN, s.upperTint, u0, u1);
    for (let k = 0; k < uppers; k++) {
      const y0 = groundTop + ((top - groundTop) * k) / uppers, y1 = groundTop + ((top - groundTop) * (k + 1)) / uppers;
      strip(walls, a, c, y0, y1, n, s.upper, s.upperTint, u0, u1);
    }
    if (parapet) strip(walls, a, c, top, top + parapet, n, R.PLAIN, s.upperTint, u0, u1);
  }

  // Balconies along the longest facade (hotels: front and back), one per storey above the ground floor.
  if (s.balconies !== "none" && uppers > 0 && longest.len > 6) {
    const edges = kind === "hotel" ? [longest.i, (longest.i + Math.floor(ring.length / 2)) % ring.length] : [longest.i];
    for (const ei of edges) {
      const a = ring[ei]!, c = ring[(ei + 1) % ring.length]!;
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 6) continue;
      const ux = (c[0] - a[0]) / len, uz = (c[1] - a[1]) / len;
      const nx = uz, nz = -ux; // outward
      const depth = kind === "hotel" ? 1.8 : 1.3;
      const span = len * (kind === "hotel" ? 0.92 : 0.6);
      const mid = 0.5 + (kind === "hotel" ? 0 : (hash(b.id + 11) - 0.5) * 0.3);
      const cx = a[0] + ux * len * mid + nx * depth / 2, cz = a[1] + uz * len * mid + nz * depth / 2;
      const rail = s.balconies === "wood" ? R.RAIL_WOOD : R.RAIL_GLASS;
      for (let k = 0; k < uppers; k++) {
        const fy = groundTop + ((top - groundTop) * k) / uppers;
        slab(walls, [cx, fy + 0.09, cz], ux, uz, span / 2, depth / 2, 0.09, R.PLAIN, WHITE);
        // Railing: front and both ends.
        const f0: [number, number] = [cx - ux * span / 2 + nx * depth / 2, cz - uz * span / 2 + nz * depth / 2];
        const f1: [number, number] = [cx + ux * span / 2 + nx * depth / 2, cz + uz * span / 2 + nz * depth / 2];
        const w0: [number, number] = [f0[0] - nx * depth, f0[1] - nz * depth], w1: [number, number] = [f1[0] - nx * depth, f1[1] - nz * depth];
        strip(walls, f0, f1, fy + 0.18, fy + 1.15, [nx, 0, nz], rail, WHITE, 0, span / BAY / 2);
        strip(walls, w0, f0, fy + 0.18, fy + 1.15, [-ux, 0, -uz], rail, WHITE, 0, depth / BAY / 2);
        strip(walls, f1, w1, fy + 0.18, fy + 1.15, [ux, 0, uz], rail, WHITE, 0, depth / BAY / 2);
      }
    }
  }

  const box = orientedBox(ring);
  const rectangular = polygonArea(ring) / (4 * box.hu * box.hv) > 0.72 && ring.length <= 10 && box.hv > 2;
  const [rvb, rvt] = roofV(s.roofRow);
  if (b.roof === "pitched" && rectangular) {
    const o = s.eaves;
    const hu = box.hu + o, hv = box.hv + o;
    const rise = Math.min(box.hv * (kind === "church" ? Math.tan((40 * Math.PI) / 180) : ROOF_PITCH), kind === "church" ? 12 : 6);
    const P = (su: number, sv: number, y: number): P3 => [box.cx + box.ux * su * hu - box.uz * sv * hv, y, box.cz + box.uz * su * hu + box.ux * sv * hv];
    const eave = top - 0.15 - o * (rise / Math.max(box.hv, 0.1)); // the eaves keep falling past the wall
    const A = P(-1, -1, eave), B = P(1, -1, eave), C = P(1, 1, eave), D = P(-1, 1, eave);
    const R1: P3 = [box.cx - box.ux * hu, top + rise, box.cz - box.uz * hu];
    const R2: P3 = [box.cx + box.ux * hu, top + rise, box.cz + box.uz * hu];
    const slope = Math.hypot(hv, rise + (top - eave));
    const along = (2 * hu) / 4; // seams every ~0.25 m of u-row width over a 4 m repeat
    const roofUv: [number, number][] = s.roofRow === RR.SLATE
      ? [[0, rvb], [0, rvt], [slope / 3, rvt], [slope / 3, rvb]] // courses run along the ridge
      : [[0, rvb], [along, rvb], [along, rvt], [0, rvt]];
    roofs.face([A, B, R2, R1], [box.uz * rise / slope, hv / slope, -box.ux * rise / slope], s.roofTint, roofUv);
    roofs.face([D, C, R2, R1], [-box.uz * rise / slope, hv / slope, box.ux * rise / slope], s.roofTint, roofUv);
    // Gable ends.
    const [gvb, gvt] = rowV(s.gable);
    const gw = (2 * box.hv) / BAY / 2;
    const Pw = (su: number, sv: number, y: number): P3 => [box.cx + box.ux * su * box.hu - box.uz * sv * box.hv, y, box.cz + box.uz * su * box.hu + box.ux * sv * box.hv];
    walls.face([Pw(-1, -1, top), Pw(-1, 1, top), Pw(-1, 0, top + rise)], [-box.ux, 0, -box.uz], s.upperTint, [[0, gvb], [gw, gvb], [gw / 2, gvt]]);
    walls.face([Pw(1, -1, top), Pw(1, 1, top), Pw(1, 0, top + rise)], [box.ux, 0, box.uz], s.upperTint, [[0, gvb], [gw, gvb], [gw / 2, gvt]]);
  } else {
    const flat: number[] = [];
    for (const [x, z] of ring) flat.push(x, z);
    const tris = earcut(flat);
    const v = (rvb + rvt) / 2;
    const idx = ring.map(([x, z]) => roofs.vertex(x, top + 0.05, z, [0, 1, 0], s.roofTint, 0.13, v));
    for (const t of tris) roofs.indices.push(idx[t]!);
  }

  // Church tower with a spire, at one end of the nave.
  if (kind === "church") {
    const tw = Math.min(3.2, box.hv * 0.8);
    const tx = box.cx + box.ux * (box.hu - tw), tz = box.cz + box.uz * (box.hu - tw);
    const th = b.h + 14;
    slab(walls, [tx, minG + th / 2, tz], box.ux, box.uz, tw, tw, th / 2, R.CHURCH, s.tint);
    const apex: P3 = [tx, minG + th + 11, tz];
    const corner = (su: number, sv: number): P3 => [tx + box.ux * su * (tw + 0.3) - box.uz * sv * (tw + 0.3), minG + th, tz + box.uz * su * (tw + 0.3) + box.ux * sv * (tw + 0.3)];
    const [svb, svt] = roofV(RR.SEAM_GREY);
    for (const [p, q] of [[corner(-1, -1), corner(1, -1)], [corner(1, -1), corner(1, 1)], [corner(1, 1), corner(-1, 1)], [corner(-1, 1), corner(-1, -1)]] as [P3, P3][]) {
      const mx = (p[0] + q[0]) / 2 - tx, mz = (p[2] + q[2]) / 2 - tz, ml = Math.hypot(mx, mz) || 1;
      roofs.face([p, q, apex], [mx / ml * 0.4, 0.9, mz / ml * 0.4], [0.55, 0.72, 0.62], [[0, svb], [1, svb], [0.5, svt]]); // oxidised copper
    }
  }
}

function signedArea(ring: [number, number][]) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** A ribbon along a polyline, draped on the ground. */
function addWay(out: Builder, pts: [number, number][], width: number, colour: [number, number, number], lift: number, ground: Ground, step: number) {
  // Densify, so the ribbon follows the terrain between OSM nodes.
  const dense: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i]!, [x1, z1] = pts[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
    for (let k = 0; k < n; k++) dense.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
  }
  dense.push(pts[pts.length - 1]!);
  if (dense.length < 2) return;
  const half = width / 2;
  let prevL = -1, prevR = -1;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[Math.max(0, i - 1)]!, b = dense[Math.min(dense.length - 1, i + 1)]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    const [x, z] = dense[i]!;
    const lx = x + nx * half, lz = z + nz * half, rx = x - nx * half, rz = z - nz * half;
    const L = out.vertex(lx, ground(lx, lz) + lift, lz, [0, 1, 0], colour);
    const R = out.vertex(rx, ground(rx, rz) + lift, rz, [0, 1, 0], colour);
    if (prevL >= 0) out.indices.push(prevL, prevR, L, L, prevR, R);
    prevL = L;
    prevR = R;
  }
}

export function buildTown(scene: Scene, town: OsmTown, ground: Ground): Mesh[] {
  const chunks = new Map<string, { walls: Builder; roofs: Builder; ways: Builder; water: Builder }>();
  const chunk = (x: number, z: number) => {
    const key = `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = { walls: new Builder(), roofs: new Builder(), ways: new Builder(), water: new Builder() }));
    return c;
  };

  const near = density(town.buildings);
  for (const b of town.buildings) {
    const [x, z] = b.ring[0]!;
    const c = chunk(x, z);
    addBuilding(b, archetypeOf(b, polygonArea(b.ring), near.get(b.id) ?? 0), ground, c.walls, c.roofs);
  }
  // Streets: pavements either side of town streets, under the carriageway.
  const lamps: Vector3[] = [];
  for (const r of town.roads) {
    const [x, z] = r.p[0]!;
    const minor = r.w < 3;
    const c = chunk(x, z);
    if (URBAN.has(r.c) && !r.bridge) addWay(c.ways, r.p, r.w + 3.4, PAVEMENT, 0.1, ground, 5);
    addWay(c.ways, r.p, r.w, WAYS[r.c] ?? WAYS.residential!, minor ? 0.1 : 0.14, ground, minor ? 8 : 5);
    // Street lamps every ~32 m, alternating sides.
    if (LIT.has(r.c)) {
      let carry = 16, side = 1;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [x0, z0] = r.p[i]!, [x1, z1] = r.p[i + 1]!;
        const len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.01) continue;
        const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        for (let d = carry; d < len; d += 32) {
          const off = r.w / 2 + 1.1;
          const lx = x0 + ((x1 - x0) * d) / len + nx * off * side, lz = z0 + ((z1 - z0) * d) / len + nz * off * side;
          lamps.push(new Vector3(lx, ground(lx, lz), lz));
          side = -side;
          carry = d + 32 - len;
        }
        if (carry >= len) carry -= len;
      }
    }
  }
  for (const line of town.rail) {
    const [x, z] = line[0]!;
    addWay(chunk(x, z).ways, line, 3.2, [0.34, 0.31, 0.28], 0.16, ground, 5);
  }
  for (const river of town.rivers) {
    const [x, z] = river.p[0]!;
    addWay(chunk(x, z).water, river.p, river.w, [0.16, 0.33, 0.39], 0.06, ground, 5);
  }

  const facade = facadeAtlas(scene);
  const roofTex = roofAtlas(scene);
  const mat = (name: string, opts: { atlas?: Painter; roughness?: number; zOffset?: number; glow?: RGB } = {}) => {
    const m = new PBRMaterial(name, scene);
    m.albedoColor = Color3.White();
    m.metallic = 0;
    m.roughness = opts.roughness ?? 0.85;
    if (opts.atlas) {
      m.albedoTexture = opts.atlas.albedo;
      // Glossy glass and metal, matte plaster: roughness in green, metal in blue.
      m.metallicTexture = opts.atlas.rough;
      m.useRoughnessFromMetallicTextureGreen = true;
      m.useMetallnessFromMetallicTextureBlue = true;
      m.useRoughnessFromMetallicTextureAlpha = false;
      m.metallic = 1;
      m.roughness = 1;
      m.emissiveTexture = opts.atlas.glow;
      m.emissiveColor = Color3.Black(); // lit at night by realism.ts (metadata.nightGlow)
    }
    if (opts.glow) m.metadata = { nightGlow: opts.glow };
    m.backFaceCulling = false;
    if (opts.zOffset) m.zOffset = opts.zOffset;
    return m;
  };
  const wallMat = mat("town-walls", { atlas: facade, glow: [1, 0.86, 0.62] });
  const roofMat = mat("town-roofs", { atlas: roofTex });
  const wayMat = mat("town-ways", { roughness: 0.95, zOffset: -2 });
  const waterMat = mat("town-water", { roughness: 0.08, zOffset: -2 });

  const meshes: Mesh[] = [];
  for (const [key, c] of chunks) {
    const w = c.walls.mesh(`town-walls-${key}`, scene);
    if (w) {
      w.material = wallMat;
      w.checkCollisions = true; // walk along streets, not through houses
      meshes.push(w);
    }
    const r = c.roofs.mesh(`town-roofs-${key}`, scene);
    if (r) {
      r.material = roofMat;
      r.checkCollisions = true;
      meshes.push(r);
    }
    const ways = c.ways.mesh(`town-ways-${key}`, scene);
    if (ways) {
      ways.material = wayMat;
      meshes.push(ways);
    }
    const water = c.water.mesh(`town-river-${key}`, scene);
    if (water) {
      water.material = waterMat;
      meshes.push(water);
    }
  }
  meshes.push(...streetLamps(scene, lamps));
  meshes.push(...gardenTrees(scene, town, ground));
  return meshes;
}

/**
 * Conifers and birches in the gardens between houses (Davos is wooded right into town): a few per
 * building, a little way out from its walls, never on a street or inside another building.
 */
function gardenTrees(scene: Scene, town: OsmTown, ground: Ground): Mesh[] {
  const CELL = 25;
  const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const roadPts = new Map<string, [number, number, number][]>();
  for (const r of town.roads)
    for (let i = 0; i < r.p.length - 1; i++) {
      const [x0, z0] = r.p[i]!, [x1, z1] = r.p[i + 1]!;
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 3));
      for (let k = 0; k <= n; k++) {
        const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n;
        (roadPts.get(key(x, z)) ?? roadPts.set(key(x, z), []).get(key(x, z))!).push([x, z, r.w / 2 + 3]);
      }
    }
  const footprints = new Map<string, OsmBuilding[]>();
  for (const b of town.buildings) {
    const seen = new Set<string>();
    for (const [x, z] of b.ring) {
      const k = key(x, z);
      if (seen.has(k)) continue;
      seen.add(k);
      (footprints.get(k) ?? footprints.set(k, []).get(k)!).push(b);
    }
  }
  const inside = (ring: [number, number][], x: number, z: number) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
      if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  const clear = (x: number, z: number) => {
    for (let dx = -1; dx <= 1; dx++)
      for (let dz = -1; dz <= 1; dz++) {
        const k = `${Math.floor(x / CELL) + dx},${Math.floor(z / CELL) + dz}`;
        for (const [px, pz, r] of roadPts.get(k) ?? []) if (Math.hypot(px - x, pz - z) < r) return false;
        for (const b of footprints.get(k) ?? []) if (inside(b.ring, x, z)) return false;
      }
    return true;
  };
  const conifers: number[][] = [], birches: number[][] = [];
  for (const b of town.buildings) {
    if (b.hub) continue;
    let ring = b.ring;
    if (signedArea(ring) < 0) ring = [...ring].reverse();
    const count = 1 + Math.floor(hash(b.id + 21) * 4); // 1-4 trees
    for (let t = 0; t < count; t++) {
      const i = Math.floor(hash(b.id + 31 + t) * ring.length);
      const a = ring[i]!, c = ring[(i + 1) % ring.length]!;
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 2) continue;
      const along = 0.1 + 0.8 * hash(b.id + 41 + t), out = 3.5 + 6 * hash(b.id + 51 + t);
      const x = a[0] + (c[0] - a[0]) * along + ((c[1] - a[1]) / len) * out;
      const z = a[1] + (c[1] - a[1]) * along - ((c[0] - a[0]) / len) * out;
      if (!clear(x, z)) continue;
      const s = 0.55 + 0.45 * hash(b.id + 61 + t);
      (hash(b.id + 71 + t) < 0.7 ? conifers : birches).push([x, ground(x, z) - 0.2, z, s, hash(b.id + 81 + t) * Math.PI * 2]);
    }
  }
  const place = (mesh: Mesh, list: number[][]) => {
    const buf = new Float32Array(list.length * 16);
    list.forEach(([x, y, z, s, yaw], i) => Matrix.Compose(new Vector3(s, s, s), Quaternion.RotationAxis(Vector3.Up(), yaw!), new Vector3(x, y, z)).copyToArray(buf, i * 16));
    mesh.thinInstanceSetBuffer("matrix", buf, 16, true);
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  };
  const out: Mesh[] = [];
  if (conifers.length) out.push(place(makeConifer(scene, false), conifers));
  if (birches.length) out.push(place(makeBirch(scene), birches));
  return out;
}

/** A birch: pale trunk and a loose, light-green crown. */
function makeBirch(scene: Scene): Mesh {
  const trunk = MeshBuilder.CreateCylinder("birch-trunk", { height: 7, diameterTop: 0.18, diameterBottom: 0.32, tessellation: 6 }, scene);
  trunk.bakeTransformIntoVertices(Matrix.Translation(0, 3.5, 0));
  const crowns = [[0, 7.5, 0, 4.2], [0.9, 6.2, 0.4, 3], [-0.8, 6.6, -0.5, 3.2], [0.2, 9, -0.2, 2.6]].map(([x, y, z, d], i) => {
    const c = MeshBuilder.CreateIcoSphere(`birch-crown-${i}`, { radius: d! / 2, subdivisions: 1, flat: true }, scene);
    c.bakeTransformIntoVertices(Matrix.Compose(new Vector3(1, 1.25, 1), Quaternion.Identity(), new Vector3(x!, y!, z!)));
    return c;
  });
  const tm = new PBRMaterial("birch-bark", scene);
  tm.albedoColor = new Color3(0.82, 0.8, 0.74);
  tm.metallic = 0;
  tm.roughness = 0.8;
  const cm = new PBRMaterial("birch-leaves", scene);
  cm.albedoColor = new Color3(0.2, 0.36, 0.12);
  cm.metallic = 0;
  cm.roughness = 0.9;
  trunk.material = tm;
  crowns.forEach((c) => (c.material = cm));
  const tree = Mesh.MergeMeshes([trunk, ...crowns], true, true, undefined, false, true)!;
  tree.name = "birch";
  return tree;
}

/** Slim dark lamp posts with a warm head that glows at night: two meshes, thin instances. */
function streetLamps(scene: Scene, at: Vector3[]): Mesh[] {
  if (!at.length) return [];
  const post = MeshBuilder.CreateCylinder("town-lamp-post", { height: 5, diameterTop: 0.1, diameterBottom: 0.16, tessellation: 6 }, scene);
  post.bakeTransformIntoVertices(Matrix.Translation(0, 2.5, 0));
  const head = MeshBuilder.CreateBox("town-lamp-head", { width: 0.5, height: 0.22, depth: 0.5 }, scene);
  head.bakeTransformIntoVertices(Matrix.Translation(0, 5.05, 0));
  const pm = new PBRMaterial("town-lamp-post", scene);
  pm.albedoColor = new Color3(0.12, 0.13, 0.14);
  pm.metallic = 0.6;
  pm.roughness = 0.45;
  const hm = new PBRMaterial("town-lamp-head", scene);
  hm.albedoColor = new Color3(0.9, 0.88, 0.8);
  hm.metallic = 0;
  hm.roughness = 0.4;
  hm.emissiveColor = Color3.Black();
  hm.metadata = { nightGlow: [3, 2.4, 1.6] }; // bright enough to bloom at night
  post.material = pm;
  head.material = hm;
  const mats = at.map((p) => Matrix.Compose(Vector3.One(), Quaternion.Identity(), p));
  const buf = new Float32Array(mats.length * 16);
  mats.forEach((m, i) => m.copyToArray(buf, i * 16));
  for (const m of [post, head]) {
    m.thinInstanceSetBuffer("matrix", buf, 16, true);
    m.isPickable = false;
    m.checkCollisions = false;
    m.alwaysSelectAsActiveMesh = true; // instances spread over kilometres: skip the base mesh's culling
  }
  return [post, head];
}
