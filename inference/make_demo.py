"""Draw the two synthetic demo clips in demo/, with an exact box for every object.

    python inference/make_demo.py        # needs ffmpeg

A new copy of the project plays these, so it needs no downloads, no real footage and no
graphics card. Nothing here comes from a model: the boxes are where the shapes were drawn.
"""

import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np

from sentry.classes import NAMES

WIDTH, HEIGHT, FPS, SECONDS = 1280, 720, 24, 36
SIZES = {"person": (18, 40), "motor": (46, 26), "car": (92, 44), "auto": (60, 40), "truck": (150, 58), "bus": (190, 60)}
COLOURS = {"person": (60, 60, 200), "motor": (40, 40, 40), "car": (190, 120, 60), "auto": (40, 200, 230),
           "truck": (90, 140, 90), "bus": (60, 90, 210)}
IDS = {name: number for number, name in NAMES.items()}

# Each object: kind, then (second, x, y) points it moves between. It is hidden outside those times.
SCENES = {
    "demo-gate": [
        ("person", [(2, 60, 600), (9, 600, 520), (24, 640, 500), (31, 1180, 620)]),  # stays by the gate
        ("person", [(12, 1240, 640), (19, 690, 470), (22, 700, 480), (30, 1240, 560)]),
        ("person", [(12.5, 1262, 660), (19.5, 720, 490), (22, 725, 495), (30, 1262, 590)]),
        ("person", [(13, 1262, 610), (20, 745, 460), (22, 750, 470), (30, 1200, 540)]),
        ("truck", [(25, 1200, 240), (30, 640, 240), (35, 80, 240)]),
        ("car", [(1, 80, 280), (7, 1200, 280)]),
        ("motor", [(9, 1230, 215), (15, 50, 215)]),
    ],
    "demo-road": [
        ("car", [(0, 60, 330), (8, 1220, 330)]),
        ("bus", [(4, 110, 390), (15, 1160, 390)]),
        ("auto", [(6, 1240, 270), (17, 40, 270)]),
        ("motor", [(3, 1250, 225), (10, 30, 225)]),
        ("car", [(12, 60, 330), (17, 640, 335), (20, 660, 520), (33, 660, 530)]),  # turns into the side lane and stops
        ("motor", [(18, 30, 385), (26, 1250, 385)]),
        ("truck", [(20, 1190, 260), (33, 90, 260)]),
        ("person", [(5, 1240, 470), (22, 760, 470), (32, 1240, 470)]),
    ],
}
ZONES = {"demo-gate": [(500, 410), (830, 410), (830, 580), (500, 580)], "demo-road": [(590, 440), (740, 440), (740, 640), (590, 640)]}


def background(name: str) -> np.ndarray:
    image = np.full((HEIGHT, WIDTH, 3), (96, 128, 104), np.uint8)
    cv2.rectangle(image, (0, 190), (WIDTH, 420 if name == "demo-road" else 305), (92, 92, 92), -1)
    for x in range(20, WIDTH, 120):
        y = 305 if name == "demo-road" else 248
        cv2.line(image, (x, y), (x + 60, y), (225, 225, 225), 3)
    corners = np.array(ZONES[name])
    cv2.fillPoly(image, [corners], (120, 120, 120))
    cv2.putText(image, "SYNTHETIC DEMO - drawn, not real footage", (24, 40), 0, 0.8, (255, 255, 255), 2, cv2.LINE_AA)
    return image


def place(points: list[tuple], second: float) -> tuple[float, float] | None:
    times = [p[0] for p in points]
    if not times[0] <= second <= times[-1]:
        return None
    return float(np.interp(second, times, [p[1] for p in points])), float(np.interp(second, times, [p[2] for p in points]))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("demo"))
    args = parser.parse_args()
    for folder in ("videos", "detections"):
        (args.out / folder).mkdir(parents=True, exist_ok=True)
    for name, objects in SCENES.items():
        encoder = subprocess.Popen(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS),
             "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "26", "-g", "48", "-movflags", "+faststart",
             str(args.out / "videos" / f"{name}.mp4")], stdin=subprocess.PIPE)
        empty, frames = background(name), []
        for index in range(FPS * SECONDS):
            image, rows = empty.copy(), []
            for kind, points in objects:
                spot = place(points, index / FPS)
                if spot is None:
                    continue
                w, h = SIZES[kind]
                x1, y1 = round(spot[0] - w / 2), round(spot[1] - h / 2)
                cv2.rectangle(image, (x1, y1), (x1 + w, y1 + h), COLOURS[kind], -1, cv2.LINE_AA)
                cv2.rectangle(image, (x1, y1), (x1 + w, y1 + h), (30, 30, 30), 1, cv2.LINE_AA)
                rows.append([x1, y1, x1 + w, y1 + h, IDS[kind], 1.0])
            encoder.stdin.write(image.tobytes())
            frames.append(rows)
        encoder.stdin.close()
        if encoder.wait() != 0:
            raise SystemExit("ffmpeg failed")
        body = {"weights": "synthetic", "size": WIDTH, "names": NAMES, "frames": frames}
        (args.out / "detections" / f"{name}.json").write_text(json.dumps(body, separators=(",", ":")) + "\n", encoding="utf-8")
        print(name, len(frames), "frames")


if __name__ == "__main__":
    main()
