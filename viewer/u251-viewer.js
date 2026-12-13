import { AXES, cellGeometry } from "./cell-volume.js";
import { SpheroidViews } from "./scene.js";
import { drawTrace } from "./trace.js";
import { makeSpheroid, parameters } from "./u251-model.js";

const get = (id) => document.getElementById(id);
const { cells, coreIndex, rimIndex, times, reference, blocked } = makeSpheroid();
const { bounds } = cellGeometry(cells);
const axis = get("axis");
const cut = get("cut");
const time = get("time");
const chart = get("chart");
const potassium = get("block-potassium");
const field = get("field");
let selected = coreIndex;
let view;

// Resample the existing palette at equally spaced stops across the displayed field.
const stops = [0, 1, 5, 32];
function mapColors(values, min, max) {
  return values.map((value) => {
    const position = 3 * Math.max(0, Math.min(1, (value - min) / (max - min)));
    const segment = Math.min(2, Math.floor(position));
    return stops[segment] + (stops[segment + 1] - stops[segment]) * (position - segment);
  });
}

const voltageRange = [-70, -20];
const phRange = [parameters.centerPh, parameters.boundaryPh];
const phColors = mapColors(cells.map(({ ph }) => ph), ...phRange);
const referenceColors = mapColors(reference[0], ...voltageRange);
const blockedColors = blocked.map((voltages) => mapColors(voltages, ...voltageRange));

function setCut(value) {
  cut.value = value;
  const label = axis.value + " ≤ " + cut.value + " µm";
  get("cut-value").value = label;
  cut.setAttribute("aria-valuetext", label);
  view?.setSlice(axis.value, Number(cut.value));
}

function centerSlice() {
  const { min, max } = bounds[AXES[axis.value]];
  cut.min = min;
  cut.max = max;
  setCut(0);
}

function drawReadout() {
  const frame = Number(time.value);
  const elapsed = Math.round(1000 * times[frame]) + " ms";
  const test = potassium.checked ? blocked : reference;
  const state = potassium.checked ? "Test · K⁺ off" : "Test · K⁺ on";
  const value = test[frame][selected];
  const baseline = reference[frame][selected];
  const delta = value - baseline;
  const cell = cells[selected];
  get("test-view").textContent = state;
  get("test-label").textContent = state;
  get("test-value").textContent = value.toFixed(2) + " mV";
  get("reference-value").textContent = baseline.toFixed(2) + " mV";
  get("delta-value").textContent = (delta >= 0.005 ? "+" : "") + delta.toFixed(2) + " mV";
  get("conductance").textContent = (potassium.checked ? 0 : cell.potassiumNs).toFixed(2) + " nS";
  get("time-value").value = elapsed;
  time.setAttribute("aria-valuetext", elapsed);
  chart.setAttribute("aria-label", "Modeled voltage traces for cell " + cell.id + ". At " + elapsed +
    ", test " + value.toFixed(2) + " mV, reference " + baseline.toFixed(2) + " mV.");
  drawTrace(chart, times, [test, reference], selected, frame);
}

function update() {
  const showPh = field.value === "ph";
  const [min, max] = showPh ? phRange : voltageRange;
  get("field-label").textContent = showPh ? "Prescribed extracellular pH" : "Modeled membrane voltage";
  get("field-low").textContent = showPh ? min.toFixed(1) : min + " mV";
  get("field-high").textContent = showPh ? max.toFixed(1) : max + " mV";
  if (showPh) view?.setVoltages(phColors, phColors);
  else view?.setVoltages(referenceColors, potassium.checked ? blockedColors[Number(time.value)] : referenceColors);
  drawReadout();
}

function selectCell(index, reveal = false) {
  selected = index;
  const cell = cells[selected];
  if (reveal && cell.xyz[AXES[axis.value]] > Number(cut.value)) {
    setCut(Math.ceil(cell.xyz[AXES[axis.value]]));
  }
  get("cell-id").textContent = cell.id;
  get("depth").textContent = cell.depthUm.toFixed(1) + " µm";
  get("cell-ph").textContent = cell.ph.toFixed(2);
  get("selection-status").textContent = "Selected simulated cell " + cell.id + ".";
  view?.select(index, [[], []], false);
  drawReadout();
}

try {
  view = new SpheroidViews(get("spheroid"), cells, 0, selectCell);
} catch (error) {
  get("view-error").hidden = false;
  console.warn("Could not initialize the U251 3D view.", error);
}
axis.addEventListener("change", () => {
  view?.align(axis.value);
  centerSlice();
});
cut.addEventListener("input", () => setCut(cut.value));
get("full").addEventListener("click", () => setCut(cut.max));
get("center-slice").addEventListener("click", centerSlice);
get("core").addEventListener("click", () => selectCell(coreIndex, true));
get("rim").addEventListener("click", () => selectCell(rimIndex, true));
for (const control of [potassium, field, time]) {
  control.addEventListener("input", update);
}

const p = parameters;
get("model-parameters").textContent = cells.length + " lattice cells inside a " + (2 * p.radiusUm) +
  " µm sphere. Prescribed pH " + p.centerPh + " at the center and " + p.boundaryPh +
  " at the model boundary. Leak " + p.leakNs + " nS at " + p.leakReversalMv +
  " mV. Potassium reversal " + p.potassiumReversalMv + " mV and maximum conductance " +
  p.maxPotassiumNs + " nS with half-activation at pH " + p.halfPh + " (slope scale " + p.phSlope +
  "). Membrane capacitance " + p.capacitancePf + " pF. These values are illustrative.";
time.max = times.length - 1;
time.value = time.max;
centerSlice();
selectCell(coreIndex);
update();
new ResizeObserver(drawReadout).observe(chart);
