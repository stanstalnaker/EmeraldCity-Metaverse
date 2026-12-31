/**
 * Real towns from OpenStreetMap. Davos: surveyed buildings (swissBUILDINGS3D) keep their true walls,
 * eaves and roof planes; the rest are raised from their footprint as one of the town's building types,
 * read from size, height, roof and neighbourhood:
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
 * Bermuda: pastel cottages under white stepped roofs, shuttered windows, verandas along Front Street.
 *
 * Geometry is merged per 250 m chunk (walls, roofs, ways and water separately), built as the viewer
 * comes near and dropped behind them; plain massing stands in for everything further off. A whole
 * island (21,000 buildings) stays within reach of a phone, and collisions only test nearby chunks.
 * Map data © OpenStreetMap contributors, ODbL (credited in the world's attribution).
 */
import { Color3, DynamicTexture, Mesh, PBRMaterial, Texture, VertexData, type AbstractMesh, type Scene } from "./babylon";
import earcut from "earcut";
import { COVER, matchVenues, type OsmBuilding, type OsmTown, type TileGround, type Venue } from "@emerald-city/world";
import type { Plant, PlantKind, Plants } from "./plants";

type Ground = (x: number, z: number) => number;
type RGB = [number, number, number];
type P3 = [number, number, number];

const CHUNK = 250;
const ROOF_PITCH = Math.tan((22 * Math.PI) / 180); // Davos roofs are low: snow stays on as insulation
const STOREY = 3.0;
const BAY = 3.2; // one window bay along a facade (m)

/** Facade atlas: ROWS styles stacked vertically, each two bays wide (u: one bay = 0.5). */
const ROWS = 20;
const ROW_PX = 128;
const ATLAS_W = 512;
const R = {
  PLAIN: 0, WIN_GREEN: 1, WIN_BROWN: 2, WIN_MODERN: 3, RIBBON: 4, TIMBER: 5, STONE_BASE: 6, GROUND_RES: 7,
  SHOP: 8, HOTEL: 9, METAL: 10, CHURCH: 11, RAIL_WOOD: 12, RAIL_GLASS: 13, TIMBER_PLAIN: 14, SHOP_AWNING: 15,
  RAIL_WHITE: 16, WIN_BERMUDA: 17, VENUE: 18, GOLD: 19,
} as const;
/** v range of an atlas row, inset a couple of pixels so neighbouring rows don't bleed in. */
const rowV = (r: number): [number, number] => [1 - (r + 1) / ROWS + 2 / (ROWS * ROW_PX), 1 - r / ROWS - 2 / (ROWS * ROW_PX)];

/** Roof atlas rows: standing-seam metal (grey, oxide red), slate courses, flat-roof gravel. */
const ROOF_ROWS = 5;
const RR = { SEAM_GREY: 0, SEAM_RED: 1, SLATE: 2, GRAVEL: 3, LIME: 4 } as const;
const roofV = (r: number): [number, number] => [1 - (r + 1) / ROOF_ROWS + 0.01, 1 - r / ROOF_ROWS - 0.01];

/** Plaster colours of the town (multiplied into the white plaster of the atlas). */
const PLASTER: RGB[] = [
  [1, 1, 0.98], [0.99, 0.97, 0.92], [0.98, 0.93, 0.8], [0.95, 0.95, 0.94], [0.99, 0.92, 0.86], [0.93, 0.9, 0.84],
  [0.97, 0.89, 0.85], [0.9, 0.94, 0.9], [1, 0.95, 0.82], [0.9, 0.9, 0.92], [0.97, 0.96, 0.9], [0.99, 0.99, 0.97],
];
const WHITE: RGB = [1, 1, 1];
/** Bermuda's painted walls: pinks, corals, lemon, sea greens and blues. */
const PASTEL: RGB[] = [
  [0.98, 0.74, 0.72], [0.99, 0.83, 0.68], [0.99, 0.91, 0.67], [0.75, 0.89, 0.8], [0.7, 0.86, 0.92], [0.98, 0.95, 0.88], [0.95, 0.66, 0.6], [0.86, 0.8, 0.93],
  [0.99, 0.8, 0.82], [0.83, 0.92, 0.74], [1, 0.97, 0.93], [0.97, 0.86, 0.55], [0.62, 0.8, 0.82], [0.93, 0.76, 0.58],
];
/** Quiet colours for the fronts of Annual Meeting houses (names in plain type, no logos). */
const VENUE_TINT: RGB[] = [[0.16, 0.24, 0.36], [0.1, 0.33, 0.33], [0.36, 0.17, 0.2], [0.2, 0.2, 0.23], [0.24, 0.33, 0.2], [0.4, 0.28, 0.14], [0.28, 0.2, 0.36]];
const HUB_ROOF: RGB = [0.0, 0.55, 0.47]; // the Emerald City stone: Hub Culture pavilions read from the slopes
const WAYS: Record<string, RGB> = {
  motorway: [0.22, 0.22, 0.23], trunk: [0.22, 0.22, 0.23], primary: [0.24, 0.24, 0.25], secondary: [0.25, 0.25, 0.26],
  tertiary: [0.27, 0.27, 0.28], unclassified: [0.29, 0.29, 0.3], residential: [0.29, 0.29, 0.3], living_street: [0.33, 0.32, 0.31],
  service: [0.32, 0.32, 0.32], pier: [0.56, 0.47, 0.37], pedestrian: [0.58, 0.55, 0.5], footway: [0.6, 0.56, 0.48], path: [0.5, 0.49, 0.4],
  steps: [0.55, 0.53, 0.5], cycleway: [0.42, 0.35, 0.34], track: [0.47, 0.46, 0.37],
};
/** Streets that get pavements and street lamps. */
const URBAN = new Set(["primary", "secondary", "tertiary", "residential", "living_street", "unclassified"]);
const LIT = new Set(["primary", "secondary", "tertiary", "pedestrian", "living_street"]);
const PAVEMENT: RGB = [0.56, 0.55, 0.53];
/** In winter, ploughed roads show wet asphalt, side streets some snow, and paths are trodden white. */
const TRODDEN: RGB = [0.72, 0.75, 0.8];
const snowed = (c: string): number => (["footway", "path", "steps", "track", "cycleway", "pedestrian"].includes(c) ? 0.92 : ["residential", "service", "living_street", "unclassified"].includes(c) ? 0.38 : 0.06);
const under = (c: RGB, k: number): RGB => c.map((v, i) => v * (1 - k) + TRODDEN[i]! * k) as RGB;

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
        case R.RAIL_WHITE:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#8d9a98", 0.9);
            for (let x = 0; x < ATLAS_W; x += 20) p.rect(x, y, 9, ROW_PX, "#f6f4ee", 0.6);
            p.rect(0, y, ATLAS_W, 16, "#ffffff", 0.55);
            p.rect(0, y + ROW_PX - 14, ATLAS_W, 14, "#f2f0ea", 0.6);
          }
          break;
        case R.WIN_BERMUDA:
          if (bay === 0) {
            p.rect(0, y, ATLAS_W, ROW_PX, "#ffffff", 0.95);
            p.noise(0, y, ATLAS_W, ROW_PX, 700, 0.2, 0.05, 37);
          }
          // Tall sash with louvred shutters and white surrounds.
          p.rect(x0 + 82, y + 14, 92, 92, "#ffffff", 0.7);
          paintWindow(p, x0 + 96, y + 24, 64, 74, { frame: "#fbfaf5", shutters: bay ? "#2c5a4c" : "#31576b", lit, curtain: bay === 0 });
          break;
        case R.VENUE:
          // A dressed house front: full-height glass between plain panels, lit from inside.
          if (bay === 0) p.rect(0, y, ATLAS_W, ROW_PX, "#e8e8ea", 0.5);
          {
            const glass = p.ctx.createLinearGradient(0, y + 20, 0, y + ROW_PX);
            glass.addColorStop(0, "#9fb1bd");
            glass.addColorStop(1, "#28323c");
            const warmth = p.ctx.createLinearGradient(0, y + 20, 0, y + ROW_PX);
            warmth.addColorStop(0, "#fff3dd");
            warmth.addColorStop(1, "#efc48c");
            p.rect(x0 + 34, y + 20, 188, ROW_PX - 26, glass, 0.04, 0, warmth);
            for (const k of [34, 94, 158, 218]) p.rect(x0 + k, y + 20, 4, ROW_PX - 26, "#2a2d31", 0.4, 0.4);
          }
          break;
        case R.GOLD:
          // The AlpenGold: windows set in a woven shell of golden panels.
          if (bay === 0) p.rect(0, y, ATLAS_W, ROW_PX, "#9a7a42", 0.5, 0.15);
          paintWindow(p, x0 + 60, y + 22, 136, 78, { frame: "#3d3a36", lit, curtain: bay === 0, sill: false });
          for (let k = 0; k < 4; k++) {
            const g = p.ctx.createLinearGradient(x0 + k * 64, 0, x0 + k * 64 + 64, 0);
            g.addColorStop(0, "#f0c878");
            g.addColorStop(1, "#cf9d4c");
            if ((k + bay) % 2) p.rect(x0 + k * 64, y, 62, 24, g, 0.4, 0.25);
            else p.rect(x0 + k * 64, y + 100, 62, 28, g, 0.4, 0.25);
          }
          p.rect(x0, y, 46, ROW_PX, "#e2b55f", 0.4, 0.25);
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
function roofAtlas(scene: Scene, winter: boolean) {
  const p = new Painter(scene, "town-roof", 512, ROOF_ROWS * ROW_PX);
  for (let row = 0; row < ROOF_ROWS; row++) {
    const y = row * ROW_PX;
    if (winter && row !== RR.LIME) {
      // Snow lying on the roof, thinner towards the eaves (the bottom of the row), where the metal shows.
      p.rect(0, y, 512, ROW_PX, "#dfe5ec", 0.9);
      if (row === RR.GRAVEL) continue; // flat roofs take a single sample
      p.noise(0, y, 512, ROW_PX, 500, 0.05, 0.05, 47 + row);
      for (let x = 0; x < 512; x += 32) p.rect(x, y, 2, ROW_PX, "rgba(90,105,125,0.16)", 0.85);
      for (let x = 0; x < 512; x += 8) {
        const bare = 5 + 5 * hash(row * 97 + x) + 4 * Math.sin(x / 40);
        p.rect(x, y + ROW_PX - bare, 8, bare, row === RR.SEAM_RED ? "#7a4636" : "#5b6065", 0.5, 0.4);
      }
    } else if (row === RR.SEAM_GREY || row === RR.SEAM_RED) {
      p.rect(0, y, 512, ROW_PX, row === RR.SEAM_GREY ? "#6c7175" : "#7a4636", 0.45, 0.55);
      for (let x = 0; x < 512; x += 32) {
        p.rect(x, y, 3, ROW_PX, row === RR.SEAM_GREY ? "#9aa0a4" : "#9a6050", 0.35, 0.6);
        p.rect(x + 3, y, 2, ROW_PX, "rgba(0,0,0,0.35)", 0.5, 0.5);
      }
    } else if (row === RR.SLATE) {
      p.rect(0, y, 512, ROW_PX, "#4a4d52", 0.75);
      for (let x = 0; x < 512; x += 21) p.rect(x, y, 3, ROW_PX, "rgba(0,0,0,0.45)", 0.8);
      p.noise(0, y, 512, ROW_PX, 900, 0.12, 0.2, 41);
    } else if (row === RR.LIME) {
      // Whitewashed limestone slate, laid in steps that slow the rain on its way to the tank.
      p.rect(0, y, 512, ROW_PX, "#f7f6f1", 0.9);
      p.noise(0, y, 512, ROW_PX, 700, 0.1, 0.05, 43);
      for (let k = 0; k < 8; k++) {
        p.rect(0, y + k * 16, 512, 3, "rgba(70,80,90,0.38)", 0.95);
        p.rect(0, y + k * 16 + 3, 512, 3, "#ffffff", 0.85);
      }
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
  balconies: "none" | "wood" | "glass" | "white";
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

function addBuilding(b: OsmBuilding, kind: Archetype, ground: Ground, walls: Builder, roofs: Builder, s: Style, tropical: boolean) {
  let ring = b.ring;
  if (signedArea(ring) < 0) ring = [...ring].reverse(); // counter-clockwise, so edge normals point out
  const gs = ring.map(([x, z]) => ground(x, z));
  const minG = Math.min(...gs), maxG = Math.max(...gs);
  const base = minG - 0.6; // into the slope, so no gap shows on the downhill side
  // On a slope the downhill side shows a storey or so more (capped, so hillside houses don't become
  // towers), but the uphill side always clears the ground: no roof disappears into the hill.
  const top = Math.max(minG + b.h + Math.min(maxG - minG, tropical ? 1 : 3), maxG + 2.7);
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
      const rail = RAIL[s.balconies];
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
  if (s.roofRow === RR.LIME) limeRoof(ring, box, rectangular, b.roof === "flat", top, walls, roofs, b.id);
  else if (b.roof === "pitched" && rectangular) {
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
    const th = b.h + (tropical ? 6 : 14), spire = tropical ? 3.2 : 11;
    slab(walls, [tx, minG + th / 2, tz], box.ux, box.uz, tw, tw, th / 2, R.CHURCH, s.tint);
    const apex: P3 = [tx, minG + th + spire, tz];
    const corner = (su: number, sv: number): P3 => [tx + box.ux * su * (tw + 0.3) - box.uz * sv * (tw + 0.3), minG + th, tz + box.uz * su * (tw + 0.3) + box.ux * sv * (tw + 0.3)];
    const [svb, svt] = roofV(tropical ? RR.LIME : RR.SEAM_GREY);
    for (const [p, q] of [[corner(-1, -1), corner(1, -1)], [corner(1, -1), corner(1, 1)], [corner(1, 1), corner(-1, 1)], [corner(-1, 1), corner(-1, -1)]] as [P3, P3][]) {
      const mx = (p[0] + q[0]) / 2 - tx, mz = (p[2] + q[2]) / 2 - tz, ml = Math.hypot(mx, mz) || 1;
      roofs.face([p, q, apex], [mx / ml * 0.4, 0.9, mz / ml * 0.4], tropical ? [1, 1, 1] : [0.55, 0.72, 0.62], [[0, svb], [1, svb], [0.5, svt]]); // oxidised copper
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

const RAIL = { none: R.RAIL_GLASS, wood: R.RAIL_WOOD, glass: R.RAIL_GLASS, white: R.RAIL_WHITE } as const;

/** Bermuda: painted walls, white trim; shops and verandas in town. */
function bermudaStyle(kind: Archetype, b: OsmBuilding): Style {
  const r = (k: number) => hash(b.id + k), wall = PASTEL[Math.floor(r(1) * PASTEL.length)]!;
  const base: Style = { ground: R.WIN_BERMUDA, upper: R.WIN_BERMUDA, gable: R.PLAIN, groundH: STOREY, tint: wall, upperTint: wall, eaves: 0.35, roofRow: RR.LIME, roofTint: WHITE, balconies: r(5) < 0.3 ? "white" : "none", parapet: false };
  if (kind === "commercial") return { ...base, ground: r(8) < 0.5 ? R.SHOP : R.SHOP_AWNING, groundH: 3.8, tint: WHITE, balconies: r(5) < 0.7 ? "white" : "none" };
  if (kind === "hotel") return { ...base, balconies: "white" };
  if (kind === "shed") return { ...base, balconies: "none" };
  if (kind === "church") return { ...base, ground: R.CHURCH, upper: R.CHURCH, groundH: Math.max(b.h, 3), tint: [1, 0.98, 0.94], upperTint: [1, 0.98, 0.94], balconies: "none" };
  return base;
}

/** A white Bermuda roof: hipped over a simple plan; over any other, stepped slopes up to a low deck. */
function limeRoof(ring: [number, number][], box: ReturnType<typeof orientedBox>, simple: boolean, flat: boolean, top: number, walls: Builder, roofs: Builder, id: number) {
  const [vb, vt] = roofV(RR.LIME);
  const quad = (p: P3[], uv?: [number, number][]) => {
    const a = p[0]!, b = p[1]!, c = p[2]!;
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1);
    roofs.face(p, [nx / l, ny / l, nz / l], WHITE, uv ?? [[0, vb], [1, vb], [1, vt], [0, vt]]);
  };
  const edge = (a: P3, b: P3) => {
    const l = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
    walls.face([[a[0], a[1] - 0.28, a[2]], [b[0], b[1] - 0.28, b[2]], b, a], [(b[2] - a[2]) / l, 0, -(b[0] - a[0]) / l], WHITE, [[0, rowV(R.PLAIN)[0]], [0.1, rowV(R.PLAIN)[0]], [0.1, rowV(R.PLAIN)[1]], [0, rowV(R.PLAIN)[1]]]);
  };
  if (simple && !flat) {
    const hu = box.hu + 0.35, hv = box.hv + 0.35, rise = Math.min(hv * 0.62, 4.2), run = Math.min(hv, hu * 0.96);
    const P = (u: number, v: number, y: number): P3 => [box.cx + box.ux * u - box.uz * v, y, box.cz + box.uz * u + box.ux * v];
    const A = P(-hu, -hv, top), B = P(hu, -hv, top), C = P(hu, hv, top), D = P(-hu, hv, top), E = P(-hu + run, 0, top + rise), F = P(hu - run, 0, top + rise);
    quad([A, B, F, E]);
    quad([C, D, E, F]);
    quad([B, C, F], [[0, vb], [1, vb], [0.5, vt]]);
    quad([D, A, E], [[0, vb], [1, vb], [0.5, vt]]);
    for (const [a, b] of [[A, B], [B, C], [C, D], [D, A]] as [P3, P3][]) edge(a, b);
    // The chimney every old cottage has.
    if (hash(id + 91) < 0.55 && hu > 4) {
      const c = P(hu * (hash(id + 92) < 0.5 ? 0.62 : -0.62), 0, top + rise * 0.75);
      slab(walls, c, box.ux, box.uz, 0.42, 0.55, 1.3, R.PLAIN, WHITE);
    }
    return;
  }
  // Offset the outline inwards for the slope; fall back to a flat roof where it would cross itself.
  const n = ring.length, d = flat ? 0.5 : Math.min(2.2, box.hv * 0.45), rise = flat ? 0.25 : d * 0.55;
  const inner = ring.map((p, i): [number, number] => {
    const a = ring[(i + n - 1) % n]!, c = ring[(i + 1) % n]!;
    const l1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, l2 = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1;
    const n1 = [-(p[1] - a[1]) / l1, (p[0] - a[0]) / l1], n2 = [-(c[1] - p[1]) / l2, (c[0] - p[0]) / l2];
    const k = 1 + n1[0]! * n2[0]! + n1[1]! * n2[1]!, m = Math.min(d / Math.max(k, 0.35), d * 1.6);
    return [p[0] + (n1[0]! + n2[0]!) * m, p[1] + (n1[1]! + n2[1]!) * m];
  });
  const good = ring.every((p, i) => {
    const c = ring[(i + 1) % n]!, q = inner[i]!, e = inner[(i + 1) % n]!;
    return (c[0] - p[0]) * (e[0] - q[0]) + (c[1] - p[1]) * (e[1] - q[1]) > 0;
  }) && polygonArea(inner) < polygonArea(ring);
  const deck = good ? inner : ring, deckY = top + (good ? rise : 0.05);
  ring.forEach((p, i) => {
    const c = ring[(i + 1) % n]!, a: P3 = [p[0], top, p[1]], b: P3 = [c[0], top, c[1]];
    edge(a, b);
    if (good) quad([a, b, [inner[(i + 1) % n]![0], deckY, inner[(i + 1) % n]![1]], [inner[i]![0], deckY, inner[i]![1]]]);
  });
  const idx = deck.map(([x, z]) => roofs.vertex(x, deckY, z, [0, 1, 0], WHITE, 0.13, vb + (vt - vb) * 0.03));
  for (const t of earcut(deck.flat())) roofs.indices.push(idx[t]!);
}

/** Buildings everyone in Davos knows, dressed as themselves. */
const LANDMARKS: [RegExp, Partial<Style>][] = [
  [/^AlpenGold/, { ground: R.VENUE, upper: R.GOLD, tint: [0.9, 0.78, 0.5], upperTint: WHITE, balconies: "none" }],
  [/^Grandhotel Belv/, { ground: R.WIN_MODERN, upper: R.HOTEL, tint: [1, 0.97, 0.88], upperTint: [1, 0.97, 0.88], balconies: "white" }],
  [/^(Berghotel )?Schatzalp/, { upper: R.HOTEL, tint: [1, 1, 0.98], upperTint: [1, 1, 0.98], balconies: "white" }],
  [/^Kirchner Museum/, { ground: R.RIBBON, upper: R.RIBBON, tint: [0.72, 0.73, 0.73], upperTint: [0.8, 0.82, 0.83], balconies: "none" }],
  [/^(Kongresszentrum)/, { ground: R.VENUE, upper: R.RIBBON, tint: [0.72, 0.62, 0.46], upperTint: [0.93, 0.86, 0.74], balconies: "none" }],
  [/^Eisstadion/, { ground: R.VENUE, upper: R.TIMBER_PLAIN, tint: [0.7, 0.55, 0.38], upperTint: [1, 0.86, 0.66], balconies: "none" }],
];

interface Front {
  a: [number, number];
  c: [number, number];
  /** Pavement level in front of it. */
  y: number;
  top: number;
}

/**
 * A surveyed building: every wall to its real height, storeys counted from the street, gables following
 * the roof, and the roof planes themselves with their eaves, plus chimneys and rooftop plant.
 */
function addMeasured(b: OsmBuilding, kind: Archetype, ground: Ground, street: number, walls: Builder, roofs: Builder, s: Style) {
  const m = b.m!, [ox, oy, oz] = m.o, storey0 = STOREY * (0.98 + 0.08 * hash(b.id + 5)), bay = BAY * (0.92 + 0.2 * hash(b.id + 3));
  const groundTop = street + s.groundH;
  const tops = m.w.filter((w) => Math.hypot(w[2]! - w[0]!, w[3]! - w[1]!) > 25).map((w) => Math.min(w[4]!, w[5]!) / 10 + oy).sort((x, y) => x - y);
  const eave = tops.length ? tops[Math.floor(tops.length / 2)]! : street + b.h;
  // Whole storeys between the shopfront and the eaves.
  const span = eave - groundTop, storey = span > 1.8 ? span / Math.max(1, Math.round(span / storey0)) : storey0;
  let run = 0, best: { len: number; a: [number, number]; c: [number, number]; top: number; g: number } | null = null;
  for (const w of m.w) {
    const a: [number, number] = [w[0]! / 10 + ox, w[1]! / 10 + oz], c: [number, number] = [w[2]! / 10 + ox, w[3]! / 10 + oz];
    const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (len < 0.2) continue;
    const ya = w[4]! / 10 + oy, yc = w[5]! / 10 + oy, flat = Math.min(ya, yc);
    const ga = ground(a[0], a[1]), gc = ground(c[0], c[1]);
    const base = w.length > 6 ? w[6]! / 10 + oy - 0.2 : Math.min(ga, gc) - 0.6;
    const n: P3 = [(c[1] - a[1]) / len, 0, -(c[0] - a[0]) / len];
    const u0 = run / bay / 2, u1 = (run + len) / bay / 2;
    run += Math.max(1, Math.round(len / bay)) * bay;
    const windows = len > 1.8;
    // From the first floor line at or under the base, up to the eaves.
    const k0 = base < street - 0.8 ? -Math.ceil((street - base) / storey) : 0;
    for (let k = k0; ; k++) {
      const y0 = k < 0 ? street + k * storey : k === 0 ? street : groundTop + (k - 1) * storey;
      const y1 = k < 0 ? street + (k + 1) * storey : groundTop + k * storey;
      if (y0 >= flat - 0.05) break;
      if (y1 <= base) continue;
      const lo = k === k0 ? Math.min(y0, base) : Math.max(y0, base), hi = Math.min(y1, flat);
      const cut = hi - Math.max(y0, base) < (y1 - y0) * 0.72;
      const row = !windows ? (s.upper === R.TIMBER && k > 0 ? R.TIMBER_PLAIN : R.PLAIN) : k < 0 ? (cut ? R.PLAIN : R.STONE_BASE) : k === 0 ? (cut ? R.PLAIN : s.ground) : cut ? s.gable : s.upper;
      const tint = k <= 0 ? (k < 0 ? s.upperTint : s.tint) : s.upperTint;
      strip(walls, a, c, lo, hi, n, row, !windows || row === R.PLAIN ? s.upperTint : tint, u0, u1);
    }
    if (Math.abs(ya - yc) > 0.05) {
      const [gb, gt] = rowV(s.gable), t = Math.max(ya, yc);
      walls.face(ya > yc ? [[a[0], flat, a[1]], [c[0], flat, c[1]], [a[0], t, a[1]]] : [[a[0], flat, a[1]], [c[0], flat, c[1]], [c[0], t, c[1]]], n, s.upperTint, [[u0, gb], [u1, gb], [ya > yc ? u0 : u1, gt]]);
    }
    if (w.length === 6 && len > (best?.len ?? 6) && flat > groundTop + 2) best = { len, a, c, top: flat, g: Math.min(ga, gc) };
    // Hotels: balconies on every long front; others on their longest.
    if (kind === "hotel" && w.length === 6 && len > 9 && s.balconies !== "none") balconies(a, c, len, 0.92, 1.6, groundTop, storey, flat, s, walls);
  }
  if (best && kind !== "hotel" && s.balconies !== "none") balconies(best.a, best.c, best.len, 0.62, 1.25, groundTop, storey, best.top, s, walls);

  const [rvb, rvt] = roofV(s.roofRow), [gvb, gvt] = roofV(RR.GRAVEL);
  const corners = new Map<string, number>();
  const key = (x: number, z: number, y: number) => `${Math.round(x / 3)},${Math.round(z / 3)},${Math.round(y / 4)}`;
  for (const f of m.r) for (let i = 0; i < f[0]!.length; i += 3) corners.set(key(f[0]![i]!, f[0]![i + 1]!, f[0]![i + 2]!), (corners.get(key(f[0]![i]!, f[0]![i + 1]!, f[0]![i + 2]!)) ?? 0) + 1);
  let ridge: P3 | null = null, deck: { x: number; z: number; y: number; area: number } | null = null;
  for (const f of m.r) {
    const xz: number[] = [], ys: number[] = [], holes: number[] = [];
    f.forEach((ring, k) => {
      if (k) holes.push(xz.length / 2);
      for (let i = 0; i < ring.length; i += 3) {
        xz.push(ring[i]! / 10 + ox, ring[i + 1]! / 10 + oz);
        ys.push(ring[i + 2]! / 10 + oy);
      }
    });
    const tris = earcut(xz, holes);
    if (!tris.length) continue;
    // The plane's normal, from its largest triangle.
    let N: P3 = [0, 1, 0], big = 0;
    for (let i = 0; i < tris.length; i += 3) {
      const [p, q, r] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
      const e1 = [xz[q * 2]! - xz[p * 2]!, ys[q]! - ys[p]!, xz[q * 2 + 1]! - xz[p * 2 + 1]!], e2 = [xz[r * 2]! - xz[p * 2]!, ys[r]! - ys[p]!, xz[r * 2 + 1]! - xz[p * 2 + 1]!];
      const nx = e1[1]! * e2[2]! - e1[2]! * e2[1]!, ny = e1[2]! * e2[0]! - e1[0]! * e2[2]!, nz = e1[0]! * e2[1]! - e1[1]! * e2[0]!, l = Math.hypot(nx, ny, nz);
      if (l > big) (big = l), (N = [nx / l, ny / l, nz / l]);
    }
    if (N[1] < 0) N = [-N[0], -N[1], -N[2]];
    const slope = Math.hypot(N[0], N[2]), pitched = slope > 0.1;
    // Seams run down the slope; flat roofs take the gravel.
    const dx = pitched ? N[0] / slope : 1, dz = pitched ? N[2] / slope : 0;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < ys.length; i++) (lo = Math.min(lo, xz[i * 2]! * dx + xz[i * 2 + 1]! * dz)), (hi = Math.max(hi, xz[i * 2]! * dx + xz[i * 2 + 1]! * dz));
    const idx = ys.map((y, i) => {
      const x = xz[i * 2]!, z = xz[i * 2 + 1]!, down = (x * dx + z * dz - lo) / Math.max(hi - lo, 0.1);
      return roofs.vertex(x, y, z, N, s.roofTint, pitched ? (x * -dz + z * dx) / 4 : 0.13, pitched ? rvt - (rvt - rvb) * down : (gvb + gvt) / 2);
    });
    for (const t of tris) roofs.indices.push(idx[t]!);
    ys.forEach((y, i) => {
      if (pitched && (!ridge || y > ridge[1])) ridge = [xz[i * 2]!, y, xz[i * 2 + 1]!];
    });
    if (!pitched && (!deck || big > deck.area)) {
      const [p, q, r] = [tris[0]!, tris[1]!, tris[2]!];
      deck = { x: (xz[p * 2]! + xz[q * 2]! + xz[r * 2]!) / 3, z: (xz[p * 2 + 1]! + xz[q * 2 + 1]! + xz[r * 2 + 1]!) / 3, y: ys[p]!, area: big };
    }
    // Eaves and verges: a fascia along every edge no other roof plane shares.
    const ring = f[0]!, cnt = ring.length / 3, [pb, pt] = rowV(kind === "chalet" ? R.TIMBER_PLAIN : R.PLAIN);
    for (let i = 0; i < cnt; i++) {
      const j = (i + 1) % cnt, A = i * 3, B = j * 3;
      if ((corners.get(key(ring[A]!, ring[A + 1]!, ring[A + 2]!)) ?? 0) > 1 && (corners.get(key(ring[B]!, ring[B + 1]!, ring[B + 2]!)) ?? 0) > 1) continue;
      const ax = ring[A]! / 10 + ox, az = ring[A + 1]! / 10 + oz, ay = ring[A + 2]! / 10 + oy, bx = ring[B]! / 10 + ox, bz = ring[B + 1]! / 10 + oz, by = ring[B + 2]! / 10 + oy;
      const l = Math.hypot(bx - ax, bz - az);
      if (l < 0.4) continue;
      const d = pitched ? 0.28 : 0.45;
      walls.face([[ax, ay - d, az], [bx, by - d, bz], [bx, by + (pitched ? 0 : 0.12), bz], [ax, ay + (pitched ? 0 : 0.12), az]], [(bz - az) / l, 0, -(bx - ax) / l], kind === "chalet" ? WHITE : pitched ? [0.55, 0.53, 0.5] : [0.82, 0.82, 0.8], [[0, pb], [l / 6.4, pb], [l / 6.4, pt], [0, pt]]);
    }
  }
  const cx = b.ring.reduce((t, p) => t + p[0], 0) / b.ring.length, cz = b.ring.reduce((t, p) => t + p[1], 0) / b.ring.length;
  const box = orientedBox(b.ring);
  if (ridge && kind !== "church" && kind !== "shed") {
    const [rx, ry, rz] = ridge as P3, k = 0.25 + 0.4 * hash(b.id + 93);
    slab(walls, [rx + (cx - rx) * k, ry - 0.1, rz + (cz - rz) * k], box.ux, box.uz, 0.4, 0.55, 1, R.PLAIN, [0.8, 0.76, 0.7]);
  } else if (deck && (deck as { area: number }).area > 60 && b.h > 7) {
    const d = deck as { x: number; z: number; y: number };
    slab(walls, [d.x, d.y + 1, d.z], box.ux, box.uz, 1.7, 1.4, 1, R.METAL, WHITE); // lift and plant housing
  }
}

function balconies(a: [number, number], c: [number, number], len: number, share: number, depth: number, groundTop: number, storey: number, top: number, s: Style, walls: Builder) {
  const ux = (c[0] - a[0]) / len, uz = (c[1] - a[1]) / len, nx = uz, nz = -ux, span = len * share;
  const cx = a[0] + (ux * len) / 2 + (nx * depth) / 2, cz = a[1] + (uz * len) / 2 + (nz * depth) / 2, rail = RAIL[s.balconies];
  for (let fy = groundTop; fy + 2 < top; fy += storey) {
    slab(walls, [cx, fy + 0.09, cz], ux, uz, span / 2, depth / 2, 0.09, R.PLAIN, WHITE);
    const f0: [number, number] = [cx - (ux * span) / 2 + (nx * depth) / 2, cz - (uz * span) / 2 + (nz * depth) / 2], f1: [number, number] = [f0[0] + ux * span, f0[1] + uz * span];
    const w0: [number, number] = [f0[0] - nx * depth, f0[1] - nz * depth], w1: [number, number] = [f1[0] - nx * depth, f1[1] - nz * depth];
    strip(walls, f0, f1, fy + 0.18, fy + 1.15, [nx, 0, nz], rail, WHITE, 0, span / BAY / 2);
    strip(walls, w0, f0, fy + 0.18, fy + 1.15, [-ux, 0, -uz], rail, WHITE, 0, depth / BAY / 2);
    strip(walls, f1, w1, fy + 0.18, fy + 1.15, [ux, 0, uz], rail, WHITE, 0, depth / BAY / 2);
  }
}

/** Far-off stand-in: walls and roof in plain colour (hidden wherever the detailed one is built). */
function addMassing(b: OsmBuilding, ground: Ground, out: Builder, tropical: boolean, winter: boolean) {
  const n = b.ring.length;
  let cx = 0, cz = 0;
  for (const p of b.ring) (cx += p[0] / n), (cz += p[1] / n);
  const gs = b.ring.map(([x, z]) => ground(x, z)), minG = Math.min(...gs), maxG = Math.max(...gs);
  const top = (b.m ? minG + b.h : Math.max(minG + b.h + Math.min(maxG - minG, tropical ? 1 : 3), maxG + 2.7)), base = minG - 3;
  const wall: RGB = tropical ? PASTEL[Math.floor(hash(b.id + 1) * PASTEL.length)]! : b.h < 9 && b.roof === "pitched" && polygonArea(b.ring) < 260 ? [0.36, 0.27, 0.2] : PLASTER[Math.floor(hash(b.id + 1) * PLASTER.length)]!;
  const w = wall.map((v) => v * (tropical ? 0.9 : 0.7)) as RGB, roof: RGB = tropical ? [0.95, 0.95, 0.93] : winter ? [0.8, 0.84, 0.89] : b.roof === "flat" ? [0.5, 0.49, 0.47] : [0.36, 0.37, 0.39];
  const q = b.ring.map(([x, z]): [number, number] => [cx + (x - cx), cz + (z - cz)]);
  q.forEach((a, i) => {
    const c = q[(i + 1) % n]!, l = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (l > 0.5) out.face([[a[0], base, a[1]], [c[0], base, c[1]], [c[0], top, c[1]], [a[0], top, a[1]]], [(c[1] - a[1]) / l, 0, -(c[0] - a[0]) / l], w);
  });
  if (b.m) {
    // The surveyed roof keeps the skyline true.
    for (const f of b.m.r) {
      const r = f[0]!, xz: number[] = [];
      for (let i = 0; i < r.length; i += 3) xz.push(cx + (r[i]! / 10 + b.m.o[0] - cx), cz + (r[i + 1]! / 10 + b.m.o[2] - cz));
      const idx = xz.filter((_, i) => i % 2 === 0).map((x, i) => out.vertex(x, r[i * 3 + 2]! / 10 + b.m!.o[1], xz[i * 2 + 1]!, [0, 1, 0], roof));
      for (const t of earcut(xz)) out.indices.push(idx[t]!);
    }
    return;
  }
  const lift = b.roof === "pitched" ? 1.4 : 0;
  if (n <= 6 && lift) q.forEach((a, i) => {
    const c = q[(i + 1) % n]!;
    out.face([[a[0], top, a[1]], [c[0], top, c[1]], [cx, top + lift, cz]], [0, 1, 0], roof);
  });
  else {
    const idx = q.map(([x, z]) => out.vertex(x, top, z, [0, 1, 0], roof));
    for (const t of earcut(q.flat())) out.indices.push(idx[t]!);
  }
}

/** A ribbon along a polyline, draped on the ground. */
function addWay(out: Builder, pts: [number, number][], width: number, colour: [number, number, number], lift: number, ground: Ground, step: number, side = 0, shift = 0) {
  // Densify, so the ribbon follows the terrain between OSM nodes.
  const dense: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, z0] = pts[i]!, [x1, z1] = pts[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / step));
    for (let k = 0; k < n; k++) dense.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
  }
  dense.push(pts[pts.length - 1]!);
  if (dense.length < 2) return;
  const half = width / 2, cols = side ? 1 : Math.max(1, Math.ceil(width / 2.2));
  let prev: number[] = [];
  for (let i = 0; i < dense.length; i++) {
    const a = dense[Math.max(0, i - 1)]!, b = dense[Math.min(dense.length - 1, i + 1)]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len, nz = (b[0] - a[0]) / len;
    const [x, z] = dense[i]!;
    const row = Array.from({ length: cols + 1 }, (_, k) => {
      const off = shift + half - (k / cols) * width, px = x + nx * off, pz = z + nz * off;
      return out.vertex(px, ground(px, pz) + lift, pz, [0, 1, 0], colour);
    });
    if (prev.length) for (let k = 0; k < cols; k++) out.indices.push(prev[k]!, prev[k + 1]!, row[k]!, row[k]!, prev[k + 1]!, row[k + 1]!);
    prev = row;
    if (side) {
      // The deck's own thickness, for piers and bridges.
      const p = dense[i - 1];
      if (p) for (const s of [half, -half]) {
        const [px, pz] = [p[0] + nx * s, p[1] + nz * s], [qx, qz] = [x + nx * s, z + nz * s], y0 = ground(px, pz) + lift, y1 = ground(qx, qz) + lift;
        out.face([[px, y0 - side, pz], [qx, y1 - side, qz], [qx, y1, qz], [px, y0, pz]], [nx * Math.sign(s), 0, nz * Math.sign(s)], colour);
      }
    }
  }
}

export interface TownOptions {
  /** Which kind of town: Alpine or Bermudian. */
  style: "alpine" | "tropical";
  /** Snow on roofs, pavements and paths. */
  winter?: boolean;
  /** Ground where the town plants nothing: middle and radius. */
  keepClear?: [number, number, number][];
  venues?: Venue[];
  /** Sea level: streets and piers over water stand above it. */
  sea?: number | null;
  tiles?: TileGround | null;
  plants?: Plants | null;
  /** Radius of full detail, of plain massing, and of planting (m). */
  near: number;
  far: number;
  planting: number;
  adopt: (m: AbstractMesh[]) => void;
  release: (m: AbstractMesh[]) => void;
}

export interface Town {
  update(x: number, z: number, budgetMs?: number): void;
  /** Build what stands around a point now, before someone arrives there. */
  preload(x: number, z: number): void;
  /** Venues found in the town, with where to stand in front of them. */
  venues(): { venue: Venue; x: number; z: number; yaw: number }[];
  /** Where to stand to see a building, by its id in the town data. */
  outside(id: number): { x: number; z: number; yaw: number } | null;
}

type Road = OsmTown["roads"][number];
interface Chunk {
  x: number;
  z: number;
  buildings: OsmBuilding[];
  roads: Road[];
  rail: [number, number][][];
  rivers: { w: number; p: [number, number][] }[];
  pools: [number, number][][];
  piers: [number, number][][];
  meshes: Mesh[] | null;
  planted: boolean;
}

export function buildTown(scene: Scene, town: OsmTown, ground: Ground, o: TownOptions): Town {
  const tropical = o.style === "tropical", sea = o.sea ?? null;
  const chunks = new Map<string, Chunk>();
  const chunk = (x: number, z: number) => {
    const i = Math.floor(x / CHUNK), j = Math.floor(z / CHUNK), key = `${i},${j}`;
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = { x: (i + 0.5) * CHUNK, z: (j + 0.5) * CHUNK, buildings: [], roads: [], rail: [], rivers: [], pools: [], piers: [], meshes: null, planted: false }));
    return c;
  };
  /** A line cut into runs per chunk, so each street is built with the ground it lies on. */
  const cut = (p: [number, number][], to: (c: Chunk, run: [number, number][]) => void) => {
    const pts: [number, number][] = [];
    for (let i = 0; i < p.length - 1; i++) {
      const [x0, z0] = p[i]!, [x1, z1] = p[i + 1]!, n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 60));
      for (let k = 0; k < n; k++) pts.push([x0 + ((x1 - x0) * k) / n, z0 + ((z1 - z0) * k) / n]);
    }
    pts.push(p[p.length - 1]!);
    let run: [number, number][] = [pts[0]!], cur: Chunk | null = null;
    for (let i = 1; i < pts.length; i++) {
      const c = chunk((pts[i - 1]![0] + pts[i]![0]) / 2, (pts[i - 1]![1] + pts[i]![1]) / 2);
      if (cur && c !== cur) {
        to(cur, run);
        run = [pts[i - 1]!];
      }
      cur = c;
      run.push(pts[i]!);
    }
    if (cur && run.length > 1) to(cur, run);
  };
  for (const b of town.buildings) chunk(b.ring[0]![0], b.ring[0]![1]).buildings.push(b);
  for (const r of town.roads) if (r.p.length > 1) cut(r.p, (c, p) => c.roads.push({ ...r, p }));
  for (const l of town.rail) if (l.length > 1) cut(l, (c, p) => c.rail.push(p));
  for (const r of town.rivers) if (r.p.length > 1) cut(r.p, (c, p) => c.rivers.push({ w: r.w, p }));
  for (const p of town.pools ?? []) chunk(p[0]![0], p[0]![1]).pools.push(p);
  for (const p of town.piers ?? []) chunk(p[0]![0], p[0]![1]).piers.push(p);
  if (o.tiles && o.plants) {
    // Woods and open land away from any street need planting too.
    const { origin, cell, n, index } = o.tiles.t, side = cell * n;
    for (const [i, j] of index) for (let x = 1; x < side; x += CHUNK / 2) for (let z = 1; z < side; z += CHUNK / 2) chunk(origin[0] + i * side + x, origin[1] + j * side + z);
  }

  const near = density(town.buildings);
  const hosts = matchVenues(town.buildings, o.venues ?? []);
  // Streets by 25 m cell, to know which way a building faces and where its street level is.
  const STREET = 25, streets = new Map<string, [number, number][]>();
  const named = new Set(["primary", "secondary", "tertiary", "residential", "unclassified", "living_street", "pedestrian"]);
  for (const c of chunks.values())
    for (const r of c.roads) {
      if (!named.has(r.c)) continue;
      for (let i = 0; i < r.p.length - 1; i++) {
        const [x0, z0] = r.p[i]!, [x1, z1] = r.p[i + 1]!, n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 6));
        for (let k = 0; k <= n; k++) {
          const x = x0 + ((x1 - x0) * k) / n, z = z0 + ((z1 - z0) * k) / n, key = `${Math.floor(x / STREET)},${Math.floor(z / STREET)}`;
          (streets.get(key) ?? streets.set(key, []).get(key)!).push([x, z]);
        }
      }
    }
  const streetNear = (x: number, z: number): { p: [number, number]; d: number } | null => {
    let best: { p: [number, number]; d: number } | null = null;
    const i = Math.floor(x / STREET), j = Math.floor(z / STREET);
    for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) for (const p of streets.get(`${i + di},${j + dj}`) ?? []) {
      const d = Math.hypot(p[0] - x, p[1] - z);
      if (!best || d < best.d) best = { p, d };
    }
    return best;
  };
  /** The side of a building that faces its street, and pavement level there. */
  const frontOf = (b: OsmBuilding, minLen: number, open = true): Front | null => {
    const sides: [[number, number], [number, number], number][] = b.m
      ? b.m.w.filter((w) => w.length === 6).map((w) => [[w[0]! / 10 + b.m!.o[0], w[1]! / 10 + b.m!.o[2]], [w[2]! / 10 + b.m!.o[0], w[3]! / 10 + b.m!.o[2]], Math.min(w[4]!, w[5]!) / 10 + b.m!.o[1]])
      : b.ring.map((a, i) => [a, b.ring[(i + 1) % b.ring.length]!, Math.max(...b.ring.map(([x, z]) => ground(x, z))) + b.h - 1]);
    let best: Front | null = null, score = -Infinity;
    for (const [a, c, top] of sides) {
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < minLen) continue;
      const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, s = streetNear(mx, mz);
      const facing = !s ? 0.5 : ((s.p[0] - mx) * (c[1] - a[1]) - (s.p[1] - mz) * (c[0] - a[0])) / len / Math.max(s.d, 0.1);
      const fx = (c[1] - a[1]) / len, fz = -(c[0] - a[0]) / len;
      if (open && (built(mx + fx * 3, mz + fz * 3) || built(mx + fx * 7, mz + fz * 7))) continue; // a courtyard or a party wall
      const v = facing * 14 + Math.min(len, 16) * 0.6 - (s?.d ?? 60);
      if ((facing > 0.3 || !open) && v > score) (score = v), (best = { a, c, y: ground(mx + ((c[1] - a[1]) / len) * 1.5, mz - ((c[0] - a[0]) / len) * 1.5), top });
    }
    return best;
  };

  const facade = facadeAtlas(scene), roofTex = roofAtlas(scene, o.winter ?? false);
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
  const streamMat = mat("town-water", { roughness: 0.08, zOffset: -2 });
  const lampMat = mat("town-lamp", { roughness: 0.4, glow: [3, 2.4, 1.6] });
  lampMat.emissiveColor = Color3.Black();
  const farMat = mat("town-far", { roughness: 0.9 });
  const signs = o.venues?.length ? signAtlas(scene, [...hosts.values()].map((v) => v.map((x) => x.name).slice(0, 2).join("  ·  "))) : null;
  const signOf = new Map([...hosts.keys()].map((id, i) => [id, i]));

  const roadGround: Ground = sea === null ? ground : (x, z) => Math.max(ground(x, z), sea + 0.9);

  const detail = (c: Chunk): Mesh[] => {
    const walls = new Builder(), roofs = new Builder(), ways = new Builder(), decks = new Builder(), water = new Builder(), posts = new Builder(), lamps = new Builder(), boards = new Builder();
    for (const b of c.buildings) {
      const kind = archetypeOf(b, polygonArea(b.ring), near.get(b.id) ?? 0);
      let s = tropical ? bermudaStyle(kind, b) : styleOf(kind, b);
      const mark = b.name && !tropical ? LANDMARKS.find(([re]) => re.test(b.name!)) : undefined;
      if (mark) s = { ...s, ...mark[1] };
      const host = hosts.get(b.id);
      if (host && !mark) s = { ...s, ground: R.VENUE, groundH: 4, tint: VENUE_TINT[Math.floor(hash(b.id + 97) * VENUE_TINT.length)]! };
      const front = host || kind === "commercial" ? frontOf(b, 3) : null;
      const gs = b.ring.map(([x, z]) => ground(x, z)).sort((x, y) => x - y);
      const street = front?.y ?? gs[Math.floor(gs.length / 2)]!;
      if (b.m) addMeasured(b, kind, ground, street, walls, roofs, s);
      else addBuilding(b, kind, ground, walls, roofs, s, tropical);
      if (host && signs) {
        const f = frontOf(b, 5) ?? front ?? frontOf(b, 2, false);
        if (f) signs.board(boards, posts, f, signOf.get(b.id)!, street + s.groundH);
      }
    }
    for (const r of c.roads) {
      const minor = r.w < 3, bare = WAYS[r.c] ?? WAYS.residential!, colour = o.winter ? under(bare, snowed(r.c)) : bare;
      const wet = sea !== null && (r.c === "pier" || r.p.some(([x, z]) => ground(x, z) < sea + 0.3));
      if (wet) {
        addWay(decks, r.p, r.w, colour, r.c === "pier" ? 0.15 : 0.5, roadGround, 8, 0.7);
        continue;
      }
      if (URBAN.has(r.c) && !r.bridge && !(tropical && r.w < 6)) {
        const pw = tropical ? 1.2 : 1.7;
        for (const e of [1, -1]) addWay(ways, r.p, pw, o.winter ? TRODDEN : PAVEMENT, 0.13, ground, 2.6, 0, e * (r.w + pw) / 2);
      }
      addWay(ways, r.p, r.w, colour, minor ? 0.11 : 0.19, ground, minor ? 4 : 2.6);
      if (!LIT.has(r.c)) continue;
      let carry = 16, side = 1; // a street lamp every ~32 m, alternating sides
      for (let i = 0; i < r.p.length - 1; i++) {
        const [x0, z0] = r.p[i]!, [x1, z1] = r.p[i + 1]!, len = Math.hypot(x1 - x0, z1 - z0);
        if (len < 0.01) continue;
        const nx = -(z1 - z0) / len, nz = (x1 - x0) / len;
        let d = carry;
        for (; d < len; d += 32) {
          const off = r.w / 2 + 1.1, x = x0 + ((x1 - x0) * d) / len + nx * off * side, z = z0 + ((z1 - z0) * d) / len + nz * off * side, y = ground(x, z);
          for (const [h0, h1, hw, b, col] of [[0, 5, 0.07, posts, [0.12, 0.13, 0.14]], [4.95, 5.17, 0.25, lamps, [0.9, 0.88, 0.8]]] as [number, number, number, Builder, RGB][])
            for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const)
              b.face([[x + (ax - az) * hw, y + h0, z + (az + ax) * hw], [x + (ax + az) * hw, y + h0, z + (az - ax) * hw], [x + (ax + az) * hw, y + h1, z + (az - ax) * hw], [x + (ax - az) * hw, y + h1, z + (az + ax) * hw]], [ax, 0, az], col);
          side = -side;
        }
        carry = d - len;
      }
    }
    for (const l of c.rail) addWay(ways, l, 3.2, [0.34, 0.31, 0.28], 0.16, ground, 5);
    for (const r of c.rivers) addWay(water, r.p, r.w, [0.16, 0.33, 0.39], 0.06, ground, 5);
    const slabOn = (ring: [number, number][], y: number, out: Builder, col: RGB) => {
      const idx = ring.map(([x, z]) => out.vertex(x, y, z, [0, 1, 0], col));
      for (const t of earcut(ring.flat())) out.indices.push(idx[t]!);
    };
    for (const p of c.pools) {
      const y = Math.max(...p.map(([x, z]) => ground(x, z))) + 0.12;
      const mx = p.reduce((t, q) => t + q[0], 0) / p.length, mz = p.reduce((t, q) => t + q[1], 0) / p.length;
      slabOn(p.map(([x, z]): [number, number] => [mx + (x - mx) * 1.25, mz + (z - mz) * 1.25]), y, ways, [0.86, 0.84, 0.78]);
      slabOn(p, y + 0.04, water, [0.22, 0.74, 0.8]);
    }
    for (const p of c.piers) {
      const y = (sea ?? 0) + 1.2;
      slabOn(p, y, decks, [0.62, 0.6, 0.56]);
      p.forEach((a, i) => {
        const q = p[(i + 1) % p.length]!, l = Math.hypot(q[0] - a[0], q[1] - a[1]) || 1;
        decks.face([[a[0], y - 3, a[1]], [q[0], y - 3, q[1]], [q[0], y, q[1]], [a[0], y, a[1]]], [(q[1] - a[1]) / l, 0, -(q[0] - a[0]) / l], [0.5, 0.48, 0.44]);
      });
    }
    const out: Mesh[] = [], flat: Mesh[] = [];
    const key = `${Math.floor(c.x / CHUNK)},${Math.floor(c.z / CHUNK)}`;
    const add = (b: Builder, name: string, m: PBRMaterial, solid: boolean, to = out) => {
      const mesh = b.mesh(`town-${name}-${key}`, scene);
      if (!mesh) return;
      mesh.material = m;
      mesh.checkCollisions = solid; // walk along streets, not through houses
      to.push(mesh);
    };
    add(walls, "walls", wallMat, true);
    add(roofs, "roofs", roofMat, true);
    add(decks, "decks", farMat, true);
    add(posts, "posts", farMat, false);
    add(ways, "ways", wayMat, false, flat);
    add(water, "river", streamMat, false, flat);
    add(lamps, "lamps", lampMat, false, flat);
    if (signs) add(boards, "signs", signs.material, false, flat);
    o.adopt([...out, ...flat]);
    o.release(flat); // streets, water and lights don't cast shadows
    return [...out, ...flat];
  };

  // Plain massing for the distance, by square kilometre.
  const KM = 1000;
  const cells = new Map<string, { x: number; z: number; b: Map<string, OsmBuilding[]>; mesh: Mesh | null; built: boolean; index: Map<string, number[]> }>();
  const chunkKey = (x: number, z: number) => `${Math.floor(x / CHUNK)},${Math.floor(z / CHUNK)}`;
  for (const b of town.buildings) {
    const i = Math.floor(b.ring[0]![0] / KM), j = Math.floor(b.ring[0]![1] / KM), k = `${i},${j}`;
    const c = cells.get(k) ?? cells.set(k, { x: (i + 0.5) * KM, z: (j + 0.5) * KM, b: new Map(), mesh: null, built: false, index: new Map() }).get(k)!;
    const q = chunkKey(b.ring[0]![0], b.ring[0]![1]);
    (c.b.get(q) ?? c.b.set(q, []).get(q)!).push(b);
  }
  /** Leave out of a square kilometre's massing the chunks that stand there in detail. */
  const trim = (c: { mesh: Mesh | null; index: Map<string, number[]> }) => {
    if (!c.mesh) return;
    const idx: number[] = [];
    for (const [k, v] of c.index) if (!chunks.get(k)?.meshes) for (const i of v) idx.push(i);
    c.mesh.setEnabled(idx.length > 0);
    if (idx.length) c.mesh.setIndices(idx, null, true);
  };
  const cellOf = (c: Chunk) => cells.get(`${Math.floor(c.x / KM)},${Math.floor(c.z / KM)}`);

  const occupied = (c: Chunk): ((x: number, z: number) => boolean) => {
    // A 2 m raster of streets, houses and pools in and around the chunk.
    const W = CHUNK / 2, bits = new Uint8Array(W * W), x0 = c.x - CHUNK / 2, z0 = c.z - CHUNK / 2;
    const dot = (x: number, z: number, r: number) => {
      const i0 = Math.max(0, Math.floor((x - r - x0) / 2)), i1 = Math.min(W - 1, Math.floor((x + r - x0) / 2)), j0 = Math.max(0, Math.floor((z - r - z0) / 2)), j1 = Math.min(W - 1, Math.floor((z + r - z0) / 2));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bits[j * W + i] = 1;
    };
    const fill = (ring: [number, number][], grow: number) => {
      let a = Infinity, b = -Infinity, d = Infinity, e = -Infinity;
      for (const [x, z] of ring) (a = Math.min(a, x)), (b = Math.max(b, x)), (d = Math.min(d, z)), (e = Math.max(e, z));
      if (b < x0 - 3 || a > x0 + CHUNK + 3 || e < z0 - 3 || d > z0 + CHUNK + 3) return;
      for (let x = a; x <= b; x += 2) for (let z = d; z <= e; z += 2) if (inRing(ring, x, z)) dot(x, z, grow);
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length]!, n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2);
        for (let k = 0; k < n; k++) dot(p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n, grow);
      });
    };
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const q = chunks.get(`${Math.floor(c.x / CHUNK) + i},${Math.floor(c.z / CHUNK) + j}`);
      if (!q) continue;
      for (const b of q.buildings) fill(b.ring, 1);
      for (const p of q.pools) fill(p, 1.5);
      for (const r of q.roads) for (let k = 0; k < r.p.length - 1; k++) {
        const [ax, az] = r.p[k]!, [bx, bz] = r.p[k + 1]!, n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 2));
        for (let t = 0; t <= n; t++) dot(ax + ((bx - ax) * t) / n, az + ((bz - az) * t) / n, r.w / 2 + 1.2);
      }
    }
    for (const [x, z, r] of o.keepClear ?? []) dot(x, z, r);
    return (x, z) => {
      const i = Math.floor((x - x0) / 2), j = Math.floor((z - z0) / 2);
      return i < 0 || j < 0 || i >= W || j >= W || bits[j * W + i] === 1;
    };
  };

  const plantChunk = (c: Chunk) => {
    const out = new Map<PlantKind, Plant[]>(), busy = occupied(c);
    const put = (k: PlantKind, x: number, z: number, scale: number, seed: number, needFree = true) => {
      if (needFree && busy(x, z)) return;
      const y = ground(x, z);
      if (sea !== null && y < sea + 0.7) return;
      (out.get(k) ?? out.set(k, []).get(k)!).push([x, y, z, scale, hash(seed + 5) * 6.283, hash(seed + 6)]);
    };
    const x0 = c.x - CHUNK / 2, z0 = c.z - CHUNK / 2;
    // Gardens: along the walls of each house.
    for (const b of c.buildings) {
      const A = polygonArea(b.ring);
      if (A > 2500 || b.hub) continue;
      const n = b.ring.length, tries = tropical ? 3 + Math.floor(hash(b.id + 20) * 6) : 1 + Math.floor(hash(b.id + 21) * 4);
      for (let t = 0; t < tries; t++) {
        const sd = b.id + 31 + t * 7, i = Math.floor(hash(sd) * n), a = b.ring[i]!, q = b.ring[(i + 1) % n]!, len = Math.hypot(q[0] - a[0], q[1] - a[1]);
        if (len < 2) continue;
        const shrub = tropical ? t % 3 !== 0 : t % 4 === 3, along = 0.1 + 0.8 * hash(sd + 1), off = shrub ? 1.7 + hash(sd + 2) * 1.8 : 4 + 6 * hash(sd + 2);
        const x = a[0] + (q[0] - a[0]) * along + ((q[1] - a[1]) / len) * off, z = a[1] + (q[1] - a[1]) * along - ((q[0] - a[0]) / len) * off, h = hash(sd + 3);
        if (tropical) {
          if (shrub) put(h < 0.36 ? "hibiscus" : h < 0.58 ? "bougainvillea" : h < 0.78 ? "oleander" : h < 0.9 ? "hedge" : "agave", x, z, 0.8 + hash(sd + 4) * 0.6, sd);
          else put(h < 0.42 ? "palm" : h < 0.6 ? "palmetto" : h < 0.74 ? "poinciana" : h < 0.88 ? "broadleaf" : "cedar", x, z, 0.75 + hash(sd + 4) * 0.5, sd);
        } else if (shrub) put("hedge", x, z, 0.9 + hash(sd + 4) * 0.4, sd);
        else put(h < 0.48 ? "spruce" : h < 0.66 ? "larch" : "birch", x, z, 0.55 + 0.5 * hash(sd + 4), sd);
      }
    }
    if (tropical && o.tiles) {
      // Hedgerows of oleander and hibiscus along the lanes.
      for (const r of c.roads) {
        if (r.c !== "residential" && r.c !== "tertiary" && r.c !== "secondary" && r.c !== "unclassified") continue;
        for (let i = 0; i < r.p.length - 1; i++) {
          const [ax, az] = r.p[i]!, [bx, bz] = r.p[i + 1]!, len = Math.hypot(bx - ax, bz - az);
          for (let d = 2; d < len; d += 3.4) for (const side of [1, -1]) {
            const sd = ax * 7.13 + az * 3.7 + i * 17 + d * side, stretch = hash(Math.floor((ax + az + d) / 26) * 3.1 + side);
            if (stretch < 0.55 || hash(sd) < 0.2) continue;
            const off = r.w / 2 + 2.6, x = ax + ((bx - ax) * d) / len - ((bz - az) / len) * off * side, z = az + ((bz - az) * d) / len + ((bx - ax) / len) * off * side;
            put(stretch < 0.72 ? "hedge" : stretch < 0.86 ? "oleander" : stretch < 0.95 ? "hibiscus" : "bougainvillea", x, z, 0.85 + hash(sd + 9) * 0.35, sd);
          }
        }
      }
      // Woods, gardens, fairways and shore, on a jittered grid read from the ground cover.
      const G = 9;
      for (let i = 0; i < CHUNK / G; i++) for (let j = 0; j < CHUNK / G; j++) {
        const sd = c.x * 1.31 + c.z * 0.77 + i * 57.3 + j * 191.7, x = x0 + (i + hash(sd)) * G, z = z0 + (j + hash(sd + 1)) * G, k = o.tiles.cover(x, z), h = hash(sd + 2), p = hash(sd + 3);
        if (k < 0) continue;
        if (k === COVER.WOOD) p < 0.8 && put(h < 0.42 ? "cedar" : h < 0.78 ? "broadleaf" : h < 0.92 ? "palmetto" : "palm", x, z, 0.8 + hash(sd + 4) * 0.6, sd);
        else if (k === COVER.GRASS) p < 0.13 && put(h < 0.3 ? "palm" : h < 0.5 ? "broadleaf" : h < 0.68 ? "cedar" : h < 0.8 ? "palmetto" : h < 0.88 ? "poinciana" : "oleander", x, z, 0.75 + hash(sd + 4) * 0.6, sd);
        else if (k === COVER.LAWN) p < 0.03 && put(h < 0.55 ? "palm" : "cedar", x, z, 0.9 + hash(sd + 4) * 0.4, sd);
        else if (k === COVER.ROCK) p < 0.2 && put(h < 0.5 ? "agave" : h < 0.8 ? "hedge" : "palmetto", x, z, 0.8 + hash(sd + 4) * 0.5, sd);
        else if (k === COVER.SAND) p < 0.05 && sea !== null && ground(x, z) > sea + 1.6 && put(h < 0.7 ? "palm" : "agave", x, z, 0.85 + hash(sd + 4) * 0.35, sd);
      }
    }
    o.plants!.set(`chunk:${c.x},${c.z}`, out);
  };

  const list = [...chunks.values()], kms = [...cells.values()];
  const gap = (c: { x: number; z: number }, x: number, z: number, half: number) => Math.hypot(Math.max(Math.abs(x - c.x) - half, 0), Math.max(Math.abs(z - c.z) - half, 0));
  const run = (x: number, z: number, budget: number, only?: number) => {
    const changed = new Set<NonNullable<ReturnType<typeof cellOf>>>();
    const touch = (c: Chunk) => {
      const k = cellOf(c);
      if (k) changed.add(k);
    };
    const t0 = performance.now(), jobs: { d: number; go: () => void }[] = [];
    for (const c of list) {
      const d = gap(c, x, z, CHUNK / 2);
      if (!c.meshes && d < Math.min(o.near, only ?? Infinity)) jobs.push({ d, go: () => ((c.meshes = detail(c)), touch(c)) });
      else if (c.meshes && d > o.near * 1.3) {
        o.release(c.meshes);
        for (const m of c.meshes) m.dispose();
        c.meshes = null;
        touch(c);
      }
      if (!o.plants) continue;
      if (!c.planted && d < Math.min(o.planting, only ?? Infinity)) jobs.push({ d: d + 60, go: () => (plantChunk(c), void (c.planted = true)) });
      else if (c.planted && d > o.planting * 1.25) {
        o.plants.set(`chunk:${c.x},${c.z}`, null);
        c.planted = false;
      }
    }
    for (const c of kms) {
      const d = gap(c, x, z, KM / 2);
      if (!c.built && d < o.far) jobs.push({ d: d + 200, go: () => {
        const b = new Builder();
        c.index.clear();
        for (const [k, list] of c.b) {
          const from = b.indices.length;
          for (const q of list) addMassing(q, ground, b, tropical, o.winter ?? false);
          c.index.set(k, b.indices.slice(from));
        }
        c.built = true;
        if (!(c.mesh = b.mesh(`massing-${c.x},${c.z}`, scene))) return;
        c.mesh.material = farMat;
        o.adopt([c.mesh]);
        o.release([c.mesh]);
        changed.add(c);
      } });
      else if (c.built && d > o.far * 1.3) {
        c.mesh?.dispose();
        c.mesh = null;
        c.built = false;
      }
    }
    jobs.sort((a, b) => a.d - b.d);
    for (const j of jobs) {
      j.go();
      if (performance.now() - t0 > budget) break;
    }
    for (const c of changed) trim(c);
  };
  function built(x: number, z: number) {
    const i = Math.floor(x / CHUNK), j = Math.floor(z / CHUNK);
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) if (chunks.get(`${i + di},${j + dj}`)?.buildings.some((b) => inRing(b.ring, x, z))) return true;
    return false;
  }
  /** The nearest open ground to a building with no clear front (in a courtyard, or in a row), facing it. */
  function beside(b: OsmTown["buildings"][number]): { x: number; z: number; yaw: number } | null {
    const cx = b.ring.reduce((n, p) => n + p[0], 0) / b.ring.length, cz = b.ring.reduce((n, p) => n + p[1], 0) / b.ring.length;
    for (let r = 4; r <= 80; r += 2)
      for (let k = 0; k < 16; k++) {
        const nx = Math.sin((k * Math.PI) / 8), nz = Math.cos((k * Math.PI) / 8), x = cx + nx * r, z = cz + nz * r;
        if (built(x, z) || built(x + nx * 3, z + nz * 3) || built(x + nz * 2, z - nx * 2) || built(x - nz * 2, z + nx * 2)) continue;
        // As far back as stays open, to see the building and not only its wall.
        let back = 2;
        while (back < 14 && !built(x + nx * (back + 2.5), z + nz * (back + 2.5))) back++;
        return { x: x + nx * back, z: z + nz * back, yaw: Math.atan2(-nx, -nz) };
      }
    return null;
  }
  /** In front of a building, where the way is open, facing it. */
  function outside(b: OsmTown["buildings"][number]): { x: number; z: number; yaw: number } | null {
    const f = frontOf(b, 5) ?? frontOf(b, 2) ?? frontOf(b, 2, false);
    if (!f) return beside(b);
    const l = Math.hypot(f.c[0] - f.a[0], f.c[1] - f.a[1]), nx = (f.c[1] - f.a[1]) / l, nz = -(f.c[0] - f.a[0]) / l;
    // Across the street from a house on the Promenade; further back from the big hotels and halls.
    const mx = (f.a[0] + f.c[0]) / 2, mz = (f.a[1] + f.c[1]) / 2, most = /^Promenade/.test(b.addr ?? "") ? 14 : 32;
    // Only as far as the way is open and level: never against, or inside, the house opposite.
    let back = 3;
    while (back < most && !built(mx + nx * (back + 2.5), mz + nz * (back + 2.5)) && Math.abs(ground(mx + nx * (back + 1), mz + nz * (back + 1)) - f.y) < 2.5) back++;
    // Clear of the eaves of the house behind, too.
    const crowded = (d: number) => [0, 1, 2, 3, 4, 5, 6, 7].some((k) => built(mx + nx * d + Math.cos(k * 0.785) * 2, mz + nz * d + Math.sin(k * 0.785) * 2));
    while (back > 3 && crowded(back)) back--;
    const x = mx + nx * back, z = mz + nz * back;
    return (built(x, z) && beside(b)) || { x, z, yaw: Math.atan2(-nx, -nz) };
  }
  return {
    update: (x, z, budget = 6) => run(x, z, budget),
    preload: (x, z) => run(x, z, Infinity, Math.min(o.near, 420)),
    venues: () => town.buildings.flatMap((b) => {
      const at = hosts.has(b.id) ? outside(b) : null;
      return at ? hosts.get(b.id)!.map((venue) => ({ venue, ...at })) : [];
    }),
    outside(id) {
      const b = town.buildings.find((x) => x.id === id);
      return b ? outside(b) : null;
    },
  };
}

function inRing(ring: [number, number][], x: number, z: number) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!, [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** Names over the doors: one texture holding every sign, plain type on dark, softly lit at night. */
function signAtlas(scene: Scene, names: string[]) {
  const COLS = 4, ROW = 96, W = 2048, rows = Math.max(1, Math.ceil(names.length / COLS)), H = rows * ROW;
  const t = new DynamicTexture("town-signs", { width: W, height: H }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  names.forEach((name, i) => {
    const x = (i % COLS) * (W / COLS), y = Math.floor(i / COLS) * ROW;
    g.fillStyle = "#101820";
    g.fillRect(x, y, W / COLS, ROW);
    g.fillStyle = "#f7f5ee";
    g.textAlign = "center";
    g.textBaseline = "middle";
    let size = 50;
    do g.font = `600 ${size}px Montserrat, system-ui, sans-serif`;
    while (g.measureText(name).width > W / COLS - 36 && (size -= 2) > 16);
    g.fillText(name, x + W / COLS / 2, y + ROW / 2 + 2);
  });
  t.update();
  t.anisotropicFilteringLevel = 8;
  const m = new PBRMaterial("town-signs", scene);
  m.albedoTexture = t;
  m.emissiveTexture = t;
  m.emissiveColor = Color3.Black();
  m.metadata = { nightGlow: [1.3, 1.25, 1.1] };
  m.metallic = 0;
  m.roughness = 0.5;
  m.backFaceCulling = false;
  return {
    material: m,
    /** A fascia sign along the front, over the ground floor. */
    board(out: Builder, frame: Builder, f: Front, i: number, y: number) {
      const len = Math.hypot(f.c[0] - f.a[0], f.c[1] - f.a[1]), ux = (f.c[0] - f.a[0]) / len, uz = (f.c[1] - f.a[1]) / len, nx = uz, nz = -ux;
      // Under the first balcony, over the doors.
      const w = Math.min(len * 0.9, 7), h = (w * ROW) / (W / COLS), cy = Math.min(y, f.top) - h / 2 - 0.12;
      const cx = (f.a[0] + f.c[0]) / 2, cz = (f.a[1] + f.c[1]) / 2, u0 = (i % COLS) / COLS, v1 = 1 - Math.floor(i / COLS) / rows, v0 = v1 - 1 / rows;
      const P = (s: number, v: number, d: number): P3 => [cx + (ux * s * w) / 2 + nx * d, cy + (v * h) / 2, cz + (uz * s * w) / 2 + nz * d];
      out.face([P(-1, -1, 0.3), P(1, -1, 0.3), P(1, 1, 0.3), P(-1, 1, 0.3)], [nx, 0, nz], WHITE, [[u0, v0], [u0 + 1 / COLS, v0], [u0 + 1 / COLS, v1], [u0, v1]]);
      for (const v of [-1, 1]) frame.face([P(-1, v, 0), P(1, v, 0), P(1, v, 0.3), P(-1, v, 0.3)], [0, v, 0], [0.08, 0.1, 0.12]);
      for (const s of [-1, 1]) frame.face([P(s, -1, 0), P(s, 1, 0), P(s, 1, 0.3), P(s, -1, 0.3)], [ux * s, 0, uz * s], [0.08, 0.1, 0.12]);
    },
  };
}
