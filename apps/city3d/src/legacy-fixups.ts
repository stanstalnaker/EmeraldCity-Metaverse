/**
 * Per-model fixes the legacy client applied as each Emerald City model loaded (vr-hubculture-city
 * scripts/scenes/demo3t.js, line numbers below). The exported models carry these materials opaque and
 * these meshes solid; without the fixes glass reads as dark slabs (Bridging The Gap's violet glass,
 * Cognizant, City Hall, the campus) and some roads and domes snag movement.
 *
 * Run on a model's meshes before realism.ts upgrades the materials (it copies alpha and treats
 * anything below 0.95 as glass).
 */
import { Color3, MultiMaterial, PBRMaterial, StandardMaterial, type AbstractMesh, type Material } from "@babylonjs/core";

/** Material name → alpha (all alpha-blended). */
export const LEGACY_ALPHA: Record<string, number> = {
  aluminium_facade_glass: 0.23, // City Hall, D:2196
  glass: 0.23, // City Hall, D:2200
  fashion_glass: 0.5, // D:2226
  memorial_blue: 0.5, // D:2248
  aTS_fence: 0.5, // D:2297
  cognizant_glass: 0.5, // D:2359
  pool_glass: 0.5, // D:2363
  UN_glass: 0.5, // Bridging The Gap, D:2434 (also unlit violet, below)
  UN_water_fountain: 0.3, // D:2440
  campus_glass_1: 0.7, // D:2633
  AU_glass: 0.7, // D:2636
  campus_AU_elevator: 0.7, // D:2639
  information_center_glass_emerald: 0.5, // D:2754
  house_type_3_glass: 0.5, // D:2789 (realism.ts gives these their own look)
};

/** Meshes whose whole material is see-through at 0.5 (Bridging The Gap's walls and fences, D:2524-2531). */
const HALF_SEE_THROUGH = new Set(["UN_emerald_wall1", "UN_emerald_wall2", "UN_glass_wall1", "UN_glass_wall2", "UN_fence1", "UN_fence2", "Line005", "Object001", "Line060"]);

/** Meshes you walk through or over freely (roads, a dome, fences, a facade screen). */
export const NOT_SOLID = new Set(["aluminium_facade", "shell_floor", "BM_stone_road", "BM_dome", "BM_fence", "road_green", "university_roads"]); // D:2156, 2262, 2282, 2287, 2353, 2619

/** Invisible blockers (D:2591). */
const HIDDEN = new Set(["university_invisible_part"]);

const see = (m: Material | null | undefined, alpha: number) => {
  if (!m) return;
  m.alpha = alpha;
  if (m instanceof PBRMaterial || "transparencyMode" in m) (m as PBRMaterial).transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  m.backFaceCulling = false;
};

export function applyLegacyFixups(meshes: AbstractMesh[]): void {
  const mats = new Set<Material>();
  for (const mesh of meshes) {
    const m = mesh.material;
    if (m instanceof MultiMaterial) m.subMaterials.forEach((s) => s && mats.add(s));
    else if (m) mats.add(m);
    if (NOT_SOLID.has(mesh.name)) mesh.checkCollisions = false;
    if (HIDDEN.has(mesh.name)) mesh.isVisible = false;
    if (HALF_SEE_THROUGH.has(mesh.name)) {
      if (m instanceof MultiMaterial) see(m.subMaterials[0], 0.5);
      else see(m, 0.5);
    }
    if (mesh.name === "UN_wall" && m instanceof MultiMaterial) {
      const s = m.subMaterials[1];
      see(s, 0.5);
      if (s instanceof StandardMaterial) s.disableLighting = true;
    }
  }
  for (const m of mats) {
    const a = LEGACY_ALPHA[m.name];
    if (a !== undefined) see(m, a);
    if (m.name === "UN_glass" && m instanceof StandardMaterial) {
      m.disableLighting = true;
      m.emissiveColor = new Color3(0.15, 0, 0.5);
    }
  }
}
