// Frames of an animation in real time: screenshots at given moments after a screen appears (tools/README.md).
//
//   node tools/screenshots/frames.mjs <base-url> <design> <selector> <out_dir> <ms,ms,...> [width height] [--twice]
//   e.g. with `python3 tools/screenshots/mock_server.py . 18100 lobby` running:
//   node tools/screenshots/frames.mjs http://127.0.0.1:18100 onepiece .screen.lobby /tmp/frames 100,600,1200,4000
//
// The clock starts when <selector> first exists on the page. --twice opens the app once before the frames are
// taken, in the same tab (what a reload / second visit looks like). Put the frames side by side with sheet.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const twice = process.argv.includes('--twice');
const [base, design, selector, out, times, width = '1280', height = '800'] = process.argv.slice(2).filter((a) => a !== '--twice');
if (!times) {
  console.log('usage: node frames.mjs <base-url> <design> <selector> <out_dir> <ms,ms,...> [width height] [--twice]');
  process.exit(1);
}

const browser = await launch(width, height);
try {
  const { send, evaluate } = browser;
  await send('Page.navigate', { url: `${base}/set-theme/${design}` }); // the mock server stores the design
  await sleep(1500);
  if (twice) {
    await send('Page.navigate', { url: `${base}/` });
    await sleep(2500);
  }
  await send('Page.navigate', { url: `${base}/` });
  const found = `!!document.querySelector(${JSON.stringify(selector)})`;
  let start = 0;
  for (let i = 0; i < 1000 && !start; i++) {
    if (await evaluate(found)) start = Date.now();
    else await sleep(10);
  }
  if (!start) throw new Error(`${selector} never appeared`);
  mkdirSync(out, { recursive: true });
  for (const t of times.split(',').map(Number)) {
    const wait = start + t - Date.now();
    if (wait > 0) await sleep(wait);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(join(out, `f${String(t).padStart(5, '0')}.png`), Buffer.from(shot.result.data, 'base64'));
  }
  const classes = await evaluate(`document.querySelector(${JSON.stringify(selector)}).className`);
  console.log(`${times.split(',').length} frames in ${out} (${selector}: "${classes}")`);
} finally {
  await browser.close();
}
