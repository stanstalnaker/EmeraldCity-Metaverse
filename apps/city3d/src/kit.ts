/**
 * Plain geometry for the houses built in code: flat faces gathered into one part per material, so a
 * whole house is a dozen draw calls. x is east, z north, y up; angles are degrees from east to north.
 */
import { DynamicTexture, Mesh, Texture, VertexData, type Material, type Scene, type TransformNode } from "@babylonjs/core";
import earcut from "earcut";

export type XZ = [number, number];
export type V3 = [number, number, number];
export interface Part {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}
type Ends = { bottom?: boolean; top?: boolean };

export const at = (r: number, deg: number): XZ => [r * Math.cos((deg * Math.PI) / 180), r * Math.sin((deg * Math.PI) / 180)];
export const round = (x: number, z: number, r: number, n: number, turn = 0): XZ[] => Array.from({ length: n }, (_, i) => at(r, turn + (i * 360) / n)).map(([a, b]) => [x + a, z + b]);
/** The outline between two radii and two angles. */
export const sector = (r0: number, r1: number, a: number, b: number, step = 7.5): XZ[] => {
  const n = Math.max(1, Math.ceil((b - a) / step)), arc = (r: number) => Array.from({ length: n + 1 }, (_, i) => at(r, a + ((b - a) * i) / n));
  return [...arc(r1), ...arc(r0).reverse()];
};
/** A tall window with round ends, in the plane of its wall. */
export const pill = (cx: number, cy: number, w: number, h: number, n = 6): XZ[] =>
  [1, -1].flatMap((s) => Array.from({ length: n + 1 }, (_, i): XZ => [cx + s * (w / 2) * Math.cos((i / n) * Math.PI), cy + s * ((h - w) / 2 + (w / 2) * Math.sin((i / n) * Math.PI))]));
export const pane = (x0: number, x1: number, y0: number, y1: number): XZ[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** `hull` is what visitors bump into; parts made while `near` is set are left out from afar. */
export class Kit<M extends string> {
  readonly parts = new Map<string, Part>();
  near = false;

  part(mat: M): Part {
    const k = `${mat}:${this.near ? "near" : "far"}`;
    return this.parts.get(k) ?? this.parts.set(k, { positions: [], normals: [], uvs: [], indices: [] }).get(k)!;
  }

  /** A flat face looking along `n`; `soft` gives each corner its own normal, for curved surfaces. */
  face = (mat: M, pts: V3[], n: V3, uv?: [number, number][], tris?: number[], soft?: V3[]) => {
    const g = this.part(mat), from = g.positions.length / 3;
    pts.forEach((p, i) => {
      g.positions.push(...p);
      g.normals.push(...(soft?.[i] ?? n));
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
  flat = (mat: M, ring: XZ[], y: number, up: boolean, holes: XZ[][] = []) => {
    const all = [ring, ...holes].flat(), starts: number[] = [];
    let k = ring.length;
    for (const h of holes) (starts.push(k), (k += h.length));
    this.face(mat, all.map(([x, z]) => [x, y, z]), [0, up ? 1 : -1, 0], undefined, earcut(all.flat(), starts.length ? starts : undefined));
  };

  side = (mat: M, a: XZ, b: XZ, y0: number | XZ, y1: number | XZ, toward: XZ | null, uv?: [number, number][]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) return;
    let n: V3 = [(b[1] - a[1]) / l, 0, -(b[0] - a[0]) / l];
    if (toward && (toward[0] - a[0]) * n[0] + (toward[1] - a[1]) * n[2] < 0) n = [-n[0], 0, -n[2]];
    const [la, lb] = typeof y0 === "number" ? [y0, y0] : y0, [ha, hb] = typeof y1 === "number" ? [y1, y1] : y1;
    this.face(mat, [[a[0], la, a[1]], [b[0], lb, b[1]], [b[0], hb, b[1]], [a[0], ha, a[1]]], n, uv);
  };

  /** An upright solid over a counter-clockwise outline. */
  prism = (mat: M, ring: XZ[], y0: number, y1: number, o: Ends = {}) => {
    ring.forEach((a, i) => this.side(mat, a, ring[(i + 1) % ring.length]!, y0, y1, null));
    if (o.top !== false) this.flat(mat, ring, y1, true);
    if (o.bottom) this.flat(mat, ring, y0, false);
  };

  /** A box turned `deg` about its middle. */
  box = (mat: M, x: number, z: number, y0: number, y1: number, w: number, d: number, deg = 0, o?: Ends) => {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
    this.prism(mat, ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as XZ[]).map(([u, v]): XZ => [x + (u * w * c - v * d * s) / 2, z + (u * w * s + v * d * c) / 2]), y0, y1, o);
  };

  /** A wall with windows cut out, from `a` to `b`; the holes are in metres from its middle and up. */
  wall = (mat: M, a: XZ, b: XZ, y0: number, y1: number, holes: XZ[][], toward: XZ, uv?: (u: number, y: number) => [number, number]) => {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), t: XZ = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], m: XZ = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const all = [pane(-l / 2, l / 2, y0, y1), ...holes].flat(), starts: number[] = [];
    let k = 4;
    for (const h of holes) (starts.push(k), (k += h.length));
    let n: V3 = [t[1], 0, -t[0]];
    if ((toward[0] - a[0]) * n[0] + (toward[1] - a[1]) * n[2] < 0) n = [-n[0], 0, -n[2]];
    this.face(mat, all.map(([u, y]): V3 => [m[0] + t[0] * u, y, m[1] + t[1] * u]), n, uv && all.map(([u, y]) => uv(u, y)), earcut(all.flat(), starts.length ? starts : undefined));
  };

  /** The edge of an opening through a wall, `out` metres deep from the wall's middle point `m` along `n`. */
  reveal = (mat: M, m: XZ, n: XZ, hole: XZ[], out: number) => {
    const t: XZ = [-n[1], n[0]], p = ([u, y]: XZ, d: number): V3 => [m[0] + t[0] * u + n[0] * d, y, m[1] + t[1] * u + n[1] * d];
    const cx = hole.reduce((s, q) => s + q[0], 0) / hole.length, cy = hole.reduce((s, q) => s + q[1], 0) / hole.length;
    hole.forEach((q, i) => {
      const r = hole[(i + 1) % hole.length]!, l = Math.hypot(r[0] - q[0], r[1] - q[1]);
      if (l < 1e-6) return;
      let [u, y] = [(r[1] - q[1]) / l, -(r[0] - q[0]) / l];
      if ((cx - q[0]) * u + (cy - q[1]) * y < 0) (u = -u), (y = -y);
      this.face(mat, [p(q, 0), p(r, 0), p(r, out), p(q, out)], [t[0] * u, y, t[1] * u]);
    });
  };

  /** A ball, or an egg when `h` differs from `r`. */
  ball = (mat: M, x: number, y: number, z: number, r: number, h = r, n = 8) => {
    const p = (i: number, j: number): V3 => {
      const f = (j / (n / 2)) * Math.PI - Math.PI / 2, [cx, cz] = at(Math.cos(f), (i * 360) / n);
      return [cx, Math.sin(f), cz];
    };
    for (let j = 0; j < n / 2; j++) for (let i = 0; i < n; i++) {
      const q = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)].filter((_, k) => (j > 0 || k !== 1) && (j < n / 2 - 1 || k !== 2));
      const mid = q.reduce((s, v): V3 => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0] as V3);
      this.face(mat, q.map(([a, b, c]): V3 => [x + a * r, y + b * h, z + c * r]), mid, undefined, undefined, q);
    }
  };
}

/** A picture drawn in code. */
export function picture(scene: Scene, name: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): DynamicTexture {
  const t = new DynamicTexture(name, { width: w, height: h }, scene, true);
  draw(t.getContext() as CanvasRenderingContext2D);
  t.update();
  t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

/** One mesh per part under `root`; the hull is unseen and solid, and nearby parts go beyond `reach` metres. */
export function meshes(scene: Scene, id: string, root: TransformNode, parts: Map<string, Part>, material: (mat: string) => Material, reach = 45): Mesh[] {
  return [...parts].map(([key, g]) => {
    const [mat, range] = key.split(":") as [string, "near" | "far"];
    const m = new Mesh(`${id}-${mat}-${range}`, scene), v = new VertexData();
    Object.assign(v, g);
    v.applyToMesh(m);
    m.parent = root;
    if (mat === "hull") {
      m.isVisible = false;
      m.checkCollisions = true;
    } else {
      m.material = material(mat);
      if (range === "near") m.addLODLevel(reach, null);
    }
    return m;
  });
}
