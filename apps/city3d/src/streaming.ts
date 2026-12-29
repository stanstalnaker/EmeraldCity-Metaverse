import { AssetContainer, LoadAssetContainerAsync, TransformNode, Vector3 as V3, type Scene, type Vector3 } from "./babylon";
import type { WorldManifest, WorldModel } from "@emerald-city/world";

export interface StreamEvents {
  onLoaded(model: WorldModel, container: AssetContainer): void;
  onUnloaded(model: WorldModel, container: AssetContainer): void;
  onProgress(loading: number, loaded: number): void;
}

/**
 * Streams a world's models by distance: loads within `radius`, unloads beyond `radius × hysteresis`
 * so memory stays bounded as you travel (the legacy client only ever loaded).
 */
export class WorldStreamer {
  private readonly loaded = new Map<string, AssetContainer>();
  private readonly loading = new Map<string, Promise<void>>();

  constructor(
    private readonly scene: Scene,
    private readonly world: WorldManifest,
    private readonly assetBase: string,
    private readonly events: StreamEvents,
    private readonly hysteresis = 1.3,
    /**
     * Which file to load: "auto" (default) takes the compressed .glb where the world marks it as
     * clearly smaller, "all" takes the .glb for every model, "off" always the legacy .babylon.
     */
    private readonly format: "auto" | "all" | "off" = "auto",
    /** Where the .glb conversions are served (VITE_MODEL_BASE, default /unity/legacy/). */
    private readonly glbBase = "/unity/legacy/",
  ) {}

  /** Models that failed: when to try again, waiting longer each time. A phone must not fetch megabytes over and over. */
  private readonly failed = new Map<string, { times: number; until: number }>();

  update(at: Vector3): void {
    const now = Date.now();
    for (const m of this.world.models) {
      const d = m.anchor ? Math.hypot(at.x - m.anchor.x, at.y - m.anchor.y, at.z - m.anchor.z) : 0;
      const want = !m.anchor || m.radius === null || d <= m.radius;
      const drop = m.anchor && m.radius !== null && d > m.radius * this.hysteresis;
      if (want && !this.loaded.has(m.id) && !this.loading.has(m.id) && now >= (this.failed.get(m.id)?.until ?? 0)) void this.load(m);
      else if (drop && this.loaded.has(m.id)) this.unload(m);
    }
    this.events.onProgress(this.loading.size, this.loaded.size);
  }

  /** Load everything near a point and wait (used for the initial spawn). */
  async preload(at: Vector3): Promise<void> {
    // Everything that would be kept here, not only what would start loading: a teleport to the edge of
    // a model's range (the Lotus, 567 m from City Hall's anchor) must still find its floor.
    const near = this.world.models.filter((m) => !m.anchor || m.radius === null || Math.hypot(at.x - m.anchor.x, at.y - m.anchor.y, at.z - m.anchor.z) <= m.radius * this.hysteresis);
    await Promise.all(near.map((m) => this.load(m)));
  }

  /** Load a model; a model already on its way resolves when it arrives. */
  private load(m: WorldModel): Promise<void> {
    if (this.loaded.has(m.id)) return Promise.resolve();
    const pending = this.loading.get(m.id) ?? this.fetch(m);
    this.loading.set(m.id, pending);
    return pending;
  }

  private async fetch(m: WorldModel): Promise<void> {
    try {
      const glb = this.format === "all" || (this.format === "auto" && !!m.glb);
      const url = glb ? `${this.glbBase}${m.file.replace(/\.babylon$/, ".glb")}` : `${this.assetBase}${m.file}`;
      const container = await LoadAssetContainerAsync(url, this.scene);
      if (m.transform) {
        // Place the whole model with one parent transform (legacy newCoords placement).
        const root = new TransformNode(`${m.id}~placement`, this.scene);
        root.position = new V3(m.transform.position.x, m.transform.position.y, m.transform.position.z);
        root.scaling = new V3(m.transform.scale, m.transform.scale, m.transform.scale);
        root.rotation.y = m.transform.rotationY;
        for (const node of container.rootNodes) node.parent = root;
        container.transformNodes.push(root);
      }
      container.addAllToScene();
      this.loaded.set(m.id, container);
      this.failed.delete(m.id);
      this.events.onLoaded(m, container);
    } catch (err) {
      console.error(`failed to load ${m.file}`, err);
      const times = (this.failed.get(m.id)?.times ?? 0) + 1;
      this.failed.set(m.id, { times, until: Date.now() + Math.min(10_000 * 3 ** (times - 1), 600_000) });
    } finally {
      this.loading.delete(m.id);
    }
  }

  private unload(m: WorldModel): void {
    const c = this.loaded.get(m.id);
    if (!c) return;
    this.loaded.delete(m.id);
    this.events.onUnloaded(m, c);
    c.removeAllFromScene();
    c.dispose();
  }
}
