/* Whether to trust the open folder, as two answers side by side: what each
   one turns on or leaves off, by the names of what is in the folder. Shutting
   it any other way is the careful answer. */
import { useEffect, useState } from 'react';
import { CheckIcon, ChevronRightIcon, ShieldAlertIcon, ShieldCheckIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { focusDialog } from '../shell/modal-store';
import { keepRestricted, trustFolder, trustModal, useTrust } from '../shell/trust-store';
import { settingsModal } from './settings-page';

const nameOf = (dir) => String(dir).split(/[/\\]/).filter(Boolean).pop() || dir;
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// What each kind of thing (main/folder-trust.js names them) does, for someone
// who has never heard of it.
const MEANS = [
  [/hook/i, 'Commands that run by themselves'],
  [/MCP server/i, 'Programs the agent can use'],
  [/permission rule/i, 'Actions allowed without asking you'],
  [/environment variable/i, 'Settings the agent starts with'],
  [/helper command/i, 'A command that runs by itself'],
  [/plugin/i, 'Add-ons for the agent'],
  [/skill/i, 'Instructions the agent can follow'],
  [/git remote/i, 'A push there runs its hooks'],
];
const meaning = (item) => MEANS.find(([kind]) => kind.test(item))?.[1];

function Point({ on, note, children }) {
  const Icon = on ? CheckIcon : XIcon;
  return (
    <li className="flex items-start gap-2 text-[13.5px] leading-snug">
      <Icon aria-hidden="true" className={cn('mt-1 size-3.5 shrink-0', on ? 'text-working' : 'text-failed')} />
      <span className="min-w-0 break-words">
        {children}
        {note && <span className="block text-[12.5px] text-fg-3">{note}</span>}
      </span>
    </li>
  );
}

function Answer({ icon: Icon, tone, title, note, now, slot, points, children }) {
  return (
    <section data-slot={slot} aria-label={title} className={cn('flex min-w-0 flex-col rounded-[12px] border bg-sheet p-4', now ? 'border-needs/60' : 'border-line-2')}>
      <h3 className="flex items-center gap-2 font-medium text-[15px]">
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', tone)} />
        {title}
        {now && <span className="ml-auto rounded-full bg-needs/12 px-2 py-0.5 text-[11px] text-needs">Now</span>}
      </h3>
      <p className="mt-1 mb-3 text-[13px] text-fg-2">{note}</p>
      <ul className="mb-4 flex flex-col gap-2">{points}</ul>
      <div className="mt-auto flex flex-col gap-3">{children}</div>
    </section>
  );
}

function Exactly({ groups }) {
  const [open, setOpen] = useState(false);
  if (!groups?.length) return null;
  return (
    <div data-slot="trust-exactly">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex cursor-pointer items-center gap-1 text-[13px] text-fg-2 hover:text-fg">
        <ChevronRightIcon aria-hidden="true" className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
        See exactly what is in this folder
      </button>
      {open && (
        <div className="mt-2 flex max-h-44 flex-col gap-3 overflow-y-auto rounded-[10px] border border-line bg-raised px-3 py-2.5">
          {groups.map((g) => (
            <div key={g.label}>
              <div className="mb-0.5 font-medium text-[12px] text-fg-3">{g.label}</div>
              {g.lines.map((l) => <div key={l} className="break-all font-mono text-[12px] text-fg-2 leading-relaxed">{l}</div>)}
              {g.more > 0 && <div className="text-[12px] text-fg-3">and {g.more} more</div>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TrustDialog() {
  const open = trustModal.use() !== null;
  const notice = useTrust();
  const [parent, setParent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setParent(false); setError(''); setBusy(false); }, [open, notice?.dir]);
  if (!notice) return null;

  const { dir, items, runsAnyway } = notice;
  const trust = async () => {
    setBusy(true);
    const why = await trustFolder(parent);
    setBusy(false);
    if (why) setError(why);
  };
  return (
    <Dialog open={open} onOpenChange={(on) => { if (!on) keepRestricted(); }}>
      <DialogContent data-trust-dialog onOpenAutoFocus={focusDialog} className="max-h-[calc(100vh-3rem)] gap-4 overflow-y-auto sm:max-w-[720px]">
        <div className="pr-8">
          <DialogTitle className="text-[19px] leading-tight">Do you trust the files in {nameOf(dir)}?</DialogTitle>
          <DialogDescription className="mt-1.5 text-[13.5px] text-fg-2">
            Some of what is in it can run on your computer. Trust it only if you know who made it.
          </DialogDescription>
          <p className="mt-1 break-all font-mono text-[12px] text-fg-3">{dir}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Answer
            slot="trust-yes" icon={ShieldCheckIcon} tone="text-working" title="Trusted"
            note="You know who made these files. These turn on:"
            points={[
              ...items.map((i) => <Point key={i} on note={meaning(i)}>{upper(i)}</Point>),
              ...(runsAnyway ? [<Point key="runs" on>{runsAnyway} can start here</Point>] : []),
            ]}>
            {notice.parent && (
              <label className="flex cursor-pointer items-start gap-2 text-[13px] text-fg-2" title={notice.parent}>
                <Checkbox className="mt-0.5" checked={parent} onCheckedChange={(v) => setParent(v === true)} />
                <span className="min-w-0 break-words">Also trust every folder in {nameOf(notice.parent)}</span>
              </label>
            )}
            <Button onClick={trust} disabled={busy}>Trust folder</Button>
          </Answer>
          <Answer
            slot="trust-no" icon={ShieldAlertIcon} tone="text-needs" title="Restricted" now
            note="For code from someone else. These stay off:"
            points={[
              ...items.map((i) => <Point key={i}>{upper(i)}</Point>),
              runsAnyway
                ? <Point key="runs">{runsAnyway} does not start here. Other agents do.</Point>
                : <Point key="works" on>Chats and edits still work, and ask as usual</Point>,
            ]}>
            <Button variant="outline" onClick={keepRestricted} disabled={busy}>Keep restricted</Button>
          </Answer>
        </div>

        {error && <p role="alert" className="text-[13px] text-failed">Could not trust this folder. {error}</p>}
        <Exactly groups={notice.exactly} />
        <p className="text-[12.5px] text-fg-3">
          You can change this any time:{' '}
          <button type="button" className="cursor-pointer text-fg-2 underline underline-offset-2 hover:text-fg" onClick={() => { keepRestricted(); settingsModal.open('permissions'); }}>trusted folders</button>
          {' '}are in Settings.
        </p>
      </DialogContent>
    </Dialog>
  );
}
