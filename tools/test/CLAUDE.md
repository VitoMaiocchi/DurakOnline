# CLAUDE.md: writing tests

How the tests work and how to run them: [`README.md`](README.md). This file is about writing **good** tests.

**Rule: when a real bug gets through, add a test for exactly that bug.** Don't add tests just to have more:
each one costs run time on every push and has to be kept up to date.

## Pick the cheapest layer that catches the bug

| The bug is… | Test it in |
|---|---|
| a file that doesn't parse, a wrong import or export, a missing worker file | `static-check.mjs` (already covers it: check why it slipped through) |
| a number that differs between client and server (message type, action, role…) | `contract.mjs`: a pair in `PAIRS` |
| a screen that breaks or doesn't draw, in some design or size | `smoke.mjs`: a page in `SCENES` |
| a server rule (battles, roles, bots, the game) | a GoogleTest test in `Test/` |
| client and server disagreeing, a game that gets stuck, anything that only happens with real play | `e2e.mjs` |

Only use the real game (`e2e.mjs`) when the cheaper layers can't see the bug: it takes about a minute, and every
deal is random.

## What makes a test good

1. **It fails on the bug.** Before committing, put the bug back (or break the code the same way), run the test,
   see it fail with a useful message, then revert. A test that was never red proves nothing. Tell the user what
   you broke and what the test printed.
2. **Its message says what is wrong**, in words: which page, which element, which step (`missing: .history-row`,
   `the game is stuck: nothing changed for 45 s (Your turn: attack …)`), not just "failed".
3. **It never fails at random.** Wait for a condition (an element, a screen, an answer), never a fixed sleep. Run
   a new test at least 3 times (the real game about 10 times) before committing.
4. **It tests what a player sees and does.** Click the first *visible* button, like a player would (on phones some
   buttons move); read the page's text and `aria-label`s. Don't call the app's internal functions or read
   `state`: then a refactor can't break the test without breaking the app.
5. **It checks what matters, not how it looks.** A must-have element is one whose absence means the screen is
   broken (the hand, the table, the list rows), not a colour or a position that a design may change. Every page
   runs in every design and both sizes, so design-specific selectors don't belong in a test.

## When a test fails

- **Find the cause before changing anything.** Look at the screenshot and the log the test saves. A test that fails
  "only sometimes" is a race somewhere, and it may be a real bug: the end-to-end test failed in 1 of 20 runs
  because the home screen wiped what was typed before the config loaded. That was an app bug, not a flaky test.
- **Never make a test pass by weakening it**: no retries, longer timeouts, removed checks or an ignored message
  without understanding why. The only ignored message is Chrome's harmless `ResizeObserver loop` notice
  (`browser.mjs`), with the reason next to it; anything new on that list needs the same.
- **If it isn't clear whether the test or the app is wrong, ask the user.** Never change server code (`Server/`,
  `Networking/`) to make a test pass without asking.

## Keep it fast and simple

- No npm packages: Node 22, Python 3 and Chrome only.
- The smoke tests take about 2 minutes (each page × 4 designs × 2 sizes). Don't put slow things in them, like the
  replay analysis (the real game covers it once).
- Sample data stays fake: the mock server's `ranked_answer()` for Durak Ranked, `fixtures/replay.json` for a
  recording (a new one: `e2e.mjs --keep-replay <dir>`). Never real accounts, keys or players' data.
- Temporary files go in temporary folders that the test removes again.
- Run `tools/test/run.sh` before committing, update `README.md` when you add a kind of check, and report the
  results as they are (what ran, what passed, what was skipped).
