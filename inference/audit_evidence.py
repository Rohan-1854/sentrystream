"""Audit saved research evidence without importing ML libraries or opening a model as code."""

import argparse
import hashlib
import json
import math
import re
from pathlib import Path
from statistics import mean

ROOT = Path(__file__).resolve().parents[1]
WEIGHTS = {"old": "visdrone-yolo26n-best.pt", "new": "india-yolo26n-best.pt"}
SPLITS = ("uvh26_330_images", "visdrone_548_images_merged_classes")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def score(value, name):
    require(type(value) in (float, int) and 0 <= value <= 1, f"{name}: expected a fraction between 0 and 1")
    return value


def count(value, name):
    require(type(value) is int and value >= 0, f"{name}: expected a nonnegative integer")
    return value


def audit(report):
    require(report["live_model"] in WEIGHTS, "unknown model reference")
    for split in SPLITS:
        for model in (*WEIGHTS, "new_after_7_epochs"):
            row = report["validation"][split][model]
            label = f"{split}/{model}"
            for field in ("precision", "recall", "map50", "map50_95"):
                score(row[field], f"{label}/{field}")
            require(row["map50_95"] <= row["map50"], f"{label}: check metric ordering")
            require(bool(row["map50_by_class"]), f"{label}: missing classes")
            for name, value in row["map50_by_class"].items():
                score(value, f"{label}/{name}")

            # Class APs have three decimal places and the aggregate has four.
            require(
                math.isclose(mean(row["map50_by_class"].values()), row["map50"], abs_tol=0.000550001),
                f"{label}: validation mAP50 disagrees with class AP50",
            )

    baseline = None
    summary = {}
    for model in WEIGHTS:
        row = report["own_clips"][model]
        classes = {}
        common = []
        for name, item in row["by_class"].items():
            classes[name] = count(item["objects"], name)
            ap = score(item["ap50"], name)
            if classes[name] >= 10:
                common.append(ap)
        require(common, f"{model}: no eligible classes")
        reported = score(row["map50_common_classes"], model)
        require(
            math.isclose(mean(common), reported, abs_tol=0.000500001),
            f"{model}: common-class mAP50 disagrees with class AP50",
        )
        clips = {}
        for name, item in row["clips"].items():
            clips[name] = count(item["objects"], name)
            require(count(item["found"], name) <= clips[name], f"{name}: found exceeds references")
            count(item["wrong"], name)
        require(sum(classes.values()) == sum(clips.values()), f"{model}: inconsistent reference totals")
        if baseline is not None:
            require((classes, clips) == baseline, "different reference populations")
        baseline = classes, clips
        summary[model] = {
            "references": sum(classes.values()),
            "eligible_classes": len(common),
            "common_class_map50": reported,
        }
    return summary


def verify_weights(folder, validation):
    results = {}
    for model, filename in WEIGHTS.items():
        pattern = r"^\|\s*`" + re.escape(filename) + r"`\s*\|\s*`([a-fA-F0-9]{64})`\s*\|\s*$"
        expected = re.findall(pattern, validation, flags=re.MULTILINE)
        require(len(expected) == 1, f"{filename}: expected one SHA-256 in VALIDATION.md")
        with (folder / filename).open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        require(digest == expected[0].lower(), f"{filename}: SHA-256 mismatch")
        results[model] = digest
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--weights", type=Path, help="Verify both documented checkpoint files in this directory")
    args = parser.parse_args()
    docs = ROOT / "docs"
    try:
        report = json.loads((docs / "model-comparison.json").read_text(encoding="utf-8-sig"))
        summary = audit(report)
        hashes = (
            verify_weights(args.weights, (docs / "VALIDATION.md").read_text(encoding="utf-8-sig"))
            if args.weights
            else None
        )
    except (KeyError, ValueError, TypeError, OSError, AttributeError) as exc:
        parser.exit(1, f"Evidence check failed: {exc}\n")
    print(
        json.dumps(
            {
                "consistency": "passed",
                "model_assisted_labels": summary,
                "checkpoint_sha256": hashes or "not checked",
                "independent_benchmark": False,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
