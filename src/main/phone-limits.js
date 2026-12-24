'use strict';

/* What the phone may not do, however its frame is written. A phone can be
   lost or taken, and it shows less than the window does, so it never runs a
   turn in Full bypass. */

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

module.exports = { createModeLimit };
