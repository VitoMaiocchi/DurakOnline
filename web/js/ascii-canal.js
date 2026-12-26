// A backdrop of the ASCII design (theme.json "effects": { "backdrop": "canal" }): Canal City in Hakata at night,
// the canal and its fountains. After the Python animation by @leo.code.art:
//   Copyright (c) 2026 leo.code.art
//   You may use and modify this code in your projects. Please credit @leo.code.art in posts and commercial work.
// Unlike the other scenes it is not computed here: its frames are rendered once from the original and played back
// (tools/ascii-backdrops/build_canal.py, which also describes the files). One still picture comes with the code and
// is shown at once; the moving loop, which starts on that picture, is fetched piece by piece, only with animations
// on and only while the page is visible; a piece that failed is tried again. Until a piece has arrived the loop goes
// only as far as what is there.

import { run } from './ascii-scene.js';
import { readMotion, onMotionChange } from './motion.js';
import STILL from '../themes/ascii/canal/still.js';

const COLS = 180, ROWS = 156, CELLS = COLS * ROWS; // the original's picture: 1080 × 1404, cells of 6 × 9
const ESCAPE = 251; // a colour's first byte from here on: a second byte follows (in the order met)
const PIECES = STILL.frames / STILL.perPiece;
const VERSION = 2;

/** The bytes a piece's grey picture stands for. */
function bytes(picture) {
  const canvas = document.createElement('canvas');
  canvas.width = picture.width;
  canvas.height = picture.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(picture, 0, 0);
  const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4];
  canvas.width = canvas.height = 0;
  return out;
}

/** A piece of `frames` frames, frame after frame: for each cell what it changes to (+ 1), or 0. */
function unpack(data, frames) {
  const letters = new Uint8Array(frames * CELLS), colours = new Uint16Array(frames * CELLS);
  let at = 0, extra = 2 * frames * CELLS;
  for (let i = 0; i < CELLS; i++) {
    for (let f = 0; f < frames; f++) letters[f * CELLS + i] = data[at++];
  }
  for (let i = 0; i < CELLS; i++) {
    for (let f = 0; f < frames; f++) {
      let v = data[at++];
      if (v >= ESCAPE) v = ESCAPE + (v - ESCAPE) * 256 + data[extra++];
      colours[f * CELLS + i] = v;
    }
  }
  return { letters, colours };
}

async function fetchPiece(n, signal) {
  const url = new URL(`../themes/ascii/canal/${n}.png?v=${VERSION}-${STILL.id}`, import.meta.url);
  const response = await fetch(url, { signal, priority: 'low' });
  if (!response.ok) throw new Error(`${url.pathname}: ${response.status}`);
  const picture = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
  const piece = unpack(bytes(picture), STILL.perPiece);
  picture.close();
  return piece;
}

export function start() {
  // everything belongs to this start and is gone after stop()
  const palette = Uint8Array.from(atob(STILL.palette), (c) => c.charCodeAt(0));
  const pieces = [];
  let fetching = null; // the AbortController while pieces are on their way

  // the frame on show: the still picture, then changed frame by frame
  const colour = new Uint8Array(CELLS * 3), code = new Uint8Array(CELLS);
  let still = null, shown = -1;
  function apply({ letters, colours }, f) {
    const at = f * CELLS;
    for (let i = 0; i < CELLS; i++) {
      const l = letters[at + i], c = colours[at + i];
      if (l) code[i] = STILL.letters.charCodeAt(l - 1);
      if (c) {
        colour[i * 3] = palette[c * 3 - 3];
        colour[i * 3 + 1] = palette[c * 3 - 2];
        colour[i * 3 + 2] = palette[c * 3 - 1];
      }
    }
  }
  function seek(frame) {
    if (frame < shown || shown < 0 || frame === 0) { // frame 0 is the still picture
      apply(still, 0);
      shown = 0;
    }
    while (shown < frame) {
      shown++;
      apply(pieces[Math.floor(shown / STILL.perPiece)], shown % STILL.perPiece);
    }
  }

  const image = new Image();
  image.src = STILL.picture;
  const ready = image.decode().then(() => { still = unpack(bytes(image), 1); },
    (error) => console.warn('Canal City could not be shown:', error));

  let retry = 0, delay = 0; // the next try after a failure, and how long it waits (longer each time)
  async function fetchRest(controller) {
    // nobody is looking: the piece on its way still finishes, the next one waits
    while (pieces.length < PIECES && !document.hidden) {
      const piece = await fetchPiece(pieces.length, controller.signal);
      if (controller.signal.aborted) return;
      pieces.push(piece);
      delay = 0;
    }
  }
  // fetches only while animations are on and the page is visible
  function follow() {
    clearTimeout(retry);
    if (readMotion() !== 'on') {
      fetching?.abort();
      fetching = null;
    } else if (!fetching && !document.hidden && pieces.length < PIECES) {
      const mine = fetching = new AbortController();
      fetchRest(mine).catch((error) => {
        if (mine.signal.aborted) return;
        console.warn('Canal City could not be loaded:', error);
        delay = Math.min(delay * 2 || 2000, 60000);
        retry = setTimeout(follow, delay);
      }).finally(() => { if (fetching === mine) fetching = null; });
    }
  }
  const offMotion = onMotionChange(follow);
  window.addEventListener('online', follow); // the connection is back: no need to wait
  document.addEventListener('visibilitychange', follow);
  follow();

  // where the loop is, in frames; it moves with the clock, but waits for a piece that is not there yet
  let position = 0, last = null;
  function advance(time) {
    const passed = last === null ? 0 : time - last;
    last = time;
    const have = pieces.length * STILL.perPiece;
    if (!have || passed > 1) return; // nothing yet, or back from a hidden tab
    position += passed * STILL.fps;
    position = have < STILL.frames ? Math.min(position, have - 1) : position % STILL.frames;
  }

  const scene = run({
    ready,
    fps: STILL.fps,
    stillAt: -1, // what draw() gets with animations off: the still picture
    halo: 0.3,
    // the picture is upright. An upright screen is covered by it; a wide one shows about three quarters of its
    // height, with the picture mirrored beyond its two sides
    cell(width, height) {
      const size = width > height ? (height * 1.3) / 1404 : Math.max(width / 1080, height / 1404);
      return [6 * size, 9 * size];
    },
    create(cols, rows) {
      // which cell of the picture each cell of the screen shows
      // wider than the picture: most of the rest goes to the left, so the sign stands clear of the menu
      const left = cols < COLS ? Math.round((COLS - cols) * 0.6) : -Math.round((cols - COLS) * 0.7);
      const top = Math.max(0, Math.round((ROWS - rows) * 0.45));
      const source = new Int32Array(cols * rows);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          let x = c + left;
          if (x < 0) x = -1 - x;
          if (x >= COLS) x = 2 * COLS - 1 - x;
          x = Math.max(0, Math.min(COLS - 1, x));
          let y = Math.min(ROWS - 1, r + top);
          // a mirrored copy of the sign would read backwards: the night sky above it instead
          if (x !== c + left && x >= 108 && x <= 134 && y >= 28 && y <= 47) y -= 22;
          source[r * cols + c] = y * COLS + x;
        }
      }
      const letters = new Uint8Array(cols * rows).fill(32);
      const rgb = new Uint8ClampedArray(cols * rows * 3);
      return function draw(time) {
        if (time < 0) {
          position = 0;
          last = null;
        } else advance(time);
        if (still) {
          seek(Math.floor(position));
          for (let i = 0; i < source.length; i++) {
            const s = source[i];
            letters[i] = code[s];
            rgb[i * 3] = colour[s * 3];
            rgb[i * 3 + 1] = colour[s * 3 + 1];
            rgb[i * 3 + 2] = colour[s * 3 + 2];
          }
        }
        return { letters, rgb };
      };
    },
  });

  return {
    setScreen: scene.setScreen,
    stop() {
      offMotion();
      window.removeEventListener('online', follow);
      document.removeEventListener('visibilitychange', follow);
      clearTimeout(retry);
      fetching?.abort();
      fetching = null;
      pieces.length = 0;
      still = null;
      scene.stop();
    },
  };
}
