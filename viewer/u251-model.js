export const parameters = Object.freeze({
  radiusUm: 50,
  centerPh: 5.8,
  boundaryPh: 7.4,
  leakNs: 1,
  leakReversalMv: -25,
  potassiumReversalMv: -80,
  maxPotassiumNs: 3,
  halfPh: 7,
  phSlope: 0.25,
  capacitancePf: 20,
});

export function makeSpheroid() {
  const p = parameters;
  const cells = [];
  let coreIndex = 0;
  let rimIndex = 0;
  const radius = 5.2;
  for (let x = -5; x <= 5; x++) {
    for (let y = -5; y <= 5; y++) {
      for (let z = -5; z <= 5; z++) {
        if ((x + y + z) % 2) continue;
        const xyz = [x * 8, y * 8, z * 8];
        const distance = Math.hypot(...xyz);
        if (distance + radius > p.radiusUm) continue;
        if (distance === 0) coreIndex = cells.length;
        const depthUm = p.radiusUm - distance;
        if (depthUm < (cells[rimIndex]?.depthUm ?? Infinity)) rimIndex = cells.length;
        // Prescribed radial pH profile for this demonstration.
        const ph = p.centerPh + (p.boundaryPh - p.centerPh) * (distance / p.radiusUm) ** 2;
        const potassiumNs = p.maxPotassiumNs / (1 + Math.exp((p.halfPh - ph) / p.phSlope));
        cells.push({ id: cells.length + 1, xyz, radius, depthUm, ph, potassiumNs });
      }
    }
  }

  // Each cell starts at its leak + potassium equilibrium.
  const baseline = cells.map(({ potassiumNs }) =>
    (p.leakNs * p.leakReversalMv + potassiumNs * p.potassiumReversalMv) / (p.leakNs + potassiumNs));
  const times = Array.from({ length: 51 }, (_, i) => i / 500);
  const tauMs = p.capacitancePf / p.leakNs;
  // Idealized instantaneous removal of the modeled potassium term leaves passive leak relaxation.
  const blocked = times.map((seconds, i) => i === 0 ? baseline : baseline.map((voltage) =>
    p.leakReversalMv + (voltage - p.leakReversalMv) * Math.exp(-1000 * seconds / tauMs)));
  return { cells, coreIndex, rimIndex, times, reference: times.map(() => baseline), blocked };
}
