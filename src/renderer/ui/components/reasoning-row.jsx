import { useEffect, useRef, useState } from 'react';
import { BrainIcon } from 'lucide-react';

import { MessageResponse } from '@/components/ai-elements/message';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { Fold } from '@/components/fold';
import { Button } from '@/components/ui/button';
import { WORK_BODY, WORK_CLOCK, WORK_ICON, WORK_ROW, WorkChevron } from '@/components/work-row';
import { clock, useTick } from '@/lib/clock';
import { useLiveText } from '@/lib/live-text';
import { thoughtLabel } from '@/lib/reasoning';
import { cn } from '@/lib/utils';

export function ReasoningRow({ item }) {
  const streaming = !!item.streaming;
  const text = useLiveText(item);
  const [open, setOpen] = useState(streaming);
  const touched = useRef(false);
  useEffect(() => { if (!touched.current) setOpen(streaming); }, [streaming]);
  useTick(streaming);
  const held = streaming ? Date.now() - item.at : 0;

  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        aria-expanded={open}
        onClick={() => { touched.current = true; setOpen((v) => !v); }}
        className={WORK_ROW}>
        <BrainIcon className={WORK_ICON} />
        {streaming
          ? <Shimmer as="span" className="shrink-0">Thinking</Shimmer>
          : <span className="shrink-0 text-fg-2">{thoughtLabel(item)}</span>}
        <WorkChevron open={open} />
        {held >= 2000 && (
          <span className={cn('conn-in ml-auto pl-2', WORK_CLOCK)}>
            {clock(held)}
          </span>
        )}
      </Button>
      <Fold open={open} className={cn(WORK_BODY, 'border-line border-l-2 pl-3')}>
        <MessageResponse
          className={cn('text-[13px] text-fg-2', streaming && 'conn-streaming')}
          isAnimating={streaming}>
          {text}
        </MessageResponse>
      </Fold>
    </div>
  );
}
