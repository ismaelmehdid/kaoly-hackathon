// 3D view: one canvas, two halves (Before | After), same camera and clock.
// Interface and data formats: pipeline/sim_context.md.
import * as THREE from "three";
import { OrbitControls } from "./vendor/OrbitControls.js";
import { mergeGeometries } from "./vendor/BufferGeometryUtils.js";
import { V } from "./engine.js";

const ISLAND = [ // per agency: radius in world units, centre on the table, place of the name (in radii)
  { radius: 10, x: 1.9, z: -4.2, name: [0.1, 0.98] },
  { radius: 7, x: -5.6, z: 7.2, name: [0.2, 0.75] },
];
const MAX_TRUCKS = 4000, MAX_PULSES = 256, MAX_DROPS = 128;
const TOWER_MAX = 8.5, COIN_MAX = 2.4;      // height of the highest stack at the end of the window
const DRIVE_S = [1.2, 1.6], POP_S = 0.18;   // real seconds on screen
const PULSE_S = 0.9, DROP_S = 0.5, MORPH_S = 0.6;
const STACK_UNDER = 760;                    // px: below this the halves are stacked

// Cheap deterministic hash, 0..1. Only used for decoration (scatter, tile height).
function hash(i, salt) {
  let h = Math.imul(i + 1, 374761393) + Math.imul(salt + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// First index with time > t.
function upper(time, n, t) {
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (time[m] <= t) lo = m + 1; else hi = m; }
  return lo;
}

function painted(geometry, shade) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute("uv");
  const n = g.attributes.position.count;
  g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade), 3));
  return g;
}

// Truck facing +z, about 1 unit long. Vertex colours multiply the instance colour.
function truckGeometry() {
  const box = (w, h, d, x, y, z, shade) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), shade);
  return mergeGeometries([
    box(0.46, 0.44, 0.62, 0, 0.36, -0.17, 1),
    box(0.44, 0.3, 0.28, 0, 0.29, 0.32, 0.72),
    box(0.5, 0.14, 0.16, 0, 0.09, -0.3, 0.2),
    box(0.5, 0.14, 0.16, 0, 0.09, 0.3, 0.2),
  ]);
}

function textSprite(text, height, color, weight, paper) {
  const px = 96, c = document.createElement("canvas"), g = c.getContext("2d");
  const font = `${weight} ${px}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`;
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 24;
  c.height = Math.round(px * 1.3);
  g.font = font;
  if (paper) {
    g.fillStyle = paper; g.globalAlpha = 0.82;
    g.beginPath(); g.roundRect(0, 0, c.width, c.height, 24); g.fill();
    g.globalAlpha = 1;
  }
  g.textBaseline = "middle";
  g.fillStyle = color;
  g.fillText(text, 12, c.height / 2);
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthWrite: false }));
  s.scale.set(height * c.width / c.height, height, 1);
  return s;
}

export function createScene(canvas, base, geo, engine) {
  const css = getComputedStyle(document.documentElement);
  const cssVar = (name) => css.getPropertyValue(name).trim();
  const color = (name) => new THREE.Color(cssVar(name));
  const C = {
    bg: color("--bg"), red: color("--before"), green: color("--after"), blue: color("--accent"),
    gold: color("--warn").lerp(new THREE.Color("#ffd34d"), 0.45),
    truck: new THREE.Color("#cdd3da"),
    land: color("--line").lerp(new THREE.Color("#d3dfcd"), 0.8),
    divider: color("--ink").lerp(color("--bg"), 0.6),
  };
  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.autoClear = false;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 300);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xe9e2d2, 2.1));
  const sun = new THREE.DirectionalLight(0xfff6e6, 2);
  sun.position.set(-14, 30, 14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 21, bottom: -21, near: 5, far: 70 });
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  const m4 = new THREE.Matrix4(), quat = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0), tint = new THREE.Color();

  // ---------- land (shared by both halves) ----------
  const places = base.places, nPlaces = places.length;
  const pX = new Float32Array(nPlaces), pY = new Float32Array(nPlaces), pZ = new Float32Array(nPlaces);
  const depots = [];
  const frame = []; // points the home view must contain
  base.agencies.forEach((agency, a) => {
    const { hex_km, cells } = geo[agency.key], spot = ISLAND[a];
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const [x, z] of cells) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    let reach = 0;
    for (const [x, z] of cells) reach = Math.max(reach, Math.hypot(x - cx, z - cz));
    const k = spot.radius / (reach + hex_km / 2);
    const toX = (x) => spot.x + (x - cx) * k, toZ = (z) => spot.z + (z - cz) * k;

    const r = hex_km * k / Math.sqrt(3);
    const hexes = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(r * 0.985, r * 0.985, 1, 6).translate(0, -0.5, 0),
      new THREE.MeshLambertMaterial({ flatShading: true }), cells.length);
    const tops = cells.map((_, i) => 0.06 * Math.floor(hash(i, 7) * 4));
    cells.forEach(([x, z], i) => {
      m4.compose(pos.set(toX(x), tops[i], toZ(z)), quat.identity(), scl.set(1, 0.9 + tops[i], 1));
      hexes.setMatrixAt(i, m4);
      frame.push(new THREE.Vector3(toX(x), 0, toZ(z)));
      hexes.setColorAt(i, tint.copy(C.land).multiplyScalar(0.96 + 0.07 * hash(i, 8)));
    });
    hexes.castShadow = hexes.receiveShadow = true;
    scene.add(hexes);

    const groundAt = (x, z) => {
      let best = 1e9, y = 0;
      cells.forEach((c, i) => { const d = (c[0] - x) ** 2 + (c[1] - z) ** 2; if (d < best) { best = d; y = tops[i]; } });
      return y;
    };
    places.forEach((p, i) => {
      if (p[0] !== a) return;
      pX[i] = toX(p[3]); pZ[i] = toZ(p[4]); pY[i] = groundAt(p[3], p[4]);
    });

    // Drawn just behind its true point, so the tower of its own postcode does not stand in the building.
    const depot = { x: toX(0), y: groundAt(0, 0), z: toZ(0) - 0.75 };
    depots.push(depot);
    const wall = new THREE.MeshLambertMaterial({ color: "#ffffff", flatShading: true });
    const dark = new THREE.MeshLambertMaterial({ color: cssVar("--ink"), flatShading: true });
    const roof = new THREE.MeshLambertMaterial({ color: "#8b96a5", flatShading: true });
    const building = new THREE.Group();
    const part = (geometry, material, x, y, z) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z); mesh.castShadow = true; building.add(mesh);
    };
    part(new THREE.BoxGeometry(1.05, 0.5, 0.75), wall, 0, 0.25, 0);
    part(new THREE.BoxGeometry(1.15, 0.1, 0.85), roof, 0, 0.55, 0);
    part(new THREE.BoxGeometry(0.4, 0.32, 0.04), dark, 0, 0.17, 0.38);
    part(new THREE.BoxGeometry(0.05, 1.5, 0.05), dark, -0.4, 1.3, 0);
    part(new THREE.BoxGeometry(0.55, 0.32, 0.04), new THREE.MeshLambertMaterial({ color: C.blue }), -0.12, 1.86, 0);
    building.position.set(depot.x, depot.y, depot.z);
    scene.add(building);
    const tag = textSprite(agency.depot, 0.66, cssVar("--ink"), 600, cssVar("--bg"));
    tag.position.set(depot.x, depot.y + 2.45, depot.z);
    tag.renderOrder = 3;
    tag.material.depthTest = false;
    scene.add(tag);

    const name = textSprite(agency.name, 1.25, cssVar("--ink"), 700);
    name.position.set(spot.x + spot.radius * spot.name[0], 0, spot.z + spot.radius * spot.name[1]);
    scene.add(name);
  });

  const table = new THREE.Mesh(new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.1 }));
  table.position.y = -0.92;
  table.receiveShadow = true;
  scene.add(table);

  // ---------- things that differ between the halves ----------
  const visitPlace = base.visits.place, visitAgency = base.visits.agency, visitDrive = base.visits.drive;
  let maxDrive = 0, unplaced = 0;
  for (let i = 0; i < visitPlace.length; i++) {
    if (visitDrive[i] > maxDrive) maxDrive = visitDrive[i];
    if (visitPlace[i] < 0) unplaced++;
  }
  maxDrive /= 1440;

  const truckGeo = truckGeometry();
  const towerW = 0.3, coinR = 0.15;
  let blockH = 0, coinH = 0;

  // One box or cylinder per postcode, stretched to its count. Thin lines show the single blocks,
  // and fade out when they get smaller than a pixel.
  const unitHeight = { waste: { value: 1 }, coin: { value: 1 } };
  function stackMaterial(hex, unit) {
    const material = new THREE.MeshLambertMaterial({ color: hex, flatShading: true });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.unitHeight = unit;
      shader.vertexShader = "varying float vStack;\n" + shader.vertexShader.replace("#include <begin_vertex>",
        "#include <begin_vertex>\n vStack = position.y * instanceMatrix[1][1];");
      shader.fragmentShader = "varying float vStack;\nuniform float unitHeight;\n" +
        `float joint(float h) { float w = fwidth(h); float d = abs(fract(h - 0.5) - 0.5);
          return (1.0 - smoothstep(0.05, 0.05 + w, d)) * (1.0 - smoothstep(0.12, 0.35, w)); }\n` +
        shader.fragmentShader.replace("#include <color_fragment>",
          "#include <color_fragment>\n float u = vStack / unitHeight; diffuseColor.rgb *= 1.0 - 0.28 * max(joint(u), joint(u / 10.0));");
    };
    material.customProgramCacheKey = () => "stack";
    return material;
  }

  function instanced(group, geometry, material, capacity, shadow) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = shadow;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  }

  const towerGeo = new THREE.BoxGeometry(towerW, 1, towerW).translate(0, 0.5, 0);
  const coinGeo = new THREE.CylinderGeometry(coinR, coinR, 1, 8).translate(0, 0.5, 0);
  const ringGeo = new THREE.RingGeometry(0.78, 1, 24).rotateX(-Math.PI / 2);
  const white = new THREE.Color(1, 1, 1);

  const sides = [0, 1].map((side) => {
    const group = new THREE.Group();
    scene.add(group);
    const s = {
      side, group, trips: engine.trips(side), next: 0, rebuild: true, drawn: 0,
      waste: new Uint16Array(nPlaces), coins: new Uint16Array(nPlaces),
      wasteH: new Float32Array(nPlaces), coinsH: new Float32Array(nPlaces),
      wasteFrom: new Float32Array(nPlaces), coinsFrom: new Float32Array(nPlaces),
      morph: -1, moving: true,
      truckVisit: new Int32Array(MAX_TRUCKS), truckCount: 0,
      trucks: instanced(group, truckGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), MAX_TRUCKS, true),
      towers: instanced(group, towerGeo, stackMaterial(C.red, unitHeight.waste), nPlaces, true),
      stacks: instanced(group, coinGeo, stackMaterial(C.gold, unitHeight.coin), nPlaces, true),
      rings: instanced(group, ringGeo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), MAX_PULSES, false),
      drops: instanced(group, coinGeo, new THREE.MeshLambertMaterial({ color: C.gold, flatShading: true }), MAX_DROPS, true),
      pulseBorn: new Float64Array(MAX_PULSES).fill(-1e9), pulsePlace: new Int32Array(MAX_PULSES), pulseKind: new Uint8Array(MAX_PULSES), pulseAt: 0,
      dropBorn: new Float64Array(MAX_DROPS).fill(-1e9), dropPlace: new Int32Array(MAX_DROPS), dropAt: 0,
    };
    for (let i = 0; i < MAX_TRUCKS; i++) s.trucks.setColorAt(i, white);
    for (let i = 0; i < MAX_PULSES; i++) s.rings.setColorAt(i, white);
    s.trucks.instanceColor.setUsage(THREE.DynamicDrawUsage);
    s.towers.count = s.stacks.count = nPlaces;
    return s;
  });

  // Scale: the highest stack of the recorded two years fills TOWER_MAX. Both halves and both islands share it.
  (function calibrate() {
    const count = new Uint32Array(nPlaces), { n, visit, visual } = engine.trips(0);
    for (let i = 0; i < n; i++) if (visual[i] === V.WASTE && visitPlace[visit[i]] >= 0) count[visitPlace[visit[i]]]++;
    let top = 1;
    for (const c of count) top = Math.max(top, c);
    for (let i = 0; i < nPlaces; i++) frame.push(new THREE.Vector3(pX[i], pY[i] + count[i] * Math.min(0.3, TOWER_MAX / top), pZ[i]));
    blockH = unitHeight.waste.value = Math.min(0.3, TOWER_MAX / top);
    const bills = new Uint32Array(nPlaces);
    for (let i = 0; i < visitPlace.length; i++) {
      if (visitPlace[i] >= 0 && engine.events(i).some((e) => e.effect === "bill_part")) bills[visitPlace[i]]++;
    }
    let most = 1;
    for (const c of bills) most = Math.max(most, c);
    coinH = unitHeight.coin.value = Math.min(0.16, COIN_MAX / most);
  })();

  let clock = 0;         // real seconds
  let smoothSpeed = 0;   // simulated days per real second, eased so a speed change does not teleport trucks
  let lastT = -1;

  function pulse(s, place, kind) {
    const i = s.pulseAt; s.pulseAt = (i + 1) % MAX_PULSES;
    s.pulseBorn[i] = clock; s.pulsePlace[i] = place; s.pulseKind[i] = kind;
  }

  // Move the cumulated counts to time t. `live` = normal playback, so arrivals may show an effect.
  function advance(s, t, live) {
    const { n, visit, time, visual } = s.trips;
    const end = upper(time, n, t);
    if (s.rebuild || end < s.next) { s.waste.fill(0); s.coins.fill(0); s.next = 0; live = false; s.rebuild = false; s.moving = true; }
    for (let i = s.next; i < end; i++) {
      const kind = visual[i];
      if (kind === V.NORMAL || kind === V.ABSORB) continue;
      const place = visitPlace[visit[i]];
      if (place < 0) continue;
      if (kind === V.WASTE) { s.waste[place]++; s.moving = true; }
      else if (kind === V.BILLED) {
        s.coins[place]++; s.moving = true;
        if (live) { const d = s.dropAt; s.dropAt = (d + 1) % MAX_DROPS; s.dropBorn[d] = clock; s.dropPlace[d] = place; }
      } else if (live) pulse(s, place, kind);
    }
    s.next = end;
  }

  function drawStacks(s, dt) {
    if (!s.moving) return;
    let busy = false;
    let mix = 1 - Math.exp(-14 * dt), morphing = s.morph >= 0;
    if (morphing) {
      const k = Math.min(1, (clock - s.morph) / MORPH_S);
      mix = k * k * (3 - 2 * k);
      if (k >= 1) { s.morph = -1; mix = 1; }
    }
    for (let i = 0; i < nPlaces; i++) {
      const w = s.waste[i] * blockH, c = s.coins[i] * coinH;
      s.wasteH[i] = morphing ? s.wasteFrom[i] + (w - s.wasteFrom[i]) * mix : s.wasteH[i] + (w - s.wasteH[i]) * mix;
      s.coinsH[i] = morphing ? s.coinsFrom[i] + (c - s.coinsFrom[i]) * mix : s.coinsH[i] + (c - s.coinsH[i]) * mix;
      if (Math.abs(s.wasteH[i] - w) < 1e-3) s.wasteH[i] = w; else busy = true;
      if (Math.abs(s.coinsH[i] - c) < 1e-3) s.coinsH[i] = c; else busy = true;
      const hw = s.wasteH[i], hc = s.coinsH[i], on = hw > 0 ? 1 : 0, onC = hc > 0 ? 1 : 0;
      s.towers.setMatrixAt(i, m4.makeScale(on, hw, on).setPosition(pX[i], pY[i], pZ[i]));
      s.stacks.setMatrixAt(i, m4.makeScale(onC, hc, onC).setPosition(pX[i] + 0.36, pY[i], pZ[i] + 0.1));
    }
    s.towers.instanceMatrix.needsUpdate = s.stacks.instanceMatrix.needsUpdate = true;
    s.moving = busy || s.morph >= 0;
  }

  function drawTrucks(s, t, speed) {
    const { n, visit, time, visual } = s.trips;
    const popDays = POP_S * speed;
    const from = upper(time, n, t - popDays);
    const horizon = t + Math.max(DRIVE_S[1] * speed, maxDrive);
    let k = 0;
    for (let i = from; i < n && time[i] < horizon && k < MAX_TRUCKS; i++) {
      const kind = visual[i];
      if (kind === V.GONE || kind === V.MOVED) continue; // no truck, only a pulse
      const v = visit[i], place = visitPlace[v];
      if (place < 0) continue;
      const seconds = DRIVE_S[0] + (DRIVE_S[1] - DRIVE_S[0]) * hash(v, 1);
      const days = Math.max(seconds * speed, (visitDrive[v] || 0) / 1440, 1e-6);
      const p = 1 - (time[i] - t) / days;   // 0 at the depot, 1 at the customer
      if (p <= 0) continue;
      const q = Math.min(1, p), depot = depots[visitAgency[v]];
      const tx = pX[place] + (hash(v, 2) - 0.5) * 0.5, tz = pZ[place] + (hash(v, 3) - 0.5) * 0.5;
      const dx = tx - depot.x, dz = tz - depot.z, dist = Math.hypot(dx, dz);
      const lift = Math.min(0.9, dist * 0.12) * 4 * q * (1 - q);
      const special = kind !== V.NORMAL;
      let size = special ? 0.7 : 0.36;
      size *= Math.min(1, q * 8);
      if (p > 1) size *= Math.max(0, 1 - (t - time[i]) / popDays);
      pos.set(depot.x + dx * q, depot.y + (pY[place] - depot.y) * q + lift + 0.02, depot.z + dz * q);
      quat.setFromAxisAngle(UP, Math.atan2(dx, dz));
      s.trucks.setMatrixAt(k, m4.compose(pos, quat, scl.set(size, size, size)));
      s.trucks.setColorAt(k, kind === V.WASTE ? C.red : special ? C.green : C.truck);
      s.truckVisit[k++] = v;
    }
    s.truckCount = s.trucks.count = k;
    s.trucks.instanceMatrix.clearUpdateRanges();
    s.trucks.instanceMatrix.addUpdateRange(0, k * 16);
    s.trucks.instanceMatrix.needsUpdate = true;
    s.trucks.instanceColor.clearUpdateRanges();
    s.trucks.instanceColor.addUpdateRange(0, k * 3);
    s.trucks.instanceColor.needsUpdate = true;
  }

  function drawEffects(s) {
    const still = motionQuery.matches;
    let k = 0;
    for (let i = 0; i < MAX_PULSES; i++) {
      const p = (clock - s.pulseBorn[i]) / PULSE_S;
      if (p >= 1) continue;
      const place = s.pulsePlace[i], r = still ? 0.5 : 0.15 + 0.75 * (1 - (1 - p) ** 3);
      s.rings.setMatrixAt(k, m4.makeScale(r, 1, r).setPosition(pX[place], pY[place] + 0.05 + (still ? 0 : 0.25 * p), pZ[place]));
      s.rings.setColorAt(k++, tint.copy(s.pulseKind[i] === V.MOVED ? C.blue : C.green).lerp(C.land, p * p));
    }
    s.rings.count = k;
    s.rings.instanceMatrix.needsUpdate = s.rings.instanceColor.needsUpdate = true;
    k = 0;
    for (let i = 0; i < MAX_DROPS; i++) {
      const p = (clock - s.dropBorn[i]) / DROP_S;
      if (p >= 1 || still) continue;
      const place = s.dropPlace[i], y = pY[place] + s.coinsH[place] + 2.2 * (1 - p * p);
      s.drops.setMatrixAt(k++, m4.makeScale(1.25, 0.1, 1.25).setPosition(pX[place] + 0.36, y, pZ[place] + 0.1));
    }
    s.drops.count = k;
    s.drops.instanceMatrix.needsUpdate = true;
  }

  // ---------- camera ----------
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = !motionQuery.matches;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.5;
  controls.zoomSpeed = 0.6;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = 1.3;
  controls.minAzimuthAngle = -1.1;
  controls.maxAzimuthAngle = 1.1;
  const TILT = 0.78; // radians above the table in the home view
  const HOME = new THREE.Vector3(0, Math.sin(TILT), Math.cos(TILT)), HOME_UP = new THREE.Vector3(0, Math.cos(TILT), -Math.sin(TILT));
  let fit = 0, width = 0, height = 0, stacked = false;
  const view = [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 1, h: 1 }]; // CSS px, y from the top

  // Centre and distance at which every frame point (land and the highest towers) fits one half, with a margin.
  function frameHome(tan) {
    const tanY = tan * 0.92, tanX = tan * camera.aspect * 0.94;
    let top = -1e9, bottom = -1e9, left = -1e9, right = -1e9; // reach of each edge, measured at the target plane
    for (const p of frame) {
      const x = p.x, y = p.dot(HOME_UP), near = p.dot(HOME);
      right = Math.max(right, x / tanX + near); left = Math.max(left, -x / tanX + near);
      top = Math.max(top, y / tanY + near); bottom = Math.max(bottom, -y / tanY + near);
    }
    const cx = (right - left) / 2 * tanX, cy = (top - bottom) / 2 * tanY;
    controls.target.set(cx, 0, 0).addScaledVector(HOME_UP, cy);
    return Math.max((right + left) / 2, (top + bottom) / 2);
  }

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    width = w; height = h; stacked = w < STACK_UNDER;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    canvas.style.touchAction = stacked ? "pan-y" : "none"; // on a phone a vertical swipe must still scroll the page
    const gap = 2;
    if (stacked) {
      const half = (h - gap) / 2;
      Object.assign(view[0], { x: 0, y: 0, w, h: half });
      Object.assign(view[1], { x: 0, y: half + gap, w, h: half });
    } else {
      const half = (w - gap) / 2;
      Object.assign(view[0], { x: 0, y: 0, w: half, h });
      Object.assign(view[1], { x: half + gap, y: 0, w: half, h });
    }
    camera.aspect = view[0].w / view[0].h;
    camera.updateProjectionMatrix();
    const offset = camera.position.clone().sub(controls.target);
    const next = frameHome(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    if (!fit) camera.position.copy(controls.target).addScaledVector(HOME, next);
    else camera.position.copy(controls.target).addScaledVector(offset, next / fit);
    fit = next;
    controls.minDistance = fit * 0.35;
    controls.maxDistance = fit * 1.25;
    controls.update();
  }

  function render() {
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, width, height);
    renderer.setClearColor(C.divider, 1);
    renderer.clear();
    renderer.setClearColor(C.bg, 1);
    renderer.setScissorTest(true);
    for (let i = 0; i < 2; i++) {
      const { x, y, w, h } = view[i], bottom = height - y - h;
      sides[0].group.visible = i === 0;
      sides[1].group.visible = i === 1;
      renderer.setViewport(x, bottom, w, h);
      renderer.setScissor(x, bottom, w, h);
      renderer.clear();
      renderer.render(scene, camera);
    }
  }

  // ---------- public ----------
  function update(t, dt, speed) {
    if (canvas.clientWidth !== width || canvas.clientHeight !== height) resize();
    dt = Math.min(Math.max(dt || 0, 0), 0.1);
    clock += dt;
    smoothSpeed = smoothSpeed ? smoothSpeed + (speed - smoothSpeed) * (1 - Math.exp(-6 * dt)) : speed;
    const live = t >= lastT && t - lastT <= Math.max(speed * 0.25, 0.01);
    lastT = t;
    for (let i = 0; i < 2; i++) {
      advance(sides[i], t, live);
      drawStacks(sides[i], dt);
      drawTrucks(sides[i], t, smoothSpeed);
      drawEffects(sides[i]);
    }
    controls.update();
    render();
  }

  function refresh() {
    for (const s of sides) {
      s.trips = engine.trips(s.side);
      s.rebuild = s.moving = true;
      s.morph = motionQuery.matches ? -1 : clock;
      s.wasteFrom.set(s.wasteH);
      s.coinsFrom.set(s.coinsH);
    }
  }

  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  function pick(clientX, clientY) {
    const rect = canvas.getBoundingClientRect(), px = clientX - rect.left, py = clientY - rect.top;
    const side = view.findIndex((v) => px >= v.x && px < v.x + v.w && py >= v.y && py < v.y + v.h);
    if (side < 0) return null;
    const v = view[side], s = sides[side];
    pointer.set(((px - v.x) / v.w) * 2 - 1, 1 - ((py - v.y) / v.h) * 2);
    raycaster.setFromCamera(pointer, camera);
    const meshes = [s.towers, s.stacks, s.trucks];
    for (const mesh of meshes) mesh.boundingSphere = null; // three caches it; the instances moved
    const hit = raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;
    if (hit.object === s.trucks) return { side, visit: s.truckVisit[hit.instanceId] };
    return { side, place: hit.instanceId, count: s.waste[hit.instanceId], billed: s.coins[hit.instanceId] };
  }

  const stats = () => ({
    unplaced,                                        // visits without a known postcode, never drawn
    trucks: sides.map((s) => s.truckCount),
    waste: sides.map((s) => s.waste.reduce((a, b) => a + b, 0)),
    billed: sides.map((s) => s.coins.reduce((a, b) => a + b, 0)),
    blockHeight: blockH, drawCalls: renderer.info.render.calls,
  });

  resize();
  return { update, refresh, resize, pick, stats };
}
