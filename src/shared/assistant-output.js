'use strict';
// CommonJS so main can replay a transcript with the same rules the window uses.
const HAS_FINAL_ANSWER_TAG = /<\/?final_answer>/i;
const FINAL_ANSWER_TAG = /<\/?final_answer>/gi;
const FILE_REFERENCE = /^\/?[\w.@+-]+(?:\/[\w.@+-]+)+(?::\d+(?:-\d+)?)?$/;

function isInternalAnswerArtifact(text) {
  if (typeof text !== 'string' || !HAS_FINAL_ANSWER_TAG.test(text)) return false;

  const content = text.replace(FINAL_ANSWER_TAG, '').trim();
  if (!content) return true;

  const references = content.split(/\s+/).filter(Boolean);
  return references.length >= 2 && references.every((reference) => FILE_REFERENCE.test(reference));
}

// Codex ends a turn in a browser with a line for its own app, such as
// ::browser-complete{title="…"}. It says nothing to a reader. While it is still
// being typed it has no closing brace yet.
const APP_DIRECTIVE = /^[ \t]*::browser-complete\{[^\n]*(?:\n|$)/gm;

function withoutAppDirectives(text) {
  if (typeof text !== 'string' || !text.includes('::browser-complete{')) return text;
  return text.replace(APP_DIRECTIVE, '').trimEnd();
}

module.exports = { isInternalAnswerArtifact, withoutAppDirectives };
