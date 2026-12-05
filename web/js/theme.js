// Themes: "classic" is the look of the original desktop client (red table, black text),
// "cards" and "blue" are the two themes of Durak Ranked. The choice is per device.
// web/js/theme-init.js applies the saved theme before the first paint; keep KEY and the ids in sync.

export const THEMES = [
  { id: 'classic', name: 'Classic', description: 'The original red Durak look', color: '#de5d5d' },
  { id: 'cards', name: 'Cards', description: 'Card stock, ink and forest green', color: '#ece6da' },
  { id: 'blue', name: 'Light blue', description: 'Calm blue with white cards', color: '#e8f1f8' },
];

const KEY = 'durak.theme';

export function readTheme() {
  try {
    const saved = localStorage.getItem(KEY);
    return THEMES.some((t) => t.id === saved) ? saved : 'classic';
  } catch {
    return 'classic';
  }
}

export function applyTheme(id) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  document.documentElement.dataset.theme = theme.id;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.color);
}

export function saveTheme(id) {
  try {
    localStorage.setItem(KEY, id);
  } catch {
    /* not persisted, still applies until reload */
  }
  applyTheme(id);
}
