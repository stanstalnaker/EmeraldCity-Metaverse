# Live screens

Screens in a world that can show a live broadcast. Davos has four: the ICON, the AGENT, the Techlodge and Davos Square (a public screen in the Kurpark). They work with any video provider. **100ms is not connected yet**; until something is broadcast, each screen shows its own idle picture.

## Where they are

`liveScreens` in `packages/world/data/<world>.world.json`. A screen names the building it hangs in (`node`), or has its own `position` and `rotationY` and stands on posts outdoors. The `id` is permanent: use it as the 100ms room's name or key.

| id | Where |
| --- | --- |
| `davos-icon` | The ICON, rotunda wall |
| `davos-agent` | The AGENT, lounge wall |
| `davos-techlodge` | Hub Culture Techlodge, wall facing the door |
| `davos-square` | Davos Square, Kurpark |

## Connecting a provider

`apps/city3d/src/live-screens.ts`, one `LiveScreens` for the world (`stages` in `main.ts`):

- `onWanted(id, wanted)`: somebody came near a screen, or left it. Join the room and take the video on `true`; leave on `false`. Nobody downloads video for a screen they can't see, which matters most on phones.
- `show(id, source)`: put a `<video>` element (100ms: `attachVideo`) or a `MediaStream` on the screen; `null` brings the idle picture back.
- Sound plays only in the full-screen panel that opens when the screen is clicked, because browsers don't start sound by themselves.

## Rules for the server side

- Room tokens are made on the server, for the person in the verified HubID token. The 100ms app keys never go into `apps/city3d`.
- Name and `kind` in the room come from that token, so agents are always shown as agents.
- The server decides who may broadcast to which screen. Everyone else only watches.
- On a phone, ask for the low-resolution layer in the world and the higher one only in the panel.
