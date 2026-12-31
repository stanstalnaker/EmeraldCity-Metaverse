/**
 * What a click on a screen shows. Meeting-room screens open the room itself (hubculture.city/c/…, on 100ms):
 * inside the panel on a computer, in a tab of its own on a phone, which can't carry the 3D city and a video
 * call in one page. Rooms' own pages decide who may enter.
 */
import type { ScreenContent } from "@emerald-city/world";
import { escapeHtml as esc } from "./html";
import { isPhone } from "./phone";
import { openPanel, panelOpen } from "./screen-panel";

/** GET /city/api/rooms/{slug} (emerald-city-laravel RoomsController). */
export interface RoomInfo { title: string; video: boolean; live: boolean | null }

/** The room a link leads to, or null. The old live.hubculture.city addresses are the same rooms. */
export function roomSlug(url: string): string | null {
  const m = /^https?:\/\/(?:live\.hubculture\.city\/|(?:www\.|beta\.)?hubculture\.city\/c\/)([\w%.-]+)\/?(?:[?#].*)?$/i.exec(url);
  return m ? decodeURIComponent(m[1]!) : null;
}

export const propertyRoom = (name: string) => name.trim().replace(/\s+/g, "-");

/** Placeholder texts of 2017 ("My Message") say nothing to anybody. */
export const plainText = (html: string) => {
  const t = html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return /^my message$/i.test(t) ? "" : t;
};

/** YouTube links become embeds, as on the live site (VideoPlayer.js getMeshData). */
export function embedUrl(url: string): string {
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([\w-]{6,})/);
  return m ? `https://www.youtube.com/embed/${m[1]}?rel=0&autoplay=1&modestbranding=1` : url;
}

/** Hub Culture Radio's public Icecast stream (hubculture.com RadioShelf::globalStreamUrl). */
const RADIO_STREAM = (import.meta.env.VITE_RADIO_STREAM as string | undefined) ?? "https://radio.hubculture.com/gmt";
const CALL = "camera; microphone; display-capture; autoplay; fullscreen; speaker-selection";

const card = (lines: string[], link?: { href: string; label: string }) =>
  `<div class="empty">${lines.map((l) => `<p>${l}</p>`).join("")}${link ? `<p><a class="btn primary" href="${esc(link.href)}" target="_blank" rel="noopener">${esc(link.label)} ↗</a></p>` : ""}</div>`;

export function openRoom(site: string, slug: string, label: string, lead = "", get: typeof fetch = (...a) => fetch(...a)) {
  const href = `${site}/c/${encodeURIComponent(slug)}`, title = `${label} · video room`;
  const body = openPanel({ title, href, html: card([lead, "Opening the room…"].filter(Boolean)) });
  const shown = body.firstElementChild;
  void get(`${site}/city/api/rooms/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(6000) })
    .then((r) => (r.ok ? (r.json() as Promise<RoomInfo>) : null))
    .catch(() => null)
    .then((room) => {
      if (!panelOpen() || body.firstElementChild !== shown) return; // closed, or something else opened meanwhile
      if (room && !room.video) return void (body.innerHTML = card([lead, `<b>${esc(room.title)}</b>`, "Video rooms aren't switched on just now. Please try again later."].filter(Boolean)));
      if (room && !isPhone()) return void (body.innerHTML = `<iframe src="${esc(href)}" title="${esc(title)}" allow="${CALL}"></iframe>`);
      // A site that doesn't know this route yet doesn't let its rooms open in here either.
      const who = !room || room.live === null ? "" : room.live ? "People are in there now." : "Nobody is in there now. You can be the first.";
      body.innerHTML = card([lead, `<b>${esc(room?.title ?? label)}</b>`, who || "Meet here by video."].filter(Boolean), { href, label: "Join the room" });
    });
}

/** `shows`: the picture or video on the screen now, if its property put one there. */
export function openContent(site: string, mesh: string, c: ScreenContent, shows: string | null) {
  if (c.kind === "link") {
    if (/hubculture\.com\/radio/.test(c.url)) return openRadio(c.url);
    const room = roomSlug(c.url);
    if (room) return openRoom(site, room, labelOf(mesh, c));
    return void openPanel({ title: labelOf(mesh, c), href: c.url, html: media(embedUrl(c.url)) });
  }
  if (c.kind === "zone" && shows) return void openPanel({ title: labelOf(mesh, c), href: shows, html: media(embedUrl(shows)) });
  const name = c.kind === "zone" ? propertyOf(c.pavilionName) : "";
  if (name) return openRoom(site, propertyRoom(name), name, `Nothing is on this screen yet. The property's owners can add pictures, video and files.`);
  openPanel({ title: labelOf(mesh, c), html: card([(c.kind === "html" && esc(plainText(c.html))) || "Nothing is on this screen yet."]) });
}

const propertyOf = (name: string | undefined) => (name && name !== "undefined" ? name : "");

/** What to call a screen: the property and zone, or what its address says. */
export function labelOf(mesh: string, c: ScreenContent): string {
  if (c.kind === "zone") return [propertyOf(c.pavilionName), c.zoneName].filter((x) => x && x !== "undefined").map((x) => x!.replace(/([a-z])([A-Z])/g, "$1 $2")).join(" · ") || "Screen";
  if (c.kind === "html") return "Screen";
  if (/hubculture\.com\/radio/.test(c.url)) return "Hub Culture Radio";
  if (/youtube|youtu\.be/.test(c.url)) return "Video";
  const slug = roomSlug(c.url);
  if (slug) return /^(plaza|emerald|city-?plaza|emerald-city)$/i.test(slug) ? "City Plaza" : slug.replace(/[-_]+/g, " ").replace(/\b\w/g, (x) => x.toUpperCase());
  return mesh.replace(/[_.]+/g, " ").trim();
}

function media(url: string): string {
  if (/\.(jpe?g|png|gif|webp|svg)(\?|$)/i.test(url)) return `<img src="${esc(url)}" alt="">`;
  if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return `<video src="${esc(url)}" controls autoplay playsinline></video>`;
  return `<iframe src="${esc(url)}" allow="autoplay; fullscreen; encrypted-media" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

function openRadio(href: string) {
  // hubculture.com/radio can't be framed (X-Frame-Options), so play the stream itself.
  const body = openPanel({ title: "Hub Culture Radio", href, html: `<div class="empty"><p><b>Hub Culture Radio</b></p><audio controls autoplay preload="none" src="${esc(RADIO_STREAM)}"></audio><p class="radio-note"></p></div>` });
  const audio = body.querySelector("audio")!;
  audio.onerror = () => (body.querySelector(".radio-note")!.textContent = "Hub Culture Radio is off air just now. Try again later, or open it on hubculture.com.");
  void audio.play().catch(() => {});
}
