import { AppRegistry, AppState, PermissionsAndroid, Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';
import { chat, peekChatState, peekScreen } from './chat';
import { checkLive, keepLinked, localChat, onPhone, type PhoneStatus } from './conn-live';
import { go } from './nav';
import { newSeen, noticesOf } from './notices';
import { onPrefs, peekPrefs, prefsRead, setPref } from './prefs';

/* Being told, with the app off the screen, when the computer needs the
   person. An Android service (modules/conn-watch) keeps the app running, the
   link stays up and carries the team view alone (conn-live.ts), and what is
   new in it becomes a notification. No push service is involved: nothing goes
   anywhere but between this phone and the computer. */

type Native = {
  start(): void;
  stop(): void;
  // Runs the task below, and with it the phone's timers, until `release`.
  hold(): void;
  release(): void;
  show(key: string, title: string, body: string, open: string): void;
  clear(key: string): void;
  clearAll(): void;
  // Where the notification that was tapped leads, once.
  takeTapped(): string | null;
  addListener(event: 'tapped', cb: () => void): unknown;
};

const native = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('ConnWatch') : null;
const TASK = 'ConnWatch';
const HOME = 'home';

export const canNotify = native !== null;

const seen = newSeen();
let first = true;
let phone: PhoneStatus = 'pending';
let running = false;
// The hold: asked for, and once its task runs, how to end it.
let wanted = false;
let release: (() => void) | null = null;

function hold(on: boolean): void {
  if (on === wanted) return;
  wanted = on;
  if (on) {
    native?.hold();
    return;
  }
  release?.();
  release = null;
  native?.release();
}

async function onTask(data: { readonly why?: string } | undefined): Promise<void> {
  await prefsRead;
  // Turned off since the service was last told.
  if (!peekPrefs().notify) {
    native?.stop();
    native?.release();
    return;
  }
  apply();
  const tick = data?.why === 'tick';
  if (tick) wanted = true;
  if (!wanted) return;
  const over = new Promise<void>((done) => {
    const before = release;
    release = () => {
      before?.();
      done();
    };
  });
  if (tick) checkLive();
  await over;
}

function onTeamView(team: Record<string, unknown>, hidden: boolean): void {
  const told = noticesOf(team, seen, { done: peekPrefs().notifyDone, first });
  first = false;
  // On the screen it is already in front of them.
  if (!hidden) return;
  for (const key of told.clear) native?.clear(key);
  for (const n of told.show) {
    native?.show(n.key, n.title, n.body, n.row ? localChat(n.row.chat, n.row.session, n.row.provider) : HOME);
  }
}

const keeper = { hold, team: onTeamView };

// The service follows the switch and the pairing. Android lets it start only
// while the app is on the screen, so it starts then and stays.
function apply(): void {
  if (!native) return;
  const on = peekPrefs().notify && phone !== 'empty';
  keepLinked(on ? keeper : null);
  if (!on) {
    if (running || phone === 'empty') native.stop();
    running = false;
    return;
  }
  if (running || phone !== 'bound' || AppState.currentState !== 'active') return;
  running = true;
  native.start();
}

export function startWatch(): void {
  if (!native) return;
  AppRegistry.registerHeadlessTask(TASK, () => onTask);
  onPhone((next) => {
    phone = next;
    void prefsRead.then(apply);
  });
  onPrefs(apply);
  native.addListener('tapped', openTapped);
  AppState.addEventListener('change', (next) => {
    if (next === 'active') apply();
  });
}

// Asks Android for leave, then turns it on. False when the person said no.
export async function turnOnNotify(): Promise<boolean> {
  if (!native) return false;
  if (Number(Platform.Version) >= 33) {
    const answer = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS');
    if (answer !== PermissionsAndroid.RESULTS.GRANTED) return false;
  }
  setPref('notify', true);
  return true;
}

function goHome(): void {
  if (peekScreen().name === 'chat') chat.back();
  go.tab('home');
}

// The app is on the screen: what was told is no longer news, and if a tap on
// it brought the person here, they go where it leads.
export function openTapped(): void {
  if (!native) return;
  native.clearAll();
  const to = native.takeTapped();
  if (!to) return;
  if (to === HOME) {
    goHome();
    return;
  }
  // The list may still be on its way from the computer.
  const until = Date.now() + 10_000;
  const look = (): void => {
    const session = peekChatState().sessions.find((s) => s.id === to);
    if (session) {
      go.you(false);
      go.project(null);
      chat.open(session.id);
    } else if (Date.now() < until) setTimeout(look, 200);
    else goHome();
  };
  look();
}
