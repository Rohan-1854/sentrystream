"""Fine-tune YOLO26n on VisDrone, sized for a 4 GB GPU.

    python inference/train.py --time-one-epoch     # measure before committing to a long run
    python inference/train.py --epochs 60          # full run
    python inference/train.py --resume             # continue after an interruption
"""

import argparse
import time
from pathlib import Path

from ultralytics import YOLO

ROOT = Path(__file__).resolve().parent.parent
RUNS = ROOT / "runs"
WEIGHTS = ROOT / "data" / "weights"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", default="VisDrone.yaml")
    parser.add_argument("--start", type=Path, default=WEIGHTS / "yolo26n.pt", help="weights to start from")
    parser.add_argument("--close-mosaic", type=int, default=10, help="last epochs with ordinary pictures")
    parser.add_argument("--name", default="visdrone-yolo26n")
    parser.add_argument("--epochs", type=int, default=60)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--imgsz", type=int, default=640)
    parser.add_argument("--workers", type=int, default=1)  # validation starts twice as many more; each uses about 0.7 GB of RAM
    parser.add_argument("--patience", type=int, default=100)  # the last, low learning-rate epochs often help
    parser.add_argument("--time-one-epoch", action="store_true")
    parser.add_argument("--resume", action="store_true")
    args = parser.parse_args()

    if args.resume:
        YOLO(RUNS / args.name / "weights" / "last.pt").train(resume=True, workers=args.workers, patience=args.patience)
        return

    WEIGHTS.mkdir(parents=True, exist_ok=True)
    started = time.monotonic()
    YOLO(args.start).train(
        data=args.data,
        epochs=1 if args.time_one_epoch else args.epochs,
        batch=args.batch,
        imgsz=args.imgsz,
        workers=args.workers,
        project=str(RUNS),
        name="timing" if args.time_one_epoch else args.name,
        exist_ok=args.time_one_epoch,
        patience=args.patience,
        seed=0,
        close_mosaic=args.close_mosaic,
        plots=not args.time_one_epoch,
    )
    print(f"finished in {(time.monotonic() - started) / 60:.1f} minutes")


if __name__ == "__main__":
    main()
