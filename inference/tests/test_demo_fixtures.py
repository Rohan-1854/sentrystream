"""Check the bundled synthetic replay without a GPU, model, network or private files."""

import json
from pathlib import Path

import cv2
import pytest

from make_demo import FPS, HEIGHT, SECONDS, SIZES, WIDTH

DEMO = Path(__file__).resolve().parents[2] / "demo"


@pytest.mark.parametrize("name", ["demo-gate", "demo-road"])
def test_bundled_replay(name):
    data = json.loads((DEMO / "detections" / f"{name}.json").read_text(encoding="utf-8"))
    assert data["weights"] == "synthetic"
    assert data["size"] == WIDTH
    frames = data["frames"]
    assert len(frames) == FPS * SECONDS
    assert any(frames), "expected at least one nonempty frame"

    video = cv2.VideoCapture(str(DEMO / "videos" / f"{name}.mp4"), cv2.CAP_FFMPEG, [cv2.CAP_PROP_N_THREADS, 1])
    try:
        assert video.isOpened()
        assert video.get(cv2.CAP_PROP_FPS) == pytest.approx(FPS)
        for index, rows in enumerate(frames):
            assert video.grab(), f"video stopped at frame {index}"
            if index in (0, len(frames) - 1):
                ok, picture = video.retrieve()
                assert ok and picture.shape[:2] == (HEIGHT, WIDTH)
            assert isinstance(rows, list)
            for left, top, right, bottom, label, confidence in rows:
                assert 0 <= left < right <= WIDTH, (index, left, right)
                assert 0 <= top < bottom <= HEIGHT, (index, top, bottom)
                assert confidence == 1.0
                kind = data["names"][str(label)]
                assert (right - left, bottom - top) == SIZES[kind], (index, kind)
        assert not video.grab(), "video extends beyond its annotation file"
    finally:
        video.release()
