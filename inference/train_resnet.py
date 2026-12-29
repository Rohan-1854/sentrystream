"""Train ResNet18 to tell cars, vans, trucks and buses apart in small aerial crops.

    python inference/train_resnet.py --epochs 6

Starts from ImageNet weights. The best epoch is chosen on the validation split, and the
test split is used once, at the end.
"""

import argparse
import json
import time
from pathlib import Path

import torch
from torch import nn
from torch.utils.data import DataLoader
from torchvision import datasets, transforms
from torchvision.models import resnet18

MEAN, STD = (0.485, 0.456, 0.406), (0.229, 0.224, 0.225)


def loader(folder: Path, size: int, batch: int, train: bool) -> DataLoader:
    steps = [transforms.Resize((size, size))]
    if train:
        steps += [
            transforms.RandomHorizontalFlip(), transforms.RandomVerticalFlip(),  # from above, any direction is normal
            transforms.RandomAffine(20, translate=(0.08, 0.08), scale=(0.85, 1.15)),
            transforms.ColorJitter(0.3, 0.3, 0.2),
        ]
    steps += [transforms.ToTensor(), transforms.Normalize(MEAN, STD)]
    data = datasets.ImageFolder(str(folder), transforms.Compose(steps))
    return DataLoader(data, batch, shuffle=train, num_workers=2 if train else 0, pin_memory=True, drop_last=train)


@torch.no_grad()
def confusion(model: nn.Module, data: DataLoader, device: str) -> torch.Tensor:
    """Rows are the true class, columns the predicted one."""
    model.eval()
    classes = len(data.dataset.classes)
    table = torch.zeros(classes, classes, dtype=torch.long)
    for images, labels in data:
        guess = model(images.to(device)).argmax(1).cpu()
        table += torch.bincount(labels * classes + guess, minlength=classes**2).reshape(classes, classes)
    return table


def summary(table: torch.Tensor) -> dict:
    right = table.diag().float()
    recall, precision = right / table.sum(1).clamp(min=1), right / table.sum(0).clamp(min=1)
    f1 = 2 * recall * precision / (recall + precision).clamp(min=1e-9)
    return {"accuracy": round((right.sum() / table.sum()).item(), 4), "macro_f1": round(f1.mean().item(), 4),
            "recall": [round(v, 3) for v in recall.tolist()], "confusion": table.tolist()}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--data", type=Path, default=Path("data/crops"))
    parser.add_argument("--start", type=Path, default=Path("data/weights/resnet18-f37072fd.pth"))
    parser.add_argument("--out", type=Path, default=Path("data/weights/resnet18-vehicles.pt"))
    parser.add_argument("--epochs", type=int, default=6)
    parser.add_argument("--batch", type=int, default=64)
    parser.add_argument("--size", type=int, default=96)
    args = parser.parse_args()
    torch.manual_seed(0)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    train, val, test = (loader(args.data / s, args.size, args.batch, s == "train") for s in ("train", "val", "test"))
    model = resnet18()
    model.load_state_dict(torch.load(args.start, weights_only=True))
    model.fc = nn.Linear(model.fc.in_features, len(train.dataset.classes))
    model.to(device)
    counts = torch.bincount(torch.tensor(train.dataset.targets)).float()
    loss_of = nn.CrossEntropyLoss(weight=(counts.sum() / counts / len(counts)).to(device), label_smoothing=0.05)
    optimiser = torch.optim.AdamW(model.parameters(), lr=3e-4, weight_decay=0.05)
    schedule = torch.optim.lr_scheduler.OneCycleLR(optimiser, 6e-4, epochs=args.epochs, steps_per_epoch=len(train))
    scaler = torch.amp.GradScaler(device)
    best, history = -1.0, []
    for epoch in range(1, args.epochs + 1):
        started, total = time.monotonic(), 0.0
        model.train()
        for images, labels in train:
            with torch.autocast(device):
                loss = loss_of(model(images.to(device, non_blocking=True)), labels.to(device))
            optimiser.zero_grad()
            scaler.scale(loss).backward()
            scaler.step(optimiser)
            scaler.update()
            schedule.step()
            total += loss.item()
        result = summary(confusion(model, val, device))
        history.append({"epoch": epoch, "loss": round(total / len(train), 4), **result})
        print(f"epoch {epoch}/{args.epochs} loss {total / len(train):.3f} val accuracy {result['accuracy']:.3f} "
              f"macro F1 {result['macro_f1']:.3f} in {time.monotonic() - started:.0f}s", flush=True)
        if result["macro_f1"] > best:
            best = result["macro_f1"]
            torch.save({"model": model.state_dict(), "classes": train.dataset.classes, "size": args.size}, args.out)
    model.load_state_dict(torch.load(args.out, weights_only=True)["model"])
    final = summary(confusion(model, test, device))
    print("test", final)
    report = {"classes": train.dataset.classes, "train_counts": counts.int().tolist(), "history": history, "test": final}
    Path("docs/resnet.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
