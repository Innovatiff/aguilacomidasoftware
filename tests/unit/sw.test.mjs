/**
 * The service worker keeps the whole delivery app from its first opening
 * (sw.js, `ENTREGAS`). This checks that list against what the app really
 * loads: a module added to the app and not to the list would be a screen
 * that does not open on a farm road with no signal.
 *
 *   node --test tests/unit/*.test.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Every module an entry script loads, directly or through others. */
function closure(entry) {
  const local = new Set();
  const outside = new Set();
  const walk = (file) => {
    if (local.has(file)) return;
    local.add(file);
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    // What it imports — at the top, or later when it needs it — and what it names by address
    // to load another way: a stylesheet put on the page, the half of a library that runs as a worker.
    const spec = /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g;
    let hit;
    while ((hit = spec.exec(src))) {
      const target = hit[1] || hit[2] || hit[3] || hit[4];
      if (/^https?:/.test(target)) outside.add(target);
      else if (target.startsWith('.')) walk(path.posix.normalize(path.posix.join(path.posix.dirname(file), target)));
    }
  };
  walk(entry);
  return { local: [...local].sort(), outside: [...outside].sort() };
}

const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const listed = (name) => {
  const block = new RegExp(`const ${name} = \\[([\\s\\S]*?)\\n\\];`).exec(sw);
  assert.ok(block, `${name} not found in sw.js`);
  return [...block[1].matchAll(/'([^']+)'/g)].map((found) => found[1]);
};

test('the service worker keeps every file the delivery app loads', () => {
  const kept = listed('ENTREGAS');
  const { local, outside } = closure('js/entregas/main.js');
  const wanted = [...local.map((file) => `./${file}`), ...outside];
  assert.deepEqual(wanted.filter((file) => !kept.includes(file)), [], 'loaded by the app, missing from sw.js');
  assert.deepEqual(kept.filter((file) => !wanted.includes(file)), [], 'in sw.js, no longer loaded by the app');
});

test('every local file the service worker is told to keep exists', () => {
  const files = [...listed('ENTREGAS'), ...listed('SHELL')]
    .filter((file) => file.startsWith('./') && file !== './');
  assert.deepEqual(files.filter((file) => !fs.existsSync(path.join(ROOT, file))), []);
});

test('the delivery page itself asks for nothing the service worker does not keep', () => {
  const page = fs.readFileSync(path.join(ROOT, 'entregas.html'), 'utf8');
  const kept = [...listed('ENTREGAS'), ...listed('SHELL')];
  const asked = [...page.matchAll(/(?:href|src)="(\.\/[^"#?]+)"/g)].map((found) => found[1])
    .filter((file) => /\.(?:css|js|webmanifest|svg|png)$/.test(file));
  assert.deepEqual(asked.filter((file) => !kept.includes(file)), []);
});
