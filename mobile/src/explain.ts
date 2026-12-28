/* What a permission request will do, in the words the computer worked out
   (its src/shared/explain-ask.js), so the phone tells the same story as the
   card there. A computer from before these words sends none, and the card then
   shows what it always did. No React Native here, so the checks run it as it is. */

export type ExplainLine = { readonly text: string; readonly mark: 'serious' | 'unknown' | null };

export type Explain = {
  readonly lines: readonly ExplainLine[];
  // Every line in one, for a notification.
  readonly summary: string;
  // The agent's own words, or another's when `by` names them. Never Conn's.
  readonly says?: string;
  readonly by?: string;
  // Why the mode stopped it.
  readonly why?: string;
};

const str = (value: unknown): string => (typeof value === 'string' ? value : '');

export function explainOf(value: unknown): Explain | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const raw = value as Record<string, unknown>;
  const lines = (Array.isArray(raw.lines) ? raw.lines : []).flatMap((line: unknown): ExplainLine[] => {
    const { text, kinds } = (typeof line === 'object' && line !== null ? line : {}) as Record<string, unknown>;
    if (str(text) === '') return [];
    const all = Array.isArray(kinds) ? kinds : [];
    return [{ text: str(text), mark: all.some((kind) => kind !== 'unknown') ? 'serious' : all.length > 0 ? 'unknown' : null }];
  });
  if (lines.length === 0) return undefined;
  return {
    lines,
    summary: str(raw.summary) || lines[0].text,
    ...(str(raw.says) ? { says: str(raw.says) } : {}),
    ...(str(raw.by) ? { by: str(raw.by) } : {}),
    ...(str(raw.why) ? { why: str(raw.why) } : {}),
  };
}

// The lines a card starts with: all of a few, else every marked one.
export function firstLines(lines: readonly ExplainLine[], most = 5): readonly ExplainLine[] {
  if (lines.length <= most) return lines;
  const marked = lines.filter((line) => line.mark !== null);
  return marked.length > 0 ? marked : lines.slice(0, most - 1);
}
