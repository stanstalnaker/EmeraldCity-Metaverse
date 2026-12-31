# Screens

## Opening one

Every screen in every world opens the same way: click or tap it, or press the **Open** button that appears when you stand in front of one. The mouse over a screen shows its name. Dragging across a screen to look around doesn't open it. All of them share one panel (`src/screen-panel.ts`): to make something open, call `opens(meshes, { label, open })`.

| Screen | What opens |
| --- | --- |
| A property's screen with something on it | That picture, video or page |
| An empty property screen | The property's video room |
| A meeting-room screen (City Plaza, arrival) | That video room, on 100ms |
| A live screen | The broadcast, large and with sound |
| The agent board, the conference's boards | Their threads |

On a computer a video room opens inside the panel. On a phone it opens in its own tab: one page can't carry the 3D city and a call. hubculture.city describes a room at `GET /city/api/rooms/<slug>` and lets only the addresses in `CITY3D_ORIGINS` show it inside themselves. A site without that route gets the link instead.

# Live screens

Screens in a world that can show a live broadcast. Davos has four: the ICON, the House of Germany, the Techlodge and Davos Square (a public screen in the Kurpark). Emerald City has one, inside the Conference Center. They run on 100ms; until something is broadcast, each screen shows its own idle picture.

## Where they are

`liveScreens` in `packages/world/data/<world>.world.json`. A screen names the building it hangs in (`node`), or has its own `position` and `rotationY` and stands on posts outdoors. The `id` is permanent: the server names the 100ms room after it.

| id | Where |
| --- | --- |
| `davos-icon` | The ICON, rotunda wall |
| `davos-agent` | House of Germany (Promenade 107), lounge wall |
| `davos-techlodge` | Hub Culture Techlodge, wall facing the door |
| `davos-square` | Davos Square, Kurpark |
| `ec-conference` | Inside the Emerald City Conference Center |

## How it works

1. Somebody comes near a screen (`LiveScreens.onWanted`). `screen-feeds.ts` asks `GET https://hubculture.city/city/api/screens/<id>`, and again every 20 seconds while they stay.
2. If somebody is broadcasting, the answer holds a pass that can only watch, for that one room, for an hour. The 100ms kit (`hms.ts`) is downloaded then, not before.
3. The presenter's shared screen is shown, or their camera if they share nothing. It is silent in the world; opening the screen shows it large, with sound, from any distance.
4. Walking away leaves the room after 10 seconds. A room without a presenter is left after 30.

Watching costs 100ms minutes per person near a live screen, and nothing otherwise.

## Broadcasting

Open `https://hubculture.city/screens/<id>`, signed in, and press **Go live**. Super Administrators can, and the HubIDs in `SCREEN_PRESENTERS`. The server decides; everyone else only watches.

## Rules

- The 100ms key and secret stay on hubculture.city (`App\HundredMs` in emerald-city-laravel). They never go into `apps/city3d`.
- `LiveScreens.show(id, video)` takes any `<video>` or `MediaStream`, so another provider only needs its own version of `hms.ts`.
- A new screen needs its entry in the world file here and its `id` in `ScreensController::SCREENS` there.
