import { defineConfig } from 'vite';

export default defineConfig({
  base: './', // works from any sub-path, e.g. a Pages project site
  build: { target: 'es2022', chunkSizeWarningLimit: 1600 },
  server: { port: 5184, strictPort: true },
});
