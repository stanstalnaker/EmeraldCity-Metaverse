/** A list of places under headings, shared by "Go to" and the map. */
import { escapeHtml } from "./html";

export interface Listed {
  label: string;
  group: string;
}

/** Headings in the order people look for them; others follow in the order they first appear. */
const FIRST = ["Portals", "Hub Culture", "Davos 2027", "Davos 2026, not yet listed for 2027", "Beaches", "Towns and sights", "Landmarks"];

export function byHeading<T extends Listed>(places: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const p of places) groups.set(p.group, [...(groups.get(p.group) ?? []), p]);
  const rank = (g: string) => (FIRST.includes(g) ? FIRST.indexOf(g) : FIRST.length);
  return [...groups].sort((a, b) => rank(a[0]) - rank(b[0]));
}

/** Places whose name or heading holds every word typed: "beach elbow", "uk", "promenade 72". */
export function matches(p: Listed, query: string): boolean {
  const text = `${p.label} ${p.group}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => text.includes(w));
}

/** Further finds for what was typed, under their own heading: a world's street addresses. */
export interface More {
  heading: string;
  find(query: string): { label: string; go: () => void }[];
}

/** Fill `box` with the places; `item` is what each button shows. Returns a filter for a search field. */
export function listPlaces<T extends Listed>(box: HTMLElement, places: T[], item: (p: T) => string, pick: (p: T) => void, more?: More): (query: string) => void {
  const groups = byHeading(places);
  box.innerHTML = groups.map(([g, ps]) => `<section><h4>${escapeHtml(g)}</h4>${ps.map((p) => `<button type="button" data-i="${places.indexOf(p)}">${item(p)}</button>`).join("")}</section>`).join("") + `<p class="muted" hidden>No place by that name here.</p>`;
  const extra = document.createElement("section");
  let finds: ReturnType<More["find"]> = [];
  extra.hidden = true;
  extra.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-more]");
    if (b) finds[Number(b.dataset.more)]?.go();
  };
  box.append(extra);
  box.onclick = (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-i]");
    const p = b && places[Number(b.dataset.i)];
    if (p) pick(p);
  };
  return (query) => {
    let any = false;
    for (const s of box.querySelectorAll("section")) {
      if (s === extra) continue;
      let shown = false;
      for (const b of s.querySelectorAll<HTMLElement>("button")) {
        b.hidden = !matches(places[Number(b.dataset.i)]!, query.trim());
        shown ||= !b.hidden;
      }
      s.hidden = !shown;
      any ||= shown;
    }
    finds = more?.find(query) ?? [];
    extra.innerHTML = finds.length ? `<h4>${escapeHtml(more!.heading)}</h4>${finds.map((f, i) => `<button type="button" data-more="${i}"><span>${escapeHtml(f.label)}</span></button>`).join("")}` : "";
    extra.hidden = !finds.length;
    box.querySelector<HTMLElement>("p")!.hidden = any || finds.length > 0;
  };
}
