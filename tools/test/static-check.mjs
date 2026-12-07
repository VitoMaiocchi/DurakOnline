#!/usr/bin/env node
// Static check of every JavaScript file of the web client, the arena and the tools (tools/test/README.md).
//
//   node tools/test/static-check.mjs
//
// 1. Syntax: every file must parse. Files with import/export are checked as ES modules
//    (`node --check` alone silently passes them), the rest as classic scripts (web/js/theme-init.js).
// 2. Imports: every relative import must point to an existing file, and every name imported with
//    `import { a, b as c } from './x.js'` (or re-exported with `export { a } from`) must be exported
//    there. A missing export stops the whole module graph from loading: in the browser that is a
//    blank page, in a worker a dead feature nobody notices until it is used.
// 3. Workers: `new Worker('/js/…')` and `new Worker(new URL('./…', import.meta.url))` must point to a file.
//
// Exit code 1 if anything is wrong. No npm packages: simple patterns that fit how this code is written.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = join(ROOT, 'web');
const SKIP = new Set(['node_modules', '.venv', '.git', 'rapidjson', 'build', 'build_test']);
const SOURCES = ['web/js', 'arena', 'tools'];

function list(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...list(path));
    else if (/\.(m?js)$/.test(name)) out.push(path);
  }
  return out;
}

// comments out of the way (strings with // stay: only whole-line and block comments are removed)
const withoutComments = (code) => code.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/^[ \t]*\/\/.*$/gm, '');
const lineOf = (code, index) => code.slice(0, index).split('\n').length;
const show = (path) => relative(ROOT, path);

const problems = [];
const files = SOURCES.flatMap((dir) => list(join(ROOT, dir)));
const exportsCache = new Map();

// 1. syntax
for (const file of files) {
  const code = readFileSync(file, 'utf8');
  const isModule = file.endsWith('.mjs') || /^\s*(import|export)\b/m.test(code);
  const result = isModule
    ? spawnSync(process.execPath, ['--input-type=module', '--check'], { input: code, encoding: 'utf8' })
    : spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    const message = (result.stderr.match(/^\w*Error: .*$/m) ?? ['syntax error'])[0];
    const where = (result.stderr.match(/^\[stdin\]:(\d+)|:(\d+)\n/m) ?? []).slice(1).find(Boolean);
    problems.push(`${show(file)}${where ? `:${where}` : ''}: ${message}`);
  }
}

// the names a module exports
function exportsOf(file) {
  if (exportsCache.has(file)) return exportsCache.get(file);
  const code = withoutComments(readFileSync(file, 'utf8'));
  const names = new Set();
  for (const m of code.matchAll(/^export\s+(?:async\s+)?(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
  for (const m of code.matchAll(/^export\s+default\b/gm)) names.add('default');
  for (const m of code.matchAll(/^export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) names.add(name);
    }
  }
  exportsCache.set(file, names);
  return names;
}

// where an import specifier points to ('./x.js', '../x.js', '/js/x.js' = web/js/x.js); null for packages
function target(from, spec) {
  if (spec.startsWith('.')) return resolve(dirname(from), spec);
  if (spec.startsWith('/')) return join(WEB, spec);
  return null; // node:fs and the like
}

// 2. imports and re-exports
for (const file of files) {
  const code = withoutComments(readFileSync(file, 'utf8'));
  const pattern = /^(import|export)\s+([\s\S]*?)\s*from\s*['"]([^'"]+)['"]/gm;
  for (const m of code.matchAll(pattern)) {
    const [, kind, clause, spec] = m;
    const path = target(file, spec);
    if (!path) continue;
    const where = `${show(file)}:${lineOf(code, m.index)}`;
    if (!existsSync(path)) {
      problems.push(`${where}: ${kind}s from ${spec}, which does not exist`);
      continue;
    }
    if (kind === 'export' && !clause.startsWith('{')) continue; // export * from
    const wanted = [];
    const braces = clause.match(/\{([\s\S]*)\}/);
    if (braces) {
      for (const part of braces[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0].trim();
        if (name) wanted.push(name);
      }
    }
    const beforeBraces = braces ? clause.slice(0, braces.index) : clause;
    if (kind === 'import' && /^[A-Za-z_$][\w$]*\s*(,|$)/.test(beforeBraces.trim())) wanted.push('default');
    const available = exportsOf(path);
    for (const name of wanted) {
      if (!available.has(name)) {
        problems.push(`${where}: imports ${name === 'default' ? 'a default export' : name} from ${spec}, `
          + `but ${show(path)} does not export it`);
      }
    }
  }

  // 3. workers
  for (const m of code.matchAll(/new\s+Worker\(\s*(?:new\s+URL\(\s*)?['"]([^'"]+)['"]/g)) {
    const path = target(file, m[1]);
    if (path && !existsSync(path)) problems.push(`${show(file)}:${lineOf(code, m.index)}: starts a worker from ${m[1]}, which does not exist`);
  }
}

if (problems.length) {
  console.log(`static check: ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
  for (const p of problems) console.log(`  ✗ ${p}`);
  process.exit(1);
}
console.log(`static check: ${files.length} files, syntax and imports OK`);
