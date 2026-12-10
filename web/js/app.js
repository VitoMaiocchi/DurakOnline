import { Connection } from './connection.js';
import {
  MessageType, GameState, ClientAction, RoomEdit, SLOT_COUNT,
  cardImage, trumpImage, cardLabel, suitLabel, cardSuit, cardRank,
  outgoing, numberKeyedMap,
} from './protocol.js';
import {
  readTheme, applyTheme, loadThemes, onThemeChange, themeAsset, t,
} from './theme.js';
import { installSettingsButton, settingsButton } from './settings.js';
import { markScreen } from './screen-marks.js';
import { durakPoster, prepareDurakPoster, resetPoster, onPosterChange } from './end-poster.js';
import { h } from './dom.js';
import { replayView, loadReplay, recentReplays, rememberReplay, validReplayId, checkReplay, short } from './replay.js';
import { analysisPanel, cachedDraw, rememberDraw, LUCK_ROLLOUTS } from './replay-analysis.js';
import { drawLuck } from './analysis.js';
import { factsOf } from './fun-facts.js';
import { rankingsTab, profileTab, friendsTab, historyTab, loadFriends, isFriend, openPlayerSheet } from './tabs.js';
import { arenaTab, receiveBotList } from './arena-tab.js';
import { initPresence, shareFriends, clearPresence, receivePresence, presenceOf, onPresence, onFriendsChanged, PRESENCE_TEXT } from './presence.js';
import {
  loadAccountConfig, accountsAvailable, signupUrl, hasStoredSession,
  signIn, signOut, freshAccessToken, forgetSession,
  rankedSite, startRankedSignIn, takeRankedSignInCode, signInWithCode,
} from './accounts.js';

// Security note: everything that comes from other players (names) is inserted with
// text nodes only (see h() in dom.js). Never use innerHTML in this file.

/////////////////////////
// state
/////////////////////////

const state = {
  status: 'connecting',      // connection status
  myId: 0,
  screen: 'login',           // login | lobby | game | gameover | durak
  tab: 'play',               // on the login screen: play | history | rankings | friends | profile
  joining: false,            // waiting for the server to accept create/join
  room: '',
  rankedRoom: false,         // ranked rooms: Durak Ranked accounts only
  openRoom: false,           // open rooms are listed on everybody's home screen
  // open rooms anyone can join, shown on the Play tab: [{ code, ranked, players: [names] }] (null = not loaded)
  openRooms: null,
  maxPlayers: 8,
  // chat: the last message of every player, shown as a speech bubble: id -> { text, at, until }
  bubbles: new Map(),
  // every chat message since joining the room, for the chat panel: [{ player, name, text, at }]
  chatLog: [],
  chatOpen: false,
  chatUnread: 0,
  lastReplay: '',            // recording of the game that just ended (see replay.js)
  replayView: null,          // the replay being watched, shown instead of the screen
  // "X pressed done": shown as a short mark on the player's seat instead of a notice: id -> time
  doneMarks: new Map(),
  players: new Map(),        // id -> name
  accounts: new Set(),       // ids of players signed in with a Durak Ranked account
  bots: new Set(),           // ids of players that are bots of the server
  watchers: new Set(),       // joined during the running game: they watch it and play the next one
  openHands: new Map(),      // id -> cards: every hand, only sent to watchers and players who are out
  shownHands: new Set(),     // ranked: players who show their hand to watchers (casual: everybody does)
  // the live analysis of the running game, for watchers and players who are out (see receiveLive):
  // { raw (the recording so far, as sent), replay (as replay.js reads it), panel, open, paused, viewing }
  live: null,
  liveNoticeShown: false,    // players: "people watching can see every hand…" was shown in this game
  streaks: {},               // id -> games in a row in this room: positive = without losing, negative = lost
  // the fun facts of the game that just ended (see startFacts): { id, raw, dealLuck, watcher, worker, seen, shown }
  facts: null,
  ready: new Set(),
  offline: new Set(),
  durak: 0,
  durakName: '',
  // game
  hand: [],
  middle: new Map(),         // slot (0..11) -> card
  // the cards of the round that just ended, still shown for a moment so they can be counted:
  // { middle: slot -> card, beaten: true if they are out, false if the defender picked them up }
  lastTable: null,
  drawPile: 0,
  trumpCard: 0,
  trumpSuit: 0,
  cardCounts: new Map(),     // id -> cards in hand
  defender: 0,
  attackers: [],
  idle: [],
  actions: { ok: false, pick_up: false, pass_on: false },
  selected: new Set(),
  sortByRank: false,
  // invites from friends into their rooms: [{ room, ranked, fromName, at }] (shown on the home screen)
  invites: [],
  // your Durak Ranked friends, for inviting them in the lobby (loaded once per room)
  friends: { list: null, loading: false, error: '', invited: new Map() },
  // Durak Ranked account of this session (as confirmed by the game server)
  account: { available: false, signedIn: false, username: '', busy: false, autoTriedFor: 0 },
};

const NAME_KEY = 'durak.name';
const OPEN_ROOM_KEY = 'durak.openRoom';
const SORT_KEY = 'durak.sortByRank';
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
};
state.sortByRank = storage.get(SORT_KEY) === '1';

// the skins of the original desktop client
const AVATARS = {
  danil: 'player.png',
  thomas: 'clown.png',
  vito: 'chad.jpg',
  eric: 'zauberlehrling.png',
  kingthomas: 'königthomas.jpg',
  noah: 'hund.png',
  lennard: 'lennardjones.jpeg',
  clemens: 'clemo.jpeg',
};

function avatarFor(name) {
  const key = (name ?? '').toLowerCase();
  const file = AVATARS[key];
  if (file) return `/assets/skins/${encodeURIComponent(file)}`;
  return themeAsset('avatars', key, '/assets/skins/durak.png'); // a design can bring its own default avatar
}

function nameOf(id) {
  return state.players.get(id) ?? 'Someone';
}

/////////////////////////
// connection
/////////////////////////

const connection = new Connection({
  onStatus(status) {
    const was = state.status;
    state.status = status;
    if (status !== 'online') state.joining = false;
    connectionChanged(was, status);
    render();
  },
  onSession({ clientId, resumed }) {
    state.myId = clientId;
    if (!resumed) {
      // a new session on the server: it does not know our account (yet)
      state.account.signedIn = false;
      state.account.busy = false;
      if (state.screen !== 'login') {
        // the server forgot us (restart or we were away longer than the grace period)
        resetToLogin();
        toast('Your connection was lost for too long. Please join again.');
      }
      autoSignIn();
    }
    // resumed sessions get an AUTH_UPDATE from the server
    render();
    requestRoomList();
  },
  onMessage: handleMessage,
});

function send(text) {
  if (!connection.send(text)) toast('Not connected right now, please wait a moment.');
}
initPresence((text) => connection.send(text));
onPresence(() => render());
onPosterChange(() => render()); // the Durak's rating for a wanted poster has arrived
const forgetFriends = () => { state.friends = { list: null, loading: false, error: '', invited: new Map() }; };
onFriendsChanged(() => { forgetFriends(); render(); }); // loaded again with the new names

function resetToLogin() {
  Object.assign(state, {
    screen: 'login', tab: 'play', joining: false, room: '', rankedRoom: false, openRoom: false, players: new Map(), ready: new Set(),
    offline: new Set(), durak: 0, durakName: '', accounts: new Set(), bots: new Set(), watchers: new Set(), openHands: new Map(), shownHands: new Set(), lastReplay: '',
    friends: { list: null, loading: false, error: '', invited: new Map() },
    bubbles: new Map(),
    chatLog: [],
    chatOpen: false,
    chatUnread: 0,
    doneMarks: new Map(),
    gameEnding: null,
  });
  chatLogList.replaceChildren();
  clearTimeout(gameEndTimer);
  resetGame();
  setRoomInUrl('');
  requestRoomList();
}

// the Play tab shows the open rooms: ask the server for them now and then while it is visible
const ROOM_LIST_INTERVAL_MS = 4000;

// how long the table stays visible after the last move, before the game over screen
const GAME_END_PAUSE_MS = 4500; // as long as the last table stays (TABLE_LINGER_MS)
let gameEndTimer = null;
function requestRoomList() {
  if (state.screen !== 'login' || state.tab !== 'play' || state.status !== 'online') return;
  if (document.visibilityState !== 'visible') return;
  connection.send(outgoing.roomList());
}
setInterval(requestRoomList, ROOM_LIST_INTERVAL_MS);
document.addEventListener('visibilitychange', requestRoomList);

function resetGame() {
  closeLive();
  stopFacts();
  state.liveNoticeShown = false;
  Object.assign(state, {
    hand: [], middle: new Map(), drawPile: 0, cardCounts: new Map(), defender: 0,
    attackers: [], idle: [], actions: { ok: false, pick_up: false, pass_on: false },
    selected: new Set(), lastTable: null,
  });
  resetPoster();
  clearTimeout(lastTableTimer);
}

// The server clears the table as soon as a round ends (also when the last card was beaten and nobody
// has to press Done), which made the cards impossible to count: they stay for a moment, faded.
const TABLE_LINGER_MS = 4500;
let lastTableTimer = null;
function keepLastTable(middle) {
  let beaten = true;
  for (let slot = 0; slot < SLOT_COUNT; slot++) {
    if (middle.has(slot) && !middle.has(slot + SLOT_COUNT)) beaten = false;
  }
  state.lastTable = { middle, beaten };
  clearTimeout(lastTableTimer);
  lastTableTimer = setTimeout(() => {
    state.lastTable = null;
    render();
  }, TABLE_LINGER_MS);
}

function setRoomInUrl(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

/////////////////////////
// Durak Ranked accounts
/////////////////////////

// sends our access token to the game server, which checks it with Durak Ranked
async function authenticate() {
  state.account.busy = true;
  render();
  let token = null;
  try {
    token = await freshAccessToken();
  } catch {
    toast('Could not reach Durak Ranked. You can still play as a guest.');
  }
  if (!token) {
    state.account.busy = false;
    render();
    return;
  }
  if (!connection.send(outgoing.auth(token))) {
    state.account.busy = false; // not connected: autoSignIn runs again on the next session
    render();
  }
}

// "Sign in with Durak Ranked" (see accounts.js): off to the Durak Ranked website and back
function goSignInAtRanked() {
  try {
    startRankedSignIn();
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Sign-in failed.');
    loginView?.openSignIn();
  }
}

// back from Durak Ranked with a one-time sign-in code: exchange it for our own sign-in
async function finishRankedSignIn(returned) {
  if (returned.error) {
    toast(returned.error);
    return;
  }
  state.account.busy = true;
  render();
  try {
    await signInWithCode(returned.code);
    state.account.busy = false;
    autoSignIn(); // continues as with a saved sign-in (now, or once connected)
  } catch (error) {
    state.account.busy = false;
    toast(error instanceof Error ? error.message : 'Sign-in failed.');
  }
  render();
}

// Coming from Durak Ranked's "Online" button (?ranked=1) and not signed in here: sign in there
// automatically (Durak Ranked sends the player straight back). Once per tab, so it never loops.
const AUTO_RANKED_KEY = 'durak.rankedAutoSignIn';
function autoSignInFromRanked() {
  if (new URLSearchParams(location.search).get('ranked') !== '1' || hasStoredSession() || !rankedSite()) return;
  try {
    if (sessionStorage.getItem(AUTO_RANKED_KEY)) return;
    sessionStorage.setItem(AUTO_RANKED_KEY, '1');
  } catch {
    return;
  }
  goSignInAtRanked();
}

// a saved sign-in is reused automatically, once per server session
function autoSignIn() {
  const account = state.account;
  if (!account.available || account.signedIn || account.busy || state.status !== 'online') return;
  if (state.screen !== 'login' || !hasStoredSession() || account.autoTriedFor === state.myId) return;
  account.autoTriedFor = state.myId;
  authenticate();
}

/////////////////////////
// incoming messages
/////////////////////////

function handleMessage({ message_type: type, content: c }) {
  switch (type) {
    case MessageType.SEND_POPUP: {
      if (typeof c.error !== 'string') break;
      state.joining = false;
      // "X pressed done." would cover the cards on a phone: mark the seat instead
      const done = state.screen === 'game' && /^(.+) pressed done\.$/.exec(c.error);
      const doneId = done && [...state.players].find(([, name]) => name === done[1])?.[0];
      if (doneId) {
        state.doneMarks.set(doneId, Date.now());
        setTimeout(render, DONE_MARK_MS + 50);
        break;
      }
      toast(c.error);
      break;
    }

    case MessageType.ROOM_UPDATE:
      if (typeof c.code === 'string') {
        state.room = c.code;
        setRoomInUrl(c.code);
      }
      state.rankedRoom = c.ranked === true;
      state.openRoom = c.open === true;
      break;

    case MessageType.CHAT_NOTIFY: {
      if (typeof c.text !== 'string' || !state.players.has(c.player)) return;
      const now = Date.now();
      const ms = Math.min(BUBBLE_MAX_MS, BUBBLE_MIN_MS + c.text.length * BUBBLE_MS_PER_CHAR);
      const text = c.text.slice(0, CHAT_MAX_CHARS);
      state.bubbles.set(c.player, { text, at: now, until: now + ms });
      setTimeout(placeBubbles, ms + 50);
      placeBubbles();
      addToChatLog(c.player, text, now);
      return; // only the bubbles change, the screen stays as it is
    }

    case MessageType.ROOM_LIST_UPDATE:
      if (!Array.isArray(c.rooms)) break;
      state.openRooms = c.rooms.filter((r) => r && typeof r.code === 'string' && ROOM_CODE.test(r.code) && Array.isArray(r.players));
      if (typeof c.max_players === 'number') state.maxPlayers = c.max_players;
      break;

    case MessageType.AUTH_UPDATE:
      state.account.busy = false;
      state.account.signedIn = c.signed_in === true;
      state.account.username = typeof c.username === 'string' ? c.username : '';
      if (typeof c.error === 'string' && c.error) {
        toast(c.error);
        if (c.error.includes('no longer valid')) forgetSession();
      }
      if (!state.account.signedIn) autoSignIn();
      // friends online: tell the server who our friends are (or that nobody is shown any more)
      if (state.account.signedIn) shareFriends();
      else { clearPresence(); forgetFriends(); }
      break;

    case MessageType.PRESENCE_UPDATE:
      receivePresence(c); // listeners redraw (see onPresence below)
      return;

    case MessageType.GAME_STATE_UPDATE: {
      const screens = {
        [GameState.LOBBY]: 'lobby',
        [GameState.GAME]: 'game',
        [GameState.GAME_OVER]: 'gameover',
        [GameState.DURAK_SCREEN]: 'durak',
      };
      const next = screens[c.state];
      if (!next) break;
      if (next !== 'game') closeLive(); // keeps what it computed for the replay
      // the fun facts of the game that just ended: the players' end screen, the watchers' lobby
      // (only people who watched the game get the lobby with a replay id: the server has already taken
      // them off the watchers when it comes, so that can not be asked here)
      if ((next === 'gameover' || next === 'durak') && validReplayId(c.replay)) startFacts(c.replay, false);
      if (next === 'lobby' && validReplayId(c.replay)) startFacts(c.replay, true); // also keeps it in their recent games
      if (next === 'game') state.lastReplay = '';
      if ((next === 'gameover' || next === 'durak') && validReplayId(c.replay) && c.replay !== state.lastReplay) {
        state.lastReplay = c.replay;
        rememberReplay({
          id: c.replay, at: Date.now(), me: state.myId, ranked: state.rankedRoom,
          players: [...state.players.keys()].sort((a, b) => a - b).map((id) => (id === state.myId ? 'You' : nameOf(id))),
          durak: next === 'durak' ? 'You' : (state.durakName || (state.durak ? nameOf(state.durak) : '')),
        });
      }
      if (next === 'gameover' || next === 'durak') prepareDurakPoster(...durakPosterArgs()); // before the end screen
      clearTimeout(gameEndTimer);
      state.gameEnding = null;
      // the game just ended: leave the last cards on the table for a moment before the end screen
      if (state.screen === 'game' && (next === 'gameover' || next === 'durak')) {
        state.gameEnding = next;
        state.actions = { ok: false, pick_up: false, pass_on: false }; // nothing to do any more
        gameEndTimer = setTimeout(() => {
          if (!state.gameEnding) return;
          state.screen = state.gameEnding;
          state.gameEnding = null;
          render();
        }, GAME_END_PAUSE_MS);
        break;
      }
      if (next === 'game' && state.screen !== 'game') resetGame();
      state.screen = next;
      state.joining = false;
      break;
    }

    case MessageType.PLAYER_UPDATE:
      state.players = numberKeyedMap(c.player_names);
      state.durak = c.durak ?? 0;
      state.durakName = typeof c.durak_name === 'string' ? c.durak_name : '';
      state.accounts = new Set(Array.isArray(c.accounts) ? c.accounts : []);
      state.bots = new Set(Array.isArray(c.bots) ? c.bots : []);
      state.watchers = new Set(Array.isArray(c.watchers) ? c.watchers : []);
      state.shownHands = new Set(Array.isArray(c.shown_hands) ? c.shown_hands : []);
      state.streaks = c.streaks && typeof c.streaks === 'object' ? c.streaks : {};
      // somebody watching (or out) now sees every hand and the live analysis: tell the players, once a game
      if (c.live_analysis === true && !state.liveNoticeShown && stillPlaying()) {
        state.liveNoticeShown = true;
        toast('People watching can see all hands and a live analysis of this game.');
      }
      break;

    case MessageType.LIVE_ANALYSIS_UPDATE:
      receiveLive(c);
      break;

    case MessageType.READY_UPDATE:
      state.ready = new Set(c.players ?? []);
      break;

    case MessageType.CONNECTION_UPDATE:
      state.offline = new Set(c.offline ?? []);
      break;

    case MessageType.CARD_UPDATE:
      state.hand = Array.isArray(c.hand) ? c.hand : [];
      {
        const middle = numberKeyedMap(c.middle_cards);
        if (middle.size === 0 && state.middle.size > 0) keepLastTable(state.middle);
        else if (middle.size > 0 && state.lastTable) {
          clearTimeout(lastTableTimer);
          state.lastTable = null;
        }
        state.middle = middle;
      }
      state.drawPile = c.draw_pile_cards ?? 0;
      state.trumpCard = c.trump_card ?? 0;
      state.trumpSuit = c.trump_suit ?? 0;
      state.cardCounts = numberKeyedMap(c.opponent_cards);
      state.openHands = new Map(Object.entries(c.hands && typeof c.hands === 'object' ? c.hands : {})
        .filter(([id, cards]) => /^\d+$/.test(id) && Array.isArray(cards))
        .map(([id, cards]) => [Number(id), cards.filter((card) => Number.isInteger(card))]));
      // drop selected cards that are no longer in the hand
      state.selected = new Set([...state.selected].filter((card) => state.hand.includes(card)));
      break;

    case MessageType.BATTLE_STATE_UPDATE:
      state.defender = c.defender ?? 0;
      state.attackers = c.attackers ?? [];
      state.idle = c.idle ?? [];
      break;

    case MessageType.INVITE_NOTIFY:
      receiveInvite(c);
      return; // renders itself once the friendship is checked

    case MessageType.BOT_LIST_UPDATE:
      receiveBotList(c);
      return; // the Bots tab draws itself

    case MessageType.AVAILABLE_ACTION_UPDATE:
      state.actions = { ok: !!c.ok, pick_up: !!c.pick_up, pass_on: !!c.pass_on };
      break;

    default:
      return; // unknown message: ignore
  }
  render();
}

/////////////////////////
// invites from friends
/////////////////////////

const INVITE_MAX_AGE_MS = 10 * 60 * 1000;
const ROOM_CODE = /^[A-Z2-9]{6}$/;

// The server sends invites from any signed-in player; we only show those from real friends,
// checked with our own Durak Ranked sign-in.
async function receiveInvite(c) {
  if (state.screen !== 'login' || !state.account.signedIn) return;
  if (typeof c.room !== 'string' || !ROOM_CODE.test(c.room) || typeof c.from_name !== 'string') return;
  try {
    if (!(await isFriend(String(c.from_user_id)))) return;
  } catch {
    return; // could not check: better no invite than one from a stranger
  }
  const now = Date.now();
  state.invites = state.invites.filter((i) => i.room !== c.room && now - i.at < INVITE_MAX_AGE_MS);
  state.invites.unshift({ room: c.room, ranked: c.ranked === true, fromName: c.from_name.slice(0, 22), at: now });
  state.invites.length = Math.min(state.invites.length, 3);
  toast(`${c.from_name} invites you to their room.`);
  render();
}

function joinInvite(invite) {
  state.invites = state.invites.filter((i) => i !== invite);
  state.joining = true;
  send(outgoing.connect(state.account.username, invite.room, false));
  render();
}

function inviteCards() {
  const now = Date.now();
  state.invites = state.invites.filter((i) => now - i.at < INVITE_MAX_AGE_MS);
  if (!state.invites.length || !state.account.signedIn) return null;
  return h('section', { class: 'invites', 'aria-label': 'Invites' }, state.invites.map((invite) =>
    h('div', { class: 'invite-card' },
      h('span', { class: 'invite-text' },
        h('strong', {}, invite.fromName),
        ` invites you to a ${invite.ranked ? 'ranked' : 'casual'} room`),
      h('button', {
        type: 'button', class: 'btn btn-primary btn-small', disabled: state.joining || state.status !== 'online',
        onclick: () => joinInvite(invite),
      }, 'Join'),
      h('button', {
        type: 'button', class: 'btn btn-ghost btn-small',
        onclick: () => { state.invites = state.invites.filter((i) => i !== invite); render(); },
      }, 'Not now'))));
}

// a friend's status: a green dot and "online", "in a room", "watching a game" or "playing" (nothing when offline)
function presenceTag(userId) {
  const status = presenceOf(userId);
  if (!status) return null;
  return h('span', { class: `presence presence-${status}` }, h('span', { class: 'presence-dot', 'aria-hidden': 'true' }), PRESENCE_TEXT[status]);
}

// lobby: your friends with an Invite button
const INVITE_AGAIN_MS = 30 * 1000;

async function loadLobbyFriends() {
  const friends = state.friends;
  friends.loading = true;
  friends.error = '';
  try {
    friends.list = await loadFriends();
  } catch (error) {
    friends.error = error instanceof Error ? error.message : 'Could not load your friends.';
  }
  friends.loading = false;
  render();
}

function lobbyFriends() {
  if (!state.account.available || !state.account.signedIn) return null;
  const friends = state.friends;
  if (!friends.list && !friends.loading && !friends.error) loadLobbyFriends();

  let content;
  if (friends.error) content = h('p', { class: 'muted small' }, friends.error);
  else if (!friends.list) content = h('p', { class: 'muted small' }, 'Loading your friends…');
  else if (!friends.list.length) {
    content = h('p', { class: 'muted small' }, 'No Durak Ranked friends yet. Add them in the Friends tab, or send the invite link.');
  } else {
    const inRoom = new Set(state.players.values());
    const now = Date.now();
    const order = { playing: 1, watching: 1, room: 1, online: 0 };
    const sorted = [...friends.list].sort((a, b) => (order[presenceOf(a.id)] ?? 2) - (order[presenceOf(b.id)] ?? 2));
    content = h('ul', { class: 'player-list friend-invites' }, sorted.map((friend) => {
      const here = inRoom.has(friend.name); // signed-in players play under their Durak Ranked username
      const invitedAt = friends.invited.get(friend.id) ?? 0;
      const justInvited = now - invitedAt < INVITE_AGAIN_MS;
      return h('li', { class: 'player-row' },
        avatar(friend.name, 'avatar-small'),
        h('span', { class: 'player-name' },
          h('button', { type: 'button', class: 'name-link', onclick: () => openPlayerSheet(friend.id, friend.name, { toast }) },
            friend.name)),
        here ? null : presenceTag(friend.id),
        here
          ? h('span', { class: 'tag tag-ok' }, 'in the room')
          : h('button', {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            disabled: justInvited || state.status !== 'online',
            onclick: () => {
              friends.invited.set(friend.id, Date.now());
              send(outgoing.invite(friend.id));
              setTimeout(render, INVITE_AGAIN_MS + 50);
              render();
            },
          }, justInvited ? 'Invited ✓' : 'Invite'));
    }));
  }
  return h('section', { class: 'lobby-friends', 'aria-labelledby': 'lobby-friends-title' },
    h('h2', { id: 'lobby-friends-title', class: 'tab-subtitle' }, 'Invite your friends'),
    content);
}

/////////////////////////
// dom helpers
/////////////////////////

function toast(text) {
  const box = document.getElementById('toasts');
  const item = h('div', { class: 'toast' }, text);
  box.append(item);
  while (box.children.length > (PHONE.matches ? 2 : 4)) box.firstChild.remove();
  setTimeout(() => item.classList.add('toast-out'), 3200);
  setTimeout(() => item.remove(), 3600);
}

function logo() {
  // classic shows the big ДУРАК of the desktop client, the Durak Ranked themes their card mark
  return h('h1', { class: 'logo' },
    h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, '♠'),
    h('span', { class: 'logo-classic' }, 'ДУРАК'),
    h('span', { class: 'logo-ranked' }, 'Durak Online'));
}

// ---- the rules of the game, as the server plays them (Server/src/battle.cpp, game.cpp, card_manager.cpp) ----
function openRules() {
  const section = (title, ...items) => h('section', {},
    h('h3', {}, title),
    h('ul', {}, items.map((item) => h('li', {}, item))));
  const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, 'Close');
  const dialog = h('dialog', { class: 'sheet rules-sheet', 'aria-labelledby': 'rules-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'rules-title' }, 'Rules'), closeButton),
    h('div', { class: 'sheet-body rules-body' },
      h('p', {}, 'Get rid of all your cards. There is no winner, only one loser: the last player still holding cards is the ',
        h('strong', {}, 'Durak'), ' (the fool).'),
      section('Setup',
        '3 to 8 players, one deck of 52 cards (2 up to Ace).',
        'Everyone gets 6 cards. The last card of the deck is turned face up: its suit is trump for the whole game.',
        'The player with the lowest trump (a random player if nobody has one) starts the first attack, on the next player in turn order.',
        'Rematch with exactly the same players in the same room: the player after the last Durak starts instead. '
          + 'If someone joins or leaves, or the last game was a draw, the lowest trump starts again.',
        'Play goes counter-clockwise: the row of players at the top of the table shows the order.'),
      section('Attacking',
        'The attacker opens with any card, or several cards of the same rank.',
        'After that, the attacker and the co-attacker (the player after the defender) can throw in more cards, '
          + 'but only of a rank that is already on the table.',
        'At most 6 attacking cards per round (5 in the very first round), and never more than the defender holds.'),
      section('Defending',
        'Beat each attacking card with a higher card of the same suit, or with any trump. '
          + 'A trump can only be beaten by a higher trump.',
        h('span', {}, h('strong', {}, 'Pass on: '), 'before you beat anything, you can play a card of the same rank as the attack. '
          + 'The attack then goes on to the next player, who becomes the defender. '
          + 'Not in the first round, and only if the next player has enough cards to answer.'),
        h('span', {}, h('strong', {}, 'Reflect: '), 'if you hold the trump of that rank, you can just show it instead '
          + '(the Reflect button): the attack passes on the same way and you keep the card.'),
        h('span', {}, h('strong', {}, 'Pick up: '), 'if you can not or do not want to defend, take all cards on the table. '
          + 'The attackers may still throw in matching cards for you to take, then you skip your turn to attack.')),
      section('End of a round',
        'When every attack is beaten and the attackers press Done, the cards on the table are discarded. '
          + 'The defender attacks next.',
        'If the defender picked up, the player after the defender attacks next.',
        'Everyone draws back up to 6 cards: the attackers first, the defender last.'),
      section('End of the game',
        'Once the deck is empty, players who have no cards left are out and safe.',
        'The last player holding cards is the Durak. If the last players run out at the same moment, it is a draw.',
        'In ranked rooms, leaving a game while you still hold cards counts as a loss.')));
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  closeButton.focus();
}

/////////////////////////
// replays (replay.js)
/////////////////////////

let replayLoading = '';
async function openReplay(id, me = 0) {
  if (!validReplayId(id) || replayLoading) return;
  replayLoading = id;
  try {
    const replay = await loadReplay(id);
    state.replayView?.destroy();
    state.replayView = replayView(replay, { avatar, me, onClose: closeReplay });
    setUrlParam('replay', id);
    render();
    state.replayView.root.focus({ preventScroll: true });
  } catch (error) {
    toast(error instanceof Error ? error.message : 'Could not load the replay.');
    setUrlParam('replay', '');
  } finally {
    replayLoading = '';
  }
}

function closeReplay() {
  state.replayView?.destroy();
  state.replayView = null;
  setUrlParam('replay', '');
  render();
}

function setUrlParam(name, value) {
  const url = new URL(location.href);
  if (value) url.searchParams.set(name, value);
  else url.searchParams.delete(name);
  history.replaceState(history.state, '', url);
}

// recently played games of this browser, on the Play tab
function recentGamesSection() {
  const games = recentReplays();
  if (!games.length) return null;
  const when = (at) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return h('details', { class: 'recent-games' },
    h('summary', {}, `Recent games (${games.length})`),
    h('ul', { class: 'recent-list' }, games.map((g) => h('li', { class: 'recent-game' },
      h('div', { class: 'recent-text' },
        h('strong', {}, g.durak === 'You' ? 'You were the Durak' : g.durak ? `${g.durak} was the Durak` : 'Draw'),
        h('span', { class: 'muted small' }, `${when(g.at)}${g.ranked ? ' · ranked' : ''} · ${g.players.join(', ')}`)),
      h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => openReplay(g.id, g.me) }, 'Watch')))));
}

function avatar(name, extraClass = '') {
  return h('img', { class: `avatar ${extraClass}`, src: avatarFor(name), alt: '', draggable: 'false' });
}

/////////////////////////
// screens
/////////////////////////

let loginView = null; // the Play tab (kept while the home screen is shown, so typed text stays)
let homeView = null;  // the home screen: logo, tabs and the current tab

function render() {
  const app = document.getElementById('app');
  document.body.dataset.screen = state.replayView ? 'replay' : state.screen;
  renderBanner();
  updateChatUi();
  if (state.replayView) { // a replay is shown on top of everything; the room goes on behind it
    if (app.firstChild !== state.replayView.root) app.replaceChildren(state.replayView.root);
    loginView = null;
    homeView = null;
    return;
  }

  if (state.screen === 'login') {
    if (!homeView) {
      loginView = buildLogin();
      homeView = buildHome();
      app.replaceChildren(homeView.root);
    }
    homeView.update();
    markScreen(homeView.root, state);
    return;
  }
  loginView = null;
  homeView = null;
  const builders = { lobby: buildLobby, game: buildGame, gameover: buildGameOver, durak: buildGameOver };
  // the chat input is one element that moves into every new screen: keep its focus and cursor
  const chatFocused = document.activeElement === chatInput;
  const selection = [chatInput.selectionStart, chatInput.selectionEnd];
  app.replaceChildren(builders[state.screen]());
  updateChatUi();
  markScreen(app.firstElementChild, state);
  if (chatFocused && chatInput.isConnected) {
    chatInput.focus({ preventScroll: true });
    chatInput.setSelectionRange(selection[0], selection[1]);
  }
  // on small screens the row of seats scrolls sideways: it starts at the right end, where the player's
  // own seat is, and keeps the place the player scrolled to (counted from the right end)
  const row = app.querySelector('.opponents');
  if (row) {
    row.scrollLeft = row.scrollWidth - row.clientWidth - seatScrollFromEnd;
    row.addEventListener('scroll', () => {
      seatScrollFromEnd = Math.max(0, row.scrollWidth - row.clientWidth - row.scrollLeft);
      placeBubbles();
    }, { passive: true });
  }
  placeBubbles();
}

// ---- chat: type a message, it appears as a speech bubble over your head ----
const CHAT_MAX_CHARS = 120;
const PHONE = window.matchMedia('(max-width: 720px)');
const BUBBLE_MIN_MS = 5000;
const BUBBLE_MS_PER_CHAR = 70;
const BUBBLE_MAX_MS = 12000;

const chatInput = h('input', {
  class: 'chat-input', maxlength: CHAT_MAX_CHARS, placeholder: 'Say something…',
  'aria-label': 'Chat message', autocomplete: 'off', enterkeyhint: 'send',
});

function submitChat(event) {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  send(outgoing.chat(text));
  chatInput.value = '';
}

// ---- the chat panel: the whole chat since joining, for messages whose bubble was missed ----
// It lives outside #app, so it survives the screen being rebuilt (scroll position included).
// While it is open the message field moves into it.
const CHAT_LOG_MAX = 200;
const chatToggle = h('button', {
  type: 'button', class: 'btn btn-ghost btn-small chat-toggle', 'aria-controls': 'chat-panel',
  onclick: () => setChatOpen(!state.chatOpen),
});
const chatLogList = h('ol', { class: 'chat-log', 'aria-live': 'polite' });
const chatPanelForm = h('form', { class: 'chat chat-panel-form', onsubmit: submitChat },
  h('button', { type: 'submit', class: 'btn btn-secondary btn-small' }, 'Send'));
const chatPanel = h('aside', { id: 'chat-panel', class: 'chat-panel', 'aria-label': 'Chat', hidden: true },
  h('div', { class: 'chat-panel-head' },
    h('strong', {}, 'Chat'),
    h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'aria-label': 'Close chat', onclick: () => setChatOpen(false) }, '✕')),
  h('p', { class: 'chat-empty muted small' }, 'No messages yet. Messages sent before you joined are not shown.'),
  chatLogList,
  chatPanelForm);
document.body.append(chatPanel);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.chatOpen) setChatOpen(false);
});

function setChatOpen(open) {
  state.chatOpen = open;
  if (open) state.chatUnread = 0;
  render();
  if (open) {
    chatLogList.scrollTop = chatLogList.scrollHeight;
    if (!PHONE.matches) chatInput.focus({ preventScroll: true }); // on phones the keyboard would cover the chat
  } else {
    chatToggle.focus({ preventScroll: true });
  }
}

function addToChatLog(player, text, at) {
  const entry = { player, name: player === state.myId ? 'You' : nameOf(player), text, at };
  state.chatLog.push(entry);
  const atBottom = chatLogList.scrollHeight - chatLogList.scrollTop - chatLogList.clientHeight < 40;
  chatLogList.append(chatLine(entry));
  while (state.chatLog.length > CHAT_LOG_MAX) {
    state.chatLog.shift();
    chatLogList.firstElementChild?.remove();
  }
  if (atBottom || player === state.myId) chatLogList.scrollTop = chatLogList.scrollHeight;
  if (!state.chatOpen && player !== state.myId) state.chatUnread++;
  updateChatUi();
}

function chatLine({ player, name, text, at }) {
  const time = new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return h('li', { class: player === state.myId ? 'chat-line chat-line-mine' : 'chat-line' },
    h('span', { class: 'chat-line-head' }, h('strong', {}, name), ' ', h('time', { class: 'muted' }, time)),
    h('span', { class: 'chat-line-text' }, text));
}

function updateChatUi() {
  const unread = state.chatUnread;
  chatToggle.replaceChildren(state.chatOpen ? 'Hide chat' : 'Chat',
    ...(unread ? [h('span', { class: 'chat-unread' }, unread > 99 ? '99+' : String(unread))] : []));
  chatToggle.setAttribute('aria-expanded', String(state.chatOpen));
  chatToggle.setAttribute('aria-label', state.chatOpen ? 'Hide chat'
    : unread ? `Show chat, ${unread} new message${unread === 1 ? '' : 's'}` : 'Show chat');
  const shown = state.chatOpen && !state.replayView && (state.screen === 'lobby' || state.screen === 'game');
  chatPanel.hidden = !shown;
  document.body.classList.toggle('chat-open', shown);
  chatPanel.querySelector('.chat-empty').hidden = state.chatLog.length > 0;
  if (shown && chatInput.parentNode !== chatPanelForm) {
    const focused = document.activeElement === chatInput;
    chatPanelForm.prepend(chatInput);
    if (focused) chatInput.focus({ preventScroll: true });
  }
}

function chatBox() {
  if (state.chatOpen) return h('div', { class: 'chat' }, chatToggle);
  return h('form', { class: 'chat', onsubmit: submitChat },
    chatToggle, chatInput, h('button', { type: 'submit', class: 'btn btn-secondary btn-small' }, 'Send'));
}

// bubbles live in a layer on top of the screen, so the scrolling row of seats can not cut them off.
// Each one points at the avatar of its player (an element with data-player inside the screen).
function placeBubbles() {
  if (state.replayView) return;
  const screen = document.querySelector('#app > .screen');
  const now = Date.now();
  for (const [id, bubble] of state.bubbles) if (bubble.until <= now) state.bubbles.delete(id);
  if (!screen) return;
  let layer = screen.querySelector(':scope > .bubble-layer');
  if (!layer) {
    layer = h('div', { class: 'bubble-layer', 'aria-live': 'polite' });
    screen.append(layer);
  }
  layer.replaceChildren();
  if (state.screen !== 'game' && state.screen !== 'lobby') return;

  const base = screen.getBoundingClientRect();
  const items = [];
  for (const [id, bubble] of state.bubbles) {
    const holder = screen.querySelector(`[data-player="${id}"]`);
    const anchor = holder?.querySelector('.avatar');
    if (!anchor) continue;
    const r = anchor.getBoundingClientRect();
    let x = r.left + r.width / 2;
    const row = anchor.closest('.opponents');
    if (row) { // seat scrolled out of view: point at the edge of the row
      const rr = row.getBoundingClientRect();
      x = Math.min(Math.max(x, rr.left + 24), rr.right - 24);
    }
    items.push({ id, bubble, x, head: r, card: holder.getBoundingClientRect() });
  }

  // left to right; a bubble that would cover another one moves further away from the heads
  items.sort((p, q) => p.x - q.x);
  const placed = []; // rectangles in screen coordinates
  const overlap = (a, b) => a.left < b.right + 4 && b.left < a.right + 4 && a.top < b.bottom + 4 && b.top < a.bottom + 4;
  for (const { id, bubble, x, head, card } of items) {
    const el = h('div', { class: `bubble${now - bubble.at < 400 ? ' bubble-new' : ''}` },
      h('span', { class: 'sr-only' }, `${nameOf(id)} says: `),
      // on phones the bubbles stack under the seats, so they carry the name of the speaker
      h('span', { class: 'bubble-name', 'aria-hidden': 'true' }, id === state.myId ? 'You' : nameOf(id)),
      bubble.text);
    layer.append(el);
    const w = el.offsetWidth;
    const height = el.offsetHeight;
    const left = Math.min(Math.max(x - base.left - w / 2, 4), base.width - w - 4);
    const rect = (top) => ({ left, right: left + w, top, bottom: top + height });

    // above the head, as long as it stays on the page; on phones always below (the status line is above)
    let top = head.top - base.top - height - 12;
    for (let hit; (hit = placed.find((p) => overlap(p, rect(top))));) top = hit.top - height - 6;
    let below = base.top + top < 4 || PHONE.matches;
    if (below) { // no room above (top of the page): under the whole seat, so the name stays readable
      top = card.bottom - base.top + 12;
      for (let hit; (hit = placed.find((p) => overlap(p, rect(top))));) top = hit.bottom + 6;
    }
    placed.push(rect(top));
    el.classList.toggle('bubble-below', below);
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.setProperty('--tail-x', `${Math.round(x - base.left - left)}px`);
  }
}
window.addEventListener('resize', placeBubbles);

let seatScrollFromEnd = 0;

function renderBanner() {
  const banner = document.getElementById('banner');
  const show = state.status !== 'online' && state.screen !== 'login';
  banner.hidden = !show;
  banner.textContent = show ? 'Connection lost. Reconnecting… your seat is kept for a bit.' : '';
  renderOfflineAlert();
}

// ---- lost connection during a game: hard to miss ----
// A player on a bad network often did not notice the small banner, and in a ranked game they lose
// after RANKED_RETURN_S offline (Server/include/server.hpp). So during a game a large card covers the table
// with a countdown, the phone vibrates and the tab title changes. A notification would not help: with the
// network gone the server can not reach the phone, and phones freeze pages in the background.
const RANKED_RETURN_S = 60;
const DOCUMENT_TITLE = document.title;
let offlineSince = 0;
let offlineTicker = null;
const offlineAlert = h('div', { class: 'offline-alert', role: 'alert', hidden: true });
document.body.append(offlineAlert);

function connectionChanged(was, now) {
  const inGame = state.screen === 'game' && !state.replayView;
  if (was === 'online' && now !== 'online') {
    offlineSince = Date.now();
    if (inGame) navigator.vibrate?.([300, 150, 300]);
    clearInterval(offlineTicker);
    offlineTicker = setInterval(renderOfflineAlert, 1000); // the countdown
  } else if (now === 'online' && offlineSince) {
    if (inGame && Date.now() - offlineSince > 2000) toast('Connection is back.');
    offlineSince = 0;
    clearInterval(offlineTicker);
  }
}

function renderOfflineAlert() {
  const show = state.status !== 'online' && offlineSince > 0 && state.screen === 'game' && !state.replayView;
  offlineAlert.hidden = !show;
  document.title = show ? `⚠ Connection lost – ${DOCUMENT_TITLE}` : DOCUMENT_TITLE;
  if (!show) return;
  const away = Math.floor((Date.now() - offlineSince) / 1000);
  const left = RANKED_RETURN_S - away;
  const stillPlaying = state.hand.length > 0;
  offlineAlert.replaceChildren(
    h('strong', { class: 'offline-alert-title' }, 'Connection lost'),
    h('p', {}, 'Reconnecting… Check your Wi-Fi or mobile data.'),
    state.rankedRoom && stillPlaying
      ? h('p', { class: 'offline-alert-count' }, left > 0
        ? `Back within about ${left} s, or you lose this ranked game.`
        : 'You may have lost this ranked game. Still trying…')
      : h('p', { class: 'muted small' }, `Offline for ${away} s. Your seat is kept.`));
}

function buildLogin() {
  const params = new URLSearchParams(location.search);
  const nameInput = h('input', {
    id: 'name', name: 'name', maxlength: 20, autocomplete: 'nickname',
    placeholder: 'Your name', spellcheck: 'false',
  });
  nameInput.value = storage.get(NAME_KEY) ?? '';
  const nameField = h('div', { class: 'field' }, h('label', { for: 'name' }, 'Name'), nameInput);
  const roomInput = h('input', {
    id: 'room', name: 'room', maxlength: 9, autocomplete: 'off', placeholder: 'e.g. K7QF3M',
    spellcheck: 'false', autocapitalize: 'characters', class: 'code-input',
  });
  roomInput.value = (params.get('room') ?? '').slice(0, 9);

  const createButton = h('button', { type: 'button', class: 'btn btn-secondary' }, 'Create new room');
  const joinButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Join room');
  const status = h('p', { class: 'muted small', 'aria-live': 'polite' });

  // ranked / casual choice for new rooms (signed in only)
  const rankedCheckbox = h('input', { type: 'checkbox', id: 'ranked', checked: true });
  const rankedChoice = h('label', { class: 'ranked-choice', for: 'ranked' },
    rankedCheckbox,
    h('span', {}, h('strong', {}, 'Ranked room'), h('span', { class: 'muted small' }, ' only Durak Ranked accounts can join')));
  rankedCheckbox.addEventListener('change', () => loginView?.update());
  const guestNote = h('p', { class: 'muted small guest-note' }, 'Guests play casual rooms. Sign in to play ranked.');

  // open rooms: listed for everybody on the Play tab (the choice is remembered on this device)
  const openCheckbox = h('input', { type: 'checkbox', id: 'open-room', checked: storage.get(OPEN_ROOM_KEY) === '1' });
  openCheckbox.addEventListener('change', () => storage.set(OPEN_ROOM_KEY, openCheckbox.checked ? '1' : '0'));
  const openChoice = h('label', { class: 'ranked-choice', for: 'open-room' },
    openCheckbox,
    h('span', {}, h('strong', {}, 'Open room'), h('span', { class: 'muted small' }, ' anyone can find it below and join')));

  // friends online (signed in only): who has Durak Online open right now
  const friendsOnlineList = h('div', { class: 'open-rooms-list' });
  const friendsOnlineSection = h('section', { class: 'open-rooms friends-online', 'aria-label': 'Friends online', hidden: true },
    h('h2', { class: 'open-rooms-title' }, 'Friends online'),
    friendsOnlineList);
  let shownFriendsKey = '';
  function updateFriendsOnline() {
    const signedIn = state.account.available && state.account.signedIn;
    const friends = state.friends;
    if (signedIn && !friends.list && !friends.loading && !friends.error) loadLobbyFriends();
    const online = signedIn && friends.list ? friends.list.filter((f) => presenceOf(f.id)) : [];
    friendsOnlineSection.hidden = !signedIn;
    const key = JSON.stringify([signedIn, friends.list === null, online.map((f) => [f.id, presenceOf(f.id)])]);
    if (key === shownFriendsKey) return;
    shownFriendsKey = key;
    if (!signedIn) return;
    if (!friends.list) {
      friendsOnlineList.replaceChildren(h('p', { class: 'muted small' }, 'Looking for your friends…'));
      return;
    }
    if (!online.length) {
      friendsOnlineList.replaceChildren(h('p', { class: 'muted small' },
        friends.list.length ? 'None of your friends is online right now.' : 'No Durak Ranked friends yet. Add them in the Friends tab.'));
      return;
    }
    friendsOnlineList.replaceChildren(...online.map((friend) => h('div', { class: 'open-room' },
      avatar(friend.name, 'avatar-small'),
      h('div', { class: 'open-room-text' },
        h('div', { class: 'open-room-name' },
          h('button', { type: 'button', class: 'name-link', onclick: () => openPlayerSheet(friend.id, friend.name, { toast }) }, friend.name)),
        presenceTag(friend.id)))));
  }

  const openRoomsList = h('div', { class: 'open-rooms-list' });
  const openRoomsSection = h('section', { class: 'open-rooms', 'aria-label': 'Open rooms' },
    h('h2', { class: 'open-rooms-title' }, 'Open rooms'),
    openRoomsList);
  let shownRoomsKey = '';

  function updateOpenRooms() {
    const rooms = state.openRooms;
    const signedIn = state.account.signedIn;
    const disabled = state.status !== 'online' || state.joining || state.account.busy;
    // rebuild only when something changed, so the buttons do not flicker every few seconds
    const key = JSON.stringify([rooms, signedIn, disabled, state.maxPlayers]);
    if (key === shownRoomsKey) return;
    shownRoomsKey = key;
    if (rooms === null) {
      openRoomsList.replaceChildren(h('p', { class: 'muted small' }, 'Looking for open rooms…'));
      return;
    }
    if (rooms.length === 0) {
      openRoomsList.replaceChildren(h('p', { class: 'muted small' },
        'No open rooms right now. Create one with "Open room" ticked, and others can join you.'));
      return;
    }
    openRoomsList.replaceChildren(...rooms.map((room) => {
      const host = room.players[0] ?? '';
      const guestBlocked = room.ranked && !signedIn;
      return h('div', { class: 'open-room' },
        avatar(host, 'avatar-small'),
        h('div', { class: 'open-room-text' },
          h('div', { class: 'open-room-name' }, `${host}'s room `,
            h('span', { class: room.ranked ? 'tag tag-ranked' : 'tag' }, room.ranked ? 'Ranked' : 'Casual'),
            room.playing === true ? h('span', { class: 'tag tag-playing' }, 'Playing') : null),
          h('div', { class: 'muted small open-room-players' },
            `${room.players.length}/${state.maxPlayers} players · ${room.players.join(', ')}`)),
        h('button', {
          type: 'button',
          class: 'btn btn-secondary btn-small',
          disabled: disabled || guestBlocked,
          title: guestBlocked ? 'Ranked room: sign in with Durak Ranked to join'
            : room.playing === true ? 'Watch the game, then play the next one' : null,
          onclick: () => submit(room.code),
        }, guestBlocked ? 'Sign in' : room.playing === true ? 'Watch' : 'Join'));
    }));
  }

  function submit(room) {
    let name = state.account.username;
    if (!state.account.signedIn) {
      name = nameInput.value.trim();
      if (!name) {
        toast('Please enter your name.');
        nameInput.focus();
        return;
      }
      storage.set(NAME_KEY, name);
    }
    const ranked = room === '' && state.account.signedIn && rankedCheckbox.checked;
    const open = room === '' && openCheckbox.checked;
    state.joining = true;
    send(outgoing.connect(name, room, ranked, open));
    render();
  }

  const form = h('form', {
    class: 'login-form',
    onsubmit: (event) => {
      event.preventDefault();
      const room = roomInput.value.trim();
      if (!room) {
        toast('Enter an invite code, or create a new room.');
        roomInput.focus();
        return;
      }
      submit(room);
    },
  },
  nameField,
  h('div', { class: 'field' }, h('label', { for: 'room' }, 'Invite code'), roomInput),
  h('div', { class: 'login-buttons' }, joinButton, createButton),
  rankedChoice,
  openChoice,
  guestNote,
  status);

  createButton.addEventListener('click', () => submit(''));

  // ---- Durak Ranked account ----
  const accountName = h('strong', {});
  const signOutButton = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-small',
    onclick: async () => {
      state.account.busy = true;
      loginView?.update();
      await signOut();
      if (!connection.send(outgoing.auth(''))) state.account.busy = false;
      state.account.signedIn = false;
      render();
    },
  }, 'Sign out');
  const signedInRow = h('div', { class: 'account-row' },
    h('span', { class: 'account-badge', 'aria-hidden': 'true' }, '✓'),
    h('span', { class: 'account-text' }, 'Signed in as ', accountName),
    signOutButton);

  const userInput = h('input', {
    id: 'ranked-user', name: 'username', autocomplete: 'username', maxlength: 22,
    placeholder: 'Durak Ranked username', spellcheck: 'false', autocapitalize: 'none',
  });
  const passwordInput = h('input', {
    id: 'ranked-password', name: 'password', type: 'password', autocomplete: 'current-password',
    maxlength: 128, placeholder: 'Password',
  });
  const signInButton = h('button', { type: 'submit', class: 'btn btn-primary' }, 'Sign in');
  const signup = signupUrl();
  const signInForm = h('form', {
    class: 'signin-form',
    hidden: true,
    onsubmit: async (event) => {
      event.preventDefault();
      const username = userInput.value.trim();
      const password = passwordInput.value;
      if (!/^[A-Za-z0-9_]{3,22}$/.test(username) || !password) {
        toast('Enter your Durak Ranked username and password.');
        return;
      }
      state.account.busy = true;
      loginView?.update();
      try {
        await signIn(username, password);
        passwordInput.value = '';
        signInForm.hidden = true;
        await authenticate();
      } catch (error) {
        state.account.busy = false;
        toast(error instanceof Error ? error.message : 'Sign-in failed.');
        render();
      }
    },
  },
  h('label', { for: 'ranked-user' }, 'Username'), userInput,
  h('label', { for: 'ranked-password' }, 'Password'), passwordInput,
  h('div', { class: 'login-buttons' }, signInButton),
  signup
    ? h('p', { class: 'muted small' }, 'No account yet? ',
      h('a', { href: signup, target: '_blank', rel: 'noopener noreferrer' }, 'Create one at Durak Ranked'), '.')
    : null);

  const rankedSignInButton = h('button', {
    type: 'button',
    class: 'btn btn-primary btn-small',
    onclick: () => goSignInAtRanked(),
  }, 'Sign in with Durak Ranked');
  const showSignInButton = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-small',
    onclick: () => {
      signInForm.hidden = !signInForm.hidden;
      if (!signInForm.hidden) userInput.focus();
      loginView?.update();
    },
  }, 'Use password');
  const guestRow = h('div', { class: 'account-row' },
    h('span', { class: 'account-text' }, 'Playing as a guest. Have a Durak Ranked account?'),
    h('span', { class: 'account-buttons' }, rankedSignInButton, showSignInButton));
  const accountBusy = h('p', { class: 'muted small', 'aria-live': 'polite' });
  // coming from Durak Ranked ("Create table" in Online mode): help the player into a ranked room
  const fromRanked = params.get('ranked') === '1';
  const fromRankedNote = h('p', { class: 'from-ranked' },
    'Welcome from Durak Ranked! Sign in with the same account, then create your ranked room.');
  if (fromRanked && !rankedSite()) signInForm.hidden = false; // no Durak Ranked website to sign in at
  const accountSection = h('section', { class: 'account', 'aria-label': 'Durak Ranked account', hidden: true },
    fromRankedNote, signedInRow, guestRow, signInForm, accountBusy);

  const root = h('div', { class: 'tab-play' },
      h('p', { class: 'tagline' }, 'Play Durak with your friends, wherever they are.'),
      accountSection,
      friendsOnlineSection,
      form,
      openRoomsSection,
      recentGamesSection(),
      h('details', { class: 'rules' },
        h('summary', {}, 'How to play'),
        h('ul', {},
          h('li', {}, 'Create a room and send the invite link to 2 to 7 friends, or join an open room.'),
          h('li', {}, 'Select cards in your hand, then click a spot on the table to play them.'),
          h('li', {}, 'Defend by clicking the attacking card you want to beat.'),
          h('li', {}, 'There is no winner, only one loser: the Durak.'),
          h('li', {}, 'Ranked rooms are for Durak Ranked accounts. Guests can always play casual rooms.'))));

  return {
    root,
    openSignIn() {
      if (state.account.signedIn) return;
      signInForm.hidden = false;
      loginView?.update();
      userInput.focus();
    },
    update() {
      const { available, signedIn, username, busy } = state.account;
      const offline = state.status !== 'online';
      createButton.disabled = offline || state.joining || busy;
      joinButton.disabled = offline || state.joining || busy;
      status.textContent = offline ? 'Connecting to the server…' : (state.joining ? 'Joining…' : '');

      accountSection.hidden = !available;
      fromRankedNote.hidden = !fromRanked || signedIn;
      signedInRow.hidden = !signedIn;
      guestRow.hidden = signedIn || !signInForm.hidden;
      rankedSignInButton.hidden = !rankedSite();
      rankedSignInButton.disabled = busy;
      if (signedIn) signInForm.hidden = true;
      accountName.textContent = username;
      signInButton.disabled = busy || offline;
      signOutButton.disabled = busy || offline;
      accountBusy.textContent = busy ? 'Checking your account…' : '';

      nameField.hidden = signedIn; // signed-in players play under their Durak Ranked username
      rankedChoice.hidden = !signedIn;
      guestNote.hidden = !available || signedIn;
      createButton.textContent = !signedIn ? 'Create new room'
        : (rankedCheckbox.checked ? 'Create ranked room' : 'Create casual room');
      updateOpenRooms();
      updateFriendsOnline();
    },
  };
}

// Home screen: Play (create / join a room) and the Durak Ranked tabs. The tabs are only shown when
// this server has Durak Ranked accounts switched on; their pages need a signed-in player.
const TABS = [ // the order of Durak Ranked: Home, History, Rankings, Friends, Profile; then the bot arena (only here)
  { id: 'play', label: 'Play' },
  { id: 'history', label: 'History', build: historyTab, signedOut: 'your game history' },
  { id: 'rankings', label: 'Rankings', build: rankingsTab, signedOut: 'the rankings' },
  { id: 'friends', label: 'Friends', build: friendsTab, signedOut: 'your friends' },
  { id: 'profile', label: 'Profile', build: profileTab, signedOut: 'your ratings and rating chart' },
  { id: 'bots', label: 'Bots', build: arenaTab, signedOut: 'the bot arena' },
];

function buildHome() {
  const content = h('div', { class: 'tab-content', role: 'tabpanel', id: 'tab-content' });
  let shownTab = null;
  let shownSignedIn = null;

  const buttons = TABS.map((tab) => h('button', {
    type: 'button',
    role: 'tab',
    class: 'tab',
    id: `tab-${tab.id}`,
    'aria-controls': 'tab-content',
    onclick: () => selectTab(tab.id),
  }, tab.label));
  // arrow keys move between the tabs, like in any tab bar
  const tabBar = h('nav', {
    class: 'tabs',
    role: 'tablist',
    'aria-label': 'Durak Online',
    onkeydown: (event) => {
      const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
      if (!step) return;
      const index = TABS.findIndex((t) => t.id === state.tab);
      const next = TABS[(index + step + TABS.length) % TABS.length];
      selectTab(next.id);
      document.getElementById(`tab-${next.id}`)?.focus();
    },
  }, buttons);

  function selectTab(id) {
    state.tab = id;
    homeView?.update();
    requestRoomList();
  }

  function signedOutPage(tab) {
    return h('section', { class: 'tab-page' },
      h('p', { class: 'empty-note' }, `Sign in with your Durak Ranked account to see ${tab.signedOut}.`),
      h('div', { class: 'login-buttons' }, h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onclick: () => goSignInAtRanked(),
      }, 'Sign in with Durak Ranked'),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost',
        onclick: () => {
          selectTab('play');
          loginView?.openSignIn();
        },
      }, 'Use password')));
  }

  const invitesBox = h('div', {});
  const root = h('main', { class: 'screen login' },
    h('div', { class: 'panel login-panel' }, logo(),
      h('button', { type: 'button', class: 'rules-link', onclick: openRules, 'aria-haspopup': 'dialog' }, 'Rules'),
      invitesBox, tabBar, content));

  return {
    root,
    update() {
      const tabsShown = state.account.available;
      if (!tabsShown) state.tab = 'play';
      tabBar.hidden = !tabsShown;
      root.firstChild.classList.toggle('panel-wide', state.tab !== 'play');
      buttons.forEach((button, i) => {
        const selected = TABS[i].id === state.tab;
        button.setAttribute('aria-selected', selected ? 'true' : 'false');
        button.tabIndex = selected ? 0 : -1;
      });
      content.setAttribute('aria-labelledby', `tab-${state.tab}`);
      const cards = inviteCards();
      invitesBox.replaceChildren(...(cards ? [cards] : []));

      // a tab page is built (and its data loaded) when it is opened, or when the player signs in or out
      const signedIn = state.account.signedIn;
      if (state.tab !== shownTab || (state.tab !== 'play' && signedIn !== shownSignedIn)) {
        const tab = TABS.find((t) => t.id === state.tab);
        // on narrow phones the tab bar scrolls sideways: keep the open tab in view (only the bar moves)
        const bar = tabBar.getBoundingClientRect();
        const box = buttons[TABS.indexOf(tab)].getBoundingClientRect();
        if (box.right > bar.right) tabBar.scrollLeft += box.right - bar.right + 4;
        else if (box.left < bar.left) tabBar.scrollLeft -= bar.left - box.left + 4;
        if (tab.id === 'play') content.replaceChildren(loginView.root);
        else content.replaceChildren(signedIn ? tab.build({ toast, send, openReplay: (id) => openReplay(id, recentReplays().find((g) => g.id === id)?.me ?? 0) }) : signedOutPage(tab));
        shownTab = state.tab;
        shownSignedIn = signedIn;
      }
      if (state.tab === 'play') loginView.update();
    },
  };
}

function leaveButton(label = 'Leave') {
  return h('button', {
    type: 'button',
    class: 'btn btn-ghost',
    onclick: () => {
      if (state.screen === 'game' && !state.gameEnding) {
        const question = state.rankedRoom
          ? 'Leave this ranked game? It counts as a loss: you become the Durak.\n'
            + 'Players who keep leaving ranked games can be banned.'
          : 'Leave the game? You will lose your seat.';
        if (!confirm(question)) return;
      }
      connection.leave();
      resetToLogin();
      render();
    },
  }, label);
}

function inviteLink() {
  return `${location.origin}${location.pathname}?room=${encodeURIComponent(state.room)}`;
}

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteLink());
    toast('Invite link copied. Send it to your friends!');
  } catch {
    prompt('Copy this invite link:', inviteLink());
  }
}

function buildLobby() {
  const me = state.myId;
  const iAmReady = state.ready.has(me);
  const count = state.players.size;
  const everyoneReady = count > 0 && [...state.players.keys()].every((id) => state.ready.has(id));

  const list = h('ul', { class: 'player-list lobby-players' },
    [...state.players].map(([id, name]) => h('li', { class: 'player-row', 'data-player': id },
      avatar(name),
      h('span', { class: 'player-name' }, name, id === me ? h('span', { class: 'muted' }, ' (you)') : null),
      state.bots.has(id) ? h('span', { class: 'tag tag-bot', title: 'A bot of the server' }, 'bot')
        : state.account.available
        ? (state.accounts.has(id)
          ? h('span', { class: 'tag tag-account', title: 'Signed in with a Durak Ranked account' }, '✓ account')
          : h('span', { class: 'tag', title: 'Not signed in' }, 'guest'))
        : null,
      state.offline.has(id) ? h('span', { class: 'tag tag-warn' }, 'reconnecting') : null,
      h('span', { class: state.ready.has(id) ? 'tag tag-ok' : 'tag' }, state.ready.has(id) ? 'ready' : 'not ready'),
      state.bots.has(id)
        ? h('button', {
          type: 'button', class: 'btn btn-ghost btn-small', title: `Remove ${name} from the room`,
          onclick: () => send(outgoing.roomEdit(RoomEdit.REMOVE_BOT, id)),
        }, 'Remove')
        : null)));

  // the room: bots (casual only) and switching between casual and ranked
  const full = count >= state.maxPlayers;
  const everyoneSignedIn = [...state.players.keys()].every((id) => state.accounts.has(id));
  const roomButtons = h('div', { class: 'room-edit' },
    !state.rankedRoom
      ? h('button', {
        type: 'button', class: 'btn btn-secondary btn-small', disabled: full,
        title: full ? 'The room is full' : 'A bot of the server takes a free seat',
        onclick: () => send(outgoing.roomEdit(RoomEdit.ADD_BOT)),
      }, '+ Add bot')
      : null,
    state.rankedRoom
      ? h('button', {
        type: 'button', class: 'btn btn-ghost btn-small',
        title: 'Casual games do not count for the rating; guests and bots can join',
        onclick: () => send(outgoing.roomEdit(RoomEdit.CASUAL)),
      }, 'Switch to casual')
      : (state.account.available && everyoneSignedIn && state.bots.size === 0
        ? h('button', {
          type: 'button', class: 'btn btn-ghost btn-small', title: 'Ranked games count for the Durak Ranked rating',
          onclick: () => send(outgoing.roomEdit(RoomEdit.RANKED)),
        }, 'Switch to ranked')
        : null),
    h('button', {
      type: 'button', class: 'btn btn-ghost btn-small',
      title: state.openRoom ? 'Only people with the invite code can join'
        : 'The room is listed under Open rooms on the home screen: anyone can join',
      onclick: () => send(outgoing.roomEdit(state.openRoom ? RoomEdit.PRIVATE : RoomEdit.OPEN)),
    }, state.openRoom ? 'Make private' : 'Open to everyone'),
    showCardsToggle(),
    state.rankedRoom ? h('span', { class: 'muted small' }, 'Bots can play in casual rooms.') : null);

  let hint;
  if (count < 3) hint = `Waiting for players: ${count} of at least 3.${state.rankedRoom ? '' : ' Or add a bot.'}`;
  else if (!everyoneReady) hint = 'The game starts as soon as everyone is ready.';
  else hint = 'Starting…';

  return h('main', { class: 'screen lobby' },
    h('div', { class: 'panel lobby-panel' },
      h('div', { class: 'lobby-head' },
        h('div', {},
          h('p', { class: 'muted small' }, 'Invite code ',
            h('span', { class: state.rankedRoom ? 'tag tag-ranked' : 'tag' }, state.rankedRoom ? 'Ranked' : 'Casual'),
            state.openRoom ? h('span', { class: 'tag tag-ok', title: 'Listed under Open rooms: anyone can join' }, 'Open') : null),
          h('p', { class: 'room-code' }, state.room)),
        h('div', { class: 'lobby-head-buttons' },
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: copyInvite }, 'Copy invite link'),
          leaveButton())),
      lastGameCard(),
      list,
      roomButtons,
      chatBox(),
      h('p', { class: 'muted' }, hint),
      lobbyFriends(),
      state.rankedRoom ? h('p', { class: 'muted small' }, 'Ranked room: only players signed in with Durak Ranked can join.') : null,
      h('button', {
        type: 'button',
        class: 'btn btn-primary btn-large',
        disabled: iAmReady,
        onclick: () => send(outgoing.action(ClientAction.READY)),
      }, iAmReady ? t('readyDone', 'Ready ✓') : t('ready', "I'm ready"))));
}

function roleOf(id) {
  if (state.defender === id) return 'defend';
  if (state.attackers.includes(id)) return 'attack';
  if (state.idle.includes(id)) return 'watch';
  return 'none';
}

function myStatusText() {
  const me = state.myId;
  if (state.gameEnding) {
    if (state.gameEnding === 'durak') return 'Game over: you are the Durak!';
    return state.durakName ? `Game over: ${state.durakName} is the Durak!` : 'Game over: nobody is the Durak!';
  }
  if (state.watchers.has(me)) {
    return `Watching: ${state.attackers.map(nameOf).join(' & ') || '…'} vs ${nameOf(state.defender)}`;
  }
  if (state.hand.length === 0 && state.drawPile === 0) return 'You are out of cards. You are safe!';
  const role = roleOf(me);
  if (role === 'defend') {
    const attackers = state.attackers.map(nameOf).join(' & ');
    return attackers ? `Defend against ${attackers}` : 'You are defending';
  }
  if (role === 'attack') {
    const first = state.attackers[0] === me;
    const hasAttack = [...state.middle.keys()].some((slot) => slot < SLOT_COUNT);
    if (first && !hasAttack) return `Your turn: attack ${nameOf(state.defender)}`;
    return `You can throw in cards against ${nameOf(state.defender)}`;
  }
  return `Watching: ${state.attackers.map(nameOf).join(' & ') || '…'} vs ${nameOf(state.defender)}`;
}

const ROLE_ICON = { attack: 'attack.png', defend: 'defend.png', watch: 'watch.png' };
const ROLE_TEXT = { attack: 'attacking', defend: 'defending', watch: 'watching', none: 'out' };

// the server sends the main attacker first, then the co-attacker who may throw in
function roleText(id) {
  const role = roleOf(id);
  if (role === 'attack' && state.attackers[0] !== id) return 'throws in';
  return ROLE_TEXT[role];
}

// a player with no cards left once the draw pile is empty is out of the game
const isOut = (id) => state.drawPile === 0 && (state.cardCounts.get(id) ?? 0) === 0;

// who attacks next round: the defender if they beat everything, the player after them if they pick up
function nextRoundText(ids) {
  const active = ids.filter((id) => id === state.defender || !isOut(id));
  const at = active.indexOf(state.defender);
  if (at < 0 || active.length < 2) return null;
  const after = active[(at + 1) % active.length];
  const name = (id) => (id === state.myId ? 'you' : nameOf(id));
  return `Next round: ${name(state.defender)} attack${state.defender === state.myId ? '' : 's'} if the defence holds, `
    + `${name(after)} if ${name(state.defender)} pick${state.defender === state.myId ? '' : 's'} up.`;
}

const DONE_MARK_MS = 3000;

function seat(id, name, isMe = false) {
  const role = roleOf(id);
  const cards = state.cardCounts.get(id) ?? 0;
  const doneAt = state.doneMarks.get(id);
  const showDone = doneAt !== undefined && Date.now() - doneAt < DONE_MARK_MS;
  return h('div', { class: `seat seat-${role}${isMe ? ' seat-me' : ''}${state.offline.has(id) ? ' seat-offline' : ''}`, 'data-player': id },
    h('div', { class: 'seat-avatar' },
      avatar(name),
      ROLE_ICON[role] ? h('img', { class: 'role-icon', src: themeAsset('icons', role, `/assets/icons/${ROLE_ICON[role]}`), alt: '' }) : null),
    h('div', { class: 'seat-name' }, name),
    // on phones only the number is shown (with a small card icon), the role is shown by the border and icon
    h('div', { class: 'seat-info muted small' },
      h('span', { class: 'seat-cards', title: `${cards} card${cards === 1 ? '' : 's'}` },
        String(cards), h('span', { class: 'seat-cards-word' }, cards === 1 ? ' card' : ' cards')),
      h('span', { class: 'seat-role' }, ` · ${roleText(id)}`)),
    showDone ? h('span', { class: 'seat-done', title: 'pressed done' }, '✓', h('span', { class: 'seat-done-word' }, ' done')) : null,
    state.offline.has(id) ? h('span', { class: 'tag tag-warn' }, 'reconnecting') : null);
}

// ranked: whether watchers (and players who are out) see my cards. Hidden by default, because a
// watcher could tell a player what the others hold; in casual rooms everybody's cards are shown.
function showCardsToggle() {
  if (!state.rankedRoom) return null;
  const shown = state.shownHands.has(state.myId);
  return h('button', {
    type: 'button',
    class: `btn btn-ghost btn-small show-cards${shown ? ' is-on' : ''}`,
    'aria-pressed': shown ? 'true' : 'false',
    title: shown ? 'People watching (and players who are out) see your cards. Click to hide them.'
      + ' While every player shows their cards, they also see a live analysis of the game.'
      : 'People watching do not see your cards (nor a live analysis of the game). Click to show them.',
    onclick: () => send(outgoing.roomEdit(shown ? RoomEdit.HIDE_CARDS : RoomEdit.SHOW_CARDS)),
  }, shown ? 'My cards: shown' : 'My cards: hidden');
}

/////////////////////////
// fun facts (fun-facts.js): a few notable things about the game that just ended. Everything comes from
// the recording at once, except the luck of the deal: one short simulation in a worker (or the analysis
// this browser already has). It is kept with the analysis, so the review does not compute it again.
/////////////////////////

async function startFacts(id, watcher) {
  if (state.facts?.id === id) return;
  stopFacts();
  const facts = { id, raw: null, dealLuck: null, watcher, worker: null, seen: new Set(), shown: false };
  state.facts = facts;
  let raw;
  try {
    const response = await fetch(`/replays/${id}.json`);
    raw = response.ok ? await response.json() : null;
  } catch { raw = null; }
  if (state.facts !== facts || !raw || !Array.isArray(raw.players) || !Array.isArray(raw.steps)) return;
  facts.raw = raw;
  if (watcher) { // the game they watched is in their recent games, like the players' own games
    const nameIn = (pid) => raw.players.find((p) => p.id === pid)?.name ?? '';
    rememberReplay({
      id, at: Date.now(), me: 0, ranked: raw.ranked === true,
      players: raw.players.map((p) => p.name), durak: raw.durak ? nameIn(raw.durak) : '',
    });
  }
  const ids = raw.players.map((p) => p.id);
  const useDraw = (draw) => { if (draw) facts.dealLuck = drawLuck(draw, ids); };
  const known = cachedDraw(id, 0);
  if (known !== undefined) {
    useDraw(known);
  } else {
    // the luck of the deal: the same task (and seed) as the review's, so the result can be kept for it
    const worker = new Worker(new URL('./analysis-worker.js', import.meta.url), { type: 'module' });
    facts.worker = worker;
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') { worker.postMessage({ type: 'draw', step: 0 }); return; }
      if (data.type === 'draw') { useDraw(data.draw); rememberDraw(id, 0, data.draw); }
      worker.terminate(); // done, or an error: the facts without the deal
      facts.worker = null;
      if (state.facts === facts) render();
    };
    worker.onerror = () => { worker.terminate(); facts.worker = null; };
    worker.postMessage({ type: 'init', id, luckRollouts: LUCK_ROLLOUTS });
  }
  render();
}

function stopFacts() {
  state.facts?.worker?.terminate();
  state.facts = null;
}

// the list, or nothing when no fact is notable. A fact that comes later (the deal) fades in once.
function funFacts() {
  const facts = state.facts;
  if (!facts?.raw) return null;
  const names = new Map(facts.raw.players.map((p) => [p.id, p.name]));
  const list = factsOf(facts.raw, {
    nameOf: (id) => names.get(id) ?? 'Someone', me: state.myId, dealLuck: facts.dealLuck, streaks: state.streaks,
  });
  if (!list.length) return null;
  const later = facts.shown; // the first list appears with the screen, only what comes later fades in
  facts.shown = true;
  return h('ul', { class: 'fun-facts', 'aria-label': 'Fun facts' }, list.map(({ text }) => {
    const fresh = later && !facts.seen.has(text);
    facts.seen.add(text);
    return h('li', { class: `fun-fact${fresh ? ' fun-fact-new' : ''}` }, text);
  }));
}

// watchers: the facts of the game they watched, in the lobby until the next game starts
function lastGameCard() {
  if (!state.facts?.watcher) return null;
  const list = funFacts();
  return list ? h('section', { class: 'last-game' }, h('h2', { class: 'last-game-title' }, 'Last game'), list) : null;
}

/////////////////////////
// live analysis: the game review (replay-analysis.js) of the running game, for people watching it
// and players who are out. The server sends the recording so far, then every new move, only while
// they may see every hand (ranked: while every player still in the game shows their hand).
/////////////////////////

// I still have cards (or can still draw): I am playing, not watching
function stillPlaying() {
  return state.screen === 'game' && !state.watchers.has(state.myId) && (state.hand.length > 0 || state.drawPile > 0);
}

// the game is over (or I left): the analysis stops, what it computed stays for the replay
function closeLive() {
  state.live?.panel?.destroy();
  state.live = null;
}

const liveNames = (ids) => {
  const names = ids.map(nameOf);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? 'A player';
};

function receiveLive(c) {
  if (state.screen !== 'game') return;
  const live = state.live ??= { raw: null, replay: null, panel: null, open: false, paused: '', viewing: 0 };
  if (c.paused === true) {
    const hiding = Array.isArray(c.hiding) ? c.hiding : [];
    live.paused = `Paused: ${liveNames(hiding)} ${hiding.length === 1 ? 'hides their' : 'hide their'} cards.`;
    live.panel?.pause(live.paused);
    return;
  }
  let data;
  try { data = JSON.parse(c.data); } catch { return; }
  if (!data || !validReplayId(data.id) || !Array.isArray(data.steps)) return;
  live.paused = '';
  live.panel?.resume();
  if (!data.steps.length) return; // it goes on (ranked: everybody shows their cards again), nothing new yet
  const checked = checkReplay(data);
  if (!checked) return;
  if (data.from === 0 || !live.raw || live.raw.id !== data.id) {
    // the game so far (on joining, after a reconnect, or a new game): a fresh panel
    live.panel?.destroy();
    live.panel = null;
    live.raw = data;
    live.replay = checked;
    if (!live.replay.players.some((p) => p.id === live.viewing)) live.viewing = state.myId;
    if (live.open) openLivePanel();
  } else if (data.from === live.raw.steps.length) {
    live.raw.steps.push(...data.steps);
    if (live.panel) live.panel.append(data.steps, checked.steps); // it adds them to live.replay
    else live.replay.steps.push(...checked.steps);
  } // else: a gap (should not happen), the next reconnect sends everything again
}

function openLivePanel() {
  const live = state.live;
  const ids = live.replay.players.map((p) => p.id).sort((a, b) => a - b);
  const names = new Map(live.replay.players.map((p) => [p.id, p.name]));
  if (!ids.includes(live.viewing)) live.viewing = ids.includes(state.myId) ? state.myId : ids[0];
  live.panel ??= analysisPanel({
    live: true, raw: live.raw, replay: live.replay, ids, short,
    nameOf: (id) => (id === state.myId ? 'You' : names.get(id) ?? 'Someone'),
    onView: (id) => { live.viewing = id; render(); },
  });
  if (live.paused) live.panel.pause(live.paused);
  live.panel.start();
}

function toggleLive() {
  const live = state.live;
  if (!live) return;
  live.open = !live.open;
  if (live.open && live.raw) openLivePanel();
  else live.panel?.stop(); // computes only while it is open
  render();
}

function liveButton() {
  if (!state.live || stillPlaying()) return null;
  return h('button', {
    type: 'button', class: `btn ${state.live.open ? 'btn-secondary' : 'btn-ghost'} live-analysis-button`,
    'aria-pressed': state.live.open ? 'true' : 'false', title: 'Who is likely to become the Durak, and how good every move is',
    onclick: toggleLive,
  }, 'Analysis');
}

// the panel under the move text (phones) or next to the table (wide screens); a note while there is nothing yet
function livePanel() {
  const live = state.live;
  if (!live?.open || stillPlaying()) return null;
  if (!live.panel) return h('section', { class: 'analysis' }, h('p', { class: 'small' }, live.paused || 'Waiting for the game…'));
  live.panel.update(0, live.viewing);
  return live.panel.el;
}

// the cards of everyone still playing: for people watching and for players who are already out
function openHands(ids) {
  const rows = ids.filter((id) => (state.openHands.get(id) ?? []).length > 0);
  if (!rows.length) return null;
  return h('section', { class: 'open-hands', 'aria-label': 'The hands of the players' },
    rows.map((id) => h('div', { class: 'open-hand' },
      h('span', { class: 'open-hand-name small' }, nameOf(id)),
      h('div', { class: 'open-hand-cards' },
        sortedHand(state.openHands.get(id)).map((card) =>
          h('img', { class: 'card-img', src: cardImage(card), alt: cardLabel(card), title: cardLabel(card) }))))));
}

// people who joined during the game and watch it: they have no seat, but everybody should see that they
// are there, and their chat bubbles need a head to point at (data-player, see placeBubbles)
function watchersLine() {
  const ids = [...state.watchers].filter((id) => state.players.has(id));
  if (!ids.length) return null;
  return h('span', { class: 'watchers-line' },
    h('span', { class: 'watchers-label' }, 'Watching:'),
    ids.map((id) => h('span', { class: 'watcher', 'data-player': id },
      avatar(nameOf(id), 'avatar-tiny'),
      id === state.myId ? 'You' : nameOf(id))));
}

function sortedHand(cards = state.hand) {
  const trump = state.trumpSuit;
  const isTrump = (card) => (cardSuit(card) === trump ? 1 : 0);
  return [...cards].sort((a, b) => {
    if (state.sortByRank) {
      return isTrump(a) - isTrump(b) || cardRank(a) - cardRank(b) || cardSuit(a) - cardSuit(b);
    }
    return isTrump(a) - isTrump(b) || cardSuit(a) - cardSuit(b) || cardRank(a) - cardRank(b);
  });
}

function playSelected(slot) {
  if (state.selected.size === 0) {
    toast('Select cards in your hand first.');
    return;
  }
  send(outgoing.playCards([...state.selected], slot));
  state.selected = new Set();
  render();
}

function buildGame() {
  const me = state.myId;

  // other players, starting with the one after me (turn order is by id); watchers have no seat
  const watching = state.watchers.has(me);
  const ids = [...state.players.keys()].filter((id) => !state.watchers.has(id)).sort((a, b) => a - b);
  const myIndex = ids.indexOf(me);
  const others = myIndex < 0 ? ids : [...ids.slice(myIndex + 1), ...ids.slice(0, myIndex)];

  const hasSelection = state.selected.size > 0;
  // the round just ended: its cards stay a moment (faded) until the next attack
  const lingering = state.middle.size === 0 && state.lastTable ? state.lastTable : null;
  const table = lingering ? lingering.middle : state.middle;

  const deck = h('div', { class: 'deck' },
    state.drawPile > 0
      ? h('div', { class: 'deck-stack' },
        h('img', { class: 'card-img trump-card', src: cardImage(state.trumpCard), alt: `Trump card: ${cardLabel(state.trumpCard)}` }),
        h('div', { class: 'card-back' }, String(state.drawPile)))
      : h('img', { class: 'card-img', src: trumpImage(state.trumpSuit), alt: `Trump: ${suitLabel(state.trumpSuit)}` }),
    h('p', { class: 'small' }, `Trump: ${suitLabel(state.trumpSuit)}`),
    h('p', { class: 'muted small' }, `${state.drawPile} card${state.drawPile === 1 ? '' : 's'} left`),
    lingering ? h('p', { class: 'small table-note', 'aria-live': 'polite' }, lingering.beaten ? 'Beaten: these cards are out' : 'Picked up') : null);

  const slots = h('div', { class: `slots${hasSelection ? ' slots-active' : ''}${lingering ? ' slots-leaving' : ''}` },
    Array.from({ length: SLOT_COUNT }, (_, slot) => {
      const bottom = table.get(slot);
      const top = table.get(slot + SLOT_COUNT);
      const label = bottom === undefined
        ? `Empty spot ${slot + 1}`
        : `${cardLabel(bottom)}${top === undefined ? ', not beaten yet' : `, beaten by ${cardLabel(top)}`}`;
      return h('button', {
        type: 'button',
        class: `slot${bottom === undefined ? ' slot-empty' : ''}`,
        'aria-label': label,
        onclick: () => playSelected(slot),
      },
      bottom !== undefined ? h('img', { class: 'card-img', src: cardImage(bottom), alt: '' }) : null,
      top !== undefined ? h('img', { class: 'card-img card-top', src: cardImage(top), alt: '' }) : null);
    }));

  const actions = h('div', { class: 'actions' },
    state.actions.ok ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => send(outgoing.action(ClientAction.OK)) }, t('done', 'Done')) : null,
    state.actions.pick_up ? h('button', { type: 'button', class: 'btn btn-danger', onclick: () => send(outgoing.action(ClientAction.PICK_UP)) }, t('pickUp', 'Pick up')) : null,
    state.actions.pass_on ? h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => send(outgoing.action(ClientAction.PASS_ON)) }, t('reflect', 'Reflect')) : null);

  const handCards = sortedHand();
  const hand = h('div', { class: 'hand', role: 'group', 'aria-label': 'Your hand' },
    handCards.map((card) => {
      const selected = state.selected.has(card);
      return h('button', {
        type: 'button',
        class: `hand-card${selected ? ' selected' : ''}${cardSuit(card) === state.trumpSuit ? ' is-trump' : ''}`,
        'aria-pressed': selected ? 'true' : 'false',
        'aria-label': cardLabel(card),
        onclick: () => {
          if (state.selected.has(card)) state.selected.delete(card);
          else state.selected.add(card);
          render();
        },
      }, h('img', { class: 'card-img', src: cardImage(card), alt: '', draggable: 'false' }));
    }));
  hand.style.setProperty('--count', String(Math.max(handCards.length, 1)));

  const myName = state.players.get(me) ?? 'You';
  return h('main', { class: `screen game${state.live?.open && !stillPlaying() ? ' with-analysis' : ''}` },
    h('header', { class: 'topbar' },
      h('span', { class: 'muted small' }, `Room ${state.room}`),
      h('span', { class: 'status-text' }, myStatusText()),
      liveButton(),
      settingsButton(),
      leaveButton()),
    // the whole table in turn order. We play counter-clockwise: the player after me sits to my right,
    // so I am on the far right and play goes right to left, then wraps around to me
    h('section', { class: 'opponents', 'aria-label': 'Players in turn order, counter-clockwise' },
      h('span', { class: 'turn-arrow turn-wrap', title: 'then back to you', 'aria-hidden': 'true' }, '↻'),
      [...(watching ? [] : [me]), ...others].filter((id) => state.players.has(id)).reverse().flatMap((id, i) => [
        i > 0 ? h('span', { class: 'turn-arrow', 'aria-hidden': 'true' }, '‹') : null,
        seat(id, id === me ? 'You' : nameOf(id), id === me),
      ])),
    h('div', { class: 'turn-hint muted small' }, nextRoundText(ids) ?? '', watchersLine()),
    livePanel(),
    h('section', { class: 'table', 'aria-label': 'Table' }, deck, slots),
    openHands(ids),
    watching ? h('section', { class: 'me' },
      h('p', { class: 'muted small watching-note' }, 'You are watching this game. You play from the next one on.',
        state.rankedRoom && !state.openHands.size ? ' The players keep their cards hidden.' : ''),
      chatBox()) : null,
    watching ? null : h('section', { class: 'me' },
      h('div', { class: 'me-info' },
        avatar(myName, 'avatar-small'),
        h('span', {}, myName),
        h('span', { class: `tag tag-role-${roleOf(me)}` }, roleText(me)),
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-small',
          onclick: () => {
            state.sortByRank = !state.sortByRank;
            storage.set(SORT_KEY, state.sortByRank ? '1' : '0');
            render();
          },
        }, state.sortByRank ? 'Sort: rank' : 'Sort: suit'),
        showCardsToggle(),
        settingsButton('settings-phone')), // phones: here instead of the top row (web/css/settings.css)
      chatBox(),
      actions),
    watching || !handCards.length ? null : h('p', { class: 'hint muted small' },
      hasSelection
        ? `${state.selected.size} selected: click a spot on the table to play`
        : 'Select cards, then click a spot on the table'),
    watching || !handCards.length ? null : hand);
}

// a design's wanted poster of the Durak (end-poster.js): name, and whether Durak Ranked can tell the rating
function durakPosterArgs() {
  return [state.durak ? state.durakName || nameOf(state.durak) : '', state.accounts.has(state.durak) && state.account.signedIn];
}

function buildGameOver() {
  const iAmDurak = state.screen === 'durak';
  // the durak may already have left the room (leaving a ranked game counts as a loss)
  const durakName = state.durakName || nameOf(state.durak);
  return h('main', { class: 'screen gameover' },
    h('div', { class: 'panel gameover-panel' },
      durakPoster(...durakPosterArgs())
        ?? h('img', { class: 'gameover-img', src: iAmDurak ? themeAsset('end', 'durak', '/assets/icons/durak_end.png') : themeAsset('end', 'king', '/assets/icons/king_end.png'), alt: '' }),
      // durak 0: the last players ran out of cards at the same time
      h('h1', {}, iAmDurak ? t('youDurak', 'You are the Durak!')
        : state.durak ? t('otherDurak', '{name} is the Durak!', { name: durakName }) : t('draw', 'Draw! Nobody is the Durak.')),
      h('p', { class: 'muted' }, iAmDurak ? 'Better luck next time.' : 'Well played, you made it out.'),
      funFacts(),
      h('div', { class: 'login-buttons' },
        h('button', {
          type: 'button',
          class: 'btn btn-primary btn-large',
          onclick: () => send(outgoing.action(ClientAction.LOBBY)),
        }, 'Back to the lobby'),
        state.lastReplay ? h('button', {
          type: 'button', class: 'btn btn-secondary btn-large', onclick: () => openReplay(state.lastReplay, state.myId),
        }, 'Watch replay') : null,
        leaveButton())));
}

/////////////////////////
// start
/////////////////////////

applyTheme(readTheme());
// a design brings its own images and labels: show them (the home screen has none, and keeps typed text)
installSettingsButton(); // the design, card faces and card back (web/js/settings.js)
onThemeChange(() => {
  if (state.screen !== 'login') render();
});
const rankedSignInReturn = takeRankedSignInCode(); // before the first render: it restores ?room=…
render();
connection.connect();
{
  // a replay link (?replay=…): open it, as the player you were if this browser played that game
  const id = new URLSearchParams(location.search).get('replay');
  if (validReplayId(id)) openReplay(id, recentReplays().find((g) => g.id === id)?.me ?? 0);
}
Promise.all([loadAccountConfig(), loadThemes()]).then(() => {
  state.account.available = accountsAvailable();
  if (rankedSignInReturn) finishRankedSignIn(rankedSignInReturn);
  else autoSignInFromRanked();
  if (homeView) { // the sign-in form needs the sign-up link from the config
    // keep what the player already typed (on a slow connection the config comes seconds later)
    const typed = ['name', 'room'].map((id) => [id, document.getElementById(id)?.value]);
    const focused = document.activeElement?.id;
    loginView = null;
    homeView = null;
    render();
    for (const [id, value] of typed) {
      const input = document.getElementById(id);
      if (input && typeof value === 'string') input.value = value;
    }
    if (focused) document.getElementById(focused)?.focus();
  }
  autoSignIn();
  render();
});
