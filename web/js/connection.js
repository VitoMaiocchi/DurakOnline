// WebSocket connection with the session handshake described in Networking/include/Networking/network.hpp.
//
// The session token is the only proof of identity. It lives in sessionStorage so that
//  - a page reload or a short network drop resumes the same seat,
//  - every browser tab is its own player (handy for testing with several tabs),
//  - it is gone when the tab is closed.

const TOKEN_KEY = 'durak.session';
const CLOSE_LEAVE = 4000; // tells the server we left on purpose (no reconnect grace period)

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
  }

  connect() {
    clearTimeout(this.retryTimer);
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const socket = new WebSocket(`${protocol}//${location.host}/ws`);
    this.socket = socket;
    this.helloReceived = false;
    this.onStatus('connecting');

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
        this.retryDelay = 500;
        storeToken(data.session);
        this.onStatus('online');
        this.onSession({ clientId: data.client_id, resumed: data.resumed === true });
        return;
      }
      if (typeof data.message_type === 'number' && data.content && typeof data.content === 'object') {
        this.onMessage(data);
      }
    });

    socket.addEventListener('close', (event) => {
      if (socket !== this.socket) return;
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
    this.retryDelay = Math.min(this.retryDelay * 2, 10000);
  }

  send(text) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN && this.helloReceived) {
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
