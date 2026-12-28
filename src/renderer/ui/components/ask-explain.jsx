/* What a request will do, in plain words, on every card that asks for a yes
   (shared/explain-ask.js). Conn's own lines come first, the serious ones
   marked; then the agent's words, as the agent's; then why the mode stopped
   it. One drawing, so the chat, Home and the Conn bar say it alike. */
import { useState } from 'react';
import { CircleHelpIcon, TriangleAlertIcon } from 'lucide-react';

import { KINDS } from '../../../shared/explain-say.js';
import { cn } from '@/lib/utils';

// More steps than this start folded, with every marked one still showing.
const MOST = 5;

function Line({ line, alone }) {
  const serious = line.kinds.filter((k) => KINDS[k]);
  const unknown = !serious.length && line.kinds.includes('unknown');
  const Icon = serious.length ? TriangleAlertIcon : unknown ? CircleHelpIcon : null;
  const label = serious.map((k) => KINDS[k]).join(', ') || (unknown ? 'Conn cannot tell' : '');
  return (
    <li data-explain-line={line.kinds.join(' ')} className="flex gap-2">
      {Icon ? <Icon role="img" aria-label={label} className={cn('mt-[0.2em] size-3.5 shrink-0', serious.length ? 'text-needs' : 'text-fg-3')} />
        : !alone && <span aria-hidden="true" className="mt-[0.6em] mr-[5px] ml-[5px] size-1 shrink-0 rounded-full bg-fg-3" />}
      <span className="min-w-0 [overflow-wrap:anywhere]">{line.text}</span>
    </li>
  );
}

export function AskExplain({ explain, name, className }) {
  const [all, setAll] = useState(false);
  if (!explain?.lines?.length) return null;
  const { lines, says, by, why } = explain;
  const marked = lines.filter((l) => l.kinds.length);
  const few = lines.length <= MOST ? lines : marked.length ? marked : lines.slice(0, MOST - 1);
  const shown = all ? lines : few;
  return (
    <div data-explain className={cn('mt-1.5 flex flex-col gap-1.5 text-[13px] leading-snug', className)}>
      <ul className="flex max-h-[14lh] flex-col gap-1 overflow-y-auto text-fg">
        {shown.map((l) => <Line key={l.text} line={l} alone={lines.length < 2} />)}
      </ul>
      {few.length < lines.length && (
        <button type="button" data-explain-all aria-expanded={all} onClick={() => setAll((v) => !v)} className="self-start cursor-pointer rounded text-[12px] text-fg-3 hover:text-fg-2">
          {all ? 'Show fewer steps' : `Show all ${lines.length} steps`}
        </button>
      )}
      {says && <div data-explain-says className="text-fg-2 [overflow-wrap:anywhere]">{by || name || 'The agent'} says: “{says}”</div>}
      {why && <div data-explain-why className="text-needs text-xs">{why}</div>}
    </div>
  );
}
