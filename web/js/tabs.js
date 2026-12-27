// The Durak Ranked tabs of Durak Online: Rankings, Profile, Friends and History.
//
// The data comes straight from Durak Ranked, read with the player's own sign-in (rankedRequest in
// accounts.js), like on the Durak Ranked website: the database decides what a player may see and do.
// The game server is not involved. Only signed-in players see these pages; the database does not
// let guests read ratings or profiles.
//
// Every text from Durak Ranked (usernames, error messages) is inserted as text nodes only (h()).

import { h } from './dom.js';
import { ratingChart } from './chart.js';
import { rankedRequest, currentUserId } from './accounts.js';
import { shareFriends, presenceOf, roomOf, onPresence, PRESENCE_TEXT } from './presence.js';

// the same rules as on Durak Ranked (src/ui.tsx)
const MIN_RANKED_GAMES = 5;  // games in a mode before a player shows up in the rankings
const MIN_FRIEND_GAMES = 2;  // the friends standings also show players still short of the minimum
const HISTORY_PAGE = 20;
const MIN_SEAT_GAMES = 3;    // games in a seat before a player can be the worst neighbour or best partner

// Total first: one rating over Physical and Online games together
const RATING_MODES = [
  { id: 'total', name: 'Total' },
  { id: 'natural', name: 'Physical' },
  { id: 'online', name: 'Online' },
  { id: 'speedrun', name: 'Speedrun' }, // ranked speedrun rooms: a rating of its own, not part of the Total
];
// old modes still appear in the history of older games
const OLD_MODE_NAMES = { double_single: 'Double Single', single_double: 'Single Double', double_double: 'Double Double' };
const modeName = (id) => RATING_MODES.find((m) => m.id === id)?.name ?? OLD_MODE_NAMES[id] ?? 'Durak';

// ids from Durak Ranked are UUIDs; anything else is never put into a request
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idList = (ids) => [...new Set(ids)].filter((id) => UUID.test(id)).join(',');

const select = (table, query) => rankedRequest(`${table}?${query}`);
const rpc = (name, args) => rankedRequest(`rpc/${name}`, args);

const formatRating = (rating) => Math.round(Number(rating)).toLocaleString();
const signed = (delta) => {
  const d = Number(delta);
  return `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d).toFixed(2)}`;
};
const deltaClass = (delta) => (Number(delta) > 0 ? 'delta-up' : Number(delta) < 0 ? 'delta-down' : '');
const winRate = (games, losses) => `${Math.round((100 * Math.max(0, games - losses)) / games)}%`;
const formatDate = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const formatDateTime = (iso) => new Date(iso).toLocaleString(undefined, {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
const errorText = (error) => (error instanceof Error ? error.message : 'Something went wrong.');

const note = (text, role) => h('p', { class: 'empty-note muted', role }, text);
const loadingNote = () => note('Loading…');
const errorNote = (error) => note(errorText(error), 'alert');

function pageHead(title, text) {
  return h('header', { class: 'tab-head' }, h('h2', {}, title), text ? h('p', { class: 'muted small' }, text) : null);
}

// id -> username for a list of user ids
async function usernames(ids) {
  const list = idList(ids);
  if (!list) return new Map();
  const rows = await select('profiles', `select=id,username&id=in.(${list})`);
  return new Map((rows ?? []).map((p) => [p.id, p.username]));
}

// Total / Physical / Online / Speedrun switch
function modeChips(current, onPick) {
  const buttons = RATING_MODES.map((mode) => h('button', {
    type: 'button',
    class: 'chip',
    'aria-pressed': mode.id === current ? 'true' : 'false',
    onclick: () => {
      for (const b of buttons) b.setAttribute('aria-pressed', b === buttons[RATING_MODES.indexOf(mode)] ? 'true' : 'false');
      onPick(mode.id);
    },
  }, mode.name));
  return h('div', { class: 'chips', role: 'group', 'aria-label': 'Rating' }, buttons);
}

// Runs async loads one after another for one element: only the newest result is shown, so
// switching modes quickly can not show the standings of an older click.
function latestOnly() {
  let counter = 0;
  return async (target, load) => {
    const mine = ++counter;
    target.replaceChildren(loadingNote());
    try {
      const content = await load();
      if (mine === counter) target.replaceChildren(content);
    } catch (error) {
      if (mine === counter) target.replaceChildren(errorNote(error));
    }
  };
}

// A player's name: opens their player sheet (like on Durak Ranked); your own name is plain text.
function playerName(id, name, ctx) {
  if (id === currentUserId()) return name;
  return h('button', {
    type: 'button',
    class: 'name-link',
    onclick: () => openPlayerSheet(id, name, ctx),
  }, name);
}

function standings(rows, names, me, minimumGames, ctx) {
  return h('ol', { class: 'rank-list' }, rows.map((r, i) => {
    const mine = r.user_id === me;
    const name = names.get(r.user_id) ?? 'Player';
    return h('li', { class: `rank-row${mine ? ' mine' : ''}` },
      h('span', { class: 'rank-position', 'aria-hidden': 'true' }, String(i + 1)),
      h('span', { class: 'rank-name' },
        h('strong', {}, playerName(r.user_id, name, ctx), mine ? h('span', { class: 'tag tag-ok' }, 'you') : null),
        h('small', { class: 'muted' },
          `${r.games} ${r.games === 1 ? 'game' : 'games'} · ${r.losses} ${r.losses === 1 ? 'loss' : 'losses'}`,
          r.games < minimumGames ? ' · provisional' : '')),
      h('span', { class: 'rank-rating' }, formatRating(r.rating)));
  }));
}

/////////////////////////
// Rankings
/////////////////////////

export function rankingsTab(ctx) {
  const me = currentUserId();
  const list = h('div', {});
  const show = latestOnly();
  let mode = 'total';

  const load = () => show(list, async () => {
    const rows = await select('ratings',
      `select=user_id,rating,games,losses&mode=eq.${mode}&games=gte.${MIN_RANKED_GAMES}&order=rating.desc&limit=100`) ?? [];
    if (!rows.length) {
      return note(`Nobody has played ${MIN_RANKED_GAMES} ${modeName(mode)} games yet.`);
    }
    return standings(rows, await usernames(rows.map((r) => r.user_id)), me, MIN_RANKED_GAMES, ctx);
  });

  load();
  return h('section', { class: 'tab-page' },
    pageHead('Rankings', `Everyone starts at 1,200. You appear after ${MIN_RANKED_GAMES} games. `
      + 'Total counts Physical and Online games together; Speedrun is separate.'),
    modeChips(mode, (picked) => { mode = picked; load(); }),
    list);
}

/////////////////////////
// Statistics (the same numbers as on Durak Ranked, computed by its database)
/////////////////////////

const MIN_TABLE_GAMES = 5; // games together before a player is listed under "Who's at the table"
const MIN_LUCK_GAMES = 3;  // measured games before a player gets a place in the luck ranking
const STREAK_PENALTY_FROM = 4; // from this many losses in a row on, a loss costs 25% more (docs/LOSS_STREAK.md there)

const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const percent = (part, all) => `${Math.round((100 * part) / all)}%`;
const oneDecimal = (x) => Number(x).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
// "+1.5", "−0.3" or "±0.0": the sign fits the rounded number
const signedShort = (x, digits = 1) => {
  const n = Number(Number(x).toFixed(digits));
  return `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
};
// colour for a rounded number where more is good (sign 1) or bad (sign -1)
const signClass = (x, sign = 1, digits = 1) => deltaClass(sign * Number(Number(x).toFixed(digits)));

function streakText(streak) {
  if (!streak) return '';
  if (streak >= STREAK_PENALTY_FROM) return `${streak}-loss streak · +25% penalty`;
  if (streak === STREAK_PENALTY_FROM - 1) return `${streak}-loss streak · next loss +25%`;
  return `${streak}-loss streak`;
}

function statRowItem(title, detail, value, valueClass) {
  return h('li', { class: 'history-row stat-row' },
    h('span', { class: 'history-main' }, h('strong', {}, title), h('small', { class: 'muted' }, detail)),
    h('span', { class: `rank-rating ${valueClass}` }, value));
}

// Losses Elo expected against the real ones (public.my_expected_losses)
function expectedLosses(rows, mode) {
  if (!rows.length) return note(`Finish a rated ${modeName(mode)} game to compare your losses with what your rating expects.`);
  const sum = (key) => rows.reduce((total, r) => total + Number(r[key]), 0);
  const actual = sum('losses');
  const expected = sum('expected_losses');
  const diff = actual - expected;
  return h('div', { class: 'stat-section' },
    h('p', {}, Math.abs(diff) < 0.5 ? 'You lose about as often as your rating expects.'
      : diff < 0 ? `You lost ${oneDecimal(-diff)} fewer games than your rating expects.`
        : `You lost ${oneDecimal(diff)} more games than your rating expects.`),
    h('dl', { class: 'stat-grid stat-grid-two' },
      h('div', {}, h('dt', {}, 'Actual losses'), h('dd', {}, oneDecimal(actual))),
      h('div', {}, h('dt', {}, 'Expected losses'), h('dd', {}, oneDecimal(expected)))),
    h('p', { class: 'muted small' }, 'Expected adds up your chance of being the Durak in each game, from everyone\'s rating '
      + 'at the start. A shared loss is split between the players who shared it.'));
}

// Results by number of players (public.my_player_count_stats)
function tableSizes(rows, mode) {
  if (!rows.length) return note(`No rated ${modeName(mode)} games yet.`);
  return h('div', { class: 'stat-section' },
    h('ul', { class: 'history-list' }, rows.map((r) => statRowItem(`${r.player_count} players`,
      `${plural(r.games, 'game', 'games')} · lost ${r.losses} (${percent(r.losses, r.games)}, fair share ${percent(1, r.player_count)})`,
      signedShort(r.elo_change), signClass(r.elo_change)))),
    h('p', { class: 'muted small' }, 'Fair share: how often you would lose if everyone played equally well. '
      + 'On the right: your rating change over all games with that many players.'));
}

// How often you lose with each player at the table (public.my_table_effect)
const tableEffect = (r) => (100 * (r.losses - Number(r.expected_losses))) / r.games;
function tableMates(rows, mode) {
  const mates = rows.filter((r) => r.games >= MIN_TABLE_GAMES).sort((a, b) => tableEffect(b) - tableEffect(a));
  if (!mates.length) return note(`Play ${MIN_TABLE_GAMES} ${modeName(mode)} games with someone to see how you do against them.`);
  const card = (title, r) => h('li', { class: 'rating-card seat-card' },
    h('span', { class: 'muted small' }, title), h('strong', {}, r.username));
  return h('div', { class: 'stat-section' },
    mates.length > 1 ? h('ul', { class: 'rating-cards stat-grid-two' },
      card('Toughest to play with', mates[0]), card('Easiest to play with', mates[mates.length - 1])) : null,
    h('ul', { class: 'history-list' }, mates.map((r) => statRowItem(r.username,
      `${r.games} games together · you lost ${r.losses} (${percent(r.losses, r.games)}, fair share ${percent(Number(r.expected_losses), r.games)})`,
      `${signedShort(tableEffect(r), 0)}%`, signClass(tableEffect(r), -1, 0)))),
    h('p', { class: 'muted small' }, `Players with at least ${MIN_TABLE_GAMES} games together. On the right: how much more (+) or `
      + 'less (−) often than your fair share you lose with them, in percentage points.'));
}

// The statistics of one rating at a time. load(mode) shows them, each part on its own: one that
// can not be loaded does not hide the others.
function statistics() {
  const parts = [
    { title: 'Expected and actual losses', rpc: 'my_expected_losses', view: expectedLosses },
    { title: 'By number of players', rpc: 'my_player_count_stats', view: tableSizes },
    { title: 'Who\'s at the table', rpc: 'my_table_effect', view: tableMates },
  ].map((part) => ({ ...part, box: h('div', { class: 'stat-part' }), show: latestOnly() }));
  return {
    element: h('div', { class: 'tab-page' }, parts.flatMap((p) => [h('h3', { class: 'tab-subtitle' }, p.title), p.box])),
    load: (mode) => {
      for (const p of parts) p.show(p.box, async () => p.view((await rpc(p.rpc, { p_mode: mode })) ?? [], mode));
    },
  };
}

// You against one friend, in the games you both played (public.duel_stats)
function duelView(row, name, mode) {
  if (!row?.games) return note(`You and ${name} have no rated ${modeName(mode)} games together yet.`);
  const { games, my_losses: mine, their_losses: theirs, both_lost: both } = row;
  return h('div', { class: 'stat-section' },
    h('p', {}, mine === theirs ? 'Dead even: you both lost equally often.'
      : mine < theirs ? `You're ahead: ${name} lost more often.` : `${name} is ahead: you lost more often.`),
    h('dl', { class: 'stat-grid stat-grid-two' },
      h('div', {}, h('dt', {}, 'You lost'), h('dd', {}, mine.toLocaleString())),
      h('div', {}, h('dt', {}, `${name} lost`), h('dd', {}, theirs.toLocaleString()))),
    h('p', { class: 'muted small' }, `${plural(games, 'rated game', 'rated games')} together`
      + `${both ? `, ${plural(both, 'shared loss', 'shared losses')} between you two` : ''}.`));
}

// Luck in ranked Online games, from the game analysis (public.friends_luck): how many percentage
// points the cards lowered the Durak chance per game, on average
function luckRanking(rows, me, ctx) {
  if (!rows.length) return note('No luck measured yet. It comes with your ranked games.');
  const ranked = rows.filter((r) => r.games >= MIN_LUCK_GAMES).sort((a, b) => b.avg_luck - a.avg_luck);
  const waiting = rows.filter((r) => r.games < MIN_LUCK_GAMES);
  return h('div', { class: 'stat-section' },
    h('ol', { class: 'rank-list luck-list' }, [...ranked, ...waiting].map((r, i) => {
      const mine = r.user_id === me;
      return h('li', { class: `rank-row${mine ? ' mine' : ''}` },
        h('span', { class: 'rank-position', 'aria-hidden': 'true' }, i < ranked.length ? String(i + 1) : '–'),
        h('span', { class: 'rank-name' },
          h('strong', {}, playerName(r.user_id, r.username, ctx), mine ? h('span', { class: 'tag tag-ok' }, 'you') : null),
          h('small', { class: 'muted' }, `${plural(r.games, 'game', 'games')} · deal ${signedShort(r.avg_deal)} · draws ${signedShort(r.avg_draws)}`,
            i < ranked.length ? '' : ` · ${MIN_LUCK_GAMES} games to rank`)),
        h('span', { class: `rank-rating ${signClass(r.avg_luck)}` }, signedShort(r.avg_luck)));
    })),
    h('p', { class: 'muted small' }, 'How many percentage points the cards lowered (+) or raised (−) the chance of being the Durak, '
      + 'per ranked game. The deal is the first hand, the draws are the cards taken from the deck later.'));
}

/////////////////////////
// Profile
/////////////////////////

export function profileTab() {
  const me = currentUserId();
  const summary = h('div', { class: 'profile-summary' }, loadingNote());
  const chartBox = h('div', {});
  const showChart = latestOnly();
  let mode = 'total';

  const loadChart = () => showChart(chartBox, async () =>
    ratingChart(await rpc('my_rating_history', { p_mode: mode }) ?? [], modeName(mode),
      `No rated ${modeName(mode)} games yet.`));

  (async () => {
    try {
      const [profiles, ratings] = await Promise.all([
        select('profiles', `select=username,created_at&id=eq.${me}`),
        select('ratings', `select=mode,rating,games,losses,loss_streak&user_id=eq.${me}`),
      ]);
      const profile = profiles?.[0];
      const byMode = new Map((ratings ?? []).map((r) => [r.mode, r]));
      // every played mode separately (the Total counts the same games again)
      const statRow = (id) => {
        const r = byMode.get(id);
        const games = r?.games ?? 0;
        const losses = r?.losses ?? 0;
        return h('div', { class: 'stat-block' },
          h('p', { class: 'stat-label muted small' }, modeName(id)),
          h('dl', { class: 'stat-grid' },
            h('div', {}, h('dt', {}, 'Games'), h('dd', {}, games.toLocaleString())),
            h('div', {}, h('dt', {}, 'Losses'), h('dd', {}, losses.toLocaleString())),
            h('div', {}, h('dt', {}, 'Win rate'), h('dd', {}, games ? winRate(games, losses) : '–'))));
      };
      summary.replaceChildren(
        h('div', { class: 'profile-head' },
          h('strong', { class: 'profile-name' }, profile?.username ?? 'You'),
          profile ? h('span', { class: 'muted small' }, `Playing since ${formatDate(profile.created_at)}`) : null),
        statRow('natural'),
        statRow('online'),
        statRow('speedrun'),
        h('ul', { class: 'rating-cards stat-grid-two' }, RATING_MODES.map((m) => {
          const r = byMode.get(m.id);
          return h('li', { class: 'rating-card' },
            h('span', { class: 'muted small' }, m.name),
            h('strong', {}, r ? formatRating(r.rating) : '1,200'),
            h('small', { class: 'muted' }, r && r.games ? `${r.games} games · ${winRate(r.games, r.losses)} won` : 'no games yet'),
            streakText(r?.loss_streak) ? h('small', { class: 'streak-note' }, streakText(r.loss_streak)) : null);
        })));
    } catch (error) {
      summary.replaceChildren(errorNote(error));
    }
  })();
  const stats = statistics();
  loadChart();
  stats.load(mode);

  return h('section', { class: 'tab-page' },
    pageHead('Profile', 'Your Durak Ranked ratings. Ranked rooms here count for Online and Total, ranked speedruns only for Speedrun.'),
    summary,
    h('h3', { class: 'tab-subtitle' }, 'Statistics'),
    modeChips(mode, (picked) => { mode = picked; loadChart(); stats.load(mode); }),
    h('h3', { class: 'tab-subtitle' }, 'Rating over time'),
    chartBox,
    stats.element,
    h('h3', { class: 'tab-subtitle' }, 'Seats'),
    seatStats());
}

// Who sits next to you in ranked Online games (public.my_seat_stats): the player before you attacks
// you, you attack the player after you, and in a 4 player game the player opposite is your alliance
// partner. "Worst" and "best" compare the losses with the fair share (1 of n players per game; for
// the alliance, either of the two: 2 of 4).
const SEATS = [
  { id: 'before', title: 'Worst neighbour before you', list: 'Before you', hint: 'attacks you', pick: 'worst' },
  { id: 'after', title: 'Worst neighbour after you', list: 'After you', hint: 'you attack them', pick: 'worst' },
  { id: 'opposite', title: 'Best alliance partner', list: 'Opposite you', hint: 'your alliance partner in 4 player games', pick: 'best' },
];
const seatLost = (seat, r) => (seat.id === 'opposite' ? r.team_losses : r.losses);
const seatFair = (seat, r) => Number(seat.id === 'opposite' ? r.expected_team_losses : r.expected_losses);
// percentage points by which the losses in this seat exceed the fair share (like on Durak Ranked)
const seatEffect = (seat, r) => (100 * (seatLost(seat, r) - seatFair(seat, r))) / r.games;
const seatText = (seat, r) => (seat.id === 'opposite'
  ? `one of you lost ${r.team_losses} of ${r.games} · fair ${seatFair(seat, r).toFixed(1)}`
  : `you lost ${r.losses} of ${r.games} · fair ${seatFair(seat, r).toFixed(1)}`);

function seatStats() {
  const box = h('div', {}, loadingNote());
  (async () => {
    try {
      const rows = (await rpc('my_seat_stats', {})) ?? [];
      if (!rows.length) {
        box.replaceChildren(note('No ranked Online games with known seats yet.'));
        return;
      }
      const cards = SEATS.map((seat) => {
        // most (worst) or fewest (best) losses per game above the fair share, among players with enough games
        const sign = seat.pick === 'worst' ? 1 : -1;
        const top = rows.filter((r) => r.relation === seat.id && r.games >= MIN_SEAT_GAMES)
          .sort((a, b) => sign * (seatEffect(seat, b) - seatEffect(seat, a)) || b.games - a.games)[0];
        return h('li', { class: 'rating-card seat-card' },
          h('span', { class: 'muted small' }, seat.title),
          h('strong', {}, top ? top.username : '–'),
          h('small', { class: 'muted' }, top ? seatText(seat, top) : 'not enough games yet'));
      });
      const lists = SEATS.map((seat) => {
        const mine = rows.filter((r) => r.relation === seat.id);
        return mine.length ? h('div', {},
          h('h4', { class: 'seat-list-title' }, `${seat.list} (${seat.hint})`),
          h('ul', { class: 'seat-list' }, mine.map((r) => h('li', {},
            h('span', {}, r.username), h('span', { class: 'muted small' }, seatText(seat, r)))))) : null;
      });
      box.replaceChildren(
        h('ul', { class: 'rating-cards' }, cards),
        h('details', { class: 'seat-details' }, h('summary', {}, 'Everyone you sat next to'), lists),
        h('p', { class: 'muted small' }, `Ranked Online games only. A player needs ${MIN_SEAT_GAMES} games in a seat to be picked.`));
    } catch (error) {
      box.replaceChildren(errorNote(error));
    }
  })();
  return box;
}

/////////////////////////
// History
/////////////////////////

function resultText(game, me) {
  const losers = game.loser_ids.map((id, i) => (id === me ? 'you' : game.loser_names?.[i] ?? 'someone'));
  switch (game.state) {
    case 'confirmed': {
      const loser = losers[0] ?? 'someone';
      return `${loser.charAt(0).toUpperCase()}${loser.slice(1)} lost`;
    }
    case 'tied': return `Shared loss: ${losers.join(', ')}`;
    case 'void': return 'Reversed after a correction vote';
    case 'unresolved': return 'No result';
    default: return 'Waiting for a result';
  }
}

// openReplay(id): opens the replay of an online game (from app.js); the game server saves the
// recording of a ranked game under its game_ref
function historyItem(game, me, openReplay) {
  const counted = game.state === 'confirmed' || game.state === 'tied';
  const row = h('li', { class: 'history-row' },
    h('span', { class: 'history-main' },
      h('strong', {}, resultText(game, me)),
      h('small', { class: 'muted' },
        `${modeName(game.mode)} · ${game.player_count} players · ${formatDateTime(game.played_at)}`)),
    counted
      ? h('span', { class: 'history-elo' },
        h('strong', { class: deltaClass(game.delta) }, signed(game.delta)),
        h('small', { class: 'muted' }, formatRating(game.rating_after)))
      : h('span', { class: 'history-elo muted small' }, 'not rated'));
  // the button only when the recording is there (games from before the recordings were linked, or
  // older than the replays are kept, have none)
  const ref = game.game_ref ?? '';
  if ((game.mode === 'online' || game.mode === 'speedrun') && /^[0-9a-f]{32}$/.test(ref)) {
    fetch(`/replays/${ref}.json`, { method: 'HEAD' }).then((response) => {
      if (!response.ok) return;
      row.append(h('button', {
        type: 'button', class: 'btn btn-secondary btn-small history-watch',
        title: 'Watch the replay, with the game review', onclick: () => openReplay(ref),
      }, 'Watch'));
    }).catch(() => {});
  }
  return row;
}

export function historyTab({ openReplay }) {
  const me = currentUserId();
  const list = h('ol', { class: 'history-list' });
  const status = h('div', {}, loadingNote());
  const moreButton = h('button', { type: 'button', class: 'btn btn-secondary', hidden: true }, 'Show older games');
  let lastId = null;

  async function loadPage() {
    moreButton.disabled = true;
    try {
      const rows = await rpc('my_game_history', { p_before: lastId, p_limit: HISTORY_PAGE }) ?? [];
      list.append(...rows.map((g) => historyItem(g, me, openReplay)));
      if (rows.length) lastId = rows[rows.length - 1].game_id;
      moreButton.hidden = rows.length < HISTORY_PAGE;
      status.replaceChildren(list.children.length ? '' : note('No games yet. Play a ranked room to get your first one.'));
    } catch (error) {
      status.replaceChildren(errorNote(error));
    } finally {
      moreButton.disabled = false;
    }
  }
  moreButton.addEventListener('click', loadPage);

  loadPage();
  return h('section', { class: 'tab-page' },
    pageHead('History', 'Your games in every mode, newest first, with your rating change.'),
    list, status, moreButton);
}

/////////////////////////
// Friends
/////////////////////////

// toast: shows a short message (from app.js)
export function friendsTab({ toast, joinRoom }) {
  const me = currentUserId();
  const page = h('section', { class: 'tab-page' });
  const lists = h('div', {}, loadingNote());
  const standingsBox = h('div', {});
  const showStandings = latestOnly();
  const luckBox = h('div', {});
  const showLuck = latestOnly();
  let mode = 'total';
  let friendIds = [];
  let busy = false;

  // a change (request, accept, remove), then everything is loaded again
  async function act(change, done) {
    if (busy) return;
    busy = true;
    for (const b of page.querySelectorAll('button')) b.disabled = true;
    try {
      await change();
      if (done) toast(done);
    } catch (error) {
      toast(errorText(error));
    } finally {
      busy = false;
      await load();
    }
  }

  const nameInput = h('input', {
    id: 'friend-name', maxlength: 22, placeholder: 'username', autocomplete: 'off',
    autocapitalize: 'none', spellcheck: 'false',
  });
  const addForm = h('form', {
    class: 'friend-add',
    onsubmit: (event) => {
      event.preventDefault();
      const username = nameInput.value.trim();
      if (!/^[A-Za-z0-9_]{3,22}$/.test(username)) {
        toast('Enter their Durak Ranked username.');
        return;
      }
      act(() => rpc('send_friend_request', { p_username: username }), `Friend request sent to ${username}.`)
        .then(() => { nameInput.value = ''; });
    },
  },
  h('label', { for: 'friend-name' }, 'Add a friend by username'),
  h('div', { class: 'friend-add-row' }, nameInput, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Send request')));

  const loadStandings = () => showStandings(standingsBox, async () => {
    const rows = await select('ratings',
      `select=user_id,rating,games,losses&user_id=in.(${idList([me, ...friendIds])})&mode=eq.${mode}`
      + `&games=gte.${MIN_FRIEND_GAMES}&order=rating.desc`) ?? [];
    if (!rows.length) return note(`Nobody here has played ${MIN_FRIEND_GAMES} ${modeName(mode)} games yet.`);
    return standings(rows, await usernames(rows.map((r) => r.user_id)), me, MIN_RANKED_GAMES, { toast, onChange: load });
  });

  // a friend's status (online, in a room, playing), updated in place when it changes
  function statusOf(id) {
    return h('span', { class: 'friend-status', 'data-user': id });
  }
  // in a room: a button to join them (to watch, while they play), updated in place like the status
  function joinOf(id) {
    return h('span', { class: 'friend-join', 'data-user': id });
  }
  function showStatuses() {
    for (const el of lists.querySelectorAll('.friend-join')) {
      const room = joinRoom ? roomOf(el.dataset.user) : undefined;
      const busy = presenceOf(el.dataset.user) !== 'room';
      el.replaceChildren(...(room ? [h('button', {
        type: 'button', class: 'btn btn-small btn-primary',
        title: busy ? 'Watch their game, then play the next one' : 'Join their room',
        onclick: () => joinRoom(room),
      }, busy ? 'Watch' : 'Join')] : []));
    }
    for (const el of lists.querySelectorAll('.friend-status')) {
      const status = presenceOf(el.dataset.user);
      el.className = `friend-status${status ? ` presence presence-${status}` : ''}`;
      el.replaceChildren(...(status
        ? [h('span', { class: 'presence-dot', 'aria-hidden': 'true' }), PRESENCE_TEXT[status]]
        : ['friend']));
      // online friends first
      const row = el.closest('li');
      if (row) row.classList.toggle('friend-online', Boolean(status));
    }
  }
  const stopStatuses = onPresence(() => {
    if (!page.isConnected) { stopStatuses(); return; }
    showStatuses();
  });

  function personRow(id, name, detail, ...buttons) {
    return h('li', { class: 'player-row' },
      h('span', { class: 'friend-text' }, h('strong', {}, playerName(id, name, { toast, onChange: load })),
        h('small', { class: 'muted' }, detail)),
      buttons);
  }

  async function load() {
    try {
      const rows = (await select('friendships', 'select=user_a,user_b,status,requested_by')) ?? [];
      const people = rows.map((f) => ({
        id: f.user_a === me ? f.user_b : f.user_a,
        status: f.status,
        mine: f.requested_by === me,
      }));
      const names = await usernames(people.map((p) => p.id));
      const name = (id) => names.get(id) ?? 'Player';
      const incoming = people.filter((p) => p.status === 'pending' && !p.mine);
      const sent = people.filter((p) => p.status === 'pending' && p.mine);
      const friends = people.filter((p) => p.status === 'accepted')
        .sort((a, b) => name(a.id).localeCompare(name(b.id)));
      friendIds = friends.map((p) => p.id);
      shareFriends(friendIds); // a new or removed friend: the server learns it right away

      const button = (label, cls, onclick) => h('button', { type: 'button', class: `btn btn-small ${cls}`, onclick }, label);
      lists.replaceChildren(...[
        incoming.length ? h('h3', { class: 'tab-subtitle' }, 'Requests') : null,
        incoming.length ? h('ul', { class: 'player-list' }, incoming.map((p) => personRow(p.id, name(p.id), 'wants to be friends',
          button('Accept', 'btn-primary', () => act(() => rpc('respond_friend_request', { p_user: p.id, p_accept: true }),
            `You and ${name(p.id)} are friends now.`)),
          button('Decline', 'btn-ghost', () => act(() => rpc('respond_friend_request', { p_user: p.id, p_accept: false })))))) : null,
        h('h3', { class: 'tab-subtitle' }, 'Your friends'),
        friends.length
          ? h('ul', { class: 'player-list friend-list' }, friends.map((p) => personRow(p.id, name(p.id), statusOf(p.id),
            joinOf(p.id),
            button('Remove', 'btn-ghost', () => {
              if (confirm(`Remove ${name(p.id)} from your friends?`)) act(() => rpc('remove_friend', { p_user: p.id }));
            }))))
          : note('No friends yet. Send a request by username.'),
        sent.length ? h('h3', { class: 'tab-subtitle' }, 'Waiting for them') : null,
        sent.length ? h('ul', { class: 'player-list' }, sent.map((p) => personRow(p.id, name(p.id), 'request sent',
          button('Cancel', 'btn-ghost', () => act(() => rpc('remove_friend', { p_user: p.id })))))) : null,
      ].filter(Boolean)); // replaceChildren would show null as the text "null"
    } catch (error) {
      lists.replaceChildren(errorNote(error));
    }
    for (const b of page.querySelectorAll('button')) b.disabled = false;
    showStatuses();
    loadStandings();
    showLuck(luckBox, async () => luckRanking((await rpc('friends_luck', {})) ?? [], me, { toast, onChange: load }));
  }

  load();
  page.append(
    pageHead('Friends', 'The same friends as on Durak Ranked.'),
    addForm,
    lists,
    h('h3', { class: 'tab-subtitle' }, 'You and your friends'),
    modeChips(mode, (picked) => { mode = picked; loadStandings(); }),
    standingsBox,
    h('h3', { class: 'tab-subtitle' }, 'Luck ranking'),
    luckBox);
  return page;
}

/////////////////////////
// friends for the room, and the player sheet
/////////////////////////

// your friendships: other user id -> 'friend' | 'sent' | 'incoming'
async function relations() {
  const me = currentUserId();
  const rows = (await select('friendships', 'select=user_a,user_b,status,requested_by')) ?? [];
  return new Map(rows.map((f) => [
    f.user_a === me ? f.user_b : f.user_a,
    f.status === 'accepted' ? 'friend' : f.requested_by === me ? 'sent' : 'incoming',
  ]));
}

/** Your friends as [{ id, name }], sorted by name (for inviting them into a room). */
export async function loadFriends() {
  const friendIds = [...(await relations())].filter(([, rel]) => rel === 'friend').map(([id]) => id);
  const names = await usernames(friendIds);
  return friendIds.map((id) => ({ id, name: names.get(id) ?? 'Player' }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** True if the given user is your friend (checked with your own sign-in, used for room invites). */
export async function isFriend(userId) {
  if (!UUID.test(userId)) return false;
  return (await relations()).get(userId) === 'friend';
}

const FRIEND_RECENT = 4;

// a friend's ratings, chart and last games (like FriendStats on Durak Ranked)
function friendStats(id, name) {
  const me = currentUserId();
  const ratingsBox = h('div', {}, loadingNote());
  const chartBox = h('div', {});
  const recentBox = h('div', {}, loadingNote());
  const duelBox = h('div', {});
  const showChart = latestOnly();
  const showDuel = latestOnly();
  let mode = 'total';

  const loadChart = () => showChart(chartBox, async () =>
    ratingChart(await rpc('friend_rating_history', { p_user: id, p_mode: mode }) ?? [], modeName(mode),
      `${name} has no rated ${modeName(mode)} games yet.`));
  const loadDuel = () => showDuel(duelBox, async () =>
    duelView((await rpc('duel_stats', { p_friend: id, p_mode: mode }))?.[0], name, mode));

  (async () => {
    try {
      const rows = (await select('ratings', `select=mode,rating,games,losses&user_id=eq.${id}`)) ?? [];
      const byMode = new Map(rows.map((r) => [r.mode, r]));
      ratingsBox.replaceChildren(h('ul', { class: 'rating-cards stat-grid-two' }, RATING_MODES.map((m) => {
        const r = byMode.get(m.id);
        return h('li', { class: 'rating-card' },
          h('span', { class: 'muted small' }, m.name),
          h('strong', {}, r ? formatRating(r.rating) : '1,200'),
          h('small', { class: 'muted' }, r && r.games ? `${r.games} games · ${winRate(r.games, r.losses)} won` : 'no games yet'));
      })));
    } catch (error) {
      ratingsBox.replaceChildren(errorNote(error));
    }
  })();
  (async () => {
    try {
      const games = (await rpc('friend_game_history', { p_user: id, p_limit: FRIEND_RECENT })) ?? [];
      recentBox.replaceChildren(games.length
        ? h('ol', { class: 'history-list' }, games.map((g) => historyItem(g, me)))
        : note(`${name} has no games yet.`));
    } catch (error) {
      recentBox.replaceChildren(errorNote(error));
    }
  })();
  loadChart();
  loadDuel();

  return h('div', { class: 'tab-page' },
    ratingsBox,
    modeChips(mode, (picked) => { mode = picked; loadChart(); loadDuel(); }),
    h('h3', { class: 'tab-subtitle' }, 'Rating over time'),
    chartBox,
    h('h3', { class: 'tab-subtitle' }, `You against ${name}`),
    duelBox,
    h('h3', { class: 'tab-subtitle' }, 'Last games'),
    recentBox);
}

// One sheet at a time. ctx: { toast, onChange } (onChange reloads the page behind, after a friend request)
let openSheet = null;

export function openPlayerSheet(id, name, ctx = {}) {
  if (!UUID.test(id)) return;
  openSheet?.close();
  const body = h('div', { class: 'sheet-body' }, loadingNote());
  const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'aria-label': 'Close' }, 'Close');
  const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'sheet-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'sheet-title' }, name), closeButton),
    body);
  closeButton.addEventListener('click', () => dialog.close());
  // a click on the dark backdrop (outside the sheet) closes it
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => {
    dialog.remove();
    if (openSheet === dialog) openSheet = null;
  });
  document.body.append(dialog);
  dialog.showModal();
  openSheet = dialog;

  async function act(change, done) {
    for (const b of body.querySelectorAll('button')) b.disabled = true;
    try {
      await change();
      if (done) ctx.toast?.(done);
      ctx.onChange?.();
    } catch (error) {
      ctx.toast?.(errorText(error));
    }
    await fill();
  }

  async function fill() {
    try {
      const rel = (await relations()).get(id) ?? 'none';
      if (rel === 'friend') {
        body.replaceChildren(h('p', { class: 'muted small' }, `${name} is your friend.`), friendStats(id, name));
      } else if (rel === 'sent') {
        body.replaceChildren(note(`You asked ${name} to be friends. Waiting for them to accept.`));
      } else if (rel === 'incoming') {
        body.replaceChildren(
          h('p', {}, `${name} wants to be your friend.`),
          h('button', {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => act(() => rpc('respond_friend_request', { p_user: id, p_accept: true }),
              `You and ${name} are friends now.`),
          }, 'Accept'));
      } else {
        body.replaceChildren(
          h('p', { class: 'muted' }, `Friends can see each other's rating charts and games.`),
          h('button', {
            type: 'button',
            class: 'btn btn-primary',
            onclick: () => act(() => rpc('send_friend_request', { p_username: name }), `Friend request sent to ${name}.`),
          }, `Add ${name} as a friend`));
      }
    } catch (error) {
      body.replaceChildren(errorNote(error));
    }
  }
  fill();
}
