'use strict';
/* Approval rules for Marketplace app actions (spec 15): the file and the gate.
   The gate runs in main, where every app call passes (index.js
   readAppForChat), so a call the person denies never reaches the app. The
   file is read again on every call, so a rule set in any window applies to
   the next one. */
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const A = require('../shared/app-approval');
const { localRenderer } = require('./vault');
const { takeLock, releaseLock } = require('./file-lock');

class ApprovalError extends Error {}

function createAppApprovals({ file, teammate = () => true, now = Date.now }) {
  // Never throws: a file that does not parse is set aside and the defaults apply.
  function read() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return {}; }
    try { return A.parse(JSON.parse(text)); } catch {
      try { fs.renameSync(file, `${file}.corrupt-${now()}`); } catch {}
      return {};
    }
  }

  function write(rules) {
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(temp, JSON.stringify({ version: A.VERSION, rules }), { mode: 0o600, flag: 'wx' });
      fs.renameSync(temp, file);
    } finally {
      try { fs.unlinkSync(temp); } catch {}
    }
  }

  function list({ teammate: id, app } = {}) {
    if (typeof id !== 'string' || !Object.hasOwn(A.APPS, app)) throw new ApprovalError('Choose a teammate and an app.');
    return { actions: A.actionsFor(read(), id, app) };
  }

  // Read, change one key, write, under the lock: another window's rules survive.
  function set(input) {
    const rule = A.ruleOf(input);
    if (!rule || !teammate(rule.teammate)) throw new ApprovalError('Choose a current teammate, an app action and a decision.');
    const lock = `${file}.lock`;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    if (!takeLock(lock, { pid: process.pid })) throw new ApprovalError('Another Conn window is changing approval rules. Try again.');
    try {
      write({ ...read(), [A.keyOf(rule)]: rule });
    } finally {
      releaseLock(lock);
    }
    return list(rule);
  }

  /* Resolves when the call may go to the app, throws the refusal the agent
     reads when it may not. `ask` shows the card and resolves true for Allow
     or Always; `always` on the card writes the rule. An argument the tool
     does not know is no action: the app refuses it before any request. */
  async function gate({ teammate: id, app, args, ask }) {
    const action = A.APPS[app].tool.actionOf(args);
    if (!action) return;
    const rules = read();
    if (A.decisionFor(rules, id, app, action) === 'allow') return;
    const { name, tool } = A.APPS[app];
    const ok = await ask({
      name,
      tool: tool.NAME,
      title: `${tool.ACTIONS[action].label} in ${name}?`,
      reason: rules[A.keyOf({ teammate: id, app, action })] ? `You set ${name} to ask before this.` : `${name} asks before anything that changes data.`,
      always: () => {
        // The person said yes either way; a rule that could not be saved only
        // means the next call asks again.
        try { set({ teammate: id, app, action, decision: 'allow' }); } catch {}
      },
    });
    if (!ok) throw new Error(A.refusal(app, action));
  }

  return { read, list, set, gate };
}

function registerAppApprovalsIpc(ipcMain, approvals, getContents, rendererUrl) {
  const handle = (name, action) => ipcMain.handle(`app-approvals:${name}`, (event, input) => {
    if (!localRenderer(event, getContents(), rendererUrl)) return { error: 'Open Marketplace in the Conn window.' };
    try {
      return action(input);
    } catch (err) {
      return { error: err instanceof ApprovalError ? err.message : 'Could not update approval rules.' };
    }
  });
  handle('list', approvals.list);
  handle('set', approvals.set);
}

module.exports = { createAppApprovals, registerAppApprovalsIpc, ApprovalError };
