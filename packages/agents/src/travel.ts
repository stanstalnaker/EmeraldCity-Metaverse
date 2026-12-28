/**
 * How agents get around the Andromeda worlds: the same three ways people do.
 *
 *  - walk      along the streets, at walking pace: for nearby places and people
 *  - fly       straight over the city, lifting off and landing (the Fly button): for across town
 *  - teleport  arrive at once (Go to / the map): for far away, or when someone is waiting
 *
 * Plus, between worlds, `travel` (agent-host) through a portal or across the archipelago, as the
 * Worlds button does. `auto` picks by distance. Every agent's host moves its avatar with a Journey,
 * so every agent travels the same way (packages/agents body.ts, docs/AGENT-BODY.md).
 */
import { routeLength, Walker, type XZ } from "./nav";

export type TravelMode = "walk" | "fly" | "teleport";
export type TravelRequest = TravelMode | "auto";

export const TRAVEL = {
  /** Up to this far (metres), walk. */
  walkUpTo: 150,
  /** Up to this far, fly (under a minute); beyond it, teleport, so nobody is left waiting. */
  flyUpTo: 600,
  /** An agent asked to walk further than this would take many minutes: go by distance instead. */
  walkAtMost: 300,
  /** Faster than people fly (28 m/s), so an agent can catch up with one. */
  flySpeed: 45,
  /** Cruising height above the ground while flying: over the rooftops. */
  flyHeight: 24,
  /** Going to a person is quicker: walk (briskly) only the last few steps, fly across the neighbourhood, else teleport. */
  person: { walkUpTo: 25, flyUpTo: 250, walkSpeed: 2.6, /** Seconds of chasing someone on the move before teleporting to them. */ chase: 8 },
} as const;

/** The way to cover a distance when the agent didn't choose. */
export function autoMode(distance: number): TravelMode {
  if (distance <= TRAVEL.walkUpTo) return "walk";
  if (distance <= TRAVEL.flyUpTo) return "fly";
  return "teleport";
}

/** The way to reach a person who is waiting, or on the move: seconds, however far away they are. */
export function modeToPerson(mode: TravelRequest, distance: number, chasing = 0): TravelRequest {
  const asked = sensibleMode(mode, distance);
  if (asked === "walk" || asked === "teleport") return asked;
  if (chasing > TRAVEL.person.chase) return "teleport";
  if (asked === "auto" && distance <= TRAVEL.person.walkUpTo) return "walk";
  return distance <= TRAVEL.person.flyUpTo ? "fly" : "teleport";
}

/** The mode for a trip an agent chose: as asked, except a walk too long to be of use to anyone. */
export function sensibleMode(mode: TravelRequest, distance: number): TravelRequest {
  return mode === "walk" && distance > TRAVEL.walkAtMost ? "auto" : mode;
}

/** The mode for a trip into, out of or within a house: nobody flies through a roof. */
export function indoorMode(mode: TravelRequest, distance: number): TravelRequest {
  const m = mode === "auto" ? autoMode(distance) : mode;
  return m === "fly" ? (distance <= TRAVEL.walkUpTo ? "walk" : "teleport") : m;
}

/** Reads a mode from free text ("fly", "Teleport", "go"): anything unknown is auto. */
export function travelMode(s: unknown): TravelRequest {
  const m = typeof s === "string" ? s.toLowerCase().trim() : "";
  return m === "walk" || m === "fly" || m === "teleport" ? m : "auto";
}

export interface JourneyStep {
  x: number;
  z: number;
  /** Metres above the ground (flying). */
  lift: number;
  heading: number;
  done: boolean;
}

/** One trip from here to there, by one mode. */
export class Journey {
  readonly mode: TravelMode;
  readonly to: XZ;
  private readonly walker: Walker | null;
  private flown = 0;
  private readonly length: number;
  private readonly seconds: number;
  private elapsed = 0;

  /**
   * `route` gives the street path for walking (from, to) => path; flying and teleporting go straight.
   */
  constructor(from: XZ, to: XZ, mode: TravelRequest, route: (from: XZ, to: XZ) => XZ[], walkSpeed = 1.6) {
    const straight = Math.hypot(to[0] - from[0], to[1] - from[1]);
    this.mode = mode === "auto" ? autoMode(straight) : mode;
    this.to = to;
    if (this.mode === "walk") {
      const path = route(from, to);
      this.walker = new Walker(path, walkSpeed);
      this.length = routeLength(path);
    } else {
      this.walker = this.mode === "fly" ? new Walker([from, to], TRAVEL.flySpeed) : null;
      this.length = straight;
    }
    this.seconds = this.walker ? this.length / (this.mode === "fly" ? TRAVEL.flySpeed : walkSpeed) : 0;
  }

  /** Seconds until it arrives. */
  get eta() {
    return Math.max(0, Math.ceil(this.seconds - this.elapsed));
  }

  /** Metres of the trip, for "Flying to City Hall (640 m)". */
  get distance() {
    return Math.round(this.length);
  }

  step(dt: number): JourneyStep {
    if (!this.walker) return { x: this.to[0], z: this.to[1], lift: 0, heading: 0, done: true };
    const s = this.walker.step(dt);
    this.elapsed += dt;
    if (this.mode !== "fly") return { ...s, lift: 0 };
    this.flown = Math.min(this.length, this.flown + dt * TRAVEL.flySpeed);
    // Lift off over the first stretch, cruise, and land over the last.
    const ramp = Math.max(1, Math.min(60, this.length / 3)), height = Math.min(TRAVEL.flyHeight, 4 + this.length / 6);
    const lift = s.done ? 0 : height * Math.min(1, this.flown / ramp, (this.length - this.flown) / ramp);
    return { ...s, lift: Math.max(0, lift) };
  }
}

/** In words, for the agent's log and the people it tells: "Flying to City Hall". */
export function travelVerb(mode: TravelMode): string {
  return mode === "walk" ? "Walking" : mode === "fly" ? "Flying" : "Teleporting";
}

/**
 * What every agent is told about moving around (body state and the decision prompt), so it
 * operates the world as fluidly as a person does.
 */
export const HOW_TO_MOVE = [
  "walk: along the streets, for anywhere close (under ~150 m)",
  "fly: straight over the city, for across town",
  "teleport: arrive at once, for far away or when someone is waiting for you",
  "worlds: Emerald City, Davos and the other islands are separate worlds; travel between them",
];
