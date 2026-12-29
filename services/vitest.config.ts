import { defineConfig } from 'vitest/config';

// Loading NestJS takes a while on a busy machine.
export default defineConfig({ test: { hookTimeout: 45_000, testTimeout: 15_000 } });
