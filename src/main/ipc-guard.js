'use strict';
/* Who may ask main for something. index.js registers its handlers through
   here, so a new one is covered without remembering to check. The desktop
   overlays and the encoder register their own channels and know their own
   windows (overlays.js, encoder-window.js). */

/**
 * `allows(event, channel)` says whether a message may be answered. One that
 * may not never reaches its handler.
 */
function guardIpc(ipcMain, allows) {
  return {
    handle(channel, action) {
      ipcMain.handle(channel, (event, ...args) => {
        if (!allows(event, channel)) throw new Error(`${channel} is only for the Conn window.`);
        return action(event, ...args);
      });
    },
    on(channel, action) {
      ipcMain.on(channel, (event, ...args) => {
        if (allows(event, channel)) return action(event, ...args);
        event.returnValue = null; // a page asking with sendSync waits for one
        return undefined;
      });
    },
  };
}

module.exports = { guardIpc };
