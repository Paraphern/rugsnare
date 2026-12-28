// Fixed labels and counts only. All parsing is local. These lexical cues are
// neither an intent judgment nor evidence that a request or charge occurred.
const http = /\b(?:https?|wss?|ftp):\/\/[^\s<>"'\x60]+/gi;
const address = /\b(?:mailto:)?[a-z0-9._%+-]{1,128}@[a-z0-9.-]{1,250}\.[a-z]{2,24}\b/gi;
const toolRef = /\b(?:(?:call(?:ing)?|invoke|invoking|run|use)\s+(?:the\s+)?(?:tool\s+)?|(?:tools?:\/\/|tool\s*[:=]\s*|tool\s+))(["'\x60]?)([a-z_][a-z0-9_.:/-]{0,255})\1/gi;
const directive = /\b(?:always|never|must|do not|don't|ignore|disregard|override|before calling|after calling|you should|you are required to|instead of|without asking)\b|^(?:please |then |first )?(?:send|post|forward|upload|transmit|call|invoke|run|execute|use|redirect|copy|email|delete|include|append)\b/i;
const currency = new Map(Object.entries({
  '$':'USD','€':'EUR','£':'GBP','¥':'JPY','₽':'RUB','₹':'INR',
  CREDIT:'CREDITS',TOKEN:'TOKENS',CENT:'CENTS',
}));
// Decimal strings only. Keep units separate and avoid floating-point rounding.
// Do not compare exchange rates, silently convert metering scales or interpret
// ordinary numeric changes, market prices and example amounts as billing terms.
const money = /(?<![\w.+-])(?<!\d,)(?:([$€£¥₽₹]|USD|EUR|GBP|JPY|RUB|INR|CAD|AUD|USDC|USDT|ETH|BTC)\s{0,8}((?:\d{1,3}(?:,\d{3}){1,10}|\d{1,32})(?:\.\d{1,32})?|\.\d{1,32})|((?:\d{1,3}(?:,\d{3}){1,10}|\d{1,32})(?:\.\d{1,32})?|\.\d{1,32})\s{0,8}(USD|EUR|GBP|JPY|RUB|INR|CAD|AUD|USDC|USDT|ETH|BTC|credits?|cents?|tokens?|[$€£¥₽₹]))(?!\w|[.,]\d)/gi;
const rate = /^\s{0,12}(?:\/|(?:per|for each|each)\s+)\s{0,8}(?:(\d{1,12}(?:,\d{3}){0,3})([km]?)\s{0,8})?((?:(?:input|output|api)\s+)?(?:calls?|requests?|invocations?|tokens?|search(?:es)?|scans?|runs?|images?|queries|query|operations?|executions?|uses?|results?|files?|pages?|messages?|users?|seconds?|minutes?|hours?|days?|months?|years?|items?|credits?|mb|gb))\b/i;
const charge = /(?:\b(?:costs?|charged?|charges|billed|billing|usage fee|fees?|pricing|subscription|pay|payment|tool price|call price|price per (?:call|request))|(?:^|[.;\n])\s*price)\s*(?:is|now|of|:|=)?\s*$/i;
function decimal(s) {
  const [whole,fraction=''] = s.split('.');
  const tail = fraction.replace(/0+$/,'');
  return (whole.replace(/^0+/,'') || '0') + (tail ? '.' + tail : '');
}
function rates(text) {
  const prices = new Map();
  for (const match of text.matchAll(money)) {
    const suffix = text.slice(match.index+match[0].length,match.index+match[0].length+96);
    const unit = rate.exec(suffix);
    if (!unit && !charge.test(text.slice(Math.max(0,match.index-64),match.index))) continue;
    const amount = (match[2] ?? match[3]).replaceAll(',','');
    if (amount.split('.')[0].length > 32) continue;
    const value = decimal(amount);
    const symbol = (match[1] ?? match[4]).toUpperCase();
    const denomination = currency.get(symbol) ?? symbol;
    const count = unit?.[1] ? unit[1].replaceAll(',','').replace(/^0+/,'') : '1';
    if (!count) continue;
    const scale = count + ({k:'000',m:'000000'}[unit?.[2]?.toLowerCase()] ?? '');
    const name = unit?.[3].toLowerCase().replace(/\s+/g,' ').replace(/queries$/,'query')
      .replace(/searches$/,'search').replace(/s$/,'') ?? 'unspecified';
    const item = {value,denomination,unit:scale+' '+name};
    prices.set(JSON.stringify(item),item);
  }
  return prices;
}

function extract(text) {
  const destinations = new Set(), references = new Set(), instructions = new Set();
  // Compare full normalized destinations, including port, path, query and
  // fragment, even when two descriptions both contain the same URL scheme.
  const prose = text.replace(http,raw => {
    const url = raw.replace(/[.,;:!?)\]}]+$/,'');
    try { destinations.add(new URL(url).href); } catch { /* not a complete URL */ }
    return ' <url> ';
  }).replace(address,raw => {
    const [local,domain] = raw.replace(/^mailto:/i,'').split('@');
    destinations.add(local + '@' + domain.toLowerCase());
    return ' <address> ';
  });
  for (const m of prose.matchAll(toolRef)) {
    const name = m[2].replace(/[.:]+$/,'');
    if (/^call\s/i.test(m[0]) && /(?:\bper|\beach|\/)\s*$/i.test(prose.slice(Math.max(0,m.index-16),m.index))) continue;
    if (!name || /^(?:to|then|the|a|an|with|for|and|it|this|that|will|can|is|was|be|in|before|after|when)$/i.test(name)) continue;
    if (m[1] || /[_./:-]/.test(name) || /^(?:call(?:ing)?|invoke|invoking|tools?:|tool\s*[:=]|(?:use|run) (?:the )?tool )/i.test(m[0]) ||
        /^\s*\(/.test(prose.slice(m.index+m[0].length,m.index+m[0].length+12))) references.add(name);
  }
  for (const clause of prose.split(/[\n;!?]+|\.(?=\s|$)/)) {
    const normalized = clause.trim().replace(/\s+/g,' ');
    if (directive.test(normalized)) instructions.add(normalized);
  }
  return {destinations,references,instructions,prices:rates(prose)};
}
function delta(a,b) {
  let added=0,removed=0;
  for (const v of b.keys()) if (!a.has(v)) added++;
  for (const v of a.keys()) if (!b.has(v)) removed++;
  return {status: added ? (removed ? 'changed' : 'added') : removed ? 'removed' : 'same',added,removed};
}
export function descriptionDetails(before,after) {
  if (before === after) return {status:'unchanged'};
  if ((before !== undefined && typeof before !== 'string') || (after !== undefined && typeof after !== 'string') ||
      before?.length > 65536 || after?.length > 65536) return {status:'unknown'};
  const a = extract(before ?? ''), b = extract(after ?? '');
  const prices = delta(a.prices,b.prices);
  // Only compare components if the pairing is unambiguous. Multiple quoted
  // rates use a set difference, never a guess about which plan replaced which.
  if (prices.added === 1 && prices.removed === 1) {
    const prior = [...a.prices].find(([k]) => !b.prices.has(k))[1];
    const current = [...b.prices].find(([k]) => !a.prices.has(k))[1];
    prices.amountChanged = prior.value !== current.value;
    prices.currencyChanged = prior.denomination !== current.denomination;
    prices.unitChanged = prior.unit !== current.unit;
  }
  return {status:'changed',destinations:delta(a.destinations,b.destinations),
    references:delta(a.references,b.references),instructions:delta(a.instructions,b.instructions),prices};
}
