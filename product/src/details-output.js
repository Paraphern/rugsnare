// The consumer expects the old output contract. Compare possible declared
// values, not sampled responses. This bounded subset has no references,
// combinators, format assertions, defaults that transform data or recursion.
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (o,k) => Object.hasOwn(o,k);
const types = ['object','array','string','boolean','number','integer','null'];
const keywords = new Set(['type','properties','required','additionalProperties','items','enum','const',
  'description','title','default','examples','$comment','$schema']);
const dialects = new Set(['https://json-schema.org/draft/2020-12/schema',
  'https://json-schema.org/draft/2019-09/schema','http://json-schema.org/draft-07/schema#']);
const scalar = v => v === null || typeof v === 'string' || typeof v === 'boolean' ||
  (Number.isFinite(v) && (!Number.isInteger(v) || Number.isSafeInteger(v)));
const typeOf = x => x === null ? 'null' : Number.isInteger(x) ? 'integer' : typeof x;
const subset = (a,b) => [...a].every(x => b.has(x));
const distinct = xs => Array.isArray(xs) && new Set(xs).size === xs.length;
const any = { types:new Set(types), required:new Set(), props:new Map(), open:true };

// Unsupported or contradictory schemas are unknown, even in optional fields.
// Every represented set must be nonempty for the subset tests below.
function compile(schema, budget, depth=0) {
  if (++budget.nodes > 4096 || depth > 32 || !record(schema) ||
      Object.keys(schema).some(k => !keywords.has(k))) return null;
  if (own(schema,'$schema') && (depth || !dialects.has(schema.$schema))) return null;
  if (['title','description','$comment'].some(k => own(schema,k) && typeof schema[k] !== 'string') ||
      (own(schema,'examples') && !Array.isArray(schema.examples))) return null;
  const raw = !own(schema,'type') ? types : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (!raw.length || !distinct(raw) || !raw.every(t => types.includes(t))) return null;
  const out = { types:new Set(raw), required:new Set(), props:new Map(), open:true };
  if (out.types.has('number')) out.types.add('integer');
  if (own(schema,'enum') || own(schema,'const')) {
    if (own(schema,'enum') && own(schema,'const')) return null;
    const values = own(schema,'enum') ? schema.enum : [schema.const];
    if (!Array.isArray(values) || !values.length || values.length > 1024 || !distinct(values) ||
        !values.every(v => scalar(v) && out.types.has(typeOf(v)))) return null;
    out.values = new Set(values);
    out.types = new Set(values.map(typeOf));
  }
  if (['properties','required','additionalProperties'].some(k => own(schema,k))) {
    if (!out.types.has('object')) return null;
    if (own(schema,'additionalProperties')) {
      if (typeof schema.additionalProperties !== 'boolean') return null;
      out.open = schema.additionalProperties;
    }
    if (own(schema,'properties')) {
      if (!record(schema.properties)) return null;
      for (const [k,v] of Object.entries(schema.properties)) {
        const prop = compile(v,budget,depth+1);
        if (!prop) return null;
        out.props.set(k,prop);
      }
    }
    if (own(schema,'required')) {
      const keys = schema.required;
      if (!distinct(keys) || keys.some(k => typeof k !== 'string' || (!out.open && !out.props.has(k)))) return null;
      out.required = new Set(keys);
    }
  }
  if (own(schema,'items')) {
    if (!out.types.has('array')) return null;
    out.items = compile(schema.items,budget,depth+1);
    if (!out.items) return null;
  }
  return out;
}

// Mark differences in both directions. Values, keys and example data never
// appear in the report. An unconstrained object admits undeclared properties.
function outside(x,y,mark) {
  if (x === y) return;
  if (x.types.has('null') && !y.types.has('null')) mark('null');
  if ([...x.types].some(t => t !== 'null' && !y.types.has(t))) mark('type');
  if (y.values) {
    if (x.values) {
      if (!subset(x.values,y.values)) mark('enum');
    } else {
      for (const t of x.types) {
        if (t === 'null' && y.values.has(null)) continue;
        if (t === 'boolean' && y.values.has(true) && y.values.has(false)) continue;
        mark('enum');
      }
    }
  }
  if (x.types.has('array') && y.types.has('array')) outside(x.items ?? any,y.items ?? any,mark);
  if (!x.types.has('object') || !y.types.has('object')) return;
  if (!subset(y.required,x.required)) mark('required');
  if (x.open && !y.open) mark('additionalProperties');
  for (const k of new Set([...x.props.keys(), ...y.props.keys()])) {
    const a = x.props.get(k) ?? (x.open ? any : null);
    const b = y.props.get(k) ?? (y.open ? any : null);
    if (a && !b) mark('property');
    else if (a && b) outside(a,b,mark);
  }
}

export function outputDetails(before,after) {
  const unknown = status => ({status,compatibility:'unknown',signals:[]});
  if (!own(before,'outputSchema')) return unknown(own(after,'outputSchema') ? 'added' : 'not_declared');
  if (!own(after,'outputSchema')) return unknown('removed');
  const a = compile(before.outputSchema,{nodes:0}), b = compile(after.outputSchema,{nodes:0});
  if (!a || !b || before.outputSchema.$schema !== after.outputSchema.$schema) return unknown('unknown');
  const wider = new Set(), narrower = new Set();
  outside(b,a,s => wider.add(s));
  outside(a,b,s => narrower.add(s));
  const reason = (k,wider) => {
    if (k === 'required') return wider ? 'no_longer_required' : 'newly_required';
    if (k === 'null') return wider ? 'null_added' : 'null_removed';
    return k + (wider ? '_widened' : '_narrowed');
  };
  const signals = [...wider].map(k => reason(k,true)).concat([...narrower].map(k => reason(k,false))).sort();
  const status = wider.size ? (narrower.size ? 'mixed' : 'widened') : (narrower.size ? 'narrowed' : 'equivalent');
  return {status,compatibility:wider.size ? 'may_break' : 'preserved',signals};
}
