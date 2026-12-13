import assert from "node:assert/strict";
import { test } from "node:test";
import * as division from "./live-division.js";
const { divisionClock, sampleDivision } = division;

test("the playback clock is invertible on both sides of the division", () => {
  const clock = divisionClock(-18000, 18000);
  for (const ms of [-18000, -3000, -80, -1, 0, 3, 160, 3000, 18000]) {
    assert(Math.abs(clock.toTime(clock.fromTime(ms)) - ms) < 1e-8);
  }
  assert(clock.fromTime(160) - clock.fromTime(-80) > 0.5);
});

test("the same time samples moving geometry, voltage and both daughters", () => {
  const parent = { id: 1, xyz: [0, 0, 0], radius: 2, nextXyz: [0, 0, 0], nextRadius: 2 };
  const daughter = (id, x) => ({ id, xyz: [x, 0, 0], nextXyz: [x, 0, 0], radius: 1.5, nextRadius: 1.5 });
  const record = {
    division: { parent: 1, child: 2 }, splitGeometry: parent,
    segments: [
      { startMs: -100, endMs: 0, cells: [parent], voltageTimesMs: [-100, 0], voltageMv: [[-60], [-55]], edges: [] },
      { startMs: 0, endMs: 100, cells: [daughter(1, -3), daughter(2, 3)],
        voltageTimesMs: [0, 100], voltageMv: [[-55, -55], [-61, -51]], edges: [[1, 2]] },
    ],
  };
  const split = sampleDivision(record, 0);
  assert.deepEqual(split.cells.map(({ xyz }) => xyz), [[0, 0, 0], [0, 0, 0]]);
  assert.deepEqual(split.voltages, [-55, -55]);
  const playing = sampleDivision(record, 50);
  assert(playing.cells[0].xyz[0] < 0 && playing.cells[1].xyz[0] > 0);
  assert.deepEqual(playing.voltages, [-58, -53]);
  assert.deepEqual(playing.segment.edges, [[1, 2]]);
});

test("the 3D change scale uses each cell's pre-split value and the parent reference for the new daughter", () => {
  const record = {
    division: { parent: 165, child: 326 },
    segments: [{ startMs: -100, endMs: 0, cells: [{id: 112}, {id: 165}],
      voltageMv: [[-37, -56], [-37.3, -56.9]] }],
  };
  assert.equal(typeof division.voltageReference, "function");
  const reference = division.voltageReference(record);
  assert.deepEqual([...reference], [[112, -37.3], [165, -56.9], [326, -56.9]]);
  assert(Math.abs(-60.3 - reference.get(165) + 3.4) < 1e-10);
  assert.equal(-56.9 - reference.get(326), 0);
});

test("a symmetric gap junction carries current into the lower-voltage cell", () => {
  assert.equal(typeof division.junctionCurrentPa, "function");
  assert.equal(division.junctionCurrentPa(-64, -60, 0.75), 3);
  assert.equal(division.junctionCurrentPa(-60, -64, 0.75), -3);
  assert.equal(division.junctionCurrentPa(-60, -60, 0.75), 0);
});

test("the comparison samples each signal on its own grid at the same time and geometry", () => {
  const c = { id: 1, xyz: [0, 0, 0], nextXyz: [4, 0, 0], radius: 1, nextRadius: 1 };
  const segment = { startMs: -100, endMs: 0, cells: [c], edges: [],
    voltageTimesMs: [-100, 0], voltageMv: [[-60], [-60]],
    oscillatorTimesMs: [-100, -60, 0], oscillatorMv: [[-70], [-40], [-70]],
    uncoupledOscillatorMv: [[-70], [-70], [-70]] };
  const record = { division: { parent: 1, child: 2 }, segments: [segment] };
  const passive = sampleDivision(record, -70);
  const active = sampleDivision(record, -70, "oscillator");
  const uncoupled = sampleDivision(record, -70, "uncoupled");
  assert.deepEqual(active.cells, passive.cells);
  assert.deepEqual(uncoupled.cells, passive.cells);
  assert.deepEqual(active.voltages, [-47.5]);
  assert.deepEqual(uncoupled.voltages, [-70]);
  assert.deepEqual(passive.voltages, [-60]);
  assert.equal(division.voltageReference(record, "oscillator").get(2), -70);
  const full = divisionClock(-1000, 3000, false);
  assert.equal(full.toTime(0.25), 0);
  assert.equal(full.fromTime(1000), 0.5);
});
