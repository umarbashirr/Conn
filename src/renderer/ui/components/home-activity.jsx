/* What the team finished, day by day: each chat's last reply and each routine
   run that ended, once each, a failed one marked. A row opens the chat where
   it was said. */
import { useState } from 'react';
import { RepeatIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Group } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { byDay, dayStart, recentlyDone } from '@/lib/home';
import { openTeammate } from '../shell/Rail.jsx';
import { relative, teammateChats, teammateLatest } from '../shell/rail-store';
import { routinesState } from '../shell/routines-store.js';
import { openRun } from '../shell/team-jump';
import { teammateById } from '../shell/teammates-store.js';

const FIRST = 10;
const MORE = 15;

// The rows recentlyDone reads: every teammate's chats here, and the newest
// chat main knows of for one with none here.
function teamChats(team) {
  const out = [];
  for (const t of team) {
    const chats = teammateChats(t.id);
    if (chats.length) {
      for (const c of chats) out.push({ ...c, teammate: t.id });
      continue;
    }
    const stored = teammateLatest(t.id);
    if (stored?.at) out.push({ ...stored, teammate: t.id, key: null, id: stored.session || stored.id || `latest:${t.id}`, stored: true });
  }
  return out;
}

function openDone(d) {
  if (d.kind === 'run') return openRun(d.run);
  const t = teammateById(d.teammate);
  if (d.chat.stored || !d.chat.project) return t ? openTeammate(t) : undefined;
  return window.connChat?.open(d.chat);
}

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function DoneRow({ done: d, today }) {
  const t = teammateById(d.teammate);
  return (
    <button
      type="button"
      data-slot="home-recent-item"
      data-kind={d.kind}
      data-state={d.state}
      onClick={() => openDone(d)}
      className="flex w-full min-w-0 items-center gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-hover focus-visible:bg-hover focus-visible:outline-none">
      {t && <TeammateAvatar teammate={t} size={24} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px]">
          {d.kind === 'run' && <RepeatIcon className="size-3 shrink-0 text-fg-3" aria-label="Routine" />}
          <span className="truncate">{d.title}</span>
          {d.state === 'failed' && <span className="shrink-0 text-[12px] text-failed">Failed</span>}
          {d.state === 'stopped' && <span className="shrink-0 text-[12px] text-fg-3">Stopped</span>}
        </span>
        {d.line && <span className="truncate text-[12px] text-fg-3">{d.line}</span>}
      </div>
      <span className="shrink-0 text-[12px] text-fg-3 tabular-nums">{today ? relative(d.at) : clock(d.at)}</span>
    </button>
  );
}

export function HomeActivity({ team }) {
  const [shown, setShown] = useState(FIRST);
  const now = Date.now();
  const all = recentlyDone({ chats: teamChats(team), runs: routinesState().recent || [] }, shown + 1);
  const done = all.slice(0, shown);
  return (
    <div data-slot="home-recent" className="min-w-0">
      <Group label="Recently done">
        {!done.length && <p className="px-3.5 py-3 text-[13px] text-fg-3">Finished turns and routine results land here.</p>}
        {byDay(done, now).map((g) => (
          <div key={g.day} data-slot="home-recent-day" className="py-1">
            <h4 className="px-3.5 pt-1.5 pb-1 font-medium text-[12px] text-fg-3">{g.label}</h4>
            {g.items.map((d) => <DoneRow key={d.id} done={d} today={g.day === dayStart(now)} />)}
          </div>
        ))}
        {all.length > shown && (
          <div className="p-1.5">
            <Button size="xs" variant="ghost" className="h-7 w-full rounded-[6px] text-fg-2" onClick={() => setShown(shown + MORE)}>
              Show more
            </Button>
          </div>
        )}
      </Group>
    </div>
  );
}
