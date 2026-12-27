# Durak Ranked accounts in Durak Online

Players can create an account in Durak Online or sign in with their existing **Durak Ranked** username and password.
There is only one account system, Durak Ranked's Supabase project, so an account works in both apps.
Durak Online stores no users or passwords.

- **Guests** (not signed in) pick any name and can create and join **casual** rooms.
- **Signed-in players** always play under their Durak Ranked username. They can create **ranked** rooms, which only signed-in players can join, or casual rooms.
- The lobby marks every player as `✓ account` or `guest`, so nobody can pretend to be someone else's account.

## How it works

```
browser ── username + password ──▶ Durak Ranked "username-signin" Edge Function ──▶ access token (1 h) + refresh token
browser ── access token (WebSocket, once per session) ──▶ Durak Online server
Durak Online server ── GET /auth/v1/user, GET /rest/v1/profiles ──▶ Supabase   (is the token valid? which username?)
```

- **The password only goes to Durak Ranked.** The game server only gets the access token. It checks the token with Supabase in a background thread, never stores or logs it, and remembers "this session = this account" until the session ends.
- **Signing in or out is only possible outside a room,** so a player's identity can't change mid-game.

### Sign in with Durak Ranked (no password)

Players who are already signed in on the Durak Ranked website don't type their password again:

```
Durak Online ── /?online_signin=<random state> ──▶ Durak Ranked website (signs in there if needed)
Durak Ranked website ── its own session ──▶ "online-signin" Edge Function ──▶ one-time sign-in code
Durak Ranked website ── https://durakonline.ch/#ranked_signin=<code>&state=<state> ──▶ Durak Online
Durak Online ── POST /auth/v1/verify (the code) ──▶ Supabase ──▶ its own access + refresh token
```

- **The code is the token hash of a Supabase magic link.** No email is sent. It works once and expires.
- **It only goes to Durak Online.** The address is fixed in the Durak Ranked website (`VITE_DURAK_ONLINE_URL`), and the code travels in the URL fragment, which is never sent to a server. Durak Online removes it from the address straight away.
- **Durak Online only accepts a code it asked for.** The random state is kept in that browser tab, so nobody can sign someone in to *their* account with a link.
- **Each site keeps its own sign-in,** so signing out on one doesn't sign out the other.
- Durak Ranked's **Online** button (`/?ranked=1`) uses it automatically, once per tab.
- The function is rate-limited to 20 sign-ins per player per 10 minutes. It must be deployed with `--no-verify-jwt` because the browser's CORS check sends no token, and it checks the session itself:
  `supabase functions deploy online-signin --no-verify-jwt` (in the Durak Ranked project folder). It uses the same `DURAK_ALLOWED_ORIGINS` secret as `username-signin`.
- The password sign-in stays available under **Use password**.
- **The server only needs Durak Ranked's public key,** the same one Durak Ranked's website ships to every browser. Never configure the **service role key** on the Durak Online server.

### Create an account in Durak Online

**Create account** sends the email, username and password directly to Supabase Auth with the project's public key. The same database trigger that runs for Durak Ranked signup creates the profile and ratings. The browser uses the new session to sign in to the game server.

If **Confirm email** is enabled in Supabase, add `https://durakonline.ch/?signup=1` under **Authentication → URL Configuration → Redirect URLs**. Keep the Ranked site and its existing redirect URLs. The confirmation email should use Supabase's confirmation link, which honors the requested return URL. Players open that link in the browser where they signed up so Durak Online can complete sign-in and restore their room invite. For local testing, add the equivalent URL for the local origin.

## Setup

### 1. Find the two public values of the Durak Ranked project
In the Supabase dashboard of Durak Ranked, open **Project Settings → API** (or **API Keys**):
- **Project URL**, e.g. `https://abcd1234.supabase.co`
- **Publishable key** (`sb_publishable_…`), or the legacy **anon** key

These are the same values as `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` / `VITE_SUPABASE_ANON_KEY` of the Durak Ranked website.

### 2. Put them into `deploy/.env` on the server
```
DURAK_SUPABASE_URL=https://abcd1234.supabase.co
DURAK_SUPABASE_KEY=sb_publishable_...
```
Restart with `docker compose -f docker-compose.tunnel.yml up -d`. The log should show `Durak Ranked accounts: on (...)`.

### 3. Allow durakonline.ch to use Durak Ranked's username sign-in
The `username-signin` Edge Function only answers websites listed in its `DURAK_ALLOWED_ORIGINS` secret.

**Keep the existing entries** (at least the Durak Ranked website) and add Durak Online:
```bash
# in the Durak Ranked project folder
supabase secrets set DURAK_ALLOWED_ORIGINS="https://durak-ranked.pages.dev,https://durakonline.ch"
```
You can check the current value in the Supabase dashboard under **Edge Functions → Secrets**. For local testing, also add `http://localhost:42069`.

No database change is needed for signing in.

### 4. Test
1. Open https://durakonline.ch. The guest panel should offer **Create account**.
2. Create an account or sign in, then click **Create ranked room**. Players are tagged `✓ account`.
3. Open the invite link in a private window without signing in. Joining is refused with a message.

## Ranked results count for the Online rating

After every ranked game the server books the result into Durak Ranked's **Online** rating.
It shows up there like a table game: in the history, the rating chart and on the Online leaderboard.

```
Durak Online server ── POST /rest/v1/rpc/record_online_game ──▶ Durak Ranked
   { secret, game reference, players' account ids, durak, start time }
```

- **Only the game server can book games.** The call carries a shared secret. Durak Ranked only stores its SHA-256 hash, and the public key alone can't book anything.
- **The server is the referee.** Online games aren't voted on, and they can't be reversed with a correction vote.
- **Retries:** if Durak Ranked can't be reached, the server tries again after 5 s, 30 s, 2 min and 10 min, then once per hour. Until it is booked, a result is kept in the `results` volume (`DURAK_RESULT_DIR`), so restarting or updating the server doesn't lose it. Durak Ranked refuses games that started more than a day ago: those stay in the folder as `<game reference>.refused`. Every game has a reference, so it's never booked twice.
- **Leaving a ranked game counts as a loss** (otherwise a player about to lose could just close the tab). Pressing Leave asks first, then ends the game right away with the leaver as the Durak. A player who only *lost the connection* (closed tab, network gone) has 60 seconds to come back, like on chess sites (`RANKED_RECONNECT_SECONDS` in `Server/include/server.hpp`); everyone sees a message, and after 60 s the same rule applies. Players who already got rid of all their cards are safe and can leave without losing.
- **Not moving loses too:** a player who makes no move for 2 minutes while the game waits for them is the Durak (`RANKED_IDLE_SECONDS`). Nobody sees that time until the last 30 seconds: then everyone sees a clock and who has to move. The 2 minutes start again whenever the table changes. A player who comes back from a lost connection has at least 30 seconds to move, once per move. This doesn't apply to speedruns, where the server moves for the player.
- **Speedruns have their own rating:** a ranked room can be switched to speedrun in the lobby (15 seconds for every move, `SPEEDRUN_MOVE_SECONDS`). Its games count for the **Speedrun** rating only, not for Online or Total. When the time is up, the server moves for the player; that isn't a loss. Durak Ranked needs the migrations `202612260001` and `202612260002` for it: apply them **before** updating this server. Until then ranked speedruns can't be booked and the Speedrun tab shows an error; everything else works.
- **Leavers get a warning** the next time they come back or sign in: "Players who keep leaving ranked games can be banned." There is no ban system yet; the server only remembers who to warn until it restarts.
- **A draw isn't booked:** that's when the last players run out of cards at the same moment.
- The log only shows the game reference, never names or account ids.

### Setup

1. **Durak Ranked:** apply migration `202612050001_online_results.sql` (`supabase db push`).
2. **Create the secret** on your own computer:
   ```bash
   SECRET=$(openssl rand -hex 32); echo "secret: $SECRET"
   printf %s "$SECRET" | sha256sum      # the hash for step 3
   ```
3. **Store the hash in Durak Ranked.** In the Supabase dashboard, open **SQL Editor** and run this (with the hash from step 2, not the secret):
   ```sql
   insert into private.online_config (secret_sha256) values ('<the 64 character hash>')
   on conflict (id) do update set secret_sha256 = excluded.secret_sha256, updated_at = now();
   ```
4. **Give the secret to the game server:** add `DURAK_RANKED_RESULT_SECRET=<the secret>` to `deploy/.env` and restart.
   The log should show `Durak Ranked results: on`. After a ranked game it shows `ranked game …: booked into the Online rating`.

To change the secret, repeat steps 2–4. To stop booking, empty `DURAK_RANKED_RESULT_SECRET` and restart.

## Private designs (One Piece)

The One Piece design shows characters and symbols that belong to somebody else, so only chosen players get it:

- **everybody whose Durak Ranked account existed on 24 December 2026** (12:40 UTC; `DURAK_PRIVATE_THEME_BEFORE`), also
  after changing their username,
- **newer players only if you add them.** In `deploy/.env` on the server:

```
DURAK_PRIVATE_THEME_USERS=danilpolo,another-username
```

These are Durak Ranked usernames (keep the ones that are already there); upper and lower case don't matter. Then
`docker compose -f docker-compose.tunnel.yml up -d` (this ends running games). The players sign in and find the design
under Settings → Design. For everybody else the server does not list it and answers `404` for each of its files.
`DURAK_PRIVATE_THEMES` says which designs are private (default `onepiece`). How it works:
`Server/include/private_themes.hpp`.

- Only the website is covered: whatever is in the public GitHub repository can still be read there.
- After making a design private, purge Cloudflare's cache once (Caching → Configuration → Purge Everything):
  it may keep the pictures it already has for up to a day.

## Luck ranking in Durak Ranked

Durak Ranked's **Friends** tab ranks you and your friends by luck in ranked games: on average per game,
how many percentage points the cards (the deal and the cards drawn from the deck) lowered your Durak
chance. It is the luck from the game review, computed once per game on the server, so it is the same
for everybody.

```
replays (read-only) ──▶ luck service ── POST /rest/v1/rpc/record_online_luck ──▶ Durak Ranked
                       (luck/main.mjs)    { secret, game reference, usernames in seat order, luck }
```

- The service (`luck` in the compose files) uses the review's code and seeds (`luck/compute.mjs`), so the numbers match the review. One game takes a few seconds of one CPU core; it is limited to half a core.
- It uses the **same secret** as the results (`DURAK_RANKED_RESULT_SECRET`) and the same `DURAK_SUPABASE_URL`/`DURAK_SUPABASE_KEY`. Without them it only logs `Durak Ranked luck: off`.
- It keeps what it booked in its own volume (`luck`), so every game is computed once. When the analysis changes (`ANALYSIS_VERSION` in `web/js/analysis.js`) it computes all games again.
- A game Durak Ranked doesn't know (yet) is asked again at the next polls, 30 times at most.
- The first start books every ranked game still in the replay folder (older games too).

### Setup

1. **Durak Ranked:** apply migration `202612160001_online_luck.sql` (`supabase db push`).
2. Restart with the new service: `docker compose -f docker-compose.tunnel.yml up -d --build`.
   `docker compose -f docker-compose.tunnel.yml logs -f luck` should show `Durak Ranked luck: on`, then `luck of …: booked` per game.

To look at the numbers without booking anything: `node luck/main.mjs --dry-run /path/to/replays`.
