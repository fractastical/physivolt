"""Make a short voltage replay around one logged PhysiCell division."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from passive_model import (
    CAPACITANCE, CONTACT_FACTOR, COUPLED_S, LEAK_S, REST_MV, START_MV,
    candidate_edges, passive_reference,
)


def solve(rows, time_ms, initial_by_id):
    cells = [{"id": row[0], "xyz": row[1:4], "radius": row[4]} for row in rows]
    pairs = candidate_edges(np.array([c["xyz"] for c in cells]), np.array([c["radius"] for c in cells]))
    initial = np.array([initial_by_id.get(cell["id"], REST_MV) for cell in cells])
    voltage = passive_reference(initial, pairs, (time_ms - time_ms[0]) / 1000)
    return cells, pairs, voltage


def view_stage(snapshot, solved, time_ms, lineage):
    cells, pairs, voltage = solved
    nearby = {i for i, cell in enumerate(cells) if cell["id"] in lineage}
    for _ in range(2):
        nearby |= {i for pair in pairs if any(j in nearby for j in pair) for i in pair}
    ordered = sorted(nearby)
    return {
        "snapshotMinute": snapshot["minute"],
        "networkCellCount": len(cells),
        "cells": [cells[i] for i in ordered],
        "edges": [[cells[i]["id"], cells[j]["id"]] for i, j in pairs if i in nearby and j in nearby],
        "timeMs": time_ms.tolist(),
        "voltageMv": np.round(voltage[:, ordered], 6).tolist(),
    }


def build_division(recording, child_id):
    event = next((e for e in recording["divisions"] if e["child"] == child_id), None)
    if event is None:
        raise ValueError(f"No logged division with child ID {child_id}")
    event_time, parent = event["minute"], event["parent"]
    before = next((f for f in reversed(recording["frames"]) if f["minute"] < event_time), None)
    after = next((f for f in recording["frames"] if f["minute"] >= event_time), None)
    if not before or not after:
        raise ValueError("The division needs saved geometry bracketing the event")
    pre_ids = {row[0] for row in before["cells"]}
    post_ids = {row[0] for row in after["cells"]}
    if parent not in pre_ids & post_ids or child_id in pre_ids or child_id not in post_ids:
        raise ValueError("The two geometry snapshots do not contain the expected lineage")

    before_ms = np.linspace(-4, 0, 17)
    after_ms = np.linspace(0, 40, 161)
    pre = solve(before["cells"], before_ms, {parent: START_MV})
    inherited = {cell["id"]: pre[2][-1, i] for i, cell in enumerate(pre[0])}
    inherited[child_id] = inherited[parent]
    post_rows = [row for row in after["cells"] if row[0] in inherited]
    post = solve(post_rows, after_ms, inherited)
    np.testing.assert_array_equal(post[2][0], [inherited[cell["id"]] for cell in post[0]])

    return {
        "kind": "physicell-division-voltage",
        "source": recording["source"],
        "division": event,
        "model": {
            "restMv": REST_MV, "initialParentMv": START_MV, "contactFactor": CONTACT_FACTOR,
            "capacitanceF": CAPACITANCE, "leakS": LEAK_S, "coupledS": COUPLED_S,
        },
        "before": view_stage(before, pre, before_ms, {parent}),
        "after": {
            **view_stage(after, post, after_ms, {parent, child_id}),
            "excludedLaterBirths": len(post_ids - inherited.keys()),
        },
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("migration_replay", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--child", type=int, default=326)
    args = parser.parse_args()
    raw = args.migration_replay.read_bytes()
    record = build_division(json.loads(raw), args.child)
    record["source"]["migrationSha256"] = sha256(raw).hexdigest()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes((json.dumps(record, separators=(",", ":"), allow_nan=False) + "\n").encode())
