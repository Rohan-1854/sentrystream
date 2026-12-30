/** Plays one clip from its saved detections, again and again. Follows inference/worker.py and replay.py. */
import { type Detections, newKey } from '../src/api';
import { flightAt, locate } from './flight';
import { type Box, Tracker } from './tracker';

export interface Clip { names: Record<string, string>; frames: number[][][] }
export const FPS = 24, WIDTH = 1280, HEIGHT = 720;
const STRIDE = 2; // analyse every second frame
const EVERY = 25; // frames between checkpoints
const TOO_LATE = 5; // seconds. A sleeping tab starts a new round rather than racing through hours of video.
const round = (value: number, digits: number) => Number(value.toFixed(digits));

export function describe(stream: string, run: string, frame: number, clip: Clip, tracker: Tracker, sentAt: number): Detections {
  const telemetry = flightAt(frame / FPS);
  const found = (clip.frames[frame] ?? []).map((r) => ({ box: r.slice(0, 4) as Box, cls: r[4]!, confidence: r[5]! }));
  const tracks = tracker.update(found).map(({ id, cls, confidence, box: [x1, y1, x2, y2] }) => {
    const [lat, lon] = locate((x1 + x2) / 2, y2, WIDTH, HEIGHT, telemetry);
    return {
      id, class: clip.names[cls] ?? String(cls), confidence: round(confidence, 3), lat: round(lat, 7), lon: round(lon, 7),
      box: [round(x1 / WIDTH, 5), round(y1 / HEIGHT, 5), round(x2 / WIDTH, 5), round(y2 / HEIGHT, 5)] as Box,
    };
  });
  return { stream, run, frame, videoTime: round(frame / FPS, 3), sentAt, telemetry, tracks };
}

/** Every message of one whole round, as if nothing ever stopped. */
export function* wholeRound(stream: string, clip: Clip): Generator<Detections> {
  const tracker = new Tracker();
  for (let frame = 0; frame < clip.frames.length; frame += STRIDE) yield describe(stream, 'whole', frame, clip, tracker, 0);
}

interface Hooks { send: (message: Detections) => void; finished?: (run: string) => void }

export class ReplayWorker {
  private tracker = new Tracker();
  private run = '';
  private frame = 0;
  private first = 0;
  private started = 0;
  private checkpoint = '';
  private downUntil: number | null = null;

  constructor(readonly stream: string, private readonly clip: Clip, private readonly hooks: Hooks) {}

  /** Handles every frame that is due at `now` (milliseconds). */
  tick(now: number): void {
    if (this.downUntil !== null) {
      if (now < this.downUntil) return;
      this.recover(now);
    }
    if (!this.run || now - this.due(this.frame) > TOO_LATE * 1000) this.begin(now);
    while (this.due(this.frame) <= now) {
      if (this.frame >= this.clip.frames.length) {
        this.hooks.finished?.(this.run);
        this.begin(now);
      }
      if (this.frame % STRIDE === 0) this.hooks.send(describe(this.stream, this.run, this.frame, this.clip, this.tracker, now));
      this.frame++;
      if (this.frame % EVERY === 0) this.save(); // after sending, so a crash repeats frames but never skips one
    }
  }

  /** Loses everything held in memory, like a killed process. Only the checkpoint is left. */
  crash(now: number, seconds: number): { run: string; stoppedAt: number; savedAt: number } | null {
    if (this.downUntil !== null || !this.run) return null;
    const { run, frame: stoppedAt } = this;
    this.tracker = new Tracker();
    this.run = '';
    this.frame = 0;
    this.downUntil = now + seconds * 1000;
    return { run, stoppedAt, savedAt: (JSON.parse(this.checkpoint) as { frame: number }).frame };
  }

  private due(frame: number): number { return this.started + ((frame - this.first) / FPS) * 1000; }

  private begin(now: number): void {
    [this.run, this.frame, this.first, this.started, this.tracker] = [newKey().slice(0, 12), 0, 0, now, new Tracker()];
    this.save();
  }

  private save(): void { this.checkpoint = JSON.stringify({ run: this.run, frame: this.frame, tracker: this.tracker.save() }); }

  private recover(now: number): void {
    const saved = JSON.parse(this.checkpoint) as { run: string; frame: number; tracker: string };
    [this.run, this.frame, this.first, this.started] = [saved.run, saved.frame, saved.frame, now];
    this.tracker = Tracker.restore(saved.tracker);
    this.downUntil = null;
  }
}
