"""Build one training set from VisDrone (drone views) and UVH-26 (Indian traffic cameras).

    python inference/build_mixed.py

Both follow the label rules in sentry/classes.py. UVH-26 has no labels for people, which
would teach the model to ignore them, so a COCO model adds the people on foot to its
training images. The validation images keep only human labels, and people are not scored there.
Our own labelled frames are never used here: they are the final test.
"""

import argparse
import json
import os
from collections import Counter
from pathlib import Path

import cv2

from sentry.classes import NAMES, join_riders
from sentry.detector import YoloDetector
from sentry.tracker import Box, Detection

UVH = {"Hatchback": 3, "Sedan": 3, "SUV": 3, "MUV": 3, "Van": 4, "Tempo-traveller": 4, "Truck": 5, "LCV": 5,
       "Three-wheeler": 7, "Bus": 8, "Mini-bus": 8, "Two-wheeler": 9, "Bicycle": 2}


def lines(boxes: list[Detection], width: float, height: float) -> str:
    text = ""
    for d in boxes:
        x1, x2 = max(0.0, d.box[0]) / width, min(width, d.box[2]) / width
        y1, y2 = max(0.0, d.box[1]) / height, min(height, d.box[3]) / height
        if x2 > x1 and y2 > y1:
            text += f"{d.cls} {(x1 + x2) / 2:.6f} {(y1 + y2) / 2:.6f} {x2 - x1:.6f} {y2 - y1:.6f}\n"
    return text


def mostly_inside(small: Box, big: Box) -> bool:
    width, height = min(small[2], big[2]) - max(small[0], big[0]), min(small[3], big[3]) - max(small[1], big[1])
    return width > 0 and height > 0 and width * height >= 0.5 * (small[2] - small[0]) * (small[3] - small[1])


def save(out: Path, split: str, image: Path, text: str) -> None:
    for kind in ("images", "labels"):
        (out / kind / split).mkdir(parents=True, exist_ok=True)
    target = out / "images" / split / image.name
    if not target.exists():
        os.link(image, target)  # same disk, so no second copy
    (out / "labels" / split / f"{image.stem}.txt").write_text(text, encoding="utf-8")


def add_visdrone(source: Path, out: Path, split: str, target: str, step: int) -> Counter:
    counts: Counter = Counter()
    for image in sorted((source / "images" / split).glob("*.jpg"))[::step]:
        height, width = cv2.imread(str(image)).shape[:2]
        boxes = []
        for line in (source / "labels" / split / f"{image.stem}.txt").read_text().splitlines():
            cls, x, y, w, h = (float(v) for v in line.split())
            box = ((x - w / 2) * width, (y - h / 2) * height, (x + w / 2) * width, (y + h / 2) * height)
            boxes.append(Detection(box, int(cls), 1.0))
        boxes = join_riders(boxes)
        counts.update(NAMES[d.cls] for d in boxes)
        save(out, target, image, lines(boxes, width, height))
    return counts


def add_uvh(source: Path, out: Path, split: str, target: str, people: YoloDetector | None) -> Counter:
    data = json.loads((source / f"{split}.json").read_text(encoding="utf-8"))
    names = {c["id"]: c["name"] for c in data["categories"]}
    boxes: dict[int, list[Detection]] = {}
    for a in data["annotations"]:
        if (cls := UVH.get(names[a["category_id"]])) is not None:
            x, y, w, h = a["bbox"]
            boxes.setdefault(a["image_id"], []).append(Detection((x, y, x + w, y + h), cls, 1.0))
    counts: Counter = Counter()
    for info in data["images"]:
        image = source / split / f"{Path(info['file_name']).stem}.jpg"
        if not image.exists():
            continue
        found = boxes.get(info["id"], [])
        if people:
            picture = cv2.imread(str(image))
            scale = info["width"] / picture.shape[1]
            for p in people.detect([picture])[0]:
                box = tuple(v * scale for v in p.box)
                if not any(mostly_inside(box, d.box) for d in found):  # riders and drivers are part of the vehicle
                    found = [*found, Detection(box, 0, p.confidence)]
        counts.update(NAMES[d.cls] for d in found)
        save(out, target, image, lines(found, info["width"], info["height"]))
    return counts


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=Path("data/mixed"))
    parser.add_argument("--step", type=int, default=3, help="use every n-th VisDrone training image")
    args = parser.parse_args()
    visdrone, uvh = Path("data/VisDrone"), Path("data/uvh26")
    people = YoloDetector("data/weights/yolo26n.pt", 1280, confidence=0.35, classes=[0], coarse=0)
    counts = {
        "val-visdrone": add_visdrone(visdrone, args.out, "val", "val-visdrone", 1),
        "val-india": add_uvh(uvh, args.out, "val", "val-india", None),
        "train (VisDrone)": add_visdrone(visdrone, args.out, "train", "train", args.step),
        "train (UVH-26)": add_uvh(uvh, args.out, "train", "train", people),
    }
    for name, count in counts.items():
        print(name, dict(count.most_common()), flush=True)
    root = args.out.resolve().as_posix()
    listed = "\n".join(f"  {k}: {v}" for k, v in NAMES.items())
    for name, val in (("mixed", ["images/val-visdrone", "images/val-india"]), ("india", ["images/val-india"]),
                      ("drone", ["images/val-visdrone"])):
        (args.out / f"{name}.yaml").write_text(
            f"path: {root}\ntrain: images/train\nval: {json.dumps(val)}\nnames:\n{listed}\n", encoding="utf-8")
    Path("docs/mixed-dataset.json").write_text(json.dumps(counts, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
