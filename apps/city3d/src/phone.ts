import { chatOpen, closeChat, openChat } from "./chat";

/**
 * The phone layout: a labelled bar at the bottom (Go to · People · Chat · More), everything else in
 * sheets that rise above it, and thumb controls. It drives the same panels and buttons as the desktop,
 * so there is one of each; only where they appear changes (html.phone in index.html).
 */
const PHONE = "(max-width: 720px), (pointer: coarse) and (max-height: 500px)";
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const isPhone = () => document.documentElement.classList.contains("phone");

/** The panels a tab opens, and the desktop button that opens each. */
const SHEETS: Record<string, string> = { goto: "goto-btn", "people-panel": "people-btn", more: "" };

export function setupPhone() {
  const mq = window.matchMedia(PHONE);
  const apply = () => document.documentElement.classList.toggle("phone", mq.matches);
  apply();
  mq.addEventListener("change", apply);

  const bar = $("tabbar"), more = $("more");
  // Presses in the bar don't count as "outside", which would close a panel just before the tap reopens it.
  for (const el of [bar, more, $("chat")]) el.addEventListener("pointerdown", (e) => e.stopPropagation());
  const shown = (id: string) => $(id).classList.contains("open");
  const sync = () => bar.querySelectorAll<HTMLElement>("button[data-sheet]").forEach((b) => b.classList.toggle("on", shown(b.dataset.sheet!)));
  const closeSheets = () => {
    more.classList.remove("open");
    window.dispatchEvent(new PointerEvent("pointerdown")); // the panels' own "outside" press
  };
  bar.querySelectorAll<HTMLElement>("button[data-sheet]").forEach((b) => {
    b.onclick = () => {
      const id = b.dataset.sheet!, was = shown(id);
      closeSheets();
      closeChat();
      if (!was) {
        if (SHEETS[id]) $(SHEETS[id]!).click();
        else $(id).classList.add("open");
      }
    };
  });
  $("tab-chat").onclick = () => {
    const was = chatOpen();
    closeSheets();
    if (was) closeChat();
    else openChat();
  };
  // More: each entry presses the desktop button it stands for.
  more.querySelectorAll<HTMLElement>("button[data-press]").forEach((b) => {
    b.onclick = () => {
      closeSheets();
      $(b.dataset.press!).click();
    };
  });
  $("goto-map").onclick = () => {
    closeSheets();
    $("map-btn").click();
  };
  window.addEventListener("pointerdown", (e) => {
    more.classList.remove("open");
    if (isPhone() && e.isTrusted && chatOpen()) closeChat(); // a tap on the world puts the chat away
  });
  const watch = new MutationObserver(sync);
  for (const id of Object.keys(SHEETS)) watch.observe($(id), { attributes: true, attributeFilter: ["class"] });

  // The on-screen keyboard covers the page instead of resizing it: lift what is being typed in above it.
  const vv = window.visualViewport;
  const lift = () => {
    const kb = vv && vv.scale < 1.05 ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    document.documentElement.style.setProperty("--kb", `${Math.round(kb)}px`);
    document.documentElement.classList.toggle("typing", kb > 80);
  };
  vv?.addEventListener("resize", lift);
  vv?.addEventListener("scroll", lift);
}
