# Tests

One command runs everything, locally and on GitHub (`.github/workflows/tests.yml`, on every push and pull request):

```
tools/test/run.sh           # everything (first run builds the server with its tests: a few minutes)
tools/test/run.sh --fast    # without the server build: about a minute
tools/test/run.sh --server  # only the server half: C++ tests and a real game
```

Needs Node 22, Python 3 and Chrome or Chromium (`CHROME=/path/to/chrome` if it isn't found; Playwright's
Chromium in `~/.cache/ms-playwright` is found by itself). For the server half also g++, cmake and libcurl
(`apt install g++ cmake libcurl4-openssl-dev`); rapidjson is cloned at the pinned commit if it is missing.
No npm packages.

**Why:** on 2026-12-07 a change used a variable before declaring it in `buildGame()` (`web/js/app.js`). Every
render of the game screen threw and nobody could see the table or their hand, in every design. The smoke
tests below fail on exactly that.

## What is checked

| Step | File | Fails when | Time |
|---|---|---|---|
| Static check | `static-check.mjs` | a JS file doesn't parse (modules are checked as modules: `node --check` alone passes them silently); an import points to a missing file or a name the file doesn't export (a blank app, or a dead worker); `new Worker(...)` points to a missing file | 1 s |
| Protocol contract | `contract.mjs` | a number the client uses differs from the C++ enum: `MessageType`, `GameState`, `ClientAction`, `RoomEdit`, suits (`protocol.js`), roles, battle phases and types (`engine.js`), rank count, `SLOT_COUNT` | < 1 s |
| Fun facts | `fun-facts.mjs` | a fact at the end of a game appears below its threshold or not just past it, wrong words for "You", more than three facts, two about one player while others have some; the records a game set or tied (`records-tab.js`) | < 1 s |
| Space design files | `space-assets.mjs` | the space design serves more than 17 MB (warning above 8 MB; its card decks `cards-*/` count apart, 2.2 MB each) or all of `web/` more than 50 MB (the server drops files past 64 MB); a picture over its tier's size limit, or one screen's pictures over its decoded-memory limit (device plan in `docs/space/ROADMAP.md`); a picture in `web/themes/space/assets/` without source, licence and credit in its `manifest.json`, or or a card picture with EXIF, XMP, ICC, IPTC, a comment or PNG text chunks; a card that is not 500 × 726; an `http(s)://` or `//` address in the space design; an SVG outside a card deck, or one in a deck with a script, an event handler or a reference to anything outside the file. The built pictures are git-ignored until final, so on GitHub it mostly checks the sizes | < 1 s |
| Space Moon | `space-moon.mjs` | the home screen's Moon (`web/js/space/moon.js`) picks the wrong phase frame for a time (against the new-moon table and independent full-moon times, also before and after the table), or shows the Moon the wrong way up for a time zone north or south of the equator | < 1 s |
| Space graphics | `space-gfx.mjs` | Settings → Graphics (`web/js/gfx.js`) resolves a choice to the wrong tier: Auto on a touch or mouse device, Off not using the Lite pictures, `?gfx=` not overriding. The smoke tests run the space design in Lite and check its four Graphics choices | < 1 s |
| Moving card pictures | `card-play.mjs` | a deck's moving picture (`play` in `theme.json`, `web/js/card-play.js`) does not move, does not end, is replaced when the screen is drawn again, does not move the second time, shows for two cards at once, for a number card or in the hand, or shows with Animations off or when the system asks for less motion | ~20 s |
| Decks of 36 and 52 cards | `deck.mjs` | the analysis or the card weights counting cards that are not in the deck (no error, only wrong Durak chances); games with 36 cards that never end; a recording without a deck not opened as 52 cards | ~5 s |
| Languages | `languages.mjs` | a text in the app has no German, Russian or Ukrainian translation or other placeholders, a translation is not used any more, a notice of the server was reworded without its translation, `?lang=` is ignored | < 1 s |
| Move help | `move-help.mjs` | the help with playing a card (`web/js/move-help.js`) disagrees with the rules engine in whole random games: a move that is allowed is refused or its card shown as useless, a second tap plays to a spot that is not allowed, a refused move without a reason | ~4 s |
| Design details | `design-details.mjs` | in any design, a chat message covers whose turn it is, a reaction gets a box around it, the buttons of the end screen are not in one line, a phone lobby needs two lines for a short name, or "Leave" is too low for a finger | ~10 s |
| Select a card | `select-card.mjs` | with a mouse a second click on a selected card plays it instead of taking it back, with a finger the second tap does not play it, or the line above the hand says something else | ~10 s |
| New players | `new-players.mjs` | for a guest or a signed-in player, on phone and laptop: the line "52 cards, 2 to 8 players" is missing at the big button in one of the languages, the empty list of open rooms does not start a bot game, a new room is ranked without asking, "Switch to ranked" does not say why it is not possible, today's puzzle does not open after a game, a guest's solved daily puzzles are lost on reload | ~30 s |
| Browser smoke tests | `smoke.mjs` | on any screen, design and size: a JS error or unhandled rejection, a CSP violation, a required file that doesn't load, a screen the app is on but didn't draw, a missing must-have element, a button a design hid, an error note on a tab, names on the puzzle roadmap that overlap or break in the middle of a word | ~2 min |
| C++ server tests | `Test/*.cpp` (GoogleTest, `ctest`) | the game rules on the server: battles, roles, the game, bots, networking, earlier bug fixes, the room: who gets the live analysis, the streaks (`test_room.cpp`, with a stub network) | build + a few s |
| Server limits | `server-limits.mjs` | the real server, without a browser: a file the browser already has doesn't come back as `304 Not Modified` (ETag); one address that connects and drops again and again keeps more than 8 sessions waiting for a reconnect, or the limit ends more than the oldest; a private design (One Piece) that a guest or another player can load or see in the list, that a chosen player does not get, or that Cloudflare could cache for everybody | ~20 s |
| Slow client | `slow-client.mjs` | the real server, without a browser: a player who does not read what the server sends holds up everybody else (another player waits more than 1 s for an answer), or is never dropped | ~5 s |
| Room limit | `room-limit.mjs` | the real server, without a browser: with half of all rooms taken, an address with 10 or more rooms can still create one (a few computers could take every room), or it can not join one any more, or other addresses can not create theirs | ~20 s |
| Bot rooms | `bot-room.mjs` | the real server, without a browser: a player alone with bots who comes back within 30 s is not in their game any more, a bot room of a closed tab stays open longer than that, or a seat in a room with another real player is lost early | ~40 s |
| Saved results | `saved-results.mjs` | the real server with a fake Durak Ranked, without a browser: a ranked result that could not be booked is gone after the server was killed, is booked twice, or a refused one is tried again | ~5 s |
| A real game | `e2e.mjs` | see below: anything on the way from the home screen through a whole game to the replay's analysis | ~1 min |

The smoke tests use the mock server (`tools/screenshots/mock_server.py`): it sends scripted messages, so no
real server or players are needed. Pages: `login`, `lobby`, `game`, `game_defend`, `game_big_hand` (18 cards: all must stay inside the hand and the window), `game_watch_hands` (watching, everyone's hand shown: big hands must stay inside the window), `game_reactions` (every reaction in the menu and wide ones at the side seats: none may be cut off at any moment of its animation), `durak`, `gameover`, `gameover_ranked` (a game that set records),
`settings` (the sheet, opened in a game), `replay` (a recorded game, `fixtures/replay.json`), and the Durak Ranked
tabs `history`, `rankings`, `friends`, `profile`, `bots`, signed in: for those the mock server also plays a fake
Durak Ranked at its own address with sample ratings, games and a friend (no real accounts); designs: the built-in ones and every folder design in `web/themes/index.json`; sizes: laptop (1280 × 900) and
phone (390 × 844). Screenshots of failed pages go to a temporary folder (or `SMOKE_OUT` / `--out`); on GitHub
they are attached to the run as `smoke-failures`.

### A real game, end to end

`e2e.mjs` starts the real C++ server (guest mode, replays recorded to a temporary folder), and one headless
browser plays a whole game against two of the server's bots through the real UI: name, **Create new room**,
**+ Add bot** twice, **I'm ready**, then it plays like a careful beginner (beats with its cheapest card or picks up,
attacks with its cheapest card, otherwise **Done**) until the end screen. Then it opens **Watch replay**, runs the
**Analysis** (the analysis worker) and checks the recording with `tools/check-replays.mjs`.
Meanwhile a second browser joins the running game with the room code, opens the live **Analysis** and waits for
its graph, a rated move and the graph to grow with the game (and that it never names a better move); the
player must have seen the notice that a watcher sees the live analysis. After the game the watcher must be in the
lobby, with a "Last game" card when the player's end screen shows fun facts. Its Chrome starts before the game, because
a cold start can take longer than the game.

It fails on a JS error, CSP violation or missing file; a step that doesn't come in time; a game where nothing
changes for 45 s (stuck); the server exiting; a recording the rules engine doesn't accept; a screen that is
rebuilt for most of the server's messages instead of once per frame (more than 0.6 times per message; it is about
0.2, and was 1.05 before `scheduleRender` in `app.js`). So it catches what the
mock server can't: client and server disagreeing about a message (a renamed field leaves the game stuck),
a game that hangs, the end screen, replay and analysis with real data. On failure a screenshot and the server's
log go to `E2E_OUT` / `--out` (on GitHub: `e2e-failure`). Each game is different (the deal is random).

Single steps and narrower runs:

```
node tools/test/static-check.mjs
node tools/test/contract.mjs
node tools/test/smoke.mjs --scenes game,lobby --designs classic,onepiece --out /tmp/smoke
node tools/test/server-limits.mjs --server build_test/Server/DurakServer
node tools/test/e2e.mjs --server build_test/Server/DurakServer --out /tmp/e2e
```

## Adding to it

What makes a good test, and what to do when one fails: [`CLAUDE.md`](CLAUDE.md).

- **A new screen:** an entry in `SCENES` in `smoke.mjs`: the screen the app must show and its must-have elements
  (`{ 'CSS selector': minimum count }`); choose elements whose absence means the screen is broken. If a click
  leads there (a tab, a sheet), list it in `click`. A screen inside a room needs a scene in `msgs()` of
  `tools/screenshots/mock_server.py` (the messages that lead there); a Durak Ranked page may need sample data
  in `ranked_answer()` there. A scene name ending in `_ranked` (`lobby_ranked`, `game_ranked`) plays the same
  scene in a ranked room, for the buttons only ranked rooms have.
- **A button a design must not hide:** list it in `visible` of the scene (`['.show-cards']`): it must be on the page
  and visible (not `display: none`, `visibility: hidden` or transparent) in every design. `must` only counts elements.
  `ALWAYS_VISIBLE` lists what every page must show: the bug button (`web/js/bug-report.js`). The `bug_report`
  scene taps it and waits for its form and the screenshot's thumbnail. The `bug_inbox` scene does the same signed in (the mock
  server's fake Durak Ranked player is a bug report admin there) and waits for the inbox's reports.
- **A new recording** (after the replay format changes): `node tools/test/e2e.mjs --keep-replay <dir>`, then copy
  the file to `fixtures/replay.json`.
- **A new design** is tested automatically once it is in `web/themes/index.json`. Pictures under
  `web/themes/<id>/` may be missing (they fall back); scripts, styles, JSON and fonts may not.
- **A new number shared with the server** (a message type, an action, …): add the pair to `PAIRS` in `contract.mjs`.
- **A server rule:** a GoogleTest test in `Test/` (see `Test/test_bugfixes.cpp` for small hands-on examples),
  registered in `Test/CMakeLists.txt`.

## Ideas for later

In `ideas.md` (Testing, later): JS unit tests, ESLint.
