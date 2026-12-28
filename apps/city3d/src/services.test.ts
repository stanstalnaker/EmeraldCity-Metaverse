import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberApi, agentWhere } from "./services";

describe("MemberApi base", () => {
  afterEach(() => vi.unstubAllGlobals());

  const seen = () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => {
      urls.push(u);
      return new Response(JSON.stringify({ hubId: 1, name: "A", picture: null, venBalance: 2 }), { status: 200 });
    });
    return urls;
  };

  it("uses the live site's /city/api when VITE_MEMBER_API is set", async () => {
    const urls = seen();
    await MemberApi.from("https://hubculture.city/city/api/", "https://gate.example").me();
    expect(urls).toEqual(["https://hubculture.city/city/api/me"]);
  });

  it("falls back to the beta gate's /_gate/api", async () => {
    const urls = seen();
    await MemberApi.from(undefined, "https://gate.example/").friends("ad");
    expect(urls).toEqual(["https://gate.example/_gate/api/friends?name=ad"]);
  });

  it("uses a sample member with neither", () => {
    expect(MemberApi.from(null, null).live).toBe(false);
  });
});

describe("where my agents are", () => {
  const a = (over = {}) => ({ id: 5, name: "Nova", status: "active", tier: null, inCity: true, island: "davos", ...over });

  it("says so, and offers the world to open when it is another one", () => {
    expect(agentWhere(a(), false, "emerald-city")).toEqual({ note: "In Davos", go: "davos" });
    expect(agentWhere(a(), true, "davos")).toEqual({ note: "Here now", go: null });
    expect(agentWhere(a(), false, "davos").go).toBe(null);
    expect(agentWhere(a({ island: undefined }), false, "bermuda").go).toBe(null); // a HubID that doesn't say
    expect(agentWhere(a({ inCity: false }), false, "bermuda")).toEqual({ note: "At home", go: null });
    expect(agentWhere(a({ status: "suspended" }), false, "bermuda").note).toBe("Paused");
  });
});
