# Decisions

| # | Decision | Why |
|---|---|---|
| 1 | Kafka for detections, BullMQ for reports, RabbitMQ for notifications | Kafka keeps order per stream and can replay. BullMQ runs jobs. RabbitMQ handles retries and a failed queue. Kafka could do the last job too; RabbitMQ is partly here to learn it |
| 2 | Save position, alerts and outgoing messages in one PostgreSQL transaction | A crash cannot leave an alert without its message, or count a frame twice |
| 3 | The worker saves its position only after Kafka confirms | Frames may be sent twice but never lost; the events service drops repeats |
| 4 | SQL counts, the language model only words the answer | The small model miscounted and named the wrong busiest zone |
| 5 | A new copy plays drawn clips from `demo/` (30 Dec) | The real clips are not in Git, so the demo could not run at all. Drawn clips need no licence, download or graphics card |
| 6 | Keep the VisDrone model live (30 Dec) | The continued model is better on road-camera images (0.650 against 0.145), but scored lower on 21 frames of our drone clips (0.590 against 0.687). The clip test is biased, so this is the cautious choice, not proof |
| 7 | Unmeasured or unlogged numbers leave the README until measured again (30 Dec) | The TensorRT and PyTorch time comparison had no saved result |
| 8 | Codex works in its own folder, `E:\sentrystream-review`, on branch `review/release-evidence` | Two tools switching branches in one folder would overwrite each other |
| 9 | Something first seen inside a zone counts as "inside" (30 points), not "entered" (60) (30 Dec) | In one round of `town-road`, 13 of 26 alerts said "entered" for vehicles the system never saw enter. They still raise an alert, and become serious after 10 seconds |
| 10 | The browser version imports the real alert engine and only ports the tracker (30 Dec) | A second copy of the rules could drift. The Python tracker cannot run in a page, so a test compares the port with Python's results |
