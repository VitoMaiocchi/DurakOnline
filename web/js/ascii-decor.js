// The ASCII design redraws two things that styles alone can not (theme.json "effects": { "decorate": "ascii" },
// loaded by web/js/effects.js):
//   - the room code in big letters made of "#" (the real code stays in the element for copying and screen readers)
//   - every avatar as a small picture of characters: the picture is drawn into a canvas, cut into cells, each cell
//     gets a character by its brightness and the cell's colour, and the result replaces the img's src (a data: URL,
//     which the page's CSP allows). Made once per picture and kept.
//   - symbols in the client's own texts (suits, ticks, arrows, emoji) as ASCII: "Trump: Hearts <3". What people
//     typed (names, chat) is left alone.
// It watches the page for new elements and changed texts, because every server message builds the screen again.

const GLYPHS = {
  A: ['.###.', '#...#', '#####', '#...#', '#...#'], B: ['####.', '#...#', '####.', '#...#', '####.'],
  C: ['.####', '#....', '#....', '#....', '.####'], D: ['####.', '#...#', '#...#', '#...#', '####.'],
  E: ['#####', '#....', '####.', '#....', '#####'], F: ['#####', '#....', '####.', '#....', '#....'],
  G: ['.####', '#....', '#..##', '#...#', '.####'], H: ['#...#', '#...#', '#####', '#...#', '#...#'],
  I: ['#####', '..#..', '..#..', '..#..', '#####'], J: ['..###', '...#.', '...#.', '#..#.', '.##..'],
  K: ['#...#', '#..#.', '###..', '#..#.', '#...#'], L: ['#....', '#....', '#....', '#....', '#####'],
  M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'], N: ['#...#', '##..#', '#.#.#', '#..##', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '.###.'], P: ['####.', '#...#', '####.', '#....', '#....'],
  Q: ['.###.', '#...#', '#.#.#', '#..#.', '.##.#'], R: ['####.', '#...#', '####.', '#..#.', '#...#'],
  S: ['.####', '#....', '.###.', '....#', '####.'], T: ['#####', '..#..', '..#..', '..#..', '..#..'],
  U: ['#...#', '#...#', '#...#', '#...#', '.###.'], V: ['#...#', '#...#', '#...#', '.#.#.', '..#..'],
  W: ['#...#', '#...#', '#.#.#', '##.##', '#...#'], X: ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'],
  Y: ['#...#', '.#.#.', '..#..', '..#..', '..#..'], Z: ['#####', '...#.', '..#..', '.#...', '#####'],
  0: ['.###.', '#..##', '#.#.#', '##..#', '.###.'], 1: ['..#..', '.##..', '..#..', '..#..', '.###.'],
  2: ['.###.', '#...#', '..##.', '.#...', '#####'], 3: ['####.', '....#', '.###.', '....#', '####.'],
  4: ['#..#.', '#..#.', '#####', '...#.', '...#.'], 5: ['#####', '#....', '####.', '....#', '####.'],
  6: ['.###.', '#....', '####.', '#...#', '.###.'], 7: ['#####', '....#', '...#.', '..#..', '..#..'],
  8: ['.###.', '#...#', '.###.', '#...#', '.###.'], 9: ['.###.', '#...#', '.####', '....#', '.###.'],
};

const AVATAR_SIZE = 128;   // px of the drawn avatar (shown at up to 56 CSS px, so sharp on phones too)
const AVATAR_COLS = 11;
const AVATAR_ROWS = 7;
const RAMP = ' .:-=+*#%@';
const AVATAR_BG = '#07090d';
const INK = '#dff5f0';

// the symbols of the client's texts, as ASCII
const SYMBOLS = {
  '♥': '<3', '♦': '<>', '♠': '^', '♣': '&', '✓': '+', '✔': '+', '✕': 'x', '✗': 'x', '★': '*',
  '→': '->', '↪': '->', '←': '<-', '‹': '<', '›': '>', '↻': '(R)', '⚠': '!', '▶': '>', '◀': '<', '·': '-',
  '…': '...', '—': '--', '–': '-', '’': "'", '‘': "'", '“': '"', '”': '"',
  '🤝': '=', '💡': '(i)', '👉': '->', '⏳': '...', '🤫': '(shh)', '📢': '(!)',
};
const SYMBOL = new RegExp(`(${Object.keys(SYMBOLS).join('|')})\\uFE0F?`, 'gu');
// what people typed, and what the browser edits
const TYPED = '.player-name, .seat-name, .seat-mine-name, .name-link, .chat-log, .bubble, .ascii-plain, input, textarea, script, style';
const changedTexts = new Map(); // text node -> its text before

const made = new Map(); // original src -> Promise of the data: URL (null if the picture can not be read)

export function start() {
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'characterData') symbols(record.target);
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) decorate(node);
        else if (node.nodeType === 3) symbols(node);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  decorate(document.body);
  return {
    setScreen() {},
    stop() {
      observer.disconnect();
      for (const code of document.querySelectorAll('.room-code[data-ascii]')) {
        code.textContent = code.dataset.ascii;
        delete code.dataset.ascii;
      }
      for (const [node, text] of changedTexts) if (node.isConnected) node.data = text;
      changedTexts.clear();
      for (const img of document.querySelectorAll('img[data-ascii-src]')) {
        img.src = img.dataset.asciiSrc;
        delete img.dataset.asciiSrc;
      }
    },
  };
}

function decorate(root) {
  const find = (selector) => [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
  for (const code of find('.room-code:not([data-ascii])')) bigLetters(code);
  for (const img of find('img.avatar:not([data-ascii-src])')) avatar(img);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) symbols(node);
}

function symbols(node) {
  if (!node.data || !/[^\x00-\x7F]/.test(node.data)) return;
  if (node.parentElement?.closest(TYPED)) return;
  let data = node.data;
  // "✓ account" is a [tag] without a tick, "Ready ✓" a ticked box, in every language
  if (node.parentElement?.closest('.tag-account')) data = data.replace(/^✓\s*/, '');
  else if (node.parentElement?.closest('.ready-button')) data = data.replace('✓', '[x]');
  const text = data.replace(SYMBOL, (_, symbol) => SYMBOLS[symbol]);
  if (text === node.data) return;
  if (changedTexts.size > 400) for (const [old] of changedTexts) if (!old.isConnected) changedTexts.delete(old); // gone
  if (!changedTexts.has(node)) changedTexts.set(node, node.data);
  node.data = text;
}

// the code as five lines of "#"; the text itself stays, hidden, for copying and screen readers
function bigLetters(element) {
  const text = element.textContent.trim().toUpperCase();
  if (!text) return;
  const lines = ['', '', '', '', ''];
  for (const char of text) {
    const glyph = GLYPHS[char] ?? ['.....', '.....', `..${char}..`, '.....', '.....'];
    // every point two characters wide, so the strokes are as thick as they are tall
    glyph.forEach((row, i) => { lines[i] += `${row.replaceAll('.', '  ').replaceAll('#', '##')} `; });
  }
  element.dataset.ascii = element.textContent;
  const art = document.createElement('span');
  art.className = 'ascii-big';
  art.setAttribute('aria-hidden', 'true');
  art.textContent = lines.map((line) => line.trimEnd()).join('\n');
  const plain = document.createElement('span');
  plain.className = 'ascii-plain';
  plain.textContent = element.dataset.ascii;
  element.replaceChildren(plain, art);
}

function avatar(img) {
  const src = img.getAttribute('src');
  if (!src || src.startsWith('data:')) return;
  img.dataset.asciiSrc = src;
  if (!made.has(src)) made.set(src, draw(src));
  made.get(src).then((url) => {
    if (url && img.dataset.asciiSrc === src) img.src = url;
  });
}

// the picture as characters; null when it can not be read (then the img keeps its picture)
async function draw(src) {
  try {
    // the characters in the design's font; if it can not be loaded, the fallback font draws them
    await document.fonts?.load("700 14px 'JetBrains Mono'").catch(() => {});
    const picture = new Image();
    picture.src = src;
    await picture.decode();
    // the picture's middle square, as small as the grid (one value per half cell, so the edges stay clean)
    const sw = AVATAR_COLS * 2, sh = AVATAR_ROWS * 2;
    const sample = document.createElement('canvas');
    sample.width = sw;
    sample.height = sh;
    const s = sample.getContext('2d', { willReadFrequently: true });
    const side = Math.min(picture.naturalWidth, picture.naturalHeight);
    s.drawImage(picture, (picture.naturalWidth - side) / 2, (picture.naturalHeight - side) / 2, side, side, 0, 0, sw, sh);
    const data = s.getImageData(0, 0, sw, sh).data;

    const cells = [];
    let total = 0, covered = 0;
    for (let r = 0; r < AVATAR_ROWS; r++) {
      for (let c = 0; c < AVATAR_COLS; c++) {
        let red = 0, green = 0, blue = 0, alpha = 0;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const i = ((r * 2 + dy) * sw + c * 2 + dx) * 4;
          const a = data[i + 3] / 255;
          red += data[i] * a; green += data[i + 1] * a; blue += data[i + 2] * a; alpha += a;
        }
        const n = Math.max(alpha, 0.001);
        const colour = [red / n, green / n, blue / n];
        const light = (0.3 * colour[0] + 0.59 * colour[1] + 0.11 * colour[2]) / 255;
        cells.push({ colour, light, alpha: alpha / 4 });
        total += light * alpha;
        covered += alpha;
      }
    }
    // three kinds of pictures: a shape on a see-through background is drawn by its shape (dark parts in the
    // design's ink); a light picture (a drawing on white) by its dark lines; a photo by its light
    const shape = covered / (cells.length * 4) < 0.85; // four samples a cell
    const drawing = !shape && total / Math.max(covered, 0.001) > 0.55;

    const out = document.createElement('canvas');
    out.width = out.height = AVATAR_SIZE;
    const g = out.getContext('2d');
    g.fillStyle = AVATAR_BG;
    g.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    const cw = AVATAR_SIZE / AVATAR_COLS, ch = AVATAR_SIZE / AVATAR_ROWS;
    g.font = `700 ${Math.round(ch * 0.95)}px 'JetBrains Mono', ui-monospace, monospace`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    cells.forEach(({ colour, light, alpha }, k) => {
      const ink = shape ? alpha : (drawing ? 1 - light : light) * alpha;
      const char = RAMP[Math.min(RAMP.length - 1, Math.round(ink * (RAMP.length - 1) * 1.15))];
      if (char === ' ') return;
      if (drawing || (shape && light < 0.35)) {
        g.fillStyle = INK;
      } else {
        const lift = 255 / Math.max(60, ...colour); // dark colours made bright enough to see on black
        g.fillStyle = `rgb(${colour.map((v) => Math.min(255, Math.round(v * Math.min(lift, 2.2)))).join(',')})`;
      }
      g.fillText(char, ((k % AVATAR_COLS) + 0.5) * cw, (Math.floor(k / AVATAR_COLS) + 0.55) * ch);
    });
    return out.toDataURL('image/png');
  } catch {
    return null; // not loaded, or from another site
  }
}
