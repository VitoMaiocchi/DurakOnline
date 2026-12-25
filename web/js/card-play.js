// The moving picture of a card that was just played (a deck's "play" in theme.json, see web/js/theme.js): it shows
// once over the still card on the table, then the still card is seen again. Started by motion.js when the card has
// landed; only one card moves at a time, the newest.
//
// The still picture is never touched: the moving one is a second <img> right after it. render() in app.js builds the
// table again on every message, so keepPlaying() puts the same element into the new screen, where it simply goes on.
// The game never waits for any of this, and if a file does not load, the still card is all there is.

import { cardPlayImage } from './protocol.js';
import { h } from './dom.js';

const SHOW_MS = 3000; // a moving picture takes 2 to 3 seconds and ends as the still one
const LATE_MS = 1500; // a file that took longer to arrive is not shown any more: the moment is over

const files = new Map(); // url -> promise of the SVG text
let playing = null;      // { card, url, el (null until the file is there) }
let count = 0;

/** Loads the moving picture of a card that is on its way to the table. */
export function prepareCard(card) {
  const url = cardPlayImage(card);
  if (url) load(url).catch(() => {});
}

function load(url) {
  if (!files.has(url)) {
    const file = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`${url}: ${response.status}`);
      return response.text();
    });
    file.catch(() => files.delete(url)); // try again the next time
    files.set(url, file);
  }
  return files.get(url);
}

/** Plays the moving picture of a card on the table once, if its deck has one. */
export function playCard(card) {
  const url = cardPlayImage(card);
  if (!url) return;
  stopPlaying();
  const mine = { card, url, el: null };
  playing = mine;
  const end = () => { if (playing === mine) stopPlaying(); };
  const since = performance.now();
  load(url).then((svg) => {
    if (playing !== mine) return;
    if (performance.now() - since > LATE_MS) { end(); return; }
    // A browser may keep a picture it has shown, and then the same address shows the end of the last time instead of
    // moving again. So every play gets an address of its own (the security policy allows data: for pictures).
    mine.el = h('img', { class: 'card-img card-playing', alt: '', draggable: 'false',
      src: `data:image/svg+xml,${encodeURIComponent(`${svg}<!--${++count}-->`)}`,
      onload: () => setTimeout(end, SHOW_MS), onerror: end });
    keepPlaying(document.getElementById('app'));
  }).catch(end);
}

/** After a render: the moving picture goes on in the new screen; it ends if its card is gone or has another picture. */
export function keepPlaying(root) {
  if (!playing) return;
  const still = root.querySelector(`.slots:not(.slots-leaving) img[data-card="${playing.card}"]`);
  if (!still || cardPlayImage(playing.card) !== playing.url) { stopPlaying(); return; }
  if (!playing.el) return;
  playing.el.classList.toggle('card-top', still.classList.contains('card-top'));
  still.after(playing.el);
}

export function stopPlaying() {
  playing?.el?.remove();
  playing = null;
}
