import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.PR_STUDIO_PORT ?? '4318';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom', '@tanstack/react-query'],
          syntax: ['highlight.js', 'diff'],
          markdown: ['marked', 'dompurify'],
        },
      },
    },
  },
});
