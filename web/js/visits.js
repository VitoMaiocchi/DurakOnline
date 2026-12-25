// Which link brings players: a link like https://durakonline.ch/?src=search-ads is counted by the server
// (Server/include/visits.hpp), once per browser and link when it is opened, and once per browser when the first game
// is finished (for the link opened last). Without ?src= it counts as "direct". Only the name of the link is sent.

const COUNTED_KEY = 'durak.visits';       // the links counted already, as JSON: ["search-ads"]
const LINK_KEY = 'durak.visit-link';      // the link opened last
const FIRST_GAME_KEY = 'durak.first-game'; // '1' once a finished game was counted
const LINK = /^[a-z0-9_-]{1,32}$/;

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, value); return true; } catch { return false; } };

function countedLinks() {
  try {
    const links = JSON.parse(read(COUNTED_KEY) ?? '[]');
    return Array.isArray(links) ? links : [];
  } catch { return []; }
}

/** The link in the address (?src=…), '' without one. */
export function linkOf(search) {
  const link = (new URLSearchParams(search).get('src') ?? '').toLowerCase();
  return LINK.test(link) ? link : '';
}

/** Has this browser finished a game yet? (The home screen offers a new visitor the game against bots.) */
export const playedBefore = () => read(FIRST_GAME_KEY) === '1';

/**
 * Counts this visit if it is new. `known`: this browser played here before visits were counted, so it is no new
 * visitor and its next game is not its first. `send(link, firstGame)` returns whether the message went out.
 */
export function countVisit(known, send) {
  if (known && !playedBefore()) write(FIRST_GAME_KEY, '1');
  const link = linkOf(location.search);
  const counted = countedLinks();
  if (link) write(LINK_KEY, link);
  else if (known || counted.length) return; // came back by itself
  const name = link || 'direct';
  if (counted.includes(name) || !write(COUNTED_KEY, JSON.stringify([...counted, name].slice(-50)))) return;
  if (!send(name, false)) write(COUNTED_KEY, JSON.stringify(counted)); // not connected: next time
}

/** A game was finished: counts it if it is the first one of this browser. */
export function countFinishedGame(send) {
  if (playedBefore() || !write(FIRST_GAME_KEY, '1')) return;
  send(read(LINK_KEY) || 'direct', true);
}
