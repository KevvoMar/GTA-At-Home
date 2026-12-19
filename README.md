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
| Shift | Sprint (slight FOV kick) |
| E | Enter / exit car (traffic cars can be carjacked!) |
| Space | Jump / vault over cars & low obstacles on foot · handbrake-drift in car |
| C | Crouch (slower, harder for officers to hit) |
| G | Ragdoll flop (big hits also knock you down) |
| X | Kick (LMB with fists = punch/shove) |
| V | First-person toggle |
| Hold Q | Aim grenade arc, release to throw (Shift+Q = bottle) |
| B | Bandage (+45 health over 3s, interrupted by damage) |
| T | Talk to a nearby pedestrian |
| H | Emote menu on foot · horn in a car |
| Tab (tap) | Full map — click to set a waypoint, purple GPS route on minimap |
| Tab (hold) | Weapon wheel |
| P / N / Esc | Pause map + controls |
| ~ (backquote) | Sandbox spawn menu (cars, ammo, health, cash, clear heat) |
| Mouse | Orbit camera — click captures the mouse (pointer lock), Esc releases; drag is the fallback if lock is unavailable |
| Scroll | Camera zoom |
| M | Job phone (taxi / delivery / race) |
| F / E | Enter/exit stores + bank · buy houses/cars · at Vice Bay Customs: repair + respray $150 (in car) / buy ammo $60 (on foot) |
| Hold right mouse | Over-shoulder aim (strafe/backpedal speeds, tighter FOV) |
| Left click | Shoot along the crosshair (hip fire is less accurate; spread blooms) |
| R | Reload |
| O / QUALITY button | Graphics quality High → Medium → Low (auto-quality also steps down/up with FPS) |
| F2 | Toggle FPS counter |
| Enter | Chat (multiplayer only) |
| Touch | Left joystick, GAS/BRK/E/JOB buttons, drag right side for camera |

### The city (760u map, ~3.3x the old playable area)
- **Districts:** Downtown core, **Palmetto Suburbs** (west), **Portside
  Industrial** (south, warehouses + containers), **Heron Hills Park** (north,
  hills + lakes), **Vice Bay Beach** (full-length east coast), and a curved
  **ring highway** around the land side. District name shows bottom-right;
  the skyline + causeway bridge sit across the bay.
- **Wanted system (rebalanced):** police follow roads, brake for corners,
  collide with buildings, and cap their closing speed — at low stars they
  block/pit instead of ramming; capped ram damage only at 4-5 stars. On foot
  they stop at a standoff, **get out, strafe/cover and shoot in bursts**
  (6 damage/hit ≈ 17 hits to kill, less with armor/cover/crouch/regen).
  Bust only happens stopped next to an officer on foot. Break line of sight
  or open a gap and stars decay. Armor (blue) + health (green) pickups and
  minimap arcs; health regens after 7s without damage.
- **Map:** circular minimap (health/armor arcs) + Tab-tap/P/N/Esc full map
  with click waypoint and GPS route. M stays the job phone.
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
sky, reflections) — not photoreal. Store/bank interiors are enterable; houses
and the dealership are not. No shared NPCs in multiplayer, missions are
marker-to-marker.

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
- **Robbery** ($ / 🏦 icons): press **F**/**E** at a store/bank door to go **inside**, then aim
  your gun at the clerk/tellers — hands go up, the alarm trips, and cash pays out while you stay
  at the counter (leave early, keep what you grabbed). Stores pay ~$450–$1,100 (3★), the bank
  ~$1,800–$3,200 (5★). 150s cooldown per target.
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

## Update: feel + performance pass (2026-12-19, local — not yet pushed)

- **Performance**: palms (~118 meshes each!) and road markings are now
  InstancedMeshes; buildings/skyline use single materials instead of 6-material
  boxes; one shared headlight spotlight replaces one per car (35); particle /
  tracer / muzzle-flash pools (no per-shot allocation or light add/remove);
  shared geometries/materials; distance culling for props/buildings/cars/peds;
  far AI updates at a lower rate; minimap at 10fps; HUD/save writes throttled.
  Scene graph went from ~21,400 meshes to ~4,200 (incl. pooled hidden meshes).
- **Quality**: pixel ratio capped (High 1.5 / Medium 1.25 / Low 1), 1024px
  shadow map in a tight 96-unit frustum that follows you. An FPS monitor
  auto-steps quality down below 45fps and back up above 57fps; tiny FPS
  counter top-left (toggle with ` or F2).
- **Controls/aim**: pointer-lock mouse camera (click to capture, Esc to
  release; menus/phone/weapon wheel/chat release it, click re-captures; drag
  fallback). Hold right mouse for over-shoulder aim; shots land on the
  crosshair, with recoil kick, spread bloom and a hitmarker (red on kill).
- **Character**: elbow joints + two-handed gun grip (left hand supports),
  low-ready carry, reload and weapon-switch animations, recoil recovery;
  velocity-smoothed movement, turn-rate-limited heading, Space to jump.
- **Driving**: speed-sensitive steering, smoothed throttle/steer inputs,
  handbrake slip angle, spring-lag camera, speed FOV.
- **City grid fix**: blocks were centred on road centres, putting building
  corners in traffic lanes; blocks now sit between roads.
- Honest ceiling unchanged: procedural Three.js, stylized-realistic, not
  photoreal. Gun pose/camera feel still needs a real playtest to judge.

## Update: aim fix, interiors, de-blockify, sound (2026-12-19, local — not yet pushed)

- **Aim + shoot fix**: Pointer Events don't fire `pointerdown` for a second
  button while the first is held, so LMB-while-aiming never registered. Mouse
  state now syncs from the `e.buttons` bitmask on mousedown/mouseup/mousemove
  and press edges are derived from it — hold right mouse to aim, left click
  fires, every time. Hip fire unchanged.
- **Enterable store + bank interiors**: hollow shells with sliding glass doors
  (walk in, or **F**/**E** at the marker to step inside). Store: aisles,
  fridges, register, clerk. Bank: teller counter + 3 tellers, vault door,
  queue ropes, marble floor. Aim a gun at the clerk/tellers → hands up,
  alarm, wanted stars, cash pays out over time into a money bag on the
  counter; leaving early keeps the partial take.
- **De-blockify**: facade textures gained pilasters, floor bands, framed
  windows with mullions/curtains/plants, grime streaks and parapet lines;
  buildings got setback upper tiers, rounded corner pilasters, instanced
  balconies/awnings/roof water towers, and fake contact-AO discs; plus
  instanced round trees, bollards, trash cans, planters, and reflective road
  puddles. Almost all of it is InstancedMesh — a dozen extra draw calls, not
  thousands. Honest ceiling unchanged: code-built procedural geometry will
  read stylized-realistic, never GTA 6 photoreal, without real model/texture
  assets; this pass attacks flat silhouettes and flat shading, which is most
  of the "boxy" read.
- **Sound overhaul**: master compressor (no clipping), generated-impulse
  reverb; per-weapon gunshots (crack + body + thump + cycle + echo, indoor
  slap inside), reload clicks, footsteps, car doors, crash crunch + glass,
  explosion rumble, cash register, robbery alarm, siren volume/doppler by
  nearest cop, engine turbo whine + shift clunks + exhaust crackle, and
  ambience (city wash, surf near the beach, daytime birds). Still zero audio
  files — all WebAudio synth.
