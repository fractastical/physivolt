import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import * as receiptChecks from "./lean-verdicts.js";
const { passiveVerdictSummary, bistableVerdictSummary } = receiptChecks;

const replay = { cells: [], edges: [], bistable: { runs: [{ kind: "same-side" }, { kind: "mixed" }] } };
const replayText = JSON.stringify(replay) + "\n";
const digest = createHash("sha256").update(replayText).digest("hex");
const sampleReceipt = {
  schema: "delphi.spheroid-lean-receipt/0.1.0",
  replay: { sha256: digest, model: { tau_s: 0.5 }, tolerance_mV: 0.002 },
  lean: {
    lawset: "1.8.1",
    proof_urls: {
      passive_rc_network: "https://github.com/fractastical/leanbio/blob/d077319453202d7003138ca075aa805a2ed199d8/lean/Delphi/PassiveRCNetwork.lean",
      bioelectric_bistable_memory: "https://github.com/fractastical/leanbio/blob/37b99b5bb385779d5e7ed71bc14bfad1b351adac/lean/Delphi/BioelectricMemory.lean",
    },
  },
  traces: [
    {
      id: "full_3d", viewer_case: "full", label: "Full 3D contact graph", coupled: true,
      constraints: {
        RC1: { computed_verdict: "holds", numbers: { envelope_lo_mV: -70, envelope_hi_mV: -38, max_envelope_exit_mV: 0 } },
        RC2: { computed_verdict: "holds", numbers: { abs_residual_mV: 0.000426 } },
        RC3: { computed_verdict: "cannot-evaluate", numbers: {} },
      },
    },
    {
      id: "within_layers", viewer_case: "layer", label: "Within-layer edges only", coupled: true,
      constraints: {
        RC1: { computed_verdict: "holds", numbers: { envelope_lo_mV: -70, envelope_hi_mV: -38, max_envelope_exit_mV: 0 } },
        RC2: { computed_verdict: "holds", numbers: { abs_residual_mV: 0.000134 } },
        RC3: { computed_verdict: "cannot-evaluate", numbers: {} },
      },
    },
    {
      id: "uncoupled", viewer_case: "off", label: "Uncoupled control", coupled: false,
      constraints: {
        RC1: { computed_verdict: "holds", numbers: { envelope_lo_mV: -70, envelope_hi_mV: -38, max_envelope_exit_mV: 0 } },
        RC2: { computed_verdict: "holds", numbers: { abs_residual_mV: 0.000024 } },
        RC3: { computed_verdict: "holds", numbers: { abs_departure_mV: 0 } },
      },
    },
  ],
  bistable: {
    equilibria_mV: { V_hyper: -65, V_thresh: -42, V_depol: -20 },
    runs: [
      {
        run_index: 0, kind: "same-side",
        cases: {
          full: { initial_min_mV: -65, initial_max_mV: -45, later_max_mV: -49.627, BM3: { available: true, computed_verdict: "holds" } },
          layer: { initial_min_mV: -65, initial_max_mV: -45, later_max_mV: -49.268, BM3: { available: true, computed_verdict: "holds" } },
        },
      },
      {
        run_index: 1, kind: "mixed",
        cases: {
          full: { initial_min_mV: -65, initial_max_mV: -38, later_max_mV: -44.194, BM3: { available: true, computed_verdict: "cannot-evaluate" } },
          layer: { initial_min_mV: -65, initial_max_mV: -38, later_max_mV: -43.709, BM3: { available: true, computed_verdict: "cannot-evaluate" } },
        },
      },
    ],
  },
};

test("the builder binds a sidecar to the exact input bytes and leaves the replay unchanged", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "physicell-receipt-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, "replay.json");
  const sidecar = join(dir, "receipt.json");
  const output = join(dir, "viewer.html");
  const rejected = join(dir, "rejected.html");
  const builder = fileURLToPath(new URL("./build.mjs", import.meta.url));
  writeFileSync(input, replayText);
  writeFileSync(sidecar, JSON.stringify(sampleReceipt));
  execFileSync(process.execPath, [builder, input, output, "--lean-verdicts", sidecar]);
  const html = readFileSync(output, "utf8");
  assert.equal(html.match(/<script type="application\/json" id="replay">([\s\S]*?)<\/script>/)[1], replayText);
  assert.match(html, /id="lean-verdicts"/);

  writeFileSync(input, replayText.replace("\n", "\r\n"));
  const mismatch = spawnSync(process.execPath, [builder, input, rejected, "--lean-verdicts", sidecar], { encoding: "utf8" });
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /SHA-256.*does not match/i);
  assert.equal(existsSync(rejected), false);
});

test("receipt validation rejects an unbound receipt and an unsupported schema", () => {
  const { validateLeanReceipt } = receiptChecks;
  assert.equal(typeof validateLeanReceipt, "function");
  assert.throws(() => validateLeanReceipt(replay, { schema: "wrong" }, digest), /schema/);
  assert.throws(() => validateLeanReceipt(replay, { ...sampleReceipt, replay: {} }, digest), /SHA-256/);
});

const growthReplay = {
  kind: "physicell-growth-replay",
  timeSeconds: [0, 0.8],
  stages: [
    { source: { time: 0, xmlSha256: "a".repeat(64) }, cells: [{}, {}], edges: [[0, 1]] },
    { source: { time: 180, xmlSha256: "b".repeat(64) }, cells: [{}, {}, {}], edges: [[0, 1], [1, 2]] },
    { source: { time: 360 }, cells: [{}, {}, {}], edges: [[0, 1], [1, 2]] },
  ],
};
const growthReceipt = {
  schema: sampleReceipt.schema,
  replay: { ...sampleReceipt.replay, kind: growthReplay.kind },
  traces: [
    {
      id: "stage_1_t180", viewer_case: null, coupled: true, n_cells: 3, n_edges: 2, n_frames: 2,
      constraints: { RC1: { computed_verdict: "holds" }, RC2: { computed_verdict: "violated", numbers: { abs_residual_mV: 0.003 } } },
    },
    {
      id: "stage_0_t0", viewer_case: null, coupled: true, n_cells: 2, n_edges: 1, n_frames: 2,
      constraints: { RC1: { computed_verdict: "holds" }, RC2: { computed_verdict: "holds", numbers: { abs_residual_mV: 0.00032 } } },
    },
  ],
};

const controlStage = {
  stage_index: 1,
  stage_time_minutes: 180,
  snapshot_xml_sha256: "b".repeat(64),
  trace: {
    id: "uncoupled", viewer_case: "off", coupled: false, n_cells: 3, n_edges: 0, n_frames: 2,
    constraints: {
      RC1: { computed_verdict: "holds" },
      RC2: { computed_verdict: "holds", numbers: { abs_residual_mV: 0.000024 } },
      RC3: { computed_verdict: "holds", numbers: { abs_departure_mV: 0 } },
    },
  },
};

const decoderBytes = readFileSync(new URL("./growth-replay.js", import.meta.url));
const decoderDigest = createHash("sha256").update(decoderBytes).digest("hex");
const controlReceipt = {
  schema: "anatomical-compiler.physicell-growth-uncoupled-receipt.v1",
  input: { sha256: digest },
  method: { decoder_sha256: decoderDigest, tolerance_mV: 0.002 },
  stages: [controlStage],
};

test("the builder attaches both growth receipts while keeping the replay bytes intact", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "physicell-growth-controls-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [input, coupled, uncoupled, output] = ["growth.json", "coupled.json", "off.json", "viewer.html"].map((file) => join(dir, file));
  const bytes = JSON.stringify(growthReplay) + "\n";
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(input, bytes);
  writeFileSync(coupled, JSON.stringify({ ...growthReceipt, replay: { ...growthReceipt.replay, sha256 } }));
  writeFileSync(uncoupled, JSON.stringify({ ...controlReceipt, input: { sha256 } }));
  const builder = fileURLToPath(new URL("./build.mjs", import.meta.url));
  const built = spawnSync(process.execPath, [builder, input, output,
    "--lean-verdicts", coupled, "--uncoupled-growth-receipt", uncoupled], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const html = readFileSync(output, "utf8");
  assert.equal(html.match(/<script type="application\/json" id="replay">([\s\S]*?)<\/script>/)[1], bytes);
  const evidence = JSON.parse(html.match(/<script type="application\/json" id="lean-verdicts">([\s\S]*?)<\/script>/)[1]);
  const stage = passiveVerdictSummary(evidence, "off", "full", {index: 1, time: 180});
  assert.match(stage.statusText, /Coupling off: RC1 passed, RC2 passed.*RC3 passed.*Full 3D: RC1 passed, RC2 violated/);
  assert.match(passiveVerdictSummary(evidence, "off", "full", {index: 0, time: 0}).statusText, /Coupling off: RC1 unavailable/);
});

test("uncoupled growth attachment rejects stale or ambiguous controls", () => {
  const { validateGrowthControlReceipt } = receiptChecks;
  assert.equal(typeof validateGrowthControlReceipt, "function");
  const options = { replaySha256: digest, decoderSha256: decoderDigest, toleranceMv: 0.002 };
  for (const [invalid, error] of [
    [{ ...controlReceipt, input: { sha256: "0".repeat(64) } }, /replay SHA-256/],
    [{ ...controlReceipt, method: { ...controlReceipt.method, decoder_sha256: "0".repeat(64) } }, /decoder SHA-256/],
    [{ ...controlReceipt, method: { ...controlReceipt.method, tolerance_mV: 0.01 } }, /tolerance/],
    [{ ...controlReceipt, stages: [{ ...controlStage, snapshot_xml_sha256: "f".repeat(64) }] }, /snapshot/],
    [{ ...controlReceipt, stages: [{ ...controlStage, stage_time_minutes: 0 }] }, /stage time/],
    [{ ...controlReceipt, stages: [{ ...controlStage, trace: { ...controlStage.trace, n_edges: 1 } }] }, /uncoupled graph/],
    [{ ...controlReceipt, stages: [controlStage, controlStage] }, /Duplicate.*control/],
  ]) {
    assert.throws(() => validateGrowthControlReceipt(growthReplay, invalid, options), error);
  }
});

test("growth verdicts follow exact stage IDs across reordered and missing receipt rows", () => {
  receiptChecks.validateLeanReceipt(growthReplay, growthReceipt, digest);
  const first = passiveVerdictSummary(growthReceipt, "off", "full", { index: 0, time: 0 });
  assert.match(first.statusText, /Coupling off: RC1 unavailable, RC2 unavailable, RC3 unavailable/);
  assert.match(first.statusText, /Full 3D: RC1 passed, RC2 passed .*0\.000320 mV/);
  const second = passiveVerdictSummary(growthReceipt, "off", "full", { index: 1, time: 180 });
  assert.match(second.statusText, /Full 3D: RC1 passed, RC2 violated .*0\.003000 mV/);
  const missing = passiveVerdictSummary(growthReceipt, "off", "full", { index: 2, time: 360 });
  assert.match(missing.statusText, /Full 3D: RC1 unavailable, RC2 unavailable/);
  assert.doesNotMatch(missing.statusText, /passed|violated/);
});

test("growth receipt validation rejects the wrong stage time, wrong graph and duplicate rows", () => {
  const { validateLeanReceipt } = receiptChecks;
  const [trace] = growthReceipt.traces;
  for (const [invalid, error] of [
    [{ ...trace, id: "stage_1_t0" }, /unknown growth stage/],
    [{ ...trace, viewer_case: "off", coupled: false }, /full growth graph/],
    [{ ...trace, n_cells: 2 }, /dimensions/],
  ]) {
    assert.throws(() => validateLeanReceipt(growthReplay, { ...growthReceipt, traces: [invalid] }, digest), error);
  }
  assert.throws(() => validateLeanReceipt(growthReplay, { ...growthReceipt, traces: [trace, trace] }, digest), /duplicate.*growth stage/i);
});

test("receipt validation rejects duplicate traces, duplicate runs and run-kind conflicts", () => {
  const { validateLeanReceipt } = receiptChecks;
  assert.equal(typeof validateLeanReceipt, "function");
  const [sameSide, mixed] = sampleReceipt.bistable.runs;
  assert.throws(() => validateLeanReceipt(replay, { ...sampleReceipt, traces: Array(2).fill(sampleReceipt.traces[0]) }, digest), /duplicate.*graph/i);
  assert.throws(() => validateLeanReceipt(replay, { ...sampleReceipt, bistable: { runs: [sameSide, sameSide] } }, digest), /duplicate.*run/i);
  assert.throws(() => validateLeanReceipt(replay, { ...sampleReceipt, bistable: { runs: [{ ...mixed, run_index: 0 }] } }, digest), /kind.*match/i);
});

test("passiveVerdictSummary formats RC1, RC2 residuals, and RC3 for compared topologies", () => {
  const summary = passiveVerdictSummary(sampleReceipt, "layer", "full");
  assert.match(summary.statusText, /Within layers.*RC1 passed.*RC2 passed .*0\.000134 mV/);
  assert.match(summary.statusText, /Full 3D.*RC2 passed .*0\.000426 mV/);
  assert.match(summary.provenanceText, /Coupling off.*RC3 passed/);
  assert.match(summary.provenanceText, /\[−70 mV, −38 mV\]/);
});

test("passive check results distinguish a missing graph, a missing check and a violation", () => {
  const [full] = sampleReceipt.traces;
  const receipt = { ...sampleReceipt, traces: [{ ...full, constraints: { RC2: { computed_verdict: "violated" } } }] };
  const result = passiveVerdictSummary(receipt, "layer", "full");
  assert.match(result.statusText, /Within layers: RC1 unavailable, RC2 unavailable/);
  assert.match(result.statusText, /Full 3D: RC1 unavailable, RC2 violated/);
  assert.doesNotMatch(result.statusText, /0\.000 mV/);
});

test("bistable results match the run ID after receipt reordering", () => {
  const receipt = { ...sampleReceipt, bistable: { runs: [...sampleReceipt.bistable.runs].reverse() } };
  const sameSide = bistableVerdictSummary(receipt, 0, "layer", "full");
  assert.match(sameSide.statusText, /Within layers: passed .*−49\.268 mV/);
  assert.match(sameSide.statusText, /Full 3D: passed .*−49\.627 mV/);

  const mixed = bistableVerdictSummary(receipt, 1, "layer", "full");
  assert.match(mixed.statusText, /Within layers: outside theorem assumptions.*Full 3D: outside theorem assumptions/);
});

test("a missing bistable graph or run has an unavailable verdict", () => {
  const partial = bistableVerdictSummary(sampleReceipt, 0, "off", "full");
  assert.match(partial.statusText, /Coupling off: unavailable.*Full 3D: passed/);
  const missing = bistableVerdictSummary(sampleReceipt, 2, "off", "full");
  assert.match(missing.statusText, /Coupling off: unavailable.*Full 3D: unavailable/);
});
