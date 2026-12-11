// WebSocket connection with the session handshake described in Networking/include/Networking/network.hpp.
//
// The session token is the only proof of identity. It lives in sessionStorage so that
//  - a page reload or a short network drop resumes the same seat,
//  - every browser tab is its own player (handy for testing with several tabs),
//  - it is gone when the tab is closed.

import { noteMessage } from './bug-report.js';

const TOKEN_KEY = 'durak.session';
const CLOSE_LEAVE = 4000; // tells the server we left on purpose (no reconnect grace period)
// A ranked player who is offline for 60 s loses the game (Server/include/server.hpp), so on a bad
// connection every second counts: retries stay frequent, and an attempt that hangs is given up.
const CONNECT_TIMEOUT_MS = 6000; // no session hello by then: the attempt hangs, start a new one
const MAX_RETRY_MS = 3000;

function loadToken() {
  try { return sessionStorage.getItem(TOKEN_KEY) ?? ''; } catch { return ''; }
}

function storeToken(token) {
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable (private mode): the session just will not survive a reload */ }
}

export class Connection {
  constructor({ onSession, onMessage, onStatus }) {
    this.onSession = onSession;   // ({clientId, resumed}) after every (re)connect
    this.onMessage = onMessage;   // (parsed message) for every game message
    this.onStatus = onStatus;     // ('connecting' | 'online' | 'offline')
    this.socket = null;
    this.retryDelay = 500;
    this.retryTimer = null;
    this.helloReceived = false;
    this.connectTimer = null;
    // back on the network, or the phone shows the page again: try right away instead of waiting
    const retryNow = () => {
      if (this.socket && (this.helloReceived || this.socket.readyState === WebSocket.CONNECTING)) return;
      this.retryDelay = 500;
      this.connect();
    };
    window.addEventListener('online', retryNow);
    window.addEventListener('pageshow', retryNow);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retryNow();
    });
  }

  connect() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.connectTimer);
    if (this.socket) { // a hanging attempt: drop it (its events are ignored, see socket !== this.socket)
      const old = this.socket;
      this.socket = null;
      old.close();
    }
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    this.socket = socket;
    this.helloReceived = false;
    this.onStatus('connecting');
    // on a bad network the handshake can hang for a minute before the browser gives up
    this.connectTimer = setTimeout(() => {
      if (socket !== this.socket || this.helloReceived) return;
      this.socket = null;
      socket.close();
      this.onStatus('offline');
      this.scheduleReconnect();
    }, CONNECT_TIMEOUT_MS);

    socket.addEventListener('open', () => {
      socket.send(JSON.stringify({ session: loadToken() }));
    });

    socket.addEventListener('message', (event) => {
      if (socket !== this.socket) return;
      let data;
      try { data = JSON.parse(event.data); } catch { return; }

      if (!this.helloReceived) {
        // first frame is always the session hello
        if (typeof data.session !== 'string' || typeof data.client_id !== 'number') return;
        this.helloReceived = true;
        clearTimeout(this.connectTimer);
        this.retryDelay = 500;
        storeToken(data.session);
        this.onStatus('online');
        this.onSession({ clientId: data.client_id, resumed: data.resumed === true });
        return;
      }
      if (typeof data.message_type === 'number' && data.content && typeof data.content === 'object') {
        noteMessage('in', event.data); // the last ones go into a bug report (bug-report.js)
        this.onMessage(data);
      }
    });

    socket.addEventListener('close', (event) => {
      if (socket !== this.socket) return;
      clearTimeout(this.connectTimer);
      this.socket = null;
      this.onStatus('offline');
      if (event.code === 1008 || event.code === 1003) {
        // the server rejected this session (policy violation); start over with a fresh one
        storeToken('');
      }
      this.scheduleReconnect();
    });
  }

  scheduleReconnect() {
    clearTimeout(this.retryTimer);
    const jitter = Math.random() * 300;
    this.retryTimer = setTimeout(() => this.connect(), this.retryDelay + jitter);
    this.retryDelay = Math.min(this.retryDelay * 2, MAX_RETRY_MS);
  }

  send(text) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN && this.helloReceived) {
      noteMessage('out', text);
      this.socket.send(text);
      return true;
    }
    return false;
  }

  // leave the room on purpose: the server frees the seat immediately, then we start a fresh session
  leave() {
    const token = loadToken();
    storeToken('');
    const old = this.socket;
    this.socket = null;
    clearTimeout(this.retryTimer);
    if (old && old.readyState === WebSocket.OPEN && this.helloReceived) {
      old.close(CLOSE_LEAVE, 'leave');
    } else {
      // no working connection right now (phone was asleep, network gone): the server would keep the
      // seat for the whole reconnect grace period. Resume the old session just to say goodbye.
      if (old) old.close();
      if (token) this.sayGoodbye(token);
    }
    this.retryDelay = 500;
    this.connect();
  }

  sayGoodbye(token) {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    const giveUp = setTimeout(() => socket.close(), 5000);
    socket.addEventListener('open', () => socket.send(JSON.stringify({ session: token })));
    socket.addEventListener('message', () => { // the first frame is the session hello: we are that session again
      clearTimeout(giveUp);
      socket.close(CLOSE_LEAVE, 'leave');
    }, { once: true });
    socket.addEventListener('error', () => clearTimeout(giveUp));
  }
}
