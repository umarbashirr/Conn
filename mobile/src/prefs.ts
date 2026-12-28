import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';

// What this phone keeps for itself: the You screen's switches. The theme
// lives in theme/zinc.ts beside the palette it picks.
export type Prefs = {
  readonly haptics: boolean;
  // Told when the computer needs the person (watch.ts), and when a chat ends.
  readonly notify: boolean;
  readonly notifyDone: boolean;
  // The Home screen has offered it.
  readonly notifyOffered: boolean;
};

const KEY = 'conn.prefs';
const DEFAULTS: Prefs = { haptics: true, notify: false, notifyDone: true, notifyOffered: false };

let prefs: Prefs = DEFAULTS;
const listeners = new Set<() => void>();

let loaded = false;
export const prefsRead: Promise<void> = AsyncStorage.getItem(KEY).catch(() => null).then((raw) => {
  loaded = true;
  if (!raw) {
    for (const cb of listeners) cb();
    return;
  }
  try {
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== 'object') return;
    const next = { ...DEFAULTS };
    for (const key of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
      const value = (saved as Record<string, unknown>)[key];
      if (typeof value === 'boolean') next[key] = value;
    }
    prefs = next;
    for (const cb of listeners) cb();
  } catch {
    return;
  }
});

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
  prefs = { ...prefs, [key]: value };
  void AsyncStorage.setItem(KEY, JSON.stringify(prefs));
  for (const cb of listeners) cb();
}

export function peekPrefs(): Prefs {
  return prefs;
}

export function onPrefs(cb: () => void): void {
  listeners.add(cb);
}

// Whether what was kept has been read, so nothing is offered twice.
export function usePrefsRead(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => loaded,
    () => loaded,
  );
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => prefs,
    () => prefs,
  );
}

// A tap that commits something (an answer, a send), and the settle after it.
export const haptic = {
  tap(): void {
    if (prefs.haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  },
  settle(): void {
    if (prefs.haptics) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
  },
  pick(): void {
    if (prefs.haptics) void Haptics.selectionAsync().catch(() => undefined);
  },
};
