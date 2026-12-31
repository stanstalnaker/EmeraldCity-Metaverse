/**
 * An agent's figure: a slim, tapered capsule that floats just above the ground, wearing its Mandala as a
 * curved face. Made for crowds: every agent is an instance of one shape and one material, so all their
 * bodies are a single draw however many there are, and nothing about them runs per frame. The face is the
 * only part of an agent's own, and it is made and drawn only from nearby (people.ts).
 */
import { Color3, Color4, DynamicTexture, FresnelParameters, Mesh, StandardMaterial, VertexData, type BaseTexture, type InstancedMesh, type Scene, type TransformNode } from "./babylon";

/** Its lowest point above the ground (m): about three inches. */
export const HOVER = 0.08;
/** From how near its face and its name badge are drawn (m). */
export const FACE_SEEN = 30;
const HEAD = { y: 1.6, r: 0.2, tall: 1.16 }, COLS = 20, TAU = Math.PI * 2;

/** The silhouette from foot to crown, as [height, radius]: a rounded foot, slim hips and waist, broad shoulders. */
const LINE: [number, number][] = [
  [0, 0], [0.007, 0.041], [0.03, 0.079], [0.066, 0.105], [0.115, 0.118], [0.3, 0.13], [0.48, 0.146], [0.64, 0.157], [0.76, 0.16], [0.88, 0.152], [0.97, 0.16],
  [1.07, 0.192], [1.16, 0.232], [1.225, 0.25], [1.275, 0.238], [1.315, 0.185], [1.345, 0.115], [1.385, 0.08],
];

export function silhouette(): [number, number][] {
  const head = Array.from({ length: 9 }, (_, i): [number, number] => {
    const t = 0.42 + (i / 8) * (Math.PI - 0.42);
    return [HEAD.y - Math.cos(t) * HEAD.r * HEAD.tall, Math.sin(t) * HEAD.r];
  });
  return [...LINE, ...head];
}

function build(scene: Scene, name: string, positions: number[], rows: number, cols: number, uvs: number[], round = true): Mesh {
  const indices: number[] = [], normals: number[] = [];
  for (let r = 0; r < rows - 1; r++) for (let c = 0; c < (round ? cols : cols - 1); c++) {
    const a = r * cols + c, b = r * cols + ((c + 1) % cols);
    indices.push(a, b, a + cols, b, b + cols, a + cols);
  }
  VertexData.ComputeNormals(positions, indices, normals);
  const m = new Mesh(name, scene);
  Object.assign(new VertexData(), { positions, indices, normals, uvs }).applyToMesh(m);
  return m;
}

interface Shared { body: Mesh; face: Mesh; badge: Mesh }
const shared = new WeakMap<Scene, Shared>();

function shapes(scene: Scene): Shared {
  const had = shared.get(scene);
  if (had) return had;
  const line = silhouette(), top = line[line.length - 1]![0], at: number[] = [], uvs: number[] = [];
  for (const [y, r] of line) for (let c = 0; c < COLS; c++) {
    const a = (c / COLS) * TAU;
    at.push(Math.cos(a) * r, y, Math.sin(a) * r);
    uvs.push(0.5, y / top);
  }
  const body = build(scene, "agent-body", at, line.length, COLS, uvs);
  // Satin: deep at the foot, light at the crown, and a glow along the edges.
  const shade = new DynamicTexture("agent-shade", { width: 4, height: 128 }, scene, false), g = shade.getContext();
  const sweep = g.createLinearGradient(0, 128, 0, 0);
  for (const [k, v] of [[0, 150], [0.45, 200], [0.72, 235], [1, 255]] as const) sweep.addColorStop(k, `rgb(${v},${v},${v})`);
  g.fillStyle = sweep as never;
  g.fillRect(0, 0, 4, 128);
  shade.update();
  const satin = new StandardMaterial("agent-satin", scene), edge = new FresnelParameters();
  satin.diffuseTexture = shade;
  satin.specularColor = new Color3(0.55, 0.55, 0.55);
  satin.specularPower = 60;
  edge.power = 2.4;
  edge.bias = 0.05;
  edge.leftColor = new Color3(0.42, 0.5, 0.52);
  edge.rightColor = Color3.Black();
  satin.emissiveColor = Color3.White();
  satin.emissiveFresnelParameters = edge;
  body.material = satin;
  body.registerInstancedBuffer("color", 4);
  body.instancedBuffers.color = new Color4(1, 1, 1, 1);
  body.isVisible = false; // only its instances are seen

  const front: number[] = [], pic: number[] = [], wide = 1.02, rim = Math.sin(wide);
  for (let r = 0; r < 6; r++) for (let c = 0; c < 24; c++) {
    const t = (r / 5) * wide, a = (c / 24) * TAU, x = Math.sin(t) * Math.cos(a), y = Math.sin(t) * Math.sin(a), R = HEAD.r * 1.03;
    front.push(x * R, y * R * HEAD.tall, Math.cos(t) * R);
    pic.push(0.5 - (x / rim) * 0.48, 0.5 + (y / rim) * 0.48); // seen from the front, its right is -x
  }
  const face = build(scene, "agent-face", front, 6, 24, pic);
  face.setEnabled(false); // agents wear clones of it, which share its shape
  // The badge lies on the chest, following its curve.
  const chest: number[] = [], text: number[] = [], [low, high] = [[1.085, 0.203], [1.175, 0.243]] as const;
  for (const [i, [y, r]] of [low, high].entries()) for (let c = 0; c < 9; c++) {
    const k = c / 8, a = (k - 0.5) * 1.5;
    chest.push(Math.sin(a) * r, y, Math.cos(a) * r);
    text.push(1 - k, i);
  }
  const badge = build(scene, "agent-badge", chest, 2, 9, text, false);
  badge.setEnabled(false);
  const made = { body, face, badge };
  shared.set(scene, made);
  return made;
}

/** One more agent. Costs no draw of its own. */
export function agentBody(scene: Scene, name: string, parent: TransformNode, colour: Color3): InstancedMesh {
  const b = shapes(scene).body.createInstance(name);
  b.parent = parent;
  b.position.y = HOVER;
  paint(b, colour);
  return b;
}

export function paint(body: InstancedMesh, c: Color3) {
  body.instancedBuffers.color = new Color4(c.r, c.g, c.b, 1);
}

const worn = (scene: Scene, shape: Mesh, name: string, parent: TransformNode, picture: BaseTexture) => {
  const f = shape.clone(name, parent), m = new StandardMaterial(`${name}-picture`, scene);
  m.diffuseTexture = picture;
  m.emissiveColor = Color3.White(); // its own light, by day and night
  m.disableLighting = true;
  m.backFaceCulling = false;
  f.material = m;
  f.position.y = HOVER;
  f.setEnabled(true);
  return f;
};

export function agentFace(scene: Scene, name: string, parent: TransformNode, picture: BaseTexture): Mesh {
  const f = worn(scene, shapes(scene).face, name, parent, picture);
  f.position.y += HEAD.y;
  return f;
}

/** Its name, on its chest. */
export function agentBadge(scene: Scene, name: string, parent: TransformNode, text: string): Mesh {
  const [w, h] = [384, 128], t = new DynamicTexture(`${name}-text`, { width: w, height: h }, scene, true), g = t.getContext() as unknown as CanvasRenderingContext2D;
  g.fillStyle = "#06262e";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#7ff0ea"; // agents' names are this colour everywhere (index.html .agent-name)
  g.textAlign = "center";
  g.textBaseline = "middle";
  let size = 72;
  do g.font = `700 ${size}px Inter, system-ui, sans-serif`;
  while (g.measureText(text).width > w - 36 && (size -= 4) > 28);
  g.fillText(text, w / 2, h / 2 + 4, w - 36);
  t.update();
  t.anisotropicFilteringLevel = 8;
  return worn(scene, shapes(scene).badge, name, parent, t);
}
