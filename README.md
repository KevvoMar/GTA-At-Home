# GTA At Home — Vice Bay

A browser open-world game: explore **Vice Bay**, an original Florida-inspired
city, on foot or behind the wheel. Traffic, pedestrians, police, jobs, a
garage, day/night — and optional multiplayer. No install, no build step.

> Original code and assets. Not affiliated with Rockstar Games / GTA.

## Play (single-player)

Open the deployed link (GitHub Pages / Vercel) in Chrome, click **CLICK TO PLAY**.
Progress (money, ammo, jobs done, quality) saves in your browser (localStorage).

### Controls
| Input | Action |
|---|---|
| W A S D / Arrows | Move / drive (A = left, D = right) |
| Shift | Sprint |
| E | Enter / exit car (traffic cars can be carjacked!) |
| Space | Handbrake / drift |
| Left- or right-drag mouse | Orbit camera (right-click menu is suppressed) |
| Scroll | Camera zoom |
| M | Job phone (taxi / delivery / race) |
| F | At Vice Bay Customs: repair + respray $150 (in car) / buy ammo $60 (on foot) |
| Hold right mouse + left click | Aim + shoot pistol |
| R | Reload |
| H | Horn |
| T | Skip time 3 hours |
| O / QUALITY button | Graphics quality High → Medium → Low |
| Enter | Chat (multiplayer only) |
| Touch | Left joystick, GAS/BRK/E/JOB buttons, drag right side for camera |

### The city
- **Wanted system:** carjacking, hitting pedestrians, reckless driving, shooting
  and ramming police raise your stars. Police chase, ram, and bust you if you
  stop near them. Lay low far away to cool down, or respray at the garage.
  WASTED = hospital bill, BUSTED = fine.
- **Jobs (M):** taxi fares, delivery runs, checkpoint races — follow the gold
  marker / `$` minimap blip, beat the timer, get paid.
- **Garage:** cyan marker in the southwest — repair, respray (cuts heat), ammo.
- **Day/night cycle** with sunset, streetlights and headlights at night (T skips time).
- Traffic drives the lanes and honks; pedestrians walk sidewalks and flee.

## Multiplayer

Multiplayer needs the included Node server running somewhere — GitHub Pages
alone can't host it. The server serves the game *and* the WebSocket on one port.

**Local / LAN (quickest):**
```bash
cd server
npm install
npm start
# open http://localhost:8080/  (add ?mp to auto-connect, or use the link below)
```
Then open `http://localhost:8080/?mp` — or from another device on your Wi-Fi,
`http://<your-PC-IP>:8080/?mp`. Everyone who opens it shares the city, with
name labels and Enter-to-chat. Single-player link stays unaffected.

**Hosted (Render / Railway / Fly.io):**
1. Create a new **Web Service** from this repo.
2. Root directory: `server` · Build command: `npm install` · Start command: `npm start`.
3. The host sets `PORT` automatically; the server reads it.
4. Share the game link as `https://<your-game>.github.io/GTA-At-Home/?server=wss://<your-service>.onrender.com`
   (use `wss://` when the page is HTTPS), or just share the service URL itself
   with `?mp` — it serves the game too.

Notes: sync is position/heading/in-car at 10 Hz with client interpolation —
great for cruising together. Traffic, peds, police and missions are still
per-player (not shared) in this version; the server is a relay, not
authoritative, so don't trust it for competitive play. Max 32 players/room.

## Run locally (single-player)

```bash
cd gta-at-home
python3 -m http.server 8000
# open http://localhost:8000
```

## Deploy (single-player)

**GitHub Pages:** repo → Settings → Pages → *Deploy from a branch* →
`main` / `/ (root)`. **Vercel:** import repo, framework *Other*, no build
command, output `.`.

## What's implemented
- **Phase 1:** city district, on-foot, driving, minimap ✅
- **Phase 2:** traffic AI (lanes, turns, stopping, honking), pedestrians
  (sidewalks, fleeing), police + wanted stars, bust/wasted, health/car damage ✅
- **Phase 3:** real money, taxi/delivery/race jobs via phone menu, garage
  repair/respray/ammo, pistol (aim/shoot/reload), minimap blips, localStorage save ✅
- **Phase 4:** multiplayer client + `server/` WebSocket relay (positions,
  name labels, chat) — needs the server hosted (above) ✅ scaffold
- **Phase 5:** mobile touch controls, synthesized sound (engine/horn/siren/
  gunshot/pickups), quality toggle, day/night cycle ✅

Honest limits: graphics are stylized-realistic (procedural textures, gradient
sky, reflections) — not photoreal. No interiors, no shared NPCs in
multiplayer, missions are marker-to-marker, one pistol only.

## Architecture
- Static site: `index.html` + `js/main.js` (Three.js pinned via importmap
  CDN), plus `server/server.js` (Node + `ws`) for multiplayer.
- World data: `roadCentres`, `colliders` (AABBs), `cars[]`, `traffic[]`,
  `peds[]`, `police[]`, `player` state — circle-vs-AABB collision throughout.
- Net protocol: JSON over WebSocket — `join` / `state` / `chat` up,
  `welcome` / `players` / `join` / `leave` / `chat` down (see `server/README.md`).

## Update: cars, guns, property, robbery (2026-12-19)

- **Cars**: sculpted extruded silhouettes (supercar / sport / muscle / SUV / truck / sedan),
  clearcoat paint, detailed wheels, wings, vents, stripes. Supercars are faster (top ~148 mph).
- **Vice Bay Motors dealership** (pink 🏎 minimap icon, oceanfront): press **F** at the marker,
  buy cars ($3,500–$12,500); owned cars spawn on the lot free forever after.
- **Houses** (green ⌂ icons): press **F** to buy ($3,200–$9,800). Owned home = heal + respawn point, saved.
- **Robbery** ($ / 🏦 icons): press **F** at a store/bank marker, stay in the marker while the bar
  fills. Stores pay ~$450–$1,100 (3★), the bank ~$1,800–$3,200 (5★). 150s cooldown per target.
- **Weapon wheel**: hold **Tab**, move mouse, release to equip (or keys **1–5**):
  fists, pistol, SMG (auto), rifle (auto), bat. Hold right mouse to aim, left click fires
  (clicking also fires from the hip). Detailed gun model, slide rack, recoil, tracers, shell casings.
  Shooting cars works: damage, **tires pop**, smoke → fire → **explosion**. Ammo at Vice Bay Customs (F, $60).
- **Engine audio**: layered WebAudio roar (saw + detuned saw + sub + exhaust noise), RPM/gear
  simulation, exhaust pops on decel. No audio files.
- **City**: skyline across the bay, cable-stay causeway, billboards, named stores/bank/dealership.
- **Day/night is automatic** (~6-minute full cycle): sun/moon, streetlights, headlights, glowing windows.
- Honest ceiling: this is procedural Three.js in a browser — stylized-realistic, not GTA 6 photoreal.
  No licensed car/gun models; everything is code-built. Multiplayer still needs the `server/` hosted.
