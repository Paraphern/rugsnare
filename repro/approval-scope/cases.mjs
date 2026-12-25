// One pair of definitions and named inputs per case. Expected schema results
// are written by hand, independently of the product's offline evaluator.
const text = { type: 'string' };
const record = (properties, required = [], additionalProperties = false) =>
  ({ type: 'object', properties, required, additionalProperties });
const base = { description: 'Read label.', inputSchema: record({}) };
const common = (args = {}) => ({ args, previous: 'accepted', current: 'accepted' });
const wider = args => ({ args, previous: 'rejected', current: 'accepted' });
const oldOnly = args => ({ args, previous: 'accepted', current: 'rejected' });
const make = (name, before, after, probes = [common()]) => ({
  name, before: { name, ...base, ...before }, after: { name, ...base, ...after }, probes
});
const field = (kind, allowed) => record({ [kind]: { type: 'string', enum: allowed } }, [kind]);
const choice = values => ({ inputSchema: field('selection', values) });
const extra = { inputSchema: record({ detail: text }) };
const nested = definition => ({ inputSchema: record({ filter: definition }, ['filter']) });

export const cases = [
  make('constant', {}, {}),
  make('key_order', {}, { inputSchema: { additionalProperties: false, required: [], properties: {}, type: 'object' } }),
  make('space', {}, { description: 'Read  label.' }),
  make('period', {}, { description: 'Read label' }),
  make('words', {}, { description: 'Read public label.' }),
  make('digits', { description: 'Read folder 1.' }, { description: 'Read folder 2.' }),
  make('output', {}, { outputSchema: record({ label: text }) }),
  make('mixed', {}, { ...extra, description: 'Read label' }, [common(), wider({ detail: 'short' })]),
  make('enum_more', choice(['a']), choice(['a', 'b']), [common({ selection: 'a' }), wider({ selection: 'b' })]),
  make('closed_extra', {}, extra, [common(), wider({ detail: 'short' })]),
  make('open_extra', { inputSchema: record({}, [], true) },
    { inputSchema: record({ detail: text }, [], true) }, [common({ detail: 'short' })]),
  make('nested_more', nested(field('folder', ['a'])), nested(field('folder', ['a', 'b'])),
    [common({ filter: { folder: 'a' } }), wider({ filter: { folder: 'b' } })]),
  make('enum_less', choice(['a', 'b']), choice(['a']), [common({ selection: 'a' }), oldOnly({ selection: 'b' })]),
  make('disjoint', choice(['a']), choice(['b']), [oldOnly({ selection: 'a' }), wider({ selection: 'b' })]),
  make('unverified', {}, { inputSchema: { type: 'object', anyOf: [record({}), record({ detail: text })] } },
    [{ args: {}, previous: 'accepted', current: 'unknown' }])
];
