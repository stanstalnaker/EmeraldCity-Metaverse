/**
 * Fine ground in tiles (Davos town; the whole of Bermuda). Tiles near the viewer are drawn at full
 * detail, far ones at a half to an eighth of it, with short skirts so no gap shows where the detail
 * changes. A few are rebuilt per frame as you move, so a phone never carries the island at full detail.
 */
import { Color3, Mesh, PBRMaterial, StandardMaterial, VertexData, type AbstractMesh, type Scene } from "@babylonjs/core";
import { COVER, inHeightmap, type Terrain, type TileGround } from "@emerald-city/world";

type RGB = [number, number, number];

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

const TROPICAL: Record<number, RGB> = {
  [COVER.GRASS]: [0.36, 0.44, 0.2], [COVER.SAND]: [0.96, 0.77, 0.69], [COVER.WOOD]: [0.19, 0.28, 0.13], [COVER.ROCK]: [0.62, 0.58, 0.49],
  [COVER.LAWN]: [0.35, 0.5, 0.2], [COVER.PAVED]: [0.55, 0.53, 0.48], [COVER.FIELD]: [0.42, 0.34, 0.22],
};
const ALPINE: Record<number, RGB> = {
  [COVER.GRASS]: [0.37, 0.42, 0.24], [COVER.SAND]: [0.6, 0.56, 0.48], [COVER.WOOD]: [0.24, 0.27, 0.17], [COVER.ROCK]: [0.42, 0.4, 0.38],
  [COVER.LAWN]: [0.37, 0.48, 0.25], [COVER.PAVED]: [0.47, 0.46, 0.44], [COVER.FIELD]: [0.4, 0.36, 0.25],
};

/** Davos in winter: snow over everything flat, streets and yards cleared to slush, rock on the steep faces. */
const WINTER: Record<number, RGB> = {
  [COVER.GRASS]: [0.8, 0.84, 0.9], [COVER.SAND]: [0.76, 0.79, 0.84], [COVER.WOOD]: [0.66, 0.7, 0.74], [COVER.ROCK]: [0.52, 0.53, 0.55],
  [COVER.LAWN]: [0.82, 0.86, 0.92], [COVER.PAVED]: [0.68, 0.7, 0.74], [COVER.FIELD]: [0.8, 0.84, 0.9],
};

export interface TileMeshes {
  update(x: number, z: number, budgetMs?: number): void;
  /** Everything around a point, now (before someone is stood there). */
  preload(x: number, z: number): void;
  meshes(): AbstractMesh[];
}

/** Which detail step a tile is drawn at, by distance from its edge. */
export const tileStep = (d: number, scale: number) => (d < 420 * scale ? 1 : d < 1100 * scale ? 2 : d < 3200 * scale ? 4 : 8);

export function buildTiles(scene: Scene, terrain: Terrain, g: TileGround, mat: StandardMaterial, sea: number | null, detail: number, adopt: (m: AbstractMesh[]) => void, release: (m: AbstractMesh[]) => void, bed?: (x: number, z: number) => number | null, winter = false): TileMeshes {
  const t = g.t, side = t.cell * t.n, m = t.n + 1;
  const palette = winter ? WINTER : terrain.style === "alpine" ? ALPINE : TROPICAL;
  const drawn = new Map<number, { step: number; mesh: Mesh; shoal: Mesh | null }>();
  // Tiles around a finer heightmap leave its square open.
  const hole = !t.over;

  const build = (k: number, step: number): Mesh => {
    const [ti, tj] = t.index[k]!;
    const x0 = t.origin[0] + ti * side, z0 = t.origin[1] + tj * side;
    const n = t.n / step, w = n + 1, cell = t.cell * step;
    const rim = w * 4;
    const pos = new Float32Array((w * w + rim) * 3), nor = new Float32Array((w * w + rim) * 3), col = new Float32Array((w * w + rim) * 4), uv = new Float32Array((w * w + rim) * 2);
    const h = (r: number, c: number) => {
      if (r >= 0 && c >= 0 && r < m && c < m) return g.sample(k, r, c);
      return g.height(x0 + c * t.cell, z0 + r * t.cell);
    };
    for (let r = 0; r < w; r++)
      for (let c = 0; c < w; c++) {
        const v = r * w + c, R = r * step, C = c * step;
        const y = g.sample(k, R, C), x = x0 + c * cell, z = z0 + r * cell;
        const e = h(R, C + 1) ?? y, o = h(R, C - 1) ?? y, n1 = h(R + 1, C) ?? y, s = h(R - 1, C) ?? y;
        const nx = (o - e) / (2 * t.cell), nz = (s - n1) / (2 * t.cell), l = Math.hypot(nx, 1, nz);
        pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z;
        nor[v * 3] = nx / l; nor[v * 3 + 1] = 1 / l; nor[v * 3 + 2] = nz / l;
        uv[v * 2] = x / 70; uv[v * 2 + 1] = z / 70;
        const base = palette[g.covers[k * m * m + R * m + C]!] ?? palette[0]!;
        // Gentle large-scale variation, bare rock on the steep faces, wet sand and turquoise shallows.
        const vary = 1 + 0.1 * Math.sin(x * 0.021 + z * 0.013) * Math.cos(z * 0.017 - x * 0.008) + 0.05 * Math.sin(x * 0.11) * Math.sin(z * 0.09);
        const steep = smooth(0.8, 0.6, 1 / l), rock = palette[COVER.ROCK]!;
        let rr = base[0] * vary * (1 - steep) + rock[0] * steep, gg = base[1] * vary * (1 - steep) + rock[1] * steep, bb = base[2] * vary * (1 - steep) + rock[2] * steep;
        if (sea !== null && y < sea + 0.35) {
          const wet = smooth(sea + 0.35, sea - 0.1, y) * 0.25;
          rr *= 1 - wet; gg *= 1 - wet; bb *= 1 - wet;
        }
        col[v * 4] = rr; col[v * 4 + 1] = gg; col[v * 4 + 2] = bb; col[v * 4 + 3] = 1;
      }
    const idx: number[] = [];
    for (let r = 0; r < n; r++)
      for (let c = 0; c < n; c++) {
        if (hole) {
          const cx = x0 + (c + 0.5) * cell, cz = z0 + (r + 0.5) * cell;
          if (inHeightmap(terrain, cx, cz)) continue;
        }
        const a = r * w + c, b = a + 1, d = a + w, e = d + 1;
        idx.push(a, b, d, b, e, d);
      }
    // Skirts.
    const drop = 1.5 + step * 1.5;
    let q = w * w;
    const edges = [0, 1, 2, 3].map((s) => Array.from({ length: w }, (_, i) => (s === 0 ? i : s === 1 ? n * w + i : s === 2 ? i * w : i * w + n)));
    edges.forEach((edge, s) => {
      const first = q;
      for (const v of edge) {
        pos.set([pos[v * 3]!, pos[v * 3 + 1]! - drop, pos[v * 3 + 2]!], q * 3);
        nor.set(nor.subarray(v * 3, v * 3 + 3), q * 3);
        col.set(col.subarray(v * 4, v * 4 + 4), q * 4);
        uv.set(uv.subarray(v * 2, v * 2 + 2), q * 2);
        q++;
      }
      for (let i = 0; i < n; i++) {
        const a = edge[i]!, b = edge[i + 1]!, c = first + i, d = c + 1;
        if (s === 0 || s === 3) idx.push(a, c, b, b, c, d);
        else idx.push(a, b, c, b, d, c);
      }
    });
    const mesh = new Mesh("terrain-tile", scene);
    const vd = new VertexData();
    vd.positions = pos; vd.normals = nor; vd.colors = col; vd.uvs = uv; vd.indices = idx;
    vd.applyToMesh(mesh);
    mesh.material = mat;
    mesh.receiveShadows = true;
    mesh.isPickable = step === 1; // so you can click the ground near you to walk
    mesh.freezeWorldMatrix();
    adopt([mesh]);
    release([mesh]); // ground receives shadows but doesn't need to cast them
    return mesh;
  };

  // Shallows: a clear turquoise sheet over the sand, thinning at the water's edge and into the deep.
  let lagoon: PBRMaterial | null = null;
  if (sea !== null) {
    lagoon = new PBRMaterial("shallows", scene);
    lagoon.albedoColor = Color3.White();
    lagoon.metallic = 0;
    lagoon.roughness = 0.12;
    lagoon.indexOfRefraction = 1.33;
    lagoon.zOffset = -1;
  }
  const shoalOf = (k: number, step: number): Mesh | null => {
    // On phones the far shallows, already lost in the haze, aren't worth a see-through layer each.
    if (!lagoon || sea === null || (step === 8 && detail < 1)) return null;
    const [ti, tj] = t.index[k]!, s = step, n = t.n / s, w = n + 1, cell = t.cell * s;
    const x0 = t.origin[0] + ti * side, z0 = t.origin[1] + tj * side;
    const pos = new Float32Array(w * w * 3), nor = new Float32Array(w * w * 3), col = new Float32Array(w * w * 4), a = new Float32Array(w * w);
    let any = false;
    for (let r = 0; r < w; r++) for (let c = 0; c < w; c++) {
      const v = r * w + c, x = x0 + c * cell, z = z0 + r * cell;
      const y = hole && inHeightmap(terrain, x, z) ? bed?.(x, z) ?? sea : g.sample(k, r * s, c * s), d = sea - y;
      a[v] = d <= 0 ? 0 : (0.25 + 0.6 * smooth(0, 1.2, d)) * (1 - smooth(1.8, 6.6, d));
      any ||= a[v]! > 0.02;
      const deep = smooth(0.3, 4.5, d);
      pos.set([x, sea + 0.05, z], v * 3);
      nor.set([0, 1, 0], v * 3);
      col.set([0.3 - 0.27 * deep, 0.8 - 0.32 * deep, 0.76 - 0.2 * deep, a[v]!], v * 4);
    }
    if (!any) return null;
    const idx: number[] = [];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      const p = r * w + c, q = p + 1, d = p + w, e = d + 1;
      if (a[p]! + a[q]! + a[d]! + a[e]! > 0.02) idx.push(p, q, d, q, e, d);
    }
    const mesh = new Mesh("shallows", scene), vd = new VertexData();
    vd.positions = pos; vd.normals = nor; vd.colors = col; vd.indices = idx;
    vd.applyToMesh(mesh);
    mesh.hasVertexAlpha = true;
    mesh.material = lagoon;
    mesh.isPickable = false;
    mesh.freezeWorldMatrix();
    return mesh;
  };

  /** From a point to the tile's nearest edge (0 inside it). */
  const distance = (k: number, x: number, z: number) => {
    const [i, j] = t.index[k]!, h = side / 2;
    return Math.hypot(Math.max(Math.abs(x - t.origin[0] - i * side - h) - h, 0), Math.max(Math.abs(z - t.origin[1] - j * side - h) - h, 0));
  };
  const draw = (k: number, step: number) => {
    const old = drawn.get(k);
    drawn.set(k, { step, mesh: build(k, step), shoal: shoalOf(k, step) });
    old?.mesh.dispose();
    old?.shoal?.dispose();
  };
  const run = (x: number, z: number, budgetMs: number) => {
    const t0 = performance.now(), jobs: { k: number; step: number; d: number }[] = [];
    for (let k = 0; k < t.index.length; k++) {
      const d = distance(k, x, z), step = tileStep(d, detail), now = drawn.get(k)?.step;
      // Sharpen at once; soften only well past the line, so walking along it doesn't rebuild tiles.
      if (now === undefined || step < now || (step > now && tileStep(d / 1.2, detail) > now)) jobs.push({ k, step, d });
    }
    jobs.sort((p, q) => p.d - q.d);
    for (const j of jobs) {
      draw(j.k, j.step);
      if (performance.now() - t0 > budgetMs) return;
    }
  };
  return {
    update: (x, z, budgetMs = 3) => run(x, z, budgetMs),
    preload: (x, z) => run(x, z, Infinity),
    meshes: () => [...drawn.values()].map((d) => d.mesh),
  };
}
