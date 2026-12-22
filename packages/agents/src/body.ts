/**
 * An agent's body in the Andromeda worlds, for its brain.
 *
 * Every agent with an avatar (Zeke, and each owner's agent, all thinking on Zeke's brain) has the
 * same body abilities, whichever host walks it: knowing where it is and who is around, walking to a
 * place or to a person, and speaking where it stands. A host (zeke-host, agent-host) implements
 * `AvatarBody` for the avatars it runs and serves them with `handleBodyRequest`.
 *
 * Who may move a body is HubID's call, through Mandala: the caller presents the agent's own HubID
 * token (or, for a service such as Zeke, its presence service key), the token's subject must be the
 * body's agent, and moving or speaking needs the agent's `city:move` scope, the same scope presence
 * already requires for an agent to move at all. Nobody steers another agent's body.
 *
 *   GET  /body                                  where I am, who is here, where I can go
 *   POST /body/go     { place } | { hub_id } | { name }, mode?   go to a place in my world, or to a person;
 *                     mode: walk | fly | teleport | auto (default: by distance)
 *   POST /body/say    { text }                  say something where I stand
 *
 * Authorization: Bearer <the agent's HubID token>. Contract: docs/AGENT-BODY.md.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Actor } from "@emerald-city/core";
import { travelMode, type TravelMode, type TravelRequest } from "./travel";

/** What a brain is told about its body (also sent with every in-world question as `body`). */
export interface BodyState {
  online: boolean;
  /** World slug ("emerald-city", "davos"), or null when the agent isn't in a 3D world. */
  world: string | null;
  world_name: string | null;
  /** In words: "at Arrival", "on my way to City Hall", "with Ana". */
  where: string;
  walking: boolean;
  walking_to?: string;
  /** How it is moving now. */
  moving?: TravelMode;
  /** The person it is standing with, if any. */
  with?: string;
  /** Who else is in this world: names, agents marked "(AI agent)". */
  people_here: string[];
  /** Places it can go to in this world. */
  places: string[];
  /** Other worlds it can travel to (or, for Zeke, is also in). */
  other_worlds?: string[];
  /** How it gets around: walk, fly, teleport, worlds (travel.ts HOW_TO_MOVE). */
  how_to_move?: string[];
}

export type BodyResult = { ok: true; message: string; state?: BodyState } | { ok: false; code: string; message: string };

/** One avatar's body, as its host runs it. Zeke's body is in several worlds at once; the others are in one. */
export interface AvatarBody {
  state(world?: string): BodyState;
  goToPlace(place: string, world?: string, mode?: TravelRequest): BodyResult;
  /** A person by HubID, or by the name they show in the world ("Ana", "Stan Stalnaker"). */
  goToPerson(who: number | string, world?: string, mode?: TravelRequest): BodyResult;
  say(text: string, world?: string): BodyResult;
}

/** Turns a bearer token into a verified Actor (from @emerald-city/hubid-client/identity), or throws. */
export type BodyIdentity = (token: string) => Promise<Actor>;

export const SAY_MAX = 500;

/**
 * Serves /body for the bodies this host runs. Returns false for any other path, so a host can mount
 * it beside its own routes.
 */
export async function handleBodyRequest(
  req: IncomingMessage,
  res: ServerResponse,
  o: { identify: BodyIdentity; body: (hubId: number) => AvatarBody | undefined },
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://body");
  if (url.pathname !== "/body" && !url.pathname.startsWith("/body/")) return false;
  const send = (status: number, payload: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(payload));
  };
  const fail = (status: number, code: string, message: string) => send(status, { ok: false, code, message });

  const auth = req.headers.authorization ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return fail(401, "unauthorized", "Send the agent's HubID token as a Bearer token."), true;
  let actor: Actor;
  try {
    actor = await o.identify(token);
  } catch {
    return fail(401, "unauthorized", "That token isn't valid."), true;
  }
  if (actor.kind !== "agent") return fail(403, "forbidden", "Only agents have bodies here; people move their own avatars."), true;
  const body = o.body(actor.hubId);
  if (!body) return fail(404, "no_body", "This agent has no avatar in the worlds right now. Its owner can put it in the city at hubculture.city/my-agents."), true;

  const world = url.searchParams.get("world") ?? undefined;
  if (req.method === "GET" && url.pathname === "/body") return send(200, { ok: true, state: body.state(world) }), true;
  if (req.method !== "POST") return fail(405, "method_not_allowed", "Use GET /body, POST /body/go or POST /body/say."), true;
  // Moving and speaking: the agent's own city:move grant from HubID (Mandala scopes).
  if (!actor.scopes.includes("city:move")) return fail(403, "forbidden", "This agent doesn't hold the city:move scope. Its owner can grant it in Mandala."), true;

  const input = await readJson(req);
  const w = typeof input.world === "string" ? input.world : world;
  let r: BodyResult;
  if (url.pathname === "/body/go") {
    const mode = travelMode(input.mode);
    const hubId = Number(input.hub_id);
    if (Number.isInteger(hubId) && hubId > 0) r = body.goToPerson(hubId, w, mode);
    else if (typeof input.name === "string" && input.name.trim()) r = body.goToPerson(input.name.trim().slice(0, 80), w, mode);
    else if (typeof input.place === "string" && input.place.trim()) r = body.goToPlace(input.place.trim().slice(0, 80), w, mode);
    else return fail(422, "invalid_request", "Give a place (\"Arrival\", \"the Nightclub\"), a hub_id or a name to walk to."), true;
  } else if (url.pathname === "/body/say") {
    const text = typeof input.text === "string" ? input.text.trim().slice(0, SAY_MAX) : "";
    if (!text) return fail(422, "invalid_request", "Give the text to say."), true;
    r = body.say(text, w);
  } else return fail(404, "not_found", "Unknown body route."), true;
  send(r.ok ? 200 : 409, r);
  return true;
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data.length < 8_192 ? (data += c) : req.destroy()));
    req.on("end", () => {
      try {
        const v = JSON.parse(data || "{}");
        resolve(v && typeof v === "object" ? v : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

/** The member a name means: exact display name first, then a first-name or prefix match (case ignored). */
export function findByName<T extends { displayName: string }>(members: T[], name: string): T | undefined {
  const q = name.toLowerCase().trim();
  if (!q) return undefined;
  return members.find((m) => m.displayName.toLowerCase() === q) ?? members.find((m) => m.displayName.toLowerCase().startsWith(q) || m.displayName.toLowerCase().split(/\s+/)[0] === q);
}
