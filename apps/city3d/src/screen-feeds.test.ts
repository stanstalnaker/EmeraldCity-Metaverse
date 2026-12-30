import { beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenFeeds, type Watching } from "./screen-feeds";

beforeEach(() => void vi.useFakeTimers());

function setup(live: boolean) {
  const screens = { show: vi.fn(), onWanted: (_: string, __: boolean) => {} };
  const state = { live }, leave = vi.fn();
  let w!: Watching;
  const watch = vi.fn((_: string, on: Watching) => ((w = on), { leave }));
  const get = vi.fn(async () => new Response(JSON.stringify(state.live ? { live: true, pass: "p" } : { live: false })));
  const kit = vi.fn(async () => watch);
  new ScreenFeeds(screens, "https://x/city/api", kit, get as never);
  return { screens, state, leave, watch, get, kit, on: () => w };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("what's on the live screens", () => {
  it("asks only while somebody is near, and downloads the video kit only when something is on", async () => {
    const t = setup(false);
    await pass(60_000);
    expect(t.get).not.toHaveBeenCalled();
    t.screens.onWanted("davos-square", true);
    await pass(41_000);
    expect(t.get).toHaveBeenCalledTimes(3);
    expect(t.kit).not.toHaveBeenCalled();
    t.state.live = true;
    await pass(20_000);
    expect(t.watch).toHaveBeenCalledWith("p", expect.anything());
    const video = {} as HTMLVideoElement;
    t.on().onVideo(video);
    expect(t.screens.show).toHaveBeenLastCalledWith("davos-square", video);
  });

  it("stops when they walk away, but not for a step over the edge", async () => {
    const t = setup(true);
    t.screens.onWanted("a", true);
    await pass(10);
    t.on().onVideo({} as HTMLVideoElement);
    t.screens.onWanted("a", false);
    await pass(5_000);
    t.screens.onWanted("a", true);
    await pass(20_000);
    expect(t.leave).not.toHaveBeenCalled();
    t.screens.onWanted("a", false);
    await pass(11_000);
    expect(t.leave).toHaveBeenCalledTimes(1);
    expect(t.screens.show).toHaveBeenLastCalledWith("a", null);
    const asked = t.get.mock.calls.length;
    await pass(120_000);
    expect(t.get).toHaveBeenCalledTimes(asked);
  });

  it("leaves a room with no presenter, so watchers don't keep it open, and looks again later", async () => {
    const t = setup(true);
    t.screens.onWanted("a", true);
    await pass(10);
    t.on().onVideo({} as HTMLVideoElement);
    t.on().onVideo(null);
    t.state.live = false;
    await pass(31_000);
    expect(t.leave).toHaveBeenCalledTimes(1);
    await pass(21_000);
    expect(t.get).toHaveBeenCalledTimes(2);
  });
});
