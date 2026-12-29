/* What the open chat's folder brings that Conn keeps off until the person
   trusts it (main/folder-trust.js), read once for the three places that say
   so: the question (components/trust-dialog.jsx), the line above the chat box
   and the sign in the chat's header (components/trust-strip.jsx). */
import { useEffect, useSyncExternalStore } from 'react';
import { modalStore } from './modal-store';

export const trustModal = modalStore();

let notice = null;
const listeners = new Set();
const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const set = (next) => { notice = next; listeners.forEach((fn) => fn()); };
export const useTrust = () => useSyncExternalStore(subscribe, () => notice, () => notice);

/* Which folders were answered with Keep restricted, and with what in them, so
   neither the question nor the line comes back until that changes. */
const KEY = 'conn.trust.answered';
const read = () => { try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; } };
const keyOf = (n) => JSON.stringify([n.dir, n.items, n.runsAnyway]);
const add = (...keys) => { try { localStorage.setItem(KEY, JSON.stringify([...new Set([...read(), ...keys])].slice(-300))); } catch { /* asked again next time */ } };
export const answered = (n) => read().includes(keyOf(n));

export function keepRestricted() {
  if (notice) { add(notice.dir, keyOf(notice)); set({ ...notice }); }
  trustModal.close();
}

/* Asks. A chat beside an editor is a narrow column, and the question is about
   that whole window, so the editor asks there (`inEditor`, set on its way
   here) and puts the folder on the list itself. */
export async function askTrust() {
  if (!notice?.inEditor) { trustModal.open(); return; }
  const { dir } = notice;
  const answer = await window.conn.trust.ask(notice).catch(() => null);
  if (answer?.restricted && notice?.dir === dir) keepRestricted();
}

export async function trustFolder(parent) {
  const res = await window.conn.trust.grant(notice?.dir, parent).catch((e) => ({ error: e.message }));
  if (res?.error) return res.error;
  trustModal.close();
  set(null);
  return null;
}

/* Keeps the notice on the folder on screen, and asks about a folder the first
   time it is opened. What an agent adds while the person works in it is only
   said on the line and the sign, never in a box over what they are typing. */
export function useWatchTrust(dir, provider, busy) {
  useEffect(() => {
    if (!dir) { set(null); trustModal.close(); return undefined; }
    let live = true;
    const load = (first) => window.conn.trust.notice(dir, provider).then((n) => {
      if (!live) return;
      // Asked about only now: the provider can change while this is read, and
      // the next reading is then the first to arrive.
      if (first) asked.add(dir);
      set(n);
      if (!n) trustModal.close();
      else if (first && !busy && !read().includes(n.dir) && !document.querySelector('[role="dialog"]')) askTrust();
    }).catch(() => {});
    if (notice && notice.dir !== dir) { set(null); trustModal.close(); }
    load(!asked.has(dir));
    const off = window.conn.trust.onChanged(() => load(false));
    return () => { live = false; off?.(); };
    // Read again when a turn ends, since the agent may have added one.
  }, [dir, provider, busy]);
}
const asked = new Set();
