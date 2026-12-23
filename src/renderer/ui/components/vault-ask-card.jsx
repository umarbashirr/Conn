/* What a teammate needs from the person's vault, asked for in the chat
   (docs/plans/vault/plan.md, phase 7). The person types a login, a card,
   contact details or a one-time code here and it goes over IPC to main,
   which encrypts it. Nothing typed is held in React state, sent with the
   chat or shown to the agent.

   The card's id is all the window sends back with it: main fixed whose site
   this is for when the agent asked. */
import { useEffect, useId, useState } from 'react';
import { LockKeyholeIcon } from 'lucide-react';

import { actionChip } from '@/components/action-card';
import { DECISION_CARD, NeedsYou, chipClass } from '@/components/perm-preview';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { CARD_FIELDS, CONTACT_FIELDS, LABELS } from '../../../shared/vault-kinds.js';

export const VAULT_REQUEST = 'vault_request';
export const isVaultAsk = (tool) => /(?:^|_)vault_request$/.test(String(tool || ''));

const FAILED = 'Could not save it. Try again.';
const WHAT = { login: 'Login', card: 'Card', contact: 'Contact details', code: 'One-time code' };

// What the card came to, once it is settled.
export function vaultAskOutcome(item) {
  const { kind, host } = item.input || {};
  const what = WHAT[kind] || 'Item';
  const at = host ? ` for ${host}` : '';
  if (item.decided === 'deny') return `Not given: ${what.toLowerCase()}${at}`;
  return kind === 'code' ? `${what}${at} typed in` : `${what}${at} is in your vault`;
}

function titleOf(card) {
  if (card.replace) return card.host && card.kind === 'login' ? `${card.host} did not accept the saved login` : `“${card.replace.name}” needs changing`;
  if (card.kind === 'login') return `Sign in to ${card.host}`;
  if (card.kind === 'code') return `Enter the code from ${card.host}`;
  return `${WHAT[card.kind]} for ${card.host}`;
}

function Box({ label, className, ...props }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cn('flex min-w-0 flex-col gap-1 text-[12px] text-fg-2', className)}>
      {label}
      <Input id={id} autoComplete="off" spellCheck={false} className="h-8 bg-raised text-[13px]" {...props} />
    </label>
  );
}

function Fields({ card }) {
  if (card.kind === 'login') {
    return (
      <div className="grid gap-2.5 sm:grid-cols-2">
        <Box name="username" label="Username or email" maxLength={256} defaultValue={card.replace?.username} />
        <Box name="password" label="Password" type="password" required maxLength={16384} />
      </div>
    );
  }
  if (card.kind === 'code') {
    return <Box name="code" label="Code" className="max-w-[220px]" required maxLength={64} inputMode="text" />;
  }
  if (card.kind === 'card') {
    const box = { number: { type: 'password', inputMode: 'numeric', maxLength: 23, className: 'col-span-6' }, name: { maxLength: 256, className: 'col-span-6' },
      expMonth: { inputMode: 'numeric', maxLength: 2, placeholder: 'MM', className: 'col-span-2' }, expYear: { inputMode: 'numeric', maxLength: 4, placeholder: 'YY', className: 'col-span-2' },
      cvc: { type: 'password', inputMode: 'numeric', maxLength: 4, className: 'col-span-2' } };
    return (
      <div className="grid grid-cols-6 gap-2.5">
        {CARD_FIELDS.map((name) => <Box key={name} name={name} label={LABELS[name]} required={!card.replace && /^(number|exp)/.test(name)} {...box[name]} />)}
      </div>
    );
  }
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {CONTACT_FIELDS.map((name) => <Box key={name} name={name} label={LABELS[name]} maxLength={256} type={name === 'email' ? 'email' : 'text'} />)}
    </div>
  );
}

export function VaultAskCard({ item, name, titleId, teammate = false, onRefuse }) {
  const [card, setCard] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [everyone, setEveryone] = useState(false);
  const chip = teammate ? actionChip : chipClass;

  useEffect(() => {
    let here = true;
    window.conn.vault.ask(item.id).then((c) => { if (here) { setCard(c); setError(c?.error || ''); } }, () => { if (here) setError(FAILED); });
    return () => { here = false; };
  }, [item.id]);

  // The card is taken down by main's answer, so on success there is nothing
  // to do here but leave it.
  async function send(input) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const out = await window.conn.vault.provide({ id: item.id, ...input });
      if (out?.error) setError(out.error);
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }

  function submit(e) {
    e.preventDefault();
    const typed = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    if (card.kind === 'login') send({ username: typed.username, password: typed.password, everyone });
    else if (card.kind === 'code') send({ code: typed.code });
    else send({ fields: typed, everyone });
  }

  const ready = card && !card.error;
  const offers = ready ? card.offers : [];
  const mate = ready && card.teammate;
  return (
    <div data-perm-card={item.id} data-vault-ask={item.input?.kind} role="group" aria-labelledby={titleId} className={DECISION_CARD}>
      <NeedsYou name={name} />
      <div id={titleId} className="mt-1.5 text-[14px] text-fg">{ready ? titleOf(card) : item.title}</div>
      {ready && card.reason && <div className="mt-0.5 text-[13px] text-fg-2">{card.reason}</div>}
      {offers.length > 0 && (
        <div className="mt-3 flex flex-col gap-1.5">
          {offers.map((o) => (
            <div key={o.id} data-vault-offer={o.id} className="flex items-center gap-2 rounded-[10px] border border-line bg-raised px-3 py-2 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{o.name}{o.detail && <span className="text-fg-3"> · {o.detail}</span>}</span>
              <Button size="sm" disabled={busy} className={chip(true)} onClick={() => send({ use: o.id })}>Let {card.teammate || 'this chat'} use it</Button>
            </div>
          ))}
          <div className="mt-1 text-[12px] text-fg-3">Or add another:</div>
        </div>
      )}
      {ready && (
        <form onSubmit={submit} autoComplete="off" className="mt-3 flex flex-col gap-3">
          <fieldset disabled={busy} className="contents">
            <Fields card={card} />
            {mate && !card.replace && card.kind !== 'code' && (
              <label className="flex items-center gap-2 text-[13px] text-fg-2">
                <Checkbox checked={everyone} onCheckedChange={(on) => setEveryone(on === true)} />
                Every teammate may use it, not only {mate}
              </label>
            )}
          </fieldset>
          <div className="flex items-start gap-1.5 text-[12px] text-fg-3">
            <LockKeyholeIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
            <span>
              {card.kind === 'code' ? 'Goes straight into the page and is not saved.' : 'Encrypted in your vault on this computer.'}
              {' '}{mate || 'The agent'} never sees it.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button type="submit" size="sm" disabled={busy} className={chip(!offers.length)} variant={offers.length ? 'outline' : 'default'}>
              {card.kind === 'code' ? 'Enter code' : 'Save and continue'}
            </Button>
            <Button type="button" size="sm" variant="outline" disabled={busy} className={chip(false)} onClick={onRefuse}>Not now</Button>
          </div>
        </form>
      )}
      {error && <div role="alert" className="mt-2 text-[12px] text-failed">{error}</div>}
      {!ready && error && <Button size="sm" variant="outline" className={cn('mt-2', chip(false))} onClick={onRefuse}>Close</Button>}
    </div>
  );
}
