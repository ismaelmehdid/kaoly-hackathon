// Low-poly town with one road from the depot to the customer, drawn twice: left Before, right After.
// The town is scenery. Times, places and events come from the recorded job (story.js).
import * as THREE from "three";
import { mergeGeometries } from "../vendor/BufferGeometryUtils.js";

const css = getComputedStyle(document.documentElement);
const cssColor = (name) => new THREE.Color(css.getPropertyValue(name).trim());
const RED = cssColor("--before"), GREEN = cssColor("--after"), INK = cssColor("--ink"), BLUE = cssColor("--accent");
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

const SEASONS = {
  spring: { sky: "#bfe4f0", sun: "#fff3dc", sunPower: 2.6, sky2: "#ffffff", ground2: "#cfe0b8" },
  summer: { sky: "#ffdf9e", sun: "#ffdf9a", sunPower: 3.1, sky2: "#fff4da", ground2: "#e6d494" },
  winter: { sky: "#d5e4ee", sun: "#f4f8ff", sunPower: 2.1, sky2: "#ffffff", ground2: "#dfe9f2" },
};
const NIGHT = new THREE.Color("#22305c");

let seed = 7;
const random = () => { // mulberry32: the same town on every load
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const between = (a, b) => a + (b - a) * random();
const pick = (list) => list[Math.floor(random() * list.length)];
const lambert = (color, extra) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

const ROAD = new THREE.CatmullRomCurve3([
  [-60, 16], [-48, 16], [-38, 10], [-28, 1], [-14, 0], [0, 2], [13, 4], [23, -4], [34, -10], [46, -6], [60, -6],
].map(([x, z]) => new THREE.Vector3(x, 0, z)), false, "centripetal");
const riverX = (z) => -1 + 3.2 * Math.sin(z * 0.07);

function texture(width, height, draw) {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  draw(c.getContext("2d"), width, height);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function sign(text, w, h, back, front = "#ffffff") {
  const map = texture(512, Math.round(512 * h / w), (g, W, H) => {
    g.fillStyle = back; g.fillRect(0, 0, W, H);
    g.fillStyle = front; g.textAlign = "center"; g.textBaseline = "middle";
    let size = H * 0.62;
    do g.font = `700 ${size--}px ${FONT}`; while (g.measureText(text).width > W * 0.9);
    g.fillText(text, W / 2, H * 0.53);
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map }));
}
function add(parent, geometry, material, x = 0, y = 0, z = 0, shadow = true) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = shadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);

function ribbon(width, y, samples) {
  const at = [], index = [];
  samples.forEach(({ p, r }, i) => {
    at.push(p.x - r.x * width / 2, y, p.z - r.z * width / 2, p.x + r.x * width / 2, y, p.z + r.z * width / 2);
    if (i) { const k = i * 2; index.push(k - 2, k, k - 1, k - 1, k, k + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function van(stripe) {
  const group = new THREE.Group(), body = new THREE.Group();
  group.add(body);
  const side = new THREE.Shape([[-1.55, 0.42], [1.5, 0.42], [1.62, 0.6], [1.6, 1.05], [1.12, 1.2], [0.72, 1.86], [0.5, 1.95], [-1.5, 1.95], [-1.58, 1.8]].map(([x, y]) => new THREE.Vector2(x, y)));
  const shell = new THREE.ExtrudeGeometry(side, { depth: 1.26, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 1 }).translate(0, 0, -0.63);
  add(body, shell, lambert("#ffffff"));
  add(body, box(2.5, 0.2, 1.43), lambert(stripe), -0.3, 0.83, 0);
  const glass = lambert("#24405e");
  add(body, box(0.05, 0.62, 1.12), glass, 0.98, 1.52, 0, false).rotation.z = 0.55;
  add(body, box(0.5, 0.42, 1.42), glass, 0.5, 1.5, 0, false);
  for (const z of [-0.72, 0.72]) {
    const name = sign("Brévane", 1.25, 0.36, "#ffffff", `#${INK.getHexString()}`);
    name.position.set(-0.68, 1.4, z * 1.0);
    if (z < 0) name.rotation.y = Math.PI;
    body.add(name);
  }
  add(body, box(1.5, 0.08, 0.9), lambert("#9aa6b4"), -0.6, 2.07, 0);
  add(body, box(0.7, 0.26, 0.7), lambert("#dfe5ea"), -0.1, 2.16, 0);
  const lamp = new THREE.MeshBasicMaterial({ color: "#ffe9a8" });
  for (const z of [-0.5, 0.5]) add(body, box(0.06, 0.16, 0.26), lamp, 1.69, 0.78, z, false);
  for (const z of [-0.5, 0.5]) add(body, box(0.06, 0.2, 0.18), new THREE.MeshBasicMaterial({ color: "#e0452c" }), -1.64, 0.8, z, false);
  const wheels = [];
  const tyre = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 10).rotateX(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.17, 0.17, 0.28, 5).rotateX(Math.PI / 2);
  for (const x of [-0.95, 1.0]) for (const z of [-0.66, 0.66]) {
    const wheel = add(group, tyre, lambert("#23282e"), x, 0.36, z);
    wheel.add(new THREE.Mesh(hub, lambert("#c9d0d8")));
    wheels.push(wheel);
  }
  return { group, body, wheels };
}

function technician(colour) {
  const group = new THREE.Group();
  const overall = lambert("#2c4a7c"), skin = lambert("#e8b48c");
  const legs = [-0.11, 0.11].map((z) => {
    const leg = add(group, box(0.17, 0.46, 0.17).translate(0, -0.23, 0), overall, 0, 0.46, z);
    return leg;
  });
  add(group, box(0.3, 0.5, 0.46), overall, 0, 0.7, 0);
  add(group, box(0.31, 0.12, 0.47), lambert(colour), 0, 0.82, 0);
  add(group, new THREE.IcosahedronGeometry(0.21, 1), skin, 0, 1.14, 0);
  add(group, new THREE.CylinderGeometry(0.2, 0.23, 0.13, 8), lambert(colour), 0, 1.29, 0);
  add(group, box(0.18, 0.04, 0.26), lambert(colour), 0.2, 1.24, 0);
  const arms = [-0.3, 0.3].map((z) => add(group, box(0.13, 0.42, 0.13).translate(0, -0.21, 0), overall, 0, 0.93, z));
  add(arms[1], box(0.42, 0.24, 0.18), lambert("#d9482b"), 0.02, -0.55, 0);
  return { group, legs, arms };
}

function eiffel() {
  const g = new THREE.Group(), iron = lambert("#a98467");
  const leg = new THREE.CylinderGeometry(0.5, 1.1, 9, 4);
  for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const l = add(g, leg, iron, x * 3.2, 4.2, z * 3.2);
    l.rotation.set(-z * 0.3, 0, x * 0.3);
  }
  add(g, box(6.4, 0.8, 6.4), iron, 0, 8.4, 0);
  add(g, new THREE.CylinderGeometry(1.7, 3.1, 8, 4).rotateY(Math.PI / 4), iron, 0, 12.6, 0);
  add(g, box(3.4, 0.6, 3.4), iron, 0, 16.6, 0);
  add(g, new THREE.CylinderGeometry(0.25, 1.6, 15, 4).rotateY(Math.PI / 4), iron, 0, 24.2, 0);
  add(g, box(1, 0.8, 1), iron, 0, 31.8, 0);
  return g;
}
function fourviere() {
  const g = new THREE.Group(), stone = lambert("#f3ead8"), slate = lambert("#8e9bab");
  add(g, new THREE.CylinderGeometry(17, 24, 9, 9), lambert("#86ad6f"), 0, 2, 0);
  add(g, box(13, 6, 7), stone, 0, 9.4, 0);
  add(g, new THREE.CylinderGeometry(0.2, 5.6, 3, 4).rotateY(Math.PI / 4).scale(1.6, 1, 0.9), slate, 0, 13.8, 0);
  for (const x of [-6.6, 6.6]) for (const z of [-3.4, 3.4]) {
    add(g, new THREE.CylinderGeometry(1.1, 1.3, 11, 8), stone, x, 11.6, z);
    add(g, new THREE.ConeGeometry(1.4, 1.8, 8), slate, x, 18, z);
  }
  return g;
}

export function createWorld(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setScissorTest(true);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.fog = new THREE.Fog("#ffffff", 70, 190);
  const hemi = new THREE.HemisphereLight("#ffffff", "#cfe0b8", 1.7);
  const sun = new THREE.DirectionalLight("#ffffff", 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 10, far: 130 });
  sun.shadow.normalBias = 0.05;
  sun.shadow.radius = 3;
  scene.add(hemi, sun, sun.target);

  // ---------- road ----------
  const samples = [];
  for (let i = 0; i <= 320; i++) {
    const p = ROAD.getPointAt(i / 320), d = ROAD.getTangentAt(i / 320);
    samples.push({ p, d, r: new THREE.Vector3(-d.z, 0, d.x) });
  }
  const roadLength = ROAD.getLength();
  // The road goes on past the depot and the customer, so the town has no edge.
  const along = (s) => {
    const u = Math.min(1, Math.max(0, s / roadLength)), p = ROAD.getPointAt(u), d = ROAD.getTangentAt(u);
    if (s < 0) { d.set(1, 0, 0); p.x += s; }
    if (s > roadLength) { d.set(1, 0, 0); p.x += s - roadLength; }
    return { p, d, r: new THREE.Vector3(-d.z, 0, d.x) };
  };
  for (let k = 1; k <= 22; k++) { samples.unshift(along(-k * 4)); samples.push(along(roadLength + k * 4)); }
  const roadDistance = (x, z) => samples.reduce((best, { p }) => Math.min(best, (p.x - x) ** 2 + (p.z - z) ** 2), 1e9) ** 0.5;
  add(scene, ribbon(7.4, 0.05, samples), lambert("#e9e3d6", { side: THREE.DoubleSide }), 0, 0, 0, false);
  add(scene, ribbon(5, 0.09, samples), lambert("#5b626d", { side: THREE.DoubleSide }), 0, 0, 0, false);
  const dashes = new THREE.InstancedMesh(box(1.3, 0.02, 0.14), lambert("#ffffff"), Math.floor((roadLength + 160) / 3));
  const o = new THREE.Object3D();
  for (let i = 0; i < dashes.count; i++) {
    const { p, d } = along(i * 3 - 80);
    o.position.copy(p).setY(0.11);
    o.rotation.set(0, Math.atan2(-d.z, d.x), 0); o.scale.set(1, 1, 1); o.updateMatrix();
    dashes.setMatrixAt(i, o.matrix);
  }
  dashes.receiveShadow = true;
  scene.add(dashes);

  // ---------- land, river, trees: one set per look ----------
  const looks = { green: new THREE.Group(), snow: new THREE.Group() };
  scene.add(looks.green, looks.snow);
  const land = new THREE.PlaneGeometry(300, 190, 110, 70).rotateX(-Math.PI / 2);
  const lp = land.attributes.position;
  for (let i = 0; i < lp.count; i++) {
    const x = lp.getX(i) + between(-0.7, 0.7), z = lp.getZ(i) + between(-0.7, 0.7);
    const river = Math.abs(x - riverX(z)), road = roadDistance(x, z);
    const hill = smooth((road - 26) / 40) * (4 + 5 * Math.sin(x * 0.06) * Math.cos(z * 0.08)) * smooth((river - 8) / 14) * (z < 0 ? 1 : 0.15);
    lp.setXYZ(i, x, river < 6 ? -2.4 : Math.max(0, hill) + (road > 9 ? between(0, 0.22) : 0), z);
  }
  const flat = land.toNonIndexed();
  flat.computeVertexNormals();
  const paint = (colours) => {
    const g = flat.clone(), n = g.attributes.position.count, c = new Float32Array(n * 3), tint = new THREE.Color();
    for (let i = 0; i < n; i += 3) {
      tint.set(pick(colours));
      for (let k = 0; k < 3; k++) tint.toArray(c, (i + k) * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    return g;
  };
  add(looks.green, paint(["#9cc77c", "#a5cd84", "#94c176", "#add28c"]), lambert("#ffffff", { vertexColors: true }), 0, 0, 0, false);
  add(looks.snow, paint(["#eef4f8", "#f7fafc", "#e6eef4", "#ffffff"]), lambert("#ffffff", { vertexColors: true }), 0, 0, 0, false);
  const water = add(scene, new THREE.PlaneGeometry(16, 190, 4, 60).rotateX(-Math.PI / 2), lambert("#4aa3cf"), 0, -0.75, 0, false);
  const wp = water.geometry.attributes.position;
  for (let i = 0; i < wp.count; i++) wp.setX(i, wp.getX(i) + riverX(wp.getZ(i)));
  const waterBase = wp.array.slice();

  const bridge = ROAD.getPointAt(0.5), stone = lambert("#d9cdb6");
  samples.filter(({ p }) => Math.abs(p.x - riverX(p.z)) < 8.5).forEach(({ p, d, r }, i) => {
    const yaw = Math.atan2(-d.z, d.x);
    add(scene, box(0.6, 0.5, 7.6), stone, p.x, -0.21, p.z, false).rotation.y = yaw;
    for (const s of [-3.7, 3.7]) add(scene, box(0.6, i % 5 ? 0.42 : 0.8, 0.3), stone, p.x + r.x * s, 0.3, p.z + r.z * s).rotation.y = yaw;
  });
  for (const dx of [-3, 3]) add(scene, box(1.2, 2.4, 7), stone, riverX(2) + dx, -1.3, 2);

  // ---------- buildings ----------
  const placed = [{ x: -60, z: 6, r: 10 }, { x: -60, z: 16, r: 8 }, { x: 61, z: -13.5, r: 8.5 }, { x: 60, z: -6, r: 7 }];
  const free = (x, z, r) => placed.every((b) => Math.hypot(b.x - x, b.z - z) > b.r + r) && Math.abs(x - riverX(z)) > 8 + r && roadDistance(x, z) > 3.9 + r;
  const blocks = [];
  const tryBlock = (x, z, yaw, w, d, h) => {
    const r = Math.max(w, d) / 2;
    if (!free(x, z, r)) return;
    placed.push({ x, z, r: r * 0.92 });
    blocks.push({ x, z, yaw, w, d, h });
  };
  for (const [offset, low, high, gap] of [[-6.9, 4, 7.5, 5], [-13.5, 6, 10.5, 5.5], [9, 1.8, 2.8, 7], [-20.5, 5, 12, 6]]) {
    for (let s = -50; s < roadLength + 50; s += gap * 0.34) {
      const { p, d } = along(s);
      const off = offset + between(-0.4, 0.4);
      tryBlock(p.x - d.z * off, p.z + d.x * off, Math.atan2(-d.z, d.x), between(3.6, 5), between(3.6, 4.6), between(low, high));
    }
  }
  const wallColours = ["#f6e7c8", "#f2dcb8", "#fbf1dd", "#efd3b0", "#f4cdb0", "#e8dfd0"], roofColours = ["#6e84a3", "#7c8ea8", "#5f7593", "#b9694f"];
  const walls = new THREE.InstancedMesh(box(1, 1, 1).translate(0, 0.5, 0), lambert("#ffffff"), blocks.length);
  const roofGeometry = new THREE.CylinderGeometry(0.36 * Math.SQRT2, 0.53 * Math.SQRT2, 1, 4).rotateY(Math.PI / 4).translate(0, 0.5, 0);
  const roofs = new THREE.InstancedMesh(roofGeometry, lambert("#ffffff"), blocks.length);
  const caps = new THREE.InstancedMesh(box(0.76, 0.1, 0.76), lambert("#ffffff"), blocks.length);
  const panes = [], awnings = [];
  const tint = new THREE.Color(), local = new THREE.Vector3(), euler = new THREE.Euler();
  blocks.forEach((b, i) => {
    const set = (mesh, y, sx, sy, sz) => { o.position.set(b.x, y, b.z); o.rotation.set(0, b.yaw, 0); o.scale.set(sx, sy, sz); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); };
    const roof = b.h > 3.4 ? 1.5 : 0.8;
    set(walls, 0, b.w, b.h, b.d);
    walls.setColorAt(i, tint.set(pick(wallColours)));
    set(roofs, b.h, b.w, roof, b.d);
    roofs.setColorAt(i, tint.set(pick(roofColours)));
    set(caps, b.h + roof, b.w, 1, b.d);
    euler.set(0, b.yaw, 0);
    const onFace = (list, x, y, z, turn, w, h) => {
      local.set(x, 0, z).applyEuler(euler);
      list.push({ x: b.x + local.x, y, z: b.z + local.z, yaw: b.yaw + turn, w, h });
    };
    for (let y = 1.9; y < b.h - 0.5; y += 1.25) {
      for (let k = 0; k < 3; k++) {
        const t = (k - 1) * 0.3;
        onFace(panes, t * b.w, y, b.d / 2, 0, 0.5, 0.78);
        onFace(panes, b.w / 2, y, t * b.d, Math.PI / 2, 0.5, 0.78);
        onFace(panes, -b.w / 2, y, t * b.d, -Math.PI / 2, 0.5, 0.78);
      }
    }
    if (random() < 0.7) onFace(awnings, 0, 1.28, b.d / 2 + 0.3, 0, b.w * 0.8, 1);
    onFace(panes, 0, 0.6, b.d / 2, 0, b.w * 0.66, 0.95);
  });
  const paneMaterial = lambert("#5d7f9e", { emissive: new THREE.Color("#ffcf6b"), emissiveIntensity: 0 });
  const windows = new THREE.InstancedMesh(box(1, 1, 0.06), paneMaterial, panes.length);
  panes.forEach((p, i) => { o.position.set(p.x, p.y, p.z); o.rotation.set(0, p.yaw, 0); o.scale.set(p.w, p.h, 1); o.updateMatrix(); windows.setMatrixAt(i, o.matrix); });
  const shades = new THREE.InstancedMesh(box(1, 0.1, 0.8), lambert("#ffffff"), awnings.length);
  awnings.forEach((p, i) => { o.position.set(p.x, p.y, p.z); o.rotation.set(0.35, p.yaw, 0, "YXZ"); o.scale.set(p.w, 1, 1); o.updateMatrix(); shades.setMatrixAt(i, o.matrix); shades.setColorAt(i, tint.set(pick(["#d9604a", "#3d8f73", "#e0a93b", "#4a6fc2"]))); });
  o.rotation.order = "XYZ";
  for (const mesh of [walls, roofs, caps, shades]) { mesh.castShadow = mesh.receiveShadow = true; }
  scene.add(walls, roofs, windows, shades);
  // Snow lies on every roof.
  o.scale.set(1, 1, 1);
  const snowCaps = new THREE.InstancedMesh(box(0.82, 0.16, 0.82), lambert("#ffffff"), blocks.length);
  snowCaps.instanceMatrix.copy(caps.instanceMatrix);
  looks.snow.add(snowCaps);

  // ---------- trees ----------
  const spots = [];
  for (let i = 0; i < 2600 && spots.length < 420; i++) {
    const x = between(-95, 95), z = between(-55, 52), r = between(0.7, 1.35);
    if (!free(x, z, r * 0.7) || (z > 0 && roadDistance(x, z) < 6 + r)) continue;
    spots.push({ x, z, r, pine: random() < 0.35 });
    placed.push({ x, z, r: r * 0.6 });
  }
  const groundY = (x, z) => {
    const hit = new THREE.Raycaster(new THREE.Vector3(x, 60, z), new THREE.Vector3(0, -1, 0)).intersectObject(looks.green.children[0])[0];
    return hit ? hit.point.y : 0;
  };
  looks.green.updateMatrixWorld(true);
  const leaf = new THREE.IcosahedronGeometry(1, 0).scale(1, 1.15, 1).translate(0, 2, 0);
  const pine = mergeGeometries([0, 1, 2].map((k) => new THREE.ConeGeometry(1.05 - k * 0.25, 1.3, 6).translate(0, 1.2 + k * 0.75, 0)));
  const trunk = new THREE.CylinderGeometry(0.12, 0.18, 1.4, 5).translate(0, 0.6, 0);
  spots.forEach((s) => { s.y = groundY(s.x, s.z); });
  const forest = (group, geometry, list, colours) => {
    const mesh = new THREE.InstancedMesh(geometry, lambert("#ffffff"), list.length);
    list.forEach((s, i) => { o.position.set(s.x, s.y, s.z); o.rotation.set(0, s.x, 0); o.scale.setScalar(s.r); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); mesh.setColorAt(i, tint.set(pick(colours))); });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  const round = spots.filter((s) => !s.pine), pines = spots.filter((s) => s.pine);
  forest(scene, trunk, spots, ["#8a6a4f", "#7a5c44"]);
  forest(looks.green, leaf, round, ["#5fa05a", "#74b062", "#4f9155", "#8bbf5e", "#e6a24a"]);
  forest(looks.green, pine, pines, ["#3f7f5a", "#4a8c62"]);
  forest(looks.snow, leaf, round, ["#f4f8fb", "#e3ecf3", "#d8e5ee"]);
  forest(looks.snow, pine, pines, ["#cfe0e6", "#e9f1f5", "#b9d2d4"]);

  // ---------- street lamps and passers-by ----------
  const lampSpots = [];
  for (let s = -48; s < roadLength + 48; s += 9) {
    const { p, r } = along(s), side = Math.round(s / 9) % 2 ? 3.35 : -3.35;
    if (Math.abs(p.x - riverX(p.z)) > 9 && Math.abs(p.x - 60) > 6 && Math.abs(p.x + 60) > 10) lampSpots.push(p.clone().addScaledVector(r, side));
  }
  const bulbMaterial = lambert("#fff6d8", { emissive: new THREE.Color("#ffd98a"), emissiveIntensity: 0 });
  const poles = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.05, 0.08, 2.5, 5).translate(0, 1.25, 0), lambert("#3b434d"), lampSpots.length);
  const bulbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.24, 0).translate(0, 2.6, 0), bulbMaterial, lampSpots.length);
  lampSpots.forEach((p, i) => { o.position.copy(p); o.rotation.set(0, 0, 0); o.scale.setScalar(1); o.updateMatrix(); poles.setMatrixAt(i, o.matrix); bulbs.setMatrixAt(i, o.matrix); });
  poles.castShadow = true;
  scene.add(poles, bulbs);
  const PEOPLE = 34;
  const coats = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.13, 0.24, 0.85, 6).translate(0, 0.5, 0), lambert("#ffffff"), PEOPLE);
  const heads = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.17, 1).translate(0, 1.08, 0), lambert("#ffffff"), PEOPLE);
  const walkers = Array.from({ length: PEOPLE }, (_, i) => {
    coats.setColorAt(i, tint.set(pick(["#c2504a", "#3d6fb5", "#e0a93b", "#4d8f6c", "#7a5ea8", "#37414d"])));
    heads.setColorAt(i, tint.set(pick(["#f0c6a0", "#c98f66", "#8a5a3c"])));
    return { s: between(-40, roadLength + 40), side: pick([-3.15, 3.15]), pace: between(0.7, 1.4) * pick([-1, 1]) };
  });
  coats.castShadow = heads.castShadow = true;
  coats.frustumCulled = heads.frustumCulled = false;
  scene.add(coats, heads);
  function walkPeople() {
    const span = roadLength + 80;
    walkers.forEach((w, i) => {
      const { p, r } = along(((w.s + w.pace * time + 40) % span + span) % span - 40);
      o.position.copy(p).addScaledVector(r, w.side); o.position.y = 0.08 + Math.abs(Math.sin(time * 6 * Math.abs(w.pace) + i)) * 0.07;
      o.rotation.set(0, 0, 0); o.scale.setScalar(1); o.updateMatrix();
      coats.setMatrixAt(i, o.matrix); heads.setMatrixAt(i, o.matrix);
    });
    coats.instanceMatrix.needsUpdate = heads.instanceMatrix.needsUpdate = true;
  }

  // ---------- depot and customer ----------
  const ink = `#${INK.getHexString()}`;
  const depot = new THREE.Group();
  depot.position.set(-60, 0, 6);
  add(depot, box(19, 0.1, 15), lambert("#cfd3d6"), 0, 0.03, 3.4, false);
  add(depot, box(13, 4.6, 7), lambert("#f7f3ea"), 0, 2.3, -2);
  add(depot, box(13.6, 0.5, 7.6), lambert("#39506f"), 0, 4.8, -2);
  for (const x of [-4, 0, 4]) {
    add(depot, box(3, 2.9, 0.1), lambert("#7d91aa"), x, 1.45, 1.53, false);
    for (let y = 0.5; y < 2.9; y += 0.55) add(depot, box(3, 0.06, 0.14), lambert("#667b95"), x, y, 1.56, false);
  }
  for (const [x, z, h] of [[7.8, 2, 0.9], [7.8, 3, 0.9], [7.8, 2.5, 1.7]]) add(depot, box(0.9, 0.9, 0.9), lambert("#c99a5b"), x, h - 0.4, z);
  for (const x of [-7.4, -5]) { const parked = van("#9aa6b4"); parked.group.position.set(x, 0, 4.6); parked.group.rotation.y = Math.PI / 2; depot.add(parked.group); }
  scene.add(depot);

  const shop = new THREE.Group();
  shop.position.set(60, 0, -13);
  add(shop, box(11, 0.12, 9), lambert("#e3dccd"), 0, 0.04, 2, false);
  add(shop, box(8, 4.4, 6), lambert("#fbefd6"), 0, 2.2, 0);
  add(shop, box(8.5, 0.4, 6.5), lambert("#b9573f"), 0, 4.6, 0);
  add(shop, box(2.2, 1.6, 0.1), lambert("#8fc4dd", { emissive: new THREE.Color("#ffcf6b"), emissiveIntensity: 0.25 }), -2.3, 1.45, 3.03, false);
  add(shop, box(2.2, 1.6, 0.1), lambert("#8fc4dd", { emissive: new THREE.Color("#ffcf6b"), emissiveIntensity: 0.25 }), 2.3, 1.45, 3.03, false);
  add(shop, box(1.3, 2.3, 0.1), lambert("#3a2a22"), 0, 1.15, 3.03, false);
  for (let k = 0; k < 10; k++) add(shop, box(0.8, 0.1, 1.5), lambert(k % 2 ? "#ffffff" : "#d9604a"), -3.6 + k * 0.8, 2.72, 3.65).rotation.x = 0.38;
  for (const x of [-3.2, 3.2]) {
    add(shop, new THREE.CylinderGeometry(0.55, 0.55, 0.08, 8), lambert("#ffffff"), x, 0.85, 5);
    add(shop, box(0.1, 0.8, 0.1), lambert(ink), x, 0.44, 5);
    add(shop, new THREE.ConeGeometry(1.25, 0.6, 8), lambert("#e0a93b"), x, 2.5, 5);
    add(shop, box(0.07, 1.6, 0.07), lambert(ink), x, 1.65, 5);
  }
  scene.add(shop);
  for (const [w, d, x, y, z] of [[13.4, 7.4, -60, 5.1, 4], [8.3, 6.3, 60, 4.86, -13]]) add(looks.snow, box(w, 0.22, d), lambert("#ffffff"), x, y, z);
  const boards = new THREE.Group();
  scene.add(boards);
  const landmarks = { paris: eiffel(), lyon: fourviere() };
  landmarks.paris.position.set(27, 0, -52); landmarks.paris.scale.setScalar(0.85);
  landmarks.lyon.position.set(26, 0, -54);
  scene.add(landmarks.paris, landmarks.lyon);

  const boat = new THREE.Group();
  add(boat, box(1.7, 0.5, 5.4), lambert("#ffffff"), 0, 0, 0);
  add(boat, box(1.3, 0.6, 3), lambert("#5d7f9e"), 0, 0.5, -0.3);
  add(boat, box(1.4, 0.1, 3.2), lambert("#d9604a"), 0, 0.86, -0.3);
  scene.add(boat);
  const balloon = new THREE.Group();
  add(balloon, new THREE.IcosahedronGeometry(2.6, 1), lambert("#e0a93b"), 0, 0, 0);
  add(balloon, new THREE.CylinderGeometry(2.63, 2.63, 0.8, 10), lambert("#d9604a"), 0, 0, 0);
  add(balloon, box(1, 0.8, 1), lambert("#8a6a4f"), 0, -4, 0);
  scene.add(balloon);
  const clouds = [];
  for (let i = 0; i < 7; i++) {
    const cloud = new THREE.Group();
    for (let k = 0; k < 4; k++) add(cloud, new THREE.IcosahedronGeometry(between(1.5, 2.9), 0), lambert("#ffffff", { fog: false }), k * 2.5 - 4, between(-0.4, 0.5), between(-1, 1), false);
    cloud.position.set(-90 + i * 30, between(21, 29), between(-62, -36));
    scene.add(cloud); clouds.push(cloud);
  }

  // ---------- what differs between the two halves ----------
  const flakes = 1100;
  const sides = [RED, GREEN].map((colour, index) => {
    const group = new THREE.Group();
    scene.add(group);
    const truck = van(`#${colour.getHexString()}`), tech = technician(`#${colour.getHexString()}`);
    group.add(truck.group, tech.group);
    const parcel = add(group, box(0.8, 0.6, 0.6), lambert("#e0a93b"));
    const alarm = new THREE.Group();
    add(alarm, new THREE.ConeGeometry(0.42, 1.3, 5).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color: RED }), 0, 0.75, 0, false);
    add(alarm, new THREE.IcosahedronGeometry(0.27, 0), new THREE.MeshBasicMaterial({ color: RED }), 0, -0.25, 0, false);
    const tick = new THREE.Group(), ok = new THREE.MeshBasicMaterial({ color: GREEN });
    add(tick, box(0.34, 0.95, 0.34), ok, -0.42, -0.08, 0, false).rotation.z = 0.75;
    add(tick, box(0.34, 1.8, 0.34), ok, 0.36, 0.28, 0, false).rotation.z = -0.65;
    alarm.position.set(60, 7, -12); tick.position.set(60, 7, -12);
    group.add(alarm, tick);
    const pool = (geometry, material, n) => {
      const mesh = new THREE.InstancedMesh(geometry, material, n);
      mesh.frustumCulled = false; mesh.count = 0;
      for (let i = 0; i < n; i++) mesh.setColorAt(i, tint.set("#ffffff"));
      group.add(mesh);
      return mesh;
    };
    const snow = new THREE.Points(new THREE.BufferGeometry(), new THREE.PointsMaterial({ color: "#ffffff", size: 0.34, transparent: true, opacity: 0.95 }));
    snow.geometry.setAttribute("position", new THREE.Float32BufferAttribute(Float32Array.from({ length: flakes * 3 }, (_, i) => (i % 3 === 1 ? between(0, 26) : between(-32, 32))), 3));
    snow.frustumCulled = false;
    group.add(snow);
    return {
      index, group, truck, tech, parcel, alarm, tick, snow, colour,
      puffs: pool(new THREE.IcosahedronGeometry(1, 0), lambert("#ffffff", { transparent: true, opacity: 0.75 }), 40),
      bits: pool(box(0.26, 0.26, 0.05), new THREE.MeshBasicMaterial({ color: "#ffffff" }), 160),
      puffList: [], bitList: [], puffClock: 0,
      yaw: null, lane: 1, focus: new THREE.Vector3(), zoom: 24, stepIndex: -1, wasDone: false, night: 0, season: "spring",
      camera: new THREE.PerspectiveCamera(32, 1, 1, 400), bubble: new THREE.Vector3(),
    };
  });

  let time = 0, spin = 0, tilt = 0, zoomFactor = 1, width = 0, height = 0;
  const right = new THREE.Vector3(), here = new THREE.Vector3(), dir = new THREE.Vector3();
  const DOOR = new THREE.Vector3(60, 0, -9.6);
  function burst(s, at, colours, n, up) {
    for (let i = 0; i < n && s.bitList.length < 160; i++) {
      s.bitList.push({ x: at.x, y: at.y, z: at.z, vx: between(-5, 5), vy: between(up * 0.6, up), vz: between(-4, 5), a: random() * 6, born: time, colour: new THREE.Color(pick(colours)) });
    }
  }

  // Places truck, technician and effects for one half. `state` comes from story.stateAt.
  function pose(s, state, dt) {
    const { step, p } = state;
    const driving = step.do === "drive" && !state.done;
    const toCustomer = step.do === "drive" ? step.to === "customer" : state.at === "customer";
    const eased = p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2; // speeds up, then brakes
    const u = step.do === "drive" ? (toCustomer ? eased : 1 - eased) : toCustomer ? 1 : 0;
    ROAD.getPointAt(u, here); ROAD.getTangentAt(u, dir);
    const heading = step.do === "drive" && !toCustomer ? -1 : 1;
    s.lane += (heading - s.lane) * (1 - Math.exp(-5 * dt));
    right.set(-dir.z, 0, dir.x);
    here.addScaledVector(right, 1.25 * s.lane);
    const speed = driving ? Math.min(1, 4 * p * (1 - p) * 1.6) : 0;
    const g = s.truck.group;
    g.position.set(here.x, 0.1, here.z);
    const yaw = Math.atan2(-dir.z * heading, dir.x * heading);
    if (s.yaw === null || dt === 0) s.yaw = yaw;
    s.yaw += Math.atan2(Math.sin(yaw - s.yaw), Math.cos(yaw - s.yaw)) * (1 - Math.exp(-9 * dt));
    g.rotation.y = s.yaw;
    s.truck.body.position.y = speed * 0.05 * Math.sin(time * 23) + (driving ? 0.02 : 0);
    s.truck.body.rotation.z = driving ? 0.03 * (p < 0.15 ? 1 : p > 0.85 ? -1 : 0) : 0;
    for (const wheel of s.truck.wheels) wheel.rotation.z = -u * roadLength / 0.36;

    // Technician: walks to the door, works inside, walks back.
    const t = s.tech.group;
    const working = step.do === "work" && !state.done;
    const walk = !working ? -1 : p < 0.18 ? p / 0.18 : p > 0.84 ? (1 - p) / 0.16 : 2;
    const outside = walk >= 0 && walk <= 1;
    t.visible = outside || (toCustomer && !driving && !working && step.do !== "wait");
    if (outside) {
      t.position.set(here.x + 0.3 + (DOOR.x - here.x - 0.3) * walk, 0.1, here.z - 1.1 + (DOOR.z - here.z + 1.1) * walk);
      t.rotation.y = p < 0.5 ? Math.PI / 2 : -Math.PI / 2;
    } else { t.position.set(here.x + 2.7, 0.1, here.z - 0.9); t.rotation.y = -1.1; }
    const swing = outside ? Math.sin(time * 13) * 0.7 : 0;
    s.tech.legs[0].rotation.z = swing; s.tech.legs[1].rotation.z = -swing;
    s.tech.arms[0].rotation.z = -swing; s.tech.arms[1].rotation.z = swing * 0.5;
    const cheer = state.done || step.tone === "good";
    if (t.visible && !outside) { t.position.y = 0.1 + (cheer ? Math.abs(Math.sin(time * 7)) * 0.45 : 0); if (cheer) s.tech.arms[0].rotation.z = 2.8; }

    // The predicted part hops into the van at the depot.
    s.parcel.visible = step.do === "load" && p < 0.92;
    if (s.parcel.visible) {
      const k = smooth((p - 0.2) / 0.6);
      s.parcel.position.set(here.x - 1 - 5 * (1 - k), 0.5 + Math.sin(k * Math.PI) * 3.4 + k * 0.8, here.z - 6 * (1 - k));
      s.parcel.rotation.y = k * 6;
    }

    const solved = state.solved;
    s.alarm.visible = !solved; s.tick.visible = solved;
    s.alarm.position.y = 7.2 + Math.sin(time * 4) * 0.3; s.alarm.rotation.y = time * 2.4;
    s.alarm.scale.setScalar(1.5 + 0.2 * Math.sin(time * 8));
    s.tick.position.y = 6.9 + Math.sin(time * 2) * 0.2; s.tick.rotation.y = Math.sin(time * 1.4) * 0.6;

    if (state.index !== s.stepIndex || state.done !== s.wasDone) {
      const at = new THREE.Vector3(60, 5.5, -8);
      if (dt > 0 && step.tone === "good" && !state.done) burst(s, at, ["#1f9d6b", "#ffd34d", "#2456d6", "#d9604a", "#ffffff"], 110, 13);
      if (dt > 0 && step.do === "invoice" && !state.done) burst(s, at, state.gain ? ["#ffcf3d", "#f0b21e", "#ffe28a"] : ["#c5cbd3", "#e3e7ec"], state.gain ? 130 : 22, 12);
      s.stepIndex = state.index; s.wasDone = state.done;
    }

    // Days go by while the customer waits.
    s.night = step.do === "wait" && !state.done ? 0.5 - 0.5 * Math.cos(p * Math.min(step.days, 4) * 2 * Math.PI) : s.night * Math.exp(-4 * dt);
    s.season = state.season === "winter" ? "winter" : state.season === "summer" ? "summer" : "spring";

    s.puffClock += dt * speed;
    if (s.puffClock > 0.07) {
      s.puffClock = 0;
      s.puffList.push({ x: here.x - dir.x * heading * 1.8, y: 0.45, z: here.z - dir.z * heading * 1.8, born: time, size: between(0.2, 0.38) });
      if (s.puffList.length > 40) s.puffList.shift();
    }
    s.puffList = s.puffList.filter((q) => time - q.born < 0.9 && time >= q.born);
    s.puffList.forEach((q, i) => { const a = (time - q.born) / 0.9; o.position.set(q.x, q.y + a * 1.1, q.z); o.rotation.set(a, a, 0); o.scale.setScalar(q.size * (0.5 + 1.4 * a) * (1 - a * a)); o.updateMatrix(); s.puffs.setMatrixAt(i, o.matrix); });
    s.puffs.count = s.puffList.length; s.puffs.instanceMatrix.needsUpdate = true;
    s.bitList = s.bitList.filter((q) => time - q.born < 2.4 && time >= q.born);
    s.bitList.forEach((q, i) => { const a = time - q.born; o.position.set(q.x + q.vx * a, Math.max(0.15, q.y + q.vy * a - 7.5 * a * a), q.z + q.vz * a); o.rotation.set(q.a + a * 7, a * 5, 0); o.scale.setScalar(Math.min(1.3, (2.4 - a) * 2)); o.updateMatrix(); s.bits.setMatrixAt(i, o.matrix); s.bits.setColorAt(i, q.colour); });
    s.bits.count = s.bitList.length; s.bits.instanceMatrix.needsUpdate = true; if (s.bits.instanceColor) s.bits.instanceColor.needsUpdate = true;

    // Camera follows the truck and looks ahead; it comes closer when something happens at a stop.
    const ahead = driving ? 4.5 * heading * speed : 0;
    const goal = new THREE.Vector3(here.x + dir.x * ahead, 1.5, here.z + dir.z * ahead);
    const zoom = driving ? 27 + 6 * speed : 30;
    if (!driving) { goal.x = toCustomer ? 60 : -59; goal.z = toCustomer ? -9 : 12; goal.y = 2.8; }
    const ease = dt === 0 ? 1 : 1 - Math.exp(-3.2 * dt);
    s.focus.lerp(goal, ease);
    s.zoom += (zoom - s.zoom) * ease;
    s.bubble.copy(toCustomer && !driving ? new THREE.Vector3(60, 9.6, -12) : new THREE.Vector3(here.x, 3.4, here.z));
  }

  function look(s, aspect, menu) {
    const distance = (menu ? 92 : s.zoom) * zoomFactor * Math.max(1, 1.05 / aspect);
    const azimuth = spin + (menu ? 0.25 * Math.sin(time * 0.12) : 0.16 * Math.sin(time * 0.2 + s.index * 0.01));
    const elevation = Math.min(1.35, Math.max(0.2, (menu ? 0.36 : 0.56) + tilt));
    const f = menu ? new THREE.Vector3(aspect > 1 ? -16 : 0, 7, -8) : s.focus;
    s.camera.position.set(f.x + Math.sin(azimuth) * Math.cos(elevation) * distance, f.y + Math.sin(elevation) * distance, f.z + Math.cos(azimuth) * Math.cos(elevation) * distance);
    s.camera.lookAt(f);
    if (s.camera.aspect !== aspect) { s.camera.aspect = aspect; s.camera.updateProjectionMatrix(); }
  }

  const skyColour = new THREE.Color();
  function drawSide(s, view, menu) {
    for (const other of sides) other.group.visible = other === s;
    const winter = s.season === "winter", mood = SEASONS[s.season], n = s.night;
    looks.snow.visible = winter; looks.green.visible = !winter; s.snow.visible = winter && !menu;
    if (menu) s.alarm.visible = true;
    skyColour.set(mood.sky).lerp(NIGHT, n * 0.92);
    scene.background.copy(skyColour); scene.fog.color.copy(skyColour);
    const far = menu ? 115 : 48;
    scene.fog.near = far; scene.fog.far = far + 110;
    hemi.color.set(mood.sky2).lerp(tint.set("#5a6fae"), n); hemi.groundColor.set(mood.ground2).lerp(tint.set("#2a3358"), n); hemi.intensity = 1.75 - 0.9 * n;
    sun.color.set(mood.sun); sun.intensity = mood.sunPower * (1 - 0.9 * n);
    paneMaterial.emissiveIntensity = bulbMaterial.emissiveIntensity = 1.1 * n;
    const f = menu ? new THREE.Vector3(0, 0, 0) : s.focus, reach = menu ? 78 : 36;
    if (sun.shadow.camera.right !== reach) { Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach }); sun.shadow.camera.updateProjectionMatrix(); }
    sun.target.position.copy(f);
    sun.position.set(f.x - 26, f.y + 52, f.z + 24);
    if (s.snow.visible) {
      const a = s.snow.geometry.attributes.position;
      for (let i = 0; i < flakes; i++) { const y = a.getY(i) - 0.055; a.setY(i, y < 0 ? 26 : y); }
      a.needsUpdate = true;
      s.snow.position.set(s.focus.x, 0, s.focus.z);
    }
    const bottom = height - view.y - view.h;
    renderer.setViewport(view.x, bottom, view.w, view.h);
    renderer.setScissor(view.x, bottom, view.w, view.h);
    renderer.render(scene, s.camera);
  }

  const halves = () => {
    if (width < 760) { const h = height / 2; return [{ x: 0, y: 0, w: width, h: h - 1 }, { x: 0, y: h + 1, w: width, h: h - 1 }]; }
    const w = width / 2;
    return [{ x: 0, y: 0, w: w - 1.5, h: height }, { x: w + 1.5, y: 0, w: w - 1.5, h: height }];
  };
  function resize() {
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (!width || !height) return;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
  }

  // Drag turns the camera, wheel zooms. Both halves move together.
  const held = new Map();
  canvas.addEventListener("pointerdown", (e) => { held.set(e.pointerId, e); canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    const last = held.get(e.pointerId);
    if (!last) return;
    spin -= (e.clientX - last.clientX) * 0.005; tilt += (e.clientY - last.clientY) * 0.004;
    tilt = Math.min(0.7, Math.max(-0.35, tilt));
    held.set(e.pointerId, e);
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, (e) => held.delete(e.pointerId));
  canvas.addEventListener("wheel", (e) => { e.preventDefault(); zoomFactor = Math.min(2.2, Math.max(0.5, zoomFactor * Math.exp(e.deltaY * 0.001))); }, { passive: false });

  function setPlace({ agency, depotName, customerName }) {
    landmarks.paris.visible = agency === "paris"; landmarks.lyon.visible = agency === "lyon";
    boards.clear();
    const a = sign(depotName, 8.4, 1.15, "#39506f"); a.position.set(-60, 3.75, 7.62);
    const b = sign(customerName, 6.6, 0.95, "#b9573f"); b.position.set(60, 3.75, -9.94);
    boards.add(a, b);
  }

  // states: [before, after] from story.stateAt, or null in the menu.
  function update(dt, states) {
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) resize();
    if (!width) return;
    time += dt;
    for (let i = 0; i < wp.count; i++) wp.setY(i, waterBase[i * 3 + 1] + 0.1 * Math.sin(time * 1.6 + i * 1.7));
    wp.needsUpdate = true;
    const bz = ((time * 3.2 + 40) % 180) - 90;
    walkPeople();
    boat.position.set(riverX(bz) + 2.4, -0.45, bz);
    boat.rotation.y = Math.atan(3.2 * 0.07 * Math.cos(bz * 0.07));
    balloon.position.set(-30 + 12 * Math.sin(time * 0.05), 17 + Math.sin(time * 0.6), -30);
    clouds.forEach((c, i) => { c.position.x = ((c.position.x + dt * (0.7 + i * 0.08) + 110) % 220) - 110; });
    if (!states) {
      const s = sides[0];
      s.season = "spring"; s.night = 0; s.truck.group.visible = true; s.tech.group.visible = false; s.parcel.visible = false; s.tick.visible = false;
      s.puffs.count = s.bits.count = 0;
      ROAD.getPointAt(0, here); s.truck.group.position.set(here.x, 0.1, here.z + 1.25); s.truck.group.rotation.y = 0;
      s.alarm.position.y = 6.6 + Math.sin(time * 4) * 0.3; s.alarm.rotation.y = time * 2.4; s.alarm.scale.setScalar(2);
      look(s, width / height, true);
      drawSide(s, { x: 0, y: 0, w: width, h: height }, true);
      return;
    }
    const view = halves();
    sides.forEach((s, i) => { pose(s, states[i], dt); look(s, view[i].w / view[i].h, false); drawSide(s, view[i], false); });
  }

  // Forget smoothing and effects, so a restart begins exactly at the depot.
  function reset() {
    for (const s of sides) Object.assign(s, { yaw: null, lane: 1, stepIndex: -1, wasDone: false, night: 0, puffList: [], bitList: [], zoom: 24 }), s.focus.set(-59, 2.6, 12);
    spin = tilt = 0; zoomFactor = 1;
  }

  // Screen position (CSS px in the canvas) of the speech bubble of one half.
  const projected = new THREE.Vector3();
  function bubbleAt(i) {
    const view = halves()[i], s = sides[i];
    projected.copy(s.bubble).project(s.camera);
    return { x: view.x + (projected.x + 1) / 2 * view.w, y: view.y + (1 - projected.y) / 2 * view.h, view };
  }

  resize();
  reset();
  return { update, reset, setPlace, bubbleAt, resize };
}
