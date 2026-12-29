"""Cut vehicles out of VisDrone to train the ResNet classifier.

    python inference/make_crops.py

Crops keep the dataset's own train/val/test split, so no scene is in two splits.
Common classes are capped, because VisDrone has far more cars than buses.
"""

import argparse
import json
import random
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2

CLASSES = {3: "car", 4: "van", 5: "truck", 8: "bus"}
MARGIN = 0.15  # some road around the vehicle helps to judge its size


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("data/VisDrone"))
    parser.add_argument("--out", type=Path, default=Path("data/crops"))
    parser.add_argument("--smallest", type=int, default=28, help="ignore vehicles with a shorter side below this")
    parser.add_argument("--cap", type=int, default=6000, help="most crops per class in the training split")
    args = parser.parse_args()
    if args.out.exists():
        raise SystemExit(f"{args.out} already exists")
    counts = {}
    for split in ("train", "val", "test"):
        cap = args.cap if split == "train" else args.cap // 4
        wanted: dict[int, list] = {c: [] for c in CLASSES}
        for path in sorted((args.data / "labels" / split).glob("*.txt")):
            for number, line in enumerate(path.read_text().splitlines()):
                cls, *box = line.split()
                if int(cls) in CLASSES:
                    wanted[int(cls)].append((path.stem, number, tuple(map(float, box))))
        picker = random.Random(0)
        jobs: dict[str, list] = {}
        for cls, rows in wanted.items():
            picker.shuffle(rows)
            # Take extra, because small vehicles are only known once the picture is open.
            for stem, number, box in rows[: cap * 6]:
                jobs.setdefault(stem, []).append((cls, number, box))
        for name in CLASSES.values():
            (args.out / split / name).mkdir(parents=True)
        made: Counter = Counter()

        def cut(item, split=split, cap=cap, made=made) -> None:
            stem, rows = item
            image = None
            for cls, number, (x, y, w, h) in rows:
                if made[cls] >= cap:
                    continue
                if image is None:
                    image = cv2.imread(str(args.data / "images" / split / f"{stem}.jpg"))
                    height, width = image.shape[:2]
                if min(w * width, h * height) < args.smallest:
                    continue
                left, right = (x - w * (0.5 + MARGIN)) * width, (x + w * (0.5 + MARGIN)) * width
                top, bottom = (y - h * (0.5 + MARGIN)) * height, (y + h * (0.5 + MARGIN)) * height
                crop = image[max(0, int(top)) : int(bottom), max(0, int(left)) : int(right)]
                made[cls] += 1
                cv2.imwrite(str(args.out / split / CLASSES[cls] / f"{stem}_{number}.jpg"), crop)

        order = sorted(jobs.items())
        picker.shuffle(order)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(cut, order))
        counts[split] = {CLASSES[c]: made[c] for c in CLASSES}
        print(split, counts[split], flush=True)
    (args.out / "counts.json").write_text(json.dumps(counts, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
