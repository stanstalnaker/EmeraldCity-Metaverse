/**
 * Light snow: a box of flakes that travels with the viewer. Every flake's place is worked out on the
 * graphics card from the time and its own number, so it costs one draw call and no work per frame.
 */
import { Color3, Effect, Mesh, Ray, ShaderMaterial, Vector3, VertexData, type Camera, type Scene } from "@babylonjs/core";

const BOX = [34, 18, 34] as const;

Effect.ShadersStore.snowfallVertexShader = `
precision highp float;
attribute vec3 position; attribute vec2 uv;
uniform mat4 view; uniform mat4 projection; uniform vec3 eye; uniform float time; uniform float clear;
varying vec2 vUV; varying float vShow;
void main() {
  vec3 box = vec3(${BOX.map((v) => v.toFixed(1)).join(",")});
  float own = fract(position.x * 91.7 + position.z * 37.3);
  vec3 p = position * box;
  p.y -= time * (0.65 + own * 0.6);
  p.x += time * 0.22 + sin(time * (0.5 + own) + own * 40.0) * 0.35;
  p.z += cos(time * (0.4 + own * 0.8) + own * 70.0) * 0.35;
  vec3 at = mod(p - eye, box) - box * 0.5;
  float away = length(at);
  vShow = smoothstep(clear, clear + 1.5, away) * (1.0 - smoothstep(11.0, 17.0, length(at.xz))) * (0.6 + 0.4 * own);
  vUV = uv;
  vec4 seen = view * vec4(at + eye, 1.0);
  seen.xy += (uv - 0.5) * (0.035 + own * 0.035);
  gl_Position = projection * seen;
}`;
Effect.ShadersStore.snowfallFragmentShader = `
precision highp float;
varying vec2 vUV; varying float vShow; uniform vec3 light;
void main() {
  float a = smoothstep(0.5, 0.15, length(vUV - 0.5)) * vShow;
  if (a < 0.02) discard;
  gl_FragColor = vec4(light, a * 0.85);
}`;

export interface Snowfall {
  /** How bright the flakes are, for the hour. */
  setLight(k: number): void;
}

export function buildSnowfall(scene: Scene, camera: Camera, flakes: number): Snowfall {
  const pos = new Float32Array(flakes * 12), uv = new Float32Array(flakes * 8), idx = new Uint32Array(flakes * 6);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < flakes; i++) {
    const p = [rnd(), rnd(), rnd()];
    for (let k = 0; k < 4; k++) pos.set(p, (i * 4 + k) * 3);
    uv.set([0, 0, 1, 0, 1, 1, 0, 1], i * 8);
    idx.set([0, 1, 2, 0, 2, 3].map((v) => v + i * 4), i * 6);
  }
  const mesh = new Mesh("snowfall", scene), data = new VertexData();
  data.positions = pos;
  data.uvs = uv;
  data.indices = idx;
  data.applyToMesh(mesh);
  mesh.alwaysSelectAsActiveMesh = true;
  mesh.isPickable = false;
  const mat = new ShaderMaterial("snowfall", scene, "snowfall", { attributes: ["position", "uv"], uniforms: ["view", "projection", "eye", "time", "clear", "light"], needAlphaBlending: true });
  mat.backFaceCulling = false;
  mat.disableDepthWrite = true;
  mesh.material = mat;
  mat.setColor3("light", Color3.White());

  let time = 0, clear = 0.8, want = 0.8, next = 0;
  const looked = new Vector3(Infinity, 0, 0);
  scene.onBeforeRenderObservable.add(() => {
    const dt = Math.min(scene.getEngine().getDeltaTime() / 1000, 0.1), eye = camera.globalPosition;
    time += dt;
    // Under a roof, none fall near you; those further off are still out in the street.
    if ((next -= dt) < 0 && Vector3.DistanceSquared(looked, eye) > 0.25) {
      next = 0.4;
      looked.copyFrom(eye);
      const roof = scene.pickWithRay(new Ray(eye, Vector3.Up(), 40), (m) => m.checkCollisions && m.isEnabled(), true);
      want = roof?.hit ? 9 : 0.8;
    }
    clear += (want - clear) * Math.min(1, dt * 5);
    mat.setVector3("eye", eye);
    mat.setFloat("time", time);
    mat.setFloat("clear", clear);
  });
  return { setLight: (k) => void mat.setColor3("light", new Color3(k, k, k * 1.03)) };
}
