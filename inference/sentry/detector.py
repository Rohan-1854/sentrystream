"""Detectors share one interface, so the worker does not care which engine runs."""

import json
import queue
import threading
import time
from abc import ABC, abstractmethod
from concurrent.futures import Future
from pathlib import Path

import numpy as np

from .tracker import VISDRONE_GROUPS, Detection

LARGE = 0.02  # share of the picture


def add_large(fine: list[Detection], coarse: list[Detection], picture_area: float) -> list[Detection]:
    """Add the large objects from a low-resolution look to the detections from a sharp one.

    The model learned from distant objects, so a close car is only recognised once the
    picture is shrunk. Similar boxes inside an added object are parts of it, or the same
    object again, and are dropped.
    """

    def area(d: Detection) -> float:
        return max(0.0, d.box[2] - d.box[0]) * max(0.0, d.box[3] - d.box[1])

    def inside(small: Detection, big: Detection) -> bool:
        width = min(small.box[2], big.box[2]) - max(small.box[0], big.box[0])
        height = min(small.box[3], big.box[3]) - max(small.box[1], big.box[1])
        same = VISDRONE_GROUPS.get(small.cls, small.cls) == VISDRONE_GROUPS.get(big.cls, big.cls)
        return same and width > 0 and height > 0 and width * height >= 0.7 * area(small)

    large = [d for d in coarse if area(d) >= LARGE * picture_area]
    return [d for d in fine if not any(inside(d, big) for big in large)] + large


class Detector(ABC):
    names: dict[int, str]

    @abstractmethod
    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        """Return the detections for each frame, in order."""


class YoloDetector(Detector):
    """Runs a .pt, .onnx or .engine YOLO model through Ultralytics.

    `coarse` is the image size of a second, quick look for large objects; 0 turns it off.
    """

    def __init__(self, weights: str, imgsz: int = 1280, confidence: float = 0.25, classes: list[int] | None = None,
                 coarse: int = 448):
        from ultralytics import YOLO

        self.model = YOLO(weights, task="detect")
        self.names = self.model.names
        self.coarse = coarse
        self.options = {"imgsz": imgsz, "conf": confidence, "classes": classes, "verbose": False}

    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        fine = self._look(frames, self.options["imgsz"])
        if not self.coarse:
            return fine
        coarse = self._look(frames, self.coarse)
        return [add_large(f, c, frame.shape[0] * frame.shape[1])
                for f, c, frame in zip(fine, coarse, frames, strict=True)]

    def _look(self, frames: list[np.ndarray], size: int) -> list[list[Detection]]:
        output = []
        for result in self.model.predict(frames, **{**self.options, "imgsz": size}):
            boxes = result.boxes
            rows = zip(boxes.xyxy.tolist(), boxes.cls.tolist(), boxes.conf.tolist(), strict=True)
            output.append([Detection(tuple(box), int(cls), conf) for box, cls, conf in rows])
        return output


class BatchingDetector(Detector):
    """Lets many stream threads share one model.

    Frames that arrive close together go through the model as one batch. A lone frame
    waits at most `wait` seconds, so one slow stream cannot hold up the others.
    """

    def __init__(self, inner: Detector, max_batch: int = 4, wait: float = 0.004):
        self.inner, self.names = inner, inner.names
        self.max_batch, self.wait = max_batch, wait
        self.batches: list[int] = []
        self.waiting: queue.Queue = queue.Queue()
        self.thread = threading.Thread(target=self._work, daemon=True)
        self.thread.start()

    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        futures: list[Future] = [Future() for _ in frames]
        for item in zip(frames, futures, strict=True):
            self.waiting.put(item)
        return [future.result() for future in futures]

    def close(self) -> None:
        self.waiting.put(None)
        self.thread.join()

    def _work(self) -> None:
        item = self.waiting.get()
        while item is not None:
            batch, item = [item], None
            until = time.monotonic() + self.wait
            stop = False
            while len(batch) < self.max_batch:
                try:
                    more = self.waiting.get(timeout=max(0.0, until - time.monotonic()))
                except queue.Empty:
                    break
                if more is None:
                    stop = True
                    break
                batch.append(more)
            self.batches.append(len(batch))
            try:
                found = self.inner.detect([frame for frame, _ in batch])
                for (_, future), detections in zip(batch, found, strict=True):
                    future.set_result(detections)
            except Exception as error:  # noqa: BLE001 - passed on to the streams that asked
                for _, future in batch:
                    if not future.done():
                        future.set_exception(error)
            if not stop:
                item = self.waiting.get()


class SavedDetector(Detector):
    """Replays detections written by cache_detections.py, so a demo or test needs no GPU."""

    def __init__(self, path: Path, start: int = 0, stride: int = 1):
        data = json.loads(path.read_text(encoding="utf-8"))
        self.names = {int(cls): name for cls, name in data["names"].items()}
        # Every stride-th saved frame, starting with the first one not handled yet.
        self.frames = data["frames"][-(-start // stride) * stride :: stride]
        self.next = 0

    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        rows = self.frames[self.next : self.next + len(frames)]
        self.next += len(frames)
        return [[Detection(tuple(r[:4]), r[4], r[5]) for r in frame] for frame in rows]
