/* The one shape every line of an agent's working takes: a tool call, a
   thought, a plan, a subagent, a folded run. The icon stands on the answer's
   own left edge, the words start 22px in, and what a line opens onto starts
   under its words. The hover tint reaches past the edge on both sides, so the
   column stays straight and the target stays roomy. The chevron trails the
   words and shows on hover or while open. */
import { ChevronRightIcon } from 'lucide-react';

import { cn } from '@/lib/utils';

export const WORK_ROW = 'group/work -mx-1.5 flex h-7 w-[calc(100%+12px)] min-w-0 items-center justify-start gap-2 rounded-md px-1.5 has-[>svg]:px-1.5 text-left font-normal text-[13px]';
export const WORK_ICON = 'size-3.5 shrink-0 text-fg-3';
export const WORK_BODY = 'mt-0.5 mb-2 ml-[22px]';
// Rows inside a row: a hairline under the icon, their icons under its words.
export const WORK_NEST = 'ml-[7px] flex flex-col gap-px border-line border-l pl-[15px]';
export const WORK_CLOCK = 'shrink-0 text-[12px] tabular-nums text-fg-3/70';

export function WorkChevron({ open }) {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      className={cn(
        '-ml-1 size-3.5 shrink-0 text-fg-3 transition-[transform,opacity] duration-(--dur-fast) motion-reduce:transition-none',
        open ? 'rotate-90' : 'opacity-0 group-hover/work:opacity-100 group-focus-visible/work:opacity-100',
      )} />
  );
}
