import { useEffect, useState } from 'react';

import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const LABELS = { ask: 'Always ask', allow: 'Allow without asking' };
const LOAD_ERROR = 'Could not read approval rules.';

/* One granted teammate's approval rules for one app (spec 15): each action the
   app's tool can take, and whether Conn asks before it goes through. Read when
   shown, so a rule the chat card's Always wrote is here the next time. */
export function AppApprovalRules({ app, teammate, name, disabled }) {
  const [actions, setActions] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let current = true;
    window.conn.appApprovals.list({ teammate, app }).then((result) => {
      if (!current) return;
      if (result.error) setError(result.error);
      else setActions(result.actions);
    }).catch(() => { if (current) setError(LOAD_ERROR); });
    return () => { current = false; };
  }, [app, teammate]);

  async function choose(action, decision) {
    setBusy(true);
    setError('');
    try {
      const result = await window.conn.appApprovals.set({ teammate, app, action, decision });
      if (result.error) setError(result.error);
      else setActions(result.actions);
    } catch {
      setError(LOAD_ERROR);
    } finally {
      setBusy(false);
    }
  }

  if (!actions) return error ? <p className="px-3 pb-2 text-xs text-destructive">{error}</p> : null;
  return (
    <div data-slot="app-approval-rules" className="flex flex-col gap-1.5 px-3 pb-2 pl-11">
      {actions.map((row) => (
        <div key={row.action} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs text-fg-2">{row.label}</span>
          <Select value={row.decision} onValueChange={(decision) => choose(row.action, decision)} disabled={disabled || busy}>
            <SelectTrigger size="sm" className="h-7 text-xs" aria-label={`${row.label} for ${name}`} data-approval-action={row.action}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {Object.entries(LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
      ))}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
