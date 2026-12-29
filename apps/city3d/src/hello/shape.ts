/**
 * The Hello World hall as pure maths, in metres, y up, origin at the centre of the floor.
 * Five fins (one per conference day) sweep up from the lawn and spiral round an open eye.
 */
export type Vec3 = [number, number, number];

export const FINS = 5;
export const MINUTES = 1440;
/** Radius of the seating bowl. */
export const BOWL = 54;
/** Height of the bowl's rim. The city's ground can't be dug, so the bowl stands on it as a green mound. */
export const RIM = 6;
/** Where the mound meets the lawn. */
export const FOOT = 98;
/** The hall's own lawn, past the toes of its fins. */
const LAWN = 160;

const TAU = Math.PI * 2;
/** How far each fin's tip rises past the eye: one great crest, the others answering it. */
const CREST = [16, 46, 27, 9, 5];
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Mid-surface of fin `k`: `u` runs across it, `v` from the ground (0) to the eye (1). */
export function finPoint(k: number, u: number, v: number): Vec3 {
  const across = u - 0.5;
  // Fins narrow to a tip as they reach the eye.
  const width = 1.34 * (1 - 0.93 * Math.pow(v, 5));
  const angle = (TAU * k) / FINS + across * (TAU / FINS) * width + 1.2 * v;
  const climb = (v * Math.PI) / 2;
  // Each fin's leading edge passes outside its neighbour, so light enters in slits between them.
  const overlap = across * 19 * (1 - 0.6 * v);
  const sweep = 40 * Math.exp(-11 * v); // the foot runs out along the ground
  const radius = 13 + 63 * Math.pow(Math.cos(climb), 1.12) + overlap + sweep;
  const height = 47 + 11 * Math.cos(angle - 0.9);
  // The leading edge leaves the ground, lifts into a way in, and settles back into the curve.
  const arch = 58 * smooth(0.45, 1, u) * Math.exp(-3.6 * v) * (1 - Math.exp(-9 * v));
  const crest = CREST[k % FINS]! * Math.pow(smooth(0.5, 1, v), 1.6);
  const y = -2.5 + height * Math.pow(Math.sin(climb), 0.92) + arch + crest;
  return [Math.cos(angle) * radius, y, -Math.sin(angle) * radius];
}

/** Shell thickness: full in the middle, a blade at the edges. */
export function finThickness(u: number, v: number): number {
  return 0.08 + 2.6 * Math.pow(Math.sin(Math.PI * u), 0.6) * (1 - 0.6 * v);
}

const STEPS = 12;
const TREAD = (BOWL - 9) / STEPS;

/** Ground height: planted terraces inside the bowl, a walk round its rim, then a slope down to the lawn. */
export function groundHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  if (r >= BOWL) return RIM - (RIM + 0.3) * smooth(BOWL + 9, FOOT, r);
  const s = Math.max(0, (r - 9) / TREAD);
  return 0.15 + ((RIM - 0.15) * Math.min(Math.floor(s) + smooth(0.6, 1, s - Math.floor(s)), STEPS)) / STEPS;
}

/** What the ground is made of: white stone on the stage, step edges, rim and paths; grass elsewhere. */
export function isStone(x: number, z: number): boolean {
  const r = Math.hypot(x, z);
  if (r < 9 || (r > BOWL - 1 && r < BOWL + 7)) return true;
  if (r < BOWL) return ((r - 9) / TREAD) % 1 > 0.62;
  // Five paths curl in between the fins, turning with them.
  const turn = ((Math.atan2(-z, x) - (r - BOWL) * 0.011) / TAU) * FINS + 10.62;
  return Math.abs((turn % 1) - 0.5) * (TAU / FINS) * r < 4.5;
}

/**
 * The hall's ground at a point in the city, or null away from it. It covers the flat lawn under the
 * fins too: they lean, and would otherwise press a walker down through it.
 */
export function groundAt(at: Vec3, yaw: number, x: number, z: number): number | null {
  const dx = x - at[0], dz = z - at[2], c = Math.cos(yaw), s = Math.sin(yaw);
  if (Math.hypot(dx, dz) > LAWN) return null;
  return at[1] + Math.max(0, groundHeight(dx * c - dz * s, dx * s + dz * c));
}

/** Hall coordinates to the city's, for a hall at `at` turned by `yaw` (Babylon's rotation.y). */
export function toWorld(at: Vec3, yaw: number, [x, y, z]: Vec3): Vec3 {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return [at[0] + x * c + z * s, at[1] + y, at[2] - x * s + z * c];
}

/** One seat per conference minute, on a golden-angle spiral: evenly spread, no two aligned. */
export function seat(minute: number): Vec3 {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const r = 10 + (BOWL - 13) * Math.sqrt((minute + 0.5) / MINUTES);
  const a = minute * golden;
  const x = Math.cos(a) * r;
  const z = Math.sin(a) * r;
  return [x, groundHeight(x, z), z];
}

/** The laser's colours, first session to last. Same stops as the website's beam. */
export function spectrum(i: number, n: number): Vec3 {
  const stops: Vec3[] = [
    [255, 226, 92], [255, 92, 54], [240, 42, 130], [214, 52, 240], [116, 64, 250], [52, 92, 253], [63, 224, 245],
  ];
  const at = (i / Math.max(1, n - 1)) * (stops.length - 1);
  const k = Math.min(Math.floor(at), stops.length - 2);
  const mix = (c: 0 | 1 | 2) => (stops[k]![c] + (stops[k + 1]![c] - stops[k]![c]) * (at - k)) / 255;
  return [mix(0), mix(1), mix(2)];
}
