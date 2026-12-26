"""Summarize raw Macrobenchmark runs. Only positive frame overruns count as misses."""
import json
import math
import sys
from pathlib import Path


def p95(samples):
    return sorted(samples)[math.ceil(0.95 * len(samples)) - 1]


def report(path):
    result = json.loads(Path(path).read_text(encoding="utf8"))
    print("Device", result.get("context", {}).get("build", {}).get("model", "unknown"))
    for journey in result["benchmarks"]:
        name = journey["name"]
        timings = journey.get("metrics", {}).get("timeToFullDisplayMs", {}).get("runs", [])
        frames = journey.get("sampledMetrics", {}).get("frameOverrunMs", {}).get("runs", [])
        if timings:
            print(f"{name}  n={len(timings)}  fully drawn p95 {p95(timings):.1f} ms")
        if frames:
            all_frames = [duration for run in frames for duration in run]
            missed = sum(t > 0 for t in all_frames)
            if all_frames:
                print(f"{name}  runs={len(frames)}  {missed}/{len(all_frames)} late  "
                      f"{100 * (1 - missed/len(all_frames)):.2f}% on time  "
                      f"overrun p95 {p95(all_frames):.1f} ms")
        if not timings and not frames:
            print(name, "has no fully drawn or frame overrun samples")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Pass one benchmarkData.json file")
    report(sys.argv[1])
