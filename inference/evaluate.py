"""Measure accuracy and speed on the VisDrone validation images at several image sizes.

    python inference/evaluate.py --sizes 640 960 1280
"""

import argparse
import json
from pathlib import Path

from ultralytics import YOLO

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", default="data/weights/visdrone-yolo26n-best.pt")
    parser.add_argument("--data", default="VisDrone.yaml")
    parser.add_argument("--sizes", nargs="+", type=int, default=[640, 960, 1280])
    parser.add_argument("--batch", type=int, default=2)
    parser.add_argument("--out", type=Path, default=Path("docs/accuracy.json"))
    args = parser.parse_args()
    results = json.loads(args.out.read_text(encoding="utf-8")) if args.out.exists() else {}
    for size in args.sizes:
        r = YOLO(args.weights).val(data=args.data, split="val", imgsz=size, batch=args.batch, workers=0,
                                   plots=False, verbose=False, project=str(Path("runs").resolve()),
                                   name="final-val", exist_ok=True)
        name = f"{Path(args.weights).stem}@{size}"
        if args.data != "VisDrone.yaml":
            name += f" on {Path(args.data).stem}"
        results[name] = {
            "precision": round(r.box.mp, 4), "recall": round(r.box.mr, 4),
            "map50": round(r.box.map50, 4), "map50_95": round(r.box.map, 4),
            "model_ms": round(r.speed["inference"], 1),
            "map50_by_class": {r.names[int(c)]: round(float(r.box.ap50[i]), 3) for i, c in enumerate(r.box.ap_class_index)},
        }
        args.out.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
        print("RESULT", name, json.dumps(results[name]), flush=True)
