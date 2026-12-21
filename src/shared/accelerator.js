'use strict';
/* An Electron accelerator with at least one modifier, so a global shortcut
   never takes a bare key from every other app. */
const MODIFIERS = new Set(['Command', 'Cmd', 'Control', 'Ctrl', 'CommandOrControl', 'CmdOrCtrl', 'Alt', 'Option', 'AltGr', 'Shift', 'Super', 'Meta']);
const KEY = /^([A-Z0-9]|F([1-9]|1[0-9]|2[0-4])|Plus|Space|Tab|Backspace|Delete|Insert|Return|Enter|Up|Down|Left|Right|Home|End|PageUp|PageDown|Escape|Esc|[)!@#$%^&*(:;<=>?_{}|~,.\/`'"\[\]-])$/;
function isAccelerator(s) {
  if (typeof s !== 'string' || s.length > 80) return false;
  const parts = s.split('+');
  const key = parts.pop();
  return parts.length > 0 && parts.every((p) => MODIFIERS.has(p)) && new Set(parts).size === parts.length && KEY.test(key);
}

module.exports = { isAccelerator };
