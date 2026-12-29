import {
  Color3,
  Color4,
  ParticleSystem,
  DynamicTexture,
  LoadAssetContainerAsync,
  Matrix,
  Mesh,
  MeshBuilder,
  Quaternion,
  Scene,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  VertexData,
  type AbstractMesh,
} from "./babylon";
import "@babylonjs/loaders/glTF";
import earcut from "earcut";
import { gunzipSync } from "fflate";
import { groundHeight, inHeightmap, portalFacing, terrainGrid, TileGround, type GeneratedCity, type InstanceBatch, type Landmark, type Placement, type Portal, type WorldManifest, type WorldMaterial } from "@emerald-city/world";

/**
 * Builds the landscape for worlds that have one (Davos, Bermuda, partner islands): terrain from a
 * 16-bit heightmap, instanced forests or palms, lakes and ocean, the imported Unity shapes and
 * models, and portals to other worlds. Materials are plain Standard ones here; realism.ts upgrades
 * them to physically based materials when the realistic look is on.
 */
export interface Landscape {
  meshes: AbstractMesh[];
  /** Ground height at (x, z), or null outside the terrain. */
  groundAt(x: number, z: number): number | null;
  /** Height of the terrain mesh itself (it uses every other heightmap sample), for things laid on it. */
  surfaceAt(x: number, z: number): number | null;
  portals: Portal[];
  /** Fine ground tiles, where the world has them, and the material they share with the terrain. */
  tiles: TileGround | null;
  groundMaterial: StandardMaterial | null;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export async function buildLandscape(scene: Scene, world: WorldManifest, heightmapUrl: string | null, assetBase: string, tilesUrl: string | null = null): Promise<Landscape> {
  const out: AbstractMesh[] = [];
  let heights: Uint16Array | null = null;
  let tiles: TileGround | null = null;
  let groundMaterial: StandardMaterial | null = null;
  const t = world.terrain;

  // ---- Terrain
  if (t && heightmapUrl) {
    const [hb, tb] = await Promise.all([fetch(heightmapUrl).then((r) => r.arrayBuffer()), t.tiles && tilesUrl ? fetch(tilesUrl).then((r) => r.arrayBuffer()) : null]);
    heights = new Uint16Array(hb);
    if (tb) tiles = new TileGround(t.tiles!, gunzipSync(new Uint8Array(tb)));
    const step = t.resolution > 600 ? 2 : 1; // ~263k vertices for 1025² heightmaps
    const n = Math.floor((t.resolution - 1) / step) + 1;
    const positions = new Float32Array(n * n * 3);
    const colors = new Float32Array(n * n * 4);
    const uvs = new Float32Array(n * n * 2);
    const env = world.environment;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const k = r * n + c;
        const x = t.origin[0] + (c / (n - 1)) * t.size[0];
        const z = t.origin[2] + (1 - r / (n - 1)) * t.size[1];
        // Unity's heightmaps run along x (from max x) by row and along z by column.
        const hr = t.layout === "unity" ? t.resolution - 1 - c * step : r * step;
        const hc = t.layout === "unity" ? t.resolution - 1 - r * step : c * step;
        const y = (heights[hr * t.resolution + hc]! / 65535) * t.height + t.origin[1];
        positions.set([x, y, z], k * 3);
        uvs.set([x / 70, z / 70], k * 2);
      }
    }
    const indices: number[] = [];
    for (let r = 0; r < n - 1; r++)
      for (let c = 0; c < n - 1; c++) {
        const a = r * n + c, b = a + 1, d = a + n, e = d + 1;
        if (tiles && t.tiles!.over && tiles.tileAt((positions[a * 3]! + positions[e * 3]!) / 2, (positions[a * 3 + 2]! + positions[e * 3 + 2]!) / 2) >= 0) continue; // drawn by the fine tiles
        indices.push(a, d, b, b, d, e); // clockwise seen from above (Babylon is left-handed)
      }
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, indices, normals);
    // Colour by height and slope: meadow and forest floor, rock on steep faces, snow above the snowline.
    for (let k = 0; k < n * n; k++) {
      const y = positions[k * 3 + 1]!;
      const ny = normals[k * 3 + 1]!;
      const steep = smooth(0.82, 0.62, ny);
      let col: [number, number, number];
      if (t.style === "alpine") {
        const snowline = env?.snowline ?? 700;
        const noise = Math.sin(positions[k * 3]! * 0.013) * Math.cos(positions[k * 3 + 2]! * 0.011) * 60;
        const snow = smooth(snowline - 250, snowline + 50, y + noise) * (1 - steep * 0.85);
        const meadow: [number, number, number] = [0.3, 0.33, 0.19];
        const rock: [number, number, number] = [0.42, 0.4, 0.38];
        const base = meadow.map((m, i) => m * (1 - steep) + rock[i]! * steep) as [number, number, number];
        // The valley floor: under snow in winter, a light dusting otherwise.
        const dust = env?.winter ? 0.88 * (1 - steep * 0.8) : 0.12 * (1 - steep);
        col = base.map((b) => b * (1 - Math.max(snow, dust)) + 0.92 * Math.max(snow, dust)) as [number, number, number];
      } else {
        const water = env?.water?.[0]?.center[1] ?? 0;
        const sand = smooth(water + 1.6, water + 0.4, y);
        const grass: [number, number, number] = [0.35, 0.47, 0.2];
        const sandC: [number, number, number] = [0.96, 0.77, 0.69]; // pink sand
        col = grass.map((g, i) => g * (1 - sand) + sandC[i]! * sand) as [number, number, number];
      }
      colors.set([...col, 1], k * 4);
    }
    const ground = new Mesh("terrain", scene);
    const vd = new VertexData();
    vd.positions = positions;
    vd.indices = indices;
    vd.normals = normals;
    vd.colors = colors;
    vd.uvs = uvs;
    vd.applyToMesh(ground);
    const mat = new StandardMaterial("terrain-mat", scene);
    mat.diffuseColor = Color3.White();
    // Meadow detail: soft patches and grass speckle tiled every ~70 m, so the ground stops reading as paint.
    mat.diffuseTexture = env?.winter ? snowTexture(scene) : meadowTexture(scene, 1, 1);
    mat.specularColor = new Color3(0.05, 0.05, 0.05);
    ground.material = groundMaterial = mat;
    ground.receiveShadows = true;
    ground.isPickable = true;
    ground.freezeWorldMatrix();
    out.push(ground);
  }
  const groundAt = (x: number, z: number) => {
    if (!t || !heights) return null;
    if (!(tiles && !t.tiles!.over) && !inHeightmap(t, x, z)) return null;
    return groundHeight(t, heights, tiles, x, z);
  };

  // ---- Water
  for (const w of world.environment?.water ?? []) {
    let disc: Mesh;
    if (w.ring) {
      // A lake with its real shoreline, lapping a little under the bank.
      disc = new Mesh(`${w.kind}-water`, scene);
      const vd = new VertexData(), [cx, , cz] = w.center;
      vd.positions = w.ring.flatMap(([x, z]) => [cx + (x - cx) * 1.02, w.center[1], cz + (z - cz) * 1.02]);
      vd.normals = w.ring.flatMap(() => [0, 1, 0]);
      vd.uvs = w.ring.flatMap(([x, z]) => [x / 100, z / 100]);
      vd.indices = earcut(w.ring.flat());
      vd.applyToMesh(disc);
    } else {
      // Rings that widen outwards, kept centred on the viewer: one 26 km triangle underfoot loses so
      // much depth precision that it covers the shallows and the beach.
      disc = new Mesh(`${w.kind}-water`, scene);
      const vd = new VertexData(), pos: number[] = [0, 0, 0], idx: number[] = [], S = 48, radii: number[] = [];
      for (let r = 12; r < w.radius; r *= 1.7) radii.push(r);
      radii.push(w.radius);
      radii.forEach((r, i) => {
        for (let k = 0; k < S; k++) pos.push(Math.cos((k / S) * Math.PI * 2) * r, 0, Math.sin((k / S) * Math.PI * 2) * r);
        for (let k = 0; k < S; k++) {
          const a = 1 + i * S + k, b = 1 + i * S + ((k + 1) % S);
          if (!i) idx.push(0, a, b);
          else idx.push(a - S, a, b, a - S, b, b - S);
        }
      });
      vd.positions = pos;
      vd.normals = pos.map((_, i) => (i % 3 === 1 ? 1 : 0));
      vd.uvs = pos.flatMap((_, i) => (i % 3 ? [] : [pos[i]! / 100, pos[i + 2]! / 100]));
      vd.indices = idx;
      vd.applyToMesh(disc);
      const sheet = disc, reach = w.radius;
      if (reach > 5000) {
        sheet.alwaysSelectAsActiveMesh = true;
        scene.onBeforeRenderObservable.add(() => {
          const c = scene.activeCamera;
          // In steps, never centred exactly: a corner straight under a level camera has no depth.
          if (c) sheet.position.set(Math.round(c.globalPosition.x / 4) * 4 + 1.37, w.center[1], Math.round(c.globalPosition.z / 4) * 4 + 1.63);
        });
      }
      disc.position.set(w.center[0], w.center[1], w.center[2]);
    }
    const m = new StandardMaterial("water", scene); // "water" → realistic water in realism.ts
    m.diffuseColor = new Color3(0.05, 0.25, 0.32);
    m.backFaceCulling = false;
    disc.material = m;
    disc.isPickable = false;
    out.push(disc);
  }

  for (const l of world.landmarks ?? []) out.push(...lighthouse(scene, l));

  // ---- Imported Unity shapes
  for (const p of world.primitives ?? []) {
    const m = primitive(scene, p.shape);
    if (!m) continue;
    place(m, p);
    m.material = material(scene, p.material, assetBase);
    m.checkCollisions = true;
    out.push(m);
  }

  // ---- Generated cities (packages/worldgen): one thin-instanced mesh per batch, invisible colliders.
  for (const city of world.generated ?? []) out.push(...generatedCity(scene, city));

  // ---- Portals to other worlds
  const portals = (world.portals ?? []).map((p) => ({ ...p, rotationY: portalFacing(p, world.defaultSpawn.position) }));
  for (const p of portals) out.push(...portal(scene, p));

  const surfaceAt = (x: number, z: number) => {
    if (!t || !heights) return null;
    if (tiles && (t.tiles!.over ? tiles.tileAt(x, z) >= 0 : !inHeightmap(t, x, z))) return groundHeight(t, heights, tiles, x, z);
    const res = t.resolution;
    const step = res > 600 ? 2 : 1;
    const g = terrainGrid(t, x, z);
    const n = Math.floor((res - 1) / step);
    const cr = Math.min(Math.max(g.row / step, 0), n - 0.001), cc = Math.min(Math.max(g.col / step, 0), n - 0.001);
    const i = Math.floor(cr), j = Math.floor(cc), fr = cr - i, fc = cc - j;
    const h = (r: number, c: number) => heights![r * step * res + c * step]!;
    // The mesh splits each grid cell into two triangles; follow the same split.
    const raw = fr + fc <= 1
      ? h(i, j) + (h(i, j + 1) - h(i, j)) * fc + (h(i + 1, j) - h(i, j)) * fr
      : h(i + 1, j + 1) + (h(i + 1, j) - h(i + 1, j + 1)) * (1 - fc) + (h(i, j + 1) - h(i + 1, j + 1)) * (1 - fr);
    return (raw / 65535) * t.height + t.origin[1];
  };
  return { meshes: out, groundAt, surfaceAt, portals, tiles, groundMaterial };
}

/**
 * The imported houses' models and furniture (converted FBX → GLB). Tens of megabytes for one house, so
 * main.ts asks for them only once somebody is near. Each model loads once; its meshes are copied.
 */
export async function furnish(scene: Scene, world: WorldManifest, assetBase: string): Promise<AbstractMesh[]> {
  const out: AbstractMesh[] = [];
  const byFile = new Map<string, Placement[]>();
  for (const m of world.meshes ?? []) byFile.set(m.file, [...(byFile.get(m.file) ?? []), m]);
  await Promise.all(
    [...byFile.entries()].map(async ([file, placements]) => {
      const url = assetBase + encodeURI(file.replace(/\.[^.]+$/, ".glb"));
      let container;
      try {
        // The shrunk copy (packages/world/scripts/shrink-unity.mjs) where there is one.
        container = await LoadAssetContainerAsync(url.replace(/\.glb$/, ".lite.glb"), scene).catch(() => LoadAssetContainerAsync(url, scene));
      } catch {
        console.info("model not converted yet:", file);
        return;
      }
      container.addAllToScene(); // materials and textures belong to the scene; the sources stay hidden
      const sources = container.meshes.filter((m): m is Mesh => m instanceof Mesh && m.getTotalVertices() > 0);
      for (const m of container.meshes) m.setEnabled(false);
      // glTF is right-handed; Unity (and this scene) are left-handed. Unity's own FBX import negates
      // X, so bake the same mirror into each source mesh once (faces are flipped to match).
      for (const src of sources) {
        src.parent = null;
        src.bakeTransformIntoVertices(Matrix.Scaling(-1, 1, 1));
      }
      // Unity splits multi-material meshes into "<name>_MeshPartN" objects that share one transform;
      // the converted model keeps one mesh, so place it once.
      const seen = new Set<string>();
      for (const pl of placements as (Placement & { mesh: string | null })[]) {
        const base = pl.mesh?.replace(/_MeshPart\d+$/, "") ?? null;
        const key = `${base}@${pl.position.join(",")}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const picks = base ? sources.filter((s) => s.name === base || s.name.startsWith(base + "_primitive") || s.parent?.name === base) : sources;
        for (const src of picks) {
          const inst = src.clone(`${pl.name ?? src.name}`, null, true, false);
          if (!inst) continue;
          inst.parent = null;
          place(inst, pl);
          if (pl.material?.texture || pl.material?.color) inst.material = material(scene, pl.material, assetBase);
          inst.checkCollisions = true;
          inst.setEnabled(true);
          out.push(inst);
        }
      }
      // The sources have done their work (the tiles alone are 20,000 nodes to look through every frame).
      // Shapes and materials that copies use live on with the copies.
      for (const m of container.meshes) m.dispose(true, false);
      for (const n of container.transformNodes) n.dispose(true, false);
    }),
  );
  return out;
}

/** The middle of the imported house and how far it reaches (m), or null in a world without one. */
export function furnished(world: Pick<WorldManifest, "meshes">): { x: number; z: number; r: number } | null {
  const at = (world.meshes ?? []).map((m) => m.position);
  if (!at.length) return null;
  const mid = (k: 0 | 2) => (Math.min(...at.map((p) => p[k])) + Math.max(...at.map((p) => p[k]))) / 2, x = mid(0), z = mid(2);
  return { x, z, r: Math.max(...at.map((p) => Math.hypot(p[0] - x, p[2] - z))) };
}

/** Unit shapes with their bottom at y = 0, matching InstanceBatch transforms. */
function unitShape(scene: Scene, shape: InstanceBatch["shape"]): Mesh {
  let m: Mesh;
  switch (shape) {
    case "box":
      m = MeshBuilder.CreateBox("gen-box", { size: 1 }, scene);
      m.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0));
      return m;
    case "cylinder":
      m = MeshBuilder.CreateCylinder("gen-cyl", { height: 1, diameter: 1, tessellation: 20 }, scene);
      m.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0));
      return m;
    case "cone":
      m = MeshBuilder.CreateCylinder("gen-cone", { height: 1, diameterTop: 0, diameterBottom: 1, tessellation: 10 }, scene);
      m.bakeTransformIntoVertices(Matrix.Translation(0, 0.5, 0));
      return m;
    case "dome":
      return MeshBuilder.CreateSphere("gen-dome", { diameterX: 1, diameterY: 2, diameterZ: 1, slice: 0.5, segments: 20 }, scene);
    case "gable": {
      // Triangular prism: 1 wide (x), 1 high (y), 1 deep (z), ridge along z.
      m = new Mesh("gen-gable", scene);
      const p = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0, 1, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0, 1, 0.5];
      const positions: number[] = [], indices: number[] = [];
      const quad = (a: number, b: number, c: number, d: number) => {
        const base = positions.length / 3;
        for (const v of [a, b, c, d]) positions.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
      };
      const tri = (a: number, b: number, c: number) => {
        const base = positions.length / 3;
        for (const v of [a, b, c]) positions.push(p[v * 3]!, p[v * 3 + 1]!, p[v * 3 + 2]!);
        indices.push(base, base + 1, base + 2);
      };
      tri(0, 2, 1); tri(3, 4, 5); quad(0, 3, 5, 2); quad(1, 2, 5, 4); quad(0, 1, 4, 3);
      const normals: number[] = [];
      VertexData.ComputeNormals(positions, indices, normals);
      Object.assign(new VertexData(), { positions, indices, normals }).applyToMesh(m);
      // Faces must point outwards (the last quad is the floor, so its normal must point down);
      // inward faces render black under any light.
      const n = m.getVerticesData("normal")!;
      if (n[n.length - 2]! > 0) m.flipFaces(true);
      return m;
    }
  }
}

function generatedCity(scene: Scene, city: GeneratedCity): Mesh[] {
  const out: Mesh[] = [];
  for (const [i, b] of city.batches.entries()) {
    const mesh = unitShape(scene, b.shape);
    mesh.name = `gen-${city.spec}-${i}-${b.shape}`;
    const mat = new StandardMaterial(`gen-${city.spec}-${i}`, scene);
    mat.diffuseColor = new Color3(...b.material.color);
    mat.specularColor = new Color3(0.06, 0.06, 0.06);
    if (b.material.emissive) mat.emissiveColor = new Color3(...b.material.emissive);
    mesh.material = mat;
    const matrices = new Float32Array(b.transforms.length * 16);
    const colors = new Float32Array(b.transforms.length * 4);
    b.transforms.forEach((t, k) => {
      Matrix.Compose(new Vector3(t[4], t[5], t[6]), Quaternion.RotationAxis(Vector3.Up(), t[3]!), new Vector3(t[0], t[1], t[2])).copyToArray(matrices, k * 16);
      colors.set(t.length >= 10 ? [t[7]!, t[8]!, t[9]!, 1] : [1, 1, 1, 1], k * 4);
    });
    mesh.thinInstanceSetBuffer("matrix", matrices, 16, true);
    mesh.thinInstanceSetBuffer("color", colors, 4, true);
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    out.push(mesh);
  }
  // Buildings are solid: invisible boxes for walking collisions (never drawn).
  const proto = MeshBuilder.CreateBox(`gen-${city.spec}-collider`, { size: 1 }, scene);
  proto.isVisible = false;
  proto.isPickable = false;
  for (const [k, c] of city.colliders.entries()) {
    const box = proto.createInstance(`gen-${city.spec}-collider-${k}`);
    box.position.set(c[0]!, c[1]!, c[2]!);
    box.scaling.set(c[3]!, c[4]!, c[5]!);
    box.rotation.y = c[6]!;
    box.checkCollisions = true;
    box.isPickable = false;
    box.isVisible = false; // instances don't inherit the source's isVisible; without this they draw as black slabs
  }
  return out;
}

function place(m: Mesh, p: Placement) {
  m.position.set(p.position[0], p.position[1], p.position[2]);
  m.rotationQuaternion = new Quaternion(p.rotation[0], p.rotation[1], p.rotation[2], p.rotation[3]);
  m.scaling.set(p.scale[0], p.scale[1], p.scale[2]);
}

/** Unity's built-in meshes, at Unity's sizes. */
function primitive(scene: Scene, shape: string): Mesh | null {
  switch (shape) {
    case "cube":
      return MeshBuilder.CreateBox("cube", { size: 1 }, scene);
    case "cylinder":
      return MeshBuilder.CreateCylinder("cylinder", { height: 2, diameter: 1, tessellation: 24 }, scene);
    case "sphere":
      return MeshBuilder.CreateSphere("sphere", { diameter: 1, segments: 16 }, scene);
    case "capsule":
      return MeshBuilder.CreateCapsule("capsule", { height: 2, radius: 0.5 }, scene);
    case "plane": {
      const m = MeshBuilder.CreateGround("plane", { width: 10, height: 10 }, scene);
      return m;
    }
    case "quad":
      return MeshBuilder.CreatePlane("quad", { size: 1, sideOrientation: Mesh.DOUBLESIDE }, scene);
  }
  return null;
}

const matCache = new Map<string, StandardMaterial>();
function material(scene: Scene, w: WorldMaterial | undefined, assetBase: string): StandardMaterial {
  const key = JSON.stringify(w ?? {});
  const hit = matCache.get(key);
  if (hit) return hit;
  const m = new StandardMaterial(w?.name ?? "unity", scene);
  const c = w?.color ?? [0.8, 0.8, 0.8, 1];
  m.diffuseColor = new Color3(c[0], c[1], c[2]);
  if (c[3] < 1 || w?.transparent) m.alpha = Math.max(0.25, c[3]);
  if (w?.texture) {
    // The shrunk copy (packages/world/scripts/shrink-unity.mjs), or the original where there's none.
    const file = assetBase + encodeURI(w.texture.replace(/\.[^.]+$/, "")), original = () => tex.updateURL(`${file}.png`, null, undefined);
    let tried = false;
    const tex: Texture = new Texture(`${file}.webp`, scene, undefined, undefined, undefined, undefined, () => {
      if (!tried) (tried = true), setTimeout(original);
    });
    if (w.tiling) {
      tex.uScale = w.tiling[0];
      tex.vScale = w.tiling[1];
    }
    m.diffuseTexture = tex;
  }
  m.specularColor = new Color3(0.1, 0.1, 0.1).scale(1 + (w?.smoothness ?? 0) * 3);
  matCache.set(key, m);
  return m;
}

/** A white tower with its lantern, gallery and keeper's base; St David's wears red bands. */
function lighthouse(scene: Scene, l: Landmark): Mesh[] {
  const [x, y, z] = l.position, H = l.height, r = H > 25 ? 3.6 : 2.6;
  const paint = (name: string, c: Color3, glow = false) => {
    const m = new StandardMaterial(`lighthouse-${name}`, scene);
    m.diffuseColor = c;
    m.specularColor = new Color3(0.1, 0.1, 0.1);
    if (glow) m.emissiveColor = new Color3(1, 0.85, 0.5);
    return m;
  };
  const white = paint("white", new Color3(0.93, 0.93, 0.9)), red = paint("red", new Color3(0.62, 0.12, 0.1)), light = paint("light", new Color3(1, 0.93, 0.75), true);
  const out: Mesh[] = [];
  const ring = (y0: number, y1: number, r0: number, r1: number, m: StandardMaterial, sides = 28) => {
    const c = MeshBuilder.CreateCylinder("lighthouse", { height: y1 - y0, diameterBottom: r0 * 2, diameterTop: r1 * 2, tessellation: sides }, scene);
    c.position.set(x, y + (y0 + y1) / 2, z);
    c.material = m;
    c.checkCollisions = true;
    out.push(c);
  };
  const at = (t: number) => r * (1 - 0.42 * t), body = H * 0.84;
  const bands = l.band ? 5 : 1;
  for (let k = 0; k < bands; k++) ring((k / bands) * body - (k ? 0 : 1), ((k + 1) / bands) * body, at(k / bands), at((k + 1) / bands), l.band && k % 2 ? red : white);
  ring(body, body + 0.35, r * 0.95, r * 0.95, white); // gallery
  ring(body + 0.35, body + 0.35 + H * 0.08, r * 0.42, r * 0.42, light, 12);
  ring(body + 0.35 + H * 0.08, H, r * 0.5, 0.05, l.band ? white : red, 20);
  ring(-1, 3.2, r * 1.9, r * 1.9, white, 8);
  return out;
}

/** Each destination's colour, so a portal hints where it goes before you read the label. */
const PORTAL_TINT: Record<string, [string, string]> = {
  "emerald-city": ["#17c38b", "#7dffcf"],
  davos: ["#6fb8ff", "#e6f4ff"],
  bermuda: ["#19c6c0", "#ffd2a6"],
};

/**
 * A gateway to another world: an upright emerald ring with the Hub ring's three colours orbiting
 * it, a swirling veil tinted for the destination, a faceted plinth, rising sparks and a label.
 * Walk through it (or click it) to travel. All unlit, so it glows the same in any light.
 */
function portal(scene: Scene, p: Portal): Mesh[] {
  const [tint, light] = PORTAL_TINT[p.to] ?? ["#17c38b", "#e9fff6"];
  const root = new TransformNode(`portal-${p.to}`, scene);
  root.position.set(p.position[0], p.position[1], p.position[2]);
  root.rotation.y = p.rotationY ?? 0;
  const unlit = (name: string, color: Color3, alpha = 1) => {
    const m = new StandardMaterial(name, scene);
    m.emissiveColor = color;
    m.diffuseColor = Color3.Black();
    m.specularColor = Color3.Black();
    m.disableLighting = true;
    m.alpha = alpha;
    return m;
  };
  const CY = 2.4; // centre of the opening

  // Ring: upright (a torus lies flat by default), emerald.
  const ring = MeshBuilder.CreateTorus(`portal-${p.to}-ring`, { diameter: 4.3, thickness: 0.22, tessellation: 64 }, scene);
  ring.parent = root;
  ring.rotation.x = Math.PI / 2;
  ring.position.y = CY;
  ring.material = unlit(`portal-${p.to}-mat`, Color3.FromHexString("#17c38b").scale(1.6));

  // The Hub ring's magenta, indigo and cyan as three fine rings orbiting just outside it.
  const arcs: Mesh[] = [];
  ["#e6007e", "#5a4fd6", "#009ee3"].forEach((hex, k) => {
    const arc = MeshBuilder.CreateTorus(`portal-${p.to}-arc${k}`, { diameter: 4.7 + k * 0.14, thickness: 0.03, tessellation: 64 }, scene);
    arc.parent = root;
    arc.rotation.x = Math.PI / 2;
    arc.position.y = CY;
    arc.material = unlit(`portal-${p.to}-arc${k}-mat`, Color3.FromHexString(hex).scale(1.4), 0.85);
    arc.isPickable = false;
    arcs.push(arc);
  });

  // Veil: a soft vortex in the destination's colour, slowly turning.
  const vt = new DynamicTexture(`portal-${p.to}-swirl`, { width: 256, height: 256 }, scene, true);
  {
    const ctx = vt.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(128, 128, 4, 128, 128, 128);
    g.addColorStop(0, light);
    g.addColorStop(0.35, tint + "cc");
    g.addColorStop(0.85, tint + "55");
    g.addColorStop(1, tint + "00");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = light + "40";
    ctx.lineWidth = 3;
    for (let arm = 0; arm < 5; arm++) {
      ctx.beginPath();
      for (let t = 0; t < 1; t += 0.02) {
        const a = arm * ((Math.PI * 2) / 5) + t * 5.5;
        const r = 8 + t * 116;
        ctx.lineTo(128 + Math.cos(a) * r, 128 + Math.sin(a) * r);
      }
      ctx.stroke();
    }
    vt.hasAlpha = true;
    vt.update();
  }
  const disc = MeshBuilder.CreateDisc(`portal-${p.to}-veil`, { radius: 2.05, tessellation: 64, sideOrientation: Mesh.DOUBLESIDE }, scene);
  disc.parent = root;
  disc.position.y = CY;
  const veil = unlit(`portal-${p.to}-veil-mat`, Color3.White(), 0.9);
  veil.diffuseTexture = vt;
  veil.emissiveTexture = vt;
  veil.opacityTexture = vt;
  veil.backFaceCulling = false;
  disc.material = veil;

  // Plinth: a low hexagonal step with a glowing rim, so the portal stands on something.
  const plinth = MeshBuilder.CreateCylinder(`portal-${p.to}-plinth`, { height: 0.25, diameterTop: 3.6, diameterBottom: 4.0, tessellation: 6 }, scene);
  plinth.parent = root;
  plinth.position.y = 0.125;
  const stone = new StandardMaterial(`portal-${p.to}-stone`, scene); // lit; realism makes it PBR stone
  stone.diffuseColor = new Color3(0.16, 0.19, 0.23);
  plinth.material = stone;
  const rim = MeshBuilder.CreateTorus(`portal-${p.to}-rim`, { diameter: 3.65, thickness: 0.05, tessellation: 6 }, scene);
  rim.parent = root;
  rim.position.y = 0.26;
  rim.rotation.y = Math.PI / 6;
  rim.material = unlit(`portal-${p.to}-rim-mat`, Color3.FromHexString(tint).scale(1.3));
  rim.isPickable = false;

  // Sparks rising through the opening.
  const spark = new DynamicTexture(`portal-${p.to}-spark`, { width: 32, height: 32 }, scene, false);
  {
    const ctx = spark.getContext() as CanvasRenderingContext2D;
    const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "#ffffffff");
    g.addColorStop(1, "#ffffff00");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 32, 32);
    spark.hasAlpha = true;
    spark.update();
  }
  const ps = new ParticleSystem(`portal-${p.to}-sparks`, 90, scene);
  ps.particleTexture = spark;
  ps.emitter = plinth; // follows the portal if it is moved onto the floor later
  ps.minEmitBox = new Vector3(-1.4, 0, -0.3);
  ps.maxEmitBox = new Vector3(1.4, 0, 0.3);
  ps.color1 = Color4.FromHexString(light + "ff");
  ps.color2 = Color4.FromHexString(tint + "ff");
  ps.colorDead = new Color4(0, 0, 0, 0);
  ps.minSize = 0.05;
  ps.maxSize = 0.14;
  ps.minLifeTime = 1.2;
  ps.maxLifeTime = 2.6;
  ps.emitRate = 30;
  ps.direction1 = new Vector3(-0.15, 1, -0.15);
  ps.direction2 = new Vector3(0.15, 1.6, 0.15);
  ps.minEmitPower = 0.6;
  ps.maxEmitPower = 1.2;
  ps.gravity = new Vector3(0, -0.15, 0);
  ps.blendMode = ParticleSystem.BLENDMODE_ADD;
  ps.start();

  // Label: small "PORTAL TO" over the destination's name, always facing you.
  const label = MeshBuilder.CreatePlane(`portal-${p.to}-label`, { width: 4.4, height: 1.3 }, scene);
  label.parent = root;
  label.position.y = CY + 3.1;
  label.billboardMode = Mesh.BILLBOARDMODE_Y;
  const tex = new DynamicTexture(`portal-${p.to}-text`, { width: 704, height: 208 }, scene, true);
  {
    const ctx = tex.getContext() as CanvasRenderingContext2D;
    ctx.clearRect(0, 0, 704, 208);
    ctx.textAlign = "center";
    ctx.fillStyle = light;
    ctx.font = "600 34px Montserrat, system-ui, sans-serif";
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "10px";
    ctx.fillText("PORTAL TO", 352, 52);
    ctx.fillStyle = "#ffffff";
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "6px";
    let size = 92; // shrink long names to fit
    do ctx.font = `800 ${size}px Montserrat, system-ui, sans-serif`;
    while (ctx.measureText(p.label.toUpperCase()).width > 640 && (size -= 4) > 40);
    ctx.shadowColor = tint;
    ctx.shadowBlur = 18;
    ctx.fillText(p.label.toUpperCase(), 352, 150);
    tex.hasAlpha = true;
    tex.update();
  }
  const lm = unlit(`portal-${p.to}-label-mat`, Color3.White());
  lm.diffuseTexture = tex;
  lm.useAlphaFromDiffuseTexture = true;
  lm.emissiveTexture = tex;
  label.material = lm;

  const parts = [ring, disc, label, plinth];
  for (const m of [...parts, ...arcs, rim]) m.metadata = { portal: p.to };
  let t = 0;
  scene.onBeforeRenderObservable.add(() => {
    const dt = scene.getEngine().getDeltaTime() / 1000;
    t += dt;
    if (veil.diffuseTexture) (veil.diffuseTexture as DynamicTexture).wAng = -t * 0.6;
    // Gyroscope: each ring tilts gently around a different axis.
    arcs.forEach((a, k) => {
      a.rotation.x = Math.PI / 2 + Math.sin(t * (0.5 + k * 0.17) + k * 2.1) * 0.22;
      a.rotation.y = Math.cos(t * (0.4 + k * 0.13) + k) * 0.22;
    });
    veil.alpha = 0.8 + Math.sin(t * 2.2) * 0.1;
  });
  return [...parts, ...arcs, rim];
}

/** A tileable mottled texture around mid-grey-white: soft light and dark patches plus fine speckle. */
/** Lying snow: faint wind ripples and grain. */
function snowTexture(scene: Scene): Texture {
  const S = 512, t = new DynamicTexture("snow-cover", { width: S, height: S }, scene, true), g = t.getContext() as CanvasRenderingContext2D;
  const im = g.createImageData(S, S), k = (2 * Math.PI) / S;
  let seed = 31;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const v = 246 + 4 * Math.sin(k * (3 * x + 2 * y) + 2 * Math.sin(k * 2 * y)) + 3 * Math.sin(k * (11 * x - 7 * y) + Math.sin(k * 5 * x)) + (rnd() - 0.5) * 7, i = (y * S + x) * 4;
      im.data.set([v - 2, v, v + 3, 255], i);
    }
  g.putImageData(im, 0, 0);
  t.update();
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

function meadowTexture(scene: Scene, uScale: number, vScale: number): Texture {
  const S = 512;
  const t = new DynamicTexture("meadow", { width: S, height: S }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  g.fillStyle = "#fbfbfb";
  g.fillRect(0, 0, S, S);
  let seed = 29;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const blob = (x: number, y: number, r: number, c: string) => {
    for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S], [S, S], [-S, -S], [S, -S], [-S, S]]) {
      const gr = g.createRadialGradient(x + dx!, y + dy!, 0, x + dx!, y + dy!, r);
      gr.addColorStop(0, c);
      gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr;
      g.fillRect(x + dx! - r, y + dy! - r, r * 2, r * 2);
    }
  };
  for (let i = 0; i < 70; i++) blob(rnd() * S, rnd() * S, 30 + rnd() * 90, rnd() < 0.5 ? "rgba(255,255,255,0.08)" : "rgba(40,50,20,0.07)");
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = rnd() < 0.5 ? `rgba(255,255,240,${0.06 * rnd()})` : `rgba(20,30,10,${0.07 * rnd()})`;
    g.fillRect(rnd() * S, rnd() * S, 1 + rnd() * 2, 1 + rnd() * 2);
  }
  t.update();
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.uScale = uScale;
  t.vScale = vScale;
  t.anisotropicFilteringLevel = 8;
  return t;
}
