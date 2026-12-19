// Low-poly city at night for the dispatch page, grown from the morning's scene (public/sim/game/world.js).
// Streets, buildings and movement are a stylised picture. Names, stock and jobs are the ones passed in.
import * as THREE from "three";
import { mergeGeometries } from "./vendor/BufferGeometryUtils.js";
import { OrbitControls } from "./vendor/OrbitControls.js";

// ---------- traffic: plain numbers, no three.js ----------
export const NX = 8, NZ = 6;                // crossings
const PITCH = 24, ROAD_HALF = 4.2;          // distance between crossings, half the street width
const CROSS = 5, LEG = PITCH - 2 * CROSS;   // a street is [crossing | LEG of straight lane | crossing]
const LANE = 1.15, CURB = 3.1;              // distance from the centre line: driving, parked
const STORE_X = 3.7;                        // two stores per block front, left and right of the middle
const DEPOT = { bx: 0, bz: NZ - 2 };
const PARKS = new Set(["3,1", "5,3", "1,2"]);

const nodeX = (n) => ((n % NX) - (NX - 1) / 2) * PITCH;
const nodeZ = (n) => (Math.floor(n / NX) - (NZ - 1) / 2) * PITCH;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x) => { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); };

const NEIGHBOURS = Array.from({ length: NX * NZ }, (_, n) => {
  const i = n % NX, j = Math.floor(n / NX), out = [];
  if (i > 0) out.push(n - 1);
  if (i < NX - 1) out.push(n + 1);
  if (j > 0) out.push(n - NX);
  if (j < NZ - 1) out.push(n + NX);
  return out;
});
const LEGS = NEIGHBOURS.flatMap((list, a) => list.map((b) => [a, b]));

export const STORES = [];
for (let bz = 0; bz < NZ - 1; bz++) for (let bx = 0; bx < NX - 1; bx++) {
  if (PARKS.has(`${bx},${bz}`) || (bx === DEPOT.bx && bz === DEPOT.bz)) continue;
  for (const side of [-STORE_X, STORE_X]) STORES.push({ bx, bz, side });
}

function hash(text) { // FNV-1a
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

const jobOrder = (a, b) => a.id.localeCompare(b.id);

// customerId -> index in STORES. Starts from the id; a taken store passes to the next free one in job order,
// signed jobs included, so a reload gives the same answer.
export function assignStores(jobs) {
  const stores = new Map(), taken = new Set();
  for (const job of [...jobs].sort(jobOrder)) {
    const id = job.plan.customer.id;
    if (stores.has(id)) continue;
    let k = hash(id) % STORES.length;
    // shortcut: with more customers than stores two of them share a building
    if (taken.size < STORES.length) while (taken.has(k)) k = (k + 1) % STORES.length;
    taken.add(k);
    stores.set(id, k);
  }
  return stores;
}

// The job a technician's van belongs to now: the next visit by appointment, else the last one until it is signed.
export function currentJob(jobs, technicianId) {
  const mine = jobs.filter((j) => j.appointment?.technicianId === technicianId)
    .sort((a, b) => a.appointment.date.localeCompare(b.appointment.date) || a.appointment.slot.localeCompare(b.appointment.slot) || jobOrder(a, b));
  const next = mine.find((j) => j.status === "scheduled") || mine.at(-1);
  return next && next.status !== "signed" ? next : null;
}

// Where to stop for a store. The first technician parks at the door, a second one across the street.
function stopAt(storeIndex, across) {
  const { bx, bz, side } = STORES[storeIndex], west = (bz + 1) * NX + bx, east = west + 1;
  return across
    ? { key: `${storeIndex}b`, a: west, b: east, stop: PITCH / 2 + side - CROSS }
    : { key: `${storeIndex}a`, a: east, b: west, stop: PITCH / 2 - side - CROSS };
}

// Crossings to pass after `b` so that the last street driven is c -> d. No U-turns.
export function route(a, b, c, d) {
  const key = (x, y) => x * 1000 + y, from = new Map([[key(a, b), null]]);
  let queue = [[a, b]];
  while (queue.length) {
    const nextQueue = [];
    for (const [x, y] of queue) for (const n of NEIGHBOURS[y]) {
      if (n === x) continue;
      if (y === c && n === d) {
        const path = [n];
        for (let at = key(x, y); from.get(at) !== null; at = from.get(at)) path.unshift(at % 1000);
        return path;
      }
      if (!from.has(key(y, n))) { from.set(key(y, n), key(x, y)); nextQueue.push([y, n]); }
    }
    queue = nextQueue;
  }
  return [];
}

function lanePoint(a, b, s, lat) {
  const dx = Math.sign(nodeX(b) - nodeX(a)), dz = Math.sign(nodeZ(b) - nodeZ(a));
  return { x: nodeX(a) + dx * (CROSS + s) - dz * lat, z: nodeZ(a) + dz * (CROSS + s) + dx * lat, dx, dz };
}
function turnPath(a, b, c, lat) {
  const p = lanePoint(a, b, LEG, lat), q = lanePoint(b, c, 0, LANE);
  const straight = p.dx === q.dx && p.dz === q.dz;
  const m = straight ? { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 } : p.dx ? { x: q.x, z: p.z } : { x: p.x, z: q.z };
  const at = (u) => ({ x: (1 - u) ** 2 * p.x + 2 * u * (1 - u) * m.x + u * u * q.x, z: (1 - u) ** 2 * p.z + 2 * u * (1 - u) * m.z + u * u * q.z });
  const way = (u) => ({ x: (1 - u) * (m.x - p.x) + u * (q.x - m.x), z: (1 - u) * (m.z - p.z) + u * (q.z - m.z) });
  const reach = (Math.hypot(m.x - p.x, m.z - p.z) + Math.hypot(q.x - m.x, q.z - m.z)) / 2;
  return { node: b, from: a, u: 0, straight, at, way, length: reach * (straight ? 2 : 1.62), points: [0, 0.2, 0.4, 0.6, 0.8, 1].map(at) };
}

export function createTraffic(random = Math.random) {
  const vans = new Map();

  function pose(v, dt) {
    let wayX, wayZ;
    if (v.turn) {
      const p = v.turn.at(v.turn.u), w = v.turn.way(v.turn.u);
      v.x = p.x; v.z = p.z; wayX = w.x; wayZ = w.z;
    } else {
      const p = lanePoint(v.a, v.b, v.s, v.lat);
      v.x = p.x; v.z = p.z;
      const drift = v.parked ? 0 : v.drift; // steering towards or away from the kerb
      wayX = p.dx - p.dz * drift; wayZ = p.dz + p.dx * drift;
    }
    const n = Math.hypot(wayX, wayZ) || 1;
    v.hx = wayX / n; v.hz = wayZ / n;
    const yaw = Math.atan2(-v.hz, v.hx);
    const off = Math.atan2(Math.sin(yaw - v.yaw), Math.cos(yaw - v.yaw));
    v.yaw += dt ? off * (1 - Math.exp(-12 * dt)) : off;
  }

  function add(id) {
    let k = hash(id) % LEGS.length;
    const busy = new Set([...vans.values()].filter((v) => !v.parked).map((v) => `${v.a},${v.b}`));
    if (busy.size < LEGS.length) while (busy.has(LEGS[k].join())) k = (k + 1) % LEGS.length;
    const [a, b] = LEGS[k];
    const v = { id, a, b, s: 1 + (hash(id + "s") % 100) / 100 * (LEG - 4), lat: LANE, drift: 0, yaw: 0, speed: 0, cruise: 5.5 + (hash(id + "v") % 100) / 60, path: [], wander: null, turn: null, goal: null, parked: false, merging: false, waited: 0, pushy: 0, travelled: 0 };
    vans.set(id, v);
    pose(v, 0);
    return v;
  }

  function send(v, goal, instant) {
    if ((goal?.key ?? null) === (v.goal?.key ?? null)) return;
    v.goal = goal;
    if (goal && instant) {
      Object.assign(v, { a: goal.a, b: goal.b, s: goal.stop, lat: CURB, turn: null, path: [], wander: null, parked: true, merging: false, speed: 0 });
      return pose(v, 0);
    }
    if (v.parked) v.merging = true;
    v.parked = false;
    v.waited = 0;
    const straightOn = goal && goal.a === v.a && goal.b === v.b && goal.stop - v.s > 3;
    v.path = goal && !straightOn ? route(v.a, v.b, goal.a, goal.b) : [];
  }

  const nextNode = (v) => {
    if (v.path.length) return v.path[0];
    if (v.wander === null || !NEIGHBOURS[v.b].includes(v.wander) || v.wander === v.a) {
      const options = NEIGHBOURS[v.b].filter((n) => n !== v.a);
      v.wander = options[Math.floor(random() * options.length)];
    }
    return v.wander;
  };
  const vanAhead = (v) => {
    for (const o of vans.values()) {
      if (o === v || o.parked || o.merging) continue;
      const x = o.x - v.x, z = o.z - v.z, d = Math.hypot(x, z);
      if (d < 6.2 && x * v.hx + z * v.hz > 0.86 * d && o.hx * v.hx + o.hz * v.hz > 0.3) return true;
    }
    return false;
  };
  const crossingFree = (v, turn, exit) => {
    for (const o of vans.values()) {
      if (o === v) continue;
      if (!o.turn && !o.parked && !o.merging && o.a === turn.node && o.b === exit && o.s < 4) return false; // still leaving it
      if (o.turn?.node !== turn.node) continue;
      if (o.turn.from === turn.from) continue; // following it: vanAhead keeps the distance
      const rest = o.turn.points.slice(Math.floor(o.turn.u * 5));
      if (rest.some((p) => turn.points.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < 2.5))) return false;
    }
    return true;
  };

  function move(v, dt) {
    if (v.parked) {
      v.lat += clamp(CURB - v.lat, -2 * dt, 2 * dt);
      return pose(v, dt);
    }
    v.pushy = Math.max(0, v.pushy - dt);
    const arriving = v.goal && !v.path.length && !v.turn;
    let want = v.goal ? 12 : v.cruise, held = false;
    if (v.merging) {
      held = v.pushy === 0 && [...vans.values()].some((o) => o !== v && !o.parked && !o.merging && o.a === v.a && o.b === v.b && Math.abs(o.s - v.s + 1) < 7);
      if (!held) v.merging = false;
    } else if (v.turn) {
      if (!v.turn.straight) want = Math.min(want, 5.5);
    } else if (arriving) {
      want = Math.min(want, 0.6 + (v.goal.stop - v.s) * 1.7);
    } else {
      const p = lanePoint(v.a, v.b, 0, 0), q = lanePoint(v.b, nextNode(v), 0, 0);
      if (p.dx !== q.dx || p.dz !== q.dz) want = Math.min(want, 5 + (LEG - v.s) * 1.2);
    }
    if (!v.pushy && vanAhead(v)) held = true;
    if (held) want = 0;
    v.speed += clamp(want - v.speed, -30 * dt, 9 * dt);
    let step = v.speed * dt;

    if (v.turn) {
      v.turn.u += step / v.turn.length;
      if (v.turn.u >= 1) { v.turn = null; v.s = 0; v.lat = LANE; }
    } else {
      const before = v.lat;
      const lat = arriving ? LANE + (CURB - LANE) * smooth(1 - (v.goal.stop - v.s) / 7) : LANE;
      v.lat += clamp(lat - v.lat, -0.8 * step, 0.8 * step);
      if (step > 1e-4) v.drift = (v.lat - before) / step;
      if (arriving && v.s + step >= v.goal.stop - 0.05) {
        step = v.goal.stop - v.s;
        v.parked = true; v.speed = 0;
      }
      v.s += step;
      if (!v.parked && v.s >= LEG) {
        v.s = LEG;
        const n = nextNode(v), turn = turnPath(v.a, v.b, n, v.lat);
        if (v.pushy || crossingFree(v, turn, n)) {
          v.path.shift(); v.wander = null;
          v.a = v.b; v.b = n; v.s = 0; v.turn = turn;
        } else { v.speed = 0; held = true; }
      }
    }
    // Nobody waits for ever: a held van goes through after three seconds, a dispatched one sooner.
    v.waited = held ? v.waited + dt : 0;
    if (v.waited > (v.goal ? 1.2 : 3)) { v.pushy = 2; v.waited = 0; }
    v.travelled += Math.max(0, step);
    pose(v, dt);
  }

  return {
    vans, add, send,
    remove: (id) => vans.delete(id),
    update(dt) { for (const v of vans.values()) move(v, dt); },
  };
}

// ---------- drawing ----------
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const SKY = "#09090b", BLUE = "#4f94ff", RED = "#d9412b", GREEN = "#1f9d6b", ORANGE = "#e8710a", INK = "#14202b";
const VAN_SCALE = 1.35, MAX_VANS = 100;

let seed = 7;
const random = () => { // mulberry32: the same town on every load
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + (b - a) * random();
const pick = (list) => list[Math.floor(random() * list.length)];
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Collects coloured pieces and merges them into one mesh: one draw call.
function pile() {
  const parts = [], tint = new THREE.Color();
  return {
    add(geometry, color, x = 0, y = 0, z = 0, yaw = 0) {
      const g = geometry.index ? geometry.toNonIndexed() : geometry;
      g.deleteAttribute("uv");
      if (yaw) g.rotateY(yaw);
      g.translate(x, y, z);
      tint.set(color);
      const n = g.attributes.position.count, c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) tint.toArray(c, i * 3);
      g.setAttribute("color", new THREE.BufferAttribute(c, 3));
      parts.push(g);
    },
    merge: () => mergeGeometries(parts),
  };
}

function signTexture(text, w, h, back, front = "#ffffff") {
  const c = document.createElement("canvas"), g = c.getContext("2d");
  c.width = 512; c.height = Math.round(512 * h / w);
  g.fillStyle = back; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = front; g.textAlign = "center"; g.textBaseline = "middle";
  let size = c.height * 0.62;
  do g.font = `700 ${size--}px ${FONT}`; while (size > 8 && g.measureText(text).width > c.width * 0.9);
  g.fillText(text, c.width / 2, c.height * 0.53);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// Van pointing to +x, as in the morning's scene. Body and stripe apart, so the stripe can change colour.
function vanGeometry() {
  const body = pile(), lamps = pile();
  const side = new THREE.Shape([[-1.55, 0.42], [1.5, 0.42], [1.62, 0.6], [1.6, 1.05], [1.12, 1.2], [0.72, 1.86], [0.5, 1.95], [-1.5, 1.95], [-1.58, 1.8]].map(([x, y]) => new THREE.Vector2(x, y)));
  body.add(new THREE.ExtrudeGeometry(side, { depth: 1.26, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 1 }), "#ffffff", 0, 0, -0.63);
  body.add(box(0.05, 0.62, 1.12).rotateZ(0.55), "#24405e", 0.98, 1.52, 0);
  body.add(box(0.5, 0.42, 1.42), "#24405e", 0.5, 1.5, 0);
  body.add(box(1.5, 0.08, 0.9), "#9aa6b4", -0.6, 2.07, 0);
  body.add(box(0.7, 0.26, 0.7), "#dfe5ea", -0.1, 2.16, 0);
  for (const z of [-0.5, 0.5]) {
    lamps.add(box(0.06, 0.18, 0.28), "#fff3d0", 1.69, 0.78, z);
    lamps.add(box(0.06, 0.2, 0.18), "#ff3b26", -1.64, 0.8, z);
  }
  const names = mergeGeometries([
    new THREE.PlaneGeometry(1.25, 0.36).translate(-0.68, 1.4, 0.72),
    new THREE.PlaneGeometry(1.25, 0.36).rotateY(Math.PI).translate(-0.68, 1.4, -0.72),
  ]);
  const wheel = pile();
  wheel.add(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10).rotateX(Math.PI / 2), "#23282e");
  wheel.add(new THREE.CylinderGeometry(0.17, 0.17, 0.28, 5).rotateX(Math.PI / 2), "#c9d0d8");
  return { body: body.merge(), stripe: box(2.5, 0.2, 1.43).translate(-0.3, 0.83, 0), names, wheel: wheel.merge(), lamps: lamps.merge() };
}

function eiffel() {
  const g = pile(), iron = "#c08a3e";
  for (const x of [-1, 1]) for (const z of [-1, 1]) g.add(new THREE.CylinderGeometry(0.5, 1.1, 9, 4).rotateX(-z * 0.3).rotateZ(x * 0.3), iron, x * 3.2, 4.2, z * 3.2);
  g.add(box(6.4, 0.8, 6.4), iron, 0, 8.4, 0);
  g.add(new THREE.CylinderGeometry(1.7, 3.1, 8, 4).rotateY(Math.PI / 4), iron, 0, 12.6, 0);
  g.add(box(3.4, 0.6, 3.4), iron, 0, 16.6, 0);
  g.add(new THREE.CylinderGeometry(0.25, 1.6, 15, 4).rotateY(Math.PI / 4), iron, 0, 24.2, 0);
  g.add(box(1, 0.8, 1), iron, 0, 31.8, 0);
  return g.merge();
}
function fourviere() {
  const g = pile(), stone = "#b59a6a", slate = "#3a414d";
  g.add(new THREE.CylinderGeometry(15, 21, 8, 9), "#1d3324", 0, 2.4, 0);
  g.add(box(13, 6, 7), stone, 0, 9.4, 0);
  g.add(new THREE.CylinderGeometry(0.2, 5.6, 3, 4).rotateY(Math.PI / 4).scale(1.6, 1, 0.9), slate, 0, 13.8, 0);
  for (const x of [-6.6, 6.6]) for (const z of [-3.4, 3.4]) {
    g.add(new THREE.CylinderGeometry(1.1, 1.3, 11, 8), stone, x, 11.6, z);
    g.add(new THREE.ConeGeometry(1.4, 1.8, 8), slate, x, 18, z);
  }
  return g.merge();
}

// Everything that never moves. Returns the height of each store front, for its sign.
function buildTown(town, glow) {
  const WIDTH = (NX - 1) * PITCH, DEPTH = (NZ - 1) * PITCH, BLOCK = PITCH - 2 * ROAD_HALF;
  const flat = (w, d) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
  const pane = (w, h) => new THREE.PlaneGeometry(w, h);

  const tree = (x, y, z, r) => {
    town.add(new THREE.CylinderGeometry(0.12 * r, 0.18 * r, 1.4 * r, 5), "#2c2622", x, y + 0.6 * r, z);
    if (random() < 0.3) for (let k = 0; k < 3; k++) town.add(new THREE.ConeGeometry((1.05 - k * 0.25) * r, 1.3 * r, 6), "#1d3a2d", x, y + (1.2 + k * 0.75) * r, z);
    else town.add(new THREE.IcosahedronGeometry(r, 0).scale(1, 1.15, 1), pick(["#26402c", "#2c4a31", "#213a2a", "#334a2c", "#4a3a22"]), x, y + 2 * r, z, x);
  };

  // streets
  const tar = "#191b21", white = "#7d838e";
  for (let j = 0; j < NZ; j++) town.add(flat(WIDTH + 2 * ROAD_HALF, 2 * ROAD_HALF), tar, 0, 0.1, nodeZ(j * NX));
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ - 1; j++) town.add(flat(2 * ROAD_HALF, BLOCK), tar, nodeX(i), 0.1, nodeZ(j * NX) + PITCH / 2);
  for (const [a, b] of LEGS) {
    const along = nodeZ(a) === nodeZ(b), yaw = along ? 0 : Math.PI / 2;
    if (a < b) for (let k = 0; k < 5; k++) {
      const t = (CROSS + 1.4 + k * (LEG - 2.8) / 4) / PITCH;
      town.add(flat(1.5, 0.16), white, nodeX(a) + (nodeX(b) - nodeX(a)) * t, 0.14, nodeZ(a) + (nodeZ(b) - nodeZ(a)) * t, yaw);
    }
    const t = (ROAD_HALF + 0.75) / PITCH, x = nodeX(a) + (nodeX(b) - nodeX(a)) * t, z = nodeZ(a) + (nodeZ(b) - nodeZ(a)) * t; // zebra
    for (let k = -3; k <= 3; k++) town.add(flat(1.2, 0.55), white, x + (along ? 0 : k * 1.1), 0.14, z + (along ? k * 1.1 : 0), yaw);
  }

  // blocks
  const walls = ["#454953", "#3d414b", "#4d5059", "#4a4648", "#40444f", "#50504f"], roofs = ["#262a34", "#2c313c", "#22262f", "#3a2b2a"];
  const lit = ["#ffc873", "#ffd596", "#f5b65c", "#ffe2b0"], dark = "#1a1f29";
  const house = (x, z, w, d, h, yaw) => {
    const y = 0.2, put = (g, color, dx, dy, dz, turn = 0, into = town) => {
      g.rotateY(turn).translate(dx, dy, dz);
      into.add(g, color, x, y, z, yaw);
    };
    put(box(w, h, d), pick(walls), 0, h / 2, 0);
    put(new THREE.CylinderGeometry(0.36 * Math.SQRT2, 0.53 * Math.SQRT2, 1, 4).rotateY(Math.PI / 4).scale(w, 1.5, d), pick(roofs), 0, h + 0.75, 0);
    for (let dy = 1.9; dy < h - 0.5; dy += 1.35) for (const t of [-0.3, 0, 0.3]) {
      for (const [dx, dz, turn] of [[t * w, d / 2 + 0.03, 0], [t * w, -d / 2 - 0.03, Math.PI], [w / 2 + 0.03, t * d, Math.PI / 2], [-w / 2 - 0.03, t * d, -Math.PI / 2]]) {
        const on = random() < 0.3;
        put(pane(0.6, 0.85), on ? pick(lit) : dark, dx, dy, dz, turn, on ? glow : town);
      }
    }
  };
  for (let bz = 0; bz < NZ - 1; bz++) for (let bx = 0; bx < NX - 1; bx++) {
    const cx = nodeX(bx) + PITCH / 2, cz = nodeZ(bz * NX) + PITCH / 2;
    const park = PARKS.has(`${bx},${bz}`), depot = bx === DEPOT.bx && bz === DEPOT.bz;
    town.add(box(BLOCK, 0.2, BLOCK), park ? "#1d3324" : depot ? "#2b2e35" : "#30333b", cx, 0.1, cz);
    if (park) {
      town.add(new THREE.CylinderGeometry(3, 3, 0.1, 12), "#1d4a66", cx, 0.24, cz);
      for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2, r = between(4.4, 6.6); tree(cx + Math.cos(a) * r, 0.2, cz + Math.sin(a) * r, between(0.8, 1.35)); }
    } else if (depot) {
      town.add(box(13, 4.8, 7), "#4d5059", cx, 2.6, cz - 3);
      town.add(box(13.6, 0.5, 7.6), "#27405f", cx, 5.2, cz - 3);
      for (const x of [-4, 0, 4]) {
        town.add(box(3, 2.9, 0.1), "#39414d", cx + x, 1.65, cz + 0.53);
        for (let y = 0.7; y < 3; y += 0.55) town.add(box(3, 0.06, 0.14), "#2b313b", cx + x, y, cz + 0.56);
      }
      for (const [x, z, h] of [[6.6, 2, 0.45], [6.6, 3, 0.45], [6.6, 2.5, 1.35], [5.5, 2.3, 0.45]]) town.add(box(0.9, 0.9, 0.9), "#6b5233", cx + x, 0.2 + h, cz + z);
    } else {
      town.add(flat(BLOCK - 3, 3.4), "#1d3324", cx, 0.23, cz - 0.4);
      for (let k = 0; k < 4; k++) tree(cx - 5.4 + k * 3.6 + between(-0.6, 0.6), 0.2, cz - 0.4 + between(-0.8, 0.8), between(0.7, 1.05));
      const row = random() < 0.5 ? [[-4.9, 4.6], [0, 4.6], [4.9, 4.6]] : [[-3.7, 6.8], [3.7, 6.8]];
      for (const [x, w] of row) house(cx + x, cz - 4.8, w, 4.4, between(5, 11.5), 0);
    }
  }
  const fronts = STORES.map(({ bx, bz, side }) => {
    const x = nodeX(bx) + PITCH / 2 + side, z = nodeZ(bz * NX) + PITCH / 2 + 4, w = 6.6, d = 4.2, h = between(3.9, 4.6), f = z + d / 2;
    const colour = pick(["#6b352a", "#26584a", "#6e5220", "#2e4478", "#55385a"]);
    town.add(box(w, h, d), pick(walls), x, 0.2 + h / 2, z);
    town.add(box(w + 0.3, 0.35, d + 0.3), colour, x, h + 0.35, z);
    for (const t of [-1.95, 1.95]) { const on = random() < 0.6; (on ? glow : town).add(pane(1.9, 1.4), on ? pick(["#c98f45", "#b98243", "#d19c56"]) : dark, x + t, 1.35, f + 0.03); }
    town.add(pane(1.1, 2), "#15161a", x, 1.2, f + 0.03);
    for (let k = 0; k < 8; k++) town.add(box(0.8, 0.08, 1).rotateX(0.38), k % 2 ? "#6a6d75" : colour, x - 2.8 + k * 0.8, 2.5, f + 0.4);
    return { x, z: f, h };
  });

  // street lamps and the trees around the city
  for (let n = 0; n < NX * NZ; n++) for (const [sx, sz] of [[-1, -1], [1, 1]]) {
    const x = nodeX(n) + sx * (ROAD_HALF + 0.5), z = nodeZ(n) + sz * (ROAD_HALF + 0.5);
    town.add(new THREE.CylinderGeometry(0.06, 0.1, 3.2, 5), "#3b434d", x, 1.6, z);
    glow.add(new THREE.IcosahedronGeometry(0.3, 0), "#ffe7b5", x, 3.3, z);
  }
  for (let k = 0, left = 170; k < 4000 && left; k++) {
    const x = between(-122, 122), z = between(-92, 88);
    if (Math.abs(x) < WIDTH / 2 + 8 && Math.abs(z) < DEPTH / 2 + 8) continue;
    if (Math.abs(x - 30) < 22 && z < -62) continue; // the landmark stands here
    tree(x, 0, z, between(0.9, 1.7));
    left--;
  }
  return fronts;
}

// ---------- parts ----------
// One model per kind of part (the reference before its first "-"): the ten kinds fitted most often in the history.
// Any other kind is a plain crate.
const COPPER = "#c8743c", BRASS = "#d3a73f", STEEL = "#c3ccd4", DARK = "#2b3138";
const rod = (r, h, sides = 10, top = r) => new THREE.CylinderGeometry(top, r, h, sides);
const pipe = (points, r, closed = false, steps = 16) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((q) => new THREE.Vector3(...q)), closed), steps, r, 6, closed);
const ring = (r, tube, sides = 20) => new THREE.TorusGeometry(r, tube, 6, sides);
function blades(g, count, length, width, colour) {
  for (let k = 0; k < count; k++) g.add(box(width, length, 0.05).rotateY(0.6).translate(0, length / 2 + 0.16, 0).rotateZ(k / count * Math.PI * 2), colour);
}
const PART_MODELS = {
  REGUL(g) { // control board with its display
    g.add(box(2, 1.4, 0.08), "#1f8a5b");
    g.add(box(1.02, 0.5, 0.2), "#14181c", -0.38, 0.34, 0.12);
    for (const x of [-0.6, -0.16]) { // two digits, every segment lit: no reading
      for (const y of [0.18, 0.34, 0.5]) g.add(box(0.2, 0.045, 0.03), "#ff5340", x, y, 0.23);
      for (const dx of [-0.12, 0.12]) for (const y of [0.26, 0.42]) g.add(box(0.045, 0.12, 0.03), "#ff5340", x + dx, y, 0.23);
    }
    for (const x of [0.4, 0.75]) g.add(box(0.28, 0.42, 0.3), "#e9edf0", x, 0.36, 0.18);
    g.add(box(0.4, 0.4, 0.08), DARK, -0.65, -0.2, 0.08);
    for (const x of [0, 0.28]) g.add(rod(0.11, 0.3).rotateX(Math.PI / 2), "#3b6fc4", x, -0.18, 0.18);
    for (let k = 0; k < 6; k++) { g.add(box(0.27, 0.24, 0.26), "#2f9e6e", -0.75 + k * 0.3, -0.56, 0.16); g.add(rod(0.07, 0.04, 6).rotateX(Math.PI / 2), STEEL, -0.75 + k * 0.3, -0.56, 0.3); }
  },
  ELECV(g) { // brass valve body, coil on top
    g.add(rod(0.26, 1.9).rotateZ(Math.PI / 2), BRASS);
    for (const x of [-0.8, 0.8]) g.add(rod(0.42, 0.34, 6).rotateZ(Math.PI / 2), "#b98d2c", x);
    g.add(box(0.7, 0.62, 0.66), BRASS);
    g.add(rod(0.2, 0.3), STEEL, 0, 0.42);
    g.add(rod(0.52, 0.8, 14), DARK, 0, 0.95);
    for (const y of [0.53, 1.37]) g.add(box(0.8, 0.07, 0.7), STEEL, 0, y);
    g.add(rod(0.17, 0.2, 6), BRASS, 0, 1.48);
    g.add(box(0.42, 0.4, 0.42), "#3c444d", 0, 0.95, 0.62);
    for (const x of [-0.1, 0.1]) g.add(box(0.05, 0.12, 0.26), STEEL, x, 0.95, 0.92);
  },
  COMP(g) { // black domed compressor with copper pipes
    g.add(rod(0.8, 0.75, 16, 0.82), "#343b44");
    g.add(ring(0.83, 0.05).rotateX(Math.PI / 2), "#59636f", 0, 0.3);
    g.add(new THREE.SphereGeometry(0.82, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.75, 1), "#414a55", 0, 0.37);
    g.add(new THREE.SphereGeometry(0.8, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI).scale(1, 0.45, 1), "#343b44", 0, -0.37);
    for (const x of [-0.75, 0.75]) { g.add(box(0.5, 0.07, 1.5), "#59636f", x, -0.62); for (const z of [-0.6, 0.6]) g.add(rod(0.13, 0.16, 8), "#14181c", x, -0.72, z); }
    g.add(box(0.5, 0.5, 0.3), STEEL, 0.1, -0.02, 0.85);
    g.add(pipe([[0.7, 0.1, 0.3], [1.15, 0.12, 0.45], [1.2, 0.6, 0.45], [1.2, 1.25, 0.45]], 0.085), COPPER);
    g.add(pipe([[-0.7, 0.1, 0.3], [-1.1, 0.12, 0.4], [-1.15, 0.5, 0.4], [-1.15, 0.95, 0.4]], 0.065), COPPER);
  },
  POMPE(g) { // drain pump: motor behind, volute with its outlet in front
    g.add(rod(0.68, 0.46, 14).rotateX(Math.PI / 2), "#e6ebef", 0, 0, 0.5);
    g.add(rod(0.56, 0.1, 14).rotateX(Math.PI / 2), "#b9c4cd", 0, 0, 0.76);
    g.add(rod(0.26, 0.5, 12).rotateX(Math.PI / 2), "#e6ebef", 0, 0, 1);
    g.add(rod(0.18, 0.02, 12).rotateX(Math.PI / 2), DARK, 0, 0, 1.26);
    g.add(rod(0.2, 1.1), "#e6ebef", 0.47, 0.6, 0.5);
    g.add(rod(0.25, 0.12), "#b9c4cd", 0.47, 1.1, 0.5);
    g.add(box(0.95, 0.95, 0.55), "#8b97a3", 0, 0, -0.1);
    for (const x of [-0.52, 0.52]) g.add(rod(0.2, 0.62, 10).rotateX(Math.PI / 2), COPPER, x, 0, -0.1);
    g.add(box(0.3, 0.3, 0.3), "#3b6fc4", 0, 0.1, -0.5);
    g.add(box(1.4, 0.1, 0.9), DARK, 0, -0.68, 0.1);
  },
  VEVAP(g) { // compact axial fan in a square frame
    for (const [w, h, x, y] of [[2, 0.14, 0, 0.93], [2, 0.14, 0, -0.93], [0.14, 2, 0.93, 0], [0.14, 2, -0.93, 0]]) g.add(box(w, h, 0.5), "#3a424c", x, y);
    for (const x of [-1, 1]) for (const y of [-1, 1]) { g.add(box(0.42, 0.42, 0.46).rotateZ(Math.PI / 4), "#3a424c", x * 0.78, y * 0.78); g.add(rod(0.08, 0.52, 8).rotateX(Math.PI / 2), STEEL, x * 0.8, y * 0.8); }
    g.add(new THREE.CylinderGeometry(0.88, 0.88, 0.5, 20, 1, true).rotateX(Math.PI / 2), "#59636f");
    blades(g, 7, 0.66, 0.44, "#59b4e6");
    g.add(rod(0.3, 0.42, 14).rotateX(Math.PI / 2), "#14181c");
    g.add(rod(0.2, 0.02, 14).rotateX(Math.PI / 2), "#e6ebef", 0, 0, 0.22);
    for (let k = 0; k < 3; k++) g.add(box(0.07, 1.7, 0.05).rotateZ(k * Math.PI / 3), "#3a424c", 0, 0, -0.24);
  },
  JOINT(g) { // door gasket: a closed loop with its magnetic strip
    const loop = (w, h, r) => [[-w, -h + r], [-w, h - r], [-w + r * 0.3, h - r * 0.3], [-w + r, h], [w - r, h], [w - r * 0.3, h - r * 0.3], [w, h - r], [w, -h + r], [w - r * 0.3, -h + r * 0.3], [w - r, -h], [-w + r, -h], [-w + r * 0.3, -h + r * 0.3]];
    g.add(pipe(loop(0.85, 1.2, 0.3).map(([x, y]) => [x, y, 0]), 0.13, true, 60), "#4b555f");
    g.add(pipe(loop(0.85, 1.2, 0.3).map(([x, y]) => [x, y, 0.1]), 0.065, true, 60), "#f1f4f6");
    g.add(pipe(loop(0.7, 1.05, 0.26).map(([x, y]) => [x, y, -0.05]), 0.06, true, 60), "#6c7884");
  },
  CONTA(g) { // contactor: terminals above and below, blue actuator
    g.add(box(1.3, 1.6, 0.8), "#d9dfe4");
    g.add(box(1.3, 0.9, 0.4), "#3a424c", 0, 0, 0.55);
    g.add(box(0.5, 0.4, 0.16), "#3b6fc4", 0, 0, 0.8);
    for (const y of [-0.62, 0.62]) for (const x of [-0.45, -0.15, 0.15, 0.45]) {
      g.add(box(0.22, 0.3, 0.06), DARK, x, y, 0.42);
      g.add(rod(0.085, 0.08, 8).rotateX(Math.PI / 2), BRASS, x, y, 0.47);
    }
    for (const y of [-0.95, 0.95]) for (const x of [-0.45, 0.45]) g.add(box(0.16, 0.34, 0.05), BRASS, x, y, 0.2);
    g.add(box(1.5, 0.34, 0.14), STEEL, 0, 0, -0.46);
  },
  SONDE(g) { // probe on a coiled cable
    const coil = [];
    for (let k = 0; k <= 40; k++) { const a = k / 40 * Math.PI * 6; coil.push([Math.cos(a) * (0.62 + 0.02 * (k % 3)), Math.sin(a) * 0.62, -0.2 + k * 0.011]); }
    g.add(pipe([...coil, [0.85, 0.35, 0.3], [1.0, 0.65, 0.3]], 0.065, false, 120), "#3a424c");
    g.add(rod(0.13, 0.75, 10).rotateZ(-0.3), STEEL, 1.12, 1.02, 0.3);
    g.add(new THREE.SphereGeometry(0.13, 10, 6), STEEL, 1.235, 1.385, 0.3);
    g.add(rod(0.1, 0.22, 8).rotateZ(-0.3), "#e0452c", 0.98, 0.6, 0.3);
    g.add(pipe([[0.62, 0, -0.2], [0.75, -0.5, -0.2], [0.95, -0.8, -0.1]], 0.065), "#3a424c");
    g.add(box(0.36, 0.28, 0.2).rotateZ(-0.7), "#f1f4f6", 1.06, -0.9, -0.08);
  },
  VCOND(g) { // larger fan behind a wire guard, motor at the back
    blades(g, 4, 0.78, 0.6, "#5f8fc0");
    g.add(rod(0.2, 0.3, 12).rotateX(Math.PI / 2), BRASS);
    g.add(rod(0.36, 0.7, 14).rotateX(Math.PI / 2), "#343b44", 0, 0, -0.5);
    for (const r of [0.36, 0.64, 0.92, 1.15]) g.add(ring(r, r > 1 ? 0.055 : 0.028, 24), "#8b97a3", 0, 0, 0.26);
    g.add(ring(1.15, 0.055, 24), "#8b97a3", 0, 0, -0.22);
    for (let k = 0; k < 4; k++) g.add(box(0.05, 2.3, 0.05).rotateZ(k * Math.PI / 4), "#8b97a3", 0, 0, 0.28);
    for (let k = 0; k < 4; k++) g.add(box(0.07, 0.07, 0.5).translate(1.15, 0, 0).rotateZ((k + 0.5) * Math.PI / 2), "#8b97a3");
  },
  FLUID(g) { // refrigerant cylinder
    g.add(rod(0.62, 1.5, 16), "#4aa3cf", 0, -0.1);
    g.add(rod(0.635, 0.5, 16), "#f1f4f6", 0, -0.1);
    g.add(new THREE.SphereGeometry(0.62, 16, 5, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.6, 1), "#4aa3cf", 0, 0.65);
    g.add(rod(0.56, 0.22, 16, 0.6), "#3580a5", 0, -0.94);
    g.add(rod(0.12, 0.34), BRASS, 0, 1.12);
    g.add(rod(0.08, 0.34, 8).rotateZ(Math.PI / 2), BRASS, 0.18, 1.14);
    g.add(rod(0.2, 0.08, 8), "#e0452c", 0, 1.33);
    for (const x of [-0.4, 0.4]) g.add(box(0.1, 0.62, 0.42), "#3580a5", x, 1.12);
    g.add(box(0.9, 0.09, 0.42), "#3580a5", 0, 1.45);
  },
};
const partKind = (ref) => { const kind = String(ref ?? "").split("-")[0]; return Object.hasOwn(PART_MODELS, kind) ? kind : null; };
const partMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
const partGeometries = new Map(), partPictures = new Map();

// A part's model, centred, one unit in radius.
export function partModel(ref) {
  const kind = partKind(ref);
  let geometry = partGeometries.get(kind);
  if (!geometry) {
    const g = pile();
    if (kind) PART_MODELS[kind](g);
    else { g.add(box(1.4, 1.1, 1.1), "#c99a5b"); for (const y of [-0.42, 0.42]) g.add(box(1.46, 0.16, 1.16), "#a87b41", 0, y); }
    geometry = g.merge();
    geometry.center();
    geometry.computeBoundingSphere();
    geometry.scale(...Array(3).fill(1 / geometry.boundingSphere.radius));
    partGeometries.set(kind, geometry);
  }
  return new THREE.Mesh(geometry, partMaterial);
}
function partLights(scene) {
  const key = new THREE.DirectionalLight("#fff6e6", 2.4);
  key.position.set(2, 4, 3.5);
  scene.add(new THREE.HemisphereLight("#ffffff", "#b9c4cf", 2), key);
}
// Data URL of a kind's picture, or null for a kind without a model. All ten are drawn at the first call, by one renderer.
export function partImage(ref) {
  const kind = partKind(ref);
  if (!kind) return null;
  if (!partPictures.size) {
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
    scene.background = new THREE.Color("#e8edf1"); // light tile: the compressor is black and the page is dark
    partLights(scene);
    camera.position.set(1.75, 1.35, 3.6);
    camera.lookAt(0, 0, 0);
    renderer.setSize(160, 160, false);
    for (const name of Object.keys(PART_MODELS)) {
      const mesh = partModel(name);
      scene.add(mesh);
      renderer.render(scene, camera);
      partPictures.set(name, renderer.domElement.toDataURL("image/png"));
      scene.remove(mesh);
    }
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return partPictures.get(kind);
}

// Dark ground that fades into the colour of the page before it ends.
function ground() {
  const g = new THREE.PlaneGeometry(640, 560, 64, 56).rotateX(-Math.PI / 2), at = g.attributes.position, c = new Float32Array(at.count * 3);
  const near = new THREE.Color("#12171a"), far = new THREE.Color(SKY), tint = new THREE.Color();
  for (let i = 0; i < at.count; i++) tint.copy(near).lerp(far, smooth((Math.hypot(at.getX(i) / 1.25, at.getZ(i)) - 70) / 80)).toArray(c, i * 3);
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true }));
}
// Additive patches of light: warm in the middle, black (nothing) at the rim. Cheaper than real lights.
const light = () => new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
function lampPools() {
  const pools = [];
  for (let n = 0; n < NX * NZ; n++) for (const k of [-1, 1]) {
    const g = new THREE.RingGeometry(0.01, 5, 20, 6), at = g.attributes.position, c = [];
    for (let i = 0; i < at.count; i++) { const f = (1 - Math.min(1, Math.hypot(at.getX(i), at.getY(i)) / 5)) ** 2.6; c.push(0.24 * f, 0.15 * f, 0.06 * f); }
    g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
    g.rotateX(-Math.PI / 2).translate(nodeX(n) + k * (ROAD_HALF - 0.2), 0.24, nodeZ(n) + k * (ROAD_HALF - 0.2));
    pools.push(g);
  }
  return new THREE.Mesh(mergeGeometries(pools), light());
}
function beamGeometry() { // both headlights, on the road ahead
  const g = new THREE.BufferGeometry(), at = [], c = [], index = [];
  for (let k = 0; k <= 5; k++) {
    const x = 1.7 + k * 1.3, w = 0.6 + k * 0.28, f = (1 - k / 5) ** 2.2;
    at.push(x, 0.1, -w, x, 0.1, w);
    c.push(0.5 * f, 0.42 * f, 0.26 * f, 0.5 * f, 0.42 * f, 0.26 * f);
    if (k) { const i = k * 2; index.push(i - 2, i - 1, i, i, i - 1, i + 1); }
  }
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  g.setIndex(index);
  return g;
}

const STYLE = `
.city { position: absolute; inset: 0; overflow: hidden; border-radius: inherit; font-size: 13px; line-height: 1.4; color: var(--foreground, #14202b); }
.city canvas { display: block; width: 100%; height: 100%; touch-action: none; outline: none; }
.city-tag { position: absolute; left: 0; top: 0; pointer-events: none; white-space: nowrap; font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 99px; color: #fff; background: ${RED}; box-shadow: 0 1px 4px #0005; will-change: transform; }
.city-tag.done { background: ${GREEN}; }
.city-tag.van { background: ${ORANGE}; }
.city-tag.other { background: #3f4552; }
.city-card { position: absolute; width: min(290px, calc(100% - 16px)); max-height: min(320px, calc(100% - 16px)); display: flex; flex-direction: column; background: var(--background, #fff); border: 1px solid var(--border, #d9e0e6); border-radius: 8px; box-shadow: 0 6px 24px #0003; overflow: hidden; }
.city-card[hidden] { display: none; }
.city-card header { display: block; padding: 10px 12px 8px; border: 0; border-bottom: 1px solid var(--border, #d9e0e6); background: none; }
.city-card b { font-size: 14px; }
.city-card p { margin: 2px 0 0; color: var(--muted, #5d6b78); }
.city-card p.on { color: var(--accent, ${RED}); font-weight: 600; }
.city-card p.on.done { color: #2fb37d; }
.city-card ul { list-style: none; margin: 0; padding: 4px 0; scrollbar-width: thin; overflow-y: auto; overscroll-behavior: contain; }
.city-card li { display: flex; gap: 10px; align-items: center; padding: 3px 12px; }
.city-card li i { flex: none; width: 34px; height: 34px; border-radius: 6px; background-size: cover; }
.city-card li span { flex: 1; min-width: 0; }
.city-card li.none { opacity: .4; }
.city-card li small { display: block; font-size: 11px; color: var(--muted, #5d6b78); }
.city-card li span:last-child { flex: none; white-space: nowrap; font-variant-numeric: tabular-nums; }
`;

export function createCity(container, { onSelect } = {}) {
  seed = 7;
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const root = document.createElement("div");
  root.className = "city";
  const style = document.createElement("style");
  style.textContent = STYLE + Object.keys(PART_MODELS).map((kind) => `.city-${kind} { background-image: url(${partImage(kind)}); }`).join("\n");
  const card = document.createElement("div");
  card.className = "city-card";
  card.hidden = true;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  const canvas = renderer.domElement;
  root.append(style, canvas, card);
  container.append(root);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 240, 420);
  scene.add(new THREE.HemisphereLight("#cfd4e0", "#4a474c", 2.7));
  const sun = new THREE.DirectionalLight("#dbe1f0", 2.8); // the moon
  sun.position.set(-70, 130, 65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { left: -115, right: 115, top: 115, bottom: -115, near: 10, far: 330 });
  sun.shadow.normalBias = 0.1;
  scene.add(sun);
  // Only the buildings cast shadows, so the shadow map is drawn once; vans carry a soft patch instead.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const painted = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const solid = (geometry) => {
    const mesh = new THREE.Mesh(geometry, painted);
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  // While the camera circles a van, everything above the pavement and nearer than `cut` is dissolved: no house hides the van.
  const cut = { value: 0 };
  const cutAway = (material) => {
    material.onBeforeCompile = (shader) => {
      shader.uniforms.cut = cut;
      shader.vertexShader = shader.vertexShader.replace("void main() {", "varying vec2 vCut;\nvoid main() {")
        .replace("#include <project_vertex>", "#include <project_vertex>\nvCut = vec2(position.y, -mvPosition.z);");
      shader.fragmentShader = shader.fragmentShader.replace("void main() {", `uniform float cut; varying vec2 vCut;
        void main() { if (vCut.x > 0.3 && (cut - vCut.y) / 1.2 > fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.0058))))) discard;`);
    };
    return material;
  };
  const town = pile(), glow = pile(), fronts = buildTown(town, glow);
  solid(town.merge()).material = cutAway(painted.clone());
  scene.add(new THREE.Mesh(glow.merge(), cutAway(new THREE.MeshBasicMaterial({ vertexColors: true })))); // lit windows and lamps
  scene.add(ground(), lampPools());
  const landmarks = { idf: solid(eiffel()), lyon: solid(fourviere()) };
  for (const mesh of Object.values(landmarks)) { mesh.position.set(30, 0, -(NZ - 1) / 2 * PITCH - 24); mesh.visible = false; }
  const depotSign = new THREE.Mesh(new THREE.PlaneGeometry(8.4, 1.15), new THREE.MeshBasicMaterial({ map: signTexture("Brévane", 8.4, 1.15, "#27405f") }));
  depotSign.position.set(nodeX(DEPOT.bx) + PITCH / 2, 4.1, nodeZ(DEPOT.bz * NX) + PITCH / 2 + 0.56);
  scene.add(depotSign);

  // vans: one instanced mesh per material
  const parts = vanGeometry();
  const fleet = (geometry, material, count = MAX_VANS) => {
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    mesh.count = 0;
    scene.add(mesh);
    return mesh;
  };
  const bright = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  bright.color.setScalar(1.25); // vans stand out from the dark town
  const bodies = fleet(parts.body, bright);
  const stripes = fleet(parts.stripe, new THREE.MeshBasicMaterial());
  const names = fleet(parts.names, new THREE.MeshBasicMaterial({ map: signTexture("Brévane", 1.25, 0.36, "#dfe4ee", INK) }));
  const lamps = fleet(parts.lamps, new THREE.MeshBasicMaterial({ vertexColors: true }));
  const beams = fleet(beamGeometry(), light());
  const wheels = fleet(parts.wheel, painted, MAX_VANS * 4);
  const patches = fleet(new THREE.PlaneGeometry(3.7, 1.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.28, depthWrite: false }));
  const idleColour = new THREE.Color(BLUE), busyColour = new THREE.Color(RED);

  const halo = (color) => {
    const group = new THREE.Group(), material = new THREE.MeshBasicMaterial({ color, fog: false });
    group.add(new THREE.Mesh(new THREE.RingGeometry(3, 3.6, 32).rotateX(-Math.PI / 2).translate(0, 0.18, 0), material));
    group.add(new THREE.Mesh(new THREE.ConeGeometry(0.7, 1.4, 4).rotateX(Math.PI).translate(0, 5, 0), material));
    group.visible = false;
    scene.add(group);
    return group;
  };
  const hoverHalo = halo(BLUE), selectHalo = halo(ORANGE);

  const alarmGeometry = mergeGeometries([
    new THREE.ConeGeometry(0.42, 1.3, 5).rotateX(Math.PI).translate(0, 0.75, 0).toNonIndexed(),
    new THREE.IcosahedronGeometry(0.27, 0).translate(0, -0.25, 0),
  ]);
  const tickGeometry = mergeGeometries([
    box(0.34, 0.95, 0.34).rotateZ(0.75).translate(-0.42, -0.08, 0),
    box(0.34, 1.8, 0.34).rotateZ(-0.65).translate(0.36, 0.28, 0),
  ]);
  const alarmMaterial = new THREE.MeshBasicMaterial({ color: RED, fog: false }), tickMaterial = new THREE.MeshBasicMaterial({ color: GREEN, fog: false });
  const boardGeometry = new THREE.PlaneGeometry(6, 0.95);

  // The kept part of each job turns above its van, then above the store. Drawn over the city, so no building hides it.
  const overlay = new THREE.Scene(), bubbles = new Map(); // technicianId -> bubble
  partLights(overlay);
  const discGeometry = new THREE.CircleGeometry(1.3, 40), rimGeometry = new THREE.RingGeometry(1.3, 1.46, 40);
  const discMaterial = new THREE.MeshBasicMaterial({ color: "#e8edf1" });
  const up = new THREE.Vector3(), side = new THREE.Vector3(), away = new THREE.Vector3(), spot = new THREE.Vector3();
  const pixelSize = () => 2 * Math.tan(camera.fov * Math.PI / 360) / height; // world size of a pixel at distance 1
  function drawBubbles() {
    const pixel = pixelSize();
    camera.matrixWorld.extractBasis(side, up, away);
    const perStore = new Map();
    const wanted = [...traffic.vans.values()].map((v) => ({ v, id: v.id, job: v.job, ref: v.job?.plan.partRefs?.[0], store: v.parked && v.job && stores.get(v.job.plan.customer.id) }));
    const asking = thought?.ref && stores.get(thought.customerId);
    if (asking) wanted.push({ id: "thought", ref: thought.ref, store: asking });
    for (const { v, id, job, ref, store } of wanted) {
      let b = bubbles.get(id);
      if (b && b.ref !== ref) { overlay.remove(b.group); bubbles.delete(id); b = null; }
      if (!ref) continue;
      if (!b) {
        const group = new THREE.Group(), face = new THREE.Group(), model = partModel(ref), rim = new THREE.Mesh(rimGeometry, alarmMaterial);
        face.add(new THREE.Mesh(discGeometry, discMaterial), rim);
        group.add(face, model);
        overlay.add(group);
        b = { ref, group, face, model, rim };
        bubbles.set(id, b);
      }
      let shift = 0;
      if (store) { shift = perStore.get(store) || 0; perStore.set(store, shift + 1); }
      if (store) spot.set(store.group.position.x, store.top + 5.4, store.group.position.z);
      else spot.set(v.x, id === selected && !followed ? 7 : 4.4, v.z);
      const unit = pixel * spot.distanceTo(camera.position), size = clamp(1.1, 17 * unit, 30 * unit);
      const lift = size * 1.46 + (store || id === selected ? 24 : 6) * unit; // clear of the name tag
      b.group.position.copy(spot).addScaledVector(up, lift).addScaledVector(side, shift * size * 3);
      b.group.scale.setScalar(size);
      b.face.quaternion.copy(camera.quaternion);
      b.face.position.copy(away).multiplyScalar(-1.1);
      b.model.rotation.y = Math.atan2(away.x, away.z) + 0.9 * Math.sin(time * 0.9); // swings, so the face side stays in view
      b.rim.material = !job || job.status === "scheduled" ? alarmMaterial : tickMaterial;
    }
    for (const [id, b] of bubbles) if (!traffic.vans.has(id) && !(id === "thought" && asking)) { overlay.remove(b.group); bubbles.delete(id); }
  }

  // ---------- camera ----------
  const camera = new THREE.PerspectiveCamera(32, 1, 2, 700);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.12;
  controls.minDistance = 12;
  controls.maxDistance = 330;
  controls.maxPolarAngle = 1.35;
  controls.zoomToCursor = true;
  controls.screenSpacePanning = false; // pan along the ground
  controls.target.set(0, 0, 2);
  let width = 0, height = 0, touched = false;
  controls.addEventListener("start", () => { touched = true; if (!followed) flight = saved = null; }); // the user takes over on the way back

  // Click on a van: fly to it and circle it while it drives. Afterwards the camera returns to the view it left.
  const FLIGHT = 1.6, CIRCLE = { radius: 31, phi: 0.78 }; // seconds; distance and angle from the vertical
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let followed = null, flight = null, saved = null;
  const spin = new THREE.Spherical(), reach = new THREE.Vector3();
  const settle = () => { controls.enableDamping = false; controls.update(0); controls.enableDamping = true; }; // drop what is left of a drag
  const viewNow = () => ({ target: controls.target.clone(), from: new THREE.Spherical().setFromVector3(reach.subVectors(camera.position, controls.target)) });
  function follow(id) {
    settle();
    saved ||= viewNow();
    followed = id;
    flight = { t: 0, ...viewNow() };
    controls.enabled = controls.zoomToCursor = controls.enablePan = false;
    controls.autoRotate = !calm;
    controls.autoRotateSpeed = 2.4; // one turn in 25 seconds
    hide();
  }
  function unfollow() {
    if (!followed) return;
    controls.autoRotate = false;
    settle();
    followed = null;
    flight = { t: 0, ...viewNow() };
    controls.enabled = controls.zoomToCursor = controls.enablePan = true;
  }
  let lifted = 0;
  function moveCamera(dt) {
    const v = traffic.vans.get(followed);
    // on a phone the page lays the truck's card over the lower part of the view: raise the van above it
    const lift = v && width < 600 ? Math.round(height * 0.17) : 0;
    if (lift !== lifted) {
      lifted += Math.sign(lift - lifted) * Math.min(Math.abs(lift - lifted), 120 * dt);
      if (lifted) camera.setViewOffset(width, height, 0, lifted, width, height); else camera.clearViewOffset();
    }
    if (followed && !v) unfollow();
    if (v) spot.set(v.x, 1.5, v.z);
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / FLIGHT);
      const e = smooth(flight.t), { target, from } = flight;
      const radius = v ? CIRCLE.radius * Math.max(1, 1.1 / camera.aspect) : saved.from.radius, phi = v ? CIRCLE.phi : saved.from.phi;
      let turn = 0;
      if (v) from.theta -= calm ? 0 : dt * 2 * Math.PI / 25 * e; // already turning on arrival
      else turn = Math.atan2(Math.sin(saved.from.theta - from.theta), Math.cos(saved.from.theta - from.theta));
      spin.set(from.radius * (radius / from.radius) ** e, from.phi + (phi - from.phi) * e, from.theta + turn * e);
      controls.target.lerpVectors(target, v ? spot : saved.target, e);
      camera.position.setFromSpherical(spin).add(controls.target);
      camera.lookAt(controls.target);
      cut.value = spin.radius * (v ? e : 1 - e) - 2.6;
      if (flight.t === 1) { flight = null; if (v) controls.enabled = true; else saved = null; }
      return;
    }
    if (v) { // carried along with the van; drag and wheel still turn and zoom
      camera.position.add(reach.subVectors(spot, controls.target));
      controls.target.copy(spot);
      controls.update(dt);
      cut.value = camera.position.distanceTo(controls.target) - 2.6;
      return;
    }
    cut.value = 0;
    controls.update(dt);
    reach.set(clamp(controls.target.x, -90, 90), 0, clamp(controls.target.z, -66, 66)).sub(controls.target); // stay over the city
    controls.target.add(reach);
    camera.position.add(reach);
  }
  function resize() {
    if (container.clientWidth === width && container.clientHeight === height) return;
    width = container.clientWidth; height = container.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (!touched && !saved) { // show the whole city until the user moves the camera
      const distance = clamp(((NX - 1) * PITCH / 2 + 4) / (Math.tan(camera.fov * Math.PI / 360) * camera.aspect) + 20, 150, 330);
      camera.position.set(distance * 0.22, distance * 0.66, distance * 0.72).add(controls.target);
    }
    if (!saved) controls.update();
  }
  const watcher = new ResizeObserver(resize);
  watcher.observe(container);

  // ---------- data ----------
  const traffic = createTraffic();
  const trucks = new Map(), stores = new Map(); // technicianId -> Truck; customerId -> what stands on its store
  let fleetList = [], jobs = [], selected = null, hovered = null;
  let settled = false; // false until a new fleet got its first jobs: those vans are already at the door, no replay

  function placeVan(v, storeOf) {
    const job = currentJob(jobs, v.id);
    v.job = job;
    if (!job) return traffic.send(v, null);
    const customer = job.plan.customer.id;
    const crews = [...new Set(jobs.filter((j) => j.plan.customer.id === customer).sort(jobOrder).map((j) => j.appointment?.technicianId))];
    traffic.send(v, stopAt(storeOf.get(customer), crews.indexOf(v.id) % 2 === 1), !settled);
  }

  // One van per technician at work that day, and per technician whose open job falls on another day.
  function syncVans() {
    const listed = new Set(fleetList.map((t) => t.technicianId));
    for (const id of trucks.keys()) if (!listed.has(id)) { trucks.delete(id); traffic.remove(id); if (hovered === id) hide(); }
    for (const t of fleetList) {
      const here = traffic.vans.has(t.technicianId);
      if (!here && (trucks.size >= MAX_VANS || !(t.working || currentJob(jobs, t.technicianId)))) continue;
      trucks.set(t.technicianId, t);
      if (!here) traffic.add(t.technicianId);
    }
    const storeOf = assignStores(jobs);
    for (const v of traffic.vans.values()) placeVan(v, storeOf);
  }

  function setTrucks(list) {
    fleetList = list;
    if (!list.some((t) => trucks.has(t.technicianId))) settled = false;
    syncVans();
    const agency = list[0]?.agency;
    for (const [name, mesh] of Object.entries(landmarks)) if (mesh.visible !== (name === agency)) { mesh.visible = name === agency; renderer.shadowMap.needsUpdate = true; }
    drawCard();
  }

  function setJobs(list) {
    jobs = list;
    const storeOf = assignStores(jobs), open = new Map();
    for (const job of jobs) {
      if (job.status === "signed") continue;
      const customer = job.plan.customer, entry = open.get(customer.id) || { name: customer.name, waiting: false };
      entry.waiting ||= job.status === "scheduled";
      open.set(customer.id, entry);
    }
    for (const [id, store] of stores) if (!open.has(id)) {
      scene.remove(store.group);
      store.board.material.map.dispose();
      store.board.material.dispose();
      store.tag.remove();
      stores.delete(id);
    }
    for (const [id, { name, waiting }] of open) {
      let store = stores.get(id);
      if (!store) {
        const front = fronts[storeOf.get(id)], group = new THREE.Group();
        const board = new THREE.Mesh(boardGeometry, new THREE.MeshBasicMaterial({ map: signTexture(name, 6, 0.95, "#ffffff", INK), fog: false }));
        board.position.set(0, front.h - 0.55, 0.08);
        const marker = new THREE.Mesh(alarmGeometry, alarmMaterial);
        marker.scale.setScalar(1.9);
        group.position.set(front.x, 0, front.z);
        group.add(board, marker);
        scene.add(group);
        const tag = document.createElement("div");
        tag.className = "city-tag";
        tag.textContent = name;
        root.insertBefore(tag, card);
        store = { group, board, marker, tag, top: front.h };
        stores.set(id, store);
      }
      store.marker.geometry = waiting ? alarmGeometry : tickGeometry;
      store.marker.material = waiting ? alarmMaterial : tickMaterial;
      store.tag.classList.toggle("done", !waiting);
    }
    syncVans();
    settled = true;
    drawCard();
  }

  // A request being decided: its part turns above the store, then every technician compared is linked to it.
  let thought = null; // { customerId, ref, technicians (best first), since }
  const ARC = 18, BEADS = 16;
  const arcs = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
  for (const name of ["position", "color"]) arcs.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(MAX_VANS * ARC * 6), 3).setUsage(THREE.DynamicDrawUsage));
  const beads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: ORANGE }), BEADS);
  arcs.frustumCulled = beads.frustumCulled = arcs.visible = beads.visible = false;
  overlay.add(arcs, beads);
  const scoreTags = [0, 1, 2].map((i) => {
    const tag = document.createElement("div");
    tag.className = `city-tag ${i ? "other" : "van"}`;
    tag.hidden = true;
    root.insertBefore(tag, card);
    return tag;
  });
  function think(next) {
    const since = next?.technicians && (thought?.technicians ? thought.since : time);
    thought = next && { ...next, since };
    const best = next?.technicians?.[0], truck = best && fleetList.find((t) => t.technicianId === best.id);
    if (truck && !traffic.vans.has(best.id)) { trucks.set(best.id, truck); traffic.add(best.id); } // off today, at work on the day of the visit
  }
  const arcPoint = (store, v, u, out) => {
    const s = store.group.position, y = store.top + 1, rise = 5 + 0.22 * Math.hypot(v.x - s.x, v.z - s.z);
    return out.set(s.x + (v.x - s.x) * u, y + (2 - y) * u + 4 * rise * u * (1 - u), s.z + (v.z - s.z) * u);
  };
  const arcTint = new THREE.Color(), bestColour = new THREE.Color(ORANGE), restColour = new THREE.Color("#8fa3c4"), bead = new THREE.Object3D();
  function drawThought() {
    const store = thought?.technicians && stores.get(thought.customerId);
    arcs.visible = beads.visible = Boolean(store);
    for (const tag of scoreTags) tag.hidden = true;
    if (!store) return;
    const age = time - thought.since, grown = smooth(age / 0.9), settled = smooth((age - 1.5) / 0.6); // all links first, then only the best
    const at = arcs.geometry.attributes.position, colour = arcs.geometry.attributes.color;
    const top = thought.technicians[0].score, low = thought.technicians.at(-1).score;
    let n = 0;
    thought.technicians.forEach((t, rank) => {
      const v = traffic.vans.get(t.id);
      if (!v || n >= MAX_VANS * ARC * 2) return;
      const weight = rank ? (0.12 + 0.5 * ((t.score - low) / (top - low || 1)) ** 2) * (1 - settled) : 1;
      arcTint.copy(rank ? restColour : bestColour).multiplyScalar(weight);
      for (let k = 0; k < ARC; k++) for (const e of [k, k + 1]) {
        arcPoint(store, v, e / ARC * grown, spot);
        at.setXYZ(n, spot.x, spot.y, spot.z);
        colour.setXYZ(n++, arcTint.r, arcTint.g, arcTint.b);
      }
      if (rank < 3 && (!rank || settled < 0.5) && grown > 0.9) {
        scoreTags[rank].hidden = false;
        scoreTags[rank].textContent = `${t.name} ${t.score}`;
        moveTag(scoreTags[rank], v.x, 4.4, v.z);
      }
    });
    arcs.geometry.setDrawRange(0, n);
    at.needsUpdate = colour.needsUpdate = true;
    const best = traffic.vans.get(thought.technicians[0].id);
    beads.visible = Boolean(best) && settled > 0;
    if (beads.visible) for (let k = 0; k < BEADS; k++) {
      arcPoint(store, best, (k / BEADS + time * 0.25) % 1, bead.position);
      bead.scale.setScalar(settled * 2.6 * pixelSize() * bead.position.distanceTo(camera.position));
      bead.updateMatrix();
      beads.setMatrixAt(k, bead.matrix);
    }
    beads.instanceMatrix.needsUpdate = true;
  }

  // ---------- hover card ----------
  let drawn = "", leaving = 0;
  function drawCard() {
    const t = trucks.get(hovered), v = traffic.vans.get(hovered);
    if (!t || !v) return;
    const job = v.job, customer = job && esc(job.plan.customer.name);
    const html = `<header><b>${esc(t.name)}</b><p>${esc(t.level)} · ${esc(t.jobsThatDay)} ${t.jobsThatDay === 1 ? "job" : "jobs"} that day</p>
      ${job ? `<p class="on${job.status === "scheduled" ? "" : " done"}">${v.parked ? "At" : "Driving to"} ${customer} (${esc(job.id)})</p>` : ""}</header>
      <ul>${t.stock.map((s) => `<li class="${s.quantity ? "" : "none"}"><i class="${partKind(s.ref) ? `city-${partKind(s.ref)}` : ""}"></i><span>${esc(s.name)}<small>${esc(s.ref)}</small></span><span>${esc(s.quantity)} / ${esc(s.kitTarget)}</span></li>`).join("")}</ul>`;
    if (html === drawn) return;
    drawn = html;
    const scroll = card.querySelector("ul")?.scrollTop || 0;
    card.innerHTML = html;
    card.querySelector("ul").scrollTop = scroll;
  }
  function show(id, x, y) {
    clearTimeout(leaving); leaving = 0;
    if (hovered === id) return;
    hovered = id;
    card.hidden = false;
    drawCard();
    card.querySelector("ul").scrollTop = 0;
    const w = card.offsetWidth, h = card.offsetHeight;
    card.style.left = `${clamp(x + 14 + w > width ? x - 14 - w : x + 14, 8, Math.max(8, width - w - 8))}px`;
    card.style.top = `${clamp(y - h / 3, 8, Math.max(8, height - h - 8))}px`;
  }
  function hide() {
    clearTimeout(leaving); leaving = 0;
    hovered = null;
    card.hidden = true;
  }
  const point = new THREE.Vector3();
  const toScreen = (x, y, z) => {
    point.set(x, y, z).project(camera);
    return { x: (point.x + 1) / 2 * width, y: (1 - point.y) / 2 * height, seen: point.z < 1 };
  };
  // The van nearest to the pointer, with a margin: vans are small and they move.
  function vanAt(x, y, margin) {
    let best = null, least = Infinity;
    const halfLength = 2.4 / (2 * Math.tan(camera.fov * Math.PI / 360)) * height;
    for (const v of traffic.vans.values()) {
      const p = toScreen(v.x, 1.4, v.z), reach = halfLength / camera.position.distanceTo(point.set(v.x, 1.4, v.z)) + margin;
      const d = Math.hypot(p.x - x, p.y - y);
      if (p.seen && d < reach && d < least) { least = d; best = v.id; }
    }
    return best;
  }
  const local = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  let down = null;
  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || e.buttons) return;
    const [x, y] = local(e), id = vanAt(x, y, 5);
    canvas.style.cursor = id ? "pointer" : "grab";
    if (id && id !== followed) show(id, x, y);
    else if (hovered && !leaving) leaving = setTimeout(hide, 350); // time to reach the card and scroll it
  });
  canvas.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch" && hovered && !leaving) leaving = setTimeout(hide, 350); });
  card.addEventListener("pointerenter", () => { clearTimeout(leaving); leaving = 0; });
  card.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") leaving = setTimeout(hide, 350); });
  canvas.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener("pointerup", (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    const touch = e.pointerType === "touch", [x, y] = local(e), id = vanAt(x, y, touch ? 16 : 5);
    if (touch) hide();
    if (!id) return unfollow();
    onSelect?.(id);
    if (id !== followed) follow(id);
  });
  const onKey = (e) => { if (e.key === "Escape") unfollow(); };
  addEventListener("keydown", onKey);

  const selectTag = document.createElement("div");
  selectTag.className = "city-tag van";
  selectTag.hidden = true;
  root.insertBefore(selectTag, card);
  const moveTag = (tag, x, y, z) => {
    const p = toScreen(x, y, z);
    tag.style.visibility = p.seen ? "visible" : "hidden";
    tag.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -100%)`;
  };

  // ---------- loop ----------
  const o = new THREE.Object3D(), axle = new THREE.Object3D(), placed = new THREE.Matrix4(), hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  let frame = 0, last = performance.now(), time = 0, wasParked = "";
  function drawVans() {
    let i = 0;
    for (const v of traffic.vans.values()) {
      o.position.set(v.x, 0.12 + 0.03 * Math.min(1, v.speed / 6) * Math.sin(time * 23 + i), v.z);
      o.rotation.set(0, v.yaw, 0);
      o.scale.setScalar(VAN_SCALE);
      o.updateMatrix();
      for (const mesh of [bodies, stripes, names, lamps]) mesh.setMatrixAt(i, o.matrix);
      beams.setMatrixAt(i, v.parked ? hidden : o.matrix);
      stripes.setColorAt(i, v.job ? busyColour : idleColour);
      let k = 0;
      for (const x of [-0.95, 1]) for (const z of [-0.66, 0.66]) {
        axle.position.set(x, 0.36, z);
        axle.rotation.z = -v.travelled / (0.36 * VAN_SCALE);
        axle.updateMatrix();
        wheels.setMatrixAt(i * 4 + k++, placed.multiplyMatrices(o.matrix, axle.matrix));
      }
      o.position.y = 0.16;
      o.updateMatrix();
      patches.setMatrixAt(i, o.matrix);
      i++;
    }
    for (const mesh of [bodies, stripes, names, lamps, beams, patches]) { mesh.count = i; mesh.instanceMatrix.needsUpdate = true; }
    wheels.count = i * 4;
    wheels.instanceMatrix.needsUpdate = true;
    if (stripes.instanceColor) stripes.instanceColor.needsUpdate = true;
  }
  const mark = (group, id) => {
    const v = traffic.vans.get(id);
    group.visible = Boolean(v);
    if (v) { group.position.set(v.x, 0, v.z); group.children[1].position.y = 0.3 * Math.sin(time * 4); }
    return v;
  };
  function tick(now) {
    frame = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!width || !height) return;
    time += dt;
    traffic.update(dt);
    moveCamera(dt);
    camera.updateMatrixWorld();
    drawVans();
    mark(hoverHalo, hovered === selected ? null : hovered);
    const chosen = mark(selectHalo, selected);
    selectHalo.visible &&= !followed; // circling it is mark enough
    selectTag.hidden = !chosen;
    if (chosen) { selectTag.textContent = trucks.get(selected).name; moveTag(selectTag, chosen.x, followed ? 4.4 : 7, chosen.z); }
    for (const store of stores.values()) {
      store.marker.position.y = store.top + 2.4 + 0.3 * Math.sin(time * 4);
      store.marker.rotation.y = time * 2;
      moveTag(store.tag, store.group.position.x, store.top + 5.4, store.group.position.z);
    }
    const parked = hovered && traffic.vans.get(hovered)?.parked;
    if (hovered && `${hovered}${parked}` !== wasParked) { wasParked = `${hovered}${parked}`; drawCard(); } // "Driving to" becomes "At"
    drawBubbles();
    drawThought();
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(overlay, camera);
  }
  resize();
  renderer.shadowMap.needsUpdate = true;
  frame = requestAnimationFrame(tick);

  return {
    setTrucks, setJobs, resize, partImage, think,
    select(id) {
      selected = id ?? null;
      if (selected !== followed) unfollow();
    },
    dispose() {
      cancelAnimationFrame(frame);
      hide();
      watcher.disconnect();
      removeEventListener("keydown", onKey);
      controls.dispose();
      for (const { board } of stores.values()) board.material.map.dispose();
      for (const part of [scene, overlay]) part.traverse((x) => {
        x.geometry?.dispose();
        x.material?.map?.dispose();
        x.material?.dispose();
        if (x.isInstancedMesh || x.isLight) x.dispose?.();
      });
      for (const g of [alarmGeometry, tickGeometry, alarmMaterial, tickMaterial]) g.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      root.remove();
    },
  };
}
