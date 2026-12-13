"""Join PhysiCell snapshots, the acid proxy, and explicitly logged divisions."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from xml.etree import ElementTree as ET

import numpy as np
from scipy.interpolate import RegularGridInterpolator
from scipy.io import loadmat


ACID_SCALE = 0.004


def load_frame(path):
    tree = ET.parse(path)
    population = tree.find(".//simplified_data")
    columns = {label.text: int(label.attrib["index"]) for label in population.findall("./labels/label")}
    cells = loadmat(path.parent / Path(population.findtext("filename")).name)["cells"].T
    acid = tree.find(".//microenvironment//variable[@name='acid load']")
    if acid is None or np.any(cells[:, columns["cell_type"]] != 0):
        raise ValueError(f"Unexpected substrates or cell types in {path}")
    axis = columns["position"]
    xyz = cells[:, axis : axis + 3]
    radius = np.cbrt(cells[:, columns["total_volume"]] * (3 / (4 * np.pi)))
    ids = cells[:, columns["ID"]]
    if len(set(ids)) != len(ids) or np.any(ids != ids.astype(int)) or np.any(radius <= 0):
        raise ValueError(f"Invalid cells in {path}")

    field = loadmat(path.with_name(path.stem + "_microenvironment0.mat"))["multiscale_microenvironment"]
    axes = tuple(np.unique(field[i]) for i in range(3))
    indexes = tuple(np.searchsorted(values, field[i]) for i, values in enumerate(axes))
    densities = np.empty(tuple(map(len, axes)))
    densities[indexes] = field[4 + int(acid.attrib["ID"])]
    position = np.clip(xyz, [a[0] for a in axes], [a[-1] for a in axes])
    local_acid = np.maximum(0, RegularGridInterpolator(axes, densities)(position))
    ph = 7.4 - 1.5 * local_acid / (local_acid + ACID_SCALE)
    ordered = np.argsort(ids)
    return {
        "minute": round(float(tree.findtext(".//metadata/current_time")), 5),
        "cells": [
            [int(ids[i]), *np.round(xyz[i], 3).tolist(), round(float(radius[i]), 3), round(float(ph[i]), 4)]
            for i in ordered
        ],
    }


def export(folder, log):
    frames = []
    for path in [folder / "initial.xml", *sorted(folder.glob("output*.xml")), folder / "final.xml"]:
        frame = load_frame(path)
        if not frames or frame["minute"] > frames[-1]["minute"]:
            frames.append(frame)
    births = {}
    for frame in frames:
        for cell, *_ in frame["cells"]:
            births.setdefault(cell, frame["minute"])
    initial = {cell[0] for cell in frames[0]["cells"]}
    divisions = []
    for line in log.read_text(encoding="utf-8").splitlines():
        if line.startswith("SPHEROID_DIVISION "):
            _, stamp, parent, child = line.split()
            event = {"minute": float(stamp), "parent": int(parent), "child": int(child)}
            if int(child) in births:
                divisions.append(event)
    if {event["child"] for event in divisions} != births.keys() - initial or any(
        event["parent"] not in births or event["minute"] > births[event["child"]] + 1e-4
        for event in divisions
    ):
        raise ValueError("A saved daughter could not be joined to its logged division")
    if len(frames) < 2 or not divisions:
        raise ValueError("Run did not save movement stages and divisions")
    return {
        "kind": "physicell-migration-replay",
        "source": {
            "version": "PhysiCell 1.14.2",
            "commit": "dbd3499250141b27600e91e501c54c46f68f2763",
            "randomSeed": 713,
            "configSha256": sha256((folder / "migration.xml").read_bytes()).hexdigest(),
            "acidScale": ACID_SCALE,
        },
        "frames": frames,
        "divisions": sorted(divisions, key=lambda event: (event["minute"], event["child"])),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("log", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    output = export(args.folder, args.log)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(output, separators=(",", ":"), allow_nan=False), encoding="utf-8")
    print(f'{len(output["frames"])} frames and {len(output["divisions"])} joined divisions')
