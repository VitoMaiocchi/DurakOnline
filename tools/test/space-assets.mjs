#!/usr/bin/env node
// Checks of the space design's pictures and files (docs/space/ROADMAP.md, step A4; tools/test/README.md).
//
//   node tools/test/space-assets.mjs
//
// 1. Size: everything the server serves from web/themes/space/ ≤ 17 MB (a warning above the 8 MB target), not
//    counting its card decks (cards-*/), which have their own limit of 2.2 MB each; and from all of web/ ≤ 50 MB:
//    the server loads every served file into memory and silently drops files past 64 MB.
// 2. Memory: each picture's size read from its own header (not from the manifest) within the device plan's limits
//    for its tier, and all pictures of one screen together (of alternatives, `oneOf`, only the largest counts).
// 3. Licences: every picture in assets/ has an entry in assets/manifest.json with source, licence and credit, and
//    every entry's file exists with the size it states.
// 4. No metadata: JPEGs carry no EXIF, XMP, ICC profile, IPTC or comment; PNGs no text, EXIF, ICC or time chunk.
//    Card pictures (not in the manifest; credits in CREDITS.md) too, and every card is 500 × 726, also an SVG.
// 5. Nothing from outside: no http(s) or protocol-relative address in the space design's CSS, JS and JSON (the
//    manifest's "source" fields are the one exception: they record where a picture came from, nothing loads them),
//    and no SVG (it can carry script and outside links) except as a card in a deck (cards-*/), and there only a plain
//    drawing: no script, foreignObject, event handler, doctype or entity, and no reference to anything outside the file.
//
// The built pictures are git-ignored until they are final (D12), so on a fresh clone this checks little; it runs
// fully on the laptop that ran tools/space/build.py. Exit code 1 if anything is wrong. No npm packages.

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, dirname, relative, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const WEB = join(ROOT, 'web');
const SPACE_DIRS = [join(WEB, 'themes/space'), join(WEB, 'js/space')];
const ASSETS = join(WEB, 'themes/space/assets');
const MB = 1024 * 1024;

// the file types the server serves (mimeType() in Networking/src/network_server.cpp); others are skipped there
const SERVED = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.txt', '.cpp', '.hpp', '.png', '.jpg',
  '.jpeg', '.svg', '.ico', '.woff2', '.ttf']);
const LIMITS = {
  space: 17 * MB, spaceTarget: 8 * MB, deck: 2.2 * MB, web: 50 * MB,
  // device plan (ROADMAP.md): longest side, pixels of one picture, decoded bytes of one screen (4 bytes a pixel)
  full: { side: 4096, pixels: 16e6, screen: 96 * MB },
  lite: { side: 2560, pixels: 4e6, screen: 40 * MB },
};

const errors = [];
const warnings = [];
const rel = (p) => relative(ROOT, p);

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

// --- 1. size ---------------------------------------------------------------------------------------------------

const servedBytes = (dir) => walk(dir).filter((p) => SERVED.has(extname(p).toLowerCase()))
  .reduce((sum, p) => sum + statSync(p).size, 0);
const themeDir = SPACE_DIRS[0];
const decks = readdirSync(themeDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name.startsWith('cards-')).map((d) => join(themeDir, d.name));
const spaceBytes = SPACE_DIRS.reduce((sum, d) => sum + servedBytes(d), 0)
  - decks.reduce((sum, d) => sum + servedBytes(d), 0);
const webBytes = servedBytes(WEB);
const mb = (b) => `${(b / MB).toFixed(1)} MB`;
if (spaceBytes > LIMITS.space) errors.push(`the space design serves ${mb(spaceBytes)}, more than ${mb(LIMITS.space)}`);
else if (spaceBytes > LIMITS.spaceTarget) warnings.push(`the space design serves ${mb(spaceBytes)}, more than the ${mb(LIMITS.spaceTarget)} target`);
if (webBytes > LIMITS.web) {
  errors.push(`web/ serves ${mb(webBytes)}, more than ${mb(LIMITS.web)} (the server drops files past 64 MB)`);
}

// --- picture headers -------------------------------------------------------------------------------------------

// JPEG: width, height and the markers before the image data. PNG: width, height and the chunk types.
function readPicture(path) {
  const b = readFileSync(path);
  if (b[0] === 0xff && b[1] === 0xd8) {
    const markers = [];
    let i = 2;
    let size = null;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return { error: `broken JPEG marker at byte ${i}` };
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      markers.push({ m, data: b.subarray(i + 4, i + 2 + len) });
      if ((m >= 0xc0 && m <= 0xcf) && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
        size = { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      if (m === 0xda) break; // start of scan: the header ends here
      i += 2 + len;
    }
    return size ? { type: 'jpeg', ...size, markers } : { error: 'no frame header (SOF) in the JPEG' };
  }
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    const chunks = [];
    let i = 8;
    while (i + 8 <= b.length) {
      const len = b.readUInt32BE(i);
      chunks.push(b.toString('latin1', i + 4, i + 8));
      i += 12 + len;
    }
    return { type: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20), chunks };
  }
  return { error: 'neither a JPEG nor a PNG' };
}

// allowed: APP0 "JFIF" only. Everything else before the image data that isn't image structure is metadata.
const JPEG_STRUCTURE = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce,
  0xcf, 0xda, 0xdb, 0xdd]);
const JPEG_NAMES = { 0xe1: 'EXIF or XMP (APP1)', 0xe2: 'an ICC profile (APP2)', 0xed: 'IPTC (APP13)', 0xfe: 'a comment (COM)' };
const PNG_ALLOWED = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'cHRM', 'pHYs', 'sBIT', 'bKGD']);

function metadataOf(pic) {
  if (pic.type === 'jpeg') {
    return pic.markers.filter(({ m, data }) => !JPEG_STRUCTURE.has(m)
      && !(m === 0xe0 && data.toString('latin1', 0, 5) === 'JFIF\0'))
      .map(({ m }) => JPEG_NAMES[m] || `marker 0x${m.toString(16)}`);
  }
  return pic.chunks.filter((c) => !PNG_ALLOWED.has(c)).map((c) => `a ${c} chunk`);
}

// --- card decks ------------------------------------------------------------------------------------------------

let cardPictures = 0;
for (const dir of decks) {
  const bytes = servedBytes(dir);
  if (bytes > LIMITS.deck) errors.push(`the card deck ${rel(dir)} serves ${mb(bytes)}, more than ${mb(LIMITS.deck)}`);
  for (const path of walk(dir).filter((p) => /\.(jpe?g|png)$/i.test(p))) {
    cardPictures++;
    const pic = readPicture(path);
    if (pic.error) { errors.push(`${rel(path)}: ${pic.error}`); continue; }
    const meta = metadataOf(pic);
    if (meta.length) errors.push(`${rel(path)} carries metadata: ${meta.join(', ')}`);
    if (pic.width !== 500 || pic.height !== 726) errors.push(`${rel(path)} is ${pic.width} × ${pic.height}, not 500 × 726`);
  }
  for (const path of walk(dir).filter((p) => /\.svg$/i.test(p))) {
    cardPictures++;
    const bad = svgProblems(readFileSync(path, 'utf8'));
    if (bad.length) errors.push(`${rel(path)}: not allowed in a card's SVG: ${bad.join(', ')}`);
  }
}

// What a card's SVG must not have. Its xmlns is a name, not an address: it alone is left out of the search.
function svgProblems(source) {
  const text = source.replace('xmlns="http://www.w3.org/2000/svg"', '');
  const rules = {
    'a script': /<\s*(?:[\w-]+:)?script\b|javascript:/i,
    'foreignObject': /<\s*(?:[\w-]+:)?foreignObject\b/i,
    'an event handler': /[\s"'\/]on[a-z]+\s*=/i,
    'a doctype, entity or processing instruction': /<!(?:DOCTYPE|ENTITY)|<\?(?!xml\s)/i,
    // escapes can hide any of the others ("&#104;ttps:", "\\75rl(")
    'an escaped character': /&#|\\/,
    'an outside reference': /@import|\b[a-z]+:\/\/|(?:href|src)\s*=\s*["']?\s*(?!["'#\s])|url\(\s*["']?\s*(?!["'#\s])/i,
  };
  const found = Object.entries(rules).filter(([, rule]) => rule.test(text)).map(([what]) => what);
  if (!/^\s*<svg\b[^>]*\bwidth="500"[^>]*\bheight="726"/.test(text)) found.push('a size other than 500 × 726');
  return found;
}

// --- 2., 3., 4. pictures ---------------------------------------------------------------------------------------

const pictures = walk(ASSETS).filter((p) => /\.(jpe?g|png)$/i.test(p));
const manifestPath = join(ASSETS, 'manifest.json');
let manifest = { files: [] };
if (existsSync(manifestPath)) {
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch (e) {
    errors.push(`${rel(manifestPath)} does not parse: ${e.message}`);
  }
} else if (pictures.length) {
  errors.push(`${pictures.length} pictures in ${rel(ASSETS)} but no manifest.json (run tools/space/build.py)`);
}
const entries = new Map((manifest.files || []).map((e) => [e.file, e]));
const screens = {}; // `${screen} ${tier}` -> { fixed: bytes, oneOf: {group: max bytes} }

for (const path of pictures) {
  const name = relative(ASSETS, path).split('\\').join('/');
  const pic = readPicture(path);
  if (pic.error) { errors.push(`${rel(path)}: ${pic.error}`); continue; }
  const meta = metadataOf(pic);
  if (meta.length) errors.push(`${rel(path)} carries metadata: ${meta.join(', ')} (strip it in tools/space/build.py)`);

  const e = entries.get(name);
  if (!e) { errors.push(`${rel(path)} has no entry in manifest.json (source, licence, credit)`); continue; }
  for (const key of ['source', 'licence', 'credit']) {
    if (!String(e[key] || '').trim()) errors.push(`${rel(path)}: no ${key} in manifest.json`);
  }
  if (e.width !== pic.width || e.height !== pic.height) {
    errors.push(`${rel(path)} is ${pic.width} × ${pic.height}, manifest.json says ${e.width} × ${e.height}`);
  }
  const limit = LIMITS[e.tier];
  if (!limit) { errors.push(`${rel(path)}: tier "${e.tier}" in manifest.json is not full or lite`); continue; }
  const side = Math.max(pic.width, pic.height);
  const pixels = pic.width * pic.height;
  if (side > limit.side) errors.push(`${rel(path)} is ${side} px long, the ${e.tier} limit is ${limit.side} px`);
  if (pixels > limit.pixels) {
    errors.push(`${rel(path)} has ${(pixels / 1e6).toFixed(1)} MP, the ${e.tier} limit is ${limit.pixels / 1e6} MP`);
  }
  const key = `${e.screen || '?'} ${e.tier}`;
  const s = (screens[key] ??= { fixed: 0, oneOf: {} });
  if (e.oneOf) s.oneOf[e.oneOf] = Math.max(s.oneOf[e.oneOf] || 0, pixels * 4);
  else s.fixed += pixels * 4;
}
for (const [key, s] of Object.entries(screens)) {
  const bytes = s.fixed + Object.values(s.oneOf).reduce((a, b) => a + b, 0);
  const [screen, tier] = key.split(' ');
  if (bytes > LIMITS[tier].screen) {
    errors.push(`the ${screen} screen's ${tier} pictures take ${mb(bytes)} decoded, the limit is ${mb(LIMITS[tier].screen)}`);
  }
}
// A listed file may be missing only while git ignores it: built pictures are committed by the step that makes them
// final (D12), so a fresh checkout has the manifest but not yet every picture in it.
const missing = [...entries.keys()].filter((name) => !existsSync(join(ASSETS, name)));
const notFinal = new Set();
if (missing.length) {
  const paths = missing.map((name) => join(ASSETS, name));
  const git = spawnSync('git', ['check-ignore', '--stdin'], { cwd: ROOT, input: paths.join('\n'), encoding: 'utf8' });
  for (const line of (git.stdout || '').split('\n')) if (line) notFinal.add(line);
}
for (const name of missing) {
  if (!notFinal.has(join(ASSETS, name))) errors.push(`manifest.json lists ${name}, but the file is missing`);
}

// every source named in the manifest is credited where players and readers see it (our own work needs no credit)
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const shownCredits = { 'web/themes/space/theme.json': JSON.parse(read('web/themes/space/theme.json')).credits || '',
  'CREDITS.md': read('CREDITS.md') };
const parts = new Set((manifest.files || []).filter((e) => e.licence !== 'own work')
  .flatMap((e) => String(e.credit || '').split('; ')).map((p) => p.replace(/^data: /, '')).filter(Boolean));
for (const part of parts) {
  for (const [where, text] of Object.entries(shownCredits)) {
    if (!text.includes(part)) errors.push(`${where} does not credit "${part}" (manifest.json)`);
  }
}

// --- 5. nothing from outside -----------------------------------------------------------------------------------

const OUTSIDE = /\bhttps?:\/\/|url\(\s*['"]?\/\//i;
for (const path of SPACE_DIRS.flatMap(walk)) {
  const ext = extname(path).toLowerCase();
  if (ext === '.svg') {
    if (!decks.some((d) => path.startsWith(d + '/'))) errors.push(`${rel(path)}: no SVG in the space design outside its card decks`);
    continue; // a card: checked above
  }
  if (!['.css', '.js', '.json', '.html', '.txt'].includes(ext)) continue;
  let text = readFileSync(path, 'utf8');
  if (path === manifestPath) text = text.replace(/"source":\s*"(?:[^"\\]|\\.)*"/g, '"source": ""');
  text.split('\n').forEach((line, i) => {
    if (OUTSIDE.test(line)) errors.push(`${rel(path)}:${i + 1}: an outside address: ${line.trim().slice(0, 100)}`);
  });
}

// --- report ----------------------------------------------------------------------------------------------------

for (const w of warnings) console.log(`warning: ${w}`);
for (const e of errors) console.log(`✗ ${e}`);
console.log(`space design ${mb(spaceBytes)} served, web/ ${mb(webBytes)}; ${pictures.length} pictures checked, `
  + `${entries.size} manifest entries, ${cardPictures} card pictures in ${decks.length} deck(s); ${errors.length ? `${errors.length} problem(s)` : 'all fine'}`);
process.exit(errors.length ? 1 : 0);
