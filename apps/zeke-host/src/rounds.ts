/**
 * Zeke walking the worlds. In every world room he hosts, Zeke makes rounds between the places that
 * matter (Arrival, the plazas, the nightclub; in Davos the Hub Culture pavilions), along the real
 * streets where a town is mapped, pausing at each stop. When someone speaks to him he walks over
 * to them and stays a while; when someone arrives he greets them and says where he is.
 *
 * One presence connection, many rooms: Zeke is in each world at once, as befits an AI.
 */
import { Walker, type XZ } from "@emerald-city/agents";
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

/** Where Zeke goes in each world. Worlds not listed use their Hub Culture pavilions and arrival point. */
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

export interface RoundsOptions {
  agent: RoundsAgent;
  worlds: WorldInfo[];
  /** Walking pace in m/s. */
  speed?: number;
  /** Seconds Zeke stays with someone who spoke to him. */
  attendS?: number;
  announceEveryMs?: number;
  now?: () => number;
}

interface WorldState {
  w: WorldInfo;
  stops: Stop[];
  next: number;
  at: XZ;
  heading: number;
  walker: Walker | null;
  /** Where the current walk ends: a stop, or a person. */
  goal: { stop?: Stop; person?: number } | null;
  waitUntil: number;
  announced: Map<string, number>;
  lastSent: number;
}

export class ZekeRounds {
  private readonly states = new Map<string, WorldState>();
  /** Last known positions of people, per room. */
  private readonly where = new Map<string, Map<number, XZ>>();
  private readonly now: () => number;

  constructor(private readonly o: RoundsOptions) {
    this.now = o.now ?? Date.now;
    for (const w of o.worlds) {
      const stops = ROUNDS[w.slug] ?? defaultStops(w);
      const first = stops[0] ?? { label: "Arrival", x: w.arrival.x, z: w.arrival.z, stay: 120 };
      this.states.set(w.room, { w, stops: stops.length ? stops : [first], next: 0, at: [first.x, first.z], heading: 0, walker: null, goal: { stop: first }, waitUntil: 0, announced: new Map(), lastSent: 0 });
    }
  }

  get rooms(): string[] {
    return [...this.states.keys()];
  }

  /** Where Zeke is in a world now, for greetings ("I'm at the Nightclub"). */
  whereIs(room: string): string | null {
    const s = this.states.get(room);
    if (!s) return null;
    if (s.walker && s.goal?.stop) return `on my way to ${s.goal.stop.label}`;
    if (s.goal?.person !== undefined) return "with someone just now";
    const stop = s.stops[(s.next + s.stops.length - 1) % s.stops.length];
    return stop ? `at ${stop.label}` : null;
  }

  /** Someone moved: remember where, so Zeke can walk over when they speak to him. */
  saw(room: string, hubId: number, pos: Position) {
    if (!pos.local) return;
    (this.where.get(room) ?? this.where.set(room, new Map()).get(room)!).set(hubId, [pos.local.x, pos.local.z]);
  }

  left(room: string, hubId: number) {
    this.where.get(room)?.delete(hubId);
  }

  /** Someone spoke to Zeke: go and stand with them (if they're in this world and not far). */
  attend(room: string, hubId: number) {
    const s = this.states.get(room);
    const p = this.where.get(room)?.get(hubId);
    if (!s || !p) return;
    const d = Math.hypot(p[0] - s.at[0], p[1] - s.at[1]);
    if (d > 400) return;
    // Stop 4 m short, facing them: close enough to talk, not in their face.
    const k = d > 4 ? (d - 4) / d : 0;
    const to: XZ = [s.at[0] + (p[0] - s.at[0]) * k, s.at[1] + (p[1] - s.at[1]) * k];
    s.walker = d > 4.5 ? new Walker(this.route(s, to), this.o.speed ?? 1.6) : null;
    s.goal = { person: hubId };
    s.heading = Math.atan2(p[0] - s.at[0], p[1] - s.at[1]);
    s.waitUntil = this.now() + (this.o.attendS ?? 120) * 1000;
    if (!s.walker) this.send(s, true);
  }

  /** Advance every world by dt seconds (call ~2x a second). */
  tick(dt: number) {
    const now = this.now();
    for (const [room, s] of this.states) {
      if (s.walker) {
        const step = s.walker.step(dt);
        s.at = [step.x, step.z];
        if (!step.done) s.heading = step.heading;
        if (step.done) {
          s.walker = null;
          const stop = s.goal?.stop;
          if (stop) {
            s.waitUntil = now + stop.stay * 1000;
            if (stop.say && this.peopleIn(room) > 0 && now - (s.announced.get(stop.label) ?? -Infinity) > (this.o.announceEveryMs ?? 10 * 60_000)) {
              s.announced.set(stop.label, now);
              this.o.agent.say(room, stop.say);
            }
          } else if (s.goal?.person !== undefined) {
            const p = this.where.get(room)?.get(s.goal.person);
            if (p) s.heading = Math.atan2(p[0] - s.at[0], p[1] - s.at[1]);
          }
        }
        this.send(s, step.done);
        continue;
      }
      if (now < s.waitUntil) {
        // Re-send now and then so newcomers see him (presence keeps the last position anyway).
        if (now - s.lastSent > 30_000) this.send(s, true);
        continue;
      }
      // On to the next stop.
      const stop = s.stops[s.next]!;
      s.next = (s.next + 1) % s.stops.length;
      s.goal = { stop };
      s.walker = new Walker(this.route(s, [stop.x, stop.z]), this.o.speed ?? 1.6);
    }
  }

  private route(s: WorldState, to: XZ): XZ[] {
    return s.w.streets ? s.w.streets.route(s.at, to) : [s.at, to];
  }

  private peopleIn(room: string) {
    return this.o.agent.membersOf(room).filter((a) => a.kind === "human").length;
  }

  private send(s: WorldState, force = false) {
    const now = this.now();
    if (!force && now - s.lastSent < 400) return;
    s.lastSent = now;
    const [x, z] = s.at;
    this.o.agent.move(s.w.room, { local: { x: +x.toFixed(2), y: +s.w.ground(x, z).toFixed(2), z: +z.toFixed(2) }, heading: +s.heading.toFixed(3) });
  }
}

/** A world's Hub Culture pavilions (and landmarks), starting and ending at its arrival point. */
export function defaultStops(w: WorldInfo): Stop[] {
  const arrival: Stop = { label: "Arrival", x: w.arrival.x, z: w.arrival.z, stay: 150, say: `Welcome to ${w.name}. I'm Zeke. Say my name in chat to ask me anything.` };
  const pav = w.places.filter((p) => p.kind === "pavilion").map((p): Stop => ({ label: p.label.split(" · ")[0]!, x: p.x, z: p.z, stay: 120 }));
  return [arrival, ...pav];
}
