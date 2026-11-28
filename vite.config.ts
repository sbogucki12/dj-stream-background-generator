import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import legacy from '@vitejs/plugin-legacy';

/**
 * `npm run preview` serves the same security headers as Netlify (parsed from
 * netlify.toml's "/*" block), so CSP problems show up locally before deploy.
 * The dev server deliberately has no CSP: Vite's HMR client needs inline scripts.
 */
function netlifyHeaders(): Record<string, string> {
  const toml = readFileSync(new URL('./netlify.toml', import.meta.url), 'utf8');
  const headers: Record<string, string> = {};
  const block = /for = "\/\*"\s*\[headers\.values\]([\s\S]*?)(?:\n\s*\[\[|$)/.exec(toml);
  if (!block?.[1]) return headers;
  for (const m of block[1].matchAll(/^\s*([A-Za-z-]+)\s*=\s*"([^"]*)"/gm)) {
    headers[m[1]!] = m[2]!;
  }
  return headers;
}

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
  server: {
    host: true, // reachable from the TV on the LAN: http://<your-pc-ip>:5173
  },
  preview: {
    host: true,
    headers: netlifyHeaders(),
  },
  plugins: [
    legacy({
      targets: ['chrome >= 38'],
      renderModernChunks: false,
    }),
  ],
});
