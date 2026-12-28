# Conn Mobile

React Native (Expo) client for Conn.

## Stack

- Expo SDK 58
- React Native 0.88
- TypeScript
- Entry: `App.tsx` mounts the session list and the open chat

## Screens

The first screen is the session list. Sessions are grouped under their project name. **Search** filters titles and project names. **New chat** opens an empty composer.

The chat screen shows the transcript for the session you open. Type a message and press the send button. The app appends your line and clears the field. Pressing send with an empty field does nothing. Suggestion chips on an empty transcript copy their text into the field.

The ground color is `#141414`. After the phone scans a ticket, the list is the chats for that folder. Opening a row loads its transcript and later sends continue on that chat's provider. A new chat starts on the agent in use on the computer. The model chip in the chat box picks another agent before the first message, and another of the agent's models at any time. You can attach up to four photos. A message can be photos alone.

## Point the phone at the desktop gate

The phone sends a turn to Conn and draws the reply in the chat you sent from. An installed Conn opens the same link a checkout does.

1. Start Conn with a project folder already open.
2. Open Customize, then Phone. Scan the code, paste it, or open the `conn://` link from the phone's camera. A link shows the computer's address and asks before it pairs. The ticket names the folder that was focused.
3. From this folder, run `npm start` and open the project in Expo Go. A phone on another machine needs the LAN URL. A `conn://` link from outside the app needs a build that registers the scheme. Expo Go does not.
4. The session list fills from the folder on the ticket. Open a row to load its transcript, or press **New chat** and send from there. The reply is written into that same row.
5. A tool card's **Allow**, **Always**, and **Deny** buttons send that decision. An **AskUserQuestion** card lists each question and its options. **Send answers** submits them. **Skip** declines.
6. When the desktop focuses another folder, the connected phone's list follows. The token and port stay the same.

The phone reaches the computer at its address on the Wi-Fi. When the code also names a Conn server, the phone uses that whenever the address does not answer, so it works from any network. The You screen shows which one the link is on.

`CONN_MOBILE_PORT` chooses the port. When it is unset, Conn tries `4777` and then an ephemeral port. `CONN_MOBILE_TOKEN` chooses the token. `CONN_MOBILE_HOST` chooses the bind address, which otherwise is `0.0.0.0`.

Every frame on the link is sealed with a key derived from the token in the code, and the token itself never crosses the network (`docs/plans/phone/protocol.md`, "Sealing"). The app and the desktop have to be on the same protocol version: a 0.2.0 app is refused with "update the app", and this app says so when the desktop is the older one.

## Notifications

With **Tell me when Conn needs me** on (`src/watch.ts`), an Android service (`modules/conn-watch`, Kotlin) keeps the app running with its screen off. The link then carries only the team view (`watch` in the protocol), and `src/notices.ts` decides what in it is new enough to tell. No push service is used. React Native stops JavaScript timers off the screen, so the link runs on what it hears, and the service holds the phone awake only while a link is being made or checked: when it drops, when the network changes and every 15 minutes. It starts again by itself after a restart or an update. iOS has no such service, so the switch is not shown there.

The module is native code, so it needs a build: Expo Go runs the app without it.

## Setup

From this folder:

```sh
npm install
npm start
```

Then scan the QR code with [Expo Go](https://expo.dev/go) on a phone, or press `a` / `i` / `w` for Android emulator, iOS simulator, or web.

To use the app without a dev server, install the Android APK from the `mobile-v*` releases on GitHub (sideloaded, not on Play). Release APKs are built locally with `npx expo prebuild --platform android` and Gradle, and every one must be signed with the same release key or it will not install over the last. There is no iOS build yet.

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Metro + Expo Dev Tools |
| `npm run android` | Open on Android |
| `npm run ios` | Open on iOS (macOS) |
| `npm run web` | Open in a browser |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run notices-check` | What the phone tells the person about |

## Identifiers

- iOS bundle: `dev.conn.app`
- Android package: `dev.conn.app`
- URL scheme: `conn://`
