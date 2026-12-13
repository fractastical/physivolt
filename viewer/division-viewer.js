import { AXES } from "./cell-volume.js";
import { SpheroidViews } from "./scene.js";

const get = (id) => document.getElementById(id);
const recording = JSON.parse(get("replay").textContent);
const { parent, child, minute } = recording.division;
const roles = {
  parent: { id: parent, name: "Parent", color: "#5b596e" },
  a: { id: parent, name: "Daughter A", color: "#087975" },
  b: { id: child, name: "Daughter B", color: "#963881" },
};

function prepare(stage) {
  const index = new Map(stage.cells.map(({ id }, i) => [id, i]));
  const neighbors = new Map(stage.cells.map(({ id }) => [id, []]));
  for (const [a, b] of stage.edges) {
    neighbors.get(a).push(b);
    neighbors.get(b).push(a);
  }
  return { ...stage, index, neighbors };
}

const before = prepare(recording.before);
const after = prepare(recording.after);
const time = get("division-time");
const axis = get("division-axis");
const cut = get("division-cut");
const chart = get("division-chart");
const startMs = before.timeMs[0];
const endMs = after.timeMs.at(-1);
const voltagesFor = (stage, id) => stage.voltageMv.map((frame) => frame[stage.index.get(id)]);
const parentVoltage = voltagesFor(before, parent);
const valuesA = voltagesFor(after, parent);
const valuesB = voltagesFor(after, child);
const difference = (i) => Math.abs(valuesA[i] - valuesB[i]);
const peakIndex = valuesA.reduce((best, _, i) => difference(i) > difference(best) ? i : best, 0);
const formatMv = (value) => value === undefined ? "—" : value.toFixed(2) + " mV";
const formatMs = (value) => value === 0 ? "0 ms" : (value > 0 ? "+" : "") + value + " ms";
const stamp = (value) => {
  const hours = Math.floor(value / 60);
  return hours + " h " + String(value % 60).padStart(2, "0") + " min";
};
const center = after.cells[after.index.get(parent)].xyz.map((value, i) =>
  (value + after.cells[after.index.get(child)].xyz[i]) / 2);
const allCells = [...before.cells, ...after.cells];
const extent = Math.max(...allCells.map(({ xyz, radius }) =>
  Math.hypot(...xyz.map((value, i) => value - center[i])) + radius));
let daughter = "a";
let displayed;
let view;
const buttons = new Map();

function svg(tag, attributes, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  chart.append(node);
  return node;
}

const plot = { left: 49, right: 413, top: 26, bottom: 206 };
const x = (ms) => plot.left + (ms - startMs) / (endMs - startMs) * (plot.right - plot.left);
const y = (mv) => plot.bottom - (mv - (recording.model.restMv - 1)) /
  (recording.model.initialParentMv - recording.model.restMv + 4) * (plot.bottom - plot.top);

function line(x1, y1, x2, y2, stroke, dash) {
  return svg("line", { x1, y1, x2, y2, stroke, "stroke-dasharray": dash || "none" });
}

for (const mv of [-70, -65, -60, -50, -40]) {
  line(plot.left, y(mv), plot.right, y(mv), "#e1e8ea");
  svg("text", { x: plot.left - 7, y: y(mv) + 4, "text-anchor": "end" }, String(mv));
}
for (const ms of [-4, 0, 10, 20, 30, 40]) {
  svg("text", { x: x(ms), y: plot.bottom + 19, "text-anchor": "middle" }, String(ms));
}
svg("text", { x: plot.left, y: 15 }, "mV");
svg("text", { x: plot.right, y: 242, "text-anchor": "end" }, "Time from division (ms)");
line(x(0), plot.top, x(0), plot.bottom, "#657688", "4 3");
svg("text", { x: x(0) + 5, y: 21 }, "Division");
for (const [key, times, volts] of [
  ["parent", before.timeMs, parentVoltage], ["a", after.timeMs, valuesA], ["b", after.timeMs, valuesB],
]) {
  const path = times.map((ms, i) => (i ? "L" : "M") + x(ms) + " " + y(volts[i])).join(" ");
  svg("path", { d: path, fill: "none", stroke: roles[key].color, "stroke-width": 2.5 });
}
const cursor = line(x(0), plot.top, x(0), plot.bottom, "#26384d");
const points = Object.fromEntries(Object.entries(roles).map(([key, { color }]) =>
  [key, svg("circle", { r: 4, fill: color, stroke: "white", "stroke-width": 1.5 })]));

for (const [key, role] of Object.entries(roles)) {
  const button = document.createElement("button");
  button.type = "button";
  button.style.setProperty("--series", role.color);
  button.append(role.name + " · " + role.id, document.createElement("strong"));
  button.addEventListener("click", () => {
    if (key === "parent") {
      if (Number(time.value) >= 0) time.value = -0.25;
    } else {
      daughter = key;
      if (Number(time.value) < 0) time.value = 0;
    }
    resizeSlice("selected");
    draw();
  });
  buttons.set(key, button);
  get("division-roles").append(button);
}

function resizeSlice(position) {
  const i = AXES[axis.value];
  cut.min = Math.floor(Math.min(...allCells.map(({ xyz, radius }) => xyz[i] - radius)));
  cut.max = Math.ceil(Math.max(...allCells.map(({ xyz, radius }) => xyz[i] + radius)));
  const stage = Number(time.value) < 0 ? before : after;
  const id = stage === before ? parent : roles[daughter].id;
  cut.value = position === "whole" ? cut.max : Math.round(stage.cells[stage.index.get(id)].xyz[i]);
}

function draw() {
  const ms = Number(time.value);
  const stage = ms < 0 ? before : after;
  const active = ms < 0 ? "parent" : daughter;
  const frame = Math.round((ms - stage.timeMs[0]) / 0.25);
  const voltages = stage.voltageMv[frame];
  const selected = roles[active];
  const neighbors = stage.neighbors.get(selected.id);
  const shared = ms < 0 ? [] : after.neighbors.get(roles[active === "a" ? "b" : "a"].id);

  if (view && stage !== displayed) {
    view.replaceCells(stage.cells, recording.model.restMv);
    displayed = stage;
  }
  view?.setSlice(axis.value, Number(cut.value));
  view?.setVoltages(voltages);
  view?.select(stage.index.get(selected.id), [neighbors.map((id) => stage.index.get(id))], true);

  get("division-time-label").value = formatMs(ms);
  time.setAttribute("aria-valuetext", formatMs(ms) + " from division");
  get("division-cut-label").value = axis.value + " ≤ " + cut.value + " µm";
  cut.setAttribute("aria-valuetext", get("division-cut-label").value);
  get("division-geometry").textContent = "Saved geometry at " + stamp(stage.snapshotMinute);
  get("division-selection").textContent = selected.name + " " + selected.id + " · " + neighbors.length +
    (neighbors.length === 1 ? " contact" : " contacts");
  get("division-neighbor-info").textContent = ms < 0 ? "Contacts on the before-division graph." :
    "Contacts that both daughters share are shaded.";
  get("division-neighbors").replaceChildren(...neighbors.map((id) => {
    const item = document.createElement("li");
    item.textContent = id;
    if (shared.includes(id)) {
      item.dataset.shared = "";
      item.title = "Shared by both daughters";
    }
    return item;
  }));
  const values = ms < 0 ? { parent: parentVoltage[frame] } : { a: valuesA[frame], b: valuesB[frame] };
  for (const [key, button] of buttons) {
    button.setAttribute("aria-pressed", String(key === active));
    button.querySelector("strong").textContent = formatMv(values[key]);
    points[key].setAttribute("visibility", values[key] === undefined ? "hidden" : "visible");
    if (values[key] !== undefined) {
      points[key].setAttribute("cx", x(ms));
      points[key].setAttribute("cy", y(values[key]));
    }
  }
  cursor.setAttribute("x1", x(ms));
  cursor.setAttribute("x2", x(ms));
  chart.setAttribute("aria-label", "Modeled voltage at " + formatMs(ms) + " relative to division. " +
    Object.entries(values).map(([key, value]) => roles[key].name + " " + formatMv(value)).join(". "));
  get("division-delta").textContent = ms < 0 ? "Daughters begin at division." :
    "Difference between daughters " + difference(frame).toFixed(2) + " mV";
}

time.min = startMs;
time.max = endMs;
time.value = after.timeMs[peakIndex];
resizeSlice("selected");
try {
  view = new SpheroidViews(get("division-canvas"), after.cells, recording.model.restMv, (i) => {
    const id = displayed.cells[i].id;
    if (id === parent || id === child) {
      daughter = id === child ? "b" : "a";
      draw();
    }
  }, { center, extent, panels: 1, occludeOverlays: true });
  displayed = after;
} catch (error) {
  get("division-render-error").hidden = false;
  console.warn("Could not initialize the division view.", error);
}
time.addEventListener("input", draw);
cut.addEventListener("input", draw);
axis.addEventListener("change", () => { view?.align(axis.value); resizeSlice("selected"); draw(); });
get("division-whole").onclick = () => { resizeSlice("whole"); draw(); };
get("division-center").onclick = () => { resizeSlice("selected"); draw(); };
get("division-peak").textContent = "Largest difference";
for (const [id, ms] of [["division-before", -0.25], ["division-at", 0], ["division-peak", after.timeMs[peakIndex]]]) {
  get(id).onclick = () => { time.value = ms; resizeSlice("selected"); draw(); };
}
get("division-event").textContent = "Division logged at " + stamp(minute) + ". Cell " + parent +
  " keeps its ID as daughter A. Daughter B is cell " + child + ".";
get("division-handoff").textContent = "Both daughters start at " + formatMv(parentVoltage.at(-1)) + ".";
get("division-method").textContent = "The model starts the parent at " + formatMv(recording.model.initialParentMv) +
  " 4 ms before the split. At division, both daughters inherit its current voltage and then evolve on their own contacts.";
get("division-snapshots").textContent = "The adjacent snapshots were saved at " + stamp(before.snapshotMinute) + " and " +
  stamp(after.snapshotMinute) + ". The model switches between their contact graphs at division. The post-division graph " +
  "omits " + after.excludedLaterBirths + " other newly visible cells. The view shows nearby cells from a larger solved network.";
get("division-parameters").textContent = "Each contact is inferred using " + recording.model.contactFactor +
  " times the sum of the two radii. The passive model uses " + recording.model.coupledS * 1e9 +
  " nS per edge and a " + recording.model.capacitanceF / recording.model.leakS + " s leak time constant.";
draw();
