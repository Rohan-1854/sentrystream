"""Pick frames from the demo videos and pre-label them, ready for a person to correct.

    python inference/prepare_labels.py

Writes data/labelling-india/images and data/labelling-india/labels (YOLO format, with labels.txt).
Frames are spread evenly, because neighbouring frames are almost identical. Existing
labels are never overwritten, so hand corrections are safe.

With several --detections folders the boxes of all models are merged, so the starting
labels do not favour one of the models being compared. The last folder names the class.
"""

import argparse
import json
from pathlib import Path

import cv2

from sentry.classes import NAMES, join_riders
from sentry.tracker import VISDRONE_GROUPS, Detection, IouTracker, overlaps

# Crowded clips get fewer frames: one town-road frame holds about 150 objects.
FRAMES = {"kerala-road": 8, "lake-highway": 6, "punjab-road": 3, "bengaluru-jam": 3, "town-road": 1}
SURE = 0.3


def merge(first: list[Detection], second: list[Detection]) -> list[Detection]:
    """Every object either list found, once. Where both found it, the second list wins."""
    if not first or not second:
        return first + second
    shared = overlaps([d.box for d in first], [d.box for d in second])
    return second + [d for d, row in zip(first, shared, strict=True) if row.max() < 0.45]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("data/labelling-india"))
    parser.add_argument("--clips", nargs="+", choices=FRAMES, default=list(FRAMES))
    parser.add_argument("--detections", nargs="+", type=Path, default=[Path("data/detections")])
    args = parser.parse_args()
    out = args.out
    if any((out / "labels").glob("*.txt")):
        raise SystemExit(f"{out} already has labels; move them away first")
    for name in ("images", "labels"):
        (out / name).mkdir(parents=True, exist_ok=True)
    clean = IouTracker(groups=VISDRONE_GROUPS)
    for clip in args.clips:
        count = FRAMES[clip]
        models = [json.loads((folder / f"{clip}.json").read_text(encoding="utf-8"))["frames"] for folder in args.detections]
        total = len(models[0])
        wanted = {round((i + 0.5) * total / count) for i in range(count)}
        capture = cv2.VideoCapture(f"data/videos/{clip}.mp4")
        boxes = 0
        for index in range(total):
            ok, image = capture.read()
            if not ok:
                break
            if index not in wanted:
                continue
            height, width = image.shape[:2]
            found: list[Detection] = []
            for frames in models:
                rows = [Detection(tuple(r[:4]), r[4], r[5]) for r in frames[index] if r[5] >= SURE]
                found = merge(found, join_riders(clean._without_doubles(rows)))
            lines = []
            for d in found:
                x1, y1, x2, y2 = d.box
                lines.append(f"{d.cls} {(x1 + x2) / 2 / width:.6f} {(y1 + y2) / 2 / height:.6f} "
                             f"{(x2 - x1) / width:.6f} {(y2 - y1) / height:.6f}")
            stem = f"{clip}_{index:05d}"
            cv2.imwrite(str(out / "images" / f"{stem}.jpg"), image, [cv2.IMWRITE_JPEG_QUALITY, 95])
            (out / "labels" / f"{stem}.txt").write_text("".join(line + "\n" for line in lines), encoding="utf-8")
            boxes += len(lines)
        capture.release()
        print(f"{clip}: {len(wanted)} frames, {boxes} boxes to check")
    (out / "labels" / "labels.txt").write_text("\n".join(NAMES.values()) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
