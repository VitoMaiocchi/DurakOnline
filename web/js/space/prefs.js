// The space design's own settings (Settings → Moon landing and Soviet flag, ../settings.js;
// docs/space/ROADMAP.md step B5). Stored per device.
// How often the arrival (./landing.js) plays:
//   room   once per room (default)
//   visit  every time the lobby is entered from the home screen, also after a reload
//   day    the first time of a day (the device's own date)
//   off    never
// The hammer and sickle on the Soviet flag (decision D9): 'show' (default) or 'hide'.
// The walk to the camp (./sighting.js, step B7) comes at the first game start in a room; 'off' above turns it off too.

const ARRIVAL_KEY = 'durak.arrival';
const EMBLEM_KEY = 'durak.emblem';
const SEEN_KEY = 'durak.seenArrivals'; // { day, rooms, games }; not a setting: bug reports must not pick it up
const ROOMS_KEPT = 20;

export const ARRIVAL_CHOICES = ['room', 'visit', 'day', 'off'];

function get(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function set(key, value) {
  try { localStorage.setItem(key, value); } catch { /* storage unavailable: not remembered */ }
}

export function readArrival() {
  const stored = get(ARRIVAL_KEY);
  return ARRIVAL_CHOICES.includes(stored) ? stored : 'room';
}
export function saveArrival(value) {
  set(ARRIVAL_KEY, value);
}

export function readEmblem() {
  return get(EMBLEM_KEY) === 'hide' ? 'hide' : 'show';
}
export function saveEmblem(value) {
  set(EMBLEM_KEY, value);
}

function seen() {
  let data = null;
  try { data = JSON.parse(get(SEEN_KEY)); } catch { /* not ours: start again */ }
  const list = (value) => (Array.isArray(value) ? value : []);
  return { day: data?.day, rooms: list(data?.rooms), games: list(data?.games) };
}

/** Whether the arrival is to play now, in the lobby of this room. */
export function arrivalDue(room) {
  const choice = readArrival();
  if (choice === 'room') return !seen().rooms.includes(room);
  if (choice === 'day') return seen().day !== new Date().toDateString();
  return choice === 'visit';
}

/** Call when the arrival has started. Notes room and day, whatever the choice, so that changing it works at once. */
export function arrivalPlayed(room) {
  const rooms = [room, ...seen().rooms.filter((r) => r !== room)].slice(0, ROOMS_KEPT);
  set(SEEN_KEY, JSON.stringify({ ...seen(), day: new Date().toDateString(), rooms }));
}

/** Whether the walk may come with the next game start in this room. */
export function walkDue(room) {
  return readArrival() !== 'off' && !seen().games.includes(room);
}

/** Call at every game start: only the first one of a room has the walk, played or not. */
export function gameStarted(room) {
  const games = [room, ...seen().games.filter((r) => r !== room)].slice(0, ROOMS_KEPT);
  set(SEEN_KEY, JSON.stringify({ ...seen(), games }));
}
