import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { outDir: '.image-probe-bundle', emptyOutDir: true, target: 'es2022', rollupOptions: { input: 'image-probe.html' } },
});
