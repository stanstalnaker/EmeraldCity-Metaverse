import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentShop } from "./agent-shop";
import type { MemberApi } from "./services";

const agent = { hubId: 600, name: "Nova", kind: "agent" as const, ownerHubId: 900, ownerName: "Stan" };
const quote = { id: "3f1c2b8e-0000-4000-8000-000000000001", item: "Tour", priceVen: 5, note: "", expiresAt: "" };

afterEach(() => vi.unstubAllGlobals());

describe("buying from an agent", () => {
  it("pays with the member's own send, then hands agent-host the transaction id with the member's token", async () => {
    const sends: unknown[] = [];
    const member = { sendVen: async (...a: unknown[]) => (sends.push(a), { ok: true, message: "", txn_id: "70001" }) } as unknown as MemberApi;
    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (calls.push({ url, init }), new Response(JSON.stringify({ ok: true }), { status: 200 })));
    const shop = new AgentShop("https://agents.test/", "member-token", member);
    expect(await shop.buy(agent, quote)).toBe("Done: Tour for 5 Ven from Nova.");
    expect(sends).toEqual([[600, 5, "Bought Tour from Nova"]]);
    expect(calls[0]!.url).toBe(`https://agents.test/agents/600/quotes/${quote.id}/paid`);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ txn_id: "70001" });
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer member-token");
  });

  it("says so plainly when the send gave no transaction id, and is off without an API or a token", async () => {
    const member = { sendVen: async () => ({ ok: true, message: "", txn_id: null }) } as unknown as MemberApi;
    expect(await new AgentShop("https://agents.test", "t", member).buy(agent, quote)).toMatch(/couldn't confirm/);
    expect(new AgentShop(null, "t", member).on).toBe(false);
    expect(new AgentShop("https://agents.test", null, member).on).toBe(false);
  });
});
