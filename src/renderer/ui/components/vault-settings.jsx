import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ChevronDownIcon, ContactIcon, CreditCardIcon, GlobeIcon, KeyRoundIcon, LockKeyholeIcon, PlusIcon,
  SquareTerminalIcon, UploadIcon,
} from 'lucide-react';

import { SearchBox } from '@/components/catalog-layout';
import { Group } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { getTeammatesVersion, subscribeTeammates, teammatesState } from '../shell/teammates-store';
import { CARD_FIELDS, CONTACT_FIELDS, LABELS, hostOf } from '../../../shared/vault-kinds.js';

const LOAD_ERROR = 'Could not open the vault.';
const WRITE_ONLY = 'You can’t view this value after you save it.';
const KEEP = 'Leave empty to keep the saved value';

// What each kind is called, its icon, and what Settings says about it.
const KIND = {
  login: { label: 'Login', icon: GlobeIcon, about: 'Agents fill this login into the browser pane and never see the password. They are asked to check with you first on any other site.' },
  card: { label: 'Card', icon: CreditCardIcon, about: 'Agents can fill this card into a checkout in the browser pane. You are asked every time, and agents only ever see its brand and last four digits.' },
  contact: { label: 'Contact info', icon: ContactIcon, about: 'Agents can fill these details into forms in the browser pane without reading them.' },
  secret: { label: 'Environment secret', icon: SquareTerminalIcon, about: 'Agents can use this secret as an environment variable in their shell commands. They are told its name, never its value.' },
  credential: { label: 'Credential for an app', icon: KeyRoundIcon, about: 'A token or key one of Conn’s apps reads. Agents can’t use it.' },
};
const TABS = { all: null, logins: ['login'], payments: ['card'], more: ['contact', 'secret', 'credential'] };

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

function TextField({ id, label, busy, ...props }) {
  return (
    <Field data-disabled={busy}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} name={id.replace(/^vault-/, '')} disabled={busy} autoComplete="off" spellCheck={false} {...props} />
    </Field>
  );
}

function ItemDialog({ action, onClose, onSaved }) {
  const { entry } = action;
  const kind = action.kind || 'credential';
  const deleting = action.op === 'delete';
  const editing = action.op === 'edit';
  const agentKind = kind !== 'credential';
  const form = useRef(null);
  const [access, setAccess] = useState(entry?.access ?? 'all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function wipe() {
    for (const input of form.current?.querySelectorAll('input[data-secret]') || []) input.value = '';
  }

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
        const data = new FormData(event.currentTarget);
        const get = (name) => String(data.get(name) ?? '');
        wipe();
        const fields = (names, prefix) => Object.fromEntries(names.map((name) => [name, get(`${prefix}${name}`)]));
        result = await window.conn.vault.save({
          id: entry?.id,
          name: get('name'),
          ...(kind === 'credential' && { secret: get('secret') }),
          ...(kind === 'secret' && { kind, meta: { env: get('env') }, secret: get('secret') }),
          ...(kind === 'login' && { kind, meta: { site: get('site'), username: get('username') }, secret: get('secret') }),
          ...(kind === 'contact' && { kind, fields: fields(CONTACT_FIELDS, 'contact-') }),
          ...(kind === 'card' && { kind, fields: fields(CARD_FIELDS, 'card-') }),
          ...(agentKind && { access }),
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

  const label = KIND[kind].label;
  const title = deleting ? 'Delete item?' : `${editing ? 'Edit' : 'New'} ${label.toLowerCase()}`;
  const description = deleting ? `“${entry.name}” will be removed from this vault.` : KIND[kind].about;
  const keep = editing ? KEEP : undefined;
  const secret = (id, text, props = {}) => (
    <TextField id={id} label={text} busy={busy} type="password" data-secret="" placeholder={keep} required={!editing} {...props} />
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent data-slot="vault-dialog" data-kind={kind} className="max-h-[88vh] overflow-y-auto"
        showCloseButton={!busy} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form ref={form} onSubmit={submit} className="flex flex-col gap-4">
          {!deleting && (
            <FieldGroup className="gap-4">
              <TextField id="vault-name" label="Name" busy={busy} required maxLength={80} defaultValue={entry?.name}
                placeholder={{ login: 'Work email', card: 'Personal Visa', contact: 'Home', secret: 'Stripe test key', credential: 'GitHub work token' }[kind]} />
              {kind === 'secret' && (
                <TextField id="vault-env" label="Variable name" busy={busy} required maxLength={128}
                  pattern="[A-Za-z_][A-Za-z0-9_]*" title="Letters, digits and underscores, not starting with a digit"
                  defaultValue={entry?.meta?.env} placeholder="STRIPE_KEY" />
              )}
              {kind === 'login' && (
                <>
                  <TextField id="vault-site" label="Site" busy={busy} required maxLength={2000} defaultValue={entry?.meta?.site} placeholder="example.com" />
                  <TextField id="vault-username" label="Username or email" busy={busy} maxLength={256} defaultValue={entry?.meta?.username} />
                </>
              )}
              {(kind === 'secret' || kind === 'credential' || kind === 'login') && (
                <Field data-disabled={busy}>
                  <FieldLabel htmlFor="vault-secret">{kind === 'login' ? 'Password' : editing ? 'New value' : 'Value'}</FieldLabel>
                  <Input id="vault-secret" name="secret" type="password" data-secret="" maxLength={16384} autoComplete="off" spellCheck={false}
                    disabled={busy} required={!editing || kind === 'credential'} placeholder={kind !== 'credential' ? keep : undefined} />
                  <FieldDescription>{WRITE_ONLY}</FieldDescription>
                </Field>
              )}
              {kind === 'card' && (
                <>
                  {secret('vault-card-number', editing ? `Card number (${entry.meta.brand} •••• ${entry.meta.last4})` : 'Card number', { inputMode: 'numeric', maxLength: 23 })}
                  <TextField id="vault-card-name" label="Name on card" busy={busy} maxLength={256} placeholder={keep} />
                  <div className="grid grid-cols-3 gap-3">
                    {secret('vault-card-expMonth', 'Month', { inputMode: 'numeric', maxLength: 2, placeholder: editing ? entry.meta.exp.slice(0, 2) : 'MM' })}
                    {secret('vault-card-expYear', 'Year', { inputMode: 'numeric', maxLength: 4, placeholder: editing ? entry.meta.exp.slice(3) : 'YY' })}
                    {secret('vault-card-cvc', 'CVC', { inputMode: 'numeric', maxLength: 4, required: false, placeholder: editing ? '•••' : '' })}
                  </div>
                  <FieldDescription>{WRITE_ONLY}</FieldDescription>
                </>
              )}
              {kind === 'contact' && (
                <>
                  {CONTACT_FIELDS.map((name) => (
                    <TextField key={name} id={`vault-contact-${name}`} label={LABELS[name]} busy={busy} maxLength={256} data-secret=""
                      placeholder={keep} type={name === 'email' ? 'email' : 'text'} />
                  ))}
                  {editing && <FieldDescription>Saved details aren’t shown. Fill in only what changes.</FieldDescription>}
                </>
              )}
              {agentKind && <AccessField value={access} onChange={setAccess} disabled={busy} />}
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

// CSV import: who the imported logins are for is chosen before the file.
function ImportDialog({ onClose, onDone }) {
  const [access, setAccess] = useState('all');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function choose() {
    setBusy(true);
    try {
      const out = await window.conn.vault.importCsv({ access });
      if (out?.canceled) return;
      setResult(out);
      if (!out.error) await onDone();
    } catch {
      setResult({ error: 'Could not import that file.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent data-slot="vault-import" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>Import logins</DialogTitle>
          <DialogDescription>
            Choose a passwords CSV exported from Chrome, 1Password, Bitwarden or Safari. Conn reads it on this computer and keeps nothing of the file.
            Delete the export once it’s imported.
          </DialogDescription>
        </DialogHeader>
        {result ? (
          result.error
            ? <Alert variant="destructive"><AlertDescription>{result.error}</AlertDescription></Alert>
            : <p data-slot="vault-import-result" className="text-sm">
              Imported {result.added} login{result.added === 1 ? '' : 's'}
              {result.skipped ? `, skipped ${result.skipped} already saved or without a site and password` : ''}.
            </p>
        ) : <AccessField value={access} onChange={setAccess} disabled={busy} />}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{result ? 'Done' : 'Cancel'}</Button>
          {!result && <Button type="button" disabled={busy} onClick={choose}><UploadIcon data-icon="inline-start" />Choose CSV…</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// 1Password: through its desktop app or a service account, with who may use it.
function OnePasswordDialog({ status, onClose, onDone }) {
  const [mode, setMode] = useState(status?.mode || 'desktop');
  const [access, setAccess] = useState(status?.access ?? 'all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const token = useRef(null);

  async function connect(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const value = token.current?.value || '';
      if (token.current) token.current.value = '';
      const out = await window.conn.vault.onePassword.connect({ mode, access, ...(mode === 'service' && value && { token: value }) });
      if (out.error) return setError(out.error);
      await onDone();
    } catch {
      setError('Could not connect 1Password.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
      <DialogContent data-slot="vault-1password" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{status?.connected ? '1Password' : 'Connect 1Password'}</DialogTitle>
          <DialogDescription>
            Agents can fill logins from 1Password into the browser pane. You approve each use, and the password goes from 1Password into the page without the agent seeing it. Needs the 1Password CLI, <code>op</code>.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={connect} className="flex flex-col gap-4">
          <FieldSet>
            <FieldLegend variant="label">Connect through</FieldLegend>
            <RadioGroup value={mode} onValueChange={setMode} disabled={busy} className="gap-2">
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="desktop" /> The 1Password app on this computer</label>
              <label className="flex items-center gap-2 text-sm"><RadioGroupItem value="service" /> A service account token</label>
            </RadioGroup>
          </FieldSet>
          {mode === 'desktop' && <p className="text-[12px] text-fg-3">Turn on Settings › Developer › Integrate with 1Password CLI in the app.</p>}
          {mode === 'service' && (
            <Field data-disabled={busy}>
              <FieldLabel htmlFor="vault-op-token">Service account token</FieldLabel>
              <Input id="vault-op-token" ref={token} type="password" autoComplete="off" disabled={busy}
                required={!(status?.connected && status.mode === 'service')} placeholder={status?.connected && status.mode === 'service' ? KEEP : 'ops_…'} />
              <FieldDescription>{WRITE_ONLY}</FieldDescription>
            </Field>
          )}
          <AccessField value={access} onChange={setAccess} disabled={busy} />
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
          <DialogFooter>
            {status?.connected && (
              <Button type="button" variant="ghost" className="mr-auto" disabled={busy}
                onClick={async () => { setBusy(true); await window.conn.vault.onePassword.disconnect(); setBusy(false); await onDone(); }}>
                Disconnect
              </Button>
            )}
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{status?.connected ? 'Save' : 'Connect'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const APPS = { github: 'GitHub', gmail: 'Gmail', openrouter: 'OpenRouter', mcp: 'an MCP server', '1password': '1Password' };

function kindOf(entry) {
  return entry.kind || 'credential';
}

function detailOf(entry, team) {
  const access = entry.kind ? accessLabel(entry.access, team) : '';
  if (entry.kind === 'login') return [hostOf(entry.meta.site), entry.meta.username, access].filter(Boolean).join(' · ');
  if (entry.kind === 'card') return `${entry.meta.brand} •••• ${entry.meta.last4} · expires ${entry.meta.exp} · ${access}`;
  if (entry.kind === 'contact' || entry.kind === 'secret') return access;
  return entry.app ? `Used by ${APPS[entry.app] || entry.app}` : 'Credential';
}

function ItemRow({ entry, available, team, start }) {
  const kind = kindOf(entry);
  const Icon = KIND[kind].icon;
  return (
    <div data-credential={entry.id} data-kind={kind} className="flex items-center gap-3 px-3 py-2.5">
      <Icon className="size-4 shrink-0 text-fg-3" />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline gap-2 text-sm">
          <span className="truncate">{entry.name}</span>
          {kind === 'secret' && <code className="truncate font-mono text-[12px] text-fg-2">${entry.meta.env}</code>}
        </div>
        <div className="truncate text-[12px] text-fg-3">{detailOf(entry, team)}</div>
      </div>
      <div className="flex flex-none items-center gap-1">
        {!entry.app && (
          <Button
            size="xs" variant="ghost" aria-label={`${entry.kind ? 'Edit' : 'Replace'} ${entry.name}`}
            disabled={!available || entry.unreadable}
            onClick={(event) => start(event, { op: 'edit', kind, entry })}>
            {entry.kind ? 'Edit' : 'Replace'}
          </Button>
        )}
        <Button size="xs" variant="ghost" aria-label={`Delete ${entry.name}`} onClick={(event) => start(event, { op: 'delete', kind, entry })}>
          Delete
        </Button>
      </div>
    </div>
  );
}

function matchesQuery(entry, query) {
  if (!query) return true;
  const text = [entry.name, entry.meta?.site, entry.meta?.username, entry.meta?.env, entry.meta?.brand, entry.meta?.last4, entry.app].filter(Boolean).join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

export function VaultSettings() {
  const [result, setResult] = useState(null);
  const [action, setAction] = useState(null);
  const [tab, setTab] = useState('all');
  const [query, setQuery] = useState('');
  const [onePassword, setOnePassword] = useState(null);
  const team = useTeam();
  const add = useRef(null);
  const opener = useRef(null);

  async function load() {
    const next = await window.conn.vault.list().catch(() => ({ error: LOAD_ERROR }));
    setResult(next);
    setOnePassword(await window.conn.vault.onePassword.status().catch(() => null));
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

  const shown = (result?.entries || []).filter((entry) => (!TABS[tab] || TABS[tab].includes(kindOf(entry))) && matchesQuery(entry, query));
  const done = async () => { await load(); close(); };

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
      <p className="mb-4 text-[13px] text-fg-2 leading-prose">
        Values are encrypted with this computer’s system credential storage and can’t be viewed once saved.
        Agents use them without seeing them, and Conn hides any secret that shows up in a chat or terminal.
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList data-slot="vault-tabs">
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="logins">Logins</TabsTrigger>
            <TabsTrigger value="payments">Payments</TabsTrigger>
            <TabsTrigger value="more">More</TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchBox value={query} onChange={setQuery} placeholder="Search the vault" className="w-48" />
        <Button size="sm" variant="outline" disabled={!result?.available} onClick={(event) => start(event, { op: 'import' })}>
          <UploadIcon data-icon="inline-start" />
          Import
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button ref={add} size="sm" disabled={!result?.available}>
              <PlusIcon data-icon="inline-start" />
              New item
              <ChevronDownIcon data-icon="inline-end" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {['login', 'card', 'contact', 'secret'].map((kind) => {
              const Icon = KIND[kind].icon;
              return (
                <DropdownMenuItem key={kind} onSelect={() => start(null, { op: 'add', kind })}>
                  <Icon /> {KIND[kind].label}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => start(null, { op: 'add', kind: 'credential' })}>
              <KeyRoundIcon /> {KIND.credential.label}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Group>
        {shown.map((entry) => (
          <ItemRow key={entry.id} entry={entry} available={result.available} team={team} start={start} />
        ))}
        {!shown.length && (
          <p className="px-3 py-3 text-sm text-fg-3">
            {result?.error ? 'The vault is unavailable.' : !result ? 'Loading…' : query ? 'Nothing matches.' : 'Nothing saved yet.'}
          </p>
        )}
      </Group>
      <Group label="1Password">
        <div data-slot="vault-1password-row" className="flex items-center gap-3 px-3 py-2.5">
          <KeyRoundIcon className="size-4 shrink-0 text-fg-3" />
          <div className="min-w-0 flex-1">
            <div className="text-sm">{onePassword?.connected ? `Connected through ${onePassword.mode === 'service' ? 'a service account' : 'the 1Password app'}` : 'Not connected'}</div>
            <div className="truncate text-[12px] text-fg-3">
              {onePassword?.connected ? accessLabel(onePassword.access, team) : onePassword?.cli ? 'Fill logins from 1Password, approving each use.' : 'Install the 1Password CLI (op) to connect.'}
            </div>
          </div>
          <Button size="xs" variant="ghost" disabled={!result?.available} onClick={(event) => start(event, { op: '1password' })}>
            {onePassword?.connected ? 'Manage' : 'Connect'}
          </Button>
        </div>
      </Group>
      {action?.op === 'import' && <ImportDialog onClose={close} onDone={load} />}
      {action?.op === '1password' && <OnePasswordDialog status={onePassword} onClose={close} onDone={done} />}
      {action && !['import', '1password'].includes(action.op) && (
        <ItemDialog key={action.entry?.id || action.kind || 'new'} action={action} onClose={close} onSaved={done} />
      )}
    </div>
  );
}
