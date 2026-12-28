import type { IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import {
  callRoom,
  isAgent,
  parseClientMessage,
  type Actor,
  type Position,
  type ServerMessage,
} from "@emerald-city/core";
import { NO_OWNER, type IdentityResolver } from "./identity";
import type { MediaIssuer } from "./media";

interface Member {
  actor: Actor;
  socket: WebSocket;
  rooms: Map<string, Position | undefined>;
  /** Last accepted move per room (an agent like Zeke walks several worlds at once). */
  lastMoveAt: Map<string, number>;
  requestTimes: number[];
}

export interface PresenceServerOptions {
  port: number;
  resolveIdentity: IdentityResolver;
  /** Minimum ms between move updates per connection. */
  moveIntervalMs?: number;
  /** Max rooms a single connection may be in. */
  maxRoomsPerMember?: number;
  /** LiveKit token issuer; media requests fail with `media_unavailable` when absent. */
  media?: MediaIssuer | null;
  /** Named services agents can address without knowing ids, e.g. { zeke: 12345 }. */
  services?: Record<string, number>;
  /** Max requests per connection per minute. */
  requestsPerMinute?: number;
  /**
   * WebSocket ping interval (ms). Keeps proxies (nginx, Caddy, load balancers) from closing a quiet
   * connection, such as someone standing still, and drops sockets that stopped answering. 0 turns it off.
   */
  heartbeatMs?: number;
}

const ROOM_PATTERN = /^(map|property:\d{1,10}|world:[a-z0-9-]{1,32})$/;

export function startPresenceServer(opts: PresenceServerOptions): WebSocketServer {
  const moveIntervalMs = opts.moveIntervalMs ?? 50;
  const maxRooms = opts.maxRoomsPerMember ?? 8;
  const rooms = new Map<string, Set<Member>>();
  /** Every live connection by HubID id (latest connection wins for direct messages). */
  const online = new Map<number, Member>();
  const services = opts.services ?? {};
  const requestsPerMinute = opts.requestsPerMinute ?? 30;
  const wss = new WebSocketServer({ port: opts.port, maxPayload: 16 * 1024 });
  const heartbeatMs = opts.heartbeatMs ?? 25_000;
  const alive = new WeakMap<WebSocket, boolean>();
  if (heartbeatMs > 0) {
    const timer = setInterval(() => {
      for (const ws of wss.clients) {
        if (alive.get(ws) === false) {
          ws.terminate(); // missed the last ping: gone (closed laptop, lost network)
          continue;
        }
        alive.set(ws, false);
        ws.ping();
      }
    }, heartbeatMs);
    timer.unref?.();
    wss.on("close", () => clearInterval(timer));
  }

  const send = (ws: WebSocket, m: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));
  const broadcast = (room: string, m: ServerMessage, except?: Member) => {
    for (const other of rooms.get(room) ?? []) if (other !== except) send(other.socket, m);
  };

  const leave = (member: Member, room: string) => {
    if (!member.rooms.delete(room)) return;
    member.lastMoveAt.delete(room);
    const set = rooms.get(room);
    set?.delete(member);
    if (set?.size === 0) rooms.delete(room);
    // The same person can be here twice (a second tab, or a reconnect before the old connection times
    // out). They have only left when their last connection has; until then they are where that one is.
    const other = [...(set ?? [])].reverse().find((m) => m.actor.hubId === member.actor.hubId);
    if (!other) return broadcast(room, { t: "left", room, hubId: member.actor.hubId });
    const pos = other.rooms.get(room);
    if (pos) broadcast(room, { t: "moved", room, hubId: member.actor.hubId, pos }, other);
  };

  wss.on("connection", async (socket: WebSocket, req: IncomingMessage) => {
    alive.set(socket, true);
    socket.on("pong", () => alive.set(socket, true));
    // Checking the token can take a round trip to HubID; keep what the client sends meanwhile
    // (browsers send "join" as soon as the socket opens) and replay it once we know who it is.
    const early: Buffer[] = [];
    const hold = (d: Buffer) => early.length < 20 && early.push(d);
    socket.on("message", hold);
    const token = bearerFrom(req);
    let actor: Actor;
    try {
      if (!token) throw new Error("missing token");
      actor = await opts.resolveIdentity(token);
    } catch (err) {
      send(socket, { t: "error", code: "unauthorized", message: err instanceof Error && err.message === NO_OWNER ? NO_OWNER : "invalid or missing token" });
      socket.close(4401, "unauthorized");
      return;
    }

    const member: Member = { actor, socket, rooms: new Map(), lastMoveAt: new Map(), requestTimes: [] };
    online.set(actor.hubId, member);
    send(socket, { t: "welcome", self: actor });

    const onMessage = (data: Buffer) => {
      const msg = parseClientMessage(data.toString());
      if (!msg) return send(socket, { t: "error", code: "bad_message", message: "unrecognised message" });
      if (msg.t === "request" || msg.t === "reply") return direct(member, msg);
      if (msg.t === "whisper" || msg.t === "call") return privately(member, msg);
      if (!ROOM_PATTERN.test(msg.room)) return send(socket, { t: "error", code: "bad_room", message: msg.room });

      if (isAgent(actor) && (msg.t === "move" || msg.t === "join") && !actor.scopes.includes("city:move")) {
        return send(socket, { t: "error", code: "forbidden", message: "agent lacks city:move scope" });
      }

      switch (msg.t) {
        case "join": {
          if (member.rooms.has(msg.room)) return;
          if (member.rooms.size >= maxRooms) return send(socket, { t: "error", code: "too_many_rooms", message: "" });
          const set = rooms.get(msg.room) ?? new Set<Member>();
          rooms.set(msg.room, set);
          send(socket, {
            t: "roster",
            room: msg.room,
            members: [...set].map((m) => ({ actor: m.actor, pos: m.rooms.get(msg.room) })),
          });
          set.add(member);
          member.rooms.set(msg.room, undefined);
          broadcast(msg.room, { t: "joined", room: msg.room, actor }, member);
          return;
        }
        case "leave":
          return leave(member, msg.room);
        case "move": {
          if (!member.rooms.has(msg.room)) return;
          const now = Date.now();
          if (now - (member.lastMoveAt.get(msg.room) ?? 0) < moveIntervalMs) return;
          member.lastMoveAt.set(msg.room, now);
          member.rooms.set(msg.room, msg.pos);
          return broadcast(msg.room, { t: "moved", room: msg.room, hubId: actor.hubId, pos: msg.pos }, member);
        }
        case "say":
          if (!member.rooms.has(msg.room)) return;
          return broadcast(msg.room, { t: "said", room: msg.room, hubId: actor.hubId, text: msg.text, at: Date.now() });
        case "media": {
          if (!member.rooms.has(msg.room)) return send(socket, { t: "error", code: "not_in_room", message: msg.room });
          if (!opts.media) return send(socket, { t: "error", code: "media_unavailable", message: "media not configured" });
          if (isAgent(actor) && !actor.scopes.includes("media:join")) {
            return send(socket, { t: "error", code: "forbidden", message: "agent lacks media:join scope" });
          }
          const room = msg.room;
          opts.media
            .issue(actor, room)
            .then(({ token, expiresAt }) => send(socket, { t: "media", room, url: opts.media!.url, token, expiresAt }))
            .catch(() => send(socket, { t: "error", code: "media_failed", message: "could not issue media token" }));
          return;
        }
      }
    };
    socket.off("message", hold);
    socket.on("message", onMessage);
    for (const d of early.splice(0)) onMessage(d);

    socket.on("close", () => {
      for (const room of [...member.rooms.keys()]) leave(member, room);
      endCalls(member);
      if (online.get(actor.hubId) === member) online.delete(actor.hubId);
    });
  });

  /**
   * Routes requests/replies between actors. Requests may go to any online agent
   * (or a named service such as Zeke). Agents need the `agents:request` scope
   * to send them; agents may not open requests to humans.
   */
  function direct(member: Member, msg: Extract<ReturnType<typeof parseClientMessage>, { t: "request" | "reply" }>) {
    const { actor, socket } = member;
    const fail = (code: string, message: string) => send(socket, { t: "error", code, message, id: msg.id });

    const now = Date.now();
    member.requestTimes = member.requestTimes.filter((t) => now - t < 60_000);
    if (member.requestTimes.length >= requestsPerMinute) return fail("rate_limited", "too many requests");
    member.requestTimes.push(now);

    if (msg.t === "request") {
      if (isAgent(actor) && !actor.scopes.includes("agents:request")) return fail("forbidden", "agent lacks agents:request scope");
      const targetId = typeof msg.to === "string" ? services[msg.to] : msg.to;
      if (targetId === undefined) return fail("unknown_service", String(msg.to));
      const target = online.get(targetId);
      if (!target) return fail("unavailable", `${msg.to} is not online`);
      if (target === member) return fail("bad_target", "cannot request yourself");
      if (target.actor.kind !== "agent") return fail("bad_target", "requests can only be sent to agents");
      send(target.socket, { t: "request", from: actor, id: msg.id, body: msg.body });
      return;
    }

    // Replies only come from agents, back to whoever asked.
    if (!isAgent(actor)) return fail("forbidden", "only agents reply to requests");
    const target = online.get(msg.to);
    if (!target) return fail("unavailable", "requester is no longer online");
    send(target.socket, { t: "reply", from: actor, id: msg.id, body: msg.body });
  }

  /** Calls ringing (room → who rang, when) and connected (room). */
  const ringing = new Map<string, { from: number; at: number }>();
  const inCall = new Set<string>();
  const RING_MS = 60_000;

  const otherIn = (room: string, self: number) => room.slice(5).split("-").map(Number).find((id) => id !== self)!;
  function endCalls(member: Member) {
    const me = member.actor.hubId;
    for (const room of [...ringing.keys(), ...inCall]) {
      const ids = room.slice(5).split("-").map(Number);
      if (!ids.includes(me)) continue;
      ringing.delete(room);
      inCall.delete(room);
      const other = online.get(otherIn(room, me));
      if (other) send(other.socket, { t: "call", from: member.actor, action: "hangup", room });
    }
  }

  /**
   * Private messages and calls between two people who are in a room together right now (you can
   * see each other). Identity comes from the token, never the message. Agents are reached through
   * requests instead, and may not open private conversations with people.
   */
  function privately(member: Member, msg: Extract<ReturnType<typeof parseClientMessage>, { t: "whisper" | "call" }>) {
    const { actor, socket } = member;
    const fail = (code: string, message: string) => send(socket, { t: "error", code, message });
    const now = Date.now();
    member.requestTimes = member.requestTimes.filter((t) => now - t < 60_000);
    if (member.requestTimes.length >= requestsPerMinute) return fail("rate_limited", "too many messages");
    member.requestTimes.push(now);

    if (isAgent(actor)) return fail("forbidden", "agents use requests, not private messages");
    const target = online.get(msg.to);
    const room = callRoom(actor.hubId, msg.to);
    // Hanging up or declining always reaches the other side's last connection, if any.
    if (msg.t === "call" && (msg.action === "hangup" || msg.action === "decline")) {
      ringing.delete(room);
      inCall.delete(room);
      if (target) send(target.socket, { t: "call", from: actor, action: msg.action, room });
      return;
    }
    if (!target || target === member) return fail("unavailable", "they're not here any more");
    if (target.actor.kind !== "human") return fail("bad_target", "message agents with a request");
    if (![...member.rooms.keys()].some((r) => target.rooms.has(r))) return fail("unavailable", "you're no longer in the same place");

    if (msg.t === "whisper") {
      const out: ServerMessage = { t: "whisper", from: actor, to: msg.to, text: msg.text, at: now };
      send(target.socket, out);
      send(socket, out);
      return;
    }
    if (!opts.media) return fail("media_unavailable", "media not configured");
    if (msg.action === "ring") {
      if (inCall.has(room)) return;
      ringing.set(room, { from: actor.hubId, at: now });
      send(target.socket, { t: "call", from: actor, action: "ring", room });
      return;
    }
    // accept: only the person who was rung, while it is still ringing.
    const ring = ringing.get(room);
    if (!ring || ring.from !== msg.to || now - ring.at > RING_MS) return fail("call_ended", "that call is no longer ringing");
    ringing.delete(room);
    inCall.add(room);
    send(target.socket, { t: "call", from: actor, action: "accept", room });
    for (const m of [member, target]) {
      opts.media
        .issue(m.actor, room)
        .then(({ token, expiresAt }) => send(m.socket, { t: "media", room, url: opts.media!.url, token, expiresAt }))
        .catch(() => send(m.socket, { t: "error", code: "media_failed", message: "could not issue media token" }));
    }
  }

  return wss;
}

/** Token from `Authorization: Bearer`, or from the `token` subprotocol / query param for browsers. */
function bearerFrom(req: IncomingMessage): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  const proto = req.headers["sec-websocket-protocol"];
  if (typeof proto === "string") {
    const parts = proto.split(",").map((s) => s.trim());
    const i = parts.indexOf("hubid");
    if (i >= 0 && parts[i + 1]) return parts[i + 1]!;
  }
  const url = new URL(req.url ?? "/", "http://localhost");
  return url.searchParams.get("token");
}
