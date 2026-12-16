// Friends online: which Durak Ranked friends have Durak Online open right now, and what they do.
//
// After signing in, this page tells the server who its friends are (loaded with its own Durak
// Ranked sign-in). The server shows a player's status only to friends who list each other, so a
// stranger can never find out whether someone is online (see Server/src/msg_handler.cpp).
// The server sends PresenceUpdate whenever something changes.

import { outgoing } from './protocol.js';
import { loadFriends } from './tabs.js';

export const PRESENCE_TEXT = { online: 'online', room: 'in a room', watching: 'watching a game', playing: 'playing' };

let sendMessage = () => false;
let statuses = new Map(); // friend's user id -> 'online' | 'room' | 'watching' | 'playing'
let rooms = new Map(); // friend's user id -> the code of their room (to join them), if they are in one
let shared = null; // the friend list the server got last (null: none yet)
const listeners = new Set();
const friendListeners = new Set();

const changed = () => { for (const listener of listeners) listener(); };

/** send(text) sends a message to the server. */
export function initPresence(send) {
  sendMessage = send;
}

/**
 * Tells the server who our friends are: after signing in (loaded from Durak Ranked, always sent:
 * the server may have restarted), or with the user ids the Friends tab just loaded (only sent when
 * they changed, e.g. after accepting a request).
 */
export async function shareFriends(ids) {
  try {
    const friends = [...(ids ?? (await loadFriends()).map((f) => f.id))].sort().slice(0, 500);
    const key = friends.join(',');
    if (ids && key === shared) return;
    const different = shared !== null && key !== shared;
    shared = key;
    sendMessage(outgoing.presence(friends));
    if (different) for (const listener of friendListeners) listener();
  } catch { /* Durak Ranked not reachable: no statuses, tried again at the next sign-in */ }
}

/** Signed out: nobody is shown online any more. */
export function clearPresence() {
  statuses = new Map();
  rooms = new Map();
  shared = null;
  changed();
}

/** Calls listener() when the friend list changed (someone was added or removed). */
export function onFriendsChanged(listener) {
  friendListeners.add(listener);
}

/** PresenceUpdate from the server (app.js passes it on). */
export function receivePresence(content) {
  const next = new Map();
  const nextRooms = new Map();
  for (const entry of Array.isArray(content?.friends) ? content.friends : []) {
    if (typeof entry?.user_id !== 'string' || !PRESENCE_TEXT[entry.status]) continue;
    next.set(entry.user_id, entry.status);
    if (typeof entry.room === 'string' && /^[A-Z2-9]{6}$/.test(entry.room)) nextRooms.set(entry.user_id, entry.room);
  }
  statuses = next;
  rooms = nextRooms;
  changed();
}

/** The status of a friend: 'online' | 'room' | 'watching' | 'playing', or undefined when offline. */
export const presenceOf = (userId) => statuses.get(userId);
/** The code of a friend's room (to join them), or undefined. */
export const roomOf = (userId) => rooms.get(userId);
export const onlineCount = () => statuses.size;

/** Calls listener() on every change; returns a function that stops it. */
export function onPresence(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
