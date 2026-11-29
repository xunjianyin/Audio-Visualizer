import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served from https://xunjianyin.github.io/Audio-Visualizer/ (gh-pages branch).
export default defineConfig({
  base: '/Audio-Visualizer/',
  plugins: [react()],
  build: { outDir: 'build' },
});
