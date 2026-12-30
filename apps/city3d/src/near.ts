import { Ray, Vector3, type AbstractMesh, type Camera, type Scene } from "./babylon";

/**
 * How close to the eye drawing starts. Small, so a wall you stand against isn't cut open. But the smaller it
 * is, the coarser the depth sorting far away: at 800 m the Nightclub's wall came out in front of the
 * hexagons that hang a metre outside it. So it is small only while something is within reach.
 */
export const CLOSE = 0.2;
export const OPEN = 0.8;

/** Nearest solid thing among these distances → where drawing starts. */
export const nearFor = (nearest: number) => (nearest < OPEN * 2.2 ? CLOSE : OPEN);

/** Where to look: the view's middle, sides and corners. */
const LOOKS = [[0, 0], [-1, 0], [1, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** Watch for things close by, one look a frame: anything near counts at once, "all clear" takes a full round. */
export function setupNear(scene: Scene, camera: Camera) {
  const reach = OPEN * 2.2, ray = new Ray(Vector3.Zero(), Vector3.Forward(), reach), way = new Vector3();
  let clear = 0, turn = 0;
  // Only what comes within reach of the eye is worth testing triangle by triangle.
  const within = (m: AbstractMesh) => {
    if (!m.checkCollisions || !m.isVisible || !m.isEnabled()) return false;
    const { minimumWorld: a, maximumWorld: b } = m.getBoundingInfo().boundingBox, p = ray.origin;
    return p.x > a.x - reach && p.x < b.x + reach && p.y > a.y - reach && p.y < b.y + reach && p.z > a.z - reach && p.z < b.z + reach;
  };
  scene.onBeforeRenderObservable.add(() => {
    const [x, y] = LOOKS[turn++ % LOOKS.length]!, up = Math.tan(camera.fov / 2);
    ray.origin.copyFrom(camera.globalPosition);
    way.set(x * up * scene.getEngine().getAspectRatio(camera), y * up, 1);
    Vector3.TransformNormalToRef(way, camera.getWorldMatrix(), ray.direction);
    ray.direction.normalize();
    const hit = scene.pickWithRay(ray, within, true);
    if (hit?.hit && nearFor(hit.distance) === CLOSE) {
      clear = 0;
      camera.minZ = CLOSE;
    } else if (++clear >= LOOKS.length) camera.minZ = OPEN;
  });
}
