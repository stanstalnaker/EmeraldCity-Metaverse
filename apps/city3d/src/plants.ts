/**
 * Trees, palms and flowering shrubs, painted and modelled in code (nothing to download).
 *
 * Every kind has two shapes sharing one leaf picture: a full one for plants near the viewer and a
 * few crossed cards for those further off. Each shape is one draw call however many plants there
 * are. Matrices are worked out once, when plants are added, and grouped in cells, so following the
 * viewer mostly copies whole cells.
 */
import { Color3, Constants, Mesh, PBRMaterial, RawTexture, Texture, VertexData, type AbstractMesh, type Scene } from "@babylonjs/core";

export type PlantKind =
  | "spruce" | "larch" | "birch" | "palm" | "palmetto" | "cedar" | "poinciana" | "broadleaf"
  | "hibiscus" | "oleander" | "bougainvillea" | "hedge" | "agave" | "tuft";

/** x, y, z, scale, turn (radians), shade (0 dark to 1 light). */
export type Plant = [number, number, number, number, number, number];

type RGB = [number, number, number];
type V3 = [number, number, number];

/** Repeatable random numbers: the same plants for everyone. */
const random = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

// ---- The leaf picture: 6 x 6 cells.
const PX = 256, GRID = 6;
const CELL = {
  spruce: 0, larch: 1, birch: 2, frond: 3, fan: 4, cedar: 5, poinciana: 6, broadleaf: 7, hibiscus: 8, oleander: 9,
  bougainvillea: 10, hedge: 11, blade: 12, tuft: 13, bark: 14, birchBark: 15, palmBark: 16, spruceFar: 17, larchFar: 18, palmFar: 19,
} as const;
type Cell = (typeof CELL)[keyof typeof CELL];

function paintLeaves(winter: boolean): Uint8Array {
  const size = PX * GRID, canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const rnd = random(90210);
  const css = ([r, gg, b]: RGB, k = 1) => `rgb(${Math.min(255, r * k) | 0},${Math.min(255, gg * k) | 0},${Math.min(255, b * k) | 0})`;
  const cell = (c: Cell, paint: () => void) => {
    g.save();
    g.translate((c % GRID) * PX, Math.floor(c / GRID) * PX);
    g.beginPath();
    g.rect(3, 3, PX - 6, PX - 6);
    g.clip();
    paint();
    g.restore();
  };
  const leaf = (x: number, y: number, len: number, wide: number, turn: number, fill: string) => {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.fillStyle = fill;
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(len * 0.45, -wide, len, 0);
    g.quadraticCurveTo(len * 0.45, wide, 0, 0);
    g.fill();
    g.restore();
  };
  /** A clump of leaves, dark inside and light on top, with flowers over it. */
  const clump = (c: Cell, leaves: number, len: number, wide: number, dark: RGB, light: RGB, flowers?: { n: number; r: number; colours: RGB[]; petals: number }) => cell(c, () => {
    for (let i = 0; i < leaves; i++) {
      // Thick in the middle, thinning to single leaves and twigs at a ragged edge.
      const a = rnd() * 6.283, edge = 0.74 + 0.16 * Math.sin(a * 5 + c) + 0.1 * Math.sin(a * 11 + c * 2), r = (i % 3 ? 88 * Math.sqrt(rnd()) : 78 + rnd() * 34) * edge, t = i / leaves, k = 0.78 + rnd() * 0.44;
      leaf(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, len * (0.7 + rnd() * 0.6), wide * (0.8 + rnd() * 0.4), a + (rnd() - 0.5) * 1.7, css([dark[0] + (light[0] - dark[0]) * t, dark[1] + (light[1] - dark[1]) * t, dark[2] + (light[2] - dark[2]) * t], k));
    }
    if (!flowers) return;
    for (let i = 0; i < flowers.n; i++) {
      const a = rnd() * 6.283, r = 82 * Math.sqrt(rnd()), x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r, col = flowers.colours[Math.floor(rnd() * flowers.colours.length)]!, R = flowers.r * (0.7 + rnd() * 0.5);
      for (let p = 0; p < flowers.petals; p++) leaf(x, y, R, R * 0.62, (p / flowers.petals) * 6.283 + a, css(col, 0.82 + rnd() * 0.3));
      g.fillStyle = "#f7dc6a";
      g.fillRect(x - R * 0.12, y - R * 0.12, R * 0.24, R * 0.24);
    }
  });
  /** A needled branch: stem at the left, tip at the right. */
  const branch = (c: Cell, needles: RGB, density: number) => cell(c, () => {
    g.strokeStyle = "#4a3a2a";
    g.lineWidth = 5;
    g.beginPath(); g.moveTo(4, 128); g.lineTo(236, 128); g.stroke();
    for (let i = 0; i < 26; i++) {
      const x = 8 + (i / 26) * 226, reach = ((1 - i / 29) * 108 + 14) * (0.78 + rnd() * 0.26);
      for (const s of [-1, 1]) {
        const tx = x + reach * 0.62, ty = 128 + s * reach;
        g.lineWidth = 2;
        g.strokeStyle = css(needles, 0.55);
        g.beginPath(); g.moveTo(x, 128); g.lineTo(tx, ty); g.stroke();
        for (let k = 0; k < density; k++) {
          const t = rnd(), px = x + (tx - x) * t, py = 128 + (ty - 128) * t, turn = Math.atan2(ty - 128, tx - x) + (rnd() - 0.5) * 1.9;
          leaf(px, py, 15 + rnd() * 9, 2.6, turn, css(needles, 0.62 + 0.55 * rnd() * (0.6 + 0.4 * t)));
        }
      }
    }
  });
  /** A whole conifer from the side. */
  const conifer = (c: Cell, needles: RGB, wide: number, gaps: number) => cell(c, () => {
    g.fillStyle = "#4a3a2a";
    g.fillRect(125, 20, 6, 234);
    for (let i = 0; i < 1500; i++) {
      const t = Math.pow(i / 1500, 0.8), y = 8 + t * 226, tier = 0.72 + 0.28 * ((t * 11) % 1), half = (4 + t * wide) * tier, u = rnd() * 2 - 1;
      if (rnd() < gaps) continue;
      leaf(128 + u * half * 0.85, y - Math.abs(u) * 2, 11 + 13 * t, 4.2, u < 0 ? 2.7 : 0.45, css(needles, (0.55 + 0.5 * rnd()) * (1.08 - 0.3 * tier + 0.12 * Math.abs(u))));
    }
  });

  branch(CELL.spruce, [86, 128, 78], 10);
  branch(CELL.larch, [206, 168, 82], 6);
  clump(CELL.birch, 420, 17, 6.5, [92, 92, 34], [202, 172, 74]);
  clump(CELL.cedar, 1000, 20, 3, [28, 50, 30], [88, 122, 70]);
  clump(CELL.poinciana, 480, 26, 5, [34, 74, 28], [112, 158, 62], { n: 78, r: 15, colours: [[226, 52, 26], [240, 82, 30], [206, 36, 28]], petals: 5 });
  clump(CELL.broadleaf, 380, 34, 11, [24, 56, 24], [104, 150, 62]);
  clump(CELL.hibiscus, 340, 30, 11, [22, 58, 24], [86, 142, 54], { n: 17, r: 25, colours: [[232, 38, 62], [250, 104, 132], [255, 176, 70], [255, 226, 214]], petals: 5 });
  clump(CELL.oleander, 520, 38, 5, [36, 66, 38], [112, 146, 84], { n: 58, r: 13, colours: [[246, 128, 172], [255, 188, 212], [255, 242, 244]], petals: 5 });
  clump(CELL.bougainvillea, 260, 22, 8, [32, 64, 26], [92, 134, 52], { n: 190, r: 14, colours: [[214, 26, 130], [236, 58, 156], [178, 24, 142]], petals: 3 });
  clump(CELL.hedge, 760, 19, 7, [26, 54, 22], [92, 132, 52]);

  // Palm frond: rib along the middle, leaflets sweeping towards the tip.
  cell(CELL.frond, () => {
    for (let i = 0; i < 92; i++) {
      const x = 6 + (i / 92) * 232, reach = Math.sin(Math.min(1, 0.22 + (i / 92) * 0.92) * Math.PI) * 112 + 10;
      for (const s of [-1, 1]) leaf(x, 128, reach * 1.12, 4.4, s * (1.02 - (i / 92) * 0.55 + (rnd() - 0.5) * 0.12), css([92, 134, 52], 0.62 + rnd() * 0.55));
    }
    g.strokeStyle = "#b3a85c";
    g.lineWidth = 4;
    g.beginPath(); g.moveTo(2, 128); g.lineTo(246, 128); g.stroke();
  });
  // Palmetto fan: blades from the stalk at the bottom.
  cell(CELL.fan, () => {
    for (let i = 0; i < 30; i++) {
      const a = -Math.PI / 2 + (i / 29 - 0.5) * 4.1;
      leaf(128, 150, 112 + rnd() * 16, 8.5, a, css([92, 128, 62], 0.62 + (i % 2) * 0.28 + rnd() * 0.2));
    }
    g.fillStyle = "#8d8a4e";
    g.fillRect(125, 150, 6, 106);
  });
  cell(CELL.blade, () => {
    leaf(4, 128, 246, 62, 0, css([118, 148, 128], 0.86));
    leaf(8, 128, 236, 40, 0, css([140, 168, 146]));
    leaf(12, 128, 220, 9, 0, css([176, 196, 164]));
  });
  cell(CELL.tuft, () => {
    for (let i = 0; i < 90; i++) leaf(40 + rnd() * 176, 252, 110 + rnd() * 130, 4, -Math.PI / 2 + (rnd() - 0.5) * 0.9, css([112, 134, 62], 0.6 + rnd() * 0.6));
  });
  const bark = (c: Cell, base: RGB, line: RGB, rings: boolean, n: number) => cell(c, () => {
    g.fillStyle = css(base);
    g.fillRect(0, 0, PX, PX);
    for (let i = 0; i < n; i++) {
      g.fillStyle = css(line, 0.7 + rnd() * 0.6);
      if (rings) g.fillRect(rnd() * PX - 40, rnd() * PX, 24 + rnd() * 90, 1.5 + rnd() * 4);
      else g.fillRect(rnd() * PX, rnd() * PX - 40, 1.5 + rnd() * 3.5, 24 + rnd() * 70);
    }
  });
  bark(CELL.bark, [92, 74, 58], [62, 48, 38], false, 260);
  bark(CELL.birchBark, [222, 218, 208], [84, 80, 76], true, 60);
  bark(CELL.palmBark, [150, 134, 112], [112, 98, 82], true, 190);
  conifer(CELL.spruceFar, [98, 142, 90], 74, 0.12);
  conifer(CELL.larchFar, [216, 176, 88], 64, 0.4);
  cell(CELL.palmFar, () => {
    g.strokeStyle = "#8f806a";
    g.lineWidth = 6;
    g.beginPath(); g.moveTo(134, 254); g.quadraticCurveTo(120, 160, 128, 76); g.stroke();
    for (let i = 0; i < 13; i++) {
      const a = (i / 13) * 6.283, ex = 128 + Math.cos(a) * 112, ey = 74 + Math.sin(a) * 46 + 26;
      for (let k = 0; k < 26; k++) {
        const t = k / 26, x = 128 + (ex - 128) * t, y = 76 + (ey - 76) * t - Math.sin(t * Math.PI) * 26;
        for (const s of [-1, 1]) leaf(x, y, 24 * Math.sin(0.4 + t * 2.4), 2.8, Math.atan2(ey - 76, ex - 128) + s * 1.05 + 0.3, css([88, 128, 52], 0.62 + rnd() * 0.5));
      }
    }
  });

  if (winter) {
    /** Snow lying on what a cell already shows. */
    const snowOn = (c: Cell, dabs: number, r: number, where: (i: number) => [number, number], strength = 0.85) => cell(c, () => {
      g.globalCompositeOperation = "source-atop";
      for (let i = 0; i < dabs; i++) {
        const [x, y] = where(i), b = 232 + rnd() * 23;
        g.fillStyle = `rgba(${b - 6},${b},${Math.min(255, b + 6)},${strength * (0.6 + rnd() * 0.4)})`;
        g.beginPath();
        g.ellipse(x, y, r * (0.6 + rnd() * 0.8), r * (0.35 + rnd() * 0.4), rnd() * 0.8 - 0.4, 0, 6.283);
        g.fill();
      }
    });
    /** Bare twigs, forking outwards from a point, white with frost. */
    const twigs = (c: Cell, from: [number, number], turns: number[], len: number, wood: RGB) => cell(c, () => {
      g.clearRect(0, 0, PX, PX);
      g.lineCap = "round";
      const grow = (x: number, y: number, turn: number, l: number, w: number) => {
        const ex = x + Math.cos(turn) * l, ey = y + Math.sin(turn) * l;
        g.strokeStyle = css(wood, 0.8 + rnd() * 0.3);
        g.lineWidth = w;
        g.beginPath(); g.moveTo(x, y); g.lineTo(ex, ey); g.stroke();
        g.strokeStyle = `rgba(236,242,250,${w > 3.5 ? 0.6 : 0.95})`; // frost along the upper side
        g.lineWidth = Math.max(1.8, w * 0.65);
        g.beginPath(); g.moveTo(x, y - w * 0.4); g.lineTo(ex, ey - w * 0.4); g.stroke();
        if (l < 13) return;
        for (let i = 0; i < 3; i++) grow(x + (ex - x) * (0.45 + i * 0.27), y + (ey - y) * (0.45 + i * 0.27), turn + (i === 2 ? 0.1 : i ? -0.65 : 0.65) + (rnd() - 0.5) * 0.5, l * (0.58 + rnd() * 0.12), Math.max(2.2, w * 0.68));
      };
      for (const t of turns) grow(...from, t, len, 5);
    });
    cell(CELL.spruce, () => g.clearRect(0, 0, PX, PX));
    branch(CELL.spruce, [58, 92, 68], 10);
    snowOn(CELL.spruce, 210, 9, () => { const x = 14 + rnd() * 215; return [x, 128 + (rnd() - 0.5) * 150 * (1 - x / 270)]; });
    cell(CELL.spruceFar, () => g.clearRect(0, 0, PX, PX));
    conifer(CELL.spruceFar, [66, 100, 74], 74, 0.12);
    snowOn(CELL.spruceFar, 330, 8, () => { const t = Math.sqrt(rnd()), tier = Math.floor(t * 11) / 11 + 0.03; return [128 + (rnd() * 2 - 1) * (6 + tier * 70), 10 + tier * 226 + rnd() * 7]; });
    // Larches have dropped their needles; birches too.
    twigs(CELL.larch, [4, 128], [0, 0.22, -0.22], 92, [112, 92, 74]);
    cell(CELL.larchFar, () => {
      g.clearRect(0, 0, PX, PX);
      g.fillStyle = "#6a5746";
      g.fillRect(125, 10, 6, 244);
      for (let i = 0; i < 260; i++) {
        const t = rnd(), y = 14 + t * 214, s = rnd() < 0.5 ? -1 : 1, l = (6 + t * 62) * (0.6 + rnd() * 0.5);
        g.strokeStyle = i % 3 ? "rgba(226,233,242,0.95)" : css([126, 106, 88], 0.8 + rnd() * 0.4);
        g.lineWidth = 2.4;
        g.beginPath(); g.moveTo(128, y); g.lineTo(128 + s * l, y - l * 0.12 + rnd() * 6); g.stroke();
      }
    });
    twigs(CELL.birch, [128, 236], [-1.57, -2.2, -0.94, -1.9, -1.24], 74, [120, 108, 100]);
    cell(CELL.hedge, () => g.clearRect(0, 0, PX, PX));
    clump(CELL.hedge, 760, 19, 7, [34, 46, 34], [70, 86, 62]);
    snowOn(CELL.hedge, 520, 10, () => { const a = rnd() * 6.283, r = 110 * Math.sqrt(rnd()); return [128 + Math.cos(a) * r, 128 + Math.sin(a) * r * 0.9 - 14]; });
  }

  // Fill what's see-through with each cell's own average, so small far-off copies don't go grey at the edges.
  const data = new Uint8Array(g.getImageData(0, 0, size, size).data.buffer);
  for (let c = 0; c < GRID * GRID; c++) {
    const x0 = (c % GRID) * PX, y0 = Math.floor(c / GRID) * PX, sum = [0, 0, 0];
    let n = 0;
    const each = (f: (i: number) => void) => {
      for (let y = y0; y < y0 + PX; y++) for (let x = x0; x < x0 + PX; x++) f((y * size + x) * 4);
    };
    each((i) => {
      if (data[i + 3]! < 128) return;
      n++;
      for (let k = 0; k < 3; k++) sum[k]! += data[i + k]!;
    });
    if (n) each((i) => {
      if (data[i + 3]! >= 40) return;
      for (let k = 0; k < 3; k++) data[i + k] = sum[k]! / n;
    });
  }
  return data;
}

// ---- Shapes.
class Shape {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  vertex(p: V3, n: V3, cell: Cell, u: number, v: number, k: number): number {
    const l = Math.hypot(...n) || 1;
    this.pos.push(...p);
    this.nor.push(n[0] / l, n[1] / l, n[2] / l);
    const inset = (t: number) => 0.014 + t * 0.972; // inside the cell, clear of its neighbours
    this.uv.push(((cell % GRID) + inset(u)) / GRID, (Math.floor(cell / GRID) + inset(v)) / GRID);
    this.col.push(k, k, k, 1);
    return this.pos.length / 3 - 1;
  }

  /** Four corners a b c d in turn, with (u, v) for each; the same light over the whole card. */
  quad(ps: [V3, V3, V3, V3], uvs: [number, number][], cell: Cell, n: V3 | [V3, V3, V3, V3], k: number | number[]) {
    const v = ps.map((p, i) => this.vertex(p, Array.isArray(n[0]) ? (n as V3[])[i]! : (n as V3), cell, uvs[i]![0], uvs[i]![1], typeof k === "number" ? k : k[i]!));
    this.idx.push(v[0]!, v[1]!, v[2]!, v[0]!, v[2]!, v[3]!);
  }

  /** A trunk through the given points; the radius runs from r0 to r1. */
  trunk(points: V3[], r0: number, r1: number, cell: Cell, sides = 6) {
    let last: number[] = [];
    points.forEach((p, i) => {
      const t = i / (points.length - 1), r = r0 + (r1 - r0) * t;
      const ring = Array.from({ length: sides + 1 }, (_, s) => {
        const a = (s / sides) * 6.283;
        return this.vertex([p[0] + Math.cos(a) * r, p[1], p[2] + Math.sin(a) * r], [Math.cos(a), 0.15, Math.sin(a)], cell, s / sides, i % 2, 0.85);
      });
      if (last.length) for (let s = 0; s < sides; s++) this.idx.push(last[s]!, last[s + 1]!, ring[s]!, ring[s]!, last[s + 1]!, ring[s + 1]!);
      last = ring;
    });
  }

  /** Leaf cards over an ellipsoid, facing outwards, lit as one round crown. */
  crown(cell: Cell, c: V3, r: V3, n: number, size: number, rnd: () => number) {
    for (let i = 0; i < n; i++) {
      const y = 1 - ((i + 0.5) / n) * 1.72, a = i * 2.39996 + rnd() * 0.5, h = Math.sqrt(Math.max(0, 1 - y * y));
      const d: V3 = [Math.cos(a) * h, y, Math.sin(a) * h], depth = 0.5 + rnd() * 0.5;
      const at: V3 = [c[0] + d[0] * r[0] * depth, c[1] + d[1] * r[1] * depth, c[2] + d[2] * r[2] * depth];
      const tilt: V3 = [d[0] + (rnd() - 0.5) * 1.5, d[1] + (rnd() - 0.5) * 1.5, d[2] + (rnd() - 0.5) * 1.5];
      this.card(cell, at, tilt, size * (0.85 + rnd() * 0.35), rnd() * 6.283, [d[0], d[1] + 0.55, d[2]], 0.68 + 0.34 * (y * 0.5 + 0.5));
    }
  }

  card(cell: Cell, at: V3, face: V3, size: number, turn: number, light: V3, k: number) {
    const l = Math.hypot(...face) || 1, f: V3 = [face[0] / l, face[1] / l, face[2] / l];
    const up: V3 = Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let s: V3 = [up[1] * f[2] - up[2] * f[1], up[2] * f[0] - up[0] * f[2], up[0] * f[1] - up[1] * f[0]];
    const sl = Math.hypot(...s);
    s = [s[0] / sl, s[1] / sl, s[2] / sl];
    const t: V3 = [f[1] * s[2] - f[2] * s[1], f[2] * s[0] - f[0] * s[2], f[0] * s[1] - f[1] * s[0]];
    const p = (u: number, v: number): V3 => {
      const x = (Math.cos(turn) * u - Math.sin(turn) * v) * size * 0.5, y = (Math.sin(turn) * u + Math.cos(turn) * v) * size * 0.5;
      return [at[0] + s[0] * x + t[0] * y, at[1] + s[1] * x + t[1] * y, at[2] + s[2] * x + t[2] * y];
    };
    this.quad([p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], [[0, 1], [1, 1], [1, 0], [0, 0]], cell, light, k);
  }

  /** Upright crossed cards showing a whole plant (or a clump) from the side. */
  cross(cell: Cell, y0: number, y1: number, half: number, n = 2) {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI, x = Math.cos(a) * half, z = Math.sin(a) * half, u: V3 = [-Math.sin(a) * 0.5, 0.9, Math.cos(a) * 0.5];
      const side = (s: number, up: number): V3 => [u[0] + Math.cos(a) * s * 0.7, up, u[2] + Math.sin(a) * s * 0.7];
      this.quad([[-x, y0, -z], [x, y0, z], [x, y1, z], [-x, y1, -z]], [[0, 1], [1, 1], [1, 0], [0, 0]], cell, [side(-1, 0.5), side(1, 0.5), side(1, 1), side(-1, 1)], [0.72, 0.72, 1, 1]);
    }
  }

  /** A long leaf from `from`, heading (cos a, sin a), rising then arching over; folded along its rib. */
  arch(cell: Cell, from: V3, a: number, length: number, rise: number, fall: number, half: number, fold: number, parts: number, k: number) {
    const at = (t: number): V3 => [from[0] + Math.cos(a) * length * t * (1 - 0.12 * t), from[1] + rise * t - fall * t * t, from[2] + Math.sin(a) * length * t * (1 - 0.12 * t)];
    for (let i = 0; i < parts; i++) {
      const t0 = i / parts, t1 = (i + 1) / parts, p = at(t0), q = at(t1);
      for (const s of [-1, 1]) {
        const e = (o: V3): V3 => [o[0] - Math.sin(a) * half * s, o[1] - fold * half, o[2] + Math.cos(a) * half * s];
        const n: V3 = [-Math.sin(a) * s * fold * 0.7 + Math.cos(a) * 0.25 * t1, 1, Math.cos(a) * s * fold * 0.7 + Math.sin(a) * 0.25 * t1];
        this.quad([p, q, e(q), e(p)], [[t0, 0.5], [t1, 0.5], [t1, s > 0 ? 1 : 0], [t0, s > 0 ? 1 : 0]], cell, n, [k * (0.7 + 0.3 * t0), k * (0.7 + 0.3 * t1), k * (0.75 + 0.3 * t1), k * (0.75 + 0.3 * t0)]);
      }
    }
  }

  mesh(name: string, scene: Scene, mat: PBRMaterial): Mesh {
    const m = new Mesh(name, scene), d = new VertexData();
    d.positions = this.pos; d.normals = this.nor; d.uvs = this.uv; d.colors = this.col; d.indices = this.idx;
    d.applyToMesh(m);
    m.material = mat;
    m.isPickable = false;
    m.alwaysSelectAsActiveMesh = true; // plants stand all around the viewer
    m.setEnabled(false);
    return m;
  }
}

function conifer(s: Shape, cell: Cell, height: number, wide: number, tiers: number, around: number, rnd: () => number) {
  s.trunk([[0, -0.4, 0], [0, height * 0.94, 0]], height * 0.02, 0.03, CELL.bark, 5);
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1), y = height * (0.12 + 0.82 * t), len = wide * (1 - t) ** 0.85 + 0.35, n = Math.max(4, Math.round(around * (1 - t * 0.45)));
    for (let k = 0; k < n; k++) s.arch(cell, [0, y + rnd() * 0.3, 0], (k / n) * 6.283 + i * 1.3 + rnd() * 0.35, len * (0.88 + rnd() * 0.24), len * 0.05, len * 0.72, len * 0.4, 0.5, 1, 0.72 + 0.34 * t);
  }
  s.cross(cell, height * 0.9, height * 1.02, 0.28);
}

/** The two shapes of a kind, at natural size in metres, and how far (0-1 of the reach) it is worth drawing. */
function shapes(kind: PlantKind): { near: Shape; far: Shape; reach: number } {
  const near = new Shape(), far = new Shape(), rnd = random(kind.length * 7919 + kind.charCodeAt(0));
  /** One trunk with a round crown (or a few), far version made of crossed cards. */
  const tree = (cell: Cell, h: number, r: V3, crowns: V3[], n: number, size: number, barkCell: Cell = CELL.bark, stem = 0.16) => {
    near.trunk([[0, -0.4, 0], [0.1, h * 0.45, 0.05], [0, h, 0]], stem, stem * 0.45, barkCell);
    if (crowns.length > 1) for (const c of crowns) near.trunk([[0, h * 0.5, 0], [c[0] * 0.55, h * 0.8 + c[1] * 0.5, c[2] * 0.55], [c[0], h + c[1], c[2]]], stem * 0.6, stem * 0.2, barkCell, 4);
    for (const c of crowns) near.crown(cell, [c[0], h + c[1], c[2]], r, n, size, rnd);
    far.trunk([[0, -0.4, 0], [0, h, 0]], stem, stem * 0.5, barkCell, 3);
    far.cross(cell, h - r[1] * 0.95, h + r[1] * 1.15, r[0] * 1.12);
    return { near, far, reach: 1 };
  };
  const shrub = (cell: Cell, h: number, r: number, n: number, size: number) => {
    near.crown(cell, [0, h * 0.5, 0], [r, h * 0.55, r], n, size, rnd);
    far.cross(cell, -0.1, h * 1.05, r * 1.1);
    return { near, far, reach: 0.3 };
  };
  switch (kind) {
    case "spruce":
      conifer(near, CELL.spruce, 13, 2.5, 18, 7, rnd);
      far.cross(CELL.spruceFar, -0.3, 13.2, 3.3);
      return { near, far, reach: 1 };
    case "larch":
      conifer(near, CELL.larch, 12, 2.3, 14, 6, rnd);
      far.cross(CELL.larchFar, -0.3, 12.2, 3.2);
      return { near, far, reach: 1 };
    case "birch":
      return tree(CELL.birch, 5.6, [1.8, 3.2, 1.8], [[0, 0, 0]], 44, 1.9, CELL.birchBark, 0.13);
    case "palm": {
      near.trunk([[0, -0.4, 0], [0.12, 2, 0], [0.42, 4.4, 0.05], [0.9, 7.2, 0.1]], 0.2, 0.12, CELL.palmBark, 7);
      for (let i = 0; i < 17; i++) {
        const low = i % 3; // three whorls: young fronds stand up, old ones hang
        near.arch(CELL.frond, [0.9, 7.15, 0.1], i * 2.4 + rnd() * 0.3, 3.1 - low * 0.25, 1.7 - low * 0.85, 2.3 + low * 0.35, 0.72, 0.4, 3, 1.04 - low * 0.12);
      }
      far.cross(CELL.palmFar, -0.3, 9, 3.1);
      return { near, far, reach: 1 };
    }
    case "palmetto": {
      near.trunk([[0, -0.4, 0], [0, 2.6, 0]], 0.17, 0.15, CELL.palmBark);
      for (let i = 0; i < 16; i++) {
        const a = i * 2.4, up = 0.95 - (i / 16) * 1.25, l = 1.05;
        const at: V3 = [Math.cos(a) * l * Math.cos(up), 2.6 + Math.sin(up) * l, Math.sin(a) * l * Math.cos(up)];
        near.card(CELL.fan, at, [Math.cos(a) * -Math.sin(up) * 0.9 + 0.1, Math.cos(up), Math.sin(a) * -Math.sin(up) * 0.9], 1.75, Math.PI / 2 - a, [Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5], 0.82 + rnd() * 0.25);
      }
      far.trunk([[0, -0.4, 0], [0, 2.6, 0]], 0.16, 0.14, CELL.palmBark, 3);
      far.cross(CELL.fan, 1.5, 4.1, 1.55);
      return { near, far, reach: 0.7 };
    }
    case "cedar":
      return tree(CELL.cedar, 2.7, [1.5, 2.2, 1.5], [[0, 0, 0], [0.5, 1.5, -0.3]], 24, 1.7, CELL.bark, 0.17);
    case "poinciana":
      return tree(CELL.poinciana, 3.9, [2.3, 0.95, 2.3], [[1.9, 0.1, 0.5], [-1.5, 0, 1.5], [-0.6, 0.5, -1.7]], 20, 2.2, CELL.bark, 0.24);
    case "broadleaf":
      return tree(CELL.broadleaf, 3.7, [2, 1.6, 2], [[1.3, 0, 0.6], [-1.3, 0.3, 0.5], [0, 1.3, -0.7]], 20, 2.1, CELL.bark, 0.24);
    case "hibiscus":
      return shrub(CELL.hibiscus, 1.8, 0.95, 15, 1.15);
    case "oleander":
      return shrub(CELL.oleander, 2.4, 1.15, 17, 1.4);
    case "bougainvillea":
      return shrub(CELL.bougainvillea, 1.9, 1.4, 18, 1.35);
    case "hedge":
      return shrub(CELL.hedge, 1.4, 1.15, 16, 1.2);
    case "agave":
      for (let i = 0; i < 20; i++) near.arch(CELL.blade, [0, 0.05, 0], i * 2.4, 1.25 - (i / 20) * 0.35, 0.4 + (i / 20) * 1.2, 0.3, 0.17, -0.5, 2, 0.8 + (i / 20) * 0.25);
      for (let i = 0; i < 6; i++) far.arch(CELL.blade, [0, 0.05, 0], i * 1.05, 1.1, 0.9, 0.25, 0.24, 0, 1, 0.95);
      return { near, far, reach: 0.2 };
    case "tuft":
      near.cross(CELL.tuft, -0.05, 0.6, 0.4, 3);
      far.cross(CELL.tuft, -0.05, 0.6, 0.4);
      return { near, far, reach: 0.12 };
  }
}

// ---- Drawing them around the viewer.
const BLOCK = 64;

/** The plants of one kind in one block of ground. */
interface Block {
  kind: PlantKind;
  x: number;
  z: number;
  matrix: Float32Array;
  colour: Float32Array;
}

/** One draw call: grows as needed and only sends what is used. */
class Batch {
  private matrix = new Float32Array(0);
  private colour = new Float32Array(0);
  private n = 0;

  constructor(readonly mesh: Mesh) {}

  begin() {
    this.n = 0;
  }

  add(b: Block, from: number, count: number) {
    const need = this.n + count;
    if (need * 16 > this.matrix.length) {
      const cap = Math.max(64, Math.ceil(need * 1.5)), m = new Float32Array(cap * 16), c = new Float32Array(cap * 4);
      m.set(this.matrix.subarray(0, this.n * 16));
      c.set(this.colour.subarray(0, this.n * 4));
      this.matrix = m;
      this.colour = c;
    }
    this.matrix.set(b.matrix.subarray(from * 16, (from + count) * 16), this.n * 16);
    this.colour.set(b.colour.subarray(from * 4, (from + count) * 4), this.n * 4);
    this.n = need;
  }

  private sent: Float32Array | null = null;
  end() {
    this.mesh.setEnabled(this.n > 0);
    if (!this.n) return;
    if (this.sent !== this.matrix) {
      this.mesh.thinInstanceSetBuffer("matrix", this.matrix, 16, false);
      this.mesh.thinInstanceSetBuffer("color", this.colour, 4, false);
      this.sent = this.matrix;
    } else {
      this.mesh.thinInstancePartialBufferUpdate("matrix", this.matrix.subarray(0, this.n * 16), 0);
      this.mesh.thinInstancePartialBufferUpdate("color", this.colour.subarray(0, this.n * 4), 0);
    }
    this.mesh.thinInstanceCount = this.n;
  }
}

export class Plants {
  private readonly kinds = new Map<PlantKind, { near: Batch; far: Batch; reach: number }>();
  private readonly sets = new Map<string, Block[]>();
  private at: [number, number] | null = null;
  private stale = false;

  constructor(scene: Scene, kinds: PlantKind[], private readonly range: { near: number; far: number }, adopt: (m: AbstractMesh[]) => void, winter = false) {
    const size = PX * GRID;
    const tex = new RawTexture(paintLeaves(winter), size, size, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    tex.hasAlpha = true;
    tex.anisotropicFilteringLevel = 4;
    tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE;
    const mat = new PBRMaterial("plants", scene);
    mat.albedoTexture = tex;
    mat.albedoColor = Color3.White();
    mat.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHATEST;
    mat.alphaCutOff = 0.36;
    mat.metallic = 0;
    mat.roughness = 0.85;
    mat.backFaceCulling = false;
    mat.environmentIntensity = 0.9;
    const near: Mesh[] = [];
    for (const kind of new Set(kinds)) {
      const s = shapes(kind), a = s.near.mesh(`plants-${kind}`, scene, mat), b = s.far.mesh(`plants-${kind}-far`, scene, mat);
      near.push(a);
      this.kinds.set(kind, { near: new Batch(a), far: new Batch(b), reach: s.reach });
    }
    adopt(near); // only plants close by cast shadows
  }

  /** Add or replace a group of plants; null removes it. */
  set(key: string, plants: Map<PlantKind, Plant[]> | null) {
    this.stale = true;
    if (!plants) return void this.sets.delete(key);
    const blocks: Block[] = [];
    for (const [kind, list] of plants) {
      if (!this.kinds.has(kind)) continue;
      const by = new Map<string, Plant[]>();
      for (const p of list) {
        const k = `${Math.floor(p[0] / BLOCK)},${Math.floor(p[2] / BLOCK)}`;
        (by.get(k) ?? by.set(k, []).get(k)!).push(p);
      }
      for (const [k, ps] of by) {
        const [i, j] = k.split(",").map(Number) as [number, number];
        const matrix = new Float32Array(ps.length * 16), colour = new Float32Array(ps.length * 4);
        ps.forEach(([x, y, z, s, turn, shade], n) => {
          const c = Math.cos(turn) * s, q = Math.sin(turn) * s, tall = s * (0.92 + shade * 0.18);
          matrix.set([c, 0, -q, 0, 0, tall, 0, 0, q, 0, c, 0, x, y - 0.05, z, 1], n * 16);
          colour.set([0.8 + shade * 0.32, 0.82 + shade * 0.26, 0.8 + (1 - shade) * 0.2, 1], n * 4);
        });
        blocks.push({ kind, x: (i + 0.5) * BLOCK, z: (j + 0.5) * BLOCK, matrix, colour });
      }
    }
    this.sets.set(key, blocks);
  }

  /** Follow the viewer: cheap to call every frame, it only works after a few metres or new plants. */
  update(x: number, z: number) {
    if (this.at && !this.stale && Math.hypot(x - this.at[0], z - this.at[1]) < this.range.near * 0.1) return;
    this.at = [x, z];
    this.stale = false;
    for (const k of this.kinds.values()) {
      k.near.begin();
      k.far.begin();
    }
    const half = (BLOCK / 2) * Math.SQRT2, { near, far } = this.range;
    for (const blocks of this.sets.values()) for (const b of blocks) {
      const kind = this.kinds.get(b.kind)!, d = Math.hypot(b.x - x, b.z - z), n = b.matrix.length / 16;
      if (d - half > Math.max(far * kind.reach, near)) continue;
      if (d - half > near) kind.far.add(b, 0, n);
      else if (d + half < near) kind.near.add(b, 0, n);
      else for (let i = 0; i < n; i++) (Math.hypot(b.matrix[i * 16 + 12]! - x, b.matrix[i * 16 + 14]! - z) < near ? kind.near : kind.far).add(b, i, 1);
    }
    for (const k of this.kinds.values()) {
      k.near.end();
      k.far.end();
    }
  }
}
