import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ChevronDownIcon, KeyRoundIcon, LockKeyholeIcon, PlusIcon, SquareTerminalIcon } from 'lucide-react';

import { Group } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { getTeammatesVersion, subscribeTeammates, teammatesState } from '../shell/teammates-store';

const LOAD_ERROR = 'Could not open the vault.';
const WRITE_ONLY = 'You can’t view this value after you save it.';

function useTeam() {
  useSyncExternalStore(subscribeTeammates, getTeammatesVersion, getTeammatesVersion);
  return teammatesState().list;
}

function accessLabel(access, team) {
  if (access === 'all') return 'You and every teammate';
  const names = access.map((id) => team.find((t) => t.id === id)?.name).filter(Boolean);
  return names.length ? names.join(', ') : 'No one';
}

// Who may use an item: everyone, or the teammates picked here.
function AccessField({ value, onChange, disabled }) {
  const team = useTeam();
  const some = value !== 'all';
  return (
    <FieldSet data-slot="vault-access">
      <FieldLegend variant="label">Who can use it</FieldLegend>
      <RadioGroup value={some ? 'some' : 'all'} disabled={disabled}
        onValueChange={(next) => onChange(next === 'all' ? 'all' : [])} className="gap-2">
        <label className="flex items-center gap-2 text-sm">
          <RadioGroupItem value="all" /> You and every teammate
        </label>
        <label className="flex items-center gap-2 text-sm">
          <RadioGroupItem value="some" /> Only the teammates picked here
        </label>
      </RadioGroup>
      {some && (
        <div className="max-h-[180px] divide-y divide-line overflow-y-auto rounded-lg border border-line">
          {team.length ? team.map((mate) => (
            <label key={mate.id} className="flex items-center gap-2 px-3 py-2 text-sm">
              <Checkbox
                checked={value.includes(mate.id)} disabled={disabled}
                onCheckedChange={(on) => onChange(on ? [...value, mate.id] : value.filter((id) => id !== mate.id))} />
              <TeammateAvatar teammate={mate} size={20} />
              <span className="min-w-0 flex-1 truncate">{mate.name}</span>
            </label>
          )) : <p className="p-3 text-sm text-fg-3">No teammates yet.</p>}
        </div>
      )}
    </FieldSet>
  );
}

function ItemDialog({ action, onClose, onSaved }) {
  const { entry, kind } = action;
  const deleting = action.op === 'delete';
  const editing = action.op === 'edit';
  const secretKind = kind === 'secret';
  const value = useRef(null);
  const [access, setAccess] = useState(entry?.access ?? 'all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let result;
      if (deleting) {
        result = await window.conn.vault.remove(entry.id);
      } else {
        const secret = value.current.value;
        value.current.value = '';
        const fields = new FormData(event.currentTarget);
        result = await window.conn.vault.save({
          id: entry?.id,
          name: fields.get('name'),
          secret,
          ...(secretKind && { kind: 'secret', meta: { env: fields.get('env') }, access }),
        });
      }
      if (result.error) {
        setError(result.error);
        return;
      }
      await onSaved();
    } catch {
      setError(deleting ? 'Could not delete the item.' : 'Could not save the item.');
    } finally {
      setBusy(false);
    }
  }

  const title = deleting ? 'Delete item?'
    : secretKind ? (editing ? 'Edit environment secret' : 'New environment secret')
      : (editing ? 'Replace credential' : 'New credential');
  const description = deleting ? `“${entry.name}” will be removed from this vault.`
    : secretKind ? 'Agents can use this secret as an environment variable in their shell commands. They are told its name, never its value.'
      : 'A token or key one of Conn’s apps reads. Agents can’t use it.';

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent data-slot="vault-dialog" showCloseButton={!busy} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4">
          {!deleting && (
            <FieldGroup className="gap-4">
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="vault-name">Name</FieldLabel>
                <Input id="vault-name" name="name" required maxLength={80} disabled={busy} autoComplete="off"
                  defaultValue={entry?.name} placeholder={secretKind ? 'Stripe test key' : 'GitHub work token'} />
              </Field>
              {secretKind && (
                <Field data-disabled={busy}>
                  <FieldLabel htmlFor="vault-env">Variable name</FieldLabel>
                  <Input id="vault-env" name="env" required maxLength={128} disabled={busy} autoComplete="off" spellCheck={false}
                    pattern="[A-Za-z_][A-Za-z0-9_]*" title="Letters, digits and underscores, not starting with a digit"
                    defaultValue={entry?.meta?.env} placeholder="STRIPE_KEY" />
                </Field>
              )}
              <Field data-disabled={busy}>
                <FieldLabel htmlFor="vault-secret">{editing ? 'New value' : 'Value'}</FieldLabel>
                <Input
                  id="vault-secret" ref={value} type="password" required={!editing || !secretKind} maxLength={16384}
                  autoComplete="off" spellCheck={false} disabled={busy}
                  placeholder={editing && secretKind ? 'Leave empty to keep the saved value' : undefined} />
                <FieldDescription>{WRITE_ONLY}</FieldDescription>
              </Field>
              {secretKind && <AccessField value={access} onChange={setAccess} disabled={busy} />}
            </FieldGroup>
          )}
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={deleting ? 'destructive' : 'default'} disabled={busy}>
              {deleting ? 'Delete item' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const APPS = { github: 'GitHub', gmail: 'Gmail', openrouter: 'OpenRouter' };

function ItemRow({ entry, available, team, start }) {
  const secret = entry.kind === 'secret';
  const Icon = secret ? SquareTerminalIcon : KeyRoundIcon;
  const detail = secret ? `${accessLabel(entry.access, team)}`
    : entry.app ? `Used by ${APPS[entry.app] || entry.app}` : 'Credential';
  return (
    <div data-credential={entry.id} data-kind={entry.kind || 'credential'} className="flex items-center gap-3 px-3 py-2.5">
      <Icon className="size-4 shrink-0 text-fg-3" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2 text-sm">
          <span className="truncate">{entry.name}</span>
          {secret && <code className="truncate font-mono text-[12px] text-fg-2">${entry.meta.env}</code>}
        </div>
        <div className="truncate text-[12px] text-fg-3">{detail}</div>
      </div>
      <div className="flex flex-none items-center gap-1">
        {!entry.app && (
          <Button
            size="xs" variant="ghost" aria-label={`${secret ? 'Edit' : 'Replace'} ${entry.name}`}
            disabled={!available || entry.unreadable}
            onClick={(event) => start(event, { op: 'edit', kind: entry.kind, entry })}>
            {secret ? 'Edit' : 'Replace'}
          </Button>
        )}
        <Button size="xs" variant="ghost" aria-label={`Delete ${entry.name}`} onClick={(event) => start(event, { op: 'delete', entry })}>
          Delete
        </Button>
      </div>
    </div>
  );
}

export function VaultSettings() {
  const [result, setResult] = useState(null);
  const [action, setAction] = useState(null);
  const team = useTeam();
  const add = useRef(null);
  const opener = useRef(null);

  async function load() {
    const next = await window.conn.vault.list().catch(() => ({ error: LOAD_ERROR }));
    setResult(next);
  }

  useEffect(() => { load(); }, []);

  function start(event, next) {
    opener.current = event?.currentTarget || add.current;
    setAction(next);
  }

  function close() {
    setAction(null);
    requestAnimationFrame(() => {
      const target = opener.current?.isConnected ? opener.current : add.current;
      target?.focus();
    });
  }

  return (
    <div data-slot="vault-settings">
      {result && !result.available && (
        <Alert variant="destructive" className="mb-5">
          <LockKeyholeIcon />
          <AlertTitle>{result.error || 'Secure storage is unavailable'}</AlertTitle>
          <AlertDescription>
            {result.error ? (
              <Button size="sm" variant="outline" onClick={load}>Try again</Button>
            ) : <p>Unlock or enable your system keyring and reopen Conn to save credentials.</p>}
          </AlertDescription>
        </Alert>
      )}
      <Group
        label="Items"
        note="Values are encrypted with this computer’s system credential storage. Agents use them without seeing them, and Conn hides any value that shows up in a chat or terminal."
        action={
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={add} size="sm" disabled={!result?.available}>
                <PlusIcon data-icon="inline-start" />
                New item
                <ChevronDownIcon data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => start(null, { op: 'add', kind: 'secret' })}>
                <SquareTerminalIcon /> Environment secret
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => start(null, { op: 'add' })}>
                <KeyRoundIcon /> Credential for an app
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }>
        {result?.entries?.map((entry) => (
          <ItemRow key={entry.id} entry={entry} available={result.available} team={team} start={start} />
        ))}
        {!result?.entries?.length && (
          <p className="px-3 py-3 text-sm text-fg-3">
            {result?.error ? 'The vault is unavailable.' : result ? 'Nothing saved yet.' : 'Loading…'}
          </p>
        )}
      </Group>
      {action && <ItemDialog key={action.entry?.id || action.kind || 'new'} action={action} onClose={close} onSaved={async () => { await load(); close(); }} />}
    </div>
  );
}
