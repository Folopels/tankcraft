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
let fancy = false, WALLS = [];
const tank = new THREE.Group(); scene.add(tank);
const phong = o => new THREE.MeshPhongMaterial(Object.assign({ flatShading: true, shininess: fancy ? 40 : 15, reflectivity: .2, envMap: fancy ? envRT.texture : null }, o));
const outline = new THREE.BoxHelper(undefined, 0xffff66); outline.visible = false; scene.add(outline);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

// ---- move/rotate gizmo: red = X, green = up/down, blue = Z, yellow ring = rotate ----
const handles = [];   // tap targets, picked on screen so they are easy to hit with a finger
const gizmo = new THREE.Group(); gizmo.visible = false; scene.add(gizmo);
[[1,0,0,0xff4444],[-1,0,0,0xff4444],[0,1,0,0x44dd44],[0,-1,0,0x44dd44],[0,0,1,0x4488ff],[0,0,-1,0x4488ff]].forEach(([x, y, z, c]) => {
  const mat = new THREE.MeshBasicMaterial({ color: c, depthTest: false }), a = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(.05, .05, .6, 6), mat); shaft.position.y = .3;
  const head = new THREE.Mesh(new THREE.ConeGeometry(.18, .35, 8), mat); head.position.y = .75;
  const pad = new THREE.Mesh(new THREE.SphereGeometry(.4, 6, 4), new THREE.MeshBasicMaterial({ visible: false })); pad.position.y = .6;
  a.add(shaft, head, pad); a.quaternion.setFromUnitVectors(V(0, 1, 0), V(x, y, z));
  a.userData.dir = V(x, y, z); a.traverse(o => o.renderOrder = 10); gizmo.add(a);
  handles.push({ obj: head, dir: a.userData.dir });
});
const ring = new THREE.Mesh(new THREE.TorusGeometry(1, .1, 6, 24), new THREE.MeshBasicMaterial({ color: 0xffdd33, depthTest: false }));
ring.rotation.x = Math.PI / 2; ring.renderOrder = 10; gizmo.add(ring);
for (let k = 0; k < 8; k++) { const o = new THREE.Object3D(); o.position.set(Math.cos(k*Math.PI/4), Math.sin(k*Math.PI/4), 0); ring.add(o); handles.push({ obj: o, rotate: true }); }
function pickHandle(e) {
  if (!sel || !gizmo.visible) return null;
  gizmo.updateMatrixWorld(true);
  let best = null, bd = 45;
  handles.forEach(h => {
    const p = h.obj.getWorldPosition(V(0, 0, 0)).project(cam);
    const d = Math.hypot((p.x + 1) / 2 * innerWidth - e.clientX, (1 - p.y) / 2 * innerHeight - e.clientY);
    if (p.z < 1 && d < bd) { bd = d; best = h; }
  });
  return best;
}
function updateGizmo() {
  gizmo.visible = !!sel; if (!sel) return;
  const [w, h, d] = size(sel); gizmo.position.copy(sel.position);
  gizmo.children.forEach(a => a.userData.dir && a.position.copy(a.userData.dir).multiply(V(w/2 + .1, h/2 + .1, d/2 + .1)));
  ring.scale.setScalar(Math.max(w, d) / 2 + .5);
  outline.setFromObject(sel);
}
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
function fitModel(src, w, h, d) {
  const g = src.clone(); g.computeBoundingBox(); g.center();
  const s = new THREE.Vector3(); g.boundingBox.getSize(s);
  g.scale(w * .98 / (s.x || 1), h * .98 / (s.y || 1), d * .98 / (s.z || 1)); g.computeVertexNormals(); return g;
}
function loadModels() {
  const src = window.MODEL_SRC || {};
  return Promise.all(DATA.parts.filter(p => p.model).map(p =>
    (src[p.model] ? Promise.resolve(src[p.model]) : fetch(p.model).then(r => r.text())).then(t => MODELS[p.id] = parseOBJ(t))));
}
function geo(def) {
  const [w, h, d] = def.size;
  if (def.model && MODELS[def.id]) return fitModel(MODELS[def.id], w, h, d);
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

function buildWorld() {
  const n = DATA.gridSize, L = n / 2, rnd = (a, b) => a + Math.random() * (b - a), m4 = new THREE.Matrix4(), cc = new THREE.Color();
  const envMat = o => { const m = new THREE.MeshPhongMaterial(Object.assign({ flatShading: true, shininess: 0 }, o)); m.userData.env = true; return m; };
  const inst = (geom, mat, list) => {   // one instanced mesh for many low-poly objects: list of [pos, yaw, scale, color]
    const im = new THREE.InstancedMesh(geom, mat, list.length), q = new THREE.Quaternion();
    list.forEach(([p, yaw, sc, c], i) => { q.setFromAxisAngle(V(0, 1, 0), yaw); im.setMatrixAt(i, m4.compose(p, q, sc)); im.setColorAt(i, cc.set(c)); });
    im.castShadow = im.receiveShadow = true; scene.add(im); return im;
  };
  // low-poly ground: gentle bumps, every triangle its own shade of green
  const g = new THREE.PlaneGeometry(n, n, n / 2, n / 2).toNonIndexed(); g.rotateX(-Math.PI / 2);
  const pos = g.attributes.position, col = [];
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); pos.setY(i, Math.abs(x) < L - .1 && Math.abs(z) < L - .1 ? .06 * Math.sin(x * 1.7 + z * 2.3) : 0); }
  for (let i = 0; i < pos.count; i += 3) { cc.setHSL(.27 + rnd(-.02, .02), .45, .36 + rnd(-.04, .04)); for (let k = 0; k < 3; k++) col.push(cc.r, cc.g, cc.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  ground = new THREE.Mesh(g, envMat({ vertexColors: true })); ground.receiveShadow = true; scene.add(ground);
  const outer = new THREE.Mesh(new THREE.PlaneGeometry(400, 400).rotateX(-Math.PI / 2), envMat({ color: 0x3f6b35 })); outer.position.y = -.03; scene.add(outer);
  const grid = new THREE.GridHelper(n, n, 0x000000, 0x000000);
  grid.material.transparent = true; grid.material.opacity = .06; grid.position.y = .07; scene.add(grid);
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
    roof.position.set(B.x + B.w / 2, B.h + 1, B.z - .3); roof.castShadow = true; scene.add(roof);
  });
  inst(new THREE.BoxGeometry(1, 1, 1), envMat({ color: 0xffffff }), cells.map(c => [V(...c), 0, V(1, 1, 1), cc.setHSL(.08, .06, rnd(.45, .58)).getHex()]));
  WALLS = cells.map(c => new THREE.Box3(V(c[0] - .5, c[1] - .5, c[2] - .5), V(c[0] + .5, c[1] + .5, c[2] + .5)));
  // trees and rocks, kept away from buildings, the build spot and each other
  const spots = [];
  const free = (x, z) => Math.hypot(x, z) > 9 && Math.abs(x) < L - 2 && Math.abs(z) < L - 2 && spots.every(s => Math.hypot(s[0] - x, s[1] - z) > 3) &&
    DATA.buildings.every(B => x < B.x - 2 || x > B.x + B.w + 2 || z < B.z - 2 || z > B.z + B.d + 2);
  const pick = () => { for (let i = 0; i < 40; i++) { const x = rnd(-L, L), z = rnd(-L, L); if (free(x, z)) { spots.push([x, z]); return [x, z]; } } return null; };
  const trees = [], rocks = [];
  for (let i = 0; i < 45; i++) { const p = pick(); if (p) trees.push([p[0], p[1], rnd(.8, 1.3)]); }
  for (let i = 0; i < 30; i++) { const p = pick(); if (p) rocks.push([p[0], p[1], rnd(.5, 1.2)]); }
  inst(new THREE.CylinderGeometry(.18, .26, 1.4, 5).translate(0, .7, 0), envMat({ color: 0xffffff }), trees.map(([x, z, s]) => [V(x, 0, z), 0, V(s, s, s), 0x6b4a2f]));
  inst(new THREE.ConeGeometry(1.1, 2.6, 6).translate(0, 2.5, 0), envMat({ color: 0xffffff }), trees.map(([x, z, s]) => [V(x, 0, z), rnd(0, 6), V(s, s, s), cc.setHSL(rnd(.25, .33), .5, rnd(.24, .34)).getHex()]));
  inst(new THREE.DodecahedronGeometry(1, 0), envMat({ color: 0xffffff }), rocks.map(([x, z, s]) => [V(x, s * .3, z), rnd(0, 6), V(s, s * .7, s), cc.setHSL(.1, .05, rnd(.4, .55)).getHex()]));
  trees.forEach(([x, z, s]) => WALLS.push(new THREE.Box3(V(x - .35, 0, z - .35), V(x + .35, 3.6 * s, z + .35))));
  rocks.forEach(([x, z, s]) => WALLS.push(new THREE.Box3(V(x - s * .8, 0, z - s * .8), V(x + s * .8, s, z + s * .8))));
  // low-poly hills around the edge of the map
  const hills = [];
  for (let i = 0; i < 60; i++) { const t = rnd(-L - 12, L + 12), d = L + rnd(5, 16), side = i % 4;
    const p = side === 0 ? V(t, 0, -d) : side === 1 ? V(t, 0, d) : side === 2 ? V(-d, 0, t) : V(d, 0, t), r = rnd(4, 9);
    hills.push([p, rnd(0, 6), V(r, rnd(4, 12), r), cc.setHSL(rnd(.24, .3), .35, rnd(.25, .38)).getHex()]); }
  inst(new THREE.ConeGeometry(1, 1, 6).translate(0, .5, 0), envMat({ color: 0xffffff }), hills);
}

function applyGfx() {
  ren.shadowMap.enabled = fancy; sun.castShadow = fancy;
  hemi.intensity = fancy ? .55 : .7; sun.intensity = fancy ? .9 : .7;
  ren.setPixelRatio(fancy ? Math.min(devicePixelRatio, 2) : 1); resize();
  if (fancy) { tank.visible = false; envCam.update(ren, scene); tank.visible = true; }
  const mats = new Set(Object.values(MATS));
  scene.traverse(o => o.material && [].concat(o.material).forEach(m => mats.add(m)));
  mats.forEach(m => { if (m.isMeshPhongMaterial && !m.userData.env) { m.envMap = fancy ? envRT.texture : null; m.shininess = fancy ? 40 : 15; } m.needsUpdate = true; });
  store.set('gfx', fancy ? 'fancy' : 'potato');
  $('gfx').textContent = $('gfx2').textContent = 'Graphics: ' + (fancy ? 'Fancy' : 'Potato');
}

// ---- coins and locked parts (parts made from your own models start locked) ----
let coins = +store.get('coins') || 0, unlocked = [], pendingUnlock = null;
try { unlocked = JSON.parse(store.get('unlocked') || '[]'); } catch (e) {}
const isLocked = p => p.model && !unlocked.includes(p.id);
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
  const a = box(m), e = .01, L = DATA.gridSize / 2;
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
  updateGizmo(); msg(`${sel.userData.def.name} moved`);
}
function rotateSel() {
  const old = sel.position.clone(), r = sel.userData.rot || 0;
  sel.userData.rot = (r + 1) % 4; sel.rotation.y = -sel.userData.rot * Math.PI / 2;
  const [w, , d] = size(sel);
  sel.position.x = Math.round(sel.position.x - w/2) + w/2; sel.position.z = Math.round(sel.position.z - d/2) + d/2;
  if (collides(sel)) { sel.userData.rot = r; sel.rotation.y = -r * Math.PI / 2; sel.position.copy(old); msg('No room to rotate'); return; }
  updateGizmo(); msg(`${sel.userData.def.name} rotated`);
}

const cv = ren.domElement;
cv.addEventListener('pointerdown', e => { down = { x: e.clientX, y: e.clientY }; orbit.on = true; orbit.x = e.clientX; orbit.y = e.clientY; });
addEventListener('pointermove', e => {
  if (!orbit.on) return;
  if (mode === 'drive') { aim.yaw -= (e.clientX - orbit.x) * .008; aim.pitch = Math.min(.9, Math.max(.05, aim.pitch + (e.clientY - orbit.y) * .005)); orbit.x = e.clientX; orbit.y = e.clientY; return; }
  orbit.a -= (e.clientX - orbit.x) * .01; orbit.e = Math.min(1.4, Math.max(.15, orbit.e + (e.clientY - orbit.y) * .01));
  orbit.x = e.clientX; orbit.y = e.clientY;
});
addEventListener('pointerup', e => {
  orbit.on = false;
  if (down && e.target === cv && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 14 && mode === 'build') {
    const g = pickHandle(e);
    if (g) g.rotate ? rotateSel() : moveSel(g.dir);
    else if (delMode) { const h = hit(e, tank.children); if (h) { tank.remove(h.object); stats(); } }
    else if (active) place(e);
    else { const h = hit(e, tank.children); select(h ? h.object : null); }
  }
  down = null;
});
addEventListener('wheel', e => orbit.r = Math.min(30, Math.max(5, orbit.r + e.deltaY * .01)));

function stats() {
  const defs = tank.children.map(c => c.userData.def);
  const wt = defs.reduce((s, d) => s + d.weight, 0), pw = defs.reduce((s, d) => s + (d.power || 0), 0);
  const moves = defs.some(d => d.drives) && pw > 0;
  tank.userData.speed = moves ? Math.min(.15, pw / wt * .1) : 0;
  msg(defs.length ? `${defs.length} parts, weight ${wt}, ${moves ? 'ready to drive' : 'needs an engine and tracks or wheels'}` : 'Pick a part, then tap to place it');
}

let delMode = false;
$('del').onclick = () => {
  delMode = !delMode; $('del').classList.toggle('on', delMode);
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
  sel.userData.skin = t.id; msg(`${t.name} on ${sel.userData.def.name}`);
}
$('texbtn').onclick = () => { const open = $('tbar').style.display !== 'flex'; $('tbar').style.display = open ? 'flex' : 'none'; $('texbtn').classList.toggle('on', open); };
$('clear').onclick = () => { tank.clear(); tank.position.set(0, 0, 0); tank.rotation.y = 0; select(null); stats(); };
$('drive').onclick = () => {
  if (mode !== 'drive' && !tank.userData.speed) { msg('Add an engine plus tracks or wheels first'); return; }
  mode = mode === 'drive' ? 'build' : 'drive'; select(null); delMode = false; $('del').classList.remove('on');
  $('del').style.visibility = mode === 'drive' ? 'hidden' : 'visible';
  $('drive').classList.toggle('on', mode === 'drive');
  $('pad').style.display = mode === 'drive' ? 'grid' : 'none';
  const dr = mode === 'drive';
  $('fire').style.display = dr ? 'block' : 'none'; $('view').style.display = dr ? 'block' : 'none';
  view = 'outside'; aim.yaw = 0; aim.pitch = .3; $('view').textContent = 'View: Outside'; $('cross').style.display = 'none'; $('bar').style.display = dr ? 'none' : 'flex'; $('pad').style.bottom = dr ? '20px' : '';
  shells.forEach(s => scene.remove(s)); shells.length = 0;
  if (dr) { hp = 5 + 2 * tank.children.filter(c => c.userData.def.id === 'armor').length; hud(); } else stats();
  if (mode === 'build') { tank.position.set(0, 0, 0); tank.rotation.y = 0; }
};
document.querySelectorAll('#pad .btn').forEach(b => {
  b.onpointerdown = () => keys[b.dataset.k] = true;
  b.onpointerup = b.onpointerleave = () => keys[b.dataset.k] = false;
});
const K = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
addEventListener('keydown', e => { keys[K[e.key]] = true; if (e.key === ' ') playerFire(); });
addEventListener('keyup', e => keys[K[e.key]] = false);

let view = 'outside';
const aim = { yaw: 0, pitch: .3 };
const setFov = f => { if (cam.fov !== f) { cam.fov = f; cam.updateProjectionMatrix(); } };
$('view').onclick = () => {
  if (view === 'outside' && !tank.children.some(c => c.userData.def.id === 'barrel')) { msg('Add a barrel to use the sniper view'); return; }
  view = view === 'outside' ? 'sniper' : 'outside';
  $('view').textContent = 'View: ' + (view === 'sniper' ? 'Sniper' : 'Outside');
  $('cross').style.display = view === 'sniper' ? 'block' : 'none';
};
function loop() {
  requestAnimationFrame(loop);
  updateBattle();
  if (mode === 'drive') {
    const pp = tank.position.clone(), pr = tank.rotation.y;
    if (keys.l) tank.rotation.y += .04; if (keys.r) tank.rotation.y -= .04;
    tank.translateZ(((keys.f ? -1 : 0) + (keys.b ? 1 : 0)) * tank.userData.speed);
    const lim = DATA.gridSize / 2 - 1;
    tank.position.x = Math.max(-lim, Math.min(lim, tank.position.x));
    tank.position.z = Math.max(-lim, Math.min(lim, tank.position.z));
    const tb = new THREE.Box3().setFromObject(tank).expandByScalar(-.05);
    if (WALLS.some(b => b.intersectsBox(tb)) || enemies.some(e => e.visible && boxOf(e).intersectsBox(tb))) { tank.position.copy(pp); tank.rotation.y = pr; }   // bump into the building
  }
  sun.position.set(tank.position.x + 8, 18, tank.position.z + 6); sun.target.position.copy(tank.position);
  if (mode === 'drive') {
    const b = tank.children.find(c => c.userData.def.id === 'barrel');
    if (view === 'sniper' && b) {   // inside the barrel, zoomed, with a crosshair
      const { tip, dir } = gunTip(b);
      setFov(30); cam.position.copy(b.getWorldPosition(V(0, 0, 0))); cam.lookAt(tip.addScaledVector(dir, 30));
    } else {                        // outside view: behind and above the tank, drag to look around
      const yaw = tank.rotation.y + aim.yaw, r = 9, p = tank.position;
      if (!orbit.on && (keys.f || keys.b)) aim.yaw *= .96;   // drift back behind the tank while driving
      setFov(60);
      cam.position.set(p.x + Math.sin(yaw) * r * Math.cos(aim.pitch), 1.5 + r * Math.sin(aim.pitch), p.z + Math.cos(yaw) * r * Math.cos(aim.pitch));
      cam.lookAt(p.x - Math.sin(yaw) * 3, 1.5, p.z - Math.cos(yaw) * 3);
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
$('gfx').onclick = $('gfx2').onclick = () => { fancy = !fancy; applyGfx(); };

// ---- main menu ----
let menuOpen = true;
const showBox = id => ['mmain', 'mcolor', 'msettings', 'minfobox'].forEach(b => $(b).hidden = b !== id);
const enterGame = () => { menuOpen = false; $('menu').classList.add('off'); stats(); };
$('play').onclick = () => store.get('theme') ? enterGame() : showBox('mcolor');   // first Play asks for the army color, once
['green', 'gray'].forEach(t => $('c' + t).onclick = () => { store.set('theme', t); applyTheme(); showBox('mmain'); enterGame(); });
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
let hp = 0, kills = 0, fireCool = 0;
const redMat = new THREE.MeshPhongMaterial({ color: 0xc0392b, flatShading: true, shininess: 30 });
const darkMat = new THREE.MeshPhongMaterial({ color: 0x333333, flatShading: true });
const shellGeo = new THREE.SphereGeometry(.15, 6, 4), shellMat = new THREE.MeshBasicMaterial({ color: 0xffdd55 });
const boxOf = o => new THREE.Box3().setFromObject(o).expandByScalar(-.05);
const hud = () => msg(`HP ${hp} · Kills ${kills} · Coins ${coins}`);
function blocked(o, others) {
  const b = boxOf(o), L = DATA.gridSize / 2;
  return b.min.x < -L || b.max.x > L || b.min.z < -L || b.max.z > L || WALLS.some(w => w.intersectsBox(b)) || others.some(x => x.intersectsBox(b));
}
function spawn(g) {
  const L = DATA.gridSize / 2 - 3;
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
  spawn(g); scene.add(g); enemies.push(g);
}
function shoot(pos, dir, enemy) {
  const s = new THREE.Mesh(shellGeo, shellMat); s.position.copy(pos);
  s.userData = { v: dir.clone().multiplyScalar(.45), life: 90, enemy, age: 0 }; scene.add(s); shells.push(s);
}
function boom(p, big) {
  const b = new THREE.Mesh(new THREE.SphereGeometry(big ? 1 : .4, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff7a1a, transparent: true }));
  b.position.copy(p); b.userData.t = 0; scene.add(b); booms.push(b);
}
// a barrel has two ends: it fires from the one sticking out furthest from the tank
function gunTip(b) {
  tank.updateMatrixWorld(true);
  const center = new THREE.Box3().setFromObject(tank).getCenter(V(0, 0, 0));
  const half = b.userData.def.size[2] / 2, a = b.localToWorld(V(0, 0, -half)), c = b.localToWorld(V(0, 0, half));
  const tip = a.distanceTo(center) >= c.distanceTo(center) ? a : c;
  return { tip, dir: tip.clone().sub(b.getWorldPosition(V(0, 0, 0))).setY(0).normalize() };
}
function playerFire() {   // every barrel on the tank fires from its tip
  if (mode !== 'drive' || fireCool > 0) return;
  const guns = tank.children.filter(c => c.userData.def.id === 'barrel');
  if (!guns.length) { msg('Add a barrel to shoot'); return; }
  guns.forEach(b => {
    const { tip, dir } = gunTip(b); tip.addScaledVector(dir, .2);
    shoot(tip, dir, false); boom(tip);   // muzzle flash right at the tip
  });
  fireCool = 30;
}
function hurt() {
  hp--; hud();
  if (hp <= 0) { boom(tank.position.clone().add(V(0, 1, 0)), true); $('drive').onclick(); msg(`Your tank was destroyed! Kills: ${kills}. Rebuild and try again.`); }
}
function updateBattle() {
  if (fireCool > 0) fireCool--;
  const pBox = tank.children.length ? boxOf(tank) : null, inBattle = mode === 'drive' && pBox;
  enemies.forEach(e => {
    const u = e.userData;
    if (!e.visible) { if (--u.respawn <= 0) spawn(e); return; }
    const near = inBattle && e.position.distanceTo(tank.position) < 16;
    const R = DATA.gridSize / 2 - 4;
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
    if (!done && u.enemy && inBattle && pBox.containsPoint(s.position)) { done = true; hurt(); }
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

function start() { loadModels().catch(() => {}).then(start2); }
function start2() { fancy = store.get('gfx') === 'fancy'; buildWorld(); buildBar(); applyTheme(); showCoins(); buildTexBar(); for (let i = 0; i < (DATA.enemies || 3); i++) makeEnemy(); applyGfx(); stats(); loop(); }
fetch('data/parts.json').then(r => r.json()).then(d => { DATA = d; start(); })
  .catch(() => msg('Could not load data/parts.json. Open through a local server or the APK.'));
