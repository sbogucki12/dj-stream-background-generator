// Post-build guard: every inline <script> in dist/index.html must have its
// sha256 hash listed in netlify.toml's Content-Security-Policy. Otherwise the
// CSP would block the legacy loader and the TV would show a blank page.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const html = readFileSync('dist/index.html', 'utf8');
const toml = readFileSync('netlify.toml', 'utf8');

const csp = /Content-Security-Policy\s*=\s*"([^"]*)"/.exec(toml)?.[1];
if (!csp) {
  console.error('[verify-csp] FAIL: no Content-Security-Policy found in netlify.toml');
  process.exit(1);
}

let failed = false;
let inlineCount = 0;
for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
  if (/(^|\s)src=/.test(attrs)) continue; // external script, covered by 'self'
  inlineCount++;
  const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`;
  if (csp.includes(hash)) {
    console.log(`[verify-csp] OK   inline script ${hash}`);
  } else {
    failed = true;
    console.error(`[verify-csp] FAIL inline script ${hash} missing from netlify.toml CSP`);
  }
}
if (/<style[\s>]/.test(html) || /\sstyle=/.test(html)) {
  failed = true;
  console.error("[verify-csp] FAIL inline styles found; CSP style-src is 'self' only");
}
console.log(`[verify-csp] ${inlineCount} inline script(s) checked`);
process.exit(failed ? 1 : 0);
