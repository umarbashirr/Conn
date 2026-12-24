/* What each teammate used in the last 30 days, reviews included, the most
   first. The bars share one measure: money when every teammate's agent has a
   price, else tokens, since a bar of dollars beside a bar of tokens says
   nothing. The full account is Usage's. */
import { Button } from '@/components/ui/button';
import { Group } from '@/components/page';
import { TeammateAvatar } from '@/components/teammate-avatar';
import { money, recallState, tokensLabel } from '../shell/recall-store.js';

export function HomeUsage({ team }) {
  const usage = recallState().usage || {};
  const rows = team
    .map((t) => {
      const u = usage[t.id] || {};
      return { t, priced: !!u.priced, tokens: (u.tokens || 0) + (u.reviewTokens || 0), cost: (u.cost || 0) + (u.reviewCost || 0) };
    })
    .filter((r) => r.tokens > 0);
  if (!rows.length) return null;
  const by = rows.every((r) => r.priced) ? 'cost' : 'tokens';
  rows.sort((a, b) => b[by] - a[by]);
  const most = rows[0][by] || 1;
  return (
    <div data-slot="home-usage" className="min-w-0">
      <Group
        label="Used in the last 30 days"
        action={(
          <Button size="xs" variant="ghost" className="h-6 rounded-full px-2 text-fg-2" onClick={() => window.connChat?.usage?.()}>
            Usage
          </Button>
        )}
        cardClassName="divide-y-0 py-1.5">
        {rows.slice(0, 6).map(({ t, priced, tokens, cost }) => (
          <div
            key={t.id}
            data-usage-of={t.id}
            title={[t.name, tokensLabel(tokens), priced && money(cost)].filter(Boolean).join(' · ')}
            className="flex min-w-0 items-center gap-2.5 px-3.5 py-1.5">
            <TeammateAvatar teammate={t} size={24} />
            <span className="w-20 shrink-0 truncate text-[13px]">{t.name}</span>
            <span className="h-1.5 min-w-0 flex-1" aria-hidden>
              <span className="block h-full min-w-1 rounded-r-full bg-info" style={{ width: `${((by === 'cost' ? cost : tokens) / most) * 100}%` }} />
            </span>
            <span className="shrink-0 text-right text-[12px] text-fg-2 tabular-nums">{by === 'cost' ? money(cost) : tokensLabel(tokens)}</span>
          </div>
        ))}
      </Group>
    </div>
  );
}
