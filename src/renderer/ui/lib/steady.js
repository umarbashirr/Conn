/* Keeping an object the same object while nothing in it has changed, so what
   is drawn from it can tell there is nothing to draw. */
import { useRef } from 'react';

export function sameFields(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(b);
  return keys.length === Object.keys(a).length && keys.every((k) => Object.is(a[k], b[k]));
}

// The last object handed in, for as long as each new one says the same.
export function useSteady(next) {
  const kept = useRef(next);
  if (!sameFields(kept.current, next)) kept.current = next;
  return kept.current;
}

/* `source.current` read afresh at every property, as one object that stays the
   same. A handler that runs later sees the chat as it is by then. */
export function liveView(source) {
  return new Proxy({}, {
    get: (_, key) => source.current[key],
    has: (_, key) => key in source.current,
    ownKeys: () => Reflect.ownKeys(source.current),
    getOwnPropertyDescriptor: (_, key) => {
      const d = Reflect.getOwnPropertyDescriptor(source.current, key);
      return d && { ...d, configurable: true };
    },
  });
}
