"""Replay a captured PhysiCell split with passive, driven voltage on the same clock."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
from scipy.integrate import solve_ivp
from scipy.sparse.linalg import spsolve
from oscillator_model import add_oscillator_runs

from passive_model import CAPACITANCE, COUPLED_S, REST_MV, candidate_edges, passive_operator


def parse_capture(raw):
    frames = []
    for line in raw.decode().splitlines():
        if line.startswith("FRAME "):
            _, label, minute = line.split()
            frames.append((label, float(minute), {}))
        else:
            id, *values = line.split()
            frames[-1][2][int(id)] = list(map(float, values))
    return frames


def graph(cells):
    ids = list(sorted(cells))
    points = np.array([cells[id] for id in ids])
    pairs = candidate_edges(points[:, :3], points[:, 3])
    return ids, pairs, [(ids[i], ids[j]) for i, j in pairs]


def build_live_division(raw, parent=165, child=326, drive=112, current_pa=24, oscillator=False):
    captured = parse_capture(raw)
    split = next((minute for label, minute, _ in captured if label == "before"), None)
    if split is None:
        raise ValueError("No pre-division capture")
    frames = [(round((minute - split) * 60000, 4), cells, *graph(cells))
              for label, minute, cells in captured if label != "sample" or abs(minute - split) > 1e-6]
    split_at = next(i for i, (ms, _, *_) in enumerate(frames) if ms == 0)
    pre, post = frames[split_at:split_at + 2]
    if (post[0] != 0 or parent not in pre[1] or child in pre[1]
            or set(post[1]) != set(pre[1]) | {child} or drive in (parent, child)):
        raise ValueError("Expected matched before and after frames for the focal division")

    visible = {parent, child, drive}
    for _ in range(2):
        visible |= {id for frame in frames for edge in frame[4] if visible.intersection(edge) for id in edge}

    segments = []
    final = None
    inherited_mv = None
    for index, (ms, cells, ids, pairs, edges) in enumerate(frames[:-1]):
        stop, next_cells, *_ = frames[index + 1]
        if stop == ms:
            continue
        operator = passive_operator(len(ids), pairs).tocsc()
        drive_vector = np.zeros(len(ids))
        drive_vector[ids.index(drive)] = current_pa * 1e-9 / CAPACITANCE
        equilibrium = spsolve(operator, -drive_vector)
        if final is None:
            initial = equilibrium
        else:
            if ms == 0:
                final[child] = final[parent]
                inherited_mv = final[parent] + REST_MV
            initial = np.array([final.get(id, 0.0) for id in ids])

        offsets = [0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64, 80, 100, 120, 160, 240, 400, 800, 1500]
        stamps = [ms + offset for offset in offsets if offset < stop - ms]
        stamps += [point for point in (-80, -40, -20, -10, -5, -2, -1) if ms < point < stop]
        stamps = sorted(set(stamps + [stop]))
        duration = (stop - ms) / 1000
        times = (np.array(stamps) - ms) / 1000
        solved = solve_ivp(lambda _, state: operator @ (state - equilibrium), (0, duration),
                           initial, t_eval=times, method="BDF", jac=operator, rtol=1e-8, atol=1e-9)
        if not solved.success:
            raise RuntimeError(solved.message)
        final = dict(zip(ids, solved.y[:, -1]))
        shown = [i for i, id in enumerate(ids) if id in visible]
        geometry = []
        for i in shown:
            id = ids[i]
            xyz = cells[id]
            target = next_cells.get(id, xyz)
            geometry.append(dict(id=id, xyz=xyz[:3], radius=xyz[3], nextXyz=target[:3], nextRadius=target[3]))
        segments.append({
            "startMs": ms, "endMs": stop, "cells": geometry,
            "edges": [edge for edge in edges if visible.issuperset(edge)],
            "voltageTimesMs": stamps, "voltageMv": np.round(solved.y[shown].T + REST_MV, 6).tolist(),
        })
    result = {
        "kind": "physicell-live-division",
        "division": {"minute": round(split, 4), "parent": parent, "child": child},
        "splitGeometry": {"xyz": pre[1][parent][:3], "radius": pre[1][parent][3]},
        "restMv": REST_MV, "inheritedMv": inherited_mv, "couplingNs": COUPLED_S * 1e9,
        "drive": {"id": drive, "currentPa": current_pa},
        "source": {"physicellCommit": "dbd3499250141b27600e91e501c54c46f68f2763",
                   "captureSha256": sha256(raw).hexdigest(),
                   "captureFrames": len(frames), "regularSampleSeconds": 3},
        "segments": segments,
    }
    if oscillator:
        result["oscillator"] = add_oscillator_runs(frames, segments, drive, parent, child)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("geometry", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--oscillator", action="store_true", help="Include the active model and its uncoupled control.")
    args = parser.parse_args()
    result = build_live_division(args.geometry.read_bytes(), oscillator=args.oscillator)
    args.output.write_bytes((json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n").encode())
