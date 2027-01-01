process.env.AGENT_HOST_LOG = "quiet";
import { expect, it } from "vitest";
import { SandboxLedger } from "@emerald-city/agents";
import { loadAtlas } from "./atlas";
import { type Action, type Answer, type Perception, type Question, ZekeBrain } from "./brain";
import { CHAT, Chats } from "./chats";
import { AgentRuntime } from "./runtime";
import { HostState } from "./state";

const atlas = loadAtlas();
const STAN = { hubId: 8, displayName: "Stan", kind: "human" as const }, IVAN = { hubId: 7, displayName: "Ivan", kind: "human" as const };
const AERA = { hubId: 60, displayName: "Aera", kind: "agent" as const };

/** An agent off line: messages go straight to it. */
function gunther(over: { answer?: (q: Question) => Partial<Answer> | null; decide?: (p: Perception) => Action[]; tokensPerDay?: number; state?: HostState; now?: () => number } = {}) {
  const asked: Question[] = [], seen: Perception[] = [], reports: string[] = [], ledger = new SandboxLedger({ 50: 100 });
  const rt = new AgentRuntime(
    { hubId: 50, token: "agent:50:7:Gunther", ownerHubId: 7, ownerName: "Ivan", name: "Gunther", persona: "", instructions: "", goals: "G", island: "emerald-city", tokensPerDay: over.tokensPerDay ?? 50_000, venPer1kTokens: 0.05, maxAutoPayVen: 1 },
    {
      atlas, ledger, presenceUrl: "ws://localhost:1", zekeTreasury: 39, state: over.state, now: over.now, answerWithinMs: 200,
      brain: {
        decide: async (p) => { seen.push(p); return { actions: over.decide?.(p) ?? [], tokens: 8000 }; },
        answer: async (q) => { asked.push(q); const a = over.answer ? over.answer(q) : {}; return a && { text: `Answer to: ${q.text}`, act: false, tellOwner: "", teamOnly: false, tokens: 4000, ...a }; },
      },
      notes: { save: async (_d, _k, text) => void reports.push(text) },
    },
  );
  const ask = (from: { hubId: number; displayName: string; kind: "human" | "agent" }, text: string) => (rt as unknown as { onRequest(f: unknown, b: unknown): Promise<{ text: string }> }).onRequest(from, { text }).then((r) => r.text);
  return { rt, asked, seen, reports, ledger, ask };
}

it("answers a person at once, and remembers what they have said to each other", async () => {
  const g = gunther();
  expect(await g.ask(STAN, "What is the QEM?")).toBe("Answer to: What is the QEM?");
  expect(await g.ask(STAN, "And who runs it?")).toBe("Answer to: And who runs it?");
  expect(g.asked[0]!.chat).toEqual([]);
  expect(g.asked[1]!.chat).toEqual([{ from: "them", text: "What is the QEM?" }, { from: "me", text: "Answer to: What is the QEM?" }]);
  expect(g.asked[1]!.asker).toEqual({ hubId: 8, name: "Stan" });
  await g.ask(IVAN, "Hi");
  expect(g.asked[2]!.chat).toEqual([]); // another person, another conversation
  expect(g.seen).toHaveLength(0); // no thought was needed
  expect(await g.ledger.balance(50)).toBeCloseTo(100 - 3 * 0.2);
});

it("answers two quick messages from one person in turn", async () => {
  const g = gunther();
  await Promise.all([g.ask(STAN, "One"), g.ask(STAN, "Two")]);
  expect(g.asked[1]!.chat.map((l) => l.text)).toEqual(["One", "Answer to: One"]);
});

it("does what it was asked after answering, without answering twice, and tells its owner", async () => {
  const g = gunther({ answer: () => ({ text: "On my way.", act: true, tellOwner: "Stan wants the breakfast times." }) });
  expect(await g.ask(STAN, "Come to the beach")).toBe("On my way.");
  await g.rt.decideNow();
  expect(g.seen[0]!.heard).toMatchObject([{ text: "Come to the beach", fromHubId: 8, answered: "On my way." }]);
  expect(g.reports).toEqual(["Stan wants the breakfast times."]);
});

it("keeps team details out of its log, its memory and its thoughts", async () => {
  const state = new HostState(), g = gunther({ state, answer: () => ({ text: "Closed dinner at 19:00", act: true, teamOnly: true }) });
  expect(await g.ask(STAN, "What's on?")).toContain("Closed dinner");
  await g.rt.decideNow();
  expect(JSON.stringify([g.rt.activity, state.agent(7, 50), g.seen, await g.rt.status()])).not.toContain("Closed dinner");
});

it("keeps private messages out of what it thinks about in public", async () => {
  const g = gunther();
  await g.ask(STAN, "Between us: I may sell my villa");
  await g.rt.decideNow();
  expect(JSON.stringify(g.seen)).not.toContain("villa");
});

it("still answers, by thinking, when Zeke can't answer directly", async () => {
  const g = gunther({ answer: () => null, decide: () => [{ do: "say", text: "Hello Stan" }] });
  const reply = g.ask(STAN, "Hi");
  await new Promise((r) => setTimeout(r, 20));
  await g.rt.decideNow();
  expect(await reply).toBe("Hello Stan");
});

it("keeps two fifths of the day's thinking for people, whatever other agents want", async () => {
  const g = gunther();
  for (let i = 0; i < 10; i++) { await g.ask(AERA, `Line ${i}`); await g.rt.decideNow(); }
  expect(g.seen).toHaveLength(4); // 32,000 of 50,000
  expect(g.rt.paused).toBeNull();
  for (let i = 0; i < 5; i++) expect(await g.ask(STAN, `Q${i}`)).toBe(`Answer to: Q${i}`);
  expect(await g.ask(STAN, "One more")).toMatch(/resting until midnight UTC/);
});

it("remembers people across a restart, for a week", () => {
  let now = 0;
  const a = new Chats(() => now);
  for (let i = 0; i < 20; i++) a.add(8, "Stan", "them", `${i}`);
  const b = new Chats(() => now, JSON.parse(JSON.stringify(a.save())));
  expect(b.with(8)).toHaveLength(CHAT.lines);
  now = CHAT.keptMs;
  expect(b.with(8)).toEqual([]);
});

it("reads Zeke's answer, and treats one that doesn't say as for the team only", async () => {
  const reply = (status: number, body: unknown) => new ZekeBrain("https://z", "t", (async () => new Response(JSON.stringify(body), { status })) as typeof fetch).answer({} as Question);
  expect(await reply(200, { text: " Hi ", act: true, tellOwner: "x", teamOnly: false, usage: { tokens: 9 } })).toEqual({ text: "Hi", act: true, tellOwner: "x", teamOnly: false, tokens: 9 });
  expect((await reply(200, { text: "Hi" }))!.teamOnly).toBe(true);
  expect(await reply(200, { text: null })).toBeNull();
  expect(await reply(404, {})).toBeNull();
});
