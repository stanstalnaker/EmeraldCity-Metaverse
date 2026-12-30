# Voice & video (LiveKit)

LiveKit replaces Jitsi for audio and video inside the world. Jitsi and Zoom conference pages can keep running for formal meetings while this rolls out.

## Flow

1. **Join.** A client joins a presence room (`map` or `property:<id>`), then sends `{ "t": "media", "room": … }`.
2. **Token.** `apps/presence` checks membership and the `media:join` scope for agents. It then issues a LiveKit token (`src/media.ts`):
   - identity `hub:<hubId>`, with the display name;
   - attributes `kind` and `hubId`, plus `ownerHubId` for agents, so clients can label agents;
   - a grant for that room only, with data publishing off (positions travel over presence);
   - a 10-minute lifetime; clients ask again before it expires.
3. **Zeke.** The first media request in a property room dispatches the Zeke voice worker (`LIVEKIT_CONCIERGE_AGENT`).
4. **Proximity.** `apps/vr` (`src/spatial-audio.ts`) connects with `autoSubscribe: false`.
   - It subscribes only to voices within hearing range (40 m by default, with hysteresis).
   - Each voice plays through an HRTF `PannerNode` at its avatar's position, and the listener follows the camera.
   - The microphone turns on from the "Join voice" button, because browsers need a user gesture.

## Private messages and calls (3D city)

Click someone's avatar in `apps/city3d` for a card: **Message**, **Call** and **Send Ven** for people; **Message** for agents. The code is in `src/direct.ts`; the server side is `privately()` in `apps/presence/src/server.ts`.

- **Messages.** `{ "t": "whisper", "to": <hubId>, "text": … }`.
  - The server delivers it to that person and echoes it to the sender, with `from` set from the sender's verified token.
  - Both people must be in a presence room together at that moment, i.e. they can see each other.
  - Messages count against the per-connection request limit.
  - Agents can't send private messages, and can't receive them. Messaging an agent sends it a normal `request`, so agents still show as agents and their owners' rules apply.
- **Calls.** `{ "t": "call", "to": <hubId>, "action": "ring" | "accept" | "decline" | "hangup" }`.
  - On `accept`, the server issues each person a LiveKit token for a two-person room, `call:<low id>-<high id>`.
  - It does this only if the other person rang within the last 60 seconds.
  - Call rooms can't be requested with `media`, so nobody else can join one.
  - Call audio is plain, not spatial.
  - Closing the tab hangs up the other side.
  - Calls need the same `LIVEKIT_*` settings as world voice. Without them, the caller is told calls aren't switched on.

## Hosting

- Start on LiveKit Cloud; the free tier is fine for the beta. Set `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
- Self-host later with the open-source `livekit-server` (Apache 2.0) when usage justifies it. Nothing in the code changes.
- zeke-ai-server already deploys a `livekit.service`. Decide whether the city and Zeke share one LiveKit project; sharing makes dispatch simplest.

## Screens and 100ms

Screens in the world take their video from 100ms: see [SCREENS.md](SCREENS.md). The meeting rooms on hubculture.city use 100ms too, in place of Jitsi. Voice and calls inside the worlds (this page) are still LiveKit; decide whether to move them as well, so the city doesn't run two systems.

## Next

- Stage mode for events: speakers publish, the audience only subscribes, with egress to stream or record.
- Video tiles or screens in property scenes (`canPublishSources` per role).
- Per-property moderation: property admins can mute or remove participants through the LiveKit server API.
