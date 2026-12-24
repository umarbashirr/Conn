'use strict';

/* What the phone may not do, however its frame is written. A phone can be
   lost or taken, and it shows less than the window does, so it never runs a
   turn in Full bypass and it answers questions without rewriting them. */

const ANSWER_MAX = 4000;
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

const TOLD = 'Conn: this chat was in Full bypass, which only the computer can use. It goes on in Auto, so it may ask you before a risky step. It stays in Auto until you change it on your computer.';
const BUSY = 'This chat is working in Full bypass, which the phone cannot add to. Send it again when the turn ends, or stop it on your computer.';

/* Called before a message from the phone goes to `chat`: null when it may go,
   or { error }. `as` is the phone's name for the chat, when it has another. */
function createModeLimit({ modeOf, isBusy, setMode, tell }) {
  return async (chat, as = chat) => {
    if (modeOf(chat) !== 'bypass') return null;
    // The turn under way was started on the computer, on its terms.
    if (isBusy(chat)) return { error: BUSY };
    await setMode(chat, 'auto');
    tell(as, TOLD);
    return null;
  };
}

/* What the phone sent with Allow, as the input the tool gets: the card's own,
   with the person's answers. Null when the card asked nothing, or when an
   answer is to something it did not ask. An MCP server's form is a question
   card too (mcp-form.js). */
function answersOnly(card, sent) {
  if (card?.tool !== 'AskUserQuestion' || !isRecord(sent?.answers)) return null;
  const asked = new Map((card.input?.questions || []).map((q) => [q?.question, q]));
  const answers = Object.entries(sent.answers);
  if (!answers.every(([q, said]) => asked.has(q) && typeof said === 'string' && said.length <= ANSWER_MAX)) return null;
  const shown = isRecord(sent.annotations) ? Object.entries(sent.annotations) : [];
  const annotations = shown.filter(([q, a]) => asked.get(q)?.options?.some((o) => o?.preview && o.preview === a?.preview))
    .map(([q, a]) => [q, { preview: a.preview }]);
  return {
    ...card.input,
    answers: Object.fromEntries(answers),
    ...(annotations.length && { annotations: Object.fromEntries(annotations) }),
  };
}

module.exports = { createModeLimit, answersOnly };
