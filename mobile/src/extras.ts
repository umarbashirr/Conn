import { useSyncExternalStore } from 'react';
import type { SessionId } from './chat';
import type { DoneRow, Need, Routine, Teammate, WorkingRow } from './model';

/* What the computer's team view adds to the link's chats: teammates,
   question cards outside an open chat, routines, a folder's branch and
   changes, the mode and model lists.

   Folders, chats, transcripts, permission cards and sending come from the
   chat store and never through here. The installed source is the link's
   (src/link-extras.ts); the dev-only fixtures (src/fixtures.ts,
   ?fixtures=1 on web) install the prototype's sample data instead. */

export type ProjectFacts = {
  readonly branch?: string;
  readonly changes?: { readonly added: number; readonly removed: number };
};

export type ChatRunsOn = { readonly provider: string; readonly name: string };

export type Extras = {
  // The computer's own word, not sample data: its states are the truth.
  readonly live?: boolean;
  // Paired to a Conn from before the team view. It has to be updated.
  readonly outdated?: boolean;
  readonly computer?: { readonly name: string; readonly detail?: string };
  readonly teammates: readonly Teammate[];
  // Needs of kind 'question' outside an open chat, and 'routine' (a failed run).
  readonly needs: readonly Need[];
  readonly routines: readonly Routine[];
  // Keyed by folder path.
  readonly facts: Readonly<Record<string, ProjectFacts>>;
  readonly modes: readonly string[];
  // Keyed by provider id.
  readonly models: Readonly<Record<string, readonly string[]>>;
  // The agents a plain chat can start on. Empty from a computer whose Conn is
  // older than that choice, which also cannot change a started chat's model.
  readonly agents: readonly string[];
  // The one it starts on unless another is picked.
  readonly agent: string;
  // The model a new chat gets on each agent, by name.
  readonly starts: Readonly<Record<string, string>>;
  // What started chats run on, as the computer last said.
  readonly chatModels: Readonly<Record<string, ChatRunsOn>>;
  // Teammates at work and lately finished, beside the link's own chats.
  readonly working: readonly WorkingRow[];
  readonly done: readonly DoneRow[];
};

export type ExtrasActions = {
  // An option's label on a question need, or 'run' / 'dismiss' on a routine need.
  readonly answer: (need: Need, choice: string) => Promise<boolean>;
  readonly runRoutine: (id: string) => Promise<boolean>;
  // Ends the running turn in a chat. Absent while the link has no stop.
  readonly stop?: (chat: SessionId) => Promise<boolean>;
  // The agent, mode and model a chat that has not started yet will start on.
  // `agent`: the person chose the agent, so later new chats start on it too.
  readonly prefer?: (chat: SessionId, pick: { readonly provider: string; readonly agent?: boolean; readonly mode?: string; readonly model?: string }) => void;
  // Asks what a started chat runs on, and moves it to another of its models.
  readonly loadModel?: (chat: SessionId) => Promise<void>;
  readonly setModel?: (chat: SessionId, name: string) => Promise<void>;
  // A folder's branch and uncommitted changes, asked when its screen opens.
  readonly loadFacts?: (dir: string) => Promise<void>;
  // A teammate's conversations, so the older ones can be opened.
  readonly loadConversations?: (teammate: string) => Promise<boolean>;
};

export type ExtrasSource = {
  readonly read: () => Extras;
  readonly subscribe: (cb: () => void) => () => void;
  readonly actions: ExtrasActions;
};

export const EMPTY_EXTRAS: Extras = {
  teammates: [],
  needs: [],
  routines: [],
  facts: {},
  modes: [],
  models: {},
  agents: [],
  agent: '',
  starts: {},
  chatModels: {},
  working: [],
  done: [],
};

const never = (): Promise<boolean> => Promise.resolve(false);

export const EMPTY_SOURCE: ExtrasSource = {
  read: () => EMPTY_EXTRAS,
  subscribe: () => () => undefined,
  actions: { answer: never, runRoutine: never },
};

let source: ExtrasSource = EMPTY_SOURCE;
const swaps = new Set<() => void>();

export function installExtrasSource(next: ExtrasSource): void {
  source = next;
  for (const cb of swaps) cb();
}

function subscribe(cb: () => void): () => void {
  let off = source.subscribe(cb);
  const swap = () => {
    off();
    off = source.subscribe(cb);
    cb();
  };
  swaps.add(swap);
  return () => {
    swaps.delete(swap);
    off();
  };
}

export function useExtras(): Extras {
  return useSyncExternalStore(subscribe, () => source.read(), () => source.read());
}

export function peekExtras(): Extras {
  return source.read();
}

export function extrasActions(): ExtrasActions {
  return source.actions;
}
