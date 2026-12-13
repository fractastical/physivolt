import assert from "node:assert/strict";
import test from "node:test";
import { LiveComparison } from "./live-comparison.js";
import { LiveNetwork } from "./live-network.js";

const cells = [
  { id: 112, xyz: [0, 0, 0], radius: 5 },
  { id: 326, xyz: [9.5, 0, 0], radius: 5 },
  { id: 165, xyz: [20, 0, 0], radius: 5 },
];
const parameters = { sourceId: 112, restMv: -70, capacitancePf: 10, couplingNs: 0.75, leakNs: 0.02,
  contactFactor: 1.06, currentPa: 24, activationMs: 6, recoveryRate: 0.007, recoveryOffset: 0.7,
  recoverySlope: 0.8, sourceDrive: 1.15, mvPerUnit: 7, restX: -1.199408035244035 };
const make = () => new LiveComparison(cells, parameters, "fixture-layout");

test("the two runs agree before a move and only the edited side loses its contacts", () => {
  const pair = make();
  pair.step(350);
  assert.deepEqual(pair.edited.state, pair.control.state);
  assert.deepEqual(pair.contactDifference(1), { gained: [], lost: [] });
  const original = pair.control.voltages()[1];
  pair.move(1, [9.5, 0, 18]);
  assert.deepEqual(pair.contactDifference(1), { gained: [], lost: [112, 165] });
  assert.equal(pair.edited.voltages()[1], original);
  pair.step(300);
  assert.notEqual(pair.edited.voltages()[1], pair.control.voltages()[1]);
  const baseline = make();
  baseline.step(650);
  assert.deepEqual(pair.control.state, baseline.control.state);
  assert.deepEqual(pair.control.cells, cells);
  pair.move(1, cells[1].xyz);
  assert.deepEqual(pair.contactDifference(1), { gained: [], lost: [] });
  assert.notEqual(pair.edited.voltages()[1], pair.control.voltages()[1]);
});

test("a saved run reconstructs both electrical states on the same integer clock", () => {
  const first = make();
  first.step(130);
  first.move(1, [9.5, 0, 12]);
  first.move(1, [9.5, 0, 18]);
  first.step(77);
  first.setCoupling(false);
  first.step(95);
  first.setCoupling(true);
  first.move(1, cells[1].xyz);
  first.step(67);
  first.move(2, [30, 0, 0]);
  const run = JSON.parse(JSON.stringify(first.record()));
  assert.deepEqual(run.events.map(({ tick }) => tick), [130, 207, 302, 302, 369]);
  const replay = make();
  replay.load(run);
  while (replay.tick < run.endTick) replay.step(19);
  assert.equal(replay.tick, first.tick);
  assert.deepEqual(replay.edited.cells, first.edited.cells);
  assert.deepEqual(replay.control.state, first.control.state);
  assert.deepEqual(replay.edited.state, first.edited.state);
  assert.deepEqual(replay.record(), run);
  const snapshot = replay.record();
  assert.throws(() => replay.load({ ...run, layout: "foreign" }), /layout/);
  assert.throws(() => replay.load({ ...run, events: [{ type: "move", tick: 20, cellId: 999, xyz: [1, 2, 3] }] }), /cell/);
  assert.deepEqual(replay.record(), snapshot);
});

test("pulse crossings are counted only after the latest source upstroke", () => {
  const pair = make();
  pair.step(125);
  const pulse = pair.pulseArrivals("control");
  assert(pulse);
  assert(pulse.cells.some(({ id, delayMs }) => id === 326 && delayMs >= 0));
  pair.setCoupling(false);
  pair.step(1800);
  assert.deepEqual(pair.pulseArrivals("control").cells, []);
});

const parent = cells[2];
const daughter = { ...cells[1], xyz: [12, 0, 0] };
const frameCell = (cell, nextXyz = cell.xyz) => ({ ...cell, nextXyz, nextRadius: cell.radius });
const motion = {
  division: { parent: 165, child: 326 },
  segments: [
    { startMs: -400, endMs: 0, cells: [frameCell(cells[0]), frameCell(parent, [8, 0, 0])] },
    { startMs: 0, endMs: 400, cells: [frameCell(cells[0]), frameCell({ ...parent, xyz: [7, 0, 0] }),
      frameCell(daughter, [16, 0, 0])] },
  ],
};
const moving = () => new LiveComparison(cells, parameters, "moving-layout", { timeline: motion });

test("the moving control follows the capture and positions carry an independent offset through division", () => {
  const pair = moving();
  assert.deepEqual(pair.control.cells.map(({ id }) => id), [112, 165]);
  pair.step(50);
  assert.deepEqual(pair.control.cells[1].xyz, [14, 0, 0]);
  assert.deepEqual(pair.control.state, pair.edited.state);
  pair.move(1, [14, 8, 0]);
  pair.step(49);
  const states = [pair.edited, pair.control].map((run) => {
    const expected = new LiveNetwork(run.cells, parameters);
    expected.state.set(run.state);
    expected.advance(0.004);
    return expected.state;
  });
  pair.step(1);
  assert.equal(pair.geometryMs, 0);
  assert.equal(pair.edited.cells[2].id, 326);
  assert.deepEqual(pair.edited.cells[1].xyz, [7, 8, 0]);
  assert.deepEqual(pair.edited.cells[2].xyz, [12, 8, 0]);
  assert.deepEqual(pair.control.cells[2].xyz, [12, 0, 0]);
  for (const [i, run] of [pair.edited, pair.control].entries()) {
    assert.equal(run.state[1], run.state[2]);
    assert.equal(run.state[4], run.state[5]);
    assert.equal(run.state[2], states[i][1]);
    assert.equal(run.state[5], states[i][3]);
  }
  pair.step(25);
  assert.deepEqual(pair.edited.cells[2].xyz, [13, 8, 0]);
  assert.deepEqual(pair.control.cells[2].xyz, [13, 0, 0]);
});

test("moving run records reproduce the division and reject future cells before birth", () => {
  const pair = moving();
  pair.step(30);
  pair.move(1, [16.4, 8, 0]);
  pair.step(85);
  pair.move(2, [13, 10, 0]);
  pair.step(42);
  const record = pair.record();
  const replay = moving();
  replay.load(record);
  while (replay.tick < record.endTick) replay.step(13);
  for (const side of ["edited", "control"]) {
    assert.deepEqual(replay[side].state, pair[side].state);
    assert.deepEqual(replay[side].cells, pair[side].cells);
  }
  assert.throws(() => replay.load({ ...record, events: [{ ...record.events[1], tick: 99 }] }), /birth|unavailable/);
  replay.step(1000);
  assert.equal(replay.geometryMs, 400);
});
