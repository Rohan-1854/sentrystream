import { ApiError } from './session';

export interface Pending { incidentId: number; key: string }
export interface Store { load(): Promise<string | null>; save(value: string): Promise<void> }

/**
 * Acknowledgements waiting to be sent. They are saved before sending and keep their key, so the
 * server acts once even if the phone loses signal, retries, or restarts halfway.
 */
export class Outbox {
  private items: Pending[] = [];
  private initialized = false;
  private storage = Promise.resolve();
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly store: Store,
    private readonly send: (item: Pending) => Promise<unknown>,
    private readonly newKey: () => string,
  ) {}

  // Serialize local reads and writes only. Network delays must not block new acknowledgements.
  private local(action: () => Promise<void>): Promise<void> {
    const result = this.storage.then(action);
    this.storage = result.catch(() => undefined); // propagate the error to this caller, allow later retries
    return result;
  }

  private async restore(): Promise<void> {
    if (this.initialized) return;
    this.items = JSON.parse((await this.store.load()) ?? '[]') as Pending[];
    this.initialized = true;
  }

  open(): Promise<void> { return this.local(() => this.restore()); }

  has(incidentId: number): boolean { return this.items.some((i) => i.incidentId === incidentId); }
  get size(): number { return this.items.length; }

  add(incidentId: number): Promise<void> {
    return this.local(async () => {
      await this.restore();
      if (!this.has(incidentId)) await this.save([...this.items, { incidentId, key: this.newKey() }]);
    });
  }

  clear(): Promise<void> { return this.local(() => this.save([])); }

  /** Sends in order and stops at the first connection problem. */
  flush(): Promise<void> {
    return (this.flushing ??= (async () => {
      try {
        await this.open();
        while (this.items[0]) {
          const item = this.items[0];
          try {
            await this.send(item);
          } catch (error) {
            // Someone else was first, or the alert is gone: trying again cannot help.
            const settled = error instanceof ApiError && (error.status === 404 || error.status === 409);
            if (!settled) throw error;
          }
          await this.local(async () => {
            if (this.items.includes(item)) await this.save(this.items.filter((i) => i !== item));
          });
        }
      } finally {
        this.flushing = null;
      }
    })());
  }

  private async save(next: Pending[]): Promise<void> {
    await this.store.save(JSON.stringify(next));
    this.items = next;
    this.initialized = true;
  }
}
