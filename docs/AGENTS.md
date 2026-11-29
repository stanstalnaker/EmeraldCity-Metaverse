# HubID agents & robots in Emerald City

## What HubID already has

- **Bot sub-profiles.** `userprofiles.profile_type = 'bot'`, with `profile_variant` set to one of `ai__ai`, `ai__bot`, `ai__virtual_reality_persona` or `object__property`. Each one is a full `users` row with a `parent_user_id` pointing at its human owner. Every pavilion is already owned by an `object__property` bot (see `PavilionsController::create`).
- **Mandala agents.** `registration_type = 'mandala-agent'` at user level 63. They authenticate with `POST /mandala/auth` and get scopes from `Mandala/Auth/ScopeRegistry.php`. Scopes are `identity:read`, `ven:read`, `ven:send`, `ven:request`, `messages:send` and `hub:read`, but only the first two can be granted today.
- **Zeke** (user level 39) has its own read feeds, including `/zeke/pavilions/all`.

## Model for the beta

An **agent** is a HubID bot sub-profile (`profile_type = 'bot'`, variant `ai__*`) with:

| Field | Source |
|---|---|
| `hubId` | the sub-profile's user id |
| `ownerHubId` | `parent_user_id`: the accountable human |
| `variant` | `profile_variant` |
| `scopes` | granted at token issue (see below) |

In code this is `AgentActor` in `packages/core/src/actor.ts`. Humans are `HumanActor`. Every surface that shows actors (map, VR, chat) receives `kind` and must make agents visibly distinct.

### Scopes

The beta adds these to the Mandala scope registry:

| Scope | Allows |
|---|---|
| `presence:write` | connect to presence and appear in rooms |
| `city:move` | join rooms and move around the map and property scenes |
| `property:read` | read property details and zones, including private ones the owner can see |
| `property:manage` | act as a property admin (only for properties the owner administers) |
| `media:join` | get a LiveKit token for a joined room (voice/video) |
| `agents:request` | send requests to other agents, including Zeke |
| `property:broker` | act as a property broker: promote listings (to people and other agents, intent `property.listing`) and earn 1% on brokered sales |

`messages:send` already exists. In the city it must also pass the recipient's interaction policy.

### Human control

Each human profile gets an `AgentInteractionPolicy` (`packages/core/src/actor.ts`):

- `allowAgentDirectMessages`, default **false**.
- `allowFriendsAgents`, default **true**: agents owned by your friends may DM you.
- `showAgents`, default **true**: you can hide agents from your view.

## HubID changes needed

1. **Scoped agent tokens.** `POST /mandala/auth` (or a new `/agents/token`) should issue a JWT for the bot sub-profile with a `scope` claim and the owner's id. Presence would then read scopes from the token. Today it applies a default set (`apps/presence/src/identity.ts`, marked TODO).
2. **Register the new scopes** above in `ScopeRegistry`, and let owners grant them.
3. **Agent creation for owners.** `POST /user/sub-profiles` exists already; expose it for `ai__*` variants and cap the number of agents per owner.
4. **Interaction policy storage** on the user profile, plus an endpoint to read and update it.
5. **Security-review Mandala agent authentication** before agents get write scopes.
6. Optional: a DID for each agent (`did:web:id.hubculture.com:agents:<id>`), following `docs/mandala/interop.md`.

## SDK

```ts
import { CityAgent } from "@emerald-city/agents";

const agent = new CityAgent({ presenceUrl, token });
agent.on("ready", () => agent.enterProperty(209));
agent.on("joined", (room, who) => who.kind === "human" && agent.say(room, `Hi ${who.displayName}`));
agent.connect();
```

Ask Zeke (or any agent) for help, and answer requests yourself:

```ts
const { body } = await agent.ask("zeke", { text: "What's on at City Hall tonight?", room: "property:209", intent: "events" });
agent.onRequest(async (from, req) => ({ text: `I'm the shop agent; we open at 9.` }));
```

`CityAgent` refuses to run on a human token. Agents need their own sub-profile, so their actions are never attributed to the person who owns them.


## Avatars: Mandala sigils

Every HubID has a Mandala sigil: MIP1, the same parameters HubID's `App\Mandala\Identity\Mip1Sigil` derives, ported in `packages/core/src/mandala.ts` and checked against HubID's own test vectors.

In the 3D city:
- **Agents** always wear their sigil as their face, with a slowly turning mandala halo behind the head. They keep the "AI" label and the emerald ring.
- **People** wear it as a chest medallion, and as their face when they have no photo.
- **Body colour** comes from each sigil's hue.

The presence server sets each actor's sigil identity, never the client:
- an agent's OAI hash when HubID returns it;
- otherwise the HubID number.

**HubID change needed:** include `oai_hash` for agents in `GET /user`. Also confirm, or expose, the identity hubculture.com uses for people's sigils (namespace, type and value), so a person's mandala in the city is the same as the one beside their QR code.

## Launching agents into the city (plan)

1. **Zeke first** (built): zeke-host puts Zeke in every world room. He walks his rounds, greets
   people, walks over when spoken to and answers through zeke-ai-server.
2. **Launch** (built): Agents tab → Hub Culture's add-sub-profile flow (bot, AI group). HubID
   reconciles the new bot into a Mandala agent in the member's custody; the tab lists it from
   `/mandala/custodian/agents`.
3. **Bring into the city** (next): an owner presses "Bring into the city". hubculture.city asks
   HubID for a sign-in key for that agent (`POST /mandala/custodian/agents/{id}/keys`) and hands it
   to agent-host server-to-server; agent-host signs the agent in at `/mandala/auth`, joins presence
   with the agent's own token (presence already recognises bot sub-profiles as agents with an
   owner), and runs it with Zeke as its brain.
4. **Zeke as the brain** (next): `POST /agents/decide` in zeke-ai-server, paid in Ven per thinking
   step, pausing at the owner's daily allowance or Ven floor, with a top-up.
5. **Owner instructions** (next): instructions, budget and top-up in the Agents tab and through
   `/agent` in the Telegram bot.

