// The Records tab: the most extreme things that happened in ranked games of Durak Online ("most trumps in hand at
// the same time", "most games lost in a row"), with a button to the replay of the game that set each record, at
// the moment it happened.
//
// The game server keeps the records (Server/src/records.cpp) and serves them as /records.json:
//   { records: [{ id, value, holders: [{ name, replay, step, date }] }] }
// Everyone tied for a record is a holder. Only ranked games count: all players are signed in, no bots.
// Every record is listed, also one nobody holds yet. Names are inserted as text only (h()).

import { h } from './dom.js';

// the order, titles and words of the records (ids: Server/include/records.hpp)
export const RECORDS = [
  { id: 'trumps_at_once', title: 'Most trumps at once', text: 'Trumps in one hand at the same time', unit: ['trump', 'trumps'], watch: 'the moment' },
  { id: 'distinct_trumps', title: 'Trump collector', text: 'Different trumps held during one game (of 13)', unit: ['trump', 'trumps'], watch: 'the moment the last one came' },
  { id: 'durak_trumps', title: 'Trumps didn’t help', text: 'Became the Durak with this many trumps in hand', unit: ['trump', 'trumps'], watch: 'the end' },
  { id: 'most_cards', title: 'Biggest hand', text: 'Cards in one hand at the same time', unit: ['card', 'cards'], watch: 'the moment' },
  { id: 'most_cards_kept', title: 'Survived the biggest hand', text: 'Cards in one hand at the same time, without becoming the Durak', unit: ['card', 'cards'], watch: 'the moment' },
  { id: 'pick_ups', title: 'Most pick-ups', text: 'Times picked up in one game', unit: ['pick-up', 'pick-ups'], watch: 'the game' },
  { id: 'reflects', title: 'Most reflects', text: 'Times passed the attack on in one game', unit: ['reflect', 'reflects'], watch: 'the game' },
  { id: 'endgame', title: 'Longest endgame', text: 'Moves between the last two players after the deck ran out', unit: ['move', 'moves'], watch: 'the start of the endgame' },
  { id: 'comeback', title: 'Biggest comeback', text: 'Cards behind in the endgame between the last two, without becoming the Durak', unit: ['card', 'cards'], watch: 'the moment of the biggest gap' },
  { id: 'win_streak', title: 'Longest winning streak', text: 'Ranked games in a row without being the Durak', unit: ['game', 'games'], watch: 'the game that reached it' },
  { id: 'loss_streak', title: 'Longest losing streak', text: 'Ranked games in a row as the Durak', unit: ['game', 'games'], watch: 'the game that reached it' },
  { id: 'zero_trump_wins', title: 'Who needs trumps?', text: 'Games won without ever holding a trump', unit: ['game', 'games'], watch: 'the game that reached it' },
  { id: 'one_trump_wins', title: 'One trump is enough', text: 'Games won holding at most one trump all game', unit: ['game', 'games'], watch: 'the game that reached it' },
];

/**
 * The records a game set or tied (for the end of the game): [{ title, value: '19 cards', names, tied }], in the
 * order of the tab. json: /records.json, replay: the id of the game. tied: somebody held it before with the same value.
 */
export function recordsOfGame(json, replay) {
  const byId = new Map((Array.isArray(json?.records) ? json.records : []).map((r) => [r?.id, r]));
  return RECORDS.flatMap(({ id, title, unit }) => {
    const { value, holders } = byId.get(id) ?? {};
    if (!replay || !Number.isInteger(value) || !Array.isArray(holders)) return [];
    const mine = holders.filter((holder) => holder?.replay === replay);
    if (!mine.length) return [];
    return [{ title, value: `${value} ${unit[value === 1 ? 0 : 1]}`, names: mine.map((holder) => String(holder.name ?? '')), tied: mine.length < holders.length }];
  });
}

const VALID_REPLAY = /^[0-9a-f]{32}$/;

// "2026-12-11" -> "11 Dec 2026" (noon UTC, so no time zone moves it to another day)
const formatDay = (day) => (/^\d{4}-\d{2}-\d{2}$/.test(day ?? '')
  ? new Date(`${day}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
  : '');

function holderRow(holder, record, openReplay) {
  const replay = VALID_REPLAY.test(holder.replay ?? '') ? holder.replay : '';
  const step = Number.isInteger(holder.step) && holder.step > 0 ? holder.step : 0;
  return h('li', { class: 'record-holder' },
    h('span', { class: 'record-holder-name' }, h('strong', {}, String(holder.name ?? '')),
      h('small', { class: 'muted' }, formatDay(holder.date))),
    replay ? h('button', {
      type: 'button', class: 'btn btn-secondary btn-small',
      title: `Watch the replay at ${record.watch}`,
      'aria-label': `Watch the replay of ${holder.name ?? 'this record'} at ${record.watch}`,
      onclick: () => openReplay(replay, step),
    }, 'Watch') : null);
}

function recordItem(record, data, openReplay) {
  const holders = Array.isArray(data?.holders) ? data.holders : [];
  const value = Number.isInteger(data?.value) && holders.length ? data.value : 0;
  return h('li', { class: 'history-row record-row' },
    h('div', { class: 'record-head' },
      h('span', { class: 'history-main' }, h('strong', {}, record.title), h('small', { class: 'muted' }, record.text)),
      h('span', { class: 'record-value' }, value ? `${value} ${record.unit[value === 1 ? 0 : 1]}` : '–')),
    holders.length
      ? h('ul', { class: 'record-holders' }, ...holders.map((holder) => holderRow(holder, record, openReplay)))
      : h('p', { class: 'muted small record-open' }, 'Nobody yet: this one is still open.'));
}

// openReplay(id, step): opens a replay at a step (from app.js)
export function recordsTab({ openReplay }) {
  const list = h('ol', { class: 'history-list record-list' });
  const status = h('p', { class: 'empty-note muted' }, 'Loading…');

  fetch('/records.json', { cache: 'no-store' })
    .then((response) => {
      if (!response.ok) throw new Error('The records could not be loaded.');
      return response.json();
    })
    .then((json) => {
      const byId = new Map((Array.isArray(json?.records) ? json.records : []).map((r) => [r?.id, r]));
      list.replaceChildren(...RECORDS.map((record) => recordItem(record, byId.get(record.id), openReplay)));
      status.replaceChildren();
      status.hidden = true;
    })
    .catch((error) => {
      status.textContent = error instanceof Error ? error.message : 'The records could not be loaded.';
      status.setAttribute('role', 'alert');
    });

  return h('section', { class: 'tab-page' },
    h('header', { class: 'tab-head' }, h('h2', {}, 'Records'),
      h('p', { class: 'muted small' }, 'The most extreme moments of ranked games. Watch any of them in the replay.')),
    status, list);
}
