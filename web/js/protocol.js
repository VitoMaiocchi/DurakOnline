// Mirrors Networking/include/Networking/message.hpp and util.hpp.
// The numeric values are the wire protocol: keep them in sync with the C++ enums.

import { deckPlayImage, themeAsset } from './theme.js';
import { tr } from './i18n.js';

export const MessageType = Object.freeze({
  TEST: 0,
  SEND_POPUP: 1,
  CARD_UPDATE: 2,
  PLAYER_UPDATE: 3,
  BATTLE_STATE_UPDATE: 4,
  AVAILABLE_ACTION_UPDATE: 5,
  GAME_STATE_UPDATE: 6,
  READY_UPDATE: 7,
  PLAYCARD_EVENT: 8,
  CLIENT_ACTION_EVENT: 9,
  CLIENT_CONNECT_EVENT: 10,
  REMOTE_DISCONNECT_EVENT: 11,
  ROOM_UPDATE: 12,
  CONNECTION_UPDATE: 13,
  // 14, 15: server internal
  CLIENT_AUTH_EVENT: 16,
  AUTH_UPDATE: 17,
  // 18, 19: server internal
  CLIENT_INVITE_EVENT: 20,
  INVITE_NOTIFY: 21,
  CLIENT_ROOM_LIST_REQUEST: 22,
  ROOM_LIST_UPDATE: 23,
  CLIENT_CHAT_EVENT: 24,
  CHAT_NOTIFY: 25,
  CLIENT_BOT_UPLOAD_EVENT: 26,
  CLIENT_BOT_DELETE_EVENT: 27,
  CLIENT_BOT_LIST_REQUEST: 28,
  BOT_LIST_UPDATE: 29,
  CLIENT_PRESENCE_EVENT: 30,
  PRESENCE_UPDATE: 31,
  CLIENT_ROOM_EDIT_EVENT: 32,
  LIVE_ANALYSIS_UPDATE: 33,
  CLIENT_BUG_REPORT_EVENT: 34,
  CLIENT_BUG_REPORT_LIST_REQUEST: 35,
  BUG_REPORT_LIST_UPDATE: 36,
  CLIENT_BUG_REPORT_DELETE_EVENT: 37,
  CLIENT_VISIT_EVENT: 38,
});

export const GameState = Object.freeze({
  LOBBY: 0,
  GAME: 1,
  SPECTATOR: 2,
  GAME_OVER: 3,
  DURAK_SCREEN: 4,
});

// changes to the room in the lobby (ClientRoomEditEvent)
export const RoomEdit = Object.freeze({ ADD_BOT: 0, REMOVE_BOT: 1, CASUAL: 2, RANKED: 3, SHOW_CARDS: 4, HIDE_CARDS: 5, OPEN: 6, PRIVATE: 7, REMOVE_OFFLINE: 8, DECK_52: 9, DECK_36: 10, SPEEDRUN_ON: 11, SPEEDRUN_OFF: 12 });

export const ClientAction = Object.freeze({
  OK: 0,
  PASS_ON: 1,
  PICK_UP: 2,
  READY: 3,
  LOBBY: 4,
  STOP_YES: 5, // agree to end the game without a result
  STOP_NO: 6,  // play on
  RESHUFFLE: 7, // dealt 5 or more cards of one suit: new cards for everyone
  KEEP_HAND: 8, // ... or play with them
});

export const SUITS = ['clubs', 'spades', 'diamonds', 'hearts']; // enum Suit order
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'jack', 'queen', 'king', 'ace']; // enum Rank order
export const SLOT_COUNT = 6; // CARDSLOT_1..6 are attacks, +6 is the defending card on top
// ranked: who does not move for so long loses; the clock shows for the last seconds only (the same names in DurakServer)
export const RANKED_IDLE_SECONDS = 120;
export const RANKED_IDLE_WARNING_SECONDS = 30;
export const SPEEDRUN_MOVE_SECONDS = 15; // the time for a move in a speedrun (DurakServer::SPEEDRUN_MOVE_SECONDS)

const SUIT_SYMBOL = { clubs: '♣', spades: '♠', diamonds: '♦', hearts: '♥' };

// Card::toInt() == suit * 13 + rank
export function cardSuit(card) { return Math.floor(card / RANKS.length); }
export function cardRank(card) { return card % RANKS.length; }

// card pictures: the current design's (web/js/theme.js), or the default ones
export function cardImage(card) {
  const key = `${RANKS[cardRank(card)]}_of_${SUITS[cardSuit(card)]}`;
  return themeAsset('cards', key, `/assets/cards/${key}.png`);
}

/** The moving picture the chosen deck shows once when this card is played (web/js/card-play.js), or null. */
export function cardPlayImage(card) {
  return deckPlayImage(RANKS[cardRank(card)], SUITS[cardSuit(card)]);
}

export function trumpImage(suit) {
  return themeAsset('trump', SUITS[suit], `/assets/cards/trump_of_${SUITS[suit]}.png`);
}

export function cardLabel(card) {
  const rank = RANKS[cardRank(card)];
  const suit = SUITS[cardSuit(card)];
  return `${tr('{0} of {1}', tr(rank[0].toUpperCase() + rank.slice(1)), tr(suit))} ${SUIT_SYMBOL[suit]}`;
}

export function suitLabel(suit) {
  const name = SUITS[suit];
  return `${tr(name[0].toUpperCase() + name.slice(1))} ${SUIT_SYMBOL[name]}`;
}

function encode(type, content) {
  return JSON.stringify({ message_type: type, content });
}

export const outgoing = {
  // tutorial: "Learn to play", a new casual room where the server seats 4 bots and starts the game
  connect: (username, room, ranked = false, open = false, tutorial = false) => encode(MessageType.CLIENT_CONNECT_EVENT, { username, room, ranked, open, tutorial }),
  roomList: () => encode(MessageType.CLIENT_ROOM_LIST_REQUEST, {}),
  // quiet: during a game, only the watchers and the players who are out get it
  chat: (text, quiet = false) => encode(MessageType.CLIENT_CHAT_EVENT, { text, quiet }),
  // a reaction (app.js REACTIONS): pops up over my head, not part of the chat
  reaction: (id, quiet = false) => encode(MessageType.CLIENT_CHAT_EVENT, { text: id, quiet, reaction: id }),
  botUpload: (name, code) => encode(MessageType.CLIENT_BOT_UPLOAD_EVENT, { name, code }),
  botDelete: (name) => encode(MessageType.CLIENT_BOT_DELETE_EVENT, { name }),
  botList: () => encode(MessageType.CLIENT_BOT_LIST_REQUEST, {}),
  presence: (friends) => encode(MessageType.CLIENT_PRESENCE_EVENT, { friends }),
  roomEdit: (edit, player = 0) => encode(MessageType.CLIENT_ROOM_EDIT_EVENT, { edit, player }),
  auth: (accessToken) => encode(MessageType.CLIENT_AUTH_EVENT, { access_token: accessToken }),
  invite: (userId) => encode(MessageType.CLIENT_INVITE_EVENT, { user_id: userId }),
  action: (action) => encode(MessageType.CLIENT_ACTION_EVENT, { action }),
  playCards: (cards, slot) => encode(MessageType.PLAYCARD_EVENT, { cards, slot }),
  // one part of a bug report (web/js/bug-report.js)
  bugReport: (id, part, parts, data) => encode(MessageType.CLIENT_BUG_REPORT_EVENT, { id, part, parts, data }),
  // the inbox of the bug report admins: the server only answers them
  bugReportList: () => encode(MessageType.CLIENT_BUG_REPORT_LIST_REQUEST, {}),
  bugReportDelete: (id) => encode(MessageType.CLIENT_BUG_REPORT_DELETE_EVENT, { id }),
  visit: (source, firstGame) => encode(MessageType.CLIENT_VISIT_EVENT, { source, first_game: firstGame }), // visits.js
};

// JSON objects use string keys for ClientIDs / slots, convert them back to numbers
export function numberKeyedMap(obj) {
  const map = new Map();
  for (const [key, value] of Object.entries(obj ?? {})) map.set(Number(key), value);
  return map;
}
