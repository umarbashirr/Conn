'use strict';
/* The desktop overlays' only way to main (overlays.js): the state to draw,
   the boxes drawn, the keyboard, and the action table. */
const { contextBridge, ipcRenderer } = require('electron');

const kind = new URLSearchParams(location.search).get('overlay') || '';

contextBridge.exposeInMainWorld('connDesktop', {
  kind,
  // { team, prefs, look, hidden }, or null before main has it.
  state: () => ipcRenderer.invoke('desktop:state'),
  onState(cb) {
    const handler = (_e, s) => cb(s);
    ipcRenderer.on('desktop:state', handler);
    return () => ipcRenderer.removeListener('desktop:state', handler);
  },
  // The boxes drawn, in CSS pixels of this window; nothing else takes clicks.
  shape: (rects) => ipcRenderer.send('desktop:shape', rects),
  focus: (want) => ipcRenderer.invoke('desktop:focus', !!want),
  act: (name, args) => ipcRenderer.invoke('desktop:act', name, args),
});
