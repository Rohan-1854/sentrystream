"""Crash recovery, checked with a fake detector and a fake Kafka producer."""

import json

import cv2
import numpy as np
import pytest

from sentry.checkpoint import Checkpoint
from sentry.detector import Detector
from sentry.telemetry import SimulatedFlight, locate
from sentry.tracker import Detection
from worker import StreamWorker

FRAMES = 60


class BrightSquare(Detector):
    """Finds the white square. Raises on call number `crash_at` to imitate a crash."""

    names = {0: "car"}  # noqa: RUF012

    def __init__(self, crash_at=None):
        self.calls, self.crash_at = 0, crash_at

    def detect(self, frames):
        self.calls += 1
        if self.calls == self.crash_at:
            raise KeyboardInterrupt
        ys, xs = np.where(frames[0][:, :, 0] > 128)
        return [[Detection((int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())), 0, 0.9)]]


class FakeProducer:
    def __init__(self, error=None):
        self.sent, self.error = [], error

    def produce(self, topic, key, value, on_delivery):
        self.sent.append(json.loads(value))
        on_delivery(self.error, None)

    def poll(self, _):
        pass

    def flush(self, _):
        return 0


@pytest.fixture
def video(tmp_path):
    path = tmp_path / "v.avi"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 25, (160, 120))
    for i in range(FRAMES):
        image = np.zeros((120, 160, 3), np.uint8)
        image[40:70, 10 + i : 40 + i] = 255
        writer.write(image)
    writer.release()
    return path


def make(video, state, detector, producer):
    return StreamWorker("s", video, detector, producer, Checkpoint(state), SimulatedFlight(28.6, 77.2), every=10,
                        realtime=False)


def content(messages):
    return {m["frame"]: (m["tracks"], m["telemetry"]) for m in messages}


def test_restart_after_a_crash_matches_an_uninterrupted_run(video, tmp_path):
    clean = FakeProducer()
    assert make(video, tmp_path / "a.json", BrightSquare(), clean).run() == FRAMES

    broken = FakeProducer()
    with pytest.raises(KeyboardInterrupt):
        make(video, tmp_path / "b.json", BrightSquare(crash_at=36), broken).run()
    make(video, tmp_path / "b.json", BrightSquare(), broken).run()

    assert len(broken.sent) == FRAMES + 5, "frames 30-34 are sent again"
    assert len({m["run"] for m in broken.sent}) == 1
    assert content(broken.sent) == content(clean.sent)


def test_checkpoint_does_not_move_when_kafka_fails(video, tmp_path):
    with pytest.raises(RuntimeError):
        make(video, tmp_path / "c.json", BrightSquare(), FakeProducer(error="down")).run()
    assert json.loads((tmp_path / "c.json").read_text())["next_frame"] == 0


def test_image_centre_is_below_the_drone():
    t = SimulatedFlight(28.6, 77.2).at(10)
    assert locate(960, 540, 1920, 1080, t) == pytest.approx((t.lat, t.lon))
