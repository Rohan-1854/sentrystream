"""Kill the video worker twice mid-stream and check that no alert is lost or repeated.

Needs the events service, Kafka and PostgreSQL running, plus saved detections.

    python inference/kill_check.py --name busy-intersection
"""

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

ZONE = "[[0.4,0.27],[0.64,0.27],[0.64,0.74],[0.4,0.74]]"
STATE = Path("data/state")
KILL_AT = (400, 900)


def sql(query: str) -> str:
    command = ["docker", "compose", "exec", "-T", "postgres", "psql", "-U", "sentry", "-d", "sentrystream", "-qAtc", query]
    return subprocess.run(command, check=True, capture_output=True, text=True).stdout.strip()


def start(stream: str, name: str, *extra: str) -> subprocess.Popen:
    return subprocess.Popen(
        [sys.executable, "inference/worker.py", "--stream", stream, "--video", f"data/videos/{name}.mp4",
         "--saved", f"data/detections/{name}.json", "--fast", *extra],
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
    parser.add_argument("--name", default="busy-intersection")
    name = parser.parse_args().name
    stamp = int(time.time())
    calm, killed = f"calm-{stamp}", f"killed-{stamp}"
    last = len(json.loads(Path(f"data/detections/{name}.json").read_text(encoding="utf-8"))["frames"]) - 1
    process = None
    try:
        for stream in (calm, killed):
            sql(f"INSERT INTO zones (stream, name, polygon) VALUES ('{stream}', 'Junction', '{ZONE}')")
        if start(calm, name).wait(60) != 0:
            raise RuntimeError("the uninterrupted worker failed")
        wait_for_events(calm, last)

        stopped_at = []
        for target in KILL_AT:
            process = start(killed, name)
            while saved_frame(killed) < target:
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
        process = start(killed, name)
        process.wait(60)
        wait_for_events(killed, last)

        one, two = incidents(calm), incidents(killed)
        print(f"killed after saving frames {stopped_at} of {last + 1}")
        print(f"incidents: {len(one)} uninterrupted, {len(two)} with kills, identical: {one == two}")
        ok = one == two and len(one) > 0
        print("PASS" if ok else "FAIL")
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
