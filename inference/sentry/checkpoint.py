"""Saves where a stream got to, so a restarted worker continues exactly there."""

import json
import os
import time
from dataclasses import asdict
from pathlib import Path

from .tracker import IouTracker, Track


class Checkpoint:
    def __init__(self, path: Path):
        self.path = path

    def save(self, run: str, next_frame: int, tracker: IouTracker) -> None:
        state = {
            "run": run,
            "next_frame": next_frame,
            "next_id": tracker._next_id,
            "tracks": [asdict(t) for t in tracker.tracks.values()],
        }
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        with temporary.open("w", encoding="utf-8") as file:
            json.dump(state, file)
            file.flush()
            os.fsync(file.fileno())
        for attempt in range(20):
            try:
                os.replace(temporary, self.path)  # atomic: a crash leaves the old file or the new one
                return
            except PermissionError:  # Windows refuses while another program, such as an antivirus, is reading the file
                if attempt == 19:
                    raise
                time.sleep(0.05)

    def load(self, tracker: IouTracker) -> tuple[str, int] | None:
        """Restore the tracker and return (run id, next frame), or None on a first start."""
        if not self.path.exists():
            return None
        state = json.loads(self.path.read_text(encoding="utf-8"))
        tracker._next_id = state["next_id"]
        tracker.tracks = {
            t["id"]: Track(**{
                **t,
                "box": tuple(t["box"]),
                "velocity": tuple(t["velocity"]),
                "votes": {int(cls): vote for cls, vote in t["votes"].items()},  # JSON turns the keys into text
            })
            for t in state["tracks"]
        }
        return state["run"], state["next_frame"]
