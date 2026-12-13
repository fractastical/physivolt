import assert from "node:assert/strict";
import { test } from "node:test";
import { makeSpheroid, parameters } from "./u251-model.js";

test("the synthetic spheroid has distinct, depth-dependent pH and baseline voltage", () => {
  const { cells, coreIndex, rimIndex, reference } = makeSpheroid();
  const core = cells[coreIndex];
  const rim = cells[rimIndex];
  assert.ok(cells.length > 100);
  assert.equal(new Set(cells.map(({ id }) => id)).size, cells.length);
  assert.equal(core.depthUm, parameters.radiusUm);
  assert.ok(rim.depthUm < 2 * rim.radius);
  assert.ok(cells.every(({ xyz, radius }) => Math.hypot(...xyz) + radius <= parameters.radiusUm));
  assert.ok(core.ph < rim.ph);
  assert.ok(core.potassiumNs < rim.potassiumNs);
  assert.ok(reference[0][coreIndex] > reference[0][rimIndex]);
});

test("removing potassium conductance starts at baseline and depolarizes the rim more", () => {
  const { cells, reference, blocked, times, coreIndex, rimIndex } = makeSpheroid();
  assert.deepEqual(blocked[0], reference[0]);
  assert.ok(reference.every((sample) => sample === reference[0]));
  assert.equal(times.at(-1), 0.1);
  for (let index = 0; index < cells.length; index += 1) {
    const voltages = blocked.map((sample) => sample[index]);
    assert.ok(voltages.every((voltage, i) => i === 0 || voltage >= voltages[i - 1]));
    assert.ok(voltages.at(-1) <= parameters.leakReversalMv);
    const expected = parameters.leakReversalMv +
      (reference[0][index] - parameters.leakReversalMv) * Math.exp(-5);
    assert.ok(Math.abs(voltages.at(-1) - expected) < 1e-10);
  }
  const shift = (index) => blocked.at(-1)[index] - reference[0][index];
  assert.ok(shift(rimIndex) > 10 * shift(coreIndex));
});
