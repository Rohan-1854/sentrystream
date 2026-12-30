# Known limitations

**What is simulated**
- Feeds are recordings or drawn clips played as if live. No drone or live camera has been connected.
- Drone positions are simulated. They are not GPS readings.
- By default, detections are saved ones played back. Only `inference/streams.py` and `inference/worker.py` run the model.

**The model**
- No independent test exists for our own clips. The 21 checked frames started from boxes made by the live model and by the
  continued model after 7 epochs, and many were left unchanged. The finished model (epoch 10) did not supply any, so the
  comparison favours the live one.
- Validation images also helped pick the best checkpoint, so those scores are slightly optimistic.
- Small objects are often missed: recall on VisDrone at image size 1280 is 0.42.
- `van` and `bicycle` are weak classes.
- ResNet was trained and measured but is not in the live system.

**The system**
- A vehicle that is lost and found again inside a zone gets a new number, and so a second alert.
- The Android app was tried on one phone through Expo Go. There is no installable build, and iPhone was not tried.
- Short clips repeat, so busy ones raise many alerts: about one a second with our real road clips.
- The assistant also answers questions that have nothing to do with alerts, and still lists alerts as sources.
- Notifications are made for one worker. After a crash, or with several workers, one can be sent twice.
- One machine, one Kafka broker, one PostgreSQL. No failover, and it has never been deployed.
- Zones are drawn on the picture, so they only fit while the camera holds still. Of our five road clips, two are still enough.
- Traffic is plain HTTP. Do not open it to a network you do not trust.
- There are logs and health checks, but no metrics or tracing.
- The assistant sometimes gets details wrong. The dashboard shows the exact counts from the database.

- Alerts are not repeated after a crash as long as each feed has one worker at a time, which finishes one run before the next.
  Two workers sending different runs of one feed would lose frames.
- The events service remembers the last 50 runs of a feed. If Kafka's position is reset and older runs are read again, their
  alerts can appear twice.

**Browser version (`web/browser`)**
- It plays two drawn clips with exact boxes. No model runs, so it says nothing about detection quality.
- One tab stands in for Kafka, PostgreSQL and the API. It shows the alert rules and recovery, not how the services behave.
- Questions are answered by counting words it knows, not by a language model.
- It keeps the newest 2,000 alerts. Counts and reports cover only those.
- Two tabs open at once each keep their own alerts, and the last one to save wins.

**Not done yet**
- The VisDrone page and repository name no licence (checked 30 Dec 2026), so permission for commercial use is unknown. No VisDrone
  image, label or trained model is in this repository.
