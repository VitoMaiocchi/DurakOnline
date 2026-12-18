// The pictures behind the space design (docs/space/ROADMAP.md, D19; drawn by ./backdrop.js).
//
// One list of layers per screen group; the first layer is the farthest back. A layer:
//   id       a short name, also its CSS class: space-layer-<id>
//   src      { full, lite }: addresses under /themes/space/assets/, with ?v=N (raise it when the picture changes)
//   size     the picture's size in pixels for each tier: { full: [w, h], lite: [w, h] } (checked against the
//            device plan's limits by A4's tests)
//   position CSS object-position (which part stays visible when the screen's shape differs), default 'center'
//   fit      CSS object-fit, default 'cover'
//   moving   true: the layer moves (a CSS animation in theme.css, .space-layer-<id>.moving); only these get
//            will-change, and they stand still with Animations off, reduced motion or a hidden tab
//
// Empty until step A4 builds the pictures (fetch.sh / build.py write them and their manifest.json with sizes,
// licences and credits); then A5–A7 add the layers here. An empty group fetches nothing.

export const GROUPS = {
  home: [],
  lobby: [],
  game: [],
};

/** Which group a screen of the app (web/js/effects.js updateEffects) belongs to. */
export function groupOf(screen) {
  if (screen === 'login') return 'home';
  if (screen === 'lobby') return 'lobby';
  if (screen === 'game' || screen === 'replay' || screen === 'gameover' || screen === 'durak') return 'game';
  return 'home';
}
