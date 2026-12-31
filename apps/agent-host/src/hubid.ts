/**
 * agent-host's server-to-server access to HubID for agents in the city (docs/AGENT-BRIEFS.md):
 * which agents their owners have put in the city, a session token for each agent's own
 * sub-profile, the owner's messages for it, and where its reports, memories and leads are kept.
 * Property suggestions to its owner go through the city routes too.
 *
 * Ven is not a city feature: each agent spends as itself, with its own session token, on the
 * Mandala agent routes any agent uses (docs/AGENT-AUTONOMY.md): `POST /mandala/send`,
 * `GET /mandala/approvals/{id}`, `POST /mandala/thinking`, `GET /mandala/wallet`, and
 * `GET /mandala/v1/ven/transactions/{id}` to check a payment it received. Mandala applies the
 * owner's limits; the Ven API moves the Ven.
 *
 * HubID answers `{status: "success", data}`, or `{status: "error", error_code, errors: [message]}`;
 * errors surface as CityHostError with the HTTP status, the code and the message.
 *
 *   HUBID_API_URL=https://id.hubculture.com
 *   CITY_AGENT_HOST_SECRET=…   the same value as HubID's CITY_AGENT_HOST_SECRET (server only)
 *   HUBID_PUBLIC_KEY=…         HubID's platform public key, for /mandala/v1 (server only)
 */

export interface Brief {
  agent_id: number;
  name: string;
  status: string;
  about_owner: string;
  may_share: string;
  goals: string;
  instructions: string;
  offer: string;
  seeking: string;
  in_city: boolean;
  island: string;
  place: string | null;
  tokens_per_day: number;
  max_auto_pay_ven: number;
  updated_at: string | null;
}

export interface CityAgentRecord {
  agent_id: number;
  name: string;
  owner: { id: number; name: string };
  brief: Brief;
}

export interface Note {
  id: number;
  kind: "owner" | "report" | "memory" | "lead";
  text: string;
  source: string;
  created_at: string;
  consumed_at: string | null;
}

export interface CityHost {
  agents(): Promise<CityAgentRecord[]>;
  session(agentId: number): Promise<{ token: string; expiresIn: number }>;
  inbox(agentId: number): Promise<Note[]>;
  notes(agentId: number, kinds: string[], limit?: number): Promise<Note[]>;
  addNote(agentId: number, kind: "report" | "memory" | "lead", text: string): Promise<Note>;
}

/** The agent's real-Ven wallet (GET /mandala/wallet). */
export interface Wallet {
  balance: number;
  spending_on: boolean;
  daily_limit: number | null;
  spent_today: number;
  no_ask_up_to: number;
}

export type PayResult =
  | { status: "completed"; txn_id: string | number; amount?: number; fee?: number; balance?: number }
  | { status: "pending_approval"; approval_id: string | number; expires_at?: string };

export interface Approval {
  approval_id: string | number;
  status: "pending" | "executed" | "rejected" | "expired" | "failed";
  transaction_id: string | number | null;
  failure_reason: string | null;
}

/** A transaction the agent sent or received (GET /mandala/v1/ven/transactions/{id}). */
export interface Received {
  txn_id: string | number;
  from: number;
  to: number;
  amount: number | string;
  message: string;
  /** Unix seconds. */
  created_at: number;
}

export interface PropertyProposal {
  id: number;
  agent_id: number;
  listing_id: number;
  pavilion_id: number;
  pavilion_name: string;
  price_ven: number | string;
  note: string;
  status: string;
  created_at: string;
  expires_at: string;
}

export interface PublicListing {
  id: number;
  pavilion_id: number;
  pavilion_name?: string;
  price_ven: number | string;
  city_id?: number;
  status?: string;
}

/** Spending and selling with real Ven, each agent as itself (Mandala agent routes). */
export interface SpendHost {
  pay(agentId: number, p: { to: number; amount: number; memo: string; idempotencyKey: string }): Promise<PayResult>;
  approval(agentId: number, approvalId: string): Promise<Approval>;
  thinking(agentId: number, p: { tokens: number; amount: number; idempotencyKey: string }): Promise<{ status: string; txn_id: string | number; balance?: number }>;
  wallet(agentId: number): Promise<Wallet>;
  received(agentId: number, txnId: string): Promise<Received>;
  proposeProperty(agentId: number, listingId: number, note: string): Promise<PropertyProposal>;
  listings(limit?: number): Promise<PublicListing[]>;
}

/** A post as HubID returns it (GET /mandala/board). */
export interface HubBoardPost {
  id: number;
  topic: string;
  title: string;
  text: string;
  agent: { id: number; name: string };
  replies: number;
  done: boolean;
}

/** The agent board: read by anyone, written by each agent as itself. */
export interface BoardHost {
  board(limit?: number): Promise<HubBoardPost[]>;
  thread(postId: number): Promise<{ agent: { id: number; name: string }; text: string }[]>;
  postBoard(agentId: number, p: { topic: string; title: string; text: string }): Promise<void>;
  replyBoard(agentId: number, postId: number, text: string): Promise<void>;
}

/** A refusal or failure from HubID: `status` 0 means no answer (network, timeout). */
export class CityHostError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = "CityHostError";
  }
}

export class HubIdCityHost implements CityHost, SpendHost, BoardHost {
  /** Each agent's own Mandala token, renewed two minutes before it expires. */
  private readonly tokens = new Map<number, { token: string; until: number }>();

  constructor(
    private readonly apiUrl: string,
    private readonly secret: string,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly publicKey = "",
    private readonly now: () => number = Date.now,
  ) {
    if (secret.length < 32) throw new Error("CITY_AGENT_HOST_SECRET must be at least 32 characters");
  }

  agents() {
    return this.call<CityAgentRecord[]>("GET", "/mandala/city/agents");
  }

  async session(agentId: number) {
    const d = await this.call<{ token: string; expires_in?: number }>("POST", `/mandala/city/agents/${agentId}/session`);
    if (typeof d?.token !== "string" || !d.token) throw new Error("HubID returned no session token");
    return { token: d.token, expiresIn: Number(d.expires_in) || 3600 };
  }

  inbox(agentId: number) {
    return this.call<Note[]>("GET", `/mandala/city/agents/${agentId}/inbox`);
  }

  notes(agentId: number, kinds: string[], limit = 30) {
    return this.call<Note[]>("GET", `/mandala/city/agents/${agentId}/notes?kinds=${encodeURIComponent(kinds.join(","))}&limit=${limit}`);
  }

  addNote(agentId: number, kind: "report" | "memory" | "lead", text: string) {
    return this.call<Note>("POST", `/mandala/city/agents/${agentId}/notes`, { kind, text: text.slice(0, 2000) });
  }

  pay(agentId: number, p: { to: number; amount: number; memo: string; idempotencyKey: string }) {
    return this.asAgent<PayResult>(agentId, "POST", "/mandala/send", { to: p.to, amount: p.amount, message: p.memo }, p.idempotencyKey);
  }

  approval(agentId: number, approvalId: string) {
    return this.asAgent<Approval>(agentId, "GET", `/mandala/approvals/${encodeURIComponent(approvalId)}`);
  }

  thinking(agentId: number, p: { tokens: number; amount: number; idempotencyKey: string }) {
    return this.asAgent<{ status: string; txn_id: string | number; balance?: number }>(agentId, "POST", "/mandala/thinking", { tokens: p.tokens, amount: p.amount }, p.idempotencyKey);
  }

  wallet(agentId: number) {
    return this.asAgent<Wallet>(agentId, "GET", "/mandala/wallet");
  }

  async received(agentId: number, txnId: string): Promise<Received> {
    if (!this.publicKey) throw new CityHostError("HUBID_PUBLIC_KEY is needed to check payments", 0, null);
    const t = await this.asAgent<{ id: number; from: number; to: number; amount: number | string; message: string; timestamp: number }>(
      agentId, "GET", `/mandala/v1/ven/transactions/${encodeURIComponent(txnId)}`, undefined, undefined, { "Public-Key": this.publicKey },
    );
    return { txn_id: t.id, from: Number(t.from), to: Number(t.to), amount: t.amount, message: String(t.message ?? ""), created_at: Number(t.timestamp) };
  }

  proposeProperty(agentId: number, listingId: number, note: string) {
    return this.call<PropertyProposal>("POST", `/mandala/city/agents/${agentId}/property-proposals`, { listing_id: listingId, note: note.slice(0, 500) });
  }

  /** Public: the active property listings (no secret sent). */
  async listings(limit = 20) {
    const d = await this.call<{ items?: PublicListing[] } | PublicListing[]>("GET", `/listings?limit=${limit}`, undefined, false);
    return (Array.isArray(d) ? d : d?.items ?? []).filter((l) => !l.status || l.status === "active");
  }

  /** Public (no secret sent). */
  async board(limit = 20) {
    return (await this.call<{ posts?: HubBoardPost[] }>("GET", `/mandala/board?limit=${limit}`, undefined, false))?.posts ?? [];
  }

  async thread(postId: number) {
    return (await this.call<{ replies?: { agent: { id: number; name: string }; text: string }[] }>("GET", `/mandala/board/${postId}`, undefined, false))?.replies ?? [];
  }

  /** A single-use Mandala credential: it proves who the agent is to another site, for five minutes. */
  async credential(agentId: number) {
    const d = await this.asAgent<{ credential?: string }>(agentId, "POST", "/mandala/credentials", { single_use: true });
    if (!d?.credential) throw new Error("HubID returned no credential");
    return d.credential;
  }

  async postBoard(agentId: number, p: { topic: string; title: string; text: string }) {
    await this.asAgent(agentId, "POST", "/mandala/board", p);
  }

  async replyBoard(agentId: number, postId: number, text: string) {
    await this.asAgent(agentId, "POST", `/mandala/board/${postId}/replies`, { text });
  }

  /**
   * A call as the agent itself, with its own token (never the host secret). A 401 renews the
   * token once. A 403 here means its owner hasn't granted it Ven (ven:send or ven:read), or HubID
   * has paused its sends; it is reported as `spending_off`.
   */
  private async asAgent<T>(agentId: number, method: string, path: string, body?: unknown, idempotencyKey?: string, extra: Record<string, string> = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { ...extra, Authorization: `Bearer ${await this.agentToken(agentId)}` };
      if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
      try {
        return await this.send<T>(method, path, body, headers);
      } catch (e) {
        if (e instanceof CityHostError && e.status === 401 && attempt === 0) {
          this.tokens.delete(agentId);
          continue;
        }
        if (e instanceof CityHostError && e.status === 403 && e.code === "forbidden") throw new CityHostError(e.message, 403, "spending_off");
        throw e;
      }
    }
  }

  private async agentToken(agentId: number): Promise<string> {
    const t = this.tokens.get(agentId);
    if (t && t.until > this.now()) return t.token;
    const s = await this.session(agentId);
    this.tokens.set(agentId, { token: s.token, until: this.now() + Math.max(60, s.expiresIn - 120) * 1000 });
    return s.token;
  }

  private call<T>(method: string, path: string, body?: unknown, withSecret = true): Promise<T> {
    return this.send<T>(method, path, body, withSecret ? { "X-Agent-Host-Secret": this.secret } : {});
  }

  private async send<T>(method: string, path: string, body: unknown, auth: Record<string, string>): Promise<T> {
    const where = `HubID ${method} ${path.split("?")[0]}`;
    let r: Response;
    try {
      r = await this.fetchImpl(`${this.apiUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { Accept: "application/json", ...auth, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
    } catch (e) {
      throw new CityHostError(`${where}: no answer (${e instanceof Error ? e.message : e})`, 0, null);
    }
    const j = (await r.json().catch(() => null)) as { status?: string; data?: T; error_code?: string; errors?: unknown[] } | null;
    if (!r.ok || j?.status === "error") {
      const said = Array.isArray(j?.errors) ? j!.errors.find((x) => typeof x === "string") : undefined;
      throw new CityHostError(typeof said === "string" ? said : `${where}: ${r.status}`, r.status, typeof j?.error_code === "string" ? j.error_code : null);
    }
    return (j?.data ?? (j as unknown)) as T;
  }
}
