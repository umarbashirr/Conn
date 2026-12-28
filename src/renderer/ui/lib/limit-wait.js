/* Which chats wait by themselves for a plan limit to reset, and what they are
   told when it has. */

// What the agent is asked once the limit has reset. A plain message, so the
// chat shows what set it going again.
export const RESUME_TEXT = 'The usage limit has reset. Carry on from where you stopped.';

// What a backup model is asked when the one before it stopped after it had
// begun to act.
export const TAKE_OVER_TEXT = 'The model before you stopped partway. Carry on from where it stopped. Do not repeat a step that is already done above, and if it is not clear whether one went through, check first.';

// A five hour window at most. A weekly limit can be days away, and work that
// starts again days later is the person's to ask for.
export const SOON_MS = 6 * 60 * 60 * 1000;

// The item that ended this chat's last turn on a spent limit, or null.
export function limitEnd(items) {
  const end = (items || []).findLast((it) => (it.kind === 'note' && it.ended) || (it.kind === 'user' && !it.parent));
  return end?.turnError?.kind === 'rate_limit' ? end : null;
}

/* The limit a chat should wait for without being asked, as { id, at }: the
   turn's end and the reset. Only the person's own turn: a routine, a
   teammate's message, project work and a pipeline stage have already told
   whoever started them that they failed. A turn that was itself carried on
   waits again, setting or not. `on` reads the setting. */
export function waitsByItself(chat, { on, now = Date.now() }) {
  if (chat.busy || chat.quiet) return null;
  const end = limitEnd(chat.items);
  const at = end?.turnError.retryAt;
  if (!(at > now) || at - now > SOON_MS) return null;
  const asked = chat.items.findLast((it) => it.kind === 'user' && !it.parent);
  if (asked?.team || asked?.routine || asked?.work) return null;
  return chat.resumed || on() ? { id: end.id, at } : null;
}
