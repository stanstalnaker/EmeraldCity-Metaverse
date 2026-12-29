/**
 * What plays on the ICON's LED wall: slides drawn in code from hubicon.co (its site can't be embedded, and
 * its pictures can't be used in 3D from another site). Tapping the wall opens the photographs and the site.
 */
import { Color3, StandardMaterial, type DynamicTexture, type Mesh, type Scene } from "@babylonjs/core";

/** The real wall is 16:9. */
export const LED_SIZE: [number, number] = [2048, 1152];
const [W, H] = LED_SIZE, FONT = "Montserrat, Helvetica, Arial, sans-serif";
type G = CanvasRenderingContext2D;

/** Coarse continents (lon, lat) for the dotted world map. */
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

function text(g: G, s: string, x: number, y: number, size: number, o: { weight?: number; colour?: string; align?: CanvasTextAlign } = {}) {
  g.font = `${o.weight ?? 600} ${size}px ${FONT}`;
  g.fillStyle = o.colour ?? "#ffffff";
  g.textAlign = o.align ?? "left";
  g.fillText(s, x, y);
}

function disc(g: G, x: number, y: number, r: number, fill: string) {
  g.fillStyle = fill;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function backdrop(g: G, from: string, to: string) {
  const s = g.createLinearGradient(0, 0, W, H);
  s.addColorStop(0, from);
  s.addColorStop(1, to);
  g.fillStyle = s;
  g.fillRect(0, 0, W, H);
}

/** The ICON's plan as its mark: a ring of 16 rooms round the Rotunda. */
function mark(g: G, x: number, y: number, r: number) {
  disc(g, x, y, r, "#0a5fd6");
  disc(g, x, y, r * 0.86, "#1fa2f2");
  disc(g, x, y, r * 0.68, "#eef4fb");
  g.strokeStyle = "#0a3a86";
  g.lineWidth = Math.max(1, r * 0.018);
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * Math.PI * 2;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r * 0.36, y + Math.sin(a) * r * 0.36);
    g.lineTo(x + Math.cos(a) * r * 0.68, y + Math.sin(a) * r * 0.68);
    g.stroke();
  }
  disc(g, x, y, r * 0.36, "#ffffff");
  g.beginPath();
  g.arc(x, y, r * 0.36, 0, Math.PI * 2);
  g.stroke();
}

export function medallion(g: G) {
  g.fillStyle = "#0a5fd6";
  g.fillRect(0, 0, 256, 256);
  mark(g, 128, 128, 128);
}

function map(g: G) {
  backdrop(g, "#020a1c", "#062a5c");
  const w = 1960, x0 = 44, top = 80, bottom = -58, h = 760, y0 = 40;
  for (let y = 0; y < h; y += 13) for (let x = 0; x < w; x += 13) {
    if (!CONTINENTS.some((c) => inside(c, (x / w) * 360 - 180, top - (y / h) * (top - bottom)))) continue;
    const k = 0.5 + (((x * 7 + y * 13) % 29) / 29) * 0.5;
    disc(g, x0 + x, y0 + y, 4.4, `rgba(${(60 * k) | 0},${(180 * k) | 0},255,${0.5 + k * 0.5})`);
  }
  const x = x0 + ((9.8 + 180) / 360) * w, y = y0 + ((top - 46.8) / (top - bottom)) * h;
  for (const [r, a] of [[44, 0.18], [28, 0.35]] as const) disc(g, x, y, r, `rgba(127,255,224,${a})`);
  disc(g, x, y, 12, "#ffffff");
  text(g, "Davos", x + 54, y + 14, 46);
  mark(g, 150, 690, 84);
  text(g, "HUB CULTURE", 262, 688, 72, { weight: 800 });
  text(g, "Welcome to the ICON", 264, 744, 42, { weight: 500, colour: "#bfe3ff" });
}

function award(g: G) {
  backdrop(g, "#0b3fc4", "#25b4e6");
  mark(g, 1560, 420, 330);
  text(g, "THE ICON", 130, 320, 170, { weight: 800 });
  text(g, "Winner, Architizer A+ Awards 2026", 138, 440, 62);
  text(g, "People’s Choice", 138, 520, 62);
  text(g, "Sixteen sides of timber and light", 138, 660, 46, { weight: 500, colour: "#d9f1ff" });
}

/** White lines on black, after the architects' drawings shown on the wall itself. */
function drawings(g: G) {
  g.fillStyle = "#05070c";
  g.fillRect(0, 0, W, H);
  mark(g, 1024, 420, 320);
  g.strokeStyle = "#e8eef6";
  g.lineWidth = 4;
  const line = (...p: number[]) => {
    g.beginPath();
    g.moveTo(p[0]!, p[1]!);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i]!, p[i + 1]!);
    g.stroke();
  };
  const oval = (x: number, y: number, rx: number, ry: number) => {
    g.beginPath();
    g.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    g.stroke();
  };
  // The drum, in its courses of shingles.
  for (let i = 0; i <= 9; i++) oval(330, 290 + i * 34, 190, 48);
  line(140, 290, 140, 596);
  line(520, 290, 520, 596);
  oval(330, 290, 80, 20);
  // A section: two floors of rooms round the Rotunda, under the skylight.
  line(1480, 700, 1480, 330, 1560, 300, 1650, 300, 1650, 270, 1810, 270, 1810, 300, 1900, 300, 1980, 330, 1980, 700, 1480, 700);
  line(1480, 510, 1610, 510, 1610, 455);
  line(1980, 510, 1850, 510, 1850, 455);
  for (const x of [1610, 1850]) line(x, 510, x, 700);
  for (const x of [1530, 1700, 1760, 1930]) {
    const y = x === 1530 || x === 1930 ? 510 : 700;
    line(x, y - 14, x, y - 70);
    g.beginPath();
    g.arc(x, y - 86, 14, 0, Math.PI * 2);
    g.stroke();
  }
  text(g, "THE ICON", 140, 730, 66, { weight: 800 });
  text(g, "Drum: 13 m across, 16 sides", 140, 796, 42, { weight: 500, colour: "#9fc9ff" });
  text(g, "Rotunda and rooms on two floors", 1980, 730, 42, { weight: 500, colour: "#9fc9ff", align: "right" });
  text(g, "hubicon.co", 1980, 796, 42, { align: "right" });
}

function davos(g: G) {
  backdrop(g, "#020715", "#0b3150");
  // Mountains under a green night sky.
  for (const [base, high, colour, seed] of [[640, 300, "#0d3b52", 1], [800, 260, "#0a2a3e", 5], [940, 200, "#06182a", 9]] as const) {
    g.fillStyle = colour;
    g.beginPath();
    g.moveTo(0, H);
    for (let i = 0; i <= 16; i++) g.lineTo((i / 16) * W, base - ((i * 7 + seed * 3) % 5) * (high / 5) - (i % 2) * 50);
    g.lineTo(W, H);
    g.fill();
  }
  text(g, "DAVOS 2027", W / 2, 290, 190, { weight: 800, align: "center" });
  text(g, "The ICON returns for its third edition,", W / 2, 420, 58, { weight: 500, align: "center", colour: "#d6efff" });
  text(g, "with its new sibling, the AGENT", W / 2, 495, 58, { weight: 500, align: "center", colour: "#d6efff" });
  text(g, "Tap the wall to see inside, or visit hubicon.co", W / 2, 690, 50, { align: "center" });
}

const SLIDES = [map, award, drawings, davos];

export function drawSlide(g: G, i: number) {
  g.save();
  g.textBaseline = "alphabetic";
  SLIDES[i % SLIDES.length]!(g);
  g.restore();
}

/** Change the slide every ten seconds, with a short fade, while somebody is near enough to see it. */
export function playSlides(scene: Scene, wall: Mesh) {
  const material = wall.material as StandardMaterial, t = material.emissiveTexture as DynamicTexture;
  material.emissiveColor = Color3.Black();
  let slide = 0, since = 0, fading = false;
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera || camera.globalPosition.subtract(wall.getAbsolutePosition()).length() > 30) return;
    since += Math.min(scene.getEngine().getDeltaTime(), 100) / 1000;
    if (since > 10 && !fading) fading = true;
    if (!fading) return;
    if (since > 10.4 && t.level > 0) {
      drawSlide(t.getContext() as G, (slide = (slide + 1) % SLIDES.length));
      t.update();
      t.level = 0;
      since = 0;
      return;
    }
    if (since > 10) t.level = Math.max(0.01, 1 - (since - 10) / 0.4);
    else if ((t.level = Math.min(1, since / 0.4)) === 1) fading = false;
  });
}
