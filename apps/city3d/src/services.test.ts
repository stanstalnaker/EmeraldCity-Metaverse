import { afterEach, describe, expect, it, vi } from "vitest";
import { MemberApi, agentWhere, friendFinder, matchesName } from "./services";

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

describe("finding a friend", () => {
  const friend = (id: number, name: string) => ({ id, name, picture: null });

  it("keeps the answer to what was typed last, however late the full list comes", async () => {
    const waiting = new Map<string | undefined, (f: { items: ReturnType<typeof friend>[] }) => void>();
    const find = friendFinder((name) => new Promise((done) => void waiting.set(name, done)));
    const everyone = find("");
    const edie = find(" edie lush ");
    waiting.get("edie lush")!({ items: [friend(2, "Edie Lush")] });
    waiting.get(undefined)!({ items: [friend(1, "Aaron Carter")] });
    expect(await edie).toEqual([friend(2, "Edie Lush")]);
    expect(await everyone).toBeNull();
  });

  it("says when the latest search failed, and not when an older one did", async () => {
    let fail = true;
    const find = friendFinder(async () => {
      if (fail) throw new Error("down");
      return { items: [] };
    });
    await expect(find("edie")).rejects.toThrow("down");
    const old = find("edie");
    fail = false;
    expect(await find("edie l")).toEqual([]);
    expect(await old).toBeNull();
  });

  it("matches words in any order, without accents or capitals", () => {
    expect(matchesName("Edie Lush", "lush ed")).toBe(true);
    expect(matchesName("José Álvarez", "jose alv")).toBe(true);
    expect(matchesName("Aaron Carter", "edie lush")).toBe(false);
    expect(matchesName("Anyone", "")).toBe(true);
  });
});
