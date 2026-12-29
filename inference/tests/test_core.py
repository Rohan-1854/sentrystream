from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import pytest

from audit_dataset import audit, check_label
from sentry.classes import join_riders
from sentry.detector import BatchingDetector, Detector, add_large
from sentry.tracker import Detection, IouTracker, iou


def det(x, y=0, cls=0, size=10):
    return Detection((x, y, x + size, y + size), cls, 0.9)


def test_iou():
    assert iou((0, 0, 10, 10), (0, 0, 10, 10)) == 1
    assert iou((0, 0, 10, 10), (10, 0, 20, 10)) == 0
    assert abs(iou((0, 0, 10, 10), (5, 0, 15, 10)) - 1 / 3) < 1e-9


def test_track_keeps_its_id_through_motion_and_a_short_gap():
    tracker = IouTracker(min_hits=1)
    for x in range(0, 30, 3):
        (track,) = tracker.update([det(x)])
        assert track.id == 1
    for _ in range(3):
        assert tracker.update([]) == []
    (track,) = tracker.update([det(39)])
    assert track.id == 1


def test_classes_never_share_a_track_and_noise_is_not_confirmed():
    tracker = IouTracker(min_hits=2)
    assert tracker.update([det(0, cls=0)]) == []
    assert tracker.update([det(0, cls=1)]) == []
    assert len(tracker.tracks) == 2


def test_lost_tracks_are_dropped():
    tracker = IouTracker(min_hits=1, max_missed=2)
    tracker.update([det(0)])
    for _ in range(3):
        tracker.update([])
    assert tracker.tracks == {}


def test_label_checks():
    assert check_label("0 0.5 0.5 0.1 0.1", 10)[0] is None
    assert check_label("10 0.5 0.5 0.1 0.1", 10)[0] == "unknown_class"
    assert check_label("0 0.5 0.5 0 0.1", 10)[0] == "empty_box"
    assert check_label("0 0.99 0.5 0.1 0.1", 10)[0] == "outside_image"
    assert check_label("0 0.5 0.5 0.1", 10)[0] == "wrong_field_count"


def test_audit_finds_corrupt_files_and_split_leaks(tmp_path):
    for split in ("train", "val"):
        (tmp_path / "images" / split).mkdir(parents=True)
        (tmp_path / "labels" / split).mkdir(parents=True)
        cv2.imwrite(str(tmp_path / "images" / split / "a.png"), np.zeros((64, 64, 3), np.uint8))
        (tmp_path / "labels" / split / "a.txt").write_text("0 0.5 0.5 0.5 0.5\n0 0.5 0.5 0.5 0.5\n")
    (tmp_path / "images" / "val" / "bad.jpg").write_bytes(b"not an image")
    report = audit(tmp_path, classes=10, imgsz=640)
    assert report["cross_split_leaks"] == 1
    assert report["splits"]["val"]["problems"] == {"repeated_box": 1, "corrupt_image": 1}


def test_similar_classes_share_a_track_and_the_surest_class_wins():
    tracker = IouTracker(min_hits=1, groups={3: 3, 4: 3})
    for cls, confidence in [(3, 0.9), (4, 0.3), (3, 0.8)]:
        (track,) = tracker.update([Detection((0, 0, 10, 10), cls, confidence)])
        assert (track.id, track.cls) == (1, 3)


def test_unsure_boxes_continue_a_track_but_never_start_one():
    tracker = IouTracker(min_hits=1)
    assert tracker.update([Detection((0, 0, 10, 10), 0, 0.15)]) == []
    assert tracker.tracks == {}
    tracker.update([det(0)])
    (track,) = tracker.update([Detection((1, 0, 11, 10), 0, 0.15)])
    assert track.id == 1


def test_tiny_fast_objects_keep_their_ids_while_the_camera_moves():
    """Twenty 8-pixel objects drift 7 pixels a frame, and one more appears later."""
    tracker = IouTracker(min_hits=1)
    for frame in range(12):
        objects = 20 if frame < 6 else 21
        tracks = tracker.update([det(40 * i + 7 * frame, 50 * (i % 5), size=8) for i in range(objects)])
        assert len(tracks) == objects
    assert tracker._next_id == 22


def test_one_car_reported_as_car_and_van_is_one_track():
    tracker = IouTracker(min_hits=1, groups={3: 3, 4: 3})
    both = [Detection((0, 0, 20, 10), 3, 0.8), Detection((1, 0, 21, 10), 4, 0.5)]
    (track,) = tracker.update(both)
    assert track.cls == 3
    assert len(IouTracker(min_hits=1).update(both)) == 2, "unrelated classes may overlap"


def test_batching_gives_each_stream_its_own_answer():
    class Echo(Detector):
        names = {0: "thing"}  # noqa: RUF012

        def detect(self, frames):
            if any(f[0] < 0 for f in frames):
                raise ValueError("bad frame")
            return [[Detection((float(f[0]), 0, 1, 1), 0, 1.0)] for f in frames]

    shared = BatchingDetector(Echo(), max_batch=4, wait=0.05)
    with ThreadPoolExecutor(8) as pool:
        answers = list(pool.map(lambda i: shared.detect([np.array([i])])[0][0].box[0], range(40)))
    assert answers == list(range(40))
    assert max(shared.batches) > 1, "frames arriving together should share a batch"
    with pytest.raises(ValueError):
        shared.detect([np.array([-1])])
    assert shared.detect([np.array([7])])[0][0].box[0] == 7, "one bad batch must not stop the model"
    shared.close()


def test_low_resolution_look_only_adds_large_objects():
    wheel, person = Detection((10, 10, 20, 20), 3, 0.4), Detection((30, 30, 34, 40), 0, 0.6)
    elsewhere = Detection((90, 90, 95, 95), 3, 0.8)
    car, speck = Detection((0, 0, 50, 50), 4, 0.7), Detection((60, 60, 62, 62), 3, 0.9)
    assert add_large([wheel, person, elsewhere], [car, speck], 100 * 100) == [person, elsewhere, car]


def test_rider_and_bike_become_one_box():
    bike, rider = Detection((10, 20, 20, 40), 9, 0.7), Detection((11, 10, 19, 32), 1, 0.6)
    walker, auto = Detection((60, 10, 66, 30), 1, 0.8), Detection((80, 0, 99, 20), 6, 0.5)
    assert sorted((d.cls, d.box) for d in join_riders([bike, rider, walker, auto])) == [
        (0, (60, 10, 66, 30)), (7, (80, 0, 99, 20)), (9, (10, 10, 20, 40))
    ]
