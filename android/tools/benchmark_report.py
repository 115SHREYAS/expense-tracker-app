"""Summarize Macrobenchmark JSON and independently measured Perfetto feedback."""
import argparse
import json
import math
from pathlib import Path

FRAME_JOURNEYS = {"scrollActivity", "scrollInbox", "alertsDuringScroll", "burstKeepsAnchor",
                  "openSplit", "changePeriod", "quickEntry", "switchTab", "add", "confirm", "search"}
INPUT_JOURNEYS = {"switchTab", "add", "confirm", "search"}


def p95(samples):
    return sorted(samples)[math.ceil(0.95 * len(samples)) - 1]


def valid(samples):
    return isinstance(samples, list) and bool(samples) and all(
        type(value) in (float, int) and math.isfinite(value) for value in samples)


def evaluate(result, feedback):
    """Return unmet numeric checks. Device identity and trace review are independent gates."""
    issues = []
    remaining = FRAME_JOURNEYS | {"cachedOverview"}
    for journey in result["benchmarks"]:
        name = journey["name"]
        if name not in remaining:
            issues.append(f"{name} unexpected or repeated journey")
            continue
        remaining.remove(name)
        if name == "cachedOverview":
            times = journey.get("metrics", {}).get("timeToFullDisplayMs", {}).get("runs", [])
            if not valid(times) or min(times) <= 0 or len(times) < 30:
                issues.append("Need 30 valid cold starts to fully drawn")
                continue
            print(f"{name}  n={len(times)}  fully drawn p95 {p95(times):.1f} ms")
            if p95(times) > 1500:
                issues.append("Cold startup exceeds 1500 ms at p95")
            continue
        runs = journey.get("sampledMetrics", {}).get("frameOverrunMs", {}).get("runs", [])
        if not runs or not all(valid(run) for run in runs):
            issues.append(f"{name} missing or invalid frame samples")
            continue
        frames = [value for run in runs for value in run]
        late = sum(t > 0 for t in frames)
        print(f"{name}  runs={len(runs)}  {late}/{len(frames)} late  "
              f"{100 * (1 - late/len(frames)):.2f}% on time  overrun p95 {p95(frames):.1f} ms")
        if len(runs) < 10 or late * 100 > len(frames):
            issues.append(f"{name} needs 10 runs and at least 99% on-time frames")
    issues.extend("Missing " + name for name in sorted(remaining))
    for name in sorted(INPUT_JOURNEYS):
        times = feedback.get(name, [])
        if not valid(times) or min(times) <= 0 or len(times) < 10:
            issues.append(f"{name} needs 10 verified Perfetto feedback samples")
            continue
        print(f"{name}  n={len(times)}  input to feedback p95 {p95(times):.1f} ms")
        if p95(times) > 100:
            issues.append(f"{name} feedback exceeds 100 ms at p95")
    return issues


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--feedback", type=Path, help="JSON of input-to-visible-frame durations in ms")
    parser.add_argument("--check", action="store_true", help="Exit nonzero on incomplete or missed targets")
    args = parser.parse_args()
    result = json.loads(args.data.read_text(encoding="utf8"))
    feedback = json.loads(args.feedback.read_text(encoding="utf8")) if args.feedback else {}
    print("Device", result.get("context", {}).get("build", {}).get("model", "unknown"))
    issues = evaluate(result, feedback)
    for issue in issues:
        print("OPEN", issue)
    print("Numeric checks only. Verify physical hardware, refresh rate, sync mode and traces separately.")
    if args.check and issues:
        raise SystemExit(1)
