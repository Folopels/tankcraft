const GAME_VERSION = '2.0';   // shown in the menu; players in a Versus room must run the same version
// TankCraft – tap-to-build low-poly tank builder. Parts come from data/parts.json.
let DATA, PARTS = {}, MATS = {}, sel = null, active = null, mode = 'build', keys = {}, down = null;
const $ = id => document.getElementById(id), msg = t => $('msg').textContent = t;
const loader = new THREE.TextureLoader();
const tex = p => { const t = loader.load(p); t.magFilter = t.minFilter = THREE.NearestFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

const scene = new THREE.Scene();
{ // gradient sky
  const c = document.createElement('canvas'); c.width = 2; c.height = 256; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#3d7fe0'); gr.addColorStop(.6, '#8fc0ff'); gr.addColorStop(1, '#cfe4ff'); g.fillStyle = gr; g.fillRect(0, 0, 2, 256);
  scene.background = new THREE.CanvasTexture(c);
}
scene.fog = new THREE.Fog(0xbcd8ff, 40, 110);
const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 220);
const ren = new THREE.WebGLRenderer({ antialias: true });
ren.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.prepend(ren.domElement);
const hemi = new THREE.HemisphereLight(0xffffff, 0x556644, 0.7); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff4e0, 0.7); sun.position.set(5, 10, 3); scene.add(sun, sun.target);
ren.shadowMap.type = THREE.PCFSoftShadowMap;
sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0005;
Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 });
// simple reflections: a small cube camera snapshot of the world, used as an environment map on tank parts
const envRT = new THREE.WebGLCubeRenderTarget(128), envCam = new THREE.CubeCamera(.1, 100, envRT);
envCam.position.set(0, 2, 0); scene.add(envCam);
let fancy = false, WALLS = [], ARENA_WALLS = [], SIZE = 64, world = 'garage', tankLoaded = false;
const GARAGE_SIZE = 16, arenaGroup = new THREE.Group(), garageGroup = new THREE.Group();
scene.add(arenaGroup, garageGroup);
const tank = new THREE.Group(); scene.add(tank);
const phong = o => new THREE.MeshPhongMaterial(Object.assign({ flatShading: true, shininess: fancy ? 40 : 15, reflectivity: .2, envMap: fancy ? envRT.texture : null }, o));
const outline = new THREE.BoxHelper(undefined, 0xffff66); outline.visible = false; scene.add(outline);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

function updateGizmo() { if (sel) outline.setFromObject(sel); }   // just the yellow outline now; the tools live in the side bar

let ground, orbit = { a: 0.8, e: 0.6, r: 14, x: 0, y: 0, on: false };
function resize() { ren.setSize(innerWidth, innerHeight); cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();

// ---- low-poly part shapes (bounding box always equals part size) ----
function extrude(pts, depth) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1]))), { depth, bevelEnabled: false });
  g.rotateY(Math.PI / 2); g.center(); return g;
}
const chamfer = (l, h, c) => [[-l/2+c,-h/2],[l/2-c,-h/2],[l/2,-h/2+c],[l/2,h/2-c],[l/2-c,h/2],[-l/2+c,h/2],[-l/2,h/2-c],[-l/2,-h/2+c]];
function stadium(l, h) { const r = h / 2, p = [];
  for (let i = 0; i <= 4; i++) { const a = -Math.PI/2 + i*Math.PI/4; p.push([l/2-r + r*Math.cos(a), r*Math.sin(a)]); }
  for (let i = 0; i <= 4; i++) { const a = Math.PI/2 + i*Math.PI/4; p.push([-l/2+r + r*Math.cos(a), r*Math.sin(a)]); }
  return p; }
// ---- your own models (OBJ from Prisma 3D etc.): triangulated, flat-shaded, stretched to fit the part's grid size ----
const MODELS = {};
function parseOBJ(text) {
  const v = [], vt = [], pos = [], uv = [];
  text.split('\n').forEach(line => {
    const a = line.trim().split(/\s+/);
    if (a[0] === 'v') v.push(a.slice(1, 4).map(Number));
    else if (a[0] === 'vt') vt.push(a.slice(1, 3).map(Number));
    else if (a[0] === 'f') {
      const idx = a.slice(1).map(t => t.split('/').map(n => parseInt(n, 10)));
      const at = (i, list) => i < 0 ? list.length + i : i - 1;
      for (let k = 1; k < idx.length - 1; k++) [idx[0], idx[k], idx[k + 1]].forEach(([pi, ti]) => {
        pos.push(...v[at(pi, v)]); uv.push(...(ti ? vt[at(ti, vt)] : [0, 0]));
      });
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals(); return g;
}
function fitModel(src, w, h, d, def) {
  const g = src.clone(); if (def.rotY) g.rotateY(def.rotY * Math.PI / 2);   // turn the model so its long side lies along the part
  g.computeBoundingBox(); g.center();
  const s = new THREE.Vector3(); g.boundingBox.getSize(s);
  if (def.fit === 'uniform') {   // keep the model's own proportions, sit it on the bottom of the part's box
    const k = Math.min(w * .98 / s.x, h * .98 / s.y, d * .98 / s.z); g.scale(k, k, k); g.translate(0, -h / 2 + s.y * k / 2, 0);
  } else g.scale(w * .98 / (s.x || 1), h * .98 / (s.y || 1), d * .98 / (s.z || 1));
  g.computeVertexNormals(); return g;
}
let modelFail = false;
function loadModels() {
  const src = window.MODEL_SRC || {};
  return Promise.all(DATA.parts.filter(p => p.model).map(p =>
    (src[p.model] ? Promise.resolve(src[p.model]) : fetch(p.model + '?v=' + GAME_VERSION).then(r => { if (!r.ok) throw 0; return r.text(); }))
      .then(t => MODELS[p.id] = parseOBJ(t)).catch(() => { modelFail = true; })));
}
function geo(def) {
  const [w, h, d] = def.size;
  if (def.model && MODELS[def.id]) return fitModel(MODELS[def.id], w, h, d, def);
  switch (def.shape) {
    case 'hull':   return extrude([[-d/2+.3,-h/2],[d/2-.3,-h/2],[d/2,-h/2+.4],[d/2,h/2],[-d/2+.6,h/2],[-d/2,0]], w);
    case 'track':  return extrude(stadium(d, h*.9), w*.9);
    case 'wedge':  return extrude([[-d/2,-h/2],[d/2,-h/2],[d/2,h/2],[0,h/2],[-d/2,-h/2+h*.3]], w*.98);
    case 'wheel':  return new THREE.CylinderGeometry(h*.47, h*.47, w*.8, 8).rotateZ(Math.PI/2);
    case 'turret': return new THREE.CylinderGeometry(w*.34, w*.48, h*.9, 8);
    case 'barrel': return new THREE.CylinderGeometry(h*.25, h*.32, d, 8).rotateX(Math.PI/2);
    default:       return extrude(chamfer(d*.98, h*.98, .15), w*.98);
  }
}
function material(def) {
  const custom = store.get('tex:' + def.id);
  return phong({ map: tex(custom || def.texture), color: custom ? 0xffffff : def.color });
}

let _seed = 1337;   // the arena is generated from a fixed seed, so every player gets the same map
const srand = () => { _seed = (_seed + 0x6D2B79F5) | 0; let t = Math.imul(_seed ^ _seed >>> 15, 1 | _seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
function buildWorld() {
  const n = DATA.gridSize, L = n / 2, rnd = (a, b) => a + srand() * (b - a), m4 = new THREE.Matrix4(), cc = new THREE.Color();
  const envMat = o => { const m = new THREE.MeshPhongMaterial(Object.assign({ flatShading: true, shininess: 0 }, o)); m.userData.env = true; return m; };
  const inst = (geom, mat, list) => {   // one instanced mesh for many low-poly objects: list of [pos, yaw, scale, color]
    const im = new THREE.InstancedMesh(geom, mat, list.length), q = new THREE.Quaternion();
    list.forEach(([p, yaw, sc, c], i) => { q.setFromAxisAngle(V(0, 1, 0), yaw); im.setMatrixAt(i, m4.compose(p, q, sc)); im.setColorAt(i, cc.set(c)); });
    im.castShadow = im.receiveShadow = true; arenaGroup.add(im); return im;
  };
  // low-poly ground: gentle bumps, every triangle its own shade of green
  const g = new THREE.PlaneGeometry(n, n, n / 2, n / 2).toNonIndexed(); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = [];
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, Math.abs(x) < L - .1 && Math.abs(z) < L - .1 ? .06 * Math.sin(x * 1.7 + z * 2.3) : 0); }
  for (let i = 0; i < pos.count; i += 3) { cc.setHSL(.27 + rnd(-.02, .02), .45, .36 + rnd(-.04, .04)); for (let k = 0; k < 3; k++) col.push(cc.r, cc.g, cc.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  const aGround = new THREE.Mesh(g, envMat({ vertexColors: true })); aGround.receiveShadow = true; arenaGroup.add(aGround);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), envMat({ color: 0x3f6b35 })); outer.position.y = -.03; arenaGroup.add(outer);
  const grid = new THREE.GridHelper(n, n, 0x000000, 0x000000);
  grid.material.transparent = true; grid.material.opacity = .06; grid.position.y = .07; arenaGroup.add(grid);
  // stone buildings with doors, windows and pitched roofs
  const cells = [], roofMat = envMat({ color: 0x8a3b2e });
  DATA.buildings.forEach(B => {
    for (let y = 0; y <= B.h; y++) for (let x = 0; x < B.w; x++) for (let z = 0; z < B.d; z++) {
      const wall = x === 0 || z === 0 || x === B.w - 1 || z === B.d - 1;
      if (y < B.h && !wall) continue;
      if (y < 2 && z === B.d - 1 && (x === Math.floor(B.w / 2) - 1 || x === Math.floor(B.w / 2))) continue;   // door
      if (y === 2 && y < B.h && ((x === 0 || x === B.w - 1) && z % 2 === 1 || z === 0 && x % 2 === 1)) continue;  // windows
      cells.push([B.x + x + .5, y + .5, B.z + z + .5]);
    }
    const rw = B.w / 2 + .4, roof = new THREE.Mesh(new THREE.ExtrudeGeometry(new THREE.Shape([new THREE.Vector2(-rw, 0), new THREE.Vector2(rw, 0), new THREE.Vector2(0, 1.8)]), { depth: B.d + .6, bevelEnabled: false }), roofMat);
    roof.position.set(B.x + B.w / 2, B.h + 1, B.z - .3); roof.castShadow = true; arenaGroup.add(roof);
  });
  inst(new THREE.BoxGeometry(1, 1, 1), envMat({ color: 0xffffff }), cells.map(c => [V(...c), 0, V(1, 1, 1), cc.setHSL(.08, .06, rnd(.45, .58)).getHex()]));
  WALLS = cells.map(c => new THREE.Box3(V(c[0] - .5, c[1] - .5, c[2] - .5), V(c[0] + .5, c[1] + .5, c[2] + .5)));
  // trees and rocks, kept away from buildings, the build spot and each other
  const spots = [];
  const free = (x, z) => Math.hypot(x, z) > 9 && Math.abs(x) < L - 2 && Math.abs(z) < L - 2 && spots.every(s => Math.hypot(s[0] - x, s[1] - z) > 3) &&
    DATA.buildings.every(B => x < B.x - 2 || x > B.x + B.w + 2 || z < B.z - 2 || z > B.z + B.d + 2);
  const pick = () => { for (let i = 0; i < 40; i++) { const x = rnd(-L, L), z = rnd(-L, L); if (free(x, z)) { spots.push([x, z]); return [x, z]; } } return null; };
  const trees = [], rocks = [];
  for (let i = 0; i < (DATA.trees || 45); i++) { const p = pick(); if (p) trees.push([p[0], p[1], rnd(.8, 1.3)]); }
  for (let i = 0; i < (DATA.rocks || 30); i++) { const p = pick(); if (p) rocks.push([p[0], p[1], rnd(.5, 1.2)]); }
  inst(new THREE.CylinderGeometry(.18, .26, 1.4, 5).translate(0, .7, 0), envMat({ color: 0xffffff }), trees.map(([x, z, s]) => [V(x, 0, z), 0, V(s, s, s), 0x6b4a2f]));
  inst(new THREE.ConeGeometry(1.1, 2.6, 6).translate(0, 2.5, 0), envMat({ color: 0xffffff }), trees.map(([x, z, s]) => [V(x, 0, z), rnd(0, 6), V(s, s, s), cc.setHSL(rnd(.25, .33), .5, rnd(.24, .34)).getHex()]));
  inst(new THREE.DodecahedronGeometry(1, 0), envMat({ color: 0xffffff }), rocks.map(([x, z, s]) => [V(x, s * .3, z), rnd(0, 6), V(s, s * .7, s), cc.setHSL(.1, .05, rnd(.4, .55)).getHex()]));
  trees.forEach(([x, z, s]) => WALLS.push(new THREE.Box3(V(x - .35, 0, z - .35), V(x + .35, 3.6 * s, z + .35))));
  rocks.forEach(([x, z, s]) => WALLS.push(new THREE.Box3(V(x - s * .8, 0, z - s * .8), V(x + s * .8, s, z + s * .8))));
  // low-poly hills around the edge of the map
  const hills = [];
  for (let i = 0; i < 100; i++) { const t = rnd(-L - 12, L + 12), d = L + rnd(5, 16), side = i % 4;
    const p = side === 0 ? V(t, 0, -d) : side === 1 ? V(t, 0, d) : side === 2 ? V(-d, 0, t) : V(d, 0, t), r = rnd(4, 9);
    hills.push([p, rnd(0, 6), V(r, rnd(4, 12), r), cc.setHSL(rnd(.24, .3), .35, rnd(.25, .38)).getHex()]); }
  inst(new THREE.ConeGeometry(1, 1, 6).translate(0, .5, 0), envMat({ color: 0xffffff }), hills);
  ARENA_WALLS = WALLS;
}

// ---- garage: a small private map where you build; Battle sends the tank to the big arena ----
function buildGarage() {
  const n = GARAGE_SIZE, L = n / 2, rnd = (a, b) => a + Math.random() * (b - a), cc = new THREE.Color();
  const em = o => { const m = new THREE.MeshPhongMaterial(Object.assign({ flatShading: true, shininess: 0 }, o)); m.userData.env = true; return m; };
  const g = new THREE.PlaneGeometry(n, n, 8, 8).toNonIndexed(); g.rotateX(-Math.PI / 2);
  const col = [];
  for (let i = 0; i < g.attributes.position.count; i += 3) { cc.setHSL(.6, .04, .42 + rnd(-.03, .03)); for (let k = 0; k < 3; k++) col.push(cc.r, cc.g, cc.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  ground = new THREE.Mesh(g, em({ vertexColors: true })); ground.receiveShadow = true; garageGroup.add(ground);
  const base = new THREE.Mesh(new THREE.BoxGeometry(n, 2, n), em({ color: 0x4a4d52 })); base.position.y = -1.02; garageGroup.add(base);
  const grid = new THREE.GridHelper(n, n, 0x000000, 0x000000); grid.material.transparent = true; grid.material.opacity = .12; grid.position.y = .02; garageGroup.add(grid);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(800, 800).rotateX(-Math.PI / 2), em({ color: 0x3f6b35 })); outer.position.y = -.03; garageGroup.add(outer);
  const wall = em({ color: 0x6b6f73 }), crate = em({ color: 0x9a6a3a });
  [[0, -L - .25, n + 1, .5], [0, L + .25, n + 1, .5], [-L - .25, 0, .5, n], [L + .25, 0, .5, n]].forEach(([x, z, w, d]) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 1.2, d), wall); m.position.set(x, .6, z); m.castShadow = m.receiveShadow = true; garageGroup.add(m); });
  for (let i = 0; i < 8; i++) { const a = i / 8 * 6.283, s = rnd(1, 1.6), m = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), crate);
    m.position.set(Math.cos(a) * (L + 3), s / 2, Math.sin(a) * (L + 3)); m.rotation.y = rnd(0, 3); m.castShadow = m.receiveShadow = true; garageGroup.add(m); }
}
function setWorld() {
  const arena = world === 'arena';
  arenaGroup.visible = arena; garageGroup.visible = !arena;
  WALLS = arena ? ARENA_WALLS : []; SIZE = arena ? DATA.gridSize : GARAGE_SIZE;
  shells.forEach(s => scene.remove(s)); shells.length = 0; booms.forEach(b => scene.remove(b)); booms.length = 0;
  if (arena) setTools(false, false);
  if (net.on) enemies.forEach(e => { e.visible = false; e.userData.respawn = 1e9; });   // versus: players only
  $('tools').style.display = arena ? 'none' : 'flex';
  $('clear').style.display = arena ? 'none' : ''; $('drive').textContent = arena ? 'Garage' : 'Battle';
  tank.position.set(0, 0, 0); tank.rotation.y = 0;
  if (fancy) updateEnv();
}
function tankParts() {
  return tank.children.filter(c => c.userData.def).map(c => [c.userData.def.id,
    +c.position.x.toFixed(2), +c.position.y.toFixed(2), +c.position.z.toFixed(2), c.userData.rot || 0, c.userData.skin || null, MATS[c.userData.def.id].color.getHexString()]);
}
function saveTank() { store.set('tank', JSON.stringify(tankParts())); }
function loadTank() {   // the tank you built last time is waiting in the garage
  try {
    JSON.parse(store.get('tank') || '[]').forEach(([id, x, y, z, rot, skin]) => {
      const def = PARTS[id]; if (!def || isLocked(def)) return;
      const m = new THREE.Mesh(geo(def), MATS[id]); m.userData.def = def; m.userData.rot = rot; m.rotation.y = -rot * Math.PI / 2;
      m.position.set(x, y, z); m.castShadow = m.receiveShadow = true;
      const t = skin && DATA.textures.find(t => t.id === skin); if (t) { m.material = phong({ map: tex(t.file) }); m.userData.skin = skin; }
      tank.add(m);
    });
  } catch (e) {}
  tankLoaded = true; stats();
}
// ---- versus: peer-to-peer over the internet with 4-letter room codes (PeerJS). The host relays messages. ----
const net = { on: false, host: false, peer: null, conns: [], me: null, remotes: {} };
const SPAWNS = [[-20, -20], [20, 20], [-20, 20], [20, -20], [0, 30], [0, -30]];
function netSend(m, except) { net.conns.forEach(c => c.open && c !== except && c.send(m)); }
const myTankMsg = () => ({ t: 'tank', id: net.me, parts: tankParts() });
function spawnTank() {   // a free spot near this player's corner of the map
  let h = 0; for (const ch of String(net.me)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [cx, cz] = SPAWNS[h % SPAWNS.length];
  for (let i = 0; i < 40; i++) {
    tank.position.set(cx + (i ? (Math.random() * 2 - 1) * i * .6 : 0), 0, cz + (i ? (Math.random() * 2 - 1) * i * .6 : 0));
    if (!blocked(tank, Object.values(net.remotes).map(boxOf))) break;
  }
}
function drawFrac(bar, f) {
  const { ctx, tex: t } = bar; ctx.clearRect(0, 0, 64, 10); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 64, 10);
  ctx.fillStyle = f > .6 ? '#4cd44c' : f > .3 ? '#f0c419' : '#e03b2e'; ctx.fillRect(2, 2, 60 * Math.max(0, f), 6); t.needsUpdate = true;
}
function removeRemote(id) { const r = net.remotes[id]; if (r) { arenaGroup.remove(r); delete net.remotes[id]; } }
function makeRemote(id, parts) {
  removeRemote(id);
  const g = new THREE.Group(), pv = new THREE.Group();
  parts.forEach(([pid, x, y, z, rot, skin, col]) => {
    const def = PARTS[pid]; if (!def) return;
    const m = new THREE.Mesh(geo(def), phong({ map: tex(def.texture), color: '#' + col })); m.userData.def = def; m.userData.rot = rot;
    m.rotation.y = -rot * Math.PI / 2; m.position.set(x, y, z); m.castShadow = true; g.add(m);
  });
  mountTurret(g, pv);
  const c = document.createElement('canvas'); c.width = 64; c.height = 10;
  const bt = new THREE.CanvasTexture(c); bt.magFilter = THREE.NearestFilter;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: bt, fog: false })), top = new THREE.Box3().setFromObject(g).max.y;
  sp.scale.set(2.2, .34, 1); sp.position.y = top + .9; g.add(sp);
  g.userData = { pv, bar: { ctx: c.getContext('2d'), tex: bt }, tg: { x: 0, z: 0, ry: 0, ty: 0, hp: 1, mhp: 1 }, fresh: true };
  drawFrac(g.userData.bar, 1); arenaGroup.add(g); net.remotes[id] = g;
}
function onNet(d, c) {
  if (net.host) netSend(d, c);   // the host passes everything on to the other players
  const id = d.id; if (!id || id === net.me) return;
  c.ids = c.ids || new Set(); c.ids.add(id);
  if (d.t === 'ver') { if (d.v !== GAME_VERSION || d.sig !== ARENA_WALLS.length) { net.warn = true; msg(`Other player runs version ${d.v}, you run ${GAME_VERSION}. Update and refresh both phones so the maps match.`); } }
  else if (d.t === 'tank') { const known = !!net.remotes[id]; makeRemote(id, d.parts); if (!known && world === 'arena') netSend(myTankMsg()); }
  else if (d.t === 's' && net.remotes[id]) {
    const r = net.remotes[id], u = r.userData; Object.assign(u.tg, { x: d.x, z: d.z, ry: d.ry, ty: d.ty, hp: d.hp, mhp: d.mhp });
    if (u.fresh) { u.fresh = false; r.position.set(d.x, 0, d.z); r.rotation.y = d.ry; }
  }
  else if (d.t === 'f' && world === 'arena') { const s = shoot(V(...d.p), V(...d.d), true); s.userData.owner = id; boom(s.position); }
  else if (d.t === 'k' && d.to === net.me) { kills++; coins += DATA.coinsPerKill || 10; saveCoins(); hud(); }
  else if (d.t === 'x') removeRemote(id);
}
function addConn(c) {
  net.conns.push(c);
  c.on('data', d => onNet(d, c));
  c.on('close', () => {
    net.conns = net.conns.filter(x => x !== c);
    if (net.host) (c.ids || []).forEach(id => { removeRemote(id); netSend({ t: 'x', id }); }); else Object.keys(net.remotes).forEach(removeRemote);
    if (world === 'arena') msg('A player left');
  });
  const hello = () => { c.send({ t: 'ver', id: net.me, v: GAME_VERSION, sig: ARENA_WALLS.length }); if (world === 'arena') c.send(myTankMsg()); };
  c.open ? hello() : c.on('open', hello);
}
const vsNote = t => $('vsnote').textContent = t;
const newPeer = id => new Promise((res, rej) => {
  if (!window.Peer) return rej('offline');
  const p = new Peer(id); p.on('open', () => res(p)); p.on('error', e => rej(e.type || 'error')); setTimeout(() => rej('timeout'), 10000);
});
const OFFLINE = 'Could not reach the matchmaking server. Versus needs internet and works from your GitHub copy of the game.';
$('versus').onclick = () => { vsNote('Host a room or join a friend’s with their 4-letter code.'); $('vsgo').hidden = true; showBox('mvs'); };
$('vshost').onclick = async () => {
  vsNote('Creating room...');
  for (let i = 0; i < 5; i++) {
    const code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join('');
    try {
      net.peer = await newPeer('tankcraft-' + code); net.host = true; net.me = net.peer.id; net.on = true;
      net.peer.on('connection', addConn);
      vsNote(`Room code: ${code}\nShare it. Friends tap Versus, type the code and press Join.`); $('vsgo').hidden = false; return;
    } catch (e) { if (e !== 'unavailable-id') { vsNote(OFFLINE); return; } }
  }
};
$('vsjoin').onclick = async () => {
  const code = $('vscode').value.trim().toUpperCase(); if (code.length !== 4) { vsNote('Type the 4-letter code first.'); return; }
  vsNote('Connecting...');
  try {
    net.peer = await newPeer(); net.me = net.peer.id;
    const c = net.peer.connect('tankcraft-' + code, { reliable: true });
    c.on('open', () => { net.on = true; net.host = false; addConn(c); showBox('mmain'); enterGame(); });
    setTimeout(() => { if (!net.on) vsNote('No room found with that code.'); }, 9000);
  } catch (e) { vsNote(OFFLINE); }
};
$('vsgo').onclick = () => { showBox('mmain'); enterGame(); };

function goArena() {   // Battle: the tank you built loads straight into the big map
  if (!tank.userData.speed) { msg('Add an engine plus tracks or wheels first'); return; }
  saveTank(); select(null); world = 'arena'; setWorld(); if (net.on) spawnTank(); toggleDrive(); $('drive').textContent = 'Garage';
  if (net.on) netSend(myTankMsg());
}
function goGarage() { if (net.on && world === 'arena') netSend({ t: 'x', id: net.me }); if (mode === 'drive') toggleDrive(); world = 'garage'; setWorld(); stats(); }
$('drive').onclick = () => world === 'garage' ? goArena() : goGarage();

let gfx = 'potato', envTick = 0;
function updateEnv() { envCam.position.set(tank.position.x, 2, tank.position.z); tank.visible = false; envCam.update(ren, scene); tank.visible = true; }
function applyGfx() {   // Potato: fast · Fancy: shadows + reflections · Synthetic: sharper shadows, live reflections, cinematic light
  fancy = gfx !== 'potato'; const syn = gfx === 'synthetic';
  ren.shadowMap.enabled = fancy; sun.castShadow = fancy;
  const ms = syn ? 4096 : 2048;
  if (sun.shadow.mapSize.x !== ms) { sun.shadow.mapSize.set(ms, ms); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
  ren.toneMapping = syn ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping; ren.toneMappingExposure = 1.3;
  hemi.intensity = syn ? .6 : fancy ? .55 : .7; sun.intensity = syn ? 1.25 : fancy ? .9 : .7;
  ren.setPixelRatio(syn ? Math.min(devicePixelRatio, 3) : fancy ? Math.min(devicePixelRatio, 2) : 1); resize();
  if (fancy) updateEnv();
  const mats = new Set(Object.values(MATS));
  scene.traverse(o => o.material && [].concat(o.material).forEach(m => mats.add(m)));
  mats.forEach(m => { if (m.isMeshPhongMaterial && !m.userData.env) { m.envMap = fancy ? envRT.texture : null; m.shininess = syn ? 70 : fancy ? 40 : 15; m.reflectivity = syn ? .4 : .2; } m.needsUpdate = true; });
  store.set('gfx', gfx);
  $('gfx').textContent = $('gfx2').textContent = 'Graphics: ' + { potato: 'Potato', fancy: 'Fancy', synthetic: 'Synthetic' }[gfx];
}

// ---- coins and locked parts (parts made from your own models start locked) ----
let coins = +store.get('coins') || 0, unlocked = [], pendingUnlock = null;
try { unlocked = JSON.parse(store.get('unlocked') || '[]'); } catch (e) {}
const isLocked = p => p.model && !p.free && !unlocked.includes(p.id);
const showCoins = () => $('coins').textContent = `🪙 ${coins}`;
function saveCoins() { store.set('coins', String(coins)); store.set('unlocked', JSON.stringify(unlocked)); showCoins(); }
function tryUnlock(p) {
  const price = p.price || 50;
  if (coins < price) { msg(`${p.name} is locked: ${price} coins. Destroy enemies to earn ${DATA.coinsPerKill || 10} each.`); return; }
  if (pendingUnlock !== p.id) { pendingUnlock = p.id; msg(`Tap again to unlock ${p.name} for ${price} coins`); return; }
  coins -= price; unlocked.push(p.id); pendingUnlock = null; saveCoins(); buildBar(); msg(`${p.name} unlocked!`);
}
// ---- army color: every part that isn’t black or orange gets the chosen green or gray ----
function applyTheme() {
  const t = store.get('theme'); if (!t || !DATA.themes[t]) return;
  DATA.parts.forEach(p => {
    if (p.keepColor) return;
    p.color = '#' + new THREE.Color(DATA.themes[t]).multiplyScalar(p.shade || 1).getHexString();
    if (MATS[p.id] && !store.get('tex:' + p.id)) MATS[p.id].color.set(p.color);
  });
  buildBar();
}
function buildBar() {
  $('bar').innerHTML = '';
  DATA.parts.forEach(p => {
    PARTS[p.id] = p; MATS[p.id] = MATS[p.id] || material(p);
    const lock = isLocked(p), b = document.createElement('div'); b.className = 'btn' + (lock ? ' locked' : ''); b.dataset.id = p.id;
    b.innerHTML = `<span style="display:block;width:32px;height:32px;margin:0 auto 4px;background:${p.color};border:2px solid #000"></span>${p.name}` + (lock ? `<span class="price">🔒 ${p.price || 50}</span>` : '');
    b.onclick = () => {
      if (mode === 'drive') return;
      if (isLocked(p)) { tryUnlock(p); return; }
      pendingUnlock = null;
      active = active === p.id ? null : p.id; select(null);
      delMode = false; $('del').classList.remove('on');
      document.querySelectorAll('#bar .btn').forEach(x => x.classList.toggle('on', x.dataset.id === active));
      msg(active ? `Tap the grass or a part to place: ${p.name}` : 'Tap a part to select it');
    };
    $('bar').appendChild(b);
  });
}

// ---- collisions: axis-aligned boxes from each part’s size ----
const size = m => { const [w, h, d] = m.userData.def.size; return (m.userData.rot || 0) % 2 ? [d, h, w] : [w, h, d]; };
const box = m => { const [w, h, d] = size(m), p = m.position; return [p.x-w/2, p.x+w/2, p.y-h/2, p.y+h/2, p.z-d/2, p.z+d/2]; };
function collides(m) {
  const a = box(m), e = .01, L = SIZE / 2;
  return WALLS.some(b => a[0] < b.max.x-e && a[1] > b.min.x+e && a[2] < b.max.y-e && a[3] > b.min.y+e && a[4] < b.max.z-e && a[5] > b.min.z+e) || a[2] < -e || a[0] < -L-e || a[1] > L+e || a[4] < -L-e || a[5] > L+e || tank.children.some(o => { if (o === m) return false; const b = box(o);
    return a[0] < b[1]-e && a[1] > b[0]+e && a[2] < b[3]-e && a[3] > b[2]+e && a[4] < b[5]-e && a[5] > b[4]+e; });
}

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function hit(e, objs) { ndc.set(e.clientX/innerWidth*2 - 1, -e.clientY/innerHeight*2 + 1); ray.setFromCamera(ndc, cam); return ray.intersectObjects(objs, true)[0]; }

function place(e) {
  const h = hit(e, [ground, ...tank.children]); if (!h) return;
  const def = PARTS[active], [w, hh, d] = def.size, m = new THREE.Mesh(geo(def), MATS[def.id]);
  const grp = x => x.group || x.id;   // parts in the same group (like both turrets) share one limit
  if (def.max && tank.children.filter(c => grp(c.userData.def) === grp(def)).length >= def.max) { msg(`Only ${def.max} ${grp(def)} allowed`); return; }
  m.userData.def = def; m.castShadow = m.receiveShadow = true;
  const n = h.face.normal.clone().transformDirection(h.object.matrixWorld), p = h.point.clone().addScaledVector(n, .01);
  const base = Math.round(Math.max(0, n.y > .5 ? p.y : Math.floor(p.y)) * 2) / 2;
  m.position.set(Math.round(p.x - w/2) + w/2, base + hh/2, Math.round(p.z - d/2) + d/2);
  tank.add(m);
  for (let i = 0; i < 12 && collides(m); i++) m.position.y += .5;   // stack on top if something is in the way
  if (collides(m)) { tank.remove(m); msg('No room there'); return; }
  stats();
}

function select(m) {
  sel = m; outline.visible = !!m;
  if (m) $('selname').textContent = m.userData.def.name;
  updateGizmo();
  $('sel').style.display = m ? 'flex' : 'none';
  if (!m) { $('tbar').style.display = 'none'; $('texbtn').classList.remove('on'); }
}
function moveSel(dir) {
  const step = dir.clone().multiply(V(1, .5, 1));
  sel.position.add(step);
  if (collides(sel)) { sel.position.sub(step); msg('Blocked by another part or the edge'); return; }
  updateGizmo(); saveTank(); msg(`${sel.userData.def.name} moved`);
}
function rotateSel() {
  const old = sel.position.clone(), r = sel.userData.rot || 0;
  sel.userData.rot = (r + 1) % 4; sel.rotation.y = -sel.userData.rot * Math.PI / 2;
  const [w, , d] = size(sel);
  sel.position.x = Math.round(sel.position.x - w/2) + w/2; sel.position.z = Math.round(sel.position.z - d/2) + d/2;
  if (collides(sel)) { sel.userData.rot = r; sel.rotation.y = -r * Math.PI / 2; sel.position.copy(old); msg('No room to rotate'); return; }
  updateGizmo(); saveTank(); msg(`${sel.userData.def.name} rotated`);
}

const cv = ren.domElement;
cv.addEventListener('pointerdown', e => { if (orbit.on) return; orbit.id = e.pointerId; down = { x: e.clientX, y: e.clientY }; orbit.on = true; orbit.x = e.clientX; orbit.y = e.clientY; });
addEventListener('pointermove', e => {
  if (!orbit.on || e.pointerId !== orbit.id) return;
  if (mode === 'drive') { aim.yaw -= (e.clientX - orbit.x) * .008 * sens; aim.pitch = Math.min(.9, Math.max(.05, aim.pitch + (e.clientY - orbit.y) * .005 * sens)); orbit.x = e.clientX; orbit.y = e.clientY; return; }
  orbit.a -= (e.clientX - orbit.x) * .01 * sens; orbit.e = Math.min(1.4, Math.max(.15, orbit.e + (e.clientY - orbit.y) * .01 * sens));
  orbit.x = e.clientX; orbit.y = e.clientY;
});
addEventListener('pointercancel', () => { orbit.on = false; down = null; });
addEventListener('pointerup', e => {
  if (e.pointerId !== orbit.id) return;
  orbit.on = false;
  if (down && e.target === cv && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 14 && mode === 'build') {
    if (delMode) { const h = hit(e, tank.children); if (h) { tank.remove(h.object); stats(); } }
    else if (active) place(e);
    else { const h = hit(e, tank.children); if (h && rotMode) { select(h.object); rotateSel(); } else select(h ? h.object : null); }
  }
  down = null;
});
addEventListener('wheel', e => orbit.r = Math.min(30, Math.max(5, orbit.r + e.deltaY * .01)));

function stats() {
  const defs = tank.children.map(c => c.userData.def);
  const wt = defs.reduce((s, d) => s + d.weight, 0), pw = defs.reduce((s, d) => s + (d.power || 0), 0);
  const moves = defs.some(d => d.drives) && pw > 0;
  tank.userData.speed = moves ? Math.min(.15, pw / wt * .1) : 0;
  if (tankLoaded && world === 'garage') saveTank();
  msg(defs.length ? `${defs.length} parts, weight ${wt}, ${moves ? 'ready to drive' : 'needs an engine and tracks or wheels'}` : 'Pick a part, then tap to place it');
}

// ---- side bar tools: tap Rotate or Move to switch it on, tap again to switch it off ----
let delMode = false, rotMode = false, moveMode = false;
function setTools(rot, move) {
  rotMode = rot; moveMode = move;
  $('trot').classList.toggle('on', rot); $('tmove').classList.toggle('on', move); $('mpad').style.display = move ? 'grid' : 'none';
  if (rot || move) { delMode = false; $('del').classList.remove('on'); active = null; document.querySelectorAll('#bar .btn').forEach(x => x.classList.remove('on')); }
  msg(rot ? 'Rotate on: tap a part to turn it' : move ? 'Move on: select a part, then use the buttons' : 'Tools off');
}
$('trot').onclick = () => setTools(!rotMode, false);
$('tmove').onclick = () => setTools(false, !moveMode);
function camDir(k) {   // d-pad directions follow the camera
  const lx = -Math.sin(orbit.a), lz = -Math.cos(orbit.a), v = { f: [lx, lz], b: [-lx, -lz], r: [-lz, lx], l: [lz, -lx] }[k];
  return Math.abs(v[0]) > Math.abs(v[1]) ? V(Math.sign(v[0]), 0, 0) : V(0, 0, Math.sign(v[1]));
}
document.querySelectorAll('#mpad .btn').forEach(b => b.onclick = () => {
  if (!sel) { msg('Tap a part to select it first'); return; }
  const k = b.dataset.d; moveSel(k === 'u' ? V(0, 1, 0) : k === 'd' ? V(0, -1, 0) : camDir(k));
});
$('del').onclick = () => {
  delMode = !delMode; $('del').classList.toggle('on', delMode); if (delMode) setTools(false, false);
  if (delMode) { active = null; select(null); document.querySelectorAll('#bar .btn').forEach(x => x.classList.remove('on')); }
  msg(delMode ? 'Tap parts to remove them' : 'Tap a part to select it');
};
$('rm').onclick = () => { if (sel) { tank.remove(sel); select(null); stats(); } };
// ---- texture bar: a fixed set of textures, opened with the Textures button ----
function buildTexBar() {
  const bar = $('tbar');
  const add = (name, url, fn) => { const b = document.createElement('div'); b.className = 'slot'; b.textContent = name;
    if (url) b.style.backgroundImage = `url(${url})`; b.onclick = fn; bar.appendChild(b); };
  add('Plain', null, () => skin(null));
  DATA.textures.forEach(t => add(t.name, t.file, () => skin(t)));
}
function skin(t) {
  if (!sel) return;
  if (!t) { sel.material = MATS[sel.userData.def.id]; sel.userData.skin = null; msg(`${sel.userData.def.name} set to plain`); return; }
  sel.material = phong({ map: tex(t.file) });
  sel.userData.skin = t.id; saveTank(); msg(`${t.name} on ${sel.userData.def.name}`);
}
$('texbtn').onclick = () => { const open = $('tbar').style.display !== 'flex'; $('tbar').style.display = open ? 'flex' : 'none'; $('texbtn').classList.toggle('on', open); };
$('clear').onclick = () => { tank.clear(); tank.position.set(0, 0, 0); tank.rotation.y = 0; select(null); stats(); };
// ---- WoT Blitz style: the turret (and its barrels) turns toward where the camera looks ----
const pivot = new THREE.Group();
const allParts = () => { const a = []; tank.traverse(o => o.userData.def && a.push(o)); return a; };
const angDiff = (to, from) => ((to - from) % 6.2832 + 9.4248) % 6.2832 - 3.1416;
function mountTurret(grp = tank, pv = pivot) {
  const t = grp.children.find(c => c.userData.def && c.userData.def.group === 'turret'); if (!t) return null;
  const tb = box(t), e = .01;
  const members = grp.children.filter(c => { if (c === t || !c.userData.def) return false; const b = box(c);
    const touch = b[0] < tb[1] + e && b[1] > tb[0] - e && b[4] < tb[5] + e && b[5] > tb[4] - e;
    return touch && (c.userData.def.id === 'barrel' ? b[2] >= tb[2] - e : b[2] >= tb[3] - e); });   // barrels beside it, anything on top
  pv.position.set(t.position.x, 0, t.position.z); pv.rotation.set(0, 0, 0); grp.add(pv);
  [t, ...members].forEach(c => { c.position.x -= pv.position.x; c.position.z -= pv.position.z; pv.add(c); });
  const b = members.find(c => c.userData.def.id === 'barrel'), d = b && gunTip(b, grp).dir;
  pv.userData.base = d ? Math.atan2(-d.x, -d.z) : (grp.userData.flip ? Math.PI : 0);
  return pv.userData.base;
}
function dismountTurret() {
  if (pivot.parent !== tank) return;
  pivot.rotation.y = 0;
  [...pivot.children].forEach(c => { c.position.x += pivot.position.x; c.position.z += pivot.position.z; tank.add(c); });
  tank.remove(pivot);
}
const toggleDrive = () => {
  if (mode === 'drive') dismountTurret();
  if (mode !== 'drive' && !tank.userData.speed) { msg('Add an engine plus tracks or wheels first'); return; }
  mode = mode === 'drive' ? 'build' : 'drive'; select(null); delMode = false; $('del').classList.remove('on');
  $('del').style.visibility = mode === 'drive' ? 'hidden' : 'visible';
  $('drive').classList.toggle('on', mode === 'drive');
  $('pad').style.display = mode === 'drive' ? 'grid' : 'none';
  const dr = mode === 'drive';
  $('fire').style.display = dr ? 'block' : 'none'; $('view').style.display = dr ? 'block' : 'none';
  view = 'outside'; aim.yaw = 0; aim.pitch = .22; $('view').textContent = 'View: Outside'; $('cross').style.display = 'none'; $('bar').style.display = dr ? 'none' : 'flex'; $('pad').style.bottom = dr ? '20px' : '';
  shells.forEach(s => scene.remove(s)); shells.length = 0;
  const gb = tank.children.find(c => c.userData.def.id === 'barrel');
  tank.userData.flip = dr && !!gb && gunTip(gb).dir.z > .5;   // barrel points backward: treat that side as the front
  if (dr) { hp = 5 + 2 * tank.children.filter(c => c.userData.def.id === 'armor').length; maxHp = hp; hud();
    const sz = new THREE.Box3().setFromObject(tank).getSize(V(0, 0, 0));
    tank.userData.camR = 5 + Math.max(sz.x, sz.z) * 1.2; tank.userData.camH = 1.2 + sz.y * .7; tank.userData.prevRot = 0;
    const base = mountTurret(); aim.yaw = base !== null ? base : (tank.userData.flip ? Math.PI : 0); } else stats();
  if (mode === 'build') { tank.position.set(0, 0, 0); tank.rotation.y = 0; }
};
document.querySelectorAll('#pad .btn').forEach(b => {
  b.onpointerdown = () => keys[b.dataset.k] = true;
  b.onpointerup = b.onpointerleave = () => keys[b.dataset.k] = false;
});
const K = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
addEventListener('keydown', e => { keys[K[e.key]] = true; if (e.key === ' ') playerFire(); });
addEventListener('keyup', e => keys[K[e.key]] = false);

let sens = Math.min(3, Math.max(.3, +store.get('sens') || 1));   // camera sensitivity (Settings)
document.querySelectorAll('.sensrange').forEach(el => {
  el.value = sens;
  el.oninput = () => { sens = +el.value; store.set('sens', String(sens)); document.querySelectorAll('.sensrange').forEach(o => o.value = sens); document.querySelectorAll('.sensval').forEach(o => o.textContent = sens.toFixed(1)); };
});
document.querySelectorAll('.sensval').forEach(o => o.textContent = sens.toFixed(1));
let view = 'outside';
const aim = { yaw: 0, pitch: .3 };
const setFov = f => { if (cam.fov !== f) { cam.fov = f; cam.updateProjectionMatrix(); } };
$('view').onclick = () => {
  if (view === 'outside' && !allParts().some(c => c.userData.def.id === 'barrel')) { msg('Add a barrel to use the sniper view'); return; }
  view = view === 'outside' ? 'sniper' : 'outside';
  $('view').textContent = 'View: ' + (view === 'sniper' ? 'Sniper' : 'Outside');
  $('cross').style.display = view === 'sniper' ? 'block' : 'none';
};
let netTick = 0;
function netFrame() {
  if (!net.on || world !== 'arena') return;
  if (++netTick % 3 === 0 && mode === 'drive') netSend({ t: 's', id: net.me, x: +tank.position.x.toFixed(2), z: +tank.position.z.toFixed(2), ry: +tank.rotation.y.toFixed(3),
    ty: pivot.parent === tank ? +pivot.rotation.y.toFixed(3) : 0, hp, mhp: maxHp });
  Object.values(net.remotes).forEach(r => {   // glide other players' tanks toward their latest position
    const u = r.userData, g = u.tg;
    r.position.x += (g.x - r.position.x) * .3; r.position.z += (g.z - r.position.z) * .3;
    r.rotation.y += angDiff(g.ry, r.rotation.y) * .3; u.pv.rotation.y += angDiff(g.ty, u.pv.rotation.y) * .3;
    if (u.lastHp !== g.hp) { u.lastHp = g.hp; drawFrac(u.bar, g.hp / (g.mhp || 1)); }
  });
}
function loop() {
  requestAnimationFrame(loop);
  updateBattle(); netFrame();
  if (mode === 'drive') {
    const pp = tank.position.clone(), pr = tank.rotation.y;
    if (keys.l) tank.rotation.y += .04; if (keys.r) tank.rotation.y -= .04;
    tank.translateZ(((keys.f ? -1 : 0) + (keys.b ? 1 : 0)) * tank.userData.speed * (tank.userData.flip ? -1 : 1));
    const lim = SIZE / 2 - 1;
    tank.position.x = Math.max(-lim, Math.min(lim, tank.position.x));
    tank.position.z = Math.max(-lim, Math.min(lim, tank.position.z));
    const tb = new THREE.Box3().setFromObject(tank).expandByScalar(-.05);
    if (WALLS.some(b => b.intersectsBox(tb)) || enemies.some(e => e.visible && boxOf(e).intersectsBox(tb)) || Object.values(net.remotes).some(rm => boxOf(rm).intersectsBox(tb))) { tank.position.copy(pp); tank.rotation.y = pr; }   // bump into the building
  }
  sun.position.set(tank.position.x + 8, 18, tank.position.z + 6); sun.target.position.copy(tank.position);
  if (gfx === 'synthetic' && ++envTick % 30 === 0) updateEnv();   // live reflections
  if (mode === 'drive') {
    const hy = tank.rotation.y + (tank.userData.flip ? Math.PI : 0), turret = pivot.parent === tank;
    if (turret) pivot.rotation.y += Math.max(-.035, Math.min(.035, angDiff(aim.yaw - tank.rotation.y - pivot.userData.base, pivot.rotation.y)));
    else aim.yaw += tank.rotation.y - (tank.userData.prevRot === undefined ? tank.rotation.y : tank.userData.prevRot);   // no turret: the camera turns with the hull, nothing snaps
    tank.userData.prevRot = tank.rotation.y;
    const b = allParts().find(c => c.userData.def.id === 'barrel');
    if (view === 'sniper' && b) {   // inside the barrel, zoomed, with a crosshair
      const { tip, dir } = gunTip(b);
      setFov(30); cam.position.copy(b.getWorldPosition(V(0, 0, 0))); cam.lookAt(tip.addScaledVector(dir, 30));
    } else {   // outside view: behind the turret (or hull) and a little above; drag to look around and turn the turret
      const a = turret ? pivot.getWorldPosition(V(0, 0, 0)) : tank.position.clone(), r = tank.userData.camR || 7, hb = tank.userData.camH || 1.8;
      const fx = -Math.sin(aim.yaw), fz = -Math.cos(aim.yaw);
      setFov(60);
      cam.position.set(a.x - fx * r * Math.cos(aim.pitch), hb + r * Math.sin(aim.pitch), a.z - fz * r * Math.cos(aim.pitch));
      cam.lookAt(a.x + fx * 4, hb * .6, a.z + fz * 4);
    }
    ren.render(scene, cam); return;
  }
  setFov(60);
  if (menuOpen) orbit.a += .002;   // slow camera spin behind the menu
  const c = tank.position;
  cam.position.set(c.x + orbit.r*Math.cos(orbit.e)*Math.sin(orbit.a), orbit.r*Math.sin(orbit.e), c.z + orbit.r*Math.cos(orbit.e)*Math.cos(orbit.a));
  cam.lookAt(c.x, 1, c.z);
  ren.render(scene, cam);
}

$('set').onclick = () => { const o = $('settings').style.display !== 'flex'; $('settings').style.display = o ? 'flex' : 'none'; $('set').classList.toggle('on', o); };
$('gfx').onclick = $('gfx2').onclick = () => { gfx = { potato: 'fancy', fancy: 'synthetic', synthetic: 'potato' }[gfx]; applyGfx(); };

// ---- main menu ----
let menuOpen = true;
const showBox = id => ['mmain', 'mcolor', 'mmode', 'mvs', 'msettings', 'minfobox'].forEach(b => $(b).hidden = b !== id);
const enterGame = () => { menuOpen = false; $('menu').classList.add('off'); stats(); };
// Play → army color (first time only) → mode choice
const chooseMode = () => { $('modenote').textContent = 'Choose a mode.'; showBox('mmode'); };
$('play').onclick = () => store.get('theme') ? chooseMode() : showBox('mcolor');
['green', 'gray'].forEach(t => $('c' + t).onclick = () => { store.set('theme', t); applyTheme(); chooseMode(); });
$('arcade').onclick = () => { showBox('mmain'); enterGame(); };
$('wip').onclick = () => $('modenote').textContent = 'WIP isn’t ready yet. Play Arcade for now!';
$('mset').onclick = () => showBox('msettings');
$('minfo').onclick = () => showBox('minfobox');
document.querySelectorAll('#menu .back').forEach(b => b.onclick = () => showBox('mmain'));
$('tomenu').onclick = () => {
  if (mode === 'drive') $('drive').onclick();
  select(null); $('settings').style.display = 'none'; $('set').classList.remove('on');
  showBox('mmain'); menuOpen = true; $('menu').classList.remove('off');
};
// ---- battle: enemy tanks, shells, explosions ----
const enemies = [], shells = [], booms = [];
let hp = 0, maxHp = 0, kills = 0, fireCool = 0;
const redMat = new THREE.MeshPhongMaterial({ color: 0xc0392b, flatShading: true, shininess: 30 });
const darkMat = new THREE.MeshPhongMaterial({ color: 0x333333, flatShading: true });
const shellGeo = new THREE.SphereGeometry(.15, 6, 4), shellMat = new THREE.MeshBasicMaterial({ color: 0xffdd55 });
const boxOf = o => new THREE.Box3().setFromObject(o).expandByScalar(-.05);
const hud = () => msg(`HP ${hp} · Kills ${kills} · Coins ${coins}` + (net.on ? ` · Players ${1 + Object.keys(net.remotes).length}` + (net.warn ? ' · VERSION MISMATCH' : '') : ''));
function blocked(o, others) {
  const b = boxOf(o), L = SIZE / 2;
  return b.min.x < -L || b.max.x > L || b.min.z < -L || b.max.z > L || WALLS.some(w => w.intersectsBox(b)) || others.some(x => x.intersectsBox(b));
}
function spawn(g) {
  const L = SIZE / 2 - 3;
  for (let i = 0; i < 50; i++) { g.position.set((Math.random()*2 - 1) * L, 0, (Math.random()*2 - 1) * L); if (g.position.length() > 10 && !blocked(g, [])) break; }
  g.rotation.y = Math.random() * 6.28; g.userData.hp = 3; g.userData.goal = null; g.visible = true;
  if (g.userData.bar) drawBar(g);
}
// floating HP bar above each enemy (always faces the camera)
function drawBar(e) {
  const { ctx, tex: t } = e.userData.bar, f = e.userData.hp / 3;
  ctx.clearRect(0, 0, 64, 10); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 64, 10);
  ctx.fillStyle = f > .6 ? '#4cd44c' : f > .3 ? '#f0c419' : '#e03b2e'; ctx.fillRect(2, 2, 60 * f, 6);
  t.needsUpdate = true;
}
function makeEnemy() {   // two tracks with a red hull on top
  const g = new THREE.Group();
  [-1, 1].forEach(x => { const t = new THREE.Mesh(geo(PARTS.track), darkMat); t.position.set(x, .5, 0); g.add(t); });
  const hull = new THREE.Mesh(geo(PARTS.hull), redMat); hull.position.y = 1.5; g.add(hull);
  const gun = new THREE.Mesh(new THREE.CylinderGeometry(.12, .15, 1.6, 8).rotateX(Math.PI / 2), darkMat); gun.position.set(0, 1.6, -2); g.add(gun);
  g.traverse(o => o.castShadow = true);
  const c = document.createElement('canvas'); c.width = 64; c.height = 10;
  const bt = new THREE.CanvasTexture(c); bt.magFilter = THREE.NearestFilter;
  const bar = new THREE.Sprite(new THREE.SpriteMaterial({ map: bt, fog: false })); bar.scale.set(2.2, .34, 1); bar.position.y = 2.9; g.add(bar);
  g.userData = { cool: 60 + Math.random() * 120, bar: { ctx: c.getContext('2d'), tex: bt } };
  spawn(g); arenaGroup.add(g); enemies.push(g);
}
function shoot(pos, dir, enemy) {
  const s = new THREE.Mesh(shellGeo, shellMat); s.position.copy(pos);
  s.userData = { v: dir.clone().multiplyScalar(.45), life: 90, enemy, age: 0 }; scene.add(s); shells.push(s); return s;
}
function boom(p, big) {
  const b = new THREE.Mesh(new THREE.SphereGeometry(big ? 1 : .4, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true }));
  b.position.copy(p); b.userData.t = 0; scene.add(b); booms.push(b);
}
// a barrel has two ends: it fires from the one sticking out furthest from the tank
function gunTip(b, grp = tank) {
  grp.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(grp).getCenter(V(0, 0, 0));
  const half = b.userData.def.size[2] / 2, a = b.localToWorld(V(0, 0, -half)), c = b.localToWorld(V(0, 0, half));
  const tip = a.distanceTo(center) >= c.distanceTo(center) ? a : c;
  return { tip, dir: tip.clone().sub(b.getWorldPosition(V(0, 0, 0))).setY(0).normalize() };
}
function playerFire() {   // every barrel on the tank fires from its tip
  if (mode !== 'drive' || fireCool > 0) return;
  const guns = allParts().filter(c => c.userData.def.id === 'barrel');
  if (!guns.length) { msg('Add a barrel to shoot'); return; }
  guns.forEach(b => {
    const { tip, dir } = gunTip(b); tip.addScaledVector(dir, .2);
    shoot(tip, dir, false); boom(tip);   // muzzle flash right at the tip
    if (net.on) netSend({ t: 'f', id: net.me, p: [tip.x, tip.y, tip.z], d: [dir.x, dir.y, dir.z] });
  });
  fireCool = 30;
}
function hurt(owner) {
  hp--; hud();
  if (hp > 0) return;
  boom(tank.position.clone().add(V(0, 1, 0)), true);
  if (net.on) { netSend({ t: 'k', id: net.me, to: owner }); hp = maxHp; spawnTank(); hud(); msg('You were destroyed! Respawned.'); return; }
  $('drive').onclick(); msg(`Your tank was destroyed! Kills: ${kills}. Rebuild and try again.`);
}
function updateBattle() {
  if (fireCool > 0) fireCool--;
  if (world !== 'arena') return;
  const pBox = tank.children.length ? boxOf(tank) : null, inBattle = mode === 'drive' && pBox;
  enemies.forEach(e => {
    const u = e.userData;
    if (!e.visible) { if (--u.respawn <= 0) spawn(e); return; }
    if (mode !== 'drive' && e.position.length() < 12) { e.position.addScaledVector(e.position.clone().setY(0).normalize(), .08); return; }   // keep clear of the build spot
    const near = inBattle && e.position.distanceTo(tank.position) < 16;
    const R = SIZE / 2 - 4;
    if (!near && !u.goal) u.goal = V((Math.random()*2 - 1) * R, 0, (Math.random()*2 - 1) * R);
    const goal = near ? tank.position : u.goal;
    const want = Math.atan2(-(goal.x - e.position.x), -(goal.z - e.position.z));
    const diff = ((want - e.rotation.y) % 6.2832 + 9.4248) % 6.2832 - 3.1416;
    e.rotation.y += Math.max(-.03, Math.min(.03, diff));
    const dist = e.position.distanceTo(goal);
    if (Math.abs(diff) < .5 && dist > (near ? 7 : 1)) {
      const p = e.position.clone(); e.translateZ(-.035);
      if (blocked(e, pBox ? [pBox, ...enemies.filter(o => o !== e && o.visible).map(boxOf)] : [])) { e.position.copy(p); u.goal = null; }
    } else if (!near && dist <= 1) u.goal = null;
    if (near && Math.abs(diff) < .15 && --u.cool <= 0) {
      u.cool = 100 + Math.random() * 60;
      const dir = V(-Math.sin(e.rotation.y), 0, -Math.cos(e.rotation.y));
      shoot(e.position.clone().add(V(0, 1.6, 0)).addScaledVector(dir, 2.9), dir, true);
    }
  });
  for (let i = shells.length - 1; i >= 0; i--) {
    const s = shells[i], u = s.userData; if (u.age++ > 0) s.position.add(u.v);   // first frame: show it at the muzzle
    let done = --u.life <= 0 || s.position.y < 0 || WALLS.some(w => w.containsPoint(s.position));
    if (!done && u.enemy && inBattle && pBox.containsPoint(s.position)) { done = true; hurt(u.owner); }
    if (!done && !u.enemy && Object.values(net.remotes).some(rm => boxOf(rm).containsPoint(s.position))) done = true;   // hit another player (they take the damage)
    if (!done && !u.enemy) enemies.forEach(e => {
      if (done || !e.visible || !boxOf(e).containsPoint(s.position)) return;
      done = true;
      e.userData.hp--; drawBar(e);
      if (e.userData.hp <= 0) { boom(e.position.clone().add(V(0, 1, 0)), true); e.visible = false; e.userData.respawn = 360; kills++; coins += DATA.coinsPerKill || 10; saveCoins(); }
      if (mode === 'drive') hud();
    });
    if (done) { boom(s.position); scene.remove(s); shells.splice(i, 1); }
  }
  for (let i = booms.length - 1; i >= 0; i--) {
    const b = booms[i]; b.userData.t++; b.scale.setScalar(1 + b.userData.t * .15); b.material.opacity = 1 - b.userData.t / 20;
    if (b.userData.t >= 20) { scene.remove(b); b.material.dispose(); booms.splice(i, 1); }
  }
}
$('fire').onpointerdown = e => { e.preventDefault(); playerFire(); };

// ---- landscape: go fullscreen and lock sideways on the first tap (where the browser allows it) ----
function goLandscape() {
  const d = document.documentElement;
  if (!d.requestFullscreen) return;
  d.requestFullscreen().then(() => screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape')).catch(() => {});
}
addEventListener('pointerdown', function once() { removeEventListener('pointerdown', once); goLandscape(); });
$('anyway').onclick = () => $('rotate').classList.add('off');

function start() { loadModels().then(start2); }
function start2() {
  SIZE = DATA.gridSize; gfx = ['potato', 'fancy', 'synthetic'].includes(store.get('gfx')) ? store.get('gfx') : 'potato'; buildWorld(); buildBar(); applyTheme(); showCoins(); buildTexBar(); buildGarage(); for (let i = 0; i < (DATA.enemies || 3); i++) makeEnemy(); applyGfx(); loadTank(); world = 'garage'; setWorld(); stats(); $('ver').textContent = 'v' + GAME_VERSION; if (modelFail) msg('A model file did not load, so basic shapes are used. Re-upload the models folder and refresh.'); loop(); }
fetch('data/parts.json?v=' + GAME_VERSION).then(r => r.json()).then(d => { DATA = d; start(); })
  .catch(() => msg('Could not load data/parts.json. Open through a local server or the APK.'));
