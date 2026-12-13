import { LiveNetwork } from "./live-network.js";
import { sampleDivisionGeometry } from "./live-division.js";

export const COMPARISON_STEP_SECONDS = 0.004;
const STEP_MS = COMPARISON_STEP_SECONDS * 1000;
export const PULSE_THRESHOLD_MV = -58;
const FORMAT = "physicell-live-comparison/v1";

export class LiveComparison {
  constructor(cells, parameters, layout, { timeline = null, growth = null } = {}) {
    this.timeline = timeline;
    this.growth = growth;
    this.startMs = timeline?.segments[0].startMs ?? 0;
    this.splitTick = timeline ? Math.ceil(-this.startMs / STEP_MS) : null;
    this.lastTick = growth?.lastTick ?? (timeline ? Math.floor((timeline.segments.at(-1).endMs - this.startMs) / STEP_MS) : Infinity);
    this.cells = growth?.sample(0) ?? (timeline ? sampleDivisionGeometry(timeline, this.startMs, false).cells : cells);
    this.parameters = parameters;
    this.layout = layout;
    this.births = growth?.births ?? new Map(this.cells.map(({ id }) => [id, 0]));
    for (const segment of timeline?.segments ?? []) {
      for (const { id } of segment.cells) {
        if (!this.births.has(id)) this.births.set(id, Math.ceil((segment.startMs - this.startMs) / STEP_MS));
      }
    }
    this.reset("oscillator", true);
  }

  reset(model, coupled) {
    this.model = model;
    this.initialCoupling = coupled;
    this.edited = new LiveNetwork(this.cells, this.parameters, model);
    this.control = new LiveNetwork(this.cells, this.parameters, model);
    this.edited.coupled = this.control.coupled = coupled;
    this.indexById = new Map(this.cells.map(({ id }, index) => [id, index]));
    this.pulses = [this.edited, this.control].map((run) => ({
      run, previous: run.voltages(), ticks: new Map(),
    }));
    this.offsets = new Map();
    this.inherited = null;
    this.handoffs = new Map();
    this.tick = 0;
    this.geometryTick = 0;
    this.geometryRevision = 0;
    this.events = [];
    this.nextEvent = 0;
    this.stopTick = null;
  }

  get seconds() {
    return this.tick * COMPARISON_STEP_SECONDS;
  }

  get geometryMs() {
    return this.startMs + this.tick * STEP_MS;
  }

  get playingRecord() {
    return this.stopTick !== null;
  }

  move(index, xyz) {
    if (this.playingRecord || this.edited.cells[index].xyz.every((value, i) => value === xyz[i])) return;
    this.events.length = this.nextEvent;
    const event = { type: "move", tick: this.tick, cellId: this.edited.cells[index].id, xyz: [...xyz] };
    const previous = this.events.at(-1);
    if (previous?.tick === event.tick && previous.type === event.type && previous.cellId === event.cellId) {
      this.events[this.events.length - 1] = event;
      this.apply(event);
    } else {
      this.events.push(event);
      this.consumeEvents();
    }
  }

  setCoupling(enabled) {
    if (this.playingRecord || this.edited.coupled === enabled) return;
    this.events.length = this.nextEvent;
    this.events.push({ type: "coupling", tick: this.tick, enabled });
    this.consumeEvents();
  }

  apply(event) {
    if (event.type === "move") {
      const index = this.indexById.get(event.cellId);
      if (this.timeline || this.growth) {
        const offset = event.xyz.map((coordinate, axis) => coordinate - this.control.cells[index].xyz[axis]);
        if (offset.some((value) => value !== 0)) this.offsets.set(event.cellId, offset);
        else this.offsets.delete(event.cellId);
      }
      this.edited.move(index, event.xyz);
    } else {
      this.edited.coupled = this.control.coupled = event.enabled;
    }
  }

  advanceGeometry() {
    const splitting = this.tick === this.splitTick;
    const cells = this.growth?.sample(this.tick) ?? sampleDivisionGeometry(this.timeline, this.geometryMs, false).cells;
    let inheritance = this.growth?.handoffs.get(this.tick);
    if (splitting) inheritance = new Map([[this.timeline.division.child, this.timeline.division.parent]]);
    for (const [child, parent] of inheritance ?? []) {
      if (this.offsets.has(parent)) this.offsets.set(child, this.offsets.get(parent));
    }
    const edited = cells.map((cell) => {
      const offset = this.offsets.get(cell.id);
      return offset ? { ...cell, xyz: cell.xyz.map((value, axis) => value + offset[axis]) } : cell;
    });
    const rosterChanged = this.control.setGeometry(cells, inheritance);
    this.edited.setGeometry(edited, inheritance);
    this.geometryRevision++;
    this.geometryTick = this.tick;
    if (rosterChanged) {
      this.indexById = new Map(cells.map(({ id }, index) => [id, index]));
      for (const pulse of this.pulses) pulse.previous = pulse.run.voltages();
    }
    if (inheritance?.size) {
      const voltages = this.edited.voltages();
      const control = this.control.voltages();
      for (const [child] of inheritance) {
        const index = this.indexById.get(child);
        const values = { edited: voltages[index], control: control[index], tick: this.tick };
        this.handoffs.set(child, values);
        if (splitting) this.inherited = values;
      }
    }
  }

  consumeEvents() {
    while (this.events[this.nextEvent]?.tick === this.tick) {
      this.apply(this.events[this.nextEvent++]);
    }
    if (this.stopTick === this.tick) this.stopTick = null;
  }

  step(count) {
    const end = Math.min(this.tick + count, this.stopTick ?? Infinity, this.lastTick);
    for (; this.tick < end;) {
      this.edited.advance(COMPARISON_STEP_SECONDS);
      this.control.advance(COMPARISON_STEP_SECONDS);
      this.tick++;
      if (this.model === "oscillator") this.trackPulses();
      if (this.timeline || this.growth?.refreshAt(this.tick)) this.advanceGeometry();
      this.consumeEvents();
    }
  }

  trackPulses() {
    for (const pulse of this.pulses) {
      const current = pulse.run.voltages();
      for (let i = 0; i < current.length; i++) {
        if (pulse.previous[i] < PULSE_THRESHOLD_MV && current[i] >= PULSE_THRESHOLD_MV) {
          pulse.ticks.set(pulse.run.cells[i].id, this.tick);
        }
      }
      pulse.previous = current;
    }
  }

  pulseArrivals(side) {
    const { run, ticks } = this.pulses[side === "control" ? 1 : 0];
    const source = run.cells[run.source].id;
    const onset = ticks.get(source);
    if (onset === undefined) return null;
    const cells = run.cells.flatMap(({ id }) => id !== source && ticks.get(id) >= onset ?
      [{ id, delayMs: (ticks.get(id) - onset) * STEP_MS }] : []);
    return { seconds: onset * COMPARISON_STEP_SECONDS, cells: cells.sort((a, b) => a.delayMs - b.delayMs || a.id - b.id) };
  }

  contactDifference(index) {
    const edited = this.edited.contacts(index);
    const control = this.control.contacts(index);
    return {
      gained: edited.filter((neighbor) => !control.includes(neighbor)).map((neighbor) => this.edited.cells[neighbor].id),
      lost: control.filter((neighbor) => !edited.includes(neighbor)).map((neighbor) => this.control.cells[neighbor].id),
    };
  }

  checkpoint({ shared = false } = {}) {
    return {
      tick: this.tick, geometryTick: this.geometryTick, coupled: this.edited.coupled,
      controlState: Array.from(this.control.state),
      editedState: shared ? undefined : Array.from(this.edited.state),
      editedCells: shared ? undefined : structuredClone(this.edited.cells),
      offsets: [...this.offsets], handoffs: [...this.handoffs],
      controlPulses: [...this.pulses[1].ticks],
      editedPulses: shared ? undefined : [...this.pulses[0].ticks],
    };
  }

  restoreCheckpoint(snapshot) {
    const geometry = this.growth.sample(snapshot.geometryTick);
    this.control.setGeometry(geometry);
    this.edited.setGeometry(snapshot.editedCells ?? geometry);
    this.tick = snapshot.tick;
    this.geometryTick = snapshot.geometryTick;
    this.geometryRevision++;
    this.control.state.set(snapshot.controlState);
    this.edited.state.set(snapshot.editedState ?? snapshot.controlState);
    this.edited.coupled = this.control.coupled = snapshot.coupled;
    this.edited.seconds = this.control.seconds = this.seconds;
    this.offsets = new Map(snapshot.offsets);
    this.handoffs = new Map(snapshot.handoffs);
    this.indexById = new Map(geometry.map(({ id }, index) => [id, index]));
    this.pulses = [this.edited, this.control].map((run, side) => ({
      run, previous: run.voltages(), ticks: new Map(side === 0 ?
        snapshot.editedPulses ?? snapshot.controlPulses : snapshot.controlPulses),
    }));
    this.nextEvent = this.events.findIndex((event) => event.tick > this.tick);
    if (this.nextEvent < 0) this.nextEvent = this.events.length;
    if (this.stopTick !== null && this.tick >= this.stopTick) this.stopTick = null;
  }

  record() {
    return { format: FORMAT, layout: this.layout, model: this.model, coupled: this.initialCoupling,
      endTick: Math.max(this.stopTick ?? this.tick, this.events.at(-1)?.tick ?? 0),
      events: structuredClone(this.events) };
  }

  load(record) {
    if (record?.format !== FORMAT || record.layout !== this.layout) throw new Error("The run uses a different sandbox layout or format.");
    if (!["passive", "oscillator"].includes(record.model) || typeof record.coupled !== "boolean" ||
        !Number.isSafeInteger(record.endTick) || record.endTick < 0 || record.endTick > this.lastTick || !Array.isArray(record.events)) {
      throw new Error("The run settings are invalid.");
    }
    let previous = 0;
    for (const event of record.events) {
      if (!Number.isSafeInteger(event?.tick) || event.tick < previous || event.tick > record.endTick) {
        throw new Error("The run has an invalid event time.");
      }
      previous = event.tick;
      if (event.type === "move") {
        if (!this.births.has(event.cellId) || !Array.isArray(event.xyz) ||
            event.xyz.length !== 3 || !event.xyz.every(Number.isFinite)) {
          throw new Error("The run has an invalid cell or position.");
        }
        if (event.tick < this.births.get(event.cellId)) throw new Error("A move targets a cell before its birth.");
      } else if (event.type !== "coupling" || typeof event.enabled !== "boolean") {
        throw new Error("The run has an invalid coupling event.");
      }
    }
    this.reset(record.model, record.coupled);
    this.events = structuredClone(record.events);
    this.stopTick = record.endTick;
    this.consumeEvents();
  }
}
