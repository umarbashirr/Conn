'use strict';
/* The Electron half of scripts/ipc-guard-check.mjs, and the preload its
   windows share: it asks the moment the document starts, as Conn's does. */
const electron = require('electron');

if (process.type === 'renderer') {
  const { ipcRenderer } = electron;
  const early = ipcRenderer.sendSync('look');
  addEventListener('DOMContentLoaded', async () => {
    const answer = await ipcRenderer.invoke('token').then((v) => v, () => 'refused');
    ipcRenderer.send('said', { early, answer });
  });
} else {
  const { app, BrowserWindow, ipcMain } = electron;
  const fs = require('fs');
  const path = require('path');
  const { pathToFileURL } = require('url');
  const SRC = path.join(__dirname, '..', '..', 'src', 'main');
  const { guardIpc } = require(path.join(SRC, 'ipc-guard.js'));
  const { localRenderer } = require(path.join(SRC, 'vault.js'));
  let bad = 0;
  const check = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) bad++;
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${JSON.stringify(got)}`}`);
  };
  app.whenReady().then(async () => {
    const file = path.join(app.getPath('userData'), 'index.html');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '<iframe src="data:text/html,ad"></iframe>');
    const open = () => new BrowserWindow({ show: false, webPreferences: { preload: __filename, sandbox: true, contextIsolation: true, nodeIntegrationInSubFrames: true } });
    let win = null;
    const ipc = guardIpc(ipcMain, (event) => localRenderer(event, win?.webContents, pathToFileURL(file).href));
    ipc.on('look', (e) => { e.returnValue = 'dark'; });
    ipc.handle('token', () => 'secret');
    const load = async (w, url) => {
      const said = { page: null, frame: null };
      const hear = (e, v) => { said[e.senderFrame?.parent ? 'frame' : 'page'] = v; };
      ipcMain.on('said', hear);
      await w.loadURL(url);
      for (let i = 0; i < 100 && !(said.page && (said.frame || !url.startsWith('file:'))); i++) await new Promise((r) => setTimeout(r, 30));
      ipcMain.removeListener('said', hear);
      return said;
    };
    const yes = { early: 'dark', answer: 'secret' };
    const no = { early: null, answer: 'refused' };
    win = open();
    const own = pathToFileURL(file).href;
    let said = await load(win, own);
    check('the Conn window is answered from its first line of script', said.page, yes);
    check('a frame inside it is not', said.frame, no);
    check('nor is another window on the same page', (await load(open(), own)).page, no);
    check('nor the Conn window once it shows another page', (await load(win, 'data:text/html,evil')).page, no);
    said = await load(win, own);
    check('and it is answered again when its page is back', said.page, yes);
    app.exit(bad ? 1 : 0);
  }).catch((e) => { console.error(e); app.exit(1); });
}
