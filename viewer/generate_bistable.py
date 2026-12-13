"""Extend a fixed PhysiCell replay with a numerical version of the Lean cubic model."""

import argparse
from base64 import b64encode
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
from scipy.integrate import solve_ivp
from scipy.sparse import coo_matrix, diags

LOW_MV, THRESHOLD_MV, HIGH_MV = -65.0, -42.0, -20.0
PRECISION_MV = 0.001
SAMPLE_SECONDS = 0.002
PROOF_URL = (
    "https://github.com/fractastical/leanbio/blob/"
    "37b99b5bb385779d5e7ed71bc14bfad1b351adac/lean/Delphi/BioelectricMemory.lean"
)


def simulate(initial, edges, times, cubic_scale, edge_rate, tolerance=1e-8):
    """Solve the fixed, symmetric graph with identical autonomous cubic drift."""
    initial = np.asarray(initial, dtype=float)
    pairs = np.asarray(edges, dtype=int).reshape(-1, 2)
    row, col = pairs.T.ravel(), pairs[:, ::-1].T.ravel()
    graph = coo_matrix((np.ones(len(row)), (row, col)), shape=(len(initial), len(initial))).tocsr()
    coupling = edge_rate * (graph - diags(np.asarray(graph.sum(axis=1)).ravel()))

    def rhs(_time, voltage):
        x, y, z = voltage - LOW_MV, voltage - THRESHOLD_MV, voltage - HIGH_MV
        return -cubic_scale * x * y * z + coupling @ voltage

    def jacobian(_time, voltage):
        x, y, z = voltage - LOW_MV, voltage - THRESHOLD_MV, voltage - HIGH_MV
        return coupling - diags(cubic_scale * (x * y + x * z + y * z))

    solution = solve_ivp(
        rhs, (times[0], times[-1]), initial, method="BDF", t_eval=times,
        jac=jacobian, atol=tolerance, rtol=tolerance, max_step=0.01,
    )
    if not solution.success or not np.isfinite(solution.y).all():
        raise ValueError(f"Bistable solver failed: {solution.message}")
    return solution.y.T


def metrics(history, times, core):
    initially_low = np.flatnonzero(history[0] < THRESHOLD_MV)
    reads = history[:, initially_low] > THRESHOLD_MV
    crossings = initially_low[reads.any(axis=0)]
    mean = (history[:, core] - history[0, core]).mean(axis=1)
    peak = int(mean.argmax())
    return {
        "peakMeanMv": float(mean[peak]),
        "peakSeconds": float(times[peak]),
        "newCrossings": len(crossings),
        "crossingCells": crossings.tolist(),
        "newAboveAtEnd": int(reads[-1].sum()),
        "allAboveAtEnd": int((history[-1] > THRESHOLD_MV).sum()),
    }


def extend_replay(recording, source_digest):
    model = recording["model"]
    topology = recording["topology"]
    cells = recording["cells"]
    core = topology["coreIndices"]
    seeds = recording["seeded"]
    if len(seeds) != 42 or set(core) & set(seeds):
        raise ValueError("Expected the fixed spheroid fixture with 42 surface seeds outside its core")
    excluded = set(core) | set(seeds)
    extra = sorted((i for i in range(len(cells)) if i not in excluded),
                   key=lambda i: (cells[i]["xyz"][0], cells[i]["id"]))
    if len(seeds) + len(extra) < 258:
        raise ValueError("Too few cells outside the core for the seed-size comparison")
    graphs = {
        "full": recording["edges"],
        "layer": topology["layerLimited"]["edges"],
        "matched": topology["edgeMatched"]["edges"],
        "off": [],
    }
    times = np.asarray(recording["timeSeconds"])
    fine_times = np.linspace(0, times[-1], 1 + round(times[-1] / SAMPLE_SECONDS))
    frame_indices = np.rint(times / SAMPLE_SECONDS).astype(int)
    if not np.allclose(fine_times[frame_indices], times, rtol=0, atol=1e-8):
        raise ValueError("The fixed viewer clock must align with the numerical sampling clock")
    cubic_scale = ((model["leakS"] / model["capacitanceF"]) /
                   ((LOW_MV - THRESHOLD_MV) * (LOW_MV - HIGH_MV)))
    base_edge_rate = model["coupledS"] / model["capacitanceF"]
    configurations = [
        ("same-side", -45.0, 42, 1.0),
        ("mixed", -38.0, 42, 1.0),
    ] + [
        ("sweep", HIGH_MV, count, factor)
        for count in (42, 126, 258) for factor in (0.25, 1.0, 4.0)
    ]
    runs = []
    tighter_checks = {}
    for kind, seed_mv, count, factor in configurations:
        region = sorted(seeds + extra[:count - len(seeds)])
        initial = np.full(len(cells), LOW_MV)
        initial[region] = seed_mv
        cases = {}
        for name, edges in graphs.items():
            rate = base_edge_rate * factor
            history = simulate(initial, edges, fine_times, cubic_scale, rate)
            if history.min() < LOW_MV - 1e-6 or history.max() > HIGH_MV + 1e-6:
                raise ValueError("Numerical trajectory left the outer equilibrium range")
            report = metrics(history, fine_times, core)
            if kind == "same-side" and np.any(history >= THRESHOLD_MV):
                raise ValueError("The numerical same-side check crossed the Lean threshold")
            mixed_full = kind == "mixed" and name == "full"
            large_patch = count == 258 and factor == 1 and name in ("full", "matched")
            if mixed_full or large_patch:
                tighter = simulate(initial, edges, fine_times, cubic_scale, rate, tolerance=1e-10)
                error = float(np.max(np.abs(history - tighter)))
                tighter_report = metrics(tighter, fine_times, core)
                counts = ("crossingCells", "newAboveAtEnd", "allAboveAtEnd")
                if error > 0.001 or any(report[key] != tighter_report[key] for key in counts):
                    raise ValueError(f"{kind}, {count} seeds, {name} failed tighter solver check: {error:g} mV")
                tighter_checks[f"{kind}-{count}-{name}"] = error
            quantized = np.rint((history[frame_indices] - LOW_MV) / PRECISION_MV)
            report["voltageQ"] = b64encode(quantized.astype("<u2").tobytes()).decode("ascii")
            cases[name] = report
        runs.append({"kind": kind, "seedMv": seed_mv, "seeded": region,
                     "couplingFactor": factor, "cases": cases})
    return {
        **recording,
        "bistable": {
            "schema": "physicell-bistable-extension.v1",
            "sourceReplaySha256": source_digest,
            "proofUrl": PROOF_URL,
            "lowMv": LOW_MV,
            "thresholdMv": THRESHOLD_MV,
            "highMv": HIGH_MV,
            "precisionMv": PRECISION_MV,
            "sampleSeconds": SAMPLE_SECONDS,
            "cubicScalePerMv2Second": cubic_scale,
            "baseCouplingS": model["coupledS"],
            "baseEdgeRatePerSecond": base_edge_rate,
            "tighterSolverMaxErrorsMv": tighter_checks,
            "runs": runs,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fixed_replay", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.fixed_replay.resolve() == args.output.resolve():
        parser.error("Choose a separate output to preserve the published passive replay")
    source = args.fixed_replay.read_bytes()
    result = extend_replay(json.loads(source), sha256(source).hexdigest())
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(result, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    print(f"Saved {len(result['bistable']['runs'])} bistable runs to {args.output}")


if __name__ == "__main__":
    main()
