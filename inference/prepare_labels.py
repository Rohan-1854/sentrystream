"""Pick frames from the demo videos and pre-label them, ready for a person to correct.

    python inference/prepare_labels.py

Writes data/labelling/images, data/labelling/labels (YOLO format) and labels.txt.
Frames are spread evenly, because neighbouring frames are almost identical. Existing
labels are never overwritten, so hand corrections are safe.
"""

import argparse
import json
from pathlib import Path

import cv2

from sentry.tracker import Detection, IouTracker

# Crowded clips get fewer frames. The roundabout is left out: about 240 boxes per frame.
FRAMES = {"crossing": 75, "busy-intersection": 55, "intersection": 20}
SURE = 0.3


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("data/labelling"))
    parser.add_argument("--clips", nargs="+", choices=FRAMES, default=list(FRAMES))
    args = parser.parse_args()
    out = args.out
    if any((out / "labels").glob("*.txt")):
        raise SystemExit(f"{out} already has labels; move them away first")
    for name in ("images", "labels"):
        (out / name).mkdir(parents=True, exist_ok=True)
    clean = IouTracker(groups={3: 3, 4: 3})
    for clip in args.clips:
        count = FRAMES[clip]
        data = json.loads(Path(f"data/detections/{clip}.json").read_text(encoding="utf-8"))
        total = len(data["frames"])
        wanted = {round((i + 0.5) * total / count) for i in range(count)}
        capture = cv2.VideoCapture(f"data/videos/{clip}.mp4")
        boxes = 0
        for index, rows in enumerate(data["frames"]):
            ok, image = capture.read()
            if not ok:
                break
            if index not in wanted:
                continue
            height, width = image.shape[:2]
            found = clean._without_doubles([Detection(tuple(r[:4]), r[4], r[5]) for r in rows if r[5] >= SURE])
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
    names = data["names"]
    (out / "labels.txt").write_text("\n".join(names[k] for k in sorted(names, key=int)) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
