// The active equations match oscillator_model.py. Seconds, mV, nS, pF, and pA.
import { spatialContacts } from "./contact-graph.js";

const MAX_STEP_SECONDS = 0.00025;
export const PASSIVE_SOURCE_OFFSET_MV = 32;

export class LiveNetwork {
  constructor(cells, parameters, model = "oscillator") {
    this.parameters = parameters;
    this.coupled = true;
    this.cells = cells.map((cell) => ({ ...cell, xyz: [...cell.xyz] }));
    this.source = this.cells.findIndex(({ id }) => id === parameters.sourceId);
    if (this.source < 0) throw new Error("The rhythm source is missing from this layout.");
    this.allocateState();
    this.rewire();
    this.resetElectrical(model);
  }

  allocateState() {
    const cells = this.cells;
    this.state = new Float64Array(cells.length * 2);
    this.work = this.state.slice();
    this.rates = Array.from({ length: 4 }, () => this.state.slice());
  }

  resetElectrical(model = this.model) {
    this.model = model;
    this.seconds = 0;
    const p = this.parameters;
    const size = this.cells.length;
    const active = model === "oscillator";
    this.state.fill(active ? p.restX : p.restMv, 0, size);
    this.state.fill(active ? (p.restX + p.recoveryOffset) / p.recoverySlope : 0, size);
  }

  rewire() {
    if (this.cells.length > 64) {
      this.edges = spatialContacts(this.cells, this.parameters.contactFactor);
    } else {
      this.edges = this.exhaustiveEdges();
    }
    this.edgeIndices = Int32Array.from(this.edges.flat());
  }

  exhaustiveEdges() {
    const edges = [];
    for (let i = 0; i < this.cells.length; i++) {
      const { xyz: [x, y, z], radius } = this.cells[i];
      for (let j = i + 1; j < this.cells.length; j++) {
        const { xyz: [a, b, c], radius: neighborRadius } = this.cells[j];
        const contact = this.parameters.contactFactor * (radius + neighborRadius);
        if ((x - a)**2 + (y - b)**2 + (z - c)**2 <= contact**2) edges.push([i, j]);
      }
    }
    return edges;
  }

  move(index, xyz) {
    if (xyz.length !== 3 || !xyz.every(Number.isFinite)) return;
    this.cells[index].xyz = [...xyz];
    this.rewire();
  }

  setGeometry(cells, inheritance) {
    const previous = this.cells;
    this.cells = cells.map((cell) => ({ ...cell, xyz: [...cell.xyz] }));
    const rosterChanged = previous.length !== cells.length || previous.some(({ id }, index) => id !== cells[index].id);
    if (rosterChanged) {
      const lastState = this.state;
      const lastTime = this.seconds;
      const oldIndices = new Map(previous.map(({ id }, index) => [id, index]));
      this.source = cells.findIndex(({ id }) => id === this.parameters.sourceId);
      if (this.source < 0) throw new Error("The rhythm source is missing from the captured geometry.");
      this.allocateState();
      this.resetElectrical();
      this.seconds = lastTime;
      for (const [index, { id }] of cells.entries()) {
        let donor = id;
        // Several divisions can first appear in one saved frame. Follow that
        // branch back to a cell which had a state on the preceding frame.
        for (let i = 0; i < (inheritance?.size ?? 0) && !oldIndices.has(donor); i++) {
          donor = inheritance.get(donor);
        }
        const from = oldIndices.get(donor);
        if (from === undefined) continue;
        this.state[index] = lastState[from];
        this.state[cells.length + index] = lastState[previous.length + from];
      }
    }
    this.rewire();
    return rosterChanged;
  }

  contacts(index) {
    if (!this.coupled) return [];
    return this.edges.filter((edge) => edge.includes(index)).map(([i, j]) => i === index ? j : i);
  }

  voltages() {
    const values = this.state.slice(0, this.cells.length);
    const p = this.parameters;
    return this.model === "oscillator" ? values.map((value) => p.restMv + p.mvPerUnit * (value - p.restX)) : values;
  }

  derivative(state, output) {
    const p = this.parameters;
    const size = this.cells.length;
    const perSecond = 1000 / p.capacitancePf;
    if (this.model === "oscillator") {
      const activation = 1000 / p.activationMs;
      const recovery = p.recoveryRate * activation;
      for (let i = 0; i < size; i++) {
        const x = state[i];
        const w = state[size + i];
        output[i] = (x - x**3 / 3 - w) * activation;
        output[size + i] = (x + p.recoveryOffset - p.recoverySlope * w) * recovery;
      }
      output[this.source] += p.sourceDrive * activation;
    } else {
      const leak = perSecond * p.leakNs;
      for (let i = 0; i < size; i++) output[i] = (p.restMv - state[i]) * leak;
      // The finite-reversal input bounds the passive source when a move isolates it.
      const offset = PASSIVE_SOURCE_OFFSET_MV;
      const sourceConductance = p.currentPa / offset;
      output[this.source] += (p.restMv + offset - state[this.source]) * sourceConductance * perSecond;
    }
    if (this.coupled) {
      const rate = p.couplingNs * perSecond;
      const edges = this.edgeIndices;
      for (let edge = 0; edge < edges.length; edge += 2) {
        const i = edges[edge];
        const j = edges[edge + 1];
        const flow = (state[j] - state[i]) * rate;
        output[i] += flow;
        output[j] -= flow;
      }
    }
  }

  advance(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    const steps = Math.ceil(seconds / MAX_STEP_SECONDS);
    const dt = seconds / steps;
    const { state, work } = this;
    const [a, b, c, d] = this.rates;
    for (let step = 0; step < steps; step++) {
      this.derivative(state, a);
      for (let i = 0; i < state.length; i++) work[i] = state[i] + dt * a[i] / 2;
      this.derivative(work, b);
      for (let i = 0; i < state.length; i++) work[i] = state[i] + dt * b[i] / 2;
      this.derivative(work, c);
      for (let i = 0; i < state.length; i++) work[i] = state[i] + dt * c[i];
      this.derivative(work, d);
      for (let i = 0; i < state.length; i++) state[i] += dt * (a[i] + 2 * b[i] + 2 * c[i] + d[i]) / 6;
    }
    this.seconds += seconds;
  }
}
