# Known limitations

**What is simulated**
- Feeds are recordings or drawn clips played as if live. No drone or live camera has been connected.
- Drone positions are simulated. They are not GPS readings.
- By default, detections are saved ones played back. Only `inference/streams.py` and `inference/worker.py` run the model.

**The model**
- No independent test exists for our own clips. The 21 checked frames started from boxes made by the two models being
  compared, and many were left unchanged.
- Validation images also helped pick the best checkpoint, so those scores are slightly optimistic.
- Small objects are often missed: recall on VisDrone at image size 1280 is 0.42.
- `van` and `bicycle` are weak classes.
- ResNet was trained and measured but is not in the live system.

**The system**
- One machine, one Kafka broker, one PostgreSQL. No failover, and it has never been deployed.
- Zones are drawn on the picture, so they only fit while the camera holds still.
- Traffic is plain HTTP. Do not open it to a network you do not trust.
- There are logs and health checks, but no metrics or tracing.
- The assistant sometimes gets details wrong. The dashboard shows the exact counts from the database.

- Alerts are not repeated after a crash as long as each feed has one worker at a time, which finishes one run before the next.
  Two workers sending different runs of one feed would lose frames.
- The events service remembers the last 50 runs of a feed. If Kafka's position is reset and older runs are read again, their
  alerts can appear twice.

**Not done yet**
- This version still needs a full check of REST, GraphQL, roles, sessions, migrations, Kafka delivery and PDF reports together.
- It has not been installed from a clean copy.
- The Android app has never run on a phone.
- GitHub Actions has never run.
- The terms for the VisDrone images are not confirmed.
