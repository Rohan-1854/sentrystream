"""Download part of UVH-26, labelled Bengaluru traffic-camera images from AIM @ IISc (CC BY 4.0).

    python inference/get_uvh.py --train 2000 --val 400

Images are chosen at random with a fixed seed and saved as JPEG, 1280 pixels wide.
Running it again only fetches what is missing.
"""

import argparse
import json
import random
import re
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np

SITE = "https://huggingface.co"
REPO = "datasets/iisc-aim/UVH-26"
WIDTH = 1280


def fetch(url: str) -> tuple[bytes, str]:
    for attempt in range(5):
        try:
            with urllib.request.urlopen(url, timeout=60) as reply:
                return reply.read(), reply.headers.get("Link", "")
        except OSError:
            if attempt == 4:
                raise
            time.sleep(2 * 2**attempt)
    raise AssertionError


def listing(folder: str) -> list[dict]:
    url, items = f"{SITE}/api/{REPO}/tree/main/{folder}?limit=1000", []
    while url:
        body, link = fetch(url)
        items += json.loads(body)
        more = re.search(r'<([^>]+)>; rel="next"', link)
        url = more.group(1) if more else ""
    return items


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--train", type=int, default=2000)
    parser.add_argument("--val", type=int, default=400)
    parser.add_argument("--out", type=Path, default=Path("data/uvh26"))
    args = parser.parse_args()
    for split, count in (("Val", args.val), ("Train", args.train)):
        folder = args.out / split.lower()
        folder.mkdir(parents=True, exist_ok=True)
        labels = args.out / f"{split.lower()}.json"
        if not labels.exists():
            labels.write_bytes(fetch(f"{SITE}/{REPO}/resolve/main/UVH-26-{split}/UVH-26-ST-{split}.json")[0])
        paths = [item["path"] for part in listing(f"UVH-26-{split}/data") if part["type"] == "directory"
                 for item in listing(part["path"])]
        paths = random.Random(0).sample(sorted(p for p in paths if p.endswith(".png")), count)

        def get(path: str, folder=folder) -> int:
            target = folder / f"{Path(path).stem}.jpg"
            if target.exists():
                return 0
            data = fetch(f"{SITE}/{REPO}/resolve/main/{path}")[0]
            image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            scale = WIDTH / image.shape[1]
            image = cv2.resize(image, (WIDTH, round(image.shape[0] * scale)), interpolation=cv2.INTER_AREA)
            part = target.with_suffix(".part.jpg")
            cv2.imwrite(str(part), image, [cv2.IMWRITE_JPEG_QUALITY, 92])
            part.rename(target)
            return len(data)

        started, size = time.monotonic(), 0
        with ThreadPoolExecutor(8) as pool:
            for done, received in enumerate(pool.map(get, paths), 1):
                size += received
                if done % 100 == 0:
                    print(f"{split} {done}/{count} {size / 1e6:.0f} MB in {time.monotonic() - started:.0f}s", flush=True)


if __name__ == "__main__":
    main()
