'use strict';
/* The card a vault_request puts in the chat (docs/plans/vault/plan.md, phase
   7). The person types a login, card, contact details or a one-time code
   into it, and it goes over IPC to here and into the vault. The agent's call
   is answered with an item id, or with "typed", and never with a value.

   What is being asked for is fixed here when the card is made: the window
   sends back only the card's id and what was typed, so nothing in the page or
   the window can point a password at another site or another item. */
const { randomUUID } = require('crypto');
const kinds = require('../shared/vault-kinds');

// Longer than a permission card: finding a password takes a while.
const WAIT_MS = 15 * 60 * 1000;
const CODE_MAX = 64;

const GONE = 'This request is no longer waiting. Ask your teammate to try again.';

/**
 * @param {{ vault: object, show: (card: object) => void, settled: (card: { chat: string, id: string, decision: string }) => void, waitMs?: number }} deps
 */
function createVaultAsk({ vault, show, settled, waitMs = WAIT_MS }) {
  const open = new Map(); // id -> { spec, waiters, timer }

  const hostOf = (s) => (s.site ? kinds.hostOf(s.site) : null);
  const keyOf = (s) => [s.chat, s.kind, s.site || '', s.replace?.id || '', s.field || ''].join('\n');

  // An item's name reaches the agent, so it is made from the site or the kind
  // and never from what was typed.
  function nameFor(spec) {
    const base = spec.kind === 'login' ? kinds.hostOf(spec.site) || 'Login' : spec.kind === 'card' ? 'Card' : 'Contact info';
    const taken = new Set((vault.list().entries || []).map((e) => e.name));
    let name = base.slice(0, 70);
    for (let n = 2; taken.has(name); n++) name = `${base.slice(0, 70)} ${n}`;
    return name;
  }

  /* Puts the card up and answers once it is settled: { item }, { code } for
     main alone, or null when the person would not. The same thing asked again
     while its card is up joins that card, which is what an agent whose call
     timed out does. */
  function ask(spec) {
    const key = keyOf(spec);
    const same = [...open.values()].find((e) => keyOf(e.spec) === key);
    if (same) return new Promise((resolve) => same.waiters.push(resolve));
    const id = `v${randomUUID()}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(id, null), waitMs);
      timer.unref?.();
      open.set(id, { spec, waiters: [resolve], timer });
      show({ id, chat: spec.chat, kind: spec.kind, host: hostOf(spec), reason: spec.reason || '' });
    });
  }

  /* What the card draws, read by the window alone. `offers` are items the
     person has that this teammate may not use yet: what `show` sends goes to
     the phone and the overlays too, so they are not in it, and the agent
     hears of none of them. */
  function card(id) {
    const spec = typeof id === 'string' ? open.get(id)?.spec : null;
    if (!spec) return { error: GONE };
    return {
      id, kind: spec.kind, host: hostOf(spec), reason: spec.reason || '', teammate: spec.teammate?.name || null,
      replace: spec.replace ? { name: spec.replace.name, username: spec.replace.meta?.username || '' } : null,
      offers: (spec.offers || []).map((o) => ({
        id: o.id, name: o.name, detail: o.meta?.username || (o.meta?.last4 ? `${o.meta.brand} ending ${o.meta.last4}` : ''),
      })),
    };
  }

  function settle(id, answer) {
    const entry = open.get(id);
    if (!entry) return false;
    open.delete(id);
    clearTimeout(entry.timer);
    settled({ chat: entry.spec.chat, id, decision: answer ? 'allow' : 'deny' });
    // Only the first waiter is handed a code: it is typed once.
    entry.waiters.forEach((resolve, i) => resolve(answer?.code && i ? { typed: true } : answer));
    return true;
  }

  // What the card sent. { ok } or { error } to show on the card; a refusal
  // leaves it up with what was typed still in the person's hands.
  function provide(input) {
    const entry = typeof input?.id === 'string' ? open.get(input.id) : null;
    if (!entry) return { error: GONE };
    const { spec } = entry;
    const mate = spec.teammate?.id;
    if (input.use !== undefined) {
      const offer = (spec.offers || []).find((o) => o.id === input.use);
      if (!offer) return { error: 'That item is not one this request offered.' };
      const shared = vault.share(offer.id, mate);
      if (shared.error) return shared;
      settle(input.id, { item: { id: offer.id, name: offer.name } });
      return { ok: true };
    }
    if (spec.kind === 'code') {
      const code = typeof input.code === 'string' ? input.code.trim() : '';
      if (!code || code.length > CODE_MAX) return { error: 'Enter the code.' };
      settle(input.id, { code });
      return { ok: true };
    }
    const saved = vault.save({
      ...(spec.replace && { id: spec.replace.id }),
      name: spec.replace?.name || nameFor(spec),
      kind: spec.kind,
      // A chat with no teammate is the person's own, and those see only the
      // items shared with everyone.
      access: spec.replace ? spec.replace.access : mate && input.everyone !== true ? [mate] : 'all',
      ...(spec.kind === 'login'
        ? { meta: { site: spec.site, username: input.username }, secret: input.password }
        : { fields: input.fields }),
    });
    if (saved.error) return { error: saved.error };
    settle(input.id, { item: { id: saved.entry.id, name: saved.entry.name } });
    return { ok: true };
  }

  return {
    ask,
    card,
    provide,
    // Turned down, on the card or from a phone. Nothing else settles one from
    // outside: an Allow with nothing typed is no answer.
    refuse: (id, chat = null) => {
      const entry = open.get(id);
      return !!entry && (chat === null || entry.spec.chat === chat) && settle(id, null);
    },
    has: (id) => open.has(id),
    waitingIn: (chat) => [...open.values()].some((e) => e.spec.chat === chat),
    stopChat: (chat) => { for (const [id, e] of [...open]) if (e.spec.chat === chat) settle(id, null); },
  };
}

module.exports = { createVaultAsk, GONE };
