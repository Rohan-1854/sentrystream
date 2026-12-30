import { ApiError } from './session';

export interface Pending { incidentId: number; key: string }
export interface Store { load(): Promise<string | null>; save(value: string): Promise<void> }

/**
 * Acknowledgements waiting to be sent. They are saved before sending and keep their key, so the
 * server acts once even if the phone loses signal, retries, or restarts halfway.
 */
export class Outbox {
  private items: Pending[] = [];
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly store: Store,
    private readonly send: (item: Pending) => Promise<unknown>,
    private readonly newKey: () => string,
  ) {}

  async open(): Promise<void> {
    this.items = JSON.parse((await this.store.load()) ?? '[]') as Pending[];
  }

  has(incidentId: number): boolean { return this.items.some((i) => i.incidentId === incidentId); }
  get size(): number { return this.items.length; }

  async add(incidentId: number): Promise<void> {
    if (this.has(incidentId)) return;
    this.items = [...this.items, { incidentId, key: this.newKey() }];
    await this.save();
  }

  async clear(): Promise<void> { this.items = []; await this.save(); }

  /** Sends in order and stops at the first connection problem. */
  flush(): Promise<void> {
    return (this.flushing ??= (async () => {
      await null; // with nothing to send, `finally` would otherwise run before `flushing` is set, and block it for good
      try {
        while (this.items[0]) {
          const item = this.items[0];
          try {
            await this.send(item);
          } catch (error) {
            // Someone else was first, or the alert is gone: trying again cannot help.
            const settled = error instanceof ApiError && (error.status === 404 || error.status === 409);
            if (!settled) throw error;
          }
          this.items = this.items.filter((i) => i !== item);
          await this.save();
        }
      } finally {
        this.flushing = null;
      }
    })());
  }

  private save(): Promise<void> { return this.store.save(JSON.stringify(this.items)); }
}
