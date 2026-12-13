import { Plane, Vector3 } from "three";
import { AXES, cellGeometry } from "./cell-volume.js";
import { junctionCurrentPa, sampleDivisionGeometry } from "./live-division.js";
import { COMPARISON_STEP_SECONDS, LiveComparison } from "./live-comparison.js";
import { PASSIVE_SOURCE_OFFSET_MV } from "./live-network.js";
import { SpheroidViews } from "./scene.js";
import { createGrowthMotion } from "./growth-motion.js";
import { captureVoltage, GrowthSeekIndex, SEEK_HISTORY_SECONDS, SEEK_SAMPLE_TICKS } from "./growth-seek.js";

const get = (id) => document.getElementById("sandbox-" + id);
const layout = JSON.parse(document.getElementById("replay").textContent);
const parameters = { ...layout.oscillator, restMv: layout.restMv, currentPa: layout.drive.currentPa };
const samples = layout.timeline.segments.flatMap(({ cells }) => cells.flatMap((cell) =>
  [cell, { ...cell, xyz: cell.nextXyz, radius: cell.nextRadius }]));
const { center, extent } = cellGeometry(samples);
const localScope = { center, extent, radius: Math.ceil(Math.max(...samples.map(({ radius }) => radius))) };
const growth = layout.growth ? createGrowthMotion(layout.growth, COMPARISON_STEP_SECONDS) : null;
const seekIndex = new GrowthSeekIndex(layout.growth?.seek);
let growthScope;
if (growth) {
  const cells = layout.growth.frames.flatMap((frame) => frame.cells);
  const minima = [1, 2, 3].map((axis) => Math.min(...cells.map((row) => row[axis] - row[4])));
  const maxima = [1, 2, 3].map((axis) => Math.max(...cells.map((row) => row[axis] + row[4])));
  const midpoint = minima.map((value, i) => (value + maxima[i]) / 2);
  growthScope = {
    center: new Vector3(...midpoint),
    extent: Math.max(...cells.map(([, x, y, z, radius]) =>
      Math.hypot(x - midpoint[0], y - midpoint[1], z - midpoint[2]) + radius)),
    radius: Math.ceil(Math.max(...cells.map((row) => row[4]))),
  };
}
const capacity = Math.max(layout.cells.length, ...layout.timeline.segments.map(({ cells }) => cells.length),
  ...(layout.growth?.frames.map(({ cells }) => cells.length) ?? []));
const labels = new Map([
  [layout.division.parent, "Daughter A"],
  [layout.division.child, "Daughter B"],
  [parameters.sourceId, "Source"],
]);
const canvas = get("canvas");
const axis = get("axis");
const cut = get("cut");
const picker = get("cell");
const physiology = get("physiology");
const model = get("model");
const play = get("run");
const coupling = get("coupled");
const speed = get("speed");
const scrub = get("scrub");
const coordinates = [get("x"), get("y"), get("z")];
const HISTORY_SECONDS = SEEK_HISTORY_SECONDS;

function makePair(mode) {
  if (mode === "growth") {
    return new LiveComparison([], { ...parameters, sourceId: layout.growth.sourceId }, layout.growth.id, { growth });
  }
  const moving = mode === "moving";
  return new LiveComparison(layout.cells, parameters, moving ? layout.motionId : layout.layoutId,
    { timeline: moving ? layout.timeline : null });
}

let pair = makePair(growth ? "growth" : "moving");
const { parent, child } = layout.division;
let selected = growth?.example[0]?.parent ?? parent;
let pickerRoster;
let lineageSelection;
let lineageRoster;
let bounds;
let scope;
let history = [];
let scene;
let dirtyGeometry = true;
let paused = false;
let remainder = 0;
let drag;
let followDemo = false;
let growthFollow = [];
let scrubbing = false;
let seeking = false;
let seekGeneration = 0;
let trackedCell;

function defaultCell() {
  return pair.growth?.example[0]?.parent ?? (pair.timeline ? parent : child);
}

function updateFields(force = false) {
  if (!pair.indexById.has(selected)) selected = pair.indexById.has(defaultCell()) ? defaultCell() : pair.edited.cells[0].id;
  if (pickerRoster !== pair.indexById) {
    picker.replaceChildren(...pair.edited.cells.map(({ id }) => {
      const option = document.createElement("option");
      option.value = id;
      const label = pair.growth ? (id === pair.parameters.sourceId ? "Source" : null) :
        id === parent && pair.timeline && pair.geometryMs < 0 ? "Parent" : labels.get(id);
      option.textContent = label ? label + " · " + id : "Cell " + id;
      return option;
    }));
    pickerRoster = pair.indexById;
  }
  picker.value = String(selected);
  const { xyz } = pair.edited.cells[pair.indexById.get(selected)];
  for (const [i, input] of coordinates.entries()) {
    if (force || input !== document.activeElement) input.value = xyz[i].toFixed(2);
  }
}

function select(index) {
  growthFollow = [];
  selected = pair.edited.cells[index].id;
  trackedCell = selected;
  dirtyGeometry = true;
  updateFields(true);
  render();
}

function move(index, position) {
  if (pair.growth) seekIndex.invalidateFrom(pair.tick);
  pair.move(index, position.map((value, i) => Math.min(bounds[i][1], Math.max(bounds[i][0], value))));
  dirtyGeometry = true;
  updateFields(true);
  render();
}

function updateSliceBounds() {
  const [min, max] = bounds[AXES[axis.value]];
  cut.min = min - scope.radius;
  cut.max = max + scope.radius;
  cut.value = cut.max;
  dirtyGeometry = true;
}

function updateScope() {
  const next = pair.growth ? growthScope : localScope;
  if (scope === next) return;
  scope = next;
  bounds = scope.center.toArray().map((value) =>
    [Math.floor(value - 1.15 * scope.extent), Math.ceil(value + 1.15 * scope.extent)]);
  for (const [i, input] of coordinates.entries()) [input.min, input.max] = bounds[i];
  scene?.setSpatialFrame(scope.center, scope.extent * 1.12, axis.value);
  updateSliceBounds();
  if (pair.growth) fitSpheroid();
}

function fitSpheroid() {
  if (!scene) return;
  const body = cellGeometry([...pair.edited.cells, ...pair.control.cells]);
  scene.follow(body.center.toArray());
  scene.camera.zoom = Math.max(scene.controls.minZoom, Math.min(scene.controls.maxZoom, scene.extent / body.extent));
  scene.camera.updateProjectionMatrix();
  scene.scheduleDraw();
}

function traceX(time) {
  return 351 + 314 * (time - pair.seconds) / HISTORY_SECONDS;
}

function tracePath(side) {
  const points = [];
  for (const point of history) {
    let id = selected;
    while (!point.ids.has(id) && pair.growth?.lineage.has(id)) id = pair.growth.lineage.get(id).parent;
    const index = point.ids.get(id);
    if (index === undefined) continue;
    const x = traceX(point.time);
    const y = 129 - 111 * (point[side][index] + 79) / 45;
    points.push((points.length ? "L" : "M") + x.toFixed(2) + " " + y.toFixed(2));
  }
  return points.join(" ");
}

function updateTrace(edited, control) {
  if (!history.length || pair.seconds - history.at(-1).time >= 0.014) {
    history.push(captureVoltage(pair, edited, control));
    while (history[0].time < pair.seconds - HISTORY_SECONDS) history.shift();
  }
  get("control-trace").setAttribute("d", tracePath("control"));
  get("cell-trace").setAttribute("d", tracePath("edited"));
  const marks = [];
  let lastX = Infinity;
  for (let i = pair.nextEvent - 1; i >= 0; i--) {
    const event = pair.events[i];
    const x = traceX(event.tick * COMPARISON_STEP_SECONDS);
    if (x < 37) break;
    if (event.type !== "move" || event.cellId !== selected || lastX - x < 8) continue;
    marks.push("M" + x.toFixed(2) + " 18 V129");
    lastX = x;
  }
  get("move-marks").setAttribute("d", marks.join(" "));
  const ticks = pair.splitTick === null ? new Set() : new Set([pair.splitTick]);
  for (let id = selected; pair.growth?.lineage.has(id); id = pair.growth.lineage.get(id).parent) {
    const handoff = pair.handoffs.get(id);
    if (handoff) ticks.add(handoff.tick);
  }
  const divisionMarks = [...ticks].map((tick) => traceX(tick * COMPARISON_STEP_SECONDS))
    .filter((x) => x >= 37 && x <= 351).map((x) => "M" + x.toFixed(2) + " 18 V129");
  get("division-mark").setAttribute("d", divisionMarks.join(" "));
}

function updatePulseSummary() {
  const visible = pair.model === "oscillator";
  get("pulses").hidden = !visible;
  if (!visible) return;
  const edited = pair.pulseArrivals("edited");
  const control = pair.pulseArrivals("control");
  get("pulse-summary").textContent = "Pulse arrivals · " + (edited?.cells.length ?? "—") +
    " edited / " + (control?.cells.length ?? "—") + " control";
  for (const [side, pulse] of [["edited", edited], ["control", control]]) {
    const label = side === "edited" ? "Edited" : "Control";
    get(side + "-pulses").textContent = !pulse ? label + " · waiting for a source upstroke" :
      label + " · source at " + (pulse.seconds + pair.startMs / 1000).toFixed(2) + " s · " +
      (pulse.cells.slice(0, 20).map(({ id, delayMs }) => id + " (+" + delayMs + " ms)").join(", ") || "no other crossings yet") +
      (pulse.cells.length > 20 ? " · " + (pulse.cells.length - 20) + " more" : "");
  }
}

function updateLineage() {
  get("lineage").hidden = !pair.growth;
  if (!pair.growth || (lineageSelection === selected && lineageRoster === pair.indexById)) return;
  lineageSelection = selected;
  lineageRoster = pair.indexById;
  const birth = pair.growth.lineage.get(selected);
  get("lineage-note").textContent = birth ?
    "Parent " + birth.parent + " · division logged at " + birth.minute + " min · first visible at " + birth.visibleMinute + " min" :
    "Cell " + selected + " was present in the initial snapshot.";
  const links = [];
  if (birth) {
    links.push(["Inspect parent " + birth.parent, () => select(pair.indexById.get(birth.parent))]);
    links.push(["Jump to own division · " + birth.visibleMinute + " min", () => seekGrowth(birth.tick, selected)]);
  }
  for (const event of pair.growth.children.get(selected) ?? []) {
    links.push(["Jump to daughter " + event.child + " · " + event.visibleMinute + " min",
      () => seekGrowth(event.tick, event.child)]);
  }
  get("lineage-links").replaceChildren(...links.map(([label, action]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.onclick = action;
    return button;
  }));
}

function render() {
  const { edited, control } = pair;
  const index = pair.indexById.get(selected);
  const values = edited.voltages();
  const reference = control.voltages();
  const neighbors = edited.contacts(index);
  const referenceNeighbors = control.contacts(index);
  if (dirtyGeometry) {
    scene?.updatePanel(0, edited.cells, values, index, axis.value, Number(cut.value));
    scene?.updatePanel(1, control.cells, reference, index, axis.value, Number(cut.value));
    scene?.select(index, [neighbors, referenceNeighbors], true);
    dirtyGeometry = false;
  } else {
    scene?.setVoltages(values, reference);
  }

  get("cut-label").value = axis.value + " ≤ " + cut.value + " µm";
  const relative = pair.geometryMs / 1000;
  get("time").textContent = pair.growth
    ? pair.growth.minuteAt(pair.tick).toFixed(1) + " min growth · " + pair.seconds.toFixed(2) + " s electrical"
    : pair.timeline
    ? (relative > 0 ? "+" : "") + relative.toFixed(2) + " s from division"
    : pair.seconds.toFixed(2) + " s simulated";
  get("stage").textContent = edited.cells.length + " cells · " + (pair.growth ? pair.handoffs.size + " divisions shown" :
    relative < 0 ? "Before division" : "After division");
  get("progress").value = pair.tick;
  if (pair.growth && !scrubbing && !seeking) showScrubTick(pair.tick);
  get("near-division").disabled = !pair.timeline || pair.tick >= nearDivisionTick() || pair.playingRecord;
  const inherited = get("inheritance");
  const handoff = pair.growth ? pair.handoffs.get(selected) : pair.inherited;
  inherited.hidden = !handoff;
  if (handoff) {
    inherited.textContent = (pair.growth ? "At first appearance, this daughter inherited " :
      "At division, both daughters inherited ") + handoff.edited.toFixed(2) +
      " mV in the edited run and " + handoff.control.toFixed(2) + " mV in the control.";
  }
  get("voltage").textContent = values[index].toFixed(2) + " mV";
  get("control-voltage").textContent = reference[index].toFixed(2) + " mV";
  const delta = values[index] - reference[index];
  get("difference").textContent = (delta >= 0.005 ? "+" : "") + delta.toFixed(2) + " mV";
  get("contacts").textContent = "Active contacts · " + neighbors.length + " edited / " + referenceNeighbors.length + " control";
  const { gained, lost } = pair.contactDifference(index);
  const changes = [];
  if (gained.length) changes.push("Added contact with " + gained.join(", ") + ".");
  if (lost.length) changes.push("Lost contact with " + lost.join(", ") + ".");
  get("contact-note").textContent = !edited.coupled ? "Electrical coupling is off in both runs." :
    changes.join(" ") || "Contact sets match for the selected cell.";
  get("neighbors").replaceChildren(...neighbors.map((neighbor) => {
    const item = document.createElement("li");
    const current = junctionCurrentPa(values[index], values[neighbor], parameters.couplingNs);
    item.dataset.cellId = edited.cells[neighbor].id;
    item.textContent = edited.cells[neighbor].id + " · " + (current > 0 ? "+" : "") + current.toFixed(2) + " pA";
    return item;
  }));
  updateTrace(values, reference);
  updatePulseSummary();
  updateLineage();
  if (pair.growth && !seeking) seekIndex.remember(pair, history);
}

function updateModelNote() {
  get("model-note").textContent = model.value === "oscillator"
    ? "Source cell " + pair.parameters.sourceId + " has fast excitation and slow recovery. Junction current depends on the contacts and the voltages on either side."
    : "The passive source is driven toward " + (parameters.restMv + PASSIVE_SOURCE_OFFSET_MV) +
      " mV by a conductance. This bounds its voltage if it is isolated.";
}

function setPaused(value) {
  paused = value;
  remainder = 0;
  play.textContent = paused ? (pair.tick === pair.lastTick ? "Restart" : "Resume") : "Pause";
}

function updatePlaybackControls() {
  const locked = pair.playingRecord || seeking;
  for (const control of [...coordinates, model, coupling, get("restore-cell")]) control.disabled = locked;
  for (const control of [play, physiology, get("demo"), get("restore-layout"), get("save"), get("load")]) {
    control.disabled = seeking;
  }
  get("cancel-seek").hidden = !seeking;
}

function resetViewState() {
  seekIndex.clear();
  trackedCell = undefined;
  scrubbing = false;
  get("seek-status").textContent = "";
  history = [];
  remainder = 0;
  model.value = pair.model;
  coupling.checked = pair.edited.coupled;
  physiology.value = pair.growth ? "growth" : pair.timeline ? "moving" : "fixed";
  get("timeline").hidden = !pair.timeline;
  get(pair.growth ? "scrub-stage" : "timeline").append(get("stage"));
  get("near-division").hidden = !pair.timeline;
  get("demo").textContent = pair.growth ? "Follow two divisions" : "Run daughter B demo";
  get("demo").hidden = !!pair.growth && !pair.growth.example.length;
  get("fit").hidden = !pair.growth;
  get("progress").max = Number.isFinite(pair.lastTick) ? pair.lastTick : 1;
  get("scrub-controls").hidden = !pair.growth;
  scrub.max = pair.growth ? pair.lastTick : 1;
  get("chart").setAttribute("aria-label", pair.growth ?
    "Live voltage of the selected cell and its ancestors over the last six modeled electrical seconds" :
    "Live voltage history over the last six simulated seconds");
  get("layout").textContent = pair.growth
    ? "Full PhysiCell spheroid. Fifteen minutes of growth advance per modeled electrical second. Both panes solve voltage live."
    : pair.timeline
    ? "Recorded PhysiCell motion around division at minute " + layout.division.minute +
      ". Drag a cell on the left to edit its path. Both panes solve voltage live."
    : layout.cells.length + " cells from the PhysiCell neighborhood at +" + layout.layoutMs +
      " ms after division. Move a cell on the left to compare with the same live run on the right.";
  dirtyGeometry = true;
  updateScope();
  updateFields(true);
  updateModelNote();
  updatePlaybackControls();
  render();
}

function showScrubTick(tick, pending = false) {
  const caption = pair.growth.minuteAt(tick).toFixed(1) + " min";
  scrub.value = tick;
  scrub.setAttribute("aria-valuetext", caption + " of PhysiCell growth");
  get("scrub-label").value = pending ? "Seek to " + caption : caption;
}

function visibleAncestor(run, id) {
  while (!run.indexById.has(id) && run.growth.lineage.has(id)) id = run.growth.lineage.get(id).parent;
  return run.indexById.has(id) ? id : run.growth.example[0]?.parent ?? run.edited.cells[0].id;
}

async function seekGrowth(target, cell = trackedCell ?? selected) {
  if (!pair.growth) return;
  const request = ++seekGeneration;
  seeking = true;
  scrubbing = false;
  growthFollow = [];
  setPaused(true);
  updatePlaybackControls();
  showScrubTick(target, true);
  const status = get("seek-status");
  status.textContent = "Solving both runs to " + pair.growth.minuteAt(target).toFixed(1) + " min…";
  seekIndex.remember(pair, history, true);
  try {
    const seed = seekIndex.seed(pair, target);
    const run = makePair("growth");
    const record = pair.record();
    run.load({ ...record, endTick: run.lastTick });
    run.stopTick = pair.stopTick !== null && target < pair.stopTick ? pair.stopTick : null;
    if (seed.state) run.restoreCheckpoint(seed.state);
    const historyStart = target * COMPARISON_STEP_SECONDS - HISTORY_SECONDS;
    const samples = seed.history.filter((sample) => sample.time >= historyStart);
    if (!samples.length && run.seconds >= historyStart) samples.push(captureVoltage(run));
    while (run.tick < target) {
      const deadline = performance.now() + 22;
      do {
        run.step(Math.min(SEEK_SAMPLE_TICKS, target - run.tick));
        if (run.seconds >= historyStart) samples.push(captureVoltage(run));
      } while (run.tick < target && performance.now() < deadline);
      if (run.tick < target) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (request !== seekGeneration) return;
        status.textContent = "Solving both runs · " + run.growth.minuteAt(run.tick).toFixed(1) + " / " +
          run.growth.minuteAt(target).toFixed(1) + " min";
      }
    }
    if (request !== seekGeneration) return;
    const endpoint = captureVoltage(run);
    if (samples.at(-1).time === endpoint.time) samples[samples.length - 1] = endpoint;
    else samples.push(endpoint);
    pair = run;
    trackedCell = cell;
    selected = visibleAncestor(run, cell);
    history = samples.filter((sample) => sample.time >= run.seconds - HISTORY_SECONDS);
    coupling.checked = pair.edited.coupled;
    dirtyGeometry = true;
    updateFields(true);
    status.textContent = "Both runs paused at " + run.growth.minuteAt(run.tick).toFixed(1) + " min." +
      (selected === cell ? "" : " Showing ancestor " + selected + " before cell " + cell + " appears.");
    seekIndex.remember(pair, history, true);
  } catch (error) {
    if (request === seekGeneration) status.textContent = error.message;
  } finally {
    if (request === seekGeneration) {
      seeking = false;
      setPaused(true);
      updatePlaybackControls();
      render();
    }
  }
}

scrub.addEventListener("input", () => {
  if (seeking) {
    seekGeneration++;
    seeking = false;
    updatePlaybackControls();
    get("seek-status").textContent = "";
  }
  scrubbing = true;
  setPaused(true);
  showScrubTick(Number(scrub.value), true);
});
scrub.addEventListener("change", () => seekGrowth(Number(scrub.value)));
scrub.addEventListener("pointercancel", () => {
  scrubbing = false;
  if (!seeking) showScrubTick(pair.tick);
});
get("cancel-seek").onclick = () => {
  seekGeneration++;
  seeking = scrubbing = false;
  updatePlaybackControls();
  get("seek-status").textContent = "Seek canceled. Both runs are still at the previous time.";
  render();
};

function growthDemo() {
  const [first, second] = pair.growth.example;
  pair.reset("oscillator", true);
  selected = first.parent;
  growthFollow = [first, second];
  setPaused(false);
  resetViewState();
  fitSpheroid();
  get("record-status").textContent = "Following " + first.parent + " → " + first.child + " → " + second.child + ".";
}

function nearDivisionTick() {
  return Math.max(0, pair.splitTick - Math.round(2 / COMPARISON_STEP_SECONDS));
}

function advanceNearDivision() {
  setPaused(true);
  pair.step(nearDivisionTick() - pair.tick);
  history = [];
  dirtyGeometry = true;
  updateFields(true);
  render();
}

function daughterDemo() {
  const { xyz } = layout.cells.find(({ id }) => id === child);
  const offset = bounds[0][1] - xyz[0];
  const split = pair.splitTick ?? 0;
  const events = [];
  for (const [seconds, returning] of [[2.4, false], [7.4, true]]) {
    for (let i = 1; i <= 20; i++) {
      const tick = split + Math.round(seconds / COMPARISON_STEP_SECONDS) + 5 * i;
      const base = pair.timeline ? sampleDivisionGeometry(pair.timeline,
        pair.startMs + tick * (COMPARISON_STEP_SECONDS * 1000), false).cells.find(({ id }) => id === child).xyz : xyz;
      const distance = offset * (returning ? (20 - i) / 20 : i / 20);
      events.push({ type: "move", cellId: child, tick, xyz: [base[0] + distance, base[1], base[2]] });
    }
  }
  pair.load({ ...pair.record(), model: "oscillator", coupled: true, endTick: split + 3000, events });
  if (pair.timeline) pair.step(nearDivisionTick());
  selected = pair.timeline ? parent : child;
  followDemo = !!pair.timeline;
  setPaused(false);
  resetViewState();
  get("record-status").textContent = "Daughter B moves away at 2.4 s and returns at 7.4 s" +
    (pair.timeline ? " after division." : ".");
}

function attachDragging() {
  canvas.addEventListener("pointerdown", (event) => {
    if (get("tool").value !== "move" || event.button !== 0 || drag || pair.playingRecord || seeking ||
        scene.screenRay(event.clientX, event.clientY).panelIndex !== 0) return;
    const hit = scene.hitAt(event.clientX, event.clientY);
    if (!hit) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const origin = new Vector3(...pair.edited.cells[hit.index].xyz);
    const normal = scene.camera.getWorldDirection(new Vector3());
    const plane = new Plane().setFromNormalAndCoplanarPoint(normal, origin);
    const intersection = scene.ray.ray.intersectPlane(plane, new Vector3());
    if (!intersection) return;
    drag = { id: event.pointerId, cellId: pair.edited.cells[hit.index].id, plane, offset: origin.sub(intersection) };
    scene.controls.enabled = false;
    canvas.setPointerCapture(event.pointerId);
    select(hit.index);
  }, true);

  canvas.addEventListener("pointermove", (event) => {
    if (seeking || drag?.id !== event.pointerId) return;
    event.stopImmediatePropagation();
    const { ray } = scene.screenRay(event.clientX, event.clientY, 0);
    const intersection = ray.ray.intersectPlane(drag.plane, new Vector3());
    const index = pair.indexById.get(drag.cellId);
    if (intersection && index !== undefined) move(index, intersection.add(drag.offset).toArray());
  }, true);

  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    drag = undefined;
    scene.controls.enabled = true;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  }
  canvas.addEventListener("pointerup", finish);
  canvas.addEventListener("pointercancel", finish);
  canvas.addEventListener("lostpointercapture", finish);
}

for (const [i, input] of coordinates.entries()) {
  input.addEventListener("change", () => {
    const value = input.valueAsNumber;
    if (!Number.isFinite(value)) { updateFields(); return; }
    const index = pair.indexById.get(selected);
    const position = [...pair.edited.cells[index].xyz];
    position[i] = value;
    move(index, position);
  });
}
picker.addEventListener("change", () => select(pair.indexById.get(Number(picker.value))));
physiology.addEventListener("change", () => {
  pair = makePair(physiology.value);
  pair.reset(model.value, coupling.checked);
  selected = defaultCell();
  followDemo = false;
  growthFollow = [];
  setPaused(true);
  resetViewState();
  get("record-status").textContent = "";
});
axis.addEventListener("change", () => { scene?.align(axis.value); updateSliceBounds(); render(); });
cut.addEventListener("input", () => { dirtyGeometry = true; render(); });
get("whole").onclick = () => { cut.value = cut.max; dirtyGeometry = true; render(); };
get("slice-cell").onclick = () => {
  cut.value = pair.edited.cells[pair.indexById.get(selected)].xyz[AXES[axis.value]];
  dirtyGeometry = true;
  render();
};
get("center-cell").onclick = () => scene?.follow(pair.edited.cells[pair.indexById.get(selected)].xyz);
get("fit").onclick = fitSpheroid;
get("restore-cell").onclick = () => {
  const index = pair.indexById.get(selected);
  move(index, pair.control.cells[index].xyz);
};
get("restore-layout").onclick = () => {
  pair.reset(model.value, coupling.checked);
  followDemo = false;
  growthFollow = [];
  setPaused(paused);
  resetViewState();
  get("record-status").textContent = "";
};
model.addEventListener("change", () => {
  const positions = pair.edited.cells.map(({ xyz }) => xyz);
  pair.reset(model.value, coupling.checked);
  if (!pair.timeline && !pair.growth) positions.forEach((xyz, index) => pair.move(index, xyz));
  followDemo = false;
  growthFollow = [];
  setPaused(paused);
  resetViewState();
  get("record-status").textContent = pair.timeline || pair.growth ?
    "The new model starts at the beginning of the motion window." : "";
});
coupling.addEventListener("change", () => {
  if (pair.growth) seekIndex.invalidateFrom(pair.tick);
  pair.setCoupling(coupling.checked);
  dirtyGeometry = true;
  render();
});
play.onclick = () => {
  if (pair.tick === pair.lastTick) {
    pair.reset(model.value, coupling.checked);
    resetViewState();
  }
  setPaused(!paused);
};
get("near-division").onclick = advanceNearDivision;
get("demo").onclick = () => pair.growth ? growthDemo() : daughterDemo();
get("save").onclick = () => {
  const json = JSON.stringify(pair.record(), null, 2) + "\n";
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "physicell-sandbox-run.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  get("record-status").textContent = "Saved run settings and timed edits.";
};
let loadRequest = 0;
get("load").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  const request = ++loadRequest;
  const seekAtLoad = seekGeneration;
  try {
    const record = JSON.parse(await file.text());
    if (request !== loadRequest || seekAtLoad !== seekGeneration) return;
    const mode = growth && record?.layout === layout.growth.id ? "growth" :
      record?.layout === layout.motionId ? "moving" : "fixed";
    const next = makePair(mode);
    next.load(record);
    pair = next;
    followDemo = false;
    growthFollow = [];
    setPaused(true);
    resetViewState();
    get("record-status").textContent = "Run loaded. Resume to recompute the recorded moves.";
  } catch (error) {
    if (request === loadRequest) get("record-status").textContent = error.message;
  } finally {
    if (request === loadRequest) event.target.value = "";
  }
});

physiology.querySelector('[value="growth"]').hidden = !growth;
updateScope();
try {
  scene = new SpheroidViews(canvas, pair.edited.cells, parameters.restMv, select,
    { center: scope.center.toArray(), extent: scope.extent * 1.12, capacity, panels: 2, occludeOverlays: true });
  attachDragging();
  if (pair.growth) fitSpheroid();
} catch (error) {
  get("render-error").hidden = false;
  console.warn("Could not initialize the geometry view.", error);
}
updateSliceBounds();
resetViewState();

let last;
let updated = -Infinity;
function frame(now) {
  if (!paused && last !== undefined) {
    remainder += Math.min(0.05, (now - last) / 1000) * Number(speed.value);
    const count = Math.floor(remainder / COMPARISON_STEP_SECONDS);
    remainder -= count * COMPARISON_STEP_SECONDS;
    const wasPlayingRecord = pair.playingRecord;
    const nextEvent = pair.nextEvent;
    const revision = pair.geometryRevision;
    pair.step(count);
    if (followDemo && pair.inherited) {
      selected = child;
      followDemo = false;
    }
    while (growthFollow.length && pair.handoffs.has(growthFollow[0].child)) {
      selected = growthFollow.shift().child;
      trackedCell = selected;
      if (!growthFollow.length) get("record-status").textContent = "Now following cell " + selected + ".";
    }
    if (pair.nextEvent !== nextEvent || pair.geometryRevision !== revision) {
      dirtyGeometry = true;
      updateFields();
      coupling.checked = pair.edited.coupled;
    }
    if (wasPlayingRecord && !pair.playingRecord) {
      setPaused(true);
      updatePlaybackControls();
      get("record-status").textContent = "Scheduled moves complete. You can now edit cells or save the run.";
      render();
    }
    if (pair.tick === pair.lastTick) {
      setPaused(true);
      get("record-status").textContent = "Reached the end of the captured motion.";
      render();
    }
    if (now - updated >= 30) {
      render();
      updated = now;
    }
  }
  last = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
