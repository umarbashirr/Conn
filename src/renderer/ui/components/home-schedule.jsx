/* Home's schedule: the seven days from today, a mark for each run in its
   teammate's colour, over what comes next. Picking a day lists that day's
   runs instead; picking it again goes back to what comes next. */
import { useState } from 'react';
import { PlayIcon, PlusIcon, RepeatIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Group } from '@/components/page';
import { TeammateAvatar, tintStyle } from '@/components/teammate-avatar';
import { comingUp, countdown, dayName, daysAhead } from '@/lib/home';
import { cn } from '@/lib/utils';
import { openRun } from '../shell/team-jump';
import { openRoutineDialog, runNow, skipRun } from '../shell/routines-store.js';
import { teammateById } from '../shell/teammates-store.js';
import { soon, zoneOf } from '../../../shared/routine.js';
import { StateChip } from './routine-run-status';

const MARKS = 4;

function DayMark({ entry }) {
  const state = entry.run?.state;
  const hollow = entry.skipped || state === 'missed' || state === 'stopped';
  return (
    <span
      style={tintStyle(teammateById(entry.teammate))}
      className={cn('size-1.5 rounded-full', state === 'failed' ? 'bg-failed' : hollow ? 'border border-fg-3' : 'bg-tm')} />
  );
}

function Days({ days, now, picked, onPick }) {
  return (
    <div data-slot="home-days" className="grid grid-cols-7 gap-0.5 p-1.5">
      {days.map((d) => {
        const date = new Date(d.start);
        const today = dayName(d.start, now) === 'Today';
        const on = picked === d.start;
        return (
          <button
            key={d.start}
            type="button"
            aria-pressed={on}
            aria-label={`${dayName(d.start, now)}, ${d.runs.length} ${d.runs.length === 1 ? 'run' : 'runs'}`}
            data-home-day={d.start}
            onClick={() => onPick(on ? null : d.start)}
            className={cn(
              'flex min-w-0 flex-col items-center gap-0.5 rounded-[8px] py-2 transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
              on && 'bg-hover',
            )}>
            <span className={cn('text-[12px]', today ? 'text-fg' : 'text-fg-3')}>{date.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
            <span className={cn('text-[15px] tabular-nums', today ? 'font-semibold text-fg' : 'text-fg-2')}>{date.getDate()}</span>
            <span className="flex h-2 items-center gap-0.5" aria-hidden>
              {d.runs.slice(0, MARKS).map((r) => <DayMark key={`${r.routine}@${r.at}`} entry={r} />)}
              {d.runs.length > MARKS && <span className="text-[12px] text-fg-3 leading-none">+</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RunRow({ entry: u, data }) {
  const r = data.routines.find((x) => x.id === u.routine);
  const t = teammateById(u.teammate);
  const taken = u.run && u.run.state !== 'skipped' ? u.run : null;
  return (
    <div
      data-slot="home-upcoming-run"
      data-routine={u.routine}
      data-at={u.at}
      className="group/run flex min-w-0 items-center gap-2.5 px-3.5 py-2">
      {t ? <TeammateAvatar teammate={t} size={24} /> : <RepeatIcon className="size-4 shrink-0 text-fg-3" />}
      <div className="flex min-w-0 flex-1 flex-col">
        <span title={u.name} className={cn('truncate text-[13px]', u.skipped && 'text-fg-3 line-through')}>{u.name}</span>
        <span className="truncate text-[12px] text-fg-3 tabular-nums">
          {soon(u.at, data.now, { zone: zoneOf(r?.schedule?.timezone) })}
          {!taken && ` · ${u.skipped ? 'skipped' : countdown(u.at, data.now)}`}
        </span>
      </div>
      {taken ? (
        <>
          <StateChip state={taken.state} />
          {(taken.chat || taken.session) && (
            <Button size="xs" variant="ghost" className="rounded-full px-2 text-fg-2" onClick={() => openRun(taken)}>Open</Button>
          )}
        </>
      ) : (
        <>
          <Button size="xs" variant="ghost" className="rounded-full px-2 text-fg-2" title={`Run ${u.name} now`} onClick={() => runNow(u.routine)}>
            <PlayIcon />
            Run now
          </Button>
          {!u.run && (
            <Button
              size="xs"
              variant="ghost"
              className="rounded-full px-2 text-fg-2"
              title={u.skipped ? 'Run it at its time after all' : 'Skip this run only'}
              onClick={() => skipRun(u.routine, u.at, !!u.skipped)}>
              {u.skipped ? 'Don\'t skip' : 'Skip'}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

export function HomeSchedule({ data }) {
  const [picked, setPicked] = useState(null);
  const days = daysAhead(data);
  // A day picked before midnight may have gone by.
  const day = days.find((d) => d.start === picked) || null;
  const runs = day ? day.runs : comingUp(data, 5);
  const any = (data?.routines || []).length > 0;
  return (
    <div data-slot="home-coming-up" className="min-w-0">
      <Group
        label="Coming up"
        action={(
          <Button size="xs" variant="ghost" className="h-6 rounded-full px-2 text-fg-2" onClick={() => window.connChat?.schedule?.(true)}>
            Schedule
          </Button>
        )}>
        {!data ? (
          <p className="px-3.5 py-3 text-[13px] text-fg-3">Loading…</p>
        ) : !any ? (
          <div className="flex flex-col items-start gap-2.5 px-3.5 py-3">
            <p className="text-[13px] text-fg-3">No routines yet. A routine has a teammate do something at set times.</p>
            <Button size="xs" variant="outline" className="rounded-full px-3" onClick={() => openRoutineDialog({})}>
              <PlusIcon />
              New routine
            </Button>
          </div>
        ) : (
          <>
            <Days days={days} now={data.now} picked={day?.start ?? null} onPick={setPicked} />
            {runs.map((u) => <RunRow key={`${u.routine}@${u.at}`} entry={u} data={data} />)}
            {!runs.length && (
              <p className="px-3.5 py-3 text-[13px] text-fg-3">
                {day ? `Nothing runs on ${dayName(day.start, data.now).replace(/^To/, 'to')}.`.replace('on to', 'to') : 'No routine is on.'}
              </p>
            )}
          </>
        )}
      </Group>
    </div>
  );
}
