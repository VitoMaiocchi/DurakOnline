import { Connection } from './connection.js';
import {
  MessageType, GameState, ClientAction, RoomEdit, SLOT_COUNT, SPEEDRUN_MOVE_SECONDS, RANKED_IDLE_SECONDS, RANKED_IDLE_WARNING_SECONDS,
  cardImage, trumpImage, cardLabel, suitLabel, cardSuit, cardRank,
  outgoing, numberKeyedMap, SUITS,
} from './protocol.js';
import {
  readTheme, applyTheme, loadThemes, onThemeChange, setThemeAccess, themeAsset, t,
} from './theme.js';
import { installSettingsButton, settingsButton, readSeats, onSeatsChange, readCardHelp, onCardHelpChange } from './settings.js';
import { uselessCards, onlySpot, goesWith, whyNot } from './move-help.js';
import { installBugReports, installBugButton, bugButton, bugReportsOnline, setBugToast, receiveBugReportList } from './bug-report.js';
import { markScreen } from './screen-marks.js';
import { updateEffects } from './effects.js';
import { rememberFocus } from './keep-focus.js';
import { captureScene, animateScene, forgetScene, callout, showCallouts, readMotion } from './motion.js';
import { durakPoster, prepareDurakPoster, resetPoster, onPosterChange } from './end-poster.js';
import { h, svg } from './dom.js';
import { tr, trServer, cardsWord } from './i18n.js';
import { countVisit, countFinishedGame, playedBefore } from './visits.js';
import { coachHint, introLines } from './coach.js';
import { replayView, loadReplay, recentReplays, rememberReplay, validReplayId, checkReplay, short } from './replay.js';
import { analysisPanel, cachedDraw, gradeBadge, rememberDraw, LUCK_ROLLOUTS } from './replay-analysis.js';
import { drawLuck } from './analysis.js';
import { factsOf } from './fun-facts.js';
import { rankingsTab, profileTab, friendsTab, historyTab, loadFriends, isFriend, openPlayerSheet } from './tabs.js';
import { recordsOfGame, recordsTab } from './records-tab.js';
import { arenaTab, receiveBotList } from './arena-tab.js';
import { puzzlesTab, dailyPuzzleSolved } from './puzzles.js';
import { initPresence, shareFriends, clearPresence, receivePresence, presenceOf, onPresence, onFriendsChanged, PRESENCE_TEXT } from './presence.js';
import {
  loadAccountConfig, accountsAvailable, hasStoredSession,
  signIn, signOut, freshAccessToken, forgetSession,
  rankedSite, startRankedSignIn, takeRankedSignInCode, signInWithCode,
  signUp, takeSignupReturn, confirmSignup,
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
  tab: 'play',               // on the login screen: play | puzzles | history | records | rankings | friends | profile
  joining: false,            // waiting for the server to accept create/join
  room: '',
  rankedRoom: false,         // ranked rooms: Durak Ranked accounts only
  deckCards: 52,             // the room plays with 52 or 36 cards
  speedrun: false,           // speedrun rooms: a few seconds for every move (Room::checkMoveTimer)
  moveUntil: 0,              // ... when the time for this move is up, 0 = no clock runs
  slow: new Map(),           // ranked: who loses the game if they do not move soon, id -> until when (Room::checkIdlePlayers)
  openRoom: false,           // open rooms are listed on everybody's home screen
  // open rooms anyone can join, shown on the Play tab: [{ code, ranked, players: [names] }] (null = not loaded)
  openRooms: null,
  maxPlayers: 8,
  // chat: the last message of every player, shown as a speech bubble: id -> { text, at, until }
  bubbles: new Map(),
  // reactions (TB, 67, ...): they pop up over the head like bubbles but are not part of the chat: id -> { id, quiet, at, until }
  reactions: new Map(),
  // every chat message since joining the room, for the chat panel: [{ player, name, text, at }]
  chatLog: [],
  chatOpen: false,
  chatUnread: 0,
  chatQuiet: false, // watchers and players who are out: messages only for them (see canChatQuietly)
  // a vote to end the running game without a result (Room::voteStop): { voters, votes, until } or null
  stopVote: null,
  // the first move waits: a player with 5 or more cards of one suit may ask for new cards (Room::deal).
  // { mine: it is me who may ask, until } or null
  reshuffle: null,
  openDaily: '',             // open today's puzzle: 'leaving' the room for it, 'ready' in the new session after that
  tutorial: false,           // "Learn to play": a game against bots, with hints (coach.js)
  coachOff: false,           // the player hid the hints
  lastReplay: '',            // recording of the game that just ended (see replay.js)
  replayView: null,          // the replay being watched, shown instead of the screen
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
  done: new Set(),           // attackers whose Done counts right now (shown on their seat until it no longer counts)
  pickedUp: false,           // the defender picked up: the attackers may still throw in, then press Done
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
const RANKED_ROOM_KEY = 'durak.rankedRoom';
const SORT_KEY = 'durak.sortByRank';
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
};

// played here before visits were counted (visits.js): not a new visitor
const knownPlayer = recentReplays().length > 0 || !!storage.get(NAME_KEY);
state.sortByRank = storage.get(SORT_KEY) === '1';

// the skins of the original desktop client
const AVATARS = {
  danil: 'player.png',
  danilpolo: 'player.png',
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
  return state.players.get(id) ?? tr('Someone');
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
    if (status === 'online') bugReportsOnline(); // a bug report that waited for the connection
    render();
  },
  onSession({ clientId, resumed }) {
    state.myId = clientId;
    if (!resumed) {
      // a new session on the server: it does not know our account (yet)
      state.account.signedIn = false;
      state.account.busy = false;
      if (state.openDaily) state.openDaily = 'ready';
      if (state.screen !== 'login') {
        // the server forgot us (restart or we were away longer than the grace period)
        resetToLogin();
        toast(tr('Your connection was lost for too long. Please join again.'));
      }
      autoSignIn();
    }
    // resumed sessions get an AUTH_UPDATE from the server
    countVisit(knownPlayer, (link, first) => connection.send(outgoing.visit(link, first)));
    render();
    requestRoomList();
  },
  onMessage: handleMessage,
});

function send(text) {
  if (!connection.send(text)) toast(tr('Not connected right now, please wait a moment.'));
}

// the bug button (bug-report.js): the state for a report, without what is private (chat, friends,
// invites; the account only by name)
installBugReports({
  send: (text) => connection.send(text),
  state: () => {
    const { bubbles, reactions, chatLog, friends, invites, account, live, facts, ...rest } = state;
    return {
      ...rest,
      chatMessages: chatLog.length,
      account: { available: account.available, signedIn: account.signedIn, username: account.username },
      live: live && { open: live.open, paused: live.paused, viewing: live.viewing, raw: live.raw },
      facts: facts && { id: facts.id, watcher: facts.watcher, shown: facts.shown },
      replayView: state.replayView ? true : null,
      tutorialIntroShown: introShown,
    };
  },
});
initPresence((text) => connection.send(text));
onPresence(() => render());
onPosterChange(() => render()); // the Durak's rating for a wanted poster has arrived
const forgetFriends = () => { state.friends = { list: null, loading: false, error: '', invited: new Map() }; };
onFriendsChanged(() => { forgetFriends(); render(); }); // loaded again with the new names

function resetToLogin() {
  Object.assign(state, {
    screen: 'login', tab: 'play', joining: false, room: '', rankedRoom: false, deckCards: 52, speedrun: false, moveUntil: 0, slow: new Map(), openRoom: false, players: new Map(), ready: new Set(),
    offline: new Set(), durak: 0, durakName: '', accounts: new Set(), bots: new Set(), watchers: new Set(), openHands: new Map(), shownHands: new Set(), lastReplay: '',
    friends: { list: null, loading: false, error: '', invited: new Map() },
    bubbles: new Map(),
    reactions: new Map(),
    chatLog: [],
    chatOpen: false,
    chatUnread: 0,
    gameEnding: null,
    stopVote: null,
    reshuffle: null,
    tutorial: false,
    coachOff: false,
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
    attackers: [], idle: [], done: new Set(), pickedUp: false, actions: { ok: false, pick_up: false, pass_on: false },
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
    toast(tr('Could not reach Durak Ranked. You can still play as a guest.'));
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
    toast(error instanceof Error ? tr(error.message) : tr('Sign-in failed.'));
    loginView?.openSignIn();
  }
}

// Complete an account flow after returning with a one-time code.
async function finishAccountReturn(returned, complete) {
  if (returned.error) {
    toast(tr(returned.error));
    return;
  }
  state.account.busy = true;
  render();
  try {
    await complete(returned);
    state.account.busy = false;
    autoSignIn(); // continues as with a saved sign-in (now, or once connected)
  } catch (error) {
    state.account.busy = false;
    toast(error instanceof Error ? tr(error.message) : tr('Sign-in failed.'));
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
  const screenBefore = state.screen;
  switch (type) {
    case MessageType.SEND_POPUP: {
      if (typeof c.error !== 'string') break;
      state.joining = false;
      if (state.screen === 'game' && seatNotice(c.error)) break;
      toast(trServer(c.error));
      if (state.tutorial) explainNotice(c.error);
      break;
    }

    case MessageType.ROOM_UPDATE:
      if (typeof c.code === 'string') {
        state.room = c.code;
        setRoomInUrl(c.code);
      }
      state.rankedRoom = c.ranked === true;
      state.deckCards = c.deck === 36 ? 36 : 52;
      state.speedrun = c.speedrun === true;
      {
        // whole seconds: an update in the middle of a move must not push the clock back a little
        const until = c.move_seconds > 0 ? Date.now() + c.move_seconds * 1000 : 0;
        if (!until || Math.abs(until - state.moveUntil) >= 1000) state.moveUntil = until;
        const before = state.slow;
        state.slow = new Map(Object.entries(c.idle_seconds ?? {}).map(([key, seconds]) => {
          const id = Number(key);
          const end = Date.now() + seconds * 1000;
          return [id, before.has(id) && Math.abs(end - before.get(id)) < 1000 ? before.get(id) : end];
        }));
        if (state.slow.has(state.myId) && !before.has(state.myId)) navigator.vibrate?.([200, 100, 200]);
      }
      state.openRoom = c.open === true;
      state.tutorial = c.tutorial === true;
      state.stopVote = c.stop_seconds > 0 && Array.isArray(c.stop_voters) && Array.isArray(c.stop_votes)
        ? { voters: new Set(c.stop_voters), votes: new Set(c.stop_votes), until: Date.now() + c.stop_seconds * 1000 }
        : null;
      state.reshuffle = c.reshuffle_seconds > 0
        ? { mine: c.reshuffle_offer === true, until: Date.now() + c.reshuffle_seconds * 1000 }
        : null;
      break;

    case MessageType.CHAT_NOTIFY: {
      if (typeof c.text !== 'string' || !state.players.has(c.player)) return;
      const now = Date.now();
      if (typeof c.reaction === 'string' && c.reaction) { // a reaction: over the head only, not in the chat
        if (!REACTION_BY_ID.has(c.reaction)) return; // one this version doesn't know yet
        state.reactions.set(c.player, { id: c.reaction, quiet: c.quiet === true, at: now, until: now + REACTION_MS });
        setTimeout(placeBubbles, REACTION_MS + 50);
        placeBubbles();
        return;
      }
      const ms = Math.min(BUBBLE_MAX_MS, BUBBLE_MIN_MS + c.text.length * BUBBLE_MS_PER_CHAR);
      const text = c.text.slice(0, CHAT_MAX_CHARS);
      const quiet = c.quiet === true;
      state.bubbles.set(c.player, { text, quiet, at: now, until: now + ms });
      setTimeout(placeBubbles, ms + 50);
      placeBubbles();
      addToChatLog(c.player, text, now, quiet);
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
        toast(trServer(c.error));
        if (c.error.includes('no longer valid')) forgetSession();
      }
      // the private designs: a player whose saved sign-in is still being checked keeps the old key meanwhile
      if (state.account.signedIn) setThemeAccess(c.theme_key);
      else if (!hasStoredSession()) setThemeAccess('');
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
          players: [...state.players.keys()].sort((a, b) => a - b).map((id) => (id === state.myId ? 'You' : nameOf(id))), // stored in English
          durak: next === 'durak' ? 'You' : (state.durakName || (state.durak ? nameOf(state.durak) : '')),
        });
      }
      if (next === 'gameover' || next === 'durak') countFinishedGame((link, first) => connection.send(outgoing.visit(link, first)));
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
      if (next === 'game' && state.screen !== 'game' && state.tutorial && !introShown) {
        introShown = true;
        setTimeout(openTutorialIntro, 300); // once the table is drawn
      }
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
        toast(tr('People watching can see all hands and a live analysis of this game.'));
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
      if (state.reshuffle) state.selected = new Set(); // probably new cards for everyone
      break;

    case MessageType.BATTLE_STATE_UPDATE: {
      const pickedUp = c.picked_up === true;
      // the defender just picked up: everyone sees it on the seat (the server tells only the attackers)
      if (pickedUp && !state.pickedUp && c.defender) {
        callout(c.defender, c.defender === state.myId ? tr('You pick up') : tr('Picks up!'), 'take');
      }
      state.defender = c.defender ?? 0;
      state.attackers = c.attackers ?? [];
      state.idle = c.idle ?? [];
      state.done = new Set(Array.isArray(c.done) ? c.done : []);
      state.pickedUp = pickedUp;
      break;
    }

    case MessageType.INVITE_NOTIFY:
      receiveInvite(c);
      return; // renders itself once the friendship is checked

    case MessageType.BOT_LIST_UPDATE:
      receiveBotList(c);
      return; // the Bots tab draws itself

    case MessageType.BUG_REPORT_LIST_UPDATE:
      receiveBugReportList(c);
      return; // the bug form draws it

    case MessageType.AVAILABLE_ACTION_UPDATE:
      state.actions = { ok: !!c.ok, pick_up: !!c.pick_up, pass_on: !!c.pass_on };
      break;

    default:
      return; // unknown message: ignore
  }
  // a new screen is drawn at once: the flights compare it with the next one (the deal starts from an empty table,
  // and "game starts" and "cards dealt" often arrive together); changes within a screen wait for the next frame
  if (state.screen !== screenBefore) render();
  else scheduleRender();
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
  toast(tr('{0} invites you to their room.', c.from_name));
  render();
}

function joinInvite(invite) {
  state.invites = state.invites.filter((i) => i !== invite);
  state.joining = true;
  send(outgoing.connect(state.account.username, invite.room, false));
  render();
}

// the Friends tab: join a friend's room (they are in it, see presence.js roomOf)
function joinFriendRoom(room) {
  if (state.joining || state.screen !== 'login') return;
  state.joining = true;
  send(outgoing.connect(state.account.username, room, false));
  render();
}

function inviteCards() {
  const now = Date.now();
  state.invites = state.invites.filter((i) => now - i.at < INVITE_MAX_AGE_MS);
  if (!state.invites.length || !state.account.signedIn) return null;
  return h('section', { class: 'invites', 'aria-label': tr('Invites') }, state.invites.map((invite) =>
    h('div', { class: 'invite-card' },
      h('span', { class: 'invite-text' },
        h('strong', {}, invite.fromName),
        invite.ranked ? tr(' invites you to a ranked room') : tr(' invites you to a casual room')),
      h('button', {
        type: 'button', class: 'btn btn-primary btn-small', disabled: state.joining || state.status !== 'online',
        onclick: () => joinInvite(invite),
      }, tr('Join')),
      h('button', {
        type: 'button', class: 'btn btn-ghost btn-small',
        onclick: () => { state.invites = state.invites.filter((i) => i !== invite); render(); },
      }, tr('Not now')))));
}

// a friend's status: a green dot and "online", "in a room", "watching a game" or "playing" (nothing when offline)
function presenceTag(userId) {
  const status = presenceOf(userId);
  if (!status) return null;
  return h('span', { class: `presence presence-${status}` }, h('span', { class: 'presence-dot', 'aria-hidden': 'true' }), tr(PRESENCE_TEXT[status]));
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
    friends.error = error instanceof Error ? tr(error.message) : tr('Could not load your friends.');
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
  else if (!friends.list) content = h('p', { class: 'muted small' }, tr('Loading your friends…'));
  else if (!friends.list.length) {
    content = h('p', { class: 'muted small' }, tr('No Durak Ranked friends yet. Add them in the Friends tab, or send the invite link.'));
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
          ? h('span', { class: 'tag tag-ok' }, tr('in the room'))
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
          }, justInvited ? tr('Invited ✓') : tr('Invite')));
    }));
  }
  return h('section', { class: 'lobby-friends', 'aria-labelledby': 'lobby-friends-title' },
    h('h2', { id: 'lobby-friends-title', class: 'tab-subtitle' }, tr('Invite your friends')),
    content);
}

/////////////////////////
// dom helpers
/////////////////////////

function toast(text) {
  const box = document.getElementById('toasts');
  if (box.lastChild?.textContent === text) box.lastChild.remove(); // the same again: not twice below each other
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
  const closeButton = h('button', { type: 'button', class: 'btn btn-ghost btn-small' }, tr('Close'));
  const dialog = h('dialog', { class: 'sheet rules-sheet', 'aria-labelledby': 'rules-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'rules-title' }, tr('Rules')), closeButton),
    h('div', { class: 'sheet-body rules-body' },
      h('p', {}, tr('Get rid of all your cards. There is no winner, only one loser: the last player still holding cards is the '),
        h('strong', {}, tr('Durak')), tr(' (the fool).')),
      section(tr('Setup'),
        tr('2 to 8 players (ranked: 3 to 8), one deck of 52 cards (2 up to Ace).'),
        tr('Casual rooms can also play with 36 cards (6 up to Ace), with 2 to 5 players.'),
        tr('Everyone gets 6 cards. The last card of the deck is turned face up: its suit is trump for the whole game.'),
        tr('If you are dealt 5 or more cards of one suit, you can ask for new cards before the first move: everyone gets a new hand '
          + 'and there is a new trump. The game waits up to 15 seconds for your choice.'),
        tr('The player with the lowest trump (a random player if nobody has one) starts the first attack, on the next player in turn order.'),
        tr('Rematch with exactly the same players in the same room: the player after the last Durak starts instead. '
          + 'If someone joins or leaves, or the last game was a draw, the lowest trump starts again.'),
        tr('Play goes counter-clockwise: the row of players at the top of the table shows the order.')),
      section(tr('Attacking'),
        tr('The attacker opens with any card, or several cards of the same rank.'),
        tr('After that, the attacker and the co-attacker (the player after the defender) can throw in more cards, '
          + 'but only of a rank that is already on the table.'),
        tr('At most 6 attacking cards per round (5 in the very first round), and never more than the defender holds.')),
      section(tr('Defending'),
        tr('Beat each attacking card with a higher card of the same suit, or with any trump. '
          + 'A trump can only be beaten by a higher trump.'),
        h('span', {}, h('strong', {}, tr('Pass on: ')), tr('before you beat anything, you can play a card of the same rank as the attack. '
          + 'The attack then goes on to the next player, who becomes the defender. '
          + 'Not in the first round, and only if the next player has enough cards to answer.')),
        h('span', {}, h('strong', {}, tr('Reflect: ')), tr('if you hold the trump of that rank, you can just show it instead '
          + '(the Reflect button): the attack passes on the same way and you keep the card.')),
        h('span', {}, h('strong', {}, tr('Pick up: ')), tr('if you can not or do not want to defend, take all cards on the table. '
          + 'The attackers may still throw in matching cards for you to take, then you skip your turn to attack.'))),
      section(tr('End of a round'),
        tr('When every attack is beaten and the attackers press Done, the cards on the table are discarded. '
          + 'The defender attacks next.'),
        tr('If the defender picked up, the player after the defender attacks next.'),
        tr('Everyone draws back up to 6 cards: the attackers first, the defender last.')),
      section(tr('End of the game'),
        tr('Once the deck is empty, players who have no cards left are out and safe.'),
        tr('The last player holding cards is the Durak. If the last players run out at the same moment, it is a draw.'),
        tr('In ranked rooms, leaving a game while you still hold cards counts as a loss.'),
        tr('In ranked rooms, whoever makes no move for {0} minutes loses the game. A clock shows the last {1} seconds. (Speedruns have their own clock.)',
          RANKED_IDLE_SECONDS / 60, RANKED_IDLE_WARNING_SECONDS))));
  closeButton.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  closeButton.focus();
}

// ---- "Learn to play": a game against 4 bots with hints (coach.js, Room on the server) ----
let introShown = false; // the first lesson, once per page

function startTutorial() {
  if (state.status !== 'online') {
    toast(tr('Connecting to the server… try again in a moment.'));
    return;
  }
  if (state.joining) return;
  const typed = document.getElementById('name')?.value.trim();
  const name = state.account.signedIn ? state.account.username : (typed || storage.get(NAME_KEY) || tr('Player'));
  state.joining = true;
  send(outgoing.connect(name.slice(0, 20), '', false, false, true));
  render();
}

function openTutorialIntro() {
  if (state.screen !== 'game' || document.querySelector('.tutorial-intro')) return;
  const go = h('button', { type: 'button', class: 'btn btn-primary btn-large' }, tr("Got it, let's play"));
  const dialog = h('dialog', { class: 'sheet tutorial-intro', 'aria-labelledby': 'tutorial-title' },
    h('div', { class: 'sheet-head' }, h('h2', { id: 'tutorial-title' }, tr('Durak in 1 minute'))),
    h('div', { class: 'sheet-body rules-body' },
      h('ol', { class: 'tutorial-steps' }, introLines(state.trumpSuit).map((line) => h('li', {}, line))),
      h('p', { class: 'muted small' }, tr('You play against 4 bots. They wait 2 seconds between their moves, take your time.')),
      go));
  go.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  go.focus();
}

// Learn to play: the first time a notice names a rule the hints do not cover, a word on what it means
const EXPLAINED = [
  [/reflected\.$/, tr('Reflect: the defender showed the trump of the same rank as the attack. The attack moves on to the next player, who has to defend now.')],
  [/passed on\.$/, tr('Pass on: the defender added a card of the same rank instead of beating it. Now the next player has to defend against all those cards.')],
  [/picked up all cards\.$/, tr('Picking up: whoever can not (or does not want to) defend takes all cards from the table, and does not attack next.')],
];
const explained = new Set();
function explainNotice(text) {
  for (const [pattern, explanation] of EXPLAINED) {
    if (!pattern.test(text) || explained.has(pattern)) continue;
    explained.add(pattern);
    setTimeout(() => toast(`💡 ${explanation}`), 600);
  }
}

// the coach box above the hand, and which card, spot and button glow
function currentCoachHint() {
  if (!state.tutorial || state.coachOff || state.gameEnding || state.watchers.has(state.myId)) return null;
  return coachHint({
    hand: state.hand, middle: state.middle, trump: state.trumpSuit, drawPile: state.drawPile,
    me: state.myId, defender: state.defender, attackers: state.attackers, actions: state.actions, reshuffle: state.reshuffle,
    name: (id) => (id === state.myId ? tr('you') : nameOf(id)),
  });
}

function coachBox(hint) {
  if (!state.tutorial || state.watchers.has(state.myId) || state.gameEnding) return null;
  if (!hint) {
    return h('div', { class: 'coach coach-off' },
      h('button', { type: 'button', class: 'btn btn-ghost btn-small', onclick: () => { state.coachOff = false; render(); } }, tr('💡 Show hints')));
  }
  return h('section', { class: `coach coach-${hint.tone}`, 'aria-live': 'polite', 'aria-label': tr('Hint') },
    h('div', { class: 'coach-head' },
      h('strong', { class: 'coach-title' }, hint.tone === 'act' ? '👉 ' : hint.tone === 'done' ? '' : '⏳ ', hint.title),
      h('button', {
        type: 'button', class: 'btn btn-ghost btn-small coach-hide', title: tr('Hide the hints'),
        onclick: () => { state.coachOff = true; render(); },
      }, tr('Hide'))),
    hint.text.map((line) => h('p', { class: 'coach-line' }, line)));
}

/////////////////////////
// replays (replay.js)
/////////////////////////

let replayLoading = '';
// step: the move to open at (0 = the deal); kept in the link as &step=, so a shared link opens there too
async function openReplay(id, me = 0, step = 0) {
  if (!validReplayId(id) || replayLoading) return;
  replayLoading = id;
  try {
    const replay = await loadReplay(id);
    state.replayView?.destroy();
    state.replayView = replayView(replay, { avatar, me, onClose: closeReplay, start: step });
    setUrlParam('replay', id);
    setUrlParam('step', step > 0 ? String(step) : '');
    render();
    state.replayView.root.focus({ preventScroll: true });
  } catch (error) {
    toast(error instanceof Error ? tr(error.message) : tr('Could not load the replay.'));
    setUrlParam('replay', '');
    setUrlParam('step', '');
  } finally {
    replayLoading = '';
  }
}

function closeReplay() {
  state.replayView?.destroy();
  state.replayView = null;
  setUrlParam('replay', '');
  setUrlParam('step', '');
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
    h('summary', {}, tr('Recent games ({0})', games.length)),
    h('ul', { class: 'recent-list' }, games.map((g) => h('li', { class: 'recent-game' },
      h('div', { class: 'recent-text' },
        h('strong', {}, g.durak === 'You' ? tr('You were the Durak') : g.durak ? tr('{0} was the Durak', g.durak) : tr('Draw')),
        h('span', { class: 'muted small' }, `${when(g.at)}${g.ranked ? ` · ${tr('Ranked')}` : ''} · ${g.players.map((p) => (p === 'You' ? tr('You') : p)).join(', ')}`)),
      h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => openReplay(g.id, g.me) }, tr('Watch'))))));
}

function avatar(name, extraClass = '') {
  return h('img', { class: `avatar ${extraClass}`, src: avatarFor(name), alt: '', draggable: 'false' });
}

// ---- the screen stays on during a game: waiting for the others is long enough for a phone to go to sleep ----
// The browser ends the lock by itself when the page is hidden, so it is asked for again when it is back.
let wakeLock = null;        // the lock, or 'asking' until the browser answers
async function updateWakeLock() {
  const wanted = state.screen === 'game' && !document.hidden;
  if (!wanted) {
    if (wakeLock && wakeLock !== 'asking') { wakeLock.release().catch(() => {}); wakeLock = null; }
    return;
  }
  if (wakeLock || !navigator.wakeLock) return;
  wakeLock = 'asking';
  try {
    const lock = await navigator.wakeLock.request('screen');
    wakeLock = lock;
    lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
    updateWakeLock(); // the game may have ended meanwhile
  } catch { wakeLock = null; } // refused (low battery): the screen turns off as usual
}
document.addEventListener('visibilitychange', updateWakeLock);

/////////////////////////
// screens
/////////////////////////

let loginView = null; // the Play tab (kept while the home screen is shown, so typed text stays)
let homeView = null;  // the home screen: logo, tabs and the current tab

// A move brings about three messages at once (cards, roles, buttons). Each used to rebuild the whole screen, measure
// every card and start the flights again; now they only change the state, and the screen is drawn once in the next
// frame (scheduleRender). A direct render() draws at once and takes the waiting frame with it.
let renderFrame = 0;
function scheduleRender() {
  if (!renderFrame) renderFrame = requestAnimationFrame(() => { renderFrame = 0; render(); });
}

// builds the screen for the state as it is now; keyboard focus stays where it was
function render() {
  const restoreFocus = rememberFocus(document.getElementById('app'));
  drawScreen();
  restoreFocus();
}

function drawScreen() {
  updateWakeLock();
  if (renderFrame) { cancelAnimationFrame(renderFrame); renderFrame = 0; }
  const app = document.getElementById('app');
  document.body.dataset.screen = state.replayView ? 'replay' : state.screen;
  renderBanner();
  updateChatUi();
  if (state.replayView) { // a replay is shown on top of everything; the room goes on behind it
    if (app.firstChild !== state.replayView.root) app.replaceChildren(state.replayView.root);
    updateEffects('replay'); // the design's background is as calm as during a game
    forgetScene();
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
    forgetScene();
    return;
  }
  loginView = null;
  homeView = null;
  const builders = { lobby: buildLobby, game: buildGame, gameover: buildGameOver, durak: buildGameOver };
  // the chat input is one element that moves into every new screen: keep its focus and cursor
  const chatFocused = document.activeElement === chatInput;
  const selection = [chatInput.selectionStart, chatInput.selectionEnd];
  const scene = captureScene(app); // where the cards were, so they can fly to their new places (motion.js)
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
  animateScene(scene, app, {
    screen: state.screen, me: state.myId, hand: state.hand, middle: state.middle, counts: state.cardCounts,
    drawPile: state.drawPile, attackers: state.attackers, defender: state.defender,
    ids: [...state.players.keys()].filter((id) => !state.watchers.has(id)),
  });
  showCallouts(); // on the seats just drawn
}

// ---- chat: type a message, it appears as a speech bubble over your head ----
const CHAT_MAX_CHARS = 120;
const PHONE = window.matchMedia('(max-width: 720px)');
const BUBBLE_MIN_MS = 5000;
const BUBBLE_MS_PER_CHAR = 70;
const BUBBLE_MAX_MS = 12000;

const chatInput = h('input', {
  class: 'chat-input', maxlength: CHAT_MAX_CHARS, placeholder: tr('Say something…'),
  'aria-label': tr('Chat message'), autocomplete: 'off', enterkeyhint: 'send',
});

function submitChat(event) {
  event.preventDefault();
  const text = chatInput.value.trim();
  if (!text) return;
  send(outgoing.chat(text, canChatQuietly() && state.chatQuiet));
  chatInput.value = '';
}

// Watchers and players who are out can hide their messages from the players who still play: talk about
// the game without disturbing (or helping) them. The server decides who gets such a message (Room::chat).
function canChatQuietly() {
  return state.screen === 'game' && !state.replayView
    && (state.watchers.has(state.myId) || (state.drawPile === 0 && state.hand.length === 0));
}
const QUIET_HINT = tr('Hide from active players: only finished players and watchers see your messages');
const quietToggle = h('button', {
  type: 'button', class: 'btn btn-ghost btn-small chat-quiet-toggle', title: QUIET_HINT,
  onclick: () => {
    state.chatQuiet = !state.chatQuiet;
    updateChatUi();
    chatInput.focus({ preventScroll: true });
  },
});

// ---- reactions: a button next to the chat opens a small menu; the chosen one pops up over my head for
// everyone in the room, like a bubble, but it is not part of the chat. The server passes on any id of the
// right form (msg_handler.cpp validReaction), so a new reaction only needs an entry here (and its look in style.css).
// name: only for screen readers; art: what pops up (and what the menu shows), no text label
const REACTIONS = [
  { id: 'tb', name: 'Trumpfbait', art: tbArt },
  { id: '67', name: 'Six seven', art: r67Art },
  { id: 'leiterweiter', name: 'Leiterweiter', art: ladderArt },
  { id: 'allianz', name: 'Allianz', art: allianceArt },
  { id: 'haeppchen', name: 'Häppchenweise', art: morselArt },
  { id: 'dance', name: 'Clemens Tanz', art: danceArt },
  { id: 'laugh', name: 'Laughing king', art: laughArt },
  { id: 'queen', name: 'Angry queen', art: queenArt },
  { id: 'jack', name: 'Crying jack', art: jackArt },
  { id: 'blunder', name: 'Blunder', art: blunderArt },
  { id: 'keineschande', name: 'Keine Schande', art: pickUpArt },
  { id: 'done', name: tr('Done'), art: doneArt },
  { id: 'leg', name: 'Leg jetzt!', art: legArt },
  { id: 'speedrun', name: 'Speedrun', art: speedrunArt },
];
const REACTION_BY_ID = new Map(REACTIONS.map((r) => [r.id, r]));
const REACTION_MS = 3500;

// Trumpfbait: a trump card on a fishing hook, swinging on its line (the suit is this game's trump)
function tbArt() {
  const suit = state.screen === 'game' && state.trumpCard ? SUITS[state.trumpSuit] : 'hearts';
  const symbol = { clubs: '♣', spades: '♠', diamonds: '♦', hearts: '♥' }[suit];
  return h('span', { class: 'rtb' },
    h('span', { class: 'rtb-line' }),
    h('span', { class: 'rtb-hook' }),
    h('span', { class: `rtb-card rtb-${suit}` },
      h('span', { class: 'rtb-suit' }, symbol),
      h('span', { class: 'rtb-text' }, 'TB'),
      h('span', { class: 'rtb-suit rtb-suit-low' }, symbol)));
}

// 67: the 6 and the 7 juggled by two hands, one under each number; the hands go up and down in turn
// and toss their number a little each time they come up
function r67Art() {
  const column = (cls, digit) => h('span', { class: `r67-col ${cls}` },
    h('span', { class: 'r67-digit' }, digit), openHand());
  return h('span', { class: 'r67' }, column('r67-six', '6'), column('r67-seven', '7'));
}

// a white cartoon glove, palm up, seen from a little above: the cuff at the back, the fingers coming
// towards you, the thumb out to the side (the 7's glove is the same, mirrored)
function openHand() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const finger = (x, y, height, turn) => svg('rect', {
    x, y, width: 10, height, rx: 5, fill: '#fff', ...ink, transform: `rotate(${turn} ${x + 5} ${y})`,
  });
  return svg('svg', { class: 'r67-hand', viewBox: '0 0 64 56', 'aria-hidden': 'true' },
    svg('rect', { x: 21, y: 1, width: 22, height: 12, rx: 4, fill: '#fff', ...ink }),
    svg('path', { d: 'M25 4 L25 11 M32 4 L32 11 M39 4 L39 11', stroke: '#c9d1da', 'stroke-width': 1.6, 'stroke-linecap': 'round' }),
    svg('rect', { x: 46, y: 18, width: 10, height: 20, rx: 5, fill: '#fff', ...ink, transform: 'rotate(-48 51 18)' }),
    svg('path', { d: 'M12 22 Q12 10 32 10 Q52 10 52 22 Q52 36 32 37 Q12 36 12 22 Z', fill: '#fff', ...ink }),
    svg('path', { d: 'M18 22 Q20 14 32 14 Q44 14 46 22 Q44 30 32 31 Q20 30 18 22 Z', fill: '#e8edf2' }),
    finger(9, 28, 20, 16), finger(19, 31, 22, 6), finger(30, 31, 22, -3), finger(40, 29, 19, -13));
}

// Leiterweiter (weiterleiten, passing the attack on): a card climbs a ladder rung by rung and hops off to the next
function ladderArt() {
  return h('span', { class: 'rladder' },
    h('span', { class: 'rladder-ladder' }, h('span', { class: 'rladder-card' })),
    h('span', { class: 'rladder-sign' }, 'Leiterweiter'));
}

// ALLIANZ!: a battle cry in fat gold letters with a dark 3D edge, back from the war: chipped corners,
// bullet holes, scratches, two plasters and a little smoke. textLength fixes the width, so the damage
// lands on the same letters with every font.
let artIds = 0;
function allianceArt() {
  const id = `rally${++artIds}`;
  const word = (attributes) => svg('text', { x: 90, y: 50, 'text-anchor': 'middle', textLength: 164, lengthAdjust: 'spacingAndGlyphs', class: 'rally-text', ...attributes }, 'ALLIANZ!');
  const ink = '#16202a';
  return h('span', { class: 'rally' }, svg('svg', { viewBox: '0 0 180 72', 'aria-hidden': 'true' },
    svg('defs', {},
      svg('linearGradient', { id: `${id}g`, x1: 0, y1: 0, x2: 0, y2: 1 },
        svg('stop', { offset: '0', 'stop-color': '#fff2a8' }), svg('stop', { offset: '0.45', 'stop-color': '#ffc21a' }),
        svg('stop', { offset: '1', 'stop-color': '#d9730d' })),
      // the chips and holes: black in the mask is missing from the letters
      svg('mask', { id: `${id}m` },
        svg('rect', { x: -10, y: -10, width: 200, height: 100, fill: '#fff' }),
        svg('path', { d: 'M4 14 L22 14 L12 26 Z M150 12 L166 12 L160 22 Z M96 52 L106 54 L100 60 Z', fill: '#000' }),
        svg('circle', { cx: 41, cy: 36, r: 3, fill: '#000' }), svg('circle', { cx: 126, cy: 30, r: 2.6, fill: '#000' })),
      svg('clipPath', { id: `${id}c` }, word({}))),
    svg('g', { class: 'rally-word' },
      word({ fill: ink, stroke: ink, 'stroke-width': 11, 'stroke-linejoin': 'round', transform: 'translate(0 5)', mask: `url(#${id}m)` }),
      word({ fill: ink, stroke: ink, 'stroke-width': 11, 'stroke-linejoin': 'round', mask: `url(#${id}m)` }),
      word({ fill: `url(#${id}g)`, mask: `url(#${id}m)` }),
      // scratches and soot, only on the letters
      svg('g', { 'clip-path': `url(#${id}c)` },
        svg('path', { d: 'M8 24 L40 44 M56 18 L70 40 M110 20 L150 46 M132 16 L142 30 M160 28 L176 40', stroke: '#fff8d0', 'stroke-width': 1.6, 'stroke-linecap': 'round', opacity: 0.85 }),
        svg('path', { d: 'M9 26 L41 46 M111 22 L151 48', stroke: '#7a3d00', 'stroke-width': 1, opacity: 0.6 }),
        svg('ellipse', { cx: 70, cy: 46, rx: 16, ry: 7, fill: '#3b2205', opacity: 0.45 }),
        svg('ellipse', { cx: 150, cy: 22, rx: 10, ry: 6, fill: '#3b2205', opacity: 0.4 })),
      // bullet hole rims
      svg('circle', { cx: 41, cy: 36, r: 4.2, fill: 'none', stroke: ink, 'stroke-width': 1.6 }),
      svg('circle', { cx: 126, cy: 30, r: 3.8, fill: 'none', stroke: ink, 'stroke-width': 1.6 }),
      // two crossed plasters on the first A
      svg('g', { transform: 'translate(20 34)' },
        svg('rect', { x: -13, y: -4, width: 26, height: 8, rx: 3, fill: '#f3d2a6', stroke: ink, 'stroke-width': 1.5, transform: 'rotate(35)' }),
        svg('rect', { x: -13, y: -4, width: 26, height: 8, rx: 3, fill: '#f3d2a6', stroke: ink, 'stroke-width': 1.5, transform: 'rotate(-35)' }),
        svg('rect', { x: -4, y: -3, width: 8, height: 6, rx: 1, fill: '#e6b98a' }))),
    svg('g', { class: 'rally-smoke' },
      svg('circle', { cx: 158, cy: 10, r: 5, fill: '#8a8f96' }), svg('circle', { cx: 164, cy: 4, r: 4, fill: '#a3a8ae' })),
    svg('g', { class: 'rally-smoke rally-smoke-2' },
      svg('circle', { cx: 60, cy: 12, r: 4.5, fill: '#8a8f96' }), svg('circle', { cx: 55, cy: 6, r: 3.5, fill: '#a3a8ae' }))));
}

// Häppchenweise: feeding a dog one little card at a time; a hand brings each bite, the dog snaps it up
function morselArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const fur = '#e3a866', dark = '#8b5a2b';
  const arc = `rdog${++artIds}`;
  return h('span', { class: 'rdog' }, svg('svg', { viewBox: '0 0 120 124', 'aria-hidden': 'true' },
    // the name, curved under the dog like a smile
    // the curve is longer than the text, and textLength fixes the text's length: with a wider font the
    // browser would otherwise drop the letters that do not fit on the curve
    svg('defs', {}, svg('path', { id: arc, d: 'M-10 96 Q60 134 130 96' })),
    svg('text', { class: 'rdog-label', 'text-anchor': 'middle' },
      svg('textPath', { href: `#${arc}`, startOffset: '50%', textLength: 112, lengthAdjust: 'spacingAndGlyphs' }, 'Häppchenweise')),
    svg('path', { class: 'rdog-tail', d: 'M86 80 Q104 76 104 58', fill: 'none', stroke: '#16202a', 'stroke-width': 9, 'stroke-linecap': 'round' }),
    svg('path', { class: 'rdog-tail', d: 'M86 80 Q104 76 104 58', fill: 'none', stroke: fur, 'stroke-width': 4.5, 'stroke-linecap': 'round' }),
    svg('ellipse', { cx: 70, cy: 78, rx: 22, ry: 15, fill: fur, ...ink }),
    svg('ellipse', { cx: 70, cy: 82, rx: 10, ry: 9, fill: '#f6dcb8' }),
    svg('ellipse', { cx: 62, cy: 92, rx: 6, ry: 4, fill: '#f6dcb8', ...ink }),
    svg('ellipse', { cx: 78, cy: 92, rx: 6, ry: 4, fill: '#f6dcb8', ...ink }),
    svg('g', { class: 'rdog-head' },
      svg('path', { d: 'M50 30 Q38 30 40 56 Q46 60 52 48 Z', fill: dark, ...ink }),
      svg('path', { d: 'M90 30 Q102 30 100 56 Q94 60 88 48 Z', fill: dark, ...ink }),
      svg('ellipse', { cx: 70, cy: 44, rx: 22, ry: 20, fill: fur, ...ink }),
      svg('ellipse', { cx: 70, cy: 53, rx: 12, ry: 9, fill: '#f6dcb8' }),
      svg('circle', { cx: 61, cy: 41, r: 4.2, fill: '#16202a' }), svg('circle', { cx: 79, cy: 41, r: 4.2, fill: '#16202a' }),
      svg('circle', { cx: 62.4, cy: 39.6, r: 1.5, fill: '#fff' }), svg('circle', { cx: 80.4, cy: 39.6, r: 1.5, fill: '#fff' }),
      svg('ellipse', { cx: 70, cy: 49, rx: 4.5, ry: 3.2, fill: '#16202a' }),
      svg('g', { class: 'rdog-mouth' },
        svg('ellipse', { cx: 70, cy: 57, rx: 6, ry: 5, fill: '#7a1f1f', ...ink, 'stroke-width': 2 }),
        svg('ellipse', { cx: 70, cy: 60, rx: 3.5, ry: 2.2, fill: '#ef6f8f' })),
      svg('path', { class: 'rdog-smile', d: 'M64 55 Q67 58 70 55 Q73 58 76 55', fill: 'none', ...ink, 'stroke-width': 2 })),
    svg('g', { class: 'rdog-hand' },
      svg('rect', { x: -30, y: -7, width: 24, height: 14, rx: 4, fill: '#3d6fb8', ...ink, transform: 'rotate(30)' }),
      svg('circle', { cx: 0, cy: 0, r: 8, fill: '#f2bd92', ...ink }),
      svg('ellipse', { cx: 7, cy: 6, rx: 4, ry: 3, fill: '#f2bd92', ...ink, 'stroke-width': 2 }),
      svg('g', { class: 'rdog-bite' },
        svg('rect', { x: 6, y: 7, width: 9, height: 12, rx: 1.5, fill: '#fffdf5', ...ink, 'stroke-width': 1.8, transform: 'rotate(-15 10 13)' }),
        svg('path', { d: 'M10.5 10.5 L12.5 13 L10.5 15.5 L8.5 13 Z', fill: '#c62828' }))),
    svg('text', { class: 'rdog-nom', x: 96, y: 22 }, 'nom!')));
}

// Laughing king: the king of a deck of cards, laughing so hard the card shakes and the tears fly
function laughArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  return h('span', { class: 'rlaugh' }, svg('svg', { viewBox: '0 0 80 92', 'aria-hidden': 'true' },
    svg('g', { class: 'rlaugh-card' },
      svg('rect', { x: 6, y: 6, width: 68, height: 82, rx: 8, fill: '#fffdf5', ...ink, 'stroke-width': 3 }),
      svg('text', { x: 13, y: 22, class: 'rlaugh-k' }, 'K'),
      svg('text', { x: 13, y: 32, class: 'rlaugh-suit' }, '♥'),
      svg('path', { d: 'M24 38 L24 24 L32 31 L40 19 L48 31 L56 24 L56 38 Z', fill: '#ffd23f', ...ink }),
      svg('circle', { cx: 40, cy: 21, r: 2.5, fill: '#c62828' }),
      svg('path', { d: 'M20 56 Q20 38 40 37 Q60 38 60 56 Q60 80 40 82 Q20 80 20 56 Z', fill: '#f6c9a0', ...ink }),
      svg('path', { d: 'M22 62 Q24 82 40 84 Q56 82 58 62 Q52 74 40 74 Q28 74 22 62 Z', fill: '#c8c2b8', ...ink }),
      svg('circle', { cx: 27, cy: 58, r: 4, fill: '#ff8a8a', opacity: 0.7 }),
      svg('circle', { cx: 53, cy: 58, r: 4, fill: '#ff8a8a', opacity: 0.7 }),
      svg('path', { d: 'M27 50 Q31 44 35 50 M45 50 Q49 44 53 50', fill: 'none', ...ink, 'stroke-width': 3 }),
      svg('path', { class: 'rlaugh-mouth', d: 'M29 59 Q40 58 51 59 Q50 75 40 75 Q30 75 29 59 Z', fill: '#7a1f1f', ...ink }),
      svg('path', { d: 'M31 60 L49 60 L48 64 L32 64 Z', fill: '#fff' }),
      svg('path', { d: 'M34 71 Q40 66 46 71 Q44 74 40 74 Q36 74 34 71 Z', fill: '#ef6f8f' })),
    svg('path', { class: 'rlaugh-tear rlaugh-tear-l', d: 'M22 48 Q18 54 22 56 Q26 54 22 48 Z', fill: '#5ec8ff', stroke: '#16202a', 'stroke-width': 1.5 }),
    svg('path', { class: 'rlaugh-tear rlaugh-tear-r', d: 'M58 48 Q54 54 58 56 Q62 54 58 48 Z', fill: '#5ec8ff', stroke: '#16202a', 'stroke-width': 1.5 })));
}

// the face card of a deck for the queen and the jack: the card and its corner (rank and suit), the face comes on top
function faceCard(rank, suit, red, ...face) {
  const ink = { stroke: '#16202a', 'stroke-width': 3, 'stroke-linejoin': 'round' };
  const color = red ? 'rcard-red' : 'rcard-black';
  return [
    svg('rect', { x: 6, y: 6, width: 68, height: 82, rx: 8, fill: '#fffdf5', ...ink }),
    svg('text', { x: 13, y: 22, class: `rcard-rank ${color}` }, rank),
    svg('text', { x: 13, y: 32, class: `rcard-suit ${color}` }, suit),
    ...face,
  ];
}

// Angry queen: red in the face, frowning, an anger mark that throbs and steam out of both sides; the card trembles
function queenArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const steam = (cls, x) => svg('g', { class: `rqueen-steam ${cls}` },
    svg('circle', { cx: x, cy: 26, r: 5, fill: '#c9ced4', stroke: '#16202a', 'stroke-width': 1.5 }),
    svg('circle', { cx: x + (x < 40 ? -4 : 4), cy: 18, r: 3.6, fill: '#e1e5e9', stroke: '#16202a', 'stroke-width': 1.5 }));
  return h('span', { class: 'rqueen' }, svg('svg', { viewBox: '0 0 80 92', 'aria-hidden': 'true' },
    steam('rqueen-steam-l', 6), steam('rqueen-steam-r rqueen-steam-2', 74),
    svg('g', { class: 'rqueen-card' }, ...faceCard('Q', '♠', false,
      // long hair behind the face, a small crown on top
      svg('path', { d: 'M20 82 Q14 60 20 44 Q26 32 40 32 Q54 32 60 44 Q66 60 60 82 Q54 76 54 62 L26 62 Q26 76 20 82 Z', fill: '#5b3a1e', ...ink }),
      svg('path', { d: 'M23 58 Q23 40 40 40 Q57 40 57 58 Q57 77 40 79 Q23 77 23 58 Z', fill: '#f6c9a0', ...ink }),
      svg('path', { class: 'rqueen-flush', d: 'M25 58 Q25 42 40 42 Q55 42 55 58 Q55 75 40 77 Q25 75 25 58 Z', fill: '#ff4d4d' }),
      svg('path', { d: 'M29 41 L30 30 L35 35 L40 26 L45 35 L50 30 L51 41 Z', fill: '#ffd23f', ...ink }),
      svg('circle', { cx: 40, cy: 30, r: 2.2, fill: '#2f7de1' }),
      svg('path', { d: 'M28 49 L37 53 M52 49 L43 53', fill: 'none', ...ink, 'stroke-width': 3.4 }),
      svg('circle', { cx: 33.5, cy: 56.5, r: 2.6, fill: '#16202a' }), svg('circle', { cx: 46.5, cy: 56.5, r: 2.6, fill: '#16202a' }),
      svg('path', { d: 'M31 71 Q40 63 49 71 L49 73 Q40 67 31 73 Z', fill: '#7a1f1f', ...ink, 'stroke-width': 2 }),
      svg('path', { class: 'rqueen-vein', d: 'M58 16 Q62 20 66 16 M58 24 Q62 20 66 24 M56 18 Q60 20 56 22 M68 18 Q64 20 68 22', fill: 'none', stroke: '#e5484d', 'stroke-width': 2.6, 'stroke-linecap': 'round' })))));
}

// Crying jack: the jack sobs with his eyes squeezed shut, tears run down his cheeks and drip off the card
function jackArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const drop = (cls, x) => svg('path', { class: `rjack-drop ${cls}`, d: `M${x} 72 Q${x - 4} 78 ${x} 80 Q${x + 4} 78 ${x} 72 Z`, fill: '#5ec8ff', stroke: '#16202a', 'stroke-width': 1.4 });
  return h('span', { class: 'rjack' }, svg('svg', { viewBox: '0 0 80 104', 'aria-hidden': 'true' },
    svg('g', { class: 'rjack-card' }, ...faceCard('J', '♣', false,
      svg('path', { d: 'M23 60 Q23 42 40 42 Q57 42 57 60 Q57 79 40 81 Q23 79 23 60 Z', fill: '#f6c9a0', ...ink }),
      // a cap with a feather
      svg('path', { class: 'rjack-feather', d: 'M52 36 Q66 26 64 10', fill: 'none', stroke: '#c62828', 'stroke-width': 4, 'stroke-linecap': 'round' }),
      svg('path', { d: 'M21 46 Q22 28 40 28 Q58 28 59 46 Z', fill: '#3d6fb8', ...ink }),
      svg('path', { d: 'M21 46 L59 46', ...ink, 'stroke-width': 4 }),
      // brows up in the middle, eyes squeezed shut
      svg('path', { d: 'M28 54 L36 50 M52 54 L44 50', fill: 'none', ...ink, 'stroke-width': 3 }),
      svg('path', { d: 'M29 60 Q33 56 37 60 M43 60 Q47 56 51 60', fill: 'none', ...ink, 'stroke-width': 2.6 }),
      svg('path', { d: 'M33 61 L32 78 M47 61 L48 78', stroke: '#5ec8ff', 'stroke-width': 4, 'stroke-linecap': 'round', opacity: 0.85 }),
      svg('path', { class: 'rjack-mouth', d: 'M33 74 Q40 66 47 74 Q40 71 33 74 Z', fill: '#7a1f1f', ...ink, 'stroke-width': 2 }))),
    drop('rjack-drop-l', 30), drop('rjack-drop-r', 50)));
}

// Blunder: the chess sign ?! on a red badge that pops and wobbles, the word under it
function blunderArt() {
  return h('span', { class: 'rblunder' }, svg('svg', { viewBox: '0 0 96 96', 'aria-hidden': 'true' },
    svg('g', { class: 'rblunder-badge' },
      svg('circle', { cx: 48, cy: 40, r: 34, fill: '#e5484d', stroke: '#16202a', 'stroke-width': 3.5 }),
      svg('path', { d: 'M24 26 Q34 12 52 12', fill: 'none', stroke: '#ffb3b5', 'stroke-width': 4, 'stroke-linecap': 'round' }),
      svg('text', { x: 48, y: 55, 'text-anchor': 'middle', class: 'rblunder-mark' }, '?!')),
    svg('text', { x: 48, y: 92, 'text-anchor': 'middle', class: 'rblunder-label', textLength: 76, lengthAdjust: 'spacingAndGlyphs' }, 'Blunder')));
}

// Keine Schande: a hand picks up the cards from the table and lifts them up proudly, a sparkle on top
function pickUpArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const card = (turn, pip, red) => svg('g', { transform: `rotate(${turn} 50 84)` },
    svg('rect', { x: 39, y: 50, width: 22, height: 32, rx: 3, fill: '#fffdf5', ...ink, 'stroke-width': 2 }),
    svg('text', { x: 42, y: 60, class: `rpick-pip ${red ? 'rcard-red' : 'rcard-black'}` }, pip));
  const arc = `rpick${++artIds}`;
  return h('span', { class: 'rpick' }, svg('svg', { viewBox: '0 -24 100 116', 'aria-hidden': 'true' },
    svg('defs', {}, svg('path', { id: arc, d: 'M-20 6 Q50 -30 120 6' })),
    svg('text', { class: 'rpick-label', 'text-anchor': 'middle' },
      svg('textPath', { href: `#${arc}`, startOffset: '50%', textLength: 118, lengthAdjust: 'spacingAndGlyphs' }, 'Keine Schande')),
    svg('path', { d: 'M4 90 L96 90', stroke: '#16202a', 'stroke-width': 3, 'stroke-linecap': 'round' }),
    svg('g', { class: 'rpick-lift' },
      card(-16, '♠', false), card(-6, '♥', true), card(5, '♣', false), card(15, '♦', true),
      // the hand from above holds the cards at their top
      svg('rect', { x: 43, y: 14, width: 15, height: 30, rx: 4, fill: '#3d6fb8', ...ink }),
      svg('path', { d: 'M40 44 Q40 36 50 36 Q61 36 61 44 L61 54 Q50 58 40 54 Z', fill: '#f2bd92', ...ink }),
      svg('path', { d: 'M45 50 L45 56 M50 51 L50 57 M55 50 L55 56', ...ink, 'stroke-width': 2 })),
    svg('path', { class: 'rpick-shine', d: 'M82 26 L85 34 L93 37 L85 40 L82 48 L79 40 L71 37 L79 34 Z', fill: '#ffd23f', ...ink, 'stroke-width': 1.8 })));
}

// Done: index and middle finger together, pointing out of the screen at you and a little down (the arm goes back
// into the screen at the top, you see the backs of the fingers with their nails), flicked from side to side like a no
function doneArt() {
  const ink = { stroke: '#16202a', 'stroke-width': 2.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' };
  const skin = '#f2bd92', crease = { fill: 'none', stroke: '#c98d68', 'stroke-width': 1.4, 'stroke-linecap': 'round' };
  // a finger that gets wider towards you: narrow at the knuckle (top), a big round tip at the bottom
  const finger = (top1, top2, bottom1, bottom2) => {
    const r = (bottom2 - bottom1) / 2, mid = (bottom1 + bottom2) / 2;
    return svg('g', {},
      svg('path', { d: `M${top1} 40 L${top2} 40 L${bottom2} 76 A${r} ${r} 0 0 1 ${bottom1} 76 Z`, fill: skin, ...ink }),
      svg('path', { d: `M${mid - r + 3} 57 Q${mid} 59.5 ${mid + r - 3} 57`, ...crease }),
      svg('ellipse', { cx: mid, cy: 79, rx: r - 2.4, ry: r - 3.2, fill: '#fbe3d0', stroke: '#c98d68', 'stroke-width': 1.3 }));
  };
  return h('span', { class: 'rdone' }, svg('svg', { viewBox: '0 0 80 100', 'aria-hidden': 'true' },
    svg('path', { class: 'rdone-swish', d: 'M8 58 Q1 72 8 86 M72 58 Q79 72 72 86', fill: 'none', ...ink }),
    svg('g', { class: 'rdone-hand' },
      // the sleeve far away at the top, the back of the hand, the curled fingers and the thumb at its sides
      svg('path', { d: 'M31 4 L49 4 L51 20 L29 20 Z', fill: '#3d6fb8', ...ink }),
      svg('circle', { cx: 57, cy: 46, r: 7, fill: skin, ...ink }), svg('circle', { cx: 55, cy: 55, r: 6, fill: skin, ...ink }),
      svg('path', { d: 'M27 18 L53 18 Q61 30 58 44 L22 44 Q19 30 27 18 Z', fill: skin, ...ink }),
      svg('path', { d: 'M24 34 Q14 40 16 52 Q22 56 27 46', fill: skin, ...ink }),
      svg('path', { d: 'M33 24 L33 30 M40 23 L40 30 M47 24 L47 30', ...crease }),
      finger(26, 38, 22, 39), finger(38, 50, 39, 57))));
}

// Leg! ... Leg jetzt!: first a short call, then louder and bigger, the letters shaking with impatience
function legArt() {
  const word = (cls, y, text, length) => svg('text', { class: `rleg-word ${cls}`, x: 60, y, 'text-anchor': 'middle', textLength: length, lengthAdjust: 'spacingAndGlyphs' }, text);
  return h('span', { class: 'rleg' }, svg('svg', { viewBox: '0 0 120 64', 'aria-hidden': 'true' },
    word('rleg-1', 44, 'Leg!', 62), word('rleg-2', 46, 'Leg jetzt!', 116)));
}

// speedrun speedrun speedrun: three times, shot in from the left with speed lines, very fast
function speedrunArt() {
  const line = (k) => svg('g', { class: `rspeed-row rspeed-row-${k}` },
    svg('path', { d: `M0 ${18 + k * 22} L26 ${18 + k * 22} M6 ${11 + k * 22} L20 ${11 + k * 22}`, stroke: '#16202a', 'stroke-width': 2.5, 'stroke-linecap': 'round' }),
    svg('text', { class: 'rspeed-text', x: 30, y: 22 + k * 22, textLength: 106, lengthAdjust: 'spacingAndGlyphs' }, 'speedrun'));
  return h('span', { class: 'rspeed' }, svg('svg', { viewBox: '0 0 140 72', 'aria-hidden': 'true' }, line(0), line(1), line(2)));
}

// Clemens Tanz: an orange stick figure that swings its arms from side to side, knees bending, hips swaying
function danceArt() {
  // every limb twice: a dark outline under the orange, so it stands out on every design
  const limb = (cls, d) => svg('g', { class: cls },
    svg('path', { d, fill: 'none', stroke: '#16202a', 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }),
    svg('path', { d, fill: 'none', stroke: '#ff8a1f', 'stroke-width': 5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  const arc = `rdance${++artIds}`;
  return h('span', { class: 'rdance' }, svg('svg', { viewBox: '0 -26 70 114', 'aria-hidden': 'true' },
    // the name, arched over the dancer's head
    // (longer curve and a fixed text length, as for Häppchenweise)
    svg('defs', {}, svg('path', { id: arc, d: 'M-30 8 Q35 -28 100 8' })),
    svg('text', { class: 'rdance-label', 'text-anchor': 'middle' },
      svg('textPath', { href: `#${arc}`, startOffset: '50%', textLength: 96, lengthAdjust: 'spacingAndGlyphs' }, 'Clemens Tanz')),
    svg('g', { class: 'rdance-body' },
      limb('rdance-leg rdance-leg-l', 'M35 50 L27 64 L25 80'),
      limb('rdance-leg rdance-leg-r', 'M35 50 L44 64 L45 80'),
      limb('rdance-torso', 'M35 26 L35 50'),
      limb('rdance-arm rdance-arm-l', 'M35 30 L22 38 L14 30'),
      limb('rdance-arm rdance-arm-r', 'M35 30 L48 38 L56 30'),
      svg('circle', { cx: 35, cy: 15, r: 9, fill: '#ff8a1f', stroke: '#16202a', 'stroke-width': 3 }))));
}

// the art of a reaction, its animations already `elapsed` ms in: the layer of bubbles is drawn again on
// every render, and the animations must go on where they were instead of starting over
function reactionArt(reaction, elapsed = 0) {
  const art = reaction.art();
  art.style.setProperty('--r-delay', `${-Math.max(0, elapsed)}ms`);
  return art;
}

// --k: the place of each reaction on the phone's selection wheel (style.css), --n how many there are
// (set through style.setProperty: the page's CSP does not allow style attributes)
const reactionMenu = h('div', { class: 'reaction-menu', role: 'menu', 'aria-label': tr('Reactions'), hidden: true },
  REACTIONS.map((r) => h('button', {
    type: 'button', class: `reaction-option reaction-${r.id}`, role: 'menuitem', 'aria-label': tr('React: {0}', r.name), title: r.name,
    onclick: () => sendReaction(r.id),
  }, reactionArt(r))));
// on the phone's wheel the first half goes on the inner ring, the rest on the outer ring
const INNER_RING = Math.ceil(REACTIONS.length / 2);
[...reactionMenu.children].forEach((button, k) => {
  const outer = k >= INNER_RING;
  button.classList.toggle('reaction-ring2', outer);
  button.style.setProperty('--k', outer ? k - INNER_RING : k);
  button.style.setProperty('--n', outer ? REACTIONS.length - INNER_RING : INNER_RING);
});
const reactionButton = h('button', {
  type: 'button', class: 'btn btn-ghost btn-small reaction-toggle', title: tr('Reactions'),
  'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-label': tr('Send a reaction'),
  onclick: () => setReactionMenu(reactionMenu.hidden),
}, '😀');
const reactionPicker = h('span', { class: 'reaction-picker' }, reactionButton, reactionMenu);

const PHONE_WHEEL = matchMedia('(max-width: 600px)'); // the same width as in style.css (.reaction-menu)
function setReactionMenu(open) {
  reactionMenu.hidden = !open;
  reactionButton.setAttribute('aria-expanded', String(open));
  if (open) {
    reactionMenu.style.translate = '';
    reactionMenu.style.left = '';
    reactionMenu.style.maxHeight = '';
    const room = document.documentElement.clientWidth;
    if (PHONE_WHEEL.matches) {
      // the wheel's middle is the middle of the screen, just above the chat bar
      const picker = reactionPicker.getBoundingClientRect();
      reactionMenu.style.left = `${Math.round(room / 2 - picker.left)}px`;
      // the button near the top (a small phone on its side): move the wheel down so its outer ring stays on the screen
      const reach = Math.min(170, Math.min(112, room / 2 - 40) + 58) + 56;
      const down = Math.max(0, Math.round(reach - picker.top));
      if (down) reactionMenu.style.translate = `0 ${down}px`;
    } else {
      // keep the whole menu on the screen when the button sits near an edge; on a short screen (a phone on its side)
      // it covers the button rather than leaving the top, and scrolls if it is higher than the screen
      reactionMenu.style.maxHeight = `${Math.min(420, window.innerHeight - 16)}px`;
      const box = reactionMenu.getBoundingClientRect();
      const x = box.right > room - 8 ? Math.max(room - 8 - box.right, 8 - box.left) : Math.max(0, 8 - box.left);
      const y = Math.max(0, 8 - box.top);
      if (x || y) reactionMenu.style.translate = `${Math.round(x)}px ${Math.round(y)}px`;
    }
    reactionMenu.querySelector('button')?.focus({ preventScroll: true });
  }
}
function sendReaction(id) {
  send(outgoing.reaction(id, canChatQuietly() && state.chatQuiet));
  setReactionMenu(false);
  reactionButton.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (event) => {
  if (!reactionMenu.hidden && !reactionPicker.contains(event.target)) setReactionMenu(false);
});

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
  h('button', { type: 'submit', class: 'btn btn-secondary btn-small' }, tr('Send')));
const chatPanel = h('aside', { id: 'chat-panel', class: 'chat-panel', 'aria-label': tr('Chat'), hidden: true },
  h('div', { class: 'chat-panel-head' },
    h('strong', {}, tr('Chat')),
    h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'aria-label': tr('Close chat'), onclick: () => setChatOpen(false) }, '✕')),
  h('p', { class: 'chat-empty muted small' }, tr('No messages yet. Messages sent before you joined are not shown.')),
  chatLogList,
  chatPanelForm);
document.body.append(chatPanel);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  if (!reactionMenu.hidden) {
    setReactionMenu(false);
    reactionButton.focus({ preventScroll: true });
  } else if (state.chatOpen) setChatOpen(false);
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

function addToChatLog(player, text, at, quiet = false) {
  const entry = { player, name: player === state.myId ? tr('You') : nameOf(player), text, at, quiet };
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

function chatLine({ player, name, text, at, quiet }) {
  const time = new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return h('li', { class: `chat-line${player === state.myId ? ' chat-line-mine' : ''}${quiet ? ' chat-line-quiet' : ''}` },
    h('span', { class: 'chat-line-head' }, h('strong', {}, name), ' ', h('time', { class: 'muted' }, time),
      quiet ? h('span', { class: 'chat-quiet-tag', title: tr('Only finished players and watchers saw this') }, tr(' · 🤫 watchers only')) : null),
    h('span', { class: 'chat-line-text' }, text));
}

function updateChatUi() {
  const unread = state.chatUnread;
  chatToggle.replaceChildren(state.chatOpen ? tr('Hide chat') : tr('Chat'),
    ...(unread ? [h('span', { class: 'chat-unread' }, unread > 99 ? '99+' : String(unread))] : []));
  chatToggle.setAttribute('aria-expanded', String(state.chatOpen));
  chatToggle.setAttribute('aria-label', state.chatOpen ? tr('Hide chat')
    : unread ? tr('Show chat, new messages: {0}', unread) : tr('Show chat'));
  const shown = state.chatOpen && !state.replayView && (state.screen === 'lobby' || state.screen === 'game');
  chatPanel.hidden = !shown;
  document.body.classList.toggle('chat-open', shown);
  chatPanel.querySelector('.chat-empty').hidden = state.chatLog.length > 0;
  if (shown && chatInput.parentNode !== chatPanelForm) {
    const focused = document.activeElement === chatInput;
    chatPanelForm.prepend(quietToggle, reactionPicker, chatInput);
    if (focused) chatInput.focus({ preventScroll: true });
  }
  const quietAllowed = canChatQuietly();
  const quiet = quietAllowed && state.chatQuiet;
  quietToggle.hidden = !quietAllowed;
  quietToggle.classList.toggle('is-on', quiet);
  quietToggle.setAttribute('aria-pressed', String(quiet));
  quietToggle.setAttribute('aria-label', QUIET_HINT);
  quietToggle.replaceChildren(quiet ? '🤫' : '📢', h('span', { class: 'chat-quiet-label' }, quiet ? tr(' Watchers only') : tr(' Everyone')));
  chatInput.placeholder = quiet ? tr('Only watchers and finished players see this…') : tr('Say something…');
  chatInput.classList.toggle('chat-input-quiet', quiet);
}

function chatBox() {
  if (state.chatOpen) return h('div', { class: 'chat' }, chatToggle);
  return h('form', { class: 'chat', onsubmit: submitChat },
    chatToggle, quietToggle, reactionPicker, chatInput, h('button', { type: 'submit', class: 'btn btn-secondary btn-small' }, tr('Send')));
}

// bubbles live in a layer on top of the screen, so the scrolling row of seats can not cut them off.
// Each one points at the avatar of its player (an element with data-player inside the screen).
function placeBubbles() {
  if (state.replayView) return;
  const screen = document.querySelector('#app > .screen');
  const now = Date.now();
  for (const [id, bubble] of state.bubbles) if (bubble.until <= now) state.bubbles.delete(id);
  for (const [id, reaction] of state.reactions) if (reaction.until <= now) state.reactions.delete(id);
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
  const all = [...state.bubbles].concat([...state.reactions].map(([id, r]) => [id, { ...r, reaction: REACTION_BY_ID.get(r.id) }]));
  for (const [id, bubble] of all) {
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
  // whose turn it is and who is next: what somebody says must not cover that
  const turnInfo = [...screen.querySelectorAll('.status-text, .turn-hint')].map((el) => el.getBoundingClientRect())
    .filter((q) => q.width > 0)
    .map((q) => ({ left: q.left - base.left, right: q.right - base.left, top: q.top - base.top, bottom: q.bottom - base.top }));
  const overlap = (a, b) => a.left < b.right + 4 && b.left < a.right + 4 && a.top < b.bottom + 4 && b.top < a.bottom + 4;
  for (const { id, bubble, x, head, card } of items) {
    const r = bubble.reaction;
    const el = r
      ? h('div', { class: `bubble bubble-reaction reaction-${r.id}${now - bubble.at < 400 ? ' bubble-new' : ''}${bubble.quiet ? ' bubble-quiet' : ''}` },
        h('span', { class: 'sr-only' }, tr('{0} reacts: {1}', nameOf(id), r.name)),
        h('span', { class: 'reaction-art', 'aria-hidden': 'true' }, reactionArt(r, now - bubble.at)))
      : h('div', { class: `bubble${now - bubble.at < 400 ? ' bubble-new' : ''}${bubble.quiet ? ' bubble-quiet' : ''}` },
        h('span', { class: 'sr-only' }, tr('{0} says: ', nameOf(id))),
        // on phones the bubbles stack under the seats, so they carry the name of the speaker
        h('span', { class: 'bubble-name', 'aria-hidden': 'true' }, id === state.myId ? tr('You') : nameOf(id)),
        bubble.text);
    layer.append(el);
    const w = el.offsetWidth;
    const height = el.offsetHeight;
    // a reaction moves out of its own box (style.css --reach): room for that, the screen cuts off what leaves it
    const style = r ? getComputedStyle(el) : null;
    const side = 4 + (parseFloat(style?.getPropertyValue('--reach')) || 0);
    const up = 4 + (parseFloat(style?.getPropertyValue('--reach-up')) || 0);
    const left = Math.min(Math.max(x - base.left - w / 2, side), base.width - w - side);
    const rect = (top) => ({ left, right: left + w, top, bottom: top + height });

    // above the head, as long as it stays on the page; on phones always below (the status line is above)
    let top = head.top - base.top - height - 12;
    for (let hit; (hit = placed.find((p) => overlap(p, rect(top))));) top = hit.top - height - 6;
    let below = base.top + top < up || PHONE.matches || (!r && turnInfo.some((line) => overlap(line, rect(top))));
    if (below) { // no room above (top of the page): under the whole seat, so the name stays readable
      top = card.bottom - base.top + 12;
      for (let hit; (hit = placed.find((p) => overlap(p, rect(top))));) top = hit.bottom + 6;
      // many at once on a phone: covering another one a little is better than being pushed off the screen
      const lowest = base.height - height - 4;
      if (top > lowest) top = Math.min(card.bottom - base.top + 12, lowest);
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
  banner.textContent = show ? tr('Connection lost. Reconnecting… your seat is kept for a bit.') : '';
  renderOfflineAlert();
  renderStopVote();
  renderReshuffle();
  renderMoveClock();
}

// ---- the time for the next move ----
// Three elements that every new game screen takes over: the number in the status line, a ring around the
// table that empties like a clock, and "speedrun speedrun speedrun" over the table when nobody has moved
// for SPEEDRUN_NUDGE_SECONDS. Speedruns always show the clock. In other ranked games it only appears for the last
// RANKED_IDLE_WARNING_SECONDS before a player loses because they do not move, with a notice for everybody.
const SPEEDRUN_NUDGE_SECONDS = 5;
const SPEEDRUN_NUDGE_SHOWN = 3; // so many seconds, then the cards are free again
const moveRing = h('div', { class: 'move-ring', 'aria-hidden': 'true', hidden: true });
const moveNudge = h('div', { class: 'move-nudge', 'aria-hidden': 'true', hidden: true }, speedrunArt());
const moveClock = h('span', { class: 'move-clock', role: 'timer', 'aria-live': 'off', hidden: true });
let moveClockTicker = null;
const slowTitle = h('strong', { class: 'stop-vote-title', role: 'alert' });
const slowCount = h('span', { class: 'stop-vote-count', 'aria-live': 'off' });
const slowBar = h('div', { class: 'stop-vote slow-player', hidden: true }, slowTitle, slowCount);

/** My own time to move if I am about to lose the game, otherwise the player who loses first: [id, until] or null. */
function slowPlayer() {
  if (state.slow.has(state.myId)) return [state.myId, state.slow.get(state.myId)];
  return [...state.slow].sort((a, b) => a[1] - b[1])[0] ?? null;
}

function renderSlowBar(slow, left) {
  slowBar.hidden = !slow || state.status !== 'online'; // offline: there is a larger notice
  if (slowBar.hidden) return;
  const mine = slow[0] === state.myId;
  slowBar.classList.toggle('slow-player-me', mine);
  const title = mine ? tr('Your move, or you lose!') : tr('{0} has to move or loses', nameOf(slow[0]));
  if (slowTitle.textContent !== title) slowTitle.textContent = title; // read out once, not every second
  slowCount.textContent = tr('⏱ {0} s', left);
}

function renderMoveClock() {
  const playing = state.screen === 'game' && !state.replayView && !state.gameEnding;
  const slow = playing ? slowPlayer() : null;
  const show = !!slow || (playing && state.moveUntil > 0);
  moveClock.hidden = !show;
  moveRing.hidden = !show;
  if (!show) {
    renderSlowBar(null, 0);
    moveNudge.hidden = true;
    clearInterval(moveClockTicker);
    moveClockTicker = null;
    return;
  }
  if (!moveClockTicker) moveClockTicker = setInterval(renderMoveClock, 200);
  const total = slow ? RANKED_IDLE_WARNING_SECONDS : SPEEDRUN_MOVE_SECONDS;
  const exact = Math.max(0, ((slow ? slow[1] : state.moveUntil) - Date.now()) / 1000);
  const left = Math.ceil(exact);
  const passed = total - exact;
  renderSlowBar(slow, left);
  moveRing.style.setProperty('--left', Math.min(1, exact / total).toFixed(3));
  moveNudge.hidden = !!slow || passed < SPEEDRUN_NUDGE_SECONDS || passed >= SPEEDRUN_NUDGE_SECONDS + SPEEDRUN_NUDGE_SHOWN;
  const low = slow ? 10 : 5; // red; the ranked clock is a warning, so it starts yellow
  const mid = slow ? total : total - SPEEDRUN_NUDGE_SECONDS;
  for (const el of [moveClock, moveRing]) {
    el.classList.toggle('move-clock-mid', left > low && left <= mid);
    el.classList.toggle('move-clock-low', left <= low);
  }
  const text = tr('⏱ {0} s', left);
  if (moveClock.textContent === text) return;
  moveClock.textContent = text;
  moveClock.title = slow ? tr('Ranked: whoever makes no move for {0} minutes loses the game', RANKED_IDLE_SECONDS / 60)
    : tr('Speedrun: when the time is up, the server moves for whoever the game waits for');
}

// ---- ending the game together ----
// Every player of the game has to agree within a minute, then it ends without a result: nobody is the
// Durak and nobody loses Elo (Room::voteStop). Handy when someone is waiting to join: stop, then start
// again with them. One "Keep playing" and the game goes on.
const STOP_HINT = tr('Ask everyone to end this game without a result: nobody loses Elo. Everyone has to agree within 60 s.');
const stopVoteBar = h('div', { class: 'stop-vote', role: 'status', 'aria-live': 'polite', hidden: true });
const reshuffleBar = h('div', { class: 'stop-vote reshuffle', role: 'status', hidden: true });
document.body.append(h('div', { class: 'table-notices' }, slowBar, reshuffleBar, stopVoteBar)); // below each other if both show
let stopVoteTicker = null;

function stopGameButton() {
  const me = state.myId;
  // not in Learn to play: with only bots around it would just end the game
  if (state.tutorial || state.watchers.has(me) || !state.players.has(me) || state.gameEnding || state.stopVote) return null;
  return h('button', {
    type: 'button', class: 'btn btn-ghost stop-game-button', title: STOP_HINT, 'aria-label': STOP_HINT,
    onclick: () => send(outgoing.action(ClientAction.STOP_YES)),
  }, '🤝 ', h('span', { class: 'stop-game-label' }, tr('End together')), tapArea());
}

function renderStopVote() {
  const vote = state.stopVote;
  const show = !!vote && state.screen === 'game' && !state.replayView;
  stopVoteBar.hidden = !show;
  if (show && !stopVoteTicker) stopVoteTicker = setInterval(renderStopVote, 1000); // the countdown
  if (!show) {
    clearInterval(stopVoteTicker);
    stopVoteTicker = null;
    return;
  }
  const me = state.myId;
  const left = Math.max(0, Math.ceil((vote.until - Date.now()) / 1000));
  const waiting = [...vote.voters].filter((id) => !vote.votes.has(id)).sort((a, b) => (b === me) - (a === me));
  const list = waiting.map((id) => (id === me ? tr('you') : nameOf(id)));
  const names = () => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]);
  const canVote = vote.voters.has(me);
  stopVoteBar.replaceChildren(
    h('strong', { class: 'stop-vote-title' }, tr('🤝 End the game without a result?')),
    h('p', { class: 'small' }, tr('Nobody is the Durak, nobody loses Elo. '),
      h('span', { class: 'stop-vote-count' }, tr('{0} of {1} agree · {2} s', vote.votes.size, vote.voters.size, left))),
    waiting.length ? h('p', { class: 'muted small' }, tr('Waiting for {0}.', names())) : null,
    canVote ? h('div', { class: 'stop-vote-buttons' },
      vote.votes.has(me) ? null : h('button', {
        type: 'button', class: 'btn btn-primary btn-small',
        onclick: () => send(outgoing.action(ClientAction.STOP_YES)),
      }, tr('Agree')),
      h('button', {
        type: 'button', class: 'btn btn-secondary btn-small',
        onclick: () => send(outgoing.action(ClientAction.STOP_NO)),
      }, tr('Keep playing'))) : null);
}

// ---- new cards for everyone ----
// Who was dealt 5 or more cards of one suit may ask for a new deal before the first move; the server lets
// nobody play until they answered or the time is up. The others only see that somebody may ask, not who.
// The bar is built once and only its countdown changes: replacing the buttons every second can swallow a click.
let reshuffleTicker = null;
let reshuffleCount = null; // the countdown in the bar

function renderReshuffle() {
  const wait = state.reshuffle;
  const show = !!wait && state.screen === 'game' && !state.replayView;
  reshuffleBar.hidden = !show;
  if (!show) {
    clearInterval(reshuffleTicker);
    reshuffleTicker = null;
    reshuffleCount = null;
    return;
  }
  if (!reshuffleTicker) reshuffleTicker = setInterval(renderReshuffle, 1000);
  const kind = wait.mine ? 'offer' : 'wait';
  if (!reshuffleCount || reshuffleBar.dataset.kind !== kind) {
    reshuffleBar.dataset.kind = kind;
    reshuffleCount = h('span', { class: 'stop-vote-count', 'aria-live': 'off' });
    reshuffleBar.replaceChildren(...(wait.mine ? [
      h('strong', { class: 'stop-vote-title' }, tr('You have 5 or more cards of one suit')),
      h('p', { class: 'small' }, tr('Do you want a new deal, with a new trump? '), reshuffleCount),
      h('div', { class: 'stop-vote-buttons' },
        h('button', {
          type: 'button', class: 'btn btn-primary btn-small',
          onclick: () => send(outgoing.action(ClientAction.RESHUFFLE)),
        }, tr('New cards for everyone')),
        h('button', {
          type: 'button', class: 'btn btn-secondary btn-small',
          onclick: () => send(outgoing.action(ClientAction.KEEP_HAND)),
        }, tr('Keep my cards'))),
    ] : [
      h('strong', { class: 'stop-vote-title' }, tr('The game starts in a moment')),
      h('p', { class: 'small' }, tr('A player has 5 or more cards of one suit and may ask for new cards for everyone. '), reshuffleCount),
    ]));
  }
  reshuffleCount.textContent = `${Math.max(0, Math.ceil((wait.until - Date.now()) / 1000))} s`;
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
    if (inGame && Date.now() - offlineSince > 2000) toast(tr('Connection is back.'));
    offlineSince = 0;
    clearInterval(offlineTicker);
  }
}

function renderOfflineAlert() {
  const show = state.status !== 'online' && offlineSince > 0 && state.screen === 'game' && !state.replayView;
  offlineAlert.hidden = !show;
  const myMove = state.slow.has(state.myId) && state.screen === 'game' && !state.gameEnding; // they may be in another tab
  document.title = show ? tr('⚠ Connection lost – {0}', DOCUMENT_TITLE) : myMove ? tr('⏱ Your move! – {0}', DOCUMENT_TITLE) : DOCUMENT_TITLE;
  if (!show) return;
  const away = Math.floor((Date.now() - offlineSince) / 1000);
  const left = RANKED_RETURN_S - away;
  const stillPlaying = state.hand.length > 0;
  offlineAlert.replaceChildren(
    h('strong', { class: 'offline-alert-title' }, tr('Connection lost')),
    h('p', {}, tr('Reconnecting… Check your Wi-Fi or mobile data.')),
    state.rankedRoom && stillPlaying
      ? h('p', { class: 'offline-alert-count' }, left > 0
        ? tr('Back within about {0} s, or you lose this ranked game.', left)
        : tr('You may have lost this ranked game. Still trying…'))
      : h('p', { class: 'muted small' }, tr('Offline for {0} s. Your seat is kept.', away)));
}

function buildLogin() {
  const params = new URLSearchParams(location.search);
  const nameInput = h('input', {
    id: 'name', name: 'name', maxlength: 20, autocomplete: 'nickname',
    placeholder: tr('Your name'), spellcheck: 'false',
  });
  nameInput.value = storage.get(NAME_KEY) ?? '';
  const nameField = h('div', { class: 'field' }, h('label', { for: 'name' }, tr('Name')), nameInput);
  const roomInput = h('input', {
    id: 'room', name: 'room', maxlength: 9, autocomplete: 'off', placeholder: tr('e.g. K7QF3M'),
    spellcheck: 'false', autocapitalize: 'characters', class: 'code-input',
  });
  roomInput.value = (params.get('room') ?? '').slice(0, 9);

  const createButton = h('button', { type: 'button', class: 'btn btn-secondary' }, tr('Create new room'));
  const joinButton = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Join room'));
  const status = h('p', { class: 'muted small', 'aria-live': 'polite' });

  // ranked / casual choice for new rooms (signed in only): casual until they choose ranked (remembered on this device)
  const rankedCheckbox = h('input', { type: 'checkbox', id: 'ranked', checked: storage.get(RANKED_ROOM_KEY) === '1' });
  const rankedChoice = h('label', { class: 'ranked-choice', for: 'ranked' },
    rankedCheckbox,
    h('span', {}, h('strong', {}, tr('Ranked room')), h('span', { class: 'muted small' }, tr(' only Durak Ranked accounts can join'))));
  rankedCheckbox.addEventListener('change', () => {
    storage.set(RANKED_ROOM_KEY, rankedCheckbox.checked ? '1' : '0');
    loginView?.update();
  });
  const guestNote = h('p', { class: 'muted small guest-note' }, tr('Guests play casual rooms. Sign in to play ranked.'));

  // open rooms: listed for everybody on the Play tab (the choice is remembered on this device)
  const openCheckbox = h('input', { type: 'checkbox', id: 'open-room', checked: storage.get(OPEN_ROOM_KEY) === '1' });
  openCheckbox.addEventListener('change', () => storage.set(OPEN_ROOM_KEY, openCheckbox.checked ? '1' : '0'));
  const openChoice = h('label', { class: 'ranked-choice', for: 'open-room' },
    openCheckbox,
    h('span', {}, h('strong', {}, tr('Open room')), h('span', { class: 'muted small' }, tr(' anyone can find it below and join'))));

  // friends online (signed in only): who has Durak Online open right now
  const friendsOnlineList = h('div', { class: 'open-rooms-list' });
  const friendsOnlineSection = h('section', { class: 'open-rooms friends-online', 'aria-label': tr('Friends online'), hidden: true },
    h('h2', { class: 'open-rooms-title' }, tr('Friends online')),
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
      friendsOnlineList.replaceChildren(h('p', { class: 'muted small' }, tr('Looking for your friends…')));
      return;
    }
    if (!online.length) {
      friendsOnlineList.replaceChildren(h('p', { class: 'muted small' },
        friends.list.length ? tr('None of your friends is online right now.') : tr('No Durak Ranked friends yet. Add them in the Friends tab.')));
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
  const openRoomsSection = h('section', { class: 'open-rooms', 'aria-label': tr('Open rooms') },
    h('h2', { class: 'open-rooms-title' }, tr('Open rooms')),
    openRoomsList);
  let shownRoomsKey = '';

  function updateOpenRooms() {
    const rooms = state.openRooms;
    const signedIn = state.account.signedIn;
    const disabled = state.status !== 'online' || state.joining || state.account.busy || signingUp;
    // rebuild only when something changed, so the buttons do not flicker every few seconds
    const key = JSON.stringify([rooms, signedIn, disabled, state.maxPlayers]);
    if (key === shownRoomsKey) return;
    shownRoomsKey = key;
    if (rooms === null) {
      openRoomsList.replaceChildren(h('p', { class: 'muted small' }, tr('Looking for open rooms…')));
      return;
    }
    if (rooms.length === 0) {
      openRoomsList.replaceChildren(h('p', { class: 'muted small' },
        tr('No open rooms right now. Create one with "Open room" ticked, and others can join you.')),
      h('button', { type: 'button', class: 'btn btn-secondary open-rooms-bots', disabled, onclick: startTutorial }, tr('Play now against bots')));
      return;
    }
    openRoomsList.replaceChildren(...rooms.map((room) => {
      const host = room.players[0] ?? '';
      const guestBlocked = room.ranked && !signedIn;
      return h('div', { class: 'open-room' },
        avatar(host, 'avatar-small'),
        h('div', { class: 'open-room-text' },
          h('div', { class: 'open-room-name' }, tr("{0}'s room ", host),
            h('span', { class: room.ranked ? 'tag tag-ranked' : 'tag' }, room.ranked ? tr('Ranked') : tr('Casual')),
            room.speedrun === true ? h('span', { class: 'tag tag-speedrun', title: SPEEDRUN_HINT }, tr('Speedrun')) : null,
            room.playing === true ? h('span', { class: 'tag tag-playing' }, tr('Playing')) : null),
          h('div', { class: 'muted small open-room-players' },
            tr('{0}/{1} players · {2} · {3}', room.players.length, room.max_players || state.maxPlayers,
              deckText(room.deck), room.players.join(', ')))),
        h('button', {
          type: 'button',
          class: 'btn btn-secondary btn-small',
          disabled: disabled || guestBlocked,
          title: guestBlocked ? tr('Ranked room: sign in with Durak Ranked to join')
            : room.playing === true ? tr('Watch the game, then play the next one') : null,
          onclick: () => submit(room.code),
        }, guestBlocked ? tr('Sign in') : room.playing === true ? tr('Watch') : tr('Join')));
    }));
  }

  function submit(room) {
    if (state.joining || state.account.busy || signingUp) return;
    let name = state.account.username;
    if (!state.account.signedIn) {
      name = nameInput.value.trim();
      if (!name) {
        toast(tr('Please enter your name.'));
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
        toast(tr('Enter an invite code, or create a new room.'));
        roomInput.focus();
        return;
      }
      submit(room);
    },
  },
  nameField,
  h('div', { class: 'field' }, h('label', { for: 'room' }, tr('Invite code')), roomInput),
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
  }, tr('Sign out'));
  const signedInRow = h('div', { class: 'account-row' },
    h('span', { class: 'account-badge', 'aria-hidden': 'true' }, '✓'),
    h('span', { class: 'account-text' }, tr('Signed in as '), accountName),
    signOutButton);

  const userInput = h('input', {
    id: 'ranked-user', name: 'username', autocomplete: 'username', maxlength: 22,
    placeholder: tr('Durak Ranked username'), spellcheck: 'false', autocapitalize: 'none',
  });
  const passwordInput = h('input', {
    id: 'ranked-password', name: 'password', type: 'password', autocomplete: 'current-password',
    maxlength: 128, placeholder: tr('Password'),
  });
  const signInButton = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Sign in'));
  const signInForm = h('form', {
    class: 'signin-form',
    hidden: true,
    onsubmit: async (event) => {
      event.preventDefault();
      const username = userInput.value.trim();
      const password = passwordInput.value;
      if (!/^[A-Za-z0-9_]{3,22}$/.test(username) || !password) {
        toast(tr('Enter your Durak Ranked username and password.'));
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
        toast(error instanceof Error ? tr(error.message) : tr('Sign-in failed.'));
        render();
      }
    },
  },
  h('label', { for: 'ranked-user' }, tr('Username')), userInput,
  h('label', { for: 'ranked-password' }, tr('Password')), passwordInput,
  h('div', { class: 'login-buttons' }, signInButton,
    h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => closeForm(signInForm) }, tr('Back'))));

  const newUsername = h('input', {
    id: 'signup-username', name: 'username', autocomplete: 'username', required: true,
    minlength: 3, maxlength: 22, pattern: '[A-Za-z0-9_]{3,22}',
    title: tr('3–22 letters, numbers or underscores'), spellcheck: 'false', autocapitalize: 'none',
  });
  const newEmail = h('input', {
    id: 'signup-email', name: 'email', type: 'email', autocomplete: 'email', required: true,
    spellcheck: 'false', autocapitalize: 'none',
  });
  const newPassword = h('input', {
    id: 'signup-password', name: 'password', type: 'password', autocomplete: 'new-password',
    required: true, minlength: 10, placeholder: tr('At least 10 characters'),
  });
  const signupNotice = h('p', { class: 'muted small', role: 'status' });
  const signupButton = h('button', { type: 'submit', class: 'btn btn-primary' }, tr('Create account'));
  const signupBack = h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => closeForm(signupForm) }, tr('Back'));
  let signingUp = false;
  const signupForm = h('form', {
    class: 'signin-form', hidden: true, 'aria-label': tr('Create account'),
    onsubmit: async (event) => {
      event.preventDefault();
      if (signingUp || state.account.busy || state.joining) return;
      signingUp = true;
      signupNotice.textContent = tr('Creating your account…');
      loginView?.update();
      try {
        const signedIn = await signUp(newUsername.value.trim(), newEmail.value.trim(), newPassword.value,
          roomInput.value.trim());
        newPassword.value = '';
        if (signedIn) {
          signupForm.reset();
          signupForm.hidden = true;
          signupNotice.textContent = '';
          await authenticate();
        } else {
          signupNotice.textContent = tr('Check your email for a confirmation link. Open it in this browser to finish signing in.');
        }
      } catch (error) {
        signupNotice.textContent = error instanceof Error ? tr(error.message) : tr('Could not create the account.');
      } finally {
        signingUp = false;
        loginView?.update();
      }
    },
  },
  h('p', { class: 'muted small' }, tr('One account works on Durak Online and Durak Ranked.')),
  h('label', { for: 'signup-username' }, tr('Username')), newUsername,
  h('label', { for: 'signup-email' }, tr('Email')), newEmail,
  h('label', { for: 'signup-password' }, tr('Password')), newPassword,
  h('div', { class: 'login-buttons' }, signupButton, signupBack), signupNotice);

  function openSignIn() {
    if (state.account.signedIn || signingUp) return;
    signupForm.hidden = true;
    newPassword.value = '';
    signInForm.hidden = false;
    loginView?.update();
    userInput.focus();
  }

  function openSignUp() {
    if (state.account.signedIn || state.account.busy) return;
    signInForm.hidden = true;
    passwordInput.value = '';
    signupForm.hidden = false;
    loginView?.update();
    newUsername.focus();
  }

  function closeForm(form) {
    if (state.account.busy || signingUp) return;
    form.hidden = true;
    passwordInput.value = '';
    newPassword.value = '';
    loginView?.update();
    (form === signupForm ? showSignupButton : showSignInButton).focus();
  }

  const rankedSignInButton = h('button', {
    type: 'button',
    class: 'btn btn-primary btn-small',
    onclick: () => goSignInAtRanked(),
  }, tr('Sign in with Durak Ranked'));
  const showSignInButton = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-small',
    onclick: openSignIn,
  }, tr('Use password'));
  const showSignupButton = h('button', {
    type: 'button', class: 'btn btn-ghost btn-small', onclick: openSignUp,
  }, tr('Create account'));
  const guestRow = h('div', { class: 'account-row' },
    h('span', { class: 'account-text' }, tr('Playing as a guest.')),
    h('span', { class: 'account-buttons' }, rankedSignInButton, showSignInButton, showSignupButton));
  const accountBusy = h('p', { class: 'muted small', 'aria-live': 'polite' });
  // coming from Durak Ranked ("Create table" in Online mode): help the player into a ranked room
  const fromRanked = params.get('ranked') === '1';
  const fromRankedNote = h('p', { class: 'from-ranked' },
    tr('Welcome from Durak Ranked! Sign in with the same account, then create your ranked room.'));
  if (fromRanked && !rankedSite()) signInForm.hidden = false; // no Durak Ranked website to sign in at
  const accountSection = h('section', { class: 'account', 'aria-label': tr('Durak Ranked account'), hidden: true },
    fromRankedNote, signedInRow, guestRow, signInForm, signupForm, accountBusy);

  const root = h('div', { class: 'tab-play' },
      h('p', { class: 'tagline' }, tr('Play Durak with your friends, wherever they are.')),
      accountSection,
      friendsOnlineSection,
      form,
      openRoomsSection,
      recentGamesSection(),
      h('details', { class: 'rules' },
        h('summary', {}, tr('How to play')),
        h('ul', {},
          h('li', {}, tr('Create a room and send the invite link to 2 to 7 friends, or join an open room.')),
          h('li', {}, tr('Select cards in your hand, then click a spot on the table to play them.')),
          h('li', {}, tr('Defend by clicking the attacking card you want to beat.')),
          h('li', {}, tr('There is no winner, only one loser: the Durak.')),
          h('li', {}, tr('Ranked rooms are for Durak Ranked accounts. Guests can always play casual rooms.')))));

  return {
    root,
    openSignIn,
    openSignUp,
    update() {
      const { available, signedIn, username, busy } = state.account;
      const offline = state.status !== 'online';
      createButton.disabled = offline || state.joining || busy || signingUp;
      joinButton.disabled = offline || state.joining || busy || signingUp;
      status.textContent = offline ? tr('Connecting to the server…') : (state.joining ? tr('Joining…') : '');

      accountSection.hidden = !available;
      fromRankedNote.hidden = !fromRanked || signedIn;
      signedInRow.hidden = !signedIn;
      guestRow.hidden = signedIn || !signInForm.hidden || !signupForm.hidden;
      rankedSignInButton.hidden = !rankedSite();
      rankedSignInButton.disabled = busy;
      showSignInButton.disabled = busy;
      showSignupButton.disabled = busy;
      if (signedIn) {
        signInForm.hidden = true;
        signupForm.hidden = true;
        signupNotice.textContent = '';
      }
      accountName.textContent = username;
      signInButton.disabled = busy || offline;
      signupButton.disabled = busy || signingUp || offline || state.joining;
      signupBack.disabled = busy || signingUp;
      for (const input of [newUsername, newEmail, newPassword]) input.readOnly = signingUp;
      signOutButton.disabled = busy || offline;
      accountBusy.textContent = busy ? tr('Checking your account…') : '';

      nameField.hidden = signedIn; // signed-in players play under their Durak Ranked username
      rankedChoice.hidden = !signedIn;
      guestNote.hidden = !available || signedIn;
      createButton.textContent = !signedIn ? tr('Create new room')
        : (rankedCheckbox.checked ? tr('Create ranked room') : tr('Create casual room'));
      updateOpenRooms();
      updateFriendsOnline();
    },
  };
}

// Home screen: Play (create / join a room) and the Durak Ranked tabs. The tabs are only shown when
// this server has Durak Ranked accounts switched on; their pages need a signed-in player.
// Rankings has two parts: the players (Durak Ranked) and the bots of the bot arena
let rankingsPart = 'players';
function rankingsPage(ctx) {
  const part = h('div', {});
  const parts = [
    { id: 'players', label: tr('Players'), build: rankingsTab },
    { id: 'bots', label: tr('Bots'), build: arenaTab },
  ];
  const buttons = parts.map((p) => h('button', {
    type: 'button',
    class: 'chip',
    onclick: () => { rankingsPart = p.id; show(); },
  }, p.label));
  function show() {
    parts.forEach((p, i) => buttons[i].setAttribute('aria-pressed', p.id === rankingsPart ? 'true' : 'false'));
    part.replaceChildren(parts.find((p) => p.id === rankingsPart).build(ctx));
  }
  show();
  return h('div', { class: 'rankings-page' }, h('div', { class: 'chips rankings-parts', role: 'group', 'aria-label': 'Rankings of' }, buttons), part);
}

const TABS = [
  { id: 'play', label: tr('Play') },
  { id: 'puzzles', label: tr('Puzzles'), build: puzzlesTab, guests: true }, // guests play too, without XP
  { id: 'history', label: tr('History'), build: historyTab, signedOut: tr('your game history') },
  { id: 'records', label: tr('Records'), build: recordsTab, guests: true }, // everyone may look
  { id: 'rankings', label: tr('Rankings'), build: rankingsPage, signedOut: tr('the rankings and the bot arena') },
  { id: 'friends', label: tr('Friends'), build: friendsTab, signedOut: tr('your friends') },
  { id: 'profile', label: tr('Profile'), build: profileTab, signedOut: tr('your ratings and rating chart') },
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
      h('p', { class: 'empty-note' }, tr('Sign in with your Durak Ranked account to see {0}.', tab.signedOut)),
      h('div', { class: 'login-buttons' }, h('button', {
        type: 'button',
        class: 'btn btn-primary',
        onclick: () => goSignInAtRanked(),
      }, tr('Sign in with Durak Ranked')),
      h('button', {
        type: 'button',
        class: 'btn btn-ghost',
        onclick: () => {
          selectTab('play');
          loginView?.openSignIn();
        },
      }, tr('Use password')),
      h('button', {
        type: 'button', class: 'btn btn-ghost',
        onclick: () => {
          selectTab('play');
          loginView?.openSignUp();
        },
      }, tr('Create account'))));
  }

  const invitesBox = h('div', {});
  // a new visitor gets one big button: a game against bots, no account and no name needed. Whoever has finished a
  // game, signs in or follows an invite link sees the small link instead.
  const learnLink = h('button', { type: 'button', class: 'rules-link', onclick: startTutorial }, tr('Learn to play'));
  const tryButton = h('button', { type: 'button', class: 'btn btn-primary btn-large try-button', onclick: startTutorial }, tr('Play now against bots'));
  const tryBox = h('div', { class: 'try-box' }, tryButton,
    h('p', { class: 'small try-deck' }, tr('52 cards, 2 to 8 players')), // which Durak this is: other sites use 36 cards
    h('p', { class: 'muted small' }, tr('No account needed. New to Durak? Hints show you every move.')));
  const root = h('main', { class: 'screen login' },
    h('div', { class: 'panel login-panel' }, logo(),
      h('div', { class: 'rules-links' },
        h('button', { type: 'button', class: 'rules-link', onclick: openRules, 'aria-haspopup': 'dialog' }, tr('Rules')),
        learnLink),
      tryBox,
      invitesBox, tabBar, content));

  return {
    root,
    update() {
      const tabsShown = state.account.available;
      if (!tabsShown) state.tab = 'play';
      tabBar.hidden = !tabsShown;
      const newVisitor = state.tab === 'play' && !state.account.signedIn && !hasStoredSession() && !playedBefore()
        && !new URLSearchParams(location.search).get('room');
      tryBox.hidden = !newVisitor;
      learnLink.hidden = newVisitor;
      root.classList.toggle('new-visitor', newVisitor);
      tryButton.disabled = state.status !== 'online' || state.joining;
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
      // today's puzzle waits until the new session has signed in again: the page is built anew then
      const openDaily = state.openDaily === 'ready' && (signedIn || !hasStoredSession());
      if (openDaily) state.openDaily = '';
      if (state.tab !== shownTab || (state.tab !== 'play' && signedIn !== shownSignedIn) || openDaily) {
        const tab = TABS.find((t) => t.id === state.tab);
        // on narrow phones the tab bar scrolls sideways: keep the open tab in view (only the bar moves)
        const bar = tabBar.getBoundingClientRect();
        const box = buttons[TABS.indexOf(tab)].getBoundingClientRect();
        if (box.right > bar.right) tabBar.scrollLeft += box.right - bar.right + 4;
        else if (box.left < bar.left) tabBar.scrollLeft -= bar.left - box.left + 4;
        if (tab.id === 'play') content.replaceChildren(loginView.root);
        else content.replaceChildren(signedIn || tab.guests ? tab.build({ toast, send, signedIn, openDaily, joinRoom: joinFriendRoom, openReplay: (id, step = 0) => openReplay(id, recentReplays().find((g) => g.id === id)?.me ?? 0, step) }) : signedOutPage(tab));
        shownTab = state.tab;
        shownSignedIn = signedIn;
      }
      if (state.tab === 'play') loginView.update();
    },
  };
}

// makes a low button easier to hit with a finger (style.css .tap-area)
const tapArea = () => h('span', { class: 'tap-area', 'aria-hidden': 'true' });

function leaveButton(label = tr('Leave')) {
  return h('button', {
    type: 'button',
    class: 'btn btn-ghost',
    onclick: () => {
      if (state.screen === 'game' && !state.gameEnding) {
        const question = state.rankedRoom
          ? tr('Leave this ranked game? It counts as a loss: you become the Durak.\n'
            + 'Players who keep leaving ranked games can be banned.')
          : tr('Leave the game? You will lose your seat.');
        if (!confirm(question)) return;
      }
      connection.leave();
      resetToLogin();
      render();
    },
  }, label, tapArea());
}

function inviteLink() {
  return `${location.origin}${location.pathname}?room=${encodeURIComponent(state.room)}`;
}

async function copyInvite() {
  try {
    await navigator.clipboard.writeText(inviteLink());
    toast(tr('Invite link copied. Send it to your friends!'));
  } catch {
    prompt(tr('Copy this invite link:'), inviteLink());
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
      h('div', { class: 'player-main' },
        h('span', { class: 'player-name' }, name, id === me ? h('span', { class: 'muted' }, tr(' (you)')) : null),
        state.bots.has(id) ? h('span', { class: 'tag tag-bot', title: tr('A bot of the server') }, tr('bot'))
          : state.account.available
          ? (state.accounts.has(id)
            ? h('span', { class: 'tag tag-account', title: tr('Signed in with a Durak Ranked account') }, tr('✓ account'))
            : h('span', { class: 'tag', title: tr('Not signed in') }, tr('guest')))
          : null,
        state.offline.has(id) ? h('span', { class: 'tag tag-warn' }, tr('reconnecting')) : null,
        h('span', { class: state.ready.has(id) ? 'tag tag-ok' : 'tag' }, state.ready.has(id) ? tr('ready') : tr('not ready')),
        state.bots.has(id)
          ? h('button', {
            type: 'button', class: 'btn btn-ghost btn-small', title: tr('Remove {0} from the room', name),
            onclick: () => send(outgoing.roomEdit(RoomEdit.REMOVE_BOT, id)),
          }, tr('Remove'))
          // lost the connection: blocks the start until the seat runs out (90 s), so anybody may remove them
          : state.offline.has(id) && id !== me
          ? h('button', {
            type: 'button', class: 'btn btn-ghost btn-small', title: tr('{0} lost the connection: remove them from the room', name),
            'aria-label': tr('Remove {0} from the room (lost the connection)', name),
            onclick: () => send(outgoing.roomEdit(RoomEdit.REMOVE_OFFLINE, id)),
          }, tr('Remove'))
          : null))));

  // the room: bots (casual only) and switching between casual and ranked
  const full = count >= (state.deckCards === 36 ? MAX_PLAYERS_36 : state.maxPlayers);
  const everyoneSignedIn = [...state.players.keys()].every((id) => state.accounts.has(id));
  const canBeRanked = !state.rankedRoom && !state.tutorial && state.account.available;
  // why the room can not become ranked (Room::setRanked refuses the same), in the same order
  const notRanked = !canBeRanked ? ''
    : state.deckCards !== 52 ? tr('Ranked: switch to 52 cards first.')
      : state.bots.size > 0 ? tr('Ranked: remove the bots first.')
        : !everyoneSignedIn ? tr('Ranked: everyone has to be signed in.') : '';
  const roomButtons = h('div', { class: 'room-edit' },
    !state.rankedRoom
      ? h('button', {
        type: 'button', class: 'btn btn-secondary btn-small', disabled: full,
        title: full ? tr('The room is full') : tr('A bot of the server takes a free seat'),
        onclick: () => send(outgoing.roomEdit(RoomEdit.ADD_BOT)),
      }, tr('+ Add bot'))
      : null,
    state.rankedRoom
      ? h('button', {
        type: 'button', class: 'btn btn-ghost btn-small',
        title: tr('Casual games do not count for the rating; guests and bots can join'),
        onclick: () => send(outgoing.roomEdit(RoomEdit.CASUAL)),
      }, tr('Switch to casual'))
      : (canBeRanked
        ? h('button', {
          type: 'button', class: 'btn btn-ghost btn-small', title: tr('Ranked games count for the Durak Ranked rating'),
          disabled: !!notRanked, 'aria-describedby': notRanked ? 'not-ranked' : null,
          onclick: () => send(outgoing.roomEdit(RoomEdit.RANKED)),
        }, tr('Switch to ranked'))
        : null),
    notRanked ? h('span', { class: 'muted small', id: 'not-ranked' }, notRanked) : null,
    deckSwitch(count),
    speedrunButton(),
    h('button', {
      type: 'button', class: 'btn btn-ghost btn-small',
      title: state.openRoom ? tr('Only people with the invite code can join')
        : tr('The room is listed under Open rooms on the home screen: anyone can join'),
      onclick: () => send(outgoing.roomEdit(state.openRoom ? RoomEdit.PRIVATE : RoomEdit.OPEN)),
    }, state.openRoom ? tr('Make private') : tr('Open to everyone')),
    showCardsToggle(),
    state.rankedRoom ? h('span', { class: 'muted small' }, tr('Bots can play in casual rooms.')) : null);

  let hint;
  const needed = state.rankedRoom ? 3 : 2; // Room::minPlayers
  if (count < needed) hint = tr('Waiting for players: {0} of at least {1}.', count, needed) + (state.rankedRoom ? '' : tr(' Or add a bot.'));
  else if (!everyoneReady) hint = tr('The game starts as soon as everyone is ready.');
  else hint = 'Starting…';

  return h('main', { class: 'screen lobby' },
    h('div', { class: 'panel lobby-panel' },
      h('div', { class: 'lobby-head' },
        h('div', {},
          h('p', { class: 'muted small' }, tr('Invite code '),
            h('span', { class: state.rankedRoom ? 'tag tag-ranked' : 'tag' }, state.rankedRoom ? tr('Ranked') : tr('Casual')),
            state.deckCards === 36 ? h('span', { class: 'tag', title: tr('6 up to Ace, for 2 to 5 players') }, deckText(36)) : null,
            state.speedrun ? h('span', { class: 'tag tag-speedrun', title: SPEEDRUN_HINT }, tr('Speedrun')) : null,
            state.openRoom ? h('span', { class: 'tag tag-ok', title: tr('Listed under Open rooms: anyone can join') }, tr('Open')) : null),
          h('p', { class: 'room-code' }, state.room)),
        h('div', { class: 'lobby-head-buttons' },
          h('button', { type: 'button', class: 'btn btn-secondary', onclick: copyInvite }, tr('Copy invite link')),
          leaveButton())),
      lastGameCard(),
      list,
      roomButtons,
      chatBox(),
      h('p', { class: 'muted' }, hint),
      lobbyFriends(),
      state.rankedRoom ? h('p', { class: 'muted small' }, tr('Ranked room: only players signed in with Durak Ranked can join.'),
        state.speedrun ? null : ` ${tr('Ranked: whoever makes no move for {0} minutes loses the game', RANKED_IDLE_SECONDS / 60)}.`) : null,
      h('button', {
        type: 'button',
        class: 'btn btn-primary btn-large ready-button',
        disabled: iAmReady,
        onclick: () => send(outgoing.action(ClientAction.READY)),
      }, iAmReady ? t('readyDone', tr('Ready ✓')) : t('ready', tr("I'm ready")))));
}

const MAX_PLAYERS_36 = 5; // DurakServer::MAX_PLAYERS_SMALL_DECK
const deckText = (cards) => (cards === 36 ? tr('36 cards') : tr('52 cards'));

// casual rooms: 52 or 36 cards (anyone may change it before the game, like casual / ranked)
function deckSwitch(count) {
  if (state.rankedRoom || state.tutorial) return null;
  const tooMany = count > MAX_PLAYERS_36;
  const choice = (cards, edit, title, disabled = false) => h('button', {
    type: 'button', class: `btn ${state.deckCards === cards ? 'btn-secondary' : 'btn-ghost'} btn-small`, disabled, title,
    'aria-pressed': state.deckCards === cards ? 'true' : 'false',
    onclick: () => { if (state.deckCards !== cards) send(outgoing.roomEdit(edit)); },
  }, deckText(cards));
  return h('span', { class: 'deck-switch', role: 'group', 'aria-label': tr('Deck') },
    choice(52, RoomEdit.DECK_52, tr('2 up to Ace, for 2 to 8 players')),
    choice(36, RoomEdit.DECK_36, tooMany ? tr('36 cards are for 2 to 5 players.') : tr('6 up to Ace, for 2 to 5 players'), tooMany));
}

// any room: a few seconds for every move, or no time limit (anyone may change it before the game)
const SPEEDRUN_HINT = tr('Speedrun: {0} seconds for every move, then the server moves for you', SPEEDRUN_MOVE_SECONDS);
function speedrunButton() {
  if (state.tutorial) return null;
  return h('button', {
    type: 'button', class: `btn ${state.speedrun ? 'btn-secondary' : 'btn-ghost'} btn-small speedrun-button`, title: SPEEDRUN_HINT,
    'aria-pressed': state.speedrun ? 'true' : 'false',
    onclick: () => send(outgoing.roomEdit(state.speedrun ? RoomEdit.SPEEDRUN_OFF : RoomEdit.SPEEDRUN_ON)),
  }, '⏱ ', tr('Speedrun'));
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
    if (state.gameEnding === 'durak') return tr('Game over: you are the Durak!');
    return state.durakName ? tr('Game over: {0} is the Durak!', state.durakName) : tr('Game over: nobody is the Durak!');
  }
  if (state.reshuffle) return state.reshuffle.mine ? tr('New cards, or keep yours?') : tr('The game starts in a moment');
  const taker = state.pickedUp && state.defender ? nameOf(state.defender) : '';
  if (state.watchers.has(me)) {
    if (taker) return tr('Watching: {0} picks up', taker);
    return tr('Watching: {0} vs {1}', state.attackers.map(nameOf).join(' & ') || '…', nameOf(state.defender));
  }
  if (state.hand.length === 0 && state.drawPile === 0) return tr('You are out of cards. You are safe!');
  const role = roleOf(me);
  if (role === 'defend' && state.pickedUp) return tr('You pick up: the attackers may still throw in cards');
  if (role === 'attack' && state.done.has(me)) {
    return taker ? tr('{0} picks up. You pressed Done', taker) : tr('You pressed Done: waiting for the others');
  }
  if (role === 'attack' && taker) return tr('{0} picks up: throw in more cards or press Done', taker);
  if (taker) return tr('{0} picks up', taker);
  if (role === 'defend') {
    const attackers = state.attackers.map(nameOf).join(' & ');
    return attackers ? tr('Defend against {0}', attackers) : tr('You are defending');
  }
  if (role === 'attack') {
    const first = state.attackers[0] === me;
    const hasAttack = [...state.middle.keys()].some((slot) => slot < SLOT_COUNT);
    if (first && !hasAttack) return tr('Your turn: attack {0}', nameOf(state.defender));
    return tr('You can throw in cards against {0}', nameOf(state.defender));
  }
  return tr('Watching: {0} vs {1}', state.attackers.map(nameOf).join(' & ') || '…', nameOf(state.defender));
}

const ROLE_ICON = { attack: 'attack.png', defend: 'defend.png', watch: 'watch.png' };
const ROLE_TEXT = { attack: tr('attacking'), defend: tr('defending'), watch: tr('watching'), none: tr('out') };

// the server sends the main attacker first, then the co-attacker who may throw in
function roleText(id) {
  const role = roleOf(id);
  if (role === 'attack' && state.attackers[0] !== id) return tr('throws in');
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
  if (state.defender === state.myId) return tr('Next round: you attack if the defence holds, {0} if you pick up.', nameOf(after));
  if (after === state.myId) return tr('Next round: {0} attacks if the defence holds, you if they pick up.', nameOf(state.defender));
  return tr('Next round: {0} attacks if the defence holds, {1} if they pick up.', nameOf(state.defender), nameOf(after));
}

// what a player did is not a notice that goes away: it stays on their seat as long as it counts
// (Done until the next card or the end of the round, picking up until the end of the round), and a short
// callout pops up on the seat when it happens (motion.js). Returns true if the notice needs no toast.
function seatNotice(text) {
  const idOf = (name) => [...state.players].find(([, n]) => n === name)?.[0];
  const done = /^(.+) pressed done\.$/.exec(text);
  if (done) {
    const id = idOf(done[1]);
    if (id) callout(id, tr('✓ Done'), 'done');
    return !!id;
  }
  if (/ picked up( all cards)?\.( You can now throw in or press done\.)?$/.test(text)) {
    if (state.tutorial) explainNotice(text);
    return true; // the seat and the table show it (BATTLE_STATE_UPDATE picked_up)
  }
  const moved = /^(.+) (reflected|passed on)\.$/.exec(text);
  if (moved) {
    if (state.tutorial) explainNotice(text);
    const id = moved[1] === 'You' ? state.myId : idOf(moved[1]);
    if (id) callout(id, moved[2] === 'reflected' ? tr('↪ Reflects') : tr('↪ Passes on'), 'pass');
    return true;
  }
  return false;
}

// ---- where the players sit (Settings → Seats, web/js/settings.js) ----
// table: around the table, me at the bottom, play goes counter-clockwise (to my right, up, back down the left)
// row:   everyone in one line, me on the far right (the first layout)

// everyone at the table in turn order, starting with me (or, watching, with the first player)
function seatOrder(me, watching, others) {
  return [...(watching ? [] : [me]), ...others].filter((id) => state.players.has(id));
}
const seatName = (id, me) => (id === me ? tr('You') : nameOf(id));
// inline style attributes are blocked by the Content Security Policy: positions are set through the CSSOM
function placed(el, styles) {
  for (const [key, value] of Object.entries(styles)) el.style.setProperty(key, value);
  return el;
}

// a point on a circle around the middle: me at the bottom, the next ones to my right and up
// (angle in degrees: 90 = bottom, 0 = right, -90 = top, on screens y goes down)
function circlePoint(index, count) {
  const angle = (90 - (index * 360) / count) * (Math.PI / 180);
  return { x: Math.cos(angle), y: Math.sin(angle) };
}

function seatArea(layout, me, watching, others) {
  if (layout === 'table') return h('div', { class: 'seat-spacer', 'aria-hidden': 'true' }); // the seats are around the table
  return h('section', { class: 'opponents', 'aria-label': tr('Players in turn order, counter-clockwise') },
    h('span', { class: 'turn-arrow turn-wrap', title: tr('then back to you'), 'aria-hidden': 'true' }, '↻'),
    [...seatOrder(me, watching, others)].reverse().flatMap((id, i) => [
      i > 0 ? h('span', { class: 'turn-arrow', 'aria-hidden': 'true' }, '‹') : null,
      seat(id, seatName(id, me), id === me),
    ]));
}

// the table layout: the seats on an oval around the table (me at the bottom)
function roundTable(me, watching, others, table) {
  const order = seatOrder(me, watching, others);
  const n = order.length;
  const spot = (id, styles, side = '') => {
    // watching, or out of cards: their hand right below them
    const cards = state.openHands.get(id) ?? [];
    const handRow = cards.length ? h('div', { class: 'seat-hand', 'aria-label': tr("{0}'s cards", nameOf(id)) },
      sortedHand(cards).map((card) => h('img', { class: 'card-img', src: cardImage(card), alt: cardLabel(card), title: cardLabel(card) }))) : null;
    const mine = id === me ? mySeat(id) : null; // me: only my picture (with my role) and my name
    return placed(h('div', { class: `round-spot${side}` }, mine ?? seat(id, seatName(id, me)), oneRow(handRow, cards.length)), styles);
  };
  return h('section', { class: 'round-table', 'aria-label': tr('The table, players around it counter-clockwise') },
    table,
    order.map((id, i) => {
      const c = circlePoint(i, n);
      const out = (v) => Math.sign(v) * Math.abs(v) ** 0.45; // towards the edges: the seats stay off the table
      return spot(id, {
        left: `calc(50% + ${out(c.x).toFixed(3)} * (50% - var(--seat-half-w)))`,
        top: `calc(50% + ${out(c.y).toFixed(3)} * (50% - var(--seat-half-h))${c.y > 0.01 ? ' - var(--hand-lift, 0px)' : ''})`,
      }, c.x > 0.01 ? ' spot-right' : c.x < -0.01 ? ' spot-left' : ' spot-middle'); // short screens: the hand beside the seat, towards the table
    }));
}

// my place at the round table: small and bright, my picture with the role icon and my name
function mySeat(id) {
  const role = roleOf(id);
  const takes = state.pickedUp && role === 'defend';
  return h('div', { class: `seat-mine seat-mine-${role}${takes ? ' seat-taking' : ''}`, 'data-player': id, title: tr('You: {0}', roleText(id)) },
    avatar(nameOf(id)),
    h('span', { class: 'seat-mine-name' }, nameOf(id)),
    // my role: a bigger icon at the right end of the pill
    ROLE_ICON[role] ? h('img', { class: 'seat-mine-role', src: themeAsset('icons', role, `/assets/icons/${ROLE_ICON[role]}`), alt: roleText(id) }) : null,
    state.done.has(id) ? h('span', { class: 'seat-done', title: tr('you pressed done') }, '✓', h('span', { class: 'seat-done-word' }, tr(' done'))) : null,
    takes ? h('span', { class: 'tag seat-tag seat-takes' }, tr('picks up')) : null);
}

function seat(id, name, isMe = false) {
  const role = roleOf(id);
  const cards = state.cardCounts.get(id) ?? 0;
  const showDone = state.done.has(id);
  const takes = state.pickedUp && role === 'defend';
  return h('div', { class: `seat seat-${role}${isMe ? ' seat-me' : ''}${takes ? ' seat-taking' : ''}${showDone ? ' seat-is-done' : ''}${state.offline.has(id) ? ' seat-offline' : ''}`, 'data-player': id },
    h('div', { class: 'seat-avatar' },
      avatar(name),
      ROLE_ICON[role] ? h('img', { class: 'role-icon', src: themeAsset('icons', role, `/assets/icons/${ROLE_ICON[role]}`), alt: '' }) : null),
    h('div', { class: 'seat-name' }, name),
    // on phones only the number is shown (with a small card icon), the role is shown by the border and icon
    h('div', { class: 'seat-info muted small' },
      h('span', { class: 'seat-cards', title: `${cards} ${cardsWord(cards)}` },
        String(cards), h('span', { class: 'seat-cards-word' }, ` ${cardsWord(cards)}`)),
      h('span', { class: 'seat-role' }, ` · ${roleText(id)}`)),
    showDone ? h('span', { class: 'seat-done', title: tr('pressed done') }, '✓', h('span', { class: 'seat-done-word' }, tr(' done'))) : null,
    takes ? h('span', { class: 'tag seat-tag seat-takes', title: tr('picks up the cards on the table') }, tr('picks up')) : null,
    state.offline.has(id) ? h('span', { class: 'tag tag-warn' }, tr('reconnecting')) : null,
    // live analysis: the grade of the last move if it had no card
    liveGrades()?.seat?.id === id ? gradeBadge(liveGrades().seat.grade, ' seat-grade') : null);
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
    title: shown ? tr('People watching (and players who are out) see your cards. Click to hide them.')
      + tr(' While every player shows their cards, they also see a live analysis of the game.')
      : tr('People watching do not see your cards (nor a live analysis of the game). Click to show them.'),
    onclick: () => send(outgoing.roomEdit(shown ? RoomEdit.HIDE_CARDS : RoomEdit.SHOW_CARDS)),
  }, shown ? tr('My cards: shown') : tr('My cards: hidden'));
}

/////////////////////////
// fun facts (fun-facts.js): a few notable things about the game that just ended. Everything comes from
// the recording at once, except the luck of the deal: one short simulation in a worker (or the analysis
// this browser already has). It is kept with the analysis, so the review does not compute it again.
/////////////////////////

async function startFacts(id, watcher) {
  if (state.facts?.id === id) return;
  stopFacts();
  const facts = { id, raw: null, dealLuck: null, records: [], watcher, worker: null, seen: new Set(), shown: false };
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
  if (raw.ranked === true) loadGameRecords(facts); // only ranked games count for the records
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

// the records this game set: the server saves them before it says that the game is over
async function loadGameRecords(facts) {
  try {
    const response = await fetch('/records.json', { cache: 'no-store' });
    if (response.ok) facts.records = recordsOfGame(await response.json(), facts.id);
  } catch { /* no notice then: the Records tab still has them */ }
  if (state.facts === facts && facts.records.length) render();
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
    nameOf: (id) => names.get(id) ?? tr('Someone'), me: state.myId, dealLuck: facts.dealLuck, streaks: state.streaks,
  });
  if (!list.length) return null;
  const later = facts.shown; // the first list appears with the screen, only what comes later fades in
  facts.shown = true;
  return h('ul', { class: 'fun-facts', 'aria-label': tr('Fun facts') }, list.map(({ text }) => {
    const fresh = later && !facts.seen.has(text);
    facts.seen.add(text);
    return h('li', { class: `fun-fact${fresh ? ' fun-fact-new' : ''}` }, text);
  }));
}

// "New record: Biggest hand, 19 cards (Luffy)", above the fun facts; nothing when the game set none
const MAX_RECORD_NOTES = 3;
function recordNotes() {
  const records = state.facts?.records ?? [];
  if (!records.length) return null;
  const more = records.length - MAX_RECORD_NOTES;
  return h('ul', { class: 'record-notes', 'aria-label': tr('Records') },
    records.slice(0, MAX_RECORD_NOTES).map(({ title, value, names, tied }) => h('li', { class: 'record-note' },
      h('strong', {}, `${tied ? 'Record tied' : 'New record'}: ${title}`), `, ${value} (${names.join(', ')})`)),
    more > 0 ? h('li', { class: 'record-note' }, `And ${more} more: see the Records tab.`) : null);
}

// watchers: the facts of the game they watched, in the lobby until the next game starts
function lastGameCard() {
  if (!state.facts?.watcher || !state.facts.raw) return null;
  const { id } = state.facts;
  // the players get "Watch replay" on their end screen; the watchers here, with the fun facts if there are any
  return h('section', { class: 'last-game' }, h('h2', { class: 'last-game-title' }, tr('Last game')), recordNotes(), funFacts(),
    h('button', { type: 'button', class: 'btn btn-secondary btn-small last-game-replay', onclick: () => openReplay(id, 0) }, tr('Watch replay')));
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
    nameOf: (id) => (id === state.myId ? tr('You') : names.get(id) ?? tr('Someone')),
    onView: (id) => { live.viewing = id; render(); },
    // a badge appears on the table only if the move's cards are still there, or it was the last move
    onRating: (step) => {
      const s = live.replay.steps[step];
      if (step === live.replay.steps.length - 1 || (s?.move.type === 'play' && s.move.cards.some((card) => [...state.middle.values()].includes(card)))) render();
    },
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

// with the live analysis open: the grade of every card on the table (the move that played it), and
// the grade of the last move if it had no card (Done, picking up, reflecting) for the seat
function liveGrades() {
  const live = state.live;
  if (!live?.open || !live.panel || live.paused || stillPlaying()) return null;
  const cards = new Map();
  const steps = live.replay.steps;
  steps.forEach((s, i) => {
    if (s.move.type !== 'play') return;
    const grade = live.panel.ratingAt(i)?.grade;
    for (const card of s.move.cards) {
      if (grade) cards.set(card, grade);
      else cards.delete(card); // played again after a pick up, not rated yet
    }
  });
  const lastStep = steps.length - 1;
  const lastMove = steps[lastStep];
  const seatGrade = lastMove && lastMove.move.type !== 'play' && lastMove.by !== undefined
    ? { id: lastMove.by, grade: live.panel.ratingAt(lastStep)?.grade } : null;
  return { cards, seat: seatGrade?.grade ? seatGrade : null };
}

// how many cards a shown hand has: its CSS overlaps them so that they stay in one row (style.css)
function oneRow(row, count) {
  row?.style.setProperty('--n', count);
  return row;
}

// the cards of everyone still playing: for people watching and for players who are already out
function openHands(ids) {
  const rows = ids.filter((id) => (state.openHands.get(id) ?? []).length > 0);
  if (!rows.length) return null;
  return h('section', { class: 'open-hands', 'aria-label': 'The hands of the players' },
    rows.map((id) => h('div', { class: 'open-hand' },
      h('span', { class: 'open-hand-name small' }, nameOf(id)),
      oneRow(h('div', { class: 'open-hand-cards' },
        sortedHand(state.openHands.get(id)).map((card) =>
          h('img', { class: 'card-img', src: cardImage(card), alt: cardLabel(card), title: cardLabel(card) }))), state.openHands.get(id).length))));
}

// people who joined during the game and watch it: they have no seat, but everybody should see that they
// are there, and their chat bubbles need a head to point at (data-player, see placeBubbles)
function watchersLine() {
  const ids = [...state.watchers].filter((id) => state.players.has(id));
  if (!ids.length) return null;
  return h('span', { class: 'watchers-line' },
    h('span', { class: 'watchers-label' }, tr('Watching:')),
    ids.map((id) => h('span', { class: 'watcher', 'data-player': id },
      avatar(nameOf(id), 'avatar-tiny'),
      id === state.myId ? tr('You') : nameOf(id))));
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

// what move-help.js needs to know: the game as I see it
function moveView() {
  return {
    hand: state.hand, middle: state.middle, trump: state.trumpSuit, me: state.myId, defender: state.defender,
    attackers: state.attackers, done: state.done, pickedUp: state.pickedUp, reshuffle: state.reshuffle, name: nameOf,
  };
}

// what was used last: 'mouse', 'touch', 'pen' or 'key'. Not from the click itself: not every browser says it there
let lastInput = '';
document.addEventListener('pointerdown', (event) => { lastInput = event.pointerType; }, true);
document.addEventListener('touchstart', () => {}, { passive: true }); // Safari on iPhones: no :active styles without it
document.addEventListener('keydown', () => { lastInput = 'key'; }, true);

// where a second tap on the only selected card plays it: on phones the table is far from the thumb. With a mouse the
// table is close, and a second click takes the card back (null, also if there is no spot or more than one)
function secondTapSpot() {
  if (lastInput === 'mouse' || state.selected.size !== 1) return null;
  return onlySpot(moveView(), [...state.selected][0]);
}

// a card of my hand: the first tap selects it, the second plays it (secondTapSpot) or takes the selection back.
// A card that can't be played together with the selected ones replaces them.
function tapHandCard(card) {
  if (state.selected.has(card)) {
    const slot = secondTapSpot();
    if (slot !== null) { playSelected(slot); return; }
    state.selected.delete(card);
  } else {
    if (state.selected.size && !goesWith(moveView(), card, state.selected)) state.selected.clear();
    state.selected.add(card);
  }
  render();
}

function playSelected(slot) {
  if (state.reshuffle) {
    toast(state.reshuffle.mine ? tr('First choose: new cards, or keep yours.') : tr('Wait a moment: a player may still ask for new cards.'));
    return;
  }
  if (state.selected.size === 0) {
    toast(tr('Select cards in your hand first.'));
    return;
  }
  const problem = whyNot(moveView(), [...state.selected], slot);
  if (problem) { // the cards stay selected: usually only the spot was wrong
    toast(problem);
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
        h('img', { class: 'card-img trump-card', src: cardImage(state.trumpCard), alt: tr('Trump card: {0}', cardLabel(state.trumpCard)) }),
        h('div', { class: 'card-back' }, String(state.drawPile)))
      : h('img', { class: 'card-img', src: trumpImage(state.trumpSuit), alt: tr('Trump: {0}', suitLabel(state.trumpSuit)) }),
    h('p', { class: 'small' }, tr('Trump: {0}', suitLabel(state.trumpSuit))),
    h('p', { class: 'muted small' }, tr('{0} left', `${state.drawPile} ${cardsWord(state.drawPile)}`)),
    lingering ? h('p', { class: 'small table-note', 'aria-live': 'polite' }, lingering.beaten ? tr('Beaten: these cards are out') : tr('Picked up')) : null,
    state.pickedUp && !lingering && state.defender
      ? h('p', { class: 'small table-note table-note-take', 'aria-live': 'polite' },
        state.defender === me ? tr('You pick these up') : tr('{0} picks these up', nameOf(state.defender)))
      : null);

  // Learn to play: the coach's suggestion glows. First the card, once it is selected the spot on the table
  const coach = currentCoachHint();
  const glow = (on) => (on ? ' coach-glow' : '');
  const coachSlot = coach && coach.slot !== null && coach.cards.length
    && coach.cards.every((card) => state.selected.has(card)) ? coach.slot : null;
  const taking = !lingering && state.pickedUp && state.middle.size > 0;
  const grades = liveGrades()?.cards;
  const badge = (card, extra) => (grades?.has(card) ? gradeBadge(grades.get(card), extra) : null);
  const slots = h('div', { class: `slots${hasSelection ? ' slots-active' : ''}${lingering ? ' slots-leaving' : ''}${taking ? ' slots-taking' : ''}` },
    Array.from({ length: SLOT_COUNT }, (_, slot) => {
      const bottom = table.get(slot);
      const top = table.get(slot + SLOT_COUNT);
      const label = bottom === undefined
        ? tr('Empty spot {0}', slot + 1)
        : `${cardLabel(bottom)}${top === undefined ? tr(', not beaten yet') : tr(', beaten by {0}', cardLabel(top))}`;
      return h('button', {
        type: 'button',
        class: `slot${bottom === undefined ? ' slot-empty' : ''}${glow(coachSlot === slot)}`,
        'aria-label': label,
        'data-focus': `slot-${slot}`,
        onclick: () => playSelected(slot),
      },
      bottom !== undefined ? h('img', { class: 'card-img', src: cardImage(bottom), alt: '', 'data-card': bottom }) : null,
      top !== undefined ? h('img', { class: 'card-img card-top', src: cardImage(top), alt: '', 'data-card': top }) : null,
      // live analysis: how good the move was that played the card, on its top right corner
      bottom !== undefined && top === undefined ? badge(bottom, ' card-grade') : null,
      top !== undefined ? badge(top, ' card-grade card-grade-top') : null);
    }));

  const clock = state.speedrun || state.slow.size ? [moveRing, moveNudge] : null;

  const actions = h('div', { class: 'actions' },
    state.actions.ok ? h('button', { type: 'button', 'data-focus': 'done', class: `btn btn-primary${glow(coach?.button === 'ok')}`, onclick: () => send(outgoing.action(ClientAction.OK)) }, t('done', tr('Done'))) : null,
    state.actions.pick_up ? h('button', { type: 'button', 'data-focus': 'pick-up', class: `btn btn-danger${glow(coach?.button === 'pick_up')}`, onclick: () => send(outgoing.action(ClientAction.PICK_UP)) }, t('pickUp', tr('Pick up'))) : null,
    state.actions.pass_on ? h('button', { type: 'button', 'data-focus': 'pass-on', class: 'btn btn-secondary', onclick: () => send(outgoing.action(ClientAction.PASS_ON)) }, t('reflect', tr('Reflect'))) : null);

  const handCards = sortedHand();
  const useless = readCardHelp() === 'on' ? uselessCards(moveView()) : new Set();
  const hand = h('div', { class: 'hand', role: 'group', 'aria-label': tr('Your hand') },
    handCards.map((card) => {
      const selected = state.selected.has(card);
      return h('button', {
        type: 'button',
        class: `hand-card${selected ? ' selected' : ''}${cardSuit(card) === state.trumpSuit ? ' is-trump' : ''}${useless.has(card) ? ' is-useless' : ''}${glow(!selected && coach?.cards.includes(card))}`,
        'aria-pressed': selected ? 'true' : 'false',
        'aria-label': cardLabel(card),
        'data-card': card,
        onclick: () => tapHandCard(card),
      }, h('img', { class: 'card-img', src: cardImage(card), alt: '', draggable: 'false' }));
    }));
  hand.style.setProperty('--count', String(Math.max(handCards.length, 1)));

  const myName = state.players.get(me) ?? tr('You');
  const layout = readSeats();
  // around the table, out of cards or watching: the others' hands under their seats, my empty hand row goes
  const openHandsAround = layout === 'table' && state.openHands.size > 0 && (watching || state.hand.length === 0);
  const withAnalysis = state.live?.open && !stillPlaying();
  return h('main', { class: `screen game seats-${layout}${layout === 'table' ? ' fit' : ''}${openHandsAround ? ' hands-around' : ''}${state.tutorial && !watching ? ' tutorial' : ''}${withAnalysis ? ' with-analysis' : ''}` },
    h('header', { class: 'topbar' },
      h('span', { class: 'muted small' }, tr('Room {0}', state.room)),
      h('span', { class: 'status-text' }, moveClock, myStatusText()),
      liveButton(),
      bugButton(),
      settingsButton(),
      stopGameButton(),
      leaveButton()),
    // the whole table in turn order. We play counter-clockwise: the player after me sits to my right,
    // so I am on the far right and play goes right to left, then wraps around to me
    seatArea(layout, me, watching, others),
    h('div', { class: 'turn-hint muted small' }, nextRoundText(ids) ?? '', watchersLine()),
    livePanel(),
    layout === 'table'
      ? roundTable(me, watching, others, h('section', { class: 'table', 'aria-label': tr('Table') }, deck, slots, clock))
      : h('section', { class: 'table', 'aria-label': tr('Table') }, deck, slots, clock),
    layout === 'table' ? null : openHands(ids), // around the table the hands are under the seats
    watching ? h('section', { class: 'me' },
      h('p', { class: 'muted small watching-note' }, tr('You are watching this game. You play from the next one on.'),
        state.rankedRoom && !state.openHands.size ? tr(' The players keep their cards hidden.') : ''),
      // phones: the top row has no room for them (web/css/settings.css)
      h('div', { class: 'me-info' }, bugButton('settings-phone'), settingsButton('settings-phone')),
      chatBox()) : null,
    watching ? null : h('section', { class: 'me' },
      h('div', { class: 'me-info' },
        // around the table my spot at the table shows me (mySeat): here only the buttons
        layout === 'table' ? null : avatar(myName, 'avatar-small'),
        layout === 'table' ? null : h('span', {}, myName),
        layout === 'table' ? null : h('span', { class: `tag tag-role-${roleOf(me)}` }, roleText(me)),
        openHandsAround ? null : h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-small',
          'data-focus': 'sort',
          onclick: () => {
            state.sortByRank = !state.sortByRank;
            storage.set(SORT_KEY, state.sortByRank ? '1' : '0');
            render();
          },
        }, state.sortByRank ? tr('Sort: rank') : tr('Sort: suit')),
        showCardsToggle(),
        bugButton('settings-phone'),
        settingsButton('settings-phone')), // phones: here instead of the top row (web/css/settings.css)
      chatBox(),
      actions),
    state.tutorial && !watching ? coachBox(coach) : watching || !handCards.length ? null : h('p', { class: 'hint muted small' },
      hasSelection
        ? tr('{0} selected: click a spot on the table to play', state.selected.size)
          + (secondTapSpot() !== null ? tr(', or the card again') : '')
        : tr('Select cards, then click a spot on the table')),
    watching || !handCards.length ? null : hand);
}

// a design's wanted poster of the Durak (end-poster.js): name, and whether Durak Ranked can tell the rating
function durakPosterArgs() {
  return [state.durak ? state.durakName || nameOf(state.durak) : '', state.accounts.has(state.durak) && state.account.signedIn];
}

// after a game: today's puzzle (the Puzzles tab is only there with Durak Ranked accounts). It leaves the room, so with
// friends in it the button says so and stays in the background
function dailyPuzzleButton() {
  if (!state.account.available) return null;
  if (dailyPuzzleSolved(state.account.signedIn)) return h('p', { class: 'muted small daily-next' }, tr('New puzzle tomorrow'));
  const onlyBots = [...state.players.keys()].every((id) => id === state.myId || state.bots.has(id));
  return h('button', {
    type: 'button',
    class: `btn ${onlyBots ? 'btn-secondary btn-large' : 'btn-ghost'} daily-button`,
    onclick: () => {
      connection.leave();
      resetToLogin();
      state.tab = 'puzzles';
      state.openDaily = 'leaving';
      render();
    },
  }, onlyBots ? tr("Today's puzzle") : tr("Leave and play today's puzzle"));
}

function buildGameOver() {
  const iAmDurak = state.screen === 'durak';
  // the durak may already have left the room (leaving a ranked game counts as a loss)
  const durakName = state.durakName || nameOf(state.durak);
  return h('main', { class: `screen gameover${readMotion() === 'on' ? ' end-reveal' : ''}` },
    h('div', { class: 'panel gameover-panel' },
      durakPoster(...durakPosterArgs())
        ?? h('img', { class: 'gameover-img', src: iAmDurak ? themeAsset('end', 'durak', '/assets/icons/durak_end.png') : themeAsset('end', 'king', '/assets/icons/king_end.png'), alt: '' }),
      // durak 0: the last players ran out of cards at the same time
      h('h1', {}, iAmDurak ? t('youDurak', tr('You are the Durak!'))
        : state.durak ? t('otherDurak', tr('{name} is the Durak!'), { name: durakName }) : t('draw', tr('Draw! Nobody is the Durak.'))),
      h('p', { class: 'muted' }, iAmDurak ? tr('Better luck next time.') : tr('Well played, you made it out.')),
      state.tutorial ? h('p', { class: 'small' }, iAmDurak
        ? tr('Losing the first games is normal. Play again: the hints are still there.')
        : tr('You know how Durak works now! Play again, or create a room and invite your friends.')) : null,
      recordNotes(),
      funFacts(),
      h('div', { class: 'login-buttons' },
        state.tutorial ? h('button', {
          type: 'button',
          class: 'btn btn-primary btn-large',
          onclick: () => { // the bots are always ready: the next game starts right away
            send(outgoing.action(ClientAction.LOBBY));
            send(outgoing.action(ClientAction.READY));
          },
        }, tr('Play again with the bots')) : null,
        h('button', {
          type: 'button',
          class: state.tutorial ? 'btn btn-secondary btn-large' : 'btn btn-primary btn-large',
          onclick: () => send(outgoing.action(ClientAction.LOBBY)),
        }, tr('Back to the lobby')),
        state.lastReplay ? h('button', {
          type: 'button', class: 'btn btn-secondary btn-large', onclick: () => openReplay(state.lastReplay, state.myId),
        }, tr('Watch replay')) : null,
        dailyPuzzleButton(),
        leaveButton())));
}

/////////////////////////
// start
/////////////////////////

applyTheme(readTheme());
// a design brings its own images and labels: show them (the home screen has none, and keeps typed text)
installSettingsButton(); // the design, card faces and card back (web/js/settings.js)
installBugButton(); // next to it: report a bug (web/js/bug-report.js)
setBugToast(toast);
onThemeChange(() => {
  state.replayView?.redraw(); // it is built once: draw its cards again in the design that has just arrived
  if (state.screen !== 'login' || state.replayView) render();
});
onCardHelpChange(() => { if (state.screen === 'game') render(); });
onSeatsChange(() => {
  if (state.screen === 'game') render();
});
// Before the first render so the room field picks up the restored invite.
const signupReturn = takeSignupReturn();
const rankedSignInReturn = signupReturn ? null : takeRankedSignInCode();
render();
connection.connect();
{
  // a replay link (?replay=…&step=…): open it, as the player you were if this browser played that game
  const params = new URLSearchParams(location.search);
  const id = params.get('replay');
  const step = Math.max(0, Math.floor(Number(params.get('step')) || 0));
  if (validReplayId(id)) openReplay(id, recentReplays().find((g) => g.id === id)?.me ?? 0, step);
}
Promise.all([loadAccountConfig(), loadThemes()]).then(() => {
  state.account.available = accountsAvailable();
  if (signupReturn) finishAccountReturn(signupReturn, confirmSignup);
  else if (rankedSignInReturn) finishAccountReturn(rankedSignInReturn, ({ code }) => signInWithCode(code));
  else autoSignInFromRanked();
  autoSignIn();
  render();
});
