import { VIEW, ORANGE, INK, BODY, ANTENNA, SMILE, EYES } from '../../../shared/conn-mark';

/* Conn's bot. The antenna is currentColor, so it follows the text it sits
   beside; the bubble and the face keep their own colours in both themes. */
export function ConnMark({ className }) {
  return (
    <svg viewBox={VIEW} className={className} overflow="visible" aria-hidden="true">
      <path d={ANTENNA} stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      <circle cx="32" cy="-5.5" r="5" fill={ORANGE} />
      <path d={BODY} fill={ORANGE} />
      {EYES.map((x) => (
        <g key={x}>
          <ellipse cx={x} cy="29" rx="7" ry="8.4" fill="#fff" />
          <circle cx={x + 1} cy="30" r="4.2" fill={INK} />
          <circle cx={x + 2.6} cy="28" r="1.4" fill="#fff" />
        </g>
      ))}
      <path d={SMILE} fill="none" stroke={INK} strokeWidth="2.8" strokeLinecap="round" />
    </svg>
  );
}
