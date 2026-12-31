/**
 * Realistic rendering for imported worlds: a physically based sky that also lights the scene
 * (image-based lighting through a reflection probe), a sun with cascaded soft shadows, PBR
 * materials, ambient occlusion, ACES tone mapping, bloom and atmospheric haze.
 */
import {
  DynamicTexture,
  Texture,
  MultiMaterial,
  Color3,
  Color4,
  CascadedShadowGenerator,
  ColorCurves,
  NoiseProceduralTexture,
  DefaultRenderingPipeline,
  DirectionalLight,
  HemisphericLight,
  ImageProcessingConfiguration,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PBRMetallicRoughnessMaterial,
  ReflectionProbe,
  Scene,
  SSAO2RenderingPipeline,
  StandardMaterial,
  Vector3,
  type AbstractMesh,
  type BaseTexture,
  type Camera,
  type Light,
  type Material,
} from "./babylon";
import { Frustum, Plane } from "./babylon";
import { castersInCascade, SMALL_CASTER } from "./shadow-culling";
import { glassAtNight, isOpenWater } from "./after-dark";
import { SkyMaterial } from "@babylonjs/materials/sky";

export interface Realism {
  /** Call for every mesh added to the scene (streamed models). */
  adopt(meshes: AbstractMesh[]): void;
  /** Stop casting/receiving for meshes being removed. */
  release(meshes: AbstractMesh[]): void;
  /** Time of day: the sun (or moon), sky, haze and exposure. */
  setMood?(mood: Mood): void;
  /** Light mode, at once: no shadows, ambient occlusion, multisampling, bloom or sharpening. */
  lighten?(): void;
}

/** Day, golden hour and Emerald night (after the Bevy client's moods). */
export type Mood = "day" | "golden" | "night";
export const MOODS: { id: Mood; label: string }[] = [
  { id: "day", label: "Day" },
  { id: "golden", label: "Golden hour" },
  { id: "night", label: "Emerald night" },
];

/** Sun direction for a pleasant late-morning light. */
const SUN_DIR = new Vector3(-0.45, -0.75, -0.35).normalize();

export interface RealismOptions {
  shadows?: boolean;
  ssao?: boolean;
  detail?: boolean;
  /** Direction the sunlight travels (default: late-morning sun for the city). */
  sunDirection?: Vector3;
  /** A pale winter sky, with light cloud, in place of a deep blue one. */
  hazy?: boolean;
  /** Width of the sky dome; must stay inside the camera's far plane (default 9000). */
  skySize?: number;
  shadowMapSize?: number;
  cascades?: number;
  msaa?: number;
}

export function setupRealism(scene: Scene, camera: Camera, engineKind: "webgpu" | "webgl", opts: RealismOptions = {}): Realism {
  let useShadows = opts.shadows ?? true;
  const useSsao = opts.ssao ?? true;
  // Off by default: on Babylon 9 the procedural detail map cancelled direct sunlight on every
  // untextured surface (lawns, terrain, plain walls stayed lit by sky only). ?detail turns it back on.
  const useDetail = opts.detail ?? false;
  const SUN = (opts.sunDirection ?? SUN_DIR).normalizeToNew();
  scene.clearColor = new Color4(0.62, 0.74, 0.86, 1);

  // Physically based sky (Preetham model), oriented to the sun.
  const skyMat = new SkyMaterial("sky", scene);
  skyMat.backFaceCulling = false;
  skyMat.useSunPosition = true;
  skyMat.sunPosition = SUN.scale(-1000);
  // Babylon's sky tonemaps by log2(2 / luminance^4): 1 gave a dusk-dark zenith, ~0.55 reads as day.
  skyMat.turbidity = 5;
  skyMat.luminance = opts.hazy ? 0.3 : 0.55;
  skyMat.rayleigh = 2;
  skyMat.mieDirectionalG = 0.82;
  // A dome of small panes: on a box, a face partly behind the camera came out one flat blue.
  const sky = MeshBuilder.CreateSphere("skyBox", { diameter: opts.skySize ?? 9000, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  sky.material = skyMat;
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false; // haze belongs to the landscape, not the sky dome

  // Image-based lighting from that same sky, so materials reflect and are lit by it.
  const probe = new ReflectionProbe("skyProbe", 128, scene);
  probe.renderList!.push(sky);
  probe.refreshRate = 0; // render once
  scene.environmentTexture = probe.cubeTexture;
  scene.environmentIntensity = 0.6;

  // Sun and soft sky fill.
  const sun = new DirectionalLight("sun", SUN, scene);
  sun.intensity = 3.2;
  sun.diffuse = new Color3(1.0, 0.95, 0.86);
  const fill = new HemisphericLight("fill", new Vector3(0, 1, 0), scene);
  fill.intensity = 0.3; // keeps facet shading readable on façades facing away from the sun
  fill.groundColor = new Color3(0.25, 0.27, 0.22);

  // Cascaded shadows (stable across the large city).
  const shadows = new CascadedShadowGenerator(opts.shadowMapSize ?? 2048, sun);
  shadows.numCascades = opts.cascades ?? 4;
  shadows.stabilizeCascades = true;
  shadows.shadowMaxZ = 650;
  shadows.lambda = 0.85;
  shadows.usePercentageCloserFiltering = true;
  shadows.filteringQuality = CascadedShadowGenerator.QUALITY_MEDIUM;
  shadows.bias = 0.004;
  shadows.normalBias = 0.02;
  shadows.darkness = 0.15;
  // Each cascade draws only its own casters (shadow-culling.ts); without this every caster is drawn into
  // every cascade. The two nearest cascades keep small casters; the farther ones skip them.
  const planes = [0, 1, 2, 3, 4, 5].map(() => new Plane(0, 0, 0, 0));
  const sides = planes.slice(2); // left, right, top, bottom (Frustum.GetPlanesToRef order)
  const perCascade: AbstractMesh[][] = [];
  shadows.getShadowMap()!.getCustomRenderList = (layer, list, length) => {
    const m = shadows.getCascadeTransformMatrix(layer);
    if (!m || !list) return null;
    Frustum.GetPlanesToRef(m, planes);
    return castersInCascade(sides, list as AbstractMesh[], length, layer >= 2 ? SMALL_CASTER : 0, (perCascade[layer] ??= []));
  };

  // Atmospheric haze that matches the horizon.
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.00075;
  scene.fogColor = new Color3(0.72, 0.8, 0.88);

  // Camera post-processing: HDR pipeline with ACES tone mapping, bloom, FXAA and a little sharpening.
  const pipeline = new DefaultRenderingPipeline("realism", true, scene, [camera]);
  pipeline.samples = opts.msaa ?? 4;
  pipeline.fxaaEnabled = true;
  pipeline.imageProcessingEnabled = true;
  pipeline.imageProcessing.toneMappingEnabled = true;
  pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  pipeline.imageProcessing.exposure = 0.9; // expose for bright plazas and snow (like a camera would)
  pipeline.imageProcessing.contrast = 1.12;
  pipeline.imageProcessing.vignetteEnabled = true;
  pipeline.imageProcessing.vignetteWeight = 0.6;
  pipeline.bloomEnabled = true;
  pipeline.bloomThreshold = 1.4; // only genuinely bright highlights (sun glints, emissive signs)
  pipeline.bloomWeight = 0.06;
  pipeline.bloomKernel = 32;
  pipeline.sharpenEnabled = true;
  pipeline.sharpen.edgeAmount = 0.2;

  // Screen-space ambient occlusion grounds objects (WebGL2 path; WebGPU uses the same pipeline when available).
  let ssao: SSAO2RenderingPipeline | null = null;
  if (useSsao) try {
    ssao = new SSAO2RenderingPipeline("ssao", scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera], engineKind === "webgpu");
    ssao.radius = 2.5;
    ssao.totalStrength = 1.1;
    ssao.samples = 16;
    ssao.maxZ = 400;
    // Glass has no contact shadows. Counted in (WebGPU's route does by default), it shades itself black.
    if (scene.geometryBufferRenderer) scene.geometryBufferRenderer.renderTransparentMeshes = false;
  } catch (err) {
    console.warn("SSAO unavailable", err);
  }

  // Emerald night's sky: stars and an aurora over a teal horizon, painted once on first use.
  let nightDome: Mesh | null = null;
  const night = () => {
    if (nightDome) return nightDome;
    nightDome = MeshBuilder.CreateSphere("nightSky", { diameter: (opts.skySize ?? 9000) * 0.9, segments: 32, sideOrientation: Mesh.BACKSIDE }, scene);
    const m = new StandardMaterial("nightSky", scene);
    m.disableLighting = true;
    m.backFaceCulling = false;
    m.fogEnabled = false;
    m.emissiveTexture = nightSkyTexture(scene);
    nightDome.material = m;
    nightDome.infiniteDistance = true;
    nightDome.isPickable = false;
    nightDome.applyFog = false;
    nightDome.setEnabled(false);
    probe.renderList!.push(nightDome);
    return nightDome;
  };
  // Windows and glass light up at night.
  const glass = new Map<PBRMaterial | PBRMetallicRoughnessMaterial, Color3>(); // material → its own emissive colour
  // Legacy models bring their own lights (default hemispherics, a sun, a spot) that light the city
  // whatever the hour: they follow the time of day too.
  const strays = new Map<Light, number>(); // light → its own intensity
  let strayScale = 1;
  const adoptLight = (l: Light) => {
    if (l === sun || l === fill || strays.has(l)) return;
    strays.set(l, l.intensity);
    l.intensity *= strayScale;
  };
  scene.lights.forEach(adoptLight);
  // A loader sets a light's intensity after creating it: adopt it on the next frame.
  scene.onNewLightAddedObservable.add((l) => scene.onBeforeRenderObservable.addOnce(() => adoptLight(l)));
  const nightLit = new Map<PBRMaterial, Color3>(); // material → its glow after dark
  let glowLevel = 0; // 0 by day, a little at golden hour, 1 at night
  const lightNight = (m: PBRMaterial) => m.emissiveColor.copyFrom(nightLit.get(m)!).scaleInPlace(glowLevel);
  // Billboard trees: their colour and, separately, how strongly their picture shines by itself. A standard
  // material adds the two together, so tinting only the colour leaves the trees bright at night.
  const foliage = new Map<StandardMaterial, { color: Color3; shine: number }>();
  let foliageTint = Color3.White();
  const tintFoliage = (m: StandardMaterial) => {
    const own = foliage.get(m)!;
    m.emissiveColor.copyFrom(own.color).multiplyInPlace(foliageTint);
    if (m.emissiveTexture) m.emissiveTexture.level = own.shine * foliageTint.g;
  };
  const shines = new Map<BaseTexture, number>(); // a picture can be shared: remember its own strength once
  const adoptFoliage = (m: StandardMaterial) => {
    const t = m.emissiveTexture;
    if (t && !shines.has(t)) shines.set(t, t.level);
    foliage.set(m, { color: m.emissiveColor.clone(), shine: t ? shines.get(t)! : 0 });
    tintFoliage(m);
  };
  // The same trees in the compressed models arrive as unlit PBR: there both colours multiply their picture.
  const litTrees = new Map<PBRMaterial, { albedo: Color3; glow: Color3 }>();
  const tintTree = (m: PBRMaterial) => {
    const own = litTrees.get(m)!;
    m.albedoColor.copyFrom(own.albedo).multiplyInPlace(foliageTint);
    m.emissiveColor.copyFrom(own.glow).multiplyInPlace(foliageTint);
  };
  // The lake and its channel are pale blue all over: by moonlight they go dark like the sea.
  const waters = new Map<PBRMetallicRoughnessMaterial, Color3>();
  const lightWater = (m: PBRMetallicRoughnessMaterial) => m.baseColor.copyFrom(waters.get(m)!).scaleInPlace(isNight ? 0.14 : 1);
  // The legacy lawns carry a built-in green glow; by moonlight it must mostly go.
  const lawns = new Map<PBRMaterial, Color3>();
  let isNight = false;
  const lightWindows = (m: PBRMaterial | PBRMetallicRoughnessMaterial) => {
    const own = glass.get(m)!;
    const lit = isNight ? glassAtNight(own, m instanceof PBRMaterial ? m.albedoColor : m.baseColor) : own;
    m.emissiveColor.set(lit.r, lit.g, lit.b);
  };
  // The day the world was set up with (main.ts tunes it per world), captured on the first change.
  let base: { sun: number; fill: number; env: number; fog: Color3; fogDensity: number; sunColor: Color3; fillColor: Color3; ground: Color3 } | null = null;
  const horiz = new Vector3(SUN.x, 0, SUN.z).normalize();
  const tilt = (h: Vector3, elevation: number) => new Vector3(h.x * Math.cos(elevation), -Math.sin(elevation), h.z * Math.cos(elevation));

  // Subtle tiling surface detail so large untextured legacy surfaces (flat green lawns, plain walls)
  // stop reading as plastic. Procedural, so there is no extra download.
  const detail = new NoiseProceduralTexture("surfaceDetail", 512, scene);
  detail.octaves = 5;
  detail.persistence = 0.9;
  detail.animationSpeedFactor = 0;
  detail.uScale = 1;
  detail.vScale = 1;

  let turfTex: Texture | null = null;
  const turf = () => {
    if (turfTex) return turfTex;
    // Painted once: soft mottling at two scales, tiled across the lawns.
    const t = new DynamicTexture("turf", { width: 512, height: 512 }, scene, true);
    const ctx = t.getContext() as CanvasRenderingContext2D;
    ctx.fillStyle = "#737373";
    ctx.fillRect(0, 0, 512, 512);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 900; i++) {
      const r = 6 + rnd() * 40, x = rnd() * 512, y = rnd() * 512, v = Math.round(90 + rnd() * 50);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(${v},${v},${v},0.35)`);
      g.addColorStop(1, `rgba(${v},${v},${v},0)`);
      ctx.fillStyle = g;
      for (const [dx, dy] of [[0, 0], [512, 0], [-512, 0], [0, 512], [0, -512]]) ctx.fillRect(x + dx! - r, y + dy! - r, r * 2, r * 2);
    }
    t.update();
    t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE;
    t.uScale = t.vScale = 90;
    return (turfTex = t);
  };
  const upgraded = new Map<Material, Material>();
  const upgrade = (m: Material | null, meshName = ""): Material | null => {
    // Converted (GLB) models already carry PBR materials: only give their water and glass the same treatment.
    if (m instanceof PBRMaterial && !upgraded.has(m)) {
      if (/^house_type_3_glass$/.test(m.name)) {
        // The houses' clear glass, as in the legacy file below: the exporter turned it amber.
        m.albedoColor = new Color3(0.22, 0.3, 0.32);
        m.alpha = 0.35;
        m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        m.roughness = 0.05;
        m.metallic = 0.1;
        m.backFaceCulling = false;
      } else if (/^house_type_3_water/.test(m.name)) {
        // Their pools have a picture of their own: pale tiles, not open sea.
      } else if (/ocean|water|sea|pool/i.test(`${m.name} ${meshName}`)) {
        m.albedoColor = new Color3(0.03, 0.12, 0.16);
        m.roughness = 0.06;
        m.metallic = 0;
        m.indexOfRefraction = 1.33;
      } else if (/glass|window/i.test(m.name)) {
        m.roughness = 0.05;
        m.indexOfRefraction = 1.5;
      } else if (!m.albedoTexture) {
        // Same colour correction as legacy materials (the exporter keeps the old, too-dark flat colours),
        // done in gamma space because glTF colours are linear.
        m.albedoColor = realisticAlbedo(m.albedoColor.toGammaSpace()).toLinearSpace();
      }
      if (/glass|window/i.test(m.name)) {
        glass.set(m, m.emissiveColor.clone());
        lightWindows(m);
      }
      if (m.unlit && TREE.test(m.name)) {
        litTrees.set(m, { albedo: m.albedoColor.clone(), glow: m.emissiveColor.clone() });
        tintTree(m);
      }
      // Generated materials ask to light up after dark (the Davos town's windows and street lamps).
      const ng = m.metadata?.nightGlow as [number, number, number] | undefined;
      if (ng) {
        nightLit.set(m, new Color3(...ng));
        lightNight(m);
      }
      upgraded.set(m, m);
      return m;
    }
    // The 2017 houses' glass (PBRMetallicRoughness) is exported opaque; the legacy client made it
    // see-through on load (demo3t.js, alpha 0.5). Without that the houses read as closed shells.
    if (m instanceof PBRMetallicRoughnessMaterial && !upgraded.has(m)) {
      if (/^house_type_3_glass$/.test(m.name)) {
        m.baseColor = new Color3(0.22, 0.3, 0.32);
        m.alpha = 0.35;
        m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        m.roughness = 0.05;
        m.metallic = 0.1;
        m.backFaceCulling = false;
        glass.set(m, m.emissiveColor.clone());
        lightWindows(m);
      } else if (m.alpha < 1) {
        m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
        m.backFaceCulling = false;
      } else if (/grass|lawn/i.test(m.name) && !m.baseTexture) {
        // Lawns in these models were neon (0.28, 0.59, 0.2) beside the turf of the island: match it.
        m.baseColor = new Color3(0.24, 0.42, 0.12);
        m.baseTexture = turf();
        m.roughness = 0.95;
        m.metallic = 0; // this material type defaults to fully metallic, which reads as dark
      } else if (!m.baseTexture) {
        m.baseColor = realisticAlbedo(m.baseColor);
      }
      if (isOpenWater(m.name)) {
        waters.set(m, m.baseColor.clone());
        lightWater(m);
      }
      upgraded.set(m, m);
      return m;
    }
    // Most legacy city meshes carry a MultiMaterial: upgrade each part (cached, shared like the parts).
    if (m instanceof MultiMaterial) {
      const hit = upgraded.get(m);
      if (hit) return hit;
      const mm = new MultiMaterial(`${m.name}~pbr`, scene);
      mm.subMaterials = m.subMaterials.map((sub) => upgrade(sub, meshName));
      upgraded.set(m, mm);
      return mm;
    }
    if (!m || !(m instanceof StandardMaterial)) return m;
    // Unlit on purpose (portals, labels, signs, screens): leave as authored.
    if (m.disableLighting) {
      // Except the billboard trees: unlit, they would glow at night. They take the hour's tint instead.
      if (TREE.test(m.name) && !foliage.has(m)) {
        adoptFoliage(m);
      }
      return m;
    }
    const hit = upgraded.get(m);
    if (hit) return hit;
    const p = new PBRMaterial(`${m.name}~pbr`, scene);
    p.albedoTexture = m.diffuseTexture;
    // Textures are mostly light bakes painted near white; at full strength they clip under the sun.
    p.albedoColor = m.diffuseTexture ? new Color3(0.8, 0.8, 0.8) : realisticAlbedo(m.diffuseColor);
    p.bumpTexture = m.bumpTexture;
    p.opacityTexture = m.opacityTexture;
    p.emissiveTexture = m.emissiveTexture;
    // Legacy emissive stood in for lighting in the flat old look (whole lawns glowed green). Under the
    // sun it only needs to read as an accent glow.
    p.emissiveColor = m.emissiveColor.scale(m.emissiveTexture ? 1 : 0.3);
    p.alpha = m.alpha;
    p.backFaceCulling = m.backFaceCulling;
    p.metallic = 0;
    // Glass and water read as smooth; everything else as matte-ish architectural surfaces.
    const isWater = /ocean|water|sea|pool/i.test(`${m.name} ${meshName}`);
    const glassy = !isWater && (m.alpha < 0.95 || /glass|window/i.test(m.name));
    p.roughness = glassy ? 0.05 : 0.78;
    if (isWater) {
      // Glossy water that mirrors the sky; the legacy water texture stays as subtle colour variation.
      p.albedoColor = new Color3(0.03, 0.12, 0.16);
      p.roughness = 0.06;
      p.metallic = 0;
      p.indexOfRefraction = 1.33;
    }
    if (glassy) {
      p.indexOfRefraction = 1.5;
      glass.set(p, p.emissiveColor.clone());
      lightWindows(p);
    }
    p.environmentIntensity = 1;
    p.useHorizonOcclusion = true;
    if (useDetail && !m.diffuseTexture && !glassy) {
      p.detailMap.texture = detail;
      p.detailMap.isEnabled = true;
      p.detailMap.diffuseBlendLevel = 0.18;
      p.detailMap.roughnessBlendLevel = 0.25;
      p.detailMap.bumpLevel = 0;
    }
    upgraded.set(m, p);
    return p;
  };

  return {
    adopt(meshes) {
      for (const mesh of meshes) {
        if (mesh === sky || mesh.getTotalVertices() === 0) continue;
        if (mesh.name === "wall") {
          // The legacy island's 3.6 km boundary wall: keep it solid, but let the horizon open to sea and sky.
          mesh.isVisible = false;
          continue;
        }
        if (mesh.material) mesh.material = upgrade(mesh.material, mesh.name);
        // The island's lawns: one flat colour over kilometres. Give them turf colour and variation.
        if (/^terrain_\d/.test(mesh.name) && mesh.material instanceof PBRMaterial && !mesh.material.albedoTexture) {
          mesh.material.albedoColor = new Color3(0.24, 0.42, 0.12); // × the noise below averages ~(0.09, 0.16, 0.05): real grass
          mesh.material.albedoTexture = turf();
          mesh.material.roughness = 0.95;
          if (!lawns.has(mesh.material)) {
            lawns.set(mesh.material, mesh.material.emissiveColor.clone());
            if (isNight) mesh.material.emissiveColor.scaleInPlace(0.12);
          }
        }
        mesh.receiveShadows = useShadows;
        if (useShadows && mesh instanceof Mesh && mesh.getBoundingInfo().boundingSphere.radiusWorld < 200) shadows.addShadowCaster(mesh, false);
      }
    },
    release(meshes) {
      for (const mesh of meshes) shadows.removeShadowCaster(mesh, false);
    },
    lighten() {
      // The same as Light mode's start-up settings, minus the shorter draw distance (that needs a reload).
      useShadows = false;
      sun.shadowEnabled = false;
      shadows.getShadowMap()?.renderList?.splice(0);
      ssao?.dispose();
      ssao = null;
      pipeline.samples = 1;
      pipeline.bloomEnabled = false;
      pipeline.sharpenEnabled = false;
    },
    setMood(mood) {
      base ??= {
        sun: sun.intensity, fill: fill.intensity, env: scene.environmentIntensity, fog: scene.fogColor.clone(), fogDensity: scene.fogDensity,
        sunColor: sun.diffuse.clone(), fillColor: fill.diffuse.clone(), ground: fill.groundColor.clone(),
      };
      isNight = mood === "night";
      const ip = pipeline.imageProcessing;
      sky.setEnabled(!isNight);
      if (isNight) night().setEnabled(true);
      else nightDome?.setEnabled(false);
      if (mood === "day") {
        sun.direction.copyFrom(SUN);
        sun.intensity = base.sun;
        sun.diffuse.copyFrom(base.sunColor);
        fill.intensity = base.fill;
        fill.diffuse.copyFrom(base.fillColor);
        fill.groundColor.copyFrom(base.ground);
        scene.environmentIntensity = base.env;
        scene.fogColor.copyFrom(base.fog);
        scene.fogDensity = base.fogDensity;
        skyMat.turbidity = 5;
        skyMat.luminance = opts.hazy ? 0.3 : 0.55;
        ip.exposure = 0.9;
        pipeline.bloomThreshold = 1.4;
        pipeline.bloomWeight = 0.06;
      } else if (mood === "golden") {
        // Low in the sky on the same side as the day sun, a little round toward the west.
        const dir = tilt(new Vector3(horiz.x * 0.8 - horiz.z * 0.6, 0, horiz.z * 0.8 + horiz.x * 0.6).normalize(), 0.13);
        sun.direction.copyFrom(dir);
        sun.intensity = base.sun * 0.8;
        sun.diffuse.set(1, 0.68, 0.42);
        fill.intensity = base.fill * 0.85;
        fill.diffuse.set(1, 0.85, 0.75);
        fill.groundColor.set(0.28, 0.22, 0.18);
        scene.environmentIntensity = base.env * 0.8;
        scene.fogColor.set(0.95, 0.72, 0.5);
        scene.fogDensity = base.fogDensity * 1.3;
        skyMat.turbidity = 10;
        skyMat.luminance = 0.25; // lower is brighter: a low sun needs it to stay out of dusk
        skyMat.sunPosition = dir.scale(-1000);
        ip.exposure = 1.0;
        pipeline.bloomThreshold = 1.1;
        pipeline.bloomWeight = 0.1;
      } else {
        // Moonlight from high on the far side; the city's lights carry the scene.
        sun.direction.copyFrom(tilt(horiz.scale(-1), 0.75));
        sun.intensity = 0.55;
        sun.diffuse.set(0.62, 0.74, 1);
        fill.intensity = 0.16;
        fill.diffuse.set(0.4, 0.6, 0.75);
        fill.groundColor.set(0.04, 0.06, 0.07);
        scene.environmentIntensity = base.env * 0.5;
        scene.fogColor.set(0.03, 0.09, 0.12);
        scene.fogDensity = base.fogDensity * 0.8;
        ip.exposure = 1.15;
        pipeline.bloomThreshold = 0.7;
        pipeline.bloomWeight = 0.25;
      }
      if (mood !== "golden") skyMat.sunPosition = SUN.scale(-1000);
      for (const m of glass.keys()) lightWindows(m);
      glowLevel = mood === "night" ? 1 : mood === "golden" ? 0.12 : 0;
      for (const m of nightLit.keys()) lightNight(m);
      foliageTint = mood === "night" ? new Color3(0.13, 0.17, 0.2) : mood === "golden" ? new Color3(0.95, 0.8, 0.62) : Color3.White();
      for (const m of foliage.keys()) tintFoliage(m);
      for (const m of litTrees.keys()) tintTree(m);
      for (const m of waters.keys()) lightWater(m);
      strayScale = mood === "night" ? 0.08 : mood === "golden" ? 0.7 : 1;
      for (const [l, own] of strays) l.intensity = own * strayScale;
      for (const [m, own] of lawns) m.emissiveColor.copyFrom(own).scaleInPlace(isNight ? 0.12 : 1);
      // Golden hour is warm all over, like late light through haze.
      ip.colorCurvesEnabled = mood === "golden";
      if (mood === "golden") {
        const c = (ip.colorCurves ??= new ColorCurves());
        c.globalHue = 30;
        c.globalDensity = 35;
        c.globalSaturation = 15;
        c.highlightsHue = 38;
        c.highlightsDensity = 55;
        c.shadowsHue = 215; // cool shadows against warm light
        c.shadowsDensity = 25;
      }
      probe.cubeTexture.resetRefreshCounter(); // reflections follow the sky
    },
  };
}

/** Materials of the billboard trees and plants. */
const TREE = /tree|palm|bush|plant/i;

/** Equirectangular night sky: deep blue zenith, teal-emerald horizon, aurora bands and stars. */
function nightSkyTexture(scene: Scene): DynamicTexture {
  const W = 2048, H = 1024;
  const t = new DynamicTexture("nightSky", { width: W, height: H }, scene, true);
  const ctx = t.getContext() as CanvasRenderingContext2D;
  // The sphere's texture runs bottom-up: paint with the zenith at the top, flipped.
  ctx.translate(0, H);
  ctx.scale(1, -1);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#02040c");
  g.addColorStop(0.3, "#041026");
  g.addColorStop(0.47, "#0b3a44");
  g.addColorStop(0.5, "#11524f");
  g.addColorStop(0.53, "#06161a");
  g.addColorStop(1, "#010203");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // Aurora: soft green curtains over part of the sky.
  ctx.globalCompositeOperation = "lighter";
  for (let band = 0; band < 3; band++) {
    const y0 = H * (0.28 + band * 0.05), amp = 30 + band * 12, phase = rnd() * 6;
    for (let x = 0; x < W; x += 3) {
      const fade = Math.max(0, Math.sin((x / W) * Math.PI * 2 + phase)) ** 2;
      if (fade < 0.02) continue;
      const y = y0 + Math.sin((x / W) * Math.PI * 2 * (20 + band * 3) + phase) * amp; // whole waves round the sky: no seam
      const cg = ctx.createLinearGradient(0, y - 90, 0, y + 20);
      cg.addColorStop(0, "rgba(40,255,170,0)");
      cg.addColorStop(0.8, `rgba(40,230,160,${0.16 * fade})`);
      cg.addColorStop(1, "rgba(40,255,170,0)");
      ctx.fillStyle = cg;
      ctx.fillRect(x, y - 90, 3, 110);
    }
  }
  // Stars, above the horizon only.
  for (let i = 0; i < 2600; i++) {
    const x = rnd() * W, y = Math.acos(1 - rnd()) / (Math.PI / 2) * H * 0.48;
    const b = rnd(), r = b > 0.985 ? 1.6 : b > 0.9 ? 1.1 : 0.7;
    ctx.fillStyle = `rgba(${210 + Math.round(rnd() * 45)},${220 + Math.round(rnd() * 35)},255,${0.35 + b * 0.65})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalCompositeOperation = "source-over";
  t.update();
  return t;
}

/** The flat legacy look (one hemispheric light, no post), for side-by-side comparison. */
export function setupLegacyLook(scene: Scene): Realism {
  scene.clearColor = new Color4(0.55, 0.7, 0.85, 1);
  const light = new HemisphericLight("legacy", new Vector3(0, 1, 0), scene);
  light.intensity = 1;
  return { adopt() {}, release() {} };
}

/**
 * Legacy materials were authored for three over-bright lights, so many flat colours are far darker
 * than real surfaces (the main lawn is 13% green). Under physically based lighting that reads as
 * near-black. Lift saturated, untextured colours into a realistic reflectance range, keeping hue;
 * leave greys and deliberate blacks alone.
 */
export function realisticAlbedo(c: Color3): Color3 {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  const saturation = max === 0 ? 0 : (max - min) / max;
  if (max === 0) return c.clone();
  // Nothing real is a perfect reflector: legacy pure whites clip to flat white under the sun.
  // Fresh white paint reflects ~80%, so cap there (gamma space).
  if (max > 0.8) return realisticAlbedo(c.scale(0.8 / max));
  // Neon greens and other loud, bright colours (the legacy lawns) read as plastic. Real grass and
  // painted surfaces are darker and less saturated.
  if (saturation > 0.5 && max > 0.5) {
    const lum = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    return Color3.Lerp(c, new Color3(lum, lum, lum), 0.22).scale(0.5 / max + 0.25);
  }
  if (saturation < 0.35 || max >= 0.22) return c.clone();
  const scale = 0.22 / max;
  const lifted = new Color3(c.r * scale, c.g * scale, c.b * scale);
  // Mix a quarter toward grey of the same luminance: the legacy lights washed colours out, so a
  // straight lift reads more saturated than the art ever looked.
  const lum = 0.2126 * lifted.r + 0.7152 * lifted.g + 0.0722 * lifted.b;
  return Color3.Lerp(lifted, new Color3(lum, lum, lum), 0.12);
}
