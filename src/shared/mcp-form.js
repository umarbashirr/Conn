'use strict';
/* An MCP server asking the person something (an elicitation), as the question
   card every agent's questions already draw in, so the chat, the phone and the
   Conn bar can all answer it. Claude and codex both hand over MCP's own shape:
   a message and a flat JSON schema whose fields are text, numbers, booleans
   or choices.

   formOf returns null when there is nothing to fill in. Otherwise it is
   { input, read }: `input` is the card's, and `read(answers)` turns what the
   card sent back into the values the schema asks for, or says what is wrong
   with them. */

// A field's choices as { label, value }, or null for one that is typed.
function choicesOf(f) {
  if (f.type === 'boolean') return [{ label: 'Yes', value: true }, { label: 'No', value: false }];
  const src = f.type === 'array' ? f.items || {} : f;
  const titled = src.oneOf || src.anyOf;
  if (Array.isArray(titled)) return titled.map((o) => ({ label: String(o.title ?? o.const), value: o.const }));
  if (Array.isArray(src.enum)) return src.enum.map((v, i) => ({ label: String(src.enumNames?.[i] ?? v), value: v }));
  return null;
}

const FORMATS = {
  email: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'an email address'],
  uri: [{ test: (s) => URL.canParse(s) }, 'a full web address'],
  date: [/^\d{4}-\d{2}-\d{2}$/, 'a date such as 2026-01-31'],
  'date-time': [{ test: (s) => !Number.isNaN(Date.parse(s)) }, 'a date and time'],
};

// The typed value of one answer, or { problem }.
function valueOf(f, name, said) {
  const choices = choicesOf(f);
  if (f.type === 'array') {
    // The card joins several picks with ", ", which a label may hold itself.
    let left = said;
    const picked = [];
    for (const c of [...choices || []].sort((a, b) => b.label.length - a.label.length)) {
      const at = `, ${left}, `.indexOf(`, ${c.label}, `);
      if (at < 0) continue;
      picked.push(c.value);
      left = `, ${left}, `.replace(`, ${c.label}, `, ', ').replace(/^(, )+|(, )+$/g, '');
    }
    if (left.trim()) return { problem: `“${name}” needs an answer from the list` };
    if (f.minItems > picked.length) return { problem: `“${name}” needs at least ${f.minItems}` };
    if (f.maxItems != null && picked.length > f.maxItems) return { problem: `“${name}” needs at most ${f.maxItems}` };
    return { value: picked };
  }
  if (choices) {
    const hit = choices.find((c) => c.label === said) || choices.find((c) => c.label.toLowerCase() === said.toLowerCase());
    return hit ? { value: hit.value } : { problem: `“${name}” needs an answer from the list` };
  }
  if (f.type === 'number' || f.type === 'integer') {
    const n = Number(said);
    if (!Number.isFinite(n) || (f.type === 'integer' && !Number.isInteger(n))) return { problem: `“${name}” needs a ${f.type === 'integer' ? 'whole number' : 'number'}` };
    if (f.minimum != null && n < f.minimum) return { problem: `“${name}” must be ${f.minimum} or more` };
    if (f.maximum != null && n > f.maximum) return { problem: `“${name}” must be ${f.maximum} or less` };
    return { value: n };
  }
  if (f.minLength > said.length) return { problem: `“${name}” needs at least ${f.minLength} characters` };
  if (f.maxLength != null && said.length > f.maxLength) return { problem: `“${name}” must be ${f.maxLength} characters or fewer` };
  const format = FORMATS[f.format];
  if (format && !format[0].test(said)) return { problem: `“${name}” needs ${format[1]}` };
  return { value: said };
}

function formOf({ server, message, schema }, problem = '') {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const required = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const fields = [];
  const seen = new Set();
  for (const [key, f] of Object.entries(props)) {
    if (!f || typeof f !== 'object') continue;
    const name = String(f.title || key);
    const optional = !required.has(key);
    // Answers come back keyed by the question's words, so no two may match.
    let question = `${name}${f.description ? `: ${f.description}` : ''}${optional ? ' (optional)' : ''}`;
    if (seen.has(question)) question = `${question} [${key}]`;
    seen.add(question);
    fields.push({ key, f, name, question, optional });
  }
  if (!fields.length) return null;
  const input = {
    from: server,
    note: [problem, message].filter(Boolean).join('\n'),
    questions: fields.map(({ f, name, question, optional }) => ({
      question,
      header: name,
      options: (choicesOf(f) || []).map((c) => ({ label: c.label, ...(c.value === f.default && { description: 'Suggested' }) })),
      multiSelect: f.type === 'array',
      only: true,
      ...(optional && { optional: true }),
    })),
  };
  const read = (answers = {}) => {
    const content = {};
    for (const { key, f, name, question, optional } of fields) {
      const said = String(answers[question] ?? '').trim();
      if (!said) {
        if (!optional) return { problem: `“${name}” needs an answer` };
        continue;
      }
      const got = valueOf(f, name, said);
      if (got.problem) return got;
      content[key] = got.value;
    }
    return { content };
  };
  return { input, read };
}

module.exports = { formOf };
