"""Detectors share one interface, so the worker does not care which engine runs."""

from abc import ABC, abstractmethod

import numpy as np

from .tracker import Detection


class Detector(ABC):
    names: dict[int, str]

    @abstractmethod
    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        """Return the detections for each frame, in order."""


class YoloDetector(Detector):
    """Runs a .pt, .onnx or .engine YOLO model through Ultralytics."""

    def __init__(self, weights: str, imgsz: int = 640, confidence: float = 0.25, classes: list[int] | None = None):
        from ultralytics import YOLO

        self.model = YOLO(weights, task="detect")
        self.names = self.model.names
        self.options = {"imgsz": imgsz, "conf": confidence, "classes": classes, "verbose": False}

    def detect(self, frames: list[np.ndarray]) -> list[list[Detection]]:
        output = []
        for result in self.model.predict(frames, **self.options):
            boxes = result.boxes
            rows = zip(boxes.xyxy.tolist(), boxes.cls.tolist(), boxes.conf.tolist(), strict=True)
            output.append([Detection(tuple(box), int(cls), conf) for box, cls, conf in rows])
        return output
