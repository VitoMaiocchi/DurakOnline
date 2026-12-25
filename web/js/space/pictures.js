// The pictures behind the space design (docs/space/ROADMAP.md, D19; drawn by ./backdrop.js).
//
// One list of layers per screen group; the first layer is the farthest back. A layer:
//   id       a short name, also its CSS class: space-layer-<id>
//   src      { full, lite }: addresses under /themes/space/assets/, with ?v=N (raise it when the picture changes)
//   size     the picture's size in pixels for each tier: { full: [w, h], lite: [w, h] } (checked against the
//            device plan's limits by A4's tests)
//   position CSS object-position (which part stays visible when the screen's shape differs), default 'center'
//   fit      CSS object-fit, default 'cover'
//   disc     { x, y, r }: keep only this circle (fractions of the picture's width) with a CSS mask
//   flip     true: turned 180 degrees
//   moving   true: the layer moves (a CSS animation in theme.css, .space-layer-<id>.moving); only these get
//            will-change, and they stand still with Animations off, reduced motion or a hidden tab
//
// A layer can instead be { build }: an async function that returns the layer when its group is shown (the Moon,
// whose picture depends on the date); if it fails, that layer is left out.
// fetch.sh / build.py (A4) write the pictures and their manifest.json with sizes, licences and credits; A5–A7 add
// the layers here. An empty group fetches nothing.

import { moonLayer } from './moon.js';

export const GROUPS = {
  home: [
    // A5 (D7): NASA SVS 4851 crop on the ecliptic in Pisces; theme.css sizes it so 15 deg span the longer screen side
    { id: 'stars',
      src: { full: '/themes/space/assets/stars/full.jpg?v=1', lite: '/themes/space/assets/stars/lite.jpg?v=2' },
      size: { full: [3277, 3277], lite: [2000, 2000] } },
    // A6: today's phase, NASA SVS 5691 (./moon.js); theme.css places it upper right
    { build: moonLayer },
    // A7: our own low hills (build.py), last so they cover stars and Moon; the warm glow is their CSS background
    { id: 'horizon',
      src: { full: '/themes/space/assets/horizon/full.png?v=2', lite: '/themes/space/assets/horizon/lite.png?v=2' },
      size: { full: [4096, 640], lite: [2048, 320] },
      position: 'bottom' },
  ],
  lobby: [
    // B4: the planted flag, where the arrival (./landing.js) ends; the upright picture is for phones held upright
    // (theme.css shows one of the two by orientation); Blender renders, build.py landing
    { id: 'still',
      src: { full: '/themes/space/assets/landing/full/still.jpg?v=2', lite: '/themes/space/assets/landing/lite/still.jpg?v=2' },
      size: { full: [1280, 720], lite: [960, 540] } },
    { id: 'still-tall',
      src: { full: '/themes/space/assets/landing/full/still-tall.jpg?v=2', lite: '/themes/space/assets/landing/lite/still-tall.jpg?v=2' },
      size: { full: [606, 1280], lite: [454, 960] } },
  ],
  // B6: the Moon's ground seen from straight above under a high sun (camp.py "play", build.py camp). One square picture
  // for both orientations; the table on it is the page's own .table box (theme.css), so it fits every seat layout
  game: [
    { id: 'ground',
      src: { full: '/themes/space/assets/camp/full/ground.jpg?v=1', lite: '/themes/space/assets/camp/lite/ground.jpg?v=1' },
      size: { full: [1920, 1920], lite: [1280, 1280] } },
  ],
};

/** Which group a screen of the app (web/js/effects.js updateEffects) belongs to. */
export function groupOf(screen) {
  if (screen === 'login') return 'home';
  if (screen === 'lobby') return 'lobby';
  if (screen === 'game' || screen === 'replay' || screen === 'gameover' || screen === 'durak') return 'game';
  return 'home';
}
