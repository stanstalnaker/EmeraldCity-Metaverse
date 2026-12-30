/** How the legacy city's glass and trees look at night. Plain numbers, so it can be tested without a scene. */
export type Rgb = { r: number; g: number; b: number };

/** Warm interiors seen through clear glass at night. */
const WARM: Rgb = { r: 0.5, g: 0.38, b: 0.22 };
/** How bright the strongest channel of tinted glass gets: lit from within, but still clearly glass. */
const TINT_GLOW = 0.07;

/**
 * What glass gives off at night. Clear glass shows warm rooms behind it. Tinted glass keeps its own
 * colour: several buildings (the convention dome, the lotus, the Welcome Center) are wrapped in emerald
 * glass from top to bottom, and the warm light turned them solid beige.
 */
export function glassAtNight(own: Rgb, tint: Rgb): Rgb {
  const max = Math.max(tint.r, tint.g, tint.b);
  const min = Math.min(tint.r, tint.g, tint.b);
  const tinted = max > 0.05 && (max - min) / max > 0.7;
  const k = TINT_GLOW / (max || 1);
  const glow = tinted ? { r: tint.r * k, g: tint.g * k, b: tint.b * k } : WARM;
  return { r: Math.max(own.r, glow.r), g: Math.max(own.g, glow.g), b: Math.max(own.b, glow.b) };
}

/** The city's big water surfaces ("sea", "wellnes_center_sea_2"), not things that merely live in it. */
export const isOpenWater = (material: string): boolean => /(^|_)(sea|ocean|lake)(_?\d+)?(~pbr)?$/i.test(material);
