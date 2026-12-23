import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { CircleCheckIcon, CircleDotIcon, CircleIcon, ListChecksIcon } from 'lucide-react';

import { MessageResponse } from '@/components/ai-elements/message';
import { Fold } from '@/components/fold';
import { Button } from '@/components/ui/button';
import { WORK_BODY, WORK_ICON, WORK_ROW, WorkChevron } from '@/components/work-row';
import { planComplete, planDone } from '@/lib/plan';
import { cn } from '@/lib/utils';
import { sessionFits, sessionFloatOpen, subscribeSessionFloat } from '../shell/session-float';

// Session details list the plan too, so while that column is up beside the
// chat this row is its header alone, naming the step under way.
const besideDetails = () => sessionFits() && sessionFloatOpen();

const MARK = {
  completed: CircleCheckIcon,
  in_progress: CircleDotIcon,
  pending: CircleIcon,
};

function Entry({ entry }) {
  const { status } = entry;
  const Icon = MARK[status];
  const done = status === 'completed';
  const doing = status === 'in_progress';
  return (
    <li data-plan-status={status} className="flex min-w-0 items-start gap-2 py-0.5">
      <Icon className={cn('mt-[3px] size-3.5 shrink-0', doing ? 'text-working' : 'text-fg-3')} />
      <span
        className={cn(
          'min-w-0 break-words text-[13px]',
          doing ? 'text-fg' : done ? 'text-fg-3' : 'text-fg-2',
          done && 'line-through',
        )}>
        {doing && entry.activeForm ? entry.activeForm : entry.content}
      </span>
    </li>
  );
}

export function PlanRow({ item }) {
  const { entries, explanation } = item;
  const complete = planComplete(entries);
  const beside = useSyncExternalStore(subscribeSessionFloat, besideDetails, besideDetails);
  const want = !complete && !beside;
  const [open, setOpen] = useState(want);
  const doing = entries.find((e) => e.status === 'in_progress');
  // A finished plan folds to its header. Follow that until the reader toggles.
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setOpen(want); }, [want]);

  return (
    <div data-plan-row>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => { touched.current = true; setOpen((v) => !v); }}
        className={WORK_ROW}>
        <ListChecksIcon className={WORK_ICON} />
        <span className="shrink-0 text-fg-2">Plan</span>
        <span className="min-w-0 truncate text-fg-3">
          {planDone(entries)} of {entries.length} done
          {!open && doing && <> · {doing.activeForm || doing.content}</>}
        </span>
        <WorkChevron open={open} />
      </Button>
      <Fold open={open} className={WORK_BODY}>
        {explanation && (
          <MessageResponse className="mb-1 text-[13px] text-muted-foreground">{explanation}</MessageResponse>
        )}
        <ul className="flex min-w-0 flex-col">
          {entries.map((entry, i) => <Entry key={i} entry={entry} />)}
        </ul>
      </Fold>
    </div>
  );
}
