"""Analyse one video stream and publish its tracks to Kafka.

    python inference/worker.py --stream drone-1 --video data/videos/a.mp4 --weights runs/visdrone-yolo26n/weights/best.pt

Order matters for crash safety: publish, wait for Kafka to confirm, then save the
checkpoint. After a crash some frames are sent twice, never skipped. Consumers drop
repeats using (run, frame).
"""

import argparse
import json
import time
import uuid
from dataclasses import asdict
from pathlib import Path

import cv2
from confluent_kafka import Producer

from sentry.checkpoint import Checkpoint
from sentry.detector import Detector, SavedDetector, YoloDetector
from sentry.telemetry import SimulatedFlight, locate
from sentry.tracker import VISDRONE_GROUPS, IouTracker


def message(stream, run, frame, fps, size, telemetry, tracks, names) -> dict:
    width, height = size
    items = []
    for t in tracks:
        x1, y1, x2, y2 = t.box
        lat, lon = locate((x1 + x2) / 2, y2, width, height, telemetry)
        items.append({
            "id": t.id, "class": names[t.cls], "confidence": round(t.confidence, 3),
            "box": [round(x1 / width, 5), round(y1 / height, 5), round(x2 / width, 5), round(y2 / height, 5)],
            "lat": round(lat, 7), "lon": round(lon, 7),
        })
    return {
        "stream": stream, "run": run, "frame": frame, "videoTime": round(frame / fps, 3),
        "sentAt": int(time.time() * 1000), "telemetry": asdict(telemetry), "tracks": items,
    }


class StreamWorker:
    def __init__(self, stream: str, video: Path, detector: Detector, producer, checkpoint: Checkpoint,
                 flight: SimulatedFlight, topic: str = "detections", every: int = 25, realtime: bool = True,
                 limit: int | None = None, stride: int = 1):
        self.stream, self.video, self.detector = stream, video, detector
        self.producer, self.checkpoint, self.flight = producer, checkpoint, flight
        self.topic, self.every, self.realtime = topic, every, realtime
        self.limit, self.stride = limit, stride  # stride 2 means analyse every second frame
        self.lags: list[float] = []  # seconds between a frame being due and its boxes being sent
        self.failed: str | None = None

    def _delivered(self, error, _message) -> None:
        if error is not None:
            self.failed = str(error)

    def _commit(self, run: str, next_frame: int, tracker: IouTracker) -> None:
        unsent = self.producer.flush(30)
        if self.failed or unsent:
            raise RuntimeError(f"Kafka did not confirm every message: {self.failed or f'{unsent} waiting'}")
        self.checkpoint.save(run, next_frame, tracker)

    def run(self) -> int:
        """Process to the end of the video and return the number of frames handled."""
        tracker = IouTracker(groups=VISDRONE_GROUPS)
        run, frame = self.checkpoint.load(tracker) or (uuid.uuid4().hex[:12], 0)
        capture = cv2.VideoCapture(str(self.video))
        if not capture.isOpened():
            raise FileNotFoundError(f"cannot open video {self.video}")
        try:
            fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
            size = (int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT)))
            # Reading forward is slower than seeking but always lands on the exact frame.
            for _ in range(frame):
                if not capture.grab():
                    break
            self._commit(run, frame, tracker)
            started, first = time.monotonic(), frame
            while self.limit is None or frame - first < self.limit:
                if not capture.grab():
                    break
                # Counted from the start of the video, so a restarted worker picks the same frames.
                if frame % self.stride == 0:
                    ok, image = capture.retrieve()
                    if not ok:
                        break
                    tracks = tracker.update(self.detector.detect([image])[0])
                    body = message(self.stream, run, frame, fps, size, self.flight.at(frame / fps), tracks,
                                   self.detector.names)
                    self.producer.produce(self.topic, key=self.stream, value=json.dumps(body).encode(),
                                          on_delivery=self._delivered)
                    self.producer.poll(0)
                    if self.realtime:
                        self.lags.append(time.monotonic() - started - (frame - first) / fps)
                frame += 1
                if frame % self.every == 0:
                    self._commit(run, frame, tracker)
                if self.realtime:
                    # A real camera delivers frame n at n / fps, so wait for that moment.
                    time.sleep(max(0.0, (frame - first) / fps - (time.monotonic() - started)))
            self._commit(run, frame, tracker)
            return frame - first
        finally:
            capture.release()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stream", required=True)
    parser.add_argument("--video", type=Path, required=True)
    parser.add_argument("--weights", default="data/weights/visdrone-yolo26n-best.pt")
    parser.add_argument("--size", type=int, default=1280, help="image size given to the model")
    parser.add_argument("--coarse", type=int, default=448, help="size of the extra look for large objects, 0 for none")
    parser.add_argument("--saved", type=Path, help="replay this detections file instead of running the model")
    parser.add_argument("--kafka", default="127.0.0.1:9094")
    parser.add_argument("--state", type=Path, default=Path("data/state"))
    parser.add_argument("--home", type=float, nargs=2, default=(31.224, 75.773), metavar=("LAT", "LON"))
    parser.add_argument("--stride", type=int, default=1, help="analyse every n-th frame")
    parser.add_argument("--restart", action="store_true", help="forget the checkpoint and start a new run")
    parser.add_argument("--fast", action="store_true", help="do not wait for real time")
    args = parser.parse_args()
    producer = Producer({"bootstrap.servers": args.kafka, "enable.idempotence": True, "compression.type": "gzip"})
    checkpoint = Checkpoint(args.state / f"{args.stream}.json")
    if args.restart:
        checkpoint.path.unlink(missing_ok=True)
    if args.saved:
        resume = checkpoint.load(IouTracker())
        detector: Detector = SavedDetector(args.saved, start=resume[1] if resume else 0, stride=args.stride)
    else:
        detector = YoloDetector(args.weights, args.size, confidence=0.1, coarse=args.coarse)
    worker = StreamWorker(args.stream, args.video, detector, producer, checkpoint, SimulatedFlight(*args.home),
                          realtime=not args.fast, stride=args.stride)
    started = time.monotonic()
    frames = worker.run()
    print(f"{args.stream}: {frames} frames in {time.monotonic() - started:.1f}s")


if __name__ == "__main__":
    main()
