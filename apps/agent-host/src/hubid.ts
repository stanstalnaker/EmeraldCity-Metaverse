/**
 * agent-host's server-to-server access to HubID for agents in the city (docs/AGENT-BRIEFS.md):
 * which agents their owners have put in the city, a session token for each agent's own
 * sub-profile, the owner's messages for it, and where its reports, memories and leads are kept.
 * Also the agent's real-Ven wallet (docs/AGENT-AUTONOMY.md): paying, the owner's approvals,
 * thinking charges, payments it received, and proposing a property to its owner.
 *
 * HubID answers `{status: "success", data}`, or `{status: "error", error_code, errors: [message]}`;
 * errors surface as CityHostError with the HTTP status, the code and the message.
 *
 *   HUBID_API_URL=https://id.hubculture.com
 *   CITY_AGENT_HOST_SECRET=…   the same value as HubID's CITY_AGENT_HOST_SECRET (server only)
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

/** The agent's real-Ven wallet in HubID (city routes, agent-host secret). */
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

export interface Received {
  txn_id: string | number;
  from: number;
  from_name: string;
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

/** Spending and selling with real Ven (HubID city routes). */
export interface SpendHost {
  pay(agentId: number, p: { to: number; amount: number; memo: string; idempotencyKey: string }): Promise<PayResult>;
  approval(agentId: number, approvalId: string): Promise<Approval>;
  thinking(agentId: number, p: { tokens: number; amount: number; idempotencyKey: string }): Promise<{ status: string; txn_id: string | number; balance?: number }>;
  wallet(agentId: number): Promise<Wallet>;
  received(agentId: number, txnId: string): Promise<Received>;
  proposeProperty(agentId: number, listingId: number, note: string): Promise<PropertyProposal>;
  listings(limit?: number): Promise<PublicListing[]>;
}

/** A refusal or failure from HubID: `status` 0 means no answer (network, timeout). */
export class CityHostError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null) {
    super(message);
    this.name = "CityHostError";
  }
}

export class HubIdCityHost implements CityHost, SpendHost {
  constructor(private readonly apiUrl: string, private readonly secret: string, private readonly fetchImpl: typeof fetch = fetch) {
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
    return this.call<PayResult>("POST", `/mandala/city/agents/${agentId}/pay`, { to: p.to, amount: p.amount, memo: p.memo, idempotency_key: p.idempotencyKey });
  }

  approval(agentId: number, approvalId: string) {
    return this.call<Approval>("GET", `/mandala/city/agents/${agentId}/approvals/${encodeURIComponent(approvalId)}`);
  }

  thinking(agentId: number, p: { tokens: number; amount: number; idempotencyKey: string }) {
    return this.call<{ status: string; txn_id: string | number; balance?: number }>("POST", `/mandala/city/agents/${agentId}/thinking`, { tokens: p.tokens, amount: p.amount, idempotency_key: p.idempotencyKey });
  }

  wallet(agentId: number) {
    return this.call<Wallet>("GET", `/mandala/city/agents/${agentId}/wallet`);
  }

  received(agentId: number, txnId: string) {
    return this.call<Received>("GET", `/mandala/city/agents/${agentId}/received/${encodeURIComponent(txnId)}`);
  }

  proposeProperty(agentId: number, listingId: number, note: string) {
    return this.call<PropertyProposal>("POST", `/mandala/city/agents/${agentId}/property-proposals`, { listing_id: listingId, note: note.slice(0, 500) });
  }

  /** Public: the active property listings (no secret sent). */
  async listings(limit = 20) {
    const d = await this.call<{ items?: PublicListing[] } | PublicListing[]>("GET", `/listings?limit=${limit}`, undefined, false);
    return (Array.isArray(d) ? d : d?.items ?? []).filter((l) => !l.status || l.status === "active");
  }

  private async call<T>(method: string, path: string, body?: unknown, withSecret = true): Promise<T> {
    const where = `HubID ${method} ${path.split("?")[0]}`;
    let r: Response;
    try {
      r = await this.fetchImpl(`${this.apiUrl.replace(/\/$/, "")}${path}`, {
        method,
        headers: { Accept: "application/json", ...(withSecret ? { "X-Agent-Host-Secret": this.secret } : {}), ...(body ? { "Content-Type": "application/json" } : {}) },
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
