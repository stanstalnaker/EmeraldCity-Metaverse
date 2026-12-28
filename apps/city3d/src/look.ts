import type { UniversalCamera } from "@babylonjs/core";

/** Radians turned per CSS pixel dragged: a thumb's swipe across a phone turns about half round. */
const TURN = 0.0062;
const MAX_PITCH = 1.45;

/** Where a drag of (dx, dy) pixels leaves you looking. */
export function lookBy(rot: { x: number; y: number }, dx: number, dy: number): { x: number; y: number } {
  return { x: Math.max(-MAX_PITCH, Math.min(MAX_PITCH, rot.x + dy * TURN * 0.8)), y: rot.y + dx * TURN };
}

/**
 * Looking around by touch: drag one finger anywhere on the world, also while the other thumb is on the
 * stick. Babylon's own touch input walks the camera on a one-finger drag (through walls, as it goes
 * round the player body), so it is taken out.
 */
export function setupTouchLook(camera: UniversalCamera, canvas: HTMLCanvasElement) {
  camera.inputs.removeByType("FreeCameraTouchInput");
  const mouse = camera.inputs.attached.mouse as { touchEnabled?: boolean } | undefined;
  if (mouse) mouse.touchEnabled = false;
  let finger: { id: number; x: number; y: number } | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && !finger) finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  window.addEventListener("pointermove", (e) => {
    if (!finger || e.pointerId !== finger.id) return;
    const to = lookBy(camera.rotation, e.clientX - finger.x, e.clientY - finger.y);
    camera.rotation.x = to.x;
    camera.rotation.y = to.y;
    finger.x = e.clientX;
    finger.y = e.clientY;
  });
  for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, (e) => {
    if ((e as PointerEvent).pointerId === finger?.id) finger = null;
  });
}
