import { useSyncExternalStore } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { newestPhone } from '../../src/shared/release.js';
import app from '../app.json';

/* A newer Conn for this phone. It is not on a store, so nothing on the phone
   would say so: the app reads the release feed when it opens, and again when
   it is come back to after half an hour. Update opens the APK's own address,
   and Android downloads and installs it over this one. */

export type PhoneUpdate = {
  readonly version: string;
  readonly url: string;
  readonly page: string;
  readonly highlights: readonly string[];
};

export const APP_VERSION: string = app.expo.version;

const FEED = 'https://github.com/umarbashirr/Conn/releases.atom';
const EVERY_MS = 30 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const KEY = 'conn.update.later';

type State = {
  readonly found: PhoneUpdate | null;
  readonly shown: boolean; // the card on Home, put away for a day by Later
  readonly checking: boolean;
  readonly failed: boolean;
};

let state: State = { found: null, shown: false, checking: false, failed: false };
let next = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const cb of listeners) cb();
}

async function putAway(version: string): Promise<boolean> {
  try {
    const saved: unknown = JSON.parse((await AsyncStorage.getItem(KEY)) ?? 'null');
    if (!saved || typeof saved !== 'object') return false;
    const { version: which, at } = saved as { version?: unknown; at?: unknown };
    return which === version && typeof at === 'number' && Date.now() - at < DAY;
  } catch {
    return false;
  }
}

export async function checkForUpdate(): Promise<void> {
  if (state.checking) return;
  set({ checking: true, failed: false });
  try {
    const res = await fetch(FEED, { headers: { accept: 'application/atom+xml' } });
    if (!res.ok) throw new Error(String(res.status));
    const found = newestPhone(await res.text(), APP_VERSION) as PhoneUpdate | null;
    next = Date.now() + EVERY_MS;
    set({ found, shown: !!found && !(await putAway(found.version)), checking: false });
  } catch {
    // Offline is not news. What was found before stands.
    next = Date.now() + RETRY_MS;
    set({ checking: false, failed: true });
  }
}

export function later(): void {
  if (state.found) void AsyncStorage.setItem(KEY, JSON.stringify({ version: state.found.version, at: Date.now() }));
  set({ shown: false });
}

export function getUpdate(): void {
  const found = state.found;
  if (found) void Linking.openURL(found.url).catch(() => Linking.openURL(found.page).catch(() => undefined));
}

export function startUpdateChecks(): () => void {
  if (Platform.OS !== 'android') return () => undefined;
  const look = () => { if (Date.now() >= next) void checkForUpdate(); };
  look();
  const timer = setInterval(look, RETRY_MS);
  const sub = AppState.addEventListener('change', (to) => { if (to === 'active') look(); });
  return () => {
    clearInterval(timer);
    sub.remove();
  };
}

// Sample data for the web preview (src/fixtures.ts).
export function pretendUpdate(found: PhoneUpdate): void {
  set({ found, shown: true });
}

export function useUpdate(): State {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
    () => state,
  );
}
