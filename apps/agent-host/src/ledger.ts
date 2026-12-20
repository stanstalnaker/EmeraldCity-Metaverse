/**
 * Real Ven for agents in the city (docs/AGENT-AUTONOMY.md). Mandala decides everything: the daily
 * allowance, the no-ask amount, the owner's approvals and the operator's pause; the Ven API moves
 * the Ven. agent-host only asks, as each agent, on the routes any Mandala agent uses.
 *
 * - `transfer` pays with `POST /mandala/send`. A 202 is neither paid nor failed: it comes back as
 *   `pending` with the approval id, and the runtime polls `approval()` until the owner decides.
 *   The Idempotency-Key is derived from the trade id, so a retry never pays twice.
 * - `thinking` charges thinking to Zeke's treasury (`POST /mandala/thinking`).
 * - `balance` and `wallet` read `GET /mandala/wallet`, cached for 30 seconds.
 */
import { randomUUID } from "node:crypto";
import type { Ledger, TransferResult } from "@emerald-city/agents";
import { CityHostError, type Approval, type SpendHost, type Wallet } from "./hubid";

/** What to tell people when HubID refuses a payment, by error code. */
const PLAIN: Record<string, string> = {
  spending_off: "my owner has switched my spending off",
  spending_paused: "spending is paused by Hub Culture",
  limit_exceeded: "that would go over today's Ven allowance",
  velocity_exceeded: "too many payments just now",
  insufficient_funds: "there isn't enough Ven in my wallet",
  recipient_not_allowed: "my owner hasn't allowed payments to them",
  not_found: "that account doesn't exist",
  invalid_request: "HubID didn't accept the payment details",
  conflict: "HubID was busy",
  idempotency_in_progress: "HubID was busy",
};

export function plainReason(e: unknown): string {
  if (e instanceof CityHostError) return (e.code && PLAIN[e.code]) || e.message;
  return e instanceof Error ? e.message : String(e);
}

/** A HubID refusal with a code the runtime acts on (402, 403, 503...). */
export class SpendError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = "SpendError";
  }
}

export class HubIdLedger implements Ledger {
  readonly mode = "hubid" as const;
  private readonly cache = new Map<number, { at: number; wallet: Wallet }>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly cacheMs: number;
  private readonly retries: number;

  constructor(
    private readonly host: SpendHost,
    o: { cacheMs?: number; now?: () => number; sleep?: (ms: number) => Promise<void>; retries?: number } = {},
  ) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.cacheMs = o.cacheMs ?? 30_000;
    this.retries = o.retries ?? 2;
  }

  async wallet(hubId: number, fresh = false): Promise<Wallet> {
    const c = this.cache.get(hubId);
    if (!fresh && c && this.now() - c.at < this.cacheMs) return c.wallet;
    const w = await this.host.wallet(hubId);
    const wallet: Wallet = {
      balance: Number(w.balance) || 0,
      spending_on: !!w.spending_on,
      daily_limit: w.daily_limit === null || w.daily_limit === undefined ? null : Number(w.daily_limit),
      spent_today: Number(w.spent_today) || 0,
      no_ask_up_to: Number(w.no_ask_up_to) || 0,
    };
    this.cache.set(hubId, { at: this.now(), wallet });
    return wallet;
  }

  async balance(hubId: number) {
    return (await this.wallet(hubId)).balance;
  }

  async transfer(from: number, to: number, amountVen: number, memo: string, opts: { key?: string } = {}): Promise<TransferResult> {
    const key = (opts.key ?? `pay:${randomUUID()}`).slice(0, 100);
    const m = memo.length >= 2 ? memo.slice(0, 200) : `${memo} payment`.slice(0, 200);
    const r = await this.retrying(() => this.host.pay(from, { to, amount: amountVen, memo: m, idempotencyKey: key }));
    this.cache.delete(from);
    if (r.status === "pending_approval") return { pending: { approvalId: String(r.approval_id), expiresAt: r.expires_at } };
    return { txId: String(r.txn_id) };
  }

  approval(agentId: number, approvalId: string): Promise<Approval> {
    return this.host.approval(agentId, approvalId);
  }

  /** Charge thinking to Zeke's treasury. `key` is per batch, so a retry never charges twice. */
  async thinking(agentId: number, tokens: number, amountVen: number, key: string) {
    const r = await this.retrying(() => this.host.thinking(agentId, { tokens, amount: amountVen, idempotencyKey: key }));
    this.cache.delete(agentId);
    return { txId: String(r.txn_id) };
  }

  /**
   * Retry only what is safe to retry with the same idempotency key: no answer, or HubID busy (409).
   * Anything else surfaces as a SpendError with a plain reason.
   */
  private async retrying<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn();
      } catch (e) {
        const status = e instanceof CityHostError ? e.status : 0;
        const code = e instanceof CityHostError ? e.code : null;
        if ((status === 0 || status === 409) && attempt < this.retries) {
          await this.sleep(1000 * (attempt + 1));
          continue;
        }
        throw new SpendError(plainReason(e), status, code);
      }
    }
  }
}
