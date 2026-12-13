"""Build stage-local voltage replays from a saved PhysiCell growth series."""

import argparse
from base64 import b64encode
import json
from pathlib import Path

import numpy as np
import torch

from generate_replay import (
    BIOELECTRICS, CAPACITANCE, CONTACT_FACTOR, COUPLED_S, DURATION_S, LEAK_S,
    REST_MV, START_MV, candidate_edges, load_snapshot, passive_reference, run,
)


STAMP_INTERVAL_S = 0.016
SEED_COUNT = 42
QUANTIZATION_MV = 0.001


def format_stage(path, times, off_seed):
    source, ids, positions, volumes = load_snapshot(path)
    if source["timeUnits"] != "min" or source["spaceUnits"] != "microns":
        raise ValueError(f"Unexpected source units in {path}")
    radii = np.cbrt(volumes * 3 / (4 * np.pi))
    edges = candidate_edges(positions, radii)
    if len(ids) < SEED_COUNT or not len(edges):
        raise ValueError(f"{path} has too few cells or contacts")
    seeded = np.lexsort((ids, positions[:, 0]))[:SEED_COUNT]
    initial = np.full(len(ids), REST_MV)
    initial[seeded] = START_MV
    coupled = passive_reference(initial, edges, times)
    rounded = np.round(coupled, 3)
    samples = np.rint((rounded - REST_MV) / QUANTIZATION_MV)
    if not np.isfinite(samples).all() or samples.min() < 0 or samples.max() > 65535:
        raise ValueError(f"Invalid voltage range in {path}")
    matrix = samples.astype("<u2")
    np.testing.assert_allclose(matrix[0] * QUANTIZATION_MV + REST_MV, initial, atol=1e-12, rtol=0)

    center = positions.mean(axis=0)
    distance = np.linalg.norm(positions - center, axis=1)
    core_mask = distance <= 0.25 * distance.max()
    off = np.full(rounded.shape, REST_MV)
    off[:, seeded] = off_seed[:, None]
    mean = (rounded[:, core_mask] - off[:, core_mask]).mean(axis=1)
    peak = int(np.argmax(mean))
    stage = {
        "source": source,
        "cells": [
            {"id": str(cell_id), "xyz": point.tolist(), "radius": float(radius)}
            for cell_id, point, radius in zip(ids, positions, radii)
        ],
        "edges": edges.tolist(),
        "seeded": sorted(seeded.tolist()),
        "coreIndex": int(np.argmin(distance)),
        "seedIndex": int(seeded[0]),
        "core": {"peakMeanMv": float(mean[peak]), "peakSeconds": float(times[peak]),
                 "cellCount": int(core_mask.sum())},
        "onMvQ": b64encode(matrix.tobytes()).decode("ascii"),
    }
    return stage, positions, radii, initial, edges, coupled


def make_growth(folder):
    files = [folder / "initial.xml", *sorted(folder.glob("output*.xml"))]
    times = np.linspace(0, DURATION_S, round(DURATION_S / STAMP_INTERVAL_S) + 1)
    off_seed = np.round(REST_MV + (START_MV - REST_MV) * np.exp(-times * LEAK_S / CAPACITANCE), 3)
    seen_times = set()
    stages = []
    center = None
    extent = 0.0
    for path in files:
        source_time = round(load_snapshot(path)[0]["time"], 6)
        if source_time in seen_times:
            continue
        seen_times.add(source_time)
        stage, positions, radii, initial, edges, coupled = format_stage(path, times, off_seed)
        if center is None:
            center = positions.mean(axis=0)
        extent = max(extent, float(np.max(np.linalg.norm(positions - center, axis=1) + radii)))
        stages.append(stage)
        print(f'{source_time / 60:.2f} hours: {len(positions):,} cells, {len(edges):,} edges', flush=True)
        if len(stages) == 1 or path == files[-1]:
            clock, integrated = run(initial, edges, COUPLED_S, record_every=32)
            np.testing.assert_allclose(clock, times, rtol=0, atol=1e-12)
            np.testing.assert_allclose(integrated, coupled, rtol=0, atol=0.0005)

    stage_times = [stage["source"]["time"] for stage in stages]
    if len(stages) < 3 or not np.all(np.diff(stage_times) > 0):
        raise ValueError("Expected an increasing series of at least three unique snapshots.")
    first = {cell["id"]: cell["xyz"] for cell in stages[0]["cells"]}
    last = {cell["id"]: cell["xyz"] for cell in stages[-1]["cells"]}
    if len(last) <= len(first) or not any(np.linalg.norm(np.subtract(first[id], last[id])) > 1
                                          for id in first.keys() & last.keys()):
        raise ValueError("The source run must show growth and movement.")
    return {
        "kind": "physicell-growth-replay",
        "timeSeconds": times.round(9).tolist(),
        "model": {
            "commit": BIOELECTRICS,
            "restMv": REST_MV,
            "startMv": START_MV,
            "capacitanceF": CAPACITANCE,
            "leakS": LEAK_S,
            "coupledS": COUPLED_S,
            "contactFactor": CONTACT_FACTOR,
            "stampIntervalSeconds": STAMP_INTERVAL_S,
            "voltagePrecisionMv": QUANTIZATION_MV,
        },
        "sceneCenter": center.tolist(),
        "sceneExtent": extent,
        "offSeedMv": off_seed.tolist(),
        "stages": stages,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(1)
    replay = make_growth(args.folder)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(replay, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
