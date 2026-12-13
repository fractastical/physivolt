import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeVoltages } from "./bistable-replay.js";

test("reconstructs the time-first voltage data on the correct cells", () => {
  const encoded = Buffer.from([0x00, 0x00, 0xd0, 0x07, 0xc4, 0x09, 0xd8, 0xd6]).toString("base64");
  assert.deepEqual(decodeVoltages(encoded, 2, 2, -65, 0.001).map((frame) => Array.from(frame)),
    [[-65, -63], [-62.5, -10.0]]);
  assert.throws(() => decodeVoltages(encoded, 2, 3, -65, 0.001), /size/);
});
