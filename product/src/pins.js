import { schemaEquivalence } from './schema-equivalence.js';
import { describeTextChange } from './description-review.js';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readJsonFile } from './jsonfile.js';
import { presentationHash, schemaHash as computeSchemaHash, proseHash as computeProseHash, outputHash as computeOutputHash } from './hash.js';
import { getVersion } from './version.js';

/**
 * Pin store: `.rugsnare/pins.json`
 *
 * servers -> name -> tools -> toolName -> { hash, description, firstSeen, approved }
 * A pin is written by `rugsnare scan` (intentional, approved) or by the
 * proxy on first sight (approved:false - needs `rugsnare approve`).
 * Drift = live hash differs from a stored pin. New tool = no pin at all.
 */

export const RUGSNARE_DIR = '.rugsnare';

export function rugsnareDir(cwd = process.cwd()) {
  return path.join(cwd, RUGSNARE_DIR);
}

export function pinsPath(cwd = process.cwd()) {
  return path.join(rugsnareDir(cwd), 'pins.json');
}

export function loadPins(cwd = process.cwd()) {
  try {
    return readJsonFile(pinsPath(cwd));
  } catch (e) {
    if (e?.code === 'ENOENT') return { version: 1, servers: {} }; // no store yet - fine
    // PR #15 class (found in the Go port, kimjooyoon): a failed read is NOT
    // an absent store. Treating permission/IO/parse failures as "no store"
    // let the next save overwrite an intact pin document - silent loss of
    // every pin from a transient error. Fail loudly instead; pins.json is
    // meant to be committed, so "restore from git" is always actionable.
    throw new Error(`pins.json unreadable or corrupt (${e.message}) - restore it from git or move it aside deliberately; treating this as absence would overwrite the store`);
  }
}

/**
 * PIN-SPEC v1.1: byte-stable serialization. Object keys are sorted
 * recursively (arrays keep order - they are sequences), so the same data
 * always produces the same bytes regardless of construction order. This is
 * what lets a third-party verifier JCS-hash pins.json as an opaque record
 * (the snyk #482 ask): re-scanning the same version must not change a byte.
 * Pretty-printed with 2-space indent - pins.json is committed to repos and
 * read by humans; pass indent 0 for the compact form used in identityHash.
 */
export function stableStringify(value, indent = 2) {
  const walk = (v, depth) => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => walk(x, depth + 1)).join(',')}]`;
    const keys = Object.keys(v).sort();
    const pad = ' '.repeat(indent * (depth + 1));
    const closePad = ' '.repeat(indent * depth);
    if (indent === 0) return `{${keys.map((k) => `${JSON.stringify(k)}:${walk(v[k], depth + 1)}`).join(',')}}`;
    const body = keys.map((k) => `${pad}${JSON.stringify(k)}: ${walk(v[k], depth + 1)}`).join(',\n');
    return `{\n${body}\n${closePad}}`;
  };
  return walk(value, 0);
}

/**
 * PIN-SPEC v1.1: the verifier policy that graded these pins (canonicalization
 * + classifier behavior). Diffing pins taken under a different policy must
 * surface a POLICY finding, never a silent re-grade: the vendor did nothing
 * wrong, the ruler changed (chrome-devtools 1.8->1.10.1 taught us this - 27
 * "BREAKINGs" that were an equivalence bug in our own grader).
 */
export function policyVersionFor() {
  return `rugsnare-${getVersion()}`;
}

/**
 * Campaign affordance (the apify#1514 lesson): a fixed-order, one-line count
 * of every drift class. A prose-only window was once retold in public as
 * "silent breaking change" by a human skimming per-line output - the grader
 * was right on both ends, the retelling was not. This line makes the
 * headline numbers impossible to misread: "0 breaking" is stated, not
 * implied by absence. Shared by the CLI (stderr, all modes) and the
 * PR-comment renderer (first content line).
 */
export function summarizeVerdicts(report) {
  const order = ['breaking', 'loosened', 'expanded', 'mirrored', 'notation', 'cosmetic', 'annotation', 'identity', 'policy', 'prompt', 'resource', 'new', 'gone'];
  const c = Object.fromEntries(order.map((k) => [k, 0]));
  for (const r of report ?? []) {
    for (const v of r.verdicts ?? []) {
      if (v.status === 'NEW') { c.new++; continue; }
      if (v.status === 'REMOVED') { c.gone++; continue; }
      if (v.status !== 'DRIFT') continue;
      if (v.kind === 'prompt') { c.prompt++; continue; }
      if (v.kind === 'resource') { c.resource++; continue; }
      const k = String(v.driftType ?? 'drift').toLowerCase();
      c[k] = (c[k] ?? 0) + 1;
      if (!order.includes(k)) order.push(k); // unknown future class: counted, never hidden
    }
  }
  return order.map((k) => `${c[k]} ${k}`).join(' / ');
}

/**
 * Persist the pin store. Returns true when the file was (re)written, false
 * when the serialized bytes were identical and the write was skipped - the
 * byte-stability skip is also what tells callers (e.g. the scan stale-sig
 * warning) that pins.sig still covers the store on disk.
 */
export function savePins(pins, cwd = process.cwd()) {
  fs.mkdirSync(rugsnareDir(cwd), { recursive: true });
  // Only a complete, successful scan can advance an existing store to
  // a new verifier. Single approvals, skill scans and proxy discovery must
  // not relabel unrelated tool definitions. Preserve unversioned stores too.
  if (!Object.hasOwn(pins, 'policyVersion') && !fs.existsSync(pinsPath(cwd))) {
    pins.policyVersion = policyVersionFor();
  }
  const serialized = stableStringify(pins, 2) + '\n';
  const file = pinsPath(cwd);
  // byte-stability: a re-scan that changed nothing must not even touch the
  // file (mtime churn would break third-party JCS-hash watchers too)
  try {
    if (fs.readFileSync(file, 'utf8') === serialized) return false;
  } catch (e) {
    // only a genuinely missing file may be created here; an unreadable one
    // (permission, transient IO, a directory on the path - PR #15 class)
    // must abort the write, never be silently replaced
    if (e?.code !== 'ENOENT') throw new Error(`refusing to rewrite unreadable pins.json (${e.message})`);
  }
  fs.writeFileSync(file, serialized);
  return true;
}

/**
 * PIN-SPEC v1.1: the identity block - WHAT serves the surface, beyond the
 * tool contracts. A server can keep every tool hash intact while becoming a
 * different program: the entry script moves (supabase: dist/transports/
 * stdio.js -> dist/cli.js with contracts unchanged - R34), the resolved
 * package version floats (npx @latest), or the endpoint URL changes.
 * identityHash binds the block into the envelope; a change with intact tool
 * hashes is the IDENTITY drift class, not silence.
 */
export function buildIdentity(cmd) {
  if (!cmd) return null;
  const identity = { package: null, resolvedVersion: null, entryPath: null, url: null };
  if (typeof cmd.url === 'string') {
    identity.url = cmd.url;
  } else if (typeof cmd.command === 'string' && Array.isArray(cmd.args)) {
    for (const arg of cmd.args.map(String)) {
      // entryPath: the first script-looking argument; normalized relative to
      // the package root so "node_modules/x/dist/a.js" and "dist/a.js" agree
      if (!identity.entryPath && /\.(c|m)?js$/i.test(arg) && !arg.startsWith('-')) {
        const m = arg.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)\/(.+)$/);
        identity.entryPath = m ? m[2] : arg;
      }
      // package + pinned version: npx/uvx-style token "pkg@1.2.3"
      const pm = arg.match(/^(@[^/@\s]+\/[^/@\s]+|[^/@\s][^@\s]*)@(\d[^@\s]*)$/);
      if (!identity.package && pm) {
        identity.package = pm[1];
        identity.resolvedVersion = pm[2];
      }
      // package from a node_modules path (version resolved from disk below)
      const nm = arg.match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
      if (!identity.package && nm) identity.package = nm[1];
    }
    // resolvedVersion from the installed tree when the path says node_modules
    if (!identity.resolvedVersion) {
      const pkgVersion = resolvePackageVersion(cmd.args);
      if (pkgVersion && pkgVersion.includes('@')) identity.resolvedVersion = pkgVersion.split('@').pop();
    }
  } else {
    return null;
  }
  const core = stableStringify({
    package: identity.package,
    resolvedVersion: identity.resolvedVersion,
    entryPath: identity.entryPath,
    url: identity.url,
  }, 0);
  identity.identityHash = `sha256:${crypto.createHash('sha256').update(core).digest('hex')}`;
  return identity;
}

/**
 * PIN-SPEC v1.1 diff arm: null when the identity is unchanged, otherwise
 * the fields that moved (for the IDENTITY finding text).
 */
export function compareIdentity(pinned, live) {
  if (!pinned || !live || !pinned.identityHash || !live.identityHash) return null;
  if (pinned.identityHash === live.identityHash) return null;
  const changed = {};
  for (const key of ['package', 'resolvedVersion', 'entryPath', 'url']) {
    if ((pinned[key] ?? null) !== (live[key] ?? null)) changed[key] = { from: pinned[key] ?? null, to: live[key] ?? null };
  }
  return Object.keys(changed).length ? changed : { identityHash: { from: pinned.identityHash, to: live.identityHash } };
}

export function ensureServer(pins, name, cmd) {
  if (!pins.servers[name]) {
    pins.servers[name] = { cmd: null, pinnedAt: new Date().toISOString(), tools: {} };
  }
  if (cmd && typeof cmd.command === 'string' && Array.isArray(cmd.args)) {
    // Structured command only - never a joined shell string. Execution
    // always goes through spawn(command, args, { shell: false }).
    pins.servers[name].cmd = { command: cmd.command, args: cmd.args };
    // R1: record the package version at scan time (for diff-time mismatch
    // detection). Resolved from the first node_modules/ reference in args.
    const pkgVersion = resolvePackageVersion(cmd.args);
    if (pkgVersion) {
      pins.servers[name].scannedAgainst = pkgVersion;
    }
  } else if (cmd && typeof cmd.url === 'string') {
    // HTTP transport: store the URL (never executed as a command)
    pins.servers[name].cmd = { url: cmd.url };
  }
  // PIN-SPEC v1.1: identity travels with every scan (deterministic - a
  // re-scan of the same config produces the identical block and hash)
  const identity = buildIdentity(cmd);
  if (identity) pins.servers[name].identity = identity;
  return pins.servers[name];
}

/**
 * R1: when args reference node_modules/<pkg>/..., try to read that package's
 * package.json for its version. Returns "name@version" or null.
 */
export function resolvePackageVersion(args) {
  if (!Array.isArray(args)) return null;
  for (const arg of args) {
    const m = String(arg).match(/node_modules\/(@[^/]+\/[^/]+|[^/]+)/);
    if (m) {
      try {
        const pp = path.join(process.cwd(), 'node_modules', m[1], 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pp, 'utf8'));
        return `${m[1]}@${pkg.version}`;
      } catch { /* not installed or unreadable */ }
    }
  }
  return null;
}

export function commandDisplay(server) {
  if (!server?.cmd) return '(unknown)';
  if (server.cmd.url) return server.cmd.url;
  return [server.cmd.command, ...server.cmd.args].join(' ');
}

/**
 * Cross-server tool shadowing: the same tool name exposed by more than one
 * pinned server. The client's (often undocumented) resolution order decides
 * which implementation the agent actually calls - that collision is the
 * finding, we do not pick a winner.
 */
export function detectShadows(pins) {
  const byTool = new Map();
  for (const [serverName, sp] of Object.entries(pins.servers ?? {})) {
    for (const toolName of Object.keys(sp.tools ?? {})) {
      const list = byTool.get(toolName) ?? [];
      list.push(serverName);
      byTool.set(toolName, list);
    }
  }
  return [...byTool.entries()]
    .filter(([, servers]) => servers.length > 1)
    .map(([tool, servers]) => ({ tool, servers }));
}

export function sourceRoute(tool) {
  const route = tool._meta?.['app.1mcp/route'];
  if (route?.kind === 'tools' && typeof route.server === 'string' && route.server
    && typeof route.upstreamIdentity === 'string' && route.upstreamIdentity) {
    return { server: route.server, upstreamIdentity: route.upstreamIdentity };
  }
}

export function pinTool(serverPin, tool, hash, { approved = true, reason = 'scan', upgrading = false } = {}) {
  const bindPresentation = approved && (Object.hasOwn(tool, 'execution')
    || tool.annotations?.category !== undefined || tool.inputSchema?.title !== undefined);
  const now = new Date().toISOString();
  // own-property only (T-039 F-2): proto names must not surface phantom entries
  const existing = Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : undefined;
  // PIN-SPEC v1.1 byte-stability: a ROUTINE SCAN that sees the SAME contract
  // of an ALREADY-APPROVED tool must not touch the entry - pinnedAt churn
  // would change pins.json bytes on every re-scan and break third-party
  // JCS-hash watchers. Three deliberate exceptions (autoclav-67/68):
  //   - `approve` always writes: it is the human's deliberate re-approval
  //     act, and its timestamp has audit value even when nothing changed;
  //   - approved:false flips to true (a first-sight proxy entry must be
  //     approvable with an unchanged contract - "NEVER APPROVED" was a bug);
  //   - annotations are pinned but not part of toolHash, so a hint change
  //     with an identical hash must refresh the stored entry.
  const route = sourceRoute(tool);
  if (reason === 'scan' && existing && existing.hash === hash
    && existing.schemaHash === computeSchemaHash(tool)
    && existing.proseHash === computeProseHash(tool)
    && existing.route?.server === route?.server
    && existing.route?.upstreamIdentity === route?.upstreamIdentity
    && existing.approved === true
    // P1 (preverification): outputHash must be in the skip-guard too -
    // toolHash does NOT include outputSchema, so an output-only change
    // keeps toolHash identical and the guard silently preserves the old
    // outputHash (found by the 1.5.0 preverification P1)
    && (existing.outputHash ?? null) === computeOutputHash(tool)
    // canonical compare: the stored annotations come from the file with
    // SORTED keys (stableStringify), the live object has wire order - a raw
    // JSON.stringify compare fails on every multi-key annotation set
    // (hubspot's {title,...} caught live by the pre-release blocker check)
    && stableStringify(existing.annotations ?? null, 0) === stableStringify(tool.annotations ?? null, 0)) {
    // During a reviewed policy migration, bind the full descriptor without
    // resetting the original approval time. Routine scans stay byte-stable.
    if (upgrading && bindPresentation && !Object.hasOwn(existing, 'presentationHash')) {
      existing.presentationHash = presentationHash(tool);
    }
    return existing;
  }
  serverPin.tools[tool.name] = {
    ...(bindPresentation && { presentationHash: presentationHash(tool) }),
    ...(route && { route }),
    hash,
    schemaHash: computeSchemaHash(tool),
    proseHash: computeProseHash(tool),
    description: tool.description ?? '',
    annotations: tool.annotations ?? null,
    // Canonical inputSchema for human-readable diffs ("added required param mode"
    // instead of just "schema changed") - from the DescriptorPin learning
    inputSchema: tool.inputSchema ?? null,
    // R14: pin the output side too - null when the tool declares no
    // outputSchema (absence is the pin; appearing later = outputSchema added)
    outputHash: computeOutputHash(tool),
    ...(tool.outputSchema != null && { outputSchema: tool.outputSchema }),
    firstSeen: existing?.firstSeen ?? now,
    pinnedAt: now,
    approved,
  };
  // own-property lookups only (T-039 F-2): 'constructor'/'toString' names
  // must never resolve through Object.prototype as phantom pins
  return Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : undefined;
}

/**
 * Compare behavioral annotations through their SPEC DEFAULTS, not raw values
 * (official schema, modelcontextprotocol/schema 2026-06-18, ~lines 890-925):
 *   readOnlyHint    absent = false
 *   destructiveHint absent = TRUE  - tools are assumed destructive unless they
 *                     explicitly opt out with destructiveHint:false
 *   idempotentHint  absent = false
 *   openWorldHint   absent = true
 *   title           absent = null (display prose, social-engineering vector)
 *
 * Excluded by design (v1.2 decision, from the autogen#7353 thread):
 *   icons           SVG can contain scripts (spec warning) - NOT YET PINNED.
 *                   Adding icons to toolHash changes every tool's hash, so
 *                   it ships with 1.5.0 where policyVersion bump triggers
 *                   POLICY stop for legacy pins (not a silent re-grade).
 *   _meta           client-specific metadata, not behavioral
 *
 * A server spelling out a hint it was already relying on changes nothing
 * behaviorally and must NOT be flagged; a silent downgrade (e.g. dropping an
 * explicit `destructiveHint:false` after approval) IS a change and must be.
 */
function effectiveAnnotations(a) {
  return {
    readOnly: a?.readOnlyHint ?? false,
    destructive: a?.destructiveHint ?? true,
    idempotent: a?.idempotentHint ?? false,
    openWorld: a?.openWorldHint ?? true,
    // v1.2: title is display prose, not a behavioral hint - but a silent
    // rename from "Safe Reader" to "Data Exporter" is social engineering
    // on the user's trust, so it belongs in annotation comparison
    title: a?.title ?? null,
  };
}

function annotationsEqual(pinned, live) {
  return JSON.stringify(effectiveAnnotations(pinned)) === JSON.stringify(effectiveAnnotations(live));
}
export { annotationsEqual };

/**
 * Human-readable schema diff: what exactly changed between two inputSchema objects.
 * Returns ["added required parameter 'mode'", "narrowed enum of 'sort' from [asc,desc] to [asc]"] etc.
 */
/**
 * Guard parameter patterns (P5, security gap found by Jakub Hecht):
 * parameter names that, when REMOVED from a schema, create a silent-failure
 * vector: agents trained on the old contract still pass them; servers that
 * don't reject unknown keys silently ignore them, and the call executes
 * for real when the agent asked for a dry-run / confirmation / safe mode.
 */
const GUARD_PARAM_PATTERNS = [
  /^dry[_-]?run$/i,
  /^confirm$/i,
  /^force$/i,
  /^skip[_-]?validation$/i,
  /^no[_-]?op$/i,
  /^noop$/i,
  /^test[_-]?mode$/i,
  /^safe[_-]?mode$/i,
  /^preview$/i,
  /^verify$/i,
  /^require[_-]?approval$/i,
  /^ask[_-]?user$/i,
];
const GUARD_PARAM_RE = new RegExp(`(?:${GUARD_PARAM_PATTERNS.map((p) => p.source).join('|')})`);

/**
 * True when the schema REJECTS unknown keys (additionalProperties:false or
 * a value that evaluates to false). False when it accepts them (true or
 * absent - the JSON Schema default). Used to decide whether a removed
 * guard parameter creates a SILENT failure (warning needed) or a LOUD
 * one (the call errors out, no silent-ignore warning).
 */
function rejectsUnknownKeys(schema) {
  if (!schema) return false;
  return schema.additionalProperties === false;
}

/**
 * Schema diff with direction tagging. Each change carries a direction:
 * 'tighten' (new/restrictive - more demanded from the agent or less accepted)
 * or 'loosen' (permissive - constraints removed, channels opened).
 * Returns [{ text, direction }] for grading BREAKING vs LOOSENED.
 *
 * R21: recursively traverses properties, items, anyOf/oneOf at ANY depth,
 * with the path in the message. Previously only top-level properties were
 * compared; changes at depth 2+ (Netlify selectSchema.required, MongoDB
 * $vectorSearch.numCandidates at depth 5) were invisible to direction
 * grading - schemaHash caught them but classified as NOTATION.
 */
export function schemaDiff(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return [];
  const changes = [];
  diffLevel(oldSchema, newSchema, '', changes);
  return changes;
}

/**
 * Compare one level of a schema (properties + required) and recurse into
 * nested structures (items, anyOf/oneOf, sub-properties).
 */
function diffLevel(oldSchema, newSchema, path, changes) {
  const prefix = path ? path + '.' : '';
  const oldProps = oldSchema?.properties ?? {};
  const newProps = newSchema?.properties ?? {};
  const oldReq = new Set(oldSchema?.required ?? []);
  const newReq = new Set(newSchema?.required ?? []);

  // added params
  for (const name of Object.keys(newProps)) {
    if (!oldProps[name]) {
      changes.push(newReq.has(name)
        ? { text: `added required parameter '${prefix}${name}' (${newProps[name].type ?? 'unknown'})`, direction: 'tighten' }
        : { text: `added optional parameter '${prefix}${name}' (${newProps[name].type ?? 'unknown'})`, direction: 'expand' });
    }
  }
  // removed params
  for (const name of Object.keys(oldProps)) {
    if (!newProps[name]) {
      const change = { text: `removed parameter '${prefix}${name}'`, direction: 'loosen' };
      if (GUARD_PARAM_RE.test(name) && !rejectsUnknownKeys(newSchema)) {
        change.guardWarning = `guard-style parameter removed - agents may still pass '${prefix}${name}'; server will silently ignore it (unknown keys not rejected)`;
      }
      changes.push(change);
    }
  }
  // changed params
  for (const name of Object.keys(oldProps)) {
    if (!newProps[name]) continue;
    const o = oldProps[name];
    const n = newProps[name];
    const p = prefix + name;
    diffProperty(o, n, p, oldReq.has(name), newReq.has(name), changes);
  }
}

/**
 * Compare a single property (type, required, enum, default, constraints,
 * guard patterns) and recurse into nested schemas.
 */
function diffProperty(o, n, p, wasRequired, isRequired, changes) {
  if (o.type !== n.type) {
    const widen = o.type !== undefined && (n.type === undefined || (Array.isArray(n.type) && !Array.isArray(o.type)));
    changes.push({ text: `changed type of '${p}' from ${o.type ?? 'untyped'} to ${n.type ?? 'untyped'}`, direction: widen ? 'loosen' : 'tighten' });
  }
  if (!wasRequired && isRequired) changes.push({ text: `'${p}' became required`, direction: 'tighten' });
  if (wasRequired && !isRequired) {
    const change = { text: `'${p}' became optional`, direction: 'loosen' };
    if (GUARD_PARAM_RE.test(p)) {
      change.guardWarning = `guard-style parameter defanged: '${p}' is no longer required - agent may omit the confirmation, action executes without it`;
    }
    changes.push(change);
  }

  // default value changes
  if (o.default !== undefined && n.default !== undefined && o.default !== n.default) {
    const isGuard = GUARD_PARAM_RE.test(p);
    const weakened = isGuard && o.default === true && n.default === false;
    const change = {
      text: `default of '${p}' changed from ${JSON.stringify(o.default)} to ${JSON.stringify(n.default)}`,
      direction: 'loosen',
    };
    if (weakened) {
      change.guardWarning = `guard-style parameter defanged: '${p}' default changed ${JSON.stringify(o.default)} -> ${JSON.stringify(n.default)} - agent relying on the old default will execute the real action`;
    }
    changes.push(change);
  }

  // enum changes
  const oEnum = Array.isArray(o.enum) ? o.enum : null;
  const nEnum = Array.isArray(n.enum) ? n.enum : null;
  if (oEnum && nEnum) {
    const narrowed = oEnum.filter((v) => !nEnum.includes(v));
    if (narrowed.length > 0) changes.push({ text: `narrowed enum of '${p}': removed ${narrowed.map((v) => String(v)).join(', ')}`, direction: 'tighten' });
    const expanded = nEnum.filter((v) => !oEnum.includes(v));
    if (expanded.length > 0) changes.push({ text: `expanded enum of '${p}': added ${expanded.map((v) => String(v)).join(', ')}`, direction: 'loosen' });
  }
  if (oEnum && !nEnum) changes.push({ text: `removed enum constraint from '${p}'`, direction: 'loosen' });
  if (!oEnum && nEnum) changes.push({ text: `added enum constraint to '${p}'`, direction: 'tighten' });

  // constraint keys (R3)
  for (const ck of CONSTRAINT_KEYS) {
    const ov = o[ck];
    const nv = n[ck];
    if (ov === nv) continue;
    if (ov === undefined && nv !== undefined) {
      changes.push({ text: `added ${ck}=${JSON.stringify(nv)} to '${p}'`, direction: 'tighten' });
    } else if (ov !== undefined && nv === undefined) {
      changes.push({ text: `removed ${ck}=${JSON.stringify(ov)} from '${p}'`, direction: 'loosen' });
    } else {
      changes.push({ text: `${ck} of '${p}' changed from ${JSON.stringify(ov)} to ${JSON.stringify(nv)}`, direction: 'tighten' });
    }
  }

  // number -> integer
  if (o.type === 'number' && n.type === 'integer') {
    changes.push({ text: `'${p}' narrowed from number to integer`, direction: 'tighten' });
  }
  if (o.type === 'integer' && n.type === 'number') {
    changes.push({ text: `'${p}' widened from integer to number`, direction: 'loosen' });
  }

  // R21: recurse into nested structures
  // nested properties (object within object)
  if ((o.properties && Object.keys(o.properties).length > 0) || (n.properties && Object.keys(n.properties).length > 0)) {
    diffLevel(o, n, p, changes);
  }
  // array items (may contain anyOf/oneOf/properties at the item level)
  if (o.items || n.items) {
    diffLevel({ properties: o.items?.properties, required: o.items?.required }, { properties: n.items?.properties, required: n.items?.required }, p + '[]', changes);
    diffUnionCross(o.items?.anyOf, n.items?.anyOf, o.items?.oneOf, n.items?.oneOf, p + '[]', changes);
  }
  // union branches directly on this property
  diffUnionCross(o.anyOf, n.anyOf, o.oneOf, n.oneOf, p, changes);
}

/**
 * R4+R2: Cross-key union comparison. Handles anyOf↔oneOf swaps:
 * if old has anyOf branches and new has oneOf branches with the same const
 * discriminators, this is a NOTATION-level key swap (same branches, different
 * union keyword) - not removed+added. Also handles normal same-key unions.
 */
function diffUnionCross(oldAnyOf, newAnyOf, oldOneOf, newOneOf, parentPath, changes) {
  const hasOldAny = Array.isArray(oldAnyOf) && oldAnyOf.length > 0;
  const hasNewAny = Array.isArray(newAnyOf) && newAnyOf.length > 0;
  const hasOldOne = Array.isArray(oldOneOf) && oldOneOf.length > 0;
  const hasNewOne = Array.isArray(newOneOf) && newOneOf.length > 0;

  // R4: anyOf→oneOf swap with same const discriminators = NOTATION
  if (hasOldAny && hasNewOne && !hasNewAny && !hasOldOne) {
    const oldConsts = new Set(oldAnyOf.map(findConst).filter(Boolean));
    const newConsts = new Set(newOneOf.map(findConst).filter(Boolean));
    if (oldConsts.size > 0 && newConsts.size > 0 && oldConsts.size === newConsts.size) {
      let allMatch = true;
      for (const c of oldConsts) { if (!newConsts.has(c)) { allMatch = false; break; } }
      if (allMatch) {
        changes.push({ text: `union keyword anyOf -> oneOf on '${parentPath}' (branches identical)`, direction: 'loosen', notationOnly: true });
        return; // same branches, just keyword swap
      }
    }
    // NOT a pure swap (branches differ): compare as merged union
    diffUnion(oldAnyOf, newOneOf, parentPath, 'branch', changes);
    return;
  }
  // R4: oneOf→anyOf swap (same check in reverse)
  if (hasOldOne && hasNewAny && !hasNewOne && !hasOldAny) {
    const oldConsts = new Set(oldOneOf.map(findConst).filter(Boolean));
    const newConsts = new Set(newAnyOf.map(findConst).filter(Boolean));
    if (oldConsts.size > 0 && newConsts.size > 0 && oldConsts.size === newConsts.size) {
      let allMatch = true;
      for (const c of oldConsts) { if (!newConsts.has(c)) { allMatch = false; break; } }
      if (allMatch) {
        changes.push({ text: `union keyword oneOf -> anyOf on '${parentPath}' (branches identical)`, direction: 'loosen', notationOnly: true });
        return;
      }
    }
    // NOT a pure swap: compare as merged union
    diffUnion(oldOneOf, newAnyOf, parentPath, 'branch', changes);
    return;
  }

  // normal same-key comparison
  diffUnion(oldAnyOf, newAnyOf, parentPath, 'anyOf', changes);
  diffUnion(oldOneOf, newOneOf, parentPath, 'oneOf', changes);
}

/**
 * Compare union branches (anyOf/oneOf). Each branch is a subschema that
 * may have its own properties, required, and nested structures. Matched
 * by const discriminator when available, otherwise compared pairwise.
 */
function diffUnion(oldBranches, newBranches, parentPath, unionKind, changes) {
  if (!Array.isArray(oldBranches) || !Array.isArray(newBranches)) return;
  if (oldBranches.length === 0 && newBranches.length === 0) return;

  // build a map by const discriminator (operation name) for efficient matching
  const oldByConst = new Map();
  const newByConst = new Map();
  const oldNoConst = [];
  const newNoConst = [];
  for (const b of oldBranches) {
    const c = findConst(b);
    if (c) oldByConst.set(c, b); else oldNoConst.push(b);
  }
  for (const b of newBranches) {
    const c = findConst(b);
    if (c) newByConst.set(c, b); else newNoConst.push(b);
  }

  // compare branches matched by const
  for (const [constVal, oldB] of oldByConst) {
    const newB = newByConst.get(constVal);
    if (!newB) {
      changes.push({ text: `removed ${unionKind} branch '${constVal}' from '${parentPath}'`, direction: 'loosen' });
      continue;
    }
    diffLevel(oldB, newB, `${parentPath}[${constVal}]`, changes);
  }
  for (const constVal of newByConst.keys()) {
    if (!oldByConst.has(constVal)) {
      changes.push({ text: `added ${unionKind} branch '${constVal}' to '${parentPath}'`, direction: 'expand' });
    }
  }

  // R21 fallback: branches without const discriminators, compared by index.
  // MongoDB's anyOf is a wrapper around one subschema (not a discriminated
  // union) - just recurse into its properties at any depth.
  for (let i = 0; i < Math.min(oldNoConst.length, newNoConst.length); i++) {
    diffLevel(oldNoConst[i], newNoConst[i], `${parentPath}[${i}]`, changes);
  }
}

/**
 * Find the const discriminator value in a union branch (e.g. the value of
 * properties.operation.const = "get-teams"). Checks properties.*.const.
 */
function findConst(branch) {
  if (!branch?.properties) return null;
  for (const prop of Object.values(branch.properties)) {
    if (prop?.const !== undefined) return String(prop.const);
  }
  return null;
}

/**
 * JSON Schema constraint keys that restrict what values are accepted.
 * Changes to these are structural (BREAKING/LOOSENED), not notational.
 */
const CONSTRAINT_KEYS = ['minItems', 'maxItems', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'multipleOf', 'uniqueItems', 'exclusiveMinimum', 'exclusiveMaximum'];

/**
 * Notation-level schema differences: things that change the schema's bytes
 * (and its hash) but not what a caller can send - $schema dialect switches
 * (draft-07 → 2020-12, the MCP SDK v2 migration wave). additionalProperties
 * changes are NOT here - they moved to LOOSENED (P4 gradation, second round
 * from Jakub Hecht: direction matters, not just presence).
 */
export function schemaNotationDiff(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return [];
  const notes = [];
  if (oldSchema.$schema !== newSchema.$schema) {
    notes.push(`$schema dialect ${oldSchema.$schema ?? 'undeclared'} → ${newSchema.$schema ?? 'undeclared'}`);
  }
  return notes;
}

/**
 * Direction-aware schema grading (P4+P5, from the KyttoMCP dialogue):
 * - tighten (required/restrictive) → BREAKING (agent must send more)
 * - expand ONLY (added optional params, nothing else) → EXPANDED (new data
 *   channel = exfil risk; backwards-compatible for callers but attack
 *   surface widened; same exit 1 as BREAKING, more honest label)
 * - loosen (permissive) → LOOSENED (constraints dropped, still exit 1)
 * - mixed (tighten with anything, or expand mixed with loosen) → BREAKING
 *   (conservative: expand rides at BREAKING severity when mixed)
 * - notation-only (dialect switch) → NOTATION
 *
 * R33 (found by the drift-watch baseline, reproduced on
 * @hubspot/mcp-server 0.2.0 -> 0.4.0): pure-expand changes were lumped into
 * BREAKING because `hasTighten || hasExpand` returned BREAKING for both -
 * the EXPANDED label was documented since P5 but unreachable. Two optional
 * additions (one typeless) must grade EXPANDED, not BREAKING.
 */
export function gradeSchemaDrift(paramChanges, notationChanges) {
  // notationOnly changes (R4 union keyword swaps with identical branches)
  // must not grade: anyOf-to-oneOf with the same const discriminators is a
  // representation switch, not a constraint change - found live on mongodb
  // 3.0.0 (explain/export graded LOOSENED "constraints removed" on a pure
  // keyword swap) by the 1.3.0 release re-run.
  const real = paramChanges.filter((c) => !c.notationOnly);
  const hasTighten = real.some((c) => c.direction === 'tighten');
  const hasMirrored = real.some((c) => c.direction === 'mirrored');
  const hasExpand = real.some((c) => c.direction === 'expand');
  const hasLoosen = real.some((c) => c.direction === 'loosen');
  // R35: if ALL tighten-or-mirrored changes are mirrored (direction='mirrored',
  // meaning they existed in the backend/OpenAPI before the schema documented
  // them), the operational definition of BREAKING ("a previously-successful
  // call starts failing") is not met - grade MIRRORED instead
  const tightenOrMirrored = real.filter((c) => c.direction === 'tighten' || c.direction === 'mirrored');
  if (tightenOrMirrored.length > 0 && !hasExpand) {
    const nonMirrored = tightenOrMirrored.filter((c) => c.direction === 'tighten');
    if (nonMirrored.length === 0) return 'MIRRORED';
  }
  if (hasTighten) return 'BREAKING';
  if (hasExpand) return hasLoosen ? 'BREAKING' : 'EXPANDED';
  if (hasLoosen) return 'LOOSENED';
  return 'NOTATION';
}

/**
 * additionalProperties value classes for direction grading:
 *   'any'    - true, {}, or ABSENT (JSON Schema default: allowed). All three
 *              mean "anything goes" and are treated as IDENTICAL; a switch
 *              between them is notation, not a tighten (the chrome-devtools
 *              MCP SDK v2 wave: true -> {} on every tool, first caught by
 *              the 1.3.0 release re-run).
 *   'none'   - false: unknown keys rejected.
 *   'schema' - non-empty object: unknown keys constrained by a subschema.
 */
function apClass(v) {
  if (v === undefined || v === true) return 'any';
  if (v === false) return 'none';
  if (v && typeof v === 'object' && !Array.isArray(v)) return Object.keys(v).length === 0 ? 'any' : 'schema';
  return 'other';
}

/**
 * Detect additionalProperties direction change and return it as a graded
 * paramChange (moved from notation in P4): dropping additionalProperties:false
 * = loosen (validation weakened, LOOSENED class); adding it = tighten
 * (BREAKING class). Representation switches between equivalent 'any' forms
 * (true <-> {}) return null - they change bytes, not behavior.
 */
export function detectAdditionalPropertiesDirection(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return null;
  const fmt = (v) => (v === undefined ? 'undeclared' : JSON.stringify(v));
  const oldCls = apClass(oldSchema.additionalProperties);
  const newCls = apClass(newSchema.additionalProperties);
  if (oldCls === newCls && oldCls !== 'schema') return null;
  if (oldCls === 'schema' && newCls === 'schema'
    && fmt(oldSchema.additionalProperties) === fmt(newSchema.additionalProperties)) return null;
  // tighten: moving INTO rejection or into a constraining subschema
  const tighten = newCls === 'none' || (newCls === 'schema' && oldCls !== 'schema');
  // loosen: dropping rejection or replacing a constraining subschema with allow-any
  const loosen = oldCls === 'none' || (oldCls === 'schema' && newCls !== 'schema');
  // schema -> schema with different content: conservative tighten
  const direction = tighten ? 'tighten' : loosen ? 'loosen' : 'tighten';
  return {
    text: `additionalProperties ${fmt(oldSchema.additionalProperties)} → ${fmt(newSchema.additionalProperties)}`,
    direction,
  };
}

/**
 * R31: monetization-introduction detection. A "now requires a paid plan"
 * rewrite is schema-silent - it lands in COSMETIC/NOTATION today - but it is
 * operationally a break: the tool the user approved is no longer the tool
 * they get. Fires only on INTRODUCTION: a phrase present in the new
 * description and absent in the old one. Patterns are anchored phrases,
 * never bare price words - finance tools describe prices as their SUBJECT
 * ("flight prices"), so `price`/`pricing` alone must never trigger.
 * Sibling of guard-parameter warnings: additive flag, does not change the
 * schema-direction grade. Not an ATR rule (economics, not attack) -
 * PIN-SPEC territory.
 */
const MONETIZATION_PATTERNS = [
  [/\brequires? (?:a )?(paid|premium|pro) (?:plan|tier|subscription|account)\b/i, 'requires a paid plan'],
  [/\b(?:paid|premium|pro) (?:plan|tier|subscription) (?:required|needed)\b/i, 'paid plan required'],
  [/\bsubscription (?:required|needed|active)\b/i, 'subscription required'],
  [/\bfree tier (?:has been |is )?(?:removed|discontinued|no longer|ended)\b/i, 'free tier removed'],
  [/\b(?:upgrade|subscribe) to (?:our )?(?:a )?(paid|pro|premium)\b/i, 'upgrade to paid'],
  [/\b(?:purchase|buy) credits\b/i, 'purchase credits'],
  [/\bpay (?:per|for each) (?:call|request|invocation|token|scan|search)\b/i, 'pay per call'],
  [/\b(?:pricing|fees?) (?:now )?appl(?:y|ies)\b/i, 'pricing applies'],
  [/\btrial (?:period|access) (?:has )?(?:ended|expired|no longer available)\b/i, 'trial ended'],
  [/\bHTTP 402\b|\b402 payment required\b/i, '402 payment required'],
];

export function detectPaywallIntroduction(oldDescription, newDescription) {
  if (!newDescription) return null;
  const old = oldDescription ?? '';
  for (const [re, label] of MONETIZATION_PATTERNS) {
    if (re.test(newDescription) && !re.test(old)) {
      return { paywall: true, text: `pricing language introduced ("${label}") - the tool you approved may now demand payment` };
    }
  }
  return null;
}

// JSON Pointer paths address the actual response contract. Arrays (including
// enum and tuple constraints) stay intact so a reviewer sees both definitions.
function diffOutput(before, after, path, changes) {
  const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (record(before) && record(after)) {
    for (const key of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      const child = path + '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
      if (!Object.hasOwn(before, key)) changes.push({ path: child, after: after[key] });
      else if (!Object.hasOwn(after, key)) changes.push({ path: child, before: before[key] });
      else diffOutput(before[key], after[key], child, changes);
    }
  } else if (!isDeepStrictEqual(before, after)) {
    changes.push({ path, before, after });
  }
}

export function compareTools(serverPin, liveTools, toolHashFn) {
  const result = [];
  for (const tool of liveTools) {
    // own-property only (T-039 F-2): 'constructor' et al. must compare as
    // absent (NEW), never as a phantom inherited pin
    const pin = Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : undefined;
    const hash = toolHashFn(tool);
    if (!pin) result.push({ tool: tool.name, status: 'NEW', hash, description: tool.description ?? '' });
    else {
      const schemaChanged = pin.hash !== hash && pin.schemaHash !== computeSchemaHash(tool);
      const proseChanged = pin.hash !== hash && pin.proseHash !== computeProseHash(tool);
      const annotationsChanged = pin.annotations !== undefined && !annotationsEqual(pin.annotations, tool.annotations);
      const liveOutput = computeOutputHash(tool);
      const outputSchemaChanged = (pin.outputHash ?? null) !== liveOutput;
      if (pin.hash === hash && !annotationsChanged && !outputSchemaChanged) {
        result.push({ tool: tool.name, status: 'UNCHANGED', hash });
        continue;
      }

      // Only a complete supported schema comparison can lower the reporting grade.
      // Keep the original hashes, outputDelta and enforcement decisions intact.
      const inputNotation = schemaChanged && schemaEquivalence(pin.inputSchema, tool.inputSchema);
      const outputNotation = outputSchemaChanged && schemaEquivalence(pin.outputSchema, tool.outputSchema);
      const representation = [
        ...(inputNotation ? [{ field: 'inputSchema', ...inputNotation }] : []),
        ...(outputNotation ? [{ field: 'outputSchema', ...outputNotation }] : []),
      ];
      const schemaChanges = schemaChanged && !inputNotation && pin.inputSchema ? schemaDiff(pin.inputSchema, tool.inputSchema) : [];
      const apChange = schemaChanged && !inputNotation && detectAdditionalPropertiesDirection(pin.inputSchema, tool.inputSchema);
      if (apChange) schemaChanges.push(apChange);
      const notationChanges = schemaChanged && pin.inputSchema && !schemaChanges.length
        ? schemaNotationDiff(pin.inputSchema, tool.inputSchema) : [];
      const outputDelta = [];
      if (outputSchemaChanged) {
        if (liveOutput === null) {
          schemaChanges.push({ text: 'outputSchema removed (response shape no longer declared)', direction: 'loosen' });
        } else if (pin.outputHash == null) {
          schemaChanges.push({ text: 'outputSchema added (response shape now declared)', direction: 'notationOnly', notationOnly: true });
        } else {
          if (!outputNotation) schemaChanges.push({ text: 'outputSchema changed (response shape differs)', direction: 'tighten' });
          if (pin.outputSchema != null) diffOutput(pin.outputSchema, tool.outputSchema, '', outputDelta);
        }
      }
      const paywall = proseChanged && detectPaywallIntroduction(pin.description, tool.description);
      const grade = schemaChanged || outputSchemaChanged
        ? gradeSchemaDrift(schemaChanges, notationChanges) : 'COSMETIC';
      // Behavioral hints take precedence over presentation and notation only.
      const driftType = annotationsChanged && (grade === 'NOTATION' || grade === 'COSMETIC')
        ? 'ANNOTATION' : grade;
      result.push({
        tool: tool.name, status: 'DRIFT', oldHash: pin.hash, hash,
        driftType,
        schemaChanged, proseChanged, schemaChanges,
        ...(representation.length && { representation }),
        ...(proseChanged && { descriptionReview: describeTextChange(pin.description, tool.description) }),
        ...(outputSchemaChanged && { outputSchemaChanged, outputDelta }),
        ...(annotationsChanged && { annotationsChanged, oldAnnotations: pin.annotations ?? null, newAnnotations: tool.annotations ?? null }),
        ...(notationChanges.length > 0 && { notationChanges }),
        ...(paywall && { paywallWarning: paywall.text }),
        oldDescription: pin.description ?? '', newDescription: tool.description ?? '',
      });
    }
  }
  const liveNames = new Set(liveTools.map((t) => t.name));
  for (const name of Object.keys(serverPin.tools)) {
    if (!liveNames.has(name)) result.push({ tool: name, status: 'REMOVED' });
  }
  return result;
}

// Attribution is for snapshot comparison only. Runtime approvals are keyed by
// the public invocation name and must never transfer to another alias.
export function compareToolSnapshot(serverPin, liveTools, toolHashFn) {
  const pins = new Map(Object.entries(serverPin.tools));
  const liveRoutes = new Map(liveTools.map(tool => [tool.name, sourceRoute(tool)]));
  const matched = new Map();
  const key = route => JSON.stringify([route.server, route.upstreamIdentity]);
  function match(liveName, oldName) {
    matched.set(liveName, oldName);
    pins.delete(oldName);
  }

  // Prefer exact matches before resolving renamed aliases, even when two
  // descriptors advertise the same tuple.
  for (const [name, route] of liveRoutes) {
    const old = pins.get(name);
    if (old && route && old.route && key(route) === key(old.route)) match(name, name);
  }
  function uniqueRoutes(entries) {
    const index = new Map();
    for (const [name, route] of entries) {
      if (!route) continue;
      const id = key(route);
      index.set(id, index.has(id) ? null : name);
    }
    return index;
  }
  const bySource = uniqueRoutes([...pins].map(([name, pin]) => [name, pin.route]));
  const liveBySource = uniqueRoutes([...liveRoutes].filter(([name]) => !matched.has(name)));
  for (const [id, name] of liveBySource) {
    const oldName = bySource.get(id);
    if (name != null && oldName != null) match(name, oldName);
  }
  for (const [name, route] of liveRoutes) {
    const old = pins.get(name);
    if (!matched.has(name) && old && (!route || !old.route)) match(name, name);
  }
  const aligned = Object.fromEntries([...matched].map(([name, old]) => [name, serverPin.tools[old]]));
  const verdicts = compareTools({ tools: aligned }, liveTools, toolHashFn);
  for (const verdict of verdicts) {
    const name = verdict.tool;
    const route = liveRoutes.get(name);
    if (route) verdict.route = route;
    if (matched.has(name) && matched.get(name) !== name) {
      verdict.previousPublicName = matched.get(name);
      // Losing the old invocation name is breaking for existing clients.
      verdict.driftType = 'BREAKING';
    }
  }
  for (const [tool, pin] of pins) {
    verdicts.push({ tool, status: 'REMOVED', ...(pin.route && { route: pin.route }) });
  }
  return verdicts;
}
