/**
 * A live screen (100ms), opened large and with sound. Opening it counts as standing near it, so it works
 * from across the square; if nothing is on, it says so and shows the broadcast as soon as one starts.
 */
import type { LiveScreen } from "@emerald-city/world";
import { escapeHtml as esc } from "./html";
import type { LiveScreens } from "./live-screens";
import { openPanel } from "./screen-panel";
import type { FeedState } from "./screen-feeds";

export function openLive(stages: LiveScreens, info: LiveScreen, site: string, about = "", state: (id: string) => FeedState = () => "off") {
  const body = openPanel({ title: info.label, html: "", closed: () => (stages.open(null), clearInterval(timer)) });
  let shown: string | HTMLVideoElement = "";
  const draw = () => {
    const video = stages.playing(info.id), now = state(info.id);
    const next = video ?? now;
    if (next === shown) return;
    shown = next;
    if (!video) {
      const line = { asking: "Looking for a broadcast…", joining: "Connecting to the broadcast…", off: "Nothing is live on this screen just now. It starts here by itself when somebody goes live.", unreachable: "Live screens can't be reached just now. Trying again." }[now];
      body.innerHTML = `<div class="offair"><div class="empty"><p><b>${esc(info.label)}</b></p><p role="status">${line}</p><p><a href="${esc(`${site}/screens/${info.id}`)}" target="_blank" rel="noopener">Broadcast on this screen ↗</a> <small class="muted">for its presenters</small></p></div>${about}</div>`;
      return;
    }
    video.controls = true;
    body.replaceChildren(video);
    video.muted = false;
    // Without a recent tap a browser may only start it silent: then ask for one.
    void video.play().catch(() => {
      if (!video.isConnected) return;
      video.muted = true;
      void video.play().catch(() => {});
      const b = document.createElement("button");
      b.className = "btn primary sound";
      b.textContent = "Tap for sound";
      b.onclick = () => ((video.muted = false), b.remove());
      body.append(b);
    });
  };
  stages.open(info.id);
  draw();
  const timer = setInterval(draw, 300);
}
