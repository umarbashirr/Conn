/* A teammate's backup models (spec 16): the models its chat moves to, in
   order, when the one it is on cannot be reached (rate limited, overloaded,
   not signed in, CLI missing). The teammate's own agent and model above stay
   the first entry; this edits the rest of `models`. */
import { ArrowUpIcon, PlusIcon, XIcon } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { providerLabel } from '../shell/teammates-store.js';
import { BACKUPS_MAX } from '../../../shared/teammate.js';

const DEFAULT_MODEL = '__default__';

export function BackupModelsField({ form, set, providers, models }) {
  const backups = (form.models || []).slice(1);
  const put = (list) => set('models')([{ provider: form.provider, model: form.model || '' }, ...list]);
  const edit = (i, patch) => put(backups.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const drop = (i) => put(backups.filter((_, j) => j !== i));
  const up = (i) => put(backups.map((b, j) => (j === i - 1 ? backups[i] : j === i ? backups[i - 1] : b)));
  const taken = (p, m) => (p === form.provider && m === (form.model || '')) || backups.some((b) => b.provider === p && (b.model || '') === m);
  const add = () => {
    // Another model on the same agent first: it needs no handoff to switch to.
    const free = [...models].sort((a, b) => ((b.provider || 'claude') === form.provider) - ((a.provider || 'claude') === form.provider))
      .find((m) => !taken(m.provider || 'claude', m.value));
    put([...backups, free ? { provider: free.provider || 'claude', model: free.value } : { provider: form.provider, model: '' }]);
  };
  const installed = (providers || []).filter((p) => p.installed);
  return (
    <Field className="gap-1.5">
      <FieldLabel>Backup models</FieldLabel>
      <p className="-mt-1 text-[12px] text-fg-3">When its model is rate limited, overloaded, signed out or missing, the chat moves to the next one here and sends the message again.</p>
      <div data-slot="teammate-backups" className="flex flex-col gap-1.5">
        {backups.map((b, i) => {
          const choices = models.filter((m) => (m.provider || 'claude') === b.provider);
          const shown = b.model && !choices.some((m) => m.value === b.model) ? [...choices, { value: b.model, displayName: b.model }] : choices;
          return (
            <div key={i} data-backup={i + 1} className="flex items-center gap-2 rounded-md border border-line px-2 py-1">
              <span className="w-4 shrink-0 text-center text-[12px] text-fg-3">{i + 2}</span>
              <Select value={b.provider} onValueChange={(v) => edit(i, { provider: v, model: '' })}>
                <SelectTrigger size="sm" aria-label="Agent" className="h-7 w-32 shrink-0 text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {[...new Set([b.provider, ...installed.map((p) => p.id)])].map((id) => (
                      <SelectItem key={id} value={id}>{providerLabel(id)}</SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Select value={b.model || DEFAULT_MODEL} onValueChange={(v) => edit(i, { model: v === DEFAULT_MODEL ? '' : v })}>
                <SelectTrigger size="sm" aria-label="Model" className="h-7 min-w-0 flex-1 text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={DEFAULT_MODEL}>Default</SelectItem>
                    {shown.map((m) => <SelectItem key={m.value} value={m.value}>{m.displayName || m.value}</SelectItem>)}
                  </SelectGroup>
                </SelectContent>
              </Select>
              <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label="Move up" disabled={i === 0} onClick={() => up(i)}>
                <ArrowUpIcon />
              </Button>
              <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Remove backup ${i + 1}`} onClick={() => drop(i)}>
                <XIcon />
              </Button>
            </div>
          );
        })}
        <Button type="button" variant="outline" size="sm" className="self-start" disabled={backups.length >= BACKUPS_MAX} data-slot="teammate-add-backup" onClick={add}>
          <PlusIcon />
          {backups.length >= BACKUPS_MAX ? `${BACKUPS_MAX} backups at most` : 'Add backup model'}
        </Button>
      </div>
    </Field>
  );
}
