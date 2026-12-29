/**
 * The Hello World hall in Emerald City's own materials: white sculpted shells with emerald inlay (as
 * on the city's houses), planted terraces, palms and a crescent pool, all made in code. Inside, the
 * laser of the first Hello World (Bermuda, 2017) fans out with one ray per session.
 */
import {
  Color3, Constants, Curve3, DynamicTexture, Matrix, Mesh, MeshBuilder, PBRMaterial, PointLight, RawTexture, Ray, StandardMaterial, Texture,
  TransformNode, Vector3, VertexBuffer, VertexData, type AbstractMesh, type Scene,
} from "@babylonjs/core";
import type { Hall } from "@emerald-city/world";
import { FINS, FOOT, MINUTES, finPoint, finThickness, groundHeight, isStone, seat, spectrum, toWorld, type Vec3 } from "./shape";

const v = (p: Vec3) => new Vector3(p[0], p[1], p[2]);

/** A sheet of nu × nv cells; `at` gives position, and optionally colour, for each corner. */
function sheet(name: string, scene: Scene, nu: number, nv: number, at: (u: number, v: number) => { p: Vector3; n?: Vector3; c?: number[] }): Mesh {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const { p, n, c } = at(i / nu, j / nv);
      positions.push(p.x, p.y, p.z);
      uvs.push(i / nu, j / nv);
      if (n) normals.push(n.x, n.y, n.z);
      if (c) colors.push(c[0]!, c[1]!, c[2]!, 1);
    }
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      indices.push(a, a + 1, a + nu + 2, a, a + nu + 2, a + nu + 1);
    }
  const d = new VertexData();
  Object.assign(d, { positions, indices, uvs });
  if (colors.length) d.colors = colors;
  if (!normals.length) VertexData.ComputeNormals(positions, indices, normals);
  d.normals = normals;
  const m = new Mesh(name, scene);
  d.applyToMesh(m);
  return m;
}

/** Shell cladding: white panels with fine seams, and emerald inlay that follows each fin to its tip. */
function cladding(scene: Scene, part: "outside" | "inside" | "glow"): DynamicTexture {
  const inside = part === "inside";
  const W = 1024, H = 2048;
  const t = new DynamicTexture(`hello-${part}`, { width: W, height: H }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  g.fillStyle = part === "glow" ? "#000" : "#f4f4ef";
  g.fillRect(0, 0, W, H);
  g.strokeStyle = part === "glow" ? "#000" : inside ? "rgba(70,80,84,.30)" : "rgba(70,80,84,.34)";
  g.lineWidth = 2;
  for (let i = 1; i < 28; i++) {
    // Seams sag between the edges, so the panels read as curved.
    const y = (i / 28) * H;
    g.beginPath();
    g.moveTo(0, y);
    g.quadraticCurveTo(W / 2, y + 34, W, y);
    g.stroke();
  }
  for (const u of [0.2, 0.4, 0.6]) {
    g.beginPath();
    g.moveTo(u * W, 0);
    g.lineTo(u * W, H);
    g.stroke();
  }
  if (!inside) {
    g.fillStyle = part === "glow" ? "#19f090" : "#0a7a4c";
    // Slots like the green louvres on the city's houses, shrinking as they climb.
    for (let i = 0; i < 30; i++) {
      const y = H - (0.05 + i * 0.027) * H, w = 170 * (1 - i / 36), h = 20 * (1 - i / 60);
      g.beginPath();
      g.roundRect(0.8 * W - w / 2, y, w, h, h / 2);
      g.fill();
    }
    g.fillRect(0.955 * W, 0, 0.018 * W, H);
  }
  t.update();
  t.anisotropicFilteringLevel = 8;
  t.wrapU = t.wrapV = Texture.CLAMP_ADDRESSMODE;
  return t;
}

const NOISE = 128;
/** Soft, repeating smoke. */
function smoke(scene: Scene): RawTexture {
  const px = new Uint8Array(NOISE * NOISE * 4);
  let seed = 2017;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const octaves = [4, 8, 16].map((n) => ({ n, g: Array.from({ length: n * n }, rnd) }));
  const s = (t: number) => t * t * (3 - 2 * t);
  for (let y = 0; y < NOISE; y++)
    for (let x = 0; x < NOISE; x++) {
      let h = 0;
      octaves.forEach(({ n, g }, o) => {
        const fx = (x / NOISE) * n, fy = (y / NOISE) * n, i = Math.floor(fx), j = Math.floor(fy), a = s(fx - i), b = s(fy - j);
        const at = (p: number, q: number) => g[(q % n) * n + (p % n)]!;
        h += (0.55 / 2 ** o) * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
      });
      const c = Math.round(255 * Math.min(1, 0.22 + 1.1 * s(Math.min(1, Math.max(0, (h - 0.28) / 0.42)))));
      px.set([c, c, c, 255], (y * NOISE + x) * 4);
    }
  const t = new RawTexture(px, NOISE, NOISE, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  return t;
}

/** Where the laser enters: the lip of the eye. */
const APEX = new Vector3(-15, 37, 0);

export interface HallMeshes {
  root: TransformNode;
  /** Everything the city's lighting should take over. */
  solid: AbstractMesh[];
  /** Session weights in minutes; replaces any fan already there. */
  setBeam(weights: number[]): void;
  /** The ray to light up, or null for all alike. */
  setLive(index: number | null): void;
  /** Conference minutes gone by: that many seats are lit. */
  setMinutes(n: number): void;
  tick(seconds: number): void;
}

export function buildHall(scene: Scene, hall: Hall): HallMeshes {
  const root = new TransformNode(`hall-${hall.id}`, scene);
  root.position = new Vector3(...hall.position);
  root.rotation.y = hall.rotationY;
  const solid: AbstractMesh[] = [];
  const add = <T extends AbstractMesh>(m: T, o: { mat?: PBRMaterial | StandardMaterial; collide?: boolean; show?: boolean } = {}): T => {
    m.parent = root;
    if (o.mat) m.material = o.mat;
    m.checkCollisions = !!o.collide;
    m.isPickable = !!o.collide;
    if (o.show !== false) solid.push(m);
    else m.isVisible = false;
    return m;
  };
  const pbr = (name: string, roughness: number) => {
    const m = new PBRMaterial(name, scene);
    m.metallic = 0;
    m.roughness = roughness;
    m.backFaceCulling = false;
    m.maxSimultaneousLights = 4;
    return m;
  };

  // ---- the five fins, each an outer and an inner skin
  const outer = pbr("hello-shell", 0.42);
  outer.albedoTexture = cladding(scene, "outside");
  // After dark the inlay lights up with the city's windows and lamps.
  outer.emissiveTexture = cladding(scene, "glow");
  outer.metadata = { nightGlow: [0.9, 0.9, 0.9] };
  outer.albedoColor = new Color3(0.86, 0.86, 0.84);
  const inner = pbr("hello-lining", 0.7);
  inner.albedoTexture = cladding(scene, "inside");
  inner.albedoColor = new Color3(0.72, 0.72, 0.72);
  inner.environmentIntensity = 0.32; // the sky's light mostly stays outside
  const lined: Mesh[] = [];
  const e = 1e-3;
  for (let k = 0; k < FINS; k++) {
    const skin = (side: 1 | -1, reach = 1) => (a: number, w: number) => {
      const b = w * reach;
      const mid = v(finPoint(k, a, b));
      const du = v(finPoint(k, a + e, b)).subtract(v(finPoint(k, a - e, b)));
      const dv = v(finPoint(k, a, Math.min(1, b + e))).subtract(v(finPoint(k, a, Math.max(0, b - e))));
      const n = Vector3.Cross(du, dv).normalize();
      // Outwards is away from a point low on the hall's axis.
      if (Vector3.Dot(n, mid.subtract(new Vector3(0, -30, 0))) < 0) n.scaleInPlace(-1);
      n.scaleInPlace(side);
      return { p: mid.add(n.scale(finThickness(a, b) / 2)), n };
    };
    add(sheet(`hello-fin-${k}`, scene, 48, 90, skin(1)), { mat: outer });
    lined.push(add(sheet(`hello-fin-${k}-inside`, scene, 48, 90, skin(-1)), { mat: inner }));
    // What you bump into: simpler, and only as high as people get.
    add(sheet(`hello-fin-${k}-solid`, scene, 16, 40, (a, b) => ({ p: v(finPoint(k, a, b)) })), { collide: true, show: false });
  }

  // ---- the bowl: planted terraces with white stone edges, on a mound that runs into the lawn
  const land = pbr("hello-terraces", 0.92);
  land.albedoColor = Color3.White();
  land.environmentIntensity = 0.6;
  const grass = [0.075, 0.15, 0.045], stone = [0.62, 0.62, 0.58];
  const mound = (a: number, b: number) => {
    const r = b * FOOT, t = a * Math.PI * 2, x = Math.cos(t) * r, z = Math.sin(t) * r;
    const shade = r < 54 ? 0.8 : 1;
    return { p: new Vector3(x, groundHeight(x, z), z), c: (isStone(x, z) ? stone : grass).map((c) => c * shade) };
  };
  const bowl = add(sheet("hello-terraces", scene, 240, 260, mound), { mat: land });
  // Normals must point up whichever way the sheet winds.
  const ns = bowl.getVerticesData(VertexBuffer.NormalKind)!;
  if (ns[1]! < 0) bowl.setVerticesData(VertexBuffer.NormalKind, ns.map((n) => -n));
  bowl.isPickable = true; // double-click to walk there; feet follow groundAt (index.ts), not collisions

  // ---- a crescent pool beside the way in
  const water = pbr("hello-water", 0.05);
  water.albedoColor = new Color3(0.03, 0.2, 0.2);
  const kerb = pbr("hello-kerb", 0.6);
  kerb.albedoColor = new Color3(0.86, 0.86, 0.84);
  const crescent = (name: string, grow: number, y: number, mat: PBRMaterial) =>
    add(sheet(name, scene, 64, 2, (a, b) => {
      const t = Math.PI + 0.51 + (a - 0.5) * (0.9 + grow * 0.02), half = (4.5 + grow) * Math.sqrt(Math.max(0, Math.sin(Math.PI * a))) + grow * 0.2;
      const r = 128 + (b - 0.5) * 2 * half;
      return { p: new Vector3(Math.cos(t) * r, y, Math.sin(t) * r), n: Vector3.Up() };
    }), { mat });
  crescent("hello-kerb", 1.1, 0.14, kerb);
  crescent("hello-water", 0, 0.2, water);

  // ---- the way in: a white path from where people arrive to the gap between two fins
  const way = Curve3.CreateCatmullRomSpline([[-165, 63], [-141, 54], [-122, 39], [-112, 21], [-111, 1], [-107, -14], [-97, -24.5], [-88, -26]].map(([x, z]) => new Vector3(x, 0.07, z)), 10).getPoints();
  add(sheet("hello-way", scene, way.length - 1, 1, (a, b) => {
    const i = Math.round(a * (way.length - 1)), c = way[i]!, along = way[Math.min(i + 1, way.length - 1)]!.subtract(way[Math.max(i - 1, 0)]!).normalize();
    const p = c.add(new Vector3(-along.z, 0, along.x).scale((b - 0.5) * 7));
    p.y = Math.max(0, groundHeight(p.x, p.z)) + 0.07;
    return { p, n: Vector3.Up() };
  }), { mat: kerb });

  // ---- laser light inside, on the hall alone
  const glow = new PointLight("hello-glow", new Vector3(9, 15, 0), scene);
  glow.parent = root;
  glow.diffuse = new Color3(0.72, 0.5, 1);
  glow.specular = Color3.Black();
  glow.intensity = 1700;
  glow.range = 90;
  glow.includedOnlyMeshes = [...lined, bowl];

  // ---- seats: one light a minute
  const bulb = new StandardMaterial("hello-seats", scene);
  bulb.disableLighting = true;
  bulb.emissiveColor = Color3.White();
  const seats = MeshBuilder.CreateSphere("hello-seats", { diameter: 0.3, segments: 5 }, scene);
  seats.parent = root;
  seats.material = bulb;
  seats.isPickable = false;
  const matrices = new Float32Array(MINUTES * 16), colours = new Float32Array(MINUTES * 4);
  for (let i = 0; i < MINUTES; i++) {
    const [x, y, z] = seat(i);
    Matrix.Translation(x, y + 0.04, z).copyToArray(matrices, i * 16);
  }
  seats.thinInstanceSetBuffer("matrix", matrices, 16, true);
  seats.thinInstanceSetBuffer("color", colours, 4, false);
  let weights: number[] = [];

  // ---- the beam
  const air = smoke(scene);
  const rays: { mesh: Mesh; mat: StandardMaterial }[] = [];
  const light = (name: string, c: Color3, textured = true) => {
    const m = new StandardMaterial(name, scene);
    m.disableLighting = true;
    m.emissiveColor = c;
    if (textured) m.diffuseTexture = air;
    m.backFaceCulling = false;
    m.alpha = 0.99;
    m.alphaMode = Constants.ALPHA_ADD;
    m.disableDepthWrite = true;
    m.fogEnabled = false;
    return m;
  };
  const dir = (t: number) => new Vector3(Math.cos(-0.1 - 1.02 * t), Math.sin(-0.1 - 1.02 * t), 0);
  const solids = root.getChildMeshes().filter((m) => m.name.endsWith("-solid") || m === bowl);
  const reach = (t: number) => {
    root.computeWorldMatrix(true);
    const w = root.getWorldMatrix(), d = dir(t);
    // Start past the lip of the eye itself.
    const ray = new Ray(Vector3.TransformCoordinates(APEX.add(d.scale(24)), w), Vector3.TransformNormal(d, w), 80);
    let best = 66;
    for (const m of solids) {
      m.computeWorldMatrix(true);
      const hit = ray.intersectsMesh(m as Mesh);
      if (hit.hit) best = Math.min(best, hit.distance);
    }
    return 24 + best;
  };
  const beam = (name: string, mesh: Mesh, mat: StandardMaterial) => {
    mesh.name = name;
    mesh.parent = root;
    mesh.material = mat;
    mesh.isPickable = false;
    mesh.applyFog = false;
    rays.push({ mesh, mat });
    return mesh;
  };
  const setBeam = (w: number[]) => {
    for (const r of rays.splice(0)) {
      r.mesh.dispose();
      r.mat.dispose();
    }
    weights = w;
    const total = w.reduce((a, b) => a + b, 0) || 1;
    let sum = 0;
    w.forEach((minutes, i) => {
      const from = sum / total, to = (sum += minutes) / total;
      const ends = [0, 1, 2, 3].map((q) => reach(from + ((to - from) * q) / 3));
      const m = sheet("", scene, 3, 18, (a, b) => {
        const t = from + (to - from) * a, r = ends[Math.round(a * 3)]! * b;
        const fall = 1.05 * Math.exp(-r * 0.02) + 1.6 * Math.exp(-r * 0.3), white = Math.exp(-r * 0.4);
        const p = APEX.add(dir(t).scale(r));
        return { p, n: Vector3.Forward(), c: [fall, fall, fall].map((f) => f * (1 - white) + white * 2) };
      });
      // Smoke in metres, so it runs on from ray to ray.
      const at = m.getVerticesData(VertexBuffer.PositionKind)!, uv: number[] = [];
      for (let k = 0; k < at.length; k += 3) uv.push(at[k]! / 46, at[k + 1]! / 30);
      m.setVerticesData(VertexBuffer.UVKind, uv);
      beam(`hello-ray-${i}`, m, light(`hello-ray-${i}`, Color3.Black()));
    });
    const edge = (t: number, c: Color3, radius: number) =>
      beam("hello-edge", MeshBuilder.CreateTube("hello-edge", { path: [APEX, APEX.add(dir(t).scale(reach(t)))], radius, tessellation: 8 }, scene), light("hello-edge", c, false));
    edge(0, new Color3(1.5, 1.3, 0.6), 0.07);
    edge(1, new Color3(0.8, 1.9, 2.1), 0.1);
    edge(1, new Color3(0.08, 0.32, 0.36), 0.42);
    setLive(null);
  };
  const setLive = (index: number | null) =>
    weights.forEach((_, i) => {
      const gain = index === null ? 1.5 : i === index ? 3 : 1.1;
      rays[i]!.mat.emissiveColor = new Color3(...spectrum(i, weights.length)).scale(gain);
    });
  const setMinutes = (n: number) => {
    let session = 0, until = weights[0] ?? MINUTES;
    for (let i = 0; i < MINUTES; i++) {
      while (i >= until && session < weights.length - 1) until += weights[++session]!;
      const lit = i < n;
      const c = lit ? spectrum(session, weights.length) : [0.5, 0.52, 0.48];
      colours.set([c[0]!, c[1]!, c[2]!, 1], i * 4);
    }
    seats.thinInstanceBufferUpdated("color");
  };

  // The point the laser starts from.
  const flare = new DynamicTexture("hello-flare", 128, scene, true);
  const g = flare.getContext() as CanvasRenderingContext2D;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "#fff");
  grad.addColorStop(0.14, "#ffdcff");
  grad.addColorStop(0.34, "#7d2a92");
  grad.addColorStop(1, "#000");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  flare.update();
  const star = MeshBuilder.CreatePlane("hello-star", { size: 13 }, scene);
  // Camera-facing meshes stand on their own: Babylon misplaces them under a turned parent.
  star.position = v(toWorld(hall.position, hall.rotationY, [APEX.x, APEX.y, APEX.z]));
  star.billboardMode = Mesh.BILLBOARDMODE_ALL;
  star.isPickable = false;
  star.applyFog = false;
  star.material = light("hello-star", Color3.White(), false);
  (star.material as StandardMaterial).diffuseTexture = flare;

  setMinutes(0);
  return {
    root, solid, setBeam, setLive, setMinutes,
    tick(s) {
      air.uOffset = -s * 0.006;
      air.vOffset = s * 0.004;
    },
  };
}

/** Text on a floating panel, unlit so it reads at any hour. */
export function panel(scene: Scene, name: string, px: [number, number], metres: number, parent: TransformNode | null, draw: (g: CanvasRenderingContext2D) => void) {
  const texture = new DynamicTexture(name, { width: px[0], height: px[1] }, scene, true);
  texture.hasAlpha = true;
  texture.anisotropicFilteringLevel = 8;
  const m = MeshBuilder.CreatePlane(name, { width: metres, height: (metres * px[1]) / px[0] }, scene);
  const mat = new StandardMaterial(name, scene);
  mat.disableLighting = true;
  mat.emissiveColor = new Color3(1.7, 1.7, 1.7); // past the city's tone mapping, to white
  mat.diffuseTexture = texture;
  mat.useAlphaFromDiffuseTexture = true;
  mat.backFaceCulling = false;
  m.material = mat;
  m.parent = parent;
  m.billboardMode = Mesh.BILLBOARDMODE_Y;
  m.applyFog = false;
  const redraw = (fn: (g: CanvasRenderingContext2D) => void) => {
    const g = texture.getContext() as CanvasRenderingContext2D;
    g.clearRect(0, 0, ...px);
    fn(g);
    texture.update();
  };
  redraw(draw);
  return { mesh: m, redraw };
}
