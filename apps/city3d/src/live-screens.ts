/**
 * Live screens: the LED walls in Hub Culture's venues and the big screen in the public square.
 *
 * Each shows its own picture until something goes live, then the broadcast. This file knows nothing about
 * where video comes from: whatever carries it (100ms, see docs/SCREENS.md) hands over a <video> element or
 * a MediaStream, and is told through `onWanted` which screens somebody is near enough to see, so nobody
 * downloads a broadcast they can't watch.
 */
import { Color3, DynamicTexture, Mesh, MeshBuilder, StandardMaterial, Texture, TransformNode, Vector3, VideoTexture, type AbstractMesh, type BaseTexture, type Scene } from "./babylon";
import type { LiveScreen, Pavilion } from "@emerald-city/world";

export type LiveSource = HTMLVideoElement | MediaStream;

/** How far away a screen is still worth playing (m): across the square, or across a room. */
const SEEN = { square: 90, venue: 30 };
const SQUARE = { w: 8, h: 4.5, foot: 2.2 };

/** The part of a picture, as [scale, offset] for u and v, that fills a screen without stretching it. */
export function cover(picture: number, screen: number): { u: [number, number]; v: [number, number] } {
  const u = Math.min(1, screen / picture), v = Math.min(1, picture / screen);
  return { u: [u, (1 - u) / 2], v: [v, (1 - v) / 2] };
}

/** What a screen shows between broadcasts. */
export function drawBoard(g: CanvasRenderingContext2D, title: string, lines: string[], heading = "HUB CULTURE · DAVOS 2027") {
  const font = "Montserrat, Helvetica, Arial, sans-serif", back = g.createLinearGradient(0, 0, 1280, 720);
  back.addColorStop(0, "#04211c");
  back.addColorStop(1, "#0a3d6b");
  g.fillStyle = back;
  g.fillRect(0, 0, 1280, 720);
  g.fillStyle = "#17c38b";
  g.fillRect(90, 128, 120, 10);
  g.textAlign = "left";
  g.font = `700 44px ${font}`;
  g.fillText(heading, 90, 100);
  g.fillStyle = "#ffffff";
  g.font = `800 92px ${font}`;
  g.fillText(title, 90, 262, 1100);
  g.font = `500 44px ${font}`;
  g.fillStyle = "#d6efff";
  lines.forEach((l, i) => g.fillText(l, 90, 362 + i * 68, 1100));
  g.fillStyle = "#8ff0cd";
  g.font = `600 36px ${font}`;
  g.fillText("Live broadcasts play here", 90, 650);
}

export function boardMaterial(scene: Scene, name: string, title: string, lines: string[], heading?: string): StandardMaterial {
  const t = new DynamicTexture(`${name}-board`, { width: 1280, height: 720 }, scene, true);
  drawBoard(t.getContext() as CanvasRenderingContext2D, title, lines, heading);
  t.update();
  t.anisotropicFilteringLevel = 8;
  const m = new StandardMaterial(name, scene);
  m.disableLighting = true;
  m.emissiveColor = Color3.Black(); // the picture alone
  m.emissiveTexture = t;
  return m;
}

/** The big screen in the square: on two posts over a timber plinth, facing its local +z. */
export function buildSquareScreen(scene: Scene, s: LiveScreen, venues: Pick<Pavilion, "label">[], ground: (x: number, z: number) => number, winter: boolean, heading?: string): Mesh[] {
  const [x, , z] = s.position!, c = Math.cos(s.rotationY ?? 0), n = Math.sin(s.rotationY ?? 0);
  const under = (lx: number, lz: number) => ground(x + lx * c + lz * n, z - lx * n + lz * c);
  const feet = [-3, 0, 3].map((lx) => under(lx, 0)), root = new TransformNode(s.id, scene);
  root.position.set(x, Math.max(...feet), z);
  root.rotation.y = s.rotationY ?? 0;
  const paint = (name: string, r: number, g: number, b: number) => {
    const m = new StandardMaterial(`${s.id}-${name}`, scene);
    m.diffuseColor = new Color3(r, g, b);
    m.specularColor = new Color3(0.05, 0.05, 0.05);
    return m;
  };
  const dark = paint("frame", 0.07, 0.08, 0.09), timber = paint("timber", 0.62, 0.46, 0.3);
  const out: Mesh[] = [];
  const box = (name: string, w: number, h: number, d: number, at: [number, number, number], m: StandardMaterial) => {
    const b = MeshBuilder.CreateBox(`${s.id}-${name}`, { width: w, height: h, depth: d }, scene);
    b.position.set(...at);
    b.material = m;
    b.parent = root;
    b.checkCollisions = true;
    out.push(b);
    return b;
  };
  const drop = root.position.y - Math.min(...feet) + 0.4, top = SQUARE.foot + SQUARE.h + 0.3;
  box("plinth", 9, 0.45 + drop, 1.3, [0, (0.45 - drop) / 2, 0], timber);
  for (const lx of [-3, 3]) box(`post${lx}`, 0.4, SQUARE.foot, 0.4, [lx, SQUARE.foot / 2, 0], dark);
  box("frame", SQUARE.w + 0.6, SQUARE.h + 0.6, 0.36, [0, SQUARE.foot + SQUARE.h / 2, 0], dark);
  if (winter) box("snow", SQUARE.w + 0.7, 0.12, 0.46, [0, top + 0.06, 0], paint("snow", 0.95, 0.97, 1)).checkCollisions = false;
  const face = MeshBuilder.CreatePlane(`${s.id}-screen-far`, { width: SQUARE.w, height: SQUARE.h }, scene);
  face.position.set(0, SQUARE.foot + SQUARE.h / 2, 0.19);
  face.rotation.y = Math.PI;
  face.parent = root;
  face.material = boardMaterial(scene, `${s.id}-screen`, s.label.split(" · ")[0]!, venues.map((v) => v.label), heading);
  out.push(face);
  return out;
}

interface Stage {
  info: LiveScreen;
  mesh: AbstractMesh;
  /** Width over height. */
  shape: number;
  idle: BaseTexture | null;
  video: HTMLVideoElement | null;
  live: VideoTexture | null;
  wanted: boolean;
}

export class LiveScreens {
  private readonly stages = new Map<string, Stage>();
  private opened: string | null = null;
  /** Somebody came near a screen, or left it: start or stop fetching its broadcast. */
  onWanted: (id: string, wanted: boolean) => void = () => {};

  constructor(private readonly scene: Scene, screens: LiveScreen[]) {
    for (const info of screens) {
      const mesh = scene.meshes.find((m) => (info.pavilion ? m.metadata?.pavilion === info.pavilion && /-(led|screen)-/.test(m.name) : m.name === `${info.id}-screen-far`));
      if (!mesh) continue;
      mesh.metadata = { ...(mesh.metadata ?? {}), liveScreen: info.id };
      mesh.isPickable = true;
      this.stages.set(info.id, { info, mesh, shape: info.shape ?? 16 / 9, idle: (mesh.material as StandardMaterial).emissiveTexture, video: null, live: null, wanted: false });
    }
    let t = 0;
    scene.onBeforeRenderObservable.add(() => {
      if ((t = (t + 1) % 30) === 0) this.look(); // twice a second is plenty
    });
  }

  list(): LiveScreen[] {
    return [...this.stages.values()].map((s) => s.info);
  }

  /** The one open in the panel counts as near, wherever you stand. */
  open(id: string | null) {
    this.opened = id;
    this.look();
  }

  mesh(id: string): AbstractMesh | undefined {
    return this.stages.get(id)?.mesh;
  }

  wanted(id: string): boolean {
    return this.stages.get(id)?.wanted ?? false;
  }

  /** Put a broadcast on a screen, or null to go back to its own picture. One video can be on several. */
  show(id: string, source: LiveSource | null) {
    const s = this.stages.get(id);
    if (!s) return;
    const m = s.mesh.material as StandardMaterial, before = s.video;
    m.emissiveTexture = s.idle;
    s.live?.dispose(); // also pauses the video: look() starts it again if another screen shows it
    s.live = s.video = null;
    if (before && !this.showing(before)) before.remove();
    if (!source) return;
    const video = source instanceof HTMLVideoElement ? source : document.createElement("video");
    if (source !== video) video.srcObject = source as MediaStream;
    video.muted = !video.closest("#screen"); // browsers only start silent video by themselves; tap the screen for sound
    video.playsInline = true;
    const tex = new VideoTexture(`${id}-live`, video, this.scene, false, false, Texture.BILINEAR_SAMPLINGMODE, { autoPlay: false, autoUpdateTexture: true });
    const fit = () => {
      if (!video.videoWidth) return;
      const f = cover(video.videoWidth / video.videoHeight, s.shape);
      [tex.uScale, tex.uOffset] = f.u;
      [tex.vScale, tex.vOffset] = f.v;
      // Only now is there a picture: the screen never goes black while a broadcast connects.
      if (s.live === tex) m.emissiveTexture = tex;
    };
    video.addEventListener("resize", fit);
    video.addEventListener("playing", fit);
    tex.onDisposeObservable.addOnce(() => {
      video.removeEventListener("resize", fit);
      video.removeEventListener("playing", fit);
    });
    s.video = video;
    s.live = tex;
    fit();
    this.look();
  }

  /** The broadcast on a screen, for the panel to show with sound. */
  playing(id: string): HTMLVideoElement | null {
    return this.stages.get(id)?.video ?? null;
  }

  private showing(video: HTMLVideoElement) {
    return [...this.stages.values()].some((s) => s.video === video);
  }

  private look() {
    const eye = this.scene.activeCamera?.globalPosition;
    if (!eye) return;
    const watched = new Set<HTMLVideoElement>(), all = new Set<HTMLVideoElement>();
    for (const [id, s] of this.stages) {
      const middle = s.mesh.getBoundingInfo().boundingBox.centerWorld;
      const wanted = id === this.opened || Vector3.Distance(eye, middle) < (s.info.pavilion ? SEEN.venue : SEEN.square);
      if (wanted !== s.wanted) {
        s.wanted = wanted;
        this.onWanted(id, wanted);
      }
      if (!s.video) continue;
      all.add(s.video);
      if (wanted || s.video.closest("#screen")) watched.add(s.video);
    }
    for (const v of all) {
      if (!v.closest("#screen")) v.muted = true; // sound only in the panel
      if (watched.has(v) && v.paused) void v.play().catch(() => {});
      if (!watched.has(v) && !v.paused) v.pause();
    }
  }
}
