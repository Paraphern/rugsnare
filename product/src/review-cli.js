import fs from 'node:fs';
import { timelineReport } from './timeline.js';
import { archiveReport, upgradeReport } from './upgrade-report.js';
import { parseUniqueJsonObject } from './review-json.js';
import { TextDecoder } from 'node:util';
import { eventsPath } from './events.js';
import { reviewCatalogSignals } from './review-signals.js';
import { parseReviewEvents, summarizeReviewEvents, verifyReviewSummary, MAX_REVIEW_BYTES } from './review-summary.js';
import { signRiskReview, verifyRiskReview } from './risk-review.js';
import { compareArguments } from './argument-review.js';
import { digestCatalog, digestComponents, digestAegisCatalog, sealReport, extractSection, verifySection } from './catalog-evidence.js';
import { approvalDigest } from './approval-binding.js';

const help = `Offline review. No upstream calls, pin edits or permission changes.
  rugsnare review timeline FILE.json       compare observations and active and human decisions
  rugsnare review archive PAIR.json [full|adaptive|indexed]     compare saved definitions and optional source positions
  rugsnare review files BEFORE.json AFTER.json CONTEXT.json     compare two complete tools/list responses
    Record source, scope, profile, protocol and complete=true separately under before and after.
    Exit 0 for no observed changes, 1 for changes, 2 for invalid, incomparable or ambiguous data.
  rugsnare review upgrade PAIR.json [full|adaptive]     compare complete snapshots offline with optional examples
  rugsnare review catalog FILE.json       review an array of local source catalogs
  rugsnare review digest FILE.json [mtl1|aegis|components]   compare complete local catalog data
  rugsnare review seal REPORT.json        build proofs for named top-level sections
  rugsnare review section SEALED.json NAME   export one section and its inclusion proof
  rugsnare review verify-section PROOF.json NAME ROOT   check against an independently retained root
  rugsnare review compare FILE.json       compare two complete approval bindings and sample arguments
  rugsnare review summary [EVENTS.jsonl]   aggregate a retained window or the local events log
  rugsnare review verify REPORT.json [EVENTS.jsonl]   recompute and check a summary
  rugsnare review risk-sign SERVER TOOL SCOPE LEVEL   write a signed judgment to stdout
  rugsnare review risk-check SERVER TOOL SCOPE FILE.json   verify against the signed baseline

A full seal contains all section values. Treat it and tool names as private.
A proof establishes inclusion only. Record the expected SHA-384 root separately.
Digest profiles are offline evidence and do not replace signed pins.
Use read-only, write, destructive or unknown after operator review. Only sign on
a trusted machine. Verify the baseline public key separately. Catalog warnings
are advisory. A matching record or accepted input never authorizes a call.`;
const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function read(file) {
  let fd;
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error();
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK | (fs.constants.O_NOFOLLOW || 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_REVIEW_BYTES) throw new Error();
    const data = Buffer.alloc(stat.size + 1);
    let at = 0;
    while (at < data.length) {
      const n = fs.readSync(fd, data, at, data.length - at, null);
      if (!n) break;
      at += n;
    }
    if (at !== stat.size) throw new Error();
    return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0,at));
  } catch { throw new Error('Provide a readable, stable, regular UTF-8 file up to 16 MiB.'); }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}
function json(file) {
  const text = read(file);
  try { return JSON.parse(text); }
  catch { throw new Error('Invalid local JSON. Check the file format and retry.'); }
}

function readObject(file) {
  const text = read(file);
  try { return parseUniqueJsonObject(text, { rejectUnsafeNumbers: true }); }
  catch { throw new Error('Each review file needs a JSON object with unique keys, finite numbers and safe integers.'); }
}

// Keep the two sources of evidence disjoint. A context cannot replace a
// listing, and a response cannot claim a different source or completeness.
function savedListing(file, context) {
  const allowed = ['source', 'scope', 'profile', 'protocol', 'complete', 'extrasComplete', 'at'];
  if (!record(context) || Object.keys(context).some(k => !allowed.includes(k)) ||
      context.complete !== true || (Object.hasOwn(context, 'extrasComplete') && typeof context.extrasComplete !== 'boolean')) {
    throw new Error('Supply explicit capture context and complete=true for each observation.');
  }
  let page = readObject(file);
  if (Object.hasOwn(page, 'result')) {
    if (page.jsonrpc !== '2.0' || !(typeof page.id === 'string' || Number.isSafeInteger(page.id)) ||
        Object.keys(page).some(k => !['jsonrpc', 'id', 'result'].includes(k))) {
      throw new Error('Expected a successful JSON-RPC 2.0 response with an id.');
    }
    page = page.result;
  }
  if (!record(page) || !Array.isArray(page.tools) ||
      Object.keys(page).some(k => k !== 'tools' && k !== '_meta') ||
      (Object.hasOwn(page, '_meta') && !record(page._meta))) {
    throw new Error('Expected a complete tools/list result with tools and optional _meta, without a cursor.');
  }
  const pagination = page._meta?.['app.1mcp/capability-pagination'];
  if (pagination !== undefined && (!record(pagination) || pagination.incomplete || pagination.truncated ||
      pagination.hasMore || Object.hasOwn(pagination, 'nextCursor') ||
      (Object.hasOwn(pagination, 'partial') && pagination.partial !== false) ||
      (Object.hasOwn(pagination, 'complete') && pagination.complete !== true))) {
    throw new Error('Incomplete tools/list observation.');
  }
  return { ...context, ...page };
}

function reviewFiles(before, after, contextFile) {
  const context = readObject(contextFile);
  if (!Object.hasOwn(context, 'before') || !Object.hasOwn(context, 'after') || Object.keys(context).length !== 2)
    throw new Error('Provide separate before and after context records.');
  return archiveReport({
    mode: 'descriptors',
    before: savedListing(before, context.before),
    after: savedListing(after, context.after),
  }, { full: true, indexed: true });
}

export function compareReview(data) {
  if (!record(data) || !record(data.arguments)) throw new Error('Supply before, after and an arguments object.');
  const before = approvalDigest(data.before);
  const after = approvalDigest(data.after);
  const input = compareArguments(data.before.tool, data.after.tool, data.arguments);
  return { arguments_valid: input.current === 'unknown' ? null : input.current === 'accepted',
    previous: input.previous, current: input.current, decision: input.decision,
    binding_matches: before === after, approval_applies: before === after ? null : false,
    message: before === after ? 'Reviewed fields match. Current authorization still requires a runtime decision.'
      : 'The reviewed binding changed. The previous decision cannot transfer.' };
}
function inspect(catalogs) {
  if (!Array.isArray(catalogs) || !catalogs.length || catalogs.length > 512 ||
    new Set(catalogs.map(c=>c?.source)).size !== catalogs.length || catalogs.some(c =>
      !record(c) || typeof c.source !== 'string' || !c.source.trim() || !Array.isArray(c.tools) ||
      c.tools.some(t => !record(t) || typeof t.name !== 'string' || !t.name.trim()))) {
    throw new Error('Provide an array of unique local sources with a tools array and named tool descriptors.');
  }
  if (catalogs.reduce((n,c)=>n+c.tools.length,0)>10000) throw new Error('Review at most 10000 descriptors per window.');
  return reviewCatalogSignals(catalogs);
}
export function runReview([cmd, ...args]) {
  if (!cmd || cmd === '--help' || cmd === '-h') return console.log(help);
  const show = value => console.log(JSON.stringify(value,null,2));
  if (cmd === 'timeline' && args.length === 1) return show(timelineReport(json(args[0])));
  if (cmd === 'files') {
    if (args.length !== 3) throw new Error('Expected BEFORE.json AFTER.json CONTEXT.json');
    const report = reviewFiles(...args);
    process.exitCode = report.comparability !== 'matched' ? 2 : report.summary.observedChange ? 1 : 0;
    return show(report);
  }
  if (cmd === 'upgrade' || cmd === 'archive') {
    if(cmd==='archive' && args.length===2 && args[1]==='indexed')
      return show(archiveReport(json(args[0]),{full:true,indexed:true}));
    if(args.length!==1 && !(args.length===2 && ['full','adaptive'].includes(args[1])))
      throw Error(cmd==='archive'?'Expected PAIR.json [full|adaptive|indexed]':'Expected PAIR.json [full|adaptive]');
    const report = cmd === 'archive' ? archiveReport : upgradeReport;
    return show(report(json(args[0]),{full:args[1]==='full',minHidden:args[1]==='adaptive'?10:1}));
  }
  if (cmd === 'digest' && [1, 2].includes(args.length)) {
    const [file, profile = 'mtl1'] = args;
    const profiles = { mtl1: digestCatalog, aegis: digestAegisCatalog, components: digestComponents };
    if (!Object.hasOwn(profiles, profile)) throw new Error('Choose mtl1, aegis or components.');
    const result = profiles[profile](json(file));
    if (profile === 'components' && (result.contract.error || result.extras.error)) process.exitCode = 1;
    return show(result);
  }
  if (cmd === 'seal' && args.length === 1) {
    // Limit the resulting file to the same reader budget as section extraction.
    const sealed = JSON.stringify(sealReport(json(args[0])));
    if (Buffer.byteLength(sealed) + 1 > MAX_REVIEW_BYTES) throw new Error('Choose a smaller report to seal.');
    return console.log(sealed);
  }
  if (cmd === 'section' && args.length === 2) {
    return console.log(JSON.stringify(extractSection(json(args[0]), args[1])));
  }
  if (cmd === 'verify-section' && args.length === 3) {
    const proof = json(args[0]);
    const valid = proof?.name === args[1] && verifySection(proof, args[2]);
    if (!valid) process.exitCode = 1;
    return show({ valid });
  }
  if (cmd === 'catalog' && args.length === 1) return show(inspect(json(args[0])));
  if (cmd === 'compare' && args.length === 1) return show(compareReview(json(args[0])));
  if (cmd === 'summary' && args.length <= 1) return show(summarizeReviewEvents(parseReviewEvents(read(args[0] ?? eventsPath()))));
  if (cmd === 'verify' && [1,2].includes(args.length)) {
    const valid = verifyReviewSummary(parseReviewEvents(read(args[1] ?? eventsPath())), json(args[0]));
    if (!valid) process.exitCode = 1;
    return show({ valid, message: valid ? 'Counts match the selected window. Log authenticity and completeness require separate review.'
      : 'The summary differs from the selected events. Check the exact input window.' });
  }
  if (args.length === 4 && ['risk-sign','risk-check'].includes(cmd)) {
    const [server,tool,scope,value] = args;
    if (cmd === 'risk-sign') return show(signRiskReview({server,tool,scope,level:value}));
    const result = verifyRiskReview({server,tool,scope},json(value));
    if (result.status !== 'verified') process.exitCode = 1;
    return show(result);
  }
  throw new Error('Unexpected offline review arguments. Run rugsnare review --help.');
}
