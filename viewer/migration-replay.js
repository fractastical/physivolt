import { parameters } from "./u251-model.js";

export function modelVoltage(ph) {
  const p = parameters;
  const conductance = p.maxPotassiumNs / (1 + Math.exp((p.halfPh - ph) / p.phSlope));
  return (p.leakNs * p.leakReversalMv + conductance * p.potassiumReversalMv) / (p.leakNs + conductance);
}

export function createReplay(recording) {
  const tracks = new Map();
  const frames = recording.frames.map(({ minute, cells }) => {
    const lookup = new Map();
    for (const [id, x, y, z, radius, ph] of cells) {
      const cell = { id, xyz: [x, y, z], radius, ph, minute };
      lookup.set(id, cell);
      if (!tracks.has(id)) tracks.set(id, []);
      tracks.get(id).push(cell);
    }
    return { minute, lookup };
  });
  const parents = new Map();
  const children = new Map();
  for (const event of recording.divisions) {
    parents.set(event.child, event);
    if (!children.has(event.parent)) children.set(event.parent, []);
    children.get(event.parent).push(event);
  }

  function sample(minute) {
    let low = 0;
    let high = frames.length;
    while (high - low > 1) {
      const mid = Math.floor((high + low) / 2);
      if (frames[mid].minute <= minute) low = mid;
      else high = mid;
    }
    const left = frames[low];
    const right = frames[low + 1];
    if (!right || minute <= left.minute) return [...left.lookup.values()];
    const mix = (minute - left.minute) / (right.minute - left.minute);
    const lerp = (a, b) => a + (b - a) * mix;
    return [...left.lookup.values()].map((cell) => {
      const later = right.lookup.get(cell.id);
      if (!later) return cell;
      return {
        id: cell.id, minute,
        xyz: cell.xyz.map((v, i) => lerp(v, later.xyz[i])),
        radius: lerp(cell.radius, later.radius), ph: lerp(cell.ph, later.ph),
      };
    });
  }

  return { frames, tracks, parents, children, sample };
}
