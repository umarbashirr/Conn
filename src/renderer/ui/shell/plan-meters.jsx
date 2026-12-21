/* One icon per signed-in plan in the left rail, above the Marketplace: the
   CLI's mark inside a ring for its long window (weekly, or ChatGPT Go's
   30-day), and inside that a second ring for its five-hour window when the
   plan has one (plan-windows.js picks them). Main pushes every change (a
   turn ending, the account saying its limits moved, a read every two
   minutes), so the rings move while you watch. A click opens Usage on that
   CLI. */
import { useEffect, useState } from 'react';
import { ProviderLogo } from '@/components/provider-logo';
import { cn } from '@/lib/utils';
import { isSession, metersOf, resetWhen, used, windowName } from './plan-windows.js';

export { isSession, metersOf, resetWhen, used, windowName };

const LABEL = { claude: 'Claude', codex: 'Codex' };

const resetText = (iso) => { const when = resetWhen(iso); return when ? `, resets ${when}` : ''; };

const tone = (pct) => (pct >= 90 ? 'text-destructive' : pct >= 70 ? 'text-needs' : 'text-fg-2');

function Ring({ r, pct, className }) {
  const c = 2 * Math.PI * r;
  return (
    <>
      <circle cx="18" cy="18" r={r} fill="none" strokeWidth="2.5" className="stroke-line" />
      <circle
        cx="18"
        cy="18"
        r={r}
        fill="none"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="currentColor"
        strokeDasharray={`${(c * pct) / 100} ${c}`}
        transform="rotate(-90 18 18)"
        className={cn('transition-[stroke-dasharray] duration-500', className)} />
    </>
  );
}

function PlanMeter({ id, plan, active }) {
  const { session, weekly } = metersOf(plan);
  const outer = weekly || session;
  const inner = weekly && session ? session : null;
  if (!outer) return null;
  const outerPct = used(outer);
  const innerPct = inner ? used(inner) : null;
  const name = `${LABEL[id] || id}${plan.name ? ` ${plan.name[0].toUpperCase()}${plan.name.slice(1)}` : ''}`;
  const line = (w) => `${windowName(w)} ${Math.round(used(w))}%${resetText(w.resetsAt)}`;
  const title = [name, ...[session, weekly].filter(Boolean).map(line)].join('\n');
  return (
    <button
      type="button"
      title={title}
      aria-label={`${LABEL[id] || id} plan usage`}
      aria-current={active ? 'page' : undefined}
      data-active={active || undefined}
      data-slot="plan-meter"
      data-plan={id}
      data-rings={inner ? 2 : 1}
      data-weekly={weekly ? Math.round(used(weekly)) : undefined}
      data-session={session ? Math.round(used(session)) : undefined}
      onClick={() => window.connChat?.usage?.(id)}
      className="relative grid size-[36px] cursor-pointer place-items-center rounded-[10px] text-fg-2 hover:bg-hover hover:text-foreground data-[active]:bg-hover">
      <svg viewBox="0 0 36 36" aria-hidden="true" className="absolute inset-0 size-[36px]">
        <Ring r={15.5} pct={outerPct} className={tone(outerPct)} />
        {inner && <Ring r={11.5} pct={innerPct} className={tone(innerPct)} />}
      </svg>
      <ProviderLogo id={id} className={inner ? 'size-[12px]' : 'size-[16px]'} />
    </button>
  );
}

export function usePlans() {
  const [plans, setPlans] = useState({});
  const [, tick] = useState(0);
  useEffect(() => {
    const api = window.conn?.agent;
    if (!api?.plans) return undefined;
    let live = true;
    api.plans().then((p) => { if (live && p) setPlans(p); }).catch(() => {});
    const off = api.onPlans?.((p) => setPlans(p || {}));
    // A window resetting while nothing is pushed still empties its ring.
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => { live = false; off?.(); clearInterval(timer); };
  }, []);
  return plans;
}

export function PlanMeters({ plans, active }) {
  return Object.entries(plans).map(([id, plan]) => <PlanMeter key={id} id={id} plan={plan} active={active === id} />);
}
