# GTA At Home — multiplayer server

One Node process serves the game (static files from the parent folder) and
runs the WebSocket multiplayer server on the same port.

## Run it

```sh
cd server
npm install   # once — installs `ws` (node_modules is not committed)
npm start
```

Then open <http://localhost:8080/>. Friends on the same network can join at
`http://<your-LAN-IP>:8080/`.

Environment variables:

- `PORT` — port to listen on (default `8080`)
- `HOST` — interface to bind (default `0.0.0.0`, i.e. all interfaces)

Example: `PORT=3000 npm start`

## Protocol

All messages are JSON over a WebSocket to the same host/port
(`ws://localhost:8080/` when served locally).

Client → server:

| Message | Fields |
| --- | --- |
| `{ "type": "join", "name": "Kevin", "color": "#4da3ff" }` | Sent once after connecting. `name` is trimmed/capped at 24 chars, `color` must be `#rgb`/`#rrggbb` (otherwise a default is assigned). |
| `{ "type": "state", "x": 0, "z": 0, "heading": 0, "inCar": false, "speed": 0 }` | Send ~10×/sec. `inCar` is coerced to boolean; numbers are clamped. |
| `{ "type": "chat", "text": "hello" }` | Capped at 200 chars, light rate limit. |

Server → client:

| Message | Meaning |
| --- | --- |
| `{ "type": "welcome", "id": "p1", "players": [...] }` | Reply to `join`; `id` is your player id. |
| `{ "type": "players", "players": [{ "id", "name", "color", "x", "z", "heading", "inCar", "speed" }] }` | Full snapshot of everyone (including you), broadcast ~10 Hz. |
| `{ "type": "join", "player": { ... } }` | Another player joined. |
| `{ "type": "leave", "id": "p2", "name": "Alex" }` | A player disconnected. |
| `{ "type": "chat", "id": "p2", "name": "Alex", "text": "hi" }` | Chat from a player (echoed to the sender too). |
| `{ "type": "error", "message": "..." }` | e.g. server full (32 players max); connection is then closed. |

Notes: `state`/`chat` before `join` are ignored; a second `join` just
updates name/color. Dead connections are cleaned up via ping/pong
heartbeat (30 s). Static serving blocks path traversal, dotfiles, and
this `server/` folder.
