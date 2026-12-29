import cv2
import numpy as np

from audit_dataset import audit, check_label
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
