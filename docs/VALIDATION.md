# Validation

Laptop: Windows 11, NVIDIA RTX 3050 (4 GB). **Verified** means a saved result or a command run on the date shown.

## Verified

| Claim | Evidence |
|---|---|
| Python 34 tests pass, ruff clean | `pytest`, `ruff check .`, 30 Dec 2026 |
| Web 32 (26 of them for the browser version) and mobile 13 tests pass, types are correct | `npx vitest run`, `npx tsc --noEmit`, 30 Dec 2026 |
| The browser version's tracker gives the same tracks as the Python one | `web/browser/browser.test.ts` against `reference.json`, which `inference/browser_reference.py` writes: both drawn clips and a made-up busy scene. Not compared on real footage |
| In the browser version, a crash changes no alert | Same test file: 9 crash moments and one double crash on both clips. Simulated inside one tab, so it does not replace the real process test in [kill-check.json](kill-check.json) |
| All 45 services tests and 6 assistant tests pass on real PostgreSQL, Redis and RabbitMQ, none skipped | `npx vitest run`, 30 Dec 2026 |
| Kafka resending the end of an old run no longer repeats an alert, for the last 50 runs of a feed | `processor.db.test.ts`: fails on the code at 069a725, passes now |
| Services and assistant types are correct | `npx tsc --noEmit`, 30 Dec 2026 |
| No password from `.env` and no known key format in Git history | Searched all 20 commits up to 069a725 |
| A clean clone starts with only the README steps and `.env.example`, in 1 min 37 s | `E:\ss-clean` at 2094319, 30 Dec 2026. The base images were already on the laptop, so a first download takes longer |
| On a fresh install of the frozen version 5cde8f3 with an empty database: login, roles, new alerts from both feeds, a saved acknowledgement that a repeat does not change, a PDF that names a feed, video, and logout on the server | [output](raw/end-to-end.txt), 12 of 12 |
| At 1366x768 and 390x768 nothing is cut off sideways, the replay label shows, and logout holds after a reload | Headless Chrome on that copy, 30 Dec 2026 |
| Boxes sit a median of 4 pixels from the vehicles (95th percentile 8.5) in a 640-pixel picture | 64 samples of the road in `demo-gate`, same browser. A window hidden behind others is slowed by Chrome and shows larger gaps |
| On Rohan's Android phone in Expo Go: login, live alerts, reconnecting, still logged in after a restart, four acknowledgements kept through a restart, one sent in the same second the phone reconnected and saved once, and logout on the server | [request log](raw/phone-test.txt) (the 17:16:15 login was a check from the laptop) and the database, 30 Dec 2026. The first try found a bug: acknowledgements were never sent. Fixed, with a test that fails before |
| A notification asked for twice at the same moment is sent once, with one worker | `notify.db.test.ts`: fails without the fix, passes with it. GitHub Actions found this on 8bb2fda, after it passed on two earlier revisions |
| A retry that returns while the failure is still being saved is not lost, with one worker | `notify.db.test.ts` on real RabbitMQ and `notification-order.test.ts`: both fail on 0719257, pass now. Found by Codex |
| The PDF summary counts every incident of the period, also above the 5,000 it lists | `reports.db.test.ts`, and a real report on 30 Dec 2026: 12,396 incidents, 12,401 in the database a few seconds later while feeds were running |
| The saved model scores agree with each other and both model files match the hashes below | `python inference/audit_evidence.py --weights data/weights`. A check of records, not a new measurement |
| The phone keeps saved answers when a save fails, when one is added during start, and after logout does not bring old ones back | `mobile/src/outbox.test.ts`: all 6 fail on 75d0a36, pass now. Not yet repeated on a real phone |
| First run on GitHub Actions, revision cd85ee6: all 6 jobs pass (Python, services, assistant, web, mobile, images) | [run](https://github.com/Rohan-1854/sentrystream/actions/runs/52747639655), 30 Dec 2026 |
| Killing the worker twice gives the same 7 alerts as an undisturbed run | [kill-check.json](kill-check.json), synthetic clip |
| The same crash test on the recorded road clip `town-road` gives 30 alerts both ways | [kill-check-road.json](kill-check-road.json), 30 Dec 2026. The clip is not in the repository |
| Events service: 3,031 and 3,983 frames a second in two runs on the laptop, 3,212 on a GitHub machine, 8 feeds with 30 objects each | [load-test.json](load-test.json), made-up tracks, one laptop, processing only |
| mAP50 on 548 VisDrone validation images: 0.302 at size 640, 0.396 at 1280 (mAP50-95: 0.169, 0.231) | [accuracy.json](accuracy.json) |
| Continued training on VisDrone and UVH-26, 15 epochs: mAP50 on 330 UVH-26 road-camera images 0.145 to 0.650, on VisDrone 0.393 to 0.424 (merged classes, size 960) | [model-comparison.json](model-comparison.json). These images also helped choose the checkpoint, so the scores are slightly optimistic |
| On these 21 JPEG frames from our own clips, common-class mAP50 was 0.590 for epoch 10 and 0.687 for the old model | [model-comparison.json](model-comparison.json). The labels may favour the old model, so this cannot show which one generalizes better |
| Of 752 objects in those frames, the continued model overlaps 548 and the old one 678 | Same file. Counts any class name as a match, at confidence 0.3 and overlap 0.5, so this is not AP and not accuracy |
| Naming 5,170 vehicles: YOLO 82.7%, ResNet18 81.4%, both 84.6% accuracy | [classifiers.json](classifiers.json) |
| Four recorded feeds at once, every second frame analysed: 95 frames a second in total, median delay 52 ms, 95th percentile 120 ms | [streams.json](streams.json); live model, one run |
| TensorRT took 16 to 19 ms per frame and PyTorch 31 to 34 ms, whole call at size 1280 | [speed.json](speed.json), medians of two runs, 1.6 to 2.2 times faster. Times varied a lot, with a browser open |
| Hourly query on 300,000 made-up alerts: median 169 ms with the first version, 4.8 ms now | [raw output](raw/hourly-query.txt), five runs each, scratch database |
| Assistant in Docker through the API: named the right zone and gave 3,656 serious alerts, the same as the database | Two questions by hand, 30 Dec 2026. Answers took 7 to 17 seconds, with the memory nearly full |
| Assistant: 15 of 17 known questions | [assistant.json](assistant.json); the prompt was tuned on these questions |
| The drawn clips decode without errors and every saved box is valid (864 frames each) | Checked by Codex with ffprobe and ffmpeg, 30 Dec 2026. File structure only |

## Checkpoints compared

| Model | SHA-256 |
|---|---|
| `visdrone-yolo26n-best.pt` | `1654d14207556712597002811e5eb21e39549c04a258a15bfa497a158709b07a` |
| `india-yolo26n-best.pt` | `68ee07dc7cc29e875a12b72cf0612389123015c3aee24479e8e611372996671f` |
