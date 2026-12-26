import contextlib
import io
import unittest
from benchmark_report import evaluate, FRAME_JOURNEYS, INPUT_JOURNEYS


class MeasurementTest(unittest.TestCase):
    def setUp(self):
        self.times = [1500] * 30
        self.runs = [[0] * 10 for _ in range(10)]
        self.runs[0][0] = 1
        self.start = {"name": "cachedOverview", "metrics": {"timeToFullDisplayMs": {"runs": self.times}}}
        self.frames = [{"name": name, "sampledMetrics": {"frameOverrunMs": {"runs": self.runs}}}
                       for name in FRAME_JOURNEYS]
        self.feedback = {name: [100] * 10 for name in INPUT_JOURNEYS}

    def issues(self):
        with contextlib.redirect_stdout(io.StringIO()):
            return evaluate({"benchmarks": [self.start] + self.frames}, self.feedback)

    def test_exact_limits_and_nearest_rank(self):
        self.times[-1] = 2000
        self.assertFalse(self.issues())
        self.times[-2] = 1500.01
        self.feedback["add"][0] += .01
        self.assertEqual(len(self.issues()), 2)

    def test_dry_runs_missing_and_nonfinite_data_do_not_pass(self):
        self.feedback["confirm"][0] = float("nan")
        self.frames.pop()
        self.times.pop()
        self.assertEqual(len(self.issues()), 3)
        self.runs.pop()
        self.assertEqual(len(self.issues()), len(FRAME_JOURNEYS) + 2)

    def test_positive_overruns_are_counted_per_journey(self):
        self.frames[0]["sampledMetrics"]["frameOverrunMs"]["runs"] = [[-1, 0, 1]] * 10
        self.assertEqual(len(self.issues()), 1)
        self.assertIn(self.frames[0]["name"], self.issues()[0])


if __name__ == "__main__":
    unittest.main()
