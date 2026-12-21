/* A turn's run trace (spec 16), opened from its footer: how long it took,
   what it spent, and each step on a timeline. Main keeps the record; this
   only reads it. The failing step starts open, since that is why anyone
   opens a trace. */
import { useEffect, useState } from 'react';
import { ChevronRightIcon } from 'lucide-react';

import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { usePaneCover } from '../shell/Shell';

const secs = (ms) => (ms >= 10_000 ? `${Math.round(ms / 1000)}s` : `${(Math.max(0, ms) / 1000).toFixed(1)}s`);
const count = (n) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n.toLocaleString());

export function RunTraceButton({ id }) {
  const [open, setOpen] = useState(false);
  if (!id) return null;
  return (
    <>
      <button
        type="button"
        data-trace-button={id}
        onClick={() => setOpen(true)}
        className="ml-2 cursor-pointer rounded px-1 text-fg-3 underline-offset-2 hover:text-fg-2 hover:underline">
        Trace
      </button>
      {open && <RunTraceDialog id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function RunTraceDialog({ id, onClose }) {
  const [trace, setTrace] = useState(undefined);
  usePaneCover(true);
  useEffect(() => {
    let live = true;
    window.conn.agent.trace(id).then((t) => { if (live) setTrace(t || null); }, () => live && setTrace(null));
    return () => { live = false; };
  }, [id]);
  const total = trace ? trace.ended - trace.started : 0;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent data-slot="run-trace" className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Trace</DialogTitle>
          <DialogDescription>
            {trace === undefined ? 'Reading the trace…'
              : !trace ? 'This turn left no trace.'
                : [
                  `${secs(total)}`,
                  trace.model,
                  `${count(trace.tokens.in)} in · ${count(trace.tokens.out)} out · ${count(trace.tokens.cache)} cached`,
                  `${trace.steps.filter((s) => s.kind === 'tool').length} tool calls`,
                ].filter(Boolean).join(' · ')}
          </DialogDescription>
        </DialogHeader>
        {trace && (
          <ol data-slot="run-trace-steps" className="flex max-h-[60vh] flex-col gap-0.5 overflow-auto">
            {trace.steps.length
              ? trace.steps.map((step, i) => <Step key={i} step={step} start={trace.started} total={total} />)
              : <li className="text-[13px] text-fg-3">No steps: the turn ended before anything ran.</li>}
          </ol>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Step({ step, start, total }) {
  const failed = step.ok === false;
  const [open, setOpen] = useState(failed);
  const ms = step.ended - step.started;
  const left = total > 0 ? ((step.started - start) / total) * 100 : 0;
  const width = total > 0 ? Math.max(1, (ms / total) * 100) : 100;
  const more = step.detail || (step.summary && step.summary.length > 60);
  return (
    <li data-trace-step={step.kind} data-trace-failed={failed || undefined} data-trace-open={open || undefined}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="grid w-full cursor-pointer grid-cols-[12px_minmax(0,9rem)_1fr_3.5rem] items-center gap-2 rounded px-1 py-1 text-left text-[13px] hover:bg-hover">
        <ChevronRightIcon className={cn('size-3 text-fg-3 transition-transform', open && 'rotate-90', !more && 'invisible')} />
        <span className={cn('truncate font-mono text-[12px]', failed ? 'text-failed' : 'text-fg-2')}>{step.kind === 'tool' ? step.name : step.kind === 'error' ? `error · ${step.name}` : 'reply'}</span>
        <span className="relative h-2 rounded-full bg-raised" aria-hidden="true">
          <span
            className={cn('absolute inset-y-0 rounded-full', failed ? 'bg-failed' : step.kind === 'text' ? 'bg-fg-3/40' : 'bg-fg-2/60')}
            style={{ left: `${Math.min(99, left)}%`, width: `${Math.min(100 - Math.min(99, left), width)}%` }} />
        </span>
        <span className="text-right font-mono text-[11px] text-fg-3">{secs(ms)}</span>
      </button>
      {open && (
        <div className="ml-6 flex flex-col gap-1 pb-1.5 text-[12px]">
          {step.summary && <div className="break-words text-fg-2">{step.summary}</div>}
          {step.detail && <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md bg-raised px-2 py-1 font-mono text-[11px] text-failed">{step.detail}</pre>}
        </div>
      )}
      {!open && step.summary && <div className="ml-6 truncate text-[12px] text-fg-3">{step.summary}</div>}
    </li>
  );
}
