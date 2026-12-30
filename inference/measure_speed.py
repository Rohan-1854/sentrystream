"""Time one frame through the PyTorch model and the TensorRT engine, one after the other.

    python inference/measure_speed.py --out docs/speed.json

Times the whole call: preparing the picture, the model, and reading the boxes back. Nothing else should use the graphics card.
"""

import argparse
import json
import statistics
import time
from pathlib import Path

import cv2

from sentry.detector import YoloDetector


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", nargs="+", default=["data/weights/visdrone-yolo26n-best.pt", "data/weights/visdrone-yolo26n-best-1280.engine"])
    parser.add_argument("--video", default="data/videos/town-road.mp4")
    parser.add_argument("--size", type=int, default=1280)
    parser.add_argument("--frames", type=int, default=200)
    parser.add_argument("--rounds", type=int, default=3)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    capture = cv2.VideoCapture(args.video)
    images = [capture.read()[1] for _ in range(args.frames)]
    detectors = {weights: YoloDetector(weights, args.size) for weights in args.weights}
    times = {weights: [] for weights in args.weights}
    for detector in detectors.values():
        for image in images[:20]:
            detector.detect([image])
    for _ in range(args.rounds):  # taking turns, so heat affects both alike
        for weights, detector in detectors.items():
            for image in images:
                started = time.perf_counter()
                detector.detect([image])
                times[weights].append((time.perf_counter() - started) * 1000)
    result = {"size": args.size, "frames": args.frames * args.rounds, "video": Path(args.video).name, "ms_per_frame": {
        Path(w).name: {"median": round(statistics.median(t), 1), "p95": round(statistics.quantiles(t, n=20)[-1], 1)} for w, t in times.items()}}
    print(json.dumps(result, indent=1))
    if args.out:
        args.out.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
