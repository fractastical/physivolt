function expandStage(recording, index) {
  const stage = recording.stages[index];
  const bytes = Uint8Array.from(atob(stage.onMvQ), (character) => character.charCodeAt(0));
  const samples = new DataView(bytes.buffer);
  const count = stage.cells.length;
  const steps = recording.timeSeconds.length;
  if (samples.byteLength !== count * steps * 2) throw new Error("Invalid growth replay size.");
  const { restMv, voltagePrecisionMv } = recording.model;
  const onMv = Array.from({ length: steps }, (_, frame) =>
    Float32Array.from({ length: count }, (_, cell) =>
      restMv + voltagePrecisionMv * samples.getUint16(2 * (frame * count + cell), true)));
  const offMv = recording.offSeedMv.map((value) => {
    const frame = new Float32Array(count).fill(restMv);
    for (const seed of stage.seeded) frame[seed] = value;
    return frame;
  });
  return {
    ...stage,
    model: recording.model,
    timeSeconds: recording.timeSeconds,
    sceneCenter: recording.sceneCenter,
    sceneExtent: recording.sceneExtent,
    onMv,
    offMv,
  };
}

export function growthReplay(recording, buildCases) {
  if (recording.kind !== "physicell-growth-replay") return null;
  let last = -1;
  let cached;
  return {
    count: recording.stages.length,
    at(index) {
      if (index !== last) {
        const replay = expandStage(recording, index);
        cached = { replay, ...buildCases(replay) };
        last = index;
      }
      return cached;
    },
  };
}

export function growthLabel(minutes) {
  return Number.isInteger(minutes / 60) ? (minutes / 60) + " h" : (minutes / 60).toFixed(1) + " h";
}
