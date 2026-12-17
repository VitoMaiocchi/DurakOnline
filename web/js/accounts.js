// Durak Ranked accounts in the browser.
//
// Sign-in goes straight to Durak Ranked (its "username-signin" Edge Function, which
// checks the password with Supabase Auth). Our game server never sees the password.
// We keep the Supabase session (access + refresh token) in localStorage, like the Durak
// Ranked website does, and give the game server only the short-lived access token.
//
// Settings come from /config.json (served by the game server, public values only):
//   { "accounts": { "url": "https://xyz.supabase.co", "key": "<publishable key>", "signup": "https://…" } }
// or { "accounts": null } when accounts are switched off on this server.

const STORE_KEY = 'durak.account';
const REFRESH_MARGIN_S = 120; // refresh the access token when it expires within 2 minutes

let config = null;

export async function loadAccountConfig() {
  try {
    const response = await fetch('/config.json', { cache: 'no-store' });
    const data = await response.json();
    const accounts = data && data.accounts;
    if (accounts && typeof accounts.url === 'string' && typeof accounts.key === 'string') {
      config = { url: accounts.url, key: accounts.key, signup: typeof accounts.signup === 'string' ? accounts.signup : '' };
    }
  } catch {
    config = null;
  }
  return config;
}

export function accountsAvailable() { return config !== null; }

function load() {
  try {
    const session = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
    if (session && typeof session.access_token === 'string' && typeof session.refresh_token === 'string') return session;
  } catch { /* ignore */ }
  return null;
}

function store(session) {
  try {
    if (session) localStorage.setItem(STORE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORE_KEY);
  } catch { /* storage blocked: the sign-in only lasts for this page */ }
}

export function hasStoredSession() { return load() !== null; }

// "exp" from the JWT payload (seconds). We only read it to know when to refresh;
// the game server verifies the token properly with Supabase.
function expiresAt(accessToken) {
  try {
    const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(payload)).exp;
    return typeof exp === 'number' ? exp : 0;
  } catch {
    return 0;
  }
}

function sessionFrom(body) {
  if (!body || typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string') {
    throw new Error('Unexpected answer from Durak Ranked.');
  }
  return { access_token: body.access_token, refresh_token: body.refresh_token, expires_at: expiresAt(body.access_token) };
}

function headers(bearer) {
  return {
    'Content-Type': 'application/json',
    apikey: config.key,
    Authorization: `Bearer ${bearer ?? config.key}`,
  };
}

export async function signIn(username, password) {
  if (!config) throw new Error('Accounts are not available on this server.');
  let response;
  try {
    response = await fetch(`${config.url}/functions/v1/username-signin`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ username, password }),
    });
  } catch {
    throw new Error('Could not reach Durak Ranked. Check your connection.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new Error('Too many sign-in attempts. Try again later.');
    throw new Error('Wrong username or password.');
  }
  const session = sessionFrom(body);
  store(session);
  return session;
}

const SIGNUP_KEY = 'durak.pendingSignup';

async function signupRequest(path, data) {
  if (!config) throw new Error('Accounts are not available on this server.');
  let response;
  try {
    response = await fetch(`${config.url}/auth/v1/${path}`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(data),
    });
  } catch {
    throw new Error('Could not reach Durak Ranked. Check your connection.');
  }
  return { status: response.status, ok: response.ok, body: await response.json().catch(() => null) };
}

export async function signUp(username, email, password, room) {
  // PKCE binds the email confirmation to the browser that requested it. Keep the
  // verifier in localStorage so the link can open in a different tab.
  if (!globalThis.crypto?.subtle) throw new Error('Open Durak Online over HTTPS to create an account.');
  const verifier = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0')).join('');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const pending = JSON.stringify({ verifier, room });
  try {
    localStorage.setItem(SIGNUP_KEY, pending);
  } catch {
    throw new Error('Allow browser storage for Durak Online to create an account.');
  }

  let awaitingEmail = false;
  try {
    const redirect = new URL('/?signup=1', location.origin);
    const { status, ok, body } = await signupRequest(`signup?${new URLSearchParams({ redirect_to: redirect.href })}`, {
      email, password, data: { username },
      code_challenge: challenge, code_challenge_method: 's256',
    });
    if (!ok) {
      if (status === 429) throw new Error('Too many signup attempts. Try again later.');
      const message = body?.msg ?? body?.message ?? '';
      if (body?.error_code === 'user_already_exists' || body?.error_code === 'email_exists' ||
          /user already registered/i.test(message)) {
        throw new Error('There is already an account for this email. Please sign in.');
      }
      if (/database error saving new user/i.test(message)) {
        throw new Error('Could not create the account. This username may already be taken.');
      }
      if (status >= 500) throw new Error('Could not create the account. Please try again.');
      throw new Error(message || 'Could not create the account. Check your details and try again.');
    }
    if (body?.access_token) {
      store(sessionFrom(body));
      return true;
    }
    if (typeof (body?.user ?? body)?.id !== 'string') throw new Error('Unexpected answer from Durak Ranked.');
    awaitingEmail = true;
    return false;
  } finally {
    if (!awaitingEmail && localStorage.getItem(SIGNUP_KEY) === pending) localStorage.removeItem(SIGNUP_KEY);
  }
}

/** Removes the email callback from the address and restores the room invite before rendering. */
export function takeSignupReturn() {
  const url = new URL(location.href);
  if (url.searchParams.get('signup') !== '1') return null;
  const code = url.searchParams.get('code');
  const fragment = new URLSearchParams(url.hash.slice(1));
  const failed = url.searchParams.has('error') || fragment.has('error');
  if (!code && !failed) return null;
  let pending;
  try {
    pending = JSON.parse(localStorage.getItem(SIGNUP_KEY));
  } catch { /* the email may have been opened in a different browser */ }
  for (const name of ['signup', 'code', 'error', 'error_code', 'error_description']) url.searchParams.delete(name);
  url.hash = '';
  if (typeof pending?.room === 'string' && /^[A-Z0-9]{1,9}$/i.test(pending.room)) {
    url.searchParams.set('room', pending.room);
  }
  history.replaceState(history.state, '', url);
  if (failed) return { error: 'This confirmation link has expired or was already used. Try signing in or creating your account again.' };
  if (!/^[a-f0-9]{64}$/.test(pending?.verifier ?? '')) {
    return { error: 'Open the confirmation link in the browser where you signed up, or try signing in now.' };
  }
  return { code, verifier: pending.verifier };
}

export async function confirmSignup({ code, verifier }) {
  const { ok, body } = await signupRequest('token?grant_type=pkce', { auth_code: code, code_verifier: verifier });
  if (!ok) throw new Error('Could not finish signing in. Try signing in with your username and password.');
  store(sessionFrom(body));
  try {
    if (JSON.parse(localStorage.getItem(SIGNUP_KEY))?.verifier === verifier) localStorage.removeItem(SIGNUP_KEY);
  } catch { /* signing in already succeeded */ }
}

/////////////////////////
// "Sign in with Durak Ranked": no password if you are signed in on the Durak Ranked website
/////////////////////////
//
// 1. We send the player to Durak Ranked with ?online_signin=<state>, a random value kept in this
//    browser's localStorage for 30 minutes (together with our own ?room=… etc. to come back to).
//    Not sessionStorage: the way back can end in another tab (e.g. Durak Ranked installed as an
//    app on Android opens it, then sends the player back to the browser).
// 2. Durak Ranked (signed in, or after signing in there) gets a one-time sign-in code from its
//    online-signin Edge Function and sends the player back to us: /#ranked_signin=<code>&state=<state>
// 3. We accept the code only if the state is ours (so nobody can sign us in to their account with
//    a link), exchange it at Durak Ranked for our own session, and remove it from the address.

const SIGNIN_KEY = 'durak.rankedSignIn';
const SIGNIN_STATE = /^[A-Za-z0-9_-]{22,64}$/;
const SIGNIN_CODE = /^[A-Za-z0-9_-]{20,200}$/;
const SIGNIN_MAX_AGE_MS = 30 * 60 * 1000;

/** The configured Durak Ranked website, or '' if there is none. */
export function rankedSite() {
  try {
    const site = new URL(config?.signup ?? '');
    return site.protocol === 'https:' || site.hostname === 'localhost' ? site.origin : '';
  } catch {
    return '';
  }
}

/** Goes to Durak Ranked to sign in there (or straight back, if already signed in there). */
export function startRankedSignIn() {
  const site = rankedSite();
  if (!site) throw new Error('Durak Ranked is not available on this server.');
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const signInState = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  try {
    localStorage.setItem(SIGNIN_KEY, JSON.stringify({ state: signInState, search: location.search, at: Date.now() }));
  } catch {
    throw new Error('Your browser blocks storage for this site, so this sign-in can not work. Use your password.');
  }
  location.assign(`${site}/?online_signin=${signInState}`);
}

/**
 * Takes a sign-in code that Durak Ranked sent back (and removes it from the address).
 * Returns null if there is none, { code } or { error }.
 */
export function takeRankedSignInCode() {
  const fragment = new URLSearchParams(location.hash.slice(1));
  if (!fragment.has('ranked_signin')) return null;
  let started = null;
  try {
    started = JSON.parse(localStorage.getItem(SIGNIN_KEY) ?? 'null');
    localStorage.removeItem(SIGNIN_KEY);
    sessionStorage.removeItem(SIGNIN_KEY); // left over from the old version
  } catch { /* ignore */ }
  if (started && !(typeof started.at === 'number' && Date.now() - started.at < SIGNIN_MAX_AGE_MS)) started = null;
  // back to the address we left from (e.g. ?room=…), without the code
  const search = typeof started?.search === 'string' && started.search.length < 200 ? started.search : '';
  history.replaceState(history.state, '', `${location.pathname}${search}`);

  const code = fragment.get('ranked_signin') ?? '';
  const state = fragment.get('state') ?? '';
  if (!started || !SIGNIN_STATE.test(state) || state !== started.state) {
    return { error: 'That sign-in was started in another browser or took too long. Please press "Sign in with Durak Ranked" again.' };
  }
  if (!SIGNIN_CODE.test(code)) return { error: 'Durak Ranked sent an invalid sign-in. Please try again.' };
  return { code };
}

/** Exchanges the one-time code from Durak Ranked for our own session. */
export async function signInWithCode(code) {
  if (!config) throw new Error('Accounts are not available on this server.');
  let response;
  try {
    response = await fetch(`${config.url}/auth/v1/verify`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ type: 'magiclink', token_hash: code }),
    });
  } catch {
    throw new Error('Could not reach Durak Ranked. Check your connection.');
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error('That sign-in has expired or was already used. Please sign in again.');
  const session = sessionFrom(body);
  store(session);
  return session;
}

async function refresh(session) {
  const response = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ refresh_token: session.refresh_token }),
  });
  if (response.status === 400 || response.status === 401) {
    store(null); // the refresh token was revoked or used up: sign in again
    return null;
  }
  if (!response.ok) throw new Error('Could not reach Durak Ranked.');
  const fresh = sessionFrom(await response.json());
  store(fresh);
  return fresh;
}

// a valid access token, refreshed if needed; null = not signed in (anymore)
export async function freshAccessToken() {
  if (!config) return null;
  let session = load();
  if (!session) return null;
  if (!session.expires_at || session.expires_at - Date.now() / 1000 < REFRESH_MARGIN_S) {
    session = await refresh(session);
  }
  return session ? session.access_token : null;
}

export async function signOut() {
  const session = load();
  store(null);
  if (!config || !session) return;
  try {
    // ends only this sign-in at Durak Ranked (scope=local; the default would also sign the player out
    // of the Durak Ranked website). Best effort, we are signed out locally anyway.
    await fetch(`${config.url}/auth/v1/logout?scope=local`, { method: 'POST', headers: headers(session.access_token) });
  } catch { /* ignore */ }
}

export function forgetSession() { store(null); }

// The Durak Ranked user id of the stored session (the "sub" of the access token). Only used to
// mark "you" in lists; what the player may read is decided by the database, not by this value.
export function currentUserId() {
  const session = load();
  if (!session) return '';
  try {
    const payload = session.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const sub = JSON.parse(atob(payload)).sub;
    return typeof sub === 'string' ? sub : '';
  } catch {
    return '';
  }
}

// Reads or changes Durak Ranked data as the signed-in player, through the same REST API the Durak
// Ranked website uses. The database's row level security decides what the player may see and do.
// path is relative to /rest/v1/ (e.g. "ratings?select=…" or "rpc/my_game_history").
// With a body the request is a POST (used for the RPC functions).
export async function rankedRequest(path, body) {
  if (!config) throw new Error('Accounts are not available on this server.');
  const token = await freshAccessToken();
  if (!token) throw new Error('Please sign in again.');
  let response;
  try {
    response = await fetch(`${config.url}/rest/v1/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: headers(token),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Could not reach Durak Ranked. Check your connection.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // database errors are written for players (e.g. "No player with that username")
    const message = data && typeof data.message === 'string' ? data.message : '';
    throw new Error(message || 'Durak Ranked could not answer. Please try again.');
  }
  return data;
}
