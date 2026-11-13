// The archipelago: one hex island per project, block-figure employees, task buildings,
// collaboration arcs. Everything is built from three.js primitives; there are no assets.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { amount, teamRows, total } from "/spend.js";
import { badge } from "/talk.js";

const VENDOR = { claude: 0xd97757, codex: 0x2b2926, agy: 0x3b82f6 };
const STATUS_BUILDING = { queued: 0xbdb7ad, running: 0xf2c14e, done: 0x7fb069, failed: 0xd9534f, cancelled: 0x8a8580 };
const HEX_R = 5.2;      // island radius
const HEAD_Y = 2.2;     // where a person's nameplate floats; what else floats there is stacked over it on screen
const CELL = 8.2;       // distance between island centres
const SKIN = [0xf1c9a5, 0xe0ac7e, 0xc68642, 0x8d5524, 0xffdbb4];
const HAIR = [0x2b1b12, 0x4a2c17, 0x8c5a2b, 0xd8b26a, 0x1a1a1a, 0xb55239];

const DAYTIMES = {
  morning: { sky: 0xf7e6cf, sun: 0xffe2b8, sunI: 2.2, amb: 0xfff3e0, ambI: 1.1, water: 0x7fc4c9, fog: 0xf7e6cf, lamps: 0.2 },
  day:     { sky: 0xdff1f5, sun: 0xffffff, sunI: 2.6, amb: 0xffffff, ambI: 1.2, water: 0x5ab7c2, fog: 0xdff1f5, lamps: 0 },
  evening: { sky: 0xf4c7a1, sun: 0xffb070, sunI: 1.8, amb: 0xffd9c0, ambI: 0.9, water: 0x4f8fa3, fog: 0xf4c7a1, lamps: 0.8 },
  night:   { sky: 0x1b2238, sun: 0x9fb3ff, sunI: 0.6, amb: 0x6a76a8, ambI: 0.5, water: 0x1f3a52, fog: 0x1b2238, lamps: 1.6 },
};

// Axial hex coordinates for a spiral around the centre; the centre (0,0) is HQ.
function spiral(n) {
  const out = [];
  const dirs = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  for (let ring = 1; out.length < n; ring++) {
    let q = -ring, r = ring; // start at the "south-west" corner
    for (let side = 0; side < 6 && out.length < n; side++)
      for (let step = 0; step < ring && out.length < n; step++) {
        out.push([q, r]);
        q += dirs[side][0]; r += dirs[side][1];
      }
  }
  return out;
}
const axialToWorld = ([q, r]) => new THREE.Vector3(CELL * Math.sqrt(3) * (q + r / 2), 0, CELL * 1.5 * r);

function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}

function labelSprite(text, { color = "#1f1d1a", bg = "rgba(255,255,255,0.92)", dot } = {}) {
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d");
  const font = "600 28px system-ui, sans-serif";
  ctx.font = font;
  const w = Math.ceil(ctx.measureText(text).width) + 36 + (dot ? 26 : 0), h = 44;
  c.width = w * 2; c.height = h * 2; ctx.scale(2, 2);
  ctx.fillStyle = bg;
  ctx.beginPath(); ctx.roundRect(0, 0, w, h, 12); ctx.fill();
  let x = 18;
  if (dot) { ctx.fillStyle = dot; ctx.beginPath(); ctx.arc(x, h / 2, 7, 0, Math.PI * 2); ctx.fill(); x += 26; }
  ctx.fillStyle = color; ctx.font = font; ctx.textBaseline = "middle"; ctx.fillText(text, x, h / 2);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  sp.scale.set(w / 2000, h / 2000, 1); // constant size on screen
  sp.renderOrder = 10;
  return sp;
}

function box(w, h, d, color, opts = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts }));
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

/** A label's canvas is drawn once, so new text means a new sprite in the old one's place. */
function relabel(parent, old, text, opts) {
  if (old.userData.text === text) return old;
  const sp = labelSprite(text, opts);
  sp.position.copy(old.position); sp.visible = old.visible; sp.userData = { ...old.userData, text };
  parent.remove(old); old.material.map.dispose(); old.material.dispose();
  parent.add(sp);
  return sp;
}

// ---- what floats over a head ---------------------------------------------------------------
// A speech bubble with a tail. Each look is drawn once and shared by everyone who shows it.
const BUBBLE_H = 52;
const bubbleLooks = new Map();
function bubbleLook(key, w, fill, stroke, draw) {
  if (bubbleLooks.has(key)) return bubbleLooks.get(key);
  const c = document.createElement("canvas");
  c.width = w * 2; c.height = BUBBLE_H * 2;
  const ctx = c.getContext("2d"); ctx.scale(2, 2);
  ctx.beginPath(); ctx.roundRect(2, 2, w - 4, 38, 14);
  ctx.moveTo(w / 2 - 8, 39); ctx.lineTo(w / 2, 50); ctx.lineTo(w / 2 + 8, 39);
  ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
  ctx.fillStyle = fill; ctx.fillRect(w / 2 - 7, 36, 14, 4); // the tail joins the bubble without a line across it
  draw(ctx, w);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const look = { tex, w };
  bubbleLooks.set(key, look);
  return look;
}
/** "…" with one dot lifted: three frames make someone think. */
const thinkingLook = (i) => bubbleLook(`think${i}`, 68, "#ffffff", "rgba(31,29,26,0.28)", (ctx) => {
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = k === i ? "#1f1d1a" : "#bdb6aa";
    ctx.beginPath(); ctx.arc(20 + k * 14, k === i ? 18 : 21, 4.6, 0, Math.PI * 2); ctx.fill();
  }
});
/** Lines of writing, and how many replies there are when there is more than one. */
const replyLook = (n) => bubbleLook(`reply${badge(n)}`, n > 1 ? 78 : 54, "#d97757", "#ffffff", (ctx, w) => {
  ctx.fillStyle = "#ffffff";
  const x = n > 1 ? 14 : (w - 26) / 2;
  for (const [y, len] of [[12, 26], [19.5, 26], [27, 15]]) { ctx.beginPath(); ctx.roundRect(x, y, len, 3.6, 1.8); ctx.fill(); }
  if (n > 1) { ctx.font = "700 22px system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.textAlign = "center"; ctx.fillText(badge(n), 56, 21.5); }
});
function bubbleSprite(look) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: look.tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  sp.renderOrder = 12;
  sp.userData.size = [look.w / 1700, BUBBLE_H / 1700];
  sp.scale.set(...sp.userData.size, 1);
  return sp;
}
function wear(sp, look) {
  if (sp.material.map === look.tex) return;
  sp.material.map = look.tex;
  sp.userData.size = [look.w / 1700, BUBBLE_H / 1700];
}
const outBack = (k) => 1 + 2.7 * Math.pow(k - 1, 3) + 1.7 * Math.pow(k - 1, 2); // overshoots a little, then settles
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function createOffice(canvas, { onSelect, onTalk } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xdff1f5, 70, 160);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 400);
  camera.position.set(28, 30, 34);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.46;
  controls.minDistance = 12; controls.maxDistance = 120;
  controls.target.set(0, 0, 0);

  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(30, 50, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 1, far: 150 });
  scene.add(sun);
  const amb = new THREE.HemisphereLight(0xffffff, 0x8aa, 1.2);
  scene.add(amb);

  const water = new THREE.Mesh(new THREE.CircleGeometry(220, 64), new THREE.MeshStandardMaterial({ color: 0x5ab7c2, roughness: 0.6, metalness: 0.1 }));
  water.rotation.x = -Math.PI / 2; water.position.y = -0.3; water.receiveShadow = true;
  scene.add(water);

  const world = new THREE.Group(); scene.add(world);
  const islands = new Map();    // project -> { group, slots, next, buildings: Map(taskId -> mesh), centre }
  const people = new Map();     // employeeId -> { group, employee, target, t, status, bob }
  const arcs = new Map();       // taskId -> Line
  const carriers = [];          // { sprite, from, to, t }
  const lamps = [];             // emissive materials dimmed by daytime
  let showLines = true, showNames = true;
  let selected = null;

  // ---- islands -----------------------------------------------------------
  function islandSlots() {
    // 12 building slots on an inner ring, people stand near the centre.
    const slots = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + Math.PI / 12;
      slots.push(new THREE.Vector3(Math.cos(a) * HEX_R * 0.66, 0, Math.sin(a) * HEX_R * 0.66));
    }
    return slots;
  }

  function makeIsland(project, axial, isHq) {
    const group = new THREE.Group();
    const centre = axialToWorld(axial);
    group.position.copy(centre);
    const r = isHq ? HEX_R * 0.8 : HEX_R;
    const h = 1.2;
    const sideColor = isHq ? 0x9a7b5b : 0xb08968, topColor = isHq ? 0xcfd8c2 : [0x8fc07a, 0x9ccc86, 0x84b874][hash(project) % 3];
    const side = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.08, h, 6), new THREE.MeshStandardMaterial({ color: sideColor, roughness: 1 }));
    side.position.y = -h / 2 + 0.01; side.receiveShadow = true; side.castShadow = true;
    const top = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.98, r, 0.3, 6), new THREE.MeshStandardMaterial({ color: topColor, roughness: 1 }));
    top.position.y = 0.15; top.receiveShadow = true;
    top.userData = { project };
    group.add(side, top);
    // a few trees / rocks from the project hash, for variety
    const seed = hash(project);
    for (let i = 0; i < (isHq ? 2 : 4); i++) {
      const a = ((seed >> (i * 3)) % 360) * (Math.PI / 180), d = r * 0.86;
      const tree = new THREE.Group();
      const trunk = box(0.25, 0.7, 0.25, 0x7a5230); trunk.position.y = 0.35;
      const crown = box(0.9, 0.9, 0.9, [0x5f9e4f, 0x76b05f, 0x4e8a44][(seed >> i) % 3]); crown.position.y = 1.1;
      tree.add(trunk, crown); tree.position.set(Math.cos(a) * d, 0.3, Math.sin(a) * d);
      group.add(tree);
    }
    if (isHq) {
      // headquarters: a small tower with a flag
      const tower = box(1.4, 2.6, 1.4, 0xf3ede2); tower.position.set(0, 1.6, -1.8);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(1.2, 0.9, 4), new THREE.MeshStandardMaterial({ color: 0xd9534f })); roof.position.set(0, 3.35, -1.8); roof.rotation.y = Math.PI / 4; roof.castShadow = true;
      const pole = box(0.08, 1.4, 0.08, 0x333); pole.position.set(0.5, 4.4, -1.8);
      const flag = box(0.7, 0.4, 0.04, 0xd97757); flag.position.set(0.9, 4.9, -1.8);
      group.add(tower, roof, pole, flag);
    }
    const title = isHq ? "HQ" : project.split("/").filter(Boolean).pop() || project;
    const label = labelSprite(title, { bg: "rgba(255,250,240,0.9)" });
    label.position.set(0, -0.2, r * 0.95); label.userData = { nameplate: true, text: title }; label.visible = showNames;
    group.add(label);
    world.add(group);
    const island = { group, centre, slots: islandSlots(), buildings: new Map(), project, isHq, bob: seed % 100, title, label };
    islands.set(project, island);
    return island;
  }

  // ---- buildings (tasks) ---------------------------------------------------
  function makeBuilding(task, island) {
    const used = new Set([...island.buildings.values()].map((b) => b.userData.slot));
    const slot = island.slots.findIndex((_, i) => !used.has(i));
    if (slot < 0) return null;
    const g = new THREE.Group();
    const seed = hash(task.id);
    const h = 0.9 + (seed % 5) * 0.25;
    const body = box(1.1, h, 1.1, STATUS_BUILDING[task.status] ?? 0xcccccc);
    body.position.y = 0.3 + h / 2;
    const roof = box(1.25, 0.18, 1.25, 0x5a4a3f); roof.position.y = 0.3 + h + 0.09;
    const win = new THREE.Mesh(new THREE.PlaneGeometry(0.35, 0.3), new THREE.MeshStandardMaterial({ color: 0xfff1b8, emissive: 0xffd36b, emissiveIntensity: 0 }));
    win.position.set(0, 0.3 + h * 0.55, 0.56); lamps.push(win.material);
    g.add(body, roof, win);
    g.position.copy(island.slots[slot]);
    g.userData = { taskId: task.id, slot, body, task };
    island.group.add(g);
    island.buildings.set(task.id, g);
    return g;
  }

  function styleBuilding(g, task) {
    g.userData.task = task;
    const m = g.userData.body.material;
    m.color.set(STATUS_BUILDING[task.status] ?? 0xcccccc);
    m.transparent = task.status === "queued"; m.opacity = task.status === "queued" ? 0.55 : 1;
    m.emissive.set(task.status === "running" ? 0xf2c14e : 0x000000);
  }

  // ---- people --------------------------------------------------------------
  function makePerson(e) {
    const g = new THREE.Group();
    const seed = e.seed ?? hash(e.id);
    const skin = SKIN[seed % SKIN.length], hair = HAIR[(seed >> 3) % HAIR.length];
    const vendor = VENDOR[e.platform] ?? 0x888888;
    const legL = box(0.22, 0.5, 0.22, 0x3a3a46); legL.position.set(-0.14, 0.25, 0);
    const legR = box(0.22, 0.5, 0.22, 0x3a3a46); legR.position.set(0.14, 0.25, 0);
    const body = box(0.62, 0.7, 0.38, vendor); body.position.y = 0.85;
    // the head is one group, so that it can look down at the work
    const head = new THREE.Group(); head.position.y = 1.45;
    const skull = box(0.5, 0.5, 0.5, skin);
    const hairTop = box(0.54, 0.16, 0.54, hair); hairTop.position.y = 0.29;
    const eyeL = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.09), new THREE.MeshBasicMaterial({ color: 0x1a1a1a })); eyeL.position.set(-0.11, 0.03, 0.251);
    const eyeR = new THREE.Mesh(eyeL.geometry, new THREE.MeshBasicMaterial({ color: 0x1a1a1a })); eyeR.position.set(0.11, 0.03, 0.251);
    head.add(skull, hairTop, eyeL, eyeR);
    if (e.gender === "f") { const hairBack = box(0.54, 0.5, 0.16, hair); hairBack.position.set(0, 0, -0.26); head.add(hairBack); }
    // an arm hangs from the shoulder and turns around it
    const arm = (x) => {
      const pivot = new THREE.Group(); pivot.position.set(x, 1.17, 0);
      const sleeve = box(0.16, 0.42, 0.2, vendor); sleeve.position.y = -0.2;
      const hand = box(0.15, 0.14, 0.18, skin); hand.position.y = -0.48;
      pivot.add(sleeve, hand);
      return pivot;
    };
    const armL = arm(-0.4), armR = arm(0.4);
    g.add(legL, legR, body, head, armL, armR);
    if (e.role === "manager") { const badge = box(0.16, 0.16, 0.06, 0xffd36b); badge.position.set(-0.18, 1.0, 0.21); g.add(badge); }
    const parts = [];
    g.traverse((o) => { if (o.isMesh) parts.push(o); }); // the figure itself: what fades when they are away

    // a standing desk with a laptop, there only while they work
    const desk = new THREE.Group();
    const stand = box(0.78, 0.8, 0.44, 0xd9c8a9); stand.position.y = 0.4;
    const keys = box(0.46, 0.03, 0.3, 0x3a3a46); keys.position.y = 0.815;
    const lid = box(0.46, 0.3, 0.03, 0x3a3a46); lid.position.set(0, 0.96, 0.16); lid.rotation.x = 0.22;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.24), new THREE.MeshBasicMaterial({ color: 0xcfe9ff })); screen.position.set(0, 0.96, 0.142); screen.rotation.set(0.22, Math.PI, 0);
    const logo = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.1), new THREE.MeshBasicMaterial({ color: e.platform === "codex" ? 0xf3ede2 : vendor })); logo.position.set(0, 0.97, 0.18); logo.rotation.x = 0.22;
    desk.add(stand, keys, lid, screen, logo);
    desk.position.z = 0.56; desk.visible = false;
    g.add(desk);

    const title = (e.role === "manager" ? "★ " : "") + e.name, dot = "#" + vendor.toString(16).padStart(6, "0");
    const plate = labelSprite(title, { dot });
    plate.position.y = HEAD_Y; plate.userData = { nameplate: true, text: title }; plate.visible = showNames;
    // Over the plate, stacked on screen (see the frame loop) however far the camera is:
    // "!" (waiting for you) or "…" (working), and the speech bubble of a reply not opened yet.
    const mark = labelSprite("!", { color: "#fff", bg: "#dc2626" }); mark.visible = false; mark.renderOrder = 11;
    const dots = bubbleSprite(thinkingLook(0)); dots.visible = false;
    const bubble = bubbleSprite(replyLook(1)); bubble.visible = false;
    for (const sp of [mark, dots, bubble]) { sp.position.y = HEAD_Y; sp.userData.over = e.id; }
    g.add(plate, mark, dots, bubble);
    g.traverse((o) => { if (o.isMesh) o.userData.employeeId = e.id; });
    g.userData = { employeeId: e.id, parts };
    world.add(g);
    const p = { group: g, employee: e, target: new THREE.Vector3(), status: e.status, phase: seed % 7, mark, dots, bubble, title, dot, plate, head, armL, armR, desk, atDesk: 0, unread: 0, pop: 1 };
    people.set(e.id, p);
    return p;
  }

  function meetingSpot(k) {
    // a half-circle in front of the manager at HQ
    const a = Math.PI * 0.25 + (k / 4) * Math.PI * 0.5;
    return hq.centre.clone().add(new THREE.Vector3(Math.cos(a) * 2.6, 0, 1.2 + Math.sin(a) * 1.6));
  }
  function standingSpot(island, index, count) {
    if (index < 0) return island.centre.clone().add(new THREE.Vector3(0, 0, 0.6)); // the manager, in front of HQ
    const a = (index / Math.max(count, 1)) * Math.PI * 2 + 0.8, d = count === 1 ? 0 : HEX_R * 0.3;
    return island.centre.clone().add(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d));
  }

  // ---- arcs ----------------------------------------------------------------
  function arcCurve(a, b) {
    const mid = a.clone().add(b).multiplyScalar(0.5); mid.y = 3 + a.distanceTo(b) * 0.18;
    return new THREE.QuadraticBezierCurve3(a.clone().setY(1.2), mid, b.clone().setY(1.2));
  }
  function makeArc(from, to, color) {
    const pts = arcCurve(from, to).getPoints(32);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineDashedMaterial({ color, dashSize: 0.6, gapSize: 0.35, transparent: true, opacity: 0.9 }));
    line.computeLineDistances();
    world.add(line);
    return line;
  }

  // ---- reconcile -------------------------------------------------------------
  let hq, fittedFor = -1;
  function fit() {
    // frame every island: distance grows with the spread of the archipelago
    const centroid = new THREE.Vector3();
    for (const isl of islands.values()) centroid.add(isl.centre);
    centroid.divideScalar(Math.max(islands.size, 1));
    let maxR = HEX_R;
    for (const isl of islands.values()) maxR = Math.max(maxR, isl.centre.distanceTo(centroid) + HEX_R);
    const dist = maxR * 2.0 + 10;
    camFrom = camera.position.clone().sub(controls.target);
    camTo = new THREE.Vector3(0.55, 0.62, 0.75).normalize().multiplyScalar(dist);
    camT = 0; flyTarget = centroid;
  }
  function update(state) {
    const employees = [...state.employees.values()], tasks = [...state.tasks.values()];
    if (!hq) hq = makeIsland("__hq__", [0, 0], true);
    // projects, in order of first appearance
    const projects = [];
    for (const e of employees) if (e.role !== "manager" && !projects.includes(e.cwd)) projects.push(e.cwd);
    const coords = spiral(projects.length);
    projects.forEach((p, i) => { if (!islands.has(p)) makeIsland(p, coords[i], false); });
    for (const [p, isl] of islands) if (!isl.isHq && !projects.includes(p)) { world.remove(isl.group); islands.delete(p); }
    if (islands.size !== fittedFor) { fittedFor = islands.size; fit(); }

    // people
    const perIsland = new Map();
    for (const e of employees) if (e.role !== "manager") perIsland.set(e.cwd, (perIsland.get(e.cwd) ?? 0) + 1);
    const placed = new Map();
    for (const e of employees) {
      const p = people.get(e.id) ?? makePerson(e);
      p.employee = e;
      const island = e.role === "manager" ? hq : islands.get(e.cwd);
      const n = placed.get(e.cwd) ?? 0; placed.set(e.cwd, n + 1);
      if (e.meetingId) { const k = placed.get("__meeting__") ?? 0; placed.set("__meeting__", k + 1); p.target.copy(meetingSpot(k)); }
      else p.target.copy(e.role === "manager" ? standingSpot(hq, -1) : standingSpot(island, n, perIsland.get(e.cwd)));
      if (!p.placed) { p.group.position.copy(p.target); p.placed = true; }
      if (p.status !== e.status) { p.status = e.status; applyStatus(p); }
      p.mark.visible = e.status === "waiting";
      p.dots.visible = e.status === "working";
      // a reply the user has not opened: the bubble pops up, and again when another one comes
      const unread = state.talk?.unread(e.id) ?? 0;
      if (unread > p.unread) p.pop = 0;
      p.unread = unread;
      p.bubble.visible = unread > 0;
      if (unread > 0) wear(p.bubble, replyLook(unread));
    }
    for (const [id, p] of people) if (!employees.some((e) => e.id === id)) { world.remove(p.group); people.delete(id); }

    // what each person and each team (island) has spent, after the name on their plate
    const spend = state.spend ?? new Map();
    for (const [id, p] of people) { const a = amount(spend.get(id)); p.plate = relabel(p.group, p.plate, p.title + (a ? `  ${a}` : ""), { dot: p.dot }); }
    for (const isl of islands.values()) {
      const a = amount(total(isl.isHq ? [...spend.values()].filter((s) => s.role === "manager") : teamRows(spend, isl.project)));
      isl.label = relabel(isl.group, isl.label, isl.title + (a ? `  ${a}` : ""), { bg: "rgba(255,250,240,0.9)" });
    }

    // buildings: the latest 12 tasks per island (instructions and reports to the manager are not buildings)
    const byIsland = new Map();
    for (const t of tasks) {
      const owner = employees.find((e) => e.id === t.assigneeId);
      if (!owner || owner.role === "manager") continue;
      const isl = islands.get(owner.cwd); if (!isl) continue;
      (byIsland.get(isl) ?? byIsland.set(isl, []).get(isl)).push(t);
    }
    for (const isl of islands.values()) {
      const keep = (byIsland.get(isl) ?? []).sort((a, b) => a.createdAt - b.createdAt).slice(-12);
      for (const [id, g] of isl.buildings) if (!keep.some((t) => t.id === id)) { isl.group.remove(g); isl.buildings.delete(id); }
      for (const t of keep) { const g = isl.buildings.get(t.id) ?? makeBuilding(t, isl); if (g) styleBuilding(g, t); }
    }

    // arcs for open tasks created by an agent
    const open = tasks.filter((t) => (t.status === "queued" || t.status === "running") && people.has(t.createdBy) && people.has(t.assigneeId));
    for (const [id, line] of arcs) if (!open.some((t) => t.id === id)) { world.remove(line); arcs.delete(id); }
    for (const t of open) if (!arcs.has(t.id)) arcs.set(t.id, makeArc(people.get(t.createdBy).target, people.get(t.assigneeId).target, VENDOR[people.get(t.createdBy).employee.platform]));
    for (const line of arcs.values()) line.visible = showLines;
  }

  function applyStatus(p) {
    const faded = p.status === "offline" || p.status === "error" || p.status === "starting";
    for (const part of p.group.userData.parts) { part.material.transparent = faded; part.material.opacity = faded ? 0.45 : 1; }
  }

  /** A task card travels from one employee to another (assign_task / send_message). */
  function carry(fromId, toId) {
    const a = people.get(fromId), b = people.get(toId);
    if (!a || !b) return;
    const sprite = labelSprite("✉", { bg: "#fff", color: "#1f1d1a" });
    sprite.scale.multiplyScalar(0.8);
    world.add(sprite);
    carriers.push({ sprite, curve: arcCurve(a.group.position, b.group.position), t: 0 });
  }

  // ---- picking -------------------------------------------------------------
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let downAt = null, hover = null;
  // the raycaster does not care what is hidden; a desk that is put away must not be clickable
  const solid = (h) => h.object.isMesh && h.object.parent.visible;
  const floating = () => [...people.values()].flatMap((p) => [p.bubble, p.dots, p.mark].filter((sp) => sp.visible));
  canvas.addEventListener("pointermove", (ev) => { hover = ev.buttons ? null : [ev.clientX, ev.clientY]; });
  canvas.addEventListener("pointerleave", () => { hover = null; canvas.style.cursor = ""; });
  /** A hand over what can be opened: a bubble, a person, a building. */
  function point() {
    const r = canvas.getBoundingClientRect();
    ndc.set(((hover[0] - r.left) / r.width) * 2 - 1, -((hover[1] - r.top) / r.height) * 2 + 1);
    hover = null;
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(floating(), false)[0] ?? ray.intersectObjects(world.children, true).find(solid);
    canvas.style.cursor = hit && (hit.object.userData.over || hit.object.userData.employeeId || hit.object.parent?.userData.taskId) ? "pointer" : "";
  }
  canvas.addEventListener("pointerdown", (ev) => { downAt = [ev.clientX, ev.clientY]; });
  canvas.addEventListener("pointerup", (ev) => {
    if (!downAt || Math.hypot(ev.clientX - downAt[0], ev.clientY - downAt[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    // what floats over a head is drawn over everything, so it is also hit before everything
    const over = ray.intersectObjects(floating(), false)[0]?.object;
    if (over) {
      select({ type: "employee", id: over.userData.over });
      if (over !== people.get(over.userData.over)?.mark) onTalk?.(over.userData.over);
      return;
    }
    const hit = ray.intersectObjects(world.children, true).find(solid);
    if (!hit) return select(null);
    let o = hit.object;
    while (o && !(o.userData.employeeId || o.userData.taskId || o.userData.project)) o = o.parent;
    if (!o) return select(null);
    if (o.userData.employeeId) select({ type: "employee", id: o.userData.employeeId });
    else if (o.userData.taskId) select({ type: "task", id: o.userData.taskId });
    else select({ type: "project", id: o.userData.project });
  });

  function select(sel) {
    selected = sel;
    onSelect?.(sel);
  }

  function focus(sel) {
    let pos;
    if (sel?.type === "employee") pos = people.get(sel.id)?.group.position;
    else if (sel?.type === "project") pos = islands.get(sel.id)?.centre;
    else if (sel?.type === "task") for (const isl of islands.values()) { const g = isl.buildings.get(sel.id); if (g) pos = g.getWorldPosition(new THREE.Vector3()); }
    if (pos) flyTarget = pos.clone();
  }

  // ---- daytime / toggles ---------------------------------------------------
  let flyTarget = null, birds = false;
  function setDaytime(name) {
    const d = DAYTIMES[name] ?? DAYTIMES.day;
    scene.background = new THREE.Color(d.sky); scene.fog.color.set(d.fog);
    sun.color.set(d.sun); sun.intensity = d.sunI; amb.color.set(d.amb); amb.intensity = d.ambI;
    water.material.color.set(d.water);
    for (const m of lamps) m.emissiveIntensity = d.lamps;
  }
  function toggleLines(on) { showLines = on; for (const l of arcs.values()) l.visible = on; }
  function toggleNames(on) { showNames = on; world.traverse((o) => { if (o.userData.nameplate) o.visible = on; }); }
  function birdsEye(on) {
    birds = on;
    const dist = camera.position.distanceTo(controls.target);
    const to = on ? new THREE.Vector3(0.01, dist, 0.01) : new THREE.Vector3(0.6, 0.66, 0.75).normalize().multiplyScalar(dist);
    camFrom = camera.position.clone().sub(controls.target); camTo = to; camT = 0;
  }
  let camFrom = null, camTo = null, camT = 1;

  /**
   * Keep an HTML element (a speech balloon) by one person's head while the camera and the
   * person move. `pin(el, null)` lets go. The element is placed with a transform from the
   * stage's top left corner: over the head where there is room, else beside the person
   * (class `east` or `west`), and `--tail` says where along that edge the person is.
   */
  let pinned = null;
  function pin(el, id) { pinned = id ? { el, id } : null; }
  const at = new THREE.Vector3();
  function placePinned() {
    const p = people.get(pinned.id);
    if (!p) return;
    at.copy(p.group.position).setY(HEAD_Y).project(camera);
    const W = canvas.clientWidth, H = canvas.clientHeight, { el } = pinned;
    const x = (at.x * 0.5 + 0.5) * W, y = (-at.y * 0.5 + 0.5) * H;
    const w = el.offsetWidth, h = el.offsetHeight, edge = 8;
    // how far to the side clears the nameplate: a sprite of constant size is scale × projection wide
    const reach = 16 + (showNames ? p.plate.scale.x * camera.projectionMatrix.elements[5] * H / 4 : 24);
    const maxLeft = Math.max(edge, W - w - edge), maxTop = Math.max(edge, H - h - edge);
    let left = clamp(x - w / 2, edge, maxLeft), top = y - 38 - h, side = "", tail = x - left, along = w;
    if (top < edge) {
      // beside them, on the side with more room, level with the body rather than the nameplate
      const east = x + reach + w <= W - edge, west = x - reach - w >= edge;
      top = clamp(y + 30 - h / 2, edge, maxTop); tail = y + 30 - top; along = h;
      if (east || west) { side = east ? "east" : "west"; left = east ? x + reach : x - reach - w; }
    }
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    el.style.setProperty("--tail", `${Math.round(clamp(tail, 20, along - 20))}px`);
    el.classList.toggle("east", side === "east"); el.classList.toggle("west", side === "west");
    // no tail when it could not be put next to them at all (a narrow window, or the person is off screen or behind the camera)
    el.classList.toggle("adrift", at.z > 1 || tail < 0 || tail > along || (!side && top !== y - 38 - h));
  }

  // ---- loop ----------------------------------------------------------------
  const clock = new THREE.Clock();
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== w * renderer.getPixelRatio() || canvas.height !== h * renderer.getPixelRatio()) {
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
    }
  }
  function frame() {
    requestAnimationFrame(frame);
    resize();
    const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
    for (const isl of islands.values()) isl.group.position.y = Math.sin(t * 0.6 + isl.bob) * 0.06;
    const ease = Math.min(1, dt * 12);
    const think = thinkingLook(Math.floor(t * 3.2) % 3);
    for (const p of people.values()) {
      const g = p.group;
      const d = p.target.clone().sub(g.position); d.y = 0;
      const walking = d.length() > 0.05, working = p.status === "working" && !walking;
      if (walking) { g.position.add(d.clampLength(0, dt * 4)); g.rotation.y = Math.atan2(d.x, d.z); g.position.y = Math.abs(Math.sin(t * 10)) * 0.12; }
      else g.position.y = 0;

      // the body says what they are doing: typing at a desk, a hand up for you, arms swinging on the way
      let la = Math.sin(t * 1.4 + p.phase) * 0.04, ra = -la, spread = 0, nod = 0, wave = 0;
      if (walking) { la = Math.sin(t * 10) * 0.7; ra = -la; }
      else if (working) { la = -1.02 + Math.sin(t * 17 + p.phase) * 0.13; ra = -1.02 + Math.sin(t * 17 + p.phase + 2.1) * 0.13; spread = 0.3; nod = 0.2 + Math.sin(t * 1.3 + p.phase) * 0.05; }
      else if (p.status === "waiting") { ra = -2.75; wave = Math.sin(t * 7) * 0.28; }
      p.armL.rotation.x += (la - p.armL.rotation.x) * ease; p.armR.rotation.x += (ra - p.armR.rotation.x) * ease;
      p.armL.rotation.z += (spread - p.armL.rotation.z) * ease; p.armR.rotation.z += (wave - spread - p.armR.rotation.z) * ease;
      p.head.rotation.x += (nod - p.head.rotation.x) * ease;
      p.atDesk = clamp(p.atDesk + (working ? dt : -dt) * 4, 0, 1);
      p.desk.visible = p.atDesk > 0.01;
      if (p.desk.visible) p.desk.scale.setScalar(Math.max(0.01, outBack(p.atDesk)));

      // Over the head, one on top of the other: the nameplate, then "!" or "…", then the reply
      // bubble. All of them hang from the same point; `center` moves each up by what is under it.
      const plateH = p.plate.scale.y, gap = plateH * 0.16;
      let floor = showNames ? plateH / 2 + gap : -plateH / 2; // where the next one's lower edge goes
      const lift = (sp, bob = 0, grow = 1) => {
        const h = sp.userData.size?.[1] ?? sp.scale.y;
        if (sp.userData.size) sp.scale.set(sp.userData.size[0] * grow, h * grow, 1);
        sp.center.y = 0.5 - (floor + h / 2) / (h * grow) + bob;
        floor += h + gap;
      };
      if (p.mark.visible) lift(p.mark, Math.sin(t * 5) * 0.14);
      if (p.dots.visible) { wear(p.dots, think); lift(p.dots); }
      if (p.bubble.visible) { p.pop = Math.min(1, p.pop + dt * 3); lift(p.bubble, Math.sin(t * 2.4 + p.phase) * 0.07, Math.max(0.01, outBack(p.pop))); }
    }
    for (let i = carriers.length - 1; i >= 0; i--) {
      const c = carriers[i]; c.t += dt / 1.4;
      if (c.t >= 1) { world.remove(c.sprite); carriers.splice(i, 1); continue; }
      c.sprite.position.copy(c.curve.getPoint(c.t));
    }
    for (const line of arcs.values()) line.material.dashOffset = -t * 1.5;
    if (flyTarget) { controls.target.lerp(flyTarget, 0.08); camera.position.add(flyTarget.clone().sub(controls.target).multiplyScalar(0.08)); if (controls.target.distanceTo(flyTarget) < 0.05) flyTarget = null; }
    if (camT < 1 && camFrom && camTo) { camT = Math.min(1, camT + dt * 1.5); const k = 1 - Math.pow(1 - camT, 3); camera.position.copy(controls.target).add(camFrom.clone().lerp(camTo, k)); }
    controls.update();
    renderer.render(scene, camera);
    if (hover) point();
    if (pinned) placePinned();
  }
  setDaytime("day");
  frame();

  return { update, carry, focus, pin, setDaytime, toggleLines, toggleNames, birdsEye };
}
