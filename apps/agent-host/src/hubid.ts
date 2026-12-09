/**
 * agent-host's server-to-server access to HubID for agents in the city (docs/AGENT-BRIEFS.md):
 * which agents their owners have put in the city, a session token for each agent's own
 * sub-profile, the owner's messages for it, and where its reports, memories and leads are kept.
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

export class HubIdCityHost implements CityHost {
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

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.fetchImpl(`${this.apiUrl.replace(/\/$/, "")}${path}`, {
      method,
      headers: { Accept: "application/json", "X-Agent-Host-Secret": this.secret, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) throw new Error(`HubID ${method} ${path.split("?")[0]}: ${r.status}`);
    const j = (await r.json()) as { data?: T };
    return (j.data ?? (j as unknown)) as T;
  }
}
