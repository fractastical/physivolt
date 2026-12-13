const RECEIPT_SCHEMA = "delphi.spheroid-lean-receipt/0.1.0";
const CONTROL_RECEIPT_SCHEMA = "anatomical-compiler.physicell-growth-uncoupled-receipt.v1";

export const PASSIVE_PROOF_URL = "https://github.com/fractastical/leanbio/blob/d077319453202d7003138ca075aa805a2ed199d8/lean/Delphi/PassiveRCNetwork.lean";

const CASE_NAMES = {
  full: "Full 3D",
  layer: "Within layers",
  matched: "Same edge count",
  off: "Coupling off",
};

const TRACE_CASES = {
  full_3d: "full",
  within_layers: "layer",
  edge_matched: "matched",
  uncoupled: "off",
};

function graphKey(trace) {
  return trace?.viewer_case ?? (Object.hasOwn(TRACE_CASES, trace?.id) ? TRACE_CASES[trace.id] : undefined);
}

function growthTraceId(index, time) {
  return `stage_${index}_t${time ?? index}`;
}

function validateGrowthTraces(replay, traces) {
  const stages = new Map(replay.stages.map((stage, index) => [growthTraceId(index, stage.source?.time), stage]));
  const seen = new Set();
  for (const trace of traces) {
    const stage = stages.get(trace?.id);
    if (!stage) throw new Error("Lean receipt has an unknown growth stage.");
    if (trace.coupled !== true || (trace.viewer_case != null && trace.viewer_case !== "full")) {
      throw new Error("Lean receipt growth trace must identify the full growth graph.");
    }
    if (seen.has(trace.id)) throw new Error(`Duplicate growth stage in Lean receipt: ${trace.id}.`);
    if (trace.n_cells !== stage.cells.length || trace.n_edges !== stage.edges.length ||
        trace.n_frames !== replay.timeSeconds.length) {
      throw new Error(`Lean receipt dimensions do not match growth stage ${trace.id}.`);
    }
    seen.add(trace.id);
  }
}

export function validateLeanReceipt(replay, receipt, replaySha256) {
  if (receipt?.schema !== RECEIPT_SCHEMA) {
    throw new Error(`Expected Lean receipt schema ${RECEIPT_SCHEMA}, got ${receipt?.schema ?? "none"}.`);
  }
  const sourceHash = receipt.replay?.sha256;
  if (typeof sourceHash !== "string" || !/^[a-f0-9]{64}$/i.test(sourceHash)) {
    throw new Error("Lean receipt is missing a valid replay.sha256 SHA-256 digest.");
  }
  if (sourceHash.toLowerCase() !== replaySha256) {
    throw new Error("Lean receipt SHA-256 does not match the replay input file.");
  }

  const traces = receipt.traces ?? [];
  const runs = receipt.bistable?.runs ?? [];
  if (!Array.isArray(traces) || !Array.isArray(runs)) {
    throw new Error("Lean receipt traces and bistable runs must be arrays.");
  }

  if (replay.kind === "physicell-growth-replay") {
    if (receipt.replay.kind !== replay.kind) throw new Error("Expected a growth replay receipt.");
    validateGrowthTraces(replay, traces);
  } else {
    const graphs = new Set();
    for (const trace of traces) {
      const key = graphKey(trace);
      if (!Object.hasOwn(CASE_NAMES, key) ||
          (Object.hasOwn(TRACE_CASES, trace.id) && TRACE_CASES[trace.id] !== key)) {
        throw new Error("Lean receipt has an unknown or conflicting passive graph identity.");
      }
      if (graphs.has(key)) throw new Error(`Duplicate passive graph in Lean receipt: ${key}.`);
      graphs.add(key);
    }
  }

  const indices = new Set();
  for (const run of runs) {
    const index = run?.run_index;
    const sourceRun = Number.isInteger(index) && index >= 0 ? replay.bistable?.runs?.[index] : undefined;
    if (!sourceRun) throw new Error("Lean receipt references a run_index absent from the replay.");
    if (indices.has(index)) throw new Error(`Duplicate bistable run in Lean receipt: ${index}.`);
    if (run.kind !== sourceRun.kind) throw new Error(`Lean receipt run kind does not match replay run ${index}.`);
    indices.add(index);
  }
  return receipt;
}

export function validateGrowthControlReceipt(replay, receipt, { replaySha256, decoderSha256, toleranceMv }) {
  if (replay.kind !== "physicell-growth-replay" || receipt?.schema !== CONTROL_RECEIPT_SCHEMA) {
    throw new Error("Expected an uncoupled growth receipt for a PhysiCell growth replay.");
  }
  if (receipt.input?.sha256 !== replaySha256) {
    throw new Error("Uncoupled receipt replay SHA-256 does not match the replay input file.");
  }
  if (receipt.method?.decoder_sha256 !== decoderSha256) {
    throw new Error("Uncoupled receipt decoder SHA-256 does not match the viewer's growth decoder.");
  }
  if (!Number.isFinite(toleranceMv) || toleranceMv < 0 || receipt.method?.tolerance_mV !== toleranceMv) {
    throw new Error("Growth receipts must use the same numerical tolerance.");
  }
  if (!Array.isArray(receipt.stages)) throw new Error("Uncoupled receipt stages must be an array.");

  const seen = new Set();
  for (const entry of receipt.stages) {
    const index = entry?.stage_index;
    const stage = Number.isInteger(index) && index >= 0 ? replay.stages[index] : undefined;
    if (!stage) throw new Error("Uncoupled receipt references an unknown growth stage.");
    if (seen.has(index)) throw new Error(`Duplicate uncoupled control for growth stage ${index}.`);
    if (entry.stage_time_minutes !== stage.source?.time) {
      throw new Error(`Uncoupled receipt stage time does not match growth stage ${index}.`);
    }
    if (!stage.source?.xmlSha256 || entry.snapshot_xml_sha256 !== stage.source.xmlSha256) {
      throw new Error(`Uncoupled receipt snapshot does not match growth stage ${index}.`);
    }
    const trace = entry.trace;
    if (trace?.id !== "uncoupled" || trace.viewer_case !== "off" || trace.coupled !== false || trace.n_edges !== 0) {
      throw new Error(`Receipt must identify the uncoupled graph for growth stage ${index}.`);
    }
    if (trace.n_cells !== stage.cells.length || trace.n_frames !== replay.timeSeconds.length) {
      throw new Error(`Uncoupled receipt dimensions do not match growth stage ${index}.`);
    }
    seen.add(index);
  }
  return receipt.stages;
}

function readout(value, digits = 3) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return (value < 0 ? "−" : "") + Math.abs(value).toFixed(digits) + " mV";
}

function verdictLabel(check) {
  if (check?.available === false) return "unavailable";
  if (check?.computed_verdict === "holds") return "passed";
  if (check?.computed_verdict === "violated") return "violated";
  return "unavailable";
}

function passiveGraph(trace, graph) {
  const { RC1, RC2, RC3 } = trace?.constraints ?? {};
  const lo = readout(RC1?.numbers?.envelope_lo_mV, 0);
  const hi = readout(RC1?.numbers?.envelope_hi_mV, 0);
  const exit = readout(RC1?.numbers?.max_envelope_exit_mV);
  const residual = readout(RC2?.numbers?.abs_residual_mV, 6);
  const departure = readout(RC3?.numbers?.abs_departure_mV);
  const rc1 = "RC1 " + verdictLabel(RC1);
  const rc2 = "RC2 " + verdictLabel(RC2) + (residual ? " (max residual " + residual + ")" : "");
  const rc3 = graph === "off"
    ? ", RC3 " + verdictLabel(RC3) + (departure ? " (max departure " + departure + ")" : "")
    : "";
  const bounds = lo && hi ? " envelope [" + lo + ", " + hi + "]" : "";
  const envelope = bounds + (exit ? (bounds ? ", max exit " : " max exit ") + exit : "");
  return {
    status: CASE_NAMES[graph] + ": " + rc1 + ", " + rc2 + rc3 + ".",
    details: CASE_NAMES[graph] + ": " + rc1 + envelope + ", " + rc2 + rc3 + ".",
  };
}

export function passiveVerdictSummary(receipt, leftKey, rightKey, stage) {
  const traces = receipt.traces ?? [];
  const stageId = stage ? growthTraceId(stage.index, stage.time) : undefined;
  const fullStage = stage ? traces.find((trace) => trace.id === stageId) : undefined;
  const offStage = stage ? receipt.growthControls?.find((entry) =>
    entry.stage_index === stage.index && entry.stage_time_minutes === stage.time)?.trace : undefined;
  const findTrace = (key) => {
    if (!stage) return traces.find((trace) => graphKey(trace) === key);
    if (key === "full") return fullStage;
    if (key === "off") return offStage;
    return undefined;
  };
  const compared = [leftKey, rightKey].map((key) => passiveGraph(findTrace(key), key));
  const uncoupled = findTrace("off");
  const extra = ![leftKey, rightKey].includes("off") && uncoupled
    ? " " + passiveGraph(uncoupled, "off").details
    : "";
  const tau = receipt.replay?.model?.tau_s;
  const tolerance = readout(receipt.replay?.tolerance_mV);
  const settings = (Number.isFinite(tau) ? " Time constant " + tau + " s." : "") +
    (tolerance ? " Tolerance " + tolerance + "." : "");
  const scope = stage ? " Each check covers a separate electrical replay at the selected growth stage." : "";
  return {
    statusText: "DELPHI passive sample checks. " + compared.map(({ status }) => status).join(" "),
    provenanceText: "RC1 checks the voltage envelope. RC2 checks tissue-mean decay for symmetric coupling. " +
      "RC3 checks that uncoupled cells initially at rest stay there." + scope + settings + " " +
      compared.map(({ details }) => details).join(" ") + extra,
  };
}

export function bistableVerdictSummary(receipt, runIndex, leftKey, rightKey) {
  const run = receipt.bistable?.runs?.find((candidate) => candidate.run_index === runIndex);
  const outcomes = [leftKey, rightKey].map((key) => {
    const entry = run?.cases?.[key];
    const outside = run?.kind !== "same-side" &&
      ["cannot-evaluate", "not-applicable"].includes(entry?.BM3?.computed_verdict);
    const status = outside ? "outside theorem assumptions" :
      run?.kind === "same-side" ? verdictLabel(entry?.BM3) : "unavailable";
    const peak = readout(entry?.later_max_mV);
    return CASE_NAMES[key] + ": " + status +
      (peak && (status === "passed" || status === "violated") ? " (later peak " + peak + ")" : "") + ".";
  });
  const result = outcomes.join(" ");
  return {
    statusText: "DELPHI bistable sample check (BM3). " + result,
    provenanceText: "BM3 checks for an exit from the starting side of the threshold in the saved samples. " +
      "Its theorem assumes all cells start strictly on the same side and have fixed passive coupling. " + result,
  };
}
