// This canonical identifier travels from the public form through dispatch,
// result storage and polling. Never interpret it as an arbitrary clone URL.
export function parseSource(value) {
  if (typeof value !== 'string' || value.length > 500) return null;
  const match = /^github:([a-z0-9][a-z0-9-]*)\/([a-z0-9_][a-z0-9_.-]*)(?:\/tree\/([\w][\w.-]*)(?:\/([\w.-]+(?:\/[\w.-]+)*))?)?$/.exec(value);
  if (!match || (match[4] || '').split('/').some(s => s === '.' || s === '..')) return null;
  return { repo: match[1] + '/' + match[2], ref: match[3], folder: match[4] || '' };
}
