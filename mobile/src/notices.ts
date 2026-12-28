/* What is worth telling the person about, from the team view the computer
   sends: something waits for them, a chat ended, or a chat went on after its
   plan's limit reset. Nothing is told twice. No React Native here, so
   scripts/notices-check.mjs runs it as it is. */

import { explainOf } from './explain';

type Rec = Record<string, unknown>;

export type Notice = {
  // One notification per key: a chat's next one takes the place of its last.
  readonly key: string;
  readonly title: string;
  readonly body: string;
  // The row a tap opens, or null for Home, where the cards are answered.
  readonly row: { readonly chat: string; readonly session: string; readonly provider: string } | null;
};

export type Seen = { readonly needs: Set<string>; readonly ends: Set<string> };

export function newSeen(): Seen {
  return { needs: new Set(), ends: new Set() };
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '');
const rows = (value: unknown): Rec[] =>
  Array.isArray(value) ? value.filter((v): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v)) : [];

export type Told = { readonly show: readonly Notice[]; readonly clear: readonly string[] };

// `seen` is brought up to date. `first`: this app has just started, so chats
// that ended before it did are old news, while what waits still waits.
export function noticesOf(team: Rec, seen: Seen, opts: { readonly done: boolean; readonly first: boolean }): Told {
  const mates = new Map(rows(team.teammates).map((mate) => [str(mate.id), mate]));
  const who = (row: Rec): string => str(mates.get(str(row.teammate))?.name) || str(row.title) || 'A chat';
  const rowOf = (row: Rec): Notice['row'] =>
    str(row.chat) === ''
      ? null
      : { chat: str(row.chat), session: str(row.session), provider: str(row.provider) || str(mates.get(str(row.teammate))?.provider) };
  const show: Notice[] = [];
  const clear: string[] = [];

  const waiting = new Set<string>();
  for (const need of rows(team.needs)) {
    const id = str(need.id);
    if (id === '') continue;
    waiting.add(id);
    if (seen.needs.has(id)) continue;
    const mate = str(mates.get(str(need.teammate))?.name);
    show.push(need.state === 'failed'
      ? { key: `need:${id}`, title: str(need.title) || 'A routine failed', body: str(need.text), row: null }
      : { key: `need:${id}`, title: mate ? `${mate} needs you` : 'Conn needs you', body: explainOf(need.explain)?.summary ?? str(need.title), row: null });
  }
  for (const id of seen.needs) if (!waiting.has(id)) clear.push(`need:${id}`);
  seen.needs.clear();
  for (const id of waiting) seen.needs.add(id);

  const ends = new Set<string>();
  const once = (kind: string, row: Rec, notice: () => Notice, wanted: boolean): void => {
    const id = `${kind}:${str(row.chat)}:${String(row.at)}`;
    ends.add(id);
    if (!seen.ends.has(id) && !opts.first && wanted) show.push(notice());
  };
  for (const row of rows(team.done)) {
    const failed = row.failed === true;
    // One that stopped is told either way: nobody is working on it any more.
    once('done', row, () => ({ key: `chat:${str(row.chat)}`, title: `${who(row)} ${failed ? 'stopped' : 'finished'}`, body: str(row.line), row: rowOf(row) }), opts.done || failed);
  }
  for (const row of rows(team.resumed)) {
    once('resumed', row, () => ({ key: `chat:${str(row.chat)}`, title: 'The usage limit reset', body: `${who(row)} is carrying on.`, row: rowOf(row) }), true);
  }
  seen.ends.clear();
  for (const id of ends) seen.ends.add(id);
  return { show, clear };
}
