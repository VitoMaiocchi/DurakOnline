// Every message builds the screen anew, so the element with the keyboard focus is replaced by its copy and the focus
// falls back to the page. remember(root) is called before that and returns what puts it on the copy afterwards.
// Only for keyboard users (:focus-visible): a click or tap never leaves a focus ring behind.

const all = (root, selector) => [...root.querySelectorAll(selector)];
const screenOf = (root) => root.firstElementChild?.classList[1] ?? root.classList[1];
// what to look for again: the control's name (data-focus), else its kind and which one of that kind it is
const kindOf = (element) => element.dataset.focus ? `[data-focus="${element.dataset.focus}"]`
  : [element.localName, ...[...element.classList].slice(0, 2).map((name) => CSS.escape(name))].join('.');

export function rememberFocus(root) {
  const old = document.activeElement;
  if (!old || old === root || !root.contains(old) || !old.matches(':focus-visible')) return () => {};
  const screen = screenOf(root);
  const card = old.closest('.hand') ? old.dataset.card : undefined;
  const selector = card === undefined ? kindOf(old) : '.hand-card';
  const before = all(root, selector);
  const index = before.indexOf(old);

  return () => {
    const active = document.activeElement;
    if ((active && active !== document.body) || screenOf(root) !== screen) return; // kept, or another screen
    const now = all(root, selector);
    const hand = all(root, 'button.hand-card').filter((element) => !element.classList.contains('motion-pending'));
    let next = null;
    if (old.isConnected && root.contains(old)) next = old; // built once and moved into the new screen
    else if (card !== undefined) {
      // the same card; played or given away: the one now in its place
      next = hand.find((element) => element.dataset.card === card) ?? hand[Math.min(index, hand.length - 1)];
    } else if (old.dataset.focus || now.length === before.length) next = now[index];
    // gone (Done, Pick up): back to my cards, never on to another button that does something
    if (!next || next.disabled) next = hand[0] ?? root.querySelector('.replay-play');
    next?.focus({ preventScroll: true, focusVisible: true });
  };
}
