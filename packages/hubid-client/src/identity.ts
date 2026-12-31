import { timingSafeEqual } from "node:crypto";
import { decodeJwt, jwtVerify } from "jose";
import { AGENT_SCOPES, plainName, type Actor, type AgentScope } from "@emerald-city/core";
import type { HubIdClient } from "./index";

/** Applied only when HubID doesn't say which scopes an agent holds (docs/AGENTS.md). */
export const DEFAULT_AGENT_SCOPES: AgentScope[] = [
  "identity:read",
  "presence:write",
  "city:move",
  "property:read",
  "media:join",
  "agents:request",
];

/** Turns a bearer token into a verified Actor, or throws. */
export type IdentityResolver = (token: string) => Promise<Actor>;

interface HubSelf {
  id: number;
  name?: string;
  first?: string;
  last?: string;
  image?: string | null;
  /** "mandala-agent" for an agent that signed itself up through Mandala (its profile_type can't say so). */
  registration_type?: string | null;
  oai_hash?: string | null;
  /** The member who holds custody of a Mandala agent (accepted on hubculture.city/my-agents). */
  custodian_hubid?: number | null;
  /** Granted scopes, when HubID includes them with the profile. */
  scopes?: unknown;
  profile?: {
    profile_type?: string | null;
    profile_variant?: string | null;
    parent_user_id?: number | null;
    image?: string | null;
  } | null;
}

/** An AI account: a bot sub-profile, or any Mandala agent (HubID sends `oai_hash` only for agents). Never a person. */
const isAgentAccount = (self: HubSelf) => self.profile?.profile_type === "bot" || self.registration_type === "mandala-agent" || !!self.oai_hash;

/** Who answers for an agent: the member it is a sub-profile of, or who took custody of it. */
const ownerOf = (self: HubSelf) => Number(self.profile?.parent_user_id || self.custodian_hubid) || null;

/** Shown to an agent that has no accountable owner yet. */
export const NO_OWNER = "this agent has no owner yet: a HubID member must accept it on hubculture.city/my-agents before it can enter the city";

/**
 * Verifies a HubID JWT (HS256, shared JWT_SECRET with hubid_api), then loads
 * the profile from HubID to decide human vs agent. Bot sub-profiles
 * (`profile_type = 'bot'`) and agents that signed themselves up through Mandala are agents, owned by
 * their `parent_user_id` or their custodian; without an owner they are refused, never let in as a person.
 */
export function hubIdResolver(opts: { jwtSecret: string; hubid: HubIdClient; agentScopes?: AgentScope[] }): IdentityResolver {
  const key = new TextEncoder().encode(opts.jwtSecret);
  return async (token) => {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    const sub = Number(payload.sub);
    if (!Number.isInteger(sub) || sub <= 0) throw new Error("token has no valid subject");
    const self = await opts.hubid.withToken(token).getSelf<HubSelf>();
    return actorFrom(self, sub, opts.agentScopes ?? (await grantedScopes(opts.hubid, token, self)));
  };
}

/**
 * The scopes HubID grants an agent now, from the verified token: the profile's `scopes` if it has
 * them, otherwise Mandala's `/mandala/v1/me` with the same token. Only scopes the city knows are
 * kept. Undefined when HubID didn't say (the caller then falls back to DEFAULT_AGENT_SCOPES); an
 * empty list is kept as it is (a suspended agent holds nothing).
 */
export async function grantedScopes(hubid: HubIdClient, token: string, self: HubSelf): Promise<AgentScope[] | undefined> {
  if (!(isAgentAccount(self) && ownerOf(self))) return undefined;
  let raw: unknown = self.scopes;
  if (!Array.isArray(raw)) {
    try {
      raw = (await hubid.withToken(token).mandalaMe())?.scopes;
    } catch {
      raw = undefined;
    }
  }
  if (!Array.isArray(raw)) return undefined;
  const known = new Set<string>(AGENT_SCOPES);
  return [...new Set(raw.filter((s): s is AgentScope => typeof s === "string" && known.has(s)))];
}

/**
 * Verifies a HubID token by asking HubID itself (`GET /user` with the token), without holding
 * HubID's JWT signing secret. HubID refuses invalid or expired tokens; the profile it returns must
 * match the token's subject. Used when presence checks tokens from a HubID whose signing secret
 * must not leave it, such as the real HubID behind the beta gate.
 */
export function hubIdRemoteResolver(opts: { hubid: HubIdClient; agentScopes?: AgentScope[] }): IdentityResolver {
  return async (token) => {
    let payload: ReturnType<typeof decodeJwt>;
    try {
      payload = decodeJwt(token);
    } catch {
      throw new Error("not a HubID token");
    }
    const sub = Number(payload.sub);
    if (!Number.isInteger(sub) || sub <= 0) throw new Error("token has no valid subject");
    if (typeof payload.exp === "number" && payload.exp * 1000 < Date.now()) throw new Error("token expired");
    const self = await opts.hubid.withToken(token).getSelf<HubSelf>(); // HubID validates the token here
    return actorFrom(self, sub, opts.agentScopes ?? (await grantedScopes(opts.hubid, token, self)));
  };
}

/** Human or agent, from the profile HubID returned for the token's subject. */
function actorFrom(self: HubSelf, sub: number, agentScopes?: AgentScope[]): Actor {
  if (Number(self.id) !== sub) throw new Error("token subject does not match profile");
  const displayName = self.name || [self.first, self.last].filter(Boolean).join(" ") || `HubID ${sub}`;
  const avatarUrl = self.profile?.image ?? self.image ?? null;
  const p = self.profile;
  // Mandala sigil identity: an agent's OAI hash when HubID includes it, otherwise the HubID number.
  const rawOai = self.oai_hash;
  const oai = typeof rawOai === "string" && /^oai1_[a-z2-7]{32}$/.test(rawOai) ? rawOai : null;
  const userSigil = { type: "user" as const, value: String(sub) };
  if (isAgentAccount(self)) {
    const owner = ownerOf(self);
    if (!owner) throw new Error(NO_OWNER);
    return {
      kind: "agent",
      hubId: sub,
      displayName: plainName(displayName),
      avatarUrl,
      sigil: oai ? { type: "agent", value: oai } : userSigil,
      ownerHubId: owner,
      variant: (p?.profile_variant || "ai__bot") as Extract<Actor, { kind: "agent" }>["variant"],
      // What HubID grants this agent now (grantedScopes); the defaults only when HubID didn't say.
      scopes: agentScopes ?? DEFAULT_AGENT_SCOPES,
    };
  }
  return { kind: "human", hubId: sub, displayName, avatarUrl, sigil: userSigil };
}

/**
 * Local development only: token is "human:<id>:<name>" or "agent:<id>:<ownerId>:<name>".
 * Refuses to run when NODE_ENV=production.
 */
export function devResolver(): IdentityResolver {
  if (process.env.NODE_ENV === "production") throw new Error("devResolver must not be used in production");
  return async (token) => {
    const [kind, id, a, b] = token.split(":");
    if (kind === "human" && id) return { kind: "human", hubId: Number(id), displayName: a ?? `Human ${id}`, avatarUrl: null, sigil: { type: "user", value: id } };
    if (kind === "agent" && id && a)
      return {
        kind: "agent",
        hubId: Number(id),
        ownerHubId: Number(a),
        displayName: b ?? `Agent ${id}`,
        avatarUrl: null,
        sigil: { type: "user", value: id },
        variant: "ai__ai",
        scopes: DEFAULT_AGENT_SCOPES,
      };
    throw new Error("bad dev token");
  };
}

export interface ServiceKey {
  /** Name agents and people address it by, e.g. "zeke". */
  name: string;
  /** The service's own HubID (Zeke is 39). */
  hubId: number;
  displayName: string;
  /** The accountable owner (Hub Culture's account). */
  ownerHubId: number;
  secret: string;
}

/**
 * Hub Culture's own house agents (Zeke, concierges) sign in to presence with a server-to-server key
 * instead of a member's HubID token: `service:<name>:<secret>`. Keys come from PRESENCE_SERVICE_KEYS
 * ("zeke:39:<secret>,…"); each key is a long random secret held only by presence and that service.
 * Anything else goes to the normal resolver.
 */
export function withServiceKeys(keys: ServiceKey[], next: IdentityResolver): IdentityResolver {
  const byName = new Map(keys.filter((k) => k.secret.length >= 24).map((k) => [k.name, k]));
  return async (token) => {
    if (token.startsWith("service:")) {
      const [, name, secret] = token.split(":");
      const k = byName.get(name ?? "");
      const a = Buffer.from(secret ?? ""), b = Buffer.from(k?.secret ?? "");
      if (!k || a.length !== b.length || !timingSafeEqual(a, b)) throw new Error("bad service key");
      return {
        kind: "agent",
        hubId: k.hubId,
        ownerHubId: k.ownerHubId,
        displayName: k.displayName,
        avatarUrl: null,
        sigil: { type: "user", value: String(k.hubId) },
        variant: "ai__ai",
        scopes: [...DEFAULT_AGENT_SCOPES],
      };
    }
    return next(token);
  };
}

/** "zeke:39:<secret>,concierge:9103:<secret>" → keys (owner from PRESENCE_SERVICE_OWNER, default 1). */
export function parseServiceKeys(raw: string | undefined, owner = 1): ServiceKey[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [name, id, ...rest] = s.split(":");
      const secret = rest.join(":");
      return { name: name!, hubId: Number(id), displayName: name!.charAt(0).toUpperCase() + name!.slice(1), ownerHubId: owner, secret };
    })
    .filter((k) => /^[a-z][a-z0-9-]{0,31}$/.test(k.name) && k.hubId > 0 && k.secret.length >= 24);
}
