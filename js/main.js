import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// GTA At Home — Vice Bay. Original code/assets, no build step.
// Single-player by default; multiplayer via ?server=ws://host:port (see README).

// Playable land is ~616 x 760 (was 386 x 360): dense core city (|x|,|z| < 185),
// suburbs west, industrial south, park/hills north, extended beach east.
// Ocean stays east (x > 232) so the oceanfront strip keeps its geography.
const WORLD = 760, CORE = 360, ROAD_STEP = 60, ROAD_W = 18;
const BOUND = { minX: -378, maxX: 238, minZ: -378, maxZ: 378 }; // beach included, water excluded
// Police fairness tuning (Kevin: no wall-clipping full-speed rams, no instant death).
// Officer bullets: COP_DAMAGE per hit => ceil(100/6) = 17 hits to kill at full
// health with no armor; bursts + spread + pauses keep the real TTK long.
const COP = { damage: 6, burst: 3, burstGap: 0.3, pauseMin: 1.7, pauseMax: 2.8,
  range: 36, stopDist: 17, spawnMin: 95, spawnMax: 135, escapeRadius: 70,
  ramStars: 4, ramDamage: 8, ramCarDamage: 4, ramCooldown: 2.6 };
const colliders = [], cars = [], traffic = [], peds = [], police = [], props = [];
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
function angDiff(a, b) { let d = a - b; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------- save ----------
const save = (() => {
  try { return JSON.parse(localStorage.getItem('gtaAtHomeSave') || '{}'); } catch { return {}; }
})();
const WEAPONS = [
  { id:'fists', name:'FISTS', icon:'✊', mag:Infinity, damage:12, rate:0.42, auto:false, pellets:1, spread:0, range:2.6, melee:true },
  { id:'pistol', name:'PISTOL', icon:'🔫', mag:12, damage:26, rate:0.22, auto:false, pellets:1, spread:0.004, range:140 },
  { id:'smg', name:'SMG', icon:'💥', mag:32, damage:15, rate:0.085, auto:true, pellets:1, spread:0.022, range:110 },
  { id:'rifle', name:'RIFLE', icon:'🎯', mag:30, damage:34, rate:0.13, auto:true, pellets:1, spread:0.008, range:220 },
  { id:'bat', name:'BAT', icon:'🏏', mag:Infinity, damage:30, rate:0.55, auto:false, pellets:1, spread:0, range:3.0, melee:true },
];
const defaultAmmo = () => ({ pistol:{mag:12,reserve:60}, smg:{mag:32,reserve:96}, rifle:{mag:30,reserve:90} });
const num = (v, d, lo, hi) => Number.isFinite(+v) ? clamp(+v, lo, hi) : d;
const G = {
  started: false, money: num(save.money, 2500, 0, 1e7), health: 100, armor: 50, wanted: 0, bust: 0,
  paused: false, lastDamageAt: -99, escapeT: 0, district: '', waypoint: null,
  bandages: 3, bandageT: 0, throwables: { grenade: 3, bottle: 6 }, firstPerson: false,
  weapon: Math.floor(num(save.weapon, 1, 0, WEAPONS.length - 1)),
  ammoState: Object.assign(defaultAmmo(), (save.ammoState && typeof save.ammoState === 'object') ? save.ammoState : {}),
  jobsDone: Math.floor(num(save.jobsDone, 0, 0, 1e6)),
  houses: Array.isArray(save.houses) ? save.houses.filter(h => Number.isInteger(h)) : [],
  home: Number.isInteger(save.home) ? save.home : null,
  ownedCars: Array.isArray(save.ownedCars) ? save.ownedCars.filter(c => typeof c === 'string') : [],
  mission: null, quality: Math.floor(num(save.quality, 0, 0, 2)), minutes: 10 * 60, dayCycle: true,
  dead: false, crimeCooldown: 0, lastCrimeAt: -99, elapsed: 0, robbery: null, inside: null, lastSeenAt: -99,
};
for (const id of ['pistol', 'smg', 'rifle']) {
  const a = G.ammoState[id] || (G.ammoState[id] = defaultAmmo()[id]);
  a.mag = Math.floor(num(a.mag, 12, 0, 999)); a.reserve = Math.floor(num(a.reserve, 60, 0, 9999));
}
if (save.ammo != null && !save.ammoState) { G.ammoState.pistol.mag = Math.floor(num(save.ammo, 12, 0, 999)); G.ammoState.pistol.reserve = Math.floor(num(save.reserve, 48, 0, 9999)); }
// --- feel/perf state, declared early on purpose (past TDZ crashes: skinTones/aiming) ---
let aiming = false, aimBlend = 0, mouseDown = false, lastShotAt = 0;
let bloom = 0, reloadTimer = 0, switchTimer = 0, landDip = 0, fireFaceTimer = 0;
let hitmarkerTimer = 0, autoStage = 0, fpsShown = true, frameCount = 0;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt); // frame-rate independent smoothing
const curWeapon = () => WEAPONS[G.weapon];
const curAmmo = () => G.ammoState[curWeapon().id] || { mag: Infinity, reserve: Infinity };
let persistDirty = false, lastPersistAt = 0;
function persist(force) {
  if (!force && performance.now() - lastPersistAt < 2000) { persistDirty = true; return; }
  persistDirty = false; lastPersistAt = performance.now();
  try {
    localStorage.setItem('gtaAtHomeSave', JSON.stringify({
      money: G.money, weapon: G.weapon, ammoState: G.ammoState, jobsDone: G.jobsDone, quality: G.quality,
      houses: G.houses, home: G.home, ownedCars: G.ownedCars,
      name: localStorage.getItem('gtaAtHomeName') || undefined,
    }));
  } catch { /* private mode */ }
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5)); // capped: 2x on a 4K TV = 4x fragment cost
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.16;
renderer.domElement.className = 'webgl';
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xa8d8f0, 230, 980);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // car paint / glass reflections
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 2200);

// Sky dome with gradient + sun glow
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: new THREE.Color(0x2e7fd9) }, mid: { value: new THREE.Color(0x9fd8f2) },
    bot: { value: new THREE.Color(0xffe3c2) }, sunDir: { value: new THREE.Vector3(-0.4, 0.55, 0.3) } },
  vertexShader: 'varying vec3 vW; void main(){ vW = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `varying vec3 vW; uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 sunDir;
    void main(){ float h = clamp(vW.y, -0.12, 1.0);
      vec3 c = h > 0.18 ? mix(mid, top, smoothstep(0.18, 0.75, h)) : mix(bot, mid, smoothstep(-0.12, 0.18, h));
      float s = max(dot(normalize(vW), normalize(sunDir)), 0.0);
      c += vec3(1.0, 0.82, 0.55) * (pow(s, 220.0) * 1.6 + pow(s, 8.0) * 0.22);
      gl_FragColor = vec4(c, 1.0); }`,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(1400, 24, 14), skyMat));
// soft clouds
const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82, flatShading: true });
const clouds = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), cloudMat, 104);
{
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let ci = 0;
  for (let i = 0; i < 26; i++) {
    const cx = rand(-760, 760), cy = rand(170, 260), cz = rand(-760, 760);
    for (let j = 0; j < 4; j++) {
      const r = rand(7, 15);
      v.set(cx + j * rand(7, 12) - 16, cy + rand(-2, 2), cz + rand(-6, 6));
      sc.set(r, r * 0.42, r);
      clouds.setMatrixAt(ci++, m4.compose(v, q, sc));
    }
  }
  clouds.instanceMatrix.needsUpdate = true; clouds.frustumCulled = false;
}
scene.add(clouds);

const sun = new THREE.DirectionalLight(0xfff2d8, 3.0);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -48, right: 48, top: 48, bottom: -48, near: 20, far: 520 });
sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.25; sun.shadow.camera.updateProjectionMatrix();
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfe6ff, 0x8a7a5f, 0.85);
scene.add(hemi);

// ---------- procedural textures ----------
function canvasTex(w, h, draw, repeat) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat); }
  return t;
}
function noiseOver(g, w, h, n, alpha) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = Math.random() < 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
    g.fillRect(Math.random() * w, Math.random() * h, rand(1, 3), rand(1, 3));
  }
}
const asphaltTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#33373d'; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 5200, 0.16);
  for (let i = 0; i < 12; i++) { // tar patches / repairs / oil stains
    g.fillStyle = `rgba(${pick(['18,20,24', '52,56,62', '24,26,30'])},${rand(0.25, 0.5)})`;
    g.beginPath(); g.ellipse(rand(0, w), rand(0, h), rand(18, 60), rand(10, 34), rand(0, 3), 0, 7); g.fill();
  }
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
  for (let i = 0; i < 7; i++) { g.beginPath(); let x = rand(0, w), y = rand(0, h); g.moveTo(x, y);
    for (let j = 0; j < 5; j++) { x += rand(-34, 34); y += rand(-34, 34); g.lineTo(x, y); } g.stroke(); }
}, 26);
const concreteTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#a9adb0'; g.fillRect(0, 0, w, h);
  for (let y=0;y<4;y++) for(let x=0;x<4;x++){ g.fillStyle=`rgba(${140+Math.random()*35|0},${145+Math.random()*30|0},${148+Math.random()*28|0},.55)`; g.fillRect(x*64,y*64,64,64); }
  noiseOver(g, w, h, 4200, 0.13);
  g.strokeStyle = 'rgba(62,68,74,0.72)'; g.lineWidth = 3;
  for(let i=0;i<=4;i++){g.beginPath();g.moveTo(i*64,0);g.lineTo(i*64,h);g.stroke();g.beginPath();g.moveTo(0,i*64);g.lineTo(w,i*64);g.stroke();}
  g.strokeStyle='rgba(80,84,88,.28)';g.lineWidth=1;
  for(let i=0;i<10;i++){g.beginPath();let x=rand(0,w),y=rand(0,h);g.moveTo(x,y);g.lineTo(x+rand(-35,35),y+rand(-20,20));g.stroke();}
}, 30);
const grassTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#426f3d'; g.fillRect(0, 0, w, h);
  for(let i=0;i<90;i++){const x=rand(0,w),y=rand(0,h),r=rand(12,52);const gr=g.createRadialGradient(x,y,0,x,y,r);
    gr.addColorStop(0,pick(['rgba(88,132,62,.42)','rgba(43,88,42,.45)','rgba(112,138,70,.30)','rgba(74,104,52,.4)']));gr.addColorStop(1,'rgba(0,0,0,0)');
    g.fillStyle=gr;g.beginPath();g.arc(x,y,r,0,7);g.fill();}
  for (let i = 0; i < 11000; i++) { g.fillStyle = pick(['rgba(30,76,34,.55)', 'rgba(105,154,76,.42)', 'rgba(67,116,55,.5)','rgba(138,158,84,.28)']);
    g.fillRect(Math.random() * w, Math.random() * h, 1.4, rand(2, 7)); }
  noiseOver(g,w,h,900,0.05);
}, 95);
const sandTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f0dcab'; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 4200, 0.12);
}, 18);
function facadeTexture(base) {
  return canvasTex(256, 512, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, shade(base, 14)); grad.addColorStop(0.55, base); grad.addColorStop(1, shade(base, -38));
    g.fillStyle = grad; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 2200, 0.055);
    // vertical pilasters + horizontal floor bands = fake depth so walls stop reading flat
    for (let x = 0; x <= w; x += 36) {
      g.fillStyle = 'rgba(255,255,255,.20)'; g.fillRect(x - 3, 0, 3, h - 58);
      g.fillStyle = 'rgba(0,0,0,.20)'; g.fillRect(x, 0, 4, h - 58);
    }
    for (let y = 6; y < h - 58; y += 34) {
      g.fillStyle = 'rgba(255,255,255,.16)'; g.fillRect(0, y, w, 2);
      g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(0, y + 2, w, 3);
    }
    g.fillStyle = 'rgba(0,0,0,.34)'; g.fillRect(0, 0, w, 9);          // parapet shadow line
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(0, 9, w, 3);
    for (let i = 0; i < 14; i++) { // grime streaks under sills / AC drip lines
      const gx = rand(0, w); g.fillStyle = `rgba(40,38,32,${rand(0.05, 0.14)})`;
      g.fillRect(gx, rand(30, h - 160), rand(2, 5), rand(40, 130));
    }
    // ground floor storefront
    g.fillStyle = 'rgba(18,30,44,0.95)'; g.fillRect(0, h - 58, w, 58);
    for (let x = 8; x < w - 30; x += 42) {
      g.fillStyle = pick(['#bfe9ff', '#ffe9a8', '#9fd8ef']); g.globalAlpha = 0.85;
      g.fillRect(x, h - 50, 34, 42); g.globalAlpha = 1;
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x, h - 50, 34, 6);
    }
    const awn=pick(['#ff4fa3', '#19b8d6', '#ffb03a', '#7c4dff']);
    g.fillStyle = awn; g.fillRect(0, h - 72, w, 14);
    for(let x=0;x<w;x+=18){g.fillStyle='rgba(255,255,255,.34)';g.fillRect(x,h-72,8,14);}
    g.fillStyle='rgba(0,0,0,.42)';g.fillRect(0,h-58,w,7); // awning shadow
    for(let x=0;x<=w;x+=42){g.fillStyle='#e9e2d4';g.fillRect(x-3,h-58,6,58);} // storefront pillars/mullions
    g.fillStyle='#2b2118';g.fillRect(w/2-15,h-52,30,52);g.fillStyle='#cfeaf5';g.fillRect(w/2-11,h-48,22,30); // entry door
    g.fillStyle='rgba(255,255,255,.8)';g.fillRect(w/2+7,h-24,3,8);
    for (let y = 14; y < h - 92; y += 34) for (let x = 12; x < w - 24; x += 36) {
      const lit = Math.random() < 0.3;
      g.fillStyle = 'rgba(245,242,235,.92)'; g.fillRect(x - 3, y - 3, 30, 32); // window frame
      g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x + 3, y + 4, 24, 26);      // depth shadow
      g.fillStyle = lit ? pick(['#ffe9a8', '#fff6d8']) : pick(['#22384e', '#2c4a63', '#1a2c3e', '#35566e']);
      g.fillRect(x, y, 24, 26);
      g.fillStyle = 'rgba(245,242,235,.8)'; g.fillRect(x + 11, y, 2, 26);      // mullion cross
      g.fillRect(x, y + 12, 24, 2);
      if (Math.random() < 0.3) { g.fillStyle = pick(['rgba(255,244,220,.75)', 'rgba(190,215,230,.7)']);
        g.fillRect(x + 1, y + 1, 10, 24); }                                    // curtain / blind
      if (Math.random() < 0.12) { g.fillStyle = 'rgba(46,110,62,.9)';          // window plants
        for (let px = 0; px < 4; px++) { g.beginPath(); g.arc(x + 4 + px * 6, y + 24, 4, 0, 7); g.fill(); } }
      const wg = g.createLinearGradient(x, y, x + 24, y + 26);
      wg.addColorStop(0, 'rgba(255,255,255,0.4)'); wg.addColorStop(0.45, 'rgba(255,255,255,0.03)');
      g.fillStyle = wg; g.fillRect(x, y, 24, 26);
      g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillRect(x - 2, y + 26, 28, 3); // sill
      if (Math.random() < 0.34) { // balcony rail
        g.strokeStyle = 'rgba(30,34,40,0.85)'; g.lineWidth = 2;
        g.strokeRect(x - 4, y + 16, 32, 15);
        for (let bx = x; bx < x + 28; bx += 6) { g.beginPath(); g.moveTo(bx, y + 16); g.lineTo(bx, y + 31); g.stroke(); }
      }
      if (Math.random() < 0.16) { g.fillStyle = '#9aa1a8'; g.fillRect(x + 15, y + 18, 11, 9); // AC unit
        g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 17, y + 20, 7, 5); }
    }
  });
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp((n >> 16) + amt, 0, 255), g = clamp(((n >> 8) & 255) + amt, 0, 255), b = clamp((n & 255) + amt, 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ---------- helpers ----------
const _matCache = new Map();
function mat(color, rough = 0.85, metal = 0) { // shared: hundreds of identical materials -> one
  const key = color + '|' + rough + '|' + metal;
  let m = _matCache.get(key);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, envMapIntensity: 0.45 }); _matCache.set(key, m); }
  return m;
}
const _boxGeoCache = new Map();
function boxGeo(w, h, d) {
  const key = w.toFixed(2) + '|' + h.toFixed(2) + '|' + d.toFixed(2);
  let g = _boxGeoCache.get(key);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); _boxGeoCache.set(key, g); }
  return g;
}
function box(w, h, d, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(boxGeo(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; return m;
}
function addCollider(x, z, w, d) { colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 }); }
// Spatial hash over the static colliders, rebuilt only if the list grows.
const _colGrid = new Map(); let _colGridCount = -1;
function colliderBucket(x, z) {
  if (_colGridCount !== colliders.length) {
    _colGrid.clear(); _colGridCount = colliders.length;
    for (const c of colliders) {
      const x0 = Math.floor(c.minX / 40), x1 = Math.floor(c.maxX / 40);
      const z0 = Math.floor(c.minZ / 40), z1 = Math.floor(c.maxZ / 40);
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx + ',' + gz;
        let arr = _colGrid.get(k); if (!arr) _colGrid.set(k, arr = []);
        arr.push(c);
      }
    }
  }
  return _colGrid.get(Math.floor(x / 40) + ',' + Math.floor(z / 40)) || [];
}
function collide(pos, radius) {
  let hit = false;
  for (const c of colliderBucket(pos.x, pos.z)) {
    const cx = clamp(pos.x, c.minX, c.maxX), cz = clamp(pos.z, c.minZ, c.maxZ);
    const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      hit = true;
      if (d2 < 1e-6) {
        const opts = [[pos.x - c.minX, 'l'], [c.maxX - pos.x, 'r'], [pos.z - c.minZ, 't'], [c.maxZ - pos.z, 'b']].sort((a, b) => a[0] - b[0]);
        if (opts[0][1] === 'l') pos.x = c.minX - radius; else if (opts[0][1] === 'r') pos.x = c.maxX + radius;
        else if (opts[0][1] === 't') pos.z = c.minZ - radius; else pos.z = c.maxZ + radius;
      } else { const d = Math.sqrt(d2); pos.x = cx + dx / d * radius; pos.z = cz + dz / d * radius; }
    }
  }
  pos.x = clamp(pos.x, BOUND.minX, BOUND.maxX); // west suburbs .. beach (not into the sea)
  pos.z = clamp(pos.z, BOUND.minZ, BOUND.maxZ);
  return hit;
}
// Segment vs building AABBs (police line-of-sight / cover). Sampled, throttled
// by callers; only buckets along the segment are touched via collide-style lookup.
function lineBlocked(x1, z1, x2, z2) {
  const dist = Math.hypot(x2 - x1, z2 - z1), steps = Math.max(2, Math.ceil(dist / 3));
  const seen = new Set();
  for (let i = 1; i < steps; i++) {
    const x = lerp(x1, x2, i / steps), z = lerp(z1, z2, i / steps);
    for (const c of colliderBucket(x, z)) {
      if (seen.has(c)) continue; seen.add(c);
      if (x > c.minX && x < c.maxX && z > c.minZ && z < c.maxZ) return true;
    }
  }
  return false;
}
// distance culling for static world chunks (checked 4x/sec in frame())
const cullables = [];
function registerCull(obj, x, z, radius) { cullables.push({ obj, x, z, r2: radius * radius }); }
// geometry caches declared early: house roofs + store clerks are built before the
// car/character sections that define extrudeProfile()/buildCharacter() (TDZ trap)
const _extrudeCache = new Map(), _capGeoCache = new Map(), _sphGeoCache = new Map();
const roadX = [-330, -270, -210, -150, -90, -30, 30, 90, 150];       // vertical roads (x =)
const roadZ = [-330, -270, -210, -150, -90, -30, 30, 90, 150, 210, 270, 330]; // horizontal (z =)
const roadCentres = roadX; // legacy alias (core props iterate this)
const nearestIn = (list, v) => list.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a);
const nearestRoadX = v => nearestIn(roadX, v), nearestRoadZ = v => nearestIn(roadZ, v);
const nearestRoad = nearestRoadZ;
function randomRoadPoint(minDistFrom) {
  for (let tries = 0; tries < 24; tries++) {
    const p = Math.random() < 0.5
      ? new THREE.Vector3(pick(roadX) + pick([-4, 4]), 0, rand(-352, 352))
      : new THREE.Vector3(rand(-352, 142), 0, pick(roadZ) + pick([-4, 4]));
    if (!minDistFrom || p.distanceTo(minDistFrom.pos) >= minDistFrom.d) return p;
  }
  return new THREE.Vector3(-30, 0, 30);
}
// A road point at a fair spawn distance from a position (police reinforcements
// never materialise on top of the player, and never inside a building).
function roadPointNear(pos, minD, maxD) {
  let best = null, bestScore = 1e9;
  for (let i = 0; i < 40; i++) {
    const p = randomRoadPoint();
    const d = p.distanceTo(pos);
    if (d < minD || d > maxD) continue;
    const score = Math.abs(d - (minD + maxD) / 2);
    if (score < bestScore) { bestScore = score; best = p; }
  }
  if (best) return best;
  const a = rand(0, Math.PI * 2), d = (minD + maxD) / 2;
  return new THREE.Vector3(clamp(nearestRoadX(pos.x + Math.sin(a) * d), BOUND.minX + 6, 146), 0,
    clamp(pos.z + Math.cos(a) * d, BOUND.minZ + 6, BOUND.maxZ - 6));
}
function districtAt(x, z) {
  if (x > 154) return 'Vice Bay Beach';
  if (x < -195) return z > 195 ? 'Portside Industrial' : 'Palmetto Suburbs';
  if (z > 195) return 'Portside Industrial';
  if (z < -195) return 'Heron Hills Park';
  return 'Downtown Vice Bay';
}

// ---------- ground / beach / water ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(1500, 1500),
  new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.09; ground.receiveShadow = true; scene.add(ground);
const sand = new THREE.Mesh(new THREE.PlaneGeometry(92, 1180),
  new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1 }));
sand.rotation.x = -Math.PI / 2; sand.position.set(198, -0.03, 0); sand.receiveShadow = true; scene.add(sand);
const waterMat = new THREE.MeshStandardMaterial({ color: 0x1598c2, roughness: 0.14, metalness: 0.15, transparent: true, opacity: 0.93, envMapIntensity: 1.3 });
const water = new THREE.Mesh(new THREE.PlaneGeometry(760, 1300), waterMat);
water.rotation.x = -Math.PI / 2; water.position.set(610, 0.04, 0); scene.add(water);
// foam edge
const foam = new THREE.Mesh(new THREE.PlaneGeometry(7, 1100),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
foam.rotation.x = -Math.PI / 2; foam.position.set(233, 0.07, 0); scene.add(foam);

// ---------- roads ----------
const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.94 });
const sidewalkMat = new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.95 });
const lineMat = new THREE.MeshBasicMaterial({ color: 0xf7e26b });
const edgeMat = new THREE.MeshBasicMaterial({ color: 0xf4f4f4 });
const zebraMat = new THREE.MeshBasicMaterial({ color: 0xe8e8e8, transparent: true, opacity: 0.88 });
// road markings collected then instanced (was ~1,670 individual meshes)
const edgeQuads = [], lineQuads = [], zebraQuads = [];
// Vertical roads run the full map height; horizontal roads stop at the beach
// (x=160) instead of paving over the sand and sea.
for (const c of roadX) {
  const road = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_W, WORLD + 30), asphaltMat);
  road.rotation.x = -Math.PI / 2; road.position.set(c, 0.01, 0);
  road.receiveShadow = true; scene.add(road);
  for (const sgn of [-1, 1]) {
    edgeQuads.push([c + sgn * (ROAD_W / 2 - 0.7), 0.03, 0, 0.35, WORLD]);
    lineQuads.push([c + sgn * 0.45, 0.032, 0, 0.28, WORLD]);
  }
  for (const laneOff of [-4.5, 4.5]) for (let t = -WORLD / 2 + 4; t < WORLD / 2; t += 9) {
    if (roadZ.some(r => Math.abs(r - t) < ROAD_W / 2 + 2)) continue;
    edgeQuads.push([c + laneOff, 0.034, t, 0.32, 4.2]);
  }
}
for (const c of roadZ) {
  const len = 160 - BOUND.minX - 6, midX = (160 + BOUND.minX) / 2;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(len, ROAD_W), asphaltMat);
  road.rotation.x = -Math.PI / 2; road.position.set(midX, 0.012, c);
  road.receiveShadow = true; scene.add(road);
  for (const sgn of [-1, 1]) {
    edgeQuads.push([midX, 0.03, c + sgn * (ROAD_W / 2 - 0.7), len, 0.35]);
    lineQuads.push([midX, 0.032, c + sgn * 0.45, len, 0.28]);
  }
  for (const laneOff of [-4.5, 4.5]) for (let t = BOUND.minX + 10; t < 154; t += 9) {
    if (roadX.some(r => Math.abs(r - t) < ROAD_W / 2 + 2)) continue;
    edgeQuads.push([t, 0.034, c + laneOff, 4.2, 0.32]);
  }
}
for (const cx of roadX) for (const cz of roadZ) {
  for (const [ox, oz, vert] of [[0, -ROAD_W / 2 - 1.6, 1], [0, ROAD_W / 2 + 1.6, 1], [-ROAD_W / 2 - 1.6, 0, 0], [ROAD_W / 2 + 1.6, 0, 0]]) {
    for (let i = -3; i <= 3; i++) {
      zebraQuads.push([cx + ox + (vert ? i * 2.4 : 0), 0.036, cz + oz + (vert ? 0 : i * 2.4),
        vert ? 1.5 : 3.4, vert ? 3.4 : 1.5]);
    }
  }
}
// Curved ring highway around the land side: two straights + rounded corners
// (flat ring sectors), guardrail posts and dashes instanced along the curve.
const ringDashes = [], railPosts = [];
{
  const ringMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.94, color: 0xbfc7ce });
  const RX = -356, RZ = 356, CR = 64; // west straight x, north/south straights z, corner radius
  const mkStraight = (w, d, x, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), ringMat);
    m.rotation.x = -Math.PI / 2; m.position.set(x, 0.02, z); m.receiveShadow = true; scene.add(m);
  };
  mkStraight(15, RZ * 2 - CR * 2, RX, 0);                       // west straight
  mkStraight(150 - (RX + CR), 15, (150 + RX + CR) / 2, -RZ);    // north straight to beach road
  mkStraight(150 - (RX + CR), 15, (150 + RX + CR) / 2, RZ);     // south straight
  for (const sz of [-1, 1]) { // curved corners: annulus sector built in XZ
    const verts = [], idx = [], SEG = 26;
    for (let i = 0; i <= SEG; i++) {
      const a = (i / SEG) * Math.PI / 2;
      for (const r of [CR - 7.5, CR + 7.5])
        verts.push(RX + CR - Math.sin(a) * r, 0.02, sz * (RZ - CR) + sz * Math.cos(a) * r);
      if (i < SEG) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const cg = new THREE.BufferGeometry();
    cg.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    cg.setAttribute('uv', new THREE.Float32BufferAttribute(verts.map((_, i) => (i % 3 === 1 ? 0 : verts[i] / 24)), 2));
    cg.setIndex(idx); cg.computeVertexNormals();
    const corner = new THREE.Mesh(cg, ringMat);
    corner.receiveShadow = true; scene.add(corner);
    for (let i = 0; i <= 14; i++) { // dashes + rails following the curve
      const a = (i / 14) * Math.PI / 2;
      ringDashes.push([RX + CR - Math.sin(a) * CR, 0.04, sz * (RZ - CR) + sz * Math.cos(a) * CR, 0.4, 3.4]);
      railPosts.push([RX + CR - Math.sin(a) * (CR + 8.2), sz * (RZ - CR) + sz * Math.cos(a) * (CR + 8.2)]);
    }
  }
  for (let t = -RZ + CR; t < RZ - CR; t += 11) {
    ringDashes.push([RX, 0.04, t, 0.4, 4.6]);
    railPosts.push([RX - 8.2, t]); railPosts.push([RX + 8.2, t + 5]);
  }
  for (let t = RX + CR; t < 148; t += 11) for (const sz of [-1, 1]) {
    ringDashes.push([t, 0.04, sz * RZ, 4.6, 0.4]);
    railPosts.push([t, sz * (RZ + 8.2)]);
  }
}
function instancedQuads(quads, material) {
  const inst = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, quads.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  const v = new THREE.Vector3(), sc = new THREE.Vector3();
  quads.forEach(([x, y, z, w, d], i) => {
    v.set(x, y, z); sc.set(w, d, 1);
    inst.setMatrixAt(i, m4.compose(v, q, sc));
  });
  inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false;
  scene.add(inst); return inst;
}
instancedQuads(edgeQuads, edgeMat);
instancedQuads(lineQuads, lineMat);
instancedQuads(zebraQuads, zebraMat);
instancedQuads(ringDashes, edgeMat);
{ // guardrail posts along the ring highway (1 draw call)
  const inst = new THREE.InstancedMesh(boxGeo(0.32, 1.05, 0.32), mat(0xb9c2cc, 0.45, 0.7), railPosts.length);
  const m4 = new THREE.Matrix4();
  railPosts.forEach(([x, z], i) => inst.setMatrixAt(i, m4.makeTranslation(x, 0.52, z)));
  inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false; scene.add(inst);
}

// ---------- buildings ----------
const trunkMat = mat(0x8a6a4a, 1);
const palmSpots = []; // addPalm() records here; buildPalms() instances them after world-gen
const shrubGeo = new THREE.SphereGeometry(0.72, 10, 8), shrubMat = mat(0x2f6e3e, 1);
const stoneMat = mat(0x8d8578, 0.95);
const darkGlassMat = new THREE.MeshStandardMaterial({ color: 0x18384c, roughness: 0.16, metalness: 0.35, envMapIntensity: 1.2 });
const facadeCols = ['#e8dcc8', '#d9e6ea', '#f2c9b8', '#cfe3d2', '#e6d7f0', '#f5e6b8', '#d7dde8', '#efd9d9', '#f7f0e0', '#cfe8f2'];
const facades = facadeCols.map(c => { const tex = facadeTexture(c);
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, envMapIntensity: 0.4, emissive: 0xffdf9a, emissiveMap: tex, emissiveIntensity: 0 }); });
const roofMat = mat(0x565b62, 1);
const trimMat = mat(0xf4f1e8, 0.8);
// de-blockify details are collected and drawn as a handful of InstancedMeshes
// (balconies/awnings/corner pilasters/roof kit/AO discs) -- detail without draw calls.
const detailBoxes = [], detailDark = [], detailAwnings = [], cornerPosts = [],
      roofTanks = [], roofCones = [], aoDiscs = [];
const awningCols = [0xff4fa3, 0x19b8d6, 0xffb03a, 0x7c4dff, 0x2ecc71];
// Outer districts are collected as transforms and drawn as a handful of
// InstancedMeshes (houses/roofs/warehouses/containers/hills/trees), so the
// 3x bigger map does not mean 3x the draw calls. Colliders are still real.
const outerHouses = [], outerRoofs = [], outerWindows = [], outerWare = [],
      outerWareRoofs = [], outerContainers = [], outerChimneys = [],
      outerHills = [], outerSlabs = [], outerLakes = [], outerTreeSpots = [];
const RESERVED = [[-318, -62], [129, 252], [-78, -318], [-249, 62], [129, 192]]; // enterable properties
const nearReserved = (x, z, d = 24) => RESERVED.some(([rx, rz]) => Math.hypot(x - rx, z - rz) < d);
const houseCols = [0xf2e3c8, 0xf7f0e0, 0xf2c9b8, 0xd9e6ea, 0xcfe3d2, 0xf5e6b8, 0xe6d7f0, 0xefd9d9];
const roofCols = [0x8a4a3a, 0x4a5568, 0x6e3a4a, 0x7a5a3a, 0x3f5a52];
const wareCols = [0x9aa1a8, 0xb8a888, 0x8a939e, 0xa89a82, 0x7d8a96, 0xb09a7a];
const contCols = [0xd7263d, 0x1b9bc4, 0x2ecc71, 0xff7a3f, 0x2456a6, 0xffc53d];
for (const cx of [-300, -240, -180, -120, -60, 0, 60, 120])
for (const cz of [-300, -240, -180, -120, -60, 0, 60, 120, 180, 240, 300]) {
  const core = cx >= -120 && cx <= 60 && cz >= -120 && cz <= 120;
  if (!core) {
    // ---- outer district block (instanced, see arrays above) ----
    const beachfront = cx >= 120;
    const industrial = !beachfront && cz >= 180;
    const park = !beachfront && cz <= -180;
    outerSlabs.push([cx, cz, 45, park ? 0x3d6b38 : industrial ? 0x8d8d90 : 0x5d8a4e]);
    if (park) {
      // Heron Hills: undulating mounds (real colliders), tree clusters, a lake
      const mounds = 1 + (Math.random() < 0.6 ? 1 : 0) + (Math.random() < 0.3 ? 1 : 0);
      for (let i = 0; i < mounds; i++) {
        const hx = cx + rand(-13, 13), hz = cz + rand(-13, 13), hr = rand(9, 17);
        outerHills.push([hx, hz, hr, rand(2.2, 5.2)]);
        addCollider(hx, hz, hr * 1.15, hr * 1.15);
      }
      if (Math.random() < 0.3) outerLakes.push([cx + rand(-9, 9), cz + rand(-9, 9), rand(7, 12)]);
      for (let i = 0; i < 9; i++) outerTreeSpots.push([cx + rand(-19, 19), cz + rand(-19, 19), rand(0.9, 1.7)]);
      if (Math.random() < 0.5) addBench(cx + rand(-10, 10), cz + rand(-10, 10), rand(0, 6.3));
    } else if (industrial) {
      // Portside: big low warehouses, some L/T footprints, container stacks
      const n = Math.random() < 0.55 ? 1 : 2;
      for (let i = 0; i < n; i++) {
        const wx = cx + (n === 1 ? rand(-4, 4) : (i ? 12 : -12)), wz = cz + rand(-7, 7);
        if (nearReserved(wx, wz, 30)) continue;
        const w = rand(24, 36), d = rand(17, 25), h = rand(8.5, 14);
        outerWare.push([wx, wz, w, h, d, pick(wareCols)]);
        outerWareRoofs.push([wx, wz, w + 0.8, h, d + 0.8]);
        addCollider(wx, wz, w, d);
        if (Math.random() < 0.6) { // L wing
          const ww = w * rand(0.4, 0.55), wd = d * rand(0.5, 0.7);
          const ox = wx + (Math.random() < 0.5 ? -1 : 1) * (w / 2 - ww / 2), oz = wz + d / 2 + wd / 2 - 1;
          outerWare.push([ox, oz, ww, h * 0.75, wd, pick(wareCols)]);
          outerWareRoofs.push([ox, oz, ww + 0.8, h * 0.75, wd + 0.8]);
          addCollider(ox, oz, ww, wd);
        }
        if (Math.random() < 0.45) outerChimneys.push([wx + rand(-w / 3, w / 3), wz + rand(-d / 3, d / 3), rand(15, 24)]);
      }
      for (let i = 0; i < 7; i++) {
        const kx = cx + rand(-19, 19), kz = cz + rand(-19, 19);
        if (Math.random() < 0.75) { outerContainers.push([kx, kz, rand(0, 3.1), pick(contCols), 1.35]);
          addCollider(kx, kz, 6.4, 2.8); }
        if (Math.random() < 0.4) outerContainers.push([kx, kz, rand(0, 3.1), pick(contCols), 4.05]);
      }
    } else {
      // Palmetto Suburbs / beachfront villas: detached houses, hip roofs,
      // driveways, front window bands, garden trees and palms
      for (const [ox, oz] of [[-11.5, -11.5], [11.5, -11.5], [-11.5, 11.5], [11.5, 11.5]]) {
        if (Math.random() < 0.14) { outerTreeSpots.push([cx + ox, cz + oz, rand(1, 1.6)]); continue; }
        const hx = cx + ox + rand(-1.5, 1.5), hz = cz + oz + rand(-1.5, 1.5);
        if (nearReserved(hx, hz)) continue; // keep enterable properties clear
        const w = rand(11, 15), d = rand(10, 14), h = beachfront ? rand(6, 9.5) : rand(4.8, 7.6);
        outerHouses.push([hx, hz, w, h, d, pick(houseCols)]);
        outerRoofs.push([hx, hz, w, h, d, pick(roofCols)]);
        addCollider(hx, hz, w, d);
        if (Math.random() < 0.4) { // L-shaped extension / garage wing
          const gw = rand(5, 7), gd = rand(6, 8), gx = hx + (ox > 0 ? 1 : -1) * (w / 2 + gw / 2 - 0.5);
          outerHouses.push([gx, hz + rand(-2, 2), gw, h * 0.62, gd, pick(houseCols)]);
          outerRoofs.push([gx, hz, gw, h * 0.62, gd, pick(roofCols)]);
          addCollider(gx, hz, gw, gd);
        }
        const face = ox > 0 ? 1 : -1; // window band + driveway on the street face
        outerWindows.push([hx + face * (w / 2 + 0.08), hz, d * 0.62]);
        outerSlabs.push([hx + face * (w / 2 + 4.2), hz, 7.5, 0x9a9da0]);
        if (Math.random() < 0.55) outerTreeSpots.push([hx + rand(-9, 9), hz + rand(-9, 9), rand(0.85, 1.4)]);
        if (beachfront || Math.random() < 0.3) addPalm(hx + rand(-9, 9), hz + rand(-9, 9));
      }
    }
    continue;
  }
  // ---- core city block (dense, culled groups, as before) ----
  const block = new THREE.Group(); block.position.set(cx, 0, cz); scene.add(block);
  registerCull(block, cx, cz, 215);
  block.add(box(ROAD_STEP - ROAD_W + 3, 0.24, ROAD_STEP - ROAD_W + 3, sidewalkMat, 0, 0.12, 0, false));
  { const curbM = mat(0x8f959a, 0.95), S = ROAD_STEP - ROAD_W + 3;
    block.add(box(S, 0.34, 0.55, curbM, 0, 0.17, -S / 2, false)); block.add(box(S, 0.34, 0.55, curbM, 0, 0.17, S / 2, false));
    block.add(box(0.55, 0.34, S, curbM, -S / 2, 0.17, 0, false)); block.add(box(0.55, 0.34, S, curbM, S / 2, 0.17, 0, false)); }
  if (Math.random() < 0.13) {
    block.add(box(31, 0.32, 31, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }), 0, 0.2, 0, false));
    for (let i = 0; i < 6; i++) addPalm(cx + rand(-13, 13), cz + rand(-13, 13));
    addBench(cx + rand(-8, 8), cz + rand(-8, 8), rand(0, 6.3));
    continue;
  }
  for (const [ox, oz] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) {
    if (Math.random() < 0.15) continue;
    const w = rand(13, 19), d = rand(13, 19);
    const h = Math.hypot(cx, cz) < 95 ? rand(26, 70) : rand(9, 30);
    const bg = new THREE.Group(); bg.position.set(cx + ox, 0, cz + oz); scene.add(bg);
    registerCull(bg, cx + ox, cz + oz, 215);
    // single facade material (was 6-material box = 6 draw calls); cornice slab covers the roof
    const b = new THREE.Mesh(boxGeo(w, h, d), pick(facades));
    b.position.y = h / 2 + 0.24; b.castShadow = true; b.receiveShadow = true; bg.add(b);
    addCollider(cx + ox, cz + oz, w, d);
    bg.add(box(w + 0.7, 0.55, d + 0.7, trimMat, 0, h + 0.45, 0)); // cornice
    { // de-square: L/T footprint wing, protruding bay windows, varied roofline
      const shapeRoll = Math.random();
      if (shapeRoll < 0.42) { // L or T wing (own collider, facade material)
        const ww = w * rand(0.45, 0.62), wd = d * rand(0.5, 0.68), wh = h * rand(0.55, 0.85);
        const sx = shapeRoll < 0.24 ? (Math.random() < 0.5 ? -1 : 1) : 0; // 0 = T stem
        const wx2 = sx * (w / 2 - ww / 2 + 1.2), wz2 = d / 2 + wd / 2 - 1.4;
        const wing = new THREE.Mesh(boxGeo(ww, wh, wd), b.material);
        wing.position.set(wx2, wh / 2 + 0.24, wz2); wing.castShadow = true; wing.receiveShadow = true;
        bg.add(wing);
        bg.add(box(ww + 0.6, 0.5, wd + 0.6, trimMat, wx2, wh + 0.42, wz2));
        addCollider(cx + ox + wx2, cz + oz + wz2, ww, wd);
      }
      const roofRoll = Math.random();
      if (roofRoll < 0.3) { // sloped slab roof
        const slab = box(w + 1.1, 0.42, d + 1.1, mat(pick(roofCols), 0.95), 0, h + 1.15, 0);
        slab.rotation.z = rand(0.1, 0.2) * (Math.random() < 0.5 ? -1 : 1); bg.add(slab);
      } else if (roofRoll < 0.52) { // hip roof (4-sided cone)
        const hip = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4), mat(pick(roofCols), 0.95));
        hip.rotation.y = Math.PI / 4; hip.scale.set(w * 0.8, rand(2.6, 4.6), d * 0.8);
        hip.position.y = h + 0.6 + hip.scale.y / 2; hip.castShadow = true; bg.add(hip);
      } else if (roofRoll < 0.68) { // curved barrel roof (squashed cylinder)
        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(d / 2, d / 2, w * 0.94, 14), mat(pick(roofCols), 0.9));
        barrel.rotation.z = Math.PI / 2; barrel.scale.y = 1; barrel.scale.x = 0.42;
        barrel.position.y = h + 0.55; barrel.castShadow = true; bg.add(barrel);
      }
      const bayFace = Math.random() < 0.5 ? -1 : 1; // facade depth: bay strips
      for (const bx3 of [-w / 4, w / 4])
        detailBoxes.push([cx + ox + bx3, h * 0.52, cz + oz + bayFace * (d / 2 + 0.32), 2.1, h * 0.72, 0.65, 0]);
    }
    { // sculpted silhouette: setback upper tier on tall buildings, rounded corner
      // pilasters, balconies + awnings on the street face, fake AO at the base
      const wx = cx + ox, wz = cz + oz;
      aoDiscs.push([wx, 0.27, wz, Math.max(w, d) * 1.65]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1])
        cornerPosts.push([wx + sx * w / 2, h / 2 + 0.24, wz + sz * d / 2, h]);
      if (h > 34 && Math.random() < 0.8) {
        const tw = w * rand(0.55, 0.72), td = d * rand(0.55, 0.72), th = rand(6, 15);
        const tier = new THREE.Mesh(boxGeo(tw, th, td), pick(facades));
        tier.position.y = h + 0.7 + th / 2; tier.castShadow = true; tier.receiveShadow = true; bg.add(tier);
        detailBoxes.push([wx, h + 0.85 + th, wz, tw + 0.7, 0.55, td + 0.7, 0]); // tier cornice
        if (Math.random() < 0.4) { roofTanks.push([wx + rand(-2, 2), h + 2.6 + th, wz + rand(-2, 2)]);
          roofCones.push([roofTanks[roofTanks.length - 1][0], h + 5.1 + th, roofTanks[roofTanks.length - 1][2]]); }
      } else if (Math.random() < 0.3) {
        roofTanks.push([wx + rand(-3, 3), h + 2.4, wz + rand(-3, 3)]);
        roofCones.push([roofTanks[roofTanks.length - 1][0], h + 4.9, roofTanks[roofTanks.length - 1][2]]);
      }
      const faceZ = pick([-1, 1]);
      if (h > 16) for (let by = 9; by < h - 3; by += 8.5) for (const bx2 of [-w / 4, w / 4]) {
        if (Math.random() < 0.35) continue;
        detailBoxes.push([wx + bx2, by, wz + faceZ * (d / 2 + 0.75), 3.4, 0.28, 1.6, 0]);       // balcony slab
        detailDark.push([wx + bx2, by + 0.62, wz + faceZ * (d / 2 + 1.45), 3.4, 1.0, 0.12, 0]); // railing
      }
      detailAwnings.push([wx, 4.65, wz + faceZ * (d / 2 + 1.15), w * 0.72, 0.16, 2.3,
        faceZ > 0 ? 0.42 : -0.42, pick(awningCols)]); // slanted shop awning
    }
    { // dimensional ground floor: stone base, entry canopy, planters, sign band
      bg.add(box(w + 0.35, 0.75, d + 0.35, stoneMat, 0, 0.62, 0, false));
      bg.add(box(w + 0.5, 0.42, d + 0.5, mat(pick([0xff4fa3, 0x19b8d6, 0xffb03a, 0x31556e]), 0.65), 0, 4.05, 0, false));
      const face = pick([-1, 1]);
      bg.add(box(3.4, 0.22, 2.0, mat(0x252b33, 0.65, 0.35), 0, 3.55, face * (d / 2 + 0.85), false));
      bg.add(box(2.0, 3.35, 0.18, darkGlassMat, 0, 1.9, face * (d / 2 + 0.1), false));
      for (const px of [-w / 2 + 1.4, w / 2 - 1.4]) {
        bg.add(box(2.3, 0.75, 0.9, stoneMat, px, 0.62, face * (d / 2 + 0.72), false));
        const shrub = new THREE.Mesh(shrubGeo, shrubMat);
        shrub.scale.set(1.45, 0.72, 0.72); shrub.position.set(px, 1.22, face * (d / 2 + 0.72));
        shrub.castShadow = true; bg.add(shrub);
      }
    }
    if (Math.random() < 0.65) bg.add(box(rand(2, 4.5), 1.3, rand(2, 4.5), roofMat, rand(-4, 4), h + 1.1, rand(-4, 4)));
    if (Math.random() < 0.3) { // antenna on some roofs
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, rand(4, 8), 6), mat(0x333333, 0.6, 0.6));
      ant.position.set(rand(-4, 4), h + 3.4, rand(-4, 4)); bg.add(ant);
    }
  }
}

// build the instanced de-blockify details (each = 1 draw call)
{
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const v = new THREE.Vector3(), sc = new THREE.Vector3();
  const instBoxes = (list, material, colored) => {
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(boxGeo(1, 1, 1), material, list.length);
    list.forEach(([x, y, z, sx, sy, sz, rx, col], i) => {
      e.set(rx || 0, 0, 0); q.setFromEuler(e); v.set(x, y, z); sc.set(sx, sy, sz);
      inst.setMatrixAt(i, m4.compose(v, q, sc));
      if (colored) inst.setColorAt(i, new THREE.Color(col));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true; inst.receiveShadow = true; inst.frustumCulled = false;
    scene.add(inst);
  };
  instBoxes(detailBoxes, trimMat, false);
  instBoxes(detailDark, mat(0x2c3138, 0.6, 0.5), false);
  instBoxes(detailAwnings, new THREE.MeshStandardMaterial({ roughness: 0.85, envMapIntensity: 0.3 }), true);
  const corners = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.48, 1, 10), trimMat, cornerPosts.length);
  cornerPosts.forEach(([x, y, z, h], i) => {
    v.set(x, y, z); sc.set(1, h, 1); q.identity();
    corners.setMatrixAt(i, m4.compose(v, q, sc));
  });
  corners.instanceMatrix.needsUpdate = true; corners.castShadow = true; corners.frustumCulled = false;
  scene.add(corners);
  const tanks = new THREE.InstancedMesh(new THREE.CylinderGeometry(1.7, 1.7, 3.4, 12), mat(0x8a6a4a, 0.9), roofTanks.length);
  roofTanks.forEach(([x, y, z], i) => { v.set(x, y, z); sc.set(1, 1, 1); q.identity();
    tanks.setMatrixAt(i, m4.compose(v, q, sc)); });
  tanks.instanceMatrix.needsUpdate = true; tanks.castShadow = true; tanks.frustumCulled = false; scene.add(tanks);
  const cones = new THREE.InstancedMesh(new THREE.ConeGeometry(2.05, 1.7, 12), mat(0x5d4c39, 0.95), roofCones.length);
  roofCones.forEach(([x, y, z], i) => { v.set(x, y, z); sc.set(1, 1, 1); q.identity();
    cones.setMatrixAt(i, m4.compose(v, q, sc)); });
  cones.instanceMatrix.needsUpdate = true; cones.castShadow = true; cones.frustumCulled = false; scene.add(cones);
  // fake contact AO discs under buildings (soft radial gradient, grounds the boxes)
  const aoTex = canvasTex(128, 128, (g2, w, h) => {
    const gr = g2.createRadialGradient(64, 64, 8, 64, 64, 62);
    gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(0.7, 'rgba(0,0,0,0.28)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g2.fillStyle = gr; g2.fillRect(0, 0, w, h);
  });
  const ao = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: aoTex, transparent: true, depthWrite: false }), aoDiscs.length);
  const qFlat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  aoDiscs.forEach(([x, y, z, size], i) => { v.set(x, y, z); sc.set(size, size, 1);
    ao.setMatrixAt(i, m4.compose(v, qFlat, sc)); });
  ao.instanceMatrix.needsUpdate = true; ao.frustumCulled = false; ao.renderOrder = 1; scene.add(ao);
}

// Build the outer-district InstancedMeshes (~10 draw calls for 3 districts).
{
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  const colored = (geo, material, list, place) => {
    if (!list.length) return;
    const inst = new THREE.InstancedMesh(geo, material, list.length);
    list.forEach((item, i) => { place(item); inst.setMatrixAt(i, m4.compose(v, q, sc));
      if (item.col != null) inst.setColorAt(i, col.setHex(item.col)); });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true; inst.receiveShadow = true; inst.frustumCulled = false;
    scene.add(inst);
  };
  const std = () => new THREE.MeshStandardMaterial({ roughness: 0.9, envMapIntensity: 0.35 });
  colored(boxGeo(1, 1, 1), std(), outerSlabs.map(([x, z, size, c]) => ({ x, z, size, col: c })),
    it => { q.identity(); v.set(it.x, 0.1, it.z); sc.set(it.size, 0.2, it.size); });
  colored(boxGeo(1, 1, 1), std(), outerHouses.map(([x, z, w, h, d, c]) => ({ x, z, w, h, d, col: c })),
    it => { q.identity(); v.set(it.x, it.h / 2, it.z); sc.set(it.w, it.h, it.d); });
  colored(new THREE.ConeGeometry(1, 1, 4), std(),
    outerRoofs.map(([x, z, w, h, d, c]) => ({ x, z, w, h, d, col: c })),
    it => { e.set(0, Math.PI / 4, 0); q.setFromEuler(e);
      const rh = Math.min(4.2, 1.6 + it.w * 0.16);
      v.set(it.x, it.h + rh / 2 - 0.15, it.z); sc.set(it.w * 0.82, rh, it.d * 0.82); });
  colored(boxGeo(1, 1, 1), darkGlassMat, outerWindows.map(([x, z, len]) => ({ x, z, len })),
    it => { q.identity(); v.set(it.x, 2.6, it.z); sc.set(0.16, 2.4, it.len); });
  colored(boxGeo(1, 1, 1), std(), outerWare.map(([x, z, w, h, d, c]) => ({ x, z, w, h, d, col: c })),
    it => { q.identity(); v.set(it.x, it.h / 2, it.z); sc.set(it.w, it.h, it.d); });
  colored(boxGeo(1, 1, 1), mat(0x565b62, 0.95), outerWareRoofs.map(([x, z, w, h, d]) => ({ x, z, w, h, d })),
    it => { q.identity(); v.set(it.x, it.h + 0.3, it.z); sc.set(it.w, 0.6, it.d); });
  colored(boxGeo(6.2, 2.6, 2.5), std(),
    outerContainers.map(([x, z, rot, c, y]) => ({ x, z, rot, col: c, y })),
    it => { e.set(0, it.rot, 0); q.setFromEuler(e); v.set(it.x, it.y, it.z); sc.set(1, 1, 1); });
  colored(new THREE.CylinderGeometry(0.9, 1.25, 1, 10), mat(0x9a6a5a, 0.9),
    outerChimneys.map(([x, z, h]) => ({ x, z, h })),
    it => { q.identity(); v.set(it.x, it.h / 2, it.z); sc.set(1, it.h, 1); });
  colored(new THREE.SphereGeometry(1, 18, 12),
    new THREE.MeshStandardMaterial({ roughness: 1, envMapIntensity: 0.2 }),
    outerHills.map(([x, z, r, h]) => ({ x, z, r, h, col: pick([0x4a7a42, 0x55854a, 0x3f6e3e, 0x628f52]) })),
    it => { q.identity(); v.set(it.x, -it.h * 0.35, it.z); sc.set(it.r, it.h, it.r * rand(0.8, 1)); });
  colored(new THREE.CircleGeometry(1, 22),
    new THREE.MeshStandardMaterial({ color: 0x2a9dc4, roughness: 0.15, metalness: 0.2, envMapIntensity: 1.4 }),
    outerLakes.map(([x, z, r]) => ({ x, z, r })),
    it => { e.set(-Math.PI / 2, 0, 0); q.setFromEuler(e); v.set(it.x, 0.22, it.z); sc.set(it.r, it.r * 0.72, 1); });
}

// ---------- props ----------
function addPalm(x, z) {
  palmSpots.push({ x, z, rot: rand(0, Math.PI * 2), scale: rand(0.82, 1.22) });
  addCollider(x, z, 0.85, 0.85);
}
function buildPalms() {
  if (!palmSpots.length) return;
  const bend = 1.15, height = 8.8;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0), new THREE.Vector3(bend * 0.14, height * 0.38, 0),
    new THREE.Vector3(bend * 0.52, height * 0.72, 0), new THREE.Vector3(bend, height, 0)]);
  const trunkGeo = new THREE.TubeGeometry(curve, 10, 0.27, 7);
  // crown: 13 drooping frond ribbons merged into one geometry, vertex-colour shaded
  const verts = [], cols = [], idx = [];
  const shades = [[0.16, 0.5, 0.24], [0.22, 0.62, 0.3], [0.13, 0.42, 0.2], [0.27, 0.66, 0.32]];
  for (let i = 0; i < 13; i++) {
    const a = i / 13 * Math.PI * 2, len = 4.1 + (i % 3) * 0.45, lift = 0.75 + (i % 4) * 0.28;
    const col = shades[i % shades.length], base = verts.length / 3;
    for (let j = 0; j <= 6; j++) {
      const t = j / 6, width = (1 - t) * 0.66 + 0.04;
      const px = Math.cos(a) * len * t, py = Math.sin(t * Math.PI) * lift - t * t * 2.2, pz = Math.sin(a) * len * t;
      const sx = -Math.sin(a) * width, sz = Math.cos(a) * width;
      verts.push(px + sx, py, pz + sz, px - sx, py, pz - sz);
      cols.push(...col, ...col);
      if (j < 6) { const k = base + j * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
  }
  const crownGeo = new THREE.BufferGeometry();
  crownGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  crownGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  crownGeo.setIndex(idx); crownGeo.computeVertexNormals();
  const crownMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide });
  const n = palmSpots.length;
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, n);
  const crowns = new THREE.InstancedMesh(crownGeo, crownMat, n);
  const nuts = new THREE.InstancedMesh(new THREE.SphereGeometry(0.5, 9, 7), mat(0x6e5230, 0.9), n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const v = new THREE.Vector3(), sc = new THREE.Vector3();
  palmSpots.forEach((p, i) => {
    e.set(0, p.rot, 0); q.setFromEuler(e);
    v.set(p.x, 0, p.z); sc.setScalar(p.scale);
    trunks.setMatrixAt(i, m4.compose(v, q, sc));
    const topX = p.x + Math.cos(p.rot) * bend * p.scale, topZ = p.z - Math.sin(p.rot) * bend * p.scale;
    v.set(topX, height * p.scale, topZ);
    crowns.setMatrixAt(i, m4.compose(v, q, sc));
    v.y -= 0.38 * p.scale; sc.set(p.scale, p.scale * 0.72, p.scale);
    nuts.setMatrixAt(i, m4.compose(v, q, sc));
  });
  for (const inst of [trunks, crowns, nuts]) {
    inst.instanceMatrix.needsUpdate = true; inst.castShadow = true; inst.frustumCulled = false;
    scene.add(inst);
  }
}
function addBench(x, z, rot) {
  const g = new THREE.Group(), wood = mat(0x8a5a34, 0.9), iron = mat(0x2c3138, 0.6, 0.5);
  for (let i = 0; i < 3; i++) g.add(box(2.4, 0.09, 0.34, wood, 0, 0.55, -0.36 + i * 0.36));
  for (let i = 0; i < 2; i++) { const b = box(2.4, 0.3, 0.08, wood, 0, 0.95 + i * 0.36, -0.55); b.rotation.x = -0.16; g.add(b); }
  for (const s of [-1, 1]) g.add(box(0.12, 0.55, 0.8, iron, s * 1.05, 0.28, 0));
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); registerCull(g, x, z, 180); addCollider(x, z, 1.6, 1.2);
}
const poleMat = mat(0x3c4249, 0.55, 0.55);
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffdf8a, emissiveIntensity: 0.25 });
function addStreetlight(x, z, dirX) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 7.6, 8), poleMat);
  pole.position.y = 3.8; pole.castShadow = true; g.add(pole);
  g.add(box(2.7, 0.15, 0.15, poleMat, dirX * 1.25, 7.55, 0));
  g.add(box(0.95, 0.18, 0.42, lampMat, dirX * 2.5, 7.42, 0, false));
  g.position.set(x, 0, z); scene.add(g); registerCull(g, x, z, 180);
}
function addHydrant(x, z) {
  const g = new THREE.Group(), red = mat(0xd7263d, 0.55, 0.25);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.85, 10), red);
  body.position.y = 0.45; body.castShadow = true; g.add(body);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), red); cap.position.y = 0.92; g.add(cap);
  for (const s of [-1, 1]) { const n = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 8), mat(0xf2f2f2, 0.5, 0.5));
    n.rotation.z = Math.PI / 2; n.position.set(s * 0.32, 0.62, 0); g.add(n); }
  g.position.set(x, 0.24, z); scene.add(g); registerCull(g, x, z, 180); addCollider(x, z, 0.7, 0.7);
}
function addDumpster(x, z, rot) {
  const g = new THREE.Group(), green = mat(0x2e6e4e, 0.75, 0.3);
  g.add(box(2.5, 1.35, 1.35, green, 0, 0.85, 0));
  const lid = box(2.55, 0.14, 1.4, mat(0x24573e, 0.75, 0.3), 0, 1.6, 0); lid.rotation.x = 0.05; g.add(lid);
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); registerCull(g, x, z, 180); addCollider(x, z, 2.4, 1.6);
}
function addBusStop(x, z, rot) {
  const g = new THREE.Group(), glass = new THREE.MeshStandardMaterial({ color: 0x9fd8ef, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.45 });
  g.add(box(4.6, 0.16, 1.9, mat(0x19b8d6, 0.6, 0.3), 0, 2.75, 0));
  g.add(box(4.6, 1.9, 0.08, glass, 0, 1.35, -0.85, false));
  for (const s of [-2.1, 2.1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.75, 8), poleMat);
    p.position.set(s, 1.38, 0.75); p.castShadow = true; g.add(p); }
  g.add(box(3.8, 0.12, 0.55, mat(0x8a5a34, 0.9), 0, 0.62, -0.4));
  const sign = box(0.9, 0.65, 0.07, mat(0x2456a6, 0.6), 2.75, 2.3, 0); g.add(sign);
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); registerCull(g, x, z, 180); addCollider(x, z, 4.4, 1.8);
}
const trafficLights = [];
function addTrafficLight(x, z, rot) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.16, 5.6, 8), poleMat);
  pole.position.y = 2.8; pole.castShadow = true; g.add(pole);
  g.add(box(0.55, 1.5, 0.45, mat(0x1c2026, 0.7), 0, 5.1, 0.3));
  const lamps = [0xff3333, 0xffc53d, 0x2eff7a].map((c, i) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10),
      new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.12 }));
    m.position.set(0, 5.58 - i * 0.48, 0.56); g.add(m); return m.material;
  });
  g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g); registerCull(g, x, z, 180);
  trafficLights.push({ lamps, phase: Math.random() * 10 });
}
for (const c of roadX) for (let t = -352; t <= 352; t += 34) {
  const core = Math.abs(c) <= 150 && Math.abs(t) <= 170;
  if (Math.random() < (core ? 0.72 : 0.3)) addPalm(c + ROAD_W / 2 + 2.7, t + rand(-5, 5));
}
for (const c of roadZ) for (let t = -352; t <= 140; t += 38) {
  if (Math.random() < (Math.abs(c) <= 150 ? 0.4 : 0.2)) addPalm(t + rand(-5, 5), c - ROAD_W / 2 - 2.7);
}
for (let t = -368; t <= 368; t += 24) addPalm(158 + rand(-3, 3), t + rand(-6, 6)); // full-length beachfront
for (let t = -360; t <= 360; t += 30) addPalm(rand(172, 224), t + rand(-8, 8));   // palms on the sand
for (const c of roadX) for (let t = -330; t <= 330; t += 60) {
  addStreetlight(c + ROAD_W / 2 + 1.2, t, -1);
  if (Math.abs(t) <= 180) addStreetlight(c - ROAD_W / 2 - 1.2, t + 30, 1);
}
for (const c of roadZ) for (let t = -330; t <= 120; t += 90)
  if (Math.abs(c) > 150) addStreetlight(t, c + ROAD_W / 2 + 1.2, -1);
for (let i = 0; i < 40; i++) { const p = randomRoadPoint(); addHydrant(p.x + rand(9, 11) * pick([-1, 1]), p.z + rand(-8, 8)); }
for (let i = 0; i < 22; i++) addDumpster(rand(-340, 105), pick(roadZ) + pick([-13, 13]), rand(0, 3));
for (let i = 0; i < 14; i++) addBusStop(pick(roadX) + 11.5, rand(-340, 340), -Math.PI / 2);
for (const cx of roadX) for (const cz of roadZ)
  if (Math.random() < (Math.abs(cx) <= 150 && Math.abs(cz) <= 150 ? 0.75 : 0.3))
    addTrafficLight(cx + ROAD_W / 2 + 1.4, cz + ROAD_W / 2 + 1.4, Math.PI * 0.75);
// varied round trees + street props + puddles, all instanced (detail, ~7 draws)
{
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
  const treeSpots = [];
  for (let i = 0; i < 220; i++) { // sidewalk strip trees (clear of building faces + intersections)
    const vert = Math.random() < 0.5, side = pick([-11.7, 11.7]);
    const bx = vert ? pick(roadX) + side : rand(-352, 140);
    const bz = vert ? rand(-352, 352) : pick(roadZ) + side;
    if (roadX.some(r => Math.abs(bx - r) < 12) && roadZ.some(r => Math.abs(bz - r) < 12)) continue;
    if (bx > 112 && Math.abs(bz) < 185) continue; // oceanfront strip has palms
    treeSpots.push([bx, bz, rand(0.8, 1.45)]);
  }
  for (const spot of outerTreeSpots) treeSpots.push(spot); // suburbs / park / industrial green
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.3, 3.4, 8), trunkMat, treeSpots.length);
  const canopies = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 1),
    new THREE.MeshStandardMaterial({ roughness: 0.95, flatShading: true, envMapIntensity: 0.25 }), treeSpots.length * 2);
  treeSpots.forEach(([x, z, s2], i) => {
    e.set(rand(-0.04, 0.04), rand(0, 6.3), rand(-0.04, 0.04)); q.setFromEuler(e);
    v.set(x, 1.7 * s2, z); sc.set(s2, s2, s2);
    trunks.setMatrixAt(i, m4.compose(v, q, sc));
    for (let j = 0; j < 2; j++) {
      v.set(x + rand(-0.9, 0.9) * s2, (3.9 + j * 1.15) * s2, z + rand(-0.9, 0.9) * s2);
      const cs = s2 * (j ? 0.72 : 1.05); sc.set(cs, cs * rand(0.8, 1), cs);
      canopies.setMatrixAt(i * 2 + j, m4.compose(v, q, sc));
      canopies.setColorAt(i * 2 + j, col.setHSL(rand(0.26, 0.36), rand(0.42, 0.6), rand(0.2, 0.34)));
    }
  });
  for (const inst of [trunks, canopies]) {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true; inst.frustumCulled = false; scene.add(inst);
  }
  // bollards at intersections, trash cans + planters along sidewalks
  const bollards = [], cans = [], planters = [], shrubs = [];
  for (const cx of roadX) for (const cz of roadZ)
    for (const [ox, oz] of [[-10.6, -10.6], [10.6, -10.6], [-10.6, 10.6], [10.6, 10.6]])
      if (Math.random() < (Math.abs(cx) <= 150 && Math.abs(cz) <= 150 ? 0.7 : 0.35)) bollards.push([cx + ox, cz + oz]);
  for (let i = 0; i < 110; i++) {
    const side = pick([-10.7, 10.7]);
    if (Math.random() < 0.5) cans.push([pick(roadX) + side, rand(-352, 352)]);
    else cans.push([rand(-352, 140), pick(roadZ) + side]);
  }
  for (let i = 0; i < 90; i++) {
    const side = pick([-11.1, 11.1]);
    const px = Math.random() < 0.5 ? pick(roadX) + side : rand(-352, 140);
    const pz = px > 140 || Math.random() < 0.5 ? rand(-352, 352) : pick(roadZ) + side;
    if (px > 112 && Math.abs(pz) < 185) continue;
    planters.push([px, pz]); shrubs.push([px, pz]);
  }
  const bollardInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.17, 0.2, 1.05, 10),
    mat(0x39424e, 0.5, 0.6), bollards.length);
  bollards.forEach(([x, z], i) => { v.set(x, 0.52, z); sc.set(1, 1, 1); q.identity();
    bollardInst.setMatrixAt(i, m4.compose(v, q, sc)); });
  const canInst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.36, 1.05, 11),
    mat(0x2e6e4e, 0.65, 0.4), cans.length);
  cans.forEach(([x, z], i) => { v.set(x, 0.76, z); sc.set(1, 1, 1); q.identity();
    canInst.setMatrixAt(i, m4.compose(v, q, sc)); });
  const planterInst = new THREE.InstancedMesh(boxGeo(1.7, 0.8, 1.7), stoneMat, planters.length);
  planters.forEach(([x, z], i) => { v.set(x, 0.64, z); sc.set(1, 1, 1); q.identity();
    planterInst.setMatrixAt(i, m4.compose(v, q, sc)); });
  const shrubInst = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubs.length);
  shrubs.forEach(([x, z], i) => { v.set(x, 1.35, z); sc.set(1.25, 0.95, 1.25); q.identity();
    shrubInst.setMatrixAt(i, m4.compose(v, q, sc)); });
  for (const inst of [bollardInst, canInst, planterInst, shrubInst]) {
    inst.instanceMatrix.needsUpdate = true; inst.castShadow = true;
    inst.frustumCulled = false; scene.add(inst);
  }
  // road puddles: fake sky reflections (glossy env-mapped ellipses on the asphalt)
  const puddles = [];
  for (let i = 0; i < 150; i++) {
    const off = rand(-6.5, 6.5);
    puddles.push(Math.random() < 0.5 ? [pick(roadX) + off, rand(-352, 352)] : [rand(-352, 140), pick(roadZ) + off]);
  }
  const puddleInst = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18),
    new THREE.MeshStandardMaterial({ color: 0x9fd0e8, roughness: 0.05, metalness: 0.25,
      envMapIntensity: 2.2, transparent: true, opacity: 0.82 }), puddles.length);
  const qFlat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  puddles.forEach(([x, z], i) => {
    e.set(0, 0, rand(0, 6.3)); // in-plane spin via scale axes below
    v.set(x, 0.045, z); sc.set(rand(1.2, 3.4), rand(0.8, 2), 1);
    puddleInst.setMatrixAt(i, m4.compose(v, qFlat, sc));
  });
  puddleInst.instanceMatrix.needsUpdate = true; puddleInst.frustumCulled = false;
  puddleInst.receiveShadow = true; scene.add(puddleInst);
}
// beach umbrellas + boats
for (let i = 0; i < 42; i++) {
  const x = rand(178, 222), z = rand(-366, 366), g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.1, 7), mat(0xf2f2f2, 0.6));
  pole.position.y = 1.55; pole.rotation.z = 0.16; g.add(pole);
  const top = new THREE.Mesh(new THREE.ConeGeometry(2.3, 0.85, 10),
    mat(pick([0xff4fa3, 0x19b8d6, 0xffc53d, 0xff6b4a, 0x7c4dff]), 0.85));
  top.position.y = 3.15; top.castShadow = true; g.add(top);
  g.add(box(1.1, 0.08, 2.5, mat(pick([0xff6b4a, 0x3fd0c9, 0xffe9a8]), 0.95), 1.4, 0.1, 0.6, false)); // towel
  g.position.set(x, 0, z); scene.add(g); registerCull(g, x, z, 180);
}
const boats = [];
for (let i = 0; i < 10; i++) {
  const g = new THREE.Group(), hull = mat(pick([0xffffff, 0xd7263d, 0x1b9bc4, 0xffc53d]), 0.5, 0.2);
  g.add(box(2.6, 1.1, 8.5, hull, 0, 0.55, 0));
  g.add(box(2.0, 0.9, 3.2, mat(0xf4f4f4, 0.6), 0, 1.5, -0.6));
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 7.5, 7), poleMat);
  mast.position.set(0, 4.6, 1.2); g.add(mast);
  const sail = new THREE.Mesh(new THREE.ConeGeometry(1.9, 6.2, 4), mat(0xffffff, 0.95));
  sail.position.set(0, 4.7, 0.2); sail.scale.z = 0.16; g.add(sail);
  g.position.set(rand(272, 430), 0.15, rand(-420, 420)); g.rotation.y = rand(0, 6.3);
  scene.add(g); registerCull(g, g.position.x, g.position.z, 430); boats.push({ g, phase: rand(0, 9) });
}
// garage building + marker zone
const GARAGE = new THREE.Vector3(-90, 0, -118);
{
  const g = new THREE.Group();
  g.add(box(26, 9, 20, mat(0x39424e, 0.85), 0, 4.5, 0));
  g.add(box(27, 0.7, 21, mat(0xff4fa3, 0.7), 0, 9.3, 0));
  g.add(box(16, 6.4, 0.4, mat(0x151a20, 0.7, 0.4), 0, 3.2, 10.1));
  for (let i = 0; i < 5; i++) g.add(box(16, 0.16, 0.46, mat(0x8a939e, 0.6, 0.5), 0, 1 + i * 1.25, 10.12, false));
  const signTex = canvasTex(512, 96, (c2, w, h) => { c2.fillStyle = '#101820'; c2.fillRect(0, 0, w, h);
    c2.fillStyle = '#7de8ff'; c2.font = '900 54px Arial'; c2.textAlign = 'center'; c2.fillText('VICE BAY CUSTOMS', w / 2, 64); });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(20, 3.7), new THREE.MeshBasicMaterial({ map: signTex }));
  sign.position.set(0, 11.4, 10.2); g.add(sign);
  g.position.copy(GARAGE); scene.add(g); registerCull(g, GARAGE.x, GARAGE.z, 240);
  addCollider(GARAGE.x - 10, GARAGE.z, 6, 20); addCollider(GARAGE.x + 10, GARAGE.z, 6, 20);
  addCollider(GARAGE.x, GARAGE.z - 9, 26, 2);
}
function makeMarker(color = 0xffd23f) {
  const g = new THREE.Group();
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 26, 24, 1, true),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false }));
  beam.position.y = 13; g.add(beam);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(2.7, 0.16, 8, 36),
    new THREE.MeshBasicMaterial({ color }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.25; g.add(ring);
  g.visible = false; scene.add(g);
  return g;
}
const missionMarker = makeMarker(0xffd23f);
const garageMarker = makeMarker(0x3fd0c9);
garageMarker.position.set(GARAGE.x, 0, GARAGE.z + 16); garageMarker.visible = true;

// ---------- skyline across the bay + causeway (pic-2 Miami vibe) ----------
function textSign(text, w, h, bg, fg, fontPx = 64) {
  const tex = canvasTex(512, Math.round(512 * h / w), (c2, cw, ch) => {
    c2.fillStyle = bg; c2.fillRect(0, 0, cw, ch);
    c2.strokeStyle = fg; c2.lineWidth = 5; c2.strokeRect(6, 6, cw - 12, ch - 12);
    c2.fillStyle = fg; c2.font = `900 ${Math.round(fontPx / 2)}px Arial`; c2.textAlign = 'center'; c2.textBaseline = 'middle';
    c2.fillText(text, cw / 2, ch / 2 + 4);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }));
  return m;
}
{
  // distant downtown towers across the water + north/south skyline ring
  const towerMats = facades;
  const beaconGeo = new THREE.SphereGeometry(1.1, 8, 8);
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3344 });
  for (let i = 0; i < 90; i++) {
    const side = i < 55 ? 'east' : pick(['north', 'south', 'west']);
    const h = rand(45, 175), w = rand(18, 42);
    const t = new THREE.Mesh(boxGeo(w, h, w), pick(towerMats)); // single material = 1 draw, not 6
    // skyline pulled closer so it reads from the bigger map, not a faint ring
    if (side === 'east') t.position.set(rand(400, 620), h / 2, rand(-560, 560));
    else if (side === 'north') t.position.set(rand(-560, 380), h / 2, rand(-640, -470));
    else if (side === 'south') t.position.set(rand(-560, 380), h / 2, rand(470, 640));
    else t.position.set(rand(-640, -470), h / 2, rand(-560, 560));
    scene.add(t);
    if (Math.random() < 0.5) { const beacon = new THREE.Mesh(beaconGeo, beaconMat);
      beacon.position.set(t.position.x, h + 2, t.position.z); scene.add(beacon); }
  }
  // causeway bridge to the skyline island
  const deck = box(300, 2.2, 17, mat(0x9aa1a8, 0.9), 382, 13, -60, false); scene.add(deck);
  for (let x = 248; x <= 522; x += 42) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.8, 14, 10), mat(0x8a939e, 0.95));
    pillar.position.set(x, 6, -60); scene.add(pillar);
  }
  for (const zz of [-68.2, -51.8]) scene.add(box(300, 1.1, 0.5, mat(0xd6dbe2, 0.7, 0.4), 382, 14.6, zz, false));
  for (const tx of [322, 452]) { // cable-stay towers
    scene.add(box(2.4, 58, 2.4, mat(0xf4f1e8, 0.7), tx, 40, -60, false));
    for (let i = -4; i <= 4; i++) if (i) {
      const cable = box(0.16, Math.hypot(i * 17, 52), 0.16, mat(0xe8eef4, 0.6, 0.5), tx + i * 8.5, 40, -60, false);
      cable.rotation.z = Math.atan2(i * 17, 52); scene.add(cable);
    }
  }
  const island = new THREE.Mesh(new THREE.CylinderGeometry(170, 200, 7, 28), mat(0x7fae72, 1));
  island.position.set(560, 1.5, 0); scene.add(island);
}
// billboards / storefront signs for real-life street feel
for (const [txt, x, z, rot, bg, fg] of [
  ['VICE BAY', -100, -101, 0, '#101820', '#ff7ac0'], ['HOTEL PALMS', 101, 71, -Math.PI / 2, '#0d2b3a', '#7de8ff'],
  ['EAT · TACOS', -41, 101, Math.PI, '#2b1408', '#ffb03a'], ['AUTO PARTS', 41, -101, 0, '#14202b', '#ffe9a8'],
  ['CLUB NEON', -101, 41, Math.PI / 2, '#1a0d2b', '#ff4fa3'], ['GYM 24/7', 101, -41, -Math.PI / 2, '#0d2417', '#7dff8a'],
  ['PALMETTO SUBURBS', -281, -41, Math.PI / 2, '#0d2417', '#7dff8a'], ['PORTSIDE', -221, 281, 0, '#14202b', '#ffe9a8'],
  ['HERON HILLS', -161, -281, 0, '#0d2b3a', '#7de8ff'], ['BEACH →', 101, 281, -Math.PI / 2, '#2b1408', '#ffb03a'],
  ['RING HIGHWAY', -341, 101, Math.PI / 2, '#101820', '#f7e26b'],
]) {
  const bg2 = new THREE.Group(); bg2.position.set(x, 0, z); scene.add(bg2); registerCull(bg2, x, z, 215);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 11, 8), poleMat);
  pole.position.y = 5.5; pole.castShadow = true; bg2.add(pole);
  const sign = textSign(txt, 15, 4.2, bg, fg, 92);
  sign.position.y = 12.6; sign.rotation.y = rot; bg2.add(sign);
}

// character palettes must exist before property builders spawn clerks (TDZ crash killed the module)
const skinTones = [0xc98d64, 0x8a5a3b, 0xf0c8a0, 0x6e4530, 0xe0aa7e];
const shirtCols = [0xff4fa3, 0x19b8d6, 0xffc53d, 0x2ecc71, 0xf2f2f2, 0xff6b4a, 0x7c4dff];

// ---------- properties: houses, stores, bank, dealership (oceanfront strip x~129) ----------
const HOUSES = [], STORES = [];
const DEALER = { x: 129, z: 108, door: new THREE.Vector3(113, 0, 108) };
const BANK = { name: 'Vice Bay Bank', x: 129, z: 42, door: new THREE.Vector3(114, 0, 42), payout: [1800, 3200], stars: 5, hold: 8, cooldownUntil: 0, marker: null };
function propertyMarker(x, z, color) { const m = makeMarker(color); m.position.set(x, 0, z); m.visible = true; return m; }
function buildHouse(x, z, price, name, color, faceWest = true) {
  const g = new THREE.Group();
  const wall = mat(color, 0.9), roofM = mat(pick([0x8a4a3a, 0x4a5568, 0x6e3a4a]), 0.95);
  g.add(box(15, 6.4, 13, wall, 0, 3.2, 0));
  const roof = extrudeProfile([[-8, 6.3], [0, 9.6], [8, 6.3], [8, 6.0], [-8, 6.0]], 14.4, roofM, 0.05);
  roof.rotation.y = 0; roof.position.set(0, 0, -7.2); g.add(roof);
  const fx = faceWest ? -7.56 : 7.56, sgn = faceWest ? -1 : 1;
  g.add(box(0.18, 3.6, 1.9, mat(0x3a2a1a, 0.8), fx, 1.8, 0)); // door
  const winMat = new THREE.MeshStandardMaterial({ color: 0xffe9a8, emissive: 0xffc53d, emissiveIntensity: 0.35 });
  for (const wz of [-4.2, 4.2]) for (const wy of [2.4, 4.9]) g.add(box(0.14, 1.7, 2.1, winMat, fx, wy, wz, false));
  g.add(box(3.4, 0.3, 6.5, mat(0xb7babd, 0.95), sgn * 9.2, 0.15, 0, false)); // porch/drive
  g.add(box(7, 4.6, 6.4, wall, 0, 2.3, 9.4)); // garage wing
  g.add(box(0.16, 3.4, 5.2, mat(0xd6dbe2, 0.7, 0.4), fx * 0.94, 1.7, 9.4));
  for (let i = 0; i < 4; i++) addPalm(x + rand(-11, 11), z + rand(-11, 11));
  const sign = textSign(`🏠 ${name} · $${price.toLocaleString()}`, 13, 2.2, '#0d2417', '#7dff8a', 62);
  sign.position.set(sgn * 9.5, 5.6, 0); sign.rotation.y = faceWest ? -Math.PI / 2 : Math.PI / 2; g.add(sign);
  g.position.set(x, 0.24, z); scene.add(g); registerCull(g, x, z, 245);
  addCollider(x, z, 15.4, 13.4); addCollider(x, z + 9.4, 7.4, 6.8);
  const idx = HOUSES.length;
  const house = { name, price, x, z, door: new THREE.Vector3(x + sgn * 11.5, 0, z), idx,
    marker: propertyMarker(x + sgn * 11.5, z, 0x2eff7a) };
  HOUSES.push(house); return house;
}
buildHouse(129, -122, 4500, 'Palm Villa', 0xf2e3c8);
buildHouse(129, -152, 7500, 'Ocean Mansion', 0xf7f0e0);
buildHouse(-166, 62, 3200, 'Sunset House', 0xf2c9b8, false);
buildHouse(-166, 112, 9800, 'Skyline Penthouse', 0xd9e6ea, false);
// outer-district properties (indices 4+; older saves keep their house numbers)
buildHouse(-318, -62, 2600, 'Palmetto Cottage', 0xcfe3d2, false);
buildHouse(129, 252, 6200, 'South Beach Villa', 0xf5e6b8);
buildHouse(-78, -318, 3800, 'Heron Hills Lodge', 0xd9e6ea, false);
// enterable interiors: store + bank are hollow shells with a real door gap.
// Walk in physically, or press F/E at the marker to step inside (fade). Inside,
// aim a gun at the clerk/tellers -> hands up, cash pays out over time.
const interiorGlass = new THREE.MeshPhysicalMaterial({ color: 0x9fd8ef, roughness: 0.08, metalness: 0.3,
  transparent: true, opacity: 0.3, envMapIntensity: 1.5 });
const ceilLightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6dd, emissiveIntensity: 1.6 });
function moneyBagMesh() {
  const g = new THREE.Group();
  const sack = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 10), mat(0x2e7d4f, 0.95));
  sack.scale.set(1, 1.15, 1); sack.position.y = 0.45; sack.castShadow = true; g.add(sack);
  const knot = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.34, 9), mat(0x256b42, 0.95));
  knot.position.y = 0.98; g.add(knot);
  const dollar = textSign('$', 0.55, 0.55, '#2e7d4f', '#eaffea', 150);
  dollar.position.set(0, 0.48, 0.43); g.add(dollar);
  g.visible = false; return g;
}
function buildStore(x, z, name, payout, stars, hold, signBg, signFg) {
  const g = new THREE.Group();
  const wallM = mat(0xe8dcc8, 0.9), innerM = mat(0xf3ead8, 0.92);
  // hollow shell (was a solid box): back/side walls, roof, glass front with door gap
  g.add(box(0.45, 7.5, 15, wallM, 9.8, 3.75, 0));                    // back (east)
  g.add(box(17, 7.5, 0.45, wallM, 1.5, 3.75, -7.3));                 // sides
  g.add(box(17, 7.5, 0.45, wallM, 1.5, 3.75, 7.3));
  g.add(box(18, 0.8, 16, mat(0x39424e, 0.85), 1.5, 7.9, 0));         // roof slab
  g.add(box(18.4, 0.5, 16.4, mat(0x2c333c, 0.85), 1.5, 7.35, 0, false)); // parapet band
  for (const sd of [-1, 1]) { // glass front segments, 3.2-wide door gap in the middle
    g.add(box(0.16, 4.6, 5.9, interiorGlass, -7.1, 2.5, sd * 4.55, false));
    g.add(box(0.3, 7.5, 0.5, wallM, -7.1, 3.75, sd * 7.3, false));   // corner posts
    g.add(box(0.24, 4.6, 0.24, mat(0x2c3138, 0.6, 0.5), -7.1, 2.5, sd * 1.7, false)); // door frame
  }
  g.add(box(0.3, 2.7, 15, wallM, -7.1, 6.15, 0, false));             // header above glass/door
  const doors = [-1, 1].map(sd => { // sliding doors (open when player is near)
    const d = box(0.1, 4.3, 1.55, interiorGlass, -7.05, 2.35, sd * 0.8, false);
    g.add(d); return { mesh: d, sd, closedZ: sd * 0.8 };
  });
  // interior: tile floor, ceiling + light panels, posters
  const floorTex = canvasTex(256, 256, (c2, w, h) => {
    c2.fillStyle = '#d8d2c4'; c2.fillRect(0, 0, w, h);
    for (let i = 0; i <= 4; i++) { c2.fillStyle = 'rgba(90,85,70,.55)';
      c2.fillRect(i * 64 - 1, 0, 3, h); c2.fillRect(0, i * 64 - 1, w, 3); }
    noiseOver(c2, w, h, 1600, 0.06);
  }, 6);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(16.8, 14.4),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.5, envMapIntensity: 0.5 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(1.5, 0.26, 0); floor.receiveShadow = true; g.add(floor);
  g.add(box(16.8, 0.18, 14.4, innerM, 1.5, 5.6, 0, false));          // ceiling
  for (let i = 0; i < 4; i++) g.add(box(3.4, 0.1, 1.1, ceilLightMat, -3.5 + i * 3.6, 5.48, 0, false));
  const poster = textSign('ICE COLD DRINKS', 4.6, 1.5, '#0d2b3a', '#7de8ff', 72);
  poster.position.set(1, 3.6, -7.02); g.add(poster);
  const poster2 = textSign('LOTTO · SNACKS · COFFEE', 5.2, 1.3, '#2b1408', '#ffb03a', 62);
  poster2.position.set(1, 3.6, 7.02); poster2.rotation.y = Math.PI; g.add(poster2);
  // counter + register + clerk (north side), money bag appears on the counter
  g.add(box(3.2, 1.15, 7.5, mat(0x8a5a34, 0.85), -4.6, 0.8, 2.5));
  g.add(box(3.5, 0.12, 7.8, mat(0xd8cfbc, 0.5), -4.6, 1.42, 2.5, false));
  g.add(box(0.9, 0.55, 0.9, mat(0x22262b, 0.6, 0.4), -4.9, 1.75, 1.2, false)); // register
  const regScreen = box(0.7, 0.5, 0.08, new THREE.MeshStandardMaterial({ color: 0x0d2b1a,
    emissive: 0x2eff7a, emissiveIntensity: 0.9 }), -5.15, 2.2, 1.2, false);
  regScreen.rotation.z = 0.3; g.add(regScreen);
  const bag = moneyBagMesh(); bag.position.set(-4.7, 1.48, 3.6); g.add(bag);
  const clerk = buildCharacter(0x2ecc71); clerk.group.position.set(-2.8, 0.24, 2.5);
  clerk.group.rotation.y = -Math.PI / 2; g.add(clerk.group);
  // shelf aisles with product rows + fridge wall at the back
  for (let i = 0; i < 3; i++) {
    const sx = 3.5 + i * 2.6;
    g.add(box(1.1, 3.4, 9, mat(0x2c4a63, 0.8), sx, 1.9, -1));
    for (let lvl = 0; lvl < 4; lvl++) for (const sd of [-1, 1])
      g.add(box(0.1, 0.52, 8.6, mat(pick([0xff4fa3, 0xffc53d, 0x2ecc71, 0x19b8d6, 0xff6b4a, 0xf2f2f2]), 0.75),
        sx + sd * 0.6, 0.85 + lvl * 0.78, -1, false));
  }
  for (let i = 0; i < 4; i++) { // drink fridges, glowing
    g.add(box(0.9, 4.2, 3.1, mat(0x39424e, 0.6, 0.4), 9.1, 2.3, -5.2 + i * 3.45));
    g.add(box(0.1, 3.6, 2.7, new THREE.MeshStandardMaterial({ color: 0xbfe9ff,
      emissive: 0x7de8ff, emissiveIntensity: 0.55, roughness: 0.2 }), 8.6, 2.3, -5.2 + i * 3.45, false));
  }
  const sign = textSign(name, 16, 3.1, signBg, signFg, 96);
  sign.position.set(-7.4, 8.9, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
  const dollar = textSign('$ ROB ME $', 8, 1.9, '#2b1408', '#ffd23f', 104);
  dollar.position.set(-7.4, 5.9, 0); dollar.rotation.y = -Math.PI / 2; g.add(dollar);
  g.position.set(x, 0.24, z); scene.add(g); registerCull(g, x, z, 245);
  addCollider(x + 9.8, z, 0.9, 15.2); addCollider(x + 1.5, z - 7.3, 17.2, 0.9);
  addCollider(x + 1.5, z + 7.3, 17.2, 0.9);
  addCollider(x - 7.1, z - 4.55, 0.6, 6.1); addCollider(x - 7.1, z + 4.55, 0.6, 6.1);
  addCollider(x - 4.6, z + 2.5, 3.4, 7.7);                            // counter
  for (let i = 0; i < 3; i++) addCollider(x + 3.5 + i * 2.6, z - 1, 1.5, 9.2); // shelves
  addCollider(x + 9.1, z, 1.4, 14.4);                                 // fridges
  const store = { name, kind: 'store', x, z, door: new THREE.Vector3(x - 11.5, 0, z), payout, stars, hold,
    cooldownUntil: 0, marker: propertyMarker(x - 11.5, z, 0xffd23f), clerk, clerks: [clerk], doors, bag,
    entry: new THREE.Vector3(x - 6.0, 0, z - 2.4), clerkPos: new THREE.Vector3(x - 2.8, 1.5, z + 2.5),
    insideRect: { minX: x - 7.2, maxX: x + 10, minZ: z - 7.4, maxZ: z + 7.4 } };
  STORES.push(store); return store;
}
buildStore(129, -18, '24/7 STORE', [450, 850], 3, 4, '#0d2b3a', '#7de8ff');
buildStore(129, -78, 'LIQUOR & SNACKS', [600, 1100], 3, 4.5, '#2b0d2b', '#ff7ac0');
buildStore(-249, 62, 'SUBURB MART', [500, 950], 3, 4.5, '#0d2417', '#7dff8a'); // Palmetto
buildStore(129, 192, 'BEACH SUPPLY', [550, 1000], 3, 4.5, '#2b1408', '#ffb03a'); // south beach
{ // bank — hollow, columned, enterable: teller counter, vault, queue ropes
  const g = new THREE.Group(), x = BANK.x, z = BANK.z;
  const wallM = mat(0xe6ddc8, 0.85), innerM = mat(0xf0e8d8, 0.9);
  g.add(box(0.5, 11, 19, wallM, 11.2, 5.5, 0));                       // back wall
  g.add(box(20, 11, 0.5, wallM, 1.6, 5.5, -9.3));                    // sides
  g.add(box(20, 11, 0.5, wallM, 1.6, 5.5, 9.3));
  g.add(box(21.5, 1.1, 21, mat(0xb8a888, 0.9), 1.6, 11.5, 0));       // roof
  g.add(box(22, 0.55, 21.5, mat(0x9a8a68, 0.9), 1.6, 10.75, 0, false)); // cornice
  for (const sd of [-1, 1]) { // front wall + tall windows, door gap in the middle
    g.add(box(0.45, 11, 7.1, wallM, -8.4, 5.5, sd * 5.75));
    for (let i = 0; i < 3; i++)
      g.add(box(0.14, 6.4, 1.7, interiorGlass, -8.62, 4.6, sd * (3.4 + i * 2.3), false));
  }
  g.add(box(0.45, 4.6, 4.4, wallM, -8.4, 8.7, 0, false));            // header over door
  for (let i = -3; i <= 3; i++) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 10, 14), mat(0xf4f1e8, 0.8));
    col.position.set(-9.8, 5, i * 2.9); col.castShadow = true; g.add(col);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.7, 0.5, 14), mat(0xb8a888, 0.85));
    cap.position.set(-9.8, 10.1, i * 2.9); g.add(cap);
  }
  const doors = [-1, 1].map(sd => {
    const d = box(0.1, 4.6, 1.9, interiorGlass, -8.35, 2.5, sd * 1.0, false);
    g.add(d); return { mesh: d, sd, closedZ: sd * 1.0 };
  });
  // interior: marble floor, red carpet, coffered ceiling lights
  const marbleTex = canvasTex(256, 256, (c2, w, h) => {
    c2.fillStyle = '#e8e2d4'; c2.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) { c2.strokeStyle = `rgba(150,140,120,${rand(0.12, 0.3)})`;
      c2.lineWidth = rand(1, 2.4); c2.beginPath();
      let px = rand(0, w), py = rand(0, h); c2.moveTo(px, py);
      for (let j = 0; j < 4; j++) { px += rand(-50, 50); py += rand(-50, 50); c2.lineTo(px, py); } c2.stroke(); }
    c2.fillStyle = 'rgba(120,110,90,.6)';
    for (let i = 0; i <= 2; i++) { c2.fillRect(i * 128 - 1, 0, 3, h); c2.fillRect(0, i * 128 - 1, w, 3); }
  }, 5);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(19.6, 18.2),
    new THREE.MeshStandardMaterial({ map: marbleTex, roughness: 0.32, envMapIntensity: 0.7 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(1.6, 0.26, 0); floor.receiveShadow = true; g.add(floor);
  g.add(box(15, 0.06, 3.4, mat(0x8a1626, 0.98), -0.5, 0.3, 0, false)); // carpet runner
  g.add(box(19.6, 0.2, 18.2, innerM, 1.6, 8.6, 0, false));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    g.add(box(3.2, 0.1, 2.2, ceilLightMat, -4.5 + i * 5.5, 8.46, -5.5 + j * 5.5, false));
  // teller counter row + glass screens + monitors + 3 tellers
  g.add(box(1.3, 1.25, 13, mat(0x5d4c39, 0.7), 2.2, 0.85, 0));
  g.add(box(1.7, 0.12, 13.4, mat(0xd8cfbc, 0.4), 2.2, 1.52, 0, false));
  const tellers = [];
  for (const tz of [-4.2, 0, 4.2]) {
    g.add(box(0.08, 1.15, 3.4, interiorGlass, 2.05, 2.15, tz, false));
    g.add(box(0.55, 0.42, 0.08, new THREE.MeshStandardMaterial({ color: 0x0d1a2b,
      emissive: 0x7de8ff, emissiveIntensity: 0.7 }), 2.75, 1.95, tz + 0.7, false));
    const teller = buildCharacter(0x2456a6);
    teller.group.position.set(3.9, 0.24, tz); teller.group.rotation.y = -Math.PI / 2;
    g.add(teller.group); tellers.push(teller);
  }
  const bag = moneyBagMesh(); bag.position.set(2.2, 1.58, 0.9); bag.scale.setScalar(1.5); g.add(bag);
  // vault: big round door on the back wall with spokes + gold glow inside rim
  const vault = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 0.7, 30), mat(0x8a939e, 0.3, 0.92));
  vault.rotation.z = Math.PI / 2; vault.position.set(10.7, 3.2, 0); vault.castShadow = true; g.add(vault);
  const vaultRing = new THREE.Mesh(new THREE.TorusGeometry(2.85, 0.22, 10, 36), mat(0xd8a83a, 0.32, 0.9));
  vaultRing.rotation.y = Math.PI / 2; vaultRing.position.set(10.55, 3.2, 0); g.add(vaultRing);
  for (let i = 0; i < 4; i++) {
    const spoke = box(0.12, 3.6, 0.3, mat(0x5a626c, 0.4, 0.85), 10.28, 3.2, 0, false);
    spoke.rotation.x = i * Math.PI / 4; g.add(spoke);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.5, 16), mat(0xd8a83a, 0.3, 0.9));
  hub.rotation.z = Math.PI / 2; hub.position.set(10.2, 3.2, 0); g.add(hub);
  const vaultSign = textSign('VAULT', 4.4, 1.1, '#101820', '#ffd23f', 92);
  vaultSign.position.set(10.9, 6.9, 0); vaultSign.rotation.y = -Math.PI / 2; g.add(vaultSign);
  // queue rope posts + plants + benches
  for (const qz of [-3.4, 3.4]) for (const qx of [-2.5, 0.5]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 1.05, 9), mat(0xd8a83a, 0.3, 0.9));
    post.position.set(qx, 0.78, qz); g.add(post);
  }
  for (const qz of [-3.4, 3.4]) g.add(box(3.1, 0.09, 0.09, mat(0x8a1626, 0.9), -1, 1.24, qz, false));
  for (const [px, pz] of [[-6.5, -7.6], [-6.5, 7.6], [8.5, -7.6], [8.5, 7.6]]) {
    g.add(box(1.5, 0.85, 1.5, mat(0x8d8578, 0.9), px, 0.68, pz));
    const shrub = new THREE.Mesh(shrubGeo, shrubMat);
    shrub.scale.set(1.7, 1.5, 1.7); shrub.position.set(px, 1.75, pz); shrub.castShadow = true; g.add(shrub);
  }
  const sign = textSign('🏦 VICE BAY BANK', 18, 3.4, '#101820', '#ffd23f', 92);
  sign.position.set(-10.1, 12.9, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
  g.position.set(x, 0.24, z); scene.add(g); registerCull(g, x, z, 245);
  addCollider(x + 11.2, z, 1, 19.2); addCollider(x + 1.6, z - 9.3, 20.4, 1);
  addCollider(x + 1.6, z + 9.3, 20.4, 1);
  addCollider(x - 8.4, z - 5.75, 0.8, 7.3); addCollider(x - 8.4, z + 5.75, 0.8, 7.3);
  addCollider(x + 2.2, z, 1.7, 13.4);                                 // teller counter
  addCollider(x - 9.8, z - 8.7, 1.6, 1.8); addCollider(x - 9.8, z + 8.7, 1.6, 1.8);
  BANK.kind = 'bank'; BANK.clerk = tellers[1]; BANK.clerks = tellers; BANK.doors = doors; BANK.bag = bag;
  BANK.entry = new THREE.Vector3(x - 6.2, 0, z);
  BANK.clerkPos = new THREE.Vector3(x + 3.9, 1.5, z);
  BANK.insideRect = { minX: x - 8.6, maxX: x + 11.4, minZ: z - 9.4, maxZ: z + 9.4 };
  BANK.marker = propertyMarker(BANK.door.x, BANK.door.z, 0xffd23f);
}
{ // dealership — glass showroom + lot of supercars
  const g = new THREE.Group();
  g.add(box(20, 1.0, 30, mat(0x2c3138, 0.9), 0, 0.5, 0, false)); // lot slab
  const glassM = new THREE.MeshPhysicalMaterial({ color: 0x9fd8ef, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.38, envMapIntensity: 1.6 });
  g.add(box(13, 6.5, 24, glassM, 5.5, 4.2, 0, false));
  g.add(box(14, 0.8, 25, mat(0x161a20, 0.7), 5.5, 7.8, 0));
  g.add(box(13.4, 0.5, 24.4, mat(0xff4fa3, 0.6), 5.5, 7.25, 0, false));
  const sign = textSign('🏎 VICE BAY MOTORS', 19, 3.4, '#101820', '#ff7ac0', 88);
  sign.position.set(-1.6, 9.6, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
  g.position.set(DEALER.x, 0.24, DEALER.z); scene.add(g); registerCull(g, DEALER.x, DEALER.z, 245);
  addCollider(DEALER.x + 5.5, DEALER.z - 12.2, 13.4, 1.2); addCollider(DEALER.x + 5.5, DEALER.z + 12.2, 13.4, 1.2);
  addCollider(DEALER.x + 12.2, DEALER.z, 1.2, 24.4);
  DEALER.marker = propertyMarker(DEALER.door.x, DEALER.door.z, 0xff4fa3);
}

buildPalms(); // all palm spots recorded by now (parks, roadsides, beach, houses)

// ---------- character ----------
function capGeo(r, len) {
  const k = r + '|' + len; let g = _capGeoCache.get(k);
  if (!g) { g = new THREE.CapsuleGeometry(r, len, 5, 10); _capGeoCache.set(k, g); } return g;
}
function sphGeo(r) {
  let g = _sphGeoCache.get(r);
  if (!g) { g = new THREE.SphereGeometry(r, 14, 10); _sphGeoCache.set(r, g); } return g;
}
function buildCharacter(shirtColor, skinColor) {
  const g = new THREE.Group();
  const skin = mat(skinColor ?? pick(skinTones), 0.68), shirt = mat(shirtColor ?? pick(shirtCols), 0.86);
  const pants = mat(pick([0x243b5c, 0x2c3138, 0x5d4c39, 0x314f46]), 0.9);
  const shoeM = mat(pick([0xf2f2f2, 0x22262b, 0xd7263d]), 0.62);
  const hairM = mat(pick([0x17110d, 0x2b1d13, 0x4a3220, 0x111820]), 0.92);
  const capsule = (r, len, material, x, y, z = 0) => {
    const m = new THREE.Mesh(capGeo(r, len), material);
    m.position.set(x, y, z); m.castShadow = true; return m;
  };
  // legs / shoes (total height ~1.95 before group scale)
  function limb(r, len, material, x, y) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    pivot.add(capsule(r, len, material, 0, -len / 2 - r * 0.35)); g.add(pivot); return pivot;
  }
  const legL = limb(0.145, 0.58, pants, -0.19, 0.98), legR = limb(0.145, 0.58, pants, 0.19, 0.98);
  for (const leg of [legL, legR]) {
    leg.add(box(0.25, 0.14, 0.46, shoeM, 0, -0.93, 0.1));
    leg.add(box(0.27, 0.055, 0.5, mat(0xffffff, 0.7), 0, -1.0, 0.1, false)); // sole
  }
  const hips = capsule(0.27, 0.24, pants, 0, 1.02); hips.scale.set(1.18, 0.72, 0.78); g.add(hips);
  // upper body pivots at the hips (lean / aim twist / sprint lean live here)
  const upper = new THREE.Group(); upper.position.y = 1.02; g.add(upper);
  const torso = capsule(0.34, 0.48, shirt, 0, 0.4); torso.scale.set(1.08, 1, 0.72); upper.add(torso);
  const chest = capsule(0.32, 0.3, shirt, 0, 0.6); chest.scale.set(1.22, 0.78, 0.76); upper.add(chest);
  upper.add(box(0.62, 0.11, 0.4, mat(0x1d2229, 0.75), 0, 0.06, 0, false));
  upper.add(box(0.18, 0.09, 0.035, mat(0xd8a83a, 0.35, 0.8), 0, 0.06, 0.215, false));
  upper.add(box(0.035, 0.62, 0.025, mat(0xffffff, 0.7), 0, 0.46, 0.275, false)); // zipper
  // head pivots at the neck so it can look along the aim
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.24, 10), skin);
  neck.position.y = 0.84; neck.castShadow = true; upper.add(neck);
  const head = new THREE.Group(); head.position.y = 0.86; upper.add(head);
  const skull = new THREE.Mesh(sphGeo(0.27), skin);
  skull.scale.set(0.88, 1.08, 0.94); skull.position.y = 0.24; skull.castShadow = true; head.add(skull);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.285, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.48), hairM);
  hair.scale.set(0.92, 1.02, 0.98); hair.position.set(0, 0.3, -0.025); hair.rotation.x = -0.18;
  hair.castShadow = true; head.add(hair);
  head.add(box(0.42, 0.1, 0.28, hairM, 0, 0.46, -0.08, false));
  for (const sd of [-1, 1]) {
    const ear = new THREE.Mesh(sphGeo(0.065), skin);
    ear.scale.set(0.55, 1, 0.75); ear.position.set(sd * 0.24, 0.23, 0); head.add(ear);
    const eye = new THREE.Mesh(sphGeo(0.032), mat(0x11151b, 0.35));
    eye.position.set(sd * 0.09, 0.28, 0.235); head.add(eye);
    const brow = box(0.11, 0.025, 0.025, hairM, sd * 0.09, 0.355, 0.245, false);
    brow.rotation.z = sd * -0.08; head.add(brow);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.13, 8), skin);
  nose.rotation.x = Math.PI / 2; nose.position.set(0, 0.2, 0.27); head.add(nose);
  head.add(box(0.13, 0.025, 0.02, mat(0x7a4038, 0.8), 0, 0.1, 0.245, false));
  // arms: shoulder pivot -> upper arm -> ELBOW pivot -> forearm + hand (two-handed grips need elbows)
  function arm(sd) {
    const shoulder = new THREE.Group(); shoulder.position.set(sd * 0.46, 0.7, 0);
    shoulder.add(capsule(0.125, 0.3, shirt, 0, -0.24));
    const elbow = new THREE.Group(); elbow.position.y = -0.5; shoulder.add(elbow);
    const elbowBall = new THREE.Mesh(sphGeo(0.115), skin); elbow.add(elbowBall);
    elbow.add(capsule(0.105, 0.3, skin, 0, -0.2));
    const hand = new THREE.Mesh(sphGeo(0.13), skin);
    hand.scale.set(0.82, 1.05, 0.9); hand.position.set(0, -0.48, 0.02); hand.castShadow = true; elbow.add(hand);
    shoulder.rotation.z = sd * 0.08; elbow.rotation.x = -0.3;
    upper.add(shoulder);
    return { shoulder, elbow };
  }
  const aL = arm(-1), aR = arm(1);
  // gun rides in the right hand (forearm space); posePlayer() pitches it along the aim.
  // rotation.x ~ +PI/2 is what makes the barrel point FORWARD when the arm is raised
  // (the old ~0 value pointed the barrel at the sky -- the "gun hold wrong" bug).
  const gun = new THREE.Group(); gun.position.set(0, -0.48, 0.04); gun.rotation.x = 1.45;
  gun.visible = false; aR.elbow.add(gun);
  g.scale.setScalar(1.08);
  return { group: g, upper, head, armL: aL.shoulder, armR: aR.shoulder,
           foreL: aL.elbow, foreR: aR.elbow, legL, legR, torso, gun };
}
function buildGunModel(id) {
  // detailed viewmodel-ish gun: slide, barrel, sights, engraved two-tone grip (pic-4 vibe)
  const g = new THREE.Group();
  const steel = mat(0x2a2f36, 0.32, 0.9), chrome = mat(0xc9d2dc, 0.22, 0.95);
  const gripM = new THREE.MeshStandardMaterial({ color: id === 'pistol' ? 0x7a1030 : 0x1c2026, roughness: 0.55, metalness: 0.35 });
  const gold = mat(0xd8a83a, 0.3, 0.9);
  if (id === 'bat') {
    const bat = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.075, 0.95, 12), mat(0xb07a44, 0.8));
    bat.rotation.x = Math.PI / 2.4; bat.position.set(0, 0.12, 0.3); bat.castShadow = true; g.add(bat);
    g.add(box(0.09, 0.09, 0.22, mat(0x14181d, 0.8), 0, -0.05, -0.02));
    return { group: g, slide: null, muzzle: new THREE.Object3D() };
  }
  const long = id === 'rifle' ? 1.05 : id === 'smg' ? 0.72 : 0.42;
  const slide = new THREE.Group(); g.add(slide);
  slide.add(box(0.075, 0.11, long, id === 'pistol' ? chrome : steel, 0, 0.1, long / 2 - 0.08));
  slide.add(box(0.05, 0.05, long * 0.92, gold, 0, 0.165, long / 2 - 0.08, false)); // engraved top line
  for (let i = 0; i < 5; i++) slide.add(box(0.085, 0.09, 0.025, steel, 0, 0.1, -0.02 + i * 0.045, false)); // serrations
  slide.add(box(0.03, 0.07, 0.03, steel, 0, 0.19, long - 0.12, false)); // front sight
  slide.add(box(0.07, 0.06, 0.04, steel, 0, 0.185, -0.06, false));      // rear sight
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.16, 12), steel);
  barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.1, long + 0.02); slide.add(barrel);
  g.add(box(0.07, 0.09, long * 0.8, steel, 0, 0.015, long * 0.32)); // frame/rail
  const grip = box(0.075, 0.34, 0.13, gripM, 0, -0.14, -0.03); grip.rotation.x = 0.32; g.add(grip);
  const panel = box(0.085, 0.24, 0.1, gold, 0, -0.13, -0.045, false); panel.rotation.x = 0.32; g.add(panel); // engraved panel
  const trigger = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.016, 8, 16, Math.PI), steel);
  trigger.position.set(0, -0.045, 0.1); trigger.rotation.y = Math.PI / 2; g.add(trigger);
  if (id !== 'pistol') {
    const mag = box(0.06, 0.42, 0.1, steel, 0, -0.22, 0.22); mag.rotation.x = id === 'rifle' ? 0.35 : 0.12; g.add(mag);
    g.add(box(0.06, 0.16, 0.34, steel, 0, 0.02, -0.28)); // stock
    g.add(box(0.05, 0.2, 0.06, steel, 0, -0.12, long * 0.62)); // foregrip
    if (id === 'rifle') { const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.3, 12), steel);
      scope.rotation.x = Math.PI / 2; scope.position.set(0, 0.24, 0.25); g.add(scope); }
  }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.1, long + 0.12); g.add(muzzle);
  const flash = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.42, 8),
    new THREE.MeshBasicMaterial({ color: 0xffc53d, transparent: true, opacity: 0 }));
  flash.rotation.x = Math.PI / 2; flash.position.copy(muzzle.position); g.add(flash);
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return { group: g, slide, muzzle, flash };
}
let playerGun = null, gunKick = 0, slideAnim = 0; // aiming/mouseDown declared at top (TDZ)
function equipWeaponVisual() {
  if (playerGun) player.gun.remove(playerGun.group);
  const w = curWeapon();
  playerGun = w.id === 'fists' ? null : buildGunModel(w.id);
  if (playerGun) player.gun.add(playerGun.group);
  player.gun.visible = !!playerGun;
  switchTimer = 0.35; // raise animation in posePlayer
}
function animateWalk(c, phase, amount, arms = true) {
  const swing = Math.sin(phase) * 0.75 * amount;
  c.legL.rotation.x = swing; c.legR.rotation.x = -swing;
  if (arms) {
    c.armL.rotation.x = -swing * 0.85; c.armR.rotation.x = swing * 0.85;
    if (c.foreL) { c.foreL.rotation.x = -0.35 - Math.max(0, swing) * 0.3;
                   c.foreR.rotation.x = -0.35 - Math.max(0, -swing) * 0.3; }
  }
}
// GTA-style gun/upper-body posing for the player. Shoulder x=-PI/2 = arm straight
// forward; elbow x negative bends the forearm forward/up. The gun's world pitch is
// solved from the camera aim so the barrel tracks the crosshair, whatever the blend.
function posePlayer(dt) {
  reloadTimer = Math.max(0, reloadTimer - dt);
  switchTimer = Math.max(0, switchTimer - dt);
  fireFaceTimer = Math.max(0, fireFaceTimer - dt);
  landDip = Math.max(0, landDip - dt * 3.2);
  const w = curWeapon(), long = w.id === 'smg' || w.id === 'rifle';
  const raise = Math.max(aimBlend, fireFaceTimer > 0 && !w.melee ? 0.78 : 0);
  const speed = player.speed, moving = speed > 0.4;
  const sprinting = moving && speed > 6.2 && aimBlend < 0.3;
  const swing = Math.sin(player.walkPhase) * clamp(speed / 6, 0, 1.25);
  // idle / low-ready carry
  let rX = -0.52, rZ = -0.14, rE = -0.82;
  let lX = long ? -0.46 : -0.1 - swing * 0.55, lZ = long ? 0.52 : 0.1, lE = long ? -0.95 : -0.38;
  if (moving && !long) rX = -0.42 + swing * 0.3;
  if (sprinting) { rX = -0.78 + swing * 0.42; rE = -1.05; if (!long) { lX = -0.3 - swing * 0.8; lE = -0.85; } }
  if (w.id === 'fists') { rX = swing * 0.6; rZ = -0.1; rE = -0.45; lX = -swing * 0.6; lZ = 0.1; lE = -0.45; }
  if (w.id === 'bat') { rX = -0.68; rZ = -0.22; rE = -1.18; }
  // aim pose: two-handed grip, right hand on grip, left hand under forend/supporting
  const aimPose = w.id === 'fists'
    ? { rX: -0.95, rZ: -0.26, rE: -1.28, lX: -0.95, lZ: 0.26, lE: -1.38 }
    : w.id === 'bat'
    ? { rX: -1.55, rZ: -0.3, rE: -0.72, lX: -0.5, lZ: 0.3, lE: -0.9 }
    : long
    ? { rX: -1.0, rZ: -0.34, rE: -0.64, lX: -1.16, lZ: 0.58, lE: -0.44 }
    : { rX: -1.02, rZ: -0.34, rE: -0.62, lX: -0.98, lZ: 0.56, lE: -0.66 };
  rX = lerp(rX, aimPose.rX, raise); rZ = lerp(rZ, aimPose.rZ, raise); rE = lerp(rE, aimPose.rE, raise);
  lX = lerp(lX, aimPose.lX, raise); lZ = lerp(lZ, aimPose.lZ, raise); lE = lerp(lE, aimPose.lE, raise);
  // gun world pitch: tracks aim when raised, muzzle-down low-ready when carried
  let gunWorldX = w.id === 'bat' ? -0.85 : lerp(0.62, clamp(camPitch, -0.45, 1.15) * 0.92, raise);
  let gunRoll = 0;
  if (reloadTimer > 0) { // mag change: gun tilts, left hand drops to the magwell
    const ph = Math.sin((0.9 - reloadTimer) / 0.9 * Math.PI);
    lX = lerp(lX, -0.55, ph); lZ = lerp(lZ, 0.38, ph); lE = lerp(lE, -1.5, ph);
    gunRoll += ph * 0.55; gunWorldX += ph * 0.45; rX += ph * 0.22;
  }
  if (switchTimer > 0) { const dip = Math.sin((0.35 - switchTimer) / 0.35 * Math.PI);
    rX += dip * 0.85; lX += dip * 0.45; }
  if (w.melee && gunKick > 0) rX -= gunKick * (w.id === 'bat' ? 1.7 : 1.1); // swing chop
  gunWorldX -= gunKick * 0.2; rE += gunKick * 0.14; // recoil: muzzle climbs, elbow absorbs
  const rate = raise > 0.4 ? 17 : 11, k = damp(rate, dt);
  const ap = (obj, axis, target) => { obj.rotation[axis] += (target - obj.rotation[axis]) * k; };
  ap(player.armR, 'x', rX); ap(player.armR, 'z', rZ); ap(player.foreR, 'x', rE);
  ap(player.armL, 'x', lX); ap(player.armL, 'z', lZ); ap(player.foreL, 'x', lE);
  // solve gun local pitch so world pitch == gunWorldX (upper lean + shoulder + elbow)
  const gunLocalX = gunWorldX - (player.upper.rotation.x + player.armR.rotation.x + player.foreR.rotation.x);
  player.gun.rotation.x += (gunLocalX - player.gun.rotation.x) * damp(22, dt);
  player.gun.rotation.z += (gunRoll - player.gun.rotation.z) * k;
  player.gun.position.y = -0.48 + gunKick * 0.055 * raise; // recoil kick back into the hand
  // upper body: aim twist (left shoulder forward), sprint/air lean, landing dip
  ap(player.upper, 'y', raise * 0.2 + (moving && raise < 0.3 ? swing * 0.1 : 0));
  ap(player.upper, 'x', (sprinting ? 0.15 : raise * 0.05) + (player.grounded ? 0 : 0.07) + landDip * 0.16);
  ap(player.head, 'x', clamp((camPitch - 0.28) * 0.75, -0.38, 0.55) * raise + (sprinting ? 0.06 : 0));
}
const player = {
  ...buildCharacter(0x147d8a, 0xc98d64),
  pos: new THREE.Vector3(-30, 0, 38), heading: Math.PI, speed: 0, walkPhase: 0, inCar: null, aiming: false,
  velX: 0, velZ: 0, vy: 0, grounded: true, crouching: false, vault: null, ragdollT: 0,
  emote: null, emoteT: 0, kickT: 0, hitAt: 0,
};
scene.add(player.group);
equipWeaponVisual();

// ---------- cars ----------
const carColors = [0xd7263d, 0x1b9bc4, 0xffc53d, 0x7c4dff, 0x2ecc71, 0xf2f2f2, 0x22262b, 0xff7a3f, 0xff4fa3, 0x3fd0c9, 0x2456a6, 0x9aa1a8];
const CAR_SPECS = {
  sedan:    { top: 42, accel: 20, label: 'Sedan' },
  suv:      { top: 40, accel: 18, label: 'SUV' },
  truck:    { top: 38, accel: 17, label: 'Truck' },
  sport:    { top: 54, accel: 27, label: 'Sports coupe' },
  muscle:   { top: 52, accel: 29, label: 'Muscle car' },
  supercar: { top: 66, accel: 36, label: 'Supercar' },
};
function extrudeProfile(points, width, material, bevel = 0.09) {
  const cacheKey = width + '|' + bevel + '|' + points.flat().join(',');
  const cached = _extrudeCache.get(cacheKey);
  if (cached) {
    const m = new THREE.Mesh(cached, material);
    m.rotation.y = -Math.PI / 2; m.position.x = width / 2 - bevel;
    m.castShadow = true; m.receiveShadow = true; return m;
  }
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i], [px, py] = points[i - 1];
    // quadratic through midpoints = smooth sculpted silhouette, not boxy
    shape.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
  }
  shape.lineTo(points[points.length - 1][0], points[points.length - 1][1]);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: width - bevel * 2, bevelEnabled: true,
    bevelThickness: bevel, bevelSize: bevel * 0.85, bevelSegments: 3, curveSegments: 10 });
  _extrudeCache.set(cacheKey, geo);
  const m = new THREE.Mesh(geo, material);
  m.rotation.y = -Math.PI / 2;              // shape +x (nose) -> world +z, extrusion -> width
  m.position.x = width / 2 - bevel;
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
// shared car materials/geometries (paint is the only per-car material)
const carDarkMat = mat(0x11151b, 0.55, 0.35), carChromeMat = mat(0xd6dbe2, 0.18, 0.95);
const carGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x10222e, roughness: 0.06, metalness: 0.4,
  clearcoat: 1, envMapIntensity: 2.0 });
const carHeadMat = new THREE.MeshStandardMaterial({ color: 0xeaf6ff, emissive: 0xcfe8ff, emissiveIntensity: 2.0 });
const carTailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xdd1111, emissiveIntensity: 1.7 });
const tyreGeoShared = new THREE.TorusGeometry(0.34, 0.14, 10, 22);
const rimGeoShared = new THREE.CylinderGeometry(0.3, 0.3, 0.3, 14);
const tyreMatShared = mat(0x0c0e11, 0.92), rimMatShared = mat(0x22262c, 0.35, 0.8);
const hubCapMat = mat(0xff4fa3, 0.4, 0.6);
const hubCapGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.38, 10);
// ONE shared headlight spotlight follows the player's car. (35 per-car SpotLights
// made every fragment evaluate 35 spotlights -- a huge hidden GPU cost.)
const headlight = new THREE.SpotLight(0xffeec0, 0, 65, 0.52, 0.55, 1.1);
scene.add(headlight, headlight.target);
function buildCar(color, kind = 'sedan') {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, metalness: 0.25,
    clearcoat: 1, clearcoatRoughness: 0.12, envMapIntensity: 1.7 });
  const dark = carDarkMat, glass = carGlassMat, chrome = carChromeMat;
  const suv = kind === 'suv', truck = kind === 'truck', super_ = kind === 'supercar', sport = kind === 'sport' || super_, muscle = kind === 'muscle';
  const W = super_ ? 2.14 : suv || truck ? 2.08 : 1.98;
  // sculpted body silhouette per class (side profile, nose +x)
  const bodyPts = super_ ? [[-2.45,0.34],[-2.5,0.72],[-2.1,0.86],[-0.9,0.92],[0.7,0.82],[1.9,0.62],[2.55,0.42],[2.6,0.3],[1.8,0.24],[-1.8,0.24],[-2.45,0.34]]
    : sport ? [[-2.4,0.36],[-2.45,0.8],[-1.7,0.94],[-0.2,0.96],[1.2,0.86],[2.25,0.64],[2.55,0.44],[2.5,0.3],[1.7,0.25],[-1.7,0.25],[-2.4,0.36]]
    : muscle ? [[-2.5,0.38],[-2.55,0.92],[-1.6,1.0],[0.2,1.0],[1.5,0.94],[2.45,0.82],[2.6,0.5],[2.5,0.3],[1.7,0.26],[-1.8,0.26],[-2.5,0.38]]
    : suv ? [[-2.4,0.4],[-2.45,1.05],[-1.8,1.18],[1.4,1.14],[2.3,0.92],[2.55,0.55],[2.45,0.32],[1.7,0.28],[-1.7,0.28],[-2.4,0.4]]
    : truck ? [[-2.55,0.4],[-2.6,1.02],[-0.4,1.05],[0.5,1.0],[1.8,0.92],[2.5,0.72],[2.6,0.42],[2.45,0.3],[1.7,0.27],[-1.8,0.27],[-2.55,0.4]]
    : [[-2.42,0.36],[-2.48,0.84],[-1.6,0.96],[0.4,0.95],[1.7,0.84],[2.42,0.62],[2.56,0.42],[2.46,0.3],[1.7,0.25],[-1.7,0.25],[-2.42,0.36]];
  g.add(extrudeProfile(bodyPts, W, paint, super_ ? 0.13 : 0.1));
  // glasshouse (teardrop cabin)
  const cabPts = super_ ? [[-1.55,0.88],[-1.15,1.22],[-0.2,1.3],[0.75,1.08],[1.25,0.86],[-1.55,0.88]]
    : sport ? [[-1.5,0.92],[-1.05,1.34],[0.05,1.42],[0.95,1.16],[1.35,0.92],[-1.5,0.92]]
    : muscle ? [[-1.35,0.98],[-0.95,1.42],[0.25,1.46],[0.95,1.18],[1.25,0.98],[-1.35,0.98]]
    : suv ? [[-2.05,1.1],[-1.85,1.78],[0.75,1.84],[1.55,1.3],[1.8,1.08],[-2.05,1.1]]
    : truck ? [[-0.35,1.02],[-0.15,1.66],[0.95,1.7],[1.55,1.18],[1.7,1.0],[-0.35,1.02]]
    : [[-1.45,0.92],[-1.0,1.42],[0.3,1.46],[1.15,1.14],[1.45,0.92],[-1.45,0.92]];
  g.add(extrudeProfile(cabPts, W * 0.82, glass, 0.07));
  if (truck) { g.add(box(1.8, 0.5, 2.0, paint, 0, 1.12, -1.5)); g.add(box(1.58, 0.12, 1.8, dark, 0, 1.4, -1.5, false)); }
  // details: splitter, diffuser, vents, stripes, exhausts
  g.add(box(W * 0.96, 0.14, 0.55, dark, 0, 0.3, 2.48));
  g.add(box(W * 0.92, 0.3, 0.3, dark, 0, 0.42, -2.5));
  for (const sd of [-1, 1]) {
    g.add(box(0.06, 0.3, 1.05, dark, sd * (W / 2 + 0.015), super_ ? 0.62 : 0.72, -0.55, false)); // side intake
    g.add(box(0.05, 0.07, 0.52, chrome, sd * (W / 2 + 0.02), 0.94, 0.18, false));               // handle
    const mirror = box(0.34, 0.16, 0.2, paint, sd * (W / 2 + 0.17), super_ ? 1.08 : 1.24, 0.95);
    g.add(mirror);
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 0.34, 12), chrome);
    ex.rotation.x = Math.PI / 2; ex.position.set(sd * 0.62, 0.34, -2.68); g.add(ex);
    if (muscle || super_) g.add(box(0.3, 0.045, 3.6, mat(0x14181d, 0.4, 0.4), sd * 0.34, super_ ? 0.94 : 1.02, 0.15, false)); // racing stripes
  }
  if (sport || muscle) { // wing spoiler on uprights
    for (const sd of [-1, 1]) g.add(box(0.09, 0.42, 0.34, dark, sd * 0.72, 1.06, -2.38));
    const wing = box(W * 0.98, 0.07, 0.52, dark, 0, 1.3, -2.42); wing.rotation.x = 0.14; g.add(wing);
  }
  if (super_) g.add(box(0.9, 0.1, 0.7, dark, 0, 0.98, -1.75, false)); // engine cover vent
  const headMat = carHeadMat, tailMat = carTailMat;
  for (const sd of [-1, 1]) {
    const hl = box(super_ ? 0.62 : 0.46, 0.14, 0.1, headMat, sd * 0.66, super_ ? 0.62 : 0.74, 2.56, false);
    hl.rotation.y = -sd * 0.32; g.add(hl);
    const tl = box(0.56, 0.13, 0.09, tailMat, sd * 0.62, super_ ? 0.78 : 0.86, -2.56, false);
    tl.rotation.y = sd * 0.2; g.add(tl);
  }
  g.add(box(W * 0.7, 0.16, 0.07, dark, 0, 0.5, 2.62, false)); // grille
  // wheels: torus tyre, rim barrel, crossed spokes, hub cap (shared geo/mat)
  const wheels = [];
  for (const [x, z, front] of [[-W/2+0.08, 1.62, 1], [W/2-0.08, 1.62, 1], [-W/2+0.08, -1.62, 0], [W/2-0.08, -1.62, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.46, z);
    const spinG = new THREE.Group(); pivot.add(spinG);
    const tyre = new THREE.Mesh(tyreGeoShared, tyreMatShared);
    tyre.rotation.y = Math.PI / 2; tyre.castShadow = true; spinG.add(tyre);
    const rim = new THREE.Mesh(rimGeoShared, rimMatShared);
    rim.rotation.z = Math.PI / 2; spinG.add(rim);
    spinG.add(box(0.36, 0.52, 0.1, chrome, 0, 0, 0, false));
    const spoke2 = box(0.36, 0.52, 0.1, chrome, 0, 0, 0, false);
    spoke2.rotation.x = Math.PI / 2; spinG.add(spoke2);
    const cap = new THREE.Mesh(hubCapGeo, hubCapMat);
    cap.rotation.z = Math.PI / 2; spinG.add(cap);
    pivot.traverse(o => { o.userData.carPart = 'tire'; });
    g.add(pivot); wheels.push({ pivot, spin: spinG, hub: spinG, front: !!front, flat: false });
  }
  const spec = CAR_SPECS[kind] || CAR_SPECS.sedan;
  return { group: g, wheels, paint, pos: new THREE.Vector3(), heading: 0, speed: 0, steer: 0,
    slip: 0, pitchVis: 0, aiAcc: 0,
    color, kind, topSpeed: spec.top, accel: spec.accel, health: 100, driver: null, stolen: false,
    honkAt: 0, tiresPopped: 0, exploded: false, smokeAt: 0 };
}
function placeCar(car, x, z, heading) {
  car.pos.set(x, 0, z); car.heading = heading;
  car.group.position.copy(car.pos); car.group.rotation.y = heading;
  scene.add(car.group); cars.push(car); return car;
}
function parkCar(x, z, heading) { return placeCar(buildCar(pick(carColors), pick(['sedan','sedan','suv','sport','muscle','supercar','truck'])), x, z, heading); }
// Respawn audit fix: EVERY respawn path goes through here so a car can never
// come back invisible-but-solid (stale culling flag), burnt-painted, flat-tyred
// or scaled/rotated from its death pose. Culling re-decides visibility from
// the new position on its next pass (callers also force updateCulling()).
function resetCarVisual(car, keepColor) {
  car.exploded = false; car.health = 100; car.speed = 0; car.steer = 0; car.slip = 0;
  car.tiresPopped = 0; car.pitchVis = 0;
  if (!keepColor && car.driver !== 'police') car.color = pick(carColors);
  car.paint.color.set(car.driver === 'police' ? 0x161a20 : car.color);
  car.paint.roughness = 0.32; car.paint.clearcoat = 1;
  for (const w of car.wheels) { w.flat = false; w.pivot.position.y = 0.46; w.pivot.scale.set(1, 1, 1); }
  car.group.visible = true; car.group.scale.set(1, 1, 1);
  car.group.rotation.set(0, car.heading, 0);
  car.group.position.copy(car.pos); car.group.position.y = 0;
  car.group.traverse(o => { o.visible = true; });
  return car;
}
function resetCharacterVisual(c) {
  c.group.visible = true; c.group.scale.setScalar(1.08);
  c.group.rotation.set(0, c.group.rotation.y, 0);
  c.group.traverse(o => { o.visible = true; });
}
// Audit fixes: starter car + US right-hand-traffic parked direction
parkCar(-24.5, 44, Math.PI);
for (let i = 0; i < 34; i++) { // parked cars spread over core + outer districts
  const lane = pick([-6.4, 6.4]);
  if (Math.random() < 0.5) parkCar(pick(roadX) + lane, rand(-348, 348), lane > 0 ? Math.PI : 0);
  else parkCar(rand(-348, 140), pick(roadZ) + lane, lane > 0 ? Math.PI / 2 : -Math.PI / 2);
}
// traffic cars (driven by AI, stealable)
function spawnTraffic() {
  const car = buildCar(pick(carColors), pick(['sedan','sedan','suv','sport','muscle','truck']));
  const vertical = Math.random() < 0.5, c = vertical ? pick(roadX) : pick(roadZ), t = vertical ? rand(-348, 348) : rand(-348, 140);
  const dir = pick([1, -1]);
  if (vertical) { car.heading = dir > 0 ? 0 : Math.PI; car.pos.set(c + (dir > 0 ? -4 : 4), 0, t); }
  else { car.heading = dir > 0 ? Math.PI / 2 : -Math.PI / 2; car.pos.set(t, 0, c + (dir > 0 ? 4 : -4)); }
  car.group.position.copy(car.pos); car.group.rotation.y = car.heading;
  car.driver = 'traffic'; car.cruise = rand(8.5, 12.5); car.turnCooldown = rand(1, 4);
  scene.add(car.group); cars.push(car); traffic.push(car);
  return car;
}
for (let i = 0; i < 15; i++) spawnTraffic();
// dealership lot: supercars on display (stealable, or buy your own inside)
[[0xff7a1a,'supercar',-9],[0xff4fa3,'supercar',-3],[0x19b8d6,'sport',3],[0x14181d,'muscle',9]].forEach(([c,k,dz]) => {
  const car = placeCar(buildCar(c, k), DEALER.x - 6, DEALER.z + dz, -Math.PI / 2);
  car.display = true;
});

// police cars (pool, activated by wanted level)
function buildPoliceCar() {
  const car = buildCar(0xf2f2f2, 'sedan');
  car.paint.color.set(0x161a20);
  car.group.add(box(2.02, 0.5, 2.2, mat(0xf2f2f2, 0.4, 0.4), 0, 0.78, -0.2)); // white doors band
  const barL = box(0.72, 0.2, 0.42, new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff2222, emissiveIntensity: 0.4 }), -0.42, 1.72, -0.18, false);
  const barR = box(0.72, 0.2, 0.42, new THREE.MeshStandardMaterial({ color: 0x2266ff, emissive: 0x2266ff, emissiveIntensity: 0.4 }), 0.42, 1.72, -0.18, false);
  car.group.add(barL, barR);
  car.lightbar = [barL.material, barR.material];
  car.driver = 'police'; car.active = false; car.group.visible = false;
  car.mode = 'drive'; car.stuckT = 0; car.ramAt = -99; car.hitAt = -99; car.losT = 0; car.los = true;
  // Officer who gets out and shoots (fair TTK) instead of the car ramming you.
  const off = buildCharacter(0x1c2f4a, pick(skinTones));
  off.upper.add(box(0.66, 0.62, 0.46, mat(0x141c28, 0.85), 0, 0.42, 0, false)); // vest
  off.upper.add(box(0.5, 0.09, 0.48, mat(0xf7e26b, 0.6), 0, 0.3, 0, false));     // hi-vis stripe
  const capTop = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.32, 0.2, 12), mat(0x1c2f4a, 0.85));
  capTop.position.set(0, 0.5, 0); off.head.add(capTop);
  off.head.add(box(0.42, 0.05, 0.3, mat(0x10151d, 0.7), 0, 0.42, 0.34, false)); // cap brim
  const gunModel = buildGunModel('pistol'); off.gun.add(gunModel.group); off.gun.visible = true;
  off.group.visible = false; scene.add(off.group);
  car.officer = { ...off, pos: new THREE.Vector3(), heading: 0, health: 100, mode: 'car',
    burstLeft: 0, nextShotAt: 0, pauseUntil: 0, strafeDir: 1, strafeT: 0, walkPhase: 0,
    down: false, respawnAt: 0, coverX: 0, coverZ: 0 };
  scene.add(car.group); cars.push(car); police.push(car);
  return car;
}
for (let i = 0; i < 4; i++) buildPoliceCar();

// ---------- pedestrians ----------
function spawnPed() {
  const c = buildCharacter();
  const ped = { ...c, pos: new THREE.Vector3(), heading: 0, speed: rand(1.4, 2.4), phase: rand(0, 9),
    axis: 'z', lane: 0, dir: pick([1, -1]), flee: 0, down: 0, respawnAt: 0 };
  resetPed(ped, true);
  scene.add(ped.group); peds.push(ped); return ped;
}
function resetPed(ped, anywhere) {
  for (let tries = 0; tries < 20; tries++) {
    ped.axis = Math.random() < 0.5 ? 'z' : 'x';
    ped.lane = (ped.axis === 'z' ? pick(roadX) : pick(roadZ)) + pick([-11.6, 11.6]);
    const t = ped.axis === 'z' ? rand(-352, 352) : rand(-352, 140);
    if (ped.axis === 'z') ped.pos.set(ped.lane, 0, t); else ped.pos.set(t, 0, ped.lane);
    if (anywhere || ped.pos.distanceTo(player.pos) > 42) break; // no pop-in beside the player
  }
  ped.dir = pick([1, -1]); ped.down = 0; ped.flee = 0; ped.respawnAt = 0;
  ped.heading = ped.axis === 'z' ? (ped.dir > 0 ? 0 : Math.PI) : (ped.dir > 0 ? Math.PI / 2 : -Math.PI / 2);
  resetCharacterVisual(ped); // visible + upright + correct scale (was: death pose kept)
  ped.group.position.set(ped.pos.x, 0, ped.pos.z);
  ped.group.rotation.y = ped.heading;
  animateWalk(ped, 0, 0);
}
for (let i = 0; i < 26; i++) spawnPed();

// ---------- health / armor pickups (spread over every district) ----------
const pickups = [];
{
  const spots = [
    ['armor', -30, 62], ['health', 62, -62], ['armor', 118, 14], ['health', -118, -118],
    ['armor', -282, 32], ['health', -222, -122], ['armor', -312, 242], ['health', -62, 282],
    ['armor', 32, 312], ['health', 182, 122], ['armor', 186, -212], ['health', -122, -282],
    ['armor', -272, -272], ['health', 92, -312], ['armor', -342, 92], ['health', 142, 342],
  ];
  for (const [kind, x, z] of spots) {
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.09, 8, 28),
      new THREE.MeshBasicMaterial({ color: kind === 'armor' ? 0x3fa9ff : 0x2eff7a }));
    ring.rotation.x = Math.PI / 2; ring.position.y = 0.16; g.add(ring);
    if (kind === 'armor') {
      g.add(box(0.78, 0.95, 0.4, mat(0x2456a6, 0.6, 0.3), 0, 1.05, 0));
      g.add(box(0.82, 0.2, 0.44, mat(0xf7e26b, 0.6), 0, 0.82, 0, false));
    } else {
      g.add(box(0.95, 0.7, 0.45, mat(0xf4f4f4, 0.6), 0, 1.0, 0));
      g.add(box(0.62, 0.2, 0.5, mat(0xd7263d, 0.6), 0, 1.0, 0, false));
      g.add(box(0.2, 0.56, 0.5, mat(0xd7263d, 0.6), 0, 1.0, 0, false));
    }
    g.position.set(x, 0, z); scene.add(g);
    pickups.push({ kind, x, z, group: g, active: true, respawnAt: 0, phase: rand(0, 9) });
  }
}
function updatePickups(dt) {
  for (const pk of pickups) {
    if (!pk.active) {
      pk.respawnAt -= dt;
      if (pk.respawnAt <= 0) { // respawn fully visible, normal scale (audit fix)
        pk.active = true; pk.group.visible = true; pk.group.scale.set(1, 1, 1);
        pk.group.traverse(o => { o.visible = true; });
      }
      continue;
    }
    pk.group.rotation.y += dt * 1.8;
    pk.group.position.y = 0.12 + Math.sin(G.elapsed * 2.6 + pk.phase) * 0.1;
    if (!G.dead && player.pos.distanceToSquared(pk.group.position) < 4.4) {
      if (pk.kind === 'health') G.bandages = Math.min(6, G.bandages + 1);
      if (pk.kind === 'armor' && G.armor < 100) {
        G.armor = 100; toast('🛡 Armor restored', 1400);
      } else if (pk.kind === 'health' && G.health < 100) {
        G.health = 100; toast('✚ Health restored', 1400);
      } else continue; // already full: leave it for later
      pk.active = false; pk.respawnAt = 45; pk.group.visible = false;
      AudioSys.ding(); refreshHUD(true);
    }
  }
}

// ---------- audio (WebAudio synth, no files) ----------
// Overhaul: everything routes through a master gain -> compressor (no clipping),
// shots get crack+body+reverb tail, plus footsteps/doors/cash/alarm/ambience.
const AudioSys = {
  ctx: null, master: null, verb: null, noiseBuf: null,
  engine: null, engineGain: null, eng2: null, engSub: null, engNoise: null, engFilter: null, engWhine: null,
  siren: null, sirenGain: null, alarmOsc: null, alarmGain: null,
  ambGain: null, waveGain: null, lastSpeed: 0, popAt: 0, birdAt: 0, gear: 0, sirenDist: 0,
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    try {
      const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14; comp.knee.value = 24; comp.ratio.value = 8;
      comp.attack.value = 0.002; comp.release.value = 0.18;
      comp.connect(ctx.destination);
      this.master = ctx.createGain(); this.master.gain.value = 0.9;
      this.master.connect(comp);
      // generated impulse reverb (city slap-back for gunshots/alarms)
      const verbLen = Math.floor(ctx.sampleRate * 1.1);
      const verbBuf = ctx.createBuffer(2, verbLen, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = verbBuf.getChannelData(ch);
        for (let i = 0; i < verbLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / verbLen, 2.6); }
      this.verb = ctx.createConvolver(); this.verb.buffer = verbBuf;
      const verbGain = ctx.createGain(); verbGain.gain.value = 0.5;
      this.verb.connect(verbGain).connect(this.master);
      // shared white-noise buffer (all noise SFX slice this, no per-shot alloc)
      const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
      this.noiseBuf = nb;
      // --- engine: saw + detuned saw + square sub + exhaust noise + turbo whine ---
      this.engFilter = ctx.createBiquadFilter();
      this.engFilter.type = 'lowpass'; this.engFilter.frequency.value = 420; this.engFilter.Q.value = 2.2;
      this.engineGain = ctx.createGain(); this.engineGain.gain.value = 0;
      this.engFilter.connect(this.engineGain).connect(this.master);
      const mkEng = (type, freq, vol) => { const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type; o.frequency.value = freq; g.gain.value = vol;
        o.connect(g).connect(this.engFilter); o.start(); return o; };
      this.engine = mkEng('sawtooth', 55, 0.5);
      this.eng2 = mkEng('sawtooth', 82, 0.3);
      this.engSub = mkEng('square', 28, 0.45);
      this.engWhine = mkEng('sine', 900, 0.035);
      this.engNoise = ctx.createBufferSource(); this.engNoise.buffer = nb; this.engNoise.loop = true;
      const ng = ctx.createGain(); ng.gain.value = 0.15;
      this.engNoise.connect(ng).connect(this.engFilter); this.engNoise.start();
      // --- siren (gain/pitch driven by nearest cop distance = doppler-ish) ---
      this.siren = ctx.createOscillator(); this.siren.type = 'triangle'; this.siren.frequency.value = 820;
      this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0;
      const sirenFilter = ctx.createBiquadFilter(); sirenFilter.type = 'bandpass';
      sirenFilter.frequency.value = 900; sirenFilter.Q.value = 0.8;
      this.siren.connect(sirenFilter).connect(this.sirenGain).connect(this.master);
      const lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.frequency.value = 0.5; lg.gain.value = 240;
      lfo.connect(lg).connect(this.siren.frequency); lfo.start(); this.siren.start();
      // --- robbery alarm (two-tone, toggled) ---
      this.alarmOsc = ctx.createOscillator(); this.alarmOsc.type = 'square'; this.alarmOsc.frequency.value = 880;
      this.alarmGain = ctx.createGain(); this.alarmGain.gain.value = 0;
      const alarmFilter = ctx.createBiquadFilter(); alarmFilter.type = 'bandpass';
      alarmFilter.frequency.value = 1000; alarmFilter.Q.value = 2;
      this.alarmOsc.connect(alarmFilter).connect(this.alarmGain).connect(this.master);
      const alfo = ctx.createOscillator(), alg = ctx.createGain();
      alfo.type = 'square'; alfo.frequency.value = 1.6; alg.gain.value = 190;
      alfo.connect(alg).connect(this.alarmOsc.frequency); alfo.start(); this.alarmOsc.start();
      // --- ambience: city wash + waves (gain by beach proximity in update) ---
      const mkAmb = (freq, q, vol) => {
        const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
        src.playbackRate.value = rand(0.7, 1);
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq; f.Q.value = q;
        const g = ctx.createGain(); g.gain.value = vol;
        src.connect(f).connect(g).connect(this.master); src.start(); return g;
      };
      this.ambGain = mkAmb(320, 0.4, 0.016);          // distant traffic/city hum
      this.waveGain = mkAmb(700, 0.6, 0);             // surf, swells via LFO below
      const wlfo = ctx.createOscillator(), wlg = ctx.createGain();
      wlfo.frequency.value = 0.11; wlg.gain.value = 0.012;
      wlfo.connect(wlg).connect(this.waveGain.gain); wlfo.start();
    } catch { /* no audio */ }
  },
  // low-level helpers -------------------------------------------------------
  tone(freq, dur, type = 'sine', vol = 0.15, slideTo, delay = 0, verbSend = 0) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    if (verbSend > 0) { const vg = ctx.createGain(); vg.gain.value = verbSend; g.connect(vg).connect(this.verb); }
    o.start(t); o.stop(t + dur + 0.05);
  },
  noiseBurst(dur, vol, filterType, freq, q = 0.7, delay = 0, verbSend = 0, slideTo) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime + delay;
    const src = ctx.createBufferSource(); src.buffer = this.noiseBuf;
    src.playbackRate.value = rand(0.92, 1.08);
    const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (slideTo) f.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    if (verbSend > 0) { const vg = ctx.createGain(); vg.gain.value = verbSend; g.connect(vg).connect(this.verb); }
    src.start(t, rand(0, 1.2)); src.stop(t + dur + 0.05);
  },
  beep(freq, dur = 0.12, type = 'sine', vol = 0.14, slideTo) { this.tone(freq, dur, type, vol, slideTo); },
  noise(dur = 0.16, vol = 0.26, freq = 900) { this.noiseBurst(dur, vol, 'lowpass', freq); },
  click(vol = 0.12, freq = 2400, delay = 0) { this.noiseBurst(0.035, vol, 'bandpass', freq, 2.5, delay); },
  // game SFX ----------------------------------------------------------------
  shot(kind) { // crack + body thump + mechanical cycle + city echo, per weapon
    const big = kind === 'rifle' || kind === true, smg = kind === 'smg';
    const v = big ? 0.85 : smg ? 0.55 : 0.68;
    this.noiseBurst(0.045, v, 'highpass', 1800, 0.6, 0, 0.25);              // supersonic crack
    this.noiseBurst(big ? 0.3 : 0.18, v * 0.9, 'lowpass', big ? 1500 : 2100, 0.5, 0, 0.5, 220); // body
    this.tone(big ? 95 : 130, 0.14, 'sine', v * 0.55, 38);                  // chest thump
    this.click(0.1, 3200, smg ? 0.05 : 0.09);                               // slide/bolt cycle
    if (G.inside) this.noiseBurst(0.22, 0.3, 'bandpass', 900, 1.2, 0.02, 0.9); // indoor slap
  },
  reloadSfx() { // mag out, mag in, slide rack
    this.click(0.16, 1600, 0); this.click(0.12, 1100, 0.14);
    this.noiseBurst(0.07, 0.14, 'bandpass', 700, 1.5, 0.3);
    this.click(0.2, 2600, 0.52); this.click(0.24, 3400, 0.66);
  },
  footstep(running) {
    this.noiseBurst(0.07, running ? 0.13 : 0.09, 'lowpass', rand(380, 560), 0.8);
    this.tone(rand(62, 78), 0.06, 'sine', 0.05, 45);
  },
  carDoor() { // latch click + solid thunk + seal squeak
    this.click(0.14, 2800, 0);
    this.tone(105, 0.16, 'sine', 0.3, 52, 0.03);
    this.noiseBurst(0.1, 0.16, 'lowpass', 500, 0.7, 0.03);
    this.click(0.08, 1900, 0.16);
  },
  horn() { this.tone(370, 0.45, 'square', 0.07); this.tone(466, 0.45, 'square', 0.06);
           this.tone(740, 0.45, 'square', 0.02); },
  ding() { this.tone(1318, 0.16, 'sine', 0.14); this.tone(1760, 0.24, 'sine', 0.12, null, 0.09); },
  cash() { // register bell + drawer + bill rustle
    this.tone(2093, 0.35, 'sine', 0.1); this.tone(2637, 0.28, 'sine', 0.06, null, 0.02);
    this.noiseBurst(0.16, 0.12, 'bandpass', 900, 1, 0.05);
    this.noiseBurst(0.22, 0.09, 'highpass', 3200, 0.6, 0.12);
  },
  alarm(on) { if (this.ctx) this.alarmGain.gain.setTargetAtTime(on ? 0.045 : 0, this.ctx.currentTime, 0.08); },
  pop() { this.noiseBurst(0.08, 0.3, 'lowpass', 800); this.tone(90, 0.09, 'sine', 0.2, 40); },
  crash(big) { // metal crunch + thud + glass sparkle
    this.noiseBurst(big ? 0.45 : 0.22, big ? 0.55 : 0.3, 'lowpass', 620, 0.6, 0, 0.3, 140);
    this.tone(big ? 68 : 84, 0.28, 'sine', big ? 0.42 : 0.24, 34);
    this.noiseBurst(0.3, big ? 0.2 : 0.1, 'highpass', 4200, 0.5, 0.03, 0.4);
    this.click(0.14, 1500, 0.1); this.click(0.1, 2100, 0.19);
  },
  boom() { // explosion: sub drop + long rumble + debris
    this.tone(120, 0.9, 'sine', 0.8, 26, 0, 0.6);
    this.noiseBurst(0.9, 0.7, 'lowpass', 900, 0.5, 0, 0.8, 90);
    this.noiseBurst(0.12, 0.5, 'highpass', 1500, 0.6, 0, 0.4);
    for (let i = 0; i < 5; i++) this.click(0.12, rand(900, 2600), rand(0.25, 0.8));
  },
  bird() { const f = rand(2400, 3400);
    this.tone(f, 0.09, 'sine', 0.028, f * 1.35);
    this.tone(f * 1.1, 0.08, 'sine', 0.024, f * 0.85, 0.13); },
  update(dt) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const driving = player.inCar && G.started && !G.dead;
    if (driving) {
      const sp = Math.abs(player.inCar.speed), top = player.inCar.topSpeed || 42;
      const gearSpan = top / 5, gear = Math.min(4, Math.floor(sp / gearSpan));
      if (gear !== this.gear) { this.gear = gear; if (sp > 4) this.click(0.07, 1300); } // shift clunk
      const rpm01 = clamp((sp - gear * gearSpan) / gearSpan, 0, 1);
      const throttle = (keys.KeyW || keys.ArrowUp) ? 1 : 0;
      const rpm = 0.16 + rpm01 * 0.84 + throttle * 0.08;
      const base = 42 + rpm * (player.inCar.kind === 'supercar' ? 190 : 150);
      this.engine.frequency.setTargetAtTime(base, t, 0.045);
      this.eng2.frequency.setTargetAtTime(base * 1.5 + 3, t, 0.045);
      this.engSub.frequency.setTargetAtTime(base / 2, t, 0.045);
      this.engWhine.frequency.setTargetAtTime(500 + rpm * 2400, t, 0.08); // turbo spool
      this.engFilter.frequency.setTargetAtTime(320 + rpm * 2600 + throttle * 700, t, 0.06);
      this.engineGain.gain.setTargetAtTime(0.05 + rpm * 0.07 + throttle * 0.032, t, 0.07);
      if (sp < this.lastSpeed - 6 && sp > 8 && G.elapsed > this.popAt) { // exhaust crackle
        this.popAt = G.elapsed + rand(0.12, 0.35);
        this.noiseBurst(0.05, 0.2, 'bandpass', rand(600, 1100), 1.4, 0, 0.3);
      }
      this.lastSpeed = sp;
    } else {
      this.engineGain.gain.setTargetAtTime(0, t, 0.09);
      this.lastSpeed = 0;
    }
    // siren: volume + pitch from nearest active cop (closing = louder/higher)
    let nearest = 1e9;
    for (const p of police) if (p.active) nearest = Math.min(nearest, p.pos.distanceTo(player.pos));
    const sirenOn = G.wanted > 0 && nearest < 400 && !G.dead;
    if (sirenOn) {
      const closeness = clamp(1 - nearest / 190, 0, 1);
      const approach = clamp((this.sirenDist - nearest) * 0.012, -0.09, 0.09); // doppler bend
      this.sirenGain.gain.setTargetAtTime(0.006 + closeness * closeness * 0.075, t, 0.15);
      this.siren.frequency.setTargetAtTime(820 * (1 + approach), t, 0.2);
    } else this.sirenGain.gain.setTargetAtTime(0, t, 0.25);
    this.sirenDist = nearest;
    // ambience: waves near the beach, birds by day, city wash indoors muffled
    const beach01 = clamp((player.pos.x - 120) / 90, 0, 1);
    this.waveGain.gain.setTargetAtTime(beach01 * 0.05, t, 0.6);
    this.ambGain.gain.setTargetAtTime(G.inside ? 0.006 : 0.016, t, 0.6);
    if (G.started && !isNight() && G.elapsed > this.birdAt) {
      this.birdAt = G.elapsed + rand(3.5, 10);
      if (Math.random() < 0.75) this.bird();
    }
  },
};

// ---------- HUD ----------
const $ = id => document.getElementById(id);
const els = { money: $('money'), health: $('healthfill'), clock: $('clock'), stars: $('stars'), weapon: $('weapon'),
  prompt: $('prompt'), speedo: $('speedo'), speed: $('speed'), objective: $('objective'), toast: $('toast'),
  phone: $('phone'), crosshair: $('crosshair'), bustWrap: $('bustWrap'), bustFill: $('bustFill'),
  wasted: $('wasted'), wastedText: $('wastedText'), net: $('netStatus'), quality: $('qualityBtn'),
  fps: $('fps'), hitmarker: $('hitmarker'), fade: $('fade'), healthArc: $('healthArc'),
  armorArc: $('armorArc'), armorFill: $('armorfill'), pause: $('pause'), district: $('district'),
  dmgVin: $('dmgVin'), wastedSub: $('wastedSub') };
let pauseOpen = false;
$('resumeBtn')?.addEventListener('click', () => togglePause(false));
$('clearWaypointBtn')?.addEventListener('click', () => { G.waypoint = null; drawBigMap(); drawMinimap(); });
function togglePause(force) {
  const show = force ?? !pauseOpen;
  if (show && (!G.started || G.dead)) return;
  pauseOpen = show; G.paused = show;
  els.pause.style.display = show ? 'flex' : 'none';
  if (show) { clearKeys(); exitPointerLock(); drawBigMap(); }
  else tryPointerLock();
}
let toastTimer = 0;
function toast(text, ms = 2400) {
  els.toast.textContent = text; els.toast.style.opacity = 1;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.style.opacity = 0, ms);
}
let hudDirty = false, lastHudAt = 0;
function refreshHUD(force) {
  if (!force && performance.now() - lastHudAt < 120) { hudDirty = true; return; }
  hudDirty = false; lastHudAt = performance.now();
  els.money.textContent = '$' + Math.round(G.money).toLocaleString();
  if (els.health) els.health.style.width = clamp(G.health, 0, 100) + '%';
  if (els.armorFill) els.armorFill.style.width = clamp(G.armor, 0, 100) + '%';
  // GTA-style health (green) + armor (blue) arcs around the circular minimap
  const arc = (el, val, circ) => { if (el) el.style.strokeDashoffset = (circ * (1 - clamp(val, 0, 100) / 100)).toFixed(1); };
  arc(els.healthArc, G.health, 527.8); arc(els.armorArc, G.armor, 477.5);
  els.stars.textContent = G.wanted ? '★'.repeat(G.wanted) + '☆'.repeat(5 - G.wanted) : '';
  els.stars.style.opacity = G.wanted ? 1 : 0.25;
  const w = curWeapon(), a = curAmmo();
  els.weapon.innerHTML = w.melee ? `${w.icon} ${w.name}`
    : `${w.icon} ${w.name} <span class="ammo">${a.mag}<small> / ${a.reserve}</small></span>`;
  const hh = Math.floor(G.minutes / 60) % 24, mm2 = Math.floor(G.minutes % 60);
  els.clock.textContent = `${(G.district || 'VICE BAY').toUpperCase()} · ${String(hh).padStart(2, '0')}:${String(mm2).padStart(2, '0')}`;
}
function addMoney(n, label) {
  G.money = Math.max(0, G.money + n); refreshHUD(); persist();
  if (label) toast(`${label} ${n >= 0 ? '+' : '-'}$${Math.abs(n)}`);
  if (n > 0) AudioSys.ding();
}
function damage(n, cause) {
  if (G.dead || !G.started || n <= 0) return;
  G.lastDamageAt = G.elapsed;
  if (G.bandageT > 0) { G.bandageT = 0; toast('Bandage interrupted!', 1100); }
  if (n >= 15 && !player.inCar && player.ragdollT <= 0) flop(1.15); // knockdown
  // Armor soaks 65% of a hit until it runs out (officer TTK stays long).
  if (G.armor > 0) {
    const soaked = Math.min(G.armor, n * 0.65);
    G.armor -= soaked; n -= soaked;
  }
  G.health -= n;
  if (els.dmgVin) { els.dmgVin.style.opacity = Math.min(0.85, 0.25 + n / 28);
    setTimeout(() => els.dmgVin.style.opacity = 0, 130); }
  refreshHUD(true);
  if (G.health <= 0) { G.health = 0; die('WASTED'); }
}
function die(word) {
  if (G.dead) return;
  G.dead = true;
  if (G.robbery) { G.robbery.target.handsUp = false; G.robbery = null; }
  G.inside = null; AudioSys.alarm(false);
  els.wastedText.textContent = word;
  if (els.wastedSub) els.wastedSub.textContent = word === 'BUSTED'
    ? 'The officers got you — fine paid, released at the station'
    : 'Patched up at the hospital — watch the armor blips';
  els.wasted.className = word === 'BUSTED' ? 'busted' : 'wasted';
  els.wasted.style.display = 'flex';
  togglePause(false);
  AudioSys.beep(220, 1.1, 'sawtooth', 0.14, 55);
  const fine = word === 'BUSTED' ? Math.min(250, Math.round(G.money * 0.1)) : Math.min(150, Math.round(G.money * 0.06));
  setTimeout(() => {
    G.money = Math.max(0, G.money - fine);
    G.health = 100; G.armor = word === 'BUSTED' ? 0 : 50;
    G.wanted = 0; G.bust = 0; G.escapeT = 0; cancelMission(true);
    if (player.inCar) exitCar(true);
    // hospital (wasted) / police station (busted) respawn
    const homePos = word !== 'BUSTED' && G.home != null && typeof HOUSES !== 'undefined' && HOUSES[G.home] ? HOUSES[G.home].door : null;
    if (homePos) player.pos.set(homePos.x, 0, homePos.z); else player.pos.set(word === 'BUSTED' ? 34 : -34, 0, word === 'BUSTED' ? -38 : 96);
    player.heading = Math.PI;
    player.velX = player.velZ = player.vy = 0; player.grounded = true; player.pos.y = 0;
    // Respawn audit: player + gun + officers all reset to a known-visible state,
    // and culling is re-run NOW so nothing near spawn is invisible-but-solid.
    resetCharacterVisual(player);
    player.group.position.copy(player.pos); player.group.rotation.y = player.heading;
    player.gun.visible = !!playerGun;
    if (playerGun?.flash) playerGun.flash.material.opacity = 0;
    for (const p of police) {
      p.active = false; p.group.visible = false; p.speed = 0; p.mode = 'drive';
      if (p.officer) { p.officer.mode = 'car'; p.officer.down = false; p.officer.health = 100;
        p.officer.group.visible = false; }
    }
    updateCulling();
    G.dead = false; els.wasted.style.display = 'none';
    toast(word === 'BUSTED' ? `Released · fine $${fine}` : `Hospital bill $${fine}`);
    refreshHUD(); persist();
  }, 2600);
}
function commitCrime(stars, label) {
  if (G.dead) return;
  const before = G.wanted;
  G.wanted = clamp(Math.max(G.wanted, stars) + (G.elapsed - G.lastCrimeAt < 6 && stars >= 2 ? 1 : 0), 0, 5);
  G.lastCrimeAt = G.elapsed; G.lastSeenAt = G.elapsed; G.escapeT = 0;
  if (G.wanted > before) toast(`★ WANTED ${'★'.repeat(G.wanted)}${label ? ' · ' + label : ''}`, 1800);
  refreshHUD();
}

// ---------- input (steering fix: no stuck keys, no context menu) ----------
const keys = {};
let camYaw = Math.PI, camPitch = 0.3, camDist = 7.6;          // smoothed (rendered)
let camYawT = Math.PI, camPitchT = 0.3, camDistT = 7.6;       // input targets
let dragging = false, dragMoved = 0, lastX = 0, lastY = 0;
let mouseButtons = 0; // bitmask: 1=LMB 2=RMB 4=MMB, synced from e.buttons on EVERY mouse event
let pointerLocked = false, lockDenied = false, lockFailures = 0, lastMouseAt = -9;
let jumpQueued = false, driveThrottle = 0, driveSteer = 0;
function setCamYaw(yaw, pitch) { camYaw = camYawT = yaw; if (pitch != null) camPitch = camPitchT = pitch; }
function exitPointerLock() { if (document.pointerLockElement) document.exitPointerLock(); }
function tryPointerLock() {
  if (pointerLocked || lockDenied || !G.started || G.dead) return;
  if (typeof wheelOpen !== 'undefined' && wheelOpen) return;
  if (typeof menuOpen !== 'undefined' && menuOpen) return;
  if (pauseOpen) return;
  if (els.phone.style.display === 'block') return;
  if (!matchMedia('(pointer: fine)').matches) return; // touch devices keep drag camera
  const el = renderer.domElement;
  if (!el.requestPointerLock) { lockDenied = true; return; }
  try {
    const r = el.requestPointerLock({ unadjustedMovement: true });
    if (r && r.catch) r.catch(() => { // unadjustedMovement unsupported or re-lock cooldown
      try { const r2 = el.requestPointerLock(); if (r2 && r2.catch) r2.catch(() => {}); } catch { /* drag fallback */ }
    });
  } catch {
    try { const r = el.requestPointerLock(); if (r && r.catch) r.catch(() => {}); }
    catch { lockDenied = true; }
  }
}
document.addEventListener('pointerlockchange', () => {
  const wasLocked = pointerLocked;
  pointerLocked = document.pointerLockElement === renderer.domElement;
  if (pointerLocked) lockFailures = 0;
  else if (!mouseButtons) { aiming = false; mouseDown = false; dragging = false; }
  // Esc while pointer-locked never reaches keydown (browser eats it to exit
  // lock), so an unexpected lock loss IS the Esc-pause signal. Menus, the
  // weapon wheel and the phone exit lock on purpose and are exempt.
  if (wasLocked && !pointerLocked && G.started && !G.dead && !pauseOpen &&
      !menuOpen && !wheelOpen && els.phone.style.display !== 'block' &&
      chatInputEl.style.display !== 'block' && G.elapsed > 1.5)
    togglePause(true);
});
document.addEventListener('pointerlockerror', () => {
  if (++lockFailures >= 3) lockDenied = true; // e.g. iframe without permission: drag+shoot mode
});
const touchAxis = { x: 0, y: 0 };
function clearKeys() { for (const k in keys) keys[k] = false; dragging = false; aiming = false; mouseDown = false; mouseButtons = 0; touchAxis.x = touchAxis.y = 0; }
addEventListener('contextmenu', e => e.preventDefault());           // right-click camera, no Windows menu
document.addEventListener('contextmenu', e => e.preventDefault());
addEventListener('blur', clearKeys);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearKeys(); });
addEventListener('keydown', e => {
  if (e.repeat) { if (e.code === 'Space') e.preventDefault(); return; }
  if (document.activeElement === chatInputEl) return;
  keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (!G.started || G.dead) return;
  const phoneOpen = els.phone.style.display === 'block';
  if (pauseOpen) { // paused: only P/N/Esc and Tab-tap (map toggle) do anything
    if (e.code === 'KeyP' || e.code === 'KeyN' || e.code === 'Escape') togglePause();
    else if (e.code === 'Tab') { e.preventDefault(); tabDownAt = performance.now(); clearTimeout(tabTimer); }
    return;
  }
  if (menuOpen || wheelOpen || phoneOpen) { // menus own the keyboard until closed
    if (e.code === 'Escape') { closeMenu(); closeWheel(false); togglePhone(false); }
    else if (e.code === 'KeyF' && menuOpen) closeMenu();
    else if (e.code === 'KeyM' && phoneOpen) togglePhone(false);
    else if (e.code === 'Backquote' && menuOpen) closeMenu();
    return;
  }
  if (e.code === 'KeyE') {
    const spot = player.inCar ? null : nearestProperty();
    if (!player.inCar && (insideTarget() || spot?.type === 'store' || spot?.type === 'bank')) interact();
    else toggleCar();
  }
  if (e.code === 'KeyM') togglePhone();
  if (e.code === 'KeyP' || e.code === 'KeyN') { togglePause(); return; }
  if (e.code === 'KeyF') interact();
  if (e.code === 'KeyH') { if (player.inCar) AudioSys.horn(); else openEmoteMenu(); } // horn in car, emotes on foot
  if (e.code === 'KeyC' && !player.inCar) { player.crouching = !player.crouching;
    toast(player.crouching ? 'Crouching — harder to hit' : 'Standing', 800); }
  if (e.code === 'KeyG' && !player.inCar) flop(1.7);
  if (e.code === 'KeyX' && !player.inCar) kick();
  if (e.code === 'KeyV') toggleFirstPerson();
  if (e.code === 'KeyT' && !player.inCar) talkToPed();
  if (e.code === 'KeyB') useBandage();
  if (e.code === 'KeyQ' && !player.inCar) startThrowableAim(e.shiftKey ? 'bottle' : 'grenade');
  if (e.code === 'KeyR') reload();
  if (e.code === 'Tab') { // tap = full map, hold = weapon wheel
    e.preventDefault();
    tabDownAt = performance.now();
    clearTimeout(tabTimer);
    tabTimer = setTimeout(() => { if (keys.Tab && !player.inCar && !pauseOpen) openWheel(); }, 280);
  }
  if (e.code === 'Space' && !player.inCar) jumpQueued = true;
  if (e.code === 'Backquote') { e.preventDefault(); openSpawnMenu(); } // sandbox menu (~)
  if (e.code === 'F2') { e.preventDefault(); fpsShown = !fpsShown;
    els.fps.style.display = fpsShown ? 'block' : 'none'; }
  if (e.code === 'Escape') togglePause(true); // Esc = pause map (when the browser delivers the key)
  if (['Digit1','Digit2','Digit3','Digit4','Digit5'].includes(e.code)) { G.weapon = +e.code.slice(-1) - 1; equipWeaponVisual(); refreshHUD(); persist(); toast(`${curWeapon().icon} ${curWeapon().name}`, 900); }
  if (e.code === 'KeyO') cycleQuality();
  if (e.code === 'Enter') openChat();
});
let tabDownAt = 0, tabTimer = 0;
addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code === 'Tab') {
    clearTimeout(tabTimer);
    const tapMs = tabDownAt ? performance.now() - tabDownAt : 9999;
    tabDownAt = 0;
    if (wheelOpen) closeWheel(true);
    else if (tapMs < 280 && G.started && !G.dead && !menuOpen &&
             els.phone.style.display !== 'block') togglePause(); // tap = map (open or close)
  }
  if (e.code === 'KeyQ') releaseThrowable();
});
// AIM+SHOOT ROOT CAUSE (Kevin: "when i aim i cannot shoot"): Pointer Events only
// fire pointerdown for the FIRST button pressed. Pressing LMB while RMB is held
// fires NO pointerdown -- only mousedown + a buttons-bitmask change. The old
// pointerdown-only handler therefore never saw the shot while aiming. Fix: sync
// state from e.buttons on pointerdown/mousedown/mouseup/mousemove and derive
// press EDGES from the bitmask (dedupe: pointerdown+mousedown for one press = one edge).
function syncMouseButtons(e) {
  if (!G.started || G.dead) return;
  if (e.pointerType && e.pointerType !== 'mouse' && e.pointerType !== 'pen') return; // touch has its own controls
  if (!pointerLocked && e.target !== renderer.domElement) return; // HUD buttons/menus keep clicks
  try { AudioSys.init(); AudioSys.ctx?.resume?.(); } catch { /* audio never blocks shooting */ }
  const prev = mouseButtons;
  mouseButtons = e.buttons | 0;
  const leftEdge = (mouseButtons & 1) && !(prev & 1);
  const rightEdge = (mouseButtons & 2) && !(prev & 2);
  aiming = !!(mouseButtons & 2);            // hold right = over-shoulder aim
  mouseDown = !!(mouseButtons & 1);         // hold left = auto fire (checked in frame())
  if (!pointerLocked && mouseButtons && (e.type === 'pointerdown' || e.type === 'mousedown')) {
    dragging = true; dragMoved = 0; lastX = e.clientX; lastY = e.clientY; // drag fallback
    if (e.pointerId != null) try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* noop */ }
  }
  if (!mouseButtons) dragging = false;
  const menusClosed = !wheelOpen && !menuOpen && !pauseOpen && els.phone.style.display !== 'block';
  const needsLock = !pointerLocked && !lockDenied && menusClosed &&
    typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;
  if (rightEdge && needsLock) tryPointerLock(); // aiming click also captures the mouse
  if (leftEdge) {
    if (needsLock && !aiming) { tryPointerLock(); mouseDown = false; return; } // capture click doesn't fire (hip only)
    // LMB while RMB held (aiming) ALWAYS fires, locked or not -- this was the bug.
    if (!player.inCar && menusClosed) shoot();
  }
}
addEventListener('pointerdown', syncMouseButtons, true);
addEventListener('mousedown', syncMouseButtons, true);   // fires for 2nd button while 1st held
addEventListener('mouseup', syncMouseButtons, true);
addEventListener('pointerup', e => { if (!e.pointerType || e.pointerType === 'mouse' || e.pointerType === 'pen') syncMouseButtons(e); }, true);
addEventListener('pointercancel', () => { dragging = false; aiming = false; mouseDown = false; mouseButtons = 0; });
addEventListener('pointermove', e => {
  if (G.started && !G.dead && (!e.pointerType || e.pointerType === 'mouse') &&
      (e.buttons | 0) !== mouseButtons && (pointerLocked || e.target === renderer.domElement))
    syncMouseButtons(e); // bitmask changed without a down/up we saw (e.g. lock transition)
  if (pointerLocked && G.started && !G.dead) { // mouse orbits camera, no dragging
    camYawT -= e.movementX * 0.0022;
    camPitchT = clamp(camPitchT + e.movementY * 0.0018, -0.42, 1.25);
    lastMouseAt = G.elapsed;
    return;
  }
  if (!dragging) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  dragMoved += Math.abs(dx) + Math.abs(dy);
  camYawT -= dx * 0.0052;
  camPitchT = clamp(camPitchT + dy * 0.004, -0.42, 1.25);
  lastMouseAt = G.elapsed;
  lastX = e.clientX; lastY = e.clientY;
});
addEventListener('wheel', e => { if (G.started) camDistT = clamp(camDistT + Math.sign(e.deltaY) * 1.2, 4.5, 24); }, { passive: true });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
let startedOnce = false;
function startGame() {
  if (startedOnce) return; startedOnce = true;
  G.started = true;
  $('overlay').style.display = 'none';
  try { clearKeys(); } catch { /* noop */ }
  try { AudioSys.init(); } catch { /* audio must never block starting */ }
  try { refreshHUD(true); toast('Welcome to Vice Bay', 2000); } catch { /* noop */ }
  tryPointerLock();
}
$('overlay').addEventListener('pointerdown', startGame);
$('overlay').addEventListener('click', startGame);
$('play').addEventListener('pointerdown', e => { e.stopPropagation(); startGame(); });
$('play').addEventListener('click', e => { e.stopPropagation(); startGame(); });
function cycleQuality() {
  G.quality = (G.quality + 1) % 3; autoStage = 0; applyQuality(); persist(true);
  toast('Quality: ' + ['HIGH', 'MEDIUM', 'LOW'][G.quality], 1300);
}
const QUALITY_LEVELS = [ // pixelRatio cap + shadow map size
  { pr: 1.5, shadow: 1024 }, { pr: 1.25, shadow: 1024 }, { pr: 1, shadow: 0 },
];
function applyQuality() {
  const q = QUALITY_LEVELS[G.quality];
  const prFactor = [1, 0.83, 0.67, 0.5][autoStage]; // auto-quality steps pixelRatio only...
  renderer.setPixelRatio(clamp(Math.min(devicePixelRatio, q.pr) * prFactor, 0.7, 1.5));
  sun.castShadow = q.shadow > 0; // manual quality only: auto-toggling this recompiles every shader
  if (q.shadow > 0 && sun.shadow.mapSize.x !== q.shadow) { // needs no material recompile,
    sun.shadow.mapSize.set(q.shadow, q.shadow);            // unlike shadowMap.enabled)
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  els.quality.textContent = 'QUALITY: ' + ['HIGH', 'MEDIUM', 'LOW'][G.quality] +
    (autoStage ? ' · AUTO-' + autoStage : '');
}
els.quality.addEventListener('click', cycleQuality);

// touch controls
if ('ontouchstart' in window) document.body.classList.add('touch');
{
  const joy = $('joy'), knob = $('joyKnob'); let joyId = null;
  joy.addEventListener('pointerdown', e => { joyId = e.pointerId; joy.setPointerCapture(e.pointerId); moveJoy(e); });
  joy.addEventListener('pointermove', e => { if (e.pointerId === joyId) moveJoy(e); });
  const endJoy = () => { joyId = null; touchAxis.x = touchAxis.y = 0; knob.style.transform = 'translate(-50%,-50%)'; };
  joy.addEventListener('pointerup', endJoy); joy.addEventListener('pointercancel', endJoy);
  function moveJoy(e) {
    const r = joy.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width / 2), dy = (e.clientY - cy) / (r.height / 2);
    const len = Math.hypot(dx, dy); if (len > 1) { dx /= len; dy /= len; }
    touchAxis.x = dx; touchAxis.y = dy;
    knob.style.transform = `translate(calc(-50% + ${dx * 36}px), calc(-50% + ${dy * 36}px))`;
  }
  const hold = (id, code) => { const el = $(id);
    el.addEventListener('pointerdown', e => { e.preventDefault(); keys[code] = true; });
    el.addEventListener('pointerup', () => keys[code] = false);
    el.addEventListener('pointercancel', () => keys[code] = false); };
  hold('btnGas', 'KeyW'); hold('btnBrake', 'KeyS');
  $('btnE').addEventListener('click', () => { if (G.started && !G.dead) toggleCar(); });
  $('btnPhone').addEventListener('click', () => togglePhone());
  // one-finger drag on right half = camera
  let camTouch = null;
  renderer.domElement.addEventListener('touchstart', e => {
    for (const t of e.changedTouches) if (t.clientX > innerWidth * 0.45 && camTouch === null)
      camTouch = { id: t.identifier, x: t.clientX, y: t.clientY };
  }, { passive: true });
  renderer.domElement.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) if (camTouch && t.identifier === camTouch.id) {
      camYawT -= (t.clientX - camTouch.x) * 0.007;
      camPitchT = clamp(camPitchT + (t.clientY - camTouch.y) * 0.005, -0.42, 1.25);
      lastMouseAt = G.elapsed;
      camTouch.x = t.clientX; camTouch.y = t.clientY;
    }
  }, { passive: true });
  const endT = e => { for (const t of e.changedTouches) if (camTouch && t.identifier === camTouch.id) camTouch = null; };
  renderer.domElement.addEventListener('touchend', endT); renderer.domElement.addEventListener('touchcancel', endT);
}

// ---------- sandbox / character actions (original implementations) ----------
function flop(dur = 1.7) { // ragdoll-lite: fall, slide with friction, get up
  if (player.inCar || G.dead || player.vault) return;
  player.ragdollT = Math.max(player.ragdollT, dur);
  player.crouching = false;
  AudioSys.noise(0.14, 0.2, 500);
}
function kick() {
  if (player.ragdollT > 0 || player.vault) return;
  player.kickT = 0.38; gunKick = Math.max(gunKick, 0.5);
  AudioSys.noise(0.09, 0.18, 650);
  const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
  for (const ped of peds) {
    if (ped.down) continue;
    const dx = ped.pos.x - player.pos.x, dz = ped.pos.z - player.pos.z;
    if (Math.hypot(dx, dz) < 2.5 && dx * fx + dz * fz > 0) {
      ped.down = 1; ped.respawnAt = 14;
      ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
      commitCrime(2, 'Assault'); toast('🦵 Kicked!', 1200); showHitmarker(true);
    }
  }
  for (const car of cars) {
    if (car.driver === 'police' && !car.active) continue;
    const off = car.officer;
    if (off && off.mode === 'foot' && !off.down && off.pos.distanceTo(player.pos) < 2.6) {
      off.health -= 22; commitCrime(3, 'Kicked an officer'); showHitmarker(off.health <= 0);
      if (off.health <= 0) { off.down = true; off.respawnAt = 11;
        off.group.rotation.x = -Math.PI / 2; off.group.position.y = 0.35; toast('Officer down!', 1400); }
    } else if (car.pos.distanceTo(player.pos) < 3.2) {
      damageCar(car, 9, null); showHitmarker(false); AudioSys.crash(false);
    }
  }
}
function toggleFirstPerson() {
  G.firstPerson = !G.firstPerson;
  player.head.visible = !G.firstPerson; // body/gun stay visible below the camera
  toast(G.firstPerson ? '👁 First-person (V to exit)' : 'Third-person', 1200);
}
function tryVault() {
  // Space near a low obstacle (car, dumpster, wall base) vaults over it if the
  // landing side is clear; otherwise it is a normal jump.
  const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
  const aheadX = player.pos.x + fx * 1.35, aheadZ = player.pos.z + fz * 1.35;
  const landX = player.pos.x + fx * 3.1, landZ = player.pos.z + fz * 3.1;
  const carAhead = cars.some(c => !(c.driver === 'police' && !c.active) &&
    Math.hypot(c.pos.x - aheadX, c.pos.z - aheadZ) < 2.1);
  const blocked = carAhead || insideCollider(aheadX, aheadZ, 0.15);
  const landFree = !insideCollider(landX, landZ, 0.45) &&
    landX > BOUND.minX && landX < BOUND.maxX && Math.abs(landZ) < BOUND.maxZ;
  if (blocked && landFree && player.grounded && player.ragdollT <= 0) {
    player.vault = { t: 0, dur: 0.46,
      fromX: player.pos.x, fromZ: player.pos.z, toX: landX, toZ: landZ };
    player.crouching = false;
    AudioSys.noise(0.1, 0.12, 900);
    return true;
  }
  return false;
}
function openSpawnMenu() {
  if (!G.started || G.dead || pauseOpen) return;
  openMenu(`<h3>🛠 SANDBOX SPAWN</h3><p>Balance $${Math.round(G.money).toLocaleString()} · bandages ${G.bandages} · grenades ${G.throwables.grenade} · bottles ${G.throwables.bottle}</p>` +
    [['car-sedan', '🚗 Spawn sedan'], ['car-sport', '🏎 Spawn sports coupe'],
     ['car-super', '🚀 Spawn supercar'], ['ammo', '🔫 Full ammo + throwables'],
     ['heal', '✚ Health + armor + bandages'], ['cash', '💵 +$1,000'],
     ['clear', '★ Clear wanted level'], ['close', 'Close (~ / Esc)']]
    .map(([act, label]) => `<button data-act="${act}"><span>${label}</span></button>`).join(''));
  menuEl.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    const act = b.dataset.act;
    if (act.startsWith('car-')) {
      const kind = act === 'car-super' ? 'supercar' : act === 'car-sport' ? 'sport' : 'sedan';
      const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
      const car = placeCar(buildCar(pick(carColors), kind),
        player.pos.x + fx * 6, player.pos.z + fz * 6, player.heading);
      car.stolen = true; resetCarVisual(car); updateCulling();
      toast('Spawned — press E to drive', 1600);
    } else if (act === 'ammo') {
      for (const id of ['pistol', 'smg', 'rifle']) G.ammoState[id].reserve += 240;
      G.throwables.grenade += 3; G.throwables.bottle += 6; toast('Ammo + throwables stocked', 1500);
    } else if (act === 'heal') {
      G.health = 100; G.armor = 100; G.bandages = Math.min(6, G.bandages + 3); toast('Fully patched up', 1500);
    } else if (act === 'cash') { addMoney(1000, 'Sandbox'); }
    else if (act === 'clear') {
      G.wanted = 0; G.bust = 0;
      for (const c2 of police) if (c2.active) {
        if (c2.officer.mode === 'foot') c2.officer.mode = 'return';
        c2.leaving = true;
      }
      toast('Heat cleared', 1400);
    }
    closeMenu(); refreshHUD(true); persist();
  }));
}
function openEmoteMenu() {
  if (!G.started || G.dead || pauseOpen) return;
  openMenu(`<h3>🕺 EMOTES</h3><p>Pick one — H on foot (horn stays H in a car).</p>` +
    [['wave', '👋 Wave'], ['dance', '🕺 Dance'], ['taunt', '😤 Taunt'], ['point', '👉 Point'], ['close', 'Close']]
    .map(([act, label]) => `<button data-act="${act}"><span>${label}</span></button>`).join(''));
  menuEl.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.act !== 'close') { player.emote = b.dataset.act; player.emoteT = 2.6; }
    closeMenu();
  }));
}
const PED_LINES = [
  '“Nice day in Vice Bay, huh?”', '“Watch it — cops have been everywhere.”',
  '“You seen the new beachfront villas? Unreal.”', '“I’m just trying to get to work, man.”',
  '“That ring highway saves me twenty minutes.”', '“Heard the bank got hit again…”',
  '“Palmetto’s quiet. Too quiet.”', '“Heron Hills at sunset. Trust me.”',
  '“You look like trouble. No offence.”', '“Armor blips are blue, health is green. Stay alive.”',
];
function talkToPed() {
  let best = null, bd = 4.6;
  for (const ped of peds) {
    if (ped.down) continue;
    const d = ped.pos.distanceTo(player.pos);
    if (d < bd) { bd = d; best = ped; }
  }
  const el = $('dialogue');
  if (!best) { toast('Nobody close enough to talk to (T)', 1200); return; }
  best.heading = Math.atan2(player.pos.x - best.pos.x, player.pos.z - best.pos.z);
  best.flee = G.wanted >= 3 ? 1.8 : 0; // wanted? they want no part of it
  const line = G.wanted >= 3 ? '“Stay away from me!”' : pick(PED_LINES);
  if (el) { el.textContent = `💬 ${line}`; el.style.display = 'block';
    clearTimeout(talkToPed._t); talkToPed._t = setTimeout(() => el.style.display = 'none', 3600); }
  AudioSys.beep(620, 0.09, 'sine', 0.07);
}
function useBandage() {
  if (G.dead || G.bandageT > 0) return;
  if (G.health >= 100) { toast('Health already full', 1000); return; }
  if (G.bandages <= 0) { toast('No bandages — green pickups restock (B)', 1600); return; }
  G.bandages--; G.bandageT = 3;
  toast(`🩹 Bandaging… (${G.bandages} left)`, 1600);
}
function updateBandage(dt) {
  if (G.bandageT <= 0) return;
  G.bandageT -= dt;
  G.health = Math.min(100, G.health + dt * 15); // +45 over 3s, interrupted by damage
  refreshHUD();
  if (G.bandageT <= 0) toast('🩹 Patched up', 1100);
}
// Throwables: hold Q = grenade, Shift+Q = bottle. Arc preview while held,
// release to throw. Grenade = AoE blast; bottle = splash + scare.
const throwState = { aiming: null, projectiles: [] };
const arcDots = [];
{
  const geo = new THREE.SphereGeometry(0.11, 8, 6);
  const m = new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 18; i++) {
    const d = new THREE.Mesh(geo, m); d.visible = false; scene.add(d); arcDots.push(d);
  }
}
function throwVelocity() {
  const fx = -Math.sin(camYawT), fz = -Math.cos(camYawT);
  const elev = clamp(0.62 - camPitchT, 0.12, 0.95), speed = 19;
  return new THREE.Vector3(fx * Math.cos(elev) * speed, Math.sin(elev) * speed,
    fz * Math.cos(elev) * speed);
}
function startThrowableAim(kind) {
  if (throwState.aiming || player.ragdollT > 0) return;
  if (G.throwables[kind] <= 0) {
    toast(kind === 'grenade' ? 'No grenades — spawn menu ~ restocks' : 'No bottles left', 1500);
    return;
  }
  throwState.aiming = kind;
  toast(kind === 'grenade' ? '💣 Grenade — release Q to throw' : '🍾 Bottle — release Q to throw', 1300);
}
function releaseThrowable() {
  const kind = throwState.aiming;
  throwState.aiming = null;
  for (const d of arcDots) d.visible = false;
  if (!kind || G.dead || player.inCar || pauseOpen || menuOpen || wheelOpen ||
      els.phone.style.display === 'block') return; // cancelled, not thrown
  G.throwables[kind]--;
  const mesh = kind === 'grenade'
    ? new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), mat(0x2e4a2e, 0.6, 0.4))
    : new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.42, 9),
        new THREE.MeshStandardMaterial({ color: 0x2e7d4f, roughness: 0.15, metalness: 0.2 }));
  mesh.castShadow = true;
  mesh.position.set(player.pos.x, 1.6, player.pos.z);
  scene.add(mesh);
  throwState.projectiles.push({ kind, mesh, vel: throwVelocity(), fuse: kind === 'grenade' ? 1.6 : 99 });
  AudioSys.noise(0.12, 0.14, 1100);
}
function explodeThrowable(pr) {
  const pos = pr.mesh.position;
  if (pr.kind === 'bottle') {
    spawnParticles(pos, 26, 0x7de8ff, 4.5, 0.7, 0.12, -7, 3);
    spawnParticles(pos, 14, 0x2e7d4f, 3.5, 0.6, 0.08, -9, 2.5);
    AudioSys.noise(0.22, 0.3, 2600);
    for (const ped of peds) if (!ped.down && ped.pos.distanceTo(pos) < 9) ped.flee = 2;
    if (policeNear(55)) commitCrime(1, 'Bottle thrown');
    return;
  }
  spawnParticles(pos, 44, 0xff7a2a, 9, 1.0, 0.4, -2, 8);
  spawnParticles(pos, 26, 0x2b2f36, 4, 2.2, 0.5, 2.2, 4);
  AudioSys.boom();
  const R = 7.5;
  const pd = player.pos.distanceTo(pos);
  if (pd < R) damage(Math.round((1 - pd / R) * 24) + 2, 'grenade'); // capped self-damage
  for (const car of cars) {
    if (car.driver === 'police' && !car.active) continue;
    const d = car.pos.distanceTo(pos);
    if (d < R + 2) damageCar(car, Math.round((1 - d / (R + 2)) * 70) + 8, null);
  }
  for (const ped of peds) if (!ped.down && ped.pos.distanceTo(pos) < R) {
    ped.down = 1; ped.respawnAt = 16;
    ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
  }
  for (const cop of police) {
    const off = cop.officer;
    if (off.mode === 'foot' && !off.down && off.pos.distanceTo(pos) < R) {
      off.health -= 60;
      if (off.health <= 0) { off.down = true; off.respawnAt = 11;
        off.group.rotation.x = -Math.PI / 2; off.group.position.y = 0.35; }
    }
  }
  commitCrime(3, 'Explosion');
}
function updateThrowables(dt) {
  if (throwState.aiming) { // dotted arc preview
    const vel = throwVelocity();
    const p0 = new THREE.Vector3(player.pos.x, 1.6, player.pos.z);
    arcDots.forEach((d, i) => {
      const t = (i + 1) * 0.11;
      d.position.set(p0.x + vel.x * t, Math.max(0.12, p0.y + vel.y * t - 11 * t * t), p0.z + vel.z * t);
      d.visible = true;
    });
  }
  for (let i = throwState.projectiles.length - 1; i >= 0; i--) {
    const pr = throwState.projectiles[i];
    pr.vel.y -= 22 * dt;
    pr.mesh.position.addScaledVector(pr.vel, dt);
    pr.mesh.rotation.x += dt * 9; pr.mesh.rotation.z += dt * 5;
    pr.fuse -= dt;
    const hitGround = pr.mesh.position.y <= 0.16;
    if (hitGround && pr.kind === 'grenade' && pr.fuse > 0.25) {
      pr.mesh.position.y = 0.16; pr.vel.y = Math.abs(pr.vel.y) * 0.42; // bounce, fuse keeps burning
      pr.vel.x *= 0.72; pr.vel.z *= 0.72;
    }
    if ((hitGround && pr.kind === 'bottle') || pr.fuse <= 0) {
      explodeThrowable(pr);
      scene.remove(pr.mesh);
      throwState.projectiles.splice(i, 1);
    }
  }
}

// ---------- enter / exit car ----------
function nearestCar(maxD = 4.4) {
  let best = null, bd = maxD;
  for (const car of cars) {
    if (car.exploded) continue;
    if (car.driver === 'police' && !car.active) continue; // hidden pool cars are not solid/enterable
    const d = car.pos.distanceTo(player.pos);
    if (d < bd) { bd = d; best = car; }
  }
  return best;
}
function toggleCar() { if (player.inCar) exitCar(); else enterCar(); }
function enterCar() {
  const car = nearestCar(); if (!car) return;
  if (car.exploded) { toast('That car is burnt out'); return; }
  if (car.driver === 'traffic') { // carjacking
    car.driver = null;
    const i = traffic.indexOf(car); if (i >= 0) traffic.splice(i, 1);
    commitCrime(2, 'Carjacking'); toast('Carjacked!', 1400);
    setTimeout(() => { if (traffic.length < 15) spawnTraffic(); }, 4000);
  } else if (car.driver === 'police') { commitCrime(3, 'Stole a police car'); car.active = false; car.driver = null; }
  else if (!car.stolen && car !== cars[0]) { car.stolen = true; if (policeNear(55)) commitCrime(1, 'Vehicle theft'); }
  player.inCar = car; player.velX = player.velZ = 0; jumpQueued = false;
  player.group.visible = false; aiming = false; aimBlend = 0;
  driveThrottle = driveSteer = 0;
  setCamYaw(car.heading + Math.PI, 0.34); camDistT = Math.max(camDistT, 13);
  els.speedo.style.display = 'block'; els.phone.style.display = 'none';
  AudioSys.carDoor();
}
function exitCar(silent) {
  const car = player.inCar; if (!car) return;
  player.inCar = null; car.speed *= 0.4; player.velX = player.velZ = 0; player.vy = 0; player.grounded = true;
  const side = new THREE.Vector3(Math.cos(car.heading), 0, -Math.sin(car.heading));
  player.pos.copy(car.pos).addScaledVector(side, 2.5); player.pos.y = 0;
  collide(player.pos, 0.55);
  player.group.visible = true; els.speedo.style.display = 'none';
  player.heading = car.heading;
  if (!silent) AudioSys.carDoor();
}
function policeNear(dist) { return police.some(p => p.active && p.pos.distanceTo(player.pos) < dist); }
function isNight() { const h = G.minutes / 60; return h < 6.2 || h > 19.2; }

// ---------- on foot ----------
function updateOnFoot(dt) {
  // vault / ragdoll-lite take over movement briefly
  if (player.vault) {
    jumpQueued = false;
    const v = player.vault; v.t += dt;
    const t = Math.min(1, v.t / v.dur);
    player.pos.x = lerp(v.fromX, v.toX, t);
    player.pos.z = lerp(v.fromZ, v.toZ, t);
    player.pos.y = Math.sin(t * Math.PI) * 1.25;
    player.speed = 6.5;
    player.group.position.copy(player.pos);
    player.group.rotation.set(Math.sin(t * Math.PI) * 0.5, player.heading, 0);
    if (t >= 1) { player.vault = null; player.pos.y = 0; landDip = 0.7;
      player.group.rotation.x = 0; }
    return;
  }
  if (player.ragdollT > 0) {
    jumpQueued = false;
    player.ragdollT -= dt;
    player.velX *= Math.exp(-dt * 3.2); player.velZ *= Math.exp(-dt * 3.2);
    player.pos.x += player.velX * dt; player.pos.z += player.velZ * dt;
    collide(player.pos, 0.55);
    player.speed = Math.hypot(player.velX, player.velZ);
    const fall = clamp((1.7 - player.ragdollT) * 4, 0, 1) * clamp(player.ragdollT * 2.2, 0, 1);
    player.group.position.set(player.pos.x, 0.32 * fall, player.pos.z);
    player.group.rotation.set(-Math.PI / 2 * fall, player.heading, Math.sin(G.elapsed * 7) * 0.08 * fall);
    if (player.ragdollT <= 0) { player.group.rotation.set(0, player.heading, 0);
      player.group.scale.setScalar(1.08); }
    return;
  }
  let fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - touchAxis.y;
  let strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + touchAxis.x;
  fwd = clamp(fwd, -1, 1); strafe = clamp(strafe, -1, 1);
  const sprint = (keys.ShiftLeft || keys.ShiftRight) && aimBlend < 0.4 && !player.crouching;
  const moving = Math.abs(fwd) > 0.08 || Math.abs(strafe) > 0.08;
  const sin = Math.sin(camYawT), cos = Math.cos(camYawT);
  const fx = -sin, fz = -cos, rx = cos, rz = -sin; // camera forward / right on the ground
  let desX = 0, desZ = 0;
  if (moving) {
    if (aiming || aimBlend > 0.5) { // GTA aim-walk: strafe + slower backpedal, no sprint
      desX = fx * fwd * (fwd >= 0 ? 3.6 : 2.3) + rx * strafe * 3.1;
      desZ = fz * fwd * (fwd >= 0 ? 3.6 : 2.3) + rz * strafe * 3.1;
      const m = Math.hypot(desX, desZ);
      if (m > 3.6) { desX *= 3.6 / m; desZ *= 3.6 / m; }
    } else {
      let mx = fx * fwd + rx * strafe, mz = fz * fwd + rz * strafe;
      const len = Math.hypot(mx, mz) || 1;
      const mag = Math.min(1, Math.hypot(fwd, strafe)) * (player.crouching ? 2.6 : sprint ? 9.4 : 5.3);
      desX = mx / len * mag; desZ = mz / len * mag;
    }
  }
  // acceleration/deceleration smoothing (no instant start/stop, no frame-rate dependence)
  const vRate = player.grounded ? (moving ? 11 : 13) : 2.2;
  const vk = damp(vRate, dt);
  player.velX += (desX - player.velX) * vk;
  player.velZ += (desZ - player.velZ) * vk;
  if (jumpQueued) {
    jumpQueued = false;
    if (player.grounded && !tryVault()) { player.vy = 7.4; player.grounded = false; player.crouching = false; }
  }
  if (!player.grounded) {
    player.vy -= 22 * dt;
    player.pos.y += player.vy * dt;
    if (player.pos.y <= 0) {
      player.pos.y = 0; player.vy = 0; player.grounded = true; landDip = 1;
    }
  }
  const prevX = player.pos.x, prevZ = player.pos.z;
  player.pos.x += player.velX * dt;
  player.pos.z += player.velZ * dt;
  collide(player.pos, 0.55);
  for (const car of cars) {
    if (car.driver === 'police' && !car.active) continue; // invisible pool car: no collider
    const dx = player.pos.x - car.pos.x, dz = player.pos.z - car.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < 3.8 && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      player.pos.x = car.pos.x + dx / d * 1.95;
      player.pos.z = car.pos.z + dz / d * 1.95;
      // Police contact damage is handled (capped, high-stars only) in
      // updatePolice; traffic hits are capped and rate-limited here.
      if (car.driver !== 'police' && Math.abs(car.speed) > 7 &&
          G.elapsed - (player.hitAt || 0) > 1.4) {
        player.hitAt = G.elapsed; damage(10); toast('Hit by a car!');
      }
    }
  }
  const actualSpeed = dt > 0 ? Math.hypot(player.pos.x - prevX, player.pos.z - prevZ) / dt : 0;
  player.speed += (actualSpeed - player.speed) * damp(14, dt);
  // heading: face the aim while aiming/firing, else face movement; turn-rate limited
  let headingTarget = null;
  if (aiming || fireFaceTimer > 0) headingTarget = Math.atan2(fx, fz);
  else if (moving) headingTarget = Math.atan2(fx * fwd + rx * strafe, fz * fwd + rz * strafe);
  if (headingTarget != null) {
    const turnRate = aiming ? 15 : sprint ? 6.5 : 8.5;
    player.heading += clamp(angDiff(headingTarget, player.heading), -turnRate * dt, turnRate * dt);
  }
  player.walkPhase += dt * player.speed * 1.55;
  { const stepIdx = Math.floor(player.walkPhase / Math.PI); // footstep each half-cycle
    if (stepIdx !== updateOnFoot._step) { updateOnFoot._step = stepIdx;
      if (player.grounded && player.speed > 1.2) AudioSys.footstep(player.speed > 6.2); } }
  player.aiming = aiming;
  animateWalk(player, player.walkPhase,
    player.grounded ? (player.speed > 6 ? 1.25 : player.speed > 0.4 ? 0.85 : 0) : 0.35, false);
  posePlayer(dt); // arms/gun/upper-body (aim grip, low-ready, reload, recoil...)
  if (player.crouching) { player.upper.rotation.x += 0.42; player.legL.rotation.x -= 0.7; player.legR.rotation.x += 0.45; }
  if (player.kickT > 0) { player.kickT -= dt;
    player.legR.rotation.x = -Math.sin((0.38 - player.kickT) / 0.38 * Math.PI) * 1.5; }
  if (player.emoteT > 0) { // emote poses override the arms briefly
    player.emoteT -= dt;
    const w = Math.sin(G.elapsed * (player.emote === 'dance' ? 9 : 6));
    if (player.emote === 'wave') { player.armR.rotation.x = -2.7; player.foreR.rotation.z = w * 0.55; }
    else if (player.emote === 'dance') { player.armL.rotation.x = -2.4 + w * 0.7;
      player.armR.rotation.x = -2.4 - w * 0.7; player.upper.rotation.y = w * 0.35; }
    else if (player.emote === 'taunt') { player.armL.rotation.x = -1.2; player.armR.rotation.x = -1.2;
      player.foreL.rotation.x = -1.9; player.foreR.rotation.x = -1.9; player.upper.rotation.x += 0.18; }
    else if (player.emote === 'point') { player.armR.rotation.x = -1.55; player.foreR.rotation.x = -0.05; }
    if (player.emoteT <= 0) player.emote = null;
  }
  if (gunKick > 0) gunKick = Math.max(0, gunKick - dt * 5.5);
  player.gun.visible = !!playerGun;
  if (playerGun?.slide) {
    slideAnim = Math.max(0, slideAnim - dt * 9);
    playerGun.slide.position.z = -Math.sin(Math.min(1, slideAnim) * Math.PI) * 0.09;
    if (playerGun.flash) playerGun.flash.material.opacity = slideAnim > 0.72 ? 0.95 : 0;
  }
  const bob = player.grounded && player.speed > 0.4 ? Math.abs(Math.sin(player.walkPhase)) * 0.07 : 0;
  player.group.position.set(player.pos.x, player.pos.y + bob - landDip * 0.1, player.pos.z);
  player.group.rotation.y = player.heading;
  player.group.scale.set(1.08, player.crouching ? 0.76 : 1.08, 1.08);
}

// ---------- driving ----------
const _probe = new THREE.Vector3();
function driveCarPhysics(car, dt, throttle, steerIn, handbrake) {
  const tireCap = car.tiresPopped ? Math.max(9, 30 - car.tiresPopped * 7) : 999;
  const maxFwd = Math.min(car.topSpeed || 42, tireCap), maxRev = -14;
  if (throttle > 0) car.speed += (car.speed < 0 ? 38 : (car.accel || 20)) * dt;
  else if (throttle < 0) car.speed -= (car.speed > 0 ? 36 : 13) * dt;
  else car.speed -= car.speed * (handbrake ? 1.8 : 0.5) * dt;
  if (handbrake && throttle === 0) car.speed -= Math.sign(car.speed) * 15 * dt;
  car.speed = clamp(car.speed, maxRev, maxFwd);
  if (Math.abs(car.speed) < 0.08 && throttle === 0) car.speed = 0;
  // Steering: A/Left = left (+), D/Right = right (-). Speed-sensitive lock,
  // fast return to centre, bicycle-model yaw (no high-speed twitch).
  const steerTarget = steerIn * 0.55 / (1 + Math.abs(car.speed) * 0.045);
  car.steer += (steerTarget - car.steer) * damp(steerIn === 0 ? 10 : 7.5, dt);
  if (steerIn === 0 && Math.abs(car.steer) < 0.004) car.steer = 0;
  const yawRate = clamp(car.speed / 2.85 * Math.tan(car.steer), -1.7, 1.7) * (handbrake ? 1.32 : 1);
  car.heading += yawRate * dt;
  const slipTarget = handbrake && Math.abs(car.speed) > 6
    ? clamp(-car.steer * Math.abs(car.speed) * 0.028, -0.42, 0.42) : 0;
  car.slip += (slipTarget - car.slip) * damp(6, dt); // visual drift angle
  car.pitchVis += (clamp(-throttle * 0.018, -0.03, 0.03) - car.pitchVis) * damp(5, dt);
  const prevX = car.pos.x, prevZ = car.pos.z;
  car.pos.x += Math.sin(car.heading) * car.speed * dt;
  car.pos.z += Math.cos(car.heading) * car.speed * dt;
  // Building collision for EVERY car (police included): three probe circles
  // (nose / centre / tail). The old single centre circle (r=2.05) let the
  // 2.6u nose and tail visually clip through walls, and a direct-steer cop
  // would slide along a facade and around corners "through" the building.
  let crashed = false, hitWall = false;
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  for (let iter = 0; iter < 2; iter++) {
    for (const off of [1.55, 0, -1.55]) {
      _probe.set(car.pos.x + fx * off, 0, car.pos.z + fz * off);
      const bx = _probe.x, bz = _probe.z;
      if (collide(_probe, off === 0 ? 1.45 : 1.28)) {
        hitWall = true;
        car.pos.x += _probe.x - bx; car.pos.z += _probe.z - bz;
      }
    }
  }
  if (hitWall) {
    const moved = Math.hypot(car.pos.x - prevX, car.pos.z - prevZ);
    if (moved < Math.abs(car.speed) * dt * 0.45 && Math.abs(car.speed) > 3) crashed = true;
  }
  car.group.position.copy(car.pos);
  car.group.rotation.y = car.heading + car.slip;
  car.group.rotation.x = car.pitchVis;
  car.group.rotation.z = -car.steer * Math.min(1, Math.abs(car.speed) / 30) * 0.055;
  for (const w of car.wheels) {
    if (w.front) w.pivot.rotation.y = car.steer * 1.15;
    if (!w.flat) w.spin.rotation.x += car.speed * dt / 0.46;
  }
  return crashed;
}
function updateDriving(dt) {
  const car = player.inCar;
  const throttleRaw = clamp((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - touchAxis.y, -1, 1);
  const steerRaw = clamp((keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0) - touchAxis.x, -1, 1);
  driveThrottle += (throttleRaw - driveThrottle) * damp(throttleRaw ? 6 : 9, dt);
  driveSteer += (steerRaw - driveSteer) * damp(12, dt);
  const prevSpeed = car.speed;
  const crashed = driveCarPhysics(car, dt, driveThrottle, driveSteer, !!keys.Space);
  if (crashed) {
    const impact = Math.abs(prevSpeed);
    car.speed *= 0.3; car.health -= Math.min(34, impact * 1.1);
    AudioSys.crash(impact > 18);
    if (impact > 16) damage(Math.min(16, (impact - 14) * 0.55)); // capped: one wall != death
    if (car.health <= 35) toast('Car is smoking — visit Vice Bay Customs (gold wrench on map)');
    if (car.health <= 0) { explodeCar(car); }
  }
  // car vs car
  for (const other of cars) {
    if (other === car) continue;
    if (other.driver === 'police' && !other.active) continue; // hidden pool: no collider
    const d = Math.hypot(car.pos.x - other.pos.x, car.pos.z - other.pos.z);
    if (d < 3.7 && d > 0.001) {
      const push = (3.7 - d) / 2, nx = (car.pos.x - other.pos.x) / d, nz = (car.pos.z - other.pos.z) / d;
      car.pos.x += nx * push; car.pos.z += nz * push;
      if (other.driver !== 'police') { other.pos.x -= nx * push; other.pos.z -= nz * push;
        other.group.position.copy(other.pos); }
      if (Math.abs(car.speed) > 6 && G.elapsed - (car.bumpAt || 0) > 0.7) {
        car.bumpAt = G.elapsed;
        AudioSys.crash(Math.abs(car.speed) > 18);
        car.health -= Math.min(18, Math.abs(car.speed) * 0.5);
        other.health -= Math.min(20, Math.abs(car.speed) * 0.6);
        if (other.driver === 'police') commitCrime(3, 'Rammed police');
        else if (policeNear(60)) commitCrime(1, 'Hit and run');
        car.speed *= 0.5;
        if (other.health <= 0 && !other.exploded) explodeCar(other);
      }
    }
  }
  // smoke when damaged
  car.group.position.y = car.health < 35 ? Math.sin(G.elapsed * 31) * 0.02 : 0;
  player.pos.copy(car.pos);
  const mph = Math.round(Math.abs(car.speed) * 2.237);
  if (mph !== updateDriving._mph) { updateDriving._mph = mph; els.speed.textContent = mph; }
  if (Math.abs(car.speed) > 4 && G.elapsed - lastMouseAt > 1.4) {
    camYawT += angDiff(car.heading + Math.PI, camYawT) * damp(1.9, dt); // settle behind car
  }
  // speeding near police
  if (Math.abs(car.speed) > 27 && policeNear(38) && G.elapsed - G.lastCrimeAt > 8) commitCrime(1, 'Reckless driving');
  checkMissionProgress(dt);
}

// ---------- traffic AI ----------
function obstacleAhead(car, dist) {
  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  const test = (x, z, r) => {
    const dx = x - car.pos.x, dz = z - car.pos.z;
    const ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx);
    return ahead > 2 && ahead < dist && side < r;
  };
  if (test(player.pos.x, player.pos.z, 2.2)) return true;
  for (const o of cars) if (o !== car && test(o.pos.x, o.pos.z, 2.15)) return true;
  for (const p of peds) if (!p.down && test(p.pos.x, p.pos.z, 1.6)) return true;
  return false;
}
function updateTraffic(dt) {
  for (const car of traffic) {
    if (car.exploded) continue; // burning wreck until its visible respawn
    car.aiAcc += dt;
    if (car.pos.distanceToSquared(player.pos) > 27225 && car.aiAcc < 0.05) continue; // far: 20Hz
    const cdt = car.aiAcc; car.aiAcc = 0;
    car.turnCooldown -= cdt;
    const blocked = obstacleAhead(car, 11);
    const targetSpeed = blocked ? 0 : car.cruise;
    if (blocked && G.elapsed > car.honkAt && Math.random() < cdt * 0.5) { car.honkAt = G.elapsed + 4; AudioSys.horn(); }
    const throttle = car.speed < targetSpeed - 0.4 ? 0.55 : car.speed > targetSpeed + 0.4 ? -0.7 : 0;
    // turn at intersections: when crossing a perpendicular road centre
    const vertical = Math.abs(Math.cos(car.heading)) > 0.7;
    const along = vertical ? car.pos.z : car.pos.x;
    const cross = vertical ? nearestRoadZ(along) : nearestRoadX(along);
    let steerIn = 0;
    if (car.turnCooldown <= 0 && Math.abs(along - cross) < 1.6 && Math.abs(car.speed) > 2) {
      const choice = pick(['straight', 'straight', 'left', 'right']);
      if (choice !== 'straight') {
        const turn = choice === 'left' ? Math.PI / 2 : -Math.PI / 2;
        car.heading += turn;
        // snap into the correct right-hand lane of the new road
        if (Math.abs(Math.cos(car.heading)) > 0.7) { // now vertical
          car.pos.x = nearestRoadX(car.pos.x) + (Math.cos(car.heading) > 0 ? -4 : 4); car.pos.z = cross;
        } else {
          car.pos.z = nearestRoadZ(car.pos.z) + (Math.sin(car.heading) > 0 ? 4 : -4); car.pos.x = cross;
        }
        car.turnCooldown = 4;
      } else car.turnCooldown = 2.5;
    }
    // gentle lane keeping toward lane centre
    const laneTarget = vertical
      ? nearestRoadX(car.pos.x) + (Math.cos(car.heading) > 0 ? -4 : 4)
      : nearestRoadZ(car.pos.z) + (Math.sin(car.heading) > 0 ? 4 : -4);
    const laneErr = vertical ? laneTarget - car.pos.x : laneTarget - car.pos.z;
    steerIn = clamp((vertical ? (Math.cos(car.heading) > 0 ? -laneErr : laneErr)
                              : (Math.sin(car.heading) > 0 ? laneErr : -laneErr)) * 0.22, -0.7, 0.7);
    driveCarPhysics(car, cdt, throttle, steerIn, false);
    car.speed = clamp(car.speed, 0, car.cruise + 2);
    // wrap at world edge: respawn on a random road, fully visible (audit fix:
    // group transform + visibility are reset, not just the logical position)
    if (car.pos.x < BOUND.minX + 8 || car.pos.x > 158 || Math.abs(car.pos.z) > 368) {
      car.pos.copy(roadPointNear(player.pos, 90, 260));
      car.heading = pick([0, Math.PI, Math.PI / 2, -Math.PI / 2]);
      resetCarVisual(car, true); car.speed = car.cruise * 0.6; updateCulling();
    }
    if (car.health <= 0 && !car.exploded) explodeCar(car);
  }
}

// ---------- pedestrians ----------
function updatePeds(frameDt) {
  let dt = frameDt;
  for (const ped of peds) {
    if (ped.down) {
      ped.respawnAt -= frameDt;
      if (ped.respawnAt <= 0) resetPed(ped, false);
      continue;
    }
    ped.aiAcc = (ped.aiAcc || 0) + frameDt;
    if (ped.pos.distanceToSquared(player.pos) > 22500 && ped.aiAcc < 0.06) continue; // far: ~16Hz
    dt = ped.aiAcc; ped.aiAcc = 0;
    // flee fast cars / gunfire
    const threatCar = player.inCar && Math.abs(player.inCar.speed) > 8 &&
      ped.pos.distanceTo(player.pos) < 13;
    if (threatCar) ped.flee = 1.6;
    let vx = 0, vz = 0, speed = ped.speed;
    if (ped.flee > 0) {
      ped.flee -= dt; speed = 5.6;
      const dx = ped.pos.x - player.pos.x, dz = ped.pos.z - player.pos.z, d = Math.hypot(dx, dz) || 1;
      vx = dx / d; vz = dz / d;
    } else {
      if (ped.axis === 'z') vz = ped.dir; else vx = ped.dir;
      if (Math.random() < dt * 0.05) ped.dir *= -1;
      const along = ped.axis === 'z' ? ped.pos.z : ped.pos.x;
      if (Math.abs(along) > 362) ped.dir = along > 0 ? -1 : 1;
    }
    ped.pos.x += vx * speed * dt; ped.pos.z += vz * speed * dt;
    collide(ped.pos, 0.5);
    ped.heading += angDiff(Math.atan2(vx, vz), ped.heading) * Math.min(1, dt * 9);
    ped.phase += dt * speed * 1.7;
    animateWalk(ped, ped.phase, ped.flee > 0 ? 1.3 : 0.8);
    ped.group.position.set(ped.pos.x, Math.abs(Math.sin(ped.phase)) * 0.05, ped.pos.z);
    ped.group.rotation.y = ped.heading;
    // run over?
    const car = player.inCar;
    if (car && Math.abs(car.speed) > 4.5 && ped.pos.distanceTo(car.pos) < 1.9) {
      ped.down = 1; ped.respawnAt = 14;
      ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
      commitCrime(2, 'Hit a pedestrian');
      toast('You hit a pedestrian!', 1800); AudioSys.crash(false);
      car.speed *= 0.82;
      if (G.mission?.type === 'taxi' && G.mission.stage === 1) { /* passenger aboard: fine + warn */ }
    }
  }
}

// ---------- police & wanted ----------
// Rebalanced (Kevin: "cops insane ram full speed through walls, smack
// immediately die no escape"). Now: road-following pursuit with corner
// braking, building collision on the car body, a speed cap near the player
// (block/pit at low stars; capped ram only at 4-5 stars), fair spawn
// distance, officers who get OUT and shoot with a long TTK, bust only when
// stopped next to an officer on foot, and heat that decays when you break
// line of sight / open a gap.
function copSpawn(cop) {
  cop.pos.copy(roadPointNear(player.pos, COP.spawnMin, COP.spawnMax));
  cop.heading = Math.atan2(player.pos.x - cop.pos.x, player.pos.z - cop.pos.z);
  resetCarVisual(cop); // visible, undamaged, correct paint/tyres/scale
  cop.active = true; cop.mode = 'drive'; cop.stuckT = 0; cop.reverseUntil = 0;
  cop.leaving = false; cop.los = true; cop.losT = 0;
  const off = cop.officer;
  off.mode = 'car'; off.down = false; off.health = 100; off.group.visible = false;
  updateCulling();
}
function officerExit(cop) {
  const off = cop.officer;
  const side = new THREE.Vector3(Math.cos(cop.heading), 0, -Math.sin(cop.heading));
  off.pos.copy(cop.pos).addScaledVector(side, 2.5); off.pos.y = 0;
  collide(off.pos, 0.55);
  off.heading = Math.atan2(player.pos.x - off.pos.x, player.pos.z - off.pos.z);
  off.mode = 'foot'; off.burstLeft = 0;
  off.pauseUntil = G.elapsed + rand(0.8, 1.4); // grace beat before first shots
  off.nextShotAt = 0; off.strafeT = rand(1.2, 2.4); off.strafeDir = pick([-1, 1]);
  resetCharacterVisual(off);
  off.group.position.copy(off.pos); off.group.rotation.y = off.heading;
  cop.mode = 'foot';
}
function officerEnter(cop) {
  cop.officer.mode = 'car'; cop.officer.group.visible = false; cop.mode = 'drive';
}
function officerFire(cop, dist, playerSpeed) {
  const off = cop.officer;
  const from = _tmpV.set(off.pos.x + Math.sin(off.heading) * 0.65, 1.48,
    off.pos.z + Math.cos(off.heading) * 0.65).clone();
  // Spread + movement make plenty of rounds miss; damage per hit is COP.damage
  // (17 hits to kill from full health, more with armor / regen / cover).
  let hitChance = 0.52 - dist * 0.0075;
  if (player.crouching) hitChance -= 0.13;                        // low profile
  if (!player.inCar && playerSpeed > 6) hitChance -= 0.16;       // sprinting target
  else if (!player.inCar && playerSpeed > 2.5) hitChance -= 0.08;
  if (player.inCar) hitChance -= Math.min(0.3, Math.abs(player.inCar.speed) * 0.012);
  hitChance = clamp(hitChance, 0.1, 0.55);
  const hit = Math.random() < hitChance;
  const aimY = player.inCar ? 0.95 : 1.3;
  const to = new THREE.Vector3(
    player.pos.x + (hit ? rand(-0.25, 0.25) : rand(-1.9, 1.9)), aimY + rand(-0.2, 0.35),
    player.pos.z + (hit ? rand(-0.25, 0.25) : rand(-1.9, 1.9)));
  spawnTracer(from, to);
  spawnParticles(from, 2, 0xffc53d, 1.4, 0.16, 0.09, 0, 0.4);
  if (dist < 55) AudioSys.shot('pistol');
  if (hit && !G.inside) {
    const footCount = police.filter(c2 => c2.active && c2.officer.mode === 'foot').length;
    damage(footCount >= 3 ? COP.damage - 1 : COP.damage, 'police');
    if (!G.copWarned) { G.copWarned = true;
      toast('Officers firing — break line of sight or grab armor (blue blips)', 2600); }
  }
}
function updateOfficer(cop, dt) {
  const off = cop.officer;
  if (off.down) {
    off.respawnAt -= dt;
    if (off.respawnAt <= 0) { // officer + car recycle, fully reset
      cop.active = false; cop.group.visible = false; off.group.visible = false;
      off.down = false; off.health = 100; off.mode = 'car'; cop.mode = 'drive';
      resetCarVisual(cop); cop.group.visible = false; // pool-hidden until next spawn
    }
    return;
  }
  const playerSpeed = player.inCar ? Math.abs(player.inCar.speed) : player.speed;
  const dist = off.pos.distanceTo(player.pos);
  // line of sight, throttled (cover actually works)
  off.losT = (off.losT || 0) - dt;
  if (off.losT <= 0) { off.losT = 0.22;
    off.los = !lineBlocked(off.pos.x, off.pos.z, player.pos.x, player.pos.z); }
  if (off.los && dist < 95) G.lastSeenAt = G.elapsed;

  let mx = 0, mz = 0, moveSpeed = 0;
  if (off.mode === 'return') {
    const dx = cop.pos.x - off.pos.x, dz = cop.pos.z - off.pos.z, d = Math.hypot(dx, dz);
    if (d < 2.1) { officerEnter(cop); return; }
    mx = dx / d; mz = dz / d; moveSpeed = 5.8;
    off.heading = Math.atan2(mx, mz);
  } else {
    off.heading = Math.atan2(player.pos.x - off.pos.x, player.pos.z - off.pos.z);
    const toPlayerX = (player.pos.x - off.pos.x) / (dist || 1);
    const toPlayerZ = (player.pos.z - off.pos.z) / (dist || 1);
    const bustApproach = player.inCar && playerSpeed < 2.5;
    if (bustApproach) { // walk to the driver's door to make the arrest
      if (dist > 3.4) { mx = toPlayerX; mz = toPlayerZ; moveSpeed = 4.8; }
    } else if (!off.los && dist > 9) { // no shot: close in / flank to regain LOS
      mx = toPlayerX; mz = toPlayerZ; moveSpeed = 5.4;
    } else if (dist > 19) { mx = toPlayerX; mz = toPlayerZ; moveSpeed = 5.2; }
    else if (dist < 10.5) { mx = -toPlayerX; mz = -toPlayerZ; moveSpeed = 3.6; } // keep standoff
    else { // in range: strafe between cover points, flip direction periodically
      off.strafeT -= dt;
      if (off.strafeT <= 0) { off.strafeT = rand(1.3, 2.6); off.strafeDir *= -1; }
      mx = -toPlayerZ * off.strafeDir; mz = toPlayerX * off.strafeDir; moveSpeed = 2.7;
    }
    // shooting: bursts with real pauses, only with LOS and in range
    if (G.wanted > 0 && !G.dead && !G.inside && off.los && dist < COP.range &&
        !(player.inCar && playerSpeed > 9)) {
      if (G.elapsed >= off.pauseUntil) {
        if (off.burstLeft <= 0) off.burstLeft = COP.burst;
        if (G.elapsed >= off.nextShotAt) {
          officerFire(cop, dist, playerSpeed);
          off.burstLeft--; off.nextShotAt = G.elapsed + COP.burstGap;
          if (off.burstLeft <= 0) off.pauseUntil = G.elapsed + rand(COP.pauseMin, COP.pauseMax);
        }
      }
    }
  }
  if (moveSpeed > 0) {
    off.pos.x += mx * moveSpeed * dt; off.pos.z += mz * moveSpeed * dt;
    collide(off.pos, 0.55);
    off.walkPhase += dt * moveSpeed * 1.6;
    animateWalk(off, off.walkPhase, 0.95, false);
  } else animateWalk(off, off.walkPhase, 0, false);
  // aim pose: two-handed pistol grip toward the player
  const k = damp(12, dt);
  off.armR.rotation.x += (-1.42 - off.armR.rotation.x) * k;
  off.foreR.rotation.x += (-0.28 - off.foreR.rotation.x) * k;
  off.armL.rotation.x += (-1.3 - off.armL.rotation.x) * k;
  off.foreL.rotation.x += (-0.55 - off.foreL.rotation.x) * k;
  off.gun.visible = true;
  off.group.position.set(off.pos.x, Math.abs(Math.sin(off.walkPhase)) * 0.04, off.pos.z);
  off.group.rotation.y = off.heading;
}
function updatePolice(dt) {
  const wantCount = G.dead ? 0 : Math.min(4, G.wanted);
  const playerSpeed = player.inCar ? Math.abs(player.inCar.speed) : player.speed;
  let nearest = 1e9, anyLOS = false;
  police.forEach((cop, i) => {
    if (cop === player.inCar) { cop.active = false; return; } // stolen police car stays yours
    if (i < wantCount && !cop.active && !cop.officer.down && !cop.exploded) copSpawn(cop);
    if (!cop.active) return;
    const dist = cop.pos.distanceTo(player.pos);
    const offDist = cop.officer.mode === 'foot' ? cop.officer.pos.distanceTo(player.pos) : dist;
    nearest = Math.min(nearest, offDist);
    if (i >= wantCount && dist > 150 && cop.officer.mode === 'car') {
      cop.active = false; cop.group.visible = false; cop.speed = 0; return;
    }
    const flash = Math.sin(G.elapsed * 11 + i * 2) > 0;
    cop.lightbar[0].emissiveIntensity = flash ? 3.2 : 0.25;
    cop.lightbar[1].emissiveIntensity = flash ? 0.25 : 3.2;
    if (cop.health <= 0 && !cop.exploded) { explodeCar(cop); return; }
    if (cop.exploded) return;
    // LOS from the car (throttled), for heat/escape logic
    cop.losT -= dt;
    if (cop.losT <= 0) { cop.losT = 0.25;
      cop.los = !lineBlocked(cop.pos.x, cop.pos.z, player.pos.x, player.pos.z); }
    if ((cop.los && dist < 100) || (cop.officer.mode === 'foot' && cop.officer.los)) {
      anyLOS = true; G.lastSeenAt = G.elapsed;
    }
    if (cop.officer.down) { // car sits with lights on while the officer is down
      driveCarPhysics(cop, dt, cop.speed > 0.5 ? -1 : 0, 0, false);
      updateOfficer(cop, dt); return;
    }
    const footWanted = !player.inCar || playerSpeed < 2.5;
    if (cop.mode === 'drive' && footWanted && G.wanted > 0 &&
        dist < COP.stopDist + 8 && Math.abs(cop.speed) < 3.5) officerExit(cop);
    if (cop.mode === 'foot') {
      driveCarPhysics(cop, dt, cop.speed > 0.5 ? -1 : 0, 0, false); // parked, lights flashing
      if (cop.officer.mode === 'foot' && (!footWanted || G.wanted === 0 ||
          cop.officer.pos.distanceTo(player.pos) > 42 ||
          (playerSpeed > 6.5 && cop.officer.pos.distanceTo(player.pos) > 27)))
        cop.officer.mode = 'return'; // player broke away: back to the car, resume pursuit
      updateOfficer(cop, dt);
      return;
    }
    if (cop.leaving) { // wanted cleared: drive off and despawn out of sight
      const away = Math.atan2(cop.pos.x - player.pos.x, cop.pos.z - player.pos.z);
      driveCarPhysics(cop, dt, 0.7, clamp(angDiff(away, cop.heading) * 1.4, -1, 1), false);
      if (dist > 120) { cop.active = false; cop.group.visible = false; cop.leaving = false; }
      return;
    }
    // ---- road-following pursuit ----
    const pv = player.inCar ? player.inCar.speed : 0;
    const ph = player.inCar ? player.inCar.heading : player.heading;
    let tx = player.pos.x + Math.sin(ph) * pv * 0.45;
    let tz = player.pos.z + Math.cos(ph) * pv * 0.45;
    if (player.inCar && G.wanted < COP.ramStars && dist < 24) {
      // low stars: pull alongside / pit position, do not spear the player
      const side = (i % 2 ? 1 : -1);
      tx += Math.cos(ph) * side * 3.4 - Math.sin(ph) * 1.2;
      tz += -Math.sin(ph) * side * 3.4 - Math.cos(ph) * 1.2;
    }
    let wx = tx, wz = tz;
    const sameCorridor = Math.abs(cop.pos.x - nearestRoadX(tx)) < 11 ||
                         Math.abs(cop.pos.z - nearestRoadZ(tz)) < 11;
    if (dist > 34 && !(sameCorridor && cop.los)) {
      // route via the intersection that minimises cop->corner->player
      const candA = [nearestRoadX(tx), nearestRoadZ(cop.pos.z)];
      const candB = [nearestRoadX(cop.pos.x), nearestRoadZ(tz)];
      const cost = ([cx2, cz2]) => Math.hypot(cx2 - cop.pos.x, cz2 - cop.pos.z) +
                                   Math.hypot(tx - cx2, tz - cz2);
      const best = cost(candA) < cost(candB) ? candA : candB;
      if (Math.hypot(best[0] - cop.pos.x, best[1] - cop.pos.z) > 9) { wx = best[0]; wz = best[1]; }
    }
    const desired = Math.atan2(wx - cop.pos.x, wz - cop.pos.z);
    const diff = angDiff(desired, cop.heading);
    let steerIn = clamp(diff * 1.55, -1, 1);
    const topSpeed = 25 + G.wanted * 1.7; // sedan does 42: escape is always possible
    let desiredSpeed = topSpeed;
    const ad = Math.abs(diff);
    if (ad > 1.1) desiredSpeed = Math.min(desiredSpeed, 7);       // corner braking
    else if (ad > 0.55) desiredSpeed = Math.min(desiredSpeed, 12);
    else if (ad > 0.3) desiredSpeed = Math.min(desiredSpeed, 18);
    if (footWanted) // stop at standoff distance and let the officer out
      desiredSpeed = Math.min(desiredSpeed, clamp((dist - COP.stopDist) * 0.8, 0, topSpeed));
    else if (dist < 17) // closing cap: match speed + a little, no full-speed ram
      desiredSpeed = Math.min(desiredSpeed,
        playerSpeed + (G.wanted >= COP.ramStars ? 7 : 3.5) + clamp(dist - 7, 0, 10) * 0.5);
    // obstacle probe: brake and steer around buildings/props instead of clipping
    const probeD = 5 + Math.abs(cop.speed) * 0.55;
    const px = cop.pos.x + Math.sin(cop.heading) * probeD;
    const pz = cop.pos.z + Math.cos(cop.heading) * probeD;
    if (lineBlocked(cop.pos.x, cop.pos.z, px, pz)) {
      desiredSpeed = Math.min(desiredSpeed, 7);
      const lx = cop.pos.x + Math.sin(cop.heading + 0.7) * probeD;
      const lz = cop.pos.z + Math.cos(cop.heading + 0.7) * probeD;
      steerIn = clamp(steerIn + (lineBlocked(cop.pos.x, cop.pos.z, lx, lz) ? -0.8 : 0.8), -1, 1);
    }
    let throttle;
    if (G.elapsed < cop.reverseUntil) { throttle = -1; steerIn = -steerIn; }
    else throttle = cop.speed < desiredSpeed - 1 ? 1 : cop.speed > desiredSpeed + 1.6 ? -1 : 0;
    const prevX = cop.pos.x, prevZ = cop.pos.z;
    driveCarPhysics(cop, dt, throttle, steerIn, false);
    cop.speed = clamp(cop.speed, -10, topSpeed);
    // stuck against a wall/corner: reverse out instead of grinding through it
    if (throttle > 0 && Math.hypot(cop.pos.x - prevX, cop.pos.z - prevZ) < dt * 0.7 && dist > 12) {
      cop.stuckT += dt;
      if (cop.stuckT > 1.4) { cop.stuckT = 0; cop.reverseUntil = G.elapsed + 0.95; }
    } else cop.stuckT = Math.max(0, cop.stuckT - dt * 2);
    // ---- contact: capped, cooled-down, high-stars only for real damage ----
    if (dist < 3.9 && G.elapsed - cop.ramAt > COP.ramCooldown) {
      if (player.inCar && Math.abs(cop.speed) > 9) {
        cop.ramAt = G.elapsed;
        if (G.wanted >= COP.ramStars) {
          player.inCar.health -= COP.ramCarDamage; AudioSys.crash(true);
          toast('Police ram!', 1100);
          if (player.inCar.health <= 0) explodeCar(player.inCar);
        } else { player.inCar.health -= 1; AudioSys.crash(false); } // gentle bump / pit nudge
        cop.speed *= 0.55;
      } else if (!player.inCar && cop.speed > 11 && G.wanted >= COP.ramStars) {
        cop.ramAt = G.elapsed;
        damage(COP.ramDamage, 'police ram'); toast('Clipped by police!', 1300);
        cop.speed *= 0.4;
      }
    }
    if (!player.inCar && G.wanted < COP.ramStars && dist < 9)
      cop.speed = Math.min(cop.speed, 2.5); // never run the player over at low stars
  });
  // ---- bust: only stopped, on foot, next to an officer (not a moving car) ----
  const officerClose = police.some(c2 => c2.active && c2.officer.mode === 'foot' && !c2.officer.down &&
    c2.officer.pos.distanceTo(player.pos) < 4.6);
  if (G.wanted > 0 && officerClose && playerSpeed < 1.6 && !G.dead && !G.inside) {
    G.bust += dt / 2.8;
    if (G.bust >= 1) { G.bust = 0; die('BUSTED'); }
  } else G.bust = Math.max(0, G.bust - dt * 0.6);
  els.bustWrap.style.display = G.bust > 0.02 ? 'block' : 'none';
  els.bustFill.style.width = (G.bust * 100) + '%';
  // ---- heat decay: break LOS or open a gap and stars fall off ----
  if (G.wanted > 0) {
    const escaped = nearest > COP.escapeRadius || (!anyLOS && nearest > 42);
    if (escaped && G.elapsed - G.lastCrimeAt > 9) {
      G.escapeT += dt;
      const need = G.wanted <= 2 ? 9 : 13;
      if (G.escapeT >= need) {
        G.escapeT = 0; G.wanted--; G.lastCrimeAt = G.elapsed - 4;
        toast(G.wanted ? `Heat cooling… ${'★'.repeat(G.wanted)}` : 'You lost the cops', 1700);
        if (!G.wanted) {
          AudioSys.ding(); G.copWarned = false;
          for (const c2 of police) if (c2.active) {
            if (c2.officer.mode === 'foot') c2.officer.mode = 'return';
            c2.leaving = true;
          }
        }
        refreshHUD(true);
      }
    } else G.escapeT = Math.max(0, G.escapeT - dt * 0.7);
  } else G.copWarned = false;
  // ---- health regen after a few seconds without taking damage ----
  if (!G.dead && G.health < 100 && G.elapsed - G.lastDamageAt > 7) {
    G.health = Math.min(100, G.health + dt * (G.wanted ? 3.2 : 6));
    refreshHUD();
  }
}

// ---------- interact: houses / dealership / robbery / garage ----------
const menuEl = $('menu');
let menuOpen = false;
function closeMenu() { if (!menuOpen) return; menuOpen = false; menuEl.style.display = 'none'; tryPointerLock(); }
function openMenu(html) { menuOpen = true; menuEl.innerHTML = html; menuEl.style.display = 'block'; clearKeys(); exitPointerLock(); }
const DEALER_CARS = [
  { kind: 'sport', name: 'Vortex Coupe', price: 3500, color: 0x19b8d6 },
  { kind: 'muscle', name: 'Bayline Muscle', price: 4200, color: 0x14181d },
  { kind: 'supercar', name: 'Aurora GT Supercar', price: 9500, color: 0xff7a1a },
  { kind: 'supercar', name: 'Neon Viper Supercar', price: 12500, color: 0xff4fa3 },
  { kind: 'suv', name: 'Palms Luxury SUV', price: 5200, color: 0xf2f2f2 },
];
function openDealer() {
  openMenu(`<h3>🏎 VICE BAY MOTORS</h3><p>Balance $${Math.round(G.money).toLocaleString()} · bought cars spawn on the lot, yours to keep</p>` +
    DEALER_CARS.map((c, i) => {
      const spec = CAR_SPECS[c.kind], owned = G.ownedCars.includes(c.name);
      return `<button data-car="${i}" ${G.money < c.price && !owned ? 'disabled' : ''}>
        <span>${c.name}<br><small>${spec.label} · top ${Math.round(spec.top * 2.237)} mph</small></span>
        <span>${owned ? 'OWNED · SPAWN' : '$' + c.price.toLocaleString()}</span></button>`;
    }).join('') + `<button data-car="close"><span>Close</span><span>Esc</span></button>`);
  menuEl.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.car === 'close') { closeMenu(); return; }
    const c = DEALER_CARS[+b.dataset.car], owned = G.ownedCars.includes(c.name);
    if (!owned) {
      if (G.money < c.price) { toast('Not enough money — rob a bank or run jobs'); return; }
      G.money -= c.price; G.ownedCars.push(c.name);
      toast(`🏎 You bought the ${c.name}!`);
    }
    const car = placeCar(buildCar(c.color, c.kind), DEALER.x - 13, DEALER.z, -Math.PI / 2);
    car.owned = true; car.stolen = true;
    closeMenu(); refreshHUD(); persist(); AudioSys.ding();
    toast('Your car is on the lot — press E to drive', 2600);
  }));
}
const GARAGE_MARKER = new THREE.Vector3(GARAGE.x, 0, GARAGE.z + 16);
let _propSpots = null;
function nearestProperty() {
  if (!_propSpots) _propSpots = [
    ...HOUSES.map(h => ({ type: 'house', ref: h, door: h.door })),
    ...STORES.map(st => ({ type: 'store', ref: st, door: st.door })),
    { type: 'bank', ref: BANK, door: BANK.door },
    { type: 'dealer', ref: DEALER, door: DEALER.door },
  ];
  let best = null, bd = 56.25; // 7.5^2
  for (const sp of _propSpots) {
    const d = player.pos.distanceToSquared(sp.door);
    if (d < bd) { bd = d; best = sp; }
  }
  return best;
}
function insideTarget() {
  if (player.inCar) return null;
  for (const t of [...STORES, BANK]) {
    const r = t.insideRect;
    if (r && player.pos.x > r.minX && player.pos.x < r.maxX &&
        player.pos.z > r.minZ && player.pos.z < r.maxZ) return t;
  }
  return null;
}
function fadeTeleport(pos, heading, camYawVal) {
  if (els.fade) { els.fade.style.opacity = 1; }
  setTimeout(() => {
    player.pos.set(pos.x, 0, pos.z); player.velX = player.velZ = 0; player.vy = 0; player.grounded = true;
    player.heading = heading; setCamYaw(camYawVal, 0.3);
    player.group.position.copy(player.pos);
    resetCharacterVisual(player); updateCulling(); drawMinimap();
    if (els.fade) els.fade.style.opacity = 0;
  }, 180);
}
function enterInterior(target) {
  AudioSys.carDoor(); // door whoosh/thunk stand-in
  fadeTeleport(target.entry, Math.PI / 2, -Math.PI / 2); // step in, facing the counter
  toast(target.kind === 'bank'
    ? '🏦 Inside the bank — aim your gun at a teller to rob it'
    : `Inside ${target.name} — aim your gun at the clerk to rob it`, 3400);
}
function exitInterior(target) {
  if (G.robbery?.target === target) endRobbery(false);
  fadeTeleport(target.door, -Math.PI / 2, Math.PI / 2);
}
function startRobbery(target, viaAim) {
  if (!target || G.robbery || G.dead || player.inCar) return;
  if (insideTarget() !== target) { toast(`Go inside ${target.name} first (F at the door)`); return; }
  if (curWeapon().melee) { toast('Pull a gun first — Tab weapon wheel'); return; }
  if (G.elapsed < target.cooldownUntil) { toast(`${target.name} was just robbed — come back later`); return; }
  const total = Math.round(rand(target.payout[0], target.payout[1]));
  G.robbery = { target, t: 0, total, paid: 0, cashAt: 0 };
  target.handsUp = true;
  if (target.bag) { target.bag.visible = true; target.bag.scale.setScalar(target.kind === 'bank' ? 0.7 : 0.45); }
  commitCrime(target.stars, `Robbing ${target.name}`);
  AudioSys.alarm(true); AudioSys.cash();
  toast(`🔫 ${target.kind === 'bank' ? 'Tellers' : 'Clerk'} hands up — grabbing the cash, stay at the counter!`, 3000);
}
function endRobbery(complete) {
  const r = G.robbery; if (!r) return;
  G.robbery = null;
  r.target.handsUp = false;
  r.target.cooldownUntil = G.elapsed + (complete ? 150 : 60);
  AudioSys.alarm(false);
  if (r.target.bag) setTimeout(() => { if (!G.robbery) r.target.bag.visible = false; }, 2500);
  if (complete) toast(`💰 Got $${r.paid.toLocaleString()} — get out and lose the cops!`, 3200);
  else if (r.paid > 0) toast(`Robbery cut short — kept $${r.paid.toLocaleString()}`, 2600);
  else toast('Robbery abandoned!');
  refreshHUD(); persist();
}
function updateRobbery(dt) {
  G.inside = insideTarget();
  // clerk/teller hands-up pose + sliding doors for every interior
  for (const t of [...STORES, BANK]) {
    const up = !!t.handsUp;
    for (const c of t.clerks || []) {
      const targetX = up ? -2.75 : -0.15;
      c.armL.rotation.x += (targetX - c.armL.rotation.x) * damp(9, dt);
      c.armR.rotation.x += (targetX - c.armR.rotation.x) * damp(9, dt);
      c.armL.rotation.z += ((up ? 0.5 : 0.08) - c.armL.rotation.z) * damp(9, dt);
      c.armR.rotation.z += ((up ? -0.5 : -0.08) - c.armR.rotation.z) * damp(9, dt);
      if (c.foreL) c.foreL.rotation.x += ((up ? -0.25 : -0.3) - c.foreL.rotation.x) * damp(9, dt);
      if (c.foreR) c.foreR.rotation.x += ((up ? -0.25 : -0.3) - c.foreR.rotation.x) * damp(9, dt);
    }
    if (t.doors) {
      const doorWorldX = t.kind === 'bank' ? t.x - 8.35 : t.x - 7.05;
      const near = Math.abs(player.pos.x - doorWorldX) < 4.2 && Math.abs(player.pos.z - t.z) < 3.2 && !player.inCar;
      for (const d of t.doors) {
        const targetZ = d.closedZ + (near ? d.sd * 1.45 : 0);
        d.mesh.position.z += (targetZ - d.mesh.position.z) * damp(10, dt);
      }
    }
  }
  const r = G.robbery;
  $('robWrap').style.display = r ? 'block' : 'none';
  if (!r) {
    // aim a gun at the clerk/tellers inside -> robbery starts (GTA-style)
    const t = G.inside;
    if (t && aiming && !curWeapon().melee && G.elapsed >= t.cooldownUntil) {
      const dx = t.clerkPos.x - player.pos.x, dz = t.clerkPos.z - player.pos.z;
      const dist = Math.hypot(dx, dz);
      const fx = -Math.sin(camYawT), fz = -Math.cos(camYawT); // camera forward
      if (dist < 17 && dist > 0.1 && (dx * fx + dz * fz) / dist > 0.82) startRobbery(t, true);
    }
    return;
  }
  if (G.dead || player.inCar || G.inside !== r.target) { endRobbery(false); return; }
  r.t += dt;
  // cash pays out over the hold time; leaving early keeps what you grabbed
  const shouldHave = Math.floor(r.total * clamp(r.t / r.target.hold, 0, 1));
  if (shouldHave > r.paid) {
    G.money += shouldHave - r.paid; r.paid = shouldHave; refreshHUD();
  }
  if (G.elapsed > r.cashAt) { r.cashAt = G.elapsed + 0.5; AudioSys.cash(); }
  if (r.target.bag) {
    const base = r.target.kind === 'bank' ? 1.5 : 1;
    r.target.bag.scale.setScalar(base * (0.45 + 0.55 * clamp(r.t / r.target.hold, 0, 1)));
  }
  $('robFill').style.width = clamp(r.t / r.target.hold * 100, 0, 100) + '%';
  const robLabel = $('robWrap').firstChild;
  if (robLabel) robLabel.textContent = `💰 GRABBING CASH $${r.paid.toLocaleString()} — STAY AT THE COUNTER `;
  if (r.t >= r.target.hold) endRobbery(true);
}
function interact() {
  if (menuOpen) { closeMenu(); return; }
  if (player.inCar) { useGarage(); return; }
  const inside = insideTarget();
  if (inside) {
    const nearDoor = player.pos.x < inside.insideRect.minX + 2.6 && Math.abs(player.pos.z - inside.z) < 2.8 && Math.sin(player.heading) < -0.35;
    if (nearDoor && !G.robbery) { exitInterior(inside); return; }
    startRobbery(inside); // F at the counter also starts it (gun required)
    return;
  }
  const spot = nearestProperty();
  if (!spot) { useGarage(); return; }
  if (spot.type === 'dealer') { openDealer(); return; }
  if (spot.type === 'house') {
    const h = spot.ref;
    if (G.houses.includes(h.idx)) {
      G.home = h.idx; G.health = 100; G.armor = 100; refreshHUD(); persist();
      toast(`🏠 ${h.name} — home sweet home (healed, respawn set)`, 2600); AudioSys.ding();
    } else if (G.money >= h.price) {
      G.money -= h.price; G.houses.push(h.idx); G.home = h.idx; G.health = 100; G.armor = 100;
      h.marker.visible = false; refreshHUD(); persist();
      toast(`🏠 You bought ${h.name}! Respawn + heal here`, 3200); AudioSys.ding();
    } else toast(`${h.name} costs $${h.price.toLocaleString()} — you have $${Math.round(G.money).toLocaleString()}`);
    return;
  }
  enterInterior(spot.ref); // store or bank: step inside, then aim at the clerk
}
// owned houses: hide markers
for (const h of HOUSES) if (G.houses.includes(h.idx)) h.marker.visible = false;

// ---------- missions / phone / garage ----------
function togglePhone(force) {
  const was = els.phone.style.display === 'block';
  const show = force ?? !was;
  els.phone.style.display = show ? 'block' : 'none';
  if (show) { clearKeys(); exitPointerLock(); }
  else if (was) tryPointerLock();
}
els.phone.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
  const job = b.dataset.job;
  togglePhone(false);
  if (job === 'cancel') { cancelMission(); toast('Job cancelled'); return; }
  startMission(job);
}));
function startMission(type) {
  cancelMission(true);
  // Jobs spread over the whole 760u map; time/reward scale with real distance.
  const target = randomRoadPoint({ pos: player.pos, d: 70 });
  const dist = player.pos.distanceTo(target);
  const time = Math.round(70 + dist * 0.62);
  if (type === 'taxi') G.mission = { type, stage: 0, target, time, label: 'Pick up the fare' };
  else if (type === 'delivery') G.mission = { type, stage: 0, target, time, label: 'Pick up the package' };
  else G.mission = { type: 'race', stage: 0, target, time: time + 60, checkpoints: 6, label: 'Checkpoint 1/6' };
  missionMarker.position.set(target.x, 0, target.z); missionMarker.visible = true;
  toast(type === 'taxi' ? '🚕 Taxi fare — follow the gold marker'
    : type === 'delivery' ? '📦 Delivery — follow the gold marker' : '🏁 Race — hit every checkpoint');
  AudioSys.ding();
}
function cancelMission(silent) {
  G.mission = null; missionMarker.visible = false; els.objective.style.display = 'none';
}
function completeMission(reward, label) {
  G.jobsDone++; addMoney(reward, label); cancelMission(true); persist();
}
function checkMissionProgress(dt) {
  const m = G.mission; if (!m) return;
  m.time -= dt;
  const dist = Math.round(player.pos.distanceTo(m.target));
  if (els.objective.style.display !== 'block') els.objective.style.display = 'block';
  const objText = `${m.label} · ${dist}m · ${Math.max(0, Math.ceil(m.time))}s`;
  if (objText !== checkMissionProgress._last) {
    checkMissionProgress._last = objText; els.objective.textContent = objText;
  }
  if (m.time <= 0) { toast('Job failed — out of time'); cancelMission(true); return; }
  if (dist > 5.2) return;
  if (m.type === 'race') {
    AudioSys.ding();
    if (m.stage + 1 >= m.checkpoints) { completeMission(650, '🏁 Race won'); return; }
    m.stage++; m.target = randomRoadPoint({ pos: player.pos, d: 90 });
    m.time += 45 + player.pos.distanceTo(m.target) * 0.4;
    m.label = `Checkpoint ${m.stage + 1}/${m.checkpoints}`;
    missionMarker.position.set(m.target.x, 0, m.target.z);
    toast(m.label, 1200);
  } else if (m.stage === 0) {
    m.stage = 1;
    m.dest = randomRoadPoint({ pos: player.pos, d: 90 });
    m.reward = Math.round(140 + m.target.distanceTo(m.dest) * 1.35);
    m.target = m.dest; m.time = Math.max(m.time, 60 + player.pos.distanceTo(m.dest) * 0.62);
    m.label = m.type === 'taxi' ? 'Drop off the fare' : 'Deliver the package';
    missionMarker.position.set(m.target.x, 0, m.target.z);
    toast(m.type === 'taxi' ? 'Fare aboard — drive!' : 'Package loaded — drive!', 1600);
    AudioSys.ding();
  } else {
    completeMission(m.reward || 200, m.type === 'taxi' ? '🚕 Fare complete' : '📦 Delivered');
  }
}
function useGarage() {
  const near = player.pos.distanceToSquared(GARAGE_MARKER) < 81;
  if (!near) { toast('Vice Bay Customs is the cyan marker (SW) — drive there, press F'); return; }
  if (!player.inCar) {
    if (G.money >= 60) { G.money -= 60;
      G.ammoState.pistol.reserve += 48; G.ammoState.smg.reserve += 96; G.ammoState.rifle.reserve += 90;
      toast('Ammo for all guns · -$60'); refreshHUD(); persist(); AudioSys.ding(); }
    else toast('Ammo costs $60');
    return;
  }
  const car = player.inCar, cost = 150;
  if (G.money < cost) { toast(`Repair + respray costs $${cost}`); return; }
  G.money -= cost; car.health = 100;
  car.color = pick(carColors); car.paint.color.set(car.color);
  if (G.wanted > 0 && !policeNear(45)) { G.wanted = Math.max(0, G.wanted - 2); toast('Resprayed — heat reduced!'); }
  else toast('Repaired + resprayed');
  refreshHUD(); persist(); AudioSys.ding();
}

// ---------- weapons / shooting ----------
// lastShotAt/mouseDown declared at top (TDZ)
// particle pool: preallocated meshes reused forever (smoke/fire/sparks/casings)
const _tmpV = new THREE.Vector3();
const particlePool = [], activeParticles = [];
{
  const geo = new THREE.SphereGeometry(1, 6, 5);
  for (let i = 0; i < 260; i++) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0 }));
    m.visible = false; scene.add(m);
    particlePool.push({ m, vel: new THREE.Vector3(), life: 0, maxLife: 1, gravity: -3,
                        baseScale: 0.2, scaleF: 1 });
  }
}
function spawnParticles(pos, n, color, speed, life, size, gravity = -3, up = 2) {
  for (let i = 0; i < n; i++) {
    const pt = particlePool.pop();
    if (!pt) return; // pool exhausted: drop extras instead of allocating
    const a = rand(0, Math.PI * 2);
    pt.m.position.copy(pos);
    pt.m.material.color.setHex(color);
    pt.m.visible = true;
    pt.vel.set(Math.cos(a) * speed * rand(0.2, 1), rand(0.2, 1) * up, Math.sin(a) * speed * rand(0.2, 1));
    pt.life = pt.maxLife = life * rand(0.6, 1.25);
    pt.gravity = gravity;
    pt.baseScale = size * rand(0.6, 1.4); pt.scaleF = 1;
    pt.m.scale.setScalar(pt.baseScale);
    activeParticles.push(pt);
  }
}
function updateParticles(dt) {
  for (let i = activeParticles.length - 1; i >= 0; i--) {
    const pt = activeParticles[i];
    pt.life -= dt;
    if (pt.life <= 0) {
      pt.m.visible = false;
      activeParticles[i] = activeParticles[activeParticles.length - 1];
      activeParticles.pop(); particlePool.push(pt);
      continue;
    }
    pt.vel.y += pt.gravity * dt;
    pt.m.position.addScaledVector(pt.vel, dt);
    if (pt.m.position.y < 0.08) { pt.m.position.y = 0.08; pt.vel.y *= -0.35; }
    pt.m.material.opacity = 0.9 * (pt.life / pt.maxLife);
    pt.scaleF *= 1 + dt * (pt.gravity > 0 ? 1.6 : 0.2); // smoke grows
    pt.m.scale.setScalar(pt.baseScale * pt.scaleF);
  }
}
// tracer pool + one persistent muzzle-flash light (adding/removing lights recompiles shaders)
const tracerPool = [], activeTracers = [];
for (let i = 0; i < 12; i++) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6),
    new THREE.MeshBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0 }));
  m.visible = false; scene.add(m); tracerPool.push({ m, life: 0 });
}
const _tracerDir = new THREE.Vector3(), _upAxis = new THREE.Vector3(0, 1, 0);
function spawnTracer(from, to) {
  const tr = tracerPool.pop(); if (!tr) return;
  _tracerDir.copy(to).sub(from);
  const len = Math.max(0.1, _tracerDir.length());
  tr.m.position.copy(from).addScaledVector(_tracerDir, 0.5);
  tr.m.scale.set(1, len, 1);
  tr.m.quaternion.setFromUnitVectors(_upAxis, _tracerDir.normalize());
  tr.m.material.opacity = 0.95; tr.m.visible = true; tr.life = 0.13;
  activeTracers.push(tr);
}
function updateTracers(dt) {
  for (let i = activeTracers.length - 1; i >= 0; i--) {
    const tr = activeTracers[i];
    tr.life -= dt;
    if (tr.life <= 0) {
      tr.m.visible = false;
      activeTracers[i] = activeTracers[activeTracers.length - 1];
      activeTracers.pop(); tracerPool.push(tr);
    } else tr.m.material.opacity = 0.95 * (tr.life / 0.13);
  }
}
const muzzleLight = new THREE.PointLight(0xffc53d, 0, 16);
scene.add(muzzleLight);
function showHitmarker(kill) {
  els.hitmarker.style.color = kill ? '#ff3b30' : '#ffffff';
  els.hitmarker.style.opacity = 1;
  hitmarkerTimer = 0.28;
}
function reload() {
  const w = curWeapon(); if (w.melee) return;
  const a = curAmmo(); if (a.mag >= w.mag || a.reserve <= 0) return;
  const take = Math.min(w.mag - a.mag, a.reserve);
  a.mag += take; a.reserve -= take; refreshHUD(); persist();
  reloadTimer = 0.9; // posePlayer plays the mag-change animation
  AudioSys.reloadSfx();
  slideAnim = 1;
}
function explodeCar(car) {
  if (car.exploded) return;
  car.exploded = true; car.health = 0; car.speed = 0;
  spawnParticles(_tmpV.set(car.pos.x, 1.2, car.pos.z), 46, 0xff7a2a, 9, 1.1, 0.42, -2, 8);
  spawnParticles(_tmpV.set(car.pos.x, 1.6, car.pos.z), 30, 0x2b2f36, 4, 2.6, 0.55, 2.2, 4);
  spawnParticles(_tmpV.set(car.pos.x, 1, car.pos.z), 22, 0xffd23f, 13, 0.55, 0.16, -9, 7);
  AudioSys.boom();
  car.paint.color.set(0x14161a); car.paint.roughness = 0.95; car.paint.clearcoat = 0;
  toast('💥 Car exploded!');
  const d = car.pos.distanceTo(player.pos);
  if (d < 9) damage(Math.round((9 - d) * 4.5));
  if (player.inCar === car) exitCar();
  // Respawn audit: the wreck stays VISIBLE while it burns, then the same car
  // respawns fully reset (visible, paint/tyres/scale restored) away from the
  // player. Police return to the hidden pool (excluded from all collision).
  car.group.visible = true;
  if (car.driver === 'police') {
    commitCrime(5, 'Blew up a police car');
    if (car.officer && car.officer.mode !== 'car') {
      car.officer.down = true; car.officer.respawnAt = 9;
      car.officer.group.rotation.x = -Math.PI / 2; car.officer.group.position.y = 0.35;
    }
    setTimeout(() => { resetCarVisual(car); car.active = false; car.group.visible = false;
      car.mode = 'drive'; updateCulling(); }, 9000);
  } else {
    const wasTraffic = car.driver === 'traffic';
    setTimeout(() => {
      car.pos.copy(roadPointNear(player.pos, 85, 300));
      car.heading = pick([0, Math.PI, Math.PI / 2, -Math.PI / 2]);
      resetCarVisual(car);
      if (wasTraffic && !traffic.includes(car)) traffic.push(car);
      updateCulling();
    }, 11000);
  }
}
function damageCar(car, amount, hitObj) {
  if (car.exploded) return;
  // tire hit? walk up parents looking for the tire tag
  let node = hitObj, isTire = false;
  while (node) { if (node.userData?.carPart === 'tire') { isTire = true; break; } node = node.parent; }
  if (isTire) {
    const wheel = car.wheels.find(w => { let n = hitObj; while (n) { if (n === w.pivot) return true; n = n.parent; } return false; });
    if (wheel && !wheel.flat) {
      wheel.flat = true; car.tiresPopped++;
      wheel.pivot.position.y = 0.3; wheel.pivot.scale.y = 0.72;
      spawnParticles(_tmpV.set(car.pos.x, 0.5, car.pos.z), 10, 0x22262b, 3, 0.7, 0.14, -4, 2);
      toast('🛞 Tire popped!');
    }
  }
  car.health -= amount;
  if (car.health < 45 && car.health > 0) spawnParticles(_tmpV.set(car.pos.x, 1.1, car.pos.z), 3, 0x3a3f46, 1.2, 1.4, 0.3, 2.4, 2.5);
  if (car.health < 22 && car.health > 0) spawnParticles(_tmpV.set(car.pos.x, 1, car.pos.z), 4, 0xff7a2a, 1.6, 0.8, 0.3, 1.5, 3);
  if (car.health <= 0) explodeCar(car);
}
const raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2(), _muzzlePos = new THREE.Vector3(), _rayEnd = new THREE.Vector3();
const _targets = [], _targetObjs = [];
function shoot() {
  if (!G.started || G.dead || player.inCar) return;
  const w = curWeapon();
  if (G.elapsed - lastShotAt < w.rate) return;
  lastShotAt = G.elapsed;
  if (w.melee) { // fists / bat swing
    gunKick = 1; fireFaceTimer = 0.4; AudioSys.noise(0.09, 0.16, 700);
    for (const ped of peds) if (!ped.down && ped.pos.distanceTo(player.pos) < w.range) {
      ped.down = 1; ped.respawnAt = 16; ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
      commitCrime(2, 'Assault'); toast(w.id === 'bat' ? '🏏 Knocked out!' : '👊 Knocked out!');
      showHitmarker(true);
    }
    for (const car of cars) {
      if (car.driver === 'police' && !car.active) continue;
      const off = car.officer;
      if (off && off.mode === 'foot' && !off.down && off.pos.distanceTo(player.pos) < w.range + 0.6) {
        off.health -= w.damage; commitCrime(3, 'Assaulted an officer'); showHitmarker(off.health <= 0);
        if (off.health <= 0) { off.down = true; off.respawnAt = 11;
          off.group.rotation.x = -Math.PI / 2; off.group.position.y = 0.35; toast('Officer down!', 1500); }
      } else if (car.pos.distanceTo(player.pos) < w.range + 1.4) {
        damageCar(car, w.damage, null); showHitmarker(car.exploded);
      }
    }
    return;
  }
  const a = curAmmo();
  if (a.mag <= 0) {
    AudioSys.beep(1200, 0.05, 'square', 0.08);
    if (a.reserve > 0) reload(); else toast('No ammo — buy at garage/store', 1200);
    return;
  }
  a.mag--; refreshHUD(); persist();
  gunKick = w.id === 'rifle' ? 0.85 : w.id === 'smg' ? 0.45 : 0.65;
  slideAnim = 1; fireFaceTimer = 0.55;
  // recoil: camera pitch kick + a little yaw wander; spread blooms with sustained fire
  camPitchT = clamp(camPitchT - gunKick * 0.016, -0.42, 1.25);
  camYawT += rand(-1, 1) * gunKick * 0.004;
  bloom = Math.min(0.05, bloom + (w.id === 'smg' ? 0.006 : 0.01));
  AudioSys.shot(w.id);
  if (G.inside && !G.robbery) startRobbery(G.inside, true); // firing inside = robbery starts
  if (playerGun?.muzzle) playerGun.muzzle.getWorldPosition(_muzzlePos);
  else _muzzlePos.copy(player.pos).setY(1.5);
  spawnParticles(_muzzlePos, 1, 0xd8a83a, 1.6, 0.8, 0.045, -9, 2.4); // shell casing
  muzzleLight.position.copy(_muzzlePos); muzzleLight.intensity = 36;
  for (const ped of peds) if (!ped.down && ped.pos.distanceTo(player.pos) < 30) ped.flee = 2.2;
  // prefilter by range before raycasting (was: every mesh of every car/ped, per bullet)
  _targets.length = 0; _targetObjs.length = 0;
  const range2 = (w.range + 3) * (w.range + 3);
  for (const ped of peds) if (!ped.down && ped.pos.distanceToSquared(player.pos) < range2) {
    _targets.push({ obj: ped.group, kind: 'ped', ref: ped }); _targetObjs.push(ped.group);
  }
  for (const car of cars) {
    if (car.driver === 'police' && !car.active) continue; // hidden pool car: not shootable
    if (!car.exploded && car.pos.distanceToSquared(player.pos) < range2) {
      _targets.push({ obj: car.group, kind: 'car', ref: car }); _targetObjs.push(car.group);
    }
    const off = car.officer;
    if (off && off.mode === 'foot' && !off.down && off.pos.distanceToSquared(player.pos) < range2) {
      _targets.push({ obj: off.group, kind: 'officer', ref: car }); _targetObjs.push(off.group);
    }
  }
  // hitscan along the camera-centre ray = exactly where the crosshair points.
  // Hip fire is much less accurate; aiming + pacing shots keeps it tight.
  const spread = Math.min(0.075, w.spread * (aiming ? 1 : 5.5) + bloom * (aiming ? 0.6 : 1));
  raycaster.far = w.range;
  raycaster.setFromCamera(_ndc.set(rand(-spread, spread) * 2.2, rand(-spread, spread) * 2.2), camera);
  const hits = _targetObjs.length ? raycaster.intersectObjects(_targetObjs, true) : [];
  spawnTracer(_muzzlePos, hits.length ? hits[0].point : raycaster.ray.at(60, _rayEnd));
  if (hits.length) {
    let node = hits[0].object, found = null;
    while (node && !found) { found = _targets.find(t => t.obj === node); node = node.parent; }
    spawnParticles(hits[0].point, 7, (found?.kind === 'ped' || found?.kind === 'officer') ? 0xc2183a : 0xffc53d, 3.4, 0.45, 0.09, -6, 2.5);
    if (found?.kind === 'ped') {
      const ped = found.ref;
      ped.down = 1; ped.respawnAt = 16;
      ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
      commitCrime(3, 'Shooting'); showHitmarker(true);
    } else if (found?.kind === 'officer') {
      const cop = found.ref, off = cop.officer;
      off.health -= w.damage;
      commitCrime(4, 'Shot an officer'); showHitmarker(off.health <= 0);
      if (off.health <= 0) {
        off.down = true; off.respawnAt = 11;
        off.group.rotation.x = -Math.PI / 2; off.group.position.y = 0.35;
        toast('Officer down!', 1500);
      }
    } else if (found?.kind === 'car') {
      damageCar(found.ref, w.damage, hits[0].object);
      showHitmarker(found.ref.exploded);
      if (found.ref.driver === 'police') commitCrime(4, 'Shot at police');
      else commitCrime(2, 'Shooting');
    }
  } else if (policeNear(75)) commitCrime(2, 'Shots fired');
  if (a.mag === 0 && a.reserve > 0) setTimeout(reload, 280); // auto reload
}
// weapon wheel (hold Tab, move mouse, release to equip) + 1-5 keys
const wheelEl = $('wheel');
let wheelOpen = false, wheelSel = G.weapon;
function renderWheel() {
  wheelEl.innerHTML = WEAPONS.map((w, i) => {
    const ang = (i / WEAPONS.length) * Math.PI * 2 - Math.PI / 2;
    const x = 50 + Math.cos(ang) * 36, y = 50 + Math.sin(ang) * 36;
    const a = G.ammoState[w.id];
    const ammo = w.melee ? '∞' : `${a.mag} / ${a.reserve}`;
    return `<div class="slot ${i === wheelSel ? 'sel' : ''}" style="left:${x}%;top:${y}%;transform:translate(-50%,-50%)">
      <b>${w.icon} ${w.name}</b><small>${ammo}</small></div>`;
  }).join('') + `<div id="wheelCenter">${WEAPONS[wheelSel].icon}<br>${WEAPONS[wheelSel].name}</div>`;
}
function openWheel() { wheelOpen = true; wheelSel = G.weapon; renderWheel(); wheelEl.style.display = 'block'; clearKeys(); exitPointerLock(); }
function closeWheel(equip = true) {
  if (!wheelOpen) return;
  wheelOpen = false; wheelEl.style.display = 'none';
  if (equip && wheelSel !== G.weapon) {
    G.weapon = wheelSel; equipWeaponVisual(); refreshHUD(); persist();
    toast(`${curWeapon().icon} ${curWeapon().name}`, 900); AudioSys.beep(760, 0.07, 'square', 0.1);
  }
  tryPointerLock(); // release-Tab should hand the mouse straight back
}
addEventListener('pointermove', e => {
  if (!wheelOpen) return;
  const dx = e.clientX - innerWidth / 2, dy = e.clientY - innerHeight / 2;
  if (Math.hypot(dx, dy) < 42) return;
  let ang = Math.atan2(dy, dx) + Math.PI / 2;
  if (ang < 0) ang += Math.PI * 2;
  const sel = Math.round(ang / (Math.PI * 2 / WEAPONS.length)) % WEAPONS.length;
  if (sel !== wheelSel) { wheelSel = sel; renderWheel(); AudioSys.beep(980, 0.04, 'sine', 0.06); }
});

// ---------- multiplayer client (optional; single-player unaffected) ----------
const chatInputEl = $('chatInput'), chatLogEl = $('chatLog');
const net = { ws: null, id: null, remotes: new Map(), sendTimer: 0, name: localStorage.getItem('gtaAtHomeName') || '' };
function chatLine(text) {
  const div = document.createElement('div'); div.textContent = text;
  chatLogEl.appendChild(div);
  while (chatLogEl.children.length > 6) chatLogEl.firstChild.remove();
  setTimeout(() => div.remove(), 9000);
}
function openChat() {
  if (!net.ws) { toast('Multiplayer: add ?server=ws://HOST:8080 to the URL (see README)', 2600); return; }
  chatInputEl.style.display = 'block'; // set before exiting lock (auto-pause guard)
  exitPointerLock();
  chatInputEl.focus(); clearKeys();
}
chatInputEl.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = chatInputEl.value.trim();
    if (text && net.ws?.readyState === 1) net.ws.send(JSON.stringify({ type: 'chat', text }));
    chatInputEl.value = ''; chatInputEl.style.display = 'none'; chatInputEl.blur(); tryPointerLock();
  } else if (e.key === 'Escape') { chatInputEl.style.display = 'none'; chatInputEl.blur(); tryPointerLock(); }
});
function nameSprite(name, color) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 56;
  const g = cv.getContext('2d');
  g.font = '900 30px Arial'; g.textAlign = 'center';
  g.strokeStyle = 'rgba(0,0,0,0.85)'; g.lineWidth = 7; g.strokeText(name, 128, 38);
  g.fillStyle = color || '#fff'; g.fillText(name, 128, 38);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sp.scale.set(4.6, 1, 1); sp.position.y = 3.1;
  return sp;
}
function connectNet() {
  const params = new URLSearchParams(location.search);
  let url = params.get('server');
  if (!url && params.has('mp')) url = `ws://${location.host}`;
  if (!url) { els.net.textContent = ''; els.net.style.display = 'none'; return; } els.net.style.display = 'block';
  if (!net.name) {
    net.name = (prompt('Your name in Vice Bay:', 'Player' + Math.floor(rand(100, 999))) || 'Player').slice(0, 24);
    try { localStorage.setItem('gtaAtHomeName', net.name); } catch { /* noop */ }
  }
  try { net.ws = new WebSocket(url); } catch { els.net.textContent = 'Multiplayer: bad server URL'; return; }
  els.net.textContent = 'Multiplayer: connecting…';
  net.ws.onopen = () => {
    net.ws.send(JSON.stringify({ type: 'join', name: net.name, color: '#ff4fa3' }));
    els.net.textContent = 'Multiplayer: connected · Enter = chat';
  };
  net.ws.onclose = () => { els.net.textContent = 'Multiplayer: disconnected'; net.ws = null;
    for (const r of net.remotes.values()) scene.remove(r.group); net.remotes.clear(); };
  net.ws.onerror = () => { els.net.textContent = 'Multiplayer: connection failed (is the server running?)'; };
  net.ws.onmessage = ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch { return; }
    if (msg.type === 'welcome') net.id = msg.id;
    else if (msg.type === 'chat') chatLine(`${msg.name}: ${msg.text}`);
    else if (msg.type === 'join') chatLine(`${msg.player.name} joined Vice Bay`);
    else if (msg.type === 'leave') {
      chatLine(`${msg.name || 'A player'} left`);
      const r = net.remotes.get(msg.id);
      if (r) { scene.remove(r.group); net.remotes.delete(msg.id); }
    } else if (msg.type === 'players') {
      const seen = new Set();
      for (const p of msg.players) {
        if (p.id === net.id) continue;
        seen.add(p.id);
        let r = net.remotes.get(p.id);
        if (!r) {
          const color = /^#[0-9a-f]{6}$/i.test(p.color || '') ? parseInt(p.color.slice(1), 16) : 0x19b8d6;
          const person = buildCharacter(color);
          const car = buildCar(color, 'sedan');
          const group = new THREE.Group();
          group.add(person.group, car.group);
          group.add(nameSprite(p.name, p.color));
          scene.add(group);
          r = { group, person, car, target: new THREE.Vector3(p.x, 0, p.z), heading: p.heading || 0, phase: 0 };
          net.remotes.set(p.id, r);
        }
        r.target.set(p.x, 0, p.z); r.heading = p.heading || 0;
        r.person.group.visible = !p.inCar; r.car.group.visible = !!p.inCar;
        r.speed = p.speed || 0;
      }
      for (const [id, r] of net.remotes) if (!seen.has(id)) { scene.remove(r.group); net.remotes.delete(id); }
    }
  };
}
function updateNet(dt) {
  for (const r of net.remotes.values()) {
    r.group.position.lerp(r.target, Math.min(1, dt * 9));
    r.group.rotation.y += angDiff(r.heading, r.group.rotation.y) * Math.min(1, dt * 9);
    r.phase += dt * Math.abs(r.speed || 0) * 1.4;
    animateWalk(r.person, r.phase, Math.abs(r.speed || 0) > 0.4 ? 0.9 : 0);
    for (const w of r.car.wheels) w.spin.rotation.x += (r.speed || 0) * dt / 0.46;
  }
  if (!net.ws || net.ws.readyState !== 1 || !net.id) return;
  net.sendTimer -= dt;
  if (net.sendTimer <= 0) {
    net.sendTimer = 0.1;
    net.ws.send(JSON.stringify({ type: 'state',
      x: +player.pos.x.toFixed(2), z: +player.pos.z.toFixed(2),
      heading: +(player.inCar ? player.inCar.heading : player.heading).toFixed(3),
      inCar: !!player.inCar, speed: +(player.inCar ? player.inCar.speed : player.speed).toFixed(2) }));
  }
}
connectNet();

// ---------- camera ----------
const _camDesired = new THREE.Vector3(), _camLook = new THREE.Vector3(-30, 1.7, 38);
const _lookTarget = new THREE.Vector3();
function insideCollider(x, z, pad) {
  for (const c of colliderBucket(x, z))
    if (x > c.minX - pad && x < c.maxX + pad && z > c.minZ - pad && z < c.maxZ + pad) return true;
  return false;
}
function updateCamera(dt) {
  camYaw += angDiff(camYawT, camYaw) * damp(24, dt);
  if (G.firstPerson && G.started) {
    camPitch += (camPitchT - camPitch) * damp(24, dt);
    const base = player.inCar ? player.inCar.pos : player.pos;
    const eyeY = player.inCar ? 1.35 : (player.crouching ? 1.15 : 1.72);
    const fx = -Math.sin(camYaw), fz = -Math.cos(camYaw);
    camera.position.set(base.x + fx * 0.32, base.y + eyeY, base.z + fz * 0.32);
    _camLook.set(camera.position.x + fx * Math.cos(camPitch),
      camera.position.y - Math.sin(camPitch), camera.position.z + fz * Math.cos(camPitch));
    camera.lookAt(_camLook);
    const fovT = aiming ? 52 : 66;
    if (Math.abs(camera.fov - fovT) > 0.01) { camera.fov += (fovT - camera.fov) * damp(8, dt);
      camera.updateProjectionMatrix(); }
    if (player.inCar) {
      const car = player.inCar, cfx = Math.sin(car.heading), cfz = Math.cos(car.heading);
      headlight.position.set(car.pos.x + cfx * 2.6, 0.95, car.pos.z + cfz * 2.6);
      headlight.target.position.set(car.pos.x + cfx * 32, 0.1, car.pos.z + cfz * 32);
      headlight.intensity = isNight() ? 320 : 70;
    }
    return;
  }
  camPitch += (camPitchT - camPitch) * damp(24, dt);
  const inCar = !!player.inCar;
  const base = inCar ? player.inCar.pos : player.pos;
  const distT = inCar ? camDistT + Math.abs(player.inCar.speed) * 0.12
                      : lerp(camDistT, 3.15, aimBlend); // aim: close over-shoulder
  camDist += (distT - camDist) * damp(aimBlend > 0.4 ? 14 : 7, dt);
  const shoulder = 0.88 * aimBlend; // shift right so the gun sits under the crosshair
  const rx = Math.cos(camYaw), rz = -Math.sin(camYaw);
  _lookTarget.set(base.x + rx * shoulder, base.y + (inCar ? 1.5 : lerp(1.72, 1.58, aimBlend)),
                  base.z + rz * shoulder);
  const cp = Math.cos(camPitch);
  _camDesired.set(
    _lookTarget.x + Math.sin(camYaw) * cp * camDist,
    _lookTarget.y + Math.sin(camPitch) * camDist + (inCar ? 0.55 : 0.3),
    _lookTarget.z + Math.cos(camYaw) * cp * camDist);
  if (_camDesired.y < 0.45) _camDesired.y = 0.45;
  // pull in if a building is between camera and player (aiming near walls)
  for (const t of [1, 0.82, 0.64, 0.46, 0.3]) {
    const px = lerp(_lookTarget.x, _camDesired.x, t), pz = lerp(_lookTarget.z, _camDesired.z, t);
    if (!insideCollider(px, pz, 0.35) || t === 0.3) {
      _camDesired.x = px; _camDesired.z = pz;
      _camDesired.y = lerp(_lookTarget.y + 0.3, _camDesired.y, t);
      break;
    }
  }
  const posRate = inCar ? 4.6 : aimBlend > 0.4 ? 16 : 10; // driving = spring lag, aim = tight
  if (camera.position.distanceToSquared(_camDesired) > 1600) camera.position.copy(_camDesired);
  else camera.position.lerp(_camDesired, damp(posRate, dt));
  _camLook.lerp(_lookTarget, damp(20, dt));
  camera.lookAt(_camLook);
  const sprinting = !inCar && player.speed > 6.2 && (keys.ShiftLeft || keys.ShiftRight);
  let fovT = inCar ? 58 + clamp(Math.abs(player.inCar.speed) / (player.inCar.topSpeed || 42), 0, 1) * 10
                   : sprinting ? 61.5 : 58;
  fovT = lerp(fovT, 55, aimBlend); // aim tightens FOV
  if (Math.abs(camera.fov - fovT) > 0.01) {
    camera.fov += (fovT - camera.fov) * damp(6, dt);
    camera.updateProjectionMatrix();
  }
  // shared headlight follows the player's car
  if (inCar) {
    const car = player.inCar, fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    headlight.position.set(car.pos.x + fx * 2.6, 0.95, car.pos.z + fz * 2.6);
    headlight.target.position.set(car.pos.x + fx * 32, 0.1, car.pos.z + fz * 32);
    headlight.intensity = isNight() ? 320 : 70;
  } else headlight.intensity = 0;
}

// ---------- day / night ----------
const skyStops = [ // hour, top, mid, bot, sun intensity, hemi
  [0, 0x060d24, 0x10233f, 0x1c2b3a, 0.12, 0.22], [5.5, 0x1c3a63, 0x5a7fa8, 0xf2b98a, 0.5, 0.4],
  [7.5, 0x2e7fd9, 0x9fd8f2, 0xffe3c2, 3.0, 0.85], [16.5, 0x2e7fd9, 0x9fd8f2, 0xffe9c9, 3.0, 0.85],
  [18.8, 0x35548f, 0xf2a56b, 0xff8a5c, 1.5, 0.55], [20, 0x0a1730, 0x24365a, 0x3a2b3f, 0.18, 0.28],
  [24, 0x060d24, 0x10233f, 0x1c2b3a, 0.12, 0.22],
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function updateSky(colorsToo = true) {
  const h = (G.minutes / 60) % 24;
  let a = skyStops[0], b = skyStops[skyStops.length - 1];
  for (let i = 0; i < skyStops.length - 1; i++)
    if (h >= skyStops[i][0] && h <= skyStops[i + 1][0]) { a = skyStops[i]; b = skyStops[i + 1]; break; }
  const t = (h - a[0]) / Math.max(0.001, b[0] - a[0]);
  if (colorsToo) {
    const mix = (i, target) => target.copy(_c1.setHex(a[i])).lerp(_c2.setHex(b[i]), t);
    mix(1, skyMat.uniforms.top.value); mix(2, skyMat.uniforms.mid.value); mix(3, skyMat.uniforms.bot.value);
    sun.intensity = lerp(a[4], b[4], t); hemi.intensity = lerp(a[5], b[5], t);
    scene.fog.color.copy(skyMat.uniforms.mid.value);
    lampMat.emissiveIntensity = isNight() ? 2.6 : 0.25;
    for (const f of facades) f.emissiveIntensity = isNight() ? 0.5 : 0.0; // windows glow at night
  }
  const sunAngle = ((h - 6) / 12) * Math.PI; // sunrise east -> sunset west
  const elev = Math.sin(clamp(sunAngle, -0.4, Math.PI + 0.4));
  // tight shadow frustum follows the player, snapped to a grid to stop shimmer
  const tx = Math.round(player.pos.x / 0.5) * 0.5, tz = Math.round(player.pos.z / 0.5) * 0.5;
  sun.target.position.set(tx, 0, tz);
  sun.position.set(tx + Math.cos(sunAngle) * 260, Math.max(18, elev * 300), tz + 130);
  skyMat.uniforms.sunDir.value.set(Math.cos(sunAngle), Math.max(elev, -0.15), 0.42).normalize();
  if (colorsToo) sun.color.setHSL(0.1, 0.55, clamp(0.62 + elev * 0.3, 0.55, 0.92));
}

// ---------- minimap + big map (pause) ----------
// Original GTA-style cartography: circular minimap with district tints,
// road grid, ring highway, blips, GPS route to the waypoint; P/N/Esc/Tab-tap
// opens the full map with click-to-set waypoint.
const mm = $('minimap').getContext('2d');
const bigMapEl = $('bigmap');
const bm = bigMapEl ? bigMapEl.getContext('2d') : null;
function gpsRoute() {
  if (!G.waypoint) return null;
  const px = player.pos.x, pz = player.pos.z, wx = G.waypoint.x, wz = G.waypoint.z;
  // L-shaped road route via the nearest intersections (simple, readable)
  const a = [nearestRoadX(px), pz], b = [nearestRoadX(px), nearestRoadZ(wz)];
  const c = [nearestRoadX(wx), nearestRoadZ(wz)];
  return [[px, pz], a, b, c, [wx, wz]];
}
function drawMapBase(g, S, toMap, scale) {
  g.fillStyle = '#2c5f46'; g.fillRect(0, 0, S, S);
  const rect = (x1, z1, x2, z2, fill) => {
    const [ax, ay] = toMap(x1, z1), [bx, by] = toMap(x2, z2);
    g.fillStyle = fill; g.fillRect(ax, ay, bx - ax, by - ay);
  };
  rect(BOUND.minX, 180, 154, BOUND.maxZ, '#6e6a5e');       // industrial south
  rect(BOUND.minX, BOUND.minZ, 154, -180, '#35663e');      // park north
  rect(BOUND.minX, -180, -195, 180, '#4a7a52');            // suburbs west
  rect(154, BOUND.minZ, 234, BOUND.maxZ, '#f2ddae');       // beach
  rect(234, BOUND.minZ, 700, BOUND.maxZ, '#1598c2');       // sea
  g.fillStyle = '#3a3f46';
  for (const c of roadX) { const [x] = toMap(c - ROAD_W / 2, 0); g.fillRect(x, 0, ROAD_W * scale, S); }
  for (const c of roadZ) {
    const [x1, y] = toMap(BOUND.minX, c - ROAD_W / 2), [x2] = toMap(160, c);
    g.fillRect(x1, y, x2 - x1, ROAD_W * scale);
  }
  // ring highway
  g.strokeStyle = '#4a5058'; g.lineWidth = Math.max(3, 15 * scale);
  g.beginPath();
  let [rx, ry] = toMap(-356, -292); g.moveTo(rx, ry);
  [rx, ry] = toMap(-356, 292); g.lineTo(rx, ry);
  let [cx1, cy1] = toMap(-356, 356), [ex, ey] = toMap(-292, 356);
  g.quadraticCurveTo(cx1, cy1, ex, ey);
  [ex, ey] = toMap(150, 356); g.lineTo(ex, ey);
  g.moveTo(...toMap(-356, -292));
  [cx1, cy1] = toMap(-356, -356); [ex, ey] = toMap(-292, -356);
  g.quadraticCurveTo(cx1, cy1, ex, ey);
  [ex, ey] = toMap(150, -356); g.lineTo(ex, ey);
  g.stroke();
}
function drawBlips(g, S, toMap, clampEdge) {
  const dot = (x, z, r, fill) => { let [mx, my] = toMap(x, z);
    if (clampEdge) { mx = clamp(mx, 14, S - 14); my = clamp(my, 14, S - 14); }
    else if (mx < -12 || mx > S + 12 || my < -12 || my > S + 12) return;
    g.fillStyle = fill; g.beginPath(); g.arc(mx, my, r, 0, 7); g.fill(); };
  const icon = (x, z, txt, bg, r = 11) => { let [mx, my] = toMap(x, z);
    if (clampEdge) { mx = clamp(mx, 18, S - 18); my = clamp(my, 18, S - 18); }
    else if (mx < -16 || mx > S + 16 || my < -16 || my > S + 16) return;
    g.fillStyle = bg; g.strokeStyle = '#000'; g.lineWidth = 2;
    g.beginPath(); g.arc(mx, my, r, 0, 7); g.fill(); g.stroke();
    g.fillStyle = '#fff'; g.font = `900 ${r}px Arial`; g.textAlign = 'center';
    g.fillText(txt, mx, my + r * 0.38); };
  // GPS route line under the blips
  const route = gpsRoute();
  if (route) {
    g.strokeStyle = '#c86bff'; g.lineWidth = 5; g.lineJoin = 'round';
    g.beginPath();
    route.forEach(([x, z], i) => { const [mx, my] = toMap(x, z);
      if (i === 0) g.moveTo(mx, my); else g.lineTo(mx, my); });
    g.stroke();
    icon(G.waypoint.x, G.waypoint.z, '⚑', '#7c2bd6', 12);
  }
  for (const pk of pickups) if (pk.active)
    dot(pk.x, pk.z, 5, pk.kind === 'armor' ? '#3fa9ff' : '#2eff7a');
  for (const car of cars) if (car.driver !== 'police' && !car.exploded) dot(car.pos.x, car.pos.z, 4, '#ffd23f');
  for (const cop of police) {
    if (!cop.active) continue;
    if (Math.sin(G.elapsed * 6) > -0.3) dot(cop.pos.x, cop.pos.z, 6.5, '#3fa9ff');
    if (cop.officer.mode === 'foot') dot(cop.officer.pos.x, cop.officer.pos.z, 5, '#ff3b30');
  }
  icon(GARAGE.x, GARAGE.z + 16, '🔧', '#0d6e6a');
  for (const h of HOUSES) if (!G.houses.includes(h.idx)) icon(h.door.x, h.door.z, '⌂', '#1d7a3a');
  for (const st of STORES) icon(st.door.x, st.door.z, '$', '#b8860b');
  icon(BANK.door.x, BANK.door.z, '🏦', '#8a6d1a');
  icon(DEALER.door.x, DEALER.door.z, '🏎', '#c2187a');
  if (G.mission) icon(G.mission.target.x, G.mission.target.z, '$', '#ffd23f', 12);
  for (const r of net.remotes.values()) dot(r.group.position.x, r.group.position.z, 6, '#ff4fa3');
  // player arrow
  const [pxx, pyy] = toMap(player.pos.x, player.pos.z);
  const heading = player.inCar ? player.inCar.heading : player.heading;
  g.save(); g.translate(pxx, pyy);
  g.rotate(Math.atan2(Math.sin(heading), -Math.cos(heading)));
  g.fillStyle = '#fff'; g.strokeStyle = '#111'; g.lineWidth = 2;
  g.beginPath(); g.moveTo(0, -13); g.lineTo(8, 10); g.lineTo(0, 5); g.lineTo(-8, 10); g.closePath();
  g.fill(); g.stroke(); g.restore();
}
function drawMinimap() {
  const S = 356, view = player.inCar && Math.abs(player.inCar.speed) > 22 ? 300 : 225;
  const scale = S / view, px = player.pos.x, pz = player.pos.z;
  const toMap = (x, z) => [S / 2 + (x - px) * scale, S / 2 + (z - pz) * scale];
  drawMapBase(mm, S, toMap, scale);
  drawBlips(mm, S, toMap, true);
  mm.fillStyle = '#fff'; mm.font = 'bold 22px Arial'; mm.textAlign = 'left';
  mm.fillText('N', S / 2 - 7, 26);
}
function drawBigMap() {
  if (!bm) return;
  const S = bigMapEl.width;
  const x0 = BOUND.minX - 12, x1 = 252, z0 = BOUND.minZ - 12, z1 = BOUND.maxZ + 12;
  const scale = S / Math.max(x1 - x0, z1 - z0);
  const ox = (S - (x1 - x0) * scale) / 2, oz = (S - (z1 - z0) * scale) / 2;
  const toMap = (x, z) => [ox + (x - x0) * scale, oz + (z - z0) * scale];
  bm.fillStyle = '#17352a'; bm.fillRect(0, 0, S, S);
  drawMapBase(bm, S, toMap, scale);
  drawBlips(bm, S, toMap, false);
  bm.fillStyle = 'rgba(255,255,255,.92)'; bm.font = '900 17px Arial'; bm.textAlign = 'left';
  const label = (txt, x, z) => { const [mx, my] = toMap(x, z); bm.fillText(txt, mx, my); };
  label('HERON HILLS PARK', -300, -300); label('PALMETTO SUBURBS', -352, 8);
  label('PORTSIDE INDUSTRIAL', -320, 320); label('DOWNTOWN', -72, 8);
  label('VICE BAY BEACH', 158, -40);
  bm.font = 'bold 20px Arial'; bm.fillText('N ↑', S - 52, 30);
  bigMapEl._toWorld = (mx, my) => [x0 + (mx - ox) / scale, z0 + (my - oz) / scale];
}
if (bigMapEl) bigMapEl.addEventListener('pointerdown', e => {
  const r = bigMapEl.getBoundingClientRect();
  const mx = (e.clientX - r.left) * bigMapEl.width / r.width;
  const my = (e.clientY - r.top) * bigMapEl.height / r.height;
  if (!bigMapEl._toWorld) drawBigMap();
  const [wx, wz] = bigMapEl._toWorld(mx, my);
  if (e.button === 2) { G.waypoint = null; toast('Waypoint cleared', 1100); }
  else {
    G.waypoint = { x: clamp(wx, BOUND.minX, BOUND.maxX), z: clamp(wz, BOUND.minZ, BOUND.maxZ) };
    toast(`⚑ Waypoint set · ${districtAt(G.waypoint.x, G.waypoint.z)} — follow the purple route`, 2000);
    AudioSys.ding();
  }
  drawBigMap(); drawMinimap();
});

// ---------- main loop ----------
const clock = new THREE.Clock();
let mmTimer = 0, hudTimer = 0, cullTimer = 1, skyTimer = 1, tlTimer = 1;
let fpsAcc = 0, fpsFrames = 0, fpsWindow = 0, lowFpsTime = 0, highFpsTime = 0;
let lastPrompt = null, lastCrossScale = -1, frameErrorShown = false;
function updateCulling() {
  const px = player.pos.x, pz = player.pos.z;
  for (const c of cullables) {
    const dx = c.x - px, dz = c.z - pz;
    c.obj.visible = dx * dx + dz * dz < c.r2;
  }
  for (const car of cars) {
    const dx = car.pos.x - px, dz = car.pos.z - pz;
    const near = dx * dx + dz * dz < 57600; // 240u
    car.group.visible = car === player.inCar || (car.driver === 'police' ? car.active && near : near);
    if (car.officer && car.officer.mode !== 'car') {
      const odx = car.officer.pos.x - px, odz = car.officer.pos.z - pz;
      car.officer.group.visible = odx * odx + odz * odz < 40000; // 200u
    }
  }
  for (const ped of peds) {
    const dx = ped.pos.x - px, dz = ped.pos.z - pz;
    ped.group.visible = dx * dx + dz * dz < 40000; // 200u
  }
}
function animate() {
  requestAnimationFrame(animate);
  try { frame(); } catch (err) {
    console.error(err);
    if (!frameErrorShown) { frameErrorShown = true;
      if (window.__gtaShowError) window.__gtaShowError('Game error: ' + (err && err.message || err)); }
    try { renderer.render(scene, camera); } catch { /* keep loop alive */ }
  }
}
function frame() {
  const rawDt = clock.getDelta();
  if (pauseOpen) { renderer.render(scene, camera); return; } // pause map: world frozen
  const dt = Math.min(rawDt, 0.05); // clamp: tab-switch / hitch never teleports physics
  frameCount++;
  // FPS monitor + auto-quality: <45fps for 2s steps down (pixelRatio, then shadows),
  // >57fps sustained 4s steps back up. Never exceeds the player's chosen quality.
  fpsAcc += rawDt; fpsFrames++; fpsWindow += rawDt;
  if (fpsWindow >= 0.5) {
    const fps = fpsFrames / Math.max(fpsAcc, 1e-4);
    fpsAcc = fpsFrames = fpsWindow = 0;
    if (fpsShown) els.fps.textContent = Math.round(fps) + ' FPS' + (autoStage ? ' · AUTO-' + autoStage : '');
    if (G.started && !document.hidden) {
      if (fps < 45) { lowFpsTime += 0.5; highFpsTime = 0; }
      else if (fps > 57) { highFpsTime += 0.5; lowFpsTime = 0; }
      else { lowFpsTime = 0; highFpsTime = 0; }
      if (lowFpsTime >= 2 && autoStage < 3) { autoStage++; lowFpsTime = 0; applyQuality(); }
      else if (highFpsTime >= 4 && autoStage > 0) { autoStage--; highFpsTime = 0; applyQuality(); }
    }
  }
  G.elapsed += dt;
  const t = G.elapsed;
  waterMat.color.offsetHSL(0, 0, Math.sin(t * 0.7) * 0.0003);
  foam.position.x = 233 + Math.sin(t * 0.55) * 2.4;
  foam.material.opacity = 0.42 + Math.sin(t * 0.55) * 0.16;
  clouds.position.x = ((t * 1.6) % 240) - 120;
  for (const b of boats) if (b.g.visible) {
    b.g.position.y = 0.15 + Math.sin(t * 0.8 + b.phase) * 0.22;
    b.g.rotation.z = Math.sin(t * 0.6 + b.phase) * 0.045;
  }
  tlTimer += dt;
  if (tlTimer > 0.15) {
    tlTimer = 0;
    for (const tl of trafficLights) {
      const cycle = (t + tl.phase) % 12;
      tl.lamps[0].emissiveIntensity = cycle < 5 ? 2.4 : 0.12;
      tl.lamps[1].emissiveIntensity = cycle >= 5 && cycle < 6.4 ? 2.4 : 0.12;
      tl.lamps[2].emissiveIntensity = cycle >= 6.4 ? 2.4 : 0.12;
    }
  }
  missionMarker.rotation.y = t * 1.4; garageMarker.rotation.y = -t;
  if (G.dayCycle && G.started) G.minutes = (G.minutes + dt * 4) % 1440; // ~6-minute day/night
  skyTimer += dt;
  updateSky(skyTimer > 0.25);
  if (skyTimer > 0.25) skyTimer = 0;
  aimBlend += ((aiming && !player.inCar && G.started && !G.dead ? 1 : 0) - aimBlend) * damp(13, dt);
  bloom *= Math.exp(-dt * 7); if (bloom < 0.0005) bloom = 0;
  if (hitmarkerTimer > 0) {
    hitmarkerTimer -= dt;
    els.hitmarker.style.opacity = Math.max(0, hitmarkerTimer / 0.28);
  }
  if (muzzleLight.intensity > 0.1) muzzleLight.intensity *= Math.exp(-dt * 30);
  else muzzleLight.intensity = 0;

  if (G.started && !G.dead) {
    if (player.inCar) updateDriving(dt); else updateOnFoot(dt);
    if (G.mission && !player.inCar) checkMissionProgress(dt);
    const showCross = !player.inCar && !curWeapon().melee;
    const crossDisplay = showCross ? 'block' : 'none';
    if (els.crosshair.style.display !== crossDisplay) els.crosshair.style.display = crossDisplay;
    if (showCross) { // crosshair gap reflects spread bloom / hip-fire inaccuracy
      const scale = 1 + bloom * 16 + (aiming ? 0 : 0.4);
      if (Math.abs(scale - lastCrossScale) > 0.04) {
        lastCrossScale = scale;
        els.crosshair.style.transform = `translate(-50%,-50%) scale(${scale.toFixed(2)})`;
      }
    }
    let prompt = '';
    const spot = nearestProperty();
    if (G.inside) prompt = G.robbery ? '💰 Grabbing cash — stay at the counter!'
      : G.elapsed < G.inside.cooldownUntil ? `${G.inside.name} — recently robbed · F at door to leave`
      : `Aim your gun at the ${G.inside.kind === 'bank' ? 'tellers' : 'clerk'} to rob · F at door to leave`;
    else
    if (spot?.type === 'dealer') prompt = 'Press F — 🏎 Vice Bay Motors (buy supercars)';
    else if (spot?.type === 'house') prompt = G.houses.includes(spot.ref.idx)
      ? `Press F — 🏠 ${spot.ref.name} (heal + set respawn)`
      : `Press F — buy ${spot.ref.name} ($${spot.ref.price.toLocaleString()})`;
    else if (spot?.type === 'store' || spot?.type === 'bank')
      prompt = G.elapsed < spot.ref.cooldownUntil ? `Press F — enter ${spot.ref.name} (recently robbed)`
        : `Press F — enter ${spot.ref.name} 🔫`;
    else if (!player.inCar && nearestCar()) prompt = 'Press E to enter car';
    else if (player.pos.distanceToSquared(GARAGE_MARKER) < 81)
      prompt = player.inCar ? 'Press F — repair + respray ($150)' : 'Press F — buy ammo ($60)';
    if (prompt !== lastPrompt) {
      lastPrompt = prompt;
      els.prompt.textContent = prompt;
      els.prompt.style.display = prompt ? 'block' : 'none';
    }
  }
  if (G.started) {
    updateTraffic(dt); updatePeds(dt); updatePolice(dt); updateNet(dt); updateRobbery(dt);
    updatePickups(dt); updateThrowables(dt); updateBandage(dt);
    if (mouseDown && curWeapon().auto && !player.inCar && !wheelOpen && !menuOpen) shoot();
    for (const car of cars) { // damaged cars smoke / burn (nearby only)
      if (car.exploded || car.health >= 45 || G.elapsed <= car.smokeAt) continue;
      if (car.pos.distanceToSquared(player.pos) > 14400) continue;
      car.smokeAt = G.elapsed + 0.14;
      spawnParticles(_tmpV.set(car.pos.x, 1.15, car.pos.z), 1,
        car.health < 22 ? 0xff7a2a : 0x3a3f46, 0.7, 1.5, 0.34, 2.4, 2.6);
    }
  }
  updateParticles(dt);
  updateTracers(dt);
  AudioSys.update(dt);
  updateCamera(dt);
  cullTimer += dt;
  if (cullTimer > 0.25) { cullTimer = 0; updateCulling(); }
  mmTimer += dt;
  if (mmTimer > 0.1) { drawMinimap(); mmTimer = 0; } // minimap at 10fps
  { const d = districtAt(player.pos.x, player.pos.z);
    if (d !== G.district) { const first = !G.district; G.district = d;
      if (els.district) els.district.textContent = d;
      if (!first && G.started) toast(`📍 ${d}`, 1600);
      refreshHUD(true); } }
  if (G.wanted > 0 && !G.mission && G.started && !G.dead) {
    const txt = G.bust > 0.02 ? '⚠ Break away from the officer!'
      : police.some(c2 => c2.active && c2.officer.mode === 'foot')
        ? 'Lose the cops — break line of sight (blue blips = armor)'
        : 'Lose the cops — open a gap or break line of sight';
    if (els.objective.textContent !== txt) { els.objective.textContent = txt; }
    els.objective.style.display = 'block';
  } else if (!G.mission && els.objective.style.display === 'block' &&
             els.objective.textContent.startsWith('Lose')) els.objective.style.display = 'none';
  if (hudDirty) refreshHUD();
  hudTimer += dt;
  if (hudTimer > 0.5) { refreshHUD(true); hudTimer = 0; }
  if (persistDirty && performance.now() - lastPersistAt > 2000) persist(true);
  renderer.render(scene, camera);
}
// init (audit fix: camera starts exactly where camYaw=PI puts it — no swing on load)
player.group.position.copy(player.pos);
player.group.rotation.y = player.heading;
camera.position.set(player.pos.x, 4.3, player.pos.z - 7.2);
applyQuality(); refreshHUD(true); drawMinimap(); updateCulling();
updateSky(true); updateCamera(1); renderer.render(scene, camera); // bright city behind title
window.__gtaReady = true;
window.__gta = { renderer, scene, camera, G, player, cars, peds, police, pickups, colliders, COP, WORLD, BOUND }; // perf/debug hook
addEventListener('beforeunload', () => persist(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) persist(true); });
animate();
