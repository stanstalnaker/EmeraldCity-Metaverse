/**
 * Where agents can be: every island in the archipelagos (Hub Culture's and members' Andromeda
 * archipelagos). Islands with a 3D world (Emerald City, Davos, Bermuda; Kauai and Ibiza next) have
 * places, ground heights and, where a real town is mapped, a street graph to walk. Islands without
 * one yet are on the archipelago map (presence room "map", positions as lat/lng).
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { HUB_ARCHIPELAGO, type Island } from "@emerald-city/archipelago";
import { AGENT_PLAN, House, ICON_PLAN, TECHLODGE_PLAN, wayBetween } from "./indoor";
import { placesOf, StreetGraph, type Place, type XZ } from "./nav";
import { groundHeight, matchVenues, TileGround, type OsmTown, type Venue, type WorldManifest } from "@emerald-city/world";

export interface WorldInfo {
  slug: string;
  name: string;
  room: string;
  places: Place[];
  arrival: { x: number; z: number; heading: number };
  ground: (x: number, z: number) => number;
  streets: StreetGraph | null;
  /** The walking way between two points: streets, stairs and round the furniture. */
  route: (from: XZ, to: XZ) => XZ[];
  /** Whether a point is inside a house agents can walk into. */
  indoors: (p: XZ) => boolean;
}

export interface Atlas {
  islands: Island[];
  worlds: Map<string, WorldInfo>;
  /** An island by slug or name ("Davos", "kauai"). */
  island(q: string): Island | undefined;
}

const dataDir = () => join(dirname(createRequire(import.meta.url).resolve("@emerald-city/world")), "..", "data");

export function loadWorld(slug: string, dir = dataDir()): WorldInfo | null {
  let w: WorldManifest;
  try {
    w = JSON.parse(readFileSync(join(dir, `${slug}.world.json`), "utf8")) as WorldManifest;
  } catch {
    return null;
  }
  let ground = (_x: number, _z: number) => w.defaultSpawn.position.y;
  if (w.terrain) {
    const raw = readFileSync(join(dir, w.terrain.heightmap));
    const h = new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2);
    const t = w.terrain;
    const tiles = t.tiles ? new TileGround(t.tiles, gunzipSync(readFileSync(join(dir, t.tiles.file)))) : null;
    ground = (x, z) => groundHeight(t, h, tiles, x, z);
  }
  let streets: StreetGraph | null = null;
  const places = placesOf(w);
  if (w.osm) {
    const town = JSON.parse(readFileSync(join(dir, w.osm), "utf8")) as OsmTown;
    streets = StreetGraph.fromTown(town);
    // Houses along the Promenade in Annual Meeting week: the same names people see over the doors.
    const list = join(dir, `${slug}-venues.json`);
    if (existsSync(list)) {
      const { venues } = JSON.parse(readFileSync(list, "utf8")) as { venues: Venue[] };
      const byId = new Map(town.buildings.map((b) => [b.id, b]));
      for (const [id, hosted] of matchVenues(town.buildings, venues.filter((v) => v.year >= 2027))) {
        const ring = byId.get(id)!.ring;
        const [x, z] = streets.onStreet([ring.reduce((t, p) => t + p[0], 0) / ring.length, ring.reduce((t, p) => t + p[1], 0) / ring.length]);
        for (const v of hosted) places.push({ id: `venue:${v.name}`, label: /^Promenade/.test(v.at) ? `${v.name} · ${v.at}` : v.name, x, z, kind: "landmark" });
      }
    }
  }
  const houses = (w.pavilions ?? []).flatMap((p) => {
    const plan = p.kind === "techlodge" ? TECHLODGE_PLAN : p.kind === "agent" ? AGENT_PLAN : ICON_PLAN;
    return [new House([p.position[0], p.position[2]], plan)];
  });
  return {
    slug,
    name: w.name,
    room: `world:${slug}`,
    places,
    arrival: { x: w.defaultSpawn.position.x, z: w.defaultSpawn.position.z, heading: w.defaultSpawn.rotationY ?? 0 },
    ground,
    streets,
    route: (from, to) => wayBetween(from, to, houses, streets ? (a, b) => streets.route(a, b) : null),
    indoors: (p) => houses.some((h) => h.holds(p)),
  };
}

export function loadAtlas(extraIslands: Island[] = [], dir?: string): Atlas {
  const islands = [...HUB_ARCHIPELAGO, ...extraIslands];
  const worlds = new Map<string, WorldInfo>();
  for (const i of islands) {
    if (!i.world || worlds.has(i.world)) continue;
    const w = loadWorld(i.world, dir);
    if (w) worlds.set(i.world, w);
  }
  return {
    islands,
    worlds,
    island(q: string) {
      const s = q.trim().toLowerCase();
      return islands.find((i) => i.slug === s || i.name.toLowerCase() === s) ?? islands.find((i) => i.name.toLowerCase().includes(s));
    },
  };
}
