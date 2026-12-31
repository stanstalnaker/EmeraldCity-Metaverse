import { EngineInstrumentation, Mesh, SceneInstrumentation, type AbstractEngine, type AbstractMesh, type Scene, type UniversalCamera, Vector3 } from "./babylon";

/**
 * Performance tools for testing on real devices (docs/DEVICE-TESTING.md).
 *
 *  ?quality=low|medium|high  render quality; default chosen from the device (phones get low).
 *                            "low" is Light mode in Settings. A choice in Settings is remembered on
 *                            this device, and a device that stays slow switches itself to Light.
 *  ?perf                     live overlay: fps, frame time, draw calls, triangles, memory, GPU
 *  ?bench                    20-second fly-through on a fixed path, then a results card (copyable JSON)
 */
export type Quality = "low" | "medium" | "high";

export interface QualitySettings {
  quality: Quality;
  shadows: boolean;
  shadowMapSize: number;
  cascades: number;
  ssao: boolean;
  msaa: number;
  /** Pixels drawn per CSS pixel: the most this device should need, and the least to fall back to. */
  pixels: number;
  minPixels: number;
  /** Longest side of a picture on the graphics card, where memory is short (phones, tablets); null for as it comes. */
  textures: number | null;
}

/** The quality picked in Settings on this device, if any. */
const CHOSEN = "ec-quality";
/** Set when this device was too slow and switched itself to Light mode. */
const AUTO_LIGHT = "ec-quality-auto";
const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null; // private browsing
  }
};
const write = (k: string, v: string | null) => {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private browsing: just don't remember */
  }
};
export const isQuality = (v: string | null | undefined): v is Quality => v === "low" || v === "medium" || v === "high";

/** The quality someone picked in Settings, or null for "choose for this device". */
export function chosenQuality(): Quality | null {
  const v = read(CHOSEN);
  return isQuality(v) ? v : null;
}

/** Remember a choice from Settings (it replaces any automatic switch to Light). */
export function chooseInSettings(q: Quality) {
  write(CHOSEN, q);
  write(AUTO_LIGHT, null);
}

/** This device stayed slow even at its lowest sharpness: use Light mode from now on. */
export function rememberAutoLight() {
  write(AUTO_LIGHT, "low");
}

/** What this device should start with when the address doesn't say: Settings, then an earlier automatic switch. */
export function savedQuality(): Quality | null {
  return chosenQuality() ?? (read(AUTO_LIGHT) === "low" ? "low" : null);
}

/**
 * Still slow after softening as far as it goes? `slow` counts the checks in a row (every 4 s) under
 * `SLOW_FPS` at the lowest sharpness; three in a row (about 12 s) is reason to turn the effects off.
 */
export const SLOW_FPS = 22;
export function stillSlow(slow: number, fps: number, pixels: number, minPixels: number): number {
  return pixels <= minPixels && fps < SLOW_FPS ? slow + 1 : 0;
}

/** `crashes`: how often this device ran out of memory lately (crash-guard.ts). Each time it gets less to carry. */
export function chooseQuality(param: string | null, crashes = 0): QualitySettings {
  const touch = "ontouchstart" in window || navigator.maxTouchPoints > 0;
  const small = Math.min(screen.width, screen.height) < 820;
  const cores = navigator.hardwareConcurrency ?? 4;
  const memory = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 8;
  // A phone or tablet, by its pointer: a laptop with a touch screen has a computer's memory.
  const handheld = touch && matchMedia("(pointer: coarse)").matches;
  const auto: Quality = touch && small ? "low" : handheld || cores <= 4 || memory <= 4 ? "medium" : "high";
  const q = crashes ? "low" : (param === "low" || param === "medium" || param === "high" ? param : auto) as Quality;
  const crashed = Math.min(crashes, 2);
  const dpr = window.devicePixelRatio || 1;
  return {
    quality: q,
    shadows: q !== "low",
    shadowMapSize: q === "high" ? 2048 : q === "medium" ? 1024 : 64, // Light mode has no shadows
    cascades: q === "high" ? 4 : 2,
    ssao: q === "high",
    msaa: q === "high" ? 4 : q === "medium" ? 2 : 1,
    // Phones with 3x screens don't need 3x pixels for a 3D scene, but do need more than 1x.
    pixels: Math.min(dpr, [touch && small ? 2 : 1.5, 1.4, 1][crashed]!),
    minPixels: Math.min(dpr, 1),
    textures: [q === "low" ? 768 : handheld ? 1024 : null, 512, 256][crashed]!,
  };
}

/**
 * Pictures loaded from files are scaled down to `side` pixels as they go to the graphics card. Some of
 * the 2017 models' are huge: one concrete wall was 6000 x 6000, 144 MB on its own.
 * (Lowering the engine's own limit for good would also cut the textures drawn in code.)
 */
export function limitTextures(engine: AbstractEngine, side: number | null) {
  const e = engine as unknown as { _prepareWebGLTexture?: (...a: unknown[]) => void };
  const prepare = e._prepareWebGLTexture;
  if (!side || !prepare) return;
  e._prepareWebGLTexture = function (...a) {
    const caps = engine.getCaps(), full = caps.maxTextureSize;
    caps.maxTextureSize = Math.min(full, side);
    try {
      prepare.apply(this, a);
    } finally {
      caps.maxTextureSize = full;
    }
  };
}

/** The next sharpness, given the frame rate: softer when it struggles, sharper again with room to spare. */
export function nextPixels(now: number, fps: number, q: Pick<QualitySettings, "pixels" | "minPixels">): number {
  if (fps < 27) return Math.max(q.minPixels, +(now * 0.8).toFixed(2));
  if (fps > 52) return Math.min(q.pixels, +(now * 1.12).toFixed(2));
  return now;
}

/**
 * Draw at `q.pixels` per CSS pixel and keep it smooth: every few seconds, step the sharpness to suit
 * the frame rate. Babylon's hardware scaling is CSS pixels per drawn pixel, so it is the inverse.
 */
export function keepSharp(engine: AbstractEngine, q: QualitySettings) {
  let pixels = q.pixels;
  let ups = 0;
  let slow = 0;
  const set = () => engine.setHardwareScalingLevel(1 / pixels);
  set();
  return {
    /**
     * Start adapting (once the world has loaded; loading stutters say nothing about the device).
     * `onStillSlow` runs once if frames stay slow at the lowest sharpness.
     */
    start(onStillSlow?: () => void) {
      setInterval(() => {
        const fps = engine.getFps();
        if (document.hidden || !Number.isFinite(fps) || fps <= 0) return;
        if (onStillSlow) {
          slow = stillSlow(slow, fps, pixels, q.minPixels);
          if (slow >= 3) {
            const run = onStillSlow;
            onStillSlow = undefined;
            run();
          }
        }
        const next = nextPixels(pixels, fps, q);
        if (next === pixels) return;
        // Don't bounce: after settling lower, only try sharper again a few times.
        if (next > pixels && ++ups > 4) return;
        pixels = next;
        set();
      }, 4000);
    },
  };
}

export interface PerfSample {
  fps: number;
  frameMs: number;
  drawCalls: number;
  triangles: number;
  heapMB: number | null;
}

export function startPerfOverlay(engine: AbstractEngine, scene: Scene, kind: string, q: QualitySettings, loadMs: () => number | null) {
  const si = new SceneInstrumentation(scene);
  si.captureFrameTime = true;
  const ei = new EngineInstrumentation(engine);
  ei.captureGPUFrameTime = true;
  const el = document.createElement("div");
  el.id = "perf";
  el.style.cssText = "position:fixed;right:12px;top:56px;z-index:30;font:12px/1.45 ui-monospace,monospace;background:#000c;color:#cfe;padding:8px 10px;border-radius:8px;white-space:pre;pointer-events:none";
  document.body.appendChild(el);
  const info = engineInfo(engine, kind);
  const sample = (): PerfSample => ({
    fps: engine.getFps(),
    frameMs: si.frameTimeCounter.lastSecAverage,
    drawCalls: Math.round(si.drawCallsCounter.lastSecAverage || si.drawCallsCounter.current),
    triangles: Math.round(scene.getActiveIndices() / 3),
    heapMB: (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
      ? Math.round((performance as unknown as { memory: { usedJSHeapSize: number } }).memory.usedJSHeapSize / 1048576)
      : null,
  });
  setInterval(() => {
    const s = sample();
    const gpu = ei.gpuFrameTimeCounter.lastSecAverage;
    const load = loadMs();
    el.textContent = [
      `${s.fps.toFixed(0)} fps · ${s.frameMs.toFixed(1)} ms cpu${gpu ? ` · ${(gpu * 1e-6).toFixed(1)} ms gpu` : ""}`,
      `${s.drawCalls} draws · ${(s.triangles / 1000).toFixed(0)}k tris · ${scene.getActiveMeshes().length} meshes`,
      `${s.heapMB !== null ? `${s.heapMB} MB heap · ` : ""}${scene.textures.length} textures`,
      `${info.renderer} · ${q.quality} quality · ${engine.getRenderWidth()}×${engine.getRenderHeight()}`,
      load !== null ? `ready in ${(load / 1000).toFixed(1)} s` : "loading…",
    ].join("\n");
  }, 500);
  return sample;
}

export function engineInfo(engine: AbstractEngine, kind: string) {
  const gl = (engine as unknown as { getGlInfo?: () => { renderer: string; vendor: string } }).getGlInfo?.();
  return { kind, renderer: gl?.renderer ? `${kind} (${gl.renderer})` : kind };
}

/** Fixed 20 s path over the plaza and the BTG building: comparable numbers across devices. */
export function runBenchmark(scene: Scene, camera: UniversalCamera, sample: () => PerfSample, meta: Record<string, unknown>) {
  const path = [new Vector3(52, 30, 388), new Vector3(250, 45, 600), new Vector3(460, 35, 900), new Vector3(150, 60, 650), new Vector3(52, 30, 388)];
  camera.applyGravity = false;
  camera.checkCollisions = false;
  const t0 = performance.now(), dur = 20000;
  const fps: number[] = [], frames: number[] = [];
  let worstDraws = 0, worstTris = 0;
  const obs = scene.onBeforeRenderObservable.add(() => {
    const t = Math.min(1, (performance.now() - t0) / dur);
    const seg = Math.min(path.length - 2, Math.floor(t * (path.length - 1)));
    const f = t * (path.length - 1) - seg;
    Vector3.LerpToRef(path[seg]!, path[seg + 1]!, f, camera.position);
    camera.setTarget(new Vector3(260, 10, 700));
    const s = sample();
    if (Number.isFinite(s.fps) && s.fps > 0) fps.push(s.fps);
    frames.push(scene.getEngine().getDeltaTime());
    worstDraws = Math.max(worstDraws, s.drawCalls);
    worstTris = Math.max(worstTris, s.triangles);
    if (t >= 1) {
      scene.onBeforeRenderObservable.remove(obs);
      const sorted = [...frames].sort((a, b) => a - b);
      const result = {
        ...meta,
        avgFps: fps.length ? +(fps.reduce((a, b) => a + b, 0) / fps.length).toFixed(1) : null,
        p95FrameMs: +sorted[Math.floor(sorted.length * 0.95)]!.toFixed(1),
        worstDrawCalls: worstDraws,
        worstTriangles: worstTris,
        heapMB: sample().heapMB,
        userAgent: navigator.userAgent,
        at: new Date().toISOString(),
      };
      const card = document.createElement("div");
      card.style.cssText = "position:fixed;inset:auto 12px 12px auto;max-width:min(520px,90vw);z-index:40;background:#0c1411;color:#e6efeb;border:1px solid #1fa37a;border-radius:10px;padding:12px;font:13px system-ui";
      card.innerHTML = `<b>Benchmark done</b> — ${result.avgFps} fps average, ${result.p95FrameMs} ms 95th-percentile frame.<br>Send this to the team:<textarea readonly style="width:100%;height:150px;margin-top:6px;font:11px ui-monospace,monospace">${JSON.stringify(result, null, 1)}</textarea>`;
      document.body.appendChild(card);
      (window as unknown as { __bench: unknown }).__bench = result;
    }
  });
}

/** The distance at which something this big (radius, m) is a speck on a phone: under about 4 of its 700 points. */
export const speckAt = (radius: number) => Math.max(120, radius * 390);
/** The fronts of the house rows cost 17,000 triangles a row; from further off than this they are lost in the haze. */
const ROWS = /^post_house/, ROWS_SEEN = 850;

/** For phones: leave out what is too small to see from here. Copies of a mesh follow their original. */
export function skipSpecks(meshes: AbstractMesh[]) {
  for (const m of meshes) {
    if (!(m instanceof Mesh) || m.getTotalVertices() === 0 || m.hasLODLevels) continue;
    m.computeWorldMatrix(true);
    const row = ROWS.test(m.name) || ROWS.test(m.parent?.name ?? "") || ROWS.test(m.parent?.parent?.name ?? "");
    const d = speckAt(m.getBoundingInfo().boundingSphere.radiusWorld);
    m.addLODLevel(row ? Math.min(d, ROWS_SEEN) : d, null);
  }
}
