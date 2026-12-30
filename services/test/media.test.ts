import { resolve } from 'node:path';
import type { Response } from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { StreamsController } from '../src/api/media.js';

afterEach(() => { vi.unstubAllEnvs(); });

it.each([['./demo', 'synthetic'], ['./data', 'recorded']])('labels %s and preserves the stream array', async (dir, source) => {
  vi.stubEnv('BUNDLED_REPLAY', dir);
  vi.stubEnv('MEDIA_DIR', resolve(import.meta.dirname, '../../demo/videos'));
  const setHeader = vi.fn();
  expect(await new StreamsController().list({ setHeader } as unknown as Response)).toEqual(['demo-gate', 'demo-road']);
  expect(setHeader).toHaveBeenCalledWith('X-Replay-Source', source);
});

it('distinguishes a missing mount from an empty library', async () => {
  vi.stubEnv('MEDIA_DIR', resolve(import.meta.dirname, '../../demo/missing-mount'));
  await expect(new StreamsController().list()).rejects.toMatchObject({ status: 503 });
});
