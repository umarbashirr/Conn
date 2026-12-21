/* Which page is up in the chat's place, with the rail left up: Home, or none.
   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. */
'use strict';
import { loadRuns } from './pipeline-store';

const PAGES = ['home'];

const state = {
  // null, or one of PAGES.
  page: null,
};

const listeners = new Set();
let version = 0;

export const getPageVersion = () => version;
export const pageState = () => state;

export function subscribePages(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

// Puts a page up, or none with null.
export function setPage(next) {
  const page = PAGES.includes(next) ? next : null;
  if (state.page === page) return;
  state.page = page;
  changed();
  // A run another window let go of since this one started is picked up here.
  if (page) loadRuns();
}

/* The space the window was last on, 'home' or 'chats', kept across launches
   so Conn opens where it was left. null before anything was remembered,
   which App reads as a first launch. */
const SPACE_KEY = 'conn.space';
export function lastSpace() {
  try { return localStorage.getItem(SPACE_KEY); } catch { return null; }
}
export function rememberSpace(space) {
  try { localStorage.setItem(SPACE_KEY, space); } catch {}
}

// What a command or a chord asks of one page: true opens it, false closes it
// if it is the one up, anything else toggles it.
export function showPage(page, show) {
  if (show === true) return setPage(page);
  if (show === false) return state.page === page ? setPage(null) : undefined;
  return setPage(state.page === page ? null : page);
}

// Whether the chat column is off screen behind a page. A chat behind it is
// not being read, whichever one is active.
export const chatCovered = () => state.page !== null;
