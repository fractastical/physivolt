function between(value, from, to) {
  const upper = from.findIndex((limit) => limit >= value);
  const index = upper < 0 ? from.length - 2 : Math.max(0, upper - 1);
  const fraction = Math.max(0, Math.min(1, (value - from[index]) / (from[index + 1] - from[index])));
  return to[index] + fraction * (to[index + 1] - to[index]);
}

export function divisionClock(first, last, closeup = true) {
  const times = closeup ? [first, -80, 0, 160, last] : [first, last];
  const positions = closeup ? [0, 0.2, 0.38, 0.8, 1] : [0, 1];
  return { toTime: (position) => between(position, positions, times),
    fromTime: (time) => between(time, times, positions) };
}

const mix = (a, b, t) => a + (b - a) * t;

export function divisionSignal(segment, mode) {
  if (mode === "oscillator") return { times: segment.oscillatorTimesMs, rows: segment.oscillatorMv };
  if (mode === "uncoupled") return { times: segment.oscillatorTimesMs, rows: segment.uncoupledOscillatorMv };
  return { times: segment.voltageTimesMs, rows: segment.voltageMv };
}

export function voltageReference(recording, mode) {
  const before = recording.segments.find((segment) => segment.startMs < 0 && segment.endMs === 0);
  const last = divisionSignal(before, mode).rows.at(-1);
  const reference = new Map(before.cells.map(({ id }, index) => [id, last[index]]));
  reference.set(recording.division.child, reference.get(recording.division.parent));
  return reference;
}

export function junctionCurrentPa(cellMv, neighborMv, conductanceNs) {
  return (neighborMv - cellMv) * conductanceNs;
}

export function sampleDivisionGeometry(recording, requested, easeSplit = true) {
  const segment = recording.segments.findLast((s) => s.startMs <= requested) ?? recording.segments[0];
  const ms = Math.min(segment.endMs, Math.max(segment.startMs, requested));
  const t = (ms - segment.startMs) / (segment.endMs - segment.startMs);
  const { parent, child } = recording.division;
  const cells = segment.cells.map((cell) => {
    let xyz = cell.xyz.map((value, i) => mix(value, cell.nextXyz[i], t));
    let radius = mix(cell.radius, cell.nextRadius, t);
    if (easeSplit && ms >= 0 && ms < 80 && (cell.id === parent || cell.id === child)) {
      const step = ms / 80;
      const ease = step * step * (3 - 2 * step);
      xyz = xyz.map((value, i) => mix(recording.splitGeometry.xyz[i], value, ease));
      radius = mix(recording.splitGeometry.radius, radius, ease);
    }
    return { id: cell.id, xyz, radius };
  });
  return { segment, cells, ms };
}

export function sampleDivision(recording, requested, mode = "passive") {
  const { segment, cells, ms } = sampleDivisionGeometry(recording, requested);
  const { times, rows } = divisionSignal(segment, mode);
  const next = Math.min(times.length - 1, Math.max(1, times.findIndex((time) => time >= ms)));
  const fraction = (ms - times[next - 1]) / (times[next] - times[next - 1]);
  const voltages = rows[next - 1].map((value, i) => mix(value, rows[next][i], fraction));
  return { segment, cells, voltages };
}
