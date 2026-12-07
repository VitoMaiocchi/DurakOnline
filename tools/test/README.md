# Tests

One command runs everything, locally and on GitHub (`.github/workflows/tests.yml`, on every push and pull request):

```
tools/test/run.sh          # everything (first run builds the server with its tests: a few minutes)
tools/test/run.sh --fast   # without the C++ build: about a minute
```

Needs Node 22, Python 3 and Chrome or Chromium (`CHROME=/path/to/chrome` if it isn't found; Playwright's
Chromium in `~/.cache/ms-playwright` is found by itself). For the C++ tests also g++, cmake and libcurl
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
| Browser smoke tests | `smoke.mjs` | on any screen, design and size: a JS error or unhandled rejection, a CSP violation, a required file that doesn't load, a screen the app is on but didn't draw, a missing must-have element | ~45 s |
| C++ server tests | `Test/*.cpp` (GoogleTest, `ctest`) | the game rules on the server: battles, roles, the game, bots, networking, earlier bug fixes | build + < 1 s |

The smoke tests use the mock server (`tools/screenshots/mock_server.py`): it sends scripted messages, so no
real server or players are needed. Screens: `login`, `lobby`, `game`, `game_defend`, `durak`, `gameover`;
designs: the built-in ones and every folder design in `web/themes/index.json`; sizes: laptop (1280 × 900) and
phone (390 × 844). Screenshots of failed pages go to a temporary folder (or `SMOKE_OUT` / `--out`); on GitHub
they are attached to the run as `smoke-failures`.

Single steps and narrower runs:

```
node tools/test/static-check.mjs
node tools/test/contract.mjs
node tools/test/smoke.mjs --scenes game,lobby --designs classic,onepiece --out /tmp/smoke
```

## Adding to it

- **A new screen:** add a scene to `msgs()` in `tools/screenshots/mock_server.py` (the messages that lead there),
  then an entry to `SCENES` in `smoke.mjs`: the screen the app must show and its must-have elements
  (`{ 'CSS selector': minimum count }`). Choose elements whose absence means the screen is broken.
- **A new design** is tested automatically once it is in `web/themes/index.json`. Pictures under
  `web/themes/<id>/` may be missing (they fall back); scripts, styles, JSON and fonts may not.
- **A new number shared with the server** (a message type, an action, …): add the pair to `PAIRS` in `contract.mjs`.
- **A server rule:** a GoogleTest test in `Test/` (see `Test/test_bugfixes.cpp` for small hands-on examples),
  registered in `Test/CMakeLists.txt`.

## Ideas for later

In `ideas.md` (Testing, later): a real game end-to-end against the C++ server, JS unit tests, ESLint.
