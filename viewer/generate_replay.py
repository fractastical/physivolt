"""Make the electrical replays from a fixed PhysiCell MultiCellDS snapshot."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from xml.etree import ElementTree as ET

from bioelectrics.channels import ChannelProfile
from bioelectrics.gap_junctions import GapJunctionProfile
from bioelectrics.tissue import BioelectricState, Tissue
import numpy as np
from scipy.io import loadmat
import torch
from passive_model import (
    CAPACITANCE, CONTACT_FACTOR, COUPLED_S, LEAK_S, REST_MV, START_MV,
    candidate_edges, passive_reference,
)


PHYSICELL = "dbd3499250141b27600e91e501c54c46f68f2763"
BIOELECTRICS = "7c061c5041c4a75b074f59d94235ff8cb7f24f50"
DT_S = 0.0005
DURATION_S = 0.8
RECORD_EVERY = 16
LAYER_TOLERANCE_UM = 0.01
CORE_RADIUS_FRACTION = 0.25
THINNING_SEEDS = range(713, 721)


def load_snapshot(xml_path):
    document = ET.parse(xml_path)
    population = document.find(".//simplified_data")
    folder = xml_path.parent
    mat_path = folder / Path(population.findtext("filename")).name
    matrix = loadmat(mat_path)["cells"].T
    columns = {
        label.text: int(label.attrib["index"])
        for label in population.findall("./labels/label")
    }
    cell_ids = matrix[:, columns["ID"]]
    if not np.all(cell_ids == cell_ids.astype(np.int64)) or len(np.unique(cell_ids)) != len(cell_ids):
        raise ValueError("The source snapshot must have unique integer cell IDs")
    order = np.argsort(cell_ids)
    position_column = columns["position"]
    positions = matrix[order, position_column : position_column + 3]
    volumes = matrix[order, columns["total_volume"]]
    if np.any(np.ptp(positions, axis=0) <= 0) or np.any(volumes <= 0):
        raise ValueError("The source must contain a volumetric arrangement and positive cell volumes")
    time = document.find(".//metadata/current_time")
    source = {
        "commit": PHYSICELL,
        "sample": "cancer_immune, PhysiCell 1.14.2",
        "time": float(time.text),
        "timeUnits": time.attrib["units"],
        "spaceUnits": next(label.attrib["units"] for label in population.findall("./labels/label") if label.text == "position"),
        "xmlSha256": sha256(xml_path.read_bytes()).hexdigest(),
        "matSha256": sha256(mat_path.read_bytes()).hexdigest(),
    }
    return source, cell_ids[order].astype(np.int64), positions, volumes


def run(voltages, edges, conductance, duration=DURATION_S, record_every=RECORD_EVERY):
    channels = ChannelProfile(
        g_pol0=0, g_dep0=0, g_leak=LEAK_S, e_leak=REST_MV / 1000, c_m=CAPACITANCE
    )
    junctions = GapJunctionProfile(g_max=conductance, g_min=conductance)
    model = Tissue(channels=channels, gap_junctions=junctions, edges=torch.as_tensor(edges.T))
    state = BioelectricState.from_mV(np.asarray(voltages)[None, :])
    _, times, history = model.simulate(state, duration, dt=DT_S, record_every=record_every)
    return times.numpy(), history[:, 0, :].numpy() * 1000


def check_two_cells():
    times, coupled = run([START_MV, REST_MV], np.array([[0, 1]]), COUPLED_S, 0.032)
    initial_delta = START_MV - REST_MV
    mean = initial_delta / 2 * np.exp(-times * LEAK_S / CAPACITANCE)
    half_difference = initial_delta / 2 * np.exp(
        -times * (LEAK_S + 2 * COUPLED_S) / CAPACITANCE
    )
    expected = REST_MV + np.column_stack([mean + half_difference, mean - half_difference])
    np.testing.assert_allclose(coupled, expected, rtol=0, atol=0.00002)
    return float(np.max(np.abs(coupled - expected)))


def core_response(voltage, baseline, core_mask, times):
    average = (voltage[:, core_mask] - baseline[:, core_mask]).mean(axis=1)
    peak = int(np.argmax(average))
    return {
        "peakMeanMv": float(average[peak]),
        "peakSeconds": float(times[peak]),
    }


def check_passive_reference(initial, pairs, times, history):
    result = passive_reference(initial, pairs, times)
    np.testing.assert_allclose(history, result, rtol=0, atol=0.0003)
    return float(np.max(np.abs(history - result)))


def compare_topologies(positions, pairs, initial, off, on, core_mask, times):
    depth_difference = np.abs(positions[pairs[:, 0], 2] - positions[pairs[:, 1], 2])
    layers = pairs[depth_difference <= LAYER_TOLERANCE_UM]
    if not 0 < len(layers) < len(pairs):
        raise ValueError("The demonstration needs both within-layer and cross-layer contacts")

    def simulate(edges):
        clock, voltage = run(initial, edges, COUPLED_S)
        np.testing.assert_array_equal(clock, times)
        np.testing.assert_allclose(voltage[0], on[0], atol=1e-12)
        return voltage

    def describe(edges, voltage):
        return {
            "edges": edges.tolist(),
            "voltageMv": voltage.round(3).tolist(),
            "core": core_response(voltage, off, core_mask, times),
        }

    layer_voltage = simulate(layers)
    sample_cores = []
    for sample_seed in THINNING_SEEDS:
        rng = np.random.default_rng(sample_seed)
        choice = np.sort(rng.choice(len(pairs), size=len(layers), replace=False))
        thinned = pairs[choice]
        voltage = simulate(thinned)
        sample_cores.append({"seed": sample_seed, **core_response(voltage, off, core_mask, times)})
        if sample_seed == THINNING_SEEDS[0]:
            matched = {"seed": sample_seed, **describe(thinned, voltage)}

    error = max(
        check_passive_reference(initial, pairs, times, on),
        check_passive_reference(initial, layers, times, layer_voltage),
    )
    return {
        "depthAxis": "Z",
        "layerToleranceUm": LAYER_TOLERANCE_UM,
        "coreRadiusFraction": CORE_RADIUS_FRACTION,
        "coreIndices": np.flatnonzero(core_mask).tolist(),
        "fullCore": core_response(on, off, core_mask, times),
        "layerLimited": describe(layers, layer_voltage),
        "edgeMatched": matched,
        "thinningControls": sample_cores,
        "maxReferenceErrorMv": error,
    }


def make_replay(xml_path):
    source, cell_ids, positions, volumes = load_snapshot(xml_path)
    radii = np.cbrt(volumes * 3 / (4 * np.pi))
    pairs = candidate_edges(positions, radii)

    center = positions.mean(axis=0)
    distance_from_center = np.linalg.norm(positions - center, axis=1)
    x = positions[:, 0] - center[0]
    seeded = x <= 0.80 * x.min()
    initial = np.where(seeded, START_MV, REST_MV)
    core = int(np.argmin(distance_from_center))
    seed = int(np.argmin(x))

    analytic_error = check_two_cells()
    times, off = run(initial, pairs, 0.0)
    on_times, on = run(initial, pairs, COUPLED_S)
    np.testing.assert_array_equal(times, on_times)
    np.testing.assert_allclose(off[0], on[0], atol=1e-12)
    np.testing.assert_allclose(off[:, ~seeded], REST_MV, atol=1e-10)
    max_core_delta = float(np.max(on[:, core] - off[:, core]))
    if not len(pairs) or not max_core_delta > 0.05:
        raise ValueError("This fixture needs a detectable core response in the coupled replay")
    if not np.isfinite(on).all() or on.min() < REST_MV - 1e-8 or on.max() > START_MV + 1e-8:
        raise ValueError("The coupled passive model left its initial voltage range")

    core_mask = distance_from_center <= CORE_RADIUS_FRACTION * distance_from_center.max()
    topology = compare_topologies(positions, pairs, initial, off, on, core_mask, times)

    return {
        "source": source,
        "model": {
            "commit": BIOELECTRICS,
            "restMv": REST_MV,
            "startMv": START_MV,
            "capacitanceF": CAPACITANCE,
            "leakS": LEAK_S,
            "coupledS": COUPLED_S,
            "contactFactor": CONTACT_FACTOR,
            "stepSeconds": DT_S,
            "twoCellMaxErrorMv": analytic_error,
            "corePeakDifferenceMv": max_core_delta,
        },
        "cells": [
            {"id": str(cell_id), "xyz": point.tolist(), "radius": float(radius)}
            for cell_id, point, radius in zip(cell_ids, positions, radii)
        ],
        "edges": pairs.tolist(),
        "topology": topology,
        "seeded": np.flatnonzero(seeded).tolist(),
        "coreIndex": core,
        "seedIndex": seed,
        "timeSeconds": times.round(9).tolist(),
        "offMv": off.round(3).tolist(),
        "onMv": on.round(3).tolist(),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    torch.set_num_threads(1)
    replay = make_replay(args.snapshot)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(replay, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    print(
        f'{len(replay["cells"])} cells, {len(replay["edges"])} edges, '
        f'{len(replay["timeSeconds"])} time samples, '
        f'{replay["model"]["corePeakDifferenceMv"]:.3f} mV peak core difference'
    )
