// The Moon on the space design's home screen (docs/space/ROADMAP.md step A6, D19): today's phase as one of 30 NASA
// frames (SVS 5691, built by tools/space/build.py), picked with the new-moon table and the clock.
//
// Frame j shows the Moon at age j/30 of a lunation. Each frame is a JPEG on black; a CSS mask keeps only its disc
// (centre and radius from manifest.json), so the dark side still covers the stars. The frames are north-up; in time
// zones south of the equator the Moon is seen the other way up, so the picture is turned 180 degrees. The frame's
// own size change (perigee to apogee, up to 14 %) is kept: theme.css gives every frame the same width.
// Testing switches in the address: ?at=<ISO time> fixes the time, ?tz=<IANA zone> the time zone.

export const FRAMES = 30;
const MEAN_MONTH = 29.530589 * 86400; // seconds, for times outside the table

/** The frame (0..FRAMES-1) for a time in Unix seconds, given the sorted new moons in Unix seconds. */
export function moonFrame(t, newMoons) {
  let i = newMoons.length - 1;
  while (i >= 0 && newMoons[i] > t) i--;
  let start, length;
  if (i < 0) { // before the table: count back from its first new moon
    length = MEAN_MONTH;
    start = newMoons[0] - Math.ceil((newMoons[0] - t) / length) * length;
  } else if (i === newMoons.length - 1) { // after it: count on from its last one
    length = MEAN_MONTH;
    start = newMoons[i] + Math.floor((t - newMoons[i]) / length) * length;
  } else {
    start = newMoons[i];
    length = newMoons[i + 1] - start;
  }
  return Math.round(((t - start) / length) * FRAMES) % FRAMES;
}

// Time zones whose main city lies south of the equator (IANA names; links such as America/Buenos_Aires included).
const SOUTH_PREFIX = ['Antarctica/', 'Australia/', 'America/Argentina/'];
const SOUTH = new Set([
  'America/Buenos_Aires', 'America/Catamarca', 'America/Cordoba', 'America/Jujuy', 'America/Mendoza',
  'America/Santiago', 'America/Punta_Arenas', 'America/Montevideo', 'America/Asuncion', 'America/La_Paz',
  'America/Lima', 'America/Guayaquil', 'America/Sao_Paulo', 'America/Rio_Branco', 'America/Porto_Velho',
  'America/Manaus', 'America/Cuiaba', 'America/Campo_Grande', 'America/Belem', 'America/Santarem',
  'America/Araguaina', 'America/Fortaleza', 'America/Recife', 'America/Maceio', 'America/Bahia', 'America/Noronha',
  'America/Eirunepe', 'Brazil/East', 'Brazil/West', 'Brazil/Acre', 'Chile/Continental', 'Chile/EasterIsland',
  'Pacific/Easter', 'Pacific/Galapagos',
  'Africa/Johannesburg', 'Africa/Maseru', 'Africa/Mbabane', 'Africa/Windhoek', 'Africa/Gaborone', 'Africa/Harare',
  'Africa/Lusaka', 'Africa/Maputo', 'Africa/Blantyre', 'Africa/Lubumbashi', 'Africa/Luanda', 'Africa/Kinshasa',
  'Africa/Brazzaville', 'Africa/Dar_es_Salaam', 'Africa/Nairobi', 'Africa/Kigali', 'Africa/Bujumbura',
  'Indian/Antananarivo', 'Indian/Mauritius', 'Indian/Reunion', 'Indian/Mayotte', 'Indian/Comoro', 'Indian/Mahe',
  'Indian/Chagos', 'Indian/Kerguelen', 'Indian/Cocos', 'Indian/Christmas',
  'Atlantic/St_Helena', 'Atlantic/South_Georgia', 'Atlantic/Stanley',
  'Asia/Jakarta', 'Asia/Makassar', 'Asia/Jayapura', 'Asia/Dili',
  'Pacific/Auckland', 'Pacific/Chatham', 'Pacific/Fiji', 'Pacific/Tongatapu', 'Pacific/Apia', 'Pacific/Noumea',
  'Pacific/Efate', 'Pacific/Port_Moresby', 'Pacific/Bougainville', 'Pacific/Guadalcanal', 'Pacific/Norfolk',
  'Pacific/Tahiti', 'Pacific/Marquesas', 'Pacific/Gambier', 'Pacific/Pitcairn', 'Pacific/Rarotonga',
  'Pacific/Niue', 'Pacific/Pago_Pago', 'Pacific/Funafuti', 'Pacific/Nauru', 'Pacific/Wallis', 'Pacific/Fakaofo',
  'NZ', 'NZ-CHAT',
]);

/** True if the Moon should be shown the other way up for this IANA time zone. */
export function isSouth(zone) {
  return !!zone && (SOUTH.has(zone) || SOUTH_PREFIX.some((p) => zone.startsWith(p)));
}

async function json(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}

/** The Moon layer for pictures.js, for the current time and time zone; rejects if the tables can't be loaded. */
export async function moonLayer() {
  const q = new URLSearchParams(location.search);
  const at = q.get('at') ? Date.parse(q.get('at')) : NaN;
  const t = (Number.isFinite(at) ? at : Date.now()) / 1000;
  const zone = q.get('tz') || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [{ newMoons }, manifest] = await Promise.all([
    json('/themes/space/assets/new-moons.json'), json('/themes/space/assets/manifest.json')]);
  const j = moonFrame(t, newMoons);
  const disc = manifest.moon.discs[j];
  const name = `moon-${String(j).padStart(2, '0')}.jpg?v=1`;
  return {
    id: 'moon',
    src: { full: `/themes/space/assets/moon/full/${name}`, lite: `/themes/space/assets/moon/lite/${name}` },
    size: { full: [256, 256], lite: [128, 128] },
    fit: 'fill',
    disc: { x: disc.cx, y: disc.cy, r: disc.r },
    flip: isSouth(zone),
  };
}
