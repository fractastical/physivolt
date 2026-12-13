export function decodeVoltages(encoded, steps, cells, restMv, precisionMv) {
  const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  if (bytes.byteLength !== steps * cells * 2) throw new Error("Invalid bistable replay size.");
  const samples = new DataView(bytes.buffer);
  return Array.from({ length: steps }, (_, frame) =>
    Float64Array.from({ length: cells }, (_, cell) =>
      restMv + precisionMv * samples.getUint16(2 * (frame * cells + cell), true)));
}

export function applyBistableRun(replay, passive, run) {
  const cases = { full: passive.full, ...passive.cases };
  const { lowMv, precisionMv } = replay.bistable;
  for (const [name, reporter] of Object.entries(run.cases)) {
    const { voltageQ, ...core } = reporter;
    cases[name] = {
      ...cases[name],
      core,
      history: decodeVoltages(voltageQ, replay.timeSeconds.length, replay.cells.length, lowMv, precisionMv),
    };
  }
  const { full, ...referenceCases } = cases;
  return { full, cases: referenceCases };
}

export function runLabel(run) {
  if (run.kind === "same-side") return "All below threshold (−45 mV patch)";
  if (run.kind === "mixed") return "Mixed start (−38 mV patch)";
  return run.seeded.length + " seeds at −20 mV · " + run.couplingFactor + "× coupling";
}
