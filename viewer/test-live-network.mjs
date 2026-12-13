import assert from "node:assert/strict";
import test from "node:test";
import { LiveNetwork } from "./live-network.js";

const cells = [
  { id: 112, xyz: [0, 0, 0], radius: 5 },
  { id: 326, xyz: [9.5, 0, 0], radius: 5 },
  { id: 165, xyz: [20, 0, 0], radius: 5 },
];
const parameters = { sourceId: 112, restMv: -70, capacitancePf: 10, couplingNs: 0.75, leakNs: 0.02,
  contactFactor: 1.06, currentPa: 24, activationMs: 6, recoveryRate: 0.007, recoveryOffset: 0.7,
  recoverySlope: 0.8, sourceDrive: 1.15, mvPerUnit: 7, restX: -1.199408035244035 };

test("moving one cell rewires geometry without resetting the running oscillator", () => {
  const run = new LiveNetwork(cells, parameters);
  assert.deepEqual(run.contacts(0), [1]);
  assert.deepEqual(run.contacts(2), [1]);

  run.advance(0.3);
  const before = Array.from(run.voltages());
  const state = Array.from(run.state);
  run.move(1, [9.5, 0, 12]);
  assert.deepEqual(run.contacts(0), []);
  assert.deepEqual(run.contacts(2), []);
  assert.deepEqual(Array.from(run.voltages()), before);
  assert.deepEqual(Array.from(run.state), state);
  assert.equal(run.seconds, 0.3);

  run.advance(0.2);
  assert.notDeepEqual(Array.from(run.voltages()), before);
  run.move(1, [10, 0, 0]);
  assert.deepEqual(run.contacts(0), [1]);
  assert.deepEqual(run.contacts(2), [1]);
  assert.deepEqual(cells[1].xyz, [9.5, 0, 0]);
});

test("cutting a live passive connection changes the voltage trajectory", () => {
  const connected = new LiveNetwork(cells, parameters, "passive");
  const moved = new LiveNetwork(cells, parameters, "passive");
  for (const run of [connected, moved]) run.advance(0.25);
  moved.move(1, [9.5, 0, 12]);
  for (const run of [connected, moved]) run.advance(0.3);
  assert(connected.voltages()[1] > moved.voltages()[1] + 10);
  assert(moved.voltages()[0] > connected.voltages()[0]);
  moved.advance(5);
  assert(moved.voltages()[0] <= parameters.restMv + 32);
});

test("only the oscillator source pulses with coupling off and recoupling keeps its state", () => {
  const run = new LiveNetwork(cells, parameters);
  run.coupled = false;
  assert.deepEqual(run.contacts(0), []);
  const seen = [];
  for (let i = 0; i < 80; i++) {
    run.advance(0.05);
    seen.push(run.voltages()[0]);
    assert(Math.abs(run.voltages()[1] + 70) < 1e-8);
  }
  assert(Math.max(...seen) - Math.min(...seen) > 20);
  const state = Array.from(run.state);
  run.coupled = true;
  assert.deepEqual(run.contacts(0), [1]);
  assert.deepEqual(Array.from(run.state), state);
  run.advance(0.5);
  assert(Math.abs(run.voltages()[1] + 70) > 0.1);
});
