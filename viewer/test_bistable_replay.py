import unittest

import numpy as np

from generate_bistable import THRESHOLD_MV, metrics, simulate


class BistableReplayTests(unittest.TestCase):
    def test_isolated_equilibria_and_recovery(self):
        times = np.linspace(0, 0.8, 41)
        history = simulate([-65, -45, -20], [], times, 0.002, 75)
        np.testing.assert_allclose(history[:, [0, 2]], np.tile([-65, -20], (len(times), 1)))
        self.assertTrue(np.all(history[:, 1] < THRESHOLD_MV))
        self.assertLess(history[-1, 1], history[0, 1])

    def test_passive_link_moves_both_cells_without_leaving_same_side(self):
        times = np.linspace(0, 0.8, 41)
        history = simulate([-65, -45], [[0, 1]], times, 0.002, 75)
        self.assertGreater(history[1, 0], -65)
        self.assertLess(history[1, 1], -45)
        self.assertTrue(np.all(history < THRESHOLD_MV))
        self.assertGreater(metrics(history, times, [0])["peakMeanMv"], 0)

    def test_recruited_cells_exclude_initial_seeds_and_count_retention(self):
        history = np.array([[-20, -65, -65], [-45, -39, -40], [-50, -42, -41]])
        result = metrics(history, np.array([0, 0.1, 0.2]), [1, 2])
        self.assertEqual(result["newCrossings"], 2)
        self.assertEqual(result["crossingCells"], [1, 2])
        self.assertEqual(result["newAboveAtEnd"], 1)
        self.assertEqual(result["peakMeanMv"], 25.5)
        self.assertEqual(result["peakSeconds"], 0.1)


if __name__ == "__main__":
    unittest.main()
