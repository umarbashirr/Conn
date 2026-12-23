/* The test overlay (CONN_DESKTOP_PROBE=1): one pill that reads the team view,
   for drive.mjs to prove the window is on top, takes no focus, and lets a
   click beside the pill through. */
import { useState } from 'react';
import { useDesktop } from './use-desktop.js';

export function Probe() {
  const s = useDesktop();
  const [clicks, setClicks] = useState(0);
  if (!s || s.hidden) return null;
  const mates = s.team?.teammates?.length ?? 0;
  const needs = s.team?.needs?.length ?? 0;
  return (
    <div className="flex h-screen w-screen items-start justify-end">
      <button
        type="button"
        data-shape
        data-slot="desktop-probe"
        data-clicks={clicks}
        onClick={() => setClicks((n) => n + 1)}
        className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-sheet px-4 font-medium text-[13px] text-foreground shadow-lg">
        <span className="size-2 rounded-full bg-primary" />
        {mates} teammates · {needs} waiting
      </button>
    </div>
  );
}
