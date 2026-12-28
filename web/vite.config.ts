import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
export default defineConfig(({
  mode
}) => ({
  plugins: [react(), tailwind()],
  publicDir: mode === 'mock' ? 'mock-public' : false,
  build: {
    outDir: mode === 'mock' ? 'node_modules/.cache/mock-dist' : 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    proxy: {
      '/auth': 'http://localhost:8080',
      '/k8s': {
        target: 'http://localhost:8080',
        ws: true
      },
      '/ws': {
        target: 'http://localhost:8080',
        ws: true
      }
    }
  }
}));
