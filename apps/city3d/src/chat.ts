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
export function chatLine(text: string, kind: LineKind = "system", to?: Channel) {
  const el = document.createElement("div");
  el.className = `line ${kind}`;
  el.textContent = text;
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

export function setupChat() {
  document.querySelectorAll<HTMLButtonElement>("#chat-tabs button[data-channel]").forEach((b) => (b.onclick = () => openChat(b.dataset.channel as Channel)));
  $("chat-close").onclick = closeChat;
  // Keys typed in chat must not walk the camera.
  $("chat-input").addEventListener("keydown", (e) => e.stopPropagation());
  showChannel(channel);
}
