import { SpheroidViews } from "./scene.js";
import { drawTrace } from "./trace.js";
import { ImmersiveSpheroid } from "./xr.js";
import { growthReplay, growthLabel } from "./growth-replay.js";
import { applyBistableRun, runLabel } from "./bistable-replay.js";
import { passiveVerdictSummary, bistableVerdictSummary, PASSIVE_PROOF_URL } from "./lean-verdicts.js";

const get = (id) => document.getElementById(id);
const recording = JSON.parse(get("replay").textContent);
const axes = { X: 0, Y: 1, Z: 2 };

function adjacency(cells, pairs) {
  const neighbors = cells.map(() => []);
  for (const [a, b] of pairs) {
    neighbors[a].push(b);
    neighbors[b].push(a);
  }
  return neighbors;
}

function buildCases(replay) {
  const { cells, edges, offMv, onMv, topology } = replay;
  const cases = {
    off: {
      name: "Coupling off", history: offMv, neighbors: adjacency(cells, []), edgeCount: 0,
      summary: "All electrical edges are inactive.",
      core: { peakMeanMv: 0, peakSeconds: null },
    },
  };
  if (topology) {
    cases.layer = {
      name: "Within layers", history: topology.layerLimited.voltageMv,
      neighbors: adjacency(cells, topology.layerLimited.edges), edgeCount: topology.layerLimited.edges.length,
      summary: "Edges connect cells at the same Z position.", core: topology.layerLimited.core,
    };
    cases.matched = {
      name: "Same edge count", history: topology.edgeMatched.voltageMv,
      neighbors: adjacency(cells, topology.edgeMatched.edges), edgeCount: topology.edgeMatched.edges.length,
      summary: "Edges are sampled from the full 3D graph, across depths.", core: topology.edgeMatched.core,
    };
  }
  const full = {
    name: "Full 3D", history: onMv, neighbors: adjacency(cells, edges), edgeCount: edges.length,
    core: topology?.fullCore ?? replay.core,
  };
  return { cases, full };
}

const growth = growthReplay(recording, buildCases);
let stageIndex = 0;
let { replay, cases, full } = growth ? growth.at(0) : { replay: recording, ...buildCases(recording) };
let { cells, edges, timeSeconds, model, topology } = replay;
const bistable = growth ? undefined : recording.bistable;
const receiptScript = get("lean-verdicts");
const leanVerdicts = receiptScript ? JSON.parse(receiptScript.textContent) : null;
const passiveCases = { cases, full };
const modelControl = get("voltage-model");
const runControl = get("bistable-run");
let activeBistable;
let seeded = new Set(replay.seeded);
let byId = new Map(cells.map(({ id }, index) => [id, index]));

const comparison = get("comparison");
if (growth) {
  comparison.value = "off";
  comparison.disabled = true;
}
const axisControl = get("axis");
const cutControl = get("cut");
const timeControl = get("time");
const chart = get("chart");
const playControl = get("play");
let reference = cases[comparison.value];
let selected = replay.coreIndex;
let trackedId = cells[selected].id;
let frame = timeSeconds.findIndex((time) => Math.abs(time - full.core.peakSeconds) < 1e-6);
let playing = false;
let startedAt = 0;
let startingFrame = 0;
let playbackRequest;
let view;

const center = replay.sceneCenter ?? [0, 1, 2].map((axis) =>
  cells.reduce((sum, cell) => sum + cell.xyz[axis], 0) / cells.length);
const getBounds = () => [0, 1, 2].map((axis) => ({
  min: Math.floor(Math.min(...cells.map(({ xyz, radius }) => xyz[axis] - radius))),
  max: Math.ceil(Math.max(...cells.map(({ xyz, radius }) => xyz[axis] + radius))),
}));

let bounds = getBounds();

function setCut(value) {
  cutControl.value = value;
  const position = Number(cutControl.value);
  const label = axisControl.value + " ≤ " + position + " µm";
  get("cut-value").value = label;
  cutControl.setAttribute("aria-valuetext", label);
  view?.setSlice(axisControl.value, position);
}

function resizeCut(value) {
  const { min, max } = bounds[axes[axisControl.value]];
  cutControl.min = min;
  cutControl.max = max;
  setCut(Math.max(min, Math.min(max, value)));
}

function centerSlice() {
  resizeCut(Math.ceil(center[axes[axisControl.value]]) + 3);
}

function drawReadout() {
  const left = reference.history[frame][selected].toFixed(3) + " mV";
  const right = full.history[frame][selected].toFixed(3) + " mV";
  const time = Math.round(timeSeconds[frame] * 1000) + " ms";
  get("off-value").textContent = left;
  get("on-value").textContent = right;
  get("time-value").value = time;
  timeControl.setAttribute("aria-valuetext", time);
  const threshold = activeBistable ? bistable.thresholdMv : undefined;
  const thresholdLabel = activeBistable ? " Threshold " + threshold + " mV." : "";
  chart.setAttribute("aria-label", "Voltage traces for PhysiCell " + cells[selected].id +
    ". At " + time + ", " + reference.name + " " + left + ", " + full.name + " " + right + "." + thresholdLabel);
  drawTrace(chart, timeSeconds, [reference.history, full.history], selected, frame, threshold);
}

function setFrame(index) {
  frame = index;
  timeControl.value = frame;
  view?.setVoltages(reference.history[frame], full.history[frame]);
  drawReadout();
}

function showSelection() {
  view?.select(selected, [reference.neighbors[selected], full.neighbors[selected]], get("show-edges").checked);
}

function selectCell(index, reveal = false, preserveTracking = false) {
  selected = index;
  const cell = cells[index];
  if (!preserveTracking) trackedId = cell.id;
  const coordinate = axes[axisControl.value];
  if (reveal && cell.xyz[coordinate] >= Number(cutControl.value)) {
    setCut(Math.ceil(cell.xyz[coordinate]) + 1);
  }

  get("cell-id").textContent = cell.id;
  get("cell-location").textContent = cell.id !== trackedId ? "Cell " + trackedId + " is absent at this stage" :
    seeded.has(index) ? "Seeded surface patch" :
    index === replay.coreIndex ? "Nearest cell to center" : cell.xyz.map((x) => x.toFixed(1)).join(", ") + " µm";
  get("jump-id").value = cell.id;
  const left = reference.neighbors[index];
  const right = full.neighbors[index];
  const leftSet = new Set(left);
  const counts = left.length + " in " + reference.name + " · " + right.length + " in full 3D";
  get("connection-note").textContent = counts + ". Blue IDs appear in both. All connections are assumed.";
  get("neighbors").replaceChildren(...right.map((neighbor) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = cells[neighbor].id;
    const shared = leftSet.has(neighbor);
    button.dataset.shared = String(shared);
    const scope = shared ? "both graphs" : "full 3D only";
    button.title = scope;
    button.setAttribute("aria-label", "Inspect neighbor cell " + cells[neighbor].id + ", " + scope);
    button.addEventListener("click", () => selectCell(neighbor, true));
    return button;
  }));
  showSelection();
  get("selection-status").textContent = "Cell " + cell.id + " selected. Neighbors " + counts + ".";
  drawReadout();
}

function setPlaying(value) {
  if (!value && playbackRequest !== undefined) {
    cancelAnimationFrame(playbackRequest);
    playbackRequest = undefined;
  }
  playing = value;
  playControl.textContent = value ? "Pause" : "Play";
}

function tick(now) {
  playbackRequest = undefined;
  if (!playing) return;
  // Play the electrical clock eight times slower for inspection.
  const interval = timeSeconds[1] * 8000;
  const index = Math.min(timeSeconds.length - 1, startingFrame + Math.floor((now - startedAt) / interval));
  if (index !== frame) setFrame(index);
  if (index === timeSeconds.length - 1) setPlaying(false);
  else playbackRequest = requestAnimationFrame(tick);
}

function peakLabel(entry) {
  const { peakMeanMv, peakSeconds } = entry.core;
  return entry.name + " " + peakMeanMv.toFixed(3) + " mV" +
    (peakSeconds === null ? "" : " at " + Math.round(peakSeconds * 1000) + " ms");
}

function crossingLabel(entry) {
  const { newCrossings, newAboveAtEnd, allAboveAtEnd } = entry.core;
  return newCrossings + " crossed / " + newAboveAtEnd + " still above / " + allAboveAtEnd + " total above";
}

function renderSweep() {
  const table = document.createElement("table");
  table.setAttribute("aria-label", "Threshold outcomes for the selected graph comparison");
  const header = table.createTHead().insertRow();
  for (const name of ["Patch and coupling", reference.name, full.name]) {
    const column = document.createElement("th");
    column.scope = "col";
    column.textContent = name;
    header.append(column);
  }
  const body = table.createTBody();
  for (const [index, run] of bistable.runs.entries()) {
    if (run.kind !== "sweep") continue;
    const row = body.insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    row.append(heading);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.runIndex = index;
    button.textContent = runLabel(run);
    button.setAttribute("aria-pressed", String(run === activeBistable));
    button.addEventListener("click", () => {
      runControl.value = String(index);
      setVoltageModel();
      get("sweep-table").querySelector('[data-run-index="' + index + '"]').focus();
    });
    heading.append(button);
    for (const graph of [comparison.value, "full"]) {
      const core = run.cases[graph];
      const cell = row.insertCell();
      const peak = document.createElement("span");
      peak.textContent = core.peakMeanMv.toFixed(3) + " mV peak core shift";
      cell.append(crossingLabel({ core }), peak);
    }
  }
  get("sweep-table").replaceChildren(table);
}

function renderCrossingCells() {
  const { crossingCells } = full.core;
  const all = [...new Set([...crossingCells, ...reference.core.crossingCells])];
  const container = get("crossing-cells");
  container.hidden = !all.length;
  container.replaceChildren(...all.map((index) => {
    const button = document.createElement("button");
    const graphs = [reference, full].filter(({ core }) => core.crossingCells.includes(index));
    const names = graphs.map(({ name }) => name).join(" and ");
    button.type = "button";
    button.textContent = cells[index].id + " · " + names;
    button.addEventListener("click", () => selectCell(index, true));
    return button;
  }));
}

function updateLeanVerdicts() {
  const provenanceEl = get("lean-verdict-summary");
  const statusEl = get("lean-receipt-status");
  const link = get("lean-proof");
  const stage = growth ? { index: stageIndex, time: replay.source.time } : undefined;
  const summary = !leanVerdicts ? null : activeBistable
    ? bistableVerdictSummary(leanVerdicts, Number(runControl.value), comparison.value, "full")
    : passiveVerdictSummary(leanVerdicts, comparison.value, "full", stage);
  get("bistable-proof").hidden = !(activeBistable || summary);
  get("proof-status").hidden = !activeBistable;
  statusEl.hidden = provenanceEl.hidden = !summary;
  if (activeBistable || summary) {
    link.href = activeBistable ? bistable.proofUrl : PASSIVE_PROOF_URL;
    link.textContent = activeBistable ? "Read the Lean bistable theorem and its assumptions" :
      "Read the Lean passive-RC theorem and its assumptions";
  }
  statusEl.textContent = summary?.statusText ?? "";
  provenanceEl.textContent = summary?.provenanceText ?? "";
}

function updateComparison() {
  reference = cases[comparison.value];
  get("left-view").textContent = reference.name;
  get("right-view").textContent = full.name;
  get("left-trace").textContent = reference.name;
  get("right-trace").textContent = full.name;
  get("comparison-note").textContent = reference.edgeCount.toLocaleString() + " / " +
    full.edgeCount.toLocaleString() + " active edges. " + reference.summary;
  get("core-response").textContent = peakLabel(reference) + " · " + peakLabel(full);
  if (activeBistable) {
    get("bistable-crossings").textContent = reference.name + ": " + crossingLabel(reference) +
      ". " + full.name + ": " + crossingLabel(full) + ".";
    renderCrossingCells();
    renderSweep();
  }
  updateLeanVerdicts();
  selectCell(selected, false, true);
  setFrame(frame);
}

function describeStage() {
  get("summary").textContent = cells.length.toLocaleString() + " cells · " + edges.length.toLocaleString() +
    " candidate connections · PhysiCell snapshot at " + replay.source.time + " " + replay.source.timeUnits +
    " · illustrative voltage model";
  const solver = growth ? "Passive circuit evaluated independently at each saved stage." :
    "Voltage integration step " + (model.stepSeconds * 1000) + " ms.";
  get("parameters").textContent = "Spherical contact cutoff " + model.contactFactor +
    " × summed radii. Each active edge has " + (model.coupledS * 1e9).toFixed(2) +
    " nS conductance. " + solver + " Each replay starts with " + seeded.size + " cells at " + model.startMv +
    " mV and all other cells at " + model.restMv + " mV.";
  if (growth) {
    const stamp = growthLabel(replay.source.time) + " · " + cells.length.toLocaleString() + " cells";
    get("growth").value = stageIndex;
    get("growth").setAttribute("aria-valuetext", stamp);
    get("growth-value").value = stamp;
    get("growth-back").disabled = stageIndex === 0;
    get("growth-next").disabled = stageIndex === growth.count - 1;
    get("core-definition").textContent = full.core.cellCount + " cells within 25% of the maximum cell-center radius at this stage.";
    get("control-summary").textContent = "Growth uses saved PhysiCell stages. Voltage restarts at each stage with a fresh 800 ms replay. " +
      "The 42 cells farthest along −X form the seeded patch. The selected PhysiCell ID follows across stages when present.";
  } else if (activeBistable) {
    get("parameters").textContent = "Spherical contact cutoff " + model.contactFactor +
      " × summed radii. Active edges carry " + (bistable.baseCouplingS * activeBistable.couplingFactor * 1e9).toFixed(2) +
      " nS. The cubic equilibria are " + bistable.lowMv + ", " + bistable.thresholdMv + ", and " + bistable.highMv +
      " mV. " + seeded.size + " surface-side cells start at " + activeBistable.seedMv +
      " mV and all other cells at " + bistable.lowMv + " mV.";
    get("core-definition").textContent = topology.coreIndices.length + " cells within " +
      (topology.coreRadiusFraction * 100) + "% of the maximum cell-center radius. Each graph has its own peak time. " +
      "Crossings count initially below-threshold cells sampled above −42 mV at any time. " +
      "Still above counts those cells at 800 ms. Total above includes initially seeded cells. Samples are 2 ms apart.";
    get("control-summary").textContent = "The layer replay retains edges with |ΔZ| ≤ " + topology.layerToleranceUm +
      " µm. The matched replay uses one equal-edge-count sample (seed " + topology.edgeMatched.seed +
      "). The slicing controls affect only the view.";
  } else {
    const samplePeaks = topology.thinningControls.map((run) => run.peakMeanMv);
    get("core-definition").textContent = topology.coreIndices.length + " cells within " +
      (topology.coreRadiusFraction * 100) + "% of the maximum cell-center radius. Each graph has its own peak time.";
    get("control-summary").textContent = "The layer replay retains edges with |ΔZ| ≤ " + topology.layerToleranceUm +
      " µm. The slicing controls affect only the view. The matched replay shows seed " + topology.edgeMatched.seed +
      " from " + samplePeaks.length + " deterministic edge samples. Their peak core means ranged from " +
      Math.min(...samplePeaks).toFixed(3) + " to " + Math.max(...samplePeaks).toFixed(3) + " mV.";
  }
}

function setVoltageModel() {
  setPlaying(false);
  activeBistable = modelControl.value === "bistable" ? bistable.runs[Number(runControl.value)] : undefined;
  ({ cases, full } = activeBistable ? applyBistableRun(recording, passiveCases, activeBistable) : passiveCases);
  seeded = new Set(activeBistable?.seeded ?? replay.seeded);
  view?.setRestVoltage(activeBistable ? bistable.lowMv : model.restMv);
  get("voltage-scale-max").textContent = activeBistable ? "≥32" : "32";
  for (const id of ["bistable-run-label", "bistable-crossings", "bistable-sweep",
    "bistable-solver", "threshold-key"]) {
    get(id).hidden = !activeBistable;
  }
  get("passive-solver").hidden = Boolean(activeBistable);
  if (!activeBistable) get("crossing-cells").hidden = true;
  if (activeBistable) {
    get("proof-status").textContent = activeBistable.kind === "same-side"
      ? "Every cell starts below −42 mV. Joel’s Lean theorem guarantees they stay below threshold for the stated cubic model and fixed, nonnegative coupling."
      : "This starts on both sides of −42 mV. Joel’s theorem covers same-side starts. The crossing counts here come from the numerical replay.";
  }
  frame = 0;
  describeStage();
  updateComparison();
  updateXrEntry();
}

function changeStage(requested) {
  const index = Math.max(0, Math.min(growth.count - 1, requested));
  if (index === stageIndex) return;
  setPlaying(false);
  stageIndex = index;
  ({ replay, cases, full } = growth.at(index));
  ({ cells, edges, timeSeconds, model, topology } = replay);
  seeded = new Set(replay.seeded);
  byId = new Map(cells.map(({ id }, i) => [id, i]));
  selected = byId.get(trackedId) ?? replay.coreIndex;
  bounds = getBounds();
  view?.replaceCells(cells, model.restMv);
  resizeCut(Number(cutControl.value));
  describeStage();
  updateComparison();
}

if (growth) {
  document.title = "PhysiCell growth · voltage replay";
  get("intro").textContent = "Scrub through saved growth stages, then inspect a fresh electrical replay on the current geometry.";
  get("geometry-intro").textContent = "Geometry comes from successive saved snapshots of the";
  get("growth-controls").hidden = false;
  get("growth").max = growth.count - 1;
  get("growth").addEventListener("input", (event) => changeStage(Number(event.target.value)));
  get("growth-back").addEventListener("click", () => changeStage(stageIndex - 1));
  get("growth-next").addEventListener("click", () => changeStage(stageIndex + 1));
}
if (bistable) {
  get("voltage-model-controls").hidden = false;
  get("sweep-note").textContent = "Seed cells start at −20 mV and the rest at −65 mV. " +
    "One equal-edge-count graph is sampled. Select a row to replay that starting condition.";
  for (const [index, run] of bistable.runs.entries()) {
    runControl.add(new Option(runLabel(run), String(index)));
  }
  modelControl.addEventListener("change", setVoltageModel);
  runControl.addEventListener("change", setVoltageModel);
}
comparison.addEventListener("change", updateComparison);
axisControl.addEventListener("change", () => {
  view?.align(axisControl.value);
  centerSlice();
});
cutControl.addEventListener("input", () => setCut(cutControl.value));
get("full").addEventListener("click", () => setCut(cutControl.max));
get("center-slice").addEventListener("click", centerSlice);
timeControl.max = timeSeconds.length - 1;
timeControl.addEventListener("input", () => {
  setPlaying(false);
  setFrame(Number(timeControl.value));
});
get("reset").addEventListener("click", () => {
  setPlaying(false);
  setFrame(0);
});
playControl.addEventListener("click", () => {
  if (playing) {
    setPlaying(false);
    return;
  }
  if (frame === timeSeconds.length - 1) setFrame(0);
  startedAt = performance.now();
  startingFrame = frame;
  setPlaying(true);
  playbackRequest = requestAnimationFrame(tick);
});
get("core").addEventListener("click", () => selectCell(replay.coreIndex, true));
get("seed").addEventListener("click", () => selectCell(replay.seedIndex, true));
get("jump").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = get("jump-id");
  const result = byId.get(input.value.trim());
  if (result === undefined) {
    input.setCustomValidity("Enter a PhysiCell ID in this snapshot.");
    input.reportValidity();
  } else {
    selectCell(result, true);
  }
});
get("jump-id").addEventListener("input", (event) => event.target.setCustomValidity(""));
get("show-edges").addEventListener("change", showSelection);
get("records").addEventListener("click", () => {
  const blob = new Blob([get("replay").textContent], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = growth ? "physicell-growth-replay.json" : "physicell-spheroid-replay.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

try {
  view = new SpheroidViews(get("spheroid"), cells, model.restMv, (index) => selectCell(index),
    growth ? { center, extent: replay.sceneExtent } : undefined);
} catch (error) {
  get("view-error").hidden = false;
  console.warn("Could not initialize the 3D viewer.", error);
}
centerSlice();
describeStage();
updateComparison();
new ResizeObserver(drawReadout).observe(chart);

const xrButton = get("enter-xr");
const xrStatus = get("xr-status");
let immersive;
let xrSupported = false;
const xr = navigator.xr;
const webXRHint = "Open via Quest Browser on HTTPS or the USB localhost preview.";
const readyStatus = "Use the controller trigger to select and the thumbstick to slice.";
function updateXrEntry() {
  xrButton.disabled = !xrSupported || Boolean(activeBistable);
  xrStatus.textContent = activeBistable ? "Select Passive spread to enter WebXR." : xrSupported ? readyStatus : webXRHint;
}
function showXrError(error) {
  xrStatus.textContent = "WebXR error: " + error.message;
  console.warn("PhysiCell WebXR:", error);
}

if (!view || !window.isSecureContext || !xr?.isSessionSupported) {
  updateXrEntry();
} else {
  xr.isSessionSupported("immersive-vr").then((supported) => {
    xrSupported = supported;
    updateXrEntry();
  }).catch(showXrError);
}

xrButton.addEventListener("click", async () => {
  if (activeBistable) return;
  let session;
  xrButton.disabled = true;
  xrStatus.textContent = "Starting immersive session…";
  setPlaying(false);
  try {
    session = await xr.requestSession("immersive-vr");
    immersive ??= new ImmersiveSpheroid(view.renderer, replay, cases, full, (failure) => {
      view.width = 0;
      view.scheduleDraw();
      if (failure) showXrError(failure);
      else xrStatus.textContent = readyStatus;
      xrButton.disabled = false;
    }, showXrError, growth);
    await immersive.start(session, selected, frame, comparison.value, stageIndex, trackedId);
    xrStatus.textContent = "Immersive session running.";
  } catch (error) {
    await session?.end().catch(() => {});
    showXrError(error);
    xrButton.disabled = false;
  }
});
