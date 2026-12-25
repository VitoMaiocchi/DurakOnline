# Bug reports

Every screen has a small bug button, next to the gear (in a game: in the top row, on phones in your own row).
One tap takes a screenshot, a small form asks what went wrong (optional), and **Send bug report** sends it.
The player gets "Bug reported. Thanks!".

What a report holds, so the bug can be recreated (`web/js/bug-report.js`):

- the screenshot (drawn in the browser by html2canvas-pro, `web/js/vendor`, no permission prompt)
- what the player wrote
- the app's state: the screen, the room, the hand and the table, the puzzle with every move, the design and
  the settings of the device, the window size, the browser
- the last 120 messages with the server, the last 40 taps, the errors of the page, the page's HTML (gzipped)
- from the server: the room and, during a game, its recording so far with **every hand**

No chat messages, no friends, no tokens, no passwords.

## Where reports go

The server keeps them in the `bug-reports` volume (`/data/bug-reports`, the newest 300):

| File | What | Public |
|---|---|---|
| `<id>.jpg` | the screenshot | yes: `https://<domain>/bug-reports/<id>.jpg` |
| `<id>.json` | what the app sent | yes: `https://<domain>/bug-reports/<id>.json` |
| `<id>.server.json` | the server's view (every hand) | **no**, never served |
| `<id>.summary.json` | a few lines for the inbox | no |
| `<id>.issue` | the address of the GitHub issue | no |

With a GitHub token the server also opens an issue (label `bug-report`) with the screenshot, a summary and the
links. It retries for about an hour if GitHub can't be reached. The issue is public, like the repository.

Limits: 3 reports per player in 10 minutes, 20 from everybody together in an hour.

## The inbox

The bug report admins see every report in the app: signed in with Durak Ranked, they tap the bug button
and the newest 100 reports are listed below the form, with the screenshot, what the player wrote, the
screen, design, window, browser and room, and links to the whole report, the replay and the GitHub issue.
**Delete** (tap twice) removes a report and its files once it is fixed. New reports appear while the form
is open.

The admins are Durak Ranked usernames in `DURAK_BUG_REPORT_ADMINS` (comma separated, default `danilpolo`,
set in `deploy/.env` to change it). The server only answers them: for everybody else the inbox does not exist.

## Visitors per link

The same admins see a table **Visitors** above the reports: how many new visitors each link brought and how many of
them finished a first game, for the last 30 days and in all. Put a name for the link behind the address:

```
https://durakonline.ch/?src=search-ads
https://durakonline.ch/?src=flyer&lang=de        also opens the site in German (en, de, ru, uk)
```

Names are 1 to 32 letters, digits, `-` and `_`. Visits without one count as `direct`. A browser counts once per link, its
first finished game once, for the link opened last. Only the name of the link and the two numbers per day are
stored (`/data/stats/visits.json`, volume `stats`): no addresses, no cookies. Private windows and other devices count
again, and somebody could send wrong numbers, so read them as an estimate. More: `Server/include/visits.hpp`.

## Turning on the GitHub issues

1. Create a **fine-grained** token: GitHub → Settings → Developer settings → Fine-grained tokens → Generate.
   - Resource owner: the owner of the repository (`VitoMaiocchi`). A token can only reach repositories
     of its resource owner, so if you can't pick `VitoMaiocchi`, the owner has to create the token.
   - Repository access: only `DurakOnline`.
   - Permissions: **Issues: Read and write**. Nothing else.
   - The issues are opened in the name of whoever created the token.
2. On the server, in `deploy/.env`:
   ```
   DURAK_GITHUB_TOKEN=github_pat_…
   DURAK_GITHUB_REPO=VitoMaiocchi/DurakOnline
   ```
3. `docker compose -f docker-compose.tunnel.yml up -d` (the log says `bug reports: on, … issues in …`).

Without a token the reports are still kept on the server.

## Fixing a reported bug (e.g. with Claude Code)

Give it the issue. The issue links the report; the server's view with every hand is on the server:

```
ssh -p 24 danil@vito.best
cd ~/DurakOnline/deploy && docker compose -f docker-compose.tunnel.yml exec durak cat /data/bug-reports/<id>.server.json
```

The page's HTML is in `html_gzip_base64`: `base64 -d | gunzip`. `tools/test/README.md` shows how to run the web
client against a mock server in any position.
