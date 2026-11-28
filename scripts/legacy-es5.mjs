// Post-build guard for old LG webOS browsers (Chromium 38+).
//
// Vite 8 + plugin-legacy runs Babel on the legacy entry, but the bundler's
// CommonJS wrapper re-introduces arrow functions into polyfills-legacy-*.js
// after that pass. This script downlevels every *-legacy-*.js chunk to ES5 and
// then verifies the result by walking the AST, failing the build if any
// ES2015+ syntax remains.
//
// Usage:
//   node scripts/legacy-es5.mjs          transform + verify (runs in `npm run build`)
//   node scripts/legacy-es5.mjs --check  verify only

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync, transformSync, traverse } from '@babel/core';
import { minify } from 'terser';

const ASSETS_DIR = join(process.cwd(), 'dist', 'assets');
const LEGACY_TARGETS = 'chrome >= 38';
const checkOnly = process.argv.includes('--check');

/** ES2015+ syntax that Chromium 38 cannot parse. */
function findModernSyntax(code) {
  const ast = parseSync(code, { sourceType: 'script', babelrc: false, configFile: false });
  const hits = new Map();
  const hit = (name) => {
    hits.set(name, (hits.get(name) ?? 0) + 1);
  };
  traverse(ast, {
    ArrowFunctionExpression: () => hit('arrow function'),
    TemplateLiteral: () => hit('template literal'),
    TaggedTemplateExpression: () => hit('tagged template'),
    ClassDeclaration: () => hit('class'),
    ClassExpression: () => hit('class'),
    SpreadElement: () => hit('spread'),
    RestElement: () => hit('rest'),
    ObjectPattern: () => hit('destructuring'),
    ArrayPattern: () => hit('destructuring'),
    AssignmentPattern: () => hit('default param'),
    ForOfStatement: () => hit('for...of'),
    AwaitExpression: () => hit('await'),
    ObjectMethod: () => hit('method shorthand'),
    OptionalMemberExpression: () => hit('optional chaining'),
    OptionalCallExpression: () => hit('optional chaining'),
    VariableDeclaration(path) {
      if (path.node.kind !== 'var') hit(path.node.kind);
    },
    Function(path) {
      if (path.node.generator) hit('generator');
      if (path.node.async) hit('async function');
    },
    ObjectProperty(path) {
      if (path.node.shorthand) hit('shorthand property');
      if (path.node.computed) hit('computed property');
    },
    BinaryExpression(path) {
      if (path.node.operator === '**') hit('exponent operator');
    },
    LogicalExpression(path) {
      if (path.node.operator === '??') hit('nullish coalescing');
    },
  });
  return hits;
}

async function downlevel(code, filename) {
  const out = transformSync(code, {
    filename,
    sourceType: 'script',
    babelrc: false,
    configFile: false,
    compact: true,
    comments: false,
    presets: [['@babel/preset-env', { targets: LEGACY_TARGETS, modules: false }]],
  });
  if (!out?.code) throw new Error(`Babel produced no output for ${filename}`);
  const min = await minify(out.code, {
    ecma: 5,
    safari10: true,
    compress: { ecma: 5 },
    format: { ecma: 5, comments: false },
  });
  if (!min.code) throw new Error(`Terser produced no output for ${filename}`);
  return min.code;
}

const files = readdirSync(ASSETS_DIR).filter((f) => /-legacy-.*\.js$/.test(f));
if (files.length === 0) {
  console.error('[legacy-es5] No legacy chunks found in dist/assets — did plugin-legacy run?');
  process.exit(1);
}

let failed = false;
for (const file of files) {
  const path = join(ASSETS_DIR, file);
  let code = readFileSync(path, 'utf8');
  if (!checkOnly) {
    code = await downlevel(code, file);
    writeFileSync(path, code);
  }
  const hits = findModernSyntax(code);
  if (hits.size > 0) {
    failed = true;
    const summary = [...hits].map(([k, n]) => `${k} x${n}`).join(', ');
    console.error(`[legacy-es5] FAIL ${file}: ${summary}`);
  } else {
    console.log(`[legacy-es5] OK   ${file} (ES5, ${(code.length / 1024).toFixed(1)} kB)`);
  }
}
process.exit(failed ? 1 : 0);
