import type { Level } from './api';

export interface HourRow { hour: string; level: Level; count: number }
export interface Hour { start: Date; serious: number; check: number; minor: number; total: number }
/** From the baseline up, so the level that matters most is the easiest to compare. */
export const STACK: Level[] = ['serious', 'check', 'minor'];

export function byHour(rows: HourRow[]): Hour[] {
  const hours = new Map<string, Hour>();
  for (const { hour, level, count } of rows) {
    const found = hours.get(hour) ?? { start: new Date(hour), serious: 0, check: 0, minor: 0, total: 0 };
    found[level] += count;
    found.total += count;
    hours.set(hour, found);
  }
  return [...hours.values()].sort((a, b) => a.start.getTime() - b.start.getTime());
}

/** A round top for the axis with a whole number at its middle. */
export function axisTop(highest: number): number {
  if (highest <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(highest));
  for (const step of [1, 2, 3, 4, 5, 6, 8, 10]) {
    const top = step * power;
    if (top >= highest && top % 2 === 0) return top;
  }
  return 20 * power;
}
