# Tasks

Owner is who may edit the files. Status: TODO, DOING, REVIEW (done, waiting for Codex), DONE (checked by running it).

| # | P | Task | Owner | Status |
|---|---|---|---|---|
| 1 | P0 | Synthetic demo so a clean copy runs | Claude | DONE |
| 2 | P0 | Run the full stack in Docker and check it in the browser | Claude | DONE on the clean copy, 12 of 12 checks and in Chrome |
| 3 | P0 | Install from a clean copy using only the README | Claude | DONE |
| 4 | P0 | Services and assistant tests against real PostgreSQL, Redis and RabbitMQ | Claude | DONE: 45 and 6 pass, none skipped |
| 5 | P0 | Repeat the crash test and load test on synthetic clips, save the results | Claude | DONE |
| 6 | P0 | Measure TensorRT and PyTorch times again and save them | Claude | DONE: docs/speed.json |
| 7 | P0 | Compare the finished model with the old one, choose, document | Claude | DONE: VisDrone model stays live |
| 8 | P0 | README and CV contain only claims listed in docs/VALIDATION.md | Claude | DONE |
| 9 | P0 | Independent review: login and sessions, event processing, SQL | Codex | DONE: no blocker for the local release |
| 13 | P0 | Alerts repeated when Kafka resends the end of an old run | Claude | DONE: test fails without the fix, passes with it |
| 10 | P1 | Run the app on an Android phone with Expo Go | Claude, Rohan | DONE: found and fixed one bug |
| 11 | P1 | First GitHub Actions run | Claude | DONE: 6 of 6 jobs pass, load test too |
| 12 | P1 | Confirm the VisDrone and UVH-26 terms | Claude | DONE: UVH-26 is CC BY 4.0, VisDrone names no licence |
| 14 | P1 | Web look, accessible feedback, and showing replay apart from the connection (`web/src`, demo labels in the API), on its own branch | Codex | DONE: merged and checked in the browser |
| 15 | P0 | Run the stronger end-to-end check on a new clean copy with an empty database | Claude | DONE: 12 of 12 |
| 16 | P1 | Demo video | Claude, Rohan | DOING: phone scene and voice are missing |
| 17 | P2 | Test `dev/responsive-replay` in the browser and merge it after 31 December | Claude | TODO |
| 18 | P0 | A notification could be sent twice when asked for twice at once | Claude | DONE: test fails without the fix, passes with it |
| 19 | P0 | A retried notification could be lost when the database was slow | Codex | DONE: checked on real RabbitMQ |
| 20 | P1 | PDF summary counted only the listed 5,000 incidents | Claude | DONE |
| 21 | P2 | Model card and evidence check | Codex | DONE: merged |
| 22 | P0 | Phone queue could lose or repeat an answer in rare cases | Codex | REVIEW: merged and tested, waits for the phone scene |
| 23 | P1 | Version of the dashboard that runs without a server | Claude | REVIEW: on `feature/browser-version`, not hosted |
