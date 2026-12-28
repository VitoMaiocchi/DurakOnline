"""Mock Durak server for design screenshots (tools/README.md): serves web/ and /assets like the real server,
with the same Content-Security-Policy, and plays one scripted scene over the WebSocket, so every screen can be shown
without three players. Not a game: it only sends messages, nothing is played.

usage: python3 mock_server.py <repo> <port> <scene>
  scene: login | home_lobby (the home screen; Create or Join opens the lobby) | lobby | lobby_36 (36 cards, 5 players) | lobby_speedrun | game_speedrun (the clock runs) | game_speedrun_slow (nobody has moved for 5 s) | game_idle_ranked, game_idle_other_ranked (you / another player lose soon without a move) | lobby_facts | game | game_two (one opponent) | game_defend | game_offer | game_wait | game_watch | durak | gameover | ranked
  game_watch: you joined late and watch; the live analysis gets the first moves of the test recording
              (the table shows its cards after those moves, so their grades appear on them)
  game_offer, game_wait: just dealt, the first move waits: you (or somebody else) may ask for new cards
  durak, gameover, lobby_facts: the game that ended is the test recording, with a streak of one of its players
  (so there is a fun fact); lobby_facts: you watched it, the lobby shows its "Last game" card
  lobby_ranked, game_ranked, game_defend_ranked: the same in a ranked room (everybody signed in), with the buttons
  only ranked rooms have (e.g. "My cards: hidden", whether watchers see your cards)
  ranked: the home screen, signed in with Durak Ranked; this server also plays Durak Ranked (sample
  ratings, history, friends) at its own address, so the tabs History, Rankings (with the bots), Friends, Profile and Puzzles work.
Extra routes (used by shoot.sh): /set-theme/<id> stores a design in the browser,
/set-card-set/<design>/<set> the deck (Settings → Cards) of that card set, /clear-storage a new visitor (nothing
stored), /set-session a fake Durak Ranked
sign-in (scene ranked). Always served: the test recording tools/test/fixtures/replay.json as
/replays/<its id>.json (open /?replay=<id>), a small bot arena leaderboard and sample /records.json (Records tab,
the replays link to the test recording).
"""
import asyncio, base64, hashlib, json, mimetypes, os, sys, itertools

REPO, PORT, SCENARIO = sys.argv[1], int(sys.argv[2]), sys.argv[3]
WEB = os.path.join(REPO, 'web')
CSP = ("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
       "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n") if os.environ.get('CSP', '1') == '1' else ''
ASSETS = os.path.join(REPO, 'Client', 'resources')
REPLAY = os.path.join(REPO, 'tools', 'test', 'fixtures', 'replay.json')
REPLAY_ID = json.load(open(REPLAY))['id'] if os.path.isfile(REPLAY) else ''
HOME_SCENES = ('login', 'ranked', 'home_lobby')  # no room: the home screen
RANKED_ROOM = SCENARIO.endswith('_ranked')  # lobby_ranked, game_ranked, …: a ranked room
SCENE = 'lobby' if SCENARIO == 'home_lobby' else SCENARIO.removesuffix('_ranked') if RANKED_ROOM else SCENARIO
# sample records (Server/src/records.cpp writes the real ones): a tie, a moment, records nobody holds yet
def _holder(name, step, day):
    return {"name": name, "replay": REPLAY_ID, "step": step, "date": day}
RECORDS = {"version": 1, "records": [
    {"id": "trumps_at_once", "value": 6, "holders": [_holder("Tester", 41, "2026-12-08")]},
    {"id": "durak_trumps", "value": 3, "holders": [_holder("Danil", 99, "2026-12-09")]},
    {"id": "pick_ups", "value": 7, "holders": [_holder("Luffy", 0, "2026-12-05"), _holder("Zoro", 0, "2026-12-10")]},
    {"id": "endgame", "value": 23, "holders": [_holder("Nami", 70, "2026-12-07"), _holder("Tester", 70, "2026-12-07")]},
    {"id": "comeback", "value": 5, "holders": [_holder("Tester", 72, "2026-12-11")]},
    {"id": "loss_streak", "value": 5, "holders": [_holder("Danil", 99, "2026-12-11")]},
]} if REPLAY_ID else {"version": 1, "records": []}

def card(suit, rank):  # suit: clubs0 spades1 diamonds2 hearts3; rank 0='2' .. 12='ace'
    return suit * 13 + rank

PLAYERS = {"1": "Luffy", "2": "Zoro", "3": "Nami", "4": "Danil"}
STREAKS = {"3000000000": 4}  # Bot Ivan of the test recording: "hasn't lost in 4 games"

def msgs():
    out = [(12, {"code": "K7QF3M", "ranked": RANKED_ROOM, "open": True}),
           (3, {"player_names": PLAYERS, "durak": 0, "accounts": []})]
    if SCENE == 'lobby':
        out += [(7, {"players": [2, 3]}), (6, {"state": 0})]
        out += [('sleep', 1.0), (3, {"player_names": {**PLAYERS, "5": "Law"}, "durak": 0, "accounts": []}),
                (7, {"players": [2, 3, 5]}), ('sleep', 0.3), (25, {"player": 3, "text": "Shambles!"})]
    elif SCENE == 'lobby_36':  # 36 cards, and as many players as they are enough for
        out[0] = (12, {"code": "K7QF3M", "ranked": False, "deck": 36, "open": True})
        out[1] = (3, {"player_names": {**PLAYERS, "5": "Law"}, "durak": 0, "accounts": []})
        out += [(7, {"players": [2, 3]}), (6, {"state": 0})]
    elif SCENE == 'lobby_speedrun':
        out[0] = (12, {"code": "K7QF3M", "ranked": False, "open": True, "speedrun": True})
        out += [(7, {"players": [2, 3]}), (6, {"state": 0})]
    elif SCENE in ('game', 'game_defend', 'game_big_hand', 'game_reactions', 'game_speedrun', 'game_speedrun_slow', 'game_idle', 'game_idle_other'):
        me_defends = SCENE == 'game_defend'
        # game_big_hand: after picking up a few times, 18 cards must all stay visible
        hand = [card(i % 4, (i * 5) % 13) for i in range(18)] if SCENE == 'game_big_hand' else \
               [card(3, 12), card(0, 4), card(1, 9), card(2, 2), card(3, 5), card(1, 0)]
        out += [(6, {"state": 1}),
                (2, {"hand": hand,
                     "middle_cards": {"0": card(0, 7), "6": card(0, 10), "1": card(2, 5)},
                     "draw_pile_cards": 18, "trump_card": card(3, 3), "trump_suit": 3,
                     "opponent_cards": {"1": 6, "2": 5, "3": 6, "4": 4}}),
                (4, {"defender": 4 if me_defends else 2, "attackers": [3, 1] if me_defends else [1, 3], "idle": [2] if me_defends else [4]}),  # I am player 4
                (5, {"ok": not me_defends, "pick_up": me_defends, "pass_on": False}),
                (25, {"player": 2, "text": "Nothing happened."}),
                (25, {"player": 3, "text": "tb", "reaction": "tb"}),
                (25, {"player": 1, "text": "67", "reaction": "67"}),
                (25, {"player": 4, "text": "leiterweiter", "reaction": "leiterweiter"})]
        if SCENE == 'game_speedrun':  # the clock runs (long enough for the test)
            out += [(12, {"code": "K7QF3M", "ranked": False, "open": True, "speedrun": True, "move_seconds": 15})]
        if SCENE == 'game_speedrun_slow':  # again and again, so the reminder is there whenever the test looks
            slow = (12, {"code": "K7QF3M", "ranked": False, "open": True, "speedrun": True, "move_seconds": 10})
            out += [slow] + [('sleep', 2.0), slow] * 8
        if SCENE in ('game_idle', 'game_idle_other'):  # the last seconds before a player loses without a move
            out += [(12, {"code": "K7QF3M", "ranked": True, "open": True, "idle_seconds": {"4": 30} if SCENE == 'game_idle' else {"3": 28, "1": 30}})]
        if SCENE == 'game_reactions':  # the ones that move the most, at the seats next to the edges
            out = [m for m in out if m[0] != 25]
            out += [(25, {"player": p, "text": r, "reaction": r}) for p, r in ((3, "speedrun"), (1, "haeppchen"), (2, "dance"), (4, "keineschande"))]
    elif SCENE == 'game_two':  # two players: one opponent, nobody else at the table
        out[1] = (3, {"player_names": {"1": "Luffy", "4": "Danil"}, "durak": 0, "accounts": []})
        out += [(6, {"state": 1}),
                (2, {"hand": [card(3, 12), card(0, 4), card(1, 9), card(2, 2), card(3, 5), card(1, 0)],
                     "middle_cards": {"0": card(0, 7), "6": card(0, 10), "1": card(2, 5)},
                     "draw_pile_cards": 30, "trump_card": card(3, 3), "trump_suit": 3, "opponent_cards": {"1": 5, "4": 6}}),
                (4, {"defender": 1, "attackers": [4], "idle": []}),
                (5, {"ok": False, "pick_up": False, "pass_on": False})]
    elif SCENE in ('game_offer', 'game_wait'):
        out += [(6, {"state": 1}),
                (2, {"hand": [card(3, 12), card(3, 4), card(3, 9), card(3, 2), card(3, 5), card(1, 0)], "middle_cards": {},
                     "draw_pile_cards": 28, "trump_card": card(2, 3), "trump_suit": 2,
                     "opponent_cards": {"1": 6, "2": 6, "3": 6, "4": 6}}),
                (4, {"defender": 1, "attackers": [4, 2], "idle": [3]}),
                (5, {"ok": False, "pick_up": False, "pass_on": False}),
                (12, {"code": "K7QF3M", "ranked": False, "open": True, "reshuffle_seconds": 15, "reshuffle_offer": SCENE == 'game_offer'})]
    elif SCENE == 'game_watch':
        out[1] = (3, {"player_names": {**PLAYERS, "5": "Law"}, "durak": 0, "accounts": [], "watchers": [4]})
        live = {k: v for k, v in json.load(open(REPLAY)).items() if k not in ('durak', 'ended_at')} if REPLAY_ID else None
        out += [(6, {"state": 1}),
                (2, {"hand": [], "middle_cards": {"0": 39, "6": 41, "1": 26}, "draw_pile_cards": 18, "trump_card": card(3, 3), "trump_suit": 3,
                     "opponent_cards": {"1": 6, "2": 5, "3": 6, "5": 6}}),
                (4, {"defender": 2, "attackers": [1, 3], "idle": [5]})]
        if live:
            live['from'], live['steps'] = 0, live['steps'][:4]
            out += [(33, {"data": json.dumps(live), "paused": False, "hiding": []})]
    elif SCENE == 'game_watch_hands':
        # watching with every hand shown (ranked "My cards: shown", or out of cards): big hands at the side
        # seats used to run off the window or over the table (GitHub issues #42, #44)
        out[1] = (3, {"player_names": {**PLAYERS, "5": "Law"}, "durak": 0, "accounts": [], "watchers": [4]})
        hands = {"1": [card(i % 4, (i * 3) % 13) for i in range(13)], "2": [card(1, r) for r in range(10)],
                 "3": [card(2, r) for r in (1, 4, 7, 9, 11)], "5": [card(i % 4, (i * 7) % 13) for i in range(16)]}
        out += [(6, {"state": 1}),
                (2, {"hand": [], "middle_cards": {"0": 39, "6": 41, "1": 26}, "draw_pile_cards": 0, "trump_card": card(3, 3), "trump_suit": 3,
                     "opponent_cards": {k: len(v) for k, v in hands.items()}, "hands": hands}),
                (4, {"defender": 2, "attackers": [1, 3], "idle": [5]})]
    elif SCENE in ('durak', 'gameover'):
        out[1] = (3, {"player_names": PLAYERS, "durak": 1 if SCENE == 'durak' else 2, "durak_name": "Zoro", "accounts": [], "streaks": STREAKS})
        out += [(6, {"state": 4 if SCENE == 'durak' else 3, "replay": REPLAY_ID})]
    elif SCENE == 'lobby_facts':
        out[1] = (3, {"player_names": PLAYERS, "durak": 2, "durak_name": "Zoro", "accounts": [], "watchers": [4], "streaks": STREAKS})
        # like the real server at the end (Room::endGame): first the watchers are cleared, then the lobby comes
        out += [(6, {"state": 1}), ('sleep', 0.3),
                (3, {"player_names": PLAYERS, "durak": 2, "durak_name": "Zoro", "accounts": [], "streaks": STREAKS}),
                (6, {"state": 0, "replay": REPLAY_ID})]
    if RANKED_ROOM:  # everybody is signed in with Durak Ranked
        out = [(t, {**c, "accounts": [int(i) for i in c["player_names"]]}) if t == 3 else (t, c) for t, c in out]
    return out

# ---------- a fake Durak Ranked (scene ranked): fixed sample data, nothing is stored ----------
ME = '00000000-0000-4000-8000-000000000004'  # Danil, client 4
ZORO = '00000000-0000-4000-8000-000000000002'
FAR = 4102444800  # 2100-01-01: the fake sign-in never needs a refresh
def b64url(obj):
    return base64.urlsafe_b64encode(json.dumps(obj).encode()).decode().rstrip('=')
SESSION = {"access_token": b64url({"alg": "none"}) + '.' + b64url({"sub": ME, "exp": FAR}) + '.x',
           "refresh_token": "test", "expires_at": FAR}
PROFILES = [{"id": ME, "username": "Danil", "created_at": "2026-09-01T12:00:00Z"},
            {"id": ZORO, "username": "Zoro", "created_at": "2026-09-02T12:00:00Z"}]
def rating(user, mode, value, games, losses):
    return {"user_id": user, "mode": mode, "rating": value, "games": games, "losses": losses}
RATINGS = [rating(ME, 'total', 1234.5, 12, 3), rating(ME, 'online', 1220.0, 8, 2), rating(ME, 'natural', 1214.5, 4, 1), rating(ME, 'speedrun', 1251.0, 6, 1),
           rating(ZORO, 'total', 1310.25, 20, 4), rating(ZORO, 'online', 1290.0, 15, 3)]
HISTORY = [
    {"game_id": 2, "mode": "online", "player_count": 3, "played_at": "2026-12-06T19:30:00Z", "state": "confirmed",
     "loser_ids": [ZORO], "loser_names": ["Zoro"], "delta": 8.5, "rating_after": 1234.5, "game_ref": REPLAY_ID},
    {"game_id": 1, "mode": "natural", "player_count": 4, "played_at": "2026-12-05T18:00:00Z", "state": "confirmed",
     "loser_ids": [ME], "loser_names": ["Danil"], "delta": -12.0, "rating_after": 1226.0, "game_ref": None},
]
for r in RATINGS:  # a warning on the Online card of the Profile tab (the mock server does not filter by user)
    r["loss_streak"] = 3 if r["mode"] == 'online' else 0
STATS = {  # the statistics of the Profile and Friends tabs
    "my_expected_losses": [{"player_count": 3, "games": 7, "losses": 1.5, "expected_losses": 2.4},
                           {"player_count": 4, "games": 5, "losses": 1, "expected_losses": 1.3}],
    "my_player_count_stats": [{"player_count": 3, "games": 7, "losses": 2, "elo_change": 21.4},
                              {"player_count": 4, "games": 5, "losses": 1, "elo_change": -3.2}],
    "my_table_effect": [{"user_id": ZORO, "username": "Zoro", "games": 9, "losses": 4, "expected_losses": 2.6},
                        {"user_id": "00000000-0000-4000-8000-000000000009", "username": "a_very_long_username_1", "games": 6, "losses": 1, "expected_losses": 1.8},
                        {"user_id": "00000000-0000-4000-8000-000000000008", "username": "Nami", "games": 2, "losses": 2, "expected_losses": 0.6}],
    "duel_stats": [{"games": 9, "my_losses": 4, "their_losses": 2, "both_lost": 1}],
    "friends_luck": [{"user_id": ZORO, "username": "Zoro", "games": 6, "luck": 12.6, "avg_luck": 2.1, "avg_deal": 1.4, "avg_draws": 0.7},
                     {"user_id": ME, "username": "Danil", "games": 2, "luck": -3, "avg_luck": -1.5, "avg_deal": -2.0, "avg_draws": 0.5}]}
RATING_HISTORY = [{"played_at": "2026-12-05T18:00:00Z", "rating_after": 1226.0, "delta": -12.0},
                  {"played_at": "2026-12-06T19:30:00Z", "rating_after": 1234.5, "delta": 8.5}]
def _arena_bot(name, rank, score, **more):  # every table size with the same score
    return {"name": name, "rank": rank, "games": 6000, "score": score, "margin": 0.03, "avg_ms": 0.2, **more,
            "sizes": {str(n): {"rank": rank, "ranked_bots": 2, "games": 1200, "durak_rate": score / n, "margin": 0.02} for n in range(3, 8)}}
ARENA = {"min_games": 200, "sizes": [3, 4, 5, 6, 7], "bots": [
    _arena_bot("Careful", 1, 0.84, owner="Zoro"), _arena_bot("Simple", 2, 1.16, example=True)]}

PUZZLE_SOLVES = [{"puzzle_id": "1-001", "xp": 10, "solved_at": "2026-12-09T20:00:00Z"}]
PUZZLE_PROGRESS = [{"user_id": ME, "xp": 10, "solved": 1}, {"user_id": ZORO, "xp": 130, "solved": 9}]

def ranked_answer(path):
    """The answer of the fake Durak Ranked to /rest/v1/… and /auth/v1/…"""
    if path.startswith('/rest/v1/rpc/'):
        name = path[len('/rest/v1/rpc/'):]
        return {**STATS, "my_game_history": HISTORY, "friend_game_history": HISTORY,
                "my_rating_history": RATING_HISTORY, "friend_rating_history": RATING_HISTORY,
                "my_puzzle_solves": PUZZLE_SOLVES, "puzzle_progress": PUZZLE_PROGRESS,
                "record_puzzle_solve": 10 + 15}.get(name, [])
    if path.startswith('/rest/v1/'):
        return {"profiles": PROFILES, "ratings": RATINGS,
                "friendships": [{"user_a": ZORO, "user_b": ME, "status": "accepted", "requested_by": ZORO}]}.get(path[len('/rest/v1/'):], [])
    return SESSION if path.startswith('/auth/v1/token') else {}

def frame(text):
    data = text.encode()
    n = len(data)
    head = bytes([0x81]) + (bytes([n]) if n < 126 else bytes([126]) + n.to_bytes(2, 'big'))
    return head + data

async def read_frame(reader):
    b1, b2 = await reader.readexactly(2)
    n = b2 & 0x7f
    if n == 126: n = int.from_bytes(await reader.readexactly(2), 'big')
    elif n == 127: n = int.from_bytes(await reader.readexactly(8), 'big')
    mask = await reader.readexactly(4) if b2 & 0x80 else b'\0\0\0\0'
    data = bytes(c ^ mask[i % 4] for i, c in enumerate(await reader.readexactly(n)))
    return b1 & 0x0f, data

# the inbox of a bug report admin (web/js/bug-report.js): fake reports, no screenshots
BUG_INBOX = [
    {"id": "a" * 32, "time": "2026-12-12 10:04:11 UTC", "reporter": "Nami", "signed_in": True, "screen": "game",
     "design": "classic", "window": "390 x 844 @3x, touch", "browser": "Mozilla/5.0 (iPhone)", "url": "/",
     "message": "My cards went off the screen", "room": "casual, game running", "replay": "", "puzzle": "",
     "errors": 0, "screenshot": False, "issue": ""},
    {"id": "b" * 32, "time": "2026-12-11 21:40:02 UTC", "reporter": "Zoro", "signed_in": False, "screen": "login",
     "design": "blue", "window": "1280 x 800 @1x", "browser": "Mozilla/5.0 (X11; Linux)", "url": "/",
     "message": "", "room": "", "replay": "", "puzzle": "", "errors": 2, "screenshot": False, "issue": ""},
]

# and the visitors per link shown above them (Server/include/visits.hpp)
VISITS = {"2026-12-01": {"direct": {"visitors": 5, "first_games": 2}, "search-ads": {"visitors": 12, "first_games": 3}}}

SESSIONS = itertools.count(100)

async def handle(reader, writer):
    try:
        request = (await reader.readuntil(b'\r\n\r\n')).decode()
    except Exception:
        writer.close(); return
    line, *headers = request.split('\r\n')
    path = line.split(' ')[1].split('?')[0]
    hdr = {h.split(':', 1)[0].lower(): h.split(':', 1)[1].strip() for h in headers if ':' in h}
    if int(hdr.get('content-length', 0) or 0):
        await reader.readexactly(int(hdr['content-length']))  # a POST's body (unused): read it before answering
    if path == '/ws':
        accept = base64.b64encode(hashlib.sha1((hdr['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
        writer.write(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n'.encode())
        await read_frame(reader)  # session hello
        # scene ranked: a new id for every session, like the real server (the page signs in again when it is new)
        client = next(SESSIONS) if SCENARIO == 'ranked' else 4
        writer.write(frame(json.dumps({"session": "x" * 32, "client_id": client, "resumed": False})))
        try:
            if SCENARIO not in HOME_SCENES:
                for t, c in msgs():
                    if t == 'sleep': await writer.drain(); await asyncio.sleep(c); continue
                    writer.write(frame(json.dumps({"message_type": t, "content": c})))
        except ConnectionError:
            writer.close(); return  # the browser was already gone
        await writer.drain()
        try:
            while True:
                op, data = await read_frame(reader)
                if op == 8: break
                # scene home_lobby: the home screen, and creating or joining a room (message 10) opens the lobby
                if SCENARIO == 'home_lobby' and op == 1 and json.loads(data).get('message_type') == 10:
                    for t, c in msgs():
                        if t == 'sleep': await writer.drain(); await asyncio.sleep(c); continue
                        writer.write(frame(json.dumps({"message_type": t, "content": c})))
                    await writer.drain()
                # scene ranked: every sign-in (the stored fake session) is accepted
                if SCENARIO == 'ranked' and op == 1 and json.loads(data).get('message_type') == 16:
                    writer.write(frame(json.dumps({"message_type": 17, "content": {"signed_in": True, "username": "Danil"}})))
                    await writer.drain()
                # scene ranked: the friend (Zoro) is online, waiting in a room (the Friends tab offers to join)
                if SCENARIO == 'ranked' and op == 1 and json.loads(data).get('message_type') == 30:
                    writer.write(frame(json.dumps({"message_type": 31, "content": {"friends": [{"user_id": ZORO, "status": "room", "room": "K7QF3M"}]}})))
                    await writer.drain()
                # scene ranked: the signed-in player is a bug report admin, the inbox has two reports
                if SCENARIO == 'ranked' and op == 1 and json.loads(data).get('message_type') == 35:
                    writer.write(frame(json.dumps({"message_type": 36, "content": {"data": json.dumps(BUG_INBOX), "visits": json.dumps(VISITS)}})))
                    await writer.drain()
        except Exception:
            pass
        writer.close(); return
    if path == '/config.json':
        accounts = {"url": f"http://{hdr.get('host', f'127.0.0.1:{PORT}')}", "key": "test"} if SCENARIO == 'ranked' else None
        body, mime = json.dumps({"accounts": accounts}).encode(), 'application/json'
    elif SCENARIO == 'ranked' and path.startswith(('/rest/v1/', '/auth/v1/')):
        body, mime = json.dumps(ranked_answer(path)).encode(), 'application/json'
    elif path == f'/replays/{REPLAY_ID}.json' and REPLAY_ID:
        body, mime = open(REPLAY, 'rb').read(), 'application/json'
        if RANKED_ROOM: body = json.dumps({**json.loads(body), "ranked": True}).encode()  # its records count then
    elif path == '/arena/leaderboard.json':
        body, mime = json.dumps(ARENA).encode(), 'application/json'
    elif path == '/records.json':
        body, mime = json.dumps(RECORDS).encode(), 'application/json'
    elif path == '/clear-storage':
        body, mime = b'<script>localStorage.clear()</script>', 'text/html'
    elif path == '/set-session':
        body = f'<script>localStorage.setItem("durak.account", {json.dumps(json.dumps(SESSION))})</script>'.encode()
        mime = 'text/html'
    elif path.startswith('/set-theme/'):
        theme = path.rsplit('/', 1)[1]
        body = f'<script>localStorage.setItem("durak.theme", {json.dumps(theme)})</script>'.encode()
        mime = 'text/html'
    elif path.startswith('/set-card-set/'):
        _, _, theme, card_set = path.split('/', 3)
        body = f'<script>localStorage.setItem("durak.deck", {json.dumps(theme + ":" + card_set)})</script>'.encode()
        mime = 'text/html'
    else:
        if path == '/': path = '/index.html'
        root, rel = (ASSETS, path[len('/assets/'):]) if path.startswith('/assets/') else (WEB, path[1:])
        from urllib.parse import unquote
        full = os.path.realpath(os.path.join(root, unquote(rel)))
        if not full.startswith(os.path.realpath(root)) or not os.path.isfile(full):
            writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); await writer.drain(); writer.close(); return
        body = open(full, 'rb').read()
        mime = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if full.endswith('.js'): mime = 'text/javascript'
    csp = '' if path.startswith(('/clear-storage', '/set-theme/', '/set-card-set/', '/set-session')) else CSP
    if line.startswith('HEAD '): body_out = b''  # e.g. the History tab asks whether a recording exists
    else: body_out = body
    writer.write(f'HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\n{csp}Content-Length: {len(body)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n'.encode() + body_out)
    await writer.drain(); writer.close()

async def main():
    server = await asyncio.start_server(handle, '127.0.0.1', PORT)
    async with server: await server.serve_forever()

asyncio.run(main())
