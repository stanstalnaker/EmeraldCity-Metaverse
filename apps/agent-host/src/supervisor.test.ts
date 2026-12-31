import { describe, expect, it } from "vitest";
import { cleanActions } from "./brain";
import type { Brief, CityAgentRecord, CityHost, Note } from "./hubid";
import type { AgentDef, AgentRuntime } from "./runtime";
import { Supervisor } from "./supervisor";

const brief = (over: Partial<Brief> = {}): Brief => ({
  agent_id: 0, name: "", status: "active", about_owner: "", may_share: "", goals: "", instructions: "", offer: "", seeking: "",
  in_city: true, island: "emerald-city", place: null, tokens_per_day: 50_000, max_auto_pay_ven: 0, updated_at: null, ...over,
});
const rec = (id: number, name: string, over: Partial<Brief> = {}, owner = { id: 900 + id, name: `Owner ${id}` }): CityAgentRecord => ({ agent_id: id, name, owner, brief: brief({ agent_id: id, name, ...over }) });

class FakeHost implements CityHost {
  list: CityAgentRecord[] = [];
  inboxes = new Map<number, Note[]>();
  saved: { id: number; kind: string; text: string }[] = [];
  sessions = 0;
  async agents() { return this.list; }
  async session() { this.sessions++; return { token: `tok${this.sessions}`, expiresIn: 3600 }; }
  async inbox(id: number) { const n = this.inboxes.get(id) ?? []; this.inboxes.delete(id); return n; }
  async notes() { return [{ id: 1, kind: "memory" as const, text: "Mira sells tea sets", source: "agent", created_at: "2026-12-01T00:00:00Z", consumed_at: null }]; }
  async addNote(id: number, kind: "report" | "memory" | "lead", text: string) { this.saved.push({ id, kind, text }); return { id: 2, kind, text, source: "agent", created_at: "", consumed_at: null }; }
}

/** A stand-in runtime that records what the supervisor asks of it (no presence connection). */
function stub(def: AgentDef) {
  const calls: string[] = [];
  const rt = {
    def, memory: [] as AgentRuntime["memory"], islandSlug: def.island, calls,
    updateBrief(u: Partial<AgentDef>) { Object.assign(def, u); calls.push("brief"); },
    ownerSays(t: string) { calls.push(`owner:${t}`); },
    renewToken(t: string) { def.token = t; calls.push(`token:${t}`); },
    log() {}, stop() { calls.push("stop"); },
  };
  return rt as unknown as AgentRuntime & { calls: string[] };
}

function setup() {
  const host = new FakeHost();
  const runtimes = new Map<number, AgentRuntime>();
  const notified: string[] = [];
  const sup = new Supervisor({
    host, runtimes, launch: stub, defaults: { venPer1kTokens: 0.05, decideEverySec: 10 },
    notify: async (d, kind, text) => void notified.push(`${d.name}:${kind}:${text}`), log: () => {},
  });
  return { host, runtimes, sup, notified };
}

describe("agent-host supervisor (agents from HubID)", () => {
  it("starts agents their owners put in the city, with the owner's brief and saved memories", async () => {
    const { host, runtimes, sup } = setup();
    host.list = [rec(5, "Nova", { goals: "Find a yoga teacher", about_owner: "Lives in Davos", may_share: "First name only", seeking: "yoga teacher", island: "davos" })];
    await sup.sync();
    const rt = runtimes.get(5)!;
    expect(rt.def).toMatchObject({ hubId: 5, name: "Nova", ownerHubId: 905, ownerName: "Owner 5", goals: "Find a yoga teacher", aboutOwner: "Lives in Davos", mayShare: "First name only", island: "davos", token: "tok1" });
    expect(rt.memory).toEqual([{ kind: "memory", text: "Mira sells tea sets", at: "2026-12-01T00:00:00Z" }]);
  });

  it("passes brief changes to a running agent, and stops it when its owner calls it home", async () => {
    const { host, runtimes, sup } = setup();
    host.list = [rec(5, "Nova")];
    await sup.sync();
    const rt = runtimes.get(5) as AgentRuntime & { calls: string[] };
    host.list = [rec(5, "Nova", { goals: "Sell my villa design" })];
    await sup.sync();
    expect(rt.def.goals).toBe("Sell my villa design");
    host.list = [];
    await sup.sync();
    expect(rt.calls).toContain("stop");
    expect(runtimes.has(5)).toBe(false);
  });

  it("starts afresh for a new owner, so the old one can't steer it and nothing they said goes along", async () => {
    const { host, runtimes, sup } = setup();
    host.list = [rec(5, "Nova", { about_owner: "Private" })];
    await sup.sync();
    const old = runtimes.get(5) as AgentRuntime & { calls: string[] };
    host.list = [{ ...rec(5, "Nova"), owner: { id: 42, name: "New" } }];
    await sup.sync();
    expect(old.calls).toContain("stop");
    expect(runtimes.get(5)).not.toBe(old);
    expect(runtimes.get(5)!.def).toMatchObject({ ownerHubId: 42, aboutOwner: "" });
  });

  it("leaves agents that didn't come from HubID alone", async () => {
    const { runtimes, sup } = setup();
    const file = stub({ hubId: 77, name: "File agent", island: "emerald-city" } as AgentDef);
    runtimes.set(77, file);
    await sup.sync();
    expect(runtimes.get(77)).toBe(file);
  });

  it("hands owner messages to the agent", async () => {
    const { host, runtimes, sup } = setup();
    host.list = [rec(5, "Nova")];
    await sup.sync();
    host.inboxes.set(5, [{ id: 9, kind: "owner", text: "Book me a table at the Nightclub", source: "telegram", created_at: "", consumed_at: null }]);
    await sup.collectInboxes();
    expect((runtimes.get(5) as AgentRuntime & { calls: string[] }).calls).toContain("owner:Book me a table at the Nightclub");
  });

  it("keeps reports in HubID and sends reports and leads to Telegram, but not memories", async () => {
    const { host, sup, notified } = setup();
    const def = { hubId: 5, name: "Nova", ownerHubId: 905 } as AgentDef;
    await sup.notes.save(def, "report", "Found two teachers");
    await sup.notes.save(def, "memory", "Ana teaches on Tuesdays");
    expect(host.saved.map((s) => s.kind)).toEqual(["report", "memory"]);
    expect(notified).toEqual(["Nova:report:Found two teachers"]);
  });

  it("lists other agents for matchmaking: same island and matching words first", async () => {
    const { host, runtimes, sup } = setup();
    host.list = [
      rec(5, "Nova", { seeking: "yoga teacher in Davos" }),
      rec(6, "Tea", { offer: "tea sets", island: "bermuda" }),
      rec(7, "Ana", { offer: "yoga classes, teacher certified", island: "bermuda" }),
      rec(8, "Quiet"),
    ];
    await sup.sync();
    const dir = sup.directory(runtimes.get(5)!);
    expect(dir.map((e) => e.name)).toEqual(["Ana", "Tea", "Quiet"]); // Quiet says nothing about itself: last
    expect(dir[0]).toMatchObject({ hubId: 7, ownerName: "Owner 7", offer: "yoga classes, teacher certified", here: false });
  });
});

describe("new brain actions", () => {
  it("accepts remember and lead, and drops a lead's bad 'with'", () => {
    expect(cleanActions([{ do: "remember", text: "Ana teaches Tuesdays" }, { do: "lead", text: "Ana", with: 7 }, { do: "lead", text: "x", with: "7" }])).toEqual([
      { do: "remember", text: "Ana teaches Tuesdays" },
      { do: "lead", text: "Ana", with: 7 },
      { do: "lead", text: "x" },
    ]);
  });
});
