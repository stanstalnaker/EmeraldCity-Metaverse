type Point = { x: number; z: number };

const APART = 2.2;
const CLEAR = 1.6;

/**
 * Where to stand to meet someone: in front of them, unless somebody else is there or would be in the
 * way (Zeke often stands with the person you want), then the nearest clear side.
 */
export function standBy(who: Point, heading: number, others: Point[]): Point & { yaw: number } {
  const at = (turn: number) => {
    const x = who.x + Math.sin(heading + turn) * APART, z = who.z + Math.cos(heading + turn) * APART;
    return { x, z, yaw: Math.atan2(who.x - x, who.z - z) };
  };
  const room = (s: Point) => Math.min(Infinity, ...others.map((o) => Math.hypot(o.x - s.x, o.z - s.z)));
  const spots = [0, 1, -1, 2, -2, 3, -3, 4].map((k) => at((k * Math.PI) / 4));
  return spots.find((s) => room(s) >= CLEAR) ?? spots.reduce((a, b) => (room(b) > room(a) ? b : a));
}
