"""Play every recorded clip as a live stream, again and again, from its saved detections.

    python inference/replay.py --kafka 127.0.0.1:9094

Needs no graphics card. Each round is a new run, so its alerts are new too.
"""

import argparse
import threading
import time
from pathlib import Path

from confluent_kafka import KafkaException, Producer

from sentry.checkpoint import Checkpoint
from sentry.detector import SavedDetector
from sentry.telemetry import SimulatedFlight
from worker import StreamWorker


def play(name: str, args, rounds: int | None) -> None:
    producer = Producer({"bootstrap.servers": args.kafka, "enable.idempotence": True, "compression.type": "gzip"})
    checkpoint = Checkpoint(args.state / f"{name}.json")
    done = 0
    while rounds is None or done < rounds:
        checkpoint.path.unlink(missing_ok=True)
        detector = SavedDetector(args.detections / f"{name}.json", start=0, stride=args.stride)
        try:
            StreamWorker(name, args.videos / f"{name}.mp4", detector, producer, checkpoint,
                         SimulatedFlight(*args.home), stride=args.stride).run()
            done += 1
            print(f"{name}: round {done} finished")
        except (RuntimeError, OSError, ValueError, KafkaException) as error:  # one broken stream must not stop the others
            print(f"{name}: {error}")
            time.sleep(5)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--videos", type=Path, default=Path("data/videos"))
    parser.add_argument("--detections", type=Path, default=Path("data/detections"))
    parser.add_argument("--state", type=Path, default=Path("data/state/replay"))
    parser.add_argument("--kafka", default="127.0.0.1:9094")
    parser.add_argument("--stride", type=int, default=2)
    parser.add_argument("--home", type=float, nargs=2, default=(31.224, 75.773), metavar=("LAT", "LON"))
    parser.add_argument("--rounds", type=int, help="stop after this many, instead of never")
    args = parser.parse_args()
    names = sorted(p.stem for p in args.detections.glob("*.json") if (args.videos / f"{p.stem}.mp4").exists())
    if not names:
        raise SystemExit(f"no clip in {args.videos} has saved detections in {args.detections}")
    print("playing", ", ".join(names))
    threads = [threading.Thread(target=play, args=(n, args, args.rounds), daemon=True) for n in names]
    for t in threads:
        t.start()
    for t in threads:
        t.join()


if __name__ == "__main__":
    main()
