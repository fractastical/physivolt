import { createGrowthMotion } from "./growth-motion.js";
import { COMPARISON_STEP_SECONDS, LiveComparison } from "./live-comparison.js";

const SAMPLE_TICKS = 10;
const CHECKPOINT_TICKS = 500;

export function buildGrowthSeekData(recording, parameters, layoutId, model) {
  const growth = createGrowthMotion(recording, COMPARISON_STEP_SECONDS);
  const pair = new LiveComparison([], parameters, layoutId, { growth });
  pair.reset(model, true);
  const checkpoints = [];
  const blocks = [];
  let block;
  for (;;) {
    if (pair.tick % CHECKPOINT_TICKS === 0 || pair.tick === pair.lastTick) {
      checkpoints.push(pair.checkpoint({ shared: true }));
    }
    if (pair.tick % SAMPLE_TICKS === 0) {
      if (!block || block.roster !== pair.indexById) {
        block = { roster: pair.indexById, firstTick: pair.tick, values: [] };
        blocks.push(block);
      }
      for (const voltage of pair.control.voltages()) block.values.push(Math.round(voltage * 100));
    }
    if (pair.tick === pair.lastTick) break;
    pair.step(SAMPLE_TICKS);
  }
  return {
    checkpoints,
    sampleTicks: SAMPLE_TICKS,
    blocks: blocks.map(({ roster, firstTick, values }) => {
      const buffer = Buffer.alloc(values.length * 2);
      values.forEach((value, i) => buffer.writeInt16LE(value, i * 2));
      return { ids: [...roster.keys()], firstTick, samples: buffer.toString("base64") };
    }),
  };
}
