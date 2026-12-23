/* What every overlay reads and does. useDesktop() is the state main pushes
   ({ team, prefs, look, hidden }; team is the phone's team view, see
   docs/plans/phone/protocol.md § team). act(name, args) runs one row of
   main's action table (src/main/overlays.js ACTIONS) and resolves to its
   result or { error }. Mark every element that should be seen and clicked
   with data-shape: the window is cut to those boxes, and clicks anywhere
   else go to the app below. */
import { useEffect, useSyncExternalStore } from 'react';
import { hslTriple } from '../../../shared/accents.js';

const api = window.connDesktop;
let current = null;
const listeners = new Set();

function take(next) {
  if (!next) return;
  current = next;
  const root = document.documentElement;
  // The overlays sit on the wallpaper, not in Conn's window, so they keep the
  // dark palette whatever theme the app uses.
  root.dataset.theme = 'dark';
  if (next.look?.brand) root.style.setProperty('--accent-color', hslTriple(next.look.brand));
  else root.style.removeProperty('--accent-color');
  for (const l of listeners) l();
}

if (api) {
  api.onState(take);
  api.state().then(take).catch(() => {});
}

const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

export function useDesktop() {
  return useSyncExternalStore(subscribe, () => current);
}

export const act = (name, args) => (api ? api.act(name, args) : Promise.resolve({ error: 'unavailable' }));

// Ask for the keyboard while a text field in the overlay is in use.
export const focusOverlay = (want) => api?.focus(want);

/* Reports the data-shape boxes whenever the page changes or resizes. On a
   timer, not an animation frame: a window with nothing drawn is hidden, and a
   hidden window runs no frames, so it would never report the box that shows it. */
export function useShapes() {
  useEffect(() => {
    if (!api) return undefined;
    let timer = 0;
    let last = '';
    const report = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const rects = [...document.querySelectorAll('[data-shape]')].map((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        }).filter((r) => r.width > 0 && r.height > 0);
        const key = JSON.stringify(rects);
        if (key === last) return;
        last = key;
        api.shape(rects);
      }, 16);
    };
    const sizes = new ResizeObserver(report);
    const watch = () => { sizes.disconnect(); for (const el of document.querySelectorAll('[data-shape]')) sizes.observe(el); report(); };
    const tree = new MutationObserver(watch);
    tree.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-shape', 'style', 'class', 'hidden'] });
    window.addEventListener('resize', report);
    watch();
    // A text field clicked takes the keyboard; leaving it gives it back.
    const isField = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    const onIn = (e) => { if (isField(e.target)) api.focus(true); };
    // An area marked data-keep-focus holds the keyboard for a click inside it.
    const keeps = (el) => isField(el) || !!el?.closest?.('[data-keep-focus]');
    const onOut = (e) => { if (isField(e.target) && !keeps(e.relatedTarget)) api.focus(false); };
    document.addEventListener('focusin', onIn);
    document.addEventListener('focusout', onOut);
    return () => {
      clearTimeout(timer);
      sizes.disconnect();
      tree.disconnect();
      window.removeEventListener('resize', report);
      document.removeEventListener('focusin', onIn);
      document.removeEventListener('focusout', onOut);
    };
  }, []);
}
