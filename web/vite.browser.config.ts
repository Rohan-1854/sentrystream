import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** The version without a server. The output is plain files that any web host can serve from any folder. */
export default defineConfig({
  root: 'browser',
  base: './',
  plugins: [react()],
  build: { outDir: '../dist-browser', emptyOutDir: true, chunkSizeWarningLimit: 700 },
  server: { host: '127.0.0.1', port: 5174, strictPort: true, fs: { allow: ['../..'] } },
  preview: { host: '127.0.0.1', port: 5175, strictPort: true },
});
