// Compiles an uploaded C++ bot to WebAssembly (clang with the WASI sysroot, see arena/Dockerfile).
// The result runs in bot-host.mjs like a JavaScript bot: it can only read the view and return a
// move, it gets no files, no network and no clock beyond what bot-host.mjs hands it.
//
// The compiler itself runs here, next to the other bots' code (read only, /data/bots), so it must
// not be able to read any file but the bot and the standard headers: an #include of another bot's
// file would show its code in the error messages. So the includes are listed first (clang -M) and
// every one has to be in the sysroot, clang's own headers or durak_bot.hpp; if anything else shows
// up, or the preprocessing fails, the bot is refused without showing any compiler output.
// #embed (C23 / C++26) is refused too.
//
// Each step gets a time limit and a memory limit (ulimit), the files live in a fresh folder in /tmp.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLANG = process.env.ARENA_CLANG ?? 'clang++';
const SYSROOT = process.env.ARENA_WASI_SYSROOT ?? '/usr/share/wasi-sysroot';
const INCLUDE = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'js', 'arena', 'cpp');
const TIME_LIMIT_MS = 30_000;
const MEMORY_LIMIT_KB = 1_500_000; // virtual memory of clang
const MAX_ERROR_CHARS = 3000;
const MAX_WASM_BYTES = 8 * 1024 * 1024;

const FLAGS = [
  '--target=wasm32-wasip1', `--sysroot=${SYSROOT}`, '-std=c++20', '-O2', '-fno-exceptions',
  `-I${INCLUDE}`, '-include', 'durak_bot.hpp',
];
const LINK_FLAGS = [
  '-mexec-model=reactor', // a library without main(): the arena calls durak_decide
  // 64 MB of memory at most, 1 MB of stack
  '-Wl,--max-memory=67108864', '-Wl,-z,stack-size=1048576',
];

let resourceDir = null;
function allowedDirs() {
  if (resourceDir === null) {
    const r = spawnSync(CLANG, ['-print-resource-dir'], { encoding: 'utf8', timeout: 10_000 });
    resourceDir = r.status === 0 ? r.stdout.trim() : '';
  }
  return [SYSROOT, INCLUDE, resourceDir].filter(Boolean).map((dir) => {
    try { return realpathSync(dir); } catch { return dir; }
  });
}

function run(args, cwd) {
  // ulimit in a shell: Node has no other way to limit the memory of a child process
  return spawnSync('sh', ['-c', `ulimit -v ${MEMORY_LIMIT_KB} && exec "$@"`, 'sh', CLANG, ...args], {
    cwd, encoding: 'utf8', timeout: TIME_LIMIT_MS, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
  });
}

// "bot.cpp:3:5: error: ..." instead of the temporary folder, the first lines only
function cleanErrors(text, dir) {
  return text.split(dir + '/').join('').split(INCLUDE + '/').join('').split('\n').slice(0, 40).join('\n').slice(0, MAX_ERROR_CHARS).trim();
}

/** C++ source -> { wasm: Buffer } or { error: text for the owner } */
export function compileCpp(source) {
  if (/(^|[^A-Za-z0-9_])(embed|__has_embed)([^A-Za-z0-9_]|$)/.test(source)) {
    return { error: 'Compile error: #embed is not allowed (and no word "embed" in the code, sorry).' };
  }
  const dir = mkdtempSync(join(tmpdir(), 'bot-'));
  try {
    writeFileSync(join(dir, 'bot.cpp'), source);

    // 1. which files does it read?
    const deps = run([...FLAGS, '-M', '-MF', 'deps.txt', 'bot.cpp'], dir);
    if (deps.error?.code === 'ETIMEDOUT' || deps.signal) return { error: 'Compile error: the compiler took too long or used too much memory.' };
    if (deps.status !== 0) {
      // the messages could quote a file that is not allowed: only say what went wrong in general
      return { error: 'Compile error: an #include could not be found. Bots can use the C++ standard library and durak_bot.hpp, nothing else.' };
    }
    const allowed = allowedDirs();
    const files = readFileSync(join(dir, 'deps.txt'), 'utf8').replace(/\\\n/g, ' ').split(/\s+/).slice(1).filter(Boolean);
    for (const file of files) {
      if (file === 'bot.cpp') continue;
      let real;
      try { real = realpathSync(resolve(dir, file)); } catch { return { error: 'Compile error: an #include is not allowed.' }; }
      if (!allowed.some((base) => real === base || real.startsWith(base + '/'))) {
        return { error: 'Compile error: an #include is not allowed. Bots can use the C++ standard library and durak_bot.hpp, nothing else.' };
      }
    }

    // 2. compile
    const result = run([...FLAGS, ...LINK_FLAGS, '-o', 'bot.wasm', 'bot.cpp'], dir);
    if (result.error?.code === 'ETIMEDOUT' || result.signal) return { error: 'Compile error: the compiler took too long or used too much memory.' };
    if (result.status !== 0) return { error: `Compile error:\n${cleanErrors(result.stderr || result.stdout || '', dir)}` };
    const wasm = readFileSync(join(dir, 'bot.wasm'));
    if (wasm.length > MAX_WASM_BYTES) return { error: 'Compile error: the compiled bot is bigger than 8 MB.' };
    return { wasm };
  } catch (error) {
    return { error: `Compile error: ${String(error?.message ?? error).slice(0, 300)}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
