/* The chats waiting for a plan limit to reset, as main keeps them
   (main/limit-resume.js). A chat is known by its key, or by its session once
   Conn was closed and opened again. */
'use strict';
import { useSyncExternalStore } from 'react';

const api = () => window.conn.limits;
let rows = [];
const listeners = new Set();

function set(next) {
  rows = Array.isArray(next) ? next : [];
  for (const fn of listeners) fn();
}

api()?.onWaiting(set);
api()?.list().then(set).catch(() => {});

export const limitRows = () => rows;
export function subscribeLimits(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const limitWait = (chat, session) =>
  rows.find((r) => (r.chat && r.chat === chat) || (session && r.session === session)) || null;

export const useLimitWait = (chat, session) => useSyncExternalStore(subscribeLimits, () => limitWait(chat, session));

/* Drawn as waiting at once: a message queued in the chat must not go out in
   the moment before main answers. */
export async function waitForLimit({ chat, session, title, at }) {
  const before = rows;
  set([...rows.filter((r) => r.chat !== chat), { id: 'new', chat, session, at }]);
  const res = await api().arm({ chat, session, title, at }).catch((e) => ({ error: e.message }));
  if (res?.error && rows.some((r) => r.id === 'new' && r.chat === chat)) set(before.filter((r) => r.chat !== chat));
  return res;
}
export const cancelLimitWait = (chat, session) => api().cancel({ chat, session });
export const carryOnNow = (chat, session) => api().now({ chat, session }).catch((e) => ({ error: e.message }));
