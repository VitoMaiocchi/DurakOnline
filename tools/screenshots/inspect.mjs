// Evaluates a JavaScript expression in the app and prints the result as JSON (computed styles, classes, sizes).
//
//   node tools/screenshots/inspect.mjs <base-url> <design> '<expression>' [wait_ms] [width height]
//   e.g. with `python3 tools/screenshots/mock_server.py . 18100 lobby` running:
//   node tools/screenshots/inspect.mjs http://127.0.0.1:18100 onepiece \
//     'getComputedStyle(document.querySelector(".screen.lobby"), "::before").animationName' 3000
import { launch, sleep } from './cdp.mjs';

const [base, design, expression, wait = '3000', width = '1280', height = '800'] = process.argv.slice(2);
if (!expression) {
  console.log("usage: node inspect.mjs <base-url> <design> '<expression>' [wait_ms] [width height]");
  process.exit(1);
}
const browser = await launch(width, height);
try {
  await browser.send('Page.navigate', { url: `${base}/set-theme/${design}` });
  await sleep(1500);
  await browser.send('Page.navigate', { url: `${base}/` });
  await sleep(Number(wait));
  console.log(JSON.stringify(await browser.evaluate(expression), null, 1));
} finally {
  await browser.close();
}
