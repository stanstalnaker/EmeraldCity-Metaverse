/**
 * Shadow casters per cascade. With a caster list, Babylon draws every caster into every cascade
 * (no culling per cascade), which made shadows ~90% of the city's draw calls: ~2,000 casters x 4
 * cascades on high quality. Each cascade now gets only the casters inside its own square of the
 * sun's view, and the far cascades skip casters too small to leave a visible shadow there.
 */

/** A plane as Babylon gives it: points with dot(normal, p) + d >= 0 are on its inner side. */
export interface SidePlane {
  normal: { x: number; y: number; z: number };
  d: number;
}

export interface Caster {
  getBoundingInfo(): { boundingSphere: { centerWorld: { x: number; y: number; z: number }; radiusWorld: number } };
}

/** Casters smaller than this (bounding radius, metres) skip the far cascades. */
export const SMALL_CASTER = 2;

/**
 * The casters whose bounding sphere reaches inside the four side planes of a cascade (left, right, top,
 * bottom). Near and far are left out on purpose: a caster between the sun and the cascade still throws
 * its shadow into it. `out` is reused between frames.
 */
export function castersInCascade<T extends Caster>(sides: SidePlane[], list: T[], length: number, minRadius: number, out: T[]): T[] {
  out.length = 0;
  for (let i = 0; i < length; i++) {
    const mesh = list[i];
    if (!mesh) continue;
    const { centerWorld: c, radiusWorld: r } = mesh.getBoundingInfo().boundingSphere;
    if (r < minRadius) continue;
    let inside = true;
    for (const p of sides) {
      if (p.normal.x * c.x + p.normal.y * c.y + p.normal.z * c.z + p.d < -r) {
        inside = false;
        break;
      }
    }
    if (inside) out.push(mesh);
  }
  return out;
}
