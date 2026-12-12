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
// Inline assembly is refused: the assembler can read files as well (.incbin "path" puts a file into
// the bot, which could then print it). A macro can spell asm without the word being in the code,
// so the check runs on the preprocessed code, and that checked code is what gets compiled.
//
// Each step gets a time limit, a memory limit and a limit on the size of the files it writes
// (ulimit), the files live in a fresh folder in /tmp.
//
// The compiler runs in the background (async): compiling takes seconds, and the arena plays other
// games meanwhile, whose bots have only MOVE_LIMIT_MS per move (main.mjs). A blocked arena would
// count their answers as too late.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLANG = process.env.ARENA_CLANG ?? 'clang++';
const SYSROOT = process.env.ARENA_WASI_SYSROOT ?? '/usr/share/wasi-sysroot';
const INCLUDE = join(dirname(fileURLToPath(import.meta.url)), '..', 'web', 'js', 'arena', 'cpp');
const TIME_LIMIT_MS = 30_000;
const MEMORY_LIMIT_KB = 1_500_000; // virtual memory of clang
const FILE_LIMIT_BLOCKS = 131_072;  // biggest file clang may write, in 512 byte blocks (64 MB)
const MAX_ERROR_CHARS = 3000;
const MAX_WASM_BYTES = 8 * 1024 * 1024;

const TARGET = ['--target=wasm32-wasip1', `--sysroot=${SYSROOT}`, '-std=c++20', '-fno-exceptions', '-fno-crash-diagnostics'];
const PREPROCESS_FLAGS = [...TARGET, `-I${INCLUDE}`, '-include', 'durak_bot.hpp'];
const COMPILE_FLAGS = [...TARGET, '-O2', '-x', 'c++-cpp-output'];
const LINK_FLAGS = [
  '-mexec-model=reactor', // a library without main(): the arena calls durak_decide
  // 64 MB of memory at most, 1 MB of stack
  '-Wl,--max-memory=67108864', '-Wl,-z,stack-size=1048576',
];

// like spawnSync: { status, signal, stdout, stderr, error }, but without blocking the arena
function runAsync(command, args, { cwd, timeout, env }) {
  return new Promise((resolvePromise) => {
    const out = { status: null, signal: null, stdout: '', stderr: '', error: null };
    let bytes = 0;
    let child;
    try {
      child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      resolvePromise({ ...out, error });
      return;
    }
    const timer = setTimeout(() => { out.error = { code: 'ETIMEDOUT' }; child.kill('SIGKILL'); }, timeout);
    const collect = (key) => (chunk) => {
      bytes += chunk.length;
      if (bytes > 1024 * 1024) { child.kill('SIGKILL'); return; } // maxBuffer
      out[key] += chunk.toString('utf8');
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    child.on('error', (error) => { out.error ??= error; });
    child.on('close', (status, signal) => {
      clearTimeout(timer);
      resolvePromise({ ...out, status, signal });
    });
  });
}

let resourceDir = null;
async function allowedDirs() {
  if (resourceDir === null) {
    const r = await runAsync(CLANG, ['-print-resource-dir'], { timeout: 10_000, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' } });
    resourceDir = r.status === 0 ? r.stdout.trim() : '';
  }
  return [SYSROOT, INCLUDE, resourceDir].filter(Boolean).map((dir) => {
    try { return realpathSync(dir); } catch { return dir; }
  });
}

function run(args, cwd) {
  // ulimit in a shell: Node has no other way to limit the memory of a child process
  return runAsync('sh', ['-c', `ulimit -v ${MEMORY_LIMIT_KB} && ulimit -f ${FILE_LIMIT_BLOCKS} && exec "$@"`, 'sh', CLANG, ...args], {
    cwd, timeout: TIME_LIMIT_MS, env: { PATH: process.env.PATH ?? '/usr/bin:/bin' },
  });
}

// "bot.cpp:3:5: error: ..." instead of the temporary folder, the first lines only
function cleanErrors(text, dir) {
  return text.split(dir + '/').join('').split(INCLUDE + '/').join('').split('\n').slice(0, 40).join('\n').slice(0, MAX_ERROR_CHARS).trim();
}

// asm, __asm or __asm__ in preprocessed code. Only one form is let through: a plain symbol name
// after a declaration, like  double f(double) __asm__("lgamma_r");  that the standard headers use.
// That form only names a function, the assembler never sees it.
const ASM = /(?<![A-Za-z0-9_$])(?:asm|__asm|__asm__)(?![A-Za-z0-9_$])/g;
const SYMBOL_NAME = /^\s*\(\s*"[A-Za-z0-9_.$]*"\s*\)/;
export function hasInlineAssembly(code) {
  for (const match of code.matchAll(ASM)) {
    const before = code.slice(Math.max(0, match.index - 200), match.index).trimEnd();
    const after = code.slice(match.index + match[0].length, match.index + match[0].length + 200);
    const afterDeclarator = before.endsWith(')') || /(?<![A-Za-z0-9_$])noexcept$/.test(before);
    if (!afterDeclarator || !SYMBOL_NAME.test(after)) return true;
  }
  return false;
}

/** C++ source -> Promise of { wasm: Buffer } or { error: text for the owner } */
export async function compileCpp(source) {
  if (/(^|[^A-Za-z0-9_])(embed|__has_embed)([^A-Za-z0-9_]|$)/.test(source)) {
    return { error: 'Compile error: #embed is not allowed (and no word "embed" in the code, sorry).' };
  }
  const dir = mkdtempSync(join(tmpdir(), 'bot-'));
  try {
    writeFileSync(join(dir, 'bot.cpp'), source);

    // 1. preprocess, and list the files it read
    const deps = await run([...PREPROCESS_FLAGS, '-E', '-MD', '-MF', 'deps.txt', '-o', 'bot.ii', 'bot.cpp'], dir);
    if (deps.error?.code === 'ETIMEDOUT' || deps.signal) return { error: 'Compile error: the compiler took too long or used too much memory.' };
    if (deps.status !== 0) {
      // the messages could quote a file that is not allowed: only say what went wrong in general
      return { error: 'Compile error: an #include could not be found. Bots can use the C++ standard library and durak_bot.hpp, nothing else.' };
    }
    const allowed = await allowedDirs();
    const files = readFileSync(join(dir, 'deps.txt'), 'utf8').replace(/\\\n/g, ' ').split(/\s+/).slice(1).filter(Boolean);
    for (const file of files) {
      if (file === 'bot.cpp') continue;
      let real;
      try { real = realpathSync(resolve(dir, file)); } catch { return { error: 'Compile error: an #include is not allowed.' }; }
      if (!allowed.some((base) => real === base || real.startsWith(base + '/'))) {
        return { error: 'Compile error: an #include is not allowed. Bots can use the C++ standard library and durak_bot.hpp, nothing else.' };
      }
    }

    // 2. no inline assembly anywhere in the preprocessed code
    if (hasInlineAssembly(readFileSync(join(dir, 'bot.ii'), 'utf8'))) {
      return { error: 'Compile error: inline assembly (asm) is not allowed.' };
    }

    // 3. compile the preprocessed code, exactly what was checked
    const result = await run([...COMPILE_FLAGS, ...LINK_FLAGS, '-o', 'bot.wasm', 'bot.ii'], dir);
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
