import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  // The backend only allows this address (CORS_ORIGIN), so fail instead of moving to another port.
  server: { port: 3000, strictPort: true },
  preview: { port: 3000, strictPort: true },
  build: { outDir: 'build' },
  test: { globals: true },
});
