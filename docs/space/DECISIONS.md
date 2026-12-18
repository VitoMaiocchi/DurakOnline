# Space theme decisions

One row per decision, newest first. The options and their consequences are in `ROADMAP.md` (section "Decisions").
A changed decision gets a new row; the old row stays, so the history shows why things changed.

| Date | ID | Decision | Why | Consequences accepted |
| --- | --- | --- | --- | --- |
| | | | | |

## Vision (decided in the planning chat, 2026-12-18)

What the design should be. The technical decisions D1–D18 in `ROADMAP.md` serve these. Change a line here only
with a dated note below it.

**Overall**
- Everything as realistic as possible: real NASA data, real star positions, nothing cartoon-like or simplified.
- One journey across the screens: the ground on Earth (home) → low lunar orbit (lobby) → a table on the Moon (game).
- Renderer: WebGL; a still picture per screen without WebGL or with Animations off / reduced motion.
- Main focus: home, lobby and game screen. UI style: dark glass panels (blur behind them), thin light outlines, a clean
  modern font, little colour.

**Home: the live sky**
- Seen from the ground on Earth at night: a dark horizon silhouette (generic hills and trees), a faint glow near the horizon.
- Live: real stars, real Moon position and phase for the player's time; the place is guessed from the device's time zone
  (no location pop-up, nothing sent anywhere).
- Always drawn as night, also in the afternoon (twilight colours: later, in `ideas.md`).
- The Moon's phase is always real; when the Moon is below the horizon it is shown low in the sky instead. Near new moon:
  a thin crescent with earthshine.

**Lobby: lunar orbit**
- Low orbit over the Apollo 17 valley (Taurus-Littrow), the Moon slowly turning below.
- Entering from home: **one continuous flight, no cut**, from the ground to the orbit, about 6–8 s with a skip button;
  the lobby panel fades in on arrival. A reload or coming back from a game starts directly in orbit. Leaving the room
  flies quickly back down to the home sky. (Phones get a fade at first, see the device plan; to be accepted with D4.)
- Assumed: a low morning Sun at the site (long shadows like the Apollo landings), not the real current Sun there.

**Game: a table on the Moon**
- Surface: 3D from NASA elevation data of the Apollo 17 site, plus a close-up dust and rock texture.
- While playing, only the cards, the table and the Moon's surface are visible (a steep look down at the table, no
  horizon). The normal seats, in the glass style.
- Table: a folding metal camp table (one from lander parts: later, in `ideas.md`).
- Default cards and default game-over and durak screens for now (D17, D18).

**The landing intro (first game in a room)**
- Touch down → plant the US flag, believing you are the first person on the Moon → in the distance the Soviet flag
  with the Lunokhod rover and the camp table, a deck of cards already on it, cosmonauts already sitting there (one per
  other player, gold visors down) → walk to the table → the cosmonauts disappear when the game starts.
- First person, only your own shadow is seen (a gloved hand: later, in `ideas.md`).
- About 10 s, tap to skip. **The hand is playable from the first second** (the server starts the game at once); the
  table and the seats fade in on arrival.
- Full intro only for the first game in a room; rematches start at the table. Spectators and reloads: no intro.
- The Soviet flag keeps the hammer and sickle for now (the warning is in `ideas.md`, marked important; D9).
- Seated cosmonauts during play: later (`ideas.md`).

**Sources**
- Pictures and data: real NASA data (public domain) where it exists.
- 3D models: a mix. Claude finds free-licensed ones (NASA, Smithsonian, Poly Haven, CC-BY with credits) and shows each
  before use; you make or buy what is missing (likely cosmonauts and the Lunokhod).

## Friends' answers (step 0.2)

- Server and CSP changes OK?
- Hidden design merged early OK?
- Phones used (model, iPhone/Android, age):

## Measurements

| Date | What | Device | Result |
| --- | --- | --- | --- |
| | | | |
