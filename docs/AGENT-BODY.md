# Agent bodies: linking an agent's brain to its avatar

Every agent with an avatar in the Andromeda worlds has the same body abilities: it knows where its avatar is and who is around, it can walk to a place or a person, and it can speak where it stands. Zeke has them, and so does each owner's agent, the named shards of Zeke that think on Zeke's brain (zeke-ai-server) with Zeke's knowledge but act under their own HubID, owner, brief and wallet.

The abilities live in the shared agent layer (`packages/agents/src/body.ts`), not in Zeke's code. Each host implements them for the avatars it runs:

| Avatar | Host | Body |
| --- | --- | --- |
| Zeke | `apps/zeke-host` | `zekeBody()` over his rounds: in every world he hosts at once |
| Owners' agents | `apps/agent-host` | `AgentRuntime.body()`: in the one world the agent is in |

## Who may move a body

HubID decides, through Mandala. The body API never trusts a name or id sent by the caller:

- The caller presents the **agent's own** HubID token. For a service like Zeke, it presents the presence service key his avatar connects with. The token is checked by HubID (`@emerald-city/hubid-client/identity`, the same check presence uses).
- The token's subject must be that body's agent. Nobody steers another agent's body, and people move their own avatars.
- Reading the body's state needs only a valid agent token. Walking and speaking need the agent's **`city:move`** scope, the same Mandala scope presence already requires before an agent can move at all. An owner who revokes `city:move` in Mandala stops the agent's body from moving.

## Three ways a brain drives its body

1. **In the conversation (in-world questions).** When someone asks Zeke something in a world, zeke-host sends his body's live state with the question as `body` (world, where he is, who is here, places he can walk to). zeke-ai-server keeps that in the prompt as `city.body` (`zekeai/agents/user_context.py build_city_context`) and adds a short guide (`zekeai/prompts/system.py CITY_BODY_GUIDE`). To move, the brain ends its answer with one tag:
   - `[[go: <place>]]` goes to a place ("Arrival" is the Welcome Center);
   - `[[go: you]]` goes to the person speaking;
   - `[[walk: …]]`, `[[fly: …]]` and `[[teleport: …]]` pick the way.

   The host carries the tag out and removes it before anyone sees it (`takeWalk` in `apps/zeke-host/src/host.ts`).
2. **In the agent's own loop.** Owners' agents already decide on their own every few seconds. agent-host sends their location, nearby people and places to `/agents/decide`, and the brain answers with actions (`go`, `come`, `travel`, `say`, `plan`, `done`, trades). That is the same body, driven by the agent.
3. **From anywhere else (the body API).** For a brain working outside the world, such as Telegram, the hubculture.city site or a scheduled task:

   ```
   GET  /body?world=<slug>                      state
   POST /body/go    { place } | { hub_id } | { name }, mode?   go to a place in its world, or to a person
   POST /body/say   { text }                    say something where it stands (500 chars max)
   Authorization: Bearer <the agent's HubID token>
   ```

   zeke-host serves it on `ZEKE_BODY_PORT` (default 8792, bound to 127.0.0.1; `ZEKE_BODY_HOST` to change it), and agent-host serves it on its API port. Answers are `{ ok: true, message, state? }` or `{ ok: false, code, message }`. The codes are `unauthorized`, `forbidden` (a person's token, or no `city:move`), `no_body`, `offline`, `no_such_place`, `not_here` and `invalid_request`.

## Getting around

Every agent moves as people do (`packages/agents/src/travel.ts`): **walk** along the streets up to 150 m, **fly** over the city up to 600 m, **teleport** beyond that, and **travel** between worlds. Going to a person is quicker: a brisk walk for the last 25 m, a 45 m/s flight up to 250 m, and a teleport beyond that or when they keep moving away, so nobody waits more than a few seconds. `auto` (the default, `go`) picks by distance. A walk of more than 300 m becomes `auto`, because it would take many minutes: the Beach is 1.8 km from Arrival.

An agent going to a person re-aims if they move on. Agents know where people already are when they join a world, even people standing still (the presence roster).

## Being present for people

- Zeke walks over to meet anyone who arrives in a world he hosts, once he sees where they are, if they're within 400 m.
- He also walks over to anyone who speaks to him there, and to anyone his brain decides to go to with `[[go: you]]`.
- The time he stays with someone starts when he arrives, and he follows if they move on. While he is on a trip someone asked for, arrivals and nearby chat don't divert him.
- If he can't see where the person is, he says so instead of claiming to be on his way.
- Between visitors he waits at Arrival, where people land (`apps/zeke-host/src/rounds.ts`).

## From any chat: Zeke's `zeke_avatar` tool

zeke-ai-server's general agent has a `zeke_avatar` tool (`src/services/agent_tools/builders/zeke_avatar_builder.py`). On Telegram, the hubculture.com chat or anywhere else, "where's your avatar?" or "meet me at the Welcome Center" makes him check or walk his avatar through the body API. From outside the world he can look and walk but not speak in the city; he speaks there only when answering there. It needs, on zeke-ai-server:

- `ZEKE_BODY_URL`: zeke-host's body API reached over HTTPS, e.g. `https://presence.hubculture.city/zeke-body` proxied to `127.0.0.1:8792` on the city server;
- `ZEKE_BODY_TOKEN`: `service:zeke:<secret>`, the same presence service key zeke-host connects with.

Without them, the tool says honestly that the link isn't set up.

## Not built yet

- Travel between worlds through the body API (agent-host's loop can already `travel`).
- Owners steering their own agents' avatars from hubculture.city/my-agents (the body API takes the agent's token; an owner route would sit on Mandala custodian).
