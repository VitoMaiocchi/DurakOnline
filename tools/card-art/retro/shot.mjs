// node shot.mjs <page.html> <out.png>: the whole page as one picture.
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch, sleep } from '../../screenshots/cdp.mjs';

const [page, out] = process.argv.slice(2);
const browser = await launch(900, 900);
try {
  await browser.send('Page.navigate', { url: pathToFileURL(resolve(page)).href });
  await sleep(300);
  await browser.evaluate('Promise.all([...document.images].map((i) => i.decode()))');
  const { cssContentSize: size } = (await browser.send('Page.getLayoutMetrics')).result;
  const shot = await browser.send('Page.captureScreenshot',
    { captureBeyondViewport: true, clip: { x: 0, y: 0, width: 900, height: size.height, scale: 1 } });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));
} finally {
  await browser.close();
}
