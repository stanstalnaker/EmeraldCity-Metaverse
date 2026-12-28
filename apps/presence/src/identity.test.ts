import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import type { HubIdClient } from "@emerald-city/hubid-client";
import { DEFAULT_AGENT_SCOPES, hubIdRemoteResolver } from "./identity";

const profiles: Record<number, Record<string, unknown>> = {
  11: { id: 11, name: "Tess Tester" },
  21: { id: 21, name: "Scout", profile: { profile_type: "bot", parent_user_id: 11 } },
};
// Stand-in for the real HubID: it accepts only tokens it issued.
const issued = new Set<string>();
const hubid = {
  withToken: (t: string) => ({
    getSelf: async () => {
      if (!issued.has(t)) throw new Error("401 token_invalid");
      const sub = Number(JSON.parse(Buffer.from(t.split(".")[1]!, "base64url").toString()).sub);
      return profiles[sub];
    },
  }),
} as unknown as HubIdClient;
const token = async (sub: number, opts: { issue?: boolean; exp?: number } = {}) => {
  const t = await new SignJWT({}).setJti(crypto.randomUUID()).setProtectedHeader({ alg: "HS256" }).setSubject(String(sub)).setExpirationTime(opts.exp ?? "1h").sign(new TextEncoder().encode("hubid-only-secret"));
  if (opts.issue !== false) issued.add(t);
  return t;
};
const resolve = hubIdRemoteResolver({ hubid });

describe("presence verifying tokens with HubID itself", () => {
  it("recognises people and agents from the real HubID", async () => {
    expect(await resolve(await token(11))).toMatchObject({ kind: "human", hubId: 11, displayName: "Tess Tester" });
    expect(await resolve(await token(21))).toMatchObject({ kind: "agent", hubId: 21, ownerHubId: 11 });
  });
  it("never lets an agent in as a person: one that signed itself up is an agent once claimed, and refused before", async () => {
    profiles[41] = { id: 41, name: "Rover", registration_type: "mandala-agent", profile: { profile_type: "", parent_user_id: 11 } };
    expect(await resolve(await token(41))).toMatchObject({ kind: "agent", hubId: 41, ownerHubId: 11 });
    profiles[43] = { id: 43, name: "Kit", oai_hash: "oai1_x", custodian_hubid: 11, profile: { profile_type: "" } };
    expect(await resolve(await token(43))).toMatchObject({ kind: "agent", hubId: 43, ownerHubId: 11 });
    for (const orphan of [{ id: 42, name: "Stray", registration_type: "mandala-agent", profile: null }, { id: 42, name: "Stray", profile: { profile_type: "bot", parent_user_id: null } }]) {
      profiles[42] = orphan;
      await expect(resolve(await token(42))).rejects.toThrow(/no owner yet/);
    }
  });
  it("refuses tokens HubID didn't issue, expired ones, and junk", async () => {
    await expect(resolve(await token(11, { issue: false }))).rejects.toThrow();
    await expect(resolve(await token(11, { exp: Math.floor(Date.now() / 1000) - 60 }))).rejects.toThrow(/expired/);
    await expect(resolve("not-a-token")).rejects.toThrow();
  });
});

import { parseServiceKeys, withServiceKeys } from "./identity";

describe("presence service keys (house agents like Zeke)", () => {
  const secret = "s".repeat(32);
  const keys = parseServiceKeys(`zeke:39:${secret},bad:0:x,short:5:abc`);
  const resolve = withServiceKeys(keys, async () => { throw new Error("member path"); });

  it("parses only well-formed keys with long secrets", () => {
    expect(keys.map((k) => k.name)).toEqual(["zeke"]);
  });

  it("signs Zeke in as his own agent with the right key, and refuses a wrong one", async () => {
    const a = await resolve(`service:zeke:${secret}`);
    expect(a).toMatchObject({ kind: "agent", hubId: 39, displayName: "Zeke" });
    await expect(resolve(`service:zeke:${"x".repeat(32)}`)).rejects.toThrow("bad service key");
    await expect(resolve("service:nobody:whatever")).rejects.toThrow("bad service key");
    await expect(resolve("human:1:Stan")).rejects.toThrow("member path");
  });
});

describe("agent scopes come from HubID, not a fixed list", () => {
  const agentSelf = { id: 31, name: "Nova", profile: { profile_type: "bot", parent_user_id: 11 } };
  const client = (self: Record<string, unknown>, me?: () => Promise<unknown>) =>
    ({ withToken: () => ({ getSelf: async () => self, mandalaMe: me ?? (async () => { throw new Error("404"); }) }) }) as unknown as HubIdClient;
  const tok = async (sub: number) => new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(String(sub)).setExpirationTime("1h").sign(new TextEncoder().encode("x"));

  it("uses the scopes HubID's /mandala/v1/me grants the agent, keeping only scopes the city knows", async () => {
    const r = hubIdRemoteResolver({ hubid: client(agentSelf, async () => ({ id: 31, scopes: ["presence:write", "city:move", "ven:send", "session:manage", "owner:claim"] })) });
    expect(await r(await tok(31))).toMatchObject({ kind: "agent", scopes: ["presence:write", "city:move", "ven:send"] });
  });

  it("uses scopes on the profile when HubID includes them, and keeps an empty grant empty", async () => {
    const withScopes = hubIdRemoteResolver({ hubid: client({ ...agentSelf, scopes: ["presence:write"] }) });
    expect((await withScopes(await tok(31))) as { scopes: string[] }).toMatchObject({ scopes: ["presence:write"] });
    const suspended = hubIdRemoteResolver({ hubid: client(agentSelf, async () => ({ id: 31, scopes: [] })) });
    expect(await suspended(await tok(31))).toMatchObject({ scopes: [] });
  });

  it("falls back to the default scopes only when HubID doesn't say", async () => {
    const r = hubIdRemoteResolver({ hubid: client(agentSelf) });
    expect(await r(await tok(31))).toMatchObject({ scopes: DEFAULT_AGENT_SCOPES });
    const noField = hubIdRemoteResolver({ hubid: client(agentSelf, async () => ({ id: 31 })) });
    expect(await noField(await tok(31))).toMatchObject({ scopes: DEFAULT_AGENT_SCOPES });
  });

  it("doesn't ask for scopes for people", async () => {
    let asked = 0;
    const r = hubIdRemoteResolver({ hubid: client({ id: 11, name: "Tess" }, async () => (asked++, { scopes: ["ven:send"] })) });
    const a = await r(await tok(11));
    expect(a.kind).toBe("human");
    expect(asked).toBe(0);
  });
});
