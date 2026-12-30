# Validation

Laptop: Windows 11, NVIDIA RTX 3050 (4 GB). **Verified** means a saved result or a command run on the date shown.

## Verified

| Claim | Evidence |
|---|---|
| Python 19 tests pass, ruff clean | `pytest`, `ruff check .`, 30 Dec 2026 |
| Web 6 and mobile 6 tests pass, types are correct | `npx vitest run`, `npx tsc --noEmit`, 30 Dec 2026 |
| All 36 services tests and 6 assistant tests pass on real PostgreSQL, Redis and RabbitMQ, none skipped | `npx vitest run`, 30 Dec 2026 |
| Kafka resending the end of an old run no longer repeats an alert | `processor.db.test.ts`: fails on the code at 069a725, passes now |
| Services and assistant types are correct | `npx tsc --noEmit`, 30 Dec 2026 |
| No password from `.env` and no known key format in Git history | Searched all 20 commits up to 069a725 |
| mAP50 on 548 VisDrone validation images: 0.302 at size 640, 0.396 at 1280 (mAP50-95: 0.169, 0.231) | [accuracy.json](accuracy.json) |
| Continued training on VisDrone and UVH-26, 15 epochs: mAP50 on 330 UVH-26 road-camera images 0.145 to 0.650, on VisDrone 0.393 to 0.424 (merged classes, size 960) | [model-comparison.json](model-comparison.json). These images also helped choose the checkpoint, so the scores are slightly optimistic |
| On our own 21 frames the continued model is worse: 0.590 mAP50, against 0.687, on classes with 10 or more objects | [model-comparison.json](model-comparison.json). Not independent: starting boxes came from the old model and an earlier version of the new one, which favours those two |
| Of 752 objects in those frames, the continued model overlaps 548 and the old one 678 | Same file. Counts any class name as a match, at confidence 0.3 and overlap 0.5, so this is not AP and not accuracy |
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

## Checkpoints compared

| Model | SHA-256 |
|---|---|
| `visdrone-yolo26n-best.pt` | `1654d14207556712597002811e5eb21e39549c04a258a15bfa497a158709b07a` |
| `india-yolo26n-best.pt` | `68ee07dc7cc29e875a12b72cf0612389123015c3aee24479e8e611372996671f` |
