/**
 * Emerald City 3D (Babylon.js 9). Renders a world manifest: streams the city's models, spawns at a
 * property (?pavilion_id=, compatible with the live site's links), teleports via the arrival kiosk
 * and lifts, and makes the ~150 property screens interactive.
 *
 * ?world=davos|bermuda  other worlds (default Emerald City) · ?look=legacy  flat legacy lighting for comparison · ?renderer=webgl  force WebGL2 · ?shot  no HUD
 * ?off=ssao,shadows,detail  switch individual effects off (debugging) · ?fly&pos=x,y,z&yaw=&pitch=  camera
 * ?mood=auto|day|golden|night  time of day (T cycles; auto follows local time) · ?intro  replay the arrival flight · ?skip_intro  skip it
 */
import { Ray, Scene, Tools, UniversalCamera, Vector3, type AbstractMesh } from "./babylon";
import type { Portal, ScreenContent, TeleportDestination, Venue, WorldManifest } from "@emerald-city/world";
import { hallSpawn, spawnFor } from "@emerald-city/world";
import davosHeights from "@emerald-city/world/data/davos.r16?url";
import bermudaHeights from "@emerald-city/world/data/bermuda.r16?url";
import davosTown from "@emerald-city/world/data/davos.osm.json?url";
import bermudaTown from "@emerald-city/world/data/bermuda.osm.json?url";
import davosTiles from "@emerald-city/world/data/davos.tiles.bin?url";
import bermudaTiles from "@emerald-city/world/data/bermuda.tiles.bin?url";
import davosVenues from "@emerald-city/world/data/davos-venues.json";
import { lotAddresses, villaAddresses, type OsmTown } from "@emerald-city/world";
import { buildTown, type Town } from "./town";
import { buildTiles, type TileMeshes } from "./tiles";
import { Plants, type Plant, type PlantKind } from "./plants";
import { Addresses } from "./addresses";
import { buildPavilions, iconInside } from "./pavilions";
import { buildVillas, villaFront } from "./villas";
import { buildLandscape, furnish, furnished } from "./landscape";
import { People } from "./people";
import { setupHelloHall } from "./hello";
import { groundAt } from "./hello/shape";
import { guardVisit } from "./crash-guard";
import { chooseQuality, limitTextures, chosenQuality, keepSharp, rememberAutoLight, runBenchmark, savedQuality, startPerfOverlay, skipSpecks } from "./perf";
import { setupNear } from "./near";
import { hush, speak } from "./speak";
import { chatLine, chatOffline, onSend, openChat, setupChat } from "./chat";
import { setupPhone } from "./phone";
import { setupTouchLook } from "./look";
import { buildSquareScreen, LiveScreens } from "./live-screens";
import { buildScheduleBoard } from "./schedule-board";
import { setupAgentBoard } from "./agent-board";
import { dressArrival, type ArrivalGarden } from "./arrival-garden";
import { ScreenFeeds } from "./screen-feeds";
import { openLive } from "./live-panel";
import { labelOf, openContent } from "./rooms";
import { nearestScreen, openerOf, opens, panelOpen } from "./screen-panel";
import { Screens } from "./screens";
import { setupInteractions } from "./interactions";
import { MAP_STOPS, setupHud } from "./hud";
import { setupMap, type MapMarker } from "./map";
import { createEngine } from "./engine";
import { moodAt } from "./daylight";
import { buildSnowfall } from "./snowfall";
import { MOODS, setupLegacyLook, setupRealism, type Mood } from "./realism";
import { flyIn, placeCard, PLACE_BLURBS, wantsFlight } from "./arrival";
import { WorldStreamer } from "./streaming";
import { crossesPortal, EYE, setupMovement } from "./movement";
import { setButton, setMember, setupUi, splash } from "./ui";
import { MemberApi, setupServices } from "./services";
import { setupDirect, type Direct } from "./direct";
import { AgentShop } from "./agent-shop";
import { applyLegacyFixups } from "./legacy-fixups";

const params = new URLSearchParams(location.search);
const WORLDS: Record<string, { load: () => Promise<{ default: unknown }>; heights?: string; town?: string; tiles?: string; venues?: Venue[] }> = {
  "emerald-city": { load: () => import("@emerald-city/world/data/emerald-city.world.json") },
  davos: { load: () => import("@emerald-city/world/data/davos.world.json"), heights: davosHeights, town: davosTown, tiles: davosTiles, venues: davosVenues.venues },
  bermuda: { load: () => import("@emerald-city/world/data/bermuda.world.json"), heights: bermudaHeights, town: bermudaTown, tiles: bermudaTiles },
};
const worldSlug = WORLDS[params.get("world") ?? ""] ? params.get("world")! : "emerald-city";
let world: WorldManifest;
/** Models and textures of the 2017-18 Unity worlds, converted (served like /legacy/, not committed). */
const unityBase = (import.meta.env.VITE_UNITY_ASSET_BASE as string | undefined) ?? "/unity/";
const assetBase = (import.meta.env.VITE_ASSET_BASE as string | undefined) ?? "/legacy/";
/**
 * Compressed city models (convert-legacy.mjs: GLB, meshopt geometry, WebP textures; about 12x
 * smaller). On with VITE_ASSET_FORMAT=glb or ?assets=glb; images (magazines, map, slideshow) still
 * come from assetBase.
 */
const glbFormat: "auto" | "all" | "off" =
  params.get("assets") === "glb" || import.meta.env.VITE_ASSET_FORMAT === "glb" ? "all" : params.get("assets") === "legacy" || import.meta.env.VITE_ASSET_FORMAT === "legacy" ? "off" : "auto";
const glbBase = (import.meta.env.VITE_MODEL_BASE as string | undefined) ?? "/unity/legacy/";
const useGlb = glbFormat === "all";
const modelBase = assetBase;
const legacyLook = params.get("look") === "legacy";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

async function main() {
  // Behind the beta gate, cross-site media (screens) must carry the beta session cookie.
  if (import.meta.env.VITE_GATE_URL) Tools.CorsBehavior = "use-credentials";
  world = (await WORLDS[worldSlug]!.load()).default as WorldManifest;
  const intro = splash(worldSlug, world.name);
  setupChat();
  setupPhone();
  const canvas = $<HTMLCanvasElement>("c");
  const t0 = performance.now();
  let readyAt: number | null = null;
  const { engine, kind } = await createEngine(canvas);
  const crashes = guardVisit();
  const q = chooseQuality(params.get("quality") ?? savedQuality(), crashes);
  limitTextures(engine, q.textures);
  const sharpness = keepSharp(engine, q);
  const scene = new Scene(engine);
  scene.collisionsEnabled = true;
  scene.gravity = new Vector3(0, -0.45, 0);
  if (params.has("shot")) document.querySelectorAll<HTMLElement>("#hud, #loading, #dock, #chat, #help, #compass, #splash, #tabbar, #pad").forEach((e) => (e.style.display = "none"));

  // First-person camera at the requested property (or the world default).
  const spawn = spawnFor(world, params.get("pavilion_id"));
  const camera = new UniversalCamera("eye", new Vector3(spawn.position.x, spawn.position.y + 1.7, spawn.position.z), scene);
  camera.rotation.y = spawn.rotationY;
  camera.minZ = 0.2; // near.ts widens it in the open
  camera.maxZ = world.terrain ? 24000 : 9000;
  camera.angularSensibility = 2200;
  camera.inertia = 0.5; // mouse look settles quickly; movement easing lives in movement.ts
  // Collisions, gravity and steps belong to the player body in movement.ts.
  camera.attachControl(canvas, true);
  setupTouchLook(camera, canvas);
  if (params.has("yaw")) camera.rotation.y = Number(params.get("yaw"));
  if (params.has("pitch")) camera.rotation.x = Number(params.get("pitch"));
  if (params.has("pos")) {
    const [x, y, z] = params.get("pos")!.split(",").map(Number);
    camera.position.set(x!, y!, z!);
  }

  const off = new Set((params.get("off") ?? "").split(","));
  const look = legacyLook
    ? setupLegacyLook(scene)
    : setupRealism(scene, camera, kind, {
        shadows: q.shadows && !off.has("shadows"), ssao: q.ssao && !off.has("ssao"), detail: params.has("detail"),
        shadowMapSize: q.shadowMapSize, cascades: q.cascades, msaa: q.msaa,
        // Mountains read best under a lower sun; the sky dome must fit inside the 24 km far plane.
        // In Davos the winter sun is low in the south-southeast (north is +z); islands get a higher sun.
        ...(world.terrain
          ? { sunDirection: params.has("sun") ? new Vector3(...(params.get("sun")!.split(",").map(Number) as [number, number, number])) : world.environment?.style === "alpine" ? new Vector3(-0.3, -0.42, 0.86) : new Vector3(-0.4, -0.7, 0.5), skySize: 27000, hazy: !!world.environment?.winter }
          : {}),
      });

  if (q.quality === "low") look.lighten?.();

  if (world.environment?.fog !== undefined && !legacyLook) scene.fogDensity = world.environment.fog;
  if (world.terrain && !legacyLook) {
    // Snow and open valleys: a little more sky light than the city.
    const sun = scene.getLightByName("sun");
    const fill = scene.lights.find((l) => l.getClassName() === "HemisphericLight");
    if (sun) sun.intensity = 3.0;
    if (fill) fill.intensity = 0.35;
    scene.environmentIntensity = 0.7;
  }
  if (world.environment?.style === "alpine") scene.fogColor.set(0.7, 0.8, 0.92);
  else if (world.terrain && !legacyLook) scene.fogColor.set(0.66, 0.82, 0.93); // sea haze

  // Time of day: by the sun over the world's own place (auto), or Day, Golden hour, Emerald night by
  // hand (T, Settings, ?mood=). A choice is remembered on this device.
  const store = (k: string, v?: string) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {
      /* private browsing: just don't remember */
    }
    return null;
  };
  const isMood = (m: string | null): m is Mood => MOODS.some((x) => x.id === m);
  const asked = params.get("mood") ?? store("ec.mood");
  let autoMood = !isMood(asked);
  const localMood = () => moodAt(new Date(), world.environment?.place);
  let mood: Mood = isMood(asked) ? asked : localMood();
  if (look.setMood && mood !== "day") look.setMood(mood);

  // Emerald City's deluxe glass villas (in place of the 2017 type-4 houses).
  if (world.villas?.length) look.adopt(buildVillas(scene, world.villas));
  let mapTown: OsmTown | null = null;
  // The Hello World conference hall, among its palms.
  // On phones it is built when you come near: it stands a kilometre from the plaza and paints some 60 MB of pictures.
  const halls = legacyLook ? [] : [...(world.halls ?? [])], HALL_NEAR = q.quality === "low" ? 600 : Infinity;
  const hallsNear = (x: number, z: number) => {
    for (const h of halls.filter((h) => Math.hypot(h.position[0] - x, h.position[2] - z) < HALL_NEAR)) {
      halls.splice(halls.indexOf(h), 1);
      setupHelloHall(scene, camera, h, (m) => look.adopt(m), q.quality === "low" ? 85 : q.quality === "medium" ? 150 : 220);
    }
  };
  hallsNear(camera.position.x, camera.position.z);
  const siteUrl = (import.meta.env.VITE_SITE_URL as string | undefined) ?? "https://beta.hubculture.city";
  const agentBoard = !legacyLook && world.agentBoard ? setupAgentBoard(scene, camera, world.agentBoard, siteUrl) : null;
  if (agentBoard) look.adopt(agentBoard.meshes);
  // Landscape worlds (Davos, Bermuda): terrain, forest, water, imported shapes and models, portals.
  const landscape = world.terrain || world.primitives?.length || world.portals?.length || world.generated?.length
    ? await buildLandscape(scene, params.has("lite") ? { ...world, trees: undefined, meshes: [] } : world, WORLDS[worldSlug]!.heights ?? null, unityBase, WORLDS[worldSlug]!.tiles ?? null)
    : null;
  // Ground, houses and plants arrive around the viewer: how far depends on the device.
  let town: Town | null = null, groundTiles: TileMeshes | null = null, plants: Plants | null = null;
  const reach = q.quality === "low" ? { ground: 0.6, near: 380, far: 2600, tree: 85, trees: 750 } : q.quality === "medium" ? { ground: 1, near: 700, far: 6000, tree: 150, trees: 1300 } : { ground: 1.4, near: 1000, far: 12000, tree: 220, trees: 2000 };
  // The imported house's furniture comes when somebody is near it, and never holds up the start.
  const house = params.has("lite") ? null : furnished(world), HOUSE_NEAR = q.quality === "low" ? 25 : 120;
  let furnishing = false;
  const furnishNear = (x: number, z: number) => {
    if (!house || !landscape || furnishing || Math.hypot(x - house.x, z - house.z) > house.r + HOUSE_NEAR) return;
    furnishing = true;
    void furnish(scene, world, unityBase).then((m) => {
      landscape.meshes.push(...m);
      look.adopt(m);
    });
  };
  /** Everything around a point, built now: before the first frame and before each arrival. */
  const readyAround = (x: number, z: number) => {
    hallsNear(x, z);
    groundTiles?.preload(x, z);
    town?.preload(x, z);
    plants?.update(x, z);
    furnishNear(x, z);
  };
  if (landscape) {
    look.adopt(landscape.meshes);
    const ground = (x: number, z: number) => landscape.surfaceAt(x, z) ?? landscape.groundAt(x, z) ?? 0;
    const tropical = world.terrain?.style === "tropical";
    const winter = !!world.environment?.winter;
    const sea = world.environment?.water?.find((w) => w.kind === "ocean")?.center[1] ?? null;
    const adopt = (m: AbstractMesh[]) => look.adopt(m), release = (m: AbstractMesh[]) => look.release(m);
    if (landscape.tiles && landscape.groundMaterial) groundTiles = buildTiles(scene, world.terrain!, landscape.tiles, landscape.groundMaterial, sea, reach.ground, adopt, release, landscape.groundAt, winter);
    if (world.trees && !params.has("lite")) {
      const kinds: PlantKind[] = tropical ? ["palm", "palmetto", "cedar", "poinciana", "broadleaf", "hibiscus", "oleander", "bougainvillea", "hedge", "agave"] : ["spruce", "larch", "birch", "hedge"];
      plants = new Plants(scene, kinds, { near: reach.tree, far: tropical ? reach.trees : reach.trees * 2.2 }, adopt, winter);
      const own = new Map<PlantKind, Plant[]>();
      world.trees.instances.forEach(([x, y, z, k], i) => {
        // The valley's woods are spruce with larch among them; Ariel Sands keeps its palms.
        const kind: PlantKind = tropical ? "palm" : (i * 7919) % 100 < 22 ? "larch" : "spruce";
        (own.get(kind) ?? own.set(kind, []).get(kind)!).push([x, y, z, tropical ? k * 0.95 : k, (i * 2.399) % 6.283, ((i * 37) % 100) / 100]);
      });
      if (tropical) arielGarden(own, ground);
      // The AGENT's garden: a tall spruce, frosted birches and low shrubs behind the stone walls.
      const agent = world.pavilions?.find((p) => p.kind === "agent");
      if (agent) for (const [kind, x, z, k, turn] of [["spruce", -10.6, -3, 1, 0.4], ["birch", -9.8, 5.5, 1.05, 2], ["birch", 7.6, 9.6, 1.1, 4], ["birch", 0.5, -12.6, 0.8, 1], ["hedge", -8.2, -4.1, 0.8, 1], ["hedge", -7.4, -5.2, 0.6, 3], ["hedge", -4.4, -8, 0.7, 5], ["hedge", -0.4, -8.7, 0.6, 2]] as [PlantKind, number, number, number, number][]) {
        const px = agent.position[0] + x, pz = agent.position[2] + z;
        (own.get(kind) ?? own.set(kind, []).get(kind)!).push([px, ground(px, pz), pz, k, turn, 0.6]);
      }
      plants.set("world", own);
    }
    // A real town from OpenStreetMap: buildings, streets, railway and river on the terrain.
    const townUrl = WORLDS[worldSlug]!.town;
    if (world.osm && townUrl && !params.has("notown")) {
      mapTown = (await (await fetch(townUrl)).json()) as OsmTown;
      town = buildTown(scene, mapTown, ground, {
        style: tropical ? "tropical" : "alpine", winter, keepClear: [...(world.pavilions ?? []).filter((p) => p.kind === "agent").map((p): [number, number, number] => [p.position[0], p.position[2], 13.5]), ...floorSpots(), ...squareSpots()], sea, tiles: landscape.tiles, plants, near: reach.near, far: reach.far, planting: tropical ? reach.trees : reach.near,
        venues: WORLDS[worldSlug]!.venues?.map((v) => (v.year < 2027 ? { ...v, name: `${v.name} (${v.year})` } : v)), adopt, release,
      });
      // The houses along the Promenade, as places to go.
      for (const v of town.venues().sort((a, b) => a.venue.name.localeCompare(b.venue.name))) {
        if (world.teleports.some((t) => Math.hypot(t.position.x - v.x, t.position.z - v.z) < 6 && t.label.includes(v.venue.name))) continue;
        world.teleports.push({ id: `venue:${v.venue.name}`, label: /^Promenade/.test(v.venue.at) ? `${v.venue.name} · ${v.venue.at}` : v.venue.name, position: { x: v.x, y: ground(v.x, v.z), z: v.z }, rotationY: v.yaw, group: "kiosk", theme: v.venue.year < 2027 ? "Davos 2026, not yet listed for 2027" : "Davos 2027" });
      }
    }
    readyAround(camera.position.x, camera.position.z);
    // Hub Culture's pavilions (the ICON, the AGENT) on their open ground.
    if (world.pavilions?.length) {
      const ground = (x: number, z: number) => landscape.surfaceAt(x, z) ?? landscape.groundAt(x, z) ?? 0;
      const pav = buildPavilions(scene, world.pavilions, ground, winter);
      for (const s of world.liveScreens ?? []) if (s.position) pav.push(...buildSquareScreen(scene, s, world.pavilions, ground, winter));
      const icon = world.pavilions.find((p) => p.kind === "icon");
      if (icon) pav.push(...buildScheduleBoard(scene, camera, icon, ground, winter));
      landscape.meshes.push(...pav);
      look.adopt(pav);
    }
    // Heightmap worlds stand you on the terrain in movement.ts; the city keeps collision gravity.
    if (world.terrain) scene.gravity = Vector3.Zero();
  }

  const fogBase = { mode: scene.fogMode, density: scene.fogDensity, color: scene.fogColor.clone() };
  const interactions = setupInteractions(scene, camera, world, assetBase, (at, yaw) => {
    // The kiosk's destinations carry no facing; the map's matching stop does.
    const stop = MAP_STOPS.find((st) => Math.hypot(st.pos[0] - at.x, st.pos[2] - at.z) < 3);
    void arrive(at, yaw ?? (worldSlug === "emerald-city" ? stop?.yaw : undefined));
  }, fogBase);

  // Live screens in the world (images, video, YouTube stills, title cards). The beta site serves zone
  // content and proxies media; without it (local dev) screens show title cards.
  const cityApi = (import.meta.env.VITE_CITY_API as string | undefined) ?? null;
  const liveScreens = legacyLook ? null : new Screens(scene, camera, cityApi);

  // The conference hall's big screen. (A world with pavilions builds its square's with them.)
  if (!legacyLook && !world.pavilions?.length)
    for (const s of world.liveScreens ?? [])
      if (s.position) look.adopt(buildSquareScreen(scene, s, [{ label: "Hello World" }, { label: "18 to 22 January 2027" }], (x, z) => (world.halls ?? []).reduce((y, h) => groundAt(h.position, h.rotationY, x, z) ?? y, s.position![1]), false, "HUB CULTURE · EMERALD CITY"));

  // The LED walls and the square's big screen, for live broadcasts (docs/SCREENS.md).
  const stages = new LiveScreens(scene, world.liveScreens ?? []);

  // Screens: mesh name → what it shows.
  const screens = new Map(world.screens.map((s) => [s.mesh, s.content]));
  const wireScreens = (meshes: AbstractMesh[]) => {
    for (const mesh of meshes) {
      const c = screens.get(mesh.name);
      if (c) opens([mesh], { label: labelOf(mesh.name, c), open: () => openContent(siteUrl, mesh.name, c, liveScreens?.shows(mesh) ?? null) });
    }
  };
  let feeds: ScreenFeeds | null = null;
  for (const s of stages.list()) {
    const mesh = stages.mesh(s.id)!, gallery = mesh.metadata?.iconGallery ? iconPhotos() : "";
    opens([mesh], { label: s.label, open: () => openLive(stages, s, siteUrl, gallery, (id) => feeds?.state(id) ?? "off") });
  }

  // Keep building around the viewer, a few milliseconds at a time.
  if (town || groundTiles || plants) {
    let tick = 0;
    scene.onBeforeRenderObservable.add(() => {
      const { x, z } = camera.position, slow = q.quality === "low" ? 3 : 6;
      if (tick % 15 === 0) furnishNear(x, z);
      if (++tick % 3 === 0) groundTiles?.update(x, z, slow * 0.6);
      else if (tick % 3 === 1) town?.update(x, z, slow);
      else plants?.update(x, z);
    });
  }

  const terrainMeshes: AbstractMesh[] = [];
  /** The lily leaf and its water, laid over the plaza you arrive on. */
  let garden: ArrivalGarden | null = null;
  const streamer = new WorldStreamer(scene, world, modelBase, {
    onLoaded(model, container) {
      // Make the world solid. The legacy client did this per model in callbacks we don't run;
      // without it, gravity drops you through the ground and you only see sky.
      for (const mesh of container.meshes) {
        if (mesh.getTotalVertices() === 0) continue;
        mesh.checkCollisions = true;
        if (/collider|collision/i.test(mesh.name)) mesh.isVisible = false;
        // The 2017 houses' glazing has no door: let people step through it into the house.
        if (/^house_type_3_glass$/.test(mesh.material?.name ?? "")) mesh.checkCollisions = false;
      }
      applyLegacyFixups(container.meshes); // before look.adopt: realism copies their alpha
      if (q.quality === "low") skipSpecks(container.meshes);
      look.adopt(container.meshes);
      interactions.adopt(container.meshes);
      // after look.adopt, so the realism pass leaves screen materials alone
      wireScreens([...container.meshes, ...(liveScreens?.adopt(container.meshes, screens) ?? [])]);
      if (model.id === "terrain") terrainMeshes.push(...container.meshes);
      if (model.id === "arrival" && !legacyLook) {
        garden = dressArrival(scene, container.meshes, new Map(world.teleports.filter((t) => t.group === "kiosk").map((t) => [t.id, t])), q.quality);
        if (garden) {
          look.adopt(garden.meshes);
          look.release(container.meshes.filter((m) => m.name === "floor")); // a low sun would draw the leaf's own facets on it as shadows
          garden.setMood(mood);
          garden.follow(camera.position.x, camera.position.z);
        }
      }
    },
    onUnloaded(model, container) {
      if (model.id === "arrival" && garden) {
        look.release(garden.meshes);
        garden.dispose();
        garden = null;
      }
      look.release(container.meshes);
      liveScreens?.release(container.meshes);
    },
    onProgress(loading, loaded) {
      const text = loading ? `Loading ${loading} building${loading > 1 ? "s" : ""}… ${loaded} ready` : "";
      intro.status(text || "Almost there…");
      $("loading").textContent = text;
      $("loading").style.display = text ? "" : "none";
    },
  }, 1.3, glbFormat, glbBase);

  if (q.quality !== "low") setupNear(scene, camera); // phones keep their processor for drawing

  // Load what's around the spawn before showing the first frame (avoids falling through terrain).
  await streamer.preload(camera.position);
  if (landscape) terrainMeshes.push(...landscape.meshes.filter((m) => m.name === "terrain"));
  // City portals stand on the real floor under them (the city's ground is its models, known only now).
  if (!world.terrain)
    for (const p of landscape?.portals ?? []) {
      const hit = scene.pickWithRay(new Ray(new Vector3(p.position[0], p.position[1] + 20, p.position[2]), Vector3.Down(), 60), (m) => m.checkCollisions && m.isEnabled() && !m.name.startsWith("portal-"));
      const root = scene.getTransformNodeByName(`portal-${p.to}`);
      if (hit?.pickedPoint && root) root.position.y = p.position[1] = hit.pickedPoint.y;
    }
  setInterval(() => {
    streamer.update(camera.position);
    hallsNear(camera.position.x, camera.position.z);
    // Safety net: if you ever fall out of the world, return to the spawn point.
    if (camera.position.y < -150) {
      camera.position.set(spawn.position.x, spawn.position.y + 1.7, spawn.position.z);
      camera.rotation.y = spawn.rotationY;
    }
  }, 500);

  // Whose avatar a pointer is on or beside, if anyone's.
  const avatarAt = (meta: { avatarOf?: number; zekeHost?: boolean } | undefined, e: { clientX: number; clientY: number; pointerType?: string }): number | "zeke" | null => {
    if (meta?.zekeHost || meta?.avatarOf === -1) return "zeke";
    if (meta?.avatarOf && meta.avatarOf > 0) return meta.avatarOf;
    const rect = canvas.getBoundingClientRect();
    const touch = e.pointerType === "touch";
    return people?.avatarNear(e.clientX - rect.left, e.clientY - rect.top, touch ? 34 : 20) ?? null;
  };
  // Pointing at someone shows who they are and that a click reaches them.
  const hint = document.createElement("div");
  hint.id = "avatar-hint";
  hint.className = "glass hair";
  document.body.append(hint);
  let hintAt = 0;
  scene.onPointerMove = (e, pick) => {
    if (e.pointerType === "touch" || e.buttons) return hint.classList.remove("open");
    const now = performance.now();
    if (now - hintAt < 90) return;
    hintAt = now;
    const who = avatarAt(pick?.pickedMesh?.metadata, e);
    const a = typeof who === "number" ? people?.actor(who) : null;
    const thing = who === null ? openerOf(pick?.pickedMesh) : null;
    if (!thing && (who === null || (who !== "zeke" && !a))) {
      canvas.style.cursor = "";
      return hint.classList.remove("open");
    }
    canvas.style.cursor = "pointer";
    hint.innerHTML = thing ? `<b>${esc(thing.label)}</b> <small class="muted">click to open</small>` : who === "zeke"
      ? `<b class="agent-name">Zeke</b> <small class="muted">click to ask</small>`
      : `<b${a!.kind === "agent" ? ` class="agent-name"` : ""}>${esc(a!.displayName)}</b> <small class="muted">click to message</small>`;
    hint.style.left = `${e.clientX + 14}px`;
    hint.style.top = `${e.clientY + 16}px`;
    hint.classList.add("open");
  };
  canvas.addEventListener("pointerleave", () => hint.classList.remove("open"));

  /**
   * Run once the press ends, if it was a click and not a drag to look around. The engine gives the canvas
   * the keyboard on press and again on release, so anything that puts the cursor in a text box has to
   * come after both: these listeners are on the window's bubble phase, after the canvas's own.
   */
  const onRelease = (down: { pointerId: number; clientX: number; clientY: number }, then: () => void) => {
    const end = (e: PointerEvent) => {
      if (e.pointerId !== down.pointerId) return;
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      if (e.type === "pointerup" && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 10) then();
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };
  let walkHere: ((e: { clientX: number; clientY: number }) => void) | null = null;
  // Click a screen to see what it shows.
  scene.onPointerDown = (_evt, pick) => {
    // Someone you can see: a click on them, or just beside them (avatars are slim), opens their card.
    // Zeke, wherever he stands, opens a conversation with him.
    const who = avatarAt(pick?.pickedMesh?.metadata, _evt);
    if (who === "zeke") return onRelease(_evt, () => openChat("zeke"));
    if (who !== null && direct) return direct.card(who, _evt.clientX, _evt.clientY);
    const walk = () => {
      if (_evt.pointerType === "touch") onRelease(_evt, () => walkHere?.(_evt));
    };
    if (!pick?.hit || !pick.pickedMesh) return walk(); // floors aren't click targets, but can be walked to
    // Any screen, anywhere: on release, so that dragging across one to look around doesn't open it.
    const thing = openerOf(pick.pickedMesh);
    const point = pick.pickedPoint;
    if (thing) return onRelease(_evt, () => void ((point && thing.tap?.(point)) || thing.open()));
    const portalTo = pick.pickedMesh.metadata?.portal as string | undefined;
    const portal = landscape?.portals.find((p) => p.to === portalTo);
    if (portal) return travel(portal);
    if (interactions.click(pick.pickedMesh, pick.pickedPoint)) return;
    walk();
  };
  // The mouse wheel over a list on a screen scrolls it.
  let turned = 0;
  canvas.addEventListener("wheel", (e) => {
    const r = canvas.getBoundingClientRect(), thing = openerOf(scene.pick(e.clientX - r.left, e.clientY - r.top)?.pickedMesh);
    if (!thing?.wheel) return void (turned = 0);
    e.preventDefault();
    turned += e.deltaY * (e.deltaMode ? 30 : 1);
    if (Math.abs(turned) < 40) return; // a trackpad sends many small turns
    thing.wheel(Math.sign(turned));
    turned = 0;
  }, { passive: false });
  // Standing in front of a screen: a button for it, since on a phone nothing else says it can be opened.
  const tap = document.createElement("button");
  tap.id = "screen-tap";
  tap.className = "glass hair";
  let facing: ReturnType<typeof nearestScreen> = null;
  tap.onclick = () => facing?.open();
  if (!params.has("shot")) document.body.append(tap);
  setInterval(() => {
    const next = panelOpen() || document.hidden ? null : nearestScreen(camera);
    if (next === facing) return;
    facing = next;
    if (next) tap.innerHTML = `<b>${esc(next.label)}</b><span>Open</span>`;
    tap.classList.toggle("open", !!next);
  }, 400);
  scene.onBeforeRenderObservable.add(() => {
    interactions.tick();
    garden?.follow(camera.position.x, camera.position.z);
  });
  // Walk, run, jump, fly; terrain worlds stand on the heightmap (cheaper than 260k-vertex collisions).
  // The city is flat but for the hall's mound.
  const hallGround = (x: number, z: number) => {
    for (const h of world.halls ?? []) {
      const y = groundAt(h.position, h.rotationY, x, z);
      if (y !== null) return y;
    }
    return null;
  };
  const mover = setupMovement(scene, camera, { groundAt: (x, z) => hallGround(x, z) ?? landscape?.surfaceAt(x, z) ?? landscape?.groundAt(x, z) ?? null, flying: params.has("fly") });
  // Portals: walk (or fly) through one, or click it, to travel to that world.
  let travelling = false;
  const travelTo = (slug: string, label: string) => {
    if (travelling) return;
    travelling = true;
    const q = new URLSearchParams(location.search);
    for (const k of ["pos", "yaw", "pitch", "pavilion_id"]) q.delete(k);
    if (slug === "emerald-city") q.delete("world");
    else q.set("world", slug);
    $("travel-to").textContent = label;
    $("travel").classList.add("on");
    setTimeout(() => (location.search = q.toString()), 650);
  };
  const travel = (p: Portal) => travelTo(p.to, p.label);
  mover.onMove((from, to) => {
    // A jump of more than a few metres in one frame is a teleport (Go to, the map), not walking or
    // flying through a portal: its straight line must not count as passing through one.
    if (Vector3.DistanceSquared(from, to) > 25 * 25) return;
    for (const p of landscape?.portals ?? []) if (crossesPortal(from, to, p)) return travel(p);
  });
  setupHud({ camera, assetBase, onTeleport: () => { mover.sync(); streamer.update(camera.position); }, fly: params.has("fly"), onFly: (on) => mover.setFlying(on), onStick: (x, y) => mover.setStick(x, y), onLift: (y) => mover.setLift(y) });
  // Double-click the floor to walk there; on a touch screen, one tap.
  const walkTo = (clientX: number, clientY: number) => {
    const r = canvas.getBoundingClientRect();
    const hit = scene.pick(clientX - r.left, clientY - r.top, (m) => (m.isPickable || m.checkCollisions) && m.isEnabled() && m.isVisible);
    const n = hit?.getNormal(true);
    if (!hit?.pickedPoint || !n || n.y < 0.6 || Vector3.Distance(hit.pickedPoint, camera.position) > 300) return;
    mover.goTo(hit.pickedPoint);
    showRipple(clientX, clientY);
  };
  walkHere = (e) => {
    if (!mover.flying) walkTo(e.clientX, e.clientY);
  };
  canvas.addEventListener("dblclick", (e) => walkTo(e.clientX, e.clientY));

  /**
   * Teleport to a place given by its floor (kiosk, lifts, map, Go to). The building there may not be
   * loaded yet, so hold still until it is, then stand on the floor actually under that spot: never
   * inside or under it (destinations from the legacy data aren't always exactly on the floor).
   */
  let arrivals = 0;
  const arrive = async (at: Vector3, yaw?: number) => {
    const n = ++arrivals;
    camera.position.set(at.x, at.y + EYE, at.z);
    if (yaw !== undefined) camera.rotation.y = yaw;
    mover.setPaused(true);
    await streamer.preload(camera.position);
    if (n !== arrivals) return; // a newer teleport took over
    readyAround(at.x, at.z);
    const hit = scene.pickWithRay(new Ray(new Vector3(at.x, at.y + 1.2, at.z), Vector3.Down(), 40), (m) => m.checkCollisions && m.isEnabled() && m.name !== "player-body" && !m.name.startsWith("portal-"));
    let x = at.x, z = at.z;
    // Davos: a stop can fall inside an OpenStreetMap building (a station hall, a museum). Step out
    // to the nearest open ground, searching rings outward.
    // A roof overhead, looking down from above (an upward ray would also catch walls sunk into slopes).
    const indoors = (px: number, pz: number, y: number) =>
      !!scene.pickWithRay(new Ray(new Vector3(px, y + 60, pz), Vector3.Down(), 59), (m) => m.checkCollisions && m.name.startsWith("town-"))?.hit;
    const groundY = (px: number, pz: number) => landscape?.surfaceAt(px, pz) ?? landscape?.groundAt(px, pz) ?? at.y;
    if (world.osm && indoors(x, z, groundY(x, z)))
      search: for (let r = 4; r <= 40; r += 4)
        for (let k = 0; k < 12; k++) {
          const px = at.x + Math.sin((k / 12) * Math.PI * 2) * r, pz = at.z + Math.cos((k / 12) * Math.PI * 2) * r;
          if (!indoors(px, pz, groundY(px, pz))) {
            // A few metres more, if that is open too, so the building is in view rather than in your face.
            const s = (r + 10) / r, fx = at.x + (px - at.x) * s, fz = at.z + (pz - at.z) * s;
            const far = !indoors(fx, fz, groundY(fx, fz));
            x = far ? fx : px;
            z = far ? fz : pz;
            // Face the place you came for.
            camera.rotation.y = Math.atan2(at.x - x, at.z - z);
            break search;
          }
        }
    const moved = x !== at.x || z !== at.z;
    const floor = moved ? groundY(x, z) : (hit?.pickedPoint?.y ?? groundY(x, z));
    camera.position.set(x, floor + EYE, z);
    // Facing uphill, look up the slope: level, you would see mostly the road.
    if (yaw !== undefined && landscape && !params.has("pitch")) {
      const ahead = groundY(x + Math.sin(camera.rotation.y) * 8, z + Math.cos(camera.rotation.y) * 8);
      camera.rotation.x = -Math.min(0.28, Math.max(0, Math.atan2(ahead - floor, 8)));
    }
    mover.setPaused(false);
  };
  // Places to go in this world: arrival kiosk destinations and property entrances.
  const goTo = (pos: Vector3, yaw?: number) => void arrive(pos, yaw);
  // The spawn heights in the legacy data are camera heights: stand on the real floor from the start,
  // instead of dropping 2-5 m as the world appears.
  if (!params.has("pos")) void arrive(new Vector3(spawn.position.x, spawn.position.y, spawn.position.z), params.has("yaw") ? undefined : spawn.rotationY);
  // "You're at …" when you reach one of the city's places.
  const card = placeCard(
    worldSlug === "emerald-city"
      ? [...MAP_STOPS.map((st) => ({ label: st.label, x: st.pos[0], z: st.pos[2] })), ...world.teleports.filter((t) => t.id.startsWith("hub-")).map((t) => ({ label: t.label, x: t.position.x, z: t.position.z }))].map((s) => ({ ...s, blurb: PLACE_BLURBS[s.label] }))
      : world.teleports.filter((t) => t.group === "kiosk").map((t) => ({ label: t.label, x: t.position.x, z: t.position.z })),
    () => camera.position,
  );
  const moodButtons = document.querySelectorAll<HTMLButtonElement>("#mood-seg button");
  const showMood = () => moodButtons.forEach((b) => b.classList.toggle("on", b.dataset.mood === (autoMood ? "auto" : mood)));
  const snowfall = world.environment?.winter && !legacyLook && !matchMedia("(prefers-reduced-motion: reduce)").matches
    ? buildSnowfall(scene, camera, q.quality === "low" ? 700 : q.quality === "medium" ? 1500 : 2400)
    : null;
  const lightSnow = () => snowfall?.setLight(mood === "day" ? 1 : mood === "golden" ? 0.8 : 0.32);
  lightSnow();
  const setMood = (m: Mood, announce = true) => {
    if (!look.setMood) return;
    mood = m;
    lightSnow();
    look.setMood(m);
    garden?.setMood(m);
    // The underwater effect hands the haze back to this when you surface.
    fogBase.color.copyFrom(scene.fogColor);
    fogBase.density = scene.fogDensity;
    showMood();
    if (announce) card.show(autoMood ? "Local time" : "Time of day", MOODS.find((x) => x.id === m)!.label);
  };
  /** What someone picks: a time of day, or the real one where this world is. */
  const chooseMood = (m: string) => {
    autoMood = m === "auto";
    store("ec.mood", m);
    setMood(autoMood ? localMood() : (m as Mood));
  };
  if (look.setMood) {
    showMood();
    moodButtons.forEach((b) => (b.onclick = () => chooseMood(b.dataset.mood!)));
    // Evening falls while you are here.
    setInterval(() => autoMood && localMood() !== mood && setMood(localMood()), 60_000);
    window.addEventListener("keydown", (e) => {
      const t = e.target as HTMLElement | null;
      if ((t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "t" || e.key === "T") {
        const all = ["auto", ...MOODS.map((x) => x.id)];
        chooseMood(all[(all.indexOf(autoMood ? "auto" : mood) + 1) % all.length]!);
      }
    });
  } else document.getElementById("mood-seg")?.closest(".row")?.remove();
  // Local development: a handle for scripted checks (screenshots from set viewpoints).
  if (import.meta.env.DEV) Object.assign(window, { __city: { scene, camera, goTo, people: () => people, ground: (x: number, z: number) => landscape?.surfaceAt(x, z) ?? 0, places: world.teleports, stages } });
  // Services: People, Wallet (Ven), Profile, through the beta gate's member API.
  // On the live site (vr.hubculture.city) they come from hubculture.city/city/api instead (VITE_MEMBER_API).
  const gateUrl = (import.meta.env.VITE_GATE_URL as string | undefined) ?? null;
  const memberApi = (import.meta.env.VITE_MEMBER_API as string | undefined) ?? null;
  if (stages.list().length) feeds = new ScreenFeeds(stages, `${siteUrl}/city/api`); // what's on the live screens
  services = setupServices({
    api: MemberApi.from(memberApi, gateUrl),
    world: worldSlug,
    message: (hubId, mine) => {
      const owner = people?.me?.hubId;
      if (mine && owner) direct?.open(hubId, false, { kind: "agent", hubId, displayName: mine, avatarUrl: null, ownerHubId: owner, variant: "ai__ai", scopes: [] });
      else direct?.open(hubId);
    },
    here: () => people?.here() ?? [],
    goTo: (hubId) => {
      const spot = people?.spotNear(hubId);
      if (!spot) return false;
      // Like every other jump: wait for the buildings there, then stand on the real floor.
      goTo(new Vector3(spot.position.x, spot.position.y - EYE, spot.position.z), spot.yaw);
      return true;
    },
    siteUrl,
    gateUrl,
    signOutUrl: gateUrl ? `${gateUrl}/_gate/logout` : memberApi ? `${siteUrl}/logout` : null,
    signInLinked: !!(gateUrl || import.meta.env.VITE_SIGNIN_URL),
  });
  // Properties go by name and street address ("Zeke Terrace · 001 Radiant Lane"), not by number.
  const addresses = lotAddresses(world);
  const names = new Map<string, string>(world.zones.map((z) => [String(z.pavilionId), z.pavilionName]));
  const villaOwners = new Map<string, string>(); // villa lot → the property standing there
  const linked = params.get("pavilion_id");
  let linkedLot: string | undefined; // the villa of the property in the link, which has no spawn of its own
  try {
    const feed = (await (await fetch(`${siteUrl}/city/api/property-designs`, { signal: AbortSignal.timeout(2500) })).json()) as {
      items?: { pavilionId: number; name?: string; lot?: string | null }[];
      names?: { pavilionId: number; name: string }[];
    };
    for (const it of [...(feed.names ?? []), ...(feed.items ?? [])]) if (it.name) names.set(String(it.pavilionId), it.name);
    for (const it of feed.items ?? []) if (it.lot && it.name) villaOwners.set(it.lot, it.name);
    linkedLot = feed.items?.find((it) => it.lot && String(it.pavilionId) === linked)?.lot ?? undefined;
  } catch {
    // the site's feed is optional; names from the world data still show
  }
  const propertyLabel = (id: string) => [names.get(id) ?? `Property ${id}`, addresses.get(id)].filter(Boolean).join(" · ");
  const villaStreet = villaAddresses(world);
  if (linked && worldSlug === "emerald-city" && !world.spawns[linked] && !hallSpawn(world, linked)) {
    const villa = world.villas?.find((v) => v.id === linkedLot);
    if (villa) {
      const { position, yaw } = villaFront(villa);
      goTo(position, yaw);
    } else logLine(`${names.get(linked) ?? "That property"} has no building in Emerald City yet, so you're at the arrival point.`);
  }
  const villaLabel = (id: string) => `${villaOwners.get(id) ?? "Glass villa (available)"} · ${villaStreet.get(id)}`;
  // The map (M), for every world: streets, portals, pavilions, landmarks, properties, people, you.
  {
    const ui = (f: string) => `${assetBase}models/ui/${f}`;
    const stand = (x: number, y: number, z: number, yaw?: number) => () => goTo(new Vector3(x, y, z), yaw);
    const toPortal = (p: Portal) => () => {
      // Stand a few metres in front of it, facing it, so one step forward goes through.
      const a = world.defaultSpawn.position;
      const dx = a.x - p.position[0], dz = a.z - p.position[2], d = Math.hypot(dx, dz) || 1;
      const x = p.position[0] + (dx / d) * 5, z = p.position[2] + (dz / d) * 5;
      goTo(new Vector3(x, p.position[1], z), Math.atan2(p.position[0] - x, p.position[2] - z));
    };
    const markers: MapMarker[] = [
      ...(world.portals ?? []).map((p) => ({ label: `Portal to ${p.label}`, x: p.position[0], z: p.position[2], kind: "portal" as const, go: toPortal(p) })),
    ];
    if (worldSlug === "emerald-city") {
      markers.push(...MAP_STOPS.map((st) => ({ label: st.label, x: st.pos[0], z: st.pos[2], kind: "stop" as const, icon: ui(`map_icons/${st.icon}_icon.png`), go: () => goTo(new Vector3(...st.pos), st.yaw) })));
      for (const [id, sp] of Object.entries(world.spawns)) {
        if (/^\d+$/.test(id)) markers.push({ label: propertyLabel(id), x: sp.position.x, z: sp.position.z, kind: "property", go: stand(sp.position.x, sp.position.y, sp.position.z, sp.rotationY) });
      }
      // Hub Culture's own places that aren't in the 2021 map (the Hello World hall).
      for (const t of world.teleports.filter((t) => t.id.startsWith("hub-") && !t.id.endsWith("-inside")))
        markers.push({ label: t.label, x: t.position.x, z: t.position.z, kind: "pavilion", go: stand(t.position.x, t.position.y, t.position.z, t.rotationY) });
      for (const v of world.villas ?? []) {
        const { position, yaw } = villaFront(v);
        markers.push({ label: villaLabel(v.id), x: v.position[0], z: v.position[2], kind: "property", go: () => goTo(position, yaw) });
      }
    } else {
      for (const t of world.teleports.filter((t) => t.group === "kiosk"))
        markers.push({ label: t.label, x: t.position.x, z: t.position.z, kind: t.id.startsWith("hub-") ? "pavilion" : "landmark", group: headingOf(t), go: stand(t.position.x, t.position.y, t.position.z, t.rotationY) });
    }
    const t = world.terrain;
    const a = world.defaultSpawn.position;
    const bounds = worldSlug === "emerald-city"
      ? { minX: -2370, maxX: 2370, minZ: -2370, maxZ: 2370 } // measured: the drawn house rows against the real ones
      : worldSlug === "bermuda" && t?.tiles
        ? squareAround(t.tiles)
      : mapTown
        ? squareOf(world.teleports.filter((p) => p.theme || p.id.startsWith("hub-") || Math.hypot(p.position.x - a.x, p.position.z - a.z) < 700).map((p) => p.position))
        : t
          ? { minX: t.origin[0], maxX: t.origin[0] + t.size[0], minZ: t.origin[2], maxZ: t.origin[2] + t.size[1] }
          : { minX: a.x - 500, maxX: a.x + 500, minZ: a.z - 500, maxZ: a.z + 500 };
    const ocean = world.environment?.water?.find((w) => w.kind === "ocean");
    setupMap({
      camera,
      worldName: world.name,
      bounds,
      baseImage: worldSlug === "emerald-city" ? ui("map.png") : undefined,
      ground: landscape ? (x, z) => landscape.surfaceAt(x, z) ?? landscape.groundAt(x, z) : null,
      waterY: ocean ? ocean.center[1] : null,
      credits: (world as { attribution?: string }).attribution,
      style: world.terrain?.style ?? world.environment?.style as "alpine" | "tropical" | "temperate" | undefined,
      town: mapTown,
      markers,
      others: () => {
        try {
          return people?.positions() ?? [];
        } catch {
          return []; // presence not started yet
        }
      },
    });
  }
  // Any building with a street address or a name, in a world with a real town.
  const addressBook = mapTown && town ? new Addresses(mapTown.buildings) : null;
  const toBuilding = ({ id, label }: { id: number; label: string }) => {
    const at = town!.outside(id);
    if (!at) return logLine("There's no way to stand outside that building yet.");
    goTo(new Vector3(at.x, landscape?.surfaceAt(at.x, at.z) ?? landscape?.groundAt(at.x, at.z) ?? 0, at.z), at.yaw);
    logLine(`You're outside ${label}.`);
  };
  const wanted = params.get("address"); // a link to an address: ?world=davos&address=Promenade 72
  if (wanted && addressBook) {
    const hit = addressBook.find(wanted, 1)[0];
    if (hit) toBuilding(hit);
    else logLine(`"${wanted.slice(0, 80)}" isn't an address this world knows.`);
  }
  setupUi({
    worldSlug,
    addresses: addressBook && { example: worldSlug === "davos" ? "Promenade 72" : "Church Street 29", find: (q: string) => addressBook.find(q).map((a) => ({ label: a.label, go: () => toBuilding(a) })) },
    travel: travelTo,
    gateUrl: (import.meta.env.VITE_GATE_URL as string | undefined) ?? null,
    places: [
      ...(world.pavilions ?? []).flatMap((p) => {
        const inside = iconInside(scene, p);
        return inside ? [{ label: "Inside the ICON", group: "Hub Culture", go: () => goTo(inside.position, inside.yaw) }] : [];
      }),
      ...world.teleports.filter((t) => t.group === "kiosk").map((t) => ({ label: t.label, group: headingOf(t), go: () => goTo(new Vector3(t.position.x, t.position.y, t.position.z), t.rotationY) })),
      ...Object.entries(world.spawns).map(([id, sp]) => ({ label: id ? (/^\d+$/.test(id) ? propertyLabel(id) : id[0]!.toUpperCase() + id.slice(1)) : "Lotus", group: /^\d+$/.test(id) ? "Property" : "Place", go: () => goTo(new Vector3(sp.position.x, sp.position.y, sp.position.z), sp.rotationY) })),
      ...(world.villas ?? []).map((v) => ({ label: villaLabel(v.id), group: "Property", go: () => { const { position, yaw } = villaFront(v); goTo(position, yaw); } })),
    ],
  });

  $<HTMLButtonElement>("look").textContent = legacyLook ? "Realistic look" : "Legacy look";
  $<HTMLButtonElement>("look").onclick = () => {
    const p = new URLSearchParams(location.search);
    if (legacyLook) p.delete("look");
    else p.set("look", "legacy");
    location.search = p.toString();
  };

  // Headset support (WebXR) with the terrain as the teleport floor.
  // Phones say they have it too (for cardboard viewers), but would only pay for loading it.
  const phone = /iPhone|Android.*Mobile/.test(navigator.userAgent) && !/Oculus|Quest/.test(navigator.userAgent);
  if (navigator.xr && !phone && !params.has("shot") && (await navigator.xr.isSessionSupported("immersive-vr").catch(() => false))) {
    try {
      await (await import("./xr")).WebXRDefaultExperience.CreateAsync(scene, { floorMeshes: terrainMeshes });
    } catch (err) {
      console.warn("WebXR unavailable", err);
    }
  }

  $("title").textContent = `${world.name}${legacyLook ? " · legacy look" : ""}`;
  $("title").title = kind === "webgpu" ? "Rendering with WebGPU" : "Rendering with WebGL2";
  let frame = 0;
  engine.runRenderLoop(() => {
    scene.render();
    if (++frame % 30 === 0) $("stats").textContent = `${engine.getFps().toFixed(0)} fps · ${kind === "webgpu" ? "WebGPU" : "WebGL2"}`;
  });
  window.addEventListener("resize", () => engine.resize());
  // Debug switches for lighting: ?kill=fog,ibl,sun,fill,pipe
  const kill = new Set((params.get("kill") ?? "").split(","));
  if (kill.has("fog")) scene.fogEnabled = false;
  if (kill.has("ibl")) scene.environmentIntensity = 0;
  if (kill.has("sun")) scene.getLightByName("sun")!.intensity = 0;
  if (kill.has("fill")) scene.getLightByName("fill")!.intensity = 0;
  if (kill.has("pipe")) scene.postProcessRenderPipelineManager.supportedPipelines.forEach((pl) => scene.postProcessRenderPipelineManager.detachCamerasFromRenderPipeline(pl.name, camera));
  // Gaussian splats from the world, plus ?splat=<url> to try a capture in front of you.
  const trySplat = params.get("splat");
  const splats = [
    ...(world.splats ?? []),
    ...(trySplat ? [{ url: trySplat, label: "Test capture", position: camera.position.add(camera.getDirection(Vector3.Forward()).scale(6)).asArray() as [number, number, number] }] : []),
  ];
  if (splats.length) void import("./splats").then(({ loadSplats }) => loadSplats(scene, splats)).then((n) => look.adopt(n));
  intro.done();
  // Arrive the first time by air, in from the sea over the city (after the Bevy client).
  let seen = false;
  try {
    seen = sessionStorage.getItem("ec.arrived") === "1";
    sessionStorage.setItem("ec.arrived", "1");
  } catch {
    /* no storage: fly every time */
  }
  // ?meet=<HubID>: straight to that person or agent (My agents' "Meet it in 3D"), no flight in.
  const meet = Number(params.get("meet"));
  if (!(meet > 0) && wantsFlight(params, worldSlug, seen)) {
    mover.setPaused(true);
    arrivals++; // the flight owns the camera now: drop the pending spawn snap
    const land = { pos: new Vector3(spawn.position.x, spawn.position.y, spawn.position.z), yaw: camera.rotation.y };
    // The plaza may have streamed out behind the flight: arrive() has its floor back before standing on it.
    void flyIn(scene, camera, canvas, { pos: land.pos.clone(), yaw: land.yaw }).then(() => arrive(land.pos));
  }
  await startPeople(scene, camera, world, worldSlug);
  // Signed out, then back from signing in on another tab: join in without starting the city again.
  let joining = false, triedAt = performance.now();
  window.addEventListener("focus", () => {
    if (people || joining || params.has("shot") || performance.now() - triedAt < 3000) return;
    joining = true;
    triedAt = performance.now();
    void startPeople(scene, camera, world, worldSlug, true).then((p) => void (p && chatLine("You're signed in."))).finally(() => (joining = false));
  });
  if (meet > 0 && people) meetWhenHere(meet, people, (spot) => goTo(new Vector3(spot.position.x, spot.position.y - EYE, spot.position.z), spot.yaw), (hubId, x, y) => direct?.card(hubId, x, y));
  readyAt = performance.now() - t0;
  if (params.has("perf") || params.has("bench")) {
    const sample = startPerfOverlay(engine, scene, kind, q, () => readyAt);
    if (params.has("bench")) runBenchmark(scene, camera, sample, { world: worldSlug, quality: q.quality, renderer: kind, assets: useGlb ? "glb" : "legacy", readyMs: Math.round(readyAt) });
  }
  if (params.has("debug")) Object.assign(window, { __city: { scene, camera, interactions, people, streamer, mover, town, mapTown } });
  if (!params.has("bench")) {
    // A device that stays slow even at its softest switches itself to Light mode (unless someone chose a quality).
    const mayLighten = q.quality !== "low" && !params.has("quality") && !chosenQuality() && !!look.lighten;
    sharpness.start(mayLighten ? () => {
      look.lighten!();
      rememberAutoLight();
      chatLine("The city was running slowly here, so Light mode is now on. You can change it in Settings.");
    } : undefined);
  }
  if (crashes) chatLine("This device ran short of memory last time, so the city is in its lightest mode.");
  (window as unknown as { __ready: boolean }).__ready = true;
}

/**
 * People in the world (presence server). On beta, the member signed in once with HubID at the beta
 * gate; the 3D city asks the gate for their HubID token (VITE_GATE_URL, cookie for
 * *.beta.hubculture.city). Locally the dev presence server accepts test identities.
 */
async function presenceToken(): Promise<string | null> {
  // Live: single sign-on with hubculture.city (VITE_SESSION_URL, e.g. https://hubculture.city/city/session).
  const session = import.meta.env.VITE_SESSION_URL as string | undefined;
  if (session) {
    try {
      const r = await fetch(session, { credentials: "include" });
      if (r.ok) {
        const me = (await r.json()) as { token: string; name: string };
        setMember({ name: me.name }, null, import.meta.env.VITE_SIGNIN_URL as string | undefined);
        return me.token;
      }
    } catch {
      /* fall through: signed out */
    }
    setMember(null, null, import.meta.env.VITE_SIGNIN_URL as string | undefined);
    return null;
  }
  const gate = import.meta.env.VITE_GATE_URL as string | undefined;
  if (gate) {
    try {
      const r = await fetch(`${gate}/_gate/token`, { credentials: "include" });
      if (r.ok) {
        const me = (await r.json()) as { token: string; name: string };
        setMember({ name: me.name }, gate);
        return me.token;
      }
    } catch {
      /* fall through */
    }
    setMember(null, gate);
    return null;
  }
  if (import.meta.env.DEV) {
    const name = (params.get("name") ?? `Visitor ${Math.floor(Math.random() * 900 + 100)}`).replace(/:/g, " ");
    setMember({ name }, null);
    return `human:${Math.floor(Math.random() * 1e6) + 1000}:${name}`;
  }
  return null;
}

let people: People | null = null;
let direct: Direct | null = null;
let services: ReturnType<typeof setupServices> | null = null;

const leaveNote = (agentId: number, text: string) =>
  MemberApi.from(import.meta.env.VITE_MEMBER_API as string | undefined, import.meta.env.VITE_GATE_URL as string | undefined).tellAgent(agentId, text);

async function askZeke(text: string) {
  chatLine(`You: ${text}`, "chat", "zeke");
  hush();
  const wait = chatLine("Zeke is thinking…", "system", "zeke");
  const slow = setTimeout(() => (wait.textContent = "Zeke is on his way…"), 7000);
  const answer = await people!.askZeke(text).finally(() => {
    clearTimeout(slow);
    wait.remove();
  });
  chatLine(`Zeke: ${answer}`, "zeke");
  speak("Zeke", answer);
}

async function startPeople(scene: Scene, camera: UniversalCamera, w: WorldManifest, slug: string, again = false): Promise<People | null> {
  const url = (import.meta.env.VITE_PRESENCE_URL as string | undefined) ?? (import.meta.env.DEV ? `ws://${location.hostname}:8787` : null);
  const token = await presenceToken();
  const log = chatLine;
  if (!url || !token || params.has("shot")) {
    if (!params.has("shot") && !again) log(url ? "Sign in with your HubID to meet people here." : "Presence is not configured.");
    const signIn = $<HTMLAnchorElement>("me").href;
    chatOffline(url ? "Sign in with your HubID to talk with Zeke and the people here. Your message is still in the box." : "Presence is not configured.", url && signIn ? { label: "Sign in", href: signIn } : undefined);
    return null;
  }
  const spawn = w.defaultSpawn.position;
  // Zeke stands on whatever floor is under his spot (the arrival point's height can be a platform above it).
  const host = new Vector3(spawn.x + 3, spawn.y, spawn.z + 3);
  const floor = scene.pickWithRay(new Ray(host.add(new Vector3(0, 8, 0)), Vector3.Down(), 40), (m) => m.checkCollisions && m.isEnabled());
  if (floor?.pickedPoint) host.y = floor.pickedPoint.y;
  // Buying from agents: quotes come from agent-host (VITE_AGENT_API) with the member's own token.
  const agentApi = (import.meta.env.VITE_AGENT_API as string | undefined) ?? null;
  const shop = new AgentShop(agentApi, token, MemberApi.from(import.meta.env.VITE_MEMBER_API as string | undefined, import.meta.env.VITE_GATE_URL as string | undefined));
  direct = setupDirect({ people: () => people, leave: (id, text) => leaveNote(id, text), sendVen: (id, name, kind) => services?.sendVenTo(id, name, kind), log, shop });
  people = new People({
    scene, camera, worldSlug: slug, url, token, hostPosition: host, log,
    onVoiceOff: () => setButton("voice-btn", "Voice", false),
    onWhisper: (from, to, text) => direct?.onWhisper(from, to, text),
    onCall: (from, action, detail) => direct?.onCall(from, action, detail),
  });
  onSend((text, channel) => {
    if (channel === "zeke") void askZeke(text);
    else people?.say(text);
  });
  $("voice-btn").onclick = async () => {
    if (!people) return;
    if (people.voiceOn) {
      await people.stopVoice();
      setButton("voice-btn", "Voice", false);
    } else {
      people.requestVoice();
      setButton("voice-btn", "Voice on", true);
    }
  };
  return people;
}

function esc(t: string) {
  return t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
}

/** Photographs of the real ICON's interior (hubicon.co). They can't be WebGL textures (no CORS), but plain images show fine. */
const ICON_PHOTOS = [2, 3, 4, 6, 7, 8, 9, 10, 11].map((n) => `https://hubicon.co/img/images/interior${n}.jpg`);

/** The ICON's own pages: they open in a new tab, since the site can't be shown inside this one. */
const ICON_PAGES = [["The ICON", ""], ["Photographs", "images"], ["The family: ICON and AGENT", "family"], ["Its parts", "components"]] as const;

/** On the ICON's own screen, when nothing is live: its photographs. */
function iconPhotos() {
  return `<div class="gallery"><nav>${ICON_PAGES.map(([label, page]) => `<a class="btn" href="https://hubicon.co/${page}" target="_blank" rel="noopener">${label} ↗</a>`).join("")}</nav>${ICON_PHOTOS.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="The ICON, inside" loading="lazy" referrerpolicy="no-referrer"></a>`).join("")}</div>`;
}

main().catch((err) => {
  console.error(err);
  const msg = `Couldn't start: ${err instanceof Error ? err.message : String(err)}`;
  $("splash-status").textContent = msg;
  $("loading").textContent = msg;
});

/** A soft emerald ring where you double-clicked, so walk-to feels answered. */
function showRipple(x: number, y: number) {
  const r = document.createElement("span");
  r.className = "ripple";
  r.style.left = `${x}px`;
  r.style.top = `${y}px`;
  document.body.appendChild(r);
  setTimeout(() => r.remove(), 700);
}

/**
 * Stand in front of someone once they are in this world, then show their card (Message, and more for
 * people). Agents can take a few seconds to arrive; after a minute, say they aren't here.
 */
function meetWhenHere(
  hubId: number,
  people: People,
  stand: (spot: { position: Vector3; yaw: number }) => void,
  card: (hubId: number, x: number, y: number) => void,
) {
  const started = performance.now();
  let told = false;
  const timer = setInterval(() => {
    const spot = people.spotNear(hubId);
    if (!spot && !told && performance.now() - started > 4000) {
      told = true;
      logLine("Waiting for them to arrive. An agent just put in the city takes up to a minute.");
    }
    if (spot) {
      clearInterval(timer);
      stand(spot);
      const name = people.actor(hubId)?.displayName ?? "They";
      setTimeout(() => card(hubId, innerWidth / 2, innerHeight * 0.42), 1200);
      logLine(`${name} is here, in front of you.`);
    } else if (performance.now() - started > 90_000) {
      clearInterval(timer);
      logLine("They haven't arrived in this world. If it's your agent, check on My agents that it is in the city, has Ven to think with and isn't paused; or it may be visiting another world.");
    }
  }, 1000);
}

function logLine(text: string) {
  const el = document.createElement("div");
  el.className = "line system";
  el.textContent = text;
  document.getElementById("chat-log")?.appendChild(el);
}

/** The square that holds every ground tile, for the map. */
function squareAround(t: NonNullable<NonNullable<WorldManifest["terrain"]>["tiles"]>) {
  const side = t.cell * t.n, xs = t.index.map((i) => i[0]), zs = t.index.map((i) => i[1]);
  const x0 = t.origin[0] + Math.min(...xs) * side, x1 = t.origin[0] + (Math.max(...xs) + 1) * side, z0 = t.origin[1] + Math.min(...zs) * side, z1 = t.origin[1] + (Math.max(...zs) + 1) * side;
  const half = Math.max(x1 - x0, z1 - z0) / 2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  return { minX: cx - half, maxX: cx + half, minZ: cz - half, maxZ: cz + half };
}

/** Circles covering the broad floors (the tennis court), where nothing may grow: middle and radius. */
function floorSpots(): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const p of world.primitives ?? []) {
    const w = p.scale[0]!, d = p.scale[2]!;
    if (p.shape !== "cube" || w < 6 || d < 6) continue;
    const a = 2 * Math.atan2(p.rotation[1]!, p.rotation[3]!), c = Math.cos(a), s = Math.sin(a);
    for (let u = -w / 2; u <= w / 2; u += 3) for (let v = -d / 2; v <= d / 2; v += 3) out.push([p.position[0]! + u * c + v * s, p.position[2]! - u * s + v * c, 4]);
  }
  return out;
}

/** Open ground before a square's screen, where people stand to watch. */
function squareSpots(): [number, number, number][] {
  return (world.liveScreens ?? []).flatMap((s): [number, number, number][] => (s.position ? [0, 9, 18].map((d) => [s.position![0] + Math.sin(s.rotationY ?? 0) * d, s.position![2] + Math.cos(s.rotationY ?? 0) * d, 9]) : []));
}

/** Flower beds and shade around the Ariel Sands beach house, clear of the lawn, court and paths. */
function arielGarden(out: Map<PlantKind, Plant[]>, ground: (x: number, z: number) => number) {
  const solid = [...(world.meshes ?? []), ...(world.primitives ?? []), ...(world.portals ?? [])].map((p) => p.position);
  const floors = floorSpots();
  const spawnAt = world.defaultSpawn.position, sea = world.environment!.water![0]!.center[1];
  let seed = 4217;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const kinds: PlantKind[] = ["hibiscus", "bougainvillea", "oleander", "hibiscus", "agave", "palmetto", "hedge", "poinciana", "cedar"];
  for (let bed = 0; bed < 95; bed++) {
    const cx = 8 + rnd() * 240, cz = 60 + rnd() * 188, kind = kinds[Math.floor(rnd() * kinds.length)]!, tree = kind === "poinciana" || kind === "cedar";
    for (let k = 0; k < (tree ? 1 : 5); k++) {
      const x = cx + (rnd() - 0.5) * 6, z = cz + (rnd() - 0.5) * 3.5, y = ground(x, z);
      if (y < sea + 0.8 || Math.hypot(x - spawnAt.x, z - spawnAt.z) < 14 || solid.some((p) => Math.hypot(p[0]! - x, p[2]! - z) < (tree ? 9 : 4.5)) || floors.some(([fx, fz, r]) => Math.hypot(fx - x, fz - z) < r + (tree ? 2 : 0))) continue;
      (out.get(kind) ?? out.set(kind, []).get(kind)!).push([x, y, z, 0.8 + rnd() * 0.5, rnd() * 6.283, rnd()]);
    }
  }
}

/** The heading a place is listed under. */
function headingOf(t: TeleportDestination): string {
  return t.id.startsWith("hub-") ? "Hub Culture" : (t.theme ?? "Landmarks");
}

/** A square with room to spare around some places, for the map of a town. */
function squareOf(at: { x: number; z: number }[]) {
  const xs = at.map((p) => p.x), zs = at.map((p) => p.z), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
  const half = Math.max(x1 - x0, z1 - z0, 1200) / 2 + 160, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  return { minX: cx - half, maxX: cx + half, minZ: cz - half, maxZ: cz + half };
}
