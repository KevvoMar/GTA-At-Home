import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// GTA At Home — Vice Bay. Original code/assets, no build step.
// Single-player by default; multiplayer via ?server=ws://host:port (see README).

const WORLD = 360, ROAD_STEP = 60, ROAD_W = 18;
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
const G = {
  started: false, money: save.money ?? 1250, health: 100, wanted: 0, bust: 0,
  ammo: save.ammo ?? 12, reserve: save.reserve ?? 48, jobsDone: save.jobsDone ?? 0,
  mission: null, quality: save.quality ?? 0, minutes: 17 * 60 + 42, dayCycle: true,
  dead: false, crimeCooldown: 0, lastCrimeAt: -99, elapsed: 0,
};
function persist() {
  try {
    localStorage.setItem('gtaAtHomeSave', JSON.stringify({
      money: G.money, ammo: G.ammo, reserve: G.reserve, jobsDone: G.jobsDone, quality: G.quality,
      name: localStorage.getItem('gtaAtHomeName') || undefined,
    }));
  } catch { /* private mode */ }
}

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.domElement.className = 'webgl';
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xa8d8f0, 200, 620);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // car paint / glass reflections
const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 1200);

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
scene.add(new THREE.Mesh(new THREE.SphereGeometry(850, 24, 14), skyMat));
// soft clouds
const cloudMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.82, flatShading: true });
const clouds = new THREE.Group();
for (let i = 0; i < 26; i++) {
  const c = new THREE.Group();
  for (let j = 0; j < 4; j++) {
    const s = new THREE.Mesh(new THREE.SphereGeometry(rand(7, 15), 10, 8), cloudMat);
    s.position.set(j * rand(7, 12) - 16, rand(-2, 2), rand(-6, 6)); s.scale.y = 0.42; c.add(s);
  }
  c.position.set(rand(-520, 520), rand(150, 230), rand(-520, 520));
  clouds.add(c);
}
scene.add(clouds);

const sun = new THREE.DirectionalLight(0xfff2d8, 3.0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -210, right: 210, top: 210, bottom: -210, far: 700 });
sun.shadow.bias = -0.00035; sun.shadow.normalBias = 0.6; sun.shadow.camera.updateProjectionMatrix();
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xbfe6ff, 0x8a7a5f, 0.85);
scene.add(hemi);

// ---------- procedural textures ----------
function canvasTex(w, h, draw, repeat) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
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
  g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2;
  for (let i = 0; i < 7; i++) { g.beginPath(); let x = rand(0, w), y = rand(0, h); g.moveTo(x, y);
    for (let j = 0; j < 5; j++) { x += rand(-34, 34); y += rand(-34, 34); g.lineTo(x, y); } g.stroke(); }
}, 26);
const concreteTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#b7babd'; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 2600, 0.1);
  g.strokeStyle = 'rgba(70,75,80,0.55)'; g.lineWidth = 3;
  g.strokeRect(1, 1, w - 2, h - 2); g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
}, 10);
const grassTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#679c52'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 6500; i++) { g.fillStyle = pick(['rgba(46,110,40,.5)', 'rgba(140,190,90,.45)', 'rgba(90,150,70,.5)']);
    g.fillRect(Math.random() * w, Math.random() * h, 2, rand(2, 6)); }
}, 40);
const sandTex = canvasTex(256, 256, (g, w, h) => {
  g.fillStyle = '#f0dcab'; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 4200, 0.12);
}, 18);
function facadeTexture(base) {
  return canvasTex(256, 512, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, base); grad.addColorStop(1, shade(base, -34));
    g.fillStyle = grad; g.fillRect(0, 0, w, h); noiseOver(g, w, h, 1500, 0.05);
    // ground floor storefront
    g.fillStyle = 'rgba(18,30,44,0.95)'; g.fillRect(0, h - 58, w, 58);
    for (let x = 8; x < w - 30; x += 42) {
      g.fillStyle = pick(['#bfe9ff', '#ffe9a8', '#9fd8ef']); g.globalAlpha = 0.85;
      g.fillRect(x, h - 50, 34, 42); g.globalAlpha = 1;
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(x, h - 50, 34, 6);
    }
    g.fillStyle = pick(['#ff4fa3', '#19b8d6', '#ffb03a', '#7c4dff']); g.fillRect(0, h - 68, w, 10); // awning stripe
    for (let y = 14; y < h - 92; y += 34) for (let x = 12; x < w - 24; x += 36) {
      const lit = Math.random() < 0.3;
      g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(x + 3, y + 4, 24, 26);      // depth shadow
      g.fillStyle = lit ? pick(['#ffe9a8', '#fff6d8']) : pick(['#22384e', '#2c4a63', '#1a2c3e']);
      g.fillRect(x, y, 24, 26);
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
function mat(color, rough = 0.85, metal = 0) { return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }); }
function box(w, h, d, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z); m.castShadow = shadow; m.receiveShadow = true; return m;
}
function addCollider(x, z, w, d) { colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 }); }
function collide(pos, radius) {
  let hit = false;
  for (const c of colliders) {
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
  const lim = WORLD / 2 + 26; // allow beach
  pos.x = clamp(pos.x, -WORLD / 2 + 2, lim); pos.z = clamp(pos.z, -WORLD / 2 + 2, WORLD / 2 - 2);
  return hit;
}
const roadCentres = [];
for (let v = -WORLD / 2 + 30; v <= WORLD / 2 - 30; v += ROAD_STEP) roadCentres.push(v);
const nearestRoad = v => roadCentres.reduce((a, b) => Math.abs(b - v) < Math.abs(a - v) ? b : a);
function randomRoadPoint() {
  const c = pick(roadCentres), t = rand(-165, 165);
  return Math.random() < 0.5 ? new THREE.Vector3(c + pick([-4, 4]), 0, t) : new THREE.Vector3(t, 0, c + pick([-4, 4]));
}

// ---------- ground / beach / water ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(WORLD + 320, WORLD + 320),
  new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.09; ground.receiveShadow = true; scene.add(ground);
const sand = new THREE.Mesh(new THREE.PlaneGeometry(84, WORLD + 320),
  new THREE.MeshStandardMaterial({ map: sandTex, roughness: 1 }));
sand.rotation.x = -Math.PI / 2; sand.position.set(196, -0.03, 0); sand.receiveShadow = true; scene.add(sand);
const waterMat = new THREE.MeshStandardMaterial({ color: 0x1598c2, roughness: 0.14, metalness: 0.15, transparent: true, opacity: 0.93, envMapIntensity: 1.3 });
const water = new THREE.Mesh(new THREE.PlaneGeometry(420, WORLD + 420), waterMat);
water.rotation.x = -Math.PI / 2; water.position.set(440, 0.04, 0); scene.add(water);
// foam edge
const foam = new THREE.Mesh(new THREE.PlaneGeometry(7, WORLD + 200),
  new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
foam.rotation.x = -Math.PI / 2; foam.position.set(233, 0.07, 0); scene.add(foam);

// ---------- roads ----------
const asphaltMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.94 });
const sidewalkMat = new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.95 });
const lineMat = new THREE.MeshBasicMaterial({ color: 0xf7e26b });
const edgeMat = new THREE.MeshBasicMaterial({ color: 0xf4f4f4 });
const zebraMat = new THREE.MeshBasicMaterial({ color: 0xe8e8e8, transparent: true, opacity: 0.88 });
for (const c of roadCentres) for (const vertical of [true, false]) {
  const road = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? ROAD_W : WORLD + 40, vertical ? WORLD + 40 : ROAD_W), asphaltMat);
  road.rotation.x = -Math.PI / 2; road.position.set(vertical ? c : 0, 0.01, vertical ? 0 : c);
  road.receiveShadow = true; scene.add(road);
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? 0.35 : WORLD, vertical ? WORLD : 0.35), edgeMat);
    e.rotation.x = -Math.PI / 2;
    e.position.set(vertical ? c + s * (ROAD_W / 2 - 0.7) : 0, 0.03, vertical ? 0 : c + s * (ROAD_W / 2 - 0.7));
    scene.add(e);
    // double yellow centre lines
    const y = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? 0.28 : WORLD, vertical ? WORLD : 0.28), lineMat);
    y.rotation.x = -Math.PI / 2;
    y.position.set(vertical ? c + s * 0.45 : 0, 0.032, vertical ? 0 : c + s * 0.45);
    scene.add(y);
  }
  // lane dashes
  for (const laneOff of [-4.5, 4.5]) for (let t = -WORLD / 2 + 4; t < WORLD / 2; t += 9) {
    if (roadCentres.some(r => Math.abs(r - t) < ROAD_W / 2 + 2)) continue;
    const dash = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? 0.32 : 4.2, vertical ? 4.2 : 0.32), edgeMat);
    dash.rotation.x = -Math.PI / 2;
    dash.position.set(vertical ? c + laneOff : t, 0.034, vertical ? t : c + laneOff);
    scene.add(dash);
  }
}
// crosswalks at every intersection
for (const cx of roadCentres) for (const cz of roadCentres) {
  for (const [ox, oz, vert] of [[0, -ROAD_W / 2 - 1.6, 1], [0, ROAD_W / 2 + 1.6, 1], [-ROAD_W / 2 - 1.6, 0, 0], [ROAD_W / 2 + 1.6, 0, 0]]) {
    for (let i = -3; i <= 3; i++) {
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(vert ? 1.5 : 3.4, vert ? 3.4 : 1.5), zebraMat);
      stripe.rotation.x = -Math.PI / 2;
      stripe.position.set(cx + ox + (vert ? i * 2.4 : 0), 0.036, cz + oz + (vert ? 0 : i * 2.4));
      scene.add(stripe);
    }
  }
}

// ---------- buildings ----------
const trunkMat = mat(0x8a6a4a, 1), frondMat = mat(0x2e9e57, 0.9);
const facadeCols = ['#e8dcc8', '#d9e6ea', '#f2c9b8', '#cfe3d2', '#e6d7f0', '#f5e6b8', '#d7dde8', '#efd9d9', '#f7f0e0', '#cfe8f2'];
const facades = facadeCols.map(c => new THREE.MeshStandardMaterial({ map: facadeTexture(c), roughness: 0.88 }));
const roofMat = mat(0x565b62, 1);
const trimMat = mat(0xf4f1e8, 0.8);
for (let bx = -WORLD / 2 + ROAD_STEP; bx < WORLD / 2; bx += ROAD_STEP)
for (let bz = -WORLD / 2 + ROAD_STEP; bz < WORLD / 2; bz += ROAD_STEP) {
  const cx = bx - ROAD_STEP / 2, cz = bz - ROAD_STEP / 2;
  if (cx > 118) continue;
  scene.add(box(ROAD_STEP - ROAD_W + 3, 0.24, ROAD_STEP - ROAD_W + 3, sidewalkMat, cx, 0.12, cz, false));
  if (Math.random() < 0.13) {
    scene.add(box(31, 0.32, 31, new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1 }), cx, 0.2, cz, false));
    for (let i = 0; i < 6; i++) addPalm(cx + rand(-13, 13), cz + rand(-13, 13));
    addBench(cx + rand(-8, 8), cz + rand(-8, 8), rand(0, 6.3));
    continue;
  }
  for (const [ox, oz] of [[-11, -11], [11, -11], [-11, 11], [11, 11]]) {
    if (Math.random() < 0.15) continue;
    const w = rand(13, 19), d = rand(13, 19);
    const h = Math.hypot(cx, cz) < 95 ? rand(26, 70) : rand(9, 30);
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
      [pick(facades), pick(facades), roofMat, roofMat, pick(facades), pick(facades)]);
    b.position.set(cx + ox, h / 2 + 0.24, cz + oz);
    b.castShadow = true; b.receiveShadow = true; scene.add(b);
    addCollider(cx + ox, cz + oz, w, d);
    scene.add(box(w + 0.7, 0.55, d + 0.7, trimMat, cx + ox, h + 0.45, cz + oz)); // cornice
    if (Math.random() < 0.65) scene.add(box(rand(2, 4.5), 1.3, rand(2, 4.5), roofMat, cx + ox + rand(-4, 4), h + 1.1, cz + oz + rand(-4, 4)));
    if (Math.random() < 0.3) { // water tower / antenna on some roofs
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.12, rand(4, 8), 6), mat(0x333, 0.6, 0.6));
      ant.position.set(cx + ox + rand(-4, 4), h + 3.4, cz + oz + rand(-4, 4)); scene.add(ant);
    }
  }
}

// ---------- props ----------
function addPalm(x, z) {
  const g = new THREE.Group(), h = rand(6.5, 9.5), lean = rand(-0.09, 0.09);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.36, h, 7), trunkMat);
  trunk.position.y = h / 2; trunk.rotation.z = lean; trunk.castShadow = true; g.add(trunk);
  for (let i = 0; i < 3; i++) { // trunk rings
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3 - i * 0.04, 0.045, 6, 12), trunkMat);
    ring.rotation.x = Math.PI / 2; ring.position.y = h * (0.3 + i * 0.25); g.add(ring);
  }
  const topX = -Math.sin(lean) * h;
  for (let i = 0; i < 8; i++) {
    const frond = new THREE.Mesh(new THREE.ConeGeometry(0.5, 4.9, 5), frondMat);
    const a = i / 8 * Math.PI * 2;
    frond.position.set(topX + Math.cos(a) * 1.8, h + 0.5, Math.sin(a) * 1.8);
    frond.rotation.set(Math.sin(a) * 1.18, 0, -Math.cos(a) * 1.18);
    frond.castShadow = true; g.add(frond);
  }
  for (let i = 0; i < 3; i++) {
    const nut = new THREE.Mesh(new THREE.SphereGeometry(0.22, 8, 8), mat(0x6e5230, 1));
    nut.position.set(topX + rand(-0.4, 0.4), h - 0.25, rand(-0.4, 0.4)); g.add(nut);
  }
  g.position.set(x, 0, z); scene.add(g); addCollider(x, z, 0.8, 0.8);
}
function addBench(x, z, rot) {
  const g = new THREE.Group(), wood = mat(0x8a5a34, 0.9), iron = mat(0x2c3138, 0.6, 0.5);
  for (let i = 0; i < 3; i++) g.add(box(2.4, 0.09, 0.34, wood, 0, 0.55, -0.36 + i * 0.36));
  for (let i = 0; i < 2; i++) { const b = box(2.4, 0.3, 0.08, wood, 0, 0.95 + i * 0.36, -0.55); b.rotation.x = -0.16; g.add(b); }
  for (const s of [-1, 1]) g.add(box(0.12, 0.55, 0.8, iron, s * 1.05, 0.28, 0));
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); addCollider(x, z, 1.6, 1.2);
}
const poleMat = mat(0x3c4249, 0.55, 0.55);
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffdf8a, emissiveIntensity: 0.25 });
function addStreetlight(x, z, dirX) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 7.6, 8), poleMat);
  pole.position.y = 3.8; pole.castShadow = true; g.add(pole);
  g.add(box(2.7, 0.15, 0.15, poleMat, dirX * 1.25, 7.55, 0));
  g.add(box(0.95, 0.18, 0.42, lampMat, dirX * 2.5, 7.42, 0, false));
  g.position.set(x, 0, z); scene.add(g);
}
function addHydrant(x, z) {
  const g = new THREE.Group(), red = mat(0xd7263d, 0.55, 0.25);
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.3, 0.85, 10), red);
  body.position.y = 0.45; body.castShadow = true; g.add(body);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), red); cap.position.y = 0.92; g.add(cap);
  for (const s of [-1, 1]) { const n = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 8), mat(0xf2f2f2, 0.5, 0.5));
    n.rotation.z = Math.PI / 2; n.position.set(s * 0.32, 0.62, 0); g.add(n); }
  g.position.set(x, 0.24, z); scene.add(g); addCollider(x, z, 0.7, 0.7);
}
function addDumpster(x, z, rot) {
  const g = new THREE.Group(), green = mat(0x2e6e4e, 0.75, 0.3);
  g.add(box(2.5, 1.35, 1.35, green, 0, 0.85, 0));
  const lid = box(2.55, 0.14, 1.4, mat(0x24573e, 0.75, 0.3), 0, 1.6, 0); lid.rotation.x = 0.05; g.add(lid);
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); addCollider(x, z, 2.4, 1.6);
}
function addBusStop(x, z, rot) {
  const g = new THREE.Group(), glass = new THREE.MeshStandardMaterial({ color: 0x9fd8ef, roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.45 });
  g.add(box(4.6, 0.16, 1.9, mat(0x19b8d6, 0.6, 0.3), 0, 2.75, 0));
  g.add(box(4.6, 1.9, 0.08, glass, 0, 1.35, -0.85, false));
  for (const s of [-2.1, 2.1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.75, 8), poleMat);
    p.position.set(s, 1.38, 0.75); p.castShadow = true; g.add(p); }
  g.add(box(3.8, 0.12, 0.55, mat(0x8a5a34, 0.9), 0, 0.62, -0.4));
  const sign = box(0.9, 0.65, 0.07, mat(0x2456a6, 0.6), 2.75, 2.3, 0); g.add(sign);
  g.position.set(x, 0.24, z); g.rotation.y = rot; scene.add(g); addCollider(x, z, 4.4, 1.8);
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
  g.position.set(x, 0, z); g.rotation.y = rot; scene.add(g);
  trafficLights.push({ lamps, phase: Math.random() * 10 });
}
for (const c of roadCentres) for (let t = -160; t <= 160; t += 34) {
  if (Math.random() < 0.72) addPalm(c + ROAD_W / 2 + 2.7, t + rand(-5, 5));
  if (Math.random() < 0.45) addPalm(t + rand(-5, 5), c - ROAD_W / 2 - 2.7);
}
for (let t = -170; t <= 170; t += 24) addPalm(158 + rand(-3, 3), t + rand(-6, 6));
for (const c of roadCentres) for (let t = -150; t <= 150; t += 60) {
  addStreetlight(c + ROAD_W / 2 + 1.2, t, -1); addStreetlight(c - ROAD_W / 2 - 1.2, t + 30, 1);
}
for (let i = 0; i < 26; i++) { const p = randomRoadPoint(); addHydrant(p.x + rand(9, 11) * pick([-1, 1]), p.z + rand(-8, 8)); }
for (let i = 0; i < 14; i++) addDumpster(rand(-150, 105), pick(roadCentres) + pick([-13, 13]), rand(0, 3));
for (let i = 0; i < 8; i++) addBusStop(pick(roadCentres) + 11.5, rand(-150, 150), -Math.PI / 2);
for (const cx of roadCentres) for (const cz of roadCentres) if (Math.random() < 0.75)
  addTrafficLight(cx + ROAD_W / 2 + 1.4, cz + ROAD_W / 2 + 1.4, Math.PI * 0.75);
// beach umbrellas + boats
for (let i = 0; i < 16; i++) {
  const x = rand(178, 218), z = rand(-170, 170), g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 3.1, 7), mat(0xf2f2f2, 0.6));
  pole.position.y = 1.55; pole.rotation.z = 0.16; g.add(pole);
  const top = new THREE.Mesh(new THREE.ConeGeometry(2.3, 0.85, 10),
    mat(pick([0xff4fa3, 0x19b8d6, 0xffc53d, 0xff6b4a, 0x7c4dff]), 0.85));
  top.position.y = 3.15; top.castShadow = true; g.add(top);
  g.add(box(1.1, 0.08, 2.5, mat(pick([0xff6b4a, 0x3fd0c9, 0xffe9a8]), 0.95), 1.4, 0.1, 0.6, false)); // towel
  g.position.set(x, 0, z); scene.add(g);
}
const boats = [];
for (let i = 0; i < 6; i++) {
  const g = new THREE.Group(), hull = mat(pick([0xffffff, 0xd7263d, 0x1b9bc4, 0xffc53d]), 0.5, 0.2);
  g.add(box(2.6, 1.1, 8.5, hull, 0, 0.55, 0));
  g.add(box(2.0, 0.9, 3.2, mat(0xf4f4f4, 0.6), 0, 1.5, -0.6));
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 7.5, 7), poleMat);
  mast.position.set(0, 4.6, 1.2); g.add(mast);
  const sail = new THREE.Mesh(new THREE.ConeGeometry(1.9, 6.2, 4), mat(0xffffff, 0.95));
  sail.position.set(0, 4.7, 0.2); sail.scale.z = 0.16; g.add(sail);
  g.position.set(rand(268, 360), 0.15, rand(-240, 240)); g.rotation.y = rand(0, 6.3);
  scene.add(g); boats.push({ g, phase: rand(0, 9) });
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
  g.position.copy(GARAGE); scene.add(g);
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

// ---------- character ----------
const skinTones = [0xc98d64, 0x8a5a3b, 0xf0c8a0, 0x6e4530, 0xe0aa7e];
const shirtCols = [0xff4fa3, 0x19b8d6, 0xffc53d, 0x2ecc71, 0xf2f2f2, 0xff6b4a, 0x7c4dff];
function buildCharacter(shirtColor, skinColor) {
  const g = new THREE.Group();
  const skin = mat(skinColor ?? pick(skinTones), 0.72), shirt = mat(shirtColor ?? pick(shirtCols), 0.82);
  const pants = mat(pick([0x2456a6, 0x2c3138, 0x6e5a44, 0x3a6e5a]), 0.88), shoe = mat(0xf2f2f2, 0.65);
  const torso = box(0.64, 0.8, 0.36, shirt, 0, 1.2, 0); g.add(torso);
  g.add(box(0.66, 0.16, 0.38, pants, 0, 0.84, 0)); // waistband
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 16), skin);
  head.position.y = 1.88; head.castShadow = true; g.add(head);
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.285, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
    mat(pick([0x1c1410, 0x3a2a1a, 0x6e5230, 0x123a6e, 0xd7263d]), 0.9));
  hair.position.y = 1.92; hair.castShadow = true; g.add(hair);
  for (const s of [-1, 1]) { // eyes (+z facing)
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), mat(0x14181d, 0.4));
    eye.position.set(s * 0.1, 1.92, 0.25); g.add(eye);
  }
  function limb(w, len, material, x, y) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    pivot.add(box(w, len, w, material, 0, -len / 2, 0)); g.add(pivot); return pivot;
  }
  const armL = limb(0.19, 0.68, skin, -0.44, 1.5), armR = limb(0.19, 0.68, skin, 0.44, 1.5);
  armL.add(box(0.23, 0.26, 0.23, shirt, 0, -0.1, 0)); armR.add(box(0.23, 0.26, 0.23, shirt, 0, -0.1, 0)); // sleeves
  const legL = limb(0.23, 0.82, pants, -0.18, 0.84), legR = limb(0.23, 0.82, pants, 0.18, 0.84);
  for (const leg of [legL, legR]) leg.add(box(0.24, 0.12, 0.4, shoe, 0, -0.84, 0.07));
  // pistol in right hand (hidden unless aiming)
  const gun = new THREE.Group();
  gun.add(box(0.09, 0.16, 0.34, mat(0x1c2026, 0.45, 0.7), 0, 0, 0.1));
  gun.add(box(0.08, 0.24, 0.1, mat(0x2c3138, 0.6, 0.4), 0, -0.14, -0.04));
  gun.position.set(0, -0.68, 0.08); gun.visible = false; armR.add(gun);
  return { group: g, armL, armR, legL, legR, torso, gun };
}
function animateWalk(c, phase, amount) {
  const swing = Math.sin(phase) * 0.75 * amount;
  c.legL.rotation.x = swing; c.legR.rotation.x = -swing;
  if (!c.aiming) { c.armL.rotation.x = -swing * 0.85; c.armR.rotation.x = swing * 0.85; }
}
const player = {
  ...buildCharacter(0xff4fa3, 0xc98d64),
  pos: new THREE.Vector3(-30, 0, 38), heading: Math.PI, speed: 0, walkPhase: 0, inCar: null, aiming: false,
};
scene.add(player.group);

// ---------- cars ----------
const carColors = [0xd7263d, 0x1b9bc4, 0xffc53d, 0x7c4dff, 0x2ecc71, 0xf2f2f2, 0x22262b, 0xff7a3f, 0xff4fa3, 0x3fd0c9, 0x2456a6, 0x9aa1a8];
function buildCar(color, kind = 'sedan') {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.24, metalness: 0.65, envMapIntensity: 1.5 });
  const dark = mat(0x14181d, 0.5, 0.35);
  const glass = new THREE.MeshStandardMaterial({ color: 0x8fd0ea, roughness: 0.08, metalness: 0.55, envMapIntensity: 1.8 });
  const chrome = mat(0xd6dbe2, 0.22, 0.9);
  const suv = kind === 'suv', truck = kind === 'truck';
  const bodyH = suv ? 0.95 : 0.62, bodyY = suv ? 0.85 : 0.62;
  g.add(box(2.0, bodyH, 4.7, paint, 0, bodyY, 0));
  g.add(box(1.92, 0.34, 1.15, paint, 0, 0.52, 2.35));
  g.add(box(1.94, 0.1, 4.74, chrome, 0, 0.34, 0, false)); // chrome skirt
  if (truck) {
    g.add(box(1.82, 0.72, 1.5, glass, 0, 1.32, 0.95));
    g.add(box(1.88, 0.1, 1.58, paint, 0, 1.72, 0.95));
    g.add(box(1.9, 0.55, 2.1, paint, 0, 1.05, -1.25)); // bed walls
    g.add(box(1.66, 0.1, 1.9, dark, 0, 1.34, -1.25, false));
  } else {
    g.add(box(1.78, suv ? 0.78 : 0.62, suv ? 2.9 : 2.25, glass, 0, suv ? 1.62 : 1.2, suv ? -0.35 : -0.18));
    g.add(box(1.86, 0.1, suv ? 3.0 : 2.35, paint, 0, suv ? 2.05 : 1.55, suv ? -0.35 : -0.18));
    if (kind === 'sport') { g.add(box(1.9, 0.09, 0.5, dark, 0, 1.18, -2.35)); // spoiler
      for (const s of [-1, 1]) g.add(box(0.1, 0.34, 0.3, dark, s * 0.75, 0.95, -2.35)); }
  }
  g.add(box(2.04, 0.3, 0.28, dark, 0, 0.42, 2.62));
  g.add(box(2.04, 0.3, 0.28, dark, 0, 0.42, -2.42));
  g.add(box(1.66, 0.22, 0.08, dark, 0, 0.68, 2.87));
  for (let i = -2; i <= 2; i++) g.add(box(0.07, 0.2, 0.09, chrome, i * 0.3, 0.68, 2.88, false));
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6cf, emissive: 0xffe9a0, emissiveIntensity: 1.5 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xcc1111, emissiveIntensity: 1.15 });
  for (const s of [-1, 1]) {
    g.add(box(0.44, 0.2, 0.08, headMat, s * 0.68, 0.74, 2.89, false));
    g.add(box(0.48, 0.18, 0.08, tailMat, s * 0.66, 0.8, -2.58, false));
    g.add(box(0.1, 0.17, 0.36, paint, s * 1.07, suv ? 1.6 : 1.22, 0.82));
    g.add(box(0.16, 0.07, 0.5, chrome, s * 1.02, 0.95, 0.1, false)); // door handles strip
  }
  const beam = new THREE.SpotLight(0xffeec0, 0, 60, 0.52, 0.55, 1.1);
  beam.position.set(0, 0.95, 2.6); beam.target.position.set(0, 0.1, 28);
  g.add(beam, beam.target);
  const wheels = [], tyre = new THREE.CylinderGeometry(0.43, 0.43, 0.35, 22), hub = new THREE.CylinderGeometry(0.21, 0.21, 0.38, 12);
  for (const [x, z, front] of [[-0.95, 1.62, 1], [0.95, 1.62, 1], [-0.95, -1.62, 0], [0.95, -1.62, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.43, z);
    const w = new THREE.Mesh(tyre, dark); w.rotation.z = Math.PI / 2; w.castShadow = true;
    const h = new THREE.Mesh(hub, chrome); h.rotation.z = Math.PI / 2;
    pivot.add(w, h); g.add(pivot); wheels.push({ pivot, spin: w, hub: h, front: !!front });
  }
  return { group: g, wheels, beam, paint, pos: new THREE.Vector3(), heading: 0, speed: 0, steer: 0,
    color, kind, health: 100, driver: null, stolen: false, honkAt: 0 };
}
function placeCar(car, x, z, heading) {
  car.pos.set(x, 0, z); car.heading = heading;
  car.group.position.copy(car.pos); car.group.rotation.y = heading;
  scene.add(car.group); cars.push(car); return car;
}
function parkCar(x, z, heading) { return placeCar(buildCar(pick(carColors), pick(['sedan', 'sedan', 'suv', 'sport', 'truck'])), x, z, heading); }
// Audit fixes: starter car + US right-hand-traffic parked direction
parkCar(-24.5, 44, Math.PI);
for (let i = 0; i < 15; i++) {
  const c = pick(roadCentres), t = rand(-155, 155), lane = pick([-6.4, 6.4]);
  if (Math.random() < 0.5) parkCar(c + lane, t, lane > 0 ? Math.PI : 0);
  else parkCar(t, c + lane, lane > 0 ? Math.PI / 2 : -Math.PI / 2);
}
// traffic cars (driven by AI, stealable)
function spawnTraffic() {
  const car = buildCar(pick(carColors), pick(['sedan', 'sedan', 'suv', 'truck']));
  const vertical = Math.random() < 0.5, c = pick(roadCentres), t = rand(-160, 160);
  const dir = pick([1, -1]);
  if (vertical) { car.heading = dir > 0 ? 0 : Math.PI; car.pos.set(c + (dir > 0 ? -4 : 4), 0, t); }
  else { car.heading = dir > 0 ? Math.PI / 2 : -Math.PI / 2; car.pos.set(t, 0, c + (dir > 0 ? 4 : -4)); }
  car.group.position.copy(car.pos); car.group.rotation.y = car.heading;
  car.driver = 'traffic'; car.cruise = rand(8.5, 12.5); car.turnCooldown = rand(1, 4);
  scene.add(car.group); cars.push(car); traffic.push(car);
  return car;
}
for (let i = 0; i < 11; i++) spawnTraffic();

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
  const c = pick(roadCentres), t = anywhere ? rand(-165, 165) : rand(-170, 170);
  ped.axis = Math.random() < 0.5 ? 'z' : 'x';
  ped.lane = c + pick([-11.6, 11.6]);
  if (ped.axis === 'z') ped.pos.set(ped.lane, 0, t); else ped.pos.set(t, 0, ped.lane);
  ped.dir = pick([1, -1]); ped.down = 0; ped.flee = 0;
  ped.group.visible = true; ped.group.rotation.set(0, 0, 0);
}
for (let i = 0; i < 20; i++) spawnPed();

// ---------- audio (WebAudio synth, no files) ----------
const AudioSys = {
  ctx: null, engine: null, engineGain: null, siren: null, sirenGain: null,
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const mk = (type, freq) => { const o = this.ctx.createOscillator(), g = this.ctx.createGain();
        o.type = type; o.frequency.value = freq; g.gain.value = 0; o.connect(g).connect(this.ctx.destination); o.start();
        return [o, g]; };
      [this.engine, this.engineGain] = mk('sawtooth', 60);
      [this.siren, this.sirenGain] = mk('triangle', 800);
      const lfo = this.ctx.createOscillator(), lg = this.ctx.createGain();
      lfo.frequency.value = 0.55; lg.gain.value = 260; lfo.connect(lg).connect(this.siren.frequency); lfo.start();
    } catch { /* no audio */ }
  },
  beep(freq, dur = 0.12, type = 'sine', vol = 0.16, slideTo) {
    if (!this.ctx) return;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain(), t = this.ctx.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur = 0.16, vol = 0.3, freq = 900) {
    if (!this.ctx) return;
    const n = Math.floor(this.ctx.sampleRate * dur), buf = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    const src = this.ctx.createBufferSource(); src.buffer = buf;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq;
    const g = this.ctx.createGain(); g.gain.value = vol;
    src.connect(f).connect(g).connect(this.ctx.destination); src.start();
  },
  horn() { this.beep(370, 0.42, 'square', 0.1); this.beep(466, 0.42, 'square', 0.08); },
  ding() { this.beep(1180, 0.14, 'sine', 0.18); setTimeout(() => this.beep(1560, 0.2, 'sine', 0.16), 90); },
  shot() { this.noise(0.13, 0.42, 2600); this.beep(150, 0.09, 'square', 0.14, 55); },
  crash(big) { this.noise(big ? 0.4 : 0.2, big ? 0.5 : 0.28, 480); },
  update(dt) {
    if (!this.ctx) return;
    const driving = player.inCar && G.started && !G.dead;
    const target = driving ? 55 + Math.abs(player.inCar.speed) * 4.4 : 0;
    this.engine.frequency.setTargetAtTime(Math.max(40, target), this.ctx.currentTime, 0.06);
    this.engineGain.gain.setTargetAtTime(driving ? 0.045 : 0, this.ctx.currentTime, 0.09);
    const sirenOn = G.wanted > 0 && police.some(p => p.active) && !G.dead;
    this.sirenGain.gain.setTargetAtTime(sirenOn ? 0.028 : 0, this.ctx.currentTime, 0.2);
  },
};

// ---------- HUD ----------
const $ = id => document.getElementById(id);
const els = { money: $('money'), health: $('healthfill'), clock: $('clock'), stars: $('stars'), weapon: $('weapon'),
  prompt: $('prompt'), speedo: $('speedo'), speed: $('speed'), objective: $('objective'), toast: $('toast'),
  phone: $('phone'), crosshair: $('crosshair'), bustWrap: $('bustWrap'), bustFill: $('bustFill'),
  wasted: $('wasted'), wastedText: $('wastedText'), net: $('netStatus'), quality: $('qualityBtn') };
let toastTimer = 0;
function toast(text, ms = 2400) {
  els.toast.textContent = text; els.toast.style.opacity = 1;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => els.toast.style.opacity = 0, ms);
}
function refreshHUD() {
  els.money.textContent = '$' + Math.round(G.money).toLocaleString();
  els.health.style.width = clamp(G.health, 0, 100) + '%';
  els.stars.textContent = G.wanted ? '★'.repeat(G.wanted) + '☆'.repeat(5 - G.wanted) : '';
  els.weapon.textContent = `PISTOL · ${G.ammo} / ${G.reserve}`;
  const hh = Math.floor(G.minutes / 60) % 24, mm2 = Math.floor(G.minutes % 60);
  els.clock.textContent = `VICE BAY · ${String(hh).padStart(2, '0')}:${String(mm2).padStart(2, '0')}`;
}
function addMoney(n, label) {
  G.money = Math.max(0, G.money + n); refreshHUD(); persist();
  if (label) toast(`${label} ${n >= 0 ? '+' : '-'}$${Math.abs(n)}`);
  if (n > 0) AudioSys.ding();
}
function damage(n, cause) {
  if (G.dead || !G.started) return;
  G.health -= n; refreshHUD();
  if (G.health <= 0) { G.health = 0; die('WASTED'); }
}
function die(word) {
  if (G.dead) return;
  G.dead = true;
  els.wastedText.textContent = word; els.wasted.style.display = 'flex';
  AudioSys.beep(220, 1.1, 'sawtooth', 0.14, 55);
  const fine = word === 'BUSTED' ? Math.min(250, Math.round(G.money * 0.1)) : Math.min(150, Math.round(G.money * 0.06));
  setTimeout(() => {
    G.money = Math.max(0, G.money - fine);
    G.health = 100; G.wanted = 0; G.bust = 0; cancelMission(true);
    if (player.inCar) exitCar(true);
    // hospital (wasted) / police station (busted) respawn
    player.pos.set(word === 'BUSTED' ? 34 : -34, 0, word === 'BUSTED' ? -38 : 96);
    player.heading = Math.PI; player.group.visible = true;
    for (const p of police) { p.active = false; p.group.visible = false; p.speed = 0; }
    G.dead = false; els.wasted.style.display = 'none';
    toast(word === 'BUSTED' ? `Released · fine $${fine}` : `Hospital bill $${fine}`);
    refreshHUD(); persist();
  }, 2600);
}
function commitCrime(stars, label) {
  if (G.dead) return;
  const before = G.wanted;
  G.wanted = clamp(Math.max(G.wanted, stars) + (G.elapsed - G.lastCrimeAt < 6 && stars >= 2 ? 1 : 0), 0, 5);
  G.lastCrimeAt = G.elapsed;
  if (G.wanted > before) toast(`★ WANTED ${'★'.repeat(G.wanted)}${label ? ' · ' + label : ''}`, 1800);
  refreshHUD();
}

// ---------- input (steering fix: no stuck keys, no context menu) ----------
const keys = {};
let camYaw = Math.PI, camPitch = 0.34, camDist = 11;
let dragging = false, dragMoved = 0, lastX = 0, lastY = 0, aiming = false;
const touchAxis = { x: 0, y: 0 };
function clearKeys() { for (const k in keys) keys[k] = false; dragging = false; aiming = false; touchAxis.x = touchAxis.y = 0; }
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
  if (e.code === 'KeyE') toggleCar();
  if (e.code === 'KeyM') togglePhone();
  if (e.code === 'KeyF') useGarage();
  if (e.code === 'KeyH') AudioSys.horn();
  if (e.code === 'KeyR') reload();
  if (e.code === 'KeyT') { G.minutes = (G.minutes + 180) % 1440; toast('Time skipped'); }
  if (e.code === 'KeyO') cycleQuality();
  if (e.code === 'Enter') openChat();
});
addEventListener('keyup', e => { keys[e.code] = false; });
renderer.domElement.addEventListener('pointerdown', e => {
  if (!G.started) return;
  if (e.button === 2) { aiming = true; }                 // hold right = aim (and drag camera)
  if (e.button === 0 && aiming) { shoot(); return; }     // left click while aiming = fire
  if (e.button === 0 || e.button === 2 || e.button === 1) {
    dragging = true; dragMoved = 0; lastX = e.clientX; lastY = e.clientY;
    try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* noop */ }
  }
});
addEventListener('pointerup', e => {
  if (e.button === 2) aiming = false;
  if (e.button === 0 || e.button === 2 || e.button === 1) dragging = false;
});
addEventListener('pointercancel', () => { dragging = false; aiming = false; });
addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  dragMoved += Math.abs(dx) + Math.abs(dy);
  camYaw -= dx * 0.0052;
  camPitch = clamp(camPitch + dy * 0.004, 0.06, 1.25);
  lastX = e.clientX; lastY = e.clientY;
});
addEventListener('wheel', e => { if (G.started) camDist = clamp(camDist + Math.sign(e.deltaY) * 1.6, 6, 28); }, { passive: true });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
$('overlay').addEventListener('click', () => {
  G.started = true; $('overlay').style.display = 'none';
  AudioSys.init(); clearKeys(); refreshHUD();
  toast('Welcome to Vice Bay', 2000);
});
function cycleQuality() {
  G.quality = (G.quality + 1) % 3; applyQuality(); persist();
  toast('Quality: ' + ['HIGH', 'MEDIUM', 'LOW'][G.quality], 1300);
}
function applyQuality() {
  const q = G.quality;
  renderer.setPixelRatio(q === 0 ? Math.min(devicePixelRatio, 2) : q === 1 ? Math.min(devicePixelRatio, 1.4) : 1);
  renderer.shadowMap.enabled = q < 2;
  sun.castShadow = q < 2;
  sun.shadow.mapSize.set(q === 0 ? 2048 : 1024, q === 0 ? 2048 : 1024);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  els.quality.textContent = 'QUALITY: ' + ['HIGH', 'MEDIUM', 'LOW'][q];
  scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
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
      camYaw -= (t.clientX - camTouch.x) * 0.007;
      camPitch = clamp(camPitch + (t.clientY - camTouch.y) * 0.005, 0.06, 1.25);
      camTouch.x = t.clientX; camTouch.y = t.clientY;
    }
  }, { passive: true });
  const endT = e => { for (const t of e.changedTouches) if (camTouch && t.identifier === camTouch.id) camTouch = null; };
  renderer.domElement.addEventListener('touchend', endT); renderer.domElement.addEventListener('touchcancel', endT);
}

// ---------- enter / exit car ----------
function nearestCar(maxD = 4.4) {
  let best = null, bd = maxD;
  for (const car of cars) {
    if (!car.group.visible) continue;
    const d = car.pos.distanceTo(player.pos);
    if (d < bd) { bd = d; best = car; }
  }
  return best;
}
function toggleCar() { if (player.inCar) exitCar(); else enterCar(); }
function enterCar() {
  const car = nearestCar(); if (!car) return;
  if (car.driver === 'traffic') { // carjacking
    car.driver = null;
    const i = traffic.indexOf(car); if (i >= 0) traffic.splice(i, 1);
    commitCrime(2, 'Carjacking'); toast('Carjacked!', 1400);
    setTimeout(() => { if (traffic.length < 11) spawnTraffic(); }, 4000);
  } else if (car.driver === 'police') { commitCrime(3, 'Stole a police car'); car.active = false; car.driver = null; }
  else if (!car.stolen && car !== cars[0]) { car.stolen = true; if (policeNear(55)) commitCrime(1, 'Vehicle theft'); }
  player.inCar = car; car.beam.intensity = isNight() ? 320 : 90;
  player.group.visible = false; aiming = false;
  camYaw = car.heading + Math.PI; camDist = Math.max(camDist, 13);
  els.speedo.style.display = 'block'; els.phone.style.display = 'none';
  AudioSys.beep(520, 0.09, 'square', 0.08);
}
function exitCar(silent) {
  const car = player.inCar; if (!car) return;
  player.inCar = null; car.beam.intensity = 0; car.speed *= 0.4;
  const side = new THREE.Vector3(Math.cos(car.heading), 0, -Math.sin(car.heading));
  player.pos.copy(car.pos).addScaledVector(side, 2.5); player.pos.y = 0;
  collide(player.pos, 0.55);
  player.group.visible = true; els.speedo.style.display = 'none';
  if (!silent) AudioSys.beep(390, 0.09, 'square', 0.08);
}
function policeNear(dist) { return police.some(p => p.active && p.pos.distanceTo(player.pos) < dist); }
function isNight() { const h = G.minutes / 60; return h < 6.2 || h > 19.2; }

// ---------- on foot ----------
function updateOnFoot(dt) {
  let fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - touchAxis.y;
  let strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + touchAxis.x;
  fwd = clamp(fwd, -1, 1); strafe = clamp(strafe, -1, 1);
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  const maxSpeed = aiming ? 3.4 : sprint ? 9.4 : 5.3;
  const moving = Math.abs(fwd) > 0.08 || Math.abs(strafe) > 0.08;
  if (moving) {
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    let mx = -sin * fwd + cos * strafe, mz = -cos * fwd - sin * strafe;
    const len = Math.hypot(mx, mz) || 1; mx /= len; mz /= len;
    const mag = Math.min(1, Math.hypot(fwd, strafe));
    player.pos.x += mx * maxSpeed * mag * dt;
    player.pos.z += mz * maxSpeed * mag * dt;
    const target = aiming ? Math.atan2(-Math.sin(camYaw), -Math.cos(camYaw)) : Math.atan2(mx, mz);
    player.heading += angDiff(target, player.heading) * Math.min(1, dt * 12);
    player.speed = maxSpeed * mag;
  } else {
    player.speed = 0;
    if (aiming) player.heading += angDiff(Math.atan2(-Math.sin(camYaw), -Math.cos(camYaw)), player.heading) * Math.min(1, dt * 14);
  }
  collide(player.pos, 0.55);
  for (const car of cars) {
    if (!car.group.visible) continue;
    const d = Math.hypot(player.pos.x - car.pos.x, player.pos.z - car.pos.z);
    if (d < 1.95 && d > 0.001) {
      player.pos.x = car.pos.x + (player.pos.x - car.pos.x) / d * 1.95;
      player.pos.z = car.pos.z + (player.pos.z - car.pos.z) / d * 1.95;
      if (Math.abs(car.speed) > 7) { damage(14); toast('Hit by a car!'); }
    }
  }
  player.walkPhase += dt * player.speed * 1.55;
  player.aiming = aiming;
  animateWalk(player, player.walkPhase, player.speed > 0 ? (player.speed > 6 ? 1.25 : 0.85) : 0);
  if (aiming) { player.armR.rotation.x = -Math.PI / 2; player.armL.rotation.x = -Math.PI / 2 + 0.25; }
  player.gun.visible = aiming;
  const bob = player.speed > 0 ? Math.abs(Math.sin(player.walkPhase)) * 0.07 : 0;
  player.group.position.set(player.pos.x, bob, player.pos.z);
  player.group.rotation.y = player.heading;
}

// ---------- driving ----------
function driveCarPhysics(car, dt, throttle, steerIn, handbrake) {
  const maxFwd = car.kind === 'sport' ? 50 : 42, maxRev = -14;
  if (throttle > 0) car.speed += (car.speed < 0 ? 36 : 20) * dt;
  else if (throttle < 0) car.speed -= (car.speed > 0 ? 36 : 13) * dt;
  else car.speed -= car.speed * (handbrake ? 1.8 : 0.5) * dt;
  if (handbrake && throttle === 0) car.speed -= Math.sign(car.speed) * 15 * dt;
  car.speed = clamp(car.speed, maxRev, maxFwd);
  if (Math.abs(car.speed) < 0.08 && throttle === 0) car.speed = 0;
  // Steering: A/Left = left (+), D/Right = right (-). Returns to centre when released.
  const steerTarget = steerIn * 0.52 / (1 + Math.abs(car.speed) * 0.052);
  car.steer += (steerTarget - car.steer) * Math.min(1, dt * (steerIn === 0 ? 11 : 8.5));
  if (steerIn === 0 && Math.abs(car.steer) < 0.004) car.steer = 0;
  car.heading += car.steer * car.speed * (handbrake ? 0.27 : 0.2) * dt;
  const prevX = car.pos.x, prevZ = car.pos.z;
  car.pos.x += Math.sin(car.heading) * car.speed * dt;
  car.pos.z += Math.cos(car.heading) * car.speed * dt;
  let crashed = false;
  if (collide(car.pos, 2.05)) {
    const moved = Math.hypot(car.pos.x - prevX, car.pos.z - prevZ);
    if (moved < Math.abs(car.speed) * dt * 0.45 && Math.abs(car.speed) > 3) crashed = true;
  }
  car.group.position.copy(car.pos);
  car.group.rotation.y = car.heading;
  car.group.rotation.z = -car.steer * Math.min(1, Math.abs(car.speed) / 30) * 0.055;
  for (const w of car.wheels) {
    if (w.front) w.pivot.rotation.y = car.steer;
    w.spin.rotation.x += car.speed * dt / 0.43; w.hub.rotation.x = w.spin.rotation.x;
  }
  return crashed;
}
function updateDriving(dt) {
  const car = player.inCar;
  const throttle = clamp((keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - touchAxis.y, -1, 1);
  const steerIn = clamp((keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0) - touchAxis.x, -1, 1);
  const prevSpeed = car.speed;
  const crashed = driveCarPhysics(car, dt, throttle, steerIn, !!keys.Space);
  if (crashed) {
    const impact = Math.abs(prevSpeed);
    car.speed *= 0.3; car.health -= impact * 1.1;
    AudioSys.crash(impact > 18);
    if (impact > 16) damage((impact - 14) * 0.55);
    if (car.health <= 35) toast('Car is smoking — visit Vice Bay Customs (gold wrench on map)');
    if (car.health <= 0) { car.health = 0; toast('Car wrecked!'); exitCar(); }
  }
  // car vs car
  for (const other of cars) {
    if (other === car || !other.group.visible) continue;
    const d = Math.hypot(car.pos.x - other.pos.x, car.pos.z - other.pos.z);
    if (d < 3.7 && d > 0.001) {
      const push = (3.7 - d) / 2, nx = (car.pos.x - other.pos.x) / d, nz = (car.pos.z - other.pos.z) / d;
      car.pos.x += nx * push; car.pos.z += nz * push;
      if (other.driver !== 'police') { other.pos.x -= nx * push; other.pos.z -= nz * push;
        other.group.position.copy(other.pos); }
      if (Math.abs(car.speed) > 6) {
        AudioSys.crash(Math.abs(car.speed) > 18);
        car.health -= Math.abs(car.speed) * 0.5; other.health -= Math.abs(car.speed) * 0.6;
        if (other.driver === 'police') commitCrime(3, 'Rammed police');
        else if (policeNear(60)) commitCrime(1, 'Hit and run');
        car.speed *= 0.5;
      }
    }
  }
  // smoke when damaged
  car.group.position.y = car.health < 35 ? Math.sin(G.elapsed * 31) * 0.02 : 0;
  player.pos.copy(car.pos);
  els.speed.textContent = Math.round(Math.abs(car.speed) * 2.237);
  if (!dragging && Math.abs(car.speed) > 4) {
    camYaw += angDiff(car.heading + Math.PI, camYaw) * Math.min(1, dt * 1.7);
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
  for (const o of cars) if (o !== car && o.group.visible && test(o.pos.x, o.pos.z, 2.15)) return true;
  for (const p of peds) if (!p.down && test(p.pos.x, p.pos.z, 1.6)) return true;
  return false;
}
function updateTraffic(dt) {
  for (const car of traffic) {
    car.turnCooldown -= dt;
    const blocked = obstacleAhead(car, 11);
    const targetSpeed = blocked ? 0 : car.cruise;
    if (blocked && G.elapsed > car.honkAt && Math.random() < 0.008) { car.honkAt = G.elapsed + 4; AudioSys.horn(); }
    const throttle = car.speed < targetSpeed - 0.4 ? 0.55 : car.speed > targetSpeed + 0.4 ? -0.7 : 0;
    // turn at intersections: when crossing a perpendicular road centre
    const vertical = Math.abs(Math.cos(car.heading)) > 0.7;
    const along = vertical ? car.pos.z : car.pos.x;
    const cross = nearestRoad(along);
    let steerIn = 0;
    if (car.turnCooldown <= 0 && Math.abs(along - cross) < 1.6 && Math.abs(car.speed) > 2) {
      const choice = pick(['straight', 'straight', 'left', 'right']);
      if (choice !== 'straight') {
        const turn = choice === 'left' ? Math.PI / 2 : -Math.PI / 2;
        car.heading += turn;
        // snap into the correct right-hand lane of the new road
        if (Math.abs(Math.cos(car.heading)) > 0.7) { // now vertical
          car.pos.x = nearestRoad(car.pos.x) + (Math.cos(car.heading) > 0 ? -4 : 4); car.pos.z = cross;
        } else {
          car.pos.z = nearestRoad(car.pos.z) + (Math.sin(car.heading) > 0 ? 4 : -4); car.pos.x = cross;
        }
        car.turnCooldown = 4;
      } else car.turnCooldown = 2.5;
    }
    // gentle lane keeping toward lane centre
    const laneTarget = vertical
      ? nearestRoad(car.pos.x) + (Math.cos(car.heading) > 0 ? -4 : 4)
      : nearestRoad(car.pos.z) + (Math.sin(car.heading) > 0 ? 4 : -4);
    const laneErr = vertical ? laneTarget - car.pos.x : laneTarget - car.pos.z;
    steerIn = clamp((vertical ? (Math.cos(car.heading) > 0 ? -laneErr : laneErr)
                              : (Math.sin(car.heading) > 0 ? laneErr : -laneErr)) * 0.22, -0.7, 0.7);
    driveCarPhysics(car, dt, throttle, steerIn, false);
    car.speed = clamp(car.speed, 0, car.cruise + 2);
    // wrap at world edge: respawn on a random road
    if (Math.abs(car.pos.x) > 178 || Math.abs(car.pos.z) > 178) {
      const p = randomRoadPoint(); car.pos.copy(p); car.speed = car.cruise * 0.6;
    }
    if (car.health <= 0) { car.health = 100; const p = randomRoadPoint(); car.pos.copy(p); }
  }
}

// ---------- pedestrians ----------
function updatePeds(dt) {
  for (const ped of peds) {
    if (ped.down) {
      ped.respawnAt -= dt;
      if (ped.respawnAt <= 0) resetPed(ped, false);
      continue;
    }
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
      if (Math.abs(along) > 172) ped.dir = along > 0 ? -1 : 1;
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
function updatePolice(dt) {
  const wantCount = G.dead ? 0 : Math.min(4, G.wanted);
  police.forEach((cop, i) => {
    if (cop === player.inCar) { cop.active = false; return; } // stolen police car stays yours
    if (i < wantCount && !cop.active) {
      const a = rand(0, Math.PI * 2), dist = rand(75, 105);
      cop.pos.set(clamp(player.pos.x + Math.sin(a) * dist, -170, 170), 0,
                  clamp(player.pos.z + Math.cos(a) * dist, -170, 170));
      cop.heading = Math.atan2(player.pos.x - cop.pos.x, player.pos.z - cop.pos.z);
      cop.speed = 0; cop.health = 100; cop.active = true; cop.group.visible = true;
    }
    if (i >= wantCount && cop.active && cop.pos.distanceTo(player.pos) > 130) {
      cop.active = false; cop.group.visible = false; cop.speed = 0;
    }
    if (!cop.active) return;
    // chase: steer toward predicted player position
    const pv = player.inCar ? player.inCar.speed : player.speed;
    const ph = player.inCar ? player.inCar.heading : player.heading;
    const tx = player.pos.x + Math.sin(ph) * pv * 0.55, tz = player.pos.z + Math.cos(ph) * pv * 0.55;
    const desired = Math.atan2(tx - cop.pos.x, tz - cop.pos.z);
    const diff = angDiff(desired, cop.heading);
    const steerIn = clamp(diff * 1.6, -1, 1);
    const dist = cop.pos.distanceTo(player.pos);
    const topSpeed = 30 + G.wanted * 2.6;
    let throttle = 1;
    if (dist < 7 && Math.abs(pv) < 3) throttle = cop.speed > 2 ? -1 : 0; // pull up to bust
    else if (Math.abs(diff) > 2.2 && cop.speed > 6) throttle = -0.6;    // turn around
    driveCarPhysics(cop, dt, throttle, steerIn, false);
    cop.speed = clamp(cop.speed, -12, topSpeed);
    // ram damage
    if (dist < 3.2 && Math.abs(cop.speed) > 10 && !player.inCar && G.elapsed - (cop.hitAt || 0) > 1.2) {
      cop.hitAt = G.elapsed; damage(16); toast('Run over by police!'); cop.speed *= 0.5;
    }
    if (dist < 3.8 && Math.abs(cop.speed) > 11 && player.inCar) {
      player.inCar.health -= 6; cop.speed *= 0.55; AudioSys.crash(true);
      if (player.inCar.health <= 0) { toast('Car wrecked!'); exitCar(); }
    }
    // lightbar flash
    const flash = Math.sin(G.elapsed * 11 + i * 2) > 0;
    cop.lightbar[0].emissiveIntensity = flash ? 3.2 : 0.25;
    cop.lightbar[1].emissiveIntensity = flash ? 0.25 : 3.2;
    cop.beam.intensity = isNight() ? 300 : 60;
    if (cop.health <= 0) { cop.health = 100; cop.active = false; cop.group.visible = false;
      commitCrime(4, 'Destroyed a police car'); toast('Police car destroyed!'); }
  });
  // bust meter
  const playerSpeed = player.inCar ? Math.abs(player.inCar.speed) : player.speed;
  const copClose = police.some(p => p.active && p.pos.distanceTo(player.pos) < 9.5);
  if (G.wanted > 0 && copClose && playerSpeed < 3.2 && !G.dead) {
    G.bust += dt / 3.2;
    if (G.bust >= 1) { G.bust = 0; die('BUSTED'); }
  } else G.bust = Math.max(0, G.bust - dt * 0.5);
  els.bustWrap.style.display = G.bust > 0.02 ? 'block' : 'none';
  els.bustFill.style.width = (G.bust * 100) + '%';
  // wanted decays if you lay low far from police
  if (G.wanted > 0 && !policeNear(85) && G.elapsed - G.lastCrimeAt > 26) {
    G.wanted--; G.lastCrimeAt = G.elapsed - 8; refreshHUD();
    toast(G.wanted ? `Heat cooling… ${'★'.repeat(G.wanted)}` : 'You lost the cops', 1700);
    if (!G.wanted) AudioSys.ding();
  }
  // health regen slowly when safe
  if (!G.dead && G.health < 100 && G.wanted === 0) { G.health = Math.min(100, G.health + dt * 1.6); refreshHUD(); }
}

// ---------- missions / phone / garage ----------
function togglePhone(force) {
  const show = force ?? els.phone.style.display !== 'block';
  els.phone.style.display = show ? 'block' : 'none';
}
els.phone.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
  const job = b.dataset.job;
  togglePhone(false);
  if (job === 'cancel') { cancelMission(); toast('Job cancelled'); return; }
  startMission(job);
}));
function startMission(type) {
  cancelMission(true);
  const target = randomRoadPoint();
  if (type === 'taxi') G.mission = { type, stage: 0, target, time: 150, label: 'Pick up the fare' };
  else if (type === 'delivery') G.mission = { type, stage: 0, target, time: 150, label: 'Pick up the package' };
  else G.mission = { type: 'race', stage: 0, target, time: 150, checkpoints: 5, label: 'Checkpoint 1/5' };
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
  els.objective.style.display = 'block';
  els.objective.textContent = `${m.label} · ${dist}m · ${Math.max(0, Math.ceil(m.time))}s`;
  if (m.time <= 0) { toast('Job failed — out of time'); cancelMission(true); return; }
  if (dist > 5.2) return;
  if (m.type === 'race') {
    AudioSys.ding();
    if (m.stage + 1 >= m.checkpoints) { completeMission(420, '🏁 Race won'); return; }
    m.stage++; m.target = randomRoadPoint(); m.time += 32;
    m.label = `Checkpoint ${m.stage + 1}/${m.checkpoints}`;
    missionMarker.position.set(m.target.x, 0, m.target.z);
    toast(m.label, 1200);
  } else if (m.stage === 0) {
    m.stage = 1;
    m.dest = randomRoadPoint();
    m.reward = Math.round(120 + m.target.distanceTo(m.dest) * 1.15);
    m.target = m.dest; m.time = Math.max(m.time, 55 + dist);
    m.label = m.type === 'taxi' ? 'Drop off the fare' : 'Deliver the package';
    missionMarker.position.set(m.target.x, 0, m.target.z);
    toast(m.type === 'taxi' ? 'Fare aboard — drive!' : 'Package loaded — drive!', 1600);
    AudioSys.ding();
  } else {
    completeMission(m.reward || 200, m.type === 'taxi' ? '🚕 Fare complete' : '📦 Delivered');
  }
}
function useGarage() {
  const near = player.pos.distanceTo(new THREE.Vector3(GARAGE.x, 0, GARAGE.z + 16)) < 9;
  if (!near) { toast('Vice Bay Customs is the cyan marker (SW) — drive there, press F'); return; }
  if (!player.inCar) {
    if (G.money >= 60) { G.money -= 60; G.reserve += 36; toast('Ammo +36 · -$60'); refreshHUD(); persist(); AudioSys.ding(); }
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

// ---------- weapon ----------
let lastShotAt = 0;
function reload() {
  if (G.ammo >= 12 || G.reserve <= 0) return;
  const take = Math.min(12 - G.ammo, G.reserve);
  G.ammo += take; G.reserve -= take; refreshHUD(); persist();
  AudioSys.beep(700, 0.08, 'square', 0.1); setTimeout(() => AudioSys.beep(950, 0.08, 'square', 0.1), 130);
}
const raycaster = new THREE.Raycaster();
function shoot() {
  if (!G.started || G.dead || player.inCar || G.elapsed - lastShotAt < 0.24) return;
  if (G.ammo <= 0) { AudioSys.beep(1200, 0.05, 'square', 0.08); toast('Empty — press R to reload', 1100); return; }
  lastShotAt = G.elapsed; G.ammo--; refreshHUD(); persist();
  AudioSys.shot();
  for (const ped of peds) if (!ped.down && ped.pos.distanceTo(player.pos) < 26) ped.flee = 2.2;
  raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = [];
  for (const ped of peds) if (!ped.down) targets.push({ obj: ped.group, kind: 'ped', ref: ped });
  for (const car of cars) if (car.group.visible && car !== player.inCar) targets.push({ obj: car.group, kind: 'car', ref: car });
  const hits = raycaster.intersectObjects(targets.map(t => t.obj), true);
  if (hits.length) {
    let node = hits[0].object, found = null;
    while (node && !found) { found = targets.find(t => t.obj === node); node = node.parent; }
    if (found?.kind === 'ped') {
      const ped = found.ref;
      ped.down = 1; ped.respawnAt = 16;
      ped.group.rotation.x = -Math.PI / 2; ped.group.position.y = 0.35;
      commitCrime(3, 'Shooting');
    } else if (found?.kind === 'car') {
      found.ref.health -= 16;
      if (found.ref.driver === 'police') commitCrime(4, 'Shot at police');
      else commitCrime(2, 'Shooting');
      if (found.ref.health <= 0 && found.ref.driver === 'traffic') {
        found.ref.health = 100; const p = randomRoadPoint(); found.ref.pos.copy(p);
        toast('Car destroyed');
      }
    }
  } else if (policeNear(70)) commitCrime(2, 'Shots fired');
  // muzzle flash light
  const flash = new THREE.PointLight(0xffc53d, 30, 14);
  flash.position.copy(player.pos).add(new THREE.Vector3(Math.sin(player.heading), 1.5, Math.cos(player.heading)));
  scene.add(flash); setTimeout(() => scene.remove(flash), 55);
}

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
  chatInputEl.style.display = 'block'; chatInputEl.focus(); clearKeys();
}
chatInputEl.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = chatInputEl.value.trim();
    if (text && net.ws?.readyState === 1) net.ws.send(JSON.stringify({ type: 'chat', text }));
    chatInputEl.value = ''; chatInputEl.style.display = 'none'; chatInputEl.blur();
  } else if (e.key === 'Escape') { chatInputEl.style.display = 'none'; chatInputEl.blur(); }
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
  if (!url) { els.net.textContent = 'Single-player · ?server=ws://… for multiplayer'; return; }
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
    for (const w of r.car.wheels) { w.spin.rotation.x += (r.speed || 0) * dt / 0.43; w.hub.rotation.x = w.spin.rotation.x; }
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
function updateCamera(dt) {
  const target = player.inCar ? player.inCar.pos : player.pos;
  const dist = (player.inCar ? camDist + Math.abs(player.inCar.speed) * 0.13 : aiming ? 6.5 : camDist);
  const desired = new THREE.Vector3(
    target.x + Math.sin(camYaw) * Math.cos(camPitch) * dist,
    target.y + 2.1 + Math.sin(camPitch) * dist,
    target.z + Math.cos(camYaw) * Math.cos(camPitch) * dist);
  camera.position.lerp(desired, Math.min(1, dt * 8));
  camera.lookAt(target.x, target.y + 1.7, target.z);
  const targetFov = player.inCar && Math.abs(player.inCar.speed) > 30 ? 66 : 58;
  if (Math.abs(camera.fov - targetFov) > 0.1) {
    camera.fov = lerp(camera.fov, targetFov, Math.min(1, dt * 3)); camera.updateProjectionMatrix();
  }
}

// ---------- day / night ----------
const skyStops = [ // hour, top, mid, bot, sun intensity, hemi
  [0, 0x060d24, 0x10233f, 0x1c2b3a, 0.12, 0.22], [5.5, 0x1c3a63, 0x5a7fa8, 0xf2b98a, 0.5, 0.4],
  [7.5, 0x2e7fd9, 0x9fd8f2, 0xffe3c2, 3.0, 0.85], [16.5, 0x2e7fd9, 0x9fd8f2, 0xffe9c9, 3.0, 0.85],
  [18.8, 0x35548f, 0xf2a56b, 0xff8a5c, 1.5, 0.55], [20, 0x0a1730, 0x24365a, 0x3a2b3f, 0.18, 0.28],
  [24, 0x060d24, 0x10233f, 0x1c2b3a, 0.12, 0.22],
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
function updateSky() {
  const h = (G.minutes / 60) % 24;
  let a = skyStops[0], b = skyStops[skyStops.length - 1];
  for (let i = 0; i < skyStops.length - 1; i++)
    if (h >= skyStops[i][0] && h <= skyStops[i + 1][0]) { a = skyStops[i]; b = skyStops[i + 1]; break; }
  const t = (h - a[0]) / Math.max(0.001, b[0] - a[0]);
  const mix = (i, target) => target.copy(_c1.setHex(a[i])).lerp(_c2.setHex(b[i]), t);
  mix(1, skyMat.uniforms.top.value); mix(2, skyMat.uniforms.mid.value); mix(3, skyMat.uniforms.bot.value);
  sun.intensity = lerp(a[4], b[4], t); hemi.intensity = lerp(a[5], b[5], t);
  const sunAngle = ((h - 6) / 12) * Math.PI; // sunrise east -> sunset west
  const elev = Math.sin(clamp(sunAngle, -0.4, Math.PI + 0.4));
  sun.position.set(player.pos.x + Math.cos(sunAngle) * 260, Math.max(18, elev * 300), player.pos.z + 130);
  sun.target.position.copy(player.pos);
  skyMat.uniforms.sunDir.value.set(Math.cos(sunAngle), Math.max(elev, -0.15), 0.42).normalize();
  sun.color.setHSL(0.1, 0.55, clamp(0.62 + elev * 0.3, 0.55, 0.92));
  scene.fog.color.copy(skyMat.uniforms.mid.value);
  lampMat.emissiveIntensity = isNight() ? 2.6 : 0.25;
  if (player.inCar) player.inCar.beam.intensity = isNight() ? 320 : 90;
}

// ---------- minimap ----------
const mm = $('minimap').getContext('2d');
function drawMinimap() {
  const S = 356, scale = S / (WORLD * 0.62), px = player.pos.x, pz = player.pos.z;
  const toMap = (x, z) => [S / 2 + (x - px) * scale, S / 2 + (z - pz) * scale];
  mm.fillStyle = '#2c5f46'; mm.fillRect(0, 0, S, S);
  let [sx] = toMap(154, 0); mm.fillStyle = '#f2ddae'; mm.fillRect(sx, 0, S, S);
  [sx] = toMap(232, 0); mm.fillStyle = '#1598c2'; mm.fillRect(sx, 0, S, S);
  mm.fillStyle = '#3a3f46';
  for (const c of roadCentres) {
    const [x] = toMap(c - ROAD_W / 2, 0); mm.fillRect(x, 0, ROAD_W * scale, S);
    const [, y] = toMap(0, c - ROAD_W / 2); mm.fillRect(0, y, S, ROAD_W * scale);
  }
  const dot = (x, z, r, fill) => { const [mx, my] = toMap(x, z);
    if (mx > -10 && mx < S + 10 && my > -10 && my < S + 10) {
      mm.fillStyle = fill; mm.beginPath(); mm.arc(mx, my, r, 0, 7); mm.fill(); } };
  for (const car of cars) if (car.group.visible && car.driver !== 'police') dot(car.pos.x, car.pos.z, 4.5, '#ffd23f');
  for (const cop of police) if (cop.active && Math.sin(G.elapsed * 6) > -0.3) dot(cop.pos.x, cop.pos.z, 6.5, '#3fa9ff');
  dot(GARAGE.x, GARAGE.z + 16, 8, '#3fd0c9'); // garage wrench blip
  if (G.mission) { // mission blip (clamped to edge when far)
    let [mx, my] = toMap(G.mission.target.x, G.mission.target.z);
    mx = clamp(mx, 16, S - 16); my = clamp(my, 16, S - 16);
    mm.fillStyle = '#ffd23f'; mm.strokeStyle = '#000'; mm.lineWidth = 2;
    mm.beginPath(); mm.arc(mx, my, 10 + Math.sin(G.elapsed * 5) * 2, 0, 7); mm.fill(); mm.stroke();
    mm.fillStyle = '#000'; mm.font = '900 13px Arial'; mm.textAlign = 'center'; mm.fillText('$', mx, my + 5);
  }
  for (const r of net.remotes.values()) dot(r.group.position.x, r.group.position.z, 6, '#ff4fa3');
  // player arrow (audit fix: no extra PI rotation)
  const heading = player.inCar ? player.inCar.heading : player.heading;
  mm.save(); mm.translate(S / 2, S / 2);
  mm.rotate(Math.atan2(Math.sin(heading), -Math.cos(heading)));
  mm.fillStyle = '#fff'; mm.strokeStyle = '#111'; mm.lineWidth = 2;
  mm.beginPath(); mm.moveTo(0, -13); mm.lineTo(8, 10); mm.lineTo(0, 5); mm.lineTo(-8, 10); mm.closePath();
  mm.fill(); mm.stroke(); mm.restore();
  mm.fillStyle = '#fff'; mm.font = 'bold 22px Arial'; mm.textAlign = 'left'; mm.fillText('N', S / 2 - 7, 26);
}

// ---------- main loop ----------
const clock = new THREE.Clock();
let mmTimer = 0, hudTimer = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  G.elapsed += dt;
  const t = G.elapsed;
  waterMat.color.offsetHSL(0, 0, Math.sin(t * 0.7) * 0.0003);
  foam.position.x = 233 + Math.sin(t * 0.55) * 2.4;
  foam.material.opacity = 0.42 + Math.sin(t * 0.55) * 0.16;
  clouds.position.x = ((t * 1.6) % 240) - 120;
  for (const b of boats) { b.g.position.y = 0.15 + Math.sin(t * 0.8 + b.phase) * 0.22;
    b.g.rotation.z = Math.sin(t * 0.6 + b.phase) * 0.045; }
  for (const tl of trafficLights) {
    const cycle = (t + tl.phase) % 12;
    tl.lamps[0].emissiveIntensity = cycle < 5 ? 2.4 : 0.12;
    tl.lamps[1].emissiveIntensity = cycle >= 5 && cycle < 6.4 ? 2.4 : 0.12;
    tl.lamps[2].emissiveIntensity = cycle >= 6.4 ? 2.4 : 0.12;
  }
  missionMarker.rotation.y = t * 1.4; garageMarker.rotation.y = -t;
  if (G.dayCycle && G.started) G.minutes = (G.minutes + dt * 0.55) % 1440; // ~full day in 44 min
  updateSky();

  if (G.started && !G.dead) {
    if (player.inCar) updateDriving(dt); else updateOnFoot(dt);
    if (G.mission && !player.inCar) checkMissionProgress(dt);
    els.crosshair.style.display = aiming && !player.inCar ? 'block' : 'none';
    // prompts
    let prompt = '';
    if (!player.inCar && nearestCar()) prompt = 'Press E to enter car';
    else if (player.pos.distanceTo(new THREE.Vector3(GARAGE.x, 0, GARAGE.z + 16)) < 9)
      prompt = player.inCar ? 'Press F — repair + respray ($150)' : 'Press F — buy ammo ($60)';
    els.prompt.textContent = prompt;
    els.prompt.style.display = prompt ? 'block' : 'none';
  }
  if (G.started) {
    updateTraffic(dt); updatePeds(dt); updatePolice(dt); updateNet(dt);
  }
  AudioSys.update(dt);
  updateCamera(dt);
  mmTimer += dt; hudTimer += dt;
  if (mmTimer > 0.08) { drawMinimap(); mmTimer = 0; }
  if (hudTimer > 0.5) { refreshHUD(); hudTimer = 0; }
  renderer.render(scene, camera);
}
// init (audit fix: camera starts exactly where camYaw=PI puts it — no swing on load)
player.group.position.copy(player.pos);
player.group.rotation.y = player.heading;
camera.position.set(player.pos.x, 5.8, player.pos.z - 10.4);
applyQuality(); refreshHUD(); drawMinimap(); animate();
