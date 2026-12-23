# Desktop overlays: the Conn bar and the teammate rail

> Built, then removed on 2026-12-23. Kept as a record.

Goal: see and answer your teammates without opening Conn's window. Two small always-on-top windows
that Conn's main process opens: the **Conn bar** at the top centre of the screen, and the **teammate
rail** on a screen edge. Inspired by OpenBot's Dynamic Island and Agent Dock (ideas only: OpenBot is
PolyForm Noncommercial, so no code, wording or artwork from it). Everything is local windows; nothing
leaves the machine.

## What changes

| PR | Change | Branch | Base |
| --- | --- | --- | --- |
| D1 | Overlay foundation: the overlay window, the shared state it reads, Settings › Desktop | `feat/desktop-overlay` | main |
| D2 | Conn bar: working, needs you, replies; answer cards in place | `feat/conn-bar` | D1 |
| D3 | Teammate rail: faces with status, a floating chat per teammate, + adds one | `feat/teammate-rail` | D1 |

D2 and D3 are independent of each other and both stack on D1. Landing order: D1, D2, D3.

## Data shape (decided before code)

- **State the overlays draw** is the phone's team view (`src/main/phone-team.js`, protocol
  `docs/plans/phone/protocol.md` § `team`): `teammates` (face, state, line), `needs` (questions and
  permissions with their `answer`/`decide` handles and options), `working` (step), `done` (recent
  replies). No second model of the team. If a field the overlays need is missing, add it to the team
  view so the phone gets it too.
- **Actions** are the phone gate's ops, called in-process (no socket): `answer`, `decide`, `send`,
  stop, `run`/`dismiss`. One action table maps an overlay action to the same handler the phone uses.
- **Bar presentation** is a small state machine, not flags:
  `hidden → peek(event) → open(card) → peek → hidden`. Events: `needs` added (priority), `done`
  added (reply), `working` started/step. A need stays until answered or gone; a reply or a step
  peeks for a few seconds then hides. With "show when idle" on, `hidden` is replaced by `idle`
  (a small Conn mark).
- **Settings** `desktop: { bar: bool, rail: bool, idleVisible: bool, edge: 'left'|'right',
  display: 'primary'|'cursor'|'all', hideShortcut: string }`. Defaults: bar on, rail on, idle off,
  right edge, primary display.

## Platform rules

- Windows: frameless, transparent, `alwaysOnTop`, `focusable: false` until the person clicks into a
  text field, `skipTaskbar`, visible on all workspaces. Clicks outside the drawn shapes pass through
  (`setIgnoreMouseEvents(true, { forward: true })`, and on X11 an input shape).
- Linux X11 and Windows: full support. GNOME Wayland cannot place or pin windows: detect it and do
  not open the overlays; the tray and notifications stay as today, and Settings says why.
- The overlays keep working when the main window is minimised or hidden in the tray, and close
  when Conn quits.
- A global shortcut hides and shows both (for screen sharing).

## D1: overlay foundation

- [ ] Depends on: nothing.
- [ ] `src/main/overlay-window.js`: creates and places an overlay on a display, keeps it on top,
  pass-through outside its shapes, refits when displays change, reopens if its renderer dies.
- [ ] `src/main/overlays.js`: reads the team view and pushes it to open overlays; the action table.
- [ ] Settings › Desktop page with the settings above; Wayland note.
- [ ] Unit: `scripts/overlays-check.mjs`: action table refuses unknown actions and malformed input;
  settings defaults and validation; Wayland detection.
- [ ] Live: `drive.mjs --xvfb` boots with a test overlay window; it is on top, not focused, and a
  click outside its shape reaches the window below.

## D2: Conn bar

- [ ] Depends on: D1.
- [ ] Prototype first: 2 or 3 visual options for the bar's states as HTML in
  `docs/plans/desktop/prototype/`, screenshots compared, one picked and written down with why.
- [ ] Shows: a teammate working (face + current step + Stop); a need (permission with command and
  Allow / Always / Deny, or a question with its options and free text); a reply (two-line preview,
  Open and Reply). Several at once: needs first, then a count.
- [ ] Answering from the bar settles the same card the window and the phone show.
- [ ] Unit: the bar state machine as a table test.
- [ ] Live: a fake permission card shows in the bar while the main window is minimised; Deny from
  the bar denies it in the chat. A fake question answered from the bar lands in the chat. A reply
  peeks and hides.

## D3: teammate rail

- [ ] Depends on: D1.
- [ ] One face per teammate in the desktop's order, with a dot for working / needs you / failed.
  Hover shows name and line. Drag reorders nothing (the order is the app's); a menu hides a teammate
  from the rail.
- [ ] Click opens a small floating chat with that teammate: the same chat as in the app (latest
  messages and the composer), sending through `send`. Esc or a click outside closes it.
- [ ] `+` opens Conn on the bot designer.
- [ ] Live: rail shows the teammates of the throwaway HOME; clicking one opens its chat; a message
  sent there appears in the app's chat for that teammate.

## Rules

Same as `docs/plans/next/plan.md` "Rules every PR follows": spec first, data shape before logic,
`scripts/*-check.mjs`, live proof with `.claude/skills/verify/drive.mjs --xvfb` on a throwaway HOME,
house style (light and dark, shadcn components and tokens, sentence-case copy).

## Not provable here

- Real multi-monitor placement and HiDPI scaling (Xvfb has one screen).
- macOS (no build yet).
