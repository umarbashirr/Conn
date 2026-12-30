/* A short look round the window, for whoever asks: Take a tour in the Conn
   menu, in Help and in the palette. It never starts on its own. Each step
   lights one part of the window and says what it is for; a part that is not
   there (the editor's switch, in Conn on its own) has no step.
   Enter or an arrow goes on, Escape ends it. */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { Button } from '@/components/ui/button';

const STEPS = [
  { at: '[data-tour="lists"]', title: 'Your chats', body: 'Home shows what is going on. Teammates and Projects list your chats.' },
  { at: '#composer', title: 'Ask for anything', body: 'Say what you want done. Your agent works in the folder named under this box.' },
  { at: '[data-tour="side-panel"]', title: 'See the work', body: 'The browser, files, changes and terminals open here, beside the chat.' },
  { at: '#conn-ide-switch', title: 'The code editor', body: 'This goes from here to the editor and back.' },
];
const PAD = 6;
const GAP = 12;
const EDGE = 12;
const WIDTH = 300;

const shown = (at) => {
  const r = document.querySelector(at)?.getBoundingClientRect();
  return r?.width && r.height ? r : null;
};
const between = (n, low, high) => Math.max(low, Math.min(n, high));

export default function Tour() {
  const [steps, setSteps] = useState(null);
  const [n, setN] = useState(0);
  const [, measure] = useState(0);
  const card = useRef(null);

  useEffect(() => {
    window.connTour = () => {
      window.connChat?.home?.();
      // Once the chat has taken the place of whichever page was up.
      requestAnimationFrame(() => requestAnimationFrame(() => { setN(0); setSteps(STEPS.filter((s) => shown(s.at))); }));
    };
    return () => { delete window.connTour; };
  }, []);

  const step = steps?.[n];
  const last = n === (steps?.length || 0) - 1;
  const end = () => setSteps(null);
  const go = (by) => (by > 0 && last ? end() : setN(Math.max(0, n + by)));

  useLayoutEffect(() => {
    if (!step) return undefined;
    card.current?.querySelector('[data-slot="tour-next"]')?.focus();
    const on = () => measure((v) => v + 1);
    on();
    const onKey = (e) => {
      const by = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (!by && e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (by) go(by); else end();
    };
    addEventListener('resize', on);
    addEventListener('keydown', onKey, true);
    return () => { removeEventListener('resize', on); removeEventListener('keydown', onKey, true); };
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const r = step && shown(step.at);
  if (!r) return null;
  const height = card.current?.offsetHeight || 150;
  // Beside something tall on the left, else under it, else over it.
  const beside = r.height > r.width;
  const left = between(beside ? r.right + PAD + GAP : r.left + r.width / 2 - WIDTH / 2, EDGE, innerWidth - WIDTH - EDGE);
  const under = r.bottom + PAD + GAP;
  const top = between(beside ? r.top : under + height + EDGE < innerHeight ? under : r.top - PAD - GAP - height, EDGE, innerHeight - height - EDGE);
  return createPortal(
    <div data-slot="tour" className="fixed inset-0 z-[200]">
      <div
        aria-hidden
        className="absolute rounded-xl transition-all duration-(--dur-base) motion-reduce:transition-none"
        style={{ left: r.left - PAD, top: r.top - PAD, width: r.width + 2 * PAD, height: r.height + 2 * PAD, boxShadow: '0 0 0 2px hsl(var(--brand)), 0 0 0 200vmax rgb(0 0 0 / .55)' }} />
      <div ref={card} role="dialog" aria-label={step.title} data-slot="tour-card" className="absolute rounded-xl border border-line bg-sheet p-4 text-foreground shadow-2xl" style={{ left, top, width: WIDTH }}>
        <h2 className="font-semibold text-[15px]">{step.title}</h2>
        <p className="mt-1 text-[14px] text-fg-2 leading-prose">{step.body}</p>
        <div className="mt-3 flex items-center gap-1">
          <span className="mr-auto text-[12px] text-fg-3 tabular-nums">{n + 1} of {steps.length}</span>
          {!last && <Button variant="ghost" size="sm" data-slot="tour-end" className="text-fg-3" onClick={end}>Close</Button>}
          <Button size="sm" data-slot="tour-next" onClick={() => go(1)}>{last ? 'Done' : 'Next'}</Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
