/**
 * Finding the way inside a house. Streets take an agent to the foot of the stairs; from there it
 * needs to know the doors, walls and furniture, or it walks straight through them.
 *
 * Houses may be made of straight rooms (the Techlodge) or round (the AGENT).
 *
 * A floor plan is in metres from the house's own position (x east, z north; every house here stands
 * square to the map). The Techlodge's matches the model in apps/city3d/src/techlodge.ts, and a test
 * there checks that no free spot on this plan is inside a wall, a bench or a table.
 */
import type { XZ } from "./nav";

type Rect = [x0: number, x1: number, z0: number, z1: number];
type Disc = [x: number, z: number, r: number];
/** Between two distances from the middle and two angles (degrees from east, turning to north). */
type Sector = [r0: number, r1: number, from: number, to: number];

export interface FloorPlan {
  /** Rooms, doorways and decks an agent's middle may be in: already drawn in from their walls. */
  open: Rect[];
  /** The way up from the street (foot first) and how far either side of it an agent may be. */
  stairs: { line: XZ[]; side: number };
  /** Walls and furniture as they are; agents keep CLEAR of them. */
  blocked: Rect[];
  /** The same for round houses. */
  discs?: { open: Disc[]; blocked: Disc[]; sectors: Sector[]; outline: Disc };
  /** The house's outline: anyone in it counts as indoors, even standing on a bench. */
  outline: Rect[];
}

/** How far an agent's middle stays from furniture. */
const CLEAR = 0.4;
const CELL = 0.2;

export const TECHLODGE_PLAN: FloorPlan = {
  open: [
    [-6.1, 6.1, -7.4, 1.6], // the hall
    [-7.4, -6, -0.25, 0.7], // the entrance
    [-8.4, -7.2, -6.4, 1.6], // the porch
  ],
  stairs: { line: [[-29.2, -12.7], [-14.9, -5.665], [-7.8, -5.665]], side: 0.6 },
  blocked: [
    [-6.7, -4.55, -3.05, -2.85], [-3.45, -1.35, -3.05, -2.85], [-0.25, 2.05, -3.05, -2.85], [3.15, 5.25, -3.05, -2.85], [6.35, 6.7, -3.05, -2.85], // the offices' front wall, open at their doors
    [-3.45, -3.22, -8, -3.05], [-0.25, 0.08, -8, -3.05], [3.15, 3.38, -8, -3.05], [6.35, 6.4, -4, -3.05], // the walls between them, with the open doors
    ...[-4.97, -1.65, 1.65, 4.97].map((x): Rect => [x - 0.84, x + 0.84, -7.29, -4.21]), // their tables and chairs
    [-4.38, -1.62, -0.9, 0.9], [-0.78, 1.98, -0.9, 0.9], // the open space's benches and tables
    [2.95, 6.05, 0.7, 1.35], // the bar
    [-6.55, -5.65, -0.72, -0.66], [-6.55, -5.65, 1.09, 1.15], // the doors, folded back
  ],
  outline: [[-6.75, 6.75, -8.05, 2.15], [-8.99, -6.75, -7.04, 2.15]],
};

/** The AGENT's ground floor (its rooms upstairs are for people): see apps/city3d/src/agent-pavilion.ts. */
export const AGENT_PLAN: FloorPlan = {
  open: [],
  // The curved bridge, then in through the doors.
  stairs: { line: [[8.66, -7.4], [8.66, -6.67], [8.5, -5.47], [8.04, -4.35], [7.3, -3.4], [6.35, -2.68], [5, -2.07], [4.3, -2]], side: 0.4 },
  blocked: [],
  discs: {
    open: [[0, 0, 5.75]],
    blocked: [
      ...([[2.18, 4.54], [3.78, 3.33], [1.73, 2.27], [-1.75, -2.26], [0.35, -2.83], [-3.85, -3.37], [-2.27, -4.6], [-0.34, -5.12], [1.64, -4.85]] as XZ[]).map(([x, z]): Disc => [x, z, 0.95]),
      ...[30, 75, 210, 255, 300, 345].map((deg): Disc => [3.47 * Math.cos((deg * Math.PI) / 180), 3.47 * Math.sin((deg * Math.PI) / 180), 0.11]), // posts
      [4.88, 0, 1.47], // the spiral stair
      [3.3, -2.45, 0.3], // the high table at the door
      [-0.82, 4.15, 0.7], [-0.95, 3.6, 0.55], [-0.95, 4.8, 0.5], // the bar
      [-5.68, -1.92, 0.55], [-5.45, -2.6, 0.4], [-5.9, -1.3, 0.4], // the buffet
    ],
    sectors: [[2.97, 6.5, 113, 194], [5.35, 6.5, -48, -31], [5.72, 6.5, -14.5, -13.5]], // LED wall and kitchen, cloakroom, the wall by the door
    outline: [0, 0, 6.5],
  },
  outline: [],
};

/** The ICON's Rotunda (its offices upstairs are for people): see apps/city3d/src/icon-pavilion.ts, whose door is at 90°. */
export const ICON_PLAN: FloorPlan = (() => {
  /** How the ICON is turned in Davos: its plan's angles and points, in the world's. */
  const turn = 2.729, deg = (turn * 180) / Math.PI;
  const at = (x: number, z: number): XZ => [x * Math.cos(turn) + z * Math.sin(turn), -x * Math.sin(turn) + z * Math.cos(turn)];
  const by = (r: number, a: number): XZ => at(r * Math.cos((a * Math.PI) / 180), r * Math.sin((a * Math.PI) / 180));
  const wedge = (r0: number, r1: number, from: number, to: number): Sector => {
    const a = (((from - deg) % 360) + 540) % 360 - 180;
    return [r0, r1, a, a + to - from];
  };
  return {
    open: [],
    stairs: { line: [at(0, 12), at(0, 7), at(0, 5)], side: 0.4 },
    blocked: [],
    discs: {
      open: [[0, 0, 5.7]],
      blocked: [
        ...[by(5.12, 40), by(5.12, 136), by(5.12, 162), at(-1.72, 0.95), at(1.72, 0.95)].map(([x, z]): Disc => [x, z, 0.9]), // tables and chairs
        ...[...Array(15).keys()].map((i) => 11.25 + i * 22.5).filter((a) => a < 222 || a > 318).map((a): Disc => [...by(3.38, a), 0.1]), // posts
        [...at(4.786, -0.952), 1.47], // the spiral stair
        [...at(-1.75, -1.15), 0.4], [...at(1.75, -1.15), 0.4], // the tub chairs
        ...[by(2.72, 218), by(2.72, 322), by(5.75, 118), by(5.8, 322)].map((p): Disc => [...p, 0.26]), // plants
        [...at(-0.95, 6.29 - 0.45), 0.45], [...at(0.95, 6.29 - 0.45), 0.45], // the doors, folded back
      ],
      sectors: [wedge(3.03, 6.5, 224.5, 315.5), wedge(1.4, 2.35, 241, 299), wedge(4.75, 6.5, 184, 210), wedge(5.85, 6.5, 59, 74)], // LED wall and kitchen, sofa, bar, coats
      outline: [0, 0, 6.5],
    },
    outline: [],
  };
})();

const inSector = ([r0, r1, from, to]: Sector, x: number, z: number, clear: number) => {
  const r = Math.hypot(x, z);
  if (r < r0 - clear || r > r1 + clear) return false;
  const deg = (Math.atan2(z, x) * 180) / Math.PI, lee = ((clear / Math.max(r, 0.5)) * 180) / Math.PI;
  return [deg - 360, deg, deg + 360].some((d) => d >= from - lee && d <= to + lee);
};

const within = (r: Rect, x: number, z: number, grow = 0) => x >= r[0] - grow && x <= r[1] + grow && z >= r[2] - grow && z <= r[3] + grow;

/** One house in a world: which spots are free, and the way between them. */
export class House {
  private readonly x0: number;
  private readonly z0: number;
  private readonly cols: number;
  private readonly free: Uint8Array;

  constructor(private readonly at: XZ, private readonly plan: FloorPlan) {
    const round = plan.discs?.open ?? [];
    const xs = [...round.flatMap(([x, , r]) => [x - r, x + r]), ...plan.open.flatMap((r) => [r[0], r[1]]), ...plan.stairs.line.map((p) => p[0])];
    const zs = [...round.flatMap(([, z, r]) => [z - r, z + r]), ...plan.open.flatMap((r) => [r[2], r[3]]), ...plan.stairs.line.map((p) => p[1])];
    this.x0 = Math.min(...xs) - 1;
    this.z0 = Math.min(...zs) - 1;
    this.cols = Math.ceil((Math.max(...xs) + 1 - this.x0) / CELL);
    this.free = new Uint8Array(this.cols * Math.ceil((Math.max(...zs) + 1 - this.z0) / CELL));
    for (let i = 0; i < this.free.length; i++) this.free[i] = this.isFree(...this.spot(i)) ? 1 : 0;
  }

  /** The foot of the stairs, where the street route ends. */
  get foot(): XZ {
    return this.out(this.plan.stairs.line[0]!);
  }

  /** Whether a point of the world is in the house or on its stairs. */
  holds([x, z]: XZ): boolean {
    const px = x - this.at[0], pz = z - this.at[1];
    const o = this.plan.discs?.outline;
    return this.plan.outline.some((r) => within(r, px, pz)) || (!!o && Math.hypot(px - o[0], pz - o[1]) < o[2]) || this.toStairs(px, pz) < 1.1;
  }

  /** The way between two points in the house, round the furniture. Ends at the free spots nearest to them. */
  route(from: XZ, to: XZ): XZ[] {
    const a = this.nearest(this.in(from)), b = this.nearest(this.in(to));
    const cost = new Float64Array(this.free.length).fill(Infinity), came = new Int32Array(this.free.length).fill(-1);
    const [bx, bz] = this.spot(b), h = (i: number) => { const [x, z] = this.spot(i); return Math.hypot(x - bx, z - bz); };
    const open = new Map<number, number>([[a, h(a)]]);
    cost[a] = 0;
    while (open.size) {
      let cur = -1, best = Infinity;
      for (const [i, f] of open) if (f < best) (best = f), (cur = i);
      if (cur === b) break;
      open.delete(cur);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = cur + dx + dz * this.cols;
          // Diagonally only between two free neighbours, so corners aren't cut.
          if (n === cur || !this.free[n] || !this.free[cur + dx] || !this.free[cur + dz * this.cols]) continue;
          const c = cost[cur]! + Math.hypot(dx, dz) * CELL;
          if (c < cost[n]! - 1e-9) {
            cost[n] = c;
            came[n] = cur;
            open.set(n, c + h(n));
          }
        }
    }
    const cells: XZ[] = [];
    for (let i = b; i !== -1; i = came[i]!) cells.push(this.spot(i));
    cells.reverse();
    // Straighten: from each point go on to the furthest one in plain sight.
    const path: XZ[] = [cells[0]!];
    for (let i = 0; i < cells.length - 1; ) {
      let j = cells.length - 1;
      while (j > i + 1 && !this.clearLine(cells[i]!, cells[j]!)) j--;
      path.push(cells[(i = j)]!);
    }
    return path.map((p) => this.out(p));
  }

  /** Whether an agent can stand at a point of the plan. */
  isFree(x: number, z: number): boolean {
    const p = this.plan, d = p.discs;
    if (d && (d.blocked.some(([bx, bz, r]) => Math.hypot(x - bx, z - bz) < r + CLEAR) || d.sectors.some((s) => inSector(s, x, z, CLEAR)))) return false;
    return (p.open.some((r) => within(r, x, z)) || !!d?.open.some(([ox, oz, r]) => Math.hypot(x - ox, z - oz) < r) || this.toStairs(x, z) <= p.stairs.side) && !p.blocked.some((r) => within(r, x, z, CLEAR));
  }

  private toStairs(x: number, z: number): number {
    const l = this.plan.stairs.line;
    let best = Infinity;
    for (let i = 1; i < l.length; i++) {
      const [ax, az] = l[i - 1]!, [bx, bz] = l[i]!, dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
    }
    return best;
  }

  private clearLine(a: XZ, b: XZ): boolean {
    const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.1);
    for (let i = 1; i < n; i++) if (!this.isFree(a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n)) return false;
    return true;
  }

  private nearest([x, z]: XZ): number {
    let best = 0, d = Infinity;
    for (let i = 0; i < this.free.length; i++) {
      if (!this.free[i]) continue;
      const [cx, cz] = this.spot(i), e = Math.hypot(cx - x, cz - z);
      if (e < d) (d = e), (best = i);
    }
    return best;
  }

  private spot(i: number): XZ {
    return [this.x0 + (i % this.cols) * CELL, this.z0 + Math.floor(i / this.cols) * CELL];
  }
  private in(p: XZ): XZ {
    return [p[0] - this.at[0], p[1] - this.at[1]];
  }
  private out(p: XZ): XZ {
    return [p[0] + this.at[0], p[1] + this.at[1]];
  }
}

/** The way between two points of a world: along its streets, and up the stairs and round the furniture of its houses. */
export function wayBetween(from: XZ, to: XZ, houses: House[], streets: ((from: XZ, to: XZ) => XZ[]) | null): XZ[] {
  const street = streets ?? ((a: XZ, b: XZ) => [a, b]);
  const a = houses.find((h) => h.holds(from)), b = houses.find((h) => h.holds(to));
  if (a && a === b) return a.route(from, to);
  const start = a ? a.route(from, a.foot) : [from], end = b ? b.route(b.foot, to) : [to];
  return [...start.slice(0, -1), ...street(start.at(-1)!, end[0]!), ...end.slice(1)];
}

/** The point `short` metres before the end of a path (its start, when it is shorter than that). */
export function shortOf(path: XZ[], short: number): XZ {
  for (let i = path.length - 1; i > 0; i--) {
    const [bx, bz] = path[i]!, [ax, az] = path[i - 1]!, d = Math.hypot(bx - ax, bz - az);
    if (d >= short) return [bx + ((ax - bx) * short) / d, bz + ((az - bz) * short) / d];
    short -= d;
  }
  return path[0]!;
}
