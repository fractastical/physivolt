import unittest

from generate_division import build_division


FIXTURE = {
    "kind": "physicell-migration-replay",
    "source": {},
    "frames": [
        {"minute": 60, "cells": [[165, 0, 0, 0, 1, 7], [170, 1.8, 0, 0, 1, 7]]},
        {"minute": 75, "cells": [
            [165, 0, 0, 0, 1, 7], [170, 1.8, 0, 0, 1, 7],
            [326, -3.4, 0, 0, 1, 7], [327, -4.8, 0, 0, 1, 7],
        ]},
    ],
    "divisions": [{"minute": 66, "parent": 165, "child": 326}],
}


class DivisionReplayTests(unittest.TestCase):
    def test_voltage_continues_through_split_and_daughters_diverge(self):
        replay = build_division(FIXTURE, 326)
        before, after = replay["before"], replay["after"]
        before_ids = [cell["id"] for cell in before["cells"]]
        after_ids = [cell["id"] for cell in after["cells"]]
        parent = before["voltageMv"][-1][before_ids.index(165)]
        for id in before_ids:
            self.assertEqual(before["voltageMv"][-1][before_ids.index(id)], after["voltageMv"][0][after_ids.index(id)])
        self.assertEqual(after["voltageMv"][0][after_ids.index(326)], parent)
        self.assertGreater(after["voltageMv"][20][after_ids.index(326)],
                           after["voltageMv"][20][after_ids.index(165)])
        self.assertEqual(before["timeMs"][-1], 0)
        self.assertEqual(after["timeMs"][0], 0)

    def test_graph_uses_bracketing_snapshots_without_absorbing_later_births(self):
        replay = build_division(FIXTURE, 326)
        self.assertEqual(replay["division"], FIXTURE["divisions"][0])
        self.assertEqual(replay["before"]["snapshotMinute"], 60)
        self.assertEqual(replay["after"]["snapshotMinute"], 75)
        self.assertEqual(replay["after"]["edges"], [[165, 170]])
        self.assertNotIn(327, [cell["id"] for cell in replay["after"]["cells"]])
        self.assertEqual(replay["after"]["excludedLaterBirths"], 1)

    def test_requires_a_logged_division_bracketed_by_saved_geometry(self):
        with self.assertRaisesRegex(ValueError, "logged division"):
            build_division(FIXTURE, 900)
        early = {**FIXTURE, "divisions": [{"minute": 60, "parent": 165, "child": 326}]}
        with self.assertRaisesRegex(ValueError, "bracketing"):
            build_division(early, 326)


if __name__ == "__main__":
    unittest.main()
