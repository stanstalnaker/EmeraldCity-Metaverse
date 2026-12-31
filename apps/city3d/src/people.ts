import {
  Color3,
  DynamicTexture,
  Matrix,
  Mesh,
  MeshBuilder,
  Ray,
  Scalar,
  StandardMaterial,
  Texture,
  TransformNode,
  Vector3,
  type AbstractMesh,
  type Scene,
  type UniversalCamera,
} from "./babylon";
import type { chatLine } from "./chat";
import { deriveSigil, plainName, rooms, type SigilParams, type Actor, type CallAction, type ClientMessage, type Position, type ServerMessage } from "@emerald-city/core";
import { standBy } from "./stand";
import { agentBadge, agentBody, agentFace, FACE_SEEN, paint } from "./agent-body";
import { mandalaTexture, sigilColour } from "./mandala-art";

/**
 * Other people and agents in the 3D world, through the presence server (apps/presence).
 *
 * Identity is never chosen by the client: the server derives it from the HubID token. Agents are
 * always drawn with a visible "AI" badge and an emerald ring, so humans can tell them apart
 * (project rule). Movement is sent a few times a second and smoothed on arrival. Chat appears as
 * bubbles over avatars and in the chat panel. Zeke is the host by the arrival point: questions go
 * to the presence service "zeke". Voice is LiveKit with each voice placed at its avatar.
 */
export interface PeopleOptions {
  scene: Scene;
  camera: UniversalCamera;
  worldSlug: string;
  url: string;
  token: string;
  /** Where Zeke stands (the arrival point). */
  hostPosition: Vector3;
  log: typeof chatLine;
  /** Voice couldn't start (e.g. the server has no voice set up): reset the Voice button. */
  onVoiceOff?: () => void;
  /** A private message to or from us (`from` is the verified sender). */
  onWhisper?: (from: Actor, to: number, text: string) => void;
  /** Call signalling from someone; "connected" once our side of the call's audio is up, "ended" when it drops. */
  onCall?: (from: Actor | null, action: CallAction | "connected" | "ended" | "failed", detail?: string) => void;
}

interface Avatar {
  actor: Actor;
  root: TransformNode;
  target: Vector3;
  /** Where they said they are. */
  said?: { x: number; y: number; z: number };
  heading: number;
  /** False until we hear where they are (they just arrived, or their tab is in the background): not drawn yet. */
  placed: boolean;
  bubble?: { mesh: Mesh; until: number };
  /** Their name, over their head (people; agents wear a badge). */
  label?: Mesh | null;
  /** We are standing in them, so they are not drawn. */
  inside?: boolean;
  audio?: { panner: PannerNode };
}

const SEND_EVERY_MS = 150;

/** How long to wait for Zeke. Longer than zeke-host's own limit (host.ts answerWithinMs), so his reply arrives first. */
const ZEKE_WAIT_MS = 45_000;

export class People {
  private ws: WebSocket | null = null;
  private self: Actor | null = null;
  private readonly avatars = new Map<number, Avatar>();
  private readonly room: string;
  private settledAt = 0;
  private settling = 0;
  private lastSent = { at: 0, x: NaN, y: NaN, z: NaN, h: NaN };
  private pending = new Map<string, (text: string, away?: boolean) => void>();
  private audioCtx: AudioContext | null = null;
  private voice: { disconnect: () => Promise<void> } | null = null;
  private call: { room: string; disconnect: () => Promise<void> } | null = null;
  private retry = 1000;
  /** True from a dropped connection until the next welcome (to say "Disconnected" once per outage). */
  private outage = false;
  /** Rooms whose "N people here" line was already shown. */
  private announced = new Set<string>();
  /** Zeke's figure: a stand-in by the arrival point until the real Zeke (zeke-host) is in this world, then his. */
  private host?: { root: TransformNode; live: boolean; label?: Mesh };

  constructor(private readonly o: PeopleOptions) {
    this.room = rooms.world(o.worldSlug);
    this.connect();
    o.scene.onBeforeRenderObservable.add(() => this.tick());
    this.spawnHost();
  }

  get connected() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  get count() {
    return this.avatars.size;
  }

  get me(): Actor | null {
    return this.self;
  }

  /** Who someone in this world is (for the card when you click their avatar). */
  actor(hubId: number): Actor | null {
    return this.avatars.get(hubId)?.actor ?? null;
  }

  /**
   * Whose avatar a click or tap at (x, y), in canvas pixels, means: the one whose figure (feet to
   * head) passes closest to the point, within `slop` pixels and in plain sight. Avatars are slim, so
   * a click just beside one still counts. "zeke" for Zeke (the host, or Zeke walking about).
   */
  avatarNear(x: number, y: number, slop: number): number | "zeke" | null {
    const { scene, camera } = this.o;
    const canvas = scene.getEngine().getRenderingCanvas();
    if (!canvas) return null;
    const view = camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
    // The eye's own view-projection (the scene's current one can belong to a mirror or shadow pass).
    const vp = camera.getViewMatrix().multiply(camera.getProjectionMatrix());
    const screen = (p: Vector3) => Vector3.Project(p, Matrix.IdentityReadOnly, vp, view);
    const figures: { id: number | "zeke"; root: TransformNode }[] = [...this.avatars.values()]
      .filter((a) => a.actor.hubId > 0 || isZeke(a.actor))
      .map((a) => ({ id: isZeke(a.actor) ? "zeke" : a.actor.hubId, root: a.root }));
    if (this.host && !this.host.live) figures.push({ id: "zeke", root: this.host.root });
    let best: { id: number | "zeke"; d: number } | null = null;
    for (const f of figures) {
      if (!f.root.isEnabled()) continue;
      const feet = f.root.getAbsolutePosition();
      const range = Vector3.Distance(feet, camera.globalPosition);
      if (range > 80) continue;
      const a = screen(feet.add(new Vector3(0, 0.1, 0)));
      const b = screen(feet.add(new Vector3(0, 1.85, 0)));
      if (a.z < 0 || a.z > 1 || b.z < 0 || b.z > 1) continue; // behind the camera
      // Distance from the figure's edge: its centre line, less half its width (about 0.32 m) on screen.
      const halfWidth = (Math.hypot(b.x - a.x, b.y - a.y) / 1.75) * 0.32;
      const d = Math.max(0, distanceToSegment(x, y, a.x, a.y, b.x, b.y) - halfWidth);
      if (d > slop || (best && d >= best.d)) continue;
      // In plain sight: nothing solid between the eye and their chest.
      const chest = feet.add(new Vector3(0, 1.2, 0));
      const dir = chest.subtract(camera.globalPosition);
      const len = dir.length();
      const wall = scene.pickWithRay(new Ray(camera.globalPosition, dir.normalize(), len - 0.4), (m) => m.isPickable && m.isEnabled() && m.isVisible && !m.metadata?.avatarOf && !m.metadata?.zekeHost && !m.isDescendantOf(f.root));
      if (wall?.hit) continue;
      best = { id: f.id, d };
    }
    return best?.id ?? null;
  }

  /** Where everyone else in this world is now (for the map). */
  positions(): { x: number; z: number; kind: "human" | "agent" }[] {
    return [...this.avatars.values()].filter((a) => a.actor.hubId > 0 && a.placed).map((a) => ({ x: a.root.position.x, z: a.root.position.z, kind: a.actor.kind }));
  }

  /** Everyone else in this world right now, nearest first (agents marked, so people can tell). Distance is null until we know where they are. */
  here(): { hubId: number; name: string; kind: "human" | "agent"; distance: number | null }[] {
    const me = this.o.camera.position;
    return [...this.avatars.values()]
      .filter((a) => a.actor.hubId > 0)
      .map((a) => ({ hubId: a.actor.hubId, name: a.actor.displayName, kind: a.actor.kind, distance: a.placed ? Vector3.Distance(me, a.target) : null }))
      .sort((x, y) => (x.distance ?? Infinity) - (y.distance ?? Infinity));
  }

  /** Where to stand (eye height) to be face to face with someone after "Go to". Null if we can't see them. */
  spotNear(hubId: number): { position: Vector3; yaw: number } | null {
    const a = this.avatars.get(hubId);
    if (!a?.placed) return null;
    const others = [...this.avatars.values()].filter((b) => b !== a && b.placed).map((b) => b.target);
    if (this.host && !this.host.live) others.push(this.host.root.position);
    const p = a.target;
    const { x, z, yaw } = standBy(p, a.heading, others);
    return { position: new Vector3(x, p.y + 1.7, z), yaw };
  }

  private connect() {
    // Browsers can't set headers on WebSockets: the token travels as the "token" query parameter.
    const ws = new WebSocket(`${this.o.url}?token=${encodeURIComponent(this.o.token)}`);
    this.ws = ws;
    let openedAt = 0;
    ws.onopen = () => {
      openedAt = performance.now();
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(String(e.data), (k, v) => (k === "displayName" ? plainName(v) : v)) as ServerMessage);
    ws.onclose = () => {
      for (const id of [...this.avatars.keys()]) this.remove(id);
      // Back off only when connections keep failing; a connection that lasted a while resets it.
      if (openedAt && performance.now() - openedAt > 60_000) this.retry = 1000;
      // Say it once per outage, not on every retry.
      if (!this.outage) this.o.log("Disconnected from the city. Reconnecting…", "system");
      this.outage = true;
      setTimeout(() => this.connect(), (this.retry = Math.min(this.retry * 2, 30000)));
    };
  }

  private send(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private onMessage(m: ServerMessage) {
    switch (m.t) {
      case "welcome":
        // Join only once the server knows who we are (it may be checking the token with HubID).
        this.send({ t: "join", room: this.room });
        if (this.outage) this.o.log("Reconnected.", "system");
        else if (!this.self) this.o.log(`Connected as ${m.self.displayName}.`, "system");
        this.self = m.self;
        this.outage = false;
        break;
      case "roster":
        if (m.room !== this.room) return;
        {
          // We're in the room now: send where we are, even standing still (a move sent before joining is dropped).
          this.lastSent = { at: 0, x: NaN, y: NaN, z: NaN, h: NaN };
          const others = m.members.filter(({ actor }) => actor.hubId !== this.self?.hubId);
          for (const { actor, pos } of others) this.upsert(actor, pos);
          if (!this.announced.has(m.room)) this.o.log(others.length ? `${others.length} other ${others.length === 1 ? "person" : "people"} here.` : "Nobody else is here yet.", "system");
          this.announced.add(m.room);
        }
        break;
      case "joined":
        if (m.room === this.room && m.actor.hubId !== this.self?.hubId) {
          this.upsert(m.actor);
          this.o.log(`${m.actor.displayName} arrived.`, "system");
        }
        break;
      case "left":
        if (m.room === this.room) this.remove(m.hubId);
        break;
      case "moved": {
        const a = this.avatars.get(m.hubId);
        if (a && m.pos.local) {
          this.stand(a, m.pos.local);
          if (m.pos.heading !== undefined) a.heading = m.pos.heading;
          if (!a.placed) this.place(a);
          // A teleport: appear there, rather than streak across the city.
          if (Vector3.Distance(a.root.position, a.target) > 60) a.root.position.copyFrom(a.target);
        }
        break;
      }
      case "said": {
        const a = this.avatars.get(m.hubId);
        const who = m.hubId === this.self?.hubId ? "You" : a?.actor.displayName ?? `#${m.hubId}`;
        this.o.log(m.text, "chat", undefined, { name: who, kind: a?.actor.kind ?? "human" });
        if (a) this.showBubble(a, m.text);
        break;
      }
      case "reply": {
        const done = this.pending.get(m.id);
        if (done) {
          this.pending.delete(m.id);
          done(m.body.text);
        }
        break;
      }
      case "media":
        if (m.room.startsWith("call:")) void this.startCall(m.room, m.url, m.token);
        else void this.startVoice(m.url, m.token);
        break;
      case "whisper":
        this.o.onWhisper?.(m.from, m.to, m.text);
        break;
      case "call":
        if (m.action === "hangup" || m.action === "decline") void this.endCall(false);
        this.o.onCall?.(m.from, m.action);
        break;
      case "error":
        if (m.id && this.pending.has(m.id)) {
          const away = m.code === "unavailable" || m.code === "unknown_service" || m.code === "unknown_target";
          this.pending.get(m.id)!(away ? "I'm away from the city just now. Try again in a little while, or message me on Telegram (@ZekeSI_bot)." : `(${m.message || m.code})`, away);
          this.pending.delete(m.id);
        } else if (m.code === "not_in_room") {
          // Lost our room (e.g. after a reconnect): join again rather than show a cryptic error.
          this.send({ t: "join", room: this.room });
        } else if (m.code === "call_ended" || (this.calling && ["unavailable", "media_unavailable", "bad_target"].includes(m.code))) {
          this.calling = false;
          this.o.onCall?.(null, "failed", m.code === "media_unavailable" ? "Calls aren't switched on in the city yet." : m.message);
        } else if (m.code === "media_unavailable") {
          this.o.log("Voice isn't switched on in the city yet. Text chat works: say something below.", "system");
          this.o.onVoiceOff?.();
        } else if (m.code === "unavailable" || m.code === "bad_target") this.o.log(`Couldn't send that privately: ${m.message}.`, "system");
        else if (m.code !== "rate_limited") this.o.log(`Server: ${m.message || m.code}`, "system");
        break;
    }
  }

  say(text: string) {
    const t = text.trim().slice(0, 2000);
    if (t) this.send({ t: "say", room: this.room, text: t });
  }

  /** Ask Zeke (the presence service "zeke"). */
  askZeke(text: string): Promise<string> {
    return this.ask("zeke", text, "concierge", ZEKE_WAIT_MS);
  }

  /** Ask an agent (by HubID, or a named service) something; resolves with its reply. */
  ask(to: number | string, text: string, intent = "chat", waitMs = 30_000): Promise<string> {
    return this.request(to, text, intent, waitMs).then((r) => r.text);
  }

  /** Ask an agent, in this world or another. `away`: it isn't in the city, so it didn't get this. */
  askAgent(to: number, name: string, text: string, waitMs = 55_000): Promise<{ text: string; away?: boolean }> {
    return this.request(to, text, "chat", waitMs, name).then((r) => (r.away ? { text: `${name} isn't in the city just now.`, away: true } : r));
  }

  private request(to: number | string, text: string, intent: string, waitMs: number, called?: string): Promise<{ text: string; away?: boolean }> {
    const plain = (t: string) => Promise.resolve({ text: t });
    if (!this.connected) return plain(to === "zeke" ? "The city is still loading around you. Give it a few seconds and ask me again." : "You're not connected to the city right now.");
    const id = `z${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const name = to === "zeke" ? "Zeke" : called ?? this.avatars.get(Number(to))?.actor.displayName ?? "The agent";
    return new Promise((resolve) => {
      const done = (answer: string, away?: boolean) => resolve({ text: answer, away });
      this.pending.set(id, done);
      this.send({ t: "request", to, id, body: { text, intent, room: this.room } });
      setTimeout(() => {
        if (this.pending.delete(id)) done(to === "zeke" ? "I'm still on my way. Give me a few seconds and ask me again." : `${name} didn't answer in time.`);
      }, waitMs);
    });
  }

  /** A private message to someone here (people only; the server checks you're in the same place). */
  whisper(to: number, text: string) {
    const t = text.trim().slice(0, 2000);
    if (t) this.send({ t: "whisper", to, text: t });
  }

  /** True from ringing someone until they answer, decline or it fails. */
  private calling = false;

  /** Call signalling: ring someone, answer, decline or hang up. */
  callAction(to: number, action: CallAction) {
    this.calling = action === "ring";
    if (action === "hangup" || action === "decline") void this.endCall(true);
    this.send({ t: "call", to, action });
  }

  get inCall() {
    return this.call !== null;
  }

  /** Ask for a LiveKit token for this world; the answer starts voice. */
  requestVoice() {
    this.send({ t: "media", room: this.room });
  }

  private tick() {
    const c = this.o.camera;
    const now = performance.now();
    // Send our position (camera eye minus eye height = feet).
    const p = c.position, h = c.rotation.y;
    // NaN (nothing sent yet in this room) counts as moved: comparisons with NaN are always false.
    const moved = Number.isNaN(this.lastSent.x)
      || Math.abs(p.x - this.lastSent.x) + Math.abs(p.y - this.lastSent.y) + Math.abs(p.z - this.lastSent.z) > 0.05
      || Math.abs(h - this.lastSent.h) > 0.05;
    if (moved && now - this.lastSent.at > SEND_EVERY_MS && this.connected) {
      const pos: Position = { local: { x: +p.x.toFixed(2), y: +(p.y - 1.7).toFixed(2), z: +p.z.toFixed(2) }, heading: +h.toFixed(3) };
      this.send({ t: "move", room: this.room, pos });
      this.lastSent = { at: now, x: p.x, y: p.y, z: p.z, h };
    }
    // Smooth others towards their last reported position.
    const k = 1 - Math.pow(0.001, this.o.scene.getEngine().getDeltaTime() / 1000);
    this.resettle(now);
    for (const a of this.avatars.values()) {
      Vector3.LerpToRef(a.root.position, a.target, k, a.root.position);
      a.root.rotation.y = Scalar.LerpAngle(a.root.rotation.y, a.heading, k);
      // Everyone arrives at the same spot: don't draw someone we are standing inside.
      const inside = Math.hypot(a.root.position.x - p.x, a.root.position.z - p.z) < 0.7 && Math.abs(a.root.position.y + 1.7 - p.y) < 2;
      if (inside !== !!a.inside) {
        a.inside = inside;
        for (const m of a.root.getChildMeshes()) m.isAnInstance ? (m.isVisible = !inside) : (m.visibility = inside ? 0 : 1);
      }
      if (a.bubble && now > a.bubble.until) {
        a.bubble.mesh.dispose(false, true);
        a.bubble = undefined;
      }
      this.sizeSigns(a);
      if (a.audio && this.audioCtx) {
        const t = this.audioCtx.currentTime;
        a.audio.panner.positionX.setValueAtTime(a.root.position.x, t);
        a.audio.panner.positionY.setValueAtTime(a.root.position.y + 1.6, t);
        a.audio.panner.positionZ.setValueAtTime(a.root.position.z, t);
      }
    }
    if (this.audioCtx) {
      const l = this.audioCtx.listener, t = this.audioCtx.currentTime;
      const f = c.getDirection(Vector3.Forward());
      l.positionX.setValueAtTime(p.x, t); l.positionY.setValueAtTime(p.y, t); l.positionZ.setValueAtTime(p.z, t);
      l.forwardX.setValueAtTime(f.x, t); l.forwardY.setValueAtTime(f.y, t); l.forwardZ.setValueAtTime(f.z, t);
      l.upX.setValueAtTime(0, t); l.upY.setValueAtTime(1, t); l.upZ.setValueAtTime(0, t);
    }
  }

  private upsert(actor: Actor, pos?: Position) {
    let a = this.avatars.get(actor.hubId);
    if (!a && isZeke(actor) && this.host && !this.host.live) {
      // The real Zeke is here: the figure by the arrival point becomes him and walks where he walks.
      this.host.live = true;
      a = { actor, root: this.host.root, target: this.host.root.position.clone(), heading: this.host.root.rotation.y, placed: true };
      this.avatars.set(actor.hubId, a);
    }
    if (!a) {
      const root = makeAvatar(this.o.scene, actor);
      root.setEnabled(false); // until we know where they are
      a = { actor, root, target: root.position.clone(), heading: 0, placed: false };
      this.avatars.set(actor.hubId, a);
    }
    if (pos?.local) {
      this.stand(a, pos.local);
      if (pos.heading !== undefined) a.heading = pos.heading;
      this.place(a);
    }
  }

  /** Put someone straight where they are, and show them. */
  private place(a: Avatar) {
    a.placed = true;
    a.root.position.copyFrom(a.target);
    a.root.rotation.y = a.heading;
    a.root.setEnabled(true);
  }

  private remove(hubId: number) {
    const a = this.avatars.get(hubId);
    if (!a) return;
    this.avatars.delete(hubId);
    if (this.host && a.root === this.host.root) {
      // Zeke left: his figure goes back to waiting by the arrival point.
      this.host.live = false;
      a.bubble?.mesh.dispose(false, true);
      a.root.position.copyFrom(this.o.hostPosition);
      return;
    }
    dismiss(a.root);
  }

  private stand(a: Avatar, at: { x: number; y: number; z: number }) {
    a.said = at;
    a.target.set(at.x, this.footing(a.actor, at.x, at.y, at.z), at.z);
  }

  /**
   * The floor may load after the agent standing on it, who would then wait on the bare ground beneath,
   * buried to the waist: look again under the agents nearby, one at a time.
   */
  private resettle(now: number) {
    if (now - this.settledAt < 200) return;
    this.settledAt = now;
    const eye = this.o.camera.position;
    const near = [...this.avatars.values()].filter((a) => a.said && a.actor.kind === "agent" && Vector3.DistanceSquared(a.target, eye) < 80 * 80);
    const a = near[this.settling++ % (near.length || 1)];
    if (a) a.target.y = this.footing(a.actor, a.said!.x, a.said!.y, a.said!.z);
  }

  /**
   * Where an agent's feet go. Agents report a height from their world's map, which can be off by a
   * step or a kerb in the old city models: stand them on the floor just below, if there is one close.
   */
  private footing(actor: Actor, x: number, y: number, z: number): number {
    if (actor.kind !== "agent") return y;
    const hit = this.o.scene.pickWithRay(new Ray(new Vector3(x, y + 3, z), new Vector3(0, -1, 0), 7), (m) => m.checkCollisions && m.isEnabled() && m.isVisible);
    return hit?.pickedPoint ? hit.pickedPoint.y : y;
  }

  private showBubble(a: Avatar, text: string) {
    a.bubble?.mesh.dispose(false, true);
    // A few short lines: the whole of it is in the chat.
    const mesh = textPlane(this.o.scene, wrapWords(text, 30, 3), "#0c1411ee", "#ffffff", 1.6);
    mesh.parent = a.root;
    if (a.inside) mesh.visibility = 0;
    a.bubble = { mesh, until: performance.now() + 7000 };
    this.sizeSigns(a);
  }

  /** Keep a name and what they say readable from afar without covering the view from close by. */
  private sizeSigns(a: Pick<Avatar, "root" | "label" | "bubble">) {
    if (a.label === undefined) a.label = (a.root.getChildMeshes(true).find((m) => m.name === "name-label") as Mesh | undefined) ?? null;
    // Zeke's mark floats where his words appear: it makes way while he speaks.
    if (this.host?.root === a.root) a.root.getChildMeshes(true).find((m) => m.name === "zeke-soul")?.setEnabled(!a.bubble);
    const cam = this.o.camera, engine = this.o.scene.getEngine();
    const d = Vector3.Distance(cam.position, a.root.position.add(new Vector3(0, 1.7, 0)));
    faces.get(a.root)?.seen(d < FACE_SEEN); // a crowd in the distance is figures only
    let y = NAME_FOOT;
    for (const [sign, share] of [[a.label, 0.24], [a.bubble?.mesh, 0.42]] as const) {
      if (!sign) continue;
      const box = sign.getBoundingInfo().boundingBox.extendSize, k = signScale(d, box.x * 2, cam.fov, engine.getRenderWidth() / engine.getRenderHeight(), share);
      sign.scaling.setAll(k);
      sign.position.y = y + box.y * k;
      y += box.y * 2 * k + 0.05 * k;
    }
  }

  /** Zeke, the host: always visible by the arrival point; click to ask him something. */
  private spawnHost() {
    // Zeke appears as himself: his face where he speaks, his soul icon (the Hub chakra's band around
    // a field of light) above him, in Zeke teal (brand guide, sections 05 and 12).
    const zeke: Actor = { kind: "agent", hubId: -1, ownerHubId: 1, displayName: "Zeke", avatarUrl: "/brand/zeke-face.png", variant: "ai__ai", scopes: [], sigil: { type: "agent", value: "zeke" } };
    const root = makeAvatar(this.o.scene, zeke, new Color3(0.071, 0.584, 0.635));
    const soul = MeshBuilder.CreateDisc("zeke-soul", { radius: 0.3, tessellation: 48 }, this.o.scene);
    soul.parent = root;
    soul.position.y = 2.35;
    soul.billboardMode = Mesh.BILLBOARDMODE_ALL;
    const sm = new StandardMaterial("zeke-soul-mat", this.o.scene);
    const st = new Texture("/brand/zeke-soul.png", this.o.scene, false, true);
    st.hasAlpha = true;
    sm.diffuseTexture = st;
    sm.useAlphaFromDiffuseTexture = true;
    sm.emissiveColor = Color3.White();
    sm.disableLighting = true;
    sm.backFaceCulling = false;
    soul.material = sm;
    soul.isPickable = true;
    let t = 0;
    this.o.scene.onBeforeRenderObservable.add(() => {
      t += this.o.scene.getEngine().getDeltaTime() / 1000;
      soul.position.y = 2.35 + Math.sin(t * 1.6) * 0.06;
    });
    root.position.copyFrom(this.o.hostPosition);
    root.getChildMeshes().forEach((m) => (m.metadata = { zekeHost: true }));
    this.host = { root, live: false };
    this.o.scene.onBeforeRenderObservable.add(() => {
      if (!this.host || this.host.live) return; // the real Zeke faces the way he walks
      this.sizeSigns(this.host);
      root.rotation.y = Math.atan2(this.o.camera.position.x - root.position.x, this.o.camera.position.z - root.position.z);
    });
  }

  private async startVoice(url: string, token: string) {
    try {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      this.audioCtx ??= new AudioContext();
      const room = new Room({ adaptiveStream: true, dynacast: true });
      room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
        if (track.kind !== Track.Kind.Audio) return;
        const hubId = Number(participant.identity.replace(/^hub:/, ""));
        const a = this.avatars.get(hubId);
        const el = track.attach() as HTMLAudioElement;
        el.muted = true; // played through WebAudio instead, so it can be placed in space
        const src = this.audioCtx!.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
        const panner = new PannerNode(this.audioCtx!, { panningModel: "HRTF", distanceModel: "inverse", refDistance: 2, maxDistance: 60, rolloffFactor: 1.4 });
        src.connect(panner).connect(this.audioCtx!.destination);
        if (a) a.audio = { panner };
      });
      await room.connect(url, token);
      await room.localParticipant.setMicrophoneEnabled(true);
      this.voice = { disconnect: () => room.disconnect() };
      this.o.log("Voice on: people nearby can hear you, and you hear them from where they stand.", "system");
    } catch (e) {
      this.o.log(`Voice unavailable: ${e instanceof Error ? e.message : String(e)}`, "system");
    }
  }

  /** A private call: plain (not spatial) audio in a two-person LiveKit room. */
  private async startCall(room: string, url: string, token: string) {
    this.calling = false;
    try {
      const { Room, RoomEvent, Track } = await import("livekit-client");
      await this.endCall(true);
      const lk = new Room({ adaptiveStream: true, dynacast: true });
      const els: HTMLMediaElement[] = [];
      lk.on(RoomEvent.TrackSubscribed, (track) => {
        if (track.kind !== Track.Kind.Audio) return;
        const el = track.attach();
        el.style.display = "none";
        document.body.appendChild(el);
        els.push(el);
      });
      lk.on(RoomEvent.Disconnected, () => {
        if (this.call?.room !== room) return;
        this.call = null;
        els.forEach((e) => e.remove());
        this.o.onCall?.(null, "ended");
      });
      await lk.connect(url, token);
      await lk.localParticipant.setMicrophoneEnabled(true);
      this.call = {
        room,
        disconnect: async () => {
          els.forEach((e) => e.remove());
          await lk.disconnect();
        },
      };
      this.o.onCall?.(null, "connected");
    } catch (e) {
      this.o.onCall?.(null, "failed", e instanceof Error ? e.message : String(e));
    }
  }

  private async endCall(_local: boolean) {
    const c = this.call;
    this.call = null;
    this.calling = false;
    await c?.disconnect();
  }

  async stopVoice() {
    await this.voice?.disconnect();
    this.voice = null;
    this.o.log("Voice off.", "system");
  }

  get voiceOn() {
    return this.voice !== null;
  }
}

/** Who someone is, at a glance: a person as a plain figure with their photo, an agent as a slim floating one. */
function makeAvatar(scene: Scene, actor: Actor, tint?: Color3): TransformNode {
  const root = new TransformNode(`avatar-${actor.hubId}`, scene);
  const isAgent = actor.kind === "agent";
  if (isAgent) dressAgent(scene, root, actor, tint);
  else {
    dressPerson(scene, root, actor);
    const label = textPlane(scene, [actor.displayName], "#000000aa", "#ffffff", 2.4);
    label.parent = root;
    label.name = "name-label";
    label.position.y = 2.2;
  }
  for (const m of root.getChildMeshes()) reachable(m, actor);
  return root;
}

/** Click someone to message or call them. */
function reachable(m: AbstractMesh, actor: Actor) {
  m.isPickable = true;
  m.metadata = { ...(m.metadata ?? {}), avatarOf: actor.hubId };
}

/** What an agent wears once you are near enough to see it: made on first sight, by its avatar's root. */
const faces = new WeakMap<TransformNode, { seen(near: boolean): void }>();

/**
 * Agents (agent-body.ts) wear their name on their chest; people's floats over their head. They take their colour from their Mandala sigil (MIP1) and wear it as their face. Zeke
 * wears his own face, in Zeke teal (brand guide), with his soul icon above him.
 */
function dressAgent(scene: Scene, root: TransformNode, actor: Actor, tint?: Color3) {
  const name = `avatar-${actor.hubId}`, body = agentBody(scene, `${name}-body`, root, tint ?? new Color3(0.071, 0.584, 0.635));
  if (actor.hubId === -1 && actor.sigil?.value === "zeke") {
    agentFace(scene, `${name}-face`, root, new Texture("/brand/zeke-face.png", scene, false, true));
    agentBadge(scene, `${name}-badge`, root, actor.displayName);
    return;
  }
  let face: Mesh | null = null, badge: Mesh | null = null, sigil: SigilParams | null = null, near = false;
  const show = () => {
    if (near && !face && sigil && !root.isDisposed()) reachable((face = agentFace(scene, `${name}-face`, root, mandalaTexture(scene, sigil, 256))), actor);
    if (near && !badge && !root.isDisposed()) reachable((badge = agentBadge(scene, `${name}-badge`, root, actor.displayName)), actor);
    face?.setEnabled(near);
    badge?.setEnabled(near);
  };
  faces.set(root, { seen: (n) => n !== near && ((near = n), show()) });
  void deriveSigil(actor.sigil ?? { type: "user", value: String(actor.hubId) }).then((params) => {
    if (root.isDisposed()) return;
    sigil = params;
    if (!tint) paint(body, Color3.Lerp(sigilColour(params), Color3.White(), 0.18));
    show();
  });
}

/** Take an avatar away. Agents' bodies share one material, which must outlive each of them. */
function dismiss(root: TransformNode) {
  for (const m of root.getChildMeshes()) if (m.isAnInstance) m.dispose(false, false);
  root.dispose(false, true);
}

function dressPerson(scene: Scene, root: TransformNode, actor: Actor) {
  const body = MeshBuilder.CreateCapsule(`avatar-${actor.hubId}-body`, { height: 1.45, radius: 0.32 }, scene);
  body.parent = root;
  body.position.y = 0.72;
  const bm = new StandardMaterial(`avatar-${actor.hubId}-body-mat`, scene);
  bm.diffuseColor = colourFor(actor.hubId);
  bm.specularColor = new Color3(0.15, 0.15, 0.15);
  body.material = bm;

  const head = MeshBuilder.CreateSphere(`avatar-${actor.hubId}-head`, { diameter: 0.52, segments: 24 }, scene);
  head.parent = root;
  head.position.y = 1.68;
  const hm = new StandardMaterial(`avatar-${actor.hubId}-head-mat`, scene);
  if (actor.avatarUrl) {
    const tex = new Texture(actor.avatarUrl, scene, false, true);
    tex.uScale = -1; // face the front
    hm.diffuseTexture = tex;
    hm.emissiveColor = new Color3(0.25, 0.25, 0.25);
  } else {
    hm.diffuseTexture = initialsTexture(scene, actor.displayName, bm.diffuseColor);
    hm.emissiveColor = new Color3(0.3, 0.3, 0.3);
  }
  head.material = hm;
  void wearSigil(scene, root, actor, hm, bm);
}

/** People wear their Mandala sigil as a chest medallion, and as their face when they have no photo. */
async function wearSigil(scene: Scene, root: TransformNode, actor: Actor, head: StandardMaterial, body: StandardMaterial) {
  const params = await deriveSigil(actor.sigil ?? { type: "user", value: String(actor.hubId) });
  if (root.isDisposed()) return;
  const mat = new StandardMaterial(`mandala-${actor.hubId}`, scene);
  mat.diffuseTexture = mandalaTexture(scene, params);
  mat.useAlphaFromDiffuseTexture = true;
  mat.emissiveColor = Color3.White(); // unlit: (emissive + light) x texture
  mat.disableLighting = true;
  mat.backFaceCulling = false;
  body.diffuseColor = sigilColour(params); // so avatar and mandala belong together
  const disc = (name: string, radius: number, y: number, z: number) => {
    const d = MeshBuilder.CreateDisc(`avatar-${actor.hubId}-${name}`, { radius, tessellation: 48 }, scene);
    d.parent = root;
    d.position.set(0, y, z);
    d.rotation.y = Math.PI; // face the front (+z) of the avatar
    d.material = mat;
    reachable(d, actor);
  };
  if (!actor.avatarUrl) {
    disc("face", 0.21, 1.68, 0.255);
    head.diffuseTexture?.dispose();
    head.diffuseTexture = null;
    head.diffuseColor = sigilColour(params).scale(0.8);
  }
  disc("medallion", 0.17, 1.12, 0.325);
}

function colourFor(id: number): Color3 {
  const hue = ((id * 137.508) % 360) / 360;
  return Color3.FromHSV(hue * 360, 0.45, 0.75);
}

function initialsTexture(scene: Scene, name: string, bg: Color3): DynamicTexture {
  const tex = new DynamicTexture(`initials-${name}`, { width: 256, height: 128 }, scene, true);
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = bg.toHexString();
  ctx.fillRect(0, 0, 256, 128);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 60px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const initials = name.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w.match(/[\p{L}\p{N}]/u)![0]!.toUpperCase()).join("");
  // Sphere UVs run bottom-up: draw the letters upside down so they read upright on the face.
  for (const x of [64, 192]) {
    ctx.save();
    ctx.translate(x, 64);
    ctx.rotate(Math.PI);
    ctx.fillText(initials, 0, 0);
    ctx.restore();
  }
  tex.update();
  return tex;
}

/** The foot of someone's name, just over their head (m). */
const NAME_FOOT = 2.03;

/**
 * How large to draw a sign `width` m wide, `d` m away: its full size from 6 m on; nearer, it shrinks as you
 * approach so it looks no larger; and it never takes more than `share` of the view across (twice that when
 * the view is upright, as on a phone).
 */
export function signScale(d: number, width: number, fov: number, aspect: number, share: number): number {
  const across = 2 * Math.max(0.3, d) * Math.tan(fov / 2) * aspect;
  return Math.min(1, Math.max(0.3, d) / 6, (across * (aspect < 1 ? share * 2 : share)) / width);
}

/** Text as at most `lines` lines of about `max` letters, ending in "…" when there was more. */
export function wrapWords(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/).map((w) => (w.length > max ? `${w.slice(0, max - 1)}…` : w))) {
    if (line && line.length + 1 + word.length > max) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  if (out.length <= lines) return out;
  return [...out.slice(0, lines - 1), `${out[lines - 1]!.replace(/[\s.,;:…]+$/, "")}…`];
}

function textPlane(scene: Scene, lines: string[], bg: string, fg: string, width: number): Mesh {
  const text = lines[0] ?? "", high = 44 + 52 * lines.length;
  const px = Math.min(1024, Math.max(256, Math.max(...lines.map((l) => l.length)) * 26));
  const tex = new DynamicTexture(`label-${text.slice(0, 16)}`, { width: px, height: high }, scene, true);
  tex.hasAlpha = true;
  const ctx = tex.getContext() as unknown as CanvasRenderingContext2D;
  ctx.fillStyle = bg;
  const r = 30;
  ctx.beginPath();
  ctx.roundRect(0, 0, px, high, r);
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.font = "600 44px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((l, i) => ctx.fillText(l, px / 2, 50 + i * 52, px - 32));
  tex.update();
  const w = Math.min(width * 2, (px / 256) * (width / 2));
  const plane = MeshBuilder.CreatePlane(`label-${text.slice(0, 16)}`, { width: w, height: (w * high) / px }, scene);
  plane.billboardMode = Mesh.BILLBOARDMODE_ALL;
  const m = new StandardMaterial(`label-mat-${text.slice(0, 16)}`, scene);
  m.diffuseTexture = tex;
  m.emissiveColor = Color3.White();
  m.disableLighting = true;
  m.useAlphaFromDiffuseTexture = true;
  m.backFaceCulling = false;
  plane.material = m;
  plane.isPickable = false;
  return plane;
}

/** Zeke's own presence identity (zeke-host signs in with Zeke's HubID, 39 on live). */
const ZEKE_HUBID = Number((import.meta.env.VITE_ZEKE_HUBID as string | undefined) ?? 39);
// By HubID only: a member's agent that happens to be called "Zeke" must not take his figure.
/** Pixels from (px, py) to the segment a-b. */
export function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

const isZeke = (a: Actor) => a.kind === "agent" && a.hubId === ZEKE_HUBID;
