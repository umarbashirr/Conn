'use strict';
/* What changed between two snapshots of one page, for an agent that still has
   the first. A page read again after a click is mostly the lines it had, and
   handing over all of them again is what most of a browsing turn cost.

   Lines are matched by their ref, which an element keeps for as long as its
   document lives; a line without one (a frame's heading) by its text. */

const REF = /\[ref=((?:f\d+)?e\d+)\]/;
const refOf = (line) => REF.exec(line)?.[1] || null;
const keyOf = (line) => refOf(line) || `=${line.trim()}`;

// Past this share of the whole, the changes read worse than the page does.
const WORTH = 0.6;

/**
 * @param {string[]} was the lines the reader has
 * @param {string[]} now the page's lines
 * @returns {string | null} the changes, or null when the whole page is better
 */
function snapshotDiff(was, now) {
  const before = new Map(was.map((l) => [keyOf(l), l]));
  const after = new Set(now.map(keyOf));
  const out = [];
  let same = 0;
  let last = null;      // the last line both have, which places a new one
  let said = false;     // whether the run of new lines being told says where it is
  for (const line of now) {
    const key = keyOf(line);
    const old = before.get(key);
    if (old === undefined) {
      if (!said && last) out.push(`  after [ref=${last}]:`);
      said = true;
      out.push(`+ ${line.trim()}`);
      continue;
    }
    said = false;
    if (old.trim() === line.trim()) same++;
    else out.push(`~ ${line.trim()}`);
    last = refOf(line) || last;
  }
  const gone = [...before].filter(([key]) => !after.has(key)).map(([key, line]) => (key.startsWith('=') ? line.trim() : key));
  if (gone.length) out.push(`gone: ${gone.join(', ')}`);
  const text = out.join('\n');
  if (text.length > now.join('\n').length * WORTH) return null;
  const kept = `${same} line${same === 1 ? '' : 's'} as in your last snapshot, refs still good`;
  return out.length ? `changes (+ new, ~ changed; ${kept}; full:true for all):\n${text}` : `no changes (${kept})`;
}

module.exports = { snapshotDiff, refOf };
