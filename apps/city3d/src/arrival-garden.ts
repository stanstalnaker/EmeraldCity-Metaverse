/**
 * The arrival plaza as a giant Amazon water lily: a jade leaf you stand on, its veins laid out like circuit traces, lit from
 * within after dark, with a clear upturned rim, still water and small lilies round it, a few see-through
 * leaves overhead and rainforest behind. The signs are dark glass, like the city's screens.
 *
 * It dresses the legacy "arrival" model: that model's floor stays (it is what you stand on, and is
 * redrawn here), as do its two screens and boulders; its boards, rails and ribbons go. Everything is
 * drawn in code, in one mesh per material, so it costs a phone less than what it replaces.
 */
import { Color3, DynamicTexture, Mesh, ParticleSystem, PBRMaterial, StandardMaterial, Texture, Vector3, VertexBuffer, VertexData, type AbstractMesh, type Scene } from "./babylon";
import type { Quality } from "./perf";
import { Plants, type Plant, type PlantKind } from "./plants";
import type { Mood } from "./realism";

export const PLAZA = { x: 52.8, z: 377.9, r: 45 } as const;

type XYZ = [number, number, number];
const TAU = Math.PI * 2;
const rad = (deg: number) => (deg * Math.PI) / 180;
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** The leaves overhead: where the stem stands (degrees round the plaza, metres out), how big and how high. */
export const CANOPIES = [
  { deg: -26, out: 41, r: 7.5, h: 9.5 }, { deg: 3, out: 42, r: 11, h: 14 }, { deg: 27, out: 41, r: 6.5, h: 7.8 }, { deg: 56, out: 47, r: 8.5, h: 12 }, { deg: 126, out: 47, r: 10, h: 14.5 },
  { deg: 154, out: 41, r: 7, h: 8.6 }, { deg: 178, out: 42, r: 11.5, h: 13.2 }, { deg: 207, out: 41, r: 8, h: 10.4 },
] as const;
/** The middle of a leaf leans in over the plaza from its stem. */
const over = (c: (typeof CANOPIES)[number]): [number, number] => [Math.cos(rad(c.deg)) * (c.out - c.r * 0.62), Math.sin(rad(c.deg)) * (c.out - c.r * 0.62)];

/** What of the legacy model goes: boards, rails, frames, ribbons and the old ring of water. */
export const replaced = (name: string, solid: boolean): boolean =>
  /^arrival_button\d+$/.test(name) || (/^Arrival_plaza_part_/.test(name) && !/_(18|2\d)$/.test(name)) || (name === "animation_part" && solid);

/**
 * A leaf's veins in a unit circle, laid out like the traces on a circuit board: they run straight out from
 * the middle, jog sideways, and run straight on. `ends` marks where one stops short, in a small round pad.
 */
export function veins(seed = 7, ribs = 16): { pts: [number, number][]; w: number; end: boolean }[] {
  const rnd = random(seed), out: { pts: [number, number][]; w: number; end: boolean }[] = [], EDGE = 0.985;
  const on = (a: number, r: number): [number, number] => [Math.cos(a) * r, Math.sin(a) * r];
  const grow = (a: number, r: number, room: number, w: number, depth: number) => {
    const end = depth > 0 && rnd() < 0.4, stop = end ? r + (EDGE - r) * (0.35 + rnd() * 0.4) : EDGE;
    out.push({ pts: [on(a, r), on(a, stop)], w, end });
    if (depth === 3) return;
    for (const side of [-1, 1]) {
      const from = r + (stop - r) * (0.16 + rnd() * 0.42), swing = side * room * (0.22 + rnd() * 0.08), to = from + Math.abs(swing) * from * 1.1;
      if (to > 0.93) continue;
      out.push({ pts: [on(a, from), on(a + swing, to)], w: w * 0.6, end: false });
      grow(a + swing, to, room * 0.42, w * 0.6, depth + 1);
    }
  };
  for (let i = 0; i < ribs; i++) grow((i / ribs) * TAU, 0.05, TAU / ribs, 1, 0);
  return out;
}

/** Straight-down picture of a leaf: `light` draws only what glows. */
function paintLeaf(g: CanvasRenderingContext2D, S: number, light: boolean, floor: boolean) {
  const c = S / 2, rnd = random(31);
  g.fillStyle = light ? "#000" : "#1a3a30";
  g.fillRect(0, 0, S, S);
  if (!light) {
    const skin = g.createRadialGradient(c, c, 0, c, c, c);
    for (const [t, col] of [[0, "#4f7a66"], [0.1, "#2f5647"], [0.45, "#1d4036"], [0.8, "#193830"], [0.95, "#2b5447"], [1, "#7fae97"]] as const) skin.addColorStop(t, col);
    g.fillStyle = skin;
    g.fillRect(0, 0, S, S);
    // Cells between the veins, each a little lighter or darker: the quilting of a real leaf.
    for (let i = 0; i < (S > 1024 ? 2600 : 1100); i++) {
      const a = rnd() * TAU, r = Math.sqrt(rnd()) * c, s = S * (0.003 + rnd() ** 2 * 0.02);
      const blob = g.createRadialGradient(0, 0, 0, 0, 0, s);
      const pale = rnd() > 0.5;
      blob.addColorStop(0, pale ? "rgba(186,214,190,.09)" : "rgba(8,30,24,.13)");
      blob.addColorStop(1, "rgba(0,0,0,0)");
      g.save();
      g.translate(c + Math.cos(a) * r, c + Math.sin(a) * r);
      g.fillStyle = blob;
      g.fillRect(-s, -s, s * 2, s * 2);
      g.restore();
    }
  } else if (floor) {
    // Light that falls through the leaves overhead, and up from below the middle.
    const pool = (x: number, y: number, r: number, k: number) => {
      const p = g.createRadialGradient(x, y, 0, x, y, r);
      p.addColorStop(0, `rgba(46,150,112,${k})`);
      p.addColorStop(0.55, `rgba(24,96,76,${k * 0.5})`);
      p.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = p;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    pool(c, c, c * 0.95, 0.34);
    for (const k of CANOPIES) {
      const [x, z] = over(k);
      pool(c + (x / PLAZA.r) * c, c - (z / PLAZA.r) * c, ((k.r * 1.25) / PLAZA.r) * c, 0.55);
    }
  } else {
    const p = g.createRadialGradient(c, c, 0, c, c, c);
    p.addColorStop(0, "#1c6b50");
    p.addColorStop(0.7, "#0e4637");
    p.addColorStop(1, "#1f8a68");
    g.fillStyle = p;
    g.fillRect(0, 0, S, S);
  }
  g.lineCap = g.lineJoin = "round";
  for (const pass of light ? [7, 3, 1] : [3, 1])
    for (const v of veins(floor ? 7 : 11, floor ? 16 : 9)) {
      g.strokeStyle = light ? (pass > 1 ? "rgba(40,170,120,.07)" : "rgba(170,250,212,.42)") : pass > 1 ? "rgba(8,40,30,.12)" : "rgba(206,230,212,.26)";
      g.lineWidth = Math.max(0.7, S * (floor ? 0.0016 : 0.0045) * v.w * pass);
      g.beginPath();
      v.pts.forEach(([x, y], i) => (i ? g.lineTo(c + x * c, c + y * c) : g.moveTo(c + x * c, c + y * c)));
      g.stroke();
      if (v.end && pass === 1) {
        const [x, y] = v.pts[1]!;
        g.beginPath();
        g.arc(c + x * c, c + y * c, S * (floor ? 0.0024 : 0.0045), 0, TAU);
        g.fillStyle = light ? "rgba(190,255,222,.8)" : "rgba(214,238,222,.5)";
        g.fill();
      }
    }
  if (!floor) return;
  // Fine rings with a scale on them, like an instrument.
  g.strokeStyle = light ? "rgba(120,240,186,.3)" : "rgba(206,230,212,.18)";
  g.lineWidth = Math.max(0.7, S * 0.0007);
  for (const r of [0.13, 0.42, 0.9]) {
    g.beginPath();
    g.arc(c, c, r * c, 0, TAU);
    for (let i = 0; i < 180; i++) {
      const a = (i / 180) * TAU, t = r + (i % 15 ? 0.006 : 0.016);
      g.moveTo(c + Math.cos(a) * r * c, c + Math.sin(a) * r * c);
      g.lineTo(c + Math.cos(a) * t * c, c + Math.sin(a) * t * c);
    }
    g.stroke();
  }
}

const SIGN = { w: 3.9, h: 4.63, cols: 4, rows: 3, px: 512, py: 608 } as const;
const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
export interface Sign { label: string; metres: number }

/** "340 m" or "1.6 km". */
export const far = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);

/** Dark glass with a fine lit frame, like the city's screens. `light` draws only what glows. */
function paintSigns(g: CanvasRenderingContext2D, signs: Sign[], light: boolean, scale: number) {
  const { px: w, py: h } = SIGN, green = light ? "#3ff0a8" : "#58f0b4", quiet = light ? "#2b9c76" : "#8fd8bb";
  g.scale(scale, scale);
  if (light) {
    g.fillStyle = "#000";
    g.fillRect(0, 0, w * SIGN.cols, h * SIGN.rows);
  }
  signs.forEach(({ label, metres }, i) => {
    g.save();
    g.translate((i % SIGN.cols) * w, Math.floor(i / SIGN.cols) * h);
    // Clear at the foot, so the water shows through; darkest behind the words.
    const glass = g.createLinearGradient(0, 0, 0, h);
    for (const [t, day, glow] of [[0, "rgba(8,34,28,.8)", "#06251c"], [0.55, "rgba(4,24,20,.86)", "#041a14"], [1, "rgba(30,92,74,.42)", "#0a4030"]] as const) glass.addColorStop(t, light ? glow : day);
    g.fillStyle = glass;
    g.beginPath();
    g.roundRect(12, 12, w - 24, h - 24, 30);
    g.fill();
    g.strokeStyle = light ? "#2fd39a" : "rgba(130,255,206,.95)";
    g.lineWidth = 4;
    g.stroke();
    g.font = `600 42px ${MONO}`;
    g.fillStyle = quiet;
    g.fillText(String(i + 1).padStart(2, "0"), 48, 92);
    g.textAlign = "right";
    g.fillText(far(metres), w - 48, 92);
    g.textAlign = "left";
    g.fillStyle = "#ffffff";
    const words = label.split(" "), cut = words.length > 1 && label.length > 7 ? Math.ceil(words.length / 2) : words.length;
    const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")].filter(Boolean);
    g.font = "600 68px Montserrat, Helvetica, Arial, sans-serif";
    const size = Math.min(68, ...lines.map((l) => (68 * (w - 96)) / g.measureText(l).width));
    g.font = `600 ${size}px Montserrat, Helvetica, Arial, sans-serif`;
    lines.forEach((l, n) => g.fillText(l, 46, h * 0.42 + n * size * 1.12));
    // A trace that ends in a pad, and what a tap does.
    g.strokeStyle = g.fillStyle = green;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(48, h - 150);
    g.lineTo(w - 150, h - 150);
    g.lineTo(w - 118, h - 182);
    g.lineTo(w - 62, h - 182);
    g.stroke();
    g.beginPath();
    g.arc(w - 54, h - 182, 8, 0, TAU);
    g.fill();
    g.font = `600 48px ${MONO}`;
    g.fillText("> go", 48, h - 82);
    g.restore();
  });
}

/** A grid of points made into a smooth mesh. */
class Skin {
  private readonly pos: number[] = [];
  private readonly uv: number[] = [];
  private readonly idx: number[] = [];

  /** `at` gives a point and its place in the picture for u, v in 0..1. */
  sheet(nu: number, nv: number, at: (u: number, v: number) => [XYZ, [number, number]]) {
    const from = this.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const [p, t] = at(i / nu, j / nv);
      this.pos.push(...p);
      this.uv.push(...t);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = from + j * (nu + 1) + i, b = a + nu + 1;
      this.idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }

  mesh(name: string, scene: Scene): Mesh {
    const m = new Mesh(name, scene), v = new VertexData(), nor: number[] = [];
    VertexData.ComputeNormals(this.pos, this.idx, nor);
    Object.assign(v, { positions: this.pos, normals: nor, uvs: this.uv, indices: this.idx });
    v.applyToMesh(m);
    return m;
  }
}

/** A tube along points; the picture's one spot colours it. */
function tube(skin: Skin, path: (t: number) => XYZ, r: (t: number) => number, steps: number, spot: [number, number]) {
  skin.sheet(7, steps, (u, t) => {
    const p = path(t), a = u * TAU;
    return [[p[0] + Math.cos(a) * r(t), p[1], p[2] + Math.sin(a) * r(t)], spot];
  });
}

export interface ArrivalGarden {
  /** For the city's light: shadows and reflections. */
  meshes: AbstractMesh[];
  setMood(mood: Mood): void;
  follow(x: number, z: number): void;
  dispose(): void;
}

export function dressArrival(scene: Scene, legacy: AbstractMesh[], signs: Map<string, { label: string; position: { x: number; z: number } }>, quality: Quality): ArrivalGarden | null {
  const floor = legacy.find((m) => m.name === "floor" && m.getTotalVertices() > 0);
  if (!floor) return null;
  const { x: X, z: Z, r: R } = PLAZA, low = quality === "low", boards: { id: string; x: number; z: number; low: number }[] = [];
  for (const m of legacy) {
    m.computeWorldMatrix(true);
    const box = m.getBoundingInfo().boundingBox;
    if (/^arrival_button\d+$/.test(m.name) && signs.has(m.name)) boards.push({ id: m.name, x: box.centerWorld.x, z: box.centerWorld.z, low: box.minimumWorld.y });
    if (!replaced(m.name, m.getTotalVertices() > 0)) continue;
    m.isVisible = false;
    m.checkCollisions = false;
    m.isPickable = false;
  }
  const meshes: Mesh[] = [], own: { dispose(): void }[] = [], glows: { m: PBRMaterial; day: number; golden: number; night: number }[] = [];
  const texture = (name: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, alpha = false) => {
    const t = new DynamicTexture(name, { width: w, height: h }, scene, true);
    draw(t.getContext() as CanvasRenderingContext2D);
    t.update();
    t.hasAlpha = alpha;
    t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
    t.anisotropicFilteringLevel = low ? 4 : 8;
    own.push(t);
    return t;
  };
  const material = (name: string, skin: DynamicTexture, light: DynamicTexture, o: { rough: number; alpha?: number; glow: [number, number, number]; both?: boolean }) => {
    const m = new PBRMaterial(name, scene);
    m.metallic = 0;
    m.roughness = o.rough;
    m.albedoTexture = skin;
    m.emissiveTexture = light;
    m.alpha = o.alpha ?? 1;
    m.backFaceCulling = !o.both;
    m.twoSidedLighting = !!o.both;
    m.indexOfRefraction = 1.45;
    m.maxSimultaneousLights = 6; // or the warm light on the leaf depends on which model loads first
    own.push(m);
    glows.push({ m, day: o.glow[0], golden: o.glow[1], night: o.glow[2] });
    return m;
  };
  const put = (skin: Skin, name: string, mat: PBRMaterial | StandardMaterial, solid = false) => {
    const m = skin.mesh(name, scene);
    m.material = mat;
    m.checkCollisions = solid;
    m.isPickable = solid;
    m.freezeWorldMatrix();
    meshes.push(m);
    return m;
  };

  // ---- The leaf you stand on: the old floor, with a new picture laid over it from above and softer normals.
  const px = low ? 1024 : 2048;
  const leafSkin = texture("arrival-leaf-skin", px, px, (g) => paintLeaf(g, px, false, true));
  const leafLight = texture("arrival-leaf-light", px, px, (g) => paintLeaf(g, px, true, true));
  const pos = floor.getVerticesData(VertexBuffer.PositionKind)!, nor = floor.getVerticesData(VertexBuffer.NormalKind)!;
  const uv = new Float32Array((pos.length / 3) * 2), soft = new Float32Array(nor.length), world = floor.getWorldMatrix(), back = world.clone().invert();
  const p = new Vector3(), n = new Vector3();
  for (let i = 0; i < pos.length / 3; i++) {
    Vector3.TransformCoordinatesFromFloatsToRef(pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!, world, p);
    uv[i * 2] = 0.5 + (p.x - X) / (2 * (R + 1.5));
    uv[i * 2 + 1] = 0.5 + (p.z - Z) / (2 * (R + 1.5));
    Vector3.TransformNormalFromFloatsToRef(nor[i * 3]!, nor[i * 3 + 1]!, nor[i * 3 + 2]!, world, n);
    n.normalize().scaleInPlace(0.03).addInPlaceFromFloats(0, 1, 0);
    Vector3.TransformNormalToRef(n, back, n);
    n.normalize().toArray(soft, i * 3);
  }
  floor.setVerticesData(VertexBuffer.UVKind, uv);
  floor.setVerticesData(VertexBuffer.NormalKind, soft);
  floor.material = material("arrival-leaf", leafSkin, leafLight, { rough: 0.45, glow: [0.22, 0.4, 0.85] });

  // ---- Its clear, upturned rim, open to the east and west where people walk in and out.
  const spare = low ? 512 : 1024;
  const padSkin = texture("arrival-pad-skin", spare, spare, (g) => paintLeaf(g, spare, false, false));
  const padLight = texture("arrival-pad-light", spare, spare, (g) => paintLeaf(g, spare, true, false));
  const rimMat = material("arrival-rim", padSkin, padLight, { rough: 0.12, alpha: 0.34, glow: [0.3, 0.5, 0.9], both: true });
  const rim = new Skin();
  for (const mid of [90, 270]) rim.sheet(low ? 72 : 144, 5, (u, v) => {
    const deg = mid - 72 + u * 144, a = rad(deg), end = Math.sin(u * Math.PI), tall = 1.35 * Math.min(1, end * 2.4) * (1 + 0.07 * Math.sin(deg * 0.31));
    const curl = 1 - (1 - v) ** 2, r = R - 0.6 + v * 1.5 + 0.12 * Math.sin(deg * 0.31);
    return [[X + Math.cos(a) * r, 0.1 + curl * tall, Z + Math.sin(a) * r], [0.5 + 0.49 * Math.cos(a * 3) * (0.72 + v * 0.27), 0.5 + 0.49 * Math.sin(a * 3) * (0.72 + v * 0.27)]];
  });
  put(rim, "arrival-rim", rimMat);

  // ---- See-through leaves overhead, each on one slender stem.
  const canopyMat = material("arrival-canopy", padSkin, padLight, { rough: 0.35, alpha: 0.72, glow: [0.42, 0.6, 0.62], both: true });
  const stemMat = material("arrival-stem", padSkin, padLight, { rough: 0.4, glow: [0, 0.1, 0.22] });
  const leaves = new Skin(), stems = new Skin();
  for (const c of CANOPIES) {
    const [cx, cz] = over(c), a = rad(c.deg), foot: XYZ = [X + Math.cos(a) * c.out, 0.2, Z + Math.sin(a) * c.out], top: XYZ = [X + cx, c.h, Z + cz];
    leaves.sheet(low ? 28 : 48, low ? 6 : 10, (u, v) => {
      // A shallow bowl with a lifted edge and a notch towards its stem, tipped to face the middle.
      const t = u * TAU, wave = 0.022 * Math.sin(t * 7) * v, notch = 1 - 0.3 * Math.exp(-(((Math.abs(((t + Math.PI) % TAU) - Math.PI) / 0.16) ** 2)));
      const r = c.r * v * notch, lx = Math.cos(t + a) * r, lz = Math.sin(t + a) * r;
      const lift = c.r * (0.05 * v * v + 0.14 * Math.max(0, v - 0.86) / 0.14 * 0.6 + wave), tip = (lx * Math.cos(a) + lz * Math.sin(a)) * 0.2;
      return [[top[0] + lx, top[1] + lift + tip, top[2] + lz], [0.5 + 0.49 * Math.cos(t) * v, 0.5 + 0.49 * Math.sin(t) * v]];
    });
    tube(stems, (t) => {
      const k = t * t; // straight up from the water, then leaning in
      return [foot[0] + (top[0] - foot[0]) * k, foot[1] + (top[1] - foot[1]) * (1 - (1 - t) ** 1.7), foot[2] + (top[2] - foot[2]) * k];
    }, (t) => 0.3 - 0.16 * t, low ? 10 : 18, [0.5, 0.42]);
  }
  put(leaves, "arrival-canopy", canopyMat);
  put(stems, "arrival-stem", stemMat);

  // ---- Signs, and a tall leaf behind each screen.
  const list = boards.map((b): Sign => {
    const { label, position: to } = signs.get(b.id)!;
    return { label, metres: Math.hypot(to.x - X, to.z - Z) };
  });
  const scale = low ? 0.5 : 1, size = [SIGN.px * SIGN.cols * scale, SIGN.py * SIGN.rows * scale] as const;
  const signMat = material("arrival-sign", texture("arrival-sign-skin", ...size, (g) => paintSigns(g, list, false, scale), true), texture("arrival-sign-light", ...size, (g) => paintSigns(g, list, true, scale)), { rough: 0.12, glow: [0.6, 0.75, 0.95], both: true });
  signMat.useAlphaFromAlbedoTexture = true;
  signMat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  boards.forEach((b, i) => {
    const s = new Skin(), a = Math.atan2(b.z - Z, b.x - X), out: XYZ = [Math.cos(a), 0, Math.sin(a)], col = i % SIGN.cols, row = Math.floor(i / SIGN.cols);
    s.sheet(6, 2, (u, v) => {
      // Upright, curved a little round the plaza and leaning back. Left to right as you see it from the middle.
      const across = (0.5 - u) * SIGN.w, bow = 0.22 * (2 * u - 1) ** 2, lean = 0.5 * v, y = b.low + 1 + v * SIGN.h;
      return [[b.x + out[2] * -across + out[0] * (lean - bow), y, b.z + out[0] * across + out[2] * (lean - bow)], [(col + u) / SIGN.cols, 1 - (row + 1 - v) / SIGN.rows]];
    });
    put(s, `arrival-sign-${b.id}`, signMat, true).metadata = { teleport: b.id };
  });
  const stands = new Skin();
  for (const s of legacy.filter((m) => /^arrival_screen\d$/.test(m.name))) {
    const box = s.getBoundingInfo().boundingBox, c = box.centerWorld, dir = Math.sign(c.z - Z), z = (dir > 0 ? box.maximumWorld.z : box.minimumWorld.z) + dir * 0.7;
    stands.sheet(low ? 14 : 24, low ? 14 : 24, (u, v) => {
      const w = 6.9 * Math.sin(Math.PI * Math.min(1, 0.09 + v * 0.91)) ** 0.62, x = (2 * u - 1) * w;
      return [[c.x + x, 0.3 + v * 14.6, z - dir * (0.032 * x * x) + dir * v * v * 1.6], [0.5 + (u - 0.5) * 0.9 * Math.sin(Math.PI * Math.min(1, 0.09 + v * 0.91)), v * 0.98 + 0.01]];
    });
  }
  put(stands, "arrival-stand", canopyMat);

  // ---- Still water round the leaf, with lily pads and a few flowers open on it.
  const shore = (a: number) => 60 + 2.6 * Math.sin(a * 3 + 1) + 1.7 * Math.sin(a * 7) + 0.8 * Math.sin(a * 13 + 2);
  const water = new Skin(), bank = new Skin(), pads = new Skin(), rnd = random(2100);
  water.sheet(low ? 72 : 144, 1, (u, v) => {
    const a = u * TAU, r = v ? shore(a) : R - 2;
    return [[X + Math.cos(a) * r, 0.03, Z + Math.sin(a) * r], [u, v]];
  });
  const pond = new PBRMaterial("arrival-water", scene); // the city's light gives anything called water its look
  own.push(pond);
  put(water, "arrival-water", pond);
  // A soft, dark margin so the water doesn't end like paper on the lawn.
  bank.sheet(low ? 72 : 144, 1, (u, v) => {
    const a = u * TAU, r = shore(a) + (v ? 2.2 + Math.sin(a * 9) * 0.7 : -0.4);
    return [[X + Math.cos(a) * r, v ? 0 : 0.06, Z + Math.sin(a) * r], [0.5, 0.5]];
  });
  const earth = new PBRMaterial("arrival-bank", scene);
  earth.albedoColor = new Color3(0.035, 0.06, 0.03);
  earth.metallic = 0;
  earth.roughness = 0.95;
  earth.backFaceCulling = false;
  own.push(earth);
  put(bank, "arrival-bank", earth);
  const flowers: { x: number; z: number; s: number }[] = [];
  for (let i = 0; i < (low ? 30 : 48); i++) {
    const a = rnd() * TAU, s = 0.7 + rnd() ** 2 * 2.4, r = R + 2 + s + rnd() * Math.max(0.5, shore(a) - R - 4 - 2 * s), px0 = X + Math.cos(a) * r, pz0 = Z + Math.sin(a) * r, turn = rnd() * TAU;
    pads.sheet(low ? 14 : 22, 3, (u, v) => {
      const t = 0.1 + u * (TAU - 0.2), q = s * v;
      return [[px0 + Math.cos(t + turn) * q, 0.07 + (v > 0.9 ? 0.06 * s : 0), pz0 + Math.sin(t + turn) * q], [0.5 + 0.49 * Math.cos(t) * v, 0.5 + 0.49 * Math.sin(t) * v]];
    });
    if (i % 4 === 0) flowers.push({ x: px0 + s * 0.9, z: pz0 + s * 0.5, s: 0.5 + rnd() * 0.35 });
  }
  put(pads, "arrival-pads", material("arrival-pads", padSkin, padLight, { rough: 0.45, glow: [0, 0.12, 0.3], both: true }));
  const bloom = new Skin();
  for (const f of flowers) for (const [ring, count, up] of [[1, 9, 0.35], [0.72, 8, 0.75], [0.42, 6, 1.15]] as const) for (let k = 0; k < count; k++) {
    const t = (k / count) * TAU + ring * 2, reach = f.s * ring;
    bloom.sheet(2, 4, (u, v) => {
      const side = (u - 0.5) * 0.42 * reach * Math.sin(Math.PI * (0.12 + v * 0.88)), q = 0.05 + reach * v * Math.cos(up * v);
      return [[f.x + Math.cos(t) * q - Math.sin(t) * side, 0.12 + reach * v * Math.sin(up * v) + 0.05, f.z + Math.sin(t) * q + Math.cos(t) * side], [0.5, v]];
    });
  }
  const blush = (lit: boolean) => (g: CanvasRenderingContext2D) => {
    const c = g.createLinearGradient(0, 64, 0, 0);
    c.addColorStop(0, lit ? "#7a4a20" : "#f3c86a");
    c.addColorStop(0.3, lit ? "#5a3044" : "#f6c3d6");
    c.addColorStop(1, lit ? "#54484e" : "#fff6f8");
    g.fillStyle = c;
    g.fillRect(0, 0, 8, 64);
  };
  put(bloom, "arrival-bloom", material("arrival-bloom", texture("arrival-bloom-skin", 8, 64, blush(false)), texture("arrival-bloom-light", 8, 64, blush(true)), { rough: 0.5, glow: [0.2, 0.5, 1], both: true }));

  // ---- Rainforest behind the water, thinnest where the paths come in.
  const kinds: PlantKind[] = ["palm", "palmetto", "broadleaf", "hibiscus", "agave", "tuft"], growing = new Map<PlantKind, Plant[]>();
  for (let i = 0; i < (low ? 330 : 620); i++) {
    const a = rnd() * TAU, open = Math.abs(Math.cos(a)); // 1 due east and west
    const kind = kinds[[0, 0, 1, 1, 1, 1, 2, 3, 4, 5, 5, 5, 5][Math.floor(rnd() * 13)]!]!, tall = kind === "palm" || kind === "broadleaf";
    if (open > 0.965 || (tall && open > 0.9)) continue;
    const r = shore(a) + (tall ? 5 + rnd() * 13 : 0.6 + rnd() ** 1.5 * 13);
    (growing.get(kind) ?? growing.set(kind, []).get(kind)!).push([X + Math.cos(a) * r, -0.03, Z + Math.sin(a) * r, 0.75 + rnd() * 0.6, rnd() * TAU, rnd()]);
  }
  const green: AbstractMesh[] = [];
  const plants = new Plants(scene, kinds, { near: low ? 45 : 110, far: low ? 420 : 900 }, (m) => void green.push(...m));
  plants.set("arrival", growing);
  const forest = scene.meshes.filter((m) => m.name.startsWith("plants-") && m.material === green[0]!.material);
  own.push(...forest, green[0]!.material!, ...green[0]!.material!.getActiveTextures().filter((t) => t.name === ""));

  // ---- Motes of light drifting over the water after dark.
  const motes = new ParticleSystem("arrival-motes", low ? 36 : 80, scene);
  motes.particleTexture = texture("arrival-mote", 32, 32, (g) => {
    const m = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    m.addColorStop(0, "rgba(255,255,255,1)");
    m.addColorStop(0.25, "rgba(190,255,220,.6)");
    m.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = m;
    g.fillRect(0, 0, 32, 32);
  }, true);
  motes.emitter = new Vector3(X, 1, Z);
  motes.minEmitBox = new Vector3(-R, 0, -R);
  motes.maxEmitBox = new Vector3(R, 5, R);
  motes.minSize = 0.05;
  motes.maxSize = 0.16;
  motes.minLifeTime = 7;
  motes.maxLifeTime = 13;
  motes.emitRate = low ? 4 : 8;
  motes.blendMode = ParticleSystem.BLENDMODE_ADD;
  motes.gravity = new Vector3(0, 0.012, 0);
  motes.direction1 = new Vector3(-0.25, 0.03, -0.25);
  motes.direction2 = new Vector3(0.25, 0.16, 0.25);
  motes.addColorGradient(0, new Color3(0, 0, 0).toColor4(0));
  motes.addColorGradient(0.3, new Color3(0.75, 1, 0.8).toColor4(1));
  motes.addColorGradient(0.7, new Color3(0.9, 1, 0.65).toColor4(1));
  motes.addColorGradient(1, new Color3(0, 0, 0).toColor4(0));

  return {
    meshes: [...meshes, ...green],
    setMood(mood) {
      for (const g of glows) g.m.emissiveColor.set(1, 1, 1).scaleInPlace(g[mood]);
      if (mood === "day") motes.stop();
      else if (!motes.isStarted() || motes.isStopping()) motes.start();
    },
    follow: (x, z) => plants.update(x, z),
    dispose() {
      motes.dispose(false);
      for (const m of [...meshes, ...own]) m.dispose();
    },
  };
}
