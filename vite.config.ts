import { defineConfig } from 'vite';
import legacy from '@vitejs/plugin-legacy';

// Old LG webOS TVs run Chromium 38–53, which predates ES modules (Chromium 61).
// We ship ONLY the legacy bundle (ES5 SystemJS + core-js polyfills) to every
// browser, for two reasons:
//   1. The production build tested on a desktop is byte-for-byte what the TV runs.
//   2. The modern/legacy detection script does `import 'data:...'`, which a strict
//      CSP (script-src 'self') blocks — causing modern browsers to boot twice.
// The app is GPU-bound and its JS is tiny, so the ES5 cost is negligible.
// Dev (`npm run dev`) still uses native ESM for fast iteration.
export default defineConfig({
  base: './',
  build: {
    // Terser, not the default oxc minifier: oxc re-introduces ES2015 syntax
    // (template literals, arrows) into legacy chunks, which Chromium 38–40
    // cannot parse. scripts/legacy-es5.mjs downlevels and verifies afterwards.
    minify: 'terser',
    sourcemap: false,
    assetsInlineLimit: 0,
  },
  plugins: [
    legacy({
      targets: ['chrome >= 38'],
      renderModernChunks: false,
    }),
  ],
});
