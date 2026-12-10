// TankCraft – tap-to-build low-poly tank builder. Parts come from data/parts.json.
let DATA, PARTS = {}, MATS = {}, sel = null, active = null, mode = 'build', keys = {}, down = null;
const $ = id => document.getElementById(id), msg = t => $('msg').textContent = t;
const loader = new THREE.TextureLoader();
const tex = p => { const t = loader.load(p); t.magFilter = t.minFilter = THREE.NearestFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
const store = { get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
                set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} } };

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7fb2ff);
scene.fog = new THREE.Fog(0x7fb2ff, 20, 45);
const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
const ren = new THREE.WebGLRenderer({ antialias: true });
ren.setPixelRatio(Math.min(devicePixelRatio, 2));
document.body.prepend(ren.domElement);
scene.add(new THREE.HemisphereLight(0xffffff, 0x556644, 0.7));
const sun = new THREE.DirectionalLight(0xffffff, 0.7); sun.position.set(5, 10, 3); scene.add(sun);
const tank = new THREE.Group(); scene.add(tank);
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
function geo(def) {
  const [w, h, d] = def.size;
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
  return new THREE.MeshPhongMaterial({ map: tex(custom || def.texture), color: custom ? 0xffffff : def.color, flatShading: true, shininess: 15 });
}

function buildWorld() {
  const n = DATA.gridSize, w = DATA.world;
  const top = new THREE.MeshLambertMaterial({ map: tex(w.ground) }), side = new THREE.MeshLambertMaterial({ map: tex(w.side) });
  const g = new THREE.Group();
  for (let x = -n/2; x < n/2; x++) for (let z = -n/2; z < n/2; z++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [side, side, top, side, side, side]);
    b.position.set(x + .5, -.5, z + .5); g.add(b);
  }
  const rock = new THREE.MeshLambertMaterial({ map: tex(w.rock) });
  for (let i = 0; i < 6; i++) { const r = new THREE.Mesh(new THREE.BoxGeometry(1, 1 + i % 2, 1), rock); r.position.set(-n/2 + .5 + i*2, .5, -n/2 + .5); g.add(r); }
  scene.add(ground = g);
  const grid = new THREE.GridHelper(n, n, 0x000000, 0x000000);
  grid.material.transparent = true; grid.material.opacity = .15; grid.position.y = .01; scene.add(grid);
}

function buildBar() {
  DATA.parts.forEach(p => {
    PARTS[p.id] = p; MATS[p.id] = material(p);
    const b = document.createElement('div'); b.className = 'btn'; b.dataset.id = p.id;
    b.innerHTML = `<span style="display:block;width:32px;height:32px;margin:0 auto 4px;background:${p.color};border:2px solid #000"></span>${p.name}`;
    b.onclick = () => {
      if (mode === 'drive') return;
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
  return a[2] < -e || a[0] < -L-e || a[1] > L+e || a[4] < -L-e || a[5] > L+e || tank.children.some(o => { if (o === m) return false; const b = box(o);
    return a[0] < b[1]-e && a[1] > b[0]+e && a[2] < b[3]-e && a[3] > b[2]+e && a[4] < b[5]-e && a[5] > b[4]+e; });
}

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function hit(e, objs) { ndc.set(e.clientX/innerWidth*2 - 1, -e.clientY/innerHeight*2 + 1); ray.setFromCamera(ndc, cam); return ray.intersectObjects(objs, true)[0]; }

function place(e) {
  const h = hit(e, [ground, ...tank.children]); if (!h) return;
  const def = PARTS[active], [w, hh, d] = def.size, m = new THREE.Mesh(geo(def), MATS[def.id]);
  if (def.max && tank.children.filter(c => c.userData.def.id === def.id).length >= def.max) { msg(`Only ${def.max} ${def.name} allowed`); return; }
  m.userData.def = def;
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
  sel.material = new THREE.MeshPhongMaterial({ map: tex(t.file), flatShading: true, shininess: 15 });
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
  if (mode === 'build') { tank.position.set(0, 0, 0); tank.rotation.y = 0; }
};
document.querySelectorAll('#pad .btn').forEach(b => {
  b.onpointerdown = () => keys[b.dataset.k] = true;
  b.onpointerup = b.onpointerleave = () => keys[b.dataset.k] = false;
});
const K = { ArrowUp: 'f', ArrowDown: 'b', ArrowLeft: 'l', ArrowRight: 'r' };
addEventListener('keydown', e => keys[K[e.key]] = true);
addEventListener('keyup', e => keys[K[e.key]] = false);

function loop() {
  requestAnimationFrame(loop);
  if (mode === 'drive') {
    if (keys.l) tank.rotation.y += .04; if (keys.r) tank.rotation.y -= .04;
    tank.translateZ(((keys.f ? -1 : 0) + (keys.b ? 1 : 0)) * tank.userData.speed);
    const lim = DATA.gridSize / 2 - 1;
    tank.position.x = Math.max(-lim, Math.min(lim, tank.position.x));
    tank.position.z = Math.max(-lim, Math.min(lim, tank.position.z));
  }
  if (mode === 'drive') {   // first person, fixed on the turret
    const t = tank.children.find(c => c.userData.def.id === 'turret');
    const eye = t ? t.position.clone().add(V(0, size(t)[1]/2 + .35, 0)) : V(0, 1.5, 0);
    const look = eye.clone().add(V(0, -.3, -6));
    tank.updateMatrixWorld(); cam.position.copy(tank.localToWorld(eye)); cam.lookAt(tank.localToWorld(look));
    ren.render(scene, cam); return;
  }
  const c = tank.position;
  cam.position.set(c.x + orbit.r*Math.cos(orbit.e)*Math.sin(orbit.a), orbit.r*Math.sin(orbit.e), c.z + orbit.r*Math.cos(orbit.e)*Math.cos(orbit.a));
  cam.lookAt(c.x, 1, c.z);
  ren.render(scene, cam);
}

function start() { buildWorld(); buildBar(); buildTexBar(); stats(); loop(); }
fetch('data/parts.json').then(r => r.json()).then(d => { DATA = d; start(); })
  .catch(() => msg('Could not load data/parts.json. Open through a local server or the APK.'));
