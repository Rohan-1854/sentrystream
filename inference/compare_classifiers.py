"""Does ResNet name the vehicles YOLO finds better than YOLO does itself?

    python inference/compare_classifiers.py

Both name the same boxes: YOLO detections that overlap a labelled car, van, truck or bus.
Uses the test split, which chose neither model.
"""

import argparse
import json
import random
from pathlib import Path

import cv2
import numpy as np
import torch
from torchvision.models import resnet18

from make_crops import CLASSES, MARGIN
from sentry.detector import YoloDetector
from train_resnet import MEAN, STD, summary


def overlap(box: np.ndarray, boxes: np.ndarray) -> np.ndarray:
    size = np.clip(np.minimum(box[2:], boxes[:, 2:]) - np.maximum(box[:2], boxes[:, :2]), 0, None).prod(1)
    return size / ((box[2:] - box[:2]).prod() + (boxes[:, 2:] - boxes[:, :2]).prod(1) - size)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("data/VisDrone"))
    parser.add_argument("--yolo", default="data/weights/visdrone-yolo26n-best.pt")
    parser.add_argument("--resnet", type=Path, default=Path("data/weights/resnet18-vehicles.pt"))
    parser.add_argument("--images", type=int, default=500)
    parser.add_argument("--smallest", type=int, default=28, help="ResNet never saw vehicles smaller than this")
    args = parser.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    saved = torch.load(args.resnet, weights_only=True)
    names, size = saved["classes"], saved["size"]
    resnet = resnet18(num_classes=len(names))
    resnet.load_state_dict(saved["model"])
    resnet.to(device).eval()
    yolo = YoloDetector(args.yolo, 1280, confidence=0.25, coarse=0)
    tables = {k: torch.zeros(len(names), len(names), dtype=torch.long) for k in ("yolo", "resnet", "together")}
    paths = sorted((args.data / "images" / "test").glob("*.jpg"))
    for path in random.Random(0).sample(paths, min(args.images, len(paths))):
        lines = (args.data / "labels" / "test" / f"{path.stem}.txt").read_text().split("\n")
        rows = np.array([line.split() for line in lines if line], dtype=float).reshape(-1, 5)
        image = cv2.imread(str(path))
        height, width = image.shape[:2]
        centre, half = rows[:, 1:3], rows[:, 3:5] / 2
        truth = np.hstack([centre - half, centre + half]) * [width, height, width, height]
        crops, pairs = [], []
        for d in yolo.detect([image])[0]:
            box = np.array(d.box)
            if d.cls not in CLASSES or not len(rows) or (box[2:] - box[:2]).min() < args.smallest:
                continue
            shared = overlap(box, truth)
            match = int(shared.argmax())
            if shared[match] < 0.5 or int(rows[match, 0]) not in CLASSES:
                continue
            extra = (box[2:] - box[:2]) * MARGIN
            left, top = np.maximum(box[:2] - extra, 0).astype(int)
            right, bottom = (box[2:] + extra).astype(int)
            crops.append(cv2.resize(cv2.cvtColor(image[top:bottom, left:right], cv2.COLOR_BGR2RGB), (size, size),
                                    interpolation=cv2.INTER_AREA))
            pairs.append((names.index(CLASSES[int(rows[match, 0])]), names.index(CLASSES[d.cls]), d.confidence))
        if not crops:
            continue
        batch = torch.from_numpy(np.stack(crops)).to(device).permute(0, 3, 1, 2).float() / 255
        batch = (batch - torch.tensor(MEAN, device=device)[:, None, None]) / torch.tensor(STD, device=device)[:, None, None]
        with torch.no_grad():
            chance = resnet(batch).softmax(1).cpu()
        for (true, own, confidence), p in zip(pairs, chance, strict=True):
            tables["yolo"][true, own] += 1
            tables["resnet"][true, int(p.argmax())] += 1
            tables["together"][true, own if p.max() < confidence + 0.3 else int(p.argmax())] += 1
    report = {"classes": names, "vehicles": int(tables["yolo"].sum()), **{k: summary(t) for k, t in tables.items()}}
    for name in tables:
        print(name, {k: v for k, v in report[name].items() if k != "confusion"})
    print(report["vehicles"], "vehicles", names)
    Path("docs/classifiers.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
