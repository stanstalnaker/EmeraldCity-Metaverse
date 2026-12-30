import { Engine, type AbstractEngine } from "./babylon";

const isPhone = () => matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;

/**
 * WebGL2 on phones (lighter: no second engine to download), WebGPU on computers that have it.
 * `?renderer=webgl` or `?renderer=webgpu` chooses. A browser that loses its WebGPU device starts over on WebGL.
 */
export async function createEngine(canvas: HTMLCanvasElement): Promise<{ engine: AbstractEngine; kind: "webgpu" | "webgl" }> {
  const asked = new URLSearchParams(location.search).get("renderer");
  const forceWebGL = asked === "webgl" || (asked !== "webgpu" && isPhone());
  if (!forceWebGL && "gpu" in navigator && (await (navigator.gpu as { requestAdapter(): Promise<unknown> }).requestAdapter().catch(() => null))) {
    try {
      const { WebGPUEngine } = await import("./webgpu");
      const engine = new WebGPUEngine(canvas, { antialias: true, adaptToDeviceRatio: true });
      await engine.initAsync();
      engine.onContextLostObservable.addOnce(() => {
        const url = new URL(location.href);
        url.searchParams.set("renderer", "webgl");
        location.replace(url);
      });
      return { engine, kind: "webgpu" };
    } catch (err) {
      console.warn("WebGPU init failed, falling back to WebGL2", err);
    }
  }
  return { engine: new Engine(canvas, true, { stencil: true }, true), kind: "webgl" };
}
