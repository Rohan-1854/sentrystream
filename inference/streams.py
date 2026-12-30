"""Analyse several video streams live, sharing one model.

    python inference/streams.py --streams 1 2 4 --frames 240      # measure
    python inference/streams.py --clips kerala-road punjab-road     # just run them

A stream keeps up when its lag stays small and steady. If the laptop is too slow the
lag grows with every frame, so the last lag matters more than the average.
"""

import argparse
import json
import statistics
import threading
import time
from pathlib import Path

import numpy as np
from confluent_kafka import Producer

from sentry.checkpoint import Checkpoint
from sentry.detector import BatchingDetector, YoloDetector
from sentry.telemetry import SimulatedFlight
from worker import StreamWorker

HOME = (31.224, 75.773)


def run(jobs: list[tuple[str, Path]], detector: BatchingDetector, kafka: str, frames: int | None,
        stride: int) -> dict:
    """Run every (stream name, video) at once and report how well they kept up."""
    errors: list[BaseException] = []
    handled: list[int] = []
    workers = []
    for stream, video in jobs:
        producer = Producer({"bootstrap.servers": kafka, "enable.idempotence": True, "compression.type": "gzip"})
        checkpoint = Checkpoint(Path("data/state") / f"{stream}.json")
        checkpoint.path.unlink(missing_ok=True)
        workers.append(StreamWorker(stream, video, detector, producer, checkpoint, SimulatedFlight(*HOME),
                                    limit=frames, stride=stride))

    def work(worker: StreamWorker) -> None:
        try:
            handled.append(worker.run())
        except Exception as error:  # noqa: BLE001 - reported after every stream has stopped
            errors.append(error)

    detector.batches.clear()
    threads = [threading.Thread(target=work, args=(w,)) for w in workers]
    started = time.monotonic()
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    seconds = time.monotonic() - started
    if errors:
        raise errors[0]
    lags = sorted(lag for w in workers for lag in w.lags)
    return {
        "streams": len(jobs), "frames": sum(handled), "fps_total": round(sum(handled) / seconds, 1),
        "lag_ms_median": round(1000 * statistics.median(lags)), "lag_ms_p95": round(1000 * lags[int(0.95 * len(lags))]),
        "lag_ms_at_end": round(1000 * max(statistics.median(w.lags[-24:]) for w in workers)),
        "average_batch": round(statistics.mean(detector.batches), 2),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clips", nargs="+", default=["kerala-road", "punjab-road", "lake-highway", "bengaluru-jam"])
    parser.add_argument("--streams", nargs="+", type=int, help="measure with this many streams at once")
    parser.add_argument("--frames", type=int, help="stop each stream after this many frames")
    parser.add_argument("--stride", type=int, default=2, help="analyse every n-th frame")
    parser.add_argument("--weights", default="data/weights/visdrone-yolo26n-best.pt")
    parser.add_argument("--size", type=int, default=1280)
    parser.add_argument("--coarse", type=int, default=448, help="size of the extra look for large objects, 0 for none")
    parser.add_argument("--kafka", default="127.0.0.1:9094")
    parser.add_argument("--out", type=Path, help="add the measurements to this JSON file")
    args = parser.parse_args()
    videos = [(clip, Path("data/videos") / f"{clip}.mp4") for clip in args.clips]
    detector = BatchingDetector(YoloDetector(args.weights, args.size, confidence=0.1, coarse=args.coarse))
    for count in (1, 2, 4):  # the first batches are slow, and CUDA warms up per thread
        for _ in range(3):
            detector.detect([np.zeros((720, 1280, 3), np.uint8)] * count)
    if not args.streams:
        print(json.dumps(run(videos, detector, args.kafka, args.frames, args.stride)))
        return
    for count in args.streams:
        jobs = [(f"bench-{i}", videos[i % len(videos)][1]) for i in range(count)]
        result = {"size": args.size, "coarse": args.coarse, "stride": args.stride, "model": Path(args.weights).name, **run(jobs, detector, args.kafka, args.frames, args.stride)}
        print("RESULT", json.dumps(result), flush=True)
        if args.out:
            rows = json.loads(args.out.read_text(encoding="utf-8")) if args.out.exists() else []
            args.out.write_text(json.dumps([*rows, result], indent=2) + "\n", encoding="utf-8")
    for i in range(max(args.streams)):
        (Path("data/state") / f"bench-{i}.json").unlink(missing_ok=True)


if __name__ == "__main__":
    main()
