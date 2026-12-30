# Tasks

Owner is who may edit the files. Status: TODO, DOING, REVIEW (done, waiting for Codex), DONE (checked by running it).

| # | P | Task | Owner | Status |
|---|---|---|---|---|
| 1 | P0 | Synthetic demo so a clean copy runs | Claude | DOING: made, not yet run in Docker |
| 2 | P0 | Run the full stack in Docker and check it in the browser | Claude | TODO, after training (memory) |
| 3 | P0 | Install from a clean copy using only the README | Claude | TODO, after 2 |
| 4 | P0 | Services and assistant tests against real PostgreSQL, Redis and RabbitMQ | Claude | TODO, after training; last full pass at f650983 |
| 5 | P0 | Repeat the crash test and load test on synthetic clips, save the results | Claude | TODO, after 2 |
| 6 | P0 | Measure TensorRT and PyTorch times again and save them | Claude | TODO, after training |
| 7 | P0 | Compare the finished model with the old one, choose, document | Claude | DOING: training |
| 8 | P0 | README and CV contain only claims listed in docs/VALIDATION.md | Claude | DOING |
| 9 | P0 | Independent review: login and sessions, event processing, SQL | Codex | DOING |
| 13 | P0 | Alerts repeated when Kafka resends the end of an old run | Claude | DOING: fix and test written, not yet run on a database |
| 10 | P1 | Run the app on an Android phone with Expo Go | Claude, Rohan | TODO, after 2 |
| 11 | P1 | First GitHub Actions run | Claude | BLOCKED: needs Rohan's approval to publish |
| 12 | P1 | Confirm the VisDrone and UVH-26 terms | Claude | TODO |
