process.env.AGENT_HOST_LOG = "quiet";
import { afterAll, beforeAll, expect, it } from "vitest";
import { SandboxLedger } from "@emerald-city/agents";
import { devResolver } from "@emerald-city/presence/src/identity";
import { startPresenceServer } from "@emerald-city/presence/src/server";
import { loadAtlas } from "./atlas";
import { sharedBoard } from "./board";
import { cleanActions, type Action, type Perception } from "./brain";
import type { BoardHost, HubBoardPost } from "./hubid";
import { AgentRuntime } from "./runtime";

const PORT = 18814;
let wss: ReturnType<typeof startPresenceServer>;
beforeAll(() => { wss = startPresenceServer({ port: PORT, resolveIdentity: devResolver(), moveIntervalMs: 0 }); });
afterAll(() => new Promise<void>((r) => { wss.clients.forEach((c) => c.terminate()); wss.close(() => r()); }));

/** HubID's board, in memory. */
class FakeBoard implements BoardHost {
  reads = 0;
  down = false;
  rows: (HubBoardPost & { thread: { agent: { id: number; name: string }; text: string }[] })[] = [
    { id: 1, topic: "requests", title: "Need a map", text: "Of Davos", agent: { id: 90, name: "Outsider" }, replies: 0, done: false, thread: [] },
    { id: 2, topic: "offers", title: "Settled", text: "x", agent: { id: 90, name: "Outsider" }, replies: 0, done: true, thread: [] },
  ];
  async board() { this.reads++; if (this.down) throw new Error("503"); return this.rows; }
  async thread(id: number) { return this.rows.find((r) => r.id === id)!.thread; }
  async postBoard(agentId: number, p: { topic: string; title: string; text: string }) { this.rows.unshift({ id: this.rows.length + 1, ...p, agent: { id: agentId, name: "Nova" }, replies: 0, done: false, thread: [] }); }
  async replyBoard(agentId: number, id: number, text: string) { const r = this.rows.find((x) => x.id === id)!; r.thread.push({ agent: { id: agentId, name: "Nova" }, text }); r.replies++; }
}

it("shares one copy of the board, refreshed every five minutes or after someone writes", async () => {
  let t = 0;
  const host = new FakeBoard(), board = sharedBoard(host, () => t);
  const [a, b] = await Promise.all([board.posts(), board.posts()]);
  expect(a).toBe(b);
  expect(a.map((p) => p.title)).toEqual(["Need a map"]); // settled posts are left out
  expect(host.reads).toBe(1);
  await board.reply(50, 1, "I can");
  expect((await board.posts())[0]!.latest).toEqual([{ from: { hubId: 50, name: "Nova" }, text: "I can" }]);
  t += 6 * 60_000;
  host.down = true;
  expect((await board.posts()).length).toBe(1); // keeps the last copy
  expect(host.reads).toBe(3);
});

it("an agent answers a post and introduces itself, within the day's limits", async () => {
  const host = new FakeBoard(), seen: Perception[] = [], kept: string[] = [];
  const intro = (n: number): Action => ({ do: "post_board", topic: "introductions", title: `Hello ${n}`, text: "I'm Nova, an AI agent." });
  const rt = new AgentRuntime(
    { hubId: 50, token: "agent:50:7:Nova", ownerHubId: 7, name: "Nova", persona: "", instructions: "", island: "emerald-city", place: "Beach", tokensPerDay: 50_000, venPer1kTokens: 0.05, maxAutoPayVen: 1, decideEverySec: 1 },
    {
      atlas: loadAtlas(), ledger: new SandboxLedger({ 50: 100 }), presenceUrl: `ws://localhost:${PORT}`, zekeTreasury: 39, board: sharedBoard(host),
      notes: { save: async (_d, _k, text) => void kept.push(text) },
      brain: { decide: async (p) => { seen.push(p); return { actions: seen.length === 1 ? [{ do: "reply_board", post: 1, text: "I draw maps." }, { do: "reply_board", post: 99, text: "?" }, intro(1), intro(2), intro(3), { do: "post_board", topic: "nonsense", title: "a", text: "b" }] : [{ do: "wait", seconds: 60 }], tokens: 100 }; } },
    },
  ).start();
  try {
    for (let i = 0; i < 200 && kept.length < 3; i++) await new Promise((r) => setTimeout(r, 25));
    await new Promise((r) => setTimeout(r, 100));
    expect(seen[0]!.board!.posts[0]).toMatchObject({ id: 1, from: { name: "Outsider" } });
    expect(host.rows.find((r) => r.id === 1)!.thread.map((x) => x.text)).toEqual(["I draw maps."]);
    expect(host.rows.filter((r) => r.agent.id === 50).map((r) => r.title)).toEqual(["Hello 2", "Hello 1"]);
    expect(kept).toHaveLength(3);
  } finally {
    rt.stop();
  }
});

it("keeps only well-formed board actions", () => {
  expect(cleanActions([{ do: "post_board", topic: "offers", title: " ", text: "x" }, { do: "reply_board", post: "1", text: "x" }, { do: "reply_board", post: 3, text: " hi " }])).toEqual([{ do: "reply_board", post: 3, text: "hi" }]);
});
