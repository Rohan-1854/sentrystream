"""Compare tracker settings on saved detections.

There are no hand-made track labels for these clips, so these numbers are only hints.
Fewer ids can also mean two objects were wrongly joined, so `jumps` counts the times a
track moved further in one frame than its own size plus the typical motion.

    python inference/compare_trackers.py --frames 300 --only "plain overlap" chosen
"""

import argparse
import json
import time
from collections import defaultdict
from pathlib import Path
from statistics import median

import numpy as np

from sentry.tracker import VISDRONE_GROUPS, Detection, IouTracker, center

VARIANTS = {
    "plain overlap": {"grow": 0.0, "min_overlap": 0.2, "max_missed": 15, "sure": 0.25, "groups": None, "double": 1.01, "drop_unsure": True},
    "+ class groups": {"grow": 0.0, "min_overlap": 0.2, "max_missed": 15, "sure": 0.25, "double": 1.01, "drop_unsure": True},
    "+ unsure boxes": {"grow": 0.0, "min_overlap": 0.2, "max_missed": 15, "sure": 0.25, "double": 1.01},
    "+ larger boxes": {"grow": 0.3, "min_overlap": 0.15, "max_missed": 15, "sure": 0.25, "double": 1.01},
    "+ longer memory": {"grow": 0.3, "sure": 0.25, "double": 1.01},
    "0.35, with doubles": {"sure": 0.35, "grow": 0.15, "double": 1.01},
    "chosen": {},
}


def run(frames: list, options: dict) -> dict:
    options = {"groups": VISDRONE_GROUPS, **options}
    drop = options.pop("drop_unsure", False)
    tracker = IouTracker(**options)
    lives: dict[int, int] = defaultdict(int)
    last: dict[int, tuple] = {}
    shown = jumps = 0
    started = time.perf_counter()
    for rows in frames:
        found = [Detection(tuple(r[:4]), r[4], r[5]) for r in rows if not drop or r[5] >= tracker.sure]
        tracks = tracker.update(found)
        shown += len(tracks)
        moves = {}
        for t in tracks:
            lives[t.id] += 1
            if t.id in last and last[t.id][1] == 0:
                (x0, y0), (x1, y1) = last[t.id][0], center(t.box)
                moves[t.id] = (x1 - x0, y1 - y0, max(t.box[2] - t.box[0], t.box[3] - t.box[1]))
        if moves:
            dx, dy = median(m[0] for m in moves.values()), median(m[1] for m in moves.values())
            jumps += sum(np.hypot(x - dx, y - dy) > size for x, y, size in moves.values())
        seen = {t.id: (center(t.box), 0) for t in tracks}
        last = {**{k: (v[0], v[1] + 1) for k, v in last.items() if k not in seen}, **seen}
    seconds = time.perf_counter() - started
    return {
        "per frame": shown / len(frames), "ids": len(lives), "median life": median(lives.values()) if lives else 0,
        "under 1s": sum(v < 24 for v in lives.values()), "jumps": jumps, "ms": 1000 * seconds / len(frames),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--frames", type=int, help="use only the first frames of each video")
    parser.add_argument("--stride", type=int, default=1, help="use every n-th frame")
    parser.add_argument("--only", nargs="+", choices=VARIANTS, default=list(VARIANTS))
    args = parser.parse_args()
    for path in sorted(Path("data/detections").glob("*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        frames = data["frames"][: args.frames][:: args.stride]
        print(f"\n{path.stem} ({len(frames)} frames)", flush=True)
        for name in args.only:
            r = run(frames, dict(VARIANTS[name]))
            print(f"  {name:20}", "  ".join(f"{k} {v:.1f}" if isinstance(v, float) else f"{k} {v}" for k, v in r.items()), flush=True)
