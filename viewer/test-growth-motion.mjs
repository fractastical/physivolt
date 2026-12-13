import assert from "node:assert/strict";
import test from "node:test";
import { createGrowthMotion } from "./growth-motion.js";
import { COMPARISON_STEP_SECONDS, LiveComparison } from "./live-comparison.js";
import { LiveNetwork } from "./live-network.js";
import { buildGrowthSeekData } from "./growth-seek-build.js";
import { GrowthSeekIndex, captureVoltage } from "./growth-seek.js";

const frame = (minute, ...cells) => ({ minute, cells });
const cell = (id, x, r = 5) => [id, x, 0, 0, r, 7.2];
const recording = {
  frames: [
    frame(0, cell(112, 0), cell(4, 9.5)),
    frame(15, cell(112, 0), cell(4, 10.1), cell(6, 18)),
    frame(30, cell(112, 0), cell(4, 10.2), cell(6, 19, 6), cell(9, 24), cell(11, 34)),
  ],
  divisions: [{ minute: 12, parent: 4, child: 6 }, { minute: 20, parent: 6, child: 9 },
    { minute: 25, parent: 9, child: 11 }],
};
const parameters = { sourceId: 112, restMv: -70, capacitancePf: 10, couplingNs: 0.75, leakNs: 0.02,
  contactFactor: 1.06, currentPa: 24, activationMs: 6, recoveryRate: 0.007, recoveryOffset: 0.7,
  recoverySlope: 0.8, sourceDrive: 1.15, mvPerUnit: 7, restX: -1.199408035244035 };
const growth = () => createGrowthMotion(recording, COMPARISON_STEP_SECONDS);
const make = () => new LiveComparison([], parameters, "growth-fixture", { growth: growth() });

test("the growth clock interpolates saved geometry and keeps logged and first-visible birth times", () => {
  const run = growth();
  assert.equal(run.lastTick, 500);
  assert.equal(run.minuteAt(125), 7.5);
  assert.equal(run.sample(125)[1].xyz[0], 9.8);
  assert.equal(run.sample(249).length, 2);
  assert.equal(run.sample(250).length, 3);
  assert.deepEqual(run.lineage.get(6), { minute: 12, parent: 4, child: 6, visibleMinute: 15, tick: 250 });
});

test("growth forks inherit through multiple divisions and reproduce a saved moving run", () => {
  const run = make();
  run.step(210);
  const parent = run.indexById.get(4);
  const [x,y,z] = run.edited.cells[parent].xyz;
  run.move(parent, [x, y + 8, z]);
  run.step(40);
  const child = run.indexById.get(6);
  assert.equal(run.edited.state[parent], run.edited.state[child]);
  assert.equal(run.edited.state[parent + 3], run.edited.state[child + 3]);
  assert.equal(run.edited.cells[child].xyz[1], 8);
  run.step(250);
  const grandchild = run.indexById.get(9);
  const next = run.indexById.get(11);
  assert.equal(run.edited.state[grandchild], run.edited.state[child]);
  assert.equal(run.edited.state[next], run.edited.state[grandchild]);
  assert.equal(run.edited.cells[next].xyz[1], 8);
  assert.equal(run.control.cells[next].xyz[1], 0);
  assert.equal(run.handoffs.size, 3);
  const replay = make();
  replay.load(run.record());
  for (let i=0; i<31; i++) replay.step(19);
  for (const side of ["edited", "control"]) {
    assert.deepEqual(replay[side].state, run[side].state);
    assert.deepEqual(replay[side].cells, run[side].cells);
  }
});

test("the full-spheroid neighbor finder matches the exhaustive cutoff across signed coordinates", () => {
  const cells = Array.from({ length: 150 }, (_, index) => ({
    id: 112 + index,
    radius: 3 + (index % 8) * 0.6,
    xyz: [Math.sin(index) * 25, Math.cos(index * 2) * 17, index % 20 - 10],
  }));
  const run = new LiveNetwork(cells, parameters);
  assert.deepEqual(run.edges, run.exhaustiveEdges());
  run.move(65, [1.2, -3.4, -14.1]);
  assert.deepEqual(run.edges, run.exhaustiveEdges());
});

test("a growth checkpoint restores a fork between geometry updates and replay preserves later edits", () => {
  const continuous = make();
  continuous.step(213);
  continuous.move(continuous.indexById.get(4), [8, 8, 1]);
  const checkpoint = continuous.checkpoint();
  continuous.step(60);
  continuous.setCoupling(false);
  continuous.step(227);

  const resumed = make();
  resumed.load(continuous.record());
  resumed.restoreCheckpoint(checkpoint);
  assert.equal(resumed.tick, 213);
  assert.deepEqual(resumed.edited.cells, checkpoint.editedCells);
  resumed.step(287);
  for (const side of ["edited", "control"]) {
    assert.deepEqual(resumed[side].state, continuous[side].state);
    assert.deepEqual(resumed[side].cells, continuous[side].cells);
  }
  assert.deepEqual(resumed.handoffs, continuous.handoffs);
});

test("a new edit after seeking branches the run at its current time", () => {
  const sequence = make();
  sequence.step(200);
  sequence.move(sequence.indexById.get(4), [8, 8, 0]);
  sequence.step(200);
  sequence.setCoupling(false);
  sequence.step(100);
  const preview = make();
  preview.load(sequence.record());
  preview.step(300);
  preview.stopTick = null;
  assert.equal(preview.record().endTick, 400);
  preview.move(preview.indexById.get(6), [18, 8, 0]);
  assert.deepEqual(preview.record().events.map(({ tick }) => tick), [200, 300]);
  preview.step(200);
  assert.equal(preview.edited.coupled, true);
});

test("scrubbing restores an eligible matching checkpoint and includes both voltage histories", () => {
  const seek = new GrowthSeekIndex({ oscillator: buildGrowthSeekData(recording, parameters, "growth-fixture", "oscillator") });
  const pair = make();
  const uninterrupted = make();
  uninterrupted.step(500);
  const end = seek.seed(pair, 500);
  assert.equal(end.state.tick, 500);
  pair.restoreCheckpoint(end.state);
  assert.deepEqual(pair.edited.state, uninterrupted.edited.state);
  assert.deepEqual(pair.control.state, uninterrupted.control.state);
  assert.equal(end.history.at(-1).time, pair.seconds);
  assert.equal(end.history.at(-1).edited.length, pair.edited.cells.length);
  assert.equal(end.history[0].edited.length, 2);

  pair.reset("oscillator", true);
  pair.step(350);
  pair.move(pair.indexById.get(6), [18, 8, 0]);
  seek.remember(pair, [captureVoltage(pair)]);
  assert.equal(seek.seed(pair, 500).state.tick, 350);
  seek.invalidateFrom(250);
  assert.equal(seek.seed(pair, 500).state.tick, 0);
});
