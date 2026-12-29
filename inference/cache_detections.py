"""Save every detection for each video, so trackers can be compared without a GPU.

    python inference/cache_detections.py --weights runs/visdrone-yolo26n/weights/best.pt

Low-confidence boxes are kept on purpose: a good tracker can use them to follow an
object through a moment when the model is unsure.
"""

import argparse
import json
import time
from pathlib import Path

import cv2

from sentry.detector import YoloDetector


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", required=True)
    parser.add_argument("--videos", type=Path, default=Path("data/videos"))
    parser.add_argument("--out", type=Path, default=Path("data/detections"))
    parser.add_argument("--clips", nargs="+", help="only these videos, by name")
    parser.add_argument("--size", type=int, default=1280)
    parser.add_argument("--confidence", type=float, default=0.1)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    detector = YoloDetector(args.weights, args.size, confidence=args.confidence)
    for path in sorted(args.videos.glob("*.mp4")):
        if args.clips and path.stem not in args.clips:
            continue
        capture = cv2.VideoCapture(str(path))
        frames, started = [], time.monotonic()
        while True:
            ok, image = capture.read()
            if not ok:
                break
            found = detector.detect([image])[0]
            frames.append([[*(round(v, 1) for v in d.box), d.cls, round(d.confidence, 3)] for d in found])
        capture.release()
        body = {"weights": args.weights, "size": args.size, "names": detector.names, "frames": frames}
        (args.out / f"{path.stem}.json").write_text(json.dumps(body), encoding="utf-8")
        print(f"{path.stem}: {len(frames)} frames in {time.monotonic() - started:.0f}s")


if __name__ == "__main__":
    main()
