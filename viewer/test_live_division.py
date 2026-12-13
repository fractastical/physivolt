import unittest
import numpy as np

from generate_live_division import build_live_division


CAPTURE = b"""FRAME sample 65.95
1 0 0 0 1
3 1.8 0 0 1
FRAME before 66
1 0 0 0 1
3 1.8 0 0 1
FRAME after 66
1 -1.5 0 0 1
2 0.8 0 0 1
3 1.8 0 0 1
FRAME sample 66.05
1 -1.6 0 0 1
2 0.9 0 0 1
3 1.8 0 0 1
"""


class LiveDivisionTests(unittest.TestCase):
    def test_driven_solve_preserves_survivors_and_copies_parent_at_recorded_split(self):
        run = build_live_division(CAPTURE, parent=1, child=2, drive=3, current_pa=0.1)
        before, after = run["segments"]
        self.assertEqual((before["endMs"], after["startMs"]), (0, 0))
        p, neighbor = before["voltageMv"][-1]
        self.assertEqual(after["voltageMv"][0], [p, p, neighbor])
        self.assertEqual(after["edges"], [(2, 3)])
        self.assertGreater(after["voltageMv"][-1][1], after["voltageMv"][-1][0])
        self.assertEqual(after["cells"][0]["nextXyz"], [-1.6, 0, 0])

    def test_oscillator_state_crosses_division_and_coupling_controls_spread(self):
        passive = build_live_division(CAPTURE, parent=1, child=2, drive=3, current_pa=0.1)
        run = build_live_division(CAPTURE, parent=1, child=2, drive=3, current_pa=0.1, oscillator=True)
        before, after = run["segments"]
        for observed, expected in zip(run["segments"], passive["segments"]):
            self.assertEqual(observed["voltageMv"], expected["voltageMv"])
            self.assertEqual(observed["cells"], expected["cells"])
            self.assertEqual(observed["edges"], expected["edges"])
            self.assertEqual(observed["oscillatorTimesMs"][0], observed["startMs"])
            self.assertEqual(observed["oscillatorTimesMs"][-1], observed["endMs"])
        for key in ("oscillatorMv", "uncoupledOscillatorMv"):
            parent, source = before[key][-1]
            self.assertEqual(after[key][0], [parent, parent, source])
        coupled = np.array(before["oscillatorMv"])
        uncoupled = np.array(before["uncoupledOscillatorMv"])
        self.assertGreater(np.ptp(coupled[:, 0]), 5)
        self.assertGreater(np.ptp(uncoupled[:, 1]), 5)
        self.assertLess(np.ptp(uncoupled[:, 0]), 1e-4)
        self.assertLess(np.ptp(np.array(after["uncoupledOscillatorMv"])[:, 1]), 1e-4)


if __name__ == "__main__":
    unittest.main()
