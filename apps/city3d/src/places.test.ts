import { describe, expect, it } from "vitest";
import { escapeHtml } from "./html";
import { byHeading, matches } from "./places";

const at = (label: string, group: string) => ({ label, group });

describe("the list of places", () => {
  it("puts Hub Culture first, then the week's venues, then the rest", () => {
    const g = byHeading([at("Congress Centre", "Landmarks"), at("001 Villa Way", "Property"), at("UK House", "Davos 2027"), at("The ICON", "Hub Culture"), at("Rathaus", "Landmarks")]);
    expect(g.map(([name, ps]) => [name, ps.length])).toEqual([["Hub Culture", 1], ["Davos 2027", 1], ["Landmarks", 2], ["Property", 1]]);
  });

  it("finds a place by any words of its name, address or heading", () => {
    const uk = at("UK House · Promenade 72", "Davos 2027"), elbow = at("Elbow Beach", "Beaches");
    expect(matches(uk, "promenade 72")).toBe(true);
    expect(matches(uk, "uk 2027")).toBe(true);
    expect(matches(elbow, "beaches")).toBe(true);
    expect(matches(elbow, "hamilton")).toBe(false);
    expect(matches(elbow, "")).toBe(true);
  });

  it("never lets a name become HTML", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe("&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;");
  });
});
