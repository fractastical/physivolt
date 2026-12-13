"""Export and round-trip the replay cases using the official Simularium writer and reader."""

import argparse
import json
from pathlib import Path

import numpy as np
from simulariumio import (
    AgentData, DisplayData, InputFileData, MetaData, ScatterPlotData,
    TrajectoryConverter, TrajectoryData, UnitData,
)
from simulariumio.constants import DISPLAY_TYPE, VIZ_TYPE
from simulariumio.readers import SimulariumBinaryReader


VOLTAGE_BINS = [
    (0.05, "0 to <0.05 mV", "#526795"),
    (1.0, "0.05 to <1 mV", "#477dd0"),
    (3.0, "1 to <3 mV", "#419ccd"),
    (8.0, "3 to <8 mV", "#4dc1c4"),
    (20.0, "8 to <20 mV", "#8bdfc3"),
    (float("inf"), "20 mV and above", "#ffd785"),
]


def verify_export(path, times, ids, positions, radii):
    loaded = SimulariumBinaryReader.load_binary(InputFileData(file_path=str(path)))
    frames = loaded["spatialData"]["bundleData"]
    if len(frames) != len(times):
        raise ValueError("Simularium round-trip lost frames")
    np.testing.assert_allclose([frame["time"] for frame in frames], times, atol=1e-7, rtol=0)
    for i, frame in enumerate(frames):
        if frame["frameNumber"] != i or frame["nAgents"] != len(ids):
            raise ValueError(f"Simularium frame {i} has a different index or agent count")
        # The record is [visual type, agent ID, type ID, XYZ, rotation XYZ, radius, subpoint count].
        agents = np.asarray(frame["data"]).reshape(-1, 11)
        np.testing.assert_array_equal(agents[:, 1], ids)
        np.testing.assert_allclose(agents[:, 3:6], positions, atol=1e-5, rtol=0)
        np.testing.assert_allclose(agents[:, 9], radii, atol=1e-5, rtol=0)
    if loaded["trajectoryInfo"]["timeUnits"]["name"] != "s" or not loaded["plotData"]["data"]:
        raise ValueError("Simularium round-trip lost time units or plots")


def export_case(output, name, history, replay):
    cells = replay["cells"]
    times = np.asarray(replay["timeSeconds"])
    ids = np.asarray([int(cell["id"]) for cell in cells], dtype=np.int64)
    if len(np.unique(ids)) != len(ids) or np.any(ids < 0) or np.any(ids >= 2**24):
        raise ValueError("Cell IDs must be unique and fit the Simularium binary ID range")
    positions = np.asarray([cell["xyz"] for cell in cells])
    radii = np.asarray([cell["radius"] for cell in cells])
    volts = np.asarray(history)
    delta = volts - replay["model"]["restMv"]
    steps, count = volts.shape
    thresholds, names, colors = zip(*VOLTAGE_BINS)
    types = np.asarray(names)[np.searchsorted(thresholds, delta, side="right")].tolist()
    display = {
        display_name: DisplayData(display_name, DISPLAY_TYPE.SPHERE, color=color)
        for display_name, color in zip(names, colors)
    }

    data = TrajectoryData(
        meta_data=MetaData(
            box_size=np.maximum(1, 2.15 * np.max(np.abs(positions) + radii[:, None], axis=0)),
            scale_factor=1.0,
            trajectory_title=f"PhysiCell spheroid | {name}",
        ),
        agent_data=AgentData(
            times=times,
            n_agents=np.full(steps, count),
            viz_types=np.full((steps, count), VIZ_TYPE.DEFAULT),
            unique_ids=np.tile(ids, (steps, 1)),
            types=types,
            positions=np.tile(positions, (steps, 1, 1)),
            radii=np.tile(radii, (steps, 1)),
            display_data=display,
        ),
        time_units=UnitData("s"),
        spatial_units=UnitData("um"),
    )
    converter = TrajectoryConverter(data)
    core = replay["coreIndex"]
    converter.add_plot(ScatterPlotData(
        title="Simulated voltage change",
        xaxis_title="Electrical time (s)",
        yaxis_title="Change from rest (mV)",
        xtrace=times,
        ytraces={
            f"Cell {cells[core]['id']}": delta[:, core],
            "Mean across core cells": delta[:, replay["topology"]["coreIndices"]].mean(axis=1),
        },
        render_mode="lines",
    ))
    converter.save(str(output), binary=True)
    path = output.with_suffix(".simularium")
    verify_export(path, times, ids, positions, radii)
    print(f"Verified {path.name}: {steps} frames, {count} original cell IDs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    replay = json.loads(args.replay.read_text(encoding="utf-8"))
    args.output.mkdir(parents=True, exist_ok=True)
    for filename, title, voltage in [
        ("full-3d", "Full 3D", replay["onMv"]),
        ("within-layers", "Within layers", replay["topology"]["layerLimited"]["voltageMv"]),
        ("same-edge-count", "Same edge count", replay["topology"]["edgeMatched"]["voltageMv"]),
        ("coupling-off", "Coupling off", replay["offMv"]),
    ]:
        export_case(args.output / filename, title, voltage, replay)
