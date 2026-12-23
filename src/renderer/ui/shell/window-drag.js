/* Which parts of the window drag it, marked only while the pointer is near one.

   While any element carries -webkit-app-region, Chromium walks the whole
   document after every layout to collect the regions. In a long chat that was
   20 ms a layout against a tenth of one, paid by every key press and every
   word of a reply. So the rules in styles.css wait for this attribute, which
   goes on as the pointer comes near the window's top or its rail and off when
   it leaves.

   Over a marked region the window system takes the pointer and the document
   hears nothing, leaving the window included. So the mark also goes after a
   while, and the next movement puts it back. */
const MARK = 'data-window-drag';
const NEAR_TOP = 64;
const NEAR_LEFT = 72;
const HOLD_MS = 20_000;

export function watchWindowDrag() {
  const root = document.documentElement;
  let timer = 0;
  let on = false;
  const mark = (next) => {
    clearTimeout(timer);
    if (next) timer = setTimeout(() => mark(false), HOLD_MS);
    if (next === on) return;
    on = next;
    root.toggleAttribute(MARK, on);
  };
  const near = (e) => {
    if (e.clientY < NEAR_TOP || e.clientX < NEAR_LEFT) return true;
    const t = e.target instanceof Element ? e.target : null;
    return !!t && (!!t.closest('[data-drag]') || (!!t.closest('#shell') && !t.closest('#sheet')));
  };
  const seen = (e) => mark(near(e));
  window.addEventListener('pointermove', seen, { capture: true, passive: true });
  window.addEventListener('pointerdown', seen, { capture: true, passive: true });
  return () => {
    window.removeEventListener('pointermove', seen, { capture: true });
    window.removeEventListener('pointerdown', seen, { capture: true });
    mark(false);
  };
}
