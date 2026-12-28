/* A teammate's watchers, in its editor (docs/plans/teammates/specs/14-watchers.md
   section 6): sources Conn checks itself and wakes the teammate on. Each
   is a row in the routine panel's bordered list, with a switch, Check now,
   Edit and Delete; Add watcher and Edit open the same small form in place.

   The editor is a <form>, so nothing here is one: the buttons are
   type="button" and Enter in a field does not save the teammate. Saving is
   main's (watchers.js), which runs shared/watcher.js's problems() again and
   has the last word. */
import { useCallback, useEffect, useState } from 'react';
import { CheckIcon, CopyIcon, FolderIcon, PlusIcon, RefreshCwIcon, SendIcon, Trash2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { KINDS, KIND_IDS, LIMITS, problems } from '../../../shared/watcher.js';
import { when } from '../../../shared/routine.js';
import { openRun } from '../shell/team-jump';
import { closeEditor } from '../shell/teammates-store.js';

const api = () => window.conn?.watchers;

function blankForm(kind = 'folder') {
  return { name: '', kind, path: '', ref: '', url: '', selector: '', secret: null, outside: true, every: String(KINDS[kind].every), prompt: '', chat: 'keep' };
}

function formOf(w) {
  const s = w.source;
  return { name: w.name, kind: s.kind, path: s.path || '', ref: s.kind === 'git' ? s.ref : '', url: s.url || '', selector: s.selector || '', secret: w.hook?.secret ? null : '', outside: !!s.outside, every: String(w.every), prompt: w.prompt, chat: w.chat?.kind === 'new' ? 'new' : 'keep' };
}

function inputOf(form) {
  const k = KINDS[form.kind];
  const source = { kind: form.kind };
  // A secret that was not touched is left out, and main keeps the one it has.
  if (k.push) Object.assign(source, { outside: form.outside, ...(form.secret !== null && { secret: form.secret.trim() }) });
  else for (const f of k.fields) if (form[f].trim()) source[f] = form[f].trim();
  return { name: form.name, source, every: Number(form.every), prompt: form.prompt, chat: { kind: form.chat } };
}

// What a row says under its source: the error, else the last change, else the last check.
function status(w, mateName) {
  const s = w.state;
  if (w.hook) return hookStatus(w, mateName);
  if (!s?.checked) return { text: w.paused ? 'Off' : 'Not checked yet' };
  if (s.error) return { text: `Could not check: ${s.error}`, failed: true };
  if (s.held) return { text: `Changed again while ${mateName} was on the last change. Wakes ${mateName} once that turn ends.`, wake: s.wake?.chat ? s.wake : null };
  if (s.wake?.error) return { text: `Changed ${when(s.changed, { short: true })}, but ${mateName} could not be woken: ${s.wake.error}`, failed: true };
  if (s.changed) return { text: `Changed ${when(s.changed, { short: true })}, woke ${mateName}${s.running ? ', still working on it' : ''}`, wake: s.wake?.chat ? s.wake : null };
  return { text: `Checked ${when(s.checked, { short: true })}, no change since it started` };
}

/* A webhook's: what is wrong with the way in, else how its last event went. */
function hookStatus(w, mateName) {
  const { events = [], refused, trouble } = w.hook;
  const s = w.state;
  const [last] = events;
  if (w.paused) return { text: 'Off. Anything sent to it now is refused.' };
  if (trouble) return { text: trouble, failed: true };
  if (refused && refused > (last?.at || 0)) return { text: `Refused one ${when(refused, { short: true })}: its signature did not match the secret.`, failed: true };
  if (!last) return { text: 'Nothing has been sent to it yet' };
  const waiting = events.filter((e) => e.waiting).length;
  if (waiting && s?.wake?.error) return { text: `${mateName} could not be woken: ${s.wake.error} Conn tries again.`, failed: true };
  if (waiting && s?.held) return { text: `${waiting === 1 ? 'One event waits' : `${waiting} events wait`} until ${mateName} is done with the last one.`, wake: s.wake?.chat ? s.wake : null };
  return { text: '', wake: s?.wake?.chat ? s.wake : null };
}

const eventStatus = (e, mateName) => `${e.waiting ? 'waiting' : `woke ${mateName}`}${e.again ? `, sent ${e.again + 1} times` : ''}`;

function HookAddress({ hook }) {
  const [copied, setCopied] = useState(false);
  if (!hook.address) return null;
  return (
    <div className="flex items-center gap-1">
      <code data-slot="hook-address" className="min-w-0 flex-1 truncate rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-fg-2" title={hook.address}>{hook.address}</code>
      <Button
        type="button"
        size="xs"
        variant="ghost"
        data-action="copy-hook"
        onClick={() => navigator.clipboard.writeText(hook.address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, () => {})}>
        {copied ? <CheckIcon /> : <CopyIcon />}
        {copied ? 'Copied' : 'Copy address'}
      </Button>
    </div>
  );
}

function WatcherForm({ mate, source, others, onDone }) {
  const [form, setForm] = useState(() => (source ? formOf(source) : blankForm()));
  const [tried, setTried] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (k) => (v) => setForm((f) => (k === 'kind' && !source ? { ...blankForm(v), name: f.name, prompt: f.prompt } : { ...f, [k]: v }));
  const k = KINDS[form.kind];
  const wrong = tried ? problems({ ...inputOf(form), id: source?.id, teammate: mate.id }, others) : [];

  const save = async () => {
    setTried(true);
    const input = inputOf(form);
    if (problems({ ...input, id: source?.id, teammate: mate.id }, others).length) return;
    setSaving(true);
    const res = await (source ? api().update(source.id, input) : api().create({ ...input, teammate: mate.id })).catch((e) => ({ error: e.message }));
    setSaving(false);
    if (res?.error) { setError(res.error); return; }
    onDone();
  };
  const noEnter = (e) => { if (e.key === 'Enter') e.preventDefault(); };
  const pick = async () => {
    const dir = await window.conn.teammates.pickFolder(form.path || undefined).catch(() => null);
    if (dir) set('path')(dir);
  };

  return (
    <div data-slot="watcher-form" className="flex flex-col gap-3 rounded-[10px] border border-line p-3">
      <div className="flex gap-2">
        <Field className="w-40 shrink-0 gap-1.5">
          <FieldLabel htmlFor="watcher-kind">Watch</FieldLabel>
          <Select value={form.kind} onValueChange={set('kind')} disabled={!!source}>
            <SelectTrigger id="watcher-kind" data-slot="watcher-kind" size="sm" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {KIND_IDS.map((id) => <SelectItem key={id} value={id}>{KINDS[id].label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        <Field className="min-w-0 flex-1 gap-1.5">
          <FieldLabel htmlFor="watcher-name">Name</FieldLabel>
          <Input id="watcher-name" value={form.name} placeholder={k.push ? 'Shop pushes' : 'Inbox folder'} maxLength={LIMITS.name} className="h-8 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('name')(e.target.value)} />
        </Field>
      </div>
      {k.fields.includes('path') && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor="watcher-path">{form.kind === 'git' ? 'Repository folder' : form.kind === 'file' ? 'File' : 'Folder'}</FieldLabel>
          <div className="flex gap-2">
            <Input id="watcher-path" value={form.path} placeholder={form.kind === 'file' ? '~/notes/todo.md' : '~/Downloads'} className="h-8 flex-1 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('path')(e.target.value)} />
            {form.kind !== 'file' && (
              <Button type="button" variant="outline" size="sm" onClick={pick}><FolderIcon />Choose</Button>
            )}
          </div>
        </Field>
      )}
      {k.fields.includes('ref') && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor="watcher-ref">Branch, tag or ref</FieldLabel>
          <Input id="watcher-ref" value={form.ref} placeholder="HEAD" className="h-8 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('ref')(e.target.value)} />
          <p className="text-[12px] text-fg-3">Conn does not fetch. A remote branch moves when something else fetches it.</p>
        </Field>
      )}
      {k.fields.includes('url') && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor="watcher-url">Address</FieldLabel>
          <Input id="watcher-url" value={form.url} placeholder={form.kind === 'feed' ? 'https://example.com/feed.xml' : 'https://example.com/pricing'} className="h-8 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('url')(e.target.value)} />
        </Field>
      )}
      {k.fields.includes('selector') && (
        <Field className="gap-1.5">
          <FieldLabel htmlFor="watcher-selector">Only this part (optional)</FieldLabel>
          <Input id="watcher-selector" value={form.selector} placeholder="#main .price" className="h-8 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('selector')(e.target.value)} />
        </Field>
      )}
      {k.push && (
        <>
          <p className="text-[12px] text-fg-3">
            {source ? 'Give its address to the other service.' : 'Conn makes an address when you add it. Give that to the other service, such as a GitHub repository under Settings, Webhooks.'} Keep it private: anyone who has it can wake {mate.name}.
          </p>
          <Field orientation="horizontal" className="items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-0.5">
              <FieldLabel htmlFor="watcher-outside">Reachable from the internet</FieldLabel>
              <p className="text-[12px] text-fg-3">{form.outside ? 'Events come through the Conn server, which passes each one on and keeps none. While Conn is closed the sender is told so.' : 'Only programs on this computer can send to it.'}</p>
            </div>
            <Switch id="watcher-outside" data-slot="watcher-outside" checked={form.outside} onCheckedChange={set('outside')} />
          </Field>
          <Field className="gap-1.5">
            <FieldLabel htmlFor="watcher-secret">Signing secret (optional)</FieldLabel>
            <Input id="watcher-secret" type="password" autoComplete="off" value={form.secret ?? ''} placeholder={source?.hook?.secret ? 'Set. Type to replace it' : 'The Secret in GitHub\'s webhook form'} className="h-8 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('secret')(e.target.value)} />
            <p className="text-[12px] text-fg-3">With one, an event that is not signed with it (X-Hub-Signature-256) is refused.</p>
          </Field>
        </>
      )}
      {!k.push && <Field className="gap-1.5">
        <FieldLabel htmlFor="watcher-every">Check every</FieldLabel>
        <div className="flex items-center gap-2">
          <Input id="watcher-every" type="number" min={k.minEvery} value={form.every} className="h-8 w-24 text-[13px]" onKeyDown={noEnter} onChange={(e) => set('every')(e.target.value)} />
          <span className="text-[12px] text-fg-3">minutes, {k.minEvery === 1 ? 'every minute' : `every ${k.minEvery} minutes`} at most</span>
        </div>
      </Field>}
      <Field className="gap-1.5">
        <FieldLabel htmlFor="watcher-prompt">{k.push ? 'When something arrives' : 'When it changes'}</FieldLabel>
        <Textarea id="watcher-prompt" value={form.prompt} rows={3} placeholder={k.push ? 'Read what was pushed and tell me if anything looks risky.' : 'Sort the new files into folders and tell me what came in.'} className="resize-none text-[13px]" onChange={(e) => set('prompt')(e.target.value)} />
      </Field>
      <Field className="gap-1.5">
        <FieldLabel>Each wake</FieldLabel>
        <ToggleGroup type="single" variant="outline" size="sm" value={form.chat} className="w-fit" aria-label="Each wake" data-slot="watcher-chat" onValueChange={(v) => { if (v) set('chat')(v); }}>
          <ToggleGroupItem value="keep" className="px-2.5 text-[12px]">Keep one chat</ToggleGroupItem>
          <ToggleGroupItem value="new" className="px-2.5 text-[12px]">New chat each time</ToggleGroupItem>
        </ToggleGroup>
      </Field>
      {(wrong[0] || error) && <FieldError data-slot="watcher-error" className="text-[12px]">{`Not saved: ${wrong[0] || error}`}</FieldError>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={onDone}>Cancel</Button>
        <Button type="button" size="sm" disabled={saving} data-action="save-watcher" onClick={save}>{source ? 'Save watcher' : 'Add watcher'}</Button>
      </div>
    </div>
  );
}

export function WatcherSection({ mate }) {
  const [list, setList] = useState(null);
  const [editing, setEditing] = useState(null); // null, 'new' or a watcher id
  const [checking, setChecking] = useState(null);

  const load = useCallback(() => {
    api()?.list({ teammate: mate.id }).then((res) => setList(res?.watchers || [])).catch(() => setList([]));
  }, [mate.id]);
  useEffect(() => {
    load();
    return api()?.onChanged?.(load) ?? undefined;
  }, [load]);

  const checkNow = async (id) => {
    setChecking(id);
    await api().checkNow(id).catch(() => null);
    setChecking(null);
    load();
  };
  // The wake's chat, at its Watcher line (openRun finds it by the run id).
  const open = (wake) => { closeEditor(); openRun({ id: wake.id, chat: wake.chat, teammate: mate.id, name: mate.name }); };

  return (
    <section data-slot="teammate-watchers" aria-labelledby="teammate-watchers-title" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span id="teammate-watchers-title" className="font-medium text-sm">Watchers</span>
          <p className="text-muted-foreground text-[12px]">Conn checks these itself, at no usage cost, and wakes {mate.name} when one changes. A webhook waits for another service to send to it.</p>
        </div>
        {editing !== 'new' && (
          <Button type="button" variant="outline" size="sm" data-action="add-watcher" onClick={() => setEditing('new')}><PlusIcon />Add watcher</Button>
        )}
      </div>
      {editing === 'new' && <WatcherForm mate={mate} others={list || []} onDone={() => { setEditing(null); load(); }} />}
      {list?.length > 0 && (
        <div data-slot="watcher-list" className="divide-y divide-line rounded-[10px] border border-line">
          {list.map((w) => (editing === w.id
            ? <div key={w.id} className="p-2"><WatcherForm mate={mate} source={w} others={list} onDone={() => { setEditing(null); load(); }} /></div>
            : <WatcherRow key={w.id} w={w} mate={mate} checking={checking === w.id} onCheck={() => checkNow(w.id)} onEdit={() => setEditing(w.id)} onOpen={open} onChanged={load} />))}
        </div>
      )}
    </section>
  );
}

function WatcherRow({ w, mate, checking, onCheck, onEdit, onOpen, onChanged }) {
  const st = status(w, mate.name);
  return (
    <div data-watcher={w.id} data-paused={w.paused || undefined} className="flex flex-col gap-1.5 p-3">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate font-medium text-[13px]">{w.name}</span>
        <Switch
          aria-label={`${w.name} on`}
          checked={!w.paused}
          onCheckedChange={async (on) => { await api().update(w.id, { paused: !on }).catch(() => null); onChanged(); }} />
      </div>
      <p className="break-words text-xs text-fg-2">{w.sentence}</p>
      {w.hook && !w.paused && <HookAddress hook={w.hook} />}
      {st.text && <p data-slot="watcher-status" className={cn('break-words text-xs', st.failed ? 'text-failed' : 'text-fg-3')}>{st.text}</p>}
      {w.hook?.events?.length > 0 && (
        <ul data-slot="hook-events" className="flex flex-col gap-0.5 text-xs text-fg-3">
          {w.hook.events.map((e) => <li key={`${e.id} ${e.at}`} className="flex justify-between gap-3"><span className="min-w-0 truncate">{e.words}, {eventStatus(e, mate.name)}</span><span className="shrink-0 tabular-nums">{when(e.at, { short: true })}</span></li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <Button type="button" size="xs" variant="ghost" disabled={checking || (!!w.hook && w.paused)} data-action="check-watcher" onClick={onCheck}>
          {w.hook ? <SendIcon /> : <RefreshCwIcon className={cn(checking && 'animate-spin')} />}
          {w.hook ? 'Send a test' : checking ? 'Checking' : 'Check now'}
        </Button>
        <Button type="button" size="xs" variant="ghost" onClick={onEdit}>Edit</Button>
        {st.wake && <Button type="button" size="xs" variant="ghost" onClick={() => onOpen(st.wake)}>Open chat</Button>}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={`Delete ${w.name}`}
          className="ml-auto text-failed hover:text-failed"
          onClick={async () => { await api().remove(w.id).catch(() => null); onChanged(); }}>
          <Trash2Icon />
        </Button>
      </div>
    </div>
  );
}
