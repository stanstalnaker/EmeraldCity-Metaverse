/**
 * A phone that runs out of memory kills the page without a word, reloads it, and after a second time
 * shows "A problem repeatedly occurred". Nothing runs when that happens, so we notice it afterwards: a
 * visit leaves a mark while it is on screen and takes it away when it is left. A mark still there means
 * the last visit was cut short, and this one starts lighter.
 */
const VISIT = "ec-visit", CRASHES = "ec-crashes";
const BEAT_MS = 15_000;
/** A mark older than this says nothing (the battery ran out, say). */
const FRESH_MS = 10 * 60_000;
/** How long a device stays in the lighter mode after its last crash. */
const REMEMBER_MS = 14 * 86_400_000;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
interface Crashes { n: number; at: number }

/** Crashes this device remembers, counting the last visit if it was cut short. */
export function crashesBefore(store: Store, now: number): number {
  try {
    const old = JSON.parse(store.getItem(CRASHES) ?? "null") as Crashes | null;
    const known = old && now - old.at < REMEMBER_MS ? old : null;
    const mark = Number(store.getItem(VISIT) ?? 0);
    store.removeItem(VISIT);
    if (!mark || now - mark > FRESH_MS) return known?.n ?? 0;
    const n = (known?.n ?? 0) + 1;
    store.setItem(CRASHES, JSON.stringify({ n, at: now } satisfies Crashes));
    return n;
  } catch {
    return 0; // private browsing: can't tell
  }
}

/** Start watching this visit; returns how often this device crashed lately. Only for touch devices: a computer may have the city open twice. */
export function guardVisit(): number {
  if (!matchMedia("(pointer: coarse)").matches) return 0;
  let store: Storage;
  try {
    store = localStorage;
  } catch {
    return 0;
  }
  const n = crashesBefore(store, Date.now());
  const mark = () => {
    try {
      if (!document.hidden) store.setItem(VISIT, String(Date.now()));
    } catch {
      /* full or private */
    }
  };
  // In the background a phone closes pages as it likes: that is not a crash.
  const leave = () => store.removeItem(VISIT);
  mark();
  setInterval(mark, BEAT_MS);
  document.addEventListener("visibilitychange", () => (document.hidden ? leave() : mark()));
  addEventListener("pagehide", leave);
  addEventListener("pageshow", mark);
  return n;
}
