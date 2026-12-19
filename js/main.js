import * as THREE from 'three';

// GTA At Home — Phase 1: single-player city district, on-foot + driving.
// Original code/assets. No build step; Three.js from CDN.

const WORLD = 360;              // playable square size (units ~ metres)
const ROAD_STEP = 60;           // distance between road centrelines
const ROAD_W = 18;
const colliders = [];           // {minX,maxX,minZ,maxZ}
const cars = [];

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.domElement.className = 'webgl';
document.getElementById('game').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fd3f4);
scene.fog = new THREE.Fog(0xa8d8f0, 180, 520);

const camera = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.1, 900);

const sun = new THREE.DirectionalLight(0xfff2d8, 2.9);
sun.position.set(-120, 170, 80);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -190; sun.shadow.camera.right = 190;
sun.shadow.camera.top = 190; sun.shadow.camera.bottom = -190;
sun.shadow.camera.far = 520;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(new THREE.HemisphereLight(0xbfe6ff, 0x8a7a5f, 0.95));

// ---------- helpers ----------
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function mat(color, rough = 0.85, metal = 0) {
  return new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
}
function box(w, h, d, material, x = 0, y = 0, z = 0, shadow = true) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  m.position.set(x, y, z);
  m.castShadow = shadow; m.receiveShadow = true;
  return m;
}
function addCollider(x, z, w, d) {
  colliders.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
}
// Push a circle (pos, radius) out of every AABB. Returns true if it hit.
function collide(pos, radius) {
  let hit = false;
  for (const c of colliders) {
    const cx = Math.max(c.minX, Math.min(pos.x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
    let dx = pos.x - cx, dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < radius * radius) {
      hit = true;
      if (d2 < 1e-6) { // centre inside box: push out the short way
        const left = pos.x - c.minX, right = c.maxX - pos.x;
        const top = pos.z - c.minZ, bot = c.maxZ - pos.z;
        const m = Math.min(left, right, top, bot);
        if (m === left) pos.x = c.minX - radius;
        else if (m === right) pos.x = c.maxX + radius;
        else if (m === top) pos.z = c.minZ - radius;
        else pos.z = c.maxZ + radius;
      } else {
        const d = Math.sqrt(d2);
        pos.x = cx + dx / d * radius;
        pos.z = cz + dz / d * radius;
      }
    }
  }
  const lim = WORLD / 2 - 2;
  pos.x = Math.max(-lim, Math.min(lim, pos.x));
  pos.z = Math.max(-lim, Math.min(lim, pos.z));
  return hit;
}

// ---------- ground, beach, water ----------
const ground = new THREE.Mesh(new THREE.PlaneGeometry(WORLD + 260, WORLD + 260), mat(0x77a85e, 1));
ground.rotation.x = -Math.PI / 2; ground.position.y = -0.08; ground.receiveShadow = true;
scene.add(ground);

// Sand + ocean along the east edge (x > 150)
const sand = new THREE.Mesh(new THREE.PlaneGeometry(70, WORLD + 260), mat(0xf2ddae, 1));
sand.rotation.x = -Math.PI / 2; sand.position.set(186, -0.03, 0); sand.receiveShadow = true;
scene.add(sand);
const waterMat = new THREE.MeshStandardMaterial({ color: 0x1b9bc4, roughness: 0.18, metalness: 0.1, transparent: true, opacity: 0.92 });
const water = new THREE.Mesh(new THREE.PlaneGeometry(320, WORLD + 340), waterMat);
water.rotation.x = -Math.PI / 2; water.position.set(372, 0.02, 0);
scene.add(water);

// ---------- roads ----------
const asphalt = mat(0x33373d, 0.96);
const sidewalkMat = mat(0xb9bcc0, 0.95);
const lineMat = new THREE.MeshBasicMaterial({ color: 0xf7e26b });
const edgeMat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 });
const roadCentres = [];
for (let v = -WORLD / 2 + 30; v <= WORLD / 2 - 30; v += ROAD_STEP) roadCentres.push(v);

for (const c of roadCentres) {
  for (const vertical of [true, false]) {
    const road = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? ROAD_W : WORLD, vertical ? WORLD : ROAD_W), asphalt);
    road.rotation.x = -Math.PI / 2;
    road.position.set(vertical ? c : 0, 0.01, vertical ? 0 : c);
    road.receiveShadow = true;
    scene.add(road);
    // edge lines
    for (const s of [-1, 1]) {
      const e = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? 0.35 : WORLD, vertical ? WORLD : 0.35), edgeMat);
      e.rotation.x = -Math.PI / 2;
      e.position.set(vertical ? c + s * (ROAD_W / 2 - 0.7) : 0, 0.03, vertical ? 0 : c + s * (ROAD_W / 2 - 0.7));
      scene.add(e);
    }
    // dashed centre line
    for (let t = -WORLD / 2 + 4; t < WORLD / 2; t += 9) {
      if (roadCentres.some(r => Math.abs(r - t) < ROAD_W / 2 + 2)) continue; // skip intersections
      const dash = new THREE.Mesh(new THREE.PlaneGeometry(vertical ? 0.45 : 4.2, vertical ? 4.2 : 0.45), lineMat);
      dash.rotation.x = -Math.PI / 2;
      dash.position.set(vertical ? c : t, 0.035, vertical ? t : c);
      scene.add(dash);
    }
  }
}

// Palm materials (addPalm is called during building generation below)
const trunkMat = mat(0x8a6a4a, 1), frondMat = mat(0x2e9e57, 0.9);

// ---------- buildings ----------
function buildingTexture(base, litRatio) {
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
  const g = cv.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 256);
  for (let y = 10; y < 244; y += 18) for (let x = 9; x < 116; x += 17) {
    const lit = Math.random() < litRatio;
    g.fillStyle = lit ? pick(['#ffe9a8', '#fff6d8', '#bfe9ff']) : 'rgba(24,38,54,0.92)';
    g.fillRect(x, y, 10, 12);
    g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(x, y, 10, 3);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const facadeCols = ['#e8dcc8', '#d9e6ea', '#f2c9b8', '#cfe3d2', '#e6d7f0', '#f5e6b8', '#d7dde8', '#efd9d9'];
const facades = facadeCols.map(c => new THREE.MeshStandardMaterial({ map: buildingTexture(c, 0.34), roughness: 0.9 }));
const roofMat = mat(0x5a5f66, 1);

for (let bx = -WORLD / 2 + ROAD_STEP; bx < WORLD / 2; bx += ROAD_STEP) {
  for (let bz = -WORLD / 2 + ROAD_STEP; bz < WORLD / 2; bz += ROAD_STEP) {
    const cx = bx - ROAD_STEP / 2, cz = bz - ROAD_STEP / 2; // block centre between roads
    if (cx > 118) continue; // keep beachfront open
    // sidewalk slab for the block
    const slab = box(ROAD_STEP - ROAD_W + 3, 0.22, ROAD_STEP - ROAD_W + 3, sidewalkMat, cx, 0.11, cz, false);
    scene.add(slab);
    if (Math.random() < 0.14) { // occasional park / parking lot
      const park = box(30, 0.3, 30, mat(0x5f9e4e, 1), cx, 0.18, cz, false);
      scene.add(park);
      for (let i = 0; i < 5; i++) addPalm(cx + rand(-13, 13), cz + rand(-13, 13));
      continue;
    }
    const lots = [[-11, -11], [11, -11], [-11, 11], [11, 11]];
    for (const [ox, oz] of lots) {
      if (Math.random() < 0.16) continue;
      const w = rand(13, 19), d = rand(13, 19);
      const downtown = Math.hypot(cx, cz) < 95;
      const h = downtown ? rand(26, 68) : rand(9, 30);
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d),
        [pick(facades), pick(facades), roofMat, roofMat, pick(facades), pick(facades)]);
      b.position.set(cx + ox, h / 2 + 0.2, cz + oz);
      b.castShadow = true; b.receiveShadow = true;
      scene.add(b);
      addCollider(cx + ox, cz + oz, w, d);
      if (Math.random() < 0.5) { // rooftop box / AC unit
        scene.add(box(rand(2, 4), 1.2, rand(2, 4), roofMat, cx + ox + rand(-4, 4), h + 0.8, cz + oz + rand(-4, 4)));
      }
    }
  }
}

// ---------- palms & streetlights ----------
function addPalm(x, z) {
  const g = new THREE.Group();
  const h = rand(6.5, 9.5), lean = rand(-0.09, 0.09);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.34, h, 7), trunkMat);
  trunk.position.y = h / 2; trunk.rotation.z = lean; trunk.castShadow = true;
  g.add(trunk);
  const topX = -Math.sin(lean) * h;
  for (let i = 0; i < 7; i++) {
    const frond = new THREE.Mesh(new THREE.ConeGeometry(0.55, 4.6, 5), frondMat);
    const a = i / 7 * Math.PI * 2;
    frond.position.set(topX + Math.cos(a) * 1.7, h + 0.55, Math.sin(a) * 1.7);
    frond.rotation.set(Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15);
    frond.castShadow = true;
    g.add(frond);
  }
  g.position.set(x, 0, z);
  scene.add(g);
  addCollider(x, z, 0.8, 0.8);
}
for (const c of roadCentres) for (let t = -160; t <= 160; t += 34) {
  if (Math.random() < 0.75) addPalm(c + ROAD_W / 2 + 2.6, t + rand(-5, 5));
  if (Math.random() < 0.5) addPalm(t + rand(-5, 5), c - ROAD_W / 2 - 2.6);
}
for (let t = -170; t <= 170; t += 26) addPalm(158 + rand(-3, 3), t + rand(-6, 6)); // beach palms

const poleMat = mat(0x3c4249, 0.6, 0.5);
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffdf8a, emissiveIntensity: 0.9 });
function addStreetlight(x, z, dirX) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 7.4, 8), poleMat);
  pole.position.y = 3.7; pole.castShadow = true; g.add(pole);
  g.add(box(2.6, 0.16, 0.16, poleMat, dirX * 1.2, 7.35, 0));
  g.add(box(0.85, 0.18, 0.4, lampMat, dirX * 2.4, 7.22, 0, false));
  g.position.set(x, 0, z);
  scene.add(g);
}
for (const c of roadCentres) for (let t = -150; t <= 150; t += 60) {
  addStreetlight(c + ROAD_W / 2 + 1.2, t, -1);
  addStreetlight(c - ROAD_W / 2 - 1.2, t + 30, 1);
}

// ---------- character ----------
function buildCharacter() {
  const g = new THREE.Group();
  const skin = mat(0xc98d64, 0.75), shirt = mat(0xff4fa3, 0.8), pants = mat(0x2456a6, 0.85), shoe = mat(0xf2f2f2, 0.7);
  const torso = box(0.62, 0.78, 0.34, shirt, 0, 1.18, 0); g.add(torso);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.27, 20, 16), skin);
  head.position.y = 1.86; head.castShadow = true; g.add(head);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.285, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.48), mat(0x123a6e, 0.8));
  cap.position.y = 1.9; cap.castShadow = true; g.add(cap);
  g.add(box(0.42, 0.05, 0.3, mat(0x123a6e, 0.8), 0, 1.96, 0.34)); // cap brim (+z = facing)
  function limb(w, len, material, x, y) {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    const m = box(w, len, w, material, 0, -len / 2, 0);
    pivot.add(m); g.add(pivot);
    return pivot;
  }
  const armL = limb(0.19, 0.68, skin, -0.43, 1.48);
  const armR = limb(0.19, 0.68, skin, 0.43, 1.48);
  const legL = limb(0.23, 0.82, pants, -0.18, 0.82);
  const legR = limb(0.23, 0.82, pants, 0.18, 0.82);
  for (const leg of [legL, legR]) leg.add(box(0.24, 0.12, 0.38, shoe, 0, -0.82, 0.06));
  return { group: g, armL, armR, legL, legR, torso };
}
const player = {
  ...buildCharacter(),
  pos: new THREE.Vector3(-30, 0, 38),
  heading: 0, speed: 0, walkPhase: 0, inCar: null,
};
scene.add(player.group);

// ---------- cars ----------
const carColors = [0xd7263d, 0x1b9bc4, 0xffc53d, 0x7c4dff, 0x2ecc71, 0xf2f2f2, 0x22262b, 0xff7a3f, 0xff4fa3, 0x3fd0c9];
function buildCar(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.55 });
  const dark = mat(0x14181d, 0.55, 0.3);
  const glass = new THREE.MeshStandardMaterial({ color: 0x9fd8ef, roughness: 0.12, metalness: 0.4 });
  const body = box(2.0, 0.62, 4.7, paint, 0, 0.62, 0); g.add(body);
  g.add(box(1.9, 0.34, 1.15, paint, 0, 0.5, 2.35));            // nose taper block
  const cabin = box(1.78, 0.62, 2.25, glass, 0, 1.2, -0.18); g.add(cabin);
  g.add(box(1.86, 0.1, 2.35, paint, 0, 1.55, -0.18));         // roof
  g.add(box(2.04, 0.3, 0.28, dark, 0, 0.42, 2.62));           // bumpers
  g.add(box(2.04, 0.3, 0.28, dark, 0, 0.42, -2.42));
  g.add(box(1.7, 0.2, 0.08, dark, 0, 0.68, 2.86));            // grille
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6cf, emissive: 0xffe9a0, emissiveIntensity: 1.4 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xff2a2a, emissive: 0xcc1111, emissiveIntensity: 1.1 });
  for (const s of [-1, 1]) {
    g.add(box(0.42, 0.2, 0.08, headMat, s * 0.68, 0.72, 2.88, false));
    g.add(box(0.46, 0.18, 0.08, tailMat, s * 0.66, 0.78, -2.58, false));
    g.add(box(0.1, 0.16, 0.34, paint, s * 1.06, 1.22, 0.78)); // mirrors
  }
  const beam = new THREE.SpotLight(0xffeec0, 0, 55, 0.5, 0.55, 1.2); // on when driven
  beam.position.set(0, 0.9, 2.6);
  beam.target.position.set(0, 0.2, 26);
  g.add(beam, beam.target);
  const wheels = [];
  const tyre = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 20);
  const hub = new THREE.CylinderGeometry(0.2, 0.2, 0.37, 12);
  for (const [x, z, front] of [[-0.95, 1.62, 1], [0.95, 1.62, 1], [-0.95, -1.62, 0], [0.95, -1.62, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.42, z);
    const w = new THREE.Mesh(tyre, dark); w.rotation.z = Math.PI / 2; w.castShadow = true;
    const h = new THREE.Mesh(hub, mat(0xc9ced6, 0.35, 0.8)); h.rotation.z = Math.PI / 2;
    pivot.add(w, h); g.add(pivot);
    wheels.push({ pivot, spin: w, hub: h, front: !!front });
  }
  return { group: g, wheels, beam, pos: new THREE.Vector3(), heading: 0, speed: 0, steer: 0 };
}
function parkCar(x, z, heading) {
  const car = buildCar(pick(carColors));
  car.pos.set(x, 0, z); car.heading = heading;
  car.group.position.copy(car.pos);
  car.group.rotation.y = heading;
  scene.add(car.group);
  cars.push(car);
  return car;
}
// Parked along roads (heading 0 = +z, PI/2 = +x)
parkCar(-24.5, 44, 0);                       // starter car near spawn
for (let i = 0; i < 15; i++) {
  const c = pick(roadCentres), t = rand(-155, 155), lane = pick([-6.4, 6.4]);
  if (Math.random() < 0.5) parkCar(c + lane, t, lane > 0 ? 0 : Math.PI);
  else parkCar(t, c + lane, lane > 0 ? -Math.PI / 2 : Math.PI / 2);
}

// ---------- input & camera ----------
const keys = {};
let started = false;
addEventListener('keydown', e => { keys[e.code] = true; if (e.code === 'Space') e.preventDefault(); });
addEventListener('keyup', e => { keys[e.code] = false; });
document.getElementById('overlay').addEventListener('click', () => {
  started = true;
  document.getElementById('overlay').style.display = 'none';
});
let camYaw = Math.PI, camPitch = 0.34, camDist = 11, dragging = false, lastX = 0, lastY = 0;
renderer.domElement.addEventListener('pointerdown', e => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
addEventListener('pointerup', () => dragging = false);
addEventListener('pointermove', e => {
  if (!dragging) return;
  camYaw -= (e.clientX - lastX) * 0.0052;
  camPitch = Math.max(0.06, Math.min(1.25, camPitch + (e.clientY - lastY) * 0.004));
  lastX = e.clientX; lastY = e.clientY;
});
addEventListener('wheel', e => { camDist = Math.max(6, Math.min(26, camDist + Math.sign(e.deltaY) * 1.6)); });
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const promptEl = document.getElementById('prompt');
const speedoEl = document.getElementById('speedo');
const speedEl = document.getElementById('speed');
let eWasDown = false;

function nearestCar() {
  let best = null, bd = 4.2;
  for (const car of cars) {
    const d = car.pos.distanceTo(player.pos);
    if (d < bd) { bd = d; best = car; }
  }
  return best;
}
function toggleCar() {
  if (player.inCar) {
    const car = player.inCar;
    player.inCar = null;
    car.beam.intensity = 0;
    const side = new THREE.Vector3(Math.cos(car.heading), 0, -Math.sin(car.heading));
    player.pos.copy(car.pos).addScaledVector(side, 2.4);
    player.pos.y = 0;
    collide(player.pos, 0.55);
    player.group.visible = true;
    speedoEl.style.display = 'none';
  } else {
    const car = nearestCar();
    if (!car) return;
    player.inCar = car;
    car.beam.intensity = 260;
    player.group.visible = false;
    camYaw = car.heading + Math.PI;
    camDist = Math.max(camDist, 13);
    speedoEl.style.display = 'block';
  }
}

// ---------- updates ----------
function updateOnFoot(dt) {
  const fwd = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const strafe = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  const maxSpeed = sprint ? 9.2 : 5.2;
  const moving = fwd !== 0 || strafe !== 0;
  if (moving) {
    // Move relative to camera yaw
    const sin = Math.sin(camYaw), cos = Math.cos(camYaw);
    let mx = -sin * fwd + cos * strafe;
    let mz = -cos * fwd - sin * strafe;
    const len = Math.hypot(mx, mz); mx /= len; mz /= len;
    player.pos.x += mx * maxSpeed * dt;
    player.pos.z += mz * maxSpeed * dt;
    const target = Math.atan2(mx, mz);
    let diff = target - player.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    player.heading += diff * Math.min(1, dt * 12);
    player.speed = maxSpeed;
  } else player.speed = 0;
  collide(player.pos, 0.55);
  // Parked cars are solid-ish on foot
  for (const car of cars) {
    const d = Math.hypot(player.pos.x - car.pos.x, player.pos.z - car.pos.z);
    if (d < 1.9 && d > 0.001) {
      player.pos.x = car.pos.x + (player.pos.x - car.pos.x) / d * 1.9;
      player.pos.z = car.pos.z + (player.pos.z - car.pos.z) / d * 1.9;
    }
  }
  player.walkPhase += dt * (player.speed > 0 ? player.speed * 1.55 : 0);
  const swing = Math.sin(player.walkPhase) * (player.speed > 6 ? 0.95 : 0.62) * (player.speed > 0 ? 1 : 0);
  player.legL.rotation.x = swing; player.legR.rotation.x = -swing;
  player.armL.rotation.x = -swing * 0.85; player.armR.rotation.x = swing * 0.85;
  const bob = player.speed > 0 ? Math.abs(Math.sin(player.walkPhase)) * 0.07 : 0;
  player.group.position.set(player.pos.x, bob, player.pos.z);
  player.group.rotation.y = player.heading;
}

function updateDriving(dt) {
  const car = player.inCar;
  const throttle = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const steerIn = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  const handbrake = !!keys.Space;
  const maxFwd = 42, maxRev = -13;
  if (throttle > 0) car.speed += (car.speed < 0 ? 34 : 19) * dt;
  else if (throttle < 0) car.speed -= (car.speed > 0 ? 34 : 12) * dt;
  else car.speed -= car.speed * (handbrake ? 1.7 : 0.55) * dt; // coast / handbrake drag
  if (handbrake && throttle === 0) car.speed -= Math.sign(car.speed) * 16 * dt;
  car.speed = Math.max(maxRev, Math.min(maxFwd, car.speed));
  if (Math.abs(car.speed) < 0.08 && throttle === 0) car.speed = 0;

  const steerTarget = steerIn * 0.52 / (1 + Math.abs(car.speed) * 0.055); // less lock at speed
  car.steer += (steerTarget - car.steer) * Math.min(1, dt * 9);
  const turnRate = car.steer * car.speed * (handbrake ? 0.085 : 0.062);
  car.heading += turnRate * dt * 3.2;

  const prevX = car.pos.x, prevZ = car.pos.z;
  car.pos.x += Math.sin(car.heading) * car.speed * dt;
  car.pos.z += Math.cos(car.heading) * car.speed * dt;
  if (collide(car.pos, 2.05)) {
    // scrape: kill most speed if we actually rammed into something
    if (Math.hypot(car.pos.x - prevX, car.pos.z - prevZ) < Math.abs(car.speed) * dt * 0.45) car.speed *= 0.35;
  }
  for (const other of cars) {
    if (other === car) continue;
    const d = Math.hypot(car.pos.x - other.pos.x, car.pos.z - other.pos.z);
    if (d < 3.6 && d > 0.001) {
      car.pos.x = other.pos.x + (car.pos.x - other.pos.x) / d * 3.6;
      car.pos.z = other.pos.z + (car.pos.z - other.pos.z) / d * 3.6;
      car.speed *= 0.55;
    }
  }
  car.group.position.copy(car.pos);
  car.group.rotation.y = car.heading;
  car.group.rotation.z = -car.steer * Math.min(1, Math.abs(car.speed) / 30) * 0.06; // body roll
  for (const w of car.wheels) {
    if (w.front) w.pivot.rotation.y = car.steer;
    w.spin.rotation.x += car.speed * dt / 0.42;
    w.hub.rotation.x = w.spin.rotation.x;
  }
  player.pos.copy(car.pos);
  speedEl.textContent = Math.round(Math.abs(car.speed) * 2.237);
  // Camera gently settles behind the car while driving (drag still overrides)
  if (!dragging && Math.abs(car.speed) > 4) {
    let diff = (car.heading + Math.PI) - camYaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    camYaw += diff * Math.min(1, dt * 1.7);
  }
}

function updateCamera(dt) {
  const target = player.inCar ? player.inCar.pos : player.pos;
  const dist = player.inCar ? camDist + Math.abs(player.inCar.speed) * 0.14 : camDist;
  const desired = new THREE.Vector3(
    target.x + Math.sin(camYaw) * Math.cos(camPitch) * dist,
    target.y + 2.1 + Math.sin(camPitch) * dist,
    target.z + Math.cos(camYaw) * Math.cos(camPitch) * dist
  );
  camera.position.lerp(desired, Math.min(1, dt * 7));
  camera.lookAt(target.x, target.y + 1.7, target.z);
}

// ---------- minimap ----------
const mm = document.getElementById('minimap').getContext('2d');
function drawMinimap() {
  const S = 356, scale = S / (WORLD * 0.62); // zoomed window around player
  const px = player.pos.x, pz = player.pos.z;
  const toMap = (x, z) => [S / 2 + (x - px) * scale, S / 2 + (z - pz) * scale];
  mm.fillStyle = '#2c5f46'; mm.fillRect(0, 0, S, S);
  mm.fillStyle = '#f2ddae';
  let [sx] = toMap(151, 0); mm.fillRect(sx, 0, S, S);           // beach
  mm.fillStyle = '#1b9bc4';
  [sx] = toMap(214, 0); mm.fillRect(sx, 0, S, S);               // ocean
  mm.fillStyle = '#3a3f46';
  for (const c of roadCentres) {
    let [x] = toMap(c - ROAD_W / 2, 0); mm.fillRect(x, 0, ROAD_W * scale, S);
    let [, y] = toMap(0, c - ROAD_W / 2); mm.fillRect(0, y, S, ROAD_W * scale);
  }
  mm.fillStyle = '#ffd23f';
  for (const car of cars) {
    const [x, y] = toMap(car.pos.x, car.pos.z);
    if (x > -8 && x < S + 8 && y > -8 && y < S + 8) { mm.beginPath(); mm.arc(x, y, 5, 0, 7); mm.fill(); }
  }
  // player arrow
  const heading = player.inCar ? player.inCar.heading : player.heading;
  mm.save(); mm.translate(S / 2, S / 2); mm.rotate(Math.atan2(Math.sin(heading), -Math.cos(heading)) + Math.PI);
  mm.fillStyle = '#fff'; mm.strokeStyle = '#111'; mm.lineWidth = 2;
  mm.beginPath(); mm.moveTo(0, -13); mm.lineTo(8, 10); mm.lineTo(0, 5); mm.lineTo(-8, 10); mm.closePath();
  mm.fill(); mm.stroke(); mm.restore();
  mm.fillStyle = '#fff'; mm.font = 'bold 22px Arial'; mm.fillText('N', S / 2 - 7, 26);
}

// ---------- main loop ----------
const clock = new THREE.Clock();
let mmTimer = 0;
function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  waterMat.color.offsetHSL(0, 0, Math.sin(t * 0.7) * 0.00035); // gentle shimmer
  if (started) {
    const eDown = !!keys.KeyE;
    if (eDown && !eWasDown) toggleCar();
    eWasDown = eDown;
    if (player.inCar) updateDriving(dt); else updateOnFoot(dt);
    const near = !player.inCar && nearestCar();
    promptEl.style.display = near ? 'block' : 'none';
  }
  updateCamera(dt);
  mmTimer += dt;
  if (mmTimer > 0.08) { drawMinimap(); mmTimer = 0; }
  renderer.render(scene, camera);
}
player.group.position.copy(player.pos);
camera.position.set(player.pos.x, 8, player.pos.z + 13);
drawMinimap();
animate();
