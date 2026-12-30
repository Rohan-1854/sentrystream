"""Kill the video worker twice mid-stream and check that no alert is lost or repeated.

Needs the events service, Kafka and PostgreSQL running, plus saved detections.

    python inference/kill_check.py --out docs/kill-check.json
    python inference/kill_check.py --clips data --name town-road --zone "[[0.5,0.58],[0.6,0.58],[0.59,0.8],[0.49,0.8]]"
"""

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

# Covers part of the road and the yard in the synthetic clip.
ZONE = "[[0.3,0.25],[0.7,0.25],[0.7,0.85],[0.3,0.85]]"
STATE = Path("data/state")
KILL_AT = (1 / 3, 2 / 3)  # of the clip


def sql(query: str) -> str:
    command = ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "sentry", "-d", "sentrystream", "-qAtc", query]
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


def start(stream: str, clips: Path, name: str) -> subprocess.Popen:
    return subprocess.Popen(
        [sys.executable, "inference/worker.py", "--stream", stream, "--video", str(clips / "videos" / f"{name}.mp4"),
         "--saved", str(clips / "detections" / f"{name}.json"), "--fast"],
        env={**os.environ, "PYTHONUTF8": "1"},
    )


def saved_frame(stream: str) -> int:
    try:
        return json.loads((STATE / f"{stream}.json").read_text(encoding="utf-8"))["next_frame"]
    except (FileNotFoundError, PermissionError):
        return 0


def wait_for_events(stream: str, last_frame: int) -> None:
    deadline = time.monotonic() + 40
    while sql(f"SELECT frame FROM stream_progress WHERE stream = '{stream}'") != str(last_frame):
        if time.monotonic() > deadline:
            raise TimeoutError(f"the events service did not finish {stream}")
        time.sleep(0.5)


def incidents(stream: str) -> list[str]:
    return sql(
        "SELECT split_part(key, ':', 5), track_id, class, score, level, signals, first_video_s, last_video_s, lat, lon "
        f"FROM incidents WHERE stream = '{stream}' ORDER BY id"
    ).splitlines()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--clips", type=Path, default=Path("demo"))
    parser.add_argument("--name", default="demo-gate")
    parser.add_argument("--zone", default=ZONE)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    name = args.name
    stamp = int(time.time())
    calm, killed = f"calm-{stamp}", f"killed-{stamp}"
    last = len(json.loads((args.clips / "detections" / f"{name}.json").read_text(encoding="utf-8"))["frames"]) - 1
    process = None
    try:
        for stream in (calm, killed):
            sql(f"INSERT INTO zones (stream, name, polygon) VALUES ('{stream}', 'Junction', '{args.zone}')")
        if start(calm, args.clips, name).wait(60) != 0:
            raise RuntimeError("the uninterrupted worker failed")
        wait_for_events(calm, last)

        stopped_at = []
        for part in KILL_AT:
            process = start(killed, args.clips, name)
            while saved_frame(killed) < part * last:
                if process.poll() is not None:
                    raise RuntimeError("the worker ended before it could be killed")
                time.sleep(0.01)
            process.kill()
            process.wait()
            time.sleep(0.5)
            frame = saved_frame(killed)
            time.sleep(1)
            if saved_frame(killed) != frame:
                raise RuntimeError("the worker is still running after being killed")
            stopped_at.append(frame)
        process = start(killed, args.clips, name)
        process.wait(60)
        wait_for_events(killed, last)

        one, two = incidents(calm), incidents(killed)
        print(f"killed after saving frames {stopped_at} of {last + 1}")
        print(f"incidents: {len(one)} uninterrupted, {len(two)} with kills, identical: {one == two}")
        ok = one == two and len(one) > 0
        print("PASS" if ok else "FAIL")
        if args.out:
            args.out.write_text(json.dumps({"clip": name, "frames": last + 1, "killed_after_frames": stopped_at, "alerts_uninterrupted": len(one),
                                            "alerts_with_kills": len(two), "identical": one == two}, indent=1) + "\n", encoding="utf-8")
        return 0 if ok else 1
    finally:
        if process and process.poll() is None:
            process.kill()
        for table in ("incidents", "zones", "stream_progress"):
            sql(f"DELETE FROM {table} WHERE stream IN ('{calm}', '{killed}')")
        for stream in (calm, killed):
            (STATE / f"{stream}.json").unlink(missing_ok=True)


if __name__ == "__main__":
    sys.exit(main())
