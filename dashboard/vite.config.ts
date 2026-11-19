import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The building list lives in ../config so the app, functions and dashboard share one copy.
  server: { port: 5174, fs: { allow: ['..'] } },
  build: { chunkSizeWarningLimit: 1000 },
});
