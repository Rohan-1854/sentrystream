"""Crash recovery, checked with a fake detector and a fake Kafka producer."""

import json
import os

import cv2
import numpy as np
import pytest

from sentry.checkpoint import Checkpoint
from sentry.detector import Detector, SavedDetector
from sentry.telemetry import SimulatedFlight, locate
from sentry.tracker import Detection, IouTracker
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


def make(video, state, detector, producer, **options):
    return StreamWorker("s", video, detector, producer, Checkpoint(state), SimulatedFlight(28.6, 77.2),
                        **{"every": 10, "realtime": False, **options})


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


def test_restart_keeps_the_same_frames_when_every_second_one_is_skipped(video, tmp_path):
    clean, broken = FakeProducer(), FakeProducer()
    make(video, tmp_path / "a.json", BrightSquare(), clean, stride=2, every=15).run()
    assert [m["frame"] for m in clean.sent] == list(range(0, FRAMES, 2))
    with pytest.raises(KeyboardInterrupt):  # the last save is at frame 15, which is a skipped one
        make(video, tmp_path / "b.json", BrightSquare(crash_at=12), broken, stride=2, every=15).run()
    make(video, tmp_path / "b.json", BrightSquare(), broken, stride=2, every=15).run()
    assert content(broken.sent) == content(clean.sent)


def test_saved_detections_restart_on_the_right_frame(tmp_path):
    path = tmp_path / "saved.json"
    path.write_text(json.dumps({"names": {"0": "car"}, "frames": [[[i, 0, 1, 1, 0, 0.9]] for i in range(10)]}))
    for start, expected in ((0, 0), (4, 4), (5, 6)):
        ((first,),) = SavedDetector(path, start=start, stride=2).detect([None])
        assert first.box[0] == expected


def test_checkpoint_does_not_move_when_kafka_fails(video, tmp_path):
    with pytest.raises(RuntimeError):
        make(video, tmp_path / "c.json", BrightSquare(), FakeProducer(error="down")).run()
    assert json.loads((tmp_path / "c.json").read_text())["next_frame"] == 0


def test_image_centre_is_below_the_drone():
    t = SimulatedFlight(28.6, 77.2).at(10)
    assert locate(960, 540, 1920, 1080, t) == pytest.approx((t.lat, t.lon))


def test_checkpoint_waits_while_another_program_reads_it(tmp_path, monkeypatch):
    replace, refusals = os.replace, [PermissionError, PermissionError]

    def busy(source, target):
        if refusals:
            raise refusals.pop()
        replace(source, target)

    monkeypatch.setattr("sentry.checkpoint.os.replace", busy)
    checkpoint = Checkpoint(tmp_path / "s.json")
    checkpoint.save("run", 7, IouTracker())
    assert checkpoint.load(IouTracker()) == ("run", 7)
