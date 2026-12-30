"""Score saved detections against the frames a person labelled in our own drone clips.

    python inference/score_clips.py --detections data/detections data/detections-india

These frames are never used for training. The starting boxes came from both models being
compared and a person corrected them, so scores flatter both models; compare them with each
other, not with scores on other data. Needs no GPU.
"""

import argparse
import json
from collections import defaultdict
from pathlib import Path

import numpy as np

from sentry.classes import NAMES, join_riders
from sentry.tracker import VISDRONE_GROUPS, Detection, IouTracker, overlaps

EXTRA = {13: 9}  # "scooter", added by hand while labelling; tractors and diggers are left out
WIDTH, HEIGHT = 1280, 720  # all five clips


def average_precision(hits: list[tuple[float, bool]], total: int) -> float:
    if not hits:
        return 0.0
    good = np.array([hit for _, hit in sorted(hits, reverse=True)])
    precision = good.cumsum() / np.arange(1, len(good) + 1)
    recall = good.cumsum() / total
    best = np.maximum.accumulate(precision[::-1])[::-1]
    return float(np.interp(np.linspace(0, 1, 101), np.r_[0, recall, min(recall[-1] + 1e-6, 1), 1], np.r_[1, best, 0, 0]).mean())


def score(folder: Path, labels: Path, sure: float) -> dict:
    hits, totals = defaultdict(list), defaultdict(int)
    clean = IouTracker(groups=VISDRONE_GROUPS)
    clips = defaultdict(lambda: [0, 0, 0])  # objects, found by any name, wrong boxes
    cache = {}
    for path in sorted(labels.glob("*_*.txt")):
        clip, index = path.stem.rsplit("_", 1)
        if clip not in cache:
            cache[clip] = json.loads((folder / f"{clip}.json").read_text(encoding="utf-8"))["frames"]
        truth = []
        for line in path.read_text().splitlines():
            cls, x, y, w, h = map(float, line.split())
            cls = EXTRA.get(int(cls), int(cls))
            if cls in NAMES:
                truth.append((cls, ((x - w / 2) * WIDTH, (y - h / 2) * HEIGHT, (x + w / 2) * WIDTH, (y + h / 2) * HEIGHT)))
                totals[cls] += 1
        rows = [Detection(tuple(r[:4]), r[4], r[5]) for r in cache[clip][int(index)]]
        found = sorted(join_riders(clean._without_doubles(rows)), key=lambda d: -d.confidence)
        shared = overlaps([d.box for d in found], [box for _, box in truth])
        used, used_any = set(), set()
        for d, row in zip(found, shared, strict=True):
            free = [i for i in range(len(truth)) if row[i] >= 0.5 and truth[i][0] == d.cls and i not in used]
            hits[d.cls].append((d.confidence, bool(free)))
            if free:
                used.add(max(free, key=lambda i: row[i]))
            if d.confidence >= sure:
                free = [i for i in range(len(truth)) if row[i] >= 0.5 and i not in used_any]
                if free:
                    used_any.add(max(free, key=lambda i: row[i]))
                else:
                    clips[clip][2] += 1
        clips[clip][0] += len(truth)
        clips[clip][1] += len(used_any)
    by_class = {NAMES[c]: {"objects": n, "ap50": round(average_precision(hits[c], n), 3)} for c, n in sorted(totals.items())}
    common = [v["ap50"] for v in by_class.values() if v["objects"] >= 10]
    return {"map50_common_classes": round(sum(common) / len(common), 3), "by_class": by_class,
            "clips": {c: {"objects": n, "found": f, "wrong": w} for c, (n, f, w) in clips.items()}}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--detections", nargs="+", type=Path, required=True)
    parser.add_argument("--labels", type=Path, default=Path("data/labelled-final"))
    parser.add_argument("--sure", type=float, default=0.3, help="confidence used for the per-clip counts")
    args = parser.parse_args()
    for folder in args.detections:
        print(folder.name, json.dumps(score(folder, args.labels, args.sure), indent=1))
