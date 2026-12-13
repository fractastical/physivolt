import { COMPARISON_STEP_SECONDS } from "./live-comparison.js";

export const SEEK_HISTORY_SECONDS = 6;
const HISTORY_TICKS = Math.round(SEEK_HISTORY_SECONDS / COMPARISON_STEP_SECONDS);
const LOCAL_CHECKPOINT_TICKS = 250;
export const SEEK_SAMPLE_TICKS = 10;

export function captureVoltage(pair, edited = pair.edited.voltages(), control = pair.control.voltages()) {
  return { time: pair.seconds, ids: pair.indexById, edited, control };
}

export class GrowthSeekIndex {
  constructor(baselines) {
    this.baselines = baselines;
    this.decoded = new WeakMap();
    this.clear();
  }

  clear() {
    this.checkpoints = new Map();
  }

  invalidateFrom(tick) {
    for (const [bucket, { state }] of this.checkpoints) {
      if (state.tick >= tick) this.checkpoints.delete(bucket);
    }
  }

  remember(pair, history, force = false) {
    const bucket = Math.floor(pair.tick / LOCAL_CHECKPOINT_TICKS);
    if (!force && this.checkpoints.has(bucket)) return;
    this.checkpoints.set(bucket, { state: pair.checkpoint(), history: history.slice() });
  }

  historyAt(baseline, targetTick, throughTick) {
    const samples = [];
    for (const block of baseline.blocks) {
      const step = baseline.sampleTicks;
      const from = Math.max(0, Math.ceil((targetTick - HISTORY_TICKS - block.firstTick) / step));
      const to = Math.floor((throughTick - block.firstTick) / step);
      if (to < from) continue;
      let decoded = this.decoded.get(block);
      if (!decoded) {
        const bytes = Uint8Array.from(atob(block.samples), (character) => character.charCodeAt(0));
        decoded = { view: new DataView(bytes.buffer), ids: new Map(block.ids.map((id, i) => [id, i])) };
        this.decoded.set(block, decoded);
      }
      const { view, ids } = decoded;
      const last = Math.min(to, view.byteLength / (2 * ids.size) - 1);
      for (let row = from; row <= last; row++) {
        const values = new Float64Array(ids.size);
        for (let i = 0; i < values.length; i++) values[i] = view.getInt16(2 * (row * ids.size + i), true) / 100;
        samples.push({ time: (block.firstTick + row * step) * COMPARISON_STEP_SECONDS, ids,
          edited: values, control: values });
      }
    }
    return samples;
  }

  seed(pair, target) {
    const firstEdit = pair.events[0]?.tick ?? Infinity;
    const baseline = pair.initialCoupling ? this.baselines?.[pair.model] : undefined;
    const baselineState = baseline?.checkpoints.findLast(({ tick }) => tick < firstEdit && tick <= target);
    let best;
    for (const checkpoint of this.checkpoints.values()) {
      if (checkpoint.state.tick <= target && (!best || checkpoint.state.tick > best.state.tick)) best = checkpoint;
    }
    if (best && best.state.tick >= (baselineState?.tick ?? -1)) return best;
    return baselineState ? { state: baselineState, history: this.historyAt(baseline, target, baselineState.tick) } :
      { state: null, history: [] };
  }
}
