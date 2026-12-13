"""FitzHugh–Nagumo excitation and recovery on the captured contact graphs."""

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq
from scipy.sparse import bmat, diags, eye

from passive_model import CAPACITANCE, CONTACT_FACTOR, COUPLED_S, LEAK_S, REST_MV, passive_operator


ACTIVATION_SECONDS = 0.006
RECOVERY_RATE = 0.007
RECOVERY_OFFSET = 0.7
RECOVERY_SLOPE = 0.8
SOURCE_DRIVE = 1.15
MV_PER_UNIT = 7.0
SAMPLE_MS = 8.0


def fast_term(voltage):
    return voltage - voltage**3 / 3


REST_X = brentq(lambda x: fast_term(x) - (x + RECOVERY_OFFSET) / RECOVERY_SLOPE, -2, 0)
REST_W = (REST_X + RECOVERY_OFFSET) / RECOVERY_SLOPE


def replay_oscillator(frames, segments, source, parent, child, coupled):
    """Solve both state variables on the full graph and export the visible cells."""
    state_by_id = {}
    for (ms, _, ids, pairs, _), segment in zip(frames, segments, strict=True):
        size = len(ids)
        identity = eye(size, format="csc")
        # Remove the passive leak. The local excitation and recovery terms supply the membrane dynamics.
        junctions = passive_operator(size, pairs) + identity * (LEAK_S / CAPACITANCE)
        if not coupled:
            junctions = junctions * 0.0
        if ms == 0:
            state_by_id[child] = state_by_id[parent]
        initial = np.array([state_by_id.get(id, (REST_X, REST_W)) for id in ids]).T.ravel()
        drive = np.zeros(size)
        drive[ids.index(source)] = SOURCE_DRIVE
        recovery = RECOVERY_RATE / ACTIVATION_SECONDS

        def rhs(_, state):
            x, w = state[:size], state[size:]
            return np.concatenate(((fast_term(x) - w + drive) / ACTIVATION_SECONDS + junctions @ x,
                                   recovery * (x + RECOVERY_OFFSET - RECOVERY_SLOPE * w)))

        def jac(_, state):
            activation = diags((1 - state[:size]**2) / ACTIVATION_SECONDS)
            return bmat([[junctions + activation, -identity / ACTIVATION_SECONDS],
                         [recovery * identity, -recovery * RECOVERY_SLOPE * identity]], format="csc")

        stamps = segment["oscillatorTimesMs"]
        end = (stamps[-1] - ms) / 1000
        solved = solve_ivp(rhs, (0, end), initial, t_eval=(np.array(stamps) - ms) / 1000,
                           method="BDF", jac=jac, rtol=2e-6, atol=1e-8)
        if not solved.success:
            raise RuntimeError(solved.message)
        state_by_id = dict(zip(ids, zip(solved.y[:size, -1], solved.y[size:, -1])))
        indices = {id: i for i, id in enumerate(ids)}
        visible = [indices[cell["id"]] for cell in segment["cells"]]
        key = "oscillatorMv" if coupled else "uncoupledOscillatorMv"
        segment[key] = np.round(REST_MV + MV_PER_UNIT * (solved.y[visible].T - REST_X), 6).tolist()


def add_oscillator_runs(frames, segments, source, parent, child):
    for segment in segments:
        start, stop = segment["startMs"], segment["endMs"]
        segment["oscillatorTimesMs"] = np.linspace(start, stop, int(np.ceil((stop - start) / SAMPLE_MS)) + 1).tolist()
    active_frames = [frame for frame, next_frame in zip(frames, frames[1:]) if frame[0] != next_frame[0]]
    for coupled in (True, False):
        replay_oscillator(active_frames, segments, source, parent, child, coupled)
    return {"sourceId": source, "couplingNs": COUPLED_S * 1e9, "sampleMs": SAMPLE_MS,
            "contactFactor": CONTACT_FACTOR, "capacitancePf": CAPACITANCE * 1e12, "leakNs": LEAK_S * 1e9,
            "restX": REST_X,
            "activationMs": ACTIVATION_SECONDS * 1000, "recoveryRate": RECOVERY_RATE,
            "recoveryOffset": RECOVERY_OFFSET, "recoverySlope": RECOVERY_SLOPE,
            "sourceDrive": SOURCE_DRIVE, "mvPerUnit": MV_PER_UNIT}
