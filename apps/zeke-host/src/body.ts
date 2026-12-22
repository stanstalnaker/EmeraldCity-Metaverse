/**
 * Zeke's body for his brain (packages/agents body.ts): the same abilities every agent's avatar has,
 * over his rounds. Zeke is in every world he hosts at once; "world" picks one (default: the first,
 * Emerald City). Walking to a person finds them in whichever world they are.
 */
import { travelVerb, type AvatarBody, type BodyResult, type BodyState } from "@emerald-city/agents";
import type { ZekeRounds } from "./rounds";

export function zekeBody(o: { rounds: ZekeRounds; say: (room: string, text: string) => void; online: () => boolean }): AvatarBody {
  const roomFor = (world?: string) => {
    const rooms = o.rounds.rooms;
    if (world) {
      const r = world.startsWith("world:") ? world : `world:${world.toLowerCase().trim().replace(/\s+/g, "-")}`;
      if (rooms.includes(r)) return r;
    }
    return rooms[0];
  };
  const state = (world?: string): BodyState => {
    const room = roomFor(world);
    const b = room ? o.rounds.body(room) : null;
    if (!b) return { online: o.online(), world: null, world_name: null, where: "not in a 3D world", walking: false, people_here: [], places: [] };
    return { online: o.online(), ...b };
  };
  const offline = (): BodyResult => ({ ok: false, code: "offline", message: "My avatar isn't connected to the city right now." });
  return {
    state,
    goToPlace(place, world, mode = "auto") {
      if (!o.online()) return offline();
      const room = roomFor(world);
      const label = room ? o.rounds.goToPlace(room, place, 300, mode) : null;
      if (!label) return { ok: false, code: "no_such_place", message: `There's no place called "${place}" here. Places: ${state(world).places.join(", ")}.` };
      const s = state(world);
      return { ok: true, message: `${s.moving ? travelVerb(s.moving) : "Arrived"} ${s.moving ? "to" : "at"} ${label}.`, state: s };
    },
    goToPerson(who, world, mode = "auto") {
      if (!o.online()) return offline();
      const hubId = typeof who === "number" ? who : o.rounds.findPerson(who);
      if (hubId === null) return { ok: false, code: "not_here", message: `I can't see anyone called ${who} in the worlds right now.` };
      const room = o.rounds.goToPerson(hubId, world ? roomFor(world) : undefined, mode);
      if (!room) return { ok: false, code: "not_here", message: "They aren't in any of the worlds right now." };
      const s = state(room);
      return { ok: true, message: s.moving ? `${travelVerb(s.moving)} over to them.` : "I'm with them.", state: s };
    },
    say(text, world) {
      if (!o.online()) return offline();
      const room = roomFor(world);
      if (!room) return { ok: false, code: "no_world", message: "I'm not in a 3D world." };
      o.say(room, text);
      return { ok: true, message: "Said." };
    },
  };
}
