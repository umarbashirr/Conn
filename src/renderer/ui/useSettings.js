import { useCallback, useEffect, useSyncExternalStore } from 'react';

const conn = () => window.conn;

// The settings file, and the two update checks that hang off it. Main owns
// both; everything here is a mirror that main corrects. Every setter goes
// through main rather than changing local state first, so the file and the
// window can never disagree about what was saved.
//
// One copy for the page. The first read blocks until main answers, so it is
// done once and not by everything that shows a setting.
let settings;
const settingsListeners = new Set();
function keep(next) {
  if (!next || JSON.stringify(next) === JSON.stringify(settings)) return;
  settings = next;
  settingsListeners.forEach((listener) => listener());
}
function getSettings() {
  if (settings === undefined) {
    try { settings = conn().settings.snapshot(); } catch { settings = null; }
  }
  return settings;
}
let listening = false;
function subscribeSettings(listener) {
  if (!listening) {
    listening = true;
    conn().settings.onChanged(keep);
  }
  settingsListeners.add(listener);
  // Main can save one without saying so.
  conn().settings.get().then(keep).catch(() => {});
  return () => settingsListeners.delete(listener);
}
async function set(partial) {
  const next = await conn().settings.set(partial);
  keep(next);
  return next;
}
async function reset() {
  const next = await conn().settings.reset();
  keep(next);
  return next;
}

export function useSettings() {
  return { settings: useSyncExternalStore(subscribeSettings, getSettings, getSettings), set, reset };
}

const NO_UPDATES = {
  app: { current: '', latest: null, behind: false },
  claude: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  codex: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  cursor: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  grok: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  copilot: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  opencode: { running: null, path: null, version: null, latest: null, behind: false, missing: false },
  kind: 'dev',
  checkedAt: null,
  error: null,
  restart: { running: '', installed: null, kind: 'dev', ready: false },
};

const updateListeners = new Set();
let updateState = {
  ...NO_UPDATES,
  checking: false,
  progress: null,
  file: null,
  installing: false,
  installed: false,
  // Why the last try ended, and what was done with the file when the last step
  // is the person's.
  failed: null,
  handed: null,
  error: null,
};
let updateEventsStarted = false;

const notifyUpdates = () => updateListeners.forEach((listener) => listener());
const setUpdateState = (patch) => {
  updateState = { ...updateState, ...patch };
  notifyUpdates();
};
const subscribeUpdates = (listener) => {
  updateListeners.add(listener);
  return () => updateListeners.delete(listener);
};
const getUpdateState = () => updateState;

export function useUpdates() {
  const state = useSyncExternalStore(subscribeUpdates, getUpdateState, getUpdateState);

  useEffect(() => {
    if (updateEventsStarted) return;
    updateEventsStarted = true;
    conn().updates.info().then((v) => v && setUpdateState(v)).catch(() => {});
    conn().updates.onChanged((v) => {
      if (!v) return;
      // A release after the one being installed starts over.
      const next = v.app?.latest !== updateState.app?.latest && !updateState.progress && !updateState.installing;
      setUpdateState({ ...v, ...(next && { file: null, handed: null, failed: null, installed: false }) });
    });
    conn().updates.onProgress((progress) => setUpdateState({ progress }));
  }, []);

  const check = useCallback(async () => {
    setUpdateState({ checking: true, error: null });
    try {
      const next = await conn().updates.check();
      if (next) setUpdateState(next);
      return next;
    } catch (e) {
      setUpdateState({ error: e.message });
      return null;
    } finally {
      setUpdateState({ checking: false });
    }
  }, []);

  // The whole update behind one button: fetch the file, then hand it to
  // whatever installs it here. A file already fetched is not fetched again.
  const updateNow = useCallback(async () => {
    if (updateState.progress || updateState.installing) return;
    const ended = (patch) => setUpdateState({ progress: null, installing: false, ...patch });
    setUpdateState({ failed: null, handed: null });
    try {
      if (!updateState.file) {
        setUpdateState({ progress: { received: 0, total: updateState.app?.asset?.size || 0, done: false } });
        const got = await conn().updates.download();
        if (!got?.path) return ended({ failed: got?.error || 'The download did not finish.' });
        setUpdateState({ file: got.path, progress: null, installing: true });
      } else setUpdateState({ installing: true });
      const res = await conn().updates.install();
      // `again`: the file did not pass, so the way on is to download it again.
      if (res?.error) return ended({ failed: res.error, ...(res.again && { file: null }) });
      return ended(res?.action === 'installed' ? { installed: true } : { handed: res?.action || 'opened' });
    } catch (e) {
      return ended({ failed: e.message });
    }
  }, []);

  return {
    ...state,
    error: state.error || null,
    check,
    updateNow,
    openPage: () => conn().updates.openPage(),
    relaunch: () => conn().updates.relaunch(),
  };
}
