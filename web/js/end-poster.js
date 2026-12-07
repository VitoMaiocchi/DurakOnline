// A design's wanted poster of the Durak on the end screen (theme.json → assets.end.poster), seen by everyone.
// The poster picture comes from the design; the Durak's name and the bounty are written on it as text and
// placed by the design's theme.css (.end-poster-name, .end-poster-bounty). The bounty is the Durak's Total
// rating from Durak Ranked, or the starting rating 1200 when it can't be read: guests and bots have none,
// and Durak Ranked only lets signed-in players read ratings. Designs without a poster are not affected.

import { h } from './dom.js';
import { themeAsset } from './theme.js';
import { rankedRequest } from './accounts.js';

const START_RATING = 1200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let bounty = { name: '', rating: null, loading: false };
let redraw = () => {};

/** fn runs when a rating has arrived (the app redraws the screen). */
export function onPosterChange(fn) { redraw = fn; }

/** Forget the last rating: a new game starts, the Durak's rating may change. */
export function resetPoster() { bounty = { name: '', rating: null, loading: false }; }

/** Start reading the Durak's rating (once per game). lookUp: the Durak has an account and we are signed in. */
export function prepareDurakPoster(name, lookUp) {
  if (!name || !themeAsset('end', 'poster', null) || bounty.name === name) return;
  bounty = { name, rating: null, loading: lookUp };
  if (lookUp) readRating(name);
}

async function readRating(name) {
  let rating = null;
  try {
    const [profile] = (await rankedRequest(`profiles?select=id&username=eq.${encodeURIComponent(name)}`)) ?? [];
    if (profile && UUID.test(profile.id)) {
      const [row] = (await rankedRequest(`ratings?select=rating&user_id=eq.${profile.id}&mode=eq.total`)) ?? [];
      if (row && Number.isFinite(Number(row.rating))) rating = Math.round(Number(row.rating));
    }
  } catch { /* the poster shows the starting rating */ }
  if (bounty.name !== name) return; // another game ended meanwhile
  bounty = { name, rating, loading: false };
  redraw();
}

/** The poster for the end screen, or null if the design has none. Text nodes only (names come from players). */
export function durakPoster(name, lookUp) {
  const src = name ? themeAsset('end', 'poster', null) : null;
  if (!src) return null;
  prepareDurakPoster(name, lookUp);
  const amount = bounty.loading ? '' : `${(bounty.rating ?? START_RATING).toLocaleString('en-US')}–`;
  const shown = name.toUpperCase().replaceAll('_', '·'); // like NICO·ROBIN
  const nameEl = h('span', { class: 'end-poster-name' }, shown);
  nameEl.style.setProperty('--len', String(Math.max(shown.length, 5))); // theme.css shrinks long names
  return h('div', { class: 'end-poster', role: 'img', 'aria-label': `Wanted poster: ${name}, bounty ${amount || '…'}` },
    h('img', { class: 'end-poster-img', src, alt: '' }),
    nameEl,
    h('span', { class: 'end-poster-bounty' }, amount));
}
