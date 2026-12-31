import type { LiveScreens } from "./live-screens";

/**
 * What's on the live screens, from 100ms (docs/SCREENS.md). While somebody stands near a screen, this asks
 * hubculture.city whether something is on there; if so it gets a watch-only pass and brings the presenter's
 * picture. The 100ms kit is downloaded only then, and nobody away from a screen receives any video.
 */
export interface Watching {
  /** The picture to show now, or null while no presenter sends one. */
  onVideo: (video: HTMLVideoElement | null) => void;
  /** Disconnected: by us, by the other side or by the network. */
  onEnd: () => void;
}
export type Watch = (pass: string, w: Watching) => { leave(): void };

/** What it knows about a screen: nothing on, a broadcast on its way, or no answer from the site. */
export type FeedState = "asking" | "off" | "joining" | "unreachable";

const ASK_MS = 20_000, LINGER_MS = 10_000, EMPTY_MS = 30_000;

interface Feed {
  near: boolean;
  asking: boolean;
  state: FeedState;
  next?: ReturnType<typeof setTimeout>;
  away?: ReturnType<typeof setTimeout>;
  empty?: ReturnType<typeof setTimeout>;
  leave?: () => void;
}

export class ScreenFeeds {
  private readonly feeds = new Map<string, Feed>();

  constructor(
    private readonly screens: Pick<LiveScreens, "show" | "onWanted">,
    private readonly api: string,
    private readonly kit: () => Promise<Watch> = () => import("./hms").then((m) => m.watch),
    private readonly get: typeof fetch = (...a) => fetch(...a),
  ) {
    screens.onWanted = (id, near) => this.wanted(id, near);
  }

  state(id: string): FeedState {
    return this.feeds.get(id)?.state ?? "asking";
  }

  private wanted(id: string, near: boolean) {
    let f = this.feeds.get(id);
    if (!f) this.feeds.set(id, (f = { near, asking: false, state: "asking" }));
    f.near = near;
    clearTimeout(f.away);
    // Walking past the edge and back shouldn't drop the broadcast.
    if (!near) f.away = setTimeout(() => this.stop(id, f), LINGER_MS);
    else if (!f.leave) void this.ask(id, f);
  }

  private async ask(id: string, f: Feed) {
    clearTimeout(f.next);
    if (f.asking || f.leave || !f.near) return;
    f.asking = true;
    try {
      const r = await this.get(`${this.api}/screens/${id}`, { signal: AbortSignal.timeout(8000) });
      const on = r.ok ? ((await r.json()) as { live: boolean; pass?: string }) : { live: false };
      if (on.live && on.pass) {
        const watch = await this.kit();
        if (f.near) this.start(id, f, watch, on.pass);
      }
      if (!f.leave) f.state = r.ok ? "off" : "unreachable";
    } catch {
      f.state = "unreachable"; // ask again later
    }
    f.asking = false;
    if (f.near && !f.leave) f.next = setTimeout(() => void this.ask(id, f), ASK_MS);
  }

  private start(id: string, f: Feed, watch: Watch, pass: string) {
    let over = false;
    f.state = "joining";
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(f.empty);
      f.leave = undefined;
      f.state = "off";
      this.screens.show(id, null);
      if (f.near) f.next = setTimeout(() => void this.ask(id, f), ASK_MS);
    };
    // Nobody presenting for a while: leave, so an empty room doesn't stay open because people watch it.
    const wait = () => (f.empty = setTimeout(() => this.stop(id, f), EMPTY_MS));
    wait();
    const session = watch(pass, {
      onVideo: (video) => {
        if (over) return;
        clearTimeout(f.empty);
        this.screens.show(id, video);
        if (!video) wait();
      },
      onEnd: end,
    });
    f.leave = () => {
      end();
      session.leave();
    };
  }

  private stop(id: string, f: Feed) {
    clearTimeout(f.next);
    f.leave?.();
    if (!f.near) this.feeds.delete(id);
  }
}
