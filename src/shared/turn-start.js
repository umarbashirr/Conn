'use strict';
/* What starts a turn: a message from the person, or a `wake`, where the agent
   was woken by something nobody typed (a background command finishing). A wake
   draws nothing. It keeps what the agent said next from reading as part of the
   turn before it. */
const startsTurn = (it) => (it.kind === 'user' || it.kind === 'wake') && !it.parent;

module.exports = { startsTurn };
