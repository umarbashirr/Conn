/* A chat's subagents and background shells, for the Background tab beside
   the chat: the one place either is opened, read or stopped.

   A subagent's work used to be drawn inside the chat, under its row, and three
   running at once buried the conversation in three growing logs. The chat now
   keeps one line per agent or background shell, and what it did opens in the
   Background tab.

   The chat owns the state: useAgent builds the agent rows and loads a replayed
   one's transcript. So the chat publishes what it has here on every render,
   and the views read it back. The store adds which row the tab is showing.

   Same shape as the other stores here: a version counter for
   useSyncExternalStore, and changed() to bump it. */
'use strict';
import { backgroundJobs } from '../lib/subagents.js';
import { runCommand } from '../../app.js';

let agent = null; // the active chat's useAgent() value
let chat = null;
let selected = null; // an agent or shell row's id

const listeners = new Set();
let version = 0;

export const getAgentsVersion = () => version;

export function subscribeAgents(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function changed() {
  version += 1;
  for (const fn of listeners) fn();
}

export function publish(next) {
  if (next === agent) return;
  // Another chat's agents are not this one's. The selection goes with it.
  if (next.activeKey !== chat) {
    chat = next.activeKey;
    selected = null;
  }
  agent = next;
  changed();
}

export const agentsState = () => ({
  agent,
  agents: agent ? backgroundJobs(agent.items) : [],
  selected,
});

export function selectAgent(id) {
  if (selected === id) return;
  selected = id;
  changed();
}

// A row in the chat, the Working pill, Session details' Running list, or an
// agent nested in another's stream was clicked: show it in the Background tab.
export function showAgent(id) {
  selectAgent(id);
  runCommand('agents', true);
}
