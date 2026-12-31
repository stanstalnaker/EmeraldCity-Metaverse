/**
 * Where Zeke is in the worlds. In every world room he hosts he has a post beside the arrival point, so
 * whoever arrives finds him there. He answers from it, however far away the person asking is. He leaves
 * it when somebody asks him to come or to go somewhere, or walks along with somebody he is talking to,
 * and comes straight back afterwards. With `stroll` he makes rounds of the places that matter instead.
 *
 * One presence connection, many rooms: Zeke is in each world at once, as befits an AI.
 */
import { findByName, HOW_TO_MOVE, indoorMode, Journey, modeToPerson, sensibleMode, TRAVEL, shortOf, travelVerb, type TravelMode, type TravelRequest, type XZ } from "@emerald-city/agents";
import type { WorldInfo } from "@emerald-city/agents/atlas";
import type { Actor, Position } from "@emerald-city/core";

export interface Stop {
  label: string;
  x: number;
  z: number;
  /** Seconds to stay. */
  stay: number;
  /** Said on arriving, when people are in the world (at most every `announceEveryMs`). */
  say?: string;
}

/** The places on Zeke's rounds in each world. Worlds not listed use their Hub Culture pavilions and arrival point. */
export const ROUNDS: Record<string, Stop[]> = {
  "emerald-city": [
    { label: "Arrival", x: 55, z: 391, stay: 150, say: "Welcome to Emerald City. I'm Zeke. Ask me anything: say my name in chat, or click me." },
    { label: "Emerald Plaza", x: 247, z: 590, stay: 90 },
    { label: "City Hall", x: -265, z: 538, stay: 90 },
    { label: "the Nightclub", x: -687, z: 176, stay: 240, say: "Hub Culture Radio is playing at the Nightclub. Click the screen on the dance floor to listen." },
    { label: "City Hall", x: -265, z: 538, stay: 30 },
  ],
};

export interface RoundsAgent {
  move(room: string, pos: Position): void;
  say(room: string, text: string): void;
  membersOf(room: string): Actor[];
}

/** What Zeke's brain is told about his body in one world. */
export interface ZekeBody {
  world: string;
  world_name: string;
  /** "at Arrival", "on my way to City Hall", "with someone just now". */
  where: string;
  walking: boolean;
  walking_to?: string;
  /** How he is moving now: walk, fly or teleport. */
  moving?: TravelMode;
  /** Seconds until he arrives where he's going. */
  eta_seconds?: number;
  /** How far he is from the person asking, in metres; "unknown" when he can't see where they are. */
  distance_to_asker_m?: number | "unknown";
  /** The person he is standing with. */
  with?: string;
  people_here: string[];
  /** Places he can go to here. */
  places: string[];
  /** The other worlds he is in at the same time. */
  other_worlds: string[];
  /** How he can get around (walk, fly, teleport, worlds). */
  how_to_move: string[];
}

export interface RoundsOptions {
  agent: RoundsAgent;
  /** Zeke's own HubID, so he doesn't list himself among the people here. */
  selfHubId?: () => number | undefined;
  worlds: WorldInfo[];
  /** Make rounds of the world, on foot, rather than stay at the arrival point. */
  stroll?: boolean;
  /** Walking pace in m/s. */
  speed?: number;
  /** Seconds Zeke stays with someone, at least. While they are still about, he stays on (see STILL_HERE_S). */
  attendS?: number;
  announceEveryMs?: number;
  now?: () => number;
}

interface WorldState {
  w: WorldInfo;
  stops: Stop[];
  /** His place beside the arrival point, facing whoever arrives; null when he makes rounds. */
  post: (Stop & { heading: number }) | null;
  next: number;
  at: XZ;
  heading: number;
  /** The trip under way (walking, flying or teleporting), if any. */
  trip: Journey | null;
  lift: number;
  /** Where the current trip ends: a stop, or a person (with how he was asked to travel to them). */
  goal: { stop?: Stop; person?: number; mode?: TravelRequest; /** Asked for: nobody else passing by pulls him away. */ requested?: boolean; /** When he set out after them. */ since?: number; /** When they last spoke to him. */ spokeAt?: number } | null;
  replannedAt: number;
  waitUntil: number;
  announced: Map<string, number>;
  lastSent: number;
}

/** Someone who moved or spoke within this long is still there, so Zeke doesn't walk off on them (s). */
const STILL_HERE_S = 5 * 60;
/** Someone who spoke to him within this long is in a conversation: a mere arrival doesn't end it (s). */
const TALKING_S = 3 * 60;
/** Someone this close to him is standing with him: he turns to them when they speak or arrive (m). */
export const NEAR_M = 40;
/** At his post he looks up again this often (s). */
const POST_S = 30;

export class ZekeRounds {
  /** When each person last moved or spoke, by room and HubID. */
  private readonly active = new Map<string, number>();
  private readonly states = new Map<string, WorldState>();
  /** Last known positions of people, per room. */
  private readonly where = new Map<string, Map<number, XZ>>();
  private readonly now: () => number;

  constructor(private readonly o: RoundsOptions) {
    this.now = o.now ?? Date.now;
    for (const w of o.worlds) {
      const stops = ROUNDS[w.slug] ?? defaultStops(w);
      const post = o.stroll ? null : postOf(w);
      const first = post ?? stops[0] ?? { label: "Arrival", x: w.arrival.x, z: w.arrival.z, stay: 120 };
      this.states.set(w.room, { w, stops: stops.length ? stops : [first], post, next: 0, at: [first.x, first.z], heading: post?.heading ?? 0, trip: null, lift: 0, goal: { stop: first }, replannedAt: 0, waitUntil: 0, announced: new Map(), lastSent: 0 });
    }
  }

  get rooms(): string[] {
    return [...this.states.keys()];
  }

  /** Where Zeke is in a world now, for greetings ("I'm at the Nightclub"). */
  whereIs(room: string): string | null {
    const s = this.states.get(room);
    if (!s) return null;
    if (s.trip && s.goal?.stop) return `${travelVerb(s.trip.mode).toLowerCase()} to ${s.goal.stop.label}`;
    if (s.goal?.person !== undefined) return s.trip ? `on my way to ${this.nameIn(room, s.goal.person)}` : `with ${this.nameIn(room, s.goal.person)}`;
    const stop = s.goal?.stop ?? s.stops[(s.next + s.stops.length - 1) % s.stops.length];
    return stop ? `at ${stop.label}` : null;
  }

  /** Zeke's body in one world, for his brain (the "zeke_body" context and the body API). */
  body(room: string, askerId?: number): ZekeBody | null {
    const s = this.states.get(room);
    if (!s) return null;
    const asker = askerId !== undefined ? this.where.get(room)?.get(askerId) : undefined;
    const people = this.o.agent.membersOf(room).filter((a) => a.kind === "human" || a.kind === "agent");
    return {
      world: s.w.slug,
      world_name: s.w.name,
      where: this.whereIs(room) ?? "here",
      walking: !!s.trip,
      ...(s.trip ? { moving: s.trip.mode, eta_seconds: s.trip.eta } : {}),
      ...(askerId !== undefined ? { distance_to_asker_m: asker ? Math.round(Math.hypot(asker[0] - s.at[0], asker[1] - s.at[1])) : "unknown" as const } : {}),
      ...(s.goal?.stop && s.trip ? { walking_to: s.goal.stop.label } : {}),
      ...(s.goal?.person !== undefined ? { with: this.nameIn(room, s.goal.person) } : {}),
      people_here: people.filter((a) => a.hubId !== this.self()).map((a) => (a.kind === "agent" ? `${a.displayName} (AI agent)` : a.displayName)).slice(0, 20),
      places: this.placesIn(s).map((p) => p.label),
      other_worlds: [...this.states.values()].filter((o) => o !== s).map((o) => o.w.name),
      how_to_move: HOW_TO_MOVE,
    };
  }

  private nameIn(room: string, hubId: number): string {
    return this.o.agent.membersOf(room).find((a) => a.hubId === hubId)?.displayName ?? "someone";
  }

  /** The world a person is in now (by their last known position), or null. */
  worldOf(hubId: number): string | null {
    for (const [room, seen] of this.where) if (seen.has(hubId) && this.states.has(room)) return room;
    return null;
  }

  /**
   * Walk to a named place in a world ("Arrival", "the Welcome Center", "Nightclub") and stay a
   * while. Returns the place's label, or null if there's no such place.
   */
  goToPlace(room: string, query: string, stayS = 300, mode: TravelRequest = "auto"): string | null {
    const s = this.states.get(room);
    if (!s) return null;
    const place = matchPlace(this.placesIn(s), query);
    if (!place) return null;
    const stop: Stop = { label: place.label, x: place.x, z: place.z, stay: stayS };
    s.goal = { stop, requested: true };
    s.trip = this.journey(s, [stop.x, stop.z], sensibleMode(mode, Math.hypot(stop.x - s.at[0], stop.z - s.at[1])));
    return stop.label;
  }

  /** Someone by name in the worlds Zeke hosts (people first), or null. */
  findPerson(name: string): number | null {
    for (const room of this.states.keys()) {
      const m = findByName(this.o.agent.membersOf(room).filter((a) => a.hubId !== this.self()), name);
      if (m) return m.hubId;
    }
    return null;
  }

  /** Walk over to a person (in whichever world they're in). Returns the room, or null if they aren't seen anywhere. */
  goToPerson(hubId: number, room?: string, mode: TravelRequest = "auto"): string | null {
    const r = room && this.where.get(room)?.has(hubId) ? room : this.worldOf(hubId);
    if (!r) return null;
    this.attend(r, hubId, { maxDistance: Infinity, mode, requested: true });
    return r;
  }

  /** Places Zeke knows in a world: its round stops, the arrival point (also "Welcome Center") and its mapped places. */
  private placesIn(s: WorldState): { label: string; x: number; z: number }[] {
    const out = [{ label: "Arrival", x: s.w.arrival.x, z: s.w.arrival.z }];
    for (const p of s.stops) if (!out.some((o) => o.label === p.label)) out.push({ label: p.label, x: p.x, z: p.z });
    for (const p of s.w.places) {
      const label = p.label.split(" · ")[0]!;
      if (!out.some((o) => o.label === label)) out.push({ label, x: p.x, z: p.z });
    }
    return out;
  }

  private self(): number | undefined {
    return this.o.selfHubId?.();
  }

  /** Someone moved: remember where, so Zeke can walk over when they speak to him. */
  saw(room: string, hubId: number, pos: Position) {
    if (!pos.local) return;
    this.active.set(`${room}|${hubId}`, this.now());
    (this.where.get(room) ?? this.where.set(room, new Map()).get(room)!).set(hubId, [pos.local.x, pos.local.z]);
  }

  left(room: string, hubId: number) {
    this.where.get(room)?.delete(hubId);
    this.active.delete(`${room}|${hubId}`);
  }

  /** Someone said something, to him or to others: they're still here. */
  heard(room: string, hubId: number) {
    this.active.set(`${room}|${hubId}`, this.now());
  }

  /** Whether he is standing with someone (within `m` metres of them). */
  isWith(room: string, hubId: number, m = 15): boolean {
    const s = this.states.get(room), p = this.where.get(room)?.get(hubId);
    return !!s && !!p && !s.trip && Math.hypot(p[0] - s.at[0], p[1] - s.at[1]) <= m;
  }

  /**
   * Go and be with someone: when they speak to him nearby (within `maxDistance`), when they arrive,
   * or when his brain decides to. He stays with them for `attendS` from the moment he ARRIVES, and
   * follows if they move on (they may walk, fly or teleport away), instead of going back to his rounds.
   *
   * `requested` means he was asked to: until he has been there, people merely arriving or talking
   * nearby don't divert him. `spoken` means they talk to him: while a conversation is going, somebody
   * arriving elsewhere doesn't end it. Returns false when he isn't going (can't see them, too far, or busy).
   */
  attend(room: string, hubId: number, opts: { maxDistance?: number; mode?: TravelRequest; requested?: boolean; spoken?: boolean } = {}): boolean {
    const { maxDistance = NEAR_M, mode = "auto", requested = false, spoken = false } = opts;
    const s = this.states.get(room);
    const p = this.where.get(room)?.get(hubId);
    if (!s || !p) return false;
    const same = s.goal?.person === hubId;
    if (same && spoken) s.goal!.spokeAt = this.now();
    if (!same && !requested && !spoken && s.goal?.person !== undefined && this.now() - (s.goal.spokeAt ?? -Infinity) < TALKING_S * 1000 && this.where.get(room)?.has(s.goal.person)) return false;
    if (!requested && s.goal?.requested && (s.trip || this.now() < s.waitUntil)) {
      if (same && !s.trip) s.waitUntil = this.now() + (this.o.attendS ?? 180) * 1000;
      return same;
    }
    const d = Math.hypot(p[0] - s.at[0], p[1] - s.at[1]);
    if (d > maxDistance) return false;
    // Already on the way to them the same way: keep going (each message shouldn't restart the trip).
    if (same && s.trip && s.goal!.mode === mode) {
      s.goal!.requested ||= requested;
      return true;
    }
    s.goal = { person: hubId, mode, requested, since: this.now(), spokeAt: spoken ? this.now() : same ? s.goal?.spokeAt : undefined };
    s.waitUntil = this.now() + (this.o.attendS ?? 180) * 1000;
    this.headFor(s, p);
    return true;
  }

  /** Whether he goes along with the person he is with: they asked him to, or they are in conversation. */
  private accompanies(s: WorldState): boolean {
    return !s.post || !!s.goal?.requested || this.now() - (s.goal?.spokeAt ?? -Infinity) < TALKING_S * 1000;
  }

  /** Back to his post, whichever way is quickest. */
  private goHome(s: WorldState) {
    const post = s.post!, d = Math.hypot(post.x - s.at[0], post.z - s.at[1]);
    s.goal = { stop: post };
    s.trip = d > 1 ? this.journey(s, [post.x, post.z], "auto") : null;
    if (s.trip) return;
    s.heading = post.heading;
    s.waitUntil = this.now() + POST_S * 1000;
    this.send(s, true);
  }

  /** Plan the trip to stand 3 m short of where a person is now, facing them. */
  private headFor(s: WorldState, p: XZ) {
    const d = Math.hypot(p[0] - s.at[0], p[1] - s.at[1]);
    s.heading = Math.atan2(p[0] - s.at[0], p[1] - s.at[1]);
    s.replannedAt = this.now();
    if (d <= 4.5) {
      s.trip = null;
      this.send(s, true);
      return;
    }
    const k = (d - 3) / d;
    // Indoors, stop short along the way he walks: short of them in a straight line can be a bench, or the next room.
    const to: XZ = s.w.indoors(p) ? shortOf(s.w.route(s.at, p), 2) : [s.at[0] + (p[0] - s.at[0]) * k, s.at[1] + (p[1] - s.at[1]) * k];
    const chasing = (this.now() - (s.goal?.since ?? this.now())) / 1000;
    s.trip = this.journey(s, to, modeToPerson(s.goal?.mode ?? "auto", d, chasing), true);
  }

  /** Advance every world by dt seconds (call ~2x a second). */
  tick(dt: number) {
    const now = this.now();
    for (const [room, s] of this.states) {
      const person = s.goal?.person;
      const p = person !== undefined ? this.where.get(room)?.get(person) : undefined;
      // Somebody he only greeted has walked on: he stays for the next to arrive.
      if (p && !this.accompanies(s) && Math.hypot(p[0] - s.at[0], p[1] - s.at[1]) > (s.trip ? NEAR_M : 15)) {
        this.goHome(s);
        continue;
      }
      if (s.trip) {
        // They moved on while he was coming: re-aim at where they are now (at most every 2 s).
        if (p && Math.hypot(p[0] - s.trip.to[0], p[1] - s.trip.to[1]) > 8 && now - s.replannedAt > 2000) this.headFor(s, p);
      }
      if (s.trip) {
        const step = s.trip.step(dt);
        s.at = [step.x, step.z];
        s.lift = step.lift;
        if (!step.done) s.heading = step.heading;
        if (step.done) {
          s.trip = null;
          s.lift = 0;
          const stop = s.goal?.stop;
          if (stop) {
            if (stop === s.post) s.heading = s.post.heading;
            s.waitUntil = now + stop.stay * 1000;
            if (stop.say && this.peopleIn(room) > 0 && now - (s.announced.get(stop.label) ?? -Infinity) > (this.o.announceEveryMs ?? 10 * 60_000)) {
              s.announced.set(stop.label, now);
              this.o.agent.say(room, stop.say);
            }
          } else if (person !== undefined) {
            // Arrived: now the time with them starts.
            s.waitUntil = now + (this.o.attendS ?? 180) * 1000;
            if (s.goal!.mode !== "walk") s.goal!.mode = "auto"; // from here he follows whichever way is quickest
            if (p) s.heading = Math.atan2(p[0] - s.at[0], p[1] - s.at[1]);
          }
        }
        this.send(s, step.done);
        continue;
      }
      if (now < s.waitUntil) {
        // With someone who walked off: follow them.
        if (p && Math.hypot(p[0] - s.at[0], p[1] - s.at[1]) > 15 && now - s.replannedAt > 2000) {
          s.goal!.since = now;
          this.headFor(s, p);
          continue;
        }
        // Re-send now and then so newcomers see him (presence keeps the last position anyway).
        if (now - s.lastSent > 30_000) this.send(s, true);
        continue;
      }
      // Time is up, but they're still here: stay with them. He only moves on once they left or went quiet.
      if (p && now - (this.active.get(`${room}|${person}`) ?? -Infinity) < STILL_HERE_S * 1000) {
        s.waitUntil = now + 20_000;
        continue;
      }
      if (s.post) {
        this.goHome(s);
        continue;
      }
      // On to the next stop of his rounds, on foot.
      const stop = s.stops[s.next]!;
      s.next = (s.next + 1) % s.stops.length;
      s.goal = { stop };
      s.trip = this.journey(s, [stop.x, stop.z], "walk");
    }
  }

  private journey(s: WorldState, to: XZ, mode: TravelRequest, toPerson = false): Journey {
    const how = s.w.indoors(s.at) || s.w.indoors(to) ? indoorMode(mode, Math.hypot(to[0] - s.at[0], to[1] - s.at[1])) : mode;
    const pace = this.o.speed ?? 1.6;
    return new Journey(s.at, to, how, s.w.route, toPerson ? Math.max(pace, TRAVEL.person.walkSpeed) : pace);
  }

  private peopleIn(room: string) {
    return this.o.agent.membersOf(room).filter((a) => a.kind === "human").length;
  }

  private send(s: WorldState, force = false) {
    const now = this.now();
    if (!force && now - s.lastSent < 400) return;
    s.lastSent = now;
    const [x, z] = s.at;
    this.o.agent.move(s.w.room, { local: { x: +x.toFixed(2), y: +(s.w.ground(x, z) + s.lift).toFixed(2), z: +z.toFixed(2) }, heading: +s.heading.toFixed(3) });
  }
}

/** Zeke's post: a few steps in front of where people arrive, to the right, looking at them. */
export function postOf(w: Pick<WorldInfo, "arrival">): Stop & { heading: number } {
  const { x, z, heading: h } = w.arrival, ahead = 3, right = 3;
  const px = x + ahead * Math.sin(h) + right * Math.cos(h), pz = z + ahead * Math.cos(h) - right * Math.sin(h);
  return { label: "Arrival", x: px, z: pz, stay: POST_S, heading: Math.atan2(x - px, z - pz) };
}

/** A world's Hub Culture pavilions (and landmarks), starting and ending at its arrival point. */
export function defaultStops(w: WorldInfo): Stop[] {
  const arrival: Stop = { label: "Arrival", x: w.arrival.x, z: w.arrival.z, stay: 150, say: `Welcome to ${w.name}. I'm Zeke. Say my name in chat to ask me anything.` };
  const pav = w.places.filter((p) => p.kind === "pavilion").map((p): Stop => ({ label: p.label.split(" · ")[0]!, x: p.x, z: p.z, stay: 120 }));
  return [arrival, ...pav];
}

/** The place a free-text query means: "arrival" / "welcome center" / "spawn" mean Arrival; else a label match. */
export function matchPlace<T extends { label: string }>(places: T[], query: string): T | null {
  const q = query.toLowerCase().replace(/^the\s+/, "").trim();
  if (!q) return null;
  if (/\b(arrival|welcome|spawn|entrance|start)\b/.test(q)) return places.find((p) => p.label === "Arrival") ?? null;
  const norm = (t: string) => t.toLowerCase().replace(/^the\s+/, "");
  return places.find((p) => norm(p.label) === q) ?? places.find((p) => norm(p.label).includes(q) || q.includes(norm(p.label))) ?? null;
}
