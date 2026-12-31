import { speakButton } from "./speak";

/**
 * The chat: two conversations, one place to type. "Everyone" is the people and agents in this world;
 * "Zeke" is just you and him. A dot on a tab means something new was said there.
 */
export type Channel = "everyone" | "zeke";
export type LineKind = "chat" | "system" | "zeke";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KEEP = 80;
/** On a phone, a line said while the chat is closed shows above the bar for this long. */
const FRESH_MS = 6500;
let channel: Channel = "everyone";

export const chatChannel = () => channel;
export const chatOpen = () => $("chat").classList.contains("open");

/** Show one line. System lines belong to both conversations unless a channel is given. */
/** Whose line it is: agents' names have their own colour. */
export interface Speaker { name: string; kind: "human" | "agent" }

export function chatLine(text: string, kind: LineKind = "system", to?: Channel, by?: Speaker) {
  const el = document.createElement("div");
  el.className = `line ${kind}`;
  if (by) {
    const b = document.createElement("b");
    b.className = by.kind === "agent" ? "agent-name" : "";
    b.textContent = by.name;
    el.append(b, `: ${text}`);
  } else el.textContent = text;
  const ch = to ?? (kind === "system" ? null : kind === "zeke" ? "zeke" : "everyone");
  if (ch) el.dataset.channel = ch;
  const box = $("chat-log");
  box.appendChild(el);
  while (box.children.length > KEEP * 2) box.firstChild!.remove();
  box.querySelectorAll(".fresh").forEach((o) => o.classList.remove("fresh"));
  el.classList.add("fresh");
  setTimeout(() => el.classList.remove("fresh"), FRESH_MS);
  if (ch && (ch !== channel || !chatOpen()) && kind !== "system") mark(ch, true);
  box.scrollTop = box.scrollHeight;
  return el;
}

function mark(ch: Channel, on: boolean) {
  document.querySelector(`#chat-tabs button[data-channel=${ch}]`)?.classList.toggle("unread", on);
  document.getElementById("tab-chat")?.classList.toggle("unread", !!document.querySelector("#chat-tabs .unread"));
}

export function showChannel(ch: Channel) {
  channel = ch;
  $("chat").dataset.channel = ch;
  document.querySelectorAll<HTMLButtonElement>("#chat-tabs button[data-channel]").forEach((b) => {
    b.classList.toggle("on", b.dataset.channel === ch);
    b.setAttribute("aria-selected", String(b.dataset.channel === ch));
  });
  $<HTMLInputElement>("chat-input").placeholder = ch === "zeke" ? "Ask Zeke anything…" : "Say something to everyone…";
  if (chatOpen()) mark(ch, false);
  const box = $("chat-log");
  box.scrollTop = box.scrollHeight;
}

/** Open the chat. On a phone the keyboard waits for a tap in the box, so you can read first. */
export function openChat(ch: Channel = channel) {
  $("chat").classList.add("open");
  document.getElementById("tab-chat")?.classList.add("on");
  showChannel(ch);
  if (document.documentElement.classList.contains("phone")) return;
  $("chat-input").focus();
  const form = $("chat-form"); // show where to type, even when the chat was already open
  form.classList.remove("ask");
  void form.offsetWidth; // restart the glow
  form.classList.add("ask");
}

export function closeChat() {
  $("chat").classList.remove("open");
  document.getElementById("tab-chat")?.classList.remove("on");
  $("chat-input").blur();
}

/** What sending does once you are connected; null while there is nobody to send to. */
let send: ((text: string, ch: Channel) => void) | null = null;
let offline: { why: string; link?: { label: string; href: string } } = { why: "Still connecting to the city. Try again in a moment." };

/** Connected: messages go here from now on. */
export function onSend(f: (text: string, ch: Channel) => void) {
  send = f;
}

/** Not connected: what to tell somebody who writes, and where they can put it right. */
export function chatOffline(why: string, link?: { label: string; href: string }) {
  send = null;
  offline = { why, link };
}

/** Enter in the chat box. It never submits the page's form, which would reload the whole city. */
function submit(e: Event) {
  e.preventDefault();
  const input = $<HTMLInputElement>("chat-input"), text = input.value.trim();
  if (!text) return;
  if (send) {
    input.value = "";
    return send(text, channel);
  }
  // What they wrote stays in the box. Say why once, not once for every try.
  $("chat-log").querySelectorAll(".offline").forEach((o) => o.remove());
  const line = chatLine(offline.why);
  line.classList.add("offline");
  if (offline.link) {
    const a = document.createElement("a");
    a.textContent = offline.link.label;
    a.href = offline.link.href;
    a.target = "_blank";
    a.rel = "noopener";
    line.append(" ", a);
  }
}

export function setupChat() {
  speakButton($<HTMLButtonElement>("chat-speak"));
  $<HTMLFormElement>("chat-form").onsubmit = submit;
  document.querySelectorAll<HTMLButtonElement>("#chat-tabs button[data-channel]").forEach((b) => (b.onclick = () => openChat(b.dataset.channel as Channel)));
  $("chat-close").onclick = closeChat;
  // Keys typed in chat must not walk the camera.
  $("chat-input").addEventListener("keydown", (e) => e.stopPropagation());
  showChannel(channel);
}
