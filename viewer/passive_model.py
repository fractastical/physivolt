"""Passive RC model and geometric contacts shared by the spheroid replays."""

import numpy as np
from scipy.sparse import coo_matrix, diags, eye
from scipy.sparse.linalg import expm_multiply
from scipy.spatial import cKDTree


REST_MV = -70.0
START_MV = -38.0
CAPACITANCE = 1e-11
LEAK_S = 2e-11
COUPLED_S = 7.5e-10
CONTACT_FACTOR = 1.06


def candidate_edges(positions, radii):
    pairs = cKDTree(positions).query_pairs(2 * radii.max() * CONTACT_FACTOR, output_type="ndarray")
    distances = np.linalg.norm(positions[pairs[:, 0]] - positions[pairs[:, 1]], axis=1)
    pairs = pairs[distances <= radii[pairs].sum(axis=1) * CONTACT_FACTOR]
    return pairs[np.lexsort((pairs[:, 1], pairs[:, 0]))]


def passive_operator(size, pairs):
    row = pairs.T.flatten()
    column = pairs[:, ::-1].T.flatten()
    adjacency = coo_matrix((np.ones(len(row)), (row, column)), shape=(size, size)).tocsr()
    degree = diags(np.asarray(adjacency.sum(axis=1)).ravel())
    return ((adjacency - degree) * COUPLED_S - eye(size) * LEAK_S) / CAPACITANCE


def passive_reference(initial, pairs, times):
    """Evaluate the passive RC model with a sparse matrix exponential."""
    return REST_MV + expm_multiply(
        passive_operator(len(initial), pairs), initial - REST_MV, start=0, stop=float(times[-1]), num=len(times)
    )
