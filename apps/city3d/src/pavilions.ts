/**
 * Hub Culture's pavilions (hubicon.co), each built in place from its drawings or photographs:
 * the ICON (icon-pavilion.ts), its sibling the AGENT (agent-pavilion.ts) and the Techlodge (techlodge.ts).
 */
import { DynamicTexture, Texture, TransformNode, Vector3, type Mesh, type Scene } from "@babylonjs/core";
import type { Pavilion } from "@emerald-city/world";
import { AGENT, buildAgent } from "./agent-pavilion";
import { buildIcon, ICON } from "./icon-pavilion";
import { playSlides } from "./icon-screen";
import { buildTechlodge, LODGE_LIFT } from "./techlodge";

function boards(scene: Scene, name: string, base: [number, number, number]): Texture {
  const t = new DynamicTexture(name, { width: 256, height: 64 }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  for (let i = 0; i < 8; i++) {
    const v = 0.93 + (((i * 37) % 11) / 11) * 0.12;
    g.fillStyle = `rgb(${Math.round(base[0] * v)},${Math.round(base[1] * v)},${Math.round(base[2] * v)})`;
    g.fillRect(i * 32, 0, 32, 64);
    g.fillStyle = "rgba(70,45,20,0.45)";
    g.fillRect(i * 32, 0, 2, 64);
  }
  t.update();
  t.wrapU = Texture.WRAP_ADDRESSMODE;
  t.wrapV = Texture.WRAP_ADDRESSMODE;
  return t;
}

/** A place to stand just inside the ICON's door, facing its LED wall. */
export function iconInside(scene: Scene, p: Pavilion): { position: Vector3; yaw: number } | null {
  const root = scene.getTransformNodeByName(p.id);
  if (!root || p.kind !== "icon") return null;
  root.computeWorldMatrix(true);
  const local = new Vector3(0, 0.05, 4.9);
  return { position: Vector3.TransformCoordinates(local, root.getWorldMatrix()), yaw: p.rotationY + Math.PI };
}

export function buildPavilions(scene: Scene, pavilions: Pavilion[], ground: (x: number, z: number) => number, winter = false): Mesh[] {
  const out: Mesh[] = [];
  for (const p of pavilions) {
    const root = new TransformNode(p.id, scene);
    const [x, , z] = p.position;
    // Stand on the lowest ground under the plan, so no corner floats.
    const r = Math.hypot(...p.size) / 2;
    let y = Infinity;
    for (let a = 0; a < 8; a++) y = Math.min(y, ground(x + Math.cos(a) * r * 0.8, z + Math.sin(a) * r * 0.8));
    y = Math.min(y, ground(x, z));
    if (p.kind === "icon") {
      // Its underside clears the highest ground under the plan; steel legs reach down on the low side.
      let top = -Infinity;
      for (const d of [0, 3, 6]) for (let a = 0; a < 16; a++) top = Math.max(top, ground(x + Math.cos((a * Math.PI) / 8) * d, z + Math.sin((a * Math.PI) / 8) * d));
      y = top + ICON.lift;
    }
    // The Techlodge keeps its sloping lawn: the floor is set from the ground at its south wall.
    if (p.kind === "techlodge") y = ground(x, z - p.size[1] / 2) + LODGE_LIFT;
    if (p.kind === "agent") y = ground(x, z) + AGENT.lift;
    root.position = new Vector3(x, y, z);
    root.rotation.y = p.rotationY;
    /** The ground's height at a point of the plan, from the floor. */
    const lawn = (lx: number, lz: number) => {
      const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
      return ground(x + lx * c + lz * s, z - lx * s + lz * c) - y;
    };
    const meshes = p.kind === "icon" ? buildIcon(scene, p.id, root, lawn, winter) : p.kind === "agent" ? buildAgent(scene, p.id, root, lawn, winter) : buildTechlodge(scene, p.id, root, boards(scene, "lodge-boards", [242, 208, 158]), lawn);
    for (const m of meshes) m.metadata = { ...(m.metadata ?? {}), pavilion: p.id };
    if (p.kind === "icon") playSlides(scene, meshes.find((m) => m.metadata.iconGallery)!);
    out.push(...meshes);
  }
  return out;
}
