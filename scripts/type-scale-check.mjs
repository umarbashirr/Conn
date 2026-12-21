#!/usr/bin/env node
// Fails when the renderer uses a text size, line height, letter-spacing or weight off the type scale.
// The scale lives in src/renderer/ui/index.css (@theme static) and docs/plans/redesign/plan.md.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const dir = join(root, 'src/renderer');
const SIZES = new Set([11, 12, 13, 14, 15, 16, 18, 22, 28, 48]);

const rules = [
  { re: /\btext-\[(\d+(?:\.\d+)?)px\](?![\w-])/g, bad: (m) => !SIZES.has(Number(m[1])), why: 'text size off the scale (11 12 13 14 15 16 18 22 28 48)' },
  { re: /\bleading-\[\d*\.?\d+\](?![\w-])/g, bad: () => true, why: 'use leading-tight, -snug, -normal or -prose (px heights that pin a box are fine)' },
  { re: /\btracking-\[[^\]]+\]/g, bad: () => true, why: 'use tracking-tighter, -tight or -wide' },
  { re: /\btracking-(?:wider|widest)\b/g, bad: () => true, why: 'use tracking-wide' },
  { re: /\bfont-\[\d+\]/g, bad: () => true, why: 'use font-normal, -medium or -semibold' },
];

const files = [];
const walk = (d) => {
  for (const name of readdirSync(d)) {
    const p = join(d, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(jsx?|tsx?)$/.test(name)) files.push(p);
  }
};
walk(dir);

const hits = [];
for (const file of files) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    for (const rule of rules) {
      for (const m of line.matchAll(rule.re)) {
        if (rule.bad(m)) hits.push(`${relative(root, file)}:${i + 1}  ${m[0]}  ${rule.why}`);
      }
    }
  });
}

if (hits.length) {
  console.log(hits.join('\n'));
  console.log(`FAIL ${hits.length} off-scale type classes`);
  process.exit(1);
}
console.log(`PASS ${files.length} files on the type scale`);
