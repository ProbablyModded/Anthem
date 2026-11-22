import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    port: 5174,
    fs: {
      allow: ['..', '../..'],
    },
  },
  optimizeDeps: {
    exclude: ['@anthem/shared', '@anthem/renderer'],
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@anthem/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@anthem/renderer': fileURLToPath(new URL('../../packages/renderer/src/index.tsx', import.meta.url)),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
});
