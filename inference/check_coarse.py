"""Check that the extra low-resolution look does not lower the VisDrone score.

    python inference/check_coarse.py
"""

import argparse
from pathlib import Path

import cv2
import numpy as np
import torch
from ultralytics.utils.metrics import ap_per_class, box_iou

from sentry.detector import YoloDetector, add_large


def matches(found: np.ndarray, truth: np.ndarray) -> np.ndarray:
    """For each detection, whether it is correct at IoU 0.50, 0.55 ... 0.95."""
    levels = np.linspace(0.5, 0.95, 10)
    correct = np.zeros((len(found), 10), dtype=bool)
    if not len(found) or not len(truth):
        return correct
    iou = box_iou(torch.tensor(truth[:, 1:]), torch.tensor(found[:, :4])).numpy()
    iou = iou * (truth[:, :1] == found[:, 5][None])
    for k, level in enumerate(levels):
        t, d = np.nonzero(iou >= level)
        order = np.argsort(-iou[t, d])
        t, d = t[order], d[order]
        _, first = np.unique(d, return_index=True)
        t, d = t[np.sort(first)], d[np.sort(first)]
        _, first = np.unique(t, return_index=True)
        correct[d[first], k] = True
    return correct


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", default="data/weights/visdrone-yolo26n-best.pt")
    parser.add_argument("--data", type=Path, default=Path("data/VisDrone"))
    args = parser.parse_args()
    detector = YoloDetector(args.weights, 1280, confidence=0.001, coarse=448)
    kept: dict[str, list] = {"1280 only": [], "1280 + 448": []}
    classes, large_truth, added = [], 0, 0
    for path in sorted((args.data / "images" / "val").glob("*.jpg")):
        image = cv2.imread(str(path))
        height, width = image.shape[:2]
        rows = np.loadtxt(args.data / "labels" / "val" / f"{path.stem}.txt", ndmin=2, dtype=np.float32).reshape(-1, 5)
        x, y, w, h = rows[:, 1] * width, rows[:, 2] * height, rows[:, 3] * width, rows[:, 4] * height
        truth = np.stack([rows[:, 0], x - w / 2, y - h / 2, x + w / 2, y + h / 2], axis=1).astype(np.float32)
        classes.append(truth[:, 0])
        large_truth += int((rows[:, 3] * rows[:, 4] >= 0.02).sum())
        fine, coarse = detector._look([image], 1280)[0], detector._look([image], 448)[0]
        both = add_large(fine, coarse, height * width)
        added += sum(d in coarse and d.confidence >= 0.3 for d in both)
        for name, boxes in (("1280 only", fine), ("1280 + 448", both)):
            found = np.array([[*d.box, d.confidence, d.cls] for d in boxes], dtype=np.float32).reshape(-1, 6)
            kept[name].append((matches(found, truth), found[:, 4], found[:, 5]))
    print(f"labelled large objects {large_truth}, large boxes added with confidence 0.3 or more {added}")
    for name, parts in kept.items():
        correct, confidence, predicted = (np.concatenate(column) for column in zip(*parts, strict=True))
        ap = ap_per_class(correct, confidence, predicted, np.concatenate(classes))[5]
        print(f"RESULT {name}: mAP50 {ap[:, 0].mean():.4f} mAP50-95 {ap.mean():.4f}")


if __name__ == "__main__":
    main()
