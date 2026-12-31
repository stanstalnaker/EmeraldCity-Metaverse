/**
 * Replies read aloud. When Zeke or an agent answers you, you read it and hear it, without joining the
 * world's voice chat (no microphone). The device's own voice speaks, so nothing is downloaded or sent.
 * One switch mutes it, and the choice is remembered.
 */
const KEY = "ec.speak";
const LONGEST = 420;

const voice = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);
let on = (() => {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
})();
const buttons = new Set<HTMLButtonElement>();

/** What is worth hearing of a reply: no links, symbols or pictures, and no more than a few sentences. */
export function spoken(text: string, longest = LONGEST): string {
  const t = text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>|~]+/g, "")
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  if (t.length <= longest) return t;
  const cut = t.slice(0, longest), end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > longest / 3 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(" "))}…`;
}

/** How high somebody's voice is, always the same for the same name, so agents can be told apart. */
export function pitchOf(name: string): number {
  let h = 7;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) % 997;
  return 0.85 + (h % 7) * 0.06;
}

/** Say a reply aloud, unless muted. */
export function speak(who: string, text: string) {
  const v = voice(), t = spoken(text);
  if (!v || !on || !t || document.hidden) return;
  const u = new SpeechSynthesisUtterance(t);
  u.lang = navigator.language?.startsWith("en") ? navigator.language : "en-GB"; // replies are in English
  u.pitch = pitchOf(who);
  v.speak(u);
}

/** Call as somebody sends a message: hushes the last reply, and lets phones speak the next (they only allow it after a tap). */
export function hush() {
  const v = voice();
  if (!v || !on) return;
  v.cancel();
  v.speak(new SpeechSynthesisUtterance(""));
}

const ICON = (sound: boolean) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9H4z"/>${sound ? '<path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>' : '<path d="M17 9.5l5 5M22 9.5l-5 5"/>'}</svg>`;

/** Make a button the switch for spoken replies (all of them change together). Hidden where there's no voice. */
export function speakButton(b: HTMLButtonElement) {
  if (!voice()) return void (b.hidden = true);
  buttons.add(b);
  b.onclick = () => {
    on = !on;
    if (!on) voice()!.cancel();
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      /* no storage: for this visit only */
    }
    buttons.forEach(draw);
  };
  draw(b);
}

function draw(b: HTMLButtonElement) {
  b.innerHTML = ICON(on);
  b.title = on ? "Replies are read aloud. Click to mute." : "Read replies aloud";
  b.setAttribute("aria-label", "Read replies aloud");
  b.setAttribute("aria-pressed", String(on));
}
