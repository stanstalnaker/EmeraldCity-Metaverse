/**
 * Hub Culture's pavilions (hubicon.co), built in place:
 *  - the ICON: a soft-edged, pill-shaped two-storey volume clad in warm timber shingles with
 *    vertical seams, pairs of tall rounded windows, raised on slim timber stilts;
 *  - the AGENT (Davos 2027): the same family in glass, full-height glazing under a translucent
 *    upper band with intelligent LED lighting, on a mirrored plinth.
 * Proportions follow the published photographs; there are no drawings yet.
 */
import {
  Color3, DynamicTexture, Mesh, MeshBuilder, PBRMaterial, PointLight, StandardMaterial, Texture, TransformNode, Vector3, VertexData, type Scene,
} from "@babylonjs/core";
import type { Pavilion } from "@emerald-city/world";

/** Plan outline of a rounded rectangle (stadium when radius = width / 2), counter-clockwise, with outward normals. */
function outline(length: number, width: number, radius: number, segments = 14) {
  const pts: { x: number; z: number; nx: number; nz: number }[] = [];
  const hx = length / 2 - radius, hz = width / 2 - radius;
  const corners: [number, number, number][] = [[hx, hz, 0], [-hx, hz, Math.PI / 2], [-hx, -hz, Math.PI], [hx, -hz, (3 * Math.PI) / 2]];
  for (const [cx, cz, a0] of corners) {
    for (let i = 0; i <= segments; i++) {
      const a = a0 + (i / segments) * (Math.PI / 2);
      pts.push({ x: cx + Math.cos(a) * radius, z: cz + Math.sin(a) * radius, nx: Math.cos(a), nz: Math.sin(a) });
    }
  }
  return pts;
}

/**
 * A closed volume swept around the outline, with rounded top and bottom edges (radius `soft`).
 * u runs around the perimeter in metres / `uScale`, v up in metres / `vScale`.
 */
function softVolume(
  scene: Scene, name: string, length: number, width: number, height: number, soft: number, uScale: number, vScale: number,
  o: { door?: { half: number; top: number }; caps?: boolean } = {},
) {
  const ring = outline(length, width, Math.min(width / 2, length / 2) * 0.999);
  const door = o.door;
  if (door) {
    // Split the front (+z) straight side at the door's edges, so the opening can be left out.
    const i = ring.findIndex((p) => p.nz > 0.999 && p.x < 0); // first point of the (-x, +z) corner
    const z = ring[i]!.z;
    ring.splice(i, 0, { x: door.half, z, nx: 0, nz: 1 }, { x: -door.half, z, nx: 0, nz: 1 });
  }
  // Profile: (inset from the outline, height, normal-out, normal-up)
  const prof: [number, number, number, number][] = [];
  const steps = 6;
  for (let i = 0; i <= steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * (Math.PI / 2); // bottom edge
    prof.push([soft - Math.cos(a) * soft, soft + Math.sin(a) * soft, Math.cos(a), Math.sin(a)]);
  }
  if (door) prof.push([0, door.top, 1, 0]); // a row at the door head
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2); // top edge
    prof.push([soft - Math.cos(a) * soft, height - soft + Math.sin(a) * soft, Math.cos(a), Math.sin(a)]);
  }
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  let run = 0;
  const per = prof.length;
  for (let i = 0; i <= ring.length; i++) {
    const p = ring[i % ring.length]!;
    if (i > 0) {
      const q = ring[i - 1]!;
      run += Math.hypot(p.x - q.x, p.z - q.z);
    }
    for (const [inset, y, no, nu] of prof) {
      positions.push(p.x - p.nx * inset, y, p.z - p.nz * inset);
      normals.push(p.nx * no, nu, p.nz * no);
      uvs.push(run / uScale, y / vScale);
    }
  }
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const inDoor = !!door && p.nz > 0.999 && q.nz > 0.999 && Math.abs(p.x + q.x) / 2 < door.half;
    for (let k = 0; k < per - 1; k++) {
      if (inDoor && prof[k + 1]![1] <= door.top + 1e-6) continue; // the opening
      const a = i * per + k, b = a + 1, c = a + per, d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  // Caps (fans from the centre): roof and underside.
  for (const [y, ny, k] of (o.caps === false ? [] : [[height, 1, per - 1], [0, -1, 0]]) as [number, number, number][]) {
    const centre = positions.length / 3;
    positions.push(0, y, 0);
    normals.push(0, ny, 0);
    uvs.push(0, 0);
    for (let i = 0; i < ring.length; i++) {
      const a = i * per + k, b = ((i + 1) % ring.length) * per + k;
      const ax = positions[a * 3]!, az = positions[a * 3 + 2]!;
      const idx = positions.length / 3;
      positions.push(ax, y, az);
      normals.push(0, ny, 0);
      uvs.push(ax / uScale, az / uScale);
      const bx = positions[b * 3]!, bz = positions[b * 3 + 2]!;
      positions.push(bx, y, bz);
      normals.push(0, ny, 0);
      uvs.push(bx / uScale, bz / uScale);
      if (ny > 0) indices.push(centre, idx + 1, idx);
      else indices.push(centre, idx, idx + 1);
    }
  }
  const m = new Mesh(name, scene);
  const vd = new VertexData();
  vd.positions = positions;
  vd.normals = normals;
  vd.uvs = uvs;
  vd.indices = indices;
  vd.applyToMesh(m);
  return { mesh: m, ring, perimeter: run };
}

/** Timber shingles in staggered courses, with a seam line every panel (u repeats per panel). */
function shingles(scene: Scene): Texture {
  const t = new DynamicTexture("icon-shingles", { width: 256, height: 256 }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  g.fillStyle = "#c79a63";
  g.fillRect(0, 0, 256, 256);
  const rows = 16;
  for (let r = 0; r < rows; r++) {
    const y = (r * 256) / rows;
    let x = (r % 2) * -24;
    while (x < 256) {
      const w = 40 + ((r * 37 + x) % 23);
      const shade = 0.9 + (((r * 13 + x * 7) % 17) / 17) * 0.2;
      g.fillStyle = `rgb(${Math.round(199 * shade)},${Math.round(154 * shade)},${Math.round(99 * shade)})`;
      g.fillRect(x + 1, y + 1, w - 2, 256 / rows - 2);
      x += w;
    }
    g.fillStyle = "rgba(90,60,30,0.35)";
    g.fillRect(0, y, 256, 1.5);
  }
  g.fillStyle = "rgba(60,40,20,0.75)"; // the vertical seam between panels
  g.fillRect(0, 0, 3, 256);
  t.update();
  t.wrapU = Texture.WRAP_ADDRESSMODE;
  t.wrapV = Texture.WRAP_ADDRESSMODE;
  t.anisotropicFilteringLevel = 8;
  return t;
}

function pbr(scene: Scene, name: string, colour: Color3, roughness: number, metallic = 0, alpha = 1): PBRMaterial {
  const m = new PBRMaterial(name, scene);
  m.albedoColor = colour;
  m.roughness = roughness;
  m.metallic = metallic;
  m.alpha = alpha;
  if (alpha < 1) m.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND;
  return m;
}

/** Points on the outline's long straight sides (where windows go), with their outward normal. */
function facadeSpots(ring: ReturnType<typeof outline>, length: number, width: number, radius: number, count: number) {
  const straight = length - 2 * radius;
  const out: { x: number; z: number; nx: number; nz: number }[] = [];
  for (const side of [1, -1]) {
    for (let i = 0; i < count; i++) {
      const x = -straight / 2 + ((i + 0.5) / count) * straight;
      out.push({ x, z: (side * width) / 2, nx: 0, nz: side });
    }
  }
  void ring;
  return out;
}

/** The ICON's front door: an opening in the +z side (half its width, and its height above the floor). */
const ICON_DOOR = { half: 0.85, top: 2.6 };
const ICON = { lift: 0.9, H: 7.2, mezz: 3.3, mezzDepth: 1.6 };

/** Pale timber lining in narrow vertical boards (as inside the ICON). */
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

/** Coarse continents (lon, lat) for the LED wall's dotted world map. */
const CONTINENTS: [number, number][][] = [
  [[-168, 66], [-140, 70], [-95, 72], [-75, 62], [-55, 52], [-66, 44], [-81, 25], [-97, 26], [-90, 15], [-83, 9], [-78, 8], [-105, 20], [-117, 32], [-124, 40], [-125, 49], [-140, 60], [-165, 60]],
  [[-55, 60], [-45, 60], [-20, 70], [-25, 82], [-60, 82], [-72, 77]],
  [[-80, 10], [-62, 10], [-50, 0], [-35, -6], [-40, -22], [-50, -30], [-58, -38], [-65, -55], [-73, -50], [-71, -20], [-81, -5]],
  [[-10, 36], [-9, 44], [-2, 48], [-5, 58], [8, 63], [15, 70], [30, 71], [40, 65], [40, 45], [28, 41], [25, 36], [12, 38], [3, 43]],
  [[-6, 50], [2, 51], [0, 57], [-3, 59], [-6, 56]],
  [[-17, 21], [-10, 35], [10, 37], [32, 31], [43, 12], [51, 12], [40, -5], [40, -15], [33, -26], [20, -35], [12, -18], [9, 4], [-8, 5], [-17, 14]],
  [[40, 45], [40, 65], [60, 70], [80, 73], [110, 77], [140, 72], [180, 68], [170, 60], [155, 58], [142, 50], [130, 42], [122, 40], [122, 30], [108, 20], [105, 10], [100, 13], [97, 17], [92, 22], [80, 10], [73, 18], [67, 25], [57, 25], [52, 12], [43, 12], [35, 32], [28, 41]],
  [[95, 5], [120, 5], [140, -3], [140, -8], [115, -8], [105, -6]],
  [[130, 31], [141, 36], [142, 45], [138, 40], [131, 34]],
  [[114, -22], [122, -17], [131, -12], [137, -12], [142, -11], [146, -19], [153, -26], [150, -37], [140, -38], [132, -32], [115, -34]],
];

function inside(poly: [number, number][], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** The curved LED wall: a dotted world map in Hub blue, HUB CULTURE, and Zeke's circle. */
function ledWall(scene: Scene): DynamicTexture {
  const w = 2048, h = 640;
  const t = new DynamicTexture("icon-ledwall", { width: w, height: h }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#030914");
  bg.addColorStop(1, "#06142a");
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  const mapW = 1500, mapX = 40, top = 80, bottom = -58, mapH = h - 40;
  for (let py = 20; py < mapH; py += 11) {
    for (let px = mapX; px < mapX + mapW; px += 11) {
      const lon = ((px - mapX) / mapW) * 360 - 180;
      const lat = top - ((py - 20) / (mapH - 20)) * (top - bottom);
      if (!CONTINENTS.some((c) => inside(c, lon, lat))) continue;
      const k = 0.55 + (((px * 7 + py * 13) % 29) / 29) * 0.45;
      g.fillStyle = `rgba(${Math.round(70 * k)},${Math.round(150 * k)},255,${0.55 + k * 0.4})`;
      g.beginPath();
      g.arc(px, py, 3.2, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Davos, lit.
  const dx = mapX + ((9.8 + 180) / 360) * mapW, dy = 20 + ((top - 46.8) / (top - bottom)) * (mapH - 20);
  g.fillStyle = "#7fffe0";
  g.beginPath();
  g.arc(dx, dy, 8, 0, Math.PI * 2);
  g.fill();
  // Zeke's circle and the name.
  const cx = 1780, cy = 250;
  for (let r = 150; r > 40; r -= 22) {
    g.strokeStyle = `rgba(40,220,210,${0.25 + (150 - r) / 260})`;
    g.lineWidth = 6;
    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = "#e9fbff";
  g.textAlign = "center";
  g.font = "bold 58px Helvetica, Arial, sans-serif";
  g.fillText("ZEKE", cx, cy + 20);
  g.font = "bold 66px Helvetica, Arial, sans-serif";
  g.fillText("HUB CULTURE", cx, 520);
  g.font = "28px Helvetica, Arial, sans-serif";
  g.fillStyle = "rgba(200,230,255,0.75)";
  g.fillText("Tap the wall to see inside the ICON", cx, 580);
  t.update();
  return t;
}

function buildIcon(scene: Scene, p: Pavilion, root: TransformNode): Mesh[] {
  const [L, W] = p.size;
  const { lift, H } = ICON;
  const soft = 0.9, radius = W / 2;
  const meshes: Mesh[] = [];
  const add = <M extends Mesh>(m: M, mat: StandardMaterial | PBRMaterial | null, solid = false): M => {
    m.parent = root;
    if (mat) m.material = mat;
    m.checkCollisions = solid;
    meshes.push(m);
    return m;
  };
  const panel = 2.3; // seam spacing (m)
  // The shell, open at the front door. What you bump into is the invisible collider below, so the
  // rounded shingle surface never snags you.
  const body = softVolume(scene, `${p.id}-body`, L, W, H, soft, panel, panel, { door: ICON_DOOR });
  body.mesh.position.y = lift;
  const timber = pbr(scene, "icon-timber", new Color3(1, 1, 1), 0.82);
  timber.albedoTexture = shingles(scene);
  add(body.mesh, timber);
  // Walls, roof and floor to stand on, with the same door gap.
  const shell = softVolume(scene, `${p.id}-collider`, L - 0.2, W - 0.2, H, 0.01, 1, 1, { door: ICON_DOOR });
  shell.mesh.position.y = lift;
  shell.mesh.isVisible = false;
  shell.mesh.isPickable = false;
  add(shell.mesh, null, true);

  // Tall rounded windows in pairs, two storeys, on both long sides (warm-lit from inside).
  const glass = pbr(scene, "icon-glass", new Color3(0.06, 0.09, 0.11), 0.05, 0.1);
  glass.indexOfRefraction = 1.5;
  const frame = pbr(scene, "icon-frame", new Color3(0.75, 0.74, 0.7), 0.35, 0.6);
  const warm = new StandardMaterial("icon-window-in", scene);
  warm.disableLighting = true;
  warm.emissiveColor = new Color3(1, 0.86, 0.62);
  const spots = facadeSpots(body.ring, L, W, radius, 2);
  for (const s of spots) {
    for (const storey of [0, 1]) {
      for (const pair of [-0.62, 0.62]) {
        const win = MeshBuilder.CreateCapsule(`${p.id}-win`, { radius: 0.36, height: 2.4, tessellation: 16, subdivisions: 2 }, scene);
        win.scaling.z = 0.08;
        win.position.set(s.x * 1.5 + pair, lift + 1.9 + storey * 3.1, s.z * 1.002);
        add(win, glass);
        const lit = MeshBuilder.CreateCapsule(`${p.id}-win-in`, { radius: 0.34, height: 2.3, tessellation: 16, subdivisions: 2 }, scene);
        lit.scaling.z = 0.04;
        lit.position.set(s.x * 1.5 + pair, lift + 1.9 + storey * 3.1, s.z - Math.sign(s.z) * 0.17);
        add(lit, warm);
      }
    }
    // The slim metal strip between window pairs (as in the photographs).
    const strip = MeshBuilder.CreateBox(`${p.id}-strip`, { width: 0.06, height: H - 1.6, depth: 0.05 }, scene);
    strip.position.set(s.x * 1.5 + (s.x > 0 ? 1.4 : -1.4), lift + H / 2, s.z * 1.004);
    add(strip, frame);
  }

  // Slim timber stilts around the underside.
  const stiltMat = pbr(scene, "icon-stilt", new Color3(0.72, 0.55, 0.34), 0.7);
  const ring = outline(L - 1.6, W - 1.6, (W - 1.6) / 2);
  for (let i = 0; i < ring.length; i += 5) {
    const s = ring[i]!;
    const stilt = MeshBuilder.CreateCylinder(`${p.id}-stilt`, { diameter: 0.16, height: lift + 2.6, tessellation: 8 }, scene);
    stilt.position.set(s.x, (lift + 2.6) / 2 - 2.6, s.z);
    add(stilt, stiltMat);
  }
  // Three steps up to the door on the front (+z) side, each low enough to walk up.
  for (let k = 1; k <= 3; k++) {
    const h = (lift * k) / 3;
    const step = MeshBuilder.CreateBox(`${p.id}-steps`, { width: 2.4, height: h + 2.6, depth: 0.42 }, scene);
    step.position.set(0, h / 2 - 1.3, W / 2 + 0.21 + (3 - k) * 0.42);
    add(step, stiltMat, true);
  }
  // Door frame across the wall's thickness, and a glowing name over it.
  for (const side of [-1, 1]) {
    const post = MeshBuilder.CreateBox(`${p.id}-door-post`, { width: 0.12, height: ICON_DOOR.top, depth: 0.3 }, scene);
    post.position.set(side * (ICON_DOOR.half + 0.06), lift + ICON_DOOR.top / 2, W / 2 - 0.1);
    add(post, frame);
  }
  const lintel = MeshBuilder.CreateBox(`${p.id}-door-head`, { width: ICON_DOOR.half * 2 + 0.24, height: 0.12, depth: 0.3 }, scene);
  lintel.position.set(0, lift + ICON_DOOR.top + 0.06, W / 2 - 0.1);
  add(lintel, frame);

  // ---- Inside: a double-height atrium lined in pale timber, with a mezzanine ring on slim white
  // columns, blue LED rings, a timbered oculus, a curved LED wall, a stage and white lounge chairs
  // (after the photographs at hubicon.co/view).
  const interior: Mesh[] = [];
  const inner = <M extends Mesh>(m: M, mat: StandardMaterial | PBRMaterial | null, solid = false) => {
    interior.push(add(m, mat, solid));
    return m;
  };
  const Li = L - 0.3, Wi = W - 0.3, ri = Wi / 2, hx = (Li - Wi) / 2;
  const lining = softVolume(scene, `${p.id}-lining`, Li, Wi, H - 0.3, 0.25, 1.2, H, { door: ICON_DOOR, caps: false });
  lining.mesh.flipFaces(true);
  lining.mesh.position.y = lift;
  const pale = pbr(scene, "icon-lining", new Color3(1, 1, 1), 0.75);
  pale.albedoTexture = boards(scene, "icon-boards", [228, 200, 158]);
  inner(lining.mesh, pale);

  const floor = softVolume(scene, `${p.id}-floor`, L - 0.05, W - 0.05, 0.1, 0.02, 3, 3);
  floor.mesh.position.y = lift - 0.1;
  inner(floor.mesh, pbr(scene, "icon-floor", new Color3(0.07, 0.07, 0.08), 0.35, 0.1));

  const ceilY = lift + H - 0.3;
  const ceiling = softVolume(scene, `${p.id}-ceiling`, Li, Wi, 0.08, 0.02, 1.2, 1.2);
  ceiling.mesh.position.y = ceilY - 0.02;
  const ceilMat = pbr(scene, "icon-ceiling", new Color3(1, 1, 1), 0.8);
  ceilMat.albedoTexture = boards(scene, "icon-ceiling-boards", [214, 182, 136]);
  inner(ceiling.mesh, ceilMat);

  const blue = new StandardMaterial("icon-led-blue", scene);
  blue.disableLighting = true;
  blue.emissiveColor = new Color3(0.16, 0.45, 1);
  // The oculus: a skylight ringed in blue light, crossed by timber beams.
  const sky = MeshBuilder.CreateDisc(`${p.id}-oculus`, { radius: 1.5, tessellation: 48, sideOrientation: Mesh.DOUBLESIDE }, scene);
  sky.rotation.x = Math.PI / 2;
  sky.position.set(0, ceilY - 0.04, 0);
  const skyMat = new StandardMaterial("icon-oculus", scene);
  skyMat.disableLighting = true;
  skyMat.emissiveColor = new Color3(0.82, 0.9, 1);
  inner(sky, skyMat);
  const halo = MeshBuilder.CreateTorus(`${p.id}-oculus-ring`, { diameter: 3.1, thickness: 0.09, tessellation: 64 }, scene);
  halo.position.set(0, ceilY - 0.08, 0);
  inner(halo, blue);
  const beamMat = pbr(scene, "icon-beam", new Color3(0.62, 0.45, 0.26), 0.7);
  for (let i = 0; i < 4; i++) {
    const beam = MeshBuilder.CreateBox(`${p.id}-beam`, { width: 3.2, height: 0.14, depth: 0.12 }, scene);
    beam.rotation.y = (i * Math.PI) / 4;
    beam.position.set(0, ceilY - 0.12, 0);
    inner(beam, beamMat);
  }

  // The mezzanine: a U along both long sides and the +x end (the -x end stays double height for the
  // LED wall), reached by a stair from the atrium floor.
  const mz = lift + ICON.mezz;
  const d = ICON.mezzDepth;
  const outer = outline(Li, Wi, ri);
  const edge = outline(Li - 2 * d, Wi - 2 * d, ri - d);
  const n = outer.length, q = n / 4; // points per corner
  const order = [3 * q - 1, ...Array.from({ length: q }, (_, i) => 3 * q + i), ...Array.from({ length: q + 1 }, (_, i) => i)];
  const at = (pts: typeof outer, y: number) => order.map((i) => new Vector3(pts[i]!.x, y, pts[i]!.z));
  const slab = MeshBuilder.CreateRibbon(`${p.id}-mezzanine`, {
    pathArray: [at(outer, mz), at(edge, mz), at(edge, mz - 0.22), at(outer, mz - 0.22)], closeArray: true, sideOrientation: Mesh.DOUBLESIDE,
  }, scene);
  const white = pbr(scene, "icon-white", new Color3(0.93, 0.93, 0.92), 0.45);
  inner(slab, white, true);
  const edgeLed = MeshBuilder.CreateTube(`${p.id}-mezz-led`, { path: at(edge, mz - 0.24), radius: 0.035, tessellation: 6 }, scene);
  inner(edgeLed, blue);
  // Stair gap in the balustrade at the +x end.
  const gap = (i: number) => edge[i]!.x > 0 && Math.abs(edge[i]!.z) < 0.6;
  const runs: number[][] = [[]];
  for (const i of order) {
    if (gap(i)) {
      if (runs[runs.length - 1]!.length) runs.push([]);
    } else runs[runs.length - 1]!.push(i);
  }
  const glassRail = pbr(scene, "icon-balustrade", new Color3(0.8, 0.88, 0.92), 0.05, 0.1, 0.25);
  glassRail.backFaceCulling = false;
  const steel = pbr(scene, "icon-steel", new Color3(0.8, 0.8, 0.82), 0.25, 0.9);
  for (const run of runs.filter((r) => r.length > 1)) {
    const pts = (y: number) => run.map((i) => new Vector3(edge[i]!.x, y, edge[i]!.z));
    inner(MeshBuilder.CreateRibbon(`${p.id}-balustrade`, { pathArray: [pts(mz), pts(mz + 1)], sideOrientation: Mesh.DOUBLESIDE }, scene), glassRail, true);
    inner(MeshBuilder.CreateTube(`${p.id}-rail`, { path: pts(mz + 1.02), radius: 0.03, tessellation: 6 }, scene), steel);
    run.forEach((i, k) => {
      if (k % 3) return;
      const e = edge[i]!;
      const post = MeshBuilder.CreateCylinder(`${p.id}-rail-post`, { diameter: 0.04, height: 1, tessellation: 6 }, scene);
      post.position.set(e.x, mz + 0.5, e.z);
      inner(post, steel);
      if (k % 6) return;
      const col = MeshBuilder.CreateCylinder(`${p.id}-column`, { diameter: 0.18, height: ICON.mezz - 0.22, tessellation: 12 }, scene);
      col.position.set(e.x, lift + (ICON.mezz - 0.22) / 2, e.z);
      inner(col, white, true);
    });
  }
  // The stair: white treads rising toward +x onto the mezzanine's end.
  const rise = 0.3, steps = Math.round(ICON.mezz / rise), tread = 0.34;
  const stairEnd = hx + Math.sqrt((ri - d) ** 2 - 0.55 ** 2) + 0.1;
  for (let k = 1; k <= steps; k++) {
    const st = MeshBuilder.CreateBox(`${p.id}-stair`, { width: tread, height: k * rise, depth: 1.1 }, scene);
    st.position.set(stairEnd - (steps - k + 0.5) * tread, lift + (k * rise) / 2, 0);
    inner(st, white, true);
  }

  // The curved LED wall across the -x end, full height, and the stage in front of it.
  const wallR = ri - 0.3, a0 = Math.PI * 0.62, a1 = Math.PI * 1.38;
  const arc = (y: number) => Array.from({ length: 33 }, (_, i) => {
    const a = a1 - ((a1 - a0) * i) / 32; // right to left as you face it, so the picture reads correctly
    return new Vector3(-hx + Math.cos(a) * wallR, y, Math.sin(a) * wallR);
  });
  const screen = MeshBuilder.CreateRibbon(`${p.id}-ledwall`, { pathArray: [arc(lift + 4.9), arc(lift + 0.55)], sideOrientation: Mesh.DOUBLESIDE }, scene);
  const screenMat = new StandardMaterial("icon-ledwall", scene);
  screenMat.disableLighting = true;
  screenMat.emissiveTexture = ledWall(scene);
  screenMat.diffuseColor = Color3.Black();
  screen.isPickable = true;
  screen.metadata = { iconGallery: true };
  inner(screen, screenMat);
  const stage = MeshBuilder.CreateCylinder(`${p.id}-stage`, { diameter: 4.6, height: 0.3, tessellation: 40 }, scene);
  stage.position.set(-hx - 0.2, lift + 0.15, 0);
  inner(stage, pbr(scene, "icon-stage", new Color3(0.12, 0.12, 0.13), 0.5), true);
  const cushion = pbr(scene, "icon-upholstery", new Color3(0.95, 0.94, 0.92), 0.85);
  const sofa = (x: number, z: number, yaw: number, width: number) => {
    const g = new TransformNode(`${p.id}-sofa`, scene);
    g.parent = root;
    g.position.set(x, ICON.lift + 0.3, z); // on the stage
    g.rotation.y = yaw;
    const parts: [number, number, number, number, number, number][] = [
      [width, 0.42, 0.85, 0, 0.21, 0], [width, 0.45, 0.2, 0, 0.62, -0.33], [0.18, 0.6, 0.85, -width / 2, 0.3, 0], [0.18, 0.6, 0.85, width / 2, 0.3, 0],
    ];
    for (const [w, h, dd, px, py, pz] of parts) {
      const b = MeshBuilder.CreateBox(`${p.id}-sofa-part`, { width: w, height: h, depth: dd }, scene);
      b.position.set(px, py, pz);
      inner(b, cushion).parent = g;
    }
  };
  // On stage, facing the room.
  sofa(-hx - 1.2, -0.95, Math.PI / 2 + 0.35, 1.7);
  sofa(-hx - 1.2, 0.95, Math.PI / 2 - 0.35, 1.7);
  // White tub chairs in conversation groups on the atrium floor.
  const chair = (x: number, z: number, yaw: number) => {
    const seat = MeshBuilder.CreateCylinder(`${p.id}-chair`, { diameter: 0.72, height: 0.42, tessellation: 20 }, scene);
    seat.position.set(x, lift + 0.21, z);
    inner(seat, cushion);
    const back = MeshBuilder.CreateBox(`${p.id}-chair-back`, { width: 0.66, height: 0.42, depth: 0.12 }, scene);
    back.rotation.y = yaw;
    back.position.set(x - Math.sin(yaw) * 0.3, lift + 0.6, z - Math.cos(yaw) * 0.3);
    inner(back, cushion);
  };
  const table = (x: number, z: number) => {
    const top = MeshBuilder.CreateCylinder(`${p.id}-table`, { diameter: 0.6, height: 0.04, tessellation: 20 }, scene);
    top.position.set(x, lift + 0.48, z);
    inner(top, steel);
    const stem = MeshBuilder.CreateCylinder(`${p.id}-table-stem`, { diameter: 0.05, height: 0.46, tessellation: 6 }, scene);
    stem.position.set(x, lift + 0.24, z);
    inner(stem, steel);
  };
  for (const [gx, gz] of [[-0.6, 1.6], [-0.6, -1.6]] as const) {
    table(gx, gz);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + 0.4;
      chair(gx + Math.sin(a) * 0.95, gz + Math.cos(a) * 0.95, a + Math.PI);
    }
  }
  // Plants under the mezzanine.
  const pot = pbr(scene, "icon-pot", new Color3(0.15, 0.15, 0.16), 0.6);
  const leaf = pbr(scene, "icon-leaf", new Color3(0.16, 0.36, 0.14), 0.8);
  for (const [px, pz] of [[hx + 0.4, ri - 0.7], [hx + 0.4, -ri + 0.7], [-hx + 1.2, ri - 0.7], [-hx + 1.2, -ri + 0.7], [ICON_DOOR.half + 0.7, ri - 0.55], [-ICON_DOOR.half - 0.7, ri - 0.55]] as const) {
    const pt = MeshBuilder.CreateCylinder(`${p.id}-pot`, { diameterTop: 0.5, diameterBottom: 0.36, height: 0.5, tessellation: 14 }, scene);
    pt.position.set(px, lift + 0.25, pz);
    inner(pt, pot);
    const bush = MeshBuilder.CreateSphere(`${p.id}-plant`, { diameter: 0.9, segments: 8 }, scene);
    bush.scaling.y = 1.5;
    bush.position.set(px, lift + 1.15, pz);
    inner(bush, leaf);
  }
  // A warm light for the room, touching only what's inside.
  const light = new PointLight(`${p.id}-light`, new Vector3(0, lift + H - 1.4, 0), scene);
  light.parent = root;
  light.diffuse = new Color3(1, 0.85, 0.66);
  light.intensity = 18;
  light.range = 14;
  light.includedOnlyMeshes = interior;
  return meshes;
}

/** Where to stand just inside an ICON's door, facing in (world space, feet). */
export function iconInside(scene: Scene, p: Pavilion): { position: Vector3; yaw: number } | null {
  const root = scene.getTransformNodeByName(p.id);
  if (!root || p.kind !== "icon") return null;
  root.computeWorldMatrix(true);
  const local = new Vector3(0, ICON.lift + 0.05, p.size[1] / 2 - 1.4);
  return { position: Vector3.TransformCoordinates(local, root.getWorldMatrix()), yaw: p.rotationY + Math.PI };
}

function buildAgent(scene: Scene, p: Pavilion, root: TransformNode): Mesh[] {
  const [L, W] = p.size;
  const plinth = 1.0, glassH = 5.6, band = 1.5, radius = Math.min(W, L) * 0.42;
  const meshes: Mesh[] = [];

  const mirror = pbr(scene, "agent-mirror", new Color3(0.92, 0.94, 0.96), 0.08, 1);
  const base = softVolume(scene, `${p.id}-plinth`, L - 0.6, W - 0.6, plinth, 0.25, 4, 4);
  base.mesh.parent = root;
  base.mesh.material = mirror;
  base.mesh.checkCollisions = true;
  meshes.push(base.mesh);

  // Full-height glazing (translucent, so the interior and its people read from outside).
  const glazing = pbr(scene, "agent-glass", new Color3(0.82, 0.88, 0.92), 0.04, 0.2, 0.32);
  glazing.indexOfRefraction = 1.5;
  glazing.backFaceCulling = false;
  const wall = softVolume(scene, `${p.id}-glazing`, L, W, glassH, 0.01, 2.2, glassH);
  wall.mesh.position.y = plinth;
  wall.mesh.parent = root;
  wall.mesh.material = glazing;
  wall.mesh.checkCollisions = true;
  meshes.push(wall.mesh);

  // Mullions every bay.
  const mull = pbr(scene, "agent-mullion", new Color3(0.8, 0.82, 0.85), 0.3, 0.8);
  const ring = outline(L, W, radius);
  for (let i = 0; i < ring.length; i += 3) {
    const s = ring[i]!;
    const m = MeshBuilder.CreateBox(`${p.id}-mullion`, { width: 0.07, height: glassH, depth: 0.07 }, scene);
    m.position.set(s.x * 1.003, plinth + glassH / 2, s.z * 1.003);
    m.parent = root;
    m.material = mull;
    meshes.push(m);
  }

  // Translucent recycled upper band, soft-edged, with the intelligent LED line under it.
  const translucent = pbr(scene, "agent-band", new Color3(0.93, 0.94, 0.96), 0.35, 0.1, 0.92);
  const top = softVolume(scene, `${p.id}-band`, L + 0.2, W + 0.2, band, 0.6, 3, 3);
  top.mesh.position.y = plinth + glassH;
  top.mesh.parent = root;
  top.mesh.material = translucent;
  meshes.push(top.mesh);

  const led = new StandardMaterial("agent-led", scene);
  led.disableLighting = true;
  led.emissiveColor = new Color3(0.07, 0.58, 0.64); // Zeke teal at rest
  const ledLine = softVolume(scene, `${p.id}-led`, L + 0.26, W + 0.26, 0.12, 0.02, 3, 3);
  ledLine.mesh.position.y = plinth + glassH - 0.06;
  ledLine.mesh.parent = root;
  ledLine.mesh.material = led;
  meshes.push(ledLine.mesh);
  // Light as an interface: the LED band breathes slowly between Zeke teal and Hub blue.
  let t = 0;
  scene.onBeforeRenderObservable.add(() => {
    t += scene.getEngine().getDeltaTime() / 1000;
    const k = (Math.sin(t * 0.6) + 1) / 2;
    led.emissiveColor.set(0.07 * (1 - k) + 0.09 * k, 0.58 * (1 - k) + 0.41 * k, 0.64 * (1 - k) + 0.74 * k);
  });

  // Interior floor, and the Zeke Space lobe: a soft glowing disc at the centre.
  const floor = softVolume(scene, `${p.id}-floor`, L - 0.3, W - 0.3, 0.1, 0.02, 3, 3);
  floor.mesh.position.y = plinth;
  floor.mesh.parent = root;
  floor.mesh.material = pbr(scene, "agent-floor", new Color3(0.82, 0.8, 0.76), 0.6);
  meshes.push(floor.mesh);
  const lobe = MeshBuilder.CreateSphere(`${p.id}-zeke-space`, { diameter: 1.6, segments: 24 }, scene);
  lobe.position.set(0, plinth + 1.9, 0);
  lobe.parent = root;
  const lobeMat = new StandardMaterial("agent-lobe", scene);
  lobeMat.disableLighting = true;
  lobeMat.emissiveColor = new Color3(0.3, 0.85, 0.9);
  lobeMat.alpha = 0.55;
  lobe.material = lobeMat;
  meshes.push(lobe);
  // Steps on the front (+z).
  const step = MeshBuilder.CreateBox(`${p.id}-steps`, { width: 2.6, height: plinth, depth: 1.4 }, scene);
  step.position.set(0, plinth / 2 - 0.05, W / 2 + 0.5);
  step.parent = root;
  step.material = mirror;
  meshes.push(step);
  return meshes;
}

/** Placeholder until its design is in: a two-storey lodge, glazed below, dark timber above, roof terrace, lounge inside, entrance on local +x. */
function buildTechlodge(scene: Scene, p: Pavilion, root: TransformNode): Mesh[] {
  const [L, W] = p.size;
  const ground = 3.4, upper = 3.2, meshes: Mesh[] = [];
  const add = (m: Mesh, mat: PBRMaterial | StandardMaterial, solid = false) => {
    m.parent = root;
    m.material = mat;
    m.checkCollisions = solid;
    meshes.push(m);
    return m;
  };
  const glass = pbr(scene, "lodge-glass", new Color3(0.2, 0.26, 0.3), 0.05, 0.3, 0.42);
  glass.backFaceCulling = false;
  const slab = pbr(scene, "lodge-slab", new Color3(0.85, 0.84, 0.8), 0.6);
  const timber = pbr(scene, "lodge-timber", new Color3(1, 1, 1), 0.8);
  const t = new DynamicTexture("lodge-boards", { width: 128, height: 128 }, scene, true);
  const g = t.getContext() as CanvasRenderingContext2D;
  for (let i = 0; i < 8; i++) {
    const v = 52 + ((i * 29) % 13);
    g.fillStyle = `rgb(${v + 10},${v},${v - 8})`;
    g.fillRect(i * 16, 0, 15, 128);
  }
  t.update();
  t.wrapU = Texture.WRAP_ADDRESSMODE;
  timber.albedoTexture = t;
  add(MeshBuilder.CreateBox(`${p.id}-base`, { width: L, height: 0.4, depth: W }, scene), slab, true).position.y = 0.2;
  add(MeshBuilder.CreateBox(`${p.id}-glazing`, { width: L - 0.4, height: ground, depth: W - 0.4 }, scene), glass, true).position.y = 0.4 + ground / 2;
  // Posts at the corners and every bay of the glazed storey.
  for (let x = -L / 2 + 0.15; x <= L / 2; x += (L - 0.3) / 6) {
    for (const zz of [-W / 2 + 0.15, W / 2 - 0.15]) {
      add(MeshBuilder.CreateBox(`${p.id}-post`, { width: 0.22, height: ground, depth: 0.22 }, scene), slab).position.set(x, 0.4 + ground / 2, zz);
    }
  }
  const up = add(MeshBuilder.CreateBox(`${p.id}-upper`, { width: L, height: upper, depth: W }, scene), timber, true);
  up.position.y = 0.4 + ground + upper / 2;
  add(MeshBuilder.CreateBox(`${p.id}-roof`, { width: L + 1.6, height: 0.35, depth: W + 1.6 }, scene), slab).position.y = 0.4 + ground + upper + 0.17;
  // Ribbon windows in the timber storey, both long sides.
  for (const side of [1, -1]) {
    const w = add(MeshBuilder.CreateBox(`${p.id}-ribbon`, { width: L - 3, height: 1.1, depth: 0.05 }, scene), glass);
    w.position.set(0, 0.4 + ground + 1.6, (side * W) / 2 + side * 0.03);
  }
  // Entrance canopy on the +x end.
  const canopy = add(MeshBuilder.CreateBox(`${p.id}-canopy`, { width: 2.4, height: 0.2, depth: 4.5 }, scene), slab);
  canopy.position.set(L / 2 + 1.2, 0.4 + ground - 0.1, 0);
  const led = new StandardMaterial("lodge-led", scene);
  led.disableLighting = true;
  led.emissiveColor = new Color3(0.0, 0.65, 0.56); // the Emerald City stone
  const line = add(MeshBuilder.CreateBox(`${p.id}-sign`, { width: 0.06, height: 0.5, depth: 4 }, scene), led);
  line.position.set(L / 2 + 0.04, 0.4 + ground + upper - 0.6, 0);
  // Its name on both long sides and over the door.
  const plate = new DynamicTexture("lodge-name", { width: 1024, height: 128 }, scene, true), pg = plate.getContext() as CanvasRenderingContext2D;
  pg.fillStyle = "#14100d";
  pg.fillRect(0, 0, 1024, 128);
  pg.fillStyle = "#f4f1e8";
  pg.font = "600 66px Montserrat, system-ui, sans-serif";
  pg.textAlign = "center";
  pg.textBaseline = "middle";
  pg.fillText("HUB CULTURE  TECHLODGE", 512, 68);
  plate.update();
  const name = new StandardMaterial("lodge-name", scene);
  name.diffuseTexture = plate;
  name.emissiveTexture = plate;
  for (const [px, pz, turn] of [[0, W / 2 + 0.1, Math.PI], [0, -W / 2 - 0.1, 0], [L / 2 + 0.1, 0, -Math.PI / 2]] as const) {
    const s = add(MeshBuilder.CreatePlane(`${p.id}-name`, { width: px ? 5.6 : 8, height: px ? 0.7 : 1 }, scene), name);
    s.position.set(px, 0.4 + ground + (px ? 0.75 : 0.62), pz);
    s.rotation.y = turn;
  }
  // Inside: warm floor, long tables, a stage wall and rows of pendant lights.
  const oak = pbr(scene, "lodge-oak", new Color3(0.62, 0.46, 0.3), 0.6), warm = new StandardMaterial("lodge-pendant", scene);
  warm.disableLighting = true;
  warm.emissiveColor = new Color3(1, 0.82, 0.55);
  add(MeshBuilder.CreateBox(`${p.id}-floor`, { width: L - 0.6, height: 0.06, depth: W - 0.6 }, scene), oak).position.y = 0.43;
  add(MeshBuilder.CreateBox(`${p.id}-stage`, { width: 0.2, height: 2.6, depth: W - 3 }, scene), timber).position.set(-L / 2 + 0.6, 1.8, 0);
  for (const zz of [-W / 4, W / 4]) {
    add(MeshBuilder.CreateBox(`${p.id}-table`, { width: L * 0.5, height: 0.08, depth: 1.1 }, scene), oak).position.set(-1, 1.18, zz);
    for (const s of [-1, 1]) {
      add(MeshBuilder.CreateBox(`${p.id}-bench`, { width: L * 0.5, height: 0.45, depth: 0.35 }, scene), slab).position.set(-1, 0.68, zz + s * 0.95);
      add(MeshBuilder.CreateBox(`${p.id}-trestle`, { width: 0.1, height: 0.72, depth: 0.9 }, scene), timber).position.set(-1 + s * L * 0.22, 0.8, zz);
    }
    for (let k = -2; k <= 2; k++) add(MeshBuilder.CreateSphere(`${p.id}-pendant`, { diameter: 0.34, segments: 8 }, scene), warm).position.set(-1 + (k * L) / 9, 2.75, zz);
  }
  // Roof terrace: a glass rail and planters.
  const deck = 0.4 + ground + upper + 0.35;
  for (const [w, d, px, pz] of [[L, 0.05, 0, W / 2], [L, 0.05, 0, -W / 2], [0.05, W, L / 2, 0], [0.05, W, -L / 2, 0]] as const)
    add(MeshBuilder.CreateBox(`${p.id}-rail`, { width: w, height: 1, depth: d }, scene), glass).position.set(px, deck + 0.5, pz);
  for (const s of [-1, 1]) add(MeshBuilder.CreateBox(`${p.id}-planter`, { width: 1, height: 0.6, depth: 1 }, scene), timber).position.set(L / 2 + 1, 0.3, s * (W / 2 - 1.2));
  return meshes;
}

export function buildPavilions(scene: Scene, pavilions: Pavilion[], ground: (x: number, z: number) => number): Mesh[] {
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
      // You walk inside the ICON: its floor must clear the highest ground under the plan, or the
      // hillside shows through it. On a slope the stilts reach down to the ground.
      let top = -Infinity;
      const c = Math.cos(p.rotationY), s = Math.sin(p.rotationY);
      for (let i = -4; i <= 4; i++)
        for (let j = -3; j <= 3; j++) {
          const lx = (i / 4) * (p.size[0] / 2), lz = (j / 3) * (p.size[1] / 2 + 1.3); // the steps too
          top = Math.max(top, ground(x + lx * c + lz * s, z - lx * s + lz * c));
        }
      y = Math.max(y, top - ICON.lift + 0.12);
    }
    root.position = new Vector3(x, y, z);
    root.rotation.y = p.rotationY;
    const meshes = p.kind === "icon" ? buildIcon(scene, p, root) : p.kind === "agent" ? buildAgent(scene, p, root) : buildTechlodge(scene, p, root);
    for (const m of meshes) m.metadata = { ...(m.metadata ?? {}), pavilion: p.id };
    out.push(...meshes);
  }
  return out;
}
