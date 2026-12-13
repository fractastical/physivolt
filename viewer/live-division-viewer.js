import { Color } from "three";
import { AXES } from "./cell-volume.js";
import { divisionClock, divisionSignal, junctionCurrentPa, sampleDivision, voltageReference } from "./live-division.js";
import { SpheroidViews } from "./scene.js";

const get = (id) => document.getElementById(id);
const replay = JSON.parse(get("replay").textContent);
const { minute, parent, child } = replay.division;
const experiment = replay.oscillator;
const roles = {
  parent: { id: parent, name: "Parent", color: "#5b596e" },
  a: { id: parent, name: "Daughter A", color: "#087975" },
  b: { id: child, name: "Daughter B", color: "#963881" },
};
if (experiment) roles.source = { id: experiment.sourceId, name: "Rhythm source", color: "#b35d15" };
const start = replay.segments[0].startMs;
const end = replay.segments.at(-1).endMs;
const time = get("division-time");
const axis = get("division-axis");
const cut = get("division-cut");
const colorMode = get("division-color-mode");
const model = get("division-model");
const timeView = get("division-time-view");
const speed = get("division-speed");
const chart = get("division-chart");
const play = get("division-play");
const nextPulse = get("division-next-pulse");
const center = replay.splitGeometry.xyz;
const all = replay.segments.flatMap((segment) => segment.cells);
const extent = Math.max(...all.map(({ xyz, radius }) => Math.hypot(...xyz.map((value, i) => value - center[i])) + radius));
const buttons = new Map();
const ns = "http://www.w3.org/2000/svg";
const changeRange = 4;
const changePalette = ["#2856d3", "#758196", "#f18b37"];
const [fallColor, zeroColor, riseColor] = changePalette.map((color) => new Color(color));
const sharedPalette = ["#345acb", "#526795", "#ffc24b"];
const [belowRest, atRest, aboveRest] = sharedPalette.map((color) => new Color(color));
const hasConductance = Number.isFinite(replay.couplingNs);
const modes = experiment ? ["passive", "oscillator", "uncoupled"] : ["passive"];
const references = new Map(modes.map((mode) => [mode, voltageReference(replay, mode)]));
let mode = experiment ? "oscillator" : "passive";
let closeup = !experiment;
let clock = divisionClock(start, end, closeup);
let ms = start;
let daughter = "a";
let cellSelection = null;
let scene;
let displayed;
let current;
let animation = null;
let cursor;
let dots;
const mv = (value) => value === undefined ? "—" : value.toFixed(2) + " mV";
function signed(value) {
  const magnitude = Math.abs(value).toFixed(2);
  return (magnitude === "0.00" ? "" : value < 0 ? "−" : "+") + magnitude;
}

function updateColorLegend() {
  const relative = colorMode.value === "change";
  const shared = colorMode.value === "shared";
  get("division-color-label").textContent = relative ? "Change from pre-split voltage (mV)" :
    shared ? "Voltage relative to −70 mV rest (mV)" : "Modeled voltage above rest (mV)";
  get("division-color-ramp").style.background = relative ? "linear-gradient(90deg, " + changePalette.join(", ") + ")" :
    shared ? "linear-gradient(90deg, " + sharedPalette[0] + ", " + sharedPalette[1] + " 25%, " + sharedPalette[2] + ")" : "";
  get("division-change-ticks").hidden = !relative;
  get("division-shared-ticks").hidden = !shared;
  get("division-rest-ticks").hidden = relative || shared;
}

function timeLabel(value) {
  const magnitude = Math.abs(value);
  const sign = value < 0 ? "−" : value > 0 ? "+" : "";
  return magnitude >= 1000 ? sign + (magnitude / 1000).toFixed(2) + " s" : sign + magnitude.toFixed(1) + " ms";
}

function svg(tag, attributes, label) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (label) node.textContent = label;
  chart.append(node);
  return node;
}

function tracePoints(signal, key, id) {
  const points = [];
  for (const segment of replay.segments) {
    if (key === "parent" && segment.startMs >= 0) continue;
    if ((key === "a" || key === "b") && segment.startMs < 0) continue;
    const index = segment.cells.findIndex((cell) => cell.id === id);
    if (index < 0) continue;
    const { times, rows } = divisionSignal(segment, signal);
    times.forEach((time, i) => points.push([time, rows[i][index]]));
  }
  return points;
}

const pulseStarts = new Map();
let lower = experiment ? -78 : Infinity;
let upper = experiment ? -46 : -Infinity;
for (const signal of modes) {
  for (const [key, { id }] of Object.entries(roles)) {
    for (const [, value] of tracePoints(signal, key, id)) {
      lower = Math.min(lower, value);
      upper = Math.max(upper, value);
    }
  }
  if (signal !== "passive") {
    const level = replay.restMv + 12;
    const source = tracePoints(signal, "source", experiment.sourceId);
    pulseStarts.set(signal, source.filter(([, value], i) => value >= level && source[i - 1]?.[1] < level)
      .map(([time]) => time));
  }
}
lower = Math.floor(lower) - 1;
upper = Math.ceil(upper) + 1;
const x = (ms) => 48 + clock.fromTime(ms) * 366;
const y = (value) => 198 - (value - lower) / (upper - lower) * 166;
function rule(x1, y1, x2, y2, stroke, dash = "none") {
  return svg("line", { x1, y1, x2, y2, stroke, "stroke-dasharray": dash });
}
function renderChart() {
  chart.replaceChildren();
  if (closeup) {
    svg("rect", { x: x(-80), y: 29, width: x(160) - x(-80), height: 169, fill: "#f0f7f7" });
    svg("text", { x: (x(-80) + x(160)) / 2, y: 18, "text-anchor": "middle" }, "Electrical close-up");
  }
  for (let value = lower; value <= upper; value += Math.ceil((upper - lower) / 4)) {
    rule(x(start), y(value), x(end), y(value), "#e1e8ea");
    svg("text", { x: 41, y: y(value) + 4, "text-anchor": "end" }, String(value));
  }
  const ticks = closeup ? [start, -80, 0, 160, end] : [start, start / 2, 0, end / 2, end];
  for (const stamp of ticks) {
    svg("text", { x: x(stamp), y: 217, "text-anchor": stamp === end ? "end" : "middle" },
      stamp === 0 ? "0" : timeLabel(stamp));
  }
  svg("text", { x: 26, y: 18 }, "mV");
  svg("text", { x: 414, y: 239, "text-anchor": "end" }, "Simulation time from division");
  rule(x(0), 29, x(0), 198, "#657688", "4 3");
  const series = { ...roles };
  if (cellSelection !== null && cellSelection !== roles.source?.id) {
    series.selected = { id: cellSelection, color: "#202d45" };
  }
  for (const [key, { id, color }] of Object.entries(series)) {
    const trace = tracePoints(mode, key, id);
    const d = trace.map(([time, voltage], i) =>
      (i ? "L" : "M") + x(time).toFixed(2) + " " + y(voltage).toFixed(2)).join(" ");
    svg("path", { d, fill: "none", stroke: color, "stroke-width": key === "selected" ? 2.5 : 1.8 });
  }
  cursor = rule(x(ms), 29, x(ms), 198, "#26384d");
  dots = Object.fromEntries(Object.entries(series).map(([key, { color }]) =>
    [key, svg("circle", { r: 4, fill: color, stroke: "white", "stroke-width": 1.5 })]));
}

function selection(cells) {
  const lineage = ms < 0 ? "parent" : daughter;
  if (cellSelection === null || !cells.some(({ id }) => id === cellSelection)) return [lineage, roles[lineage]];
  if (cellSelection === roles.source?.id) return ["source", roles.source];
  return ["selected", { id: cellSelection, name: "Cell" }];
}

function draw() {
  current = sampleDivision(replay, ms, mode);
  const { segment, cells, voltages } = current;
  const [key, selected] = selection(cells);
  const index = cells.findIndex(({ id }) => id === selected.id);
  const edges = mode === "uncoupled" ? [] : segment.edges;
  const neighbors = edges.filter((edge) => edge.includes(selected.id)).map((edge) =>
    edge.find((id) => id !== selected.id));
  const other = key === "a" ? child : key === "b" ? parent : null;
  const shown = new Map(cells.map(({ id }, i) => [id, i]));
  if (scene && displayed !== segment) {
    if (displayed?.cells.length !== cells.length ||
        displayed.cells.some((cell, i) => cell.id !== cells[i].id)) scene.replaceCells(cells, replay.restMv);
    displayed = segment;
  }
  const reference = references.get(mode);
  const changes = cells.map(({ id }, i) => voltages[i] - (reference.get(id) ?? voltages[i]));
  let colors;
  if (colorMode.value === "change") {
    colors = changes.map((delta) => zeroColor.clone().lerp(delta < 0 ? fallColor : riseColor,
      Math.min(1, Math.abs(delta) / changeRange)));
  } else if (colorMode.value === "shared") {
    colors = voltages.map((voltage) => {
      const offset = voltage - replay.restMv;
      return atRest.clone().lerp(offset < 0 ? belowRest : aboveRest, Math.min(1, Math.abs(offset) / (offset < 0 ? 8 : 24)));
    });
  }
  scene?.updateCells(cells, voltages, index, axis.value, Number(cut.value), colors);
  scene?.select(index, [neighbors.map((id) => shown.get(id))], true);

  const readings = ms < 0 ? { parent: voltages[shown.get(parent)] } :
    { a: voltages[shown.get(parent)], b: voltages[shown.get(child)] };
  if (roles.source) readings.source = voltages[shown.get(roles.source.id)];
  if (key === "selected") readings.selected = voltages[index];
  time.value = Math.round(clock.fromTime(ms) * Number(time.max));
  get("division-time-label").value = timeLabel(ms);
  time.setAttribute("aria-valuetext", timeLabel(ms) + " from division");
  get("division-cut-label").value = axis.value + " ≤ " + cut.value + " µm";
  cut.setAttribute("aria-valuetext", get("division-cut-label").value);
  get("division-geometry").textContent = ms >= 0 && ms < 80 ? "Division · rendered split" :
    "Interpolated PhysiCell geometry";
  get("division-selection").textContent = selected.name + " " + selected.id + " · " + neighbors.length +
    (neighbors.length === 1 ? " contact" : " contacts");
  get("division-selected-change").textContent = selected.name + " · " + mv(voltages[index]) +
    " (" + signed(changes[index]) + " mV from pre-split)";
  const comparison = get("division-passive-comparison");
  comparison.hidden = mode === "passive";
  if (!comparison.hidden) {
    comparison.textContent = "Same cell and time in passive model · " + mv(sampleDivision(replay, ms).voltages[index]);
  }
  get("division-neighbor-info").textContent = mode === "uncoupled" ? "Electrical coupling is off." :
    (hasConductance ? "Positive current enters the selected cell. " : "") +
    (other === null ? "" : "Contacts shared by both daughters are shaded.");
  const conductance = mode === "oscillator" ? experiment.couplingNs : replay.couplingNs;
  get("division-neighbors").replaceChildren(...neighbors.map((id) => {
    const item = document.createElement("li");
    item.dataset.neighborId = id;
    item.textContent = hasConductance ?
      id + " · " + signed(junctionCurrentPa(voltages[index], voltages[shown.get(id)], conductance)) + " pA" : id;
    if (other !== null && id !== other && edges.some((edge) => edge.includes(id) && edge.includes(other))) {
      item.dataset.shared = "";
    }
    return item;
  }));
  for (const [role, button] of buttons) {
    button.setAttribute("aria-pressed", String(role === key));
    button.querySelector("strong").textContent = mv(readings[role]);
  }
  for (const [role, dot] of Object.entries(dots)) {
    const value = readings[role];
    dot.setAttribute("visibility", value === undefined ? "hidden" : "visible");
    if (value !== undefined) {
      dot.setAttribute("cx", x(ms));
      dot.setAttribute("cy", y(value));
    }
  }
  cursor.setAttribute("x1", x(ms));
  cursor.setAttribute("x2", x(ms));
  chart.setAttribute("aria-label", "Modeled voltage at " + timeLabel(ms) + ". " +
    Object.entries(readings).map(([role, value]) => (roles[role]?.name ?? "Selected cell") + " " + mv(value)).join(". "));
  get("division-delta").textContent = ms < 0 ? "Daughter traces branch at division." :
    "Difference between daughters " + mv(Math.abs(readings.a - readings.b));
}

function updateModelDescription() {
  const inherited = references.get(mode).get(parent);
  get("division-handoff").textContent = "Both daughters inherit " + mv(inherited) + " at division.";
  const drive = replay.drive;
  nextPulse.hidden = !pulseStarts.get(mode)?.length;
  get("division-method").textContent = mode === "passive"
    ? "Passive model. A constant " + drive.currentPa + " pA input to cell " + drive.id + " sustains a voltage difference."
    : mode === "oscillator"
      ? "Illustrative oscillator. Fast excitation and slow recovery generate pulses near cell " +
        experiment.sourceId + ". Voltage differences drive current along the inferred contacts."
      : "Uncoupled oscillator control. The local rhythm source is active and junction conductance is zero.";
}

function resizeSlice(whole = false) {
  const i = AXES[axis.value];
  cut.min = Math.floor(Math.min(...all.map(({ xyz, radius }) => xyz[i] - radius)));
  cut.max = Math.ceil(Math.max(...all.map(({ xyz, radius }) => xyz[i] + radius)));
  const frame = sampleDivision(replay, ms);
  const id = selection(frame.cells)[1].id;
  cut.value = whole ? cut.max : Math.round(frame.cells.find((cell) => cell.id === id).xyz[i]);
}

function stop() {
  if (animation !== null) cancelAnimationFrame(animation);
  animation = null;
  play.textContent = "Play";
}

function jump(value) {
  stop();
  ms = value;
  resizeSlice();
  draw();
}

for (const [key, role] of Object.entries(roles)) {
  const button = document.createElement("button");
  button.type = "button";
  button.style.setProperty("--series", role.color);
  button.append(role.name + " · " + role.id, document.createElement("strong"));
  button.onclick = () => {
    cellSelection = key === "source" ? role.id : null;
    if (key === "a" || key === "b") daughter = key;
    renderChart();
    jump(key === "parent" && ms >= 0 ? -1 : (key === "a" || key === "b") && ms < 0 ? 0 : ms);
  };
  buttons.set(key, button);
  get("division-roles").append(button);
}
time.min = 0;
time.max = experiment ? 10000 : 1000;
time.step = 1;
play.hidden = false;
get("division-color-control").hidden = false;
get("division-selected-change").hidden = false;
updateColorLegend();
if (experiment) {
  get("division-comparison").hidden = false;
  colorMode.querySelector('[value="shared"]').hidden = false;
  colorMode.value = "shared";
  updateColorLegend();
  model.addEventListener("change", () => {
    stop();
    mode = model.value;
    updateModelDescription();
    renderChart();
    draw();
  });
  timeView.addEventListener("change", () => {
    stop();
    closeup = timeView.value === "closeup";
    get("division-speed-label").hidden = closeup;
    clock = divisionClock(start, end, closeup);
    renderChart();
    draw();
  });
  speed.addEventListener("change", stop);
  nextPulse.onclick = () => {
    const pulses = pulseStarts.get(mode);
    const pulse = pulses.find((stamp) => stamp > ms + 160) ?? pulses[0];
    jump(Math.max(start, pulse - 160));
  };
}
colorMode.addEventListener("change", () => { updateColorLegend(); draw(); });
time.addEventListener("input", () => { stop(); ms = clock.toTime(Number(time.value) / Number(time.max)); draw(); });
axis.addEventListener("change", () => { scene?.align(axis.value); resizeSlice(); draw(); });
cut.addEventListener("input", draw);
get("division-whole").onclick = () => { resizeSlice(true); draw(); };
get("division-center").onclick = () => { resizeSlice(); draw(); };
get("division-before").onclick = () => jump(-80);
get("division-at").onclick = () => jump(0);
get("division-peak").onclick = () => jump(80);
play.onclick = () => {
  if (animation !== null) { stop(); return; }
  if (ms >= end) jump(start);
  const from = clock.fromTime(ms);
  const duration = closeup ? 14000 : (end - start) / Number(speed.value);
  let began;
  function tick(now) {
    began ??= now;
    const position = Math.min(1, from + (now - began) / duration);
    ms = clock.toTime(position);
    draw();
    if (position === 1) stop();
    else animation = requestAnimationFrame(tick);
  }
  play.textContent = "Pause";
  animation = requestAnimationFrame(tick);
};

get("division-event").textContent = "PhysiCell division at " + minute + " simulated minutes. Cell " + parent +
  " becomes daughter A and cell " + child + " is daughter B.";
get("division-description").textContent =
  experiment ? "Recorded PhysiCell geometry · illustrative voltage and inferred electrical contacts" :
    "Play to see cell positions, 3D voltage colors and traces advance together. Playback slows around the split.";
updateModelDescription();
get("division-snapshots").textContent = "PhysiCell positions are sampled every " + replay.source.regularSampleSeconds +
  " simulated seconds, with extra captures immediately before and after the same division.";
get("division-parameters").textContent = "Positions interpolate between captures. The rendered daughter separation eases over the first 80 ms. " +
  "The solver uses contact graphs from the captures. The change scale uses each cell’s pre-split voltage. Both daughters use the parent’s value." +
  (experiment ? " The active model carries voltage and recovery through division. Its settings are illustrative." : "");
renderChart();
resizeSlice();
try {
  current = sampleDivision(replay, ms, mode);
  scene = new SpheroidViews(get("division-canvas"), current.cells, replay.restMv, (i) => {
    const id = current.cells[i].id;
    if (id === parent || id === child) {
      cellSelection = null;
      daughter = id === child ? "b" : "a";
    } else {
      cellSelection = id;
    }
    renderChart();
    draw();
  }, { center, extent, panels: 1, occludeOverlays: true });
  displayed = current.segment;
} catch (error) {
  get("division-render-error").hidden = false;
  console.warn("Could not initialize the division view.", error);
}
draw();
