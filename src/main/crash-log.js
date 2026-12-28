'use strict';
/* What died, written to crashes.log in Conn's data folder, on this computer
   and nowhere else, with how much memory each part of Conn held at the time.
   And the window's page put back when its process is what died: without that
   the window stays, empty, until Conn is quit. */
const fs = require('fs');
const path = require('path');

const MAX_BYTES = 256 * 1024;
const RELOADS = 3;
const RELOAD_WINDOW_MS = 60 * 1000;

// `metrics` is app.getAppMetrics, whose sizes are in kilobytes.
const memoryLine = (metrics) => {
  try { return metrics().map((p) => `${p.name || p.type} ${Math.round(p.memory.workingSetSize / 1024)}MB`).join(', '); } catch { return ''; }
};

function createCrashLog({ file, metrics = () => [], mask = (t) => t, version = '', now = Date.now }) {
  function note(what, detail = '') {
    const line = `${new Date(now()).toISOString()} ${version} ${what}${detail ? `: ${mask(String(detail))}` : ''} [${memoryLine(metrics)}]\n`;
    console.log(`[conn] ${line.trim()}`);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // The older half goes when it is full, so it never grows without end.
      if (fs.existsSync(file) && fs.statSync(file).size > MAX_BYTES) fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(-MAX_BYTES / 2), { mode: 0o600 });
      fs.appendFileSync(file, line, { mode: 0o600 });
    } catch {}
  }

  /* `load` puts the page back; `giveUp` is told when it keeps dying, so a
     page that cannot start does not reload for ever. */
  function watchPage(wc, { load, giveUp }) {
    const deaths = [];
    wc.on('render-process-gone', (_e, { reason, exitCode } = {}) => {
      if (reason === 'clean-exit') return;
      note('the window\'s page died', `${reason} (${exitCode})`);
      while (deaths.length && deaths[0] < now() - RELOAD_WINDOW_MS) deaths.shift();
      deaths.push(now());
      if (deaths.length > RELOADS) giveUp(reason);
      else setTimeout(() => { if (!wc.isDestroyed()) load(); }, 300);
    });
  }

  // The monitor only listens: Electron still shows the error as it does now.
  function watchApp(app, proc = process) {
    app.on('child-process-gone', (_e, d = {}) => {
      if (d.reason !== 'clean-exit' && d.reason !== 'killed') note(`a ${d.name || d.type} process died`, `${d.reason} (${d.exitCode})`);
    });
    proc.on('uncaughtExceptionMonitor', (e) => note('uncaught exception', e?.stack || e));
  }

  return { note, watchPage, watchApp };
}

module.exports = { createCrashLog, RELOADS };
