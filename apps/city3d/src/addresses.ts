/** Finding a building in a mapped town by its street address or name, as people type them. */
import type { OsmBuilding } from "@emerald-city/world";

export interface Address {
  label: string;
  id: number;
}
interface Known extends Address {
  words: string[];
}

/** "Symondsstr. 7", "symondsstraße 7" and "7 Symondsstrasse" are all the same words. */
export function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[äöü]/g, (c) => ({ ä: "a", ö: "o", ü: "u" })[c]!)
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .replace(/str(asse)?\b\.?/g, "str")
    .replace(/(\d)\s+([a-z])\b/g, "$1$2") // "115 a" is written 115a
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export class Addresses {
  private readonly known: Known[] = [];

  constructor(buildings: Pick<OsmBuilding, "id" | "addr" | "name">[]) {
    const seen = new Set<string>();
    for (const b of buildings) {
      const label = [b.name, b.addr].filter(Boolean).join(" · ");
      if (!label || seen.has(label)) continue;
      seen.add(label);
      this.known.push({ label, id: b.id, words: wordsOf(label) });
    }
  }

  get size() {
    return this.known.length;
  }

  /** The best matches: every word typed starts a word of the address, and a whole house number counts most. */
  find(query: string, limit = 12): Address[] {
    const asked = wordsOf(query);
    if (asked.join("").length < 3) return [];
    const found: { a: Known; miss: number }[] = [];
    for (const a of this.known) {
      let miss = 0;
      const all = asked.every((w) => {
        if (a.words.includes(w)) return true;
        miss += /^\d/.test(w) ? 10 : 1;
        return a.words.some((x) => x.startsWith(w));
      });
      if (all) found.push({ a, miss });
    }
    const number = (a: Known) => parseInt(a.label.match(/(\d+)\D*$/)?.[1] ?? "0", 10);
    return found
      .sort((p, q) => p.miss - q.miss || p.a.words.length - q.a.words.length || number(p.a) - number(q.a) || p.a.label.localeCompare(q.a.label))
      .slice(0, limit)
      .map(({ a }) => ({ label: a.label, id: a.id }));
  }
}
