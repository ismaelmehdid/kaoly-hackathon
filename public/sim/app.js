// Wires data, engine, 3D scene and panel around one clock.
import { loadAll, createEngine, KEYS } from "./engine.js";
import { createClock, createUI } from "./ui.js";
import { createScene } from "./scene.js";
import { createProblems } from "./problems.js";

const $ = (id) => document.getElementById(id);

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

function describe(hit, base, engine) {
  const v = base.visits;
  if (hit.visit == null) {
    const place = base.places[hit.place];
    const lines = [];
    if (hit.count) lines.push(`${hit.count} problem${hit.count === 1 ? "" : "s"}`);
    if (hit.billed) lines.push(`${hit.billed} now billed`);
    return [place[2], ...lines].join("\n");
  }
  const i = hit.visit;
  const place = base.places[v.place[i]];
  const why = engine.events(i).map((e) => e.why).filter(Boolean);
  return [`${v.id[i]}, ${place ? place[2] : ""}`, ...why].join("\n");
}

function watchPointer(canvas, scene, base, engine) {
  const tip = $("tip");
  let last = 0;
  canvas.addEventListener("pointermove", (e) => {
    if (e.buttons || e.timeStamp - last < 60) return; // raycasts are too costly to run on every move
    last = e.timeStamp;
    const hit = scene.pick(e.clientX, e.clientY);
    tip.hidden = !hit;
    if (!hit) return;
    tip.textContent = describe(hit, base, engine);
    const box = canvas.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX - box.left + 14, box.width - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(e.clientY - box.top + 14, box.height - tip.offsetHeight - 8)}px`;
  });
  canvas.addEventListener("pointerleave", () => { tip.hidden = true; });
}

async function main() {
  const { base, geo, overlays } = await loadAll(fetchJson);
  const engine = createEngine(base, overlays);
  engine.setActive(KEYS.filter((k) => overlays[k]));

  const canvas = $("scene");
  const clock = createClock(base.window.days);
  const scene = createScene(canvas, base, geo, engine);
  const ui = createUI(document, engine, overlays, clock, () => scene.refresh());
  // The one-job game links here with only its own solution ticked.
  const only = KEYS.indexOf(new URLSearchParams(location.search).get("only"));
  if (only >= 0) document.querySelectorAll("#solutions input").forEach((box, i) => { if (box.checked && i !== only) box.click(); });
  const problems = createProblems([$("problems-before"), $("problems-after")], base, overlays, engine);
  watchPointer(canvas, scene, base, engine);
  new ResizeObserver(() => scene.resize()).observe(canvas.parentElement);

  $("restart").addEventListener("click", () => { clock.seek(0); clock.play(); });

  $("loading").remove();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) clock.play();

  let previous = performance.now();
  requestAnimationFrame(function frame(now) {
    const dt = Math.min((now - previous) / 1000, 0.1); // a hidden tab must not jump months ahead
    previous = now;
    clock.tick(dt);
    scene.update(clock.t, dt, clock.speed);
    ui.render(clock.t);
    problems(clock.t);
    requestAnimationFrame(frame);
  });
}

main().catch((err) => {
  console.error(err);
  const el = $("loading");
  if (el) el.textContent = `Could not start the simulation: ${err.message}`;
});
