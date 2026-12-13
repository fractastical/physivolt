import { createReplay } from "./migration-replay.js";

export const GROWTH_MINUTES_PER_SECOND = 15;
const GEOMETRY_REFRESH_SECONDS = 0.04;

export function createGrowthMotion(recording, stepSeconds) {
  const replay = createReplay(recording);
  const first = replay.frames[0].minute;
  const end = replay.frames.at(-1).minute;
  const tickAt = (minute) => Math.ceil((minute - first) / (GROWTH_MINUTES_PER_SECOND * stepSeconds) - 1e-8);
  const lastTick = tickAt(end);
  const frameTicks = new Map(replay.frames.map(({ minute }) => [tickAt(minute), minute]));
  const minuteAt = (tick) => frameTicks.get(tick) ?? Math.min(end, first + tick * (GROWTH_MINUTES_PER_SECOND * stepSeconds));
  const cadence = Math.max(1, Math.round(GEOMETRY_REFRESH_SECONDS / stepSeconds));
  const births = new Map([...replay.tracks].map(([id, entries]) => [id, tickAt(entries[0].minute)]));
  const lineage = new Map();
  const children = new Map();
  const handoffs = new Map();
  for (const event of [...recording.divisions].sort((a, b) => a.minute - b.minute || a.child - b.child)) {
    const visibleMinute = replay.tracks.get(event.child)[0].minute;
    const tick = births.get(event.child);
    const entry = { ...event, visibleMinute, tick };
    lineage.set(event.child, entry);
    if (!children.has(event.parent)) children.set(event.parent, []);
    children.get(event.parent).push(entry);
    if (!handoffs.has(tick)) handoffs.set(tick, new Map());
    handoffs.get(tick).set(event.child, event.parent);
  }
  const second = [...lineage.values()].filter((event) => {
    const prior = lineage.get(event.parent);
    return prior && births.get(prior.parent) === 0;
  }).sort((a, b) => a.tick - b.tick)[0];
  const example = second ? [lineage.get(second.parent), second] : [];
  return { births, lineage, children, handoffs, example, lastTick, minuteAt,
    sample: (tick) => replay.sample(minuteAt(tick)),
    refreshAt: (tick) => tick % cadence === 0 || frameTicks.has(tick),
  };
}
