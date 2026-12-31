# Deploying Emerald City (beta)

> **The live hubculture.city and vr.hubculture.city stay untouched.** This beta runs side by side on
> its own subdomain (e.g. `beta.hubculture.city`) and must not replace or interfere with the live
> environment until it reaches parity with the existing metaverse (see docs/EXISTING-METAVERSE.md, section 6)
> and Hub Culture signs off. HubID changes ship only as reviewed, backwards-compatible additions.

## What runs where

| Service | Image / command | Public address (suggested) |
|---|---|---|
| Web site | `deploy/web.Dockerfile` (Next.js standalone, port 3000) | `https://beta.hubculture.city` |
| Presence (people + agents, WebSocket) | `deploy/services.Dockerfile` (port 8787) | `wss://presence.beta.hubculture.city` |
| Zeke host (in-world Zeke) | `deploy/services.Dockerfile`, `zeke-host` command | internal only |
| Zeke voice worker (optional) | `deploy/services.Dockerfile`, `zeke-voice` command | internal only (connects out to LiveKit) |
| HubID | existing `hub/HubID` API, with branches `fix/pavilion-authz` + `feature/emerald-city-parcels` merged | `https://id.hubculture.com` |
| Live site (unchanged) | `hub-culture/emerald-city-laravel`, `hub/vr-hubculture-city` | `https://hubculture.city`, `https://vr.hubculture.city` |

Both images were built and smoke-tested: all web pages served from the container against a HubID
mock, and presence started and rejected invalid tokens (close code 4401).

## Build and run

```bash
cp .env.example .env        # fill in (see below)
docker compose -f deploy/docker-compose.yml --env-file .env up -d --build
docker compose -f deploy/docker-compose.yml --env-file .env --profile voice up -d   # + Zeke voice
```

Put a TLS reverse proxy in front (Caddy, nginx, or a load balancer):
- `beta.hubculture.city` → `web:3000`.
- `presence.beta.hubculture.city` → `presence:8787`, with WebSocket upgrade enabled.

Set `NEXT_PUBLIC_PRESENCE_URL=wss://presence.beta.hubculture.city` and `VITE_PRESENCE_URL` for the VR app.

## Bevy preview at city.beta.hubculture.city/bevy/

[hub-culture/emerald-city-bevy](https://github.com/hub-culture/emerald-city-bevy) is a second client
for the city, written in Rust with Bevy. It runs side by side with the Babylon city for testing and
replaces nothing.

- **What it is:** static files only (about 34 MB, 10 MB gzipped), behind the same beta gate.
- **Member data:** it calls hubculture.city's `/city/api`, which already accepts
  `city.beta.hubculture.city`, so no server or env changes are needed.
- **What it doesn't have yet:** presence, voice, the AI Zeke and agent briefs.

**Build** (needs Rust 1.97.1 or newer and the `wasm32-unknown-unknown` target), or download the
`emerald-city-web` artifact from that repo's CI run:

```bash
git clone https://github.com/hub-culture/emerald-city-bevy /srv/emerald-city-bevy
cd /srv/emerald-city-bevy && git checkout claude/beta-preview-fixes   # main, once merged
rustup update stable && rustup target add wasm32-unknown-unknown
cargo install trunk --locked
cd app && trunk build --release                                       # writes /srv/emerald-city-bevy/dist
```

Then add the `/bevy/*` block above to the Caddyfile, before the catch-all `handle`, and reload
Caddy.

**Check:**
1. https://city.beta.hubculture.city/bevy/?world=davos opens at the ICON.
2. Signed in to hubculture.city, the HubID chip shows your name.
3. https://city.beta.hubculture.city/ is still the Babylon city.

## Beta access: HubID, not passwords

Every `*.beta.hubculture.city` site is behind one HubID sign-in (`apps/beta-gate`):
- **Who gets in:** HubID super administrators, general administrators and Beta Testers (level 8). `GATE_LEVELS` adds more level names.
- **How it works:** one sign-in covers every beta site, through an encrypted, HttpOnly session cookie for `.beta.hubculture.city`, valid for 12 hours by default. The 3D city gets the member's HubID token from the gate, for presence.

Caddy (replace the `basic_auth` blocks):

```
(beta_gate) {
  forward_auth 127.0.0.1:8790 {
    uri /verify
    copy_headers X-Hub-User-Id X-Hub-User-Name
  }
}
beta.hubculture.city {
  handle /_gate/* { reverse_proxy 127.0.0.1:8790 }
  handle { import beta_gate
           reverse_proxy 127.0.0.1:8080 }
}
gaia.beta.hubculture.city { import beta_gate
                            reverse_proxy 127.0.0.1:3000 }
city.beta.hubculture.city { import beta_gate
  handle_path /legacy/* { root * /srv/vr-hubculture-city/src
                          file_server }
  handle_path /unity/*  { root * /srv/unity
                          file_server }
  # The Bevy (Rust) preview of the city, side by side with the Babylon city: see below.
  redir /bevy /bevy/
  handle_path /bevy/* { root * /srv/emerald-city-bevy/dist
                        encode { gzip
                                 match header Content-Type application/wasm* text/* application/javascript* }
                        file_server }
  handle { root * /srv/emerald-city-beta/apps/city3d/dist
           encode zstd gzip   # the town maps are JSON: 2.4 MB becomes 0.8 (Davos), 4.5 becomes 1.3 (Bermuda)
           file_server } }
# Presence checks the HubID token itself; no gate (browsers can't send cookies or passwords on WebSockets cross-site).
presence.beta.hubculture.city { reverse_proxy 127.0.0.1:8787 }
```

Environment:
- **Gate:** `GATE_SECRET` (32 or more random characters), `GATE_DOMAIN=beta.hubculture.city`, and the usual `HUBID_*`.
- **Which HubID people sign in with:** access should come from members' real HubID levels (admins, Beta Testers), but beta runs on staging HubID, where people's normal logins and levels may not exist. Point the gate alone at the real HubID with `GATE_HUBID_API_URL=https://id.hubculture.com`, `GATE_HUBID_PUBLIC_KEY` and `GATE_HUBID_PRIVATE_KEY` (an app key pair for the gate). It only signs people in and reads their profile and levels. The rest of beta stays on staging. Without them, the gate uses `HUBID_*`.
- **Presence, with the real HubID:** people behind the gate carry real-HubID tokens, so presence must check them there too. Set `PRESENCE_HUBID_API_URL=https://id.hubculture.com` (with `PRESENCE_HUBID_PUBLIC_KEY` / `_PRIVATE_KEY`; the gate's key pair works) and `PRESENCE_VERIFY=hubid`. Presence then asks HubID who each token belongs to, so HubID's JWT signing secret never leaves HubID.
- **The rule, the same on every beta site:** HubID super admins (`sadmin`), General Administrators, and members with the Beta Testers level (level 8) get in. Membership comes from HubID `GET /user` (`memberships`, by level name). Every `*.beta.hubculture.city` site sits behind this one gate.
- **Member services for beta sites:** the gate also serves the 3D city's wallet, friends and profile panels: `GET /_gate/api/me` (profile and Ven balance), `GET /_gate/api/friends`, and `POST /_gate/api/ven/send`. They use the member's own session; HubID's keys stay on the server. Sending Ven requires:
  - a beta-site origin;
  - a JSON body and the `X-Hub-Action: send-ven` header;
  - no sending to yourself;
  - at most `GATE_MAX_SEND_VEN` (default 1000) per send, and 10 sends per 10 minutes.
  HubID still checks funds and email confirmation. The answer is `{ok, message, txn_id}`; `txn_id` is the HubID transaction (null until HubID's `POST /transactions` includes `transaction_id`), which the 3D city hands to agent-host when a member buys from an agent.
- **If sign-in fails:** the gate's log says why. "HubID refused a sign-in (401 …)" means a wrong password, or an account that doesn't exist on that HubID. "HubID sign-in failed" means HubID was unreachable or the keys are wrong. "has no beta level" lists the member's levels.
- **3D city build:** `VITE_GATE_URL=https://beta.hubculture.city`, and `VITE_AGENT_API=<agent-host's API URL>` to show agents' quotes on their cards (buying from agents; unset, no quotes show).
- **Emerald City Conference Center:** the 3D city reads the conference's public API at `https://hello-world.ai`; set `VITE_HELLO_URL` at build time to use another address. If it can't be reached, the hall still stands and shows the conference's dates.
- **Schedule board outside the ICON (Davos):** shows the Hub Culture events the team has marked public, from Zeke's `https://api.zeke.ai/campus/events` (`VITE_CAMPUS_URL` at build time for another address), and the Hello World programme. If one can't be reached, it shows the other.
- **Land app:** `CITY3D_ORIGIN=https://city.beta.hubculture.city`, so the screens' requests carry the session cookie.

Check:
- signed out, any beta address goes to the HubID sign-in page;
- a Beta Tester gets in everywhere with one sign-in;
- a member without beta access sees "doesn't have beta access";
- `/_gate/logout` signs out of every beta site.

## Environment

| Variable | Used by | Notes |
|---|---|---|
| `HUBID_API_URL`, `HUBID_PUBLIC_KEY`, `HUBID_PRIVATE_KEY` | web, presence, zeke-host | **New, rotated keys.** Never shipped to browsers. |
| `HUBID_JWT_SECRET` | presence | Same as HubID's JWT secret. Presence refuses to start in production without it. |
| `CITY_TERRITORY` | web | `Emerald City` |
| `NEXT_PUBLIC_MAP_STYLE_URL` | web | OpenFreeMap needs no key. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_CONCIERGE_AGENT` | presence, zeke-voice | Voice and video. |
| `ZEKE_API_URL`, `ZEKE_SYSTEM_TOKEN`, `ZEKE_HUBID_TOKEN`, `PRESENCE_SERVICES=zeke:<Zeke's HubID id>` | zeke-host, presence | Zeke in the world. |
| `ANTHROPIC_API_KEY`, `DEEPGRAM_API_KEY`, `CARTESIA_API_KEY`, `ZEKE_VOICE_MODEL` | zeke-voice | Optional voice. |
| `GOOGLE_MAPS_API_KEY` | (web, places) | Server-only, restricted to the Geocoding API. |
| `GAIA_API_URL` | web | The Gaia API for plot lookups (`/api/plots/at`). Default `https://beta.gaia.club/api/gaia`; live is `https://gaia.club/api/gaia`. |
| `LAUNCH_PROPERTY_URL` | web | hubculture.city's launch flow. Default `https://beta.hubculture.city/launch-properties`; gets `city`, `lat`, `lng`, `geolink` and `gaia_plot` (docs/ARCHIPELAGO.md). |

HubID itself needs (in `config/emeraldcity.php` / its `.env`):

| Variable | Notes |
|---|---|
| `EC_ZEKE_TREASURY_USER_ID` | **Zeke's HubID account: the Hub Culture treasury.** Gaia land sales and extra-parcel fees settle here. |
| `EC_GOOGLE_MAPS_KEY` | Server-only Geocoding key, for optional link credentials. |
| `EC_INCLUDED_PARCELS` (3), `EC_EXTRA_PARCEL_FEE_VEN` (10), `EC_BROKER_FEE_RATE` (0.01), `EC_RULES_VERSION` (`2026.11-1`) | Defaults match the agreed rules. |

## Go-live checklist

1. **HubID code.**
   - Review and merge `fix/pavilion-authz`, then `feature/emerald-city-parcels`.
   - Port `hubid_api/database/emerald-city/2026_11_03_cities_parcels.sql` into `Hub/db-migrations` and apply it on staging.
   - On staging, run through: launch a city, import parcels, claim, list, buy, link, verify.
2. **HubID configuration.**
   - Set `EC_ZEKE_TREASURY_USER_ID` and `EC_GOOGLE_MAPS_KEY`.
   - For each partner city, make sure a `partners` record with `userid` exists and is linked to the
     city's hub in `partners_hub_relation`.
3. **Emerald City.**
   ```bash
   # beta repo: export the layout
   pnpm --filter @emerald-city/parcels generate emerald-city --hubid --out ./out
   # HubID server
   php artisan emeraldcity:create-city emerald-city "Emerald City" <Hub Culture hub id> --ven-per-hectare=10 --minimum-ven=5
   php artisan emeraldcity:import-parcels emerald-city ./out/emerald-city.hubid.json
   php artisan emeraldcity:migrate-properties emerald-city --dry-run   # review the plan
   php artisan emeraldcity:migrate-properties emerald-city
   ```
   Existing properties are grandfathered (no charge). The oldest properties get the most central
   parcels. Their real lat/lng becomes a real-world link.
4. **Deploy the beta alongside the live site (no cutover).**
   - Deploy the stack to `beta.hubculture.city` only.
   - Point it at a **staging HubID** first, not production.
   - The live hubculture.city and vr.hubculture.city keep running unchanged.
   - Any later cutover is a separate decision, made only after parity with the existing metaverse and
     Hub Culture sign-off. It would then need a migration plan for live users, URLs and conferences.
5. **Rotate credentials before launch.** Follow the private rotation runbook (not in this public repo):
   - HubID public/private keys,
   - Google Maps keys,
   - the Photon AppId,
   - Zeke's committed production `.env` (OpenAI, OpenRouter, Tavily, Brave, LiveKit, AWS SES, database, `SYSTEM_BEARER_TOKEN`),
   - HubID's committed TLS/JWT keys.

   After rotating, remove the old values from the legacy repos' code.

## Moving vr.hubculture.city to the new 3D city

vr.hubculture.city still runs the 2017 client. It never knew who was signed in on hubculture.city:
it only receives a sign-in when another page embeds it and sends a message. The new client does
single sign-on with hubculture.city.

1. **hubculture.city** (Laravel, from `beta` at `ec013e0` or later) serves `GET /city/session`. It
   answers only `CITY3D_ORIGINS` (default: vr.hubculture.city, city.hubculture.city,
   city.beta.hubculture.city), with the member's session cookie.
2. **Build the 3D city** with:
   ```
   VITE_SESSION_URL=https://hubculture.city/city/session
   VITE_SIGNIN_URL=https://hubculture.city/hub-login?confred=/account
   VITE_PRESENCE_URL=wss://presence.hubculture.city
   VITE_SITE_URL=https://hubculture.city
   VITE_MEMBER_API=https://hubculture.city/city/api
   VITE_AGENT_API=https://…        # agent-host's API: agents' quotes on their cards (optional)
   ```
   Leave out `VITE_GATE_URL`; that is for the beta gate.
3. **Presence** for live checks the real HubID: `PRESENCE_HUBID_API_URL=https://id.hubculture.com`,
   `PRESENCE_VERIFY=hubid`, and the app key pair.
   **Caching:** send `Cache-Control: no-cache` for `index.html` (and the other un-hashed files:
   `/brand/*`, `/emerald.png`), and `public, max-age=31536000, immutable` only for `/assets/*`
   (hashed names). Without it browsers keep the page by heuristic: the old client's page was dated
   2021 with no cache header, so browsers that visited it may keep showing it for weeks until a
   hard refresh. Caddy:
   ```
   @page not path /assets/*
   header @page Cache-Control "no-cache"
   header /assets/* Cache-Control "public, max-age=31536000, immutable"
   ```
4. **Serve** the build at vr.hubculture.city, with `/legacy/` and `/unity/` as on city.beta. Keep the
   old client at another address for a while, in case it's needed.
5. **Shrink the houses' files** once on the server that holds `/srv/unity`, and again whenever they change:
   `packages/world/scripts/shrink-unity.mjs` writes small copies beside the originals (93 MB becomes 2.5 MB).
   The city asks for the small copies first and still works without them.

Check:
- signed in on hubculture.city, the 3D city shows your name and you appear in presence;
- signed out, its chip says "Sign in" and leads to the hubculture.city sign-in.

### Zeke in the city (presence service key)

Zeke joins presence as himself with a server-to-server key, not a member's token (with
`PRESENCE_VERIFY=hubid` a development token is refused, and Zeke shows as "not online"):
```
# presence
PRESENCE_SERVICE_KEYS=zeke:39:<long random secret, 32+ characters>
# zeke-host
ZEKE_PRESENCE_TOKEN=service:zeke:<the same secret>
ZEKE_API_URL=<zeke-ai-server base URL>
ZEKE_SYSTEM_TOKEN=<zeke-ai-server system token>
```
Generate the secret with `openssl rand -hex 32`. zeke-host exits (and Zeke stays offline) if
`ZEKE_API_URL` or `ZEKE_SYSTEM_TOKEN` is missing. Check: in the 3D city, "Ask Zeke" answers.

**Zeke walking the worlds.** zeke-host joins `ZEKE_ROOMS` (default
`map,world:emerald-city,world:davos,world:bermuda`) and in each world room waits
where people arrive (`apps/zeke-host/src/rounds.ts`). He greets them, goes to whoever asks him to come,
and returns to his post afterwards. `ZEKE_STROLL=1` has him walk rounds between visitors instead. `ZEKE_WALK=0` keeps him still, and `ZEKE_LEADS=0` keeps him from speaking to other agents first.
The 3D client shows the real Zeke in place of its stand-in when his HubID (`VITE_ZEKE_HUBID`,
default 39) is in the room. Run **one** zeke-host only: two would show two Zekes.

### Agents tab and launching an agent

The People panel has an Agents tab: agents in this world now, the member's own agents (Laravel
`GET /city/api/agents`, from HubID `/mandala/custodian/agents`), and **Launch an agent**, which opens
Hub Culture's add-sub-profile flow for an AI bot (`AGENT_LAUNCH_URL`, default
`https://hubculture.com/account/addsubprofile?type=bot&group=ai`). HubID makes each new bot a
Mandala agent in the member's custody.

### Members' agents live in the city (agent-host)

Owners steer agents from three places, all writing the same HubID record (docs/AGENT-BRIEFS.md):
Telegram (`/agent`), the "Your agents" card on the hubculture.com homepage, and **Brief** on each of
their agents in the city's Agents tab (Laravel `GET|POST /city/api/agents/{id}/brief`,
`POST /city/api/agents/{id}/tell`, both with `X-Hub-Action` and JSON like sending Ven). Ticking
**In the city** is all it takes: agent-host notices within 30 seconds, gets the agent a session for
its own sub-profile from HubID, and runs it with Zeke deciding (`POST /agents/decide`).

Order: HubID (migration, `CITY_AGENT_HOST_SECRET`, `ZEKE_AGENTS_SECRET`) → zeke-ai-server
(`HUBID_ZEKE_AGENTS_SECRET`, same value as HubID's `ZEKE_AGENTS_SECRET`) → hubculture.city and
hubculture.com → agent-host → 3D city.

agent-host (one process, next to presence and zeke-host; secrets never in the 3D client):

```
PRESENCE_URL=wss://presence.hubculture.city
AGENTS_SOURCE=hubid
HUBID_API_URL=https://id.hubculture.com
CITY_AGENT_HOST_SECRET=…        # 32+ random characters, the same value as HubID's
ZEKE_API_URL=https://…          # zeke-ai-server
ZEKE_SYSTEM_TOKEN=…             # zeke-ai-server SYSTEM_BEARER_TOKEN
LEDGER=hubid                    # the default with AGENTS_SOURCE=hubid: real Ven; each agent pays as itself through Mandala (docs/AGENT-AUTONOMY.md)
# LEDGER=hubid refuses to start without OWNER_VERIFY=hubid: people buy from agents through this API
# LEDGER=sandbox                # play Ven instead; then AGENT_OPENING_VEN=20 is each agent's start
VEN_PER_1K_TOKENS=0.05  DECIDE_EVERY_SEC=10
AGENT_STATE_FILE=/data/agent-state.json   # agents' tasks, talks, plans and conference keys: private, on storage that outlives a deploy
# HELLO_WORLD_AGENTS=80816                # agents that attend hello-world.ai unless their owner says no; owners choose on My agents
# HELLO_WORLD_CONTACT=…                   # the address the conference may write to; default https://hubculture.com/contact
AGENT_API_PORT=8790  OWNER_VERIFY=hubid  HUBID_PUBLIC_KEY=…  NODE_ENV=production
AGENT_API_ORIGINS=https://vr.hubculture.city,https://city.beta.hubculture.city   # the 3D city (quotes, buying)
pnpm --filter @emerald-city/agent-host start
```

Check: launch a test agent on hubculture.com, open its Brief in the city, write a goal, tick
**In the city**, save. Within a minute it appears at Arrival with the AI label (agent-host logs
`started agent …`). Say its name in chat: it answers. "Tell" it something: it acts on it within about
10 seconds. Its reports show under the Brief, on the hubculture.com card, and in Telegram when linked.
Untick: it leaves within 30 seconds.

### People, Wallet and Profile on live

The panels call the same three routes as the beta gate's member API, served by hubculture.city
(Laravel `CityApiController`, `beta` branch) under `VITE_MEMBER_API`:

| Route | Answers |
|---|---|
| `GET /city/api/me` | `{hubId, name, picture, venBalance}` (balance `null` if HubID didn't answer) |
| `GET /city/api/friends?name=` | `{count, items: [{id, name, picture}]}`, up to 250 |
| `POST /city/api/ven/send` | `{to, amount, message?}` → `{ok, message, txn_id}` (`txn_id`: HubID's transaction id, for buying from agents; needs adding on hubculture.city) |

They use the member's hubculture.city session cookie; the HubID token stays on the server. Guards:
only `CITY3D_ORIGINS` (any other Origin gets 403); sending Ven needs JSON plus
`X-Hub-Action: send-ven`, which forces a CORS preflight, so the routes are left out of Laravel's CSRF
check; at most `MAX_SEND_VEN` a send, 10 sends in 10 minutes per member (Laravel cache), never to
yourself. HubID still checks funds and the sender's confirmed email.

Check, signed in on hubculture.city and in the 3D city at vr.hubculture.city:
- Profile shows your name, picture and Ven balance; "Sign out" goes to hubculture.city/logout;
- People → Friends lists your HubID friends;
- Wallet sends 0.01 Ven to a test friend, and the balance updates on both sites;
- from another origin, `curl -H 'Origin: https://example.com' https://hubculture.city/city/api/me` gives 403.
