import { AXES } from "./cell-volume.js";
import { SpheroidViews } from "./scene.js";
import { createReplay, modelVoltage } from "./migration-replay.js";
import { paintMigrationTrace } from "./trace.js";
import { MigrationXR } from "./migration-xr.js";

const get = (id) => document.getElementById(id);
const recording = JSON.parse(get("replay").textContent);
const run = createReplay(recording);
const first = run.sample(0);
const duration = run.frames.at(-1).minute;
const spatialExtent = Math.max(...[...run.tracks.values()].map((track) =>
  Math.max(...track.map(({ xyz, radius }) => Math.hypot(...xyz) + radius))));
const capacity = Math.max(...recording.frames.map(({ cells }) => cells.length));
const clock = get("motion-time");
const axis = get("motion-axis");
const cut = get("motion-cut");
const field = get("motion-field");
// Fixed across frames so a change in color represents a change in voltage.
const voltageRange = [-55, -35];
const phRange = [5.9, 7.4];
const chart = get("motion-chart");
const playingButton = get("motion-play");
const following = get("follow");
const trail = get("trail");
const nextDivision = get("jump-division");
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const extent = Math.ceil(spatialExtent);
const displayTime = (min) => {
  const stamp = Math.round(min);
  return Math.floor(stamp / 60) + " h " + String(stamp % 60).padStart(2, "0") + " min";
};
const distances = new Map([...run.tracks].map(([id, track]) => {
  const path = [0];
  for (let i = 1; i < track.length; i++) path.push(path[i - 1] + distance(track[i].xyz, track[i - 1].xyz));
  return [id, path];
}));
const traces = new Map([...run.tracks].map(([id, track]) => [id,
  track.map(({ minute, ph }) => ({ minute, mv: modelVoltage(ph) }))]));
const example = recording.divisions.filter((event) =>
  event.minute > 140 && event.minute < 400 && run.tracks.get(event.parent)[0].minute === 0)
  .sort((a, b) => distances.get(b.parent).at(-1) - distances.get(a.parent).at(-1))[0] ?? recording.divisions[0];
let selected = example.parent;
let minute = Math.max(0, run.tracks.get(selected)[0].minute, Math.floor(example.minute - 55));
let visible = [];
let view;
let immersive;
let playing = false;
let raf;
let lastTick;

function setCut(value) {
  cut.value = value;
  const label = axis.value + " ≤ " + cut.value + " µm";
  cut.setAttribute("aria-valuetext", label);
  get("motion-cut-label").value = label;
}

function readColor(value, [min, max]) {
  const stops = [0, 1, 5, 32];
  const mapped = 3 * Math.max(0, Math.min(1, (value - min) / (max - min)));
  const slot = Math.min(2, Math.floor(mapped));
  return stops[slot] + (stops[slot + 1] - stops[slot]) * (mapped - slot);
}

function traceState(cell) {
  return { track: traces.get(selected), children: run.children.get(selected) ?? [],
    minute, duration, voltage: cell ? modelVoltage(cell.ph) : null };
}

function drawTrace() {
  const ratio = Math.min(devicePixelRatio, 2);
  const width = chart.clientWidth;
  const height = chart.clientHeight;
  if (!width || !height) return;
  chart.width = Math.round(width * ratio);
  chart.height = Math.round(height * ratio);
  const ctx = chart.getContext("2d");
  ctx.scale(ratio, ratio);
  paintMigrationTrace(ctx, width, height, traceState(visible.find(({ id }) => id === selected)));
  chart.setAttribute("aria-label", "Modeled voltage history for cell " + selected + ".");
}

function pause() {
  cancelAnimationFrame(raf);
  raf = undefined;
  playing = false;
  lastTick = undefined;
  playingButton.textContent = "Play";
}

function draw() {
  visible = run.sample(minute);
  const index = visible.findIndex(({ id }) => id === selected);
  const cell = visible[index];
  const track = run.tracks.get(selected);
  const visited = track.filter((point) => point.minute <= minute);
  const children = run.children.get(selected) ?? [];
  const past = visited.at(-1);
  const showPh = field.value === "ph";
  const range = showPh ? phRange : voltageRange;
  if (!immersive && following.checked && cell) {
    if (cell.xyz[AXES[axis.value]] > Number(cut.value)) setCut(Math.ceil(cell.xyz[AXES[axis.value]]));
    view?.follow(cell.xyz);
  }
  const colors = visible.map(({ ph }) => readColor(showPh ? ph : modelVoltage(ph), range));
  view?.updateCells(visible, colors, index, axis.value, Number(cut.value));
  const recent = children.findLast(({ child }) => {
    const firstSaved = run.tracks.get(child)[0].minute;
    return firstSaved <= minute && minute - firstSaved < 20;
  });
  const daughterIndex = recent ? visible.findIndex(({ id }) => id === recent.child) : -1;
  view?.showDaughter(daughterIndex);
  const points = visited.map(({ xyz }) => xyz);
  if (cell && past.minute < minute) points.push(cell.xyz);
  view?.setTrail(trail.checked ? points : []);

  clock.value = minute;
  const stamp = displayTime(minute);
  clock.setAttribute("aria-valuetext", stamp);
  get("motion-time-label").value = stamp;
  const marker = daughterIndex >= 0 ? " · Daughter " + recent.child + " outlined in mint" : "";
  get("motion-count").textContent = visible.length.toLocaleString() + " simulated cells" + marker;
  const [low, high] = range;
  const mid = (low + high) / 2;
  get("motion-field-label").textContent = showPh ? "Modeled extracellular pH" : "Modeled voltage (mV)";
  get("motion-low").textContent = showPh ? low.toFixed(1) : "≤ " + String(low).replace("-", "−");
  get("motion-mid").textContent = showPh ? mid.toFixed(2) : String(mid).replace("-", "−");
  get("motion-high").textContent = showPh ? high.toFixed(1) : "≥ " + String(high).replace("-", "−");
  get("motion-selection-note").textContent = !cell ? (past ? "Cell is no longer visible in the replay." :
    "First saved at " + displayTime(track[0].minute) + ".") :
    cell.xyz[AXES[axis.value]] - cell.radius >= Number(cut.value) ? "Selected cell is behind the slice." : "";
  get("motion-voltage").textContent = cell ? modelVoltage(cell.ph).toFixed(2) + " mV" : "—";
  get("motion-ph").textContent = cell ? cell.ph.toFixed(2) : "—";
  const traveled = past ? distances.get(selected)[visited.length - 1] + (cell ? distance(past.xyz, cell.xyz) : 0) : 0;
  get("motion-distance").textContent = past ? traveled.toFixed(1) + " µm" : "—";
  nextDivision.disabled = !children.some(({ child }) =>
    run.tracks.get(child)[0].minute > minute + 0.5);
  if (immersive) {
    immersive.update({
      ...traceState(cell), cell, id: selected, stamp, count: visible.length, playing,
      axis: axis.value, cut: cut.value, field: showPh ? "pH" : "Voltage",
      range: showPh ? "5.9 to 7.4" : "−55 to −35 mV",
      hasNextDivision: !nextDivision.disabled,
      daughter: visible[daughterIndex]?.id ?? children.findLast(({ child }) => run.tracks.get(child)[0].minute <= minute)?.child,
    });
  } else {
    drawTrace();
  }
}

function select(id, jump = false) {
  const lastId = selected;
  selected = id;
  const track = run.tracks.get(id);
  if (jump) minute = Math.max(minute, track[0].minute);
  if (jump && minute > track.at(-1).minute) minute = track.at(-1).minute;
  if (jump) {
    const cell = run.sample(minute).find((point) => point.id === id);
    if (cell && cell.xyz[AXES[axis.value]] > Number(cut.value)) setCut(Math.ceil(cell.xyz[AXES[axis.value]]));
  }
  if (lastId !== id || !get("motion-cell").textContent) {
    get("motion-cell").textContent = id;
    get("motion-id").value = id;
    const parent = run.parents.get(id);
    const parentNode = get("motion-parent");
    parentNode.replaceChildren();
    if (parent) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Parent " + parent.parent;
      button.onclick = () => { pause(); select(parent.parent, true); };
      parentNode.append(button);
    } else parentNode.textContent = "Present at the start";
    const children = run.children.get(id) ?? [];
    get("motion-children").replaceChildren(...children.map((event) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = displayTime(event.minute) + " · Daughter " + event.child;
      button.onclick = () => {
        pause();
        minute = run.tracks.get(event.child)[0].minute;
        select(event.child, true);
      };
      return button;
    }));
    if (!children.length) get("motion-children").textContent = "No logged daughters";
  }
  draw();
}

function advance(now) {
  if (!playing) return;
  lastTick ??= now;
  if (now - lastTick >= 32) {
    minute = Math.min(duration, minute + (now - lastTick) * 0.065);
    lastTick = now;
    if (minute >= duration) pause();
    draw();
  }
}

function tick(now) {
  advance(now);
  if (playing) raf = requestAnimationFrame(tick);
}

try {
  view = new SpheroidViews(get("motion-canvas"), first, 0, (i) => select(visible[i].id),
    { center: [0, 0, 0], extent: spatialExtent, capacity, panels: 1, zoom: 1.75, occludeOverlays: true });
} catch (error) {
  get("motion-error").hidden = false;
  console.warn("Could not initialize the moving spheroid view.", error);
}
clock.max = Math.round(duration);
cut.min = -extent;
cut.max = extent;
setCut(0);
clock.addEventListener("input", () => {
  pause();
  minute = clock.value === clock.max ? duration : Number(clock.value);
  draw();
});
playingButton.addEventListener("click", () => {
  if (playing) { pause(); draw(); return; }
  if (minute >= duration) minute = 0;
  playing = true;
  playingButton.textContent = "Pause";
  if (immersive) draw();
  else raf = requestAnimationFrame(tick);
});
for (const control of [field, following, trail]) control.addEventListener("input", draw);
axis.addEventListener("change", () => { view?.align(axis.value); setCut(0); draw(); });
cut.addEventListener("input", () => { setCut(cut.value); draw(); });
get("motion-whole").onclick = () => { setCut(extent); draw(); };
get("motion-center").onclick = () => { setCut(0); draw(); };
get("example-cell").onclick = () => {
  pause();
  minute = Math.floor(example.minute - 55);
  select(example.parent, true);
};
nextDivision.onclick = () => {
  const event = (run.children.get(selected) ?? []).find(({ child }) => run.tracks.get(child)[0].minute > minute + 0.5);
  if (!event) return;
  pause();
  minute = run.tracks.get(event.child)[0].minute;
  draw();
};
get("find-motion").onsubmit = (event) => {
  event.preventDefault();
  const input = get("motion-id");
  const id = Number(input.value);
  if (!input.value.trim() || !run.tracks.has(id)) {
    input.setCustomValidity("Enter a cell ID present in this run.");
    input.reportValidity();
    return;
  }
  pause();
  select(id, true);
};
get("motion-id").oninput = (event) => event.target.setCustomValidity("");
select(selected, true);
new ResizeObserver(drawTrace).observe(chart);

function xrAction(action, value) {
  switch (action) {
    case "pick": select(visible[value].id); return;
    case "play": playingButton.click(); return;
    case "example": get("example-cell").click(); return;
    case "division": nextDivision.click(); return;
    case "whole": get("motion-whole").click(); return;
    case "center": get("motion-center").click(); return;
    case "daughter": {
      const child = (run.children.get(selected) ?? []).findLast((event) => run.tracks.get(event.child)[0].minute <= minute);
      if (child) {
        pause();
        select(child.child, true);
      }
      return;
    }
    case "axis":
      axis.selectedIndex = (axis.selectedIndex + 1) % axis.options.length;
      setCut(0);
      break;
    case "slice": setCut(Number(cut.value) + value); break;
    case "field": field.value = field.value === "ph" ? "voltage" : "ph"; break;
    case "scrub":
    case "back":
    case "next":
      pause();
      minute = Math.max(0, Math.min(duration, action === "scrub" ? duration * value : minute + (action === "back" ? -15 : 15)));
      break;
  }
  draw();
}

const vrButton = get("motion-enter-vr");
const vrStatus = get("motion-vr-status");
const xr = navigator.xr;
const unavailable = "Open in Quest Browser over the USB localhost preview.";
const ready = "Use a controller to point, slice, and scrub the timeline.";
if (view && window.isSecureContext && xr?.isSessionSupported) {
  xr.isSessionSupported("immersive-vr").then((supported) => {
    vrButton.disabled = !supported;
    vrStatus.textContent = supported ? ready : unavailable;
  }).catch(() => { vrStatus.textContent = unavailable; });
} else {
  vrStatus.textContent = unavailable;
}

vrButton.addEventListener("click", async () => {
  let session;
  pause();
  vrButton.disabled = true;
  vrStatus.textContent = "Starting immersive session…";
  try {
    session = await xr.requestSession("immersive-vr");
    immersive = new MigrationXR(view, xrAction, advance, (failure) => {
      pause();
      immersive = undefined;
      view.pending = null;
      view.width = 0;
      draw();
      vrButton.disabled = false;
      vrStatus.textContent = failure ? "VR ended: " + failure.message : ready;
    });
    await immersive.start(session);
    if (immersive) {
      draw();
      vrStatus.textContent = "Immersive session running.";
    }
  } catch (error) {
    await session?.end().catch(() => {});
    immersive = undefined;
    vrButton.disabled = false;
    vrStatus.textContent = "Could not start VR: " + error.message;
  }
});
