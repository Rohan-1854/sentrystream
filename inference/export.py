"""Convert the trained model to TensorRT (or ONNX) for the live system.

    python inference/export.py --sizes 1280 448

The engine only works on the GPU and driver it was made on, so it is not in Git.
"""

import argparse
import shutil
from pathlib import Path

from ultralytics import YOLO

SHAPES = {1280: (736, 1280), 960: (544, 960), 640: (384, 640), 448: (256, 448)}  # 16:9, in steps of 32

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--weights", type=Path, default=Path("data/weights/visdrone-yolo26n-best.pt"))
    parser.add_argument("--sizes", nargs="+", type=int, default=[1280, 448], choices=SHAPES)
    parser.add_argument("--format", default="engine", choices=["engine", "onnx"])
    parser.add_argument("--batch", type=int, default=4, help="largest batch the engine accepts")
    args = parser.parse_args()
    for size in args.sizes:
        made = YOLO(args.weights).export(format=args.format, imgsz=SHAPES[size], half=args.format == "engine",
                                         dynamic=True, batch=args.batch, device=0)
        target = args.weights.with_name(f"{args.weights.stem}-{size}.{args.format}")
        shutil.move(made, target)
        print("saved", target, f"{target.stat().st_size / 1e6:.1f} MB", flush=True)
