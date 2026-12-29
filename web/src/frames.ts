import type { Detections } from './api';

/** The last few seconds of detections, so boxes can be matched to the picture on screen. */
export class FrameBuffer {
  private frames: Detections[] = [];
  constructor(private readonly size = 300) {}

  push(frame: Detections): void {
    const last = this.frames.at(-1);
    if (last && last.run !== frame.run) this.frames = [];
    else if (last && frame.frame <= last.frame) return; // sent twice after a restart
    this.frames.push(frame);
    if (this.frames.length > this.size) this.frames.shift();
  }

  get latest(): Detections | undefined { return this.frames.at(-1); }

  /** The newest frame not after `time`, unless it is too old to describe the picture. */
  at(time: number, tolerance = 0.25): Detections | undefined {
    let low = 0;
    let high = this.frames.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.frames[middle]!.videoTime <= time) low = middle + 1;
      else high = middle;
    }
    const found = this.frames[low - 1];
    return found && time - found.videoTime <= tolerance ? found : undefined;
  }
}
