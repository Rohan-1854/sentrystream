# Validation

Laptop: Windows 11, NVIDIA RTX 3050 (4 GB). **Verified** means a saved result or a command run on the date shown.

## Verified

| Claim | Evidence |
|---|---|
| Python 19 tests pass, ruff clean | `pytest`, `ruff check .`, 30 Dec 2026 |
| Web 4 and mobile 5 tests pass, types are correct | `npx vitest run`, `npx tsc --noEmit`, 30 Dec 2026 |
| Services engine tests: 8 pass, run separately by Codex | `npm test -- engine.test.ts`, 30 Dec 2026. No database involved |
| Services and assistant types are correct | `npx tsc --noEmit`, 30 Dec 2026 |
| No password from `.env` and no known key format in Git history | Searched all 20 commits up to 069a725 |
| mAP50 on 548 VisDrone validation images: 0.302 at size 640, 0.396 at 1280 (mAP50-95: 0.169, 0.231) | [accuracy.json](accuracy.json) |
| Continued training, 7 epochs: mAP50 on 330 UVH-26 road-camera images 0.145 to 0.623, on VisDrone 0.393 to 0.412 (merged classes) | [model-comparison.json](model-comparison.json). These images also helped choose the checkpoint, so the scores are slightly optimistic |
| On our own 21 frames the two models score 0.689 (new) and 0.690 (old) mAP50 on classes with 10 or more objects | [model-comparison.json](model-comparison.json), repeated by Codex from saved detections; not an independent benchmark |
| Of 752 objects in those frames, the new model overlaps 559 and the old one 699 | Same file. Counts any class name as a match, at confidence 0.3 and overlap 0.5, so this is not AP and not accuracy |
| Naming 5,170 vehicles: YOLO 82.7%, ResNet18 81.4%, both 84.6% accuracy | [classifiers.json](classifiers.json) |
| Four recorded feeds at once, every second frame analysed: 95 frames a second in total, median delay 52 ms, 95th percentile 120 ms | [streams.json](streams.json); live model, one run |
| Assistant: 15 of 17 known questions | [assistant.json](assistant.json); the prompt was tuned on these questions |
| The drawn clips decode without errors and every saved box is valid (864 frames each) | Checked by Codex with ffprobe and ffmpeg, 30 Dec 2026. File structure only |

## Reported earlier, no saved result yet

These came from runs in earlier sessions. Do not quote them until they are repeated.

| Claim | How to repeat |
|---|---|
| Killing the worker twice gives the same 30 alerts | `python inference/kill_check.py` |
| Events service handles 664 frames a second | `services/src/tools/load-test.ts` |
| Hourly query 209 ms or more, now 2.5 ms | [DATABASE.md](DATABASE.md) has single-run notes, no raw output |
| TensorRT 8.5 ms, PyTorch 14.8 ms per frame | No log found. `accuracy.json` has 13.6 ms for PyTorch |
| All 31 services tests pass with real databases | Last full pass at f650983. Later changes were only type-checked |

## Checkpoints compared

| Model | SHA-256 |
|---|---|
| `visdrone-yolo26n-best.pt` | `1654d14207556712597002811e5eb21e39549c04a258a15bfa497a158709b07a` |
| `india-epoch7.pt` | `d0c7aad63df8380a8d10c293f08781ec07a156b1ebb8d49d5600e85ef920b87e` |
