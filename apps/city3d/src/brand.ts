/** Marks drawn in the 3D venues, after the official artwork. */
type G = CanvasRenderingContext2D;

export const HUB_BLUE = "#009ee2";
/** The logo's parts, as shares of its radius, measured on the official file. */
export const HUB_LOGO = { segments: 8, outer: 0.636, inner: 0.364, line: 0.012 } as const;

/** Hub Culture's logo: a sky-blue ring round eight pale grey segments, parted by white lines, with a white middle. */
export function hubLogo(g: G, x: number, y: number, r: number) {
  const { segments, outer, inner, line } = HUB_LOGO;
  const disc = (radius: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, r * radius, 0, Math.PI * 2);
    g.fill();
  };
  disc(1, HUB_BLUE);
  disc(outer + line / 2, "#ffffff");
  disc(outer - line / 2, "#dddddc");
  g.strokeStyle = "#ffffff";
  g.lineWidth = Math.max(1, r * line);
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * r * inner, y + Math.sin(a) * r * inner);
    g.lineTo(x + Math.cos(a) * r * outer, y + Math.sin(a) * r * outer);
    g.stroke();
  }
  disc(inner, "#ffffff");
}

/** Promenade 107 in January 2027. Set in plain type: its own logo goes here once the House supplies the file. */
export const GERMANY = { name: "House of Germany", ink: "#1c2126", paper: "#faf8f4", gold: "#d9b566" } as const;

export function houseOfGermany(g: G, w: number, h: number, tall: boolean) {
  const font = (weight: number, size: number) => `${weight} ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  const m = w * (tall ? 0.1 : 0.08);
  g.fillStyle = GERMANY.ink;
  g.fillRect(0, 0, w, h);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  const lines = tall ? ["House of", "Germany"] : [GERMANY.name];
  let size = h;
  for (const l of lines) {
    g.font = font(300, 100);
    size = Math.min(size, ((w - 2 * m) / g.measureText(l).width) * 100);
  }
  const y = h * (tall ? 0.42 : 0.56);
  g.fillStyle = GERMANY.gold;
  g.font = font(500, size * (tall ? 0.36 : 0.26));
  g.fillText("Davos 2027", m, y - size * 1.25);
  g.fillStyle = GERMANY.paper;
  g.font = font(300, size);
  lines.forEach((l, i) => g.fillText(l, m, y + i * size * 1.15));
  g.fillStyle = GERMANY.gold;
  g.font = font(400, size * (tall ? 0.36 : 0.26));
  g.fillText("Promenade 107", m, h - m);
}
