import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const api = process.env.API_URL ?? 'http://127.0.0.1:3000';
const paths = ['/auth', '/graphql', '/incidents', '/zones', '/streams', '/reports', '/ask'];

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: { ...Object.fromEntries(paths.map((p) => [p, api])), '/live': { target: api, ws: true } },
  },
});
