// Count member separators outside strings. A duplicate property would
// collapse during decoding and hide one of the values being reviewed.
export function parseUniqueJsonObject(raw, { rejectUnsafeNumbers = false } = {}) {
  let members = 0, quoted = false;
  for (let i = 0; i < raw.length; i++) {
    if (quoted && raw[i] === '\\') i++;
    else if (raw[i] === '"') quoted = !quoted;
    else if (!quoted && raw[i] === ':') members++;
  }
  const obj = JSON.parse(raw, (_, value) => {
    // Distinct recorded integers beyond this range can decode to the same value.
    if (rejectUnsafeNumbers && typeof value === 'number' &&
        (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new Error('Expected finite numbers and safe integers.');
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length;
    return value;
  });
  if (members || !obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('Expected a JSON object with unique keys.');
  return obj;
}
