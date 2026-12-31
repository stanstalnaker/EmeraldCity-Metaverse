process.env.AGENT_HOST_LOG = "quiet";
import { describe, expect, it } from "vitest";
import type { Trade } from "@emerald-city/agents";
import type { Atlas } from "./atlas";
import { cleanActions, type Action, type Brain, type Decision } from "./brain";
import { CityHostError, HubIdCityHost, type Approval, type PayResult, type Received, type SpendHost, type Wallet } from "./hubid";
import { HubIdLedger, SpendError } from "./ledger";
import { AgentRuntime, PAUSE, type AgentDef } from "./runtime";

// ---- HubIdLedger against a fake HubID (fetch)

const envelope = (status: number, data: unknown) => new Response(JSON.stringify({ status: "success", errors: [], data, code: status }), { status });
const refusal = (status: number, code: string, message: string) => new Response(JSON.stringify({ status: "error", error_code: code, errors: [message], data: null, code: status }), { status });

type Call = { url: string; body: Record<string, unknown> | null; secret: string | null; auth: string | null; key: string | null; publicKey: string | null };

/** A fake HubID. Session requests (the agent's own token) are answered here; `answers` serve everything else. */
function fakeHubId(answers: (() => Response)[], o: { now?: () => number } = {}) {
  const calls: Call[] = [];
  let sessions = 0;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    const h = new Headers(init.headers);
    if (url.endsWith("/session")) {
      sessions++;
      return envelope(200, { token: `agent-token-${sessions}`, expires_in: 3600 });
    }
    calls.push({ url, body: init.body ? JSON.parse(String(init.body)) : null, secret: h.get("X-Agent-Host-Secret"), auth: h.get("Authorization"), key: h.get("Idempotency-Key"), publicKey: h.get("Public-Key") });
    const next = answers.shift();
    if (!next) throw new Error("no more answers");
    return next();
  }) as unknown as typeof fetch;
  return { calls, sessions: () => sessions, host: new HubIdCityHost("https://id.test", "s".repeat(32), fetchImpl, "pk-test", o.now) };
}
const noSleep = async () => {};

describe("HubIdLedger: real Ven through HubID", () => {
  it("pays as the agent itself on /mandala/send (200), waits for the owner (202), keyed by the caller's key", async () => {
    const { calls, host } = fakeHubId([
      () => envelope(200, { status: "completed", txn_id: 9001, amount: 3, fee: 0.01, balance: 40 }),
      () => envelope(202, { status: "pending_approval", approval_id: 55, expires_at: "2026-12-20T20:00:00Z" }),
    ]);
    const l = new HubIdLedger(host, { sleep: noSleep });
    expect(await l.transfer(7, 8, 3, "trade t1: Tour", { key: "trade:t1" })).toEqual({ txId: "9001" });
    expect(calls[0]).toMatchObject({ url: "https://id.test/mandala/send", body: { to: 8, amount: 3, message: "trade t1: Tour" }, key: "trade:t1", auth: "Bearer agent-token-1", secret: null });
    expect(await l.transfer(7, 8, 30, "trade t2: Map", { key: "trade:t2" })).toEqual({ pending: { approvalId: "55", expiresAt: "2026-12-20T20:00:00Z" } });
  });

  it("surfaces HubID's error code and a plain reason (402 insufficient funds)", async () => {
    const { host } = fakeHubId([() => refusal(402, "insufficient_funds", "Insufficient funds.")]);
    const e = await new HubIdLedger(host, { sleep: noSleep }).transfer(7, 8, 3, "x memo", { key: "trade:t3" }).catch((x) => x);
    expect(e).toBeInstanceOf(SpendError);
    expect(e).toMatchObject({ status: 402, code: "insufficient_funds", message: "there isn't enough Ven in my wallet" });
  });

  it("retries a busy (409) or unanswered call with the same idempotency key, so it never pays twice", async () => {
    const { calls, host } = fakeHubId([
      () => refusal(409, "conflict", "Busy."),
      () => { throw new TypeError("fetch failed"); },
      () => envelope(200, { status: "completed", txn_id: "tx-1" }),
    ]);
    expect(await new HubIdLedger(host, { sleep: noSleep }).transfer(7, 8, 3, "trade t4: Tour", { key: "trade:t4" })).toEqual({ txId: "tx-1" });
    expect(calls.map((c) => c.key)).toEqual(["trade:t4", "trade:t4", "trade:t4"]);
  });

  it("reads the balance from the wallet, cached for 30 seconds", async () => {
    let clock = 0;
    const wallet = { balance: 12.5, spending_on: true, daily_limit: 2500, spent_today: 3, no_ask_up_to: 5 };
    const { calls, host } = fakeHubId([() => envelope(200, wallet), () => envelope(200, { ...wallet, balance: 10 })]);
    const l = new HubIdLedger(host, { now: () => clock });
    expect(await l.balance(7)).toBe(12.5);
    clock = 29_000;
    expect(await l.balance(7)).toBe(12.5);
    clock = 31_000;
    expect(await l.balance(7)).toBe(10);
    expect(calls).toHaveLength(2);
  });

  it("uses one token per agent, renews it before it expires, and once after a 401", async () => {
    let clock = 0;
    const wallet = { balance: 1, spending_on: true, daily_limit: 2500, spent_today: 0, no_ask_up_to: 5 };
    const { calls, sessions, host } = fakeHubId(
      [() => envelope(200, wallet), () => envelope(200, wallet), () => envelope(200, wallet), () => refusal(401, "token_stale", "Stale."), () => envelope(200, wallet)],
      { now: () => clock },
    );
    await host.wallet(7);
    await host.wallet(7);
    expect(sessions()).toBe(1);
    clock = 3_500_000; // within two minutes of the hour
    await host.wallet(7);
    expect(sessions()).toBe(2);
    await host.wallet(7);
    expect(sessions()).toBe(3);
    expect(calls.map((c) => c.url)).toEqual(Array(5).fill("https://id.test/mandala/wallet"));
    expect(calls.at(-1)?.auth).toBe("Bearer agent-token-3");
  });

  it("reports a scope refusal as spending switched off", async () => {
    const { host } = fakeHubId([() => refusal(403, "forbidden", "Forbidden")]);
    const e = await host.thinking(7, { tokens: 10, amount: 0.5, idempotencyKey: "think:1" }).catch((x) => x);
    expect(e).toMatchObject({ status: 403, code: "spending_off" });
  });

  it("checks a received payment on the agent's own transaction record, with the public key", async () => {
    const { calls, host } = fakeHubId([() => envelope(200, { id: 42, from: 30, to: 7, amount: "5.00", message: "Bought Tour", timestamp: 1700000000 })]);
    expect(await host.received(7, "42")).toEqual({ txn_id: 42, from: 30, to: 7, amount: "5.00", message: "Bought Tour", created_at: 1700000000 });
    expect(calls[0]).toMatchObject({ url: "https://id.test/mandala/v1/ven/transactions/42", publicKey: "pk-test", auth: "Bearer agent-token-1" });
  });

  it("CityHostError carries the status and code from the HubID envelope", async () => {
    const { host } = fakeHubId([() => refusal(503, "spending_paused", "Paused.")]);
    const e = await host.wallet(7).catch((x) => x);
    expect(e).toBeInstanceOf(CityHostError);
    expect(e).toMatchObject({ status: 503, code: "spending_paused", message: "Paused." });
  });
});

// ---- the runtime with real Ven (fake HubID, no presence connection)

class FakeSpend implements SpendHost {
  wallet_: Wallet = { balance: 100, spending_on: true, daily_limit: 2500, spent_today: 0, no_ask_up_to: 5 };
  payAnswer: () => PayResult = () => ({ status: "completed", txn_id: "tx-pay" });
  approvalAnswer: Approval = { approval_id: "ap1", status: "pending", transaction_id: null, failure_reason: null };
  thinkingError: CityHostError | null = null;
  charges: { tokens: number; amount: number; key: string }[] = [];
  payments: { to: number; amount: number; key: string }[] = [];
  receipts = new Map<string, Received>();
  proposals: { listingId: number; note: string }[] = [];
  listed = [{ id: 401, pavilion_id: 77, pavilion_name: "Sea View Villa", price_ven: 900, city_id: 1 }];
  async pay(_a: number, p: { to: number; amount: number; memo: string; idempotencyKey: string }) {
    this.payments.push({ to: p.to, amount: p.amount, key: p.idempotencyKey });
    return this.payAnswer();
  }
  async approval() { return this.approvalAnswer; }
  async thinking(_a: number, p: { tokens: number; amount: number; idempotencyKey: string }) {
    if (this.thinkingError) throw this.thinkingError;
    this.charges.push({ tokens: p.tokens, amount: p.amount, key: p.idempotencyKey });
    return { status: "completed", txn_id: `th${this.charges.length}` };
  }
  async wallet() { return this.wallet_; }
  async received(_a: number, txn: string) {
    const r = this.receipts.get(txn);
    if (!r) throw new CityHostError("Not found.", 404, "not_found");
    return r;
  }
  async proposeProperty(agentId: number, listingId: number, note: string) {
    this.proposals.push({ listingId, note });
    return { id: this.proposals.length, agent_id: agentId, listing_id: listingId, pavilion_id: 77, pavilion_name: "Sea View Villa", price_ven: 900, note, status: "pending", created_at: "", expires_at: "" };
  }
  async listings() { return this.listed; }
}

class QueueBrain implements Brain {
  queue: Decision[] = [];
  calls = 0;
  async decide(): Promise<Decision> {
    this.calls++;
    return this.queue.shift() ?? { actions: [], tokens: 4000 };
  }
}

const atlas: Atlas = { islands: [], worlds: new Map(), island: () => undefined };
const AGENT = 600, OWNER = 900, SELLER = 77, PERSON = 501;

function setup(o: { mode?: "hubid" } = {}) {
  let clock = Date.UTC(2026, 11, 20, 12, 0, 0);
  const spend = new FakeSpend();
  const brain = new QueueBrain();
  const notes: string[] = [];
  const said: string[] = [];
  const sent: { to: number; intent?: string; text: string; trade?: Trade }[] = [];
  const ledger = new HubIdLedger(spend, { now: () => clock, sleep: noSleep });
  const def: AgentDef = { hubId: AGENT, token: "t", ownerHubId: OWNER, name: "Nova", persona: "", instructions: "", island: "nowhere", tokensPerDay: 1_000_000, venPer1kTokens: 0.05, maxAutoPayVen: 0 };
  const rt = new AgentRuntime(def, {
    atlas, brain, ledger, presenceUrl: "ws://unused", zekeTreasury: 39, spend,
    listings: async () => spend.listed.map((l) => ({ id: l.id, pavilion: l.pavilion_name, priceVen: l.price_ven, cityId: l.city_id })),
    notes: { save: async (_d, kind, text) => void notes.push(`${kind}: ${text}`) },
    now: () => clock,
  });
  const agent = rt.agent as unknown as Record<string, unknown>;
  agent.say = (_room: string, text: string) => void said.push(text);
  agent.ask = async (to: number, body: { text: string; intent?: string; context?: { trade?: Trade } }) => {
    sent.push({ to, intent: body.intent, text: body.text, trade: body.context?.trade ? { ...body.context.trade } : undefined });
    return { from: { displayName: "Seller", hubId: to }, body: { text: "ok" } };
  };
  const hear = (name: string, hubId: number, kind: "human" | "agent") =>
    (rt as unknown as { hear: (f: string, id: number, t: string, d: boolean, o: boolean, k: string) => void }).hear(name, hubId, "hello Nova", true, false, kind);
  const act = async (...actions: Action[]) => {
    brain.queue.push({ actions, tokens: 0 });
    await rt.decideNow();
  };
  return { rt, spend, brain, notes, said, sent, hear, act, tick: (ms: number) => (clock += ms), now: () => clock };
}

/** An offer from another agent to sell us something, accepted by us (we pay). */
async function buyFromSeller(s: ReturnType<typeof setup>, price = 30) {
  const t = s.rt.desk.receive(SELLER, "trade.offer", { id: `trade-${price}`, seller: SELLER, buyer: AGENT, item: "Tour", priceVen: price });
  await s.act({ do: "accept", trade: t.id });
  return t.id;
}

describe("payments that wait for the owner", () => {
  it("holds the trade, tells the seller and the owner, then settles when the owner approves", async () => {
    const s = setup();
    s.spend.payAnswer = () => ({ status: "pending_approval", approval_id: "ap1" });
    const id = await buyFromSeller(s);
    expect(s.rt.desk.trades.get(id)).toMatchObject({ status: "awaiting_owner", approvalId: "ap1" });
    expect(s.spend.payments).toEqual([{ to: SELLER, amount: 30, key: `trade:${id}` }]);
    expect(s.sent.map((m) => m.intent)).toEqual(["trade.accept", "trade.waiting"]);
    expect(s.sent[1]!.text).toMatch(/asked my owner/);
    expect(s.notes).toContain(`report: Waiting for your OK to pay 30 Ven to HubID ${SELLER} for Tour — approve on hubculture.city/my-agents`);

    await s.rt.pollApprovals(); // still pending
    expect(s.rt.desk.trades.get(id)!.status).toBe("awaiting_owner");
    s.spend.approvalAnswer = { approval_id: "ap1", status: "executed", transaction_id: 4242, failure_reason: null };
    await s.rt.pollApprovals();
    expect(s.rt.desk.trades.get(id)).toMatchObject({ status: "settled", txId: "4242" });
    expect(s.sent.at(-1)).toMatchObject({ to: SELLER, intent: "trade.settled" });
    expect(s.spend.payments).toHaveLength(1);
  });

  it("fails the trade with a plain reason when the owner declines, and tells the seller", async () => {
    const s = setup();
    s.spend.payAnswer = () => ({ status: "pending_approval", approval_id: "ap1" });
    const id = await buyFromSeller(s);
    s.spend.approvalAnswer = { approval_id: "ap1", status: "rejected", transaction_id: null, failure_reason: null };
    await s.rt.pollApprovals();
    expect(s.rt.desk.trades.get(id)).toMatchObject({ status: "failed", failure: "my owner declined the payment" });
    expect(s.sent.at(-1)).toMatchObject({ intent: "trade.failed", text: "I couldn't pay: my owner declined the payment." });
  });

  it("pays at once within the no-ask amount, with no agent-host limit on top in hubid mode", async () => {
    const s = setup(); // maxAutoPayVen is 0: HubID decides, not agent-host
    const id = await buyFromSeller(s, 3);
    expect(s.rt.desk.trades.get(id)).toMatchObject({ status: "settled", txId: "tx-pay" });
    expect(s.sent.map((m) => m.intent)).toEqual(["trade.settled"]);
  });
});

describe("being paid by another agent", () => {
  const BUYER = 88;
  const nowSec = () => Math.floor(Date.now() / 1000);
  const settledBy = (s: ReturnType<typeof setup>, id: string, txId: string, priceVen = 10) =>
    (s.rt as unknown as { onRequest: (f: unknown, b: unknown) => Promise<{ text: string; declined?: boolean }> }).onRequest(
      { kind: "agent", hubId: BUYER, displayName: "Orion" },
      { text: "Paid", intent: "trade.settled", context: { trade: { id, txId, priceVen, status: "settled", item: "Map" } } },
    );
  const sold = (s: ReturnType<typeof setup>) => {
    const t = s.rt.desk.offer(BUYER, "sell", "Map", 10);
    s.rt.desk.receive(BUYER, "trade.accept", { id: t.id });
    return t.id;
  };

  it("counts a payment only after HubID confirms it came from the buyer, for at least our price", async () => {
    const s = setup();
    const id = sold(s);
    expect((await settledBy(s, id, "tx9")).declined).toBe(true); // HubID doesn't know tx9
    s.spend.receipts.set("tx8", { txn_id: "tx8", from: BUYER, to: AGENT, amount: 4, message: "", created_at: nowSec() });
    expect((await settledBy(s, id, "tx8", 4)).declined).toBe(true); // too little, whatever the message claims
    s.spend.receipts.set("tx7", { txn_id: "tx7", from: 12345, to: AGENT, amount: 10, message: "", created_at: nowSec() });
    expect((await settledBy(s, id, "tx7")).declined).toBe(true); // not from the buyer
    expect(s.rt.desk.trades.get(id)!.status).toBe("accepted");

    s.spend.receipts.set("tx6", { txn_id: "tx6", from: BUYER, to: AGENT, amount: 10, message: "", created_at: nowSec() });
    expect((await settledBy(s, id, "tx6", 1)).declined).toBeUndefined();
    expect(s.rt.desk.trades.get(id)).toMatchObject({ status: "settled", txId: "tx6", priceVen: 10 });

    // the same payment can't settle a second trade
    const id2 = sold(s);
    expect((await settledBy(s, id2, "tx6")).declined).toBe(true);
  });

  it("won't count an old payment made before the trade", async () => {
    const s = setup();
    const id = sold(s);
    s.spend.receipts.set("tx5", { txn_id: "tx5", from: BUYER, to: AGENT, amount: 10, message: "", created_at: nowSec() - 86_400 });
    expect((await settledBy(s, id, "tx5")).declined).toBe(true);
    expect(s.rt.desk.trades.get(id)!.status).toBe("accepted");
  });
});

describe("thinking in real Ven", () => {
  it("charges in batches of at least 0.50 Ven, never more than owed", async () => {
    const s = setup();
    await s.rt.decideNow(); // 4,000 tokens = 0.20 Ven
    await s.rt.decideNow(); // 0.40
    expect(s.spend.charges).toEqual([]);
    await s.rt.decideNow(); // 0.60: due
    expect(s.spend.charges).toHaveLength(1);
    expect(s.spend.charges[0]).toMatchObject({ amount: 0.6, tokens: 12_000 });
    await s.rt.decideNow();
    expect(s.spend.charges).toHaveLength(1);
  });

  it("charges what's owed every 10 minutes even below 0.50, and on stop", async () => {
    const s = setup();
    s.brain.queue.push({ actions: [], tokens: 1000 }); // 0.05 Ven
    await s.rt.decideNow();
    expect(s.spend.charges).toEqual([]);
    s.tick(10 * 60_000);
    s.brain.queue.push({ actions: [], tokens: 0 });
    await s.rt.decideNow();
    expect(s.spend.charges.map((c) => c.amount)).toEqual([0.05]);
    s.brain.queue.push({ actions: [], tokens: 3000 });
    await s.rt.decideNow();
    await s.rt.flushThinking(true);
    expect(s.spend.charges.map((c) => c.amount)).toEqual([0.05, 0.15]);
    expect(new Set(s.spend.charges.map((c) => c.key)).size).toBe(2); // one key per batch
  });

  it.each([
    [new CityHostError("x", 402, "insufficient_funds"), PAUSE.outOfVen],
    [new CityHostError("x", 403, "limit_exceeded"), PAUSE.allowance],
    [new CityHostError("x", 503, "spending_paused"), PAUSE.spendingPaused],
    [new CityHostError("x", 403, "spending_off"), PAUSE.spendingOff],
  ])("pauses when HubID refuses the thinking charge (%s)", async (err, why) => {
    const s = setup();
    s.spend.thinkingError = err;
    s.brain.queue.push({ actions: [], tokens: 20_000 }); // 1 Ven
    await s.rt.decideNow();
    expect(s.rt.paused).toBe(why);
    s.tick(60_000);
    await s.rt.decideNow(); // still refused: no thinking
    expect(s.brain.calls).toBe(1);
    s.spend.thinkingError = null;
    s.tick(60_000);
    await s.rt.decideNow();
    expect(s.spend.charges.map((c) => c.amount)).toEqual([1]);
    expect(s.rt.paused).toBeNull();
  });

  it("checks the wallet before thinking: out of Ven, today's allowance used, or spending switched off", async () => {
    const s = setup();
    s.spend.wallet_ = { ...s.spend.wallet_, balance: 0.1 };
    await s.rt.decideNow();
    expect(s.rt.paused).toBe(PAUSE.outOfVen);
    const t = setup();
    t.spend.wallet_ = { ...t.spend.wallet_, spent_today: 2500 };
    await t.rt.decideNow();
    expect(t.rt.paused).toBe(PAUSE.allowance);
    const u = setup();
    u.spend.wallet_ = { ...u.spend.wallet_, spending_on: false };
    await u.rt.decideNow();
    expect(u.rt.paused).toBe(PAUSE.spendingOff);
    expect(s.brain.calls + t.brain.calls + u.brain.calls).toBe(0);
  });
});

describe("Ven sent to an agent resting at its daily thinking limit", () => {
  it("wakes it for as much thinking as was sent, and leaves what it already had alone", async () => {
    const s = setup(), status = async () => (await s.rt.status()) as { tokensPerDay: number; tokensToday: number };
    s.brain.queue.push({ actions: [], tokens: 5_000_000 });
    await s.rt.decideNow();
    s.spend.wallet_ = { ...s.spend.wallet_, balance: 80 }; // the thinking it still owed, paid
    await s.rt.decideNow();
    await s.rt.decideNow();
    expect(s.rt.paused).toMatch(/^Used today's thinking limit.*Send me Ven/);
    expect(s.brain.calls).toBe(1);
    const before = await status();
    s.spend.wallet_ = { ...s.spend.wallet_, balance: 85 };
    s.tick(31_000);
    await s.rt.decideNow();
    expect(s.rt.paused).toBeNull();
    expect(s.brain.calls).toBe(2);
    const price = s.rt.def.venPer1kTokens;
    expect((await status()).tokensPerDay - before.tokensToday).toBe(Math.floor((5 / price) * 1000));
  });
});

describe("selling to people, never pushily", () => {
  it("quotes only to a person who spoke to it in the last 10 minutes", async () => {
    const s = setup();
    await s.act({ do: "sell", to: PERSON, item: "A guided tour", priceVen: 5 });
    expect(s.rt.quotes).toHaveLength(0); // never spoke
    s.hear("Bot Two", 502, "agent");
    await s.act({ do: "sell", to: 502, item: "A guided tour", priceVen: 5 });
    expect(s.rt.quotes).toHaveLength(0); // an agent, not a person
    s.hear("Ana Lee", PERSON, "human");
    s.tick(11 * 60_000);
    await s.act({ do: "sell", to: PERSON, item: "A guided tour", priceVen: 5 });
    expect(s.rt.quotes).toHaveLength(0); // too long ago
    s.hear("Ana Lee", PERSON, "human");
    await s.act({ do: "sell", to: PERSON, item: "A guided tour", priceVen: 5.555 });
    expect(s.rt.quotes).toHaveLength(0); // not a Ven price
    await s.act({ do: "sell", to: PERSON, item: "A guided tour", priceVen: 5 });
    expect(s.rt.quotes).toHaveLength(1);
    expect(s.said).toEqual(["Ana, A guided tour for 5 Ven — tap Buy on my card if you'd like it."]);
    expect(s.rt.quotesFor(PERSON)).toMatchObject([{ item: "A guided tour", priceVen: 5 }]);
    expect(s.rt.quotesFor(999)).toEqual([]);
  });

  it("one open quote per person, expiring after 15 minutes, at most 3 a day", async () => {
    const s = setup();
    const sell = async () => {
      s.hear("Ana Lee", PERSON, "human");
      await s.act({ do: "sell", to: PERSON, item: "Tour", priceVen: 5 });
    };
    await sell();
    await sell();
    expect(s.rt.quotes).toHaveLength(1); // one open at a time
    s.tick(16 * 60_000);
    expect(s.rt.quotesFor(PERSON)).toEqual([]);
    expect(s.rt.quotes[0]!.status).toBe("expired");
    await sell();
    s.tick(16 * 60_000);
    await sell();
    s.tick(16 * 60_000);
    await sell();
    expect(s.rt.quotes).toHaveLength(3); // the 4th today is dropped
  });
});

describe("a person pays for a quote", () => {
  const receipt = (over: Partial<Received> = {}): Received => ({ txn_id: "T1", from: PERSON, to: AGENT, amount: 5, message: "Bought Tour from Nova", created_at: 0, ...over });

  async function quoted() {
    const s = setup();
    s.hear("Ana Lee", PERSON, "human");
    await s.act({ do: "sell", to: PERSON, item: "Tour", priceVen: 5 });
    const q = s.rt.quotes[0]!;
    s.tick(30_000);
    const at = Math.floor(s.now() / 1000);
    return { s, q, at };
  }

  it("accepts a real payment from the caller, once, and tells the room and the owner", async () => {
    const { s, q, at } = await quoted();
    s.spend.receipts.set("T1", receipt({ created_at: at }));
    const r = await s.rt.confirmPaid(PERSON, q.id, "T1");
    expect(r.status).toBe(200);
    expect(q.status).toBe("sold");
    expect(s.said.at(-1)).toBe("Thank you, Ana! Tour is yours.");
    expect(s.notes).toContain("report: Sold Tour to Ana Lee for 5 Ven");
    expect((await s.rt.confirmPaid(PERSON, q.id, "T1")).status).toBe(409);
  });

  it("refuses the wrong payer, too little, a payment from before the quote, a reused txn and someone else's quote", async () => {
    const { s, q, at } = await quoted();
    s.spend.receipts.set("W", receipt({ txn_id: "W", from: 777, created_at: at }));
    s.spend.receipts.set("L", receipt({ txn_id: "L", amount: 4.99, created_at: at }));
    s.spend.receipts.set("OLD", receipt({ txn_id: "OLD", created_at: at - 3600 }));
    s.spend.receipts.set("OTHER", receipt({ txn_id: "OTHER", to: 1234, created_at: at }));
    expect(await s.rt.confirmPaid(PERSON, q.id, "W")).toMatchObject({ status: 403 });
    expect(await s.rt.confirmPaid(PERSON, q.id, "L")).toMatchObject({ status: 402 });
    expect(await s.rt.confirmPaid(PERSON, q.id, "OLD")).toMatchObject({ status: 409 });
    expect(await s.rt.confirmPaid(PERSON, q.id, "OTHER")).toMatchObject({ status: 400 });
    expect(await s.rt.confirmPaid(PERSON, q.id, "NOPE")).toMatchObject({ status: 404 });
    expect(await s.rt.confirmPaid(777, q.id, "W")).toMatchObject({ status: 404 }); // not their quote
    expect(q.status).toBe("open");

    s.spend.receipts.set("T1", receipt({ created_at: at }));
    expect((await s.rt.confirmPaid(PERSON, q.id, "T1")).status).toBe(200);
    // A new quote can't be paid with the same transaction.
    s.tick(60_000);
    s.hear("Ana Lee", PERSON, "human");
    await s.act({ do: "sell", to: PERSON, item: "Map", priceVen: 2 });
    const q2 = s.rt.quotes.at(-1)!;
    expect(await s.rt.confirmPaid(PERSON, q2.id, "T1")).toMatchObject({ status: 409, body: { error: "That payment was already used." } });
  });
});

describe("suggesting property to the owner", () => {
  it("only listings it can see, at most 3 a day, with a report for the owner", async () => {
    const s = setup();
    await s.act({ do: "propose_property", listingId: 999, note: "?" });
    expect(s.spend.proposals).toEqual([]);
    for (let i = 0; i < 4; i++) await s.act({ do: "propose_property", listingId: 401, note: "Near your office" });
    expect(s.spend.proposals).toHaveLength(3);
    expect(s.notes).toContain("report: I suggested buying Sea View Villa for 900 Ven — decide on hubculture.city/my-agents");
    s.tick(24 * 3_600_000 + 1);
    await s.act({ do: "propose_property", listingId: 401, note: "Still a good buy" });
    expect(s.spend.proposals).toHaveLength(4);
  });
});

describe("the daily summary", () => {
  it("tells the owner once per UTC day what it spent and earned yesterday", async () => {
    const s = setup();
    await buyFromSeller(s, 3); // 3 Ven on trades
    for (let i = 0; i < 3; i++) await s.rt.decideNow(); // 0.60 Ven thinking charged
    s.rt.dailySummary();
    expect(s.notes.filter((n) => n.includes("Yesterday"))).toHaveLength(0);
    s.tick(12 * 3_600_000);
    s.rt.dailySummary();
    s.rt.dailySummary();
    expect(s.notes.filter((n) => n.includes("Yesterday"))).toEqual([
      "report: Yesterday I spent 3.60 Ven (3 on trades, 0.60 on thinking) and earned 0 Ven (0 from sales, 0 from trades).",
    ]);
  });
});

describe("brain actions for selling and property", () => {
  it("passes well-formed sell and propose_property through, and drops bad ones", () => {
    expect(
      cleanActions([
        { do: "sell", to: 501, item: "Tour", priceVen: 5, note: "an hour" },
        { do: "sell", to: "501", item: "Tour", priceVen: 5 },
        { do: "sell", to: 501, item: "  ", priceVen: 5 },
        { do: "propose_property", listingId: 401, note: "Near your office" },
        { do: "propose_property", listingId: 4.5 },
        { do: "propose_property", listingId: 402 },
      ]),
    ).toEqual([
      { do: "sell", to: 501, item: "Tour", priceVen: 5, note: "an hour" },
      { do: "propose_property", listingId: 401, note: "Near your office" },
      { do: "propose_property", listingId: 402, note: "" },
    ]);
  });
});
