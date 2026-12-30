/**
 * Follows objects from frame to frame. A port of inference/sentry/tracker.py, which explains the ideas.
 * browser.test.ts compares it with results written by the Python version.
 */
export type Box = [number, number, number, number];
export interface Detection { box: Box; cls: number; confidence: number }
export interface Track extends Detection { id: number; velocity: [number, number]; hits: number; missed: number; votes: Record<number, number> }

const MIN_OVERLAP = 0.15, GROW = 0.15, MAX_MISSED = 24, MIN_HITS = 3, SURE = 0.35, DOUBLE = 0.6;
/** VisDrone classes that the model often confuses with each other. */
const GROUPS: Record<number, number> = { 0: 0, 1: 0, 2: 1, 9: 1, 6: 2, 7: 2, 3: 3, 4: 3, 5: 3, 8: 3 };
const group = (cls: number) => GROUPS[cls] ?? 1000 + cls;
const center = ([x1, y1, x2, y2]: Box): [number, number] => [(x1 + x2) / 2, (y1 + y2) / 2];

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function enlarge([x1, y1, x2, y2]: Box, grow: number): Box {
  const width = (x2 - x1) * grow, height = (y2 - y1) * grow;
  return [x1 - width, y1 - height, x2 + width, y2 + height];
}

/** Shared area divided by the total area, after enlarging each side by `grow` of its size. */
export function overlap(one: Box, two: Box, grow = 0): number {
  const a = enlarge(one, grow), b = enlarge(two, grow);
  const shared = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const total = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - shared;
  return total > 0 ? shared / total : 0;
}

function predicted({ box, velocity, missed }: Track): Box {
  const dx = velocity[0] * (missed + 1), dy = velocity[1] * (missed + 1);
  return [box[0] + dx, box[1] + dy, box[2] + dx, box[3] + dy];
}

/** Keeps the surest box where one object was reported twice, such as car and van. */
function withoutDoubles(detections: Detection[]): Detection[] {
  const kept: Detection[] = [];
  const ranked = [...detections].sort((a, b) => b.confidence - a.confidence); // equal ones keep their order
  if (ranked.length < 2) return ranked;
  for (const d of ranked) if (!kept.some((k) => group(k.cls) === group(d.cls) && overlap(k.box, d.box) >= DOUBLE)) kept.push(d);
  return kept;
}

function match(track: Track, { box, cls, confidence }: Detection): void {
  const [oldX, oldY] = center(track.box), [newX, newY] = center(box);
  const frames = track.missed + 1;
  track.velocity = [0.6 * track.velocity[0] + (0.4 * (newX - oldX)) / frames, 0.6 * track.velocity[1] + (0.4 * (newY - oldY)) / frames];
  Object.assign(track, { box, confidence, missed: 0, hits: track.hits + 1 });
  track.votes[cls] = (track.votes[cls] ?? 0) + confidence;
  track.cls = Object.entries(track.votes).map(([c, vote]) => [Number(c), vote] as const).reduce((best, next) => (next[1] > best[1] ? next : best))[0];
}

/** Matches the best overlaps first. Returns what was left over. */
function pair(tracks: Track[], detections: Detection[]): [Track[], Detection[]] {
  const found: { score: number; row: number; column: number }[] = [];
  tracks.forEach((track, row) => {
    const box = predicted(track);
    detections.forEach((detection, column) => {
      if (group(track.cls) !== group(detection.cls)) return;
      const score = overlap(box, detection.box, GROW);
      if (score >= MIN_OVERLAP) found.push({ score, row, column });
    });
  });
  found.sort((a, b) => b.score - a.score || a.row - b.row || a.column - b.column);
  const rows = new Set<number>(), columns = new Set<number>();
  for (const { row, column } of found) {
    if (rows.has(row) || columns.has(column)) continue;
    rows.add(row); columns.add(column);
    match(tracks[row]!, detections[column]!);
  }
  return [tracks.filter((_, i) => !rows.has(i)), detections.filter((_, i) => !columns.has(i))];
}

export class Tracker {
  private tracks: Track[] = [];
  private nextId = 1;

  /** Advances one frame and returns the confirmed tracks seen in it. */
  update(found: Detection[]): Track[] {
    const detections = withoutDoubles(found);
    const [waiting, fresh] = pair(this.tracks, detections.filter((d) => d.confidence >= SURE));
    // Only established tracks may use uncertain boxes, or noise would keep noise alive.
    const [missing] = pair(waiting.filter((t) => t.hits >= MIN_HITS), detections.filter((d) => d.confidence < SURE));
    const lost = new Set<Track>();
    for (const track of [...waiting.filter((t) => t.hits < MIN_HITS), ...missing]) {
      track.missed++;
      if (track.missed > MAX_MISSED || (track.hits < MIN_HITS && track.missed > 2)) lost.add(track);
    }
    this.tracks = this.tracks.filter((t) => !lost.has(t));

    const moving = this.tracks.filter((t) => t.hits >= MIN_HITS && t.missed === 0).map((t) => t.velocity);
    const drift = (): [number, number] => (moving.length >= 5 ? [median(moving.map((v) => v[0])), median(moving.map((v) => v[1]))] : [0, 0]);
    for (const d of fresh) this.tracks.push({ ...d, id: this.nextId++, velocity: drift(), hits: 1, missed: 0, votes: { [d.cls]: d.confidence } });
    return this.tracks.filter((t) => t.missed === 0 && t.hits >= MIN_HITS);
  }

  save(): string { return JSON.stringify({ tracks: this.tracks, nextId: this.nextId }); }

  static restore(saved: string): Tracker { return Object.assign(new Tracker(), JSON.parse(saved)); }
}
