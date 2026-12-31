import { describe, expect, it } from "vitest";
import { labelOf, plainText, propertyRoom, roomSlug } from "./rooms";

describe("what a screen leads to", () => {
  it("knows a video room, at its old address and its new one", () => {
    expect(roomSlug("https://live.hubculture.city/plaza")).toBe("plaza");
    expect(roomSlug("http://live.hubculture.city/a-transformation-station/")).toBe("a-transformation-station");
    expect(roomSlug("https://hubculture.city/c/Lounge?x=1")).toBe("Lounge");
    expect(roomSlug("https://hubculture.city/p/lounge/41")).toBeNull();
    expect(roomSlug("https://live.hubculture.city.evil.example/plaza")).toBeNull();
  });

  it("names screens in words, and never shows the old site's blanks", () => {
    expect(labelOf("Monitor_1", { kind: "link", url: "https://live.hubculture.city/plaza" })).toBe("City Plaza");
    expect(labelOf("BM_video", { kind: "link", url: "https://live.hubculture.city/a-transformation-station" })).toBe("A Transformation Station");
    expect(labelOf("m", { kind: "zone", pavilionName: "undefined", zoneName: "undefined" } as never)).toBe("Screen");
    expect(labelOf("m", { kind: "zone", pavilionName: "Lounge", zoneName: "Stage" } as never)).toBe("Lounge · Stage");
    expect(plainText("<h2>My Message</h2>")).toBe("");
    expect(plainText("<p>Welcome <b>home</b></p>")).toBe("Welcome home");
    expect(propertyRoom(" Villa  One ")).toBe("Villa-One");
  });
});
