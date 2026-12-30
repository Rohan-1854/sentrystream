# SentryStream

[![CI](https://github.com/Rohan-1854/sentrystream/actions/workflows/ci.yml/badge.svg)](https://github.com/Rohan-1854/sentrystream/actions/workflows/ci.yml)

SentryStream plays several recorded drone feeds as if they were live, finds and follows people and vehicles in them, and
raises an alert when one enters a restricted zone or stays in it. It misses some, mostly small ones. Operators see the feeds, a map and the alerts live in the browser,
and acknowledge alerts from an Android app, which was tried on a real phone in Expo Go, including
acknowledging without a connection.

It runs on one laptop with a 4 GB graphics card.

```mermaid
flowchart LR
  V[Video feeds] --> W["Vision worker (Python)<br/>YOLO26 on TensorRT, tracker"]
  W -->|detections| K[(Kafka)]
  K --> E["Events service (NestJS)<br/>zones, scoring"]
  E --> P[(PostgreSQL)]
  E -->|alerts| K
  K --> A["API (NestJS)<br/>REST, GraphQL, Socket.IO"]
  P --> A
  A --> D[React dashboard]
  A --> M[React Native app]
  A -->|report jobs| R[(Redis, BullMQ)] --> J[PDF reports]
  K --> N[Notifier] --> Q[(RabbitMQ)] --> H[Webhook]
  A --> S["Assistant<br/>pgvector, local language model"]
```

## Run it

You need Docker, and internet for the first build. No footage or graphics card: by default no model runs. The project plays
two **synthetic** clips from `demo/`, drawn by `inference/make_demo.py`, with their exact boxes saved next to them.

```sh
cp .env.example .env          # then change the passwords
docker compose up --build     # dashboard on http://localhost:8080
```

Log in as `admin` or `operator` with the passwords from `.env`. Both clips start with a zone, so alerts appear
while they play.

To play your own clips, put them in `data/videos/NAME.mp4` with saved detections in `data/detections/NAME.json`
(`inference/cache_detections.py` makes them), and set `CLIPS_DIR=./data` in `.env`.

To ask questions about past alerts, fetch the models once (1.1 GB) and add the assistant:

```sh
sh assistant/get-models.sh
docker compose --profile assistant up --build
```

For the phone app, set `WEB_BIND=0.0.0.0` in `.env` and run `docker compose up -d web` again. Then run `npm ci` and `npx expo start` in `mobile/`, and log in with the address
`YOUR-PC-IP:8080`. This opens the dashboard to everyone on that Wi-Fi, without encryption.

To run the real model on an NVIDIA card, stop `replay` and use `inference/streams.py` or `inference/worker.py`.

### Without a server

The same dashboard can run entirely in one browser tab, on the two drawn clips:

```sh
cd web && npm ci && npm run build:browser && npm run preview:browser   # http://127.0.0.1:5175
```

`web/dist-browser` is under 1 MB of plain files, so any web host can serve it. It uses the same alert engine file as the events
service and a TypeScript port of the Python tracker. A button simulates an interruption, then compares that round's alerts with an
undisturbed one. The "Publish the browser demo" workflow puts it on GitHub Pages when started by hand. It has no Kafka, database, login or language model, and alerts stay in the visitor's browser.

## How it works

**Built so that a worker crash does not lose or double an alert.** The worker sends its detections, waits for Kafka to confirm, and
only then saves its position. The events service stores its position, the alerts and the outgoing messages in one database
transaction, and skips frames it has already handled. In a test, killing the Python worker twice during a run gave the
same alerts as an undisturbed run
(`python inference/kill_check.py`).

**All feeds share one model.** Frames that arrive within 4 ms of each other go through the graphics card together.

**Alerts have a score.** Moving toward a zone gives 10 points, three or more people together 30, being first seen
inside it 30, staying over 10 seconds 30, and entering 60. From 30 points the level is "check", and from 60 "serious". These are fixed rules tried on
recorded and drawn clips, not proven thresholds.

**Kafka, BullMQ and RabbitMQ each have a job.** Kafka carries the ordered stream of detections and can replay it. BullMQ
runs report jobs, and the PDF is drawn in a worker thread so the event loop stays free. RabbitMQ delivers
notifications, with a delay between retries and a queue for those that keep failing. Kafka could do that last job
too; RabbitMQ is here partly to learn it.

**The assistant does not count.** SQL works out every number, and the language model only puts it into words. In early tests the
model named the wrong zone as the busiest, so the database makes that comparison too.

**Security.** Access tokens last 10 minutes. Refresh tokens are replaced on every use, and using an old one ends the
session. The browser keeps them in a cookie that scripts cannot read, and the phone in its encrypted keystore. Repeating an
acknowledge request with the same key has no second effect.

## Results

Measured on a laptop with an NVIDIA RTX 3050 (4 GB). [docs/VALIDATION.md](docs/VALIDATION.md) lists the evidence for each number,
and which ones still have to be repeated.

| What | Result |
|---|---|
| Finding objects in drone images (VisDrone, 548 validation images) | mAP50 0.396, up from 0.302, by raising the image size from 640 to 1280 |
| Time per frame at 1280, whole call | 16 to 19 ms with TensorRT, 31 to 34 ms with PyTorch (medians of two runs) |
| Four recorded feeds at once, every second frame analysed | 95 frames a second in total, median delay 52 ms, 95th percentile 120 ms |
| Events service, 8 feeds with 30 made-up objects per frame | 3,031 and 3,983 frames a second in two runs, 3,212 on GitHub's machine |
| Naming vehicles (5,170 from the VisDrone test images) | YOLO 82.7%, ResNet18 81.4%, both together 84.6% |
| Hourly chart query, 300,000 made-up alerts | 4.8 ms, was 169 ms (medians of five runs, [why](docs/DATABASE.md)) |
| Assistant, 17 questions with known answers | 15 answered correctly, about 4 seconds each on the processor. One of those also gave a wrong extra detail. The prompt was improved on these questions, so this is a check, not an accuracy figure |

## Limits

The full list is in [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md).

- The clips are recordings played as if they were live, and the drone positions are simulated.
- Zones are drawn on the picture, so they only fit while the camera holds still. Of the five clips, `town-road` and
  `lake-highway` do; in the other three the drone flies forward.
- ResNet is trained and measured, but not yet part of the live system.
- With an extra look for large, close vehicles turned on, the laptop keeps up with two feeds instead of four.
- The assistant uses a small language model, which sometimes gets details wrong. The dashboard shows the exact counts from the
  database under every answer.
- Everything runs on one machine, with one copy of Kafka and PostgreSQL.

## Tests

```sh
pip install pytest numpy opencv-python-headless confluent-kafka
pytest                              # vision worker and tracker
npm --prefix services ci            # once for each folder: services, assistant, web, mobile
npm --prefix services test          # needs DATABASE_URL, REDIS_URL and RABBITMQ_URL, otherwise those tests are skipped
npm --prefix assistant test         # needs DATABASE_URL
npm --prefix web test
npm --prefix mobile test
node infra/checks/end-to-end.mjs   # the whole system with the synthetic clips, while it runs
```

GitHub Actions runs them on every push to `main`, except the last one, and builds the images. The load test is started by hand
from the Actions tab.

## How it was built

Written by Rohan Raj with AI assistance: Claude Code for most of the implementation, and OpenAI Codex for reviews,
the dashboard redesign and the replay label in the API. Decisions are in
[DECISIONS.md](DECISIONS.md) and the review conversation is in [chat.md](chat.md).

## Licence

AGPL-3.0, because the YOLO library uses it. Sources of clips, images and models are in [docs/CREDITS.md](docs/CREDITS.md).
