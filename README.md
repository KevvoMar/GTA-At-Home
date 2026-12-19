# GTA At Home — Phase 1 Prototype

A browser open-world prototype: explore **Vice Bay**, an original Florida-inspired
city district, on foot or behind the wheel. No install, no build step — just a link.

> Original code and assets. Not affiliated with Rockstar Games / GTA.

## Play

Open the deployed link (GitHub Pages / Vercel) in Chrome, click **CLICK TO PLAY**.

### Controls
| Input | On foot | Driving |
|---|---|---|
| W A S D / Arrows | Move (camera-relative) | Accelerate / steer / brake-reverse |
| Shift | Sprint | — |
| E | Enter nearby car | Exit car |
| Space | — | Handbrake (drift) |
| Mouse drag | Orbit camera | Orbit camera (settles behind car at speed) |
| Scroll | Zoom | Zoom |

## Run locally

ES modules + CDN imports need HTTP (not `file://`):

```bash
cd gta-at-home
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy

**GitHub Pages:** repo → Settings → Pages → Source: *Deploy from a branch* →
`main` / `/ (root)` → Save. The game appears at
`https://<user>.github.io/GTA-At-Home/` within a minute or two.

**Vercel:** Import the repo, framework preset *Other*, no build command,
output directory `.` — deploy.

## What's in Phase 1
- City district: road grid with lane markings, sidewalks, varied buildings with
  lit windows, palm trees, streetlights, beach + ocean edge, sun/shadows/fog
- Third-person character with procedural walk/run animation, sprint, building collision
- 16 parked cars in varied colors; enter/exit, arcade driving (speed-sensitive
  steering, handbrake drift, body roll, spinning/steering wheels, headlights)
- HUD: circular minimap (roads, beach, cars, player arrow), speedometer,
  money/health placeholders, start overlay

## Roadmap
1. **Phase 1 (this):** city, on-foot, driving, minimap ✅
2. **Phase 2 — alive city:** traffic AI, pedestrians, police + wanted stars, car damage
3. **Phase 3 — game loop:** money, missions/deliveries, garage, weapons, phone UI
4. **Phase 4 — multiplayer:** shared city via WebSocket game server
5. **Phase 5 — polish:** bigger map, interiors, sound, mobile controls

## Architecture notes (for multiplayer later)
- Static site: `index.html` + `js/main.js`, Three.js pinned via importmap CDN
  (`three@0.160.0`). No bundler; add modules under `js/` as it grows.
- World is data-driven: `roadCentres`, `colliders` (AABBs), `cars[]`, and a
  `player` state object (`pos`, `heading`, `speed`, `inCar`) — these map
  directly onto networked entities later.
- Phase 4 plan: authoritative-ish WebSocket server (e.g. Colyseus on a small
  Node host) ticking player/car transforms; clients send inputs, interpolate
  remote entities. The single-player update functions (`updateOnFoot`,
  `updateDriving`) are the seed of the shared simulation step.
- Collision is circle-vs-AABB push-out — cheap and deterministic enough to
  run identically on client (prediction) and server (validation).
