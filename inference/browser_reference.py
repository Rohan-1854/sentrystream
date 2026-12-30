"""Write what the Python tracker finds, so the browser version can be compared with it.

    python inference/browser_reference.py     # updates web/browser/reference.json

The two drawn clips are easy, so a third case has crossing objects, doubt, noise and gaps.
"""

import json
import random
from pathlib import Path

from sentry.detector import SavedDetector
from sentry.telemetry import SimulatedFlight
from sentry.tracker import VISDRONE_GROUPS, Detection, IouTracker
from worker import message

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "browser" / "reference.json"
SIZE, FPS, STRIDE = (1280, 720), 24, 2


def busy_scene(frames: int = 90) -> list[list[list[float]]]:
    """Fourteen shaking boxes that cross, fade and vanish, with doubles and false boxes."""
    rng = random.Random(7)
    things = [[rng.uniform(100, 1100), rng.uniform(80, 600), rng.uniform(-9, 9), rng.uniform(-5, 5),
               rng.uniform(24, 110), rng.uniform(20, 60), rng.choice([0, 3, 4, 5, 7, 9])] for _ in range(14)]
    scene = []
    for _ in range(frames):
        rows = []
        for thing in things:
            thing[0] += thing[2]
            thing[1] += thing[3]
            if rng.random() < 0.12:
                continue
            x, y = thing[0] + rng.uniform(-2, 2), thing[1] + rng.uniform(-2, 2)
            box = [round(v, 1) for v in (x, y, x + thing[4], y + thing[5])]
            rows.append([*box, thing[6], round(rng.uniform(0.12, 0.95), 3)])
            if rng.random() < 0.2:
                rows.append([*[round(v + rng.uniform(-3, 3), 1) for v in box], rng.choice([3, 4, 9]), round(rng.uniform(0.12, 0.9), 3)])
        if rng.random() < 0.4:
            x, y = rng.uniform(0, 1200), rng.uniform(0, 650)
            rows.append([round(x, 1), round(y, 1), round(x + 40, 1), round(y + 30, 1), 3, round(rng.uniform(0.12, 0.6), 3)])
        scene.append(rows)
    return scene


def reference() -> dict:
    cases = {}
    for name in ("demo-gate", "demo-road"):
        saved = SavedDetector(ROOT / "demo" / "detections" / f"{name}.json", stride=STRIDE)
        tracker, flight, frames = IouTracker(groups=VISDRONE_GROUPS), SimulatedFlight(31.224, 75.773), []
        for index in range(len(saved.frames)):
            frame = index * STRIDE
            tracks = tracker.update(saved.detect([None])[0])
            if index % 6 == 0:  # tracks carry their past, so checking some frames checks the ones between
                body = message(name, "x", frame, FPS, SIZE, flight.at(frame / FPS), tracks, saved.names)
                frames.append([frame, [[t["id"], t["class"], *t["box"], t["lat"], t["lon"]] for t in body["tracks"]]])
        cases[name] = frames
    scene, tracker, found = busy_scene(), IouTracker(groups=VISDRONE_GROUPS), []
    for rows in scene:
        tracks = tracker.update([Detection(tuple(r[:4]), r[4], r[5]) for r in rows])
        found.append([[t.id, t.cls, *t.box, *(round(v, 6) for v in t.velocity)] for t in tracks])
    return {**cases, "busy": {"input": scene, "tracks": found}}


if __name__ == "__main__":
    OUT.write_text(json.dumps(reference(), separators=(",", ":")) + "\n", encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)}")
