/**
 * Stands in for Kafka, PostgreSQL and the API inside one browser tab. It answers the same
 * requests as services/src/api and uses the same alert engine file as the real events service.
 */
import { type EngineState, type IncidentUpdate, step } from '../../services/src/events/engine';
import type { AlertEvent, Detections, Incident, Level, Point, Search, Zone } from '../src/api';
import { answer } from './answer';
import { report } from './report';
import { type Clip, ReplayWorker, wholeRound } from './worker';

export interface Source { clip: Clip; video: string }
interface Stored { zones: (Zone & { active: boolean })[]; incidents: Incident[]; nextZone: number; nextIncident: number }
interface Progress { run: string; frame: number; state: EngineState; keys: Map<string, number>; zonesAtStart: string; zonesChanged: boolean }
export type Check = { stream: string; alerts: number; same: boolean } | { stream: string; skipped: string };
export interface CrashReport { stopped: { stream: string; stoppedAt: number; savedAt: number }[]; down: boolean; repeated: number; checks: Check[] }

const KEY = 'sentrystream-browser-v1';
export const KEEP = 2000; // newest incidents
const DOWN = 4; // seconds
const NOT_SAVED = 'Your browser is not saving this page, so zones and alerts disappear when you reload it.';
const LEVELS: Level[] = ['serious', 'check', 'minor'];
const STARTING_ZONES: Omit<Zone, 'id'>[] = [
  { stream: 'demo-gate', name: 'Gate', polygon: [[0.39, 0.57], [0.65, 0.57], [0.65, 0.81], [0.39, 0.81]] },
  { stream: 'demo-road', name: 'Side lane', polygon: [[0.46, 0.61], [0.58, 0.61], [0.58, 0.89], [0.46, 0.89]] },
];
const fresh = (): Stored => ({ zones: STARTING_ZONES.map((z, i) => ({ ...z, id: i + 1, active: true })), incidents: [], nextZone: STARTING_ZONES.length + 1, nextIncident: 1 });

class Refused extends Error { constructor(readonly status: number, message: string) { super(message); } }

/** The alerts of a whole round, to compare with a round that was interrupted. */
export function expectedAlerts(stream: string, clip: Clip, zones: Zone[]): string[] {
  const state: EngineState = {}, found = new Map<string, string>();
  for (const message of wholeRound(stream, clip)) for (const u of step(state, message, zones)) found.set(u.key, summary(u));
  return [...found.values()].sort();
}
const summary = (u: { zoneId: number; trackId: number; signals: string[] }) => `${u.zoneId}:${u.trackId}:${u.signals.join('+')}`;

export class BrowserServer {
  private data: Stored;
  private readonly workers: ReplayWorker[];
  private readonly progress = new Map<string, Progress>();
  private readonly rounds = new Map<string, Map<string, string>>(); // run -> incident key -> what it says
  private readonly listeners = new Set<(event: string, data: unknown) => void>();
  private readonly watchers = new Set<() => void>();
  private readonly crashed = new Map<string, string>(); // stream -> the run that was interrupted
  private readonly reports = new Map<string, Blob>();
  private unsaved = false;
  private closed = false;
  private revived = 0;
  crashReport: CrashReport | null = null;
  /** What a visitor should know about the kept data, if anything. */
  notice = '';

  constructor(private readonly sources: Record<string, Source>, private readonly storage?: Storage, private readonly clock: () => number = Date.now) {
    this.data = this.load();
    if (!storage) this.notice = NOT_SAVED;
    this.workers = Object.entries(sources).map(([stream, { clip }]) => new ReplayWorker(stream, clip, {
      send: (message) => this.receive(message), finished: (run) => this.roundOver(stream, run),
    }));
  }

  tick(): void {
    const now = this.clock();
    if (this.crashReport?.down && now >= this.revived) this.tell({ ...this.crashReport, down: false });
    for (const worker of this.workers) worker.tick(now);
  }

  /** Kills every worker. They come back from their checkpoints a few seconds later. */
  crash(): void {
    const now = this.clock();
    const stopped = this.workers.flatMap((w) => { const lost = w.crash(now, DOWN); return lost ? [{ stream: w.stream, ...lost }] : []; });
    if (!stopped.length) return;
    this.revived = now + DOWN * 1000;
    for (const { stream, run } of stopped) this.crashed.set(stream, run);
    this.tell({ stopped: stopped.map(({ run: _, ...rest }) => rest), down: true, repeated: 0, checks: [] });
  }

  watch = (changed: () => void): (() => void) => { this.watchers.add(changed); return () => this.watchers.delete(changed); };
  private tell(next: CrashReport): void { this.crashReport = next; this.changed(); }
  private changed(): void { for (const changed of this.watchers) changed(); }
  private warn(notice: string): void { if (notice !== this.notice) { this.notice = notice; this.changed(); } }

  /** One frame. A frame that was already handled is dropped, as in services/src/events/processor.ts. */
  receive(message: Detections): void {
    const zones = this.zones().filter((z) => z.stream === message.stream);
    let progress = this.progress.get(message.stream);
    if (progress?.run !== message.run) {
      const interrupted = this.crashed.get(message.stream);
      if (interrupted && interrupted !== message.run) this.skip(message.stream, 'that round was abandoned because this tab was asleep or too slow');
      progress = { run: message.run, frame: -1, state: {}, keys: new Map(), zonesAtStart: JSON.stringify(zones), zonesChanged: false };
      this.progress.set(message.stream, progress);
      this.rounds.set(message.stream, new Map());
    }
    if (!progress.zonesChanged && JSON.stringify(zones) !== progress.zonesAtStart) progress.zonesChanged = true;
    if (progress.zonesChanged && this.crashed.has(message.stream)) this.skip(message.stream, 'a zone was changed during that round');
    this.emit('detections', message);
    if (message.frame <= progress.frame) {
      if (this.crashReport) this.tell({ ...this.crashReport, repeated: this.crashReport.repeated + 1 });
      return;
    }
    for (const update of step(progress.state, message, zones)) this.save(message, update, progress, zones);
    progress.frame = message.frame;
  }

  private save(message: Detections, u: IncidentUpdate, progress: Progress, zones: Zone[]): void {
    this.rounds.get(message.stream)!.set(u.key, summary(u));
    const known = this.data.incidents.find((i) => i.id === progress.keys.get(u.key));
    const changes = { score: u.score, level: u.level, signals: u.signals, lastVideoS: u.last, lat: u.lat, lon: u.lon };
    let id = known?.id;
    if (known) Object.assign(known, changes);
    else {
      id = this.data.nextIncident++;
      progress.keys.set(u.key, id);
      this.data.incidents.push({
        id, stream: message.stream, zone: zones.find((z) => z.id === u.zoneId)!.name, trackId: u.trackId, class: u.class,
        createdAt: new Date(message.sentAt).toISOString(), acknowledgedAt: null, acknowledgedBy: null, ...changes,
      });
      if (this.data.incidents.length > KEEP) this.data.incidents.shift();
    }
    this.unsaved = true;
    if (u.level !== 'minor') this.emit('alerts', { incidentId: id!, stream: message.stream, trackId: u.trackId, level: u.level, score: u.score } satisfies AlertEvent);
  }

  /** After an interrupted round, compares its alerts with the same round played without a stop. */
  private roundOver(stream: string, run: string): void {
    if (this.crashed.get(stream) !== run) return;
    // The zones the round really used. One changed after the last frame does not matter.
    const zones = JSON.parse(this.progress.get(stream)!.zonesAtStart) as Zone[];
    const got = [...this.rounds.get(stream)!.values()].sort(), wanted = expectedAlerts(stream, this.sources[stream]!.clip, zones);
    this.settle({ stream, alerts: got.length, same: JSON.stringify(got) === JSON.stringify(wanted) });
  }

  private skip(stream: string, reason: string): void { this.settle({ stream, skipped: reason }); }
  private settle(check: Check): void {
    this.crashed.delete(check.stream);
    this.tell({ ...this.crashReport!, checks: [...this.crashReport!.checks, check] });
  }

  // ---- live connection

  live = () => {
    const mine = new Map<string, (data: unknown) => void>();
    const pass = (event: string, data: unknown) => mine.get(event)?.(data);
    this.listeners.add(pass);
    queueMicrotask(() => { if (this.listeners.has(pass)) pass('ready', undefined); });
    return {
      on: (event: string, listener: (data: any) => void) => mine.set(event, listener), connect: () => this.listeners.add(pass),
      disconnect: () => this.listeners.delete(pass), removeAllListeners: () => mine.clear(),
    };
  };
  private emit(event: string, data: unknown): void { for (const pass of this.listeners) pass(event, data); }

  // ---- requests

  fetch = async (path: string, init: RequestInit = {}): Promise<Response> => {
    try { return await this.route(new URL(path, 'http://browser'), init.method ?? 'GET', init.body ? JSON.parse(String(init.body)) : {}); }
    catch (error) {
      if (error instanceof Refused) return Response.json({ message: error.message }, { status: error.status });
      throw error;
    }
  };

  private async route(url: URL, method: string, body: any): Promise<Response> {
    const [area, id, action] = url.pathname.split('/').slice(1).map(decodeURIComponent);
    const request = `${method} ${area}`;
    if (request === 'POST auth') return id === 'logout' ? new Response(null, { status: 204 }) : Response.json({ accessToken: 'browser', user: { id: 1, username: 'visitor', role: 'admin' } });
    if (request === 'GET streams') {
      if (!id) return Response.json(Object.keys(this.sources), { headers: { 'X-Replay-Source': 'synthetic' } });
      const source = this.sources[id];
      if (!source) throw new Refused(404, 'No such stream');
      return fetch(source.video);
    }
    if (request === 'GET zones') return Response.json(this.zones());
    if (request === 'POST zones') return Response.json(this.addZone(body), { status: 201 });
    if (request === 'DELETE zones') return this.removeZone(Number(id));
    if (request === 'POST graphql') return Response.json({ data: { incidents: this.search(body.variables.search) } });
    if (request === 'GET incidents' && id === 'hourly') return Response.json(this.hourly(Number(url.searchParams.get('hours') ?? 24)));
    if (request === 'POST incidents' && action === 'acknowledge') return Response.json(this.acknowledge(Number(id)));
    if (request === 'POST ask') return Response.json(answer(String(body.question), this.recent(body.hours).filter((i) => !body.stream || i.stream === body.stream)));
    if (request === 'POST reports') {
      const to = this.clock();
      this.reports.clear(); // only the newest is ever fetched
      this.reports.set(String(to), report(this.recent(body.hours), new Date(to - body.hours * 3_600_000), new Date(to)));
      return Response.json({ id: String(to) }, { status: 202 });
    }
    const file = request === 'GET reports' && this.reports.get(id!);
    if (file) return action === 'file' ? new Response(file) : Response.json({ state: 'ready' });
    throw new Refused(404, 'Not found');
  }

  private zones(): Zone[] { return this.data.zones.filter((z) => z.active).map(({ active: _, ...zone }) => zone); }

  private addZone({ stream, name, polygon }: { stream: string; name: string; polygon: Point[] }): Zone {
    const label = name.trim();
    const valid = this.sources[stream] && label && label.length <= 64 && polygon.length >= 3 && polygon.length <= 50 && polygon.flat().every((v) => v >= 0 && v <= 1);
    if (!valid) throw new Refused(400, 'A zone needs a name and 3 to 50 corners on the picture');
    if (this.zones().some((z) => z.stream === stream && z.name === label)) throw new Refused(409, 'This stream already has a zone with that name');
    const zone = { id: this.data.nextZone++, stream, name: label, polygon };
    this.data.zones.push({ ...zone, active: true });
    this.unsaved = true;
    return zone;
  }

  private removeZone(id: number): Response {
    const zone = this.data.zones.find((z) => z.id === id && z.active);
    if (!zone) throw new Refused(404, 'No such zone');
    zone.active = false;
    this.unsaved = true;
    return new Response(null, { status: 204 });
  }

  private search({ stream, level, open, text, before, limit = 50 }: Search): Incident[] {
    const words = text?.toLowerCase();
    return this.data.incidents.filter((i) => (!stream || i.stream === stream) && (!level || i.level === level) && (open === undefined || open === !i.acknowledgedAt)
      && (!words || i.zone.toLowerCase().includes(words) || i.class.toLowerCase().includes(words)) && (!before || i.id < before)).reverse().slice(0, limit);
  }

  private acknowledge(id: number): Incident {
    const incident = this.data.incidents.find((i) => i.id === id);
    if (!incident) throw new Refused(404, 'No such incident');
    if (incident.acknowledgedAt) throw new Refused(409, `Already acknowledged by ${incident.acknowledgedBy}`);
    Object.assign(incident, { acknowledgedAt: new Date(this.clock()).toISOString(), acknowledgedBy: 'visitor' });
    this.unsaved = true;
    return incident;
  }

  private recent(hours: number): Incident[] {
    const since = this.clock() - hours * 3_600_000;
    return this.data.incidents.filter((i) => Date.parse(i.createdAt) >= since).reverse();
  }

  private hourly(hours: number): { hour: string; level: Level; count: number }[] {
    const start = (time: number) => new Date(time).setMinutes(0, 0, 0);
    const counts = new Map<string, number>();
    for (const i of this.data.incidents) { const key = `${start(Date.parse(i.createdAt))}${i.level}`; counts.set(key, (counts.get(key) ?? 0) + 1); }
    const now = start(this.clock());
    return Array.from({ length: hours }, (_, i) => now - (hours - 1 - i) * 3_600_000)
      .flatMap((hour) => LEVELS.map((level) => ({ hour: new Date(hour).toISOString(), level, count: counts.get(`${hour}${level}`) ?? 0 })));
  }

  // ---- saved in this browser only

  private load(): Stored {
    try {
      const saved = JSON.parse(this.storage?.getItem(KEY) ?? 'null') as Stored | null;
      if (saved && Array.isArray(saved.zones) && Array.isArray(saved.incidents)) return saved;
    } catch { /* damaged or blocked storage: start again */ }
    return fresh();
  }

  persist(): void {
    if (!this.unsaved || !this.storage || this.closed) return;
    try {
      this.storage.setItem(KEY, JSON.stringify(this.data));
      this.unsaved = false;
      this.warn('');
    } catch { this.warn(NOT_SAVED); } // full or blocked: carry on in memory and try again later
  }

  /** Forgets everything. Nothing is saved after this, so the page must be loaded again. */
  reset(): void {
    this.closed = true;
    try { this.storage?.removeItem(KEY); } catch { /* blocked: there is nothing saved to remove */ }
  }
}
