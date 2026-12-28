/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { fileURLToPath } from 'node:url';

// Ein Build ergibt genau eine eigenständige HTML-Datei (dist/index.html),
// die per Doppelklick ohne Server läuft. Der Klima-Worker wird dazu
// als Blob eingebettet (Import mit ?worker&inline).
export default defineConfig({
  base: './',
  assetsInclude: ['**/*.world'], // the example Earth is embedded (src/ui/start.ts)
  plugins: [viteSingleFile()],
  worker: {
    format: 'iife',
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 60000,
    // plugin tests run against the in-repo stub of Obsidian's API (the real module exists only inside Obsidian)
    alias: { obsidian: fileURLToPath(new URL('./tests/stubs/obsidian.ts', import.meta.url)) },
  },
});
