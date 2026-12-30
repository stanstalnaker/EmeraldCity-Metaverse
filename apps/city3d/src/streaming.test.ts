import { beforeEach, expect, it, vi } from "vitest";

const load = vi.hoisted(() => vi.fn());
vi.mock("./babylon", async (real) => ({ ...(await real<object>()), LoadAssetContainerAsync: load }));
const { Vector3 } = await import("./babylon");
const { WorldStreamer } = await import("./streaming");

beforeEach(() => void vi.useFakeTimers());

it("waits longer and longer before fetching a broken model again", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  load.mockRejectedValue(new Error("no graphics device"));
  const world = { models: [{ id: "hall", file: "hall.babylon", anchor: null, radius: null }] };
  const s = new WorldStreamer({} as never, world as never, "/", { onLoaded() {}, onUnloaded() {}, onProgress() {} } as never);
  for (let sec = 0; sec < 60; sec++) {
    s.update(Vector3.Zero());
    await vi.advanceTimersByTimeAsync(1000);
  }
  expect(load.mock.calls.length).toBe(3); // at 0, 10 and 40 seconds
});
