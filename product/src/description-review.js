// A deliberately small grammar for plain sentences. A difference in words,
// spacing at a boundary, punctuation inside the text or a mixed edit stays
// subject to normal drift checks. Never collapse arbitrary Unicode whitespace.
const prose = /^\p{Lu}\p{Ll}+(?: +\p{Ll}+)+\.?$/u;
export function formatChange(before, after) {
  if (before.length > 512 || after.length > 512 || !prose.test(before) || !prose.test(after)) return null;
  if (before + '.' === after || after + '.' === before) return 'RS_DESCRIPTION_PERIOD';
  return before.replace(/ +/g, ' ') === after.replace(/ +/g, ' ') ? 'RS_DESCRIPTION_SPACING' : null;
}

// Report the text comparison separately from schema direction and enforcement.
export function describeTextChange(before, after) {
  const format = typeof before === 'string' && typeof after === 'string'
    ? formatChange(before, after) : null;
  if (format) return {
    kind: 'FORMAT_CANDIDATE',
    code: format,
    message: 'A narrow formatting edit was observed. Verify the complete approved contract and applicable mode before accepting.'
  };
  return {
    kind: 'REVIEW_REQUIRED',
    code: 'RS_DESCRIPTION_CHANGED',
    message: 'Tool wording changed beyond narrow formatting. Review its meaning and authority before approval. This is not a malware verdict.'
  };
}
