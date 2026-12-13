import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const [replayPath, viewerDir, leanBioRoot, output] = process.argv.slice(2);
if (!replayPath || !viewerDir || !leanBioRoot || !output) {
  throw new Error("Usage: node check-uncoupled-growth.mjs <growth-replay.json> <spheroid-source-dir> <LeanBio-checkout> <receipt.json>");
}
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const replayBytes = await readFile(replayPath);
const source = JSON.parse(replayBytes);
assert.equal(source.kind, "physicell-growth-replay", "Expected a PhysiCell growth replay");
const decoderPath = resolve(viewerDir, "growth-replay.js");
const producerPath = resolve(leanBioRoot, "scripts/spheroid/check-replay.mjs");
const evaluatorPath = join(dirname(producerPath), "bioelectric-check.mjs");
const [decoderBytes, producerBytes, evaluatorBytes] = await Promise.all(
  [decoderPath, producerPath, evaluatorPath].map((path) => readFile(path)),
);
const producerHash = sha256(producerBytes);
const evaluatorHash = sha256(evaluatorBytes);
assert.equal(producerHash, "8a7d7c18763af567ae20f6c3824649c312e5a6bbecaff292dee9acbf1db1ad5f", "Unexpected pinned checker source");
assert.equal(evaluatorHash, "c5167a9464a71704f25541a76275a66d2faf74862e892e90f1213db7ec4982c9", "Unexpected pinned evaluator source");

const { growthReplay } = await import(pathToFileURL(decoderPath).href);
const { checkReplay } = await import(pathToFileURL(producerPath).href);
const toleranceMv = 0.002;
const opts = { toleranceMv, checkerPath: evaluatorPath };
const growth = growthReplay(source, () => ({}));
const replayForChecker = (offMv) => ({ model: source.model, timeSeconds: source.timeSeconds, offMv });
const stageResults = [];
for (let index = 0; index < growth.count; index++) {
  const { replay } = growth.at(index);
  const seeds = new Set(source.stages[index].seeded);
  assert.equal(replay.offMv.length, source.timeSeconds.length);
  for (const [frameIndex, voltages] of replay.offMv.entries()) {
    assert.equal(voltages.length, replay.cells.length);
    for (const [cellIndex, voltage] of voltages.entries()) {
      const expected = seeds.has(cellIndex) ? source.offSeedMv[frameIndex] : source.model.restMv;
      assert.equal(voltage, Math.fround(expected), "The displayed control trace must match the saved values");
    }
  }

  const result = await checkReplay(replayForChecker(replay.offMv), opts);
  assert.equal(result.traces.length, 1);
  const trace = result.traces[0];
  assert.equal(trace.viewer_case, "off");
  assert.equal(trace.coupled, false);
  assert.equal(trace.n_edges, 0);
  assert.equal(trace.n_frames, source.timeSeconds.length);
  assert.equal(trace.n_cells, replay.cells.length);
  assert.equal(trace.constraints.RC3.rest_cells_tracked, replay.cells.length - seeds.size);
  stageResults.push({
    stage_index: index,
    stage_time_minutes: replay.source.time,
    snapshot_xml_sha256: replay.source.xmlSha256,
    seeded_cell_count: seeds.size,
    trace,
  });
}

const first = growth.at(0).replay;
const changed = first.offMv.map((frame) => frame.slice());
const restIndex = changed[0].findIndex((mv) => mv === source.model.restMv);
assert.notEqual(restIndex, -1);
changed.at(-1)[restIndex] += 0.010;
const negative = (await checkReplay(replayForChecker(changed), opts)).traces[0].constraints.RC3;
assert.equal(negative.computed_verdict, "violated", "The checker must detect the deliberately shifted resting cell");
assert.equal(negative.worst_cell_index, restIndex);
assert.equal(negative.worst_frame, changed.length - 1);

const traces = stageResults.map(({ trace }) => trace);
const number = (trace, check, key) => trace.constraints[check].numbers[key];
const max = (check, key) => Math.max(...traces.map((trace) => number(trace, check, key)));
const passed = (check) => traces.filter((trace) => trace.constraints[check].computed_verdict === "holds").length;
const receipt = {
  schema: "anatomical-compiler.physicell-growth-uncoupled-receipt.v1",
  input: {
    file: basename(replayPath),
    source: "Download replay records from growth.html in the collaborator bundle",
    sha256: sha256(replayBytes),
    bytes: replayBytes.length,
    model: source.model,
  },
  method: {
    decoder: "review/visualisation-tools/spheroid/growth-replay.js",
    decoder_sha256: sha256(decoderBytes),
    checker_commit: "c600b2f4d414cba824a276fac051df9ca512ad16",
    checker_sha256: producerHash,
    numerical_evaluator_sha256: evaluatorHash,
    tolerance_mV: toleranceMv,
    interpretation: "Each stage starts a separate 800 ms passive replay. With coupling off, seeded cells use the saved offSeedMv trace and all other cells are initialized and stored at rest. The pinned JavaScript evaluator checks the saved samples against the theorem formulas.",
  },
  summary: {
    stages: stageResults.length,
    frames: traces.reduce((sum, trace) => sum + trace.n_frames, 0),
    resting_cell_frames: traces.reduce((sum, trace) => sum + trace.n_frames * trace.constraints.RC3.rest_cells_tracked, 0),
    RC1_stages_passed: passed("RC1"),
    RC2_stages_passed: passed("RC2"),
    RC3_stages_passed: passed("RC3"),
    max_envelope_exit_mV: max("RC1", "max_envelope_exit_mV"),
    max_mean_decay_residual_mV: max("RC2", "abs_residual_mV"),
    max_resting_cell_departure_mV: max("RC3", "abs_departure_mV"),
  },
  negative_control: {
    stage_index: 0,
    cell_id: first.cells[restIndex].id,
    frame_index: changed.length - 1,
    injected_shift_mV: 0.010,
    measured_shift_mV: negative.numbers.abs_departure_mV,
    RC3: negative.computed_verdict,
  },
  stages: stageResults,
};
await mkdir(dirname(resolve(output)), { recursive: true });
await writeFile(output, JSON.stringify(receipt, null, 2) + "\n");
console.log(JSON.stringify({ summary: receipt.summary, negative_control: receipt.negative_control }, null, 2));