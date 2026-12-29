import { parse } from '@/lib/tokens';
import { TokenBadge } from '@/components/token-badge';

// A sent message, drawn from the same parse the composer uses. Nothing here is
// editable, so unlike the box this side can afford the icon.
//
// The wrapper carries its weight. The transcript drops these into a flex
// column, and a badge handed straight to one is a flex item: the inline-flex
// blockifies, stretch pulls it across the row, and the pill comes out 30ch of
// empty with the label alone at the left end. A span puts the badges back in
// the sentence they were typed in.
// `drawn` names the pictures shown above the words, which need no badge too.
export function TokenText({ text, drawn = [] }) {
  const nodes = parse(text);
  return (
    <span>
      {nodes.map((n, i) => {
        if (n.type === 'text') return <span key={i}>{n.text}</span>;
        // What a $ mention told the agent. The $ badge in the message says it.
        if (n.kind === 'context') return null;
        const seen = n.kind === 'element' && drawn.includes(n.label);
        if (seen && !n.note) return null;
        if (seen) return <span key={i}>{n.note}{'\n'}</span>;
        const badge = <TokenBadge key={i} kind={n.kind} icon={n.icon} label={n.label} title={n.title} />;
        // What was attached stands ahead of the words, not against them.
        if (!n.note) return ['element', 'frames', 'code'].includes(n.kind) ? <span key={i}>{badge} </span> : badge;
        return <span key={i}>{badge} {n.note}{'\n'}</span>;
      })}
    </span>
  );
}
