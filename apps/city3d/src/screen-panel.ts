/**
 * One way to open a screen, wherever it is. Whatever can be opened (a property's monitor, an LED wall, the
 * agent board, the conference's boards) says so with `opens`; main.ts opens it on a click or a tap, points
 * it out under the mouse, and offers a button when you stand in front of one (`nearestScreen`). All of them
 * open in the same panel.
 */
import type { AbstractMesh, UniversalCamera } from "./babylon";
import { Vector3 } from "./babylon";

export interface Opener {
  /** What it is, for the hint and the button. */
  label: string;
  open(): void;
  /** A click at this point of the world: true if the screen used it itself (a button drawn on it). */
  tap?(point: Vector3): boolean;
  /** The mouse wheel turned over it: down is 1, up is -1. */
  wheel?(by: number): void;
}

const openable = new Set<AbstractMesh>();

/** These meshes are one screen: a click on any of them opens it. */
export function opens(meshes: AbstractMesh[], opener: Opener) {
  for (const m of meshes) {
    m.metadata = { ...(m.metadata ?? {}), opens: opener };
    m.isPickable = true;
    m.enablePointerMoveEvents = true; // so the mouse over it is noticed
    openable.add(m);
  }
}

export const openerOf = (mesh: AbstractMesh | null | undefined): Opener | null => (mesh?.metadata?.opens as Opener | undefined) ?? null;

/** How well a screen fills the view: 0 if it is too far for its size, or not in front of you. */
export function inFront(eye: Vector3, ahead: Vector3, middle: Vector3, size: number, edge = 0.86): number {
  const to = middle.subtract(eye), d = to.length();
  if (d > Math.min(45, Math.max(7, size * 4))) return 0;
  const facing = d < 0.5 ? 1 : Vector3.Dot(to, ahead) / d;
  return facing > edge ? (facing * size) / Math.max(d, 1) : 0;
}

/** The screen you are standing in front of, if any. */
export function nearestScreen(camera: UniversalCamera): Opener | null {
  const eye = camera.globalPosition, ahead = camera.getForwardRay(1).direction;
  // In view, and not at its very edge: a phone held upright sees little to the sides.
  const wide = Math.atan(Math.tan(camera.fov / 2) * camera.getEngine().getAspectRatio(camera)), edge = Math.cos(Math.min(0.54, wide * 0.9));
  let best: Opener | null = null, most = 0;
  for (const m of openable) {
    if (m.isDisposed()) {
      openable.delete(m);
      continue;
    }
    if (!m.isEnabled() || !m.isVisible) continue;
    const box = m.getBoundingInfo().boundingBox, e = box.extendSizeWorld;
    const fit = inFront(eye, ahead, box.centerWorld, 2 * Math.max(e.x, e.y, e.z), edge);
    if (fit > most) (most = fit), (best = openerOf(m));
  }
  return best;
}

const $ = (id: string) => document.getElementById(id)!;
let onClose: (() => void) | null = null;

/** Open the panel. `html` must already be escaped. Returns its body, to fill or listen to. */
export function openPanel(o: { title: string; html: string; href?: string | null; closed?: () => void }): HTMLElement {
  closePanel();
  const body = $("screen-body"), link = $("screen-open");
  $("screen-title").textContent = o.title;
  body.innerHTML = o.html;
  if (o.href) link.setAttribute("href", o.href);
  else link.removeAttribute("href");
  onClose = o.closed ?? null;
  $("screen").style.display = "flex";
  $("screen-close").focus({ preventScroll: true }); // Escape and Enter close it, and screen readers land in it
  return body;
}

export const panelOpen = () => $("screen").style.display === "flex";

export function closePanel() {
  $("screen").style.display = "none";
  const body = $("screen-body");
  // Stop any radio or video first: a removed media element can keep playing.
  body.querySelectorAll("audio,video").forEach((m) => (m as HTMLMediaElement).pause());
  body.innerHTML = "";
  const done = onClose;
  onClose = null;
  done?.();
}
