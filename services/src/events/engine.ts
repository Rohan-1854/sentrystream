/**
 * Decides when movement near a zone becomes an incident.
 *
 * Scoring is adapted from SafeOwl (MIT, github.com/Rohan-1854/safeowl): each distinct
 * signal adds points once, however often it repeats. Weak signals stay quiet until
 * several add up; one strong signal is enough by itself.
 *
 * This is a pure function of (state, message, zones), so replaying the same messages
 * always gives the same incidents.
 */
import type { DetectionMessage, Point, Zone } from '../common/messages.js';
import { distance, inside } from './geometry.js';

export const POINTS = { approaching: 10, group: 30, inside: 30, loitering: 30, entered: 60 } as const;
export type Signal = keyof typeof POINTS;
export type Level = 'minor' | 'check' | 'serious';

const CHECK = 30;
const SERIOUS = 60;
const GAP_SECONDS = 120;
const LOITER_SECONDS = 10;
const NEAR = 0.08; // of the image
const CLEARLY_OUTSIDE = 0.02; // a box shaking on the edge is not an entry
const APPROACH_SECONDS = 1;
const GROUP_SIZE = 3;
// Only people form a group. Three cars near a road is just traffic.
const PEOPLE = new Set(['person', 'pedestrian', 'people']);

interface Watch {
  startFrame: number;
  first: number;
  last: number;
  signals: Signal[];
  outside: boolean; // seen clearly outside, so being inside later means it entered
  insideSince: number | null;
  nearSince: number | null;
  nearDistance: number;
}
export type EngineState = Record<string, Watch>;

export interface IncidentUpdate {
  key: string;
  zoneId: number;
  trackId: number;
  class: string;
  score: number;
  level: Level;
  signals: Signal[];
  first: number;
  last: number;
  lat: number;
  lon: number;
}

export function score(signals: Signal[]): { score: number; level: Level } {
  const total = Math.min(100, [...new Set(signals)].reduce((sum, s) => sum + POINTS[s], 0));
  return { score: total, level: total >= SERIOUS ? 'serious' : total >= CHECK ? 'check' : 'minor' };
}

/** Applies one frame. Changes `state` and returns incidents that gained a signal. */
export function step(state: EngineState, message: DetectionMessage, zones: Zone[]): IncidentUpdate[] {
  const now = message.videoTime;
  const updates: IncidentUpdate[] = [];

  for (const zone of zones) {
    const placed = message.tracks.map((track) => {
      const [x1, , x2, y2] = track.box;
      const feet: Point = [(x1 + x2) / 2, y2];
      const isInside = inside(feet, zone.polygon);
      return { track, isInside, away: isInside ? 0 : distance(feet, zone.polygon) };
    });
    const close = placed.filter((p) => p.away <= NEAR);
    const crowd = close.filter((p) => PEOPLE.has(p.track.class)).length >= GROUP_SIZE;

    for (const { track, isInside, away } of close) {
      const id = `${zone.id}:${track.id}`;
      let watch = state[id];
      if (!watch || now - watch.last > GAP_SECONDS) {
        watch = {
          startFrame: message.frame, first: now, last: now, signals: [], outside: false,
          insideSince: null, nearSince: null, nearDistance: 0,
        };
        state[id] = watch;
      }
      const before = watch.signals.length;
      const add = (signal: Signal) => {
        if (!watch.signals.includes(signal)) watch.signals.push(signal);
      };

      if (isInside) {
        watch.insideSince ??= now;
        watch.nearSince = null;
        if (watch.outside) add('entered');
        else if (!watch.signals.includes('entered')) add('inside');
        if (now - watch.insideSince >= LOITER_SECONDS) add('loitering');
      } else {
        watch.insideSince = null;
        if (away >= CLEARLY_OUTSIDE) watch.outside = true;
        if (watch.nearSince === null) {
          watch.nearSince = now;
          watch.nearDistance = away;
        } else if (now - watch.nearSince >= APPROACH_SECONDS) {
          if (away < watch.nearDistance * 0.7) add('approaching');
          watch.nearSince = now;
          watch.nearDistance = away;
        }
      }
      if (crowd && PEOPLE.has(track.class)) add('group');
      watch.last = now;

      if (watch.signals.length > before) {
        updates.push({
          key: `${message.stream}:${message.run}:${id}:${watch.startFrame}`,
          zoneId: zone.id, trackId: track.id, class: track.class, ...score(watch.signals),
          signals: [...watch.signals], first: watch.first, last: now, lat: track.lat, lon: track.lon,
        });
      }
    }
  }

  // Forget anything too old to continue, so the saved state stays small.
  for (const [id, watch] of Object.entries(state)) if (now - watch.last > GAP_SECONDS) delete state[id];
  return updates;
}
