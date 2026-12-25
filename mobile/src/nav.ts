import { useEffect, useRef, useSyncExternalStore } from 'react';

/* Where the person is, outside a chat: which tab, whether You, a project
   or the pairing screen is over it, and which sheet is up. The chat store
   still owns which chat is open (activeId); this never duplicates it. */

export type Tab = 'home' | 'team' | 'schedule';

export type Nav = {
  readonly tab: Tab;
  readonly you: boolean;
  readonly project: string | null;
  readonly pairing: boolean;
  readonly sheet: 'new' | null;
};

let nav: Nav = { tab: 'home', you: false, project: null, pairing: false, sheet: null };
const listeners = new Set<() => void>();

function set(next: Partial<Nav>): void {
  nav = { ...nav, ...next };
  for (const cb of listeners) cb();
}

export function useNav(): Nav {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => nav,
    () => nav,
  );
}

export function peekNav(): Nav {
  return nav;
}

// What is drawn over the screen it is on: a sheet, a menu. Android's back
// closes the newest of these before it leaves the screen under them.
const over: { close: () => void }[] = [];

export function useOver(open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const entry = { close: () => latest.current() };
    over.push(entry);
    return () => {
      over.splice(over.indexOf(entry), 1);
    };
  }, [open]);
}

export function closeOver(): boolean {
  const top = over[over.length - 1];
  top?.close();
  return top !== undefined;
}

export const go = {
  tab(tab: Tab): void {
    set({ tab, you: false, project: null, sheet: null });
  },
  you(open: boolean): void {
    set({ you: open });
  },
  project(dir: string | null): void {
    set({ project: dir, sheet: null });
  },
  pairing(open: boolean): void {
    set({ pairing: open });
  },
  sheet(sheet: Nav['sheet']): void {
    set({ sheet });
  },
};
