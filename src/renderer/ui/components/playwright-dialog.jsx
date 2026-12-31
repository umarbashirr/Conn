/* Save as Playwright test: the browser steps the chat's agent took, as rows to
   keep or leave out, beside the test they make. Everything here is worked out
   from the recorded steps (shared/playwright-spec.js). */
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { rowsOf, specName, specOf } from '../../../shared/playwright-spec.js';
import { toast } from '../../app.js';
import { focusDialog, modalStore } from '../shell/modal-store';

export const playwrightModal = modalStore();

function Row({ row, on, onChange }) {
  if (row.kind === 'skip') {
    return (
      <li className="flex items-start gap-2 py-1 pl-6 text-[13px] text-fg-3">
        <span className="min-w-0 break-words">{row.label}<span className="block text-[12px]">Left out: {row.why}</span></span>
      </li>
    );
  }
  return (
    <li>
      <label className={cn('flex cursor-pointer items-start gap-2 py-1 text-[13px]', on ? 'text-fg' : 'text-fg-3')}>
        <Checkbox className="mt-0.5" checked={on} onCheckedChange={(v) => onChange(v === true)} />
        <span className="min-w-0 break-words">{row.label}</span>
      </label>
    </li>
  );
}

function Editor({ steps, title, project }) {
  // A test drives one page. A chat that used several tabs starts on the last.
  const tabs = useMemo(() => [...new Set(steps.map((s) => s.tab))], [steps]);
  const [tab, setTab] = useState(tabs.at(-1));
  const rows = useMemo(() => rowsOf(steps.filter((s) => s.tab === tab)), [steps, tab]);
  const [changed, setChanged] = useState({});
  const [file, setFile] = useState(() => specName(title));
  const [error, setError] = useState('');
  const isOn = (r) => changed[`${tab}/${r.id}`] ?? r.on;
  const picked = new Set(rows.filter(isOn).map((r) => r.id));
  const text = specOf(rows, { title, picked });
  const none = !rows.some((r) => r.kind !== 'skip' && picked.has(r.id));

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch (e) { return setError(e.message); }
    playwrightModal.close();
    return toast('Copied the test', '');
  };
  const save = async () => {
    const res = await window.conn.chat.saveSpec(project, file.trim(), text).catch((e) => ({ error: e.message }));
    if (res.error) return setError(res.error);
    playwrightModal.close();
    return toast('Saved the test', res.path);
  };

  return (
    <>
      {tabs.length > 1 && (
        <div role="group" aria-label="Browser tab" className="flex flex-wrap gap-1.5">
          {tabs.map((t, i) => (
            <Button key={t} size="sm" variant={t === tab ? 'secondary' : 'ghost'} aria-pressed={t === tab} onClick={() => setTab(t)}>Tab {i + 1}</Button>
          ))}
        </div>
      )}
      <div className="grid min-h-0 gap-4 sm:grid-cols-[2fr_3fr]">
        <ul data-slot="playwright-steps" aria-label="Steps" className="max-h-[50vh] overflow-y-auto">
          {rows.map((r) => <Row key={r.id} row={r} on={isOn(r)} onChange={(v) => setChanged((c) => ({ ...c, [`${tab}/${r.id}`]: v }))} />)}
        </ul>
        <pre data-slot="playwright-spec" className="max-h-[50vh] min-w-0 overflow-auto rounded-[10px] border border-line bg-raised p-3 font-mono text-[12px] leading-relaxed">{text}</pre>
      </div>
      {error && <p role="alert" className="text-[13px] text-failed">{error}</p>}
      <div className="flex items-center gap-2">
        {project && <Input aria-label="File to save the test in" className="font-mono text-[12px]" value={file} onChange={(e) => { setFile(e.target.value); setError(''); }} />}
        <Button variant="outline" className="ml-auto" disabled={none} onClick={copy}>Copy</Button>
        {project && <Button disabled={none || !file.trim()} onClick={save}>Save</Button>}
      </div>
    </>
  );
}

export function PlaywrightDialog() {
  const open = playwrightModal.use();
  return (
    <Dialog open={open !== null} onOpenChange={(on) => { if (!on) playwrightModal.close(); }}>
      <DialogContent data-slot="playwright-dialog" onOpenAutoFocus={focusDialog} className="max-h-[calc(100vh-3rem)] gap-4 overflow-y-auto sm:max-w-[920px]">
        <div className="pr-8">
          <DialogTitle className="text-[18px] leading-tight">Save as Playwright test</DialogTitle>
          <DialogDescription className="mt-1.5 text-[13px] text-fg-2">
            What the agent did in the browser, as a test you can run again. Tick the text it should expect.
          </DialogDescription>
        </div>
        {open && <Editor {...open} />}
      </DialogContent>
    </Dialog>
  );
}
