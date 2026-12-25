import { MARKS } from '../../../shared/provider-marks.js';

/* A CLI's mark (src/shared/provider-marks.js). */
export function ProviderLogo({ id, className = 'size-3.5' }) {
  const mark = MARKS[id];
  if (!mark) return null;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={`shrink-0 ${className}`} fill={mark.fill || 'currentColor'} fillRule={mark.rule || 'evenodd'}>
      <path d={mark.d} />
    </svg>
  );
}
