"""Audit a YOLO-format dataset: corrupt images, bad boxes, duplicates, split leaks.

Reports problems and changes nothing, so every cleaning decision is explicit.

    python inference/audit_dataset.py data/VisDrone --out docs/dataset-audit.json
"""

import argparse
import hashlib
import json
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np

IMAGE_TYPES = {".jpg", ".jpeg", ".png"}
TINY_PIXELS = 8  # boxes thinner than this at training size are nearly unlearnable


def check_label(line: str, classes: int) -> tuple[str | None, tuple[int, float, float] | None]:
    """Return (problem, None) or (None, (class, width, height))."""
    parts = line.split()
    if len(parts) != 5:
        return "wrong_field_count", None
    try:
        cls, (x, y, w, h) = int(parts[0]), map(float, parts[1:])
    except ValueError:
        return "not_a_number", None
    if not 0 <= cls < classes:
        return "unknown_class", None
    if not (w > 0 and h > 0):
        return "empty_box", None
    slack = 1e-3
    if x - w / 2 < -slack or y - h / 2 < -slack or x + w / 2 > 1 + slack or y + h / 2 > 1 + slack:
        return "outside_image", None
    return None, (cls, w, h)


def read_image(path: Path) -> tuple[str, tuple[int, int] | None]:
    """Return the file hash and (height, width), or None for an unreadable image."""
    data = path.read_bytes()
    image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR) if data else None
    return hashlib.sha256(data).hexdigest(), None if image is None else image.shape[:2]


def audit(root: Path, classes: int, imgsz: int) -> dict:
    report: dict = {"splits": {}, "examples": defaultdict(list)}
    seen: dict[str, tuple[str, str]] = {}
    duplicates = leaks = 0

    def example(kind: str, where: str) -> None:
        if len(report["examples"][kind]) < 5:
            report["examples"][kind].append(where)

    for split_dir in sorted(p for p in (root / "images").iterdir() if p.is_dir()):
        split = split_dir.name
        problems, per_class = Counter(), Counter()
        images = boxes = tiny = 0
        paths = sorted(p for p in split_dir.iterdir() if p.suffix.lower() in IMAGE_TYPES)
        # OpenCV releases the GIL while decoding, so threads help here.
        with ThreadPoolExecutor(8) as pool:
            loaded = list(pool.map(read_image, paths))
        for path, (digest, shape) in zip(paths, loaded, strict=True):
            images += 1
            if digest in seen:
                other_split, other = seen[digest]
                duplicates += 1
                if other_split != split:
                    leaks += 1
                    example("split_leak", f"{other_split}/{other} = {split}/{path.name}")
            else:
                seen[digest] = (split, path.name)

            if shape is None:
                problems["corrupt_image"] += 1
                example("corrupt_image", f"{split}/{path.name}")
                continue
            scale = imgsz / max(shape)

            label = root / "labels" / split / f"{path.stem}.txt"
            if not label.exists():
                problems["missing_label"] += 1
                example("missing_label", f"{split}/{path.name}")
                continue
            lines = [line for line in label.read_text().splitlines() if line.strip()]
            if len(lines) != len(set(lines)):
                problems["repeated_box"] += len(lines) - len(set(lines))
                example("repeated_box", f"{split}/{label.name}")
            for line in lines:
                problem, box = check_label(line, classes)
                if problem:
                    problems[problem] += 1
                    example(problem, f"{split}/{label.name}: {line}")
                    continue
                cls, w, h = box
                boxes += 1
                per_class[cls] += 1
                if min(w * shape[1], h * shape[0]) * scale < TINY_PIXELS:
                    tiny += 1
        report["splits"][split] = {
            "images": images,
            "boxes": boxes,
            "tiny_box_share": round(tiny / boxes, 3) if boxes else 0,
            "per_class": dict(sorted(per_class.items())),
            "problems": dict(problems),
        }
    report["duplicate_images"] = duplicates
    report["cross_split_leaks"] = leaks
    report["imgsz_for_tiny_boxes"] = imgsz
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--classes", type=int, default=10)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    text = json.dumps(audit(args.root, args.classes, args.imgsz), indent=2)
    print(text)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text + "\n", encoding="utf-8")
