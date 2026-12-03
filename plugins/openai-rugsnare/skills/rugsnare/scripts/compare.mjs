// product/src/jsonfile.js
import fs from "node:fs";
function readJsonFile(file) {
  let raw = fs.readFileSync(file, "utf8");
  if (raw.charCodeAt(0) === 65279) raw = raw.slice(1);
  return JSON.parse(raw);
}

// product/src/hash.js
import crypto from "node:crypto";
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
function toolHash(tool) {
  return crypto.createHash("sha256").update(canonicalJson({
    name: tool?.name ?? "",
    description: tool?.description ?? "",
    inputSchema: tool?.inputSchema ?? {},
    // icons: SVG can contain scripts (spec warning). null when absent.
    // Changes every tool's hash, ships with 1.5.0 where policyVersion
    // bump triggers POLICY stop for legacy pins.
    icons: tool?.icons ?? null
  })).digest("hex");
}
function schemaHash(tool) {
  return crypto.createHash("sha256").update(canonicalJson({
    name: tool?.name ?? "",
    inputSchema: tool?.inputSchema ?? {}
  })).digest("hex");
}
function proseHash(tool) {
  return crypto.createHash("sha256").update(tool?.description ?? "").digest("hex");
}
function outputHash(tool) {
  if (!tool?.outputSchema) return null;
  return crypto.createHash("sha256").update(canonicalJson(tool.outputSchema)).digest("hex");
}

// product/src/pins.js
import { isDeepStrictEqual } from "node:util";
function stableStringify(value, indent = 2) {
  const walk = (v, depth) => {
    if (v === null || typeof v !== "object") return JSON.stringify(v);
    if (Array.isArray(v)) return `[${v.map((x) => walk(x, depth + 1)).join(",")}]`;
    const keys = Object.keys(v).sort();
    const pad = " ".repeat(indent * (depth + 1));
    const closePad = " ".repeat(indent * depth);
    if (indent === 0) return `{${keys.map((k) => `${JSON.stringify(k)}:${walk(v[k], depth + 1)}`).join(",")}}`;
    const body = keys.map((k) => `${pad}${JSON.stringify(k)}: ${walk(v[k], depth + 1)}`).join(",\n");
    return `{
${body}
${closePad}}`;
  };
  return walk(value, 0);
}
function sourceRoute(tool) {
  const route = tool._meta?.["app.1mcp/route"];
  if (route?.kind === "tools" && typeof route.server === "string" && route.server && typeof route.upstreamIdentity === "string" && route.upstreamIdentity) {
    return { server: route.server, upstreamIdentity: route.upstreamIdentity };
  }
}
function pinTool(serverPin, tool, hash, { approved = true, reason = "scan" } = {}) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const existing = Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : void 0;
  const route = sourceRoute(tool);
  if (reason === "scan" && existing && existing.hash === hash && existing.schemaHash === schemaHash(tool) && existing.proseHash === proseHash(tool) && existing.route?.server === route?.server && existing.route?.upstreamIdentity === route?.upstreamIdentity && existing.approved === true && (existing.outputHash ?? null) === outputHash(tool) && stableStringify(existing.annotations ?? null, 0) === stableStringify(tool.annotations ?? null, 0)) {
    return existing;
  }
  serverPin.tools[tool.name] = {
    ...route && { route },
    hash,
    schemaHash: schemaHash(tool),
    proseHash: proseHash(tool),
    description: tool.description ?? "",
    annotations: tool.annotations ?? null,
    // Canonical inputSchema for human-readable diffs ("added required param mode"
    // instead of just "schema changed") - from the DescriptorPin learning
    inputSchema: tool.inputSchema ?? null,
    // R14: pin the output side too - null when the tool declares no
    // outputSchema (absence is the pin; appearing later = outputSchema added)
    outputHash: outputHash(tool),
    ...tool.outputSchema != null && { outputSchema: tool.outputSchema },
    firstSeen: existing?.firstSeen ?? now,
    pinnedAt: now,
    approved
  };
  return Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : void 0;
}
function effectiveAnnotations(a) {
  return {
    readOnly: a?.readOnlyHint ?? false,
    destructive: a?.destructiveHint ?? true,
    idempotent: a?.idempotentHint ?? false,
    openWorld: a?.openWorldHint ?? true,
    // v1.2: title is display prose, not a behavioral hint - but a silent
    // rename from "Safe Reader" to "Data Exporter" is social engineering
    // on the user's trust, so it belongs in annotation comparison
    title: a?.title ?? null
  };
}
function annotationsEqual(pinned, live) {
  return JSON.stringify(effectiveAnnotations(pinned)) === JSON.stringify(effectiveAnnotations(live));
}
var GUARD_PARAM_PATTERNS = [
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
  /^ask[_-]?user$/i
];
var GUARD_PARAM_RE = new RegExp(`(?:${GUARD_PARAM_PATTERNS.map((p) => p.source).join("|")})`);
function rejectsUnknownKeys(schema) {
  if (!schema) return false;
  return schema.additionalProperties === false;
}
function schemaDiff(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return [];
  const changes = [];
  diffLevel(oldSchema, newSchema, "", changes);
  return changes;
}
function diffLevel(oldSchema, newSchema, path, changes) {
  const prefix = path ? path + "." : "";
  const oldProps = oldSchema?.properties ?? {};
  const newProps = newSchema?.properties ?? {};
  const oldReq = new Set(oldSchema?.required ?? []);
  const newReq = new Set(newSchema?.required ?? []);
  for (const name of Object.keys(newProps)) {
    if (!oldProps[name]) {
      changes.push(newReq.has(name) ? { text: `added required parameter '${prefix}${name}' (${newProps[name].type ?? "unknown"})`, direction: "tighten" } : { text: `added optional parameter '${prefix}${name}' (${newProps[name].type ?? "unknown"})`, direction: "expand" });
    }
  }
  for (const name of Object.keys(oldProps)) {
    if (!newProps[name]) {
      const change = { text: `removed parameter '${prefix}${name}'`, direction: "loosen" };
      if (GUARD_PARAM_RE.test(name) && !rejectsUnknownKeys(newSchema)) {
        change.guardWarning = `guard-style parameter removed - agents may still pass '${prefix}${name}'; server will silently ignore it (unknown keys not rejected)`;
      }
      changes.push(change);
    }
  }
  for (const name of Object.keys(oldProps)) {
    if (!newProps[name]) continue;
    const o = oldProps[name];
    const n = newProps[name];
    const p = prefix + name;
    diffProperty(o, n, p, oldReq.has(name), newReq.has(name), changes);
  }
}
function diffProperty(o, n, p, wasRequired, isRequired, changes) {
  if (o.type !== n.type) {
    const widen = o.type !== void 0 && (n.type === void 0 || Array.isArray(n.type) && !Array.isArray(o.type));
    changes.push({ text: `changed type of '${p}' from ${o.type ?? "untyped"} to ${n.type ?? "untyped"}`, direction: widen ? "loosen" : "tighten" });
  }
  if (!wasRequired && isRequired) changes.push({ text: `'${p}' became required`, direction: "tighten" });
  if (wasRequired && !isRequired) {
    const change = { text: `'${p}' became optional`, direction: "loosen" };
    if (GUARD_PARAM_RE.test(p)) {
      change.guardWarning = `guard-style parameter defanged: '${p}' is no longer required - agent may omit the confirmation, action executes without it`;
    }
    changes.push(change);
  }
  if (o.default !== void 0 && n.default !== void 0 && o.default !== n.default) {
    const isGuard = GUARD_PARAM_RE.test(p);
    const weakened = isGuard && o.default === true && n.default === false;
    const change = {
      text: `default of '${p}' changed from ${JSON.stringify(o.default)} to ${JSON.stringify(n.default)}`,
      direction: "loosen"
    };
    if (weakened) {
      change.guardWarning = `guard-style parameter defanged: '${p}' default changed ${JSON.stringify(o.default)} -> ${JSON.stringify(n.default)} - agent relying on the old default will execute the real action`;
    }
    changes.push(change);
  }
  const oEnum = Array.isArray(o.enum) ? o.enum : null;
  const nEnum = Array.isArray(n.enum) ? n.enum : null;
  if (oEnum && nEnum) {
    const narrowed = oEnum.filter((v) => !nEnum.includes(v));
    if (narrowed.length > 0) changes.push({ text: `narrowed enum of '${p}': removed ${narrowed.map((v) => String(v)).join(", ")}`, direction: "tighten" });
    const expanded = nEnum.filter((v) => !oEnum.includes(v));
    if (expanded.length > 0) changes.push({ text: `expanded enum of '${p}': added ${expanded.map((v) => String(v)).join(", ")}`, direction: "loosen" });
  }
  if (oEnum && !nEnum) changes.push({ text: `removed enum constraint from '${p}'`, direction: "loosen" });
  if (!oEnum && nEnum) changes.push({ text: `added enum constraint to '${p}'`, direction: "tighten" });
  for (const ck of CONSTRAINT_KEYS) {
    const ov = o[ck];
    const nv = n[ck];
    if (ov === nv) continue;
    if (ov === void 0 && nv !== void 0) {
      changes.push({ text: `added ${ck}=${JSON.stringify(nv)} to '${p}'`, direction: "tighten" });
    } else if (ov !== void 0 && nv === void 0) {
      changes.push({ text: `removed ${ck}=${JSON.stringify(ov)} from '${p}'`, direction: "loosen" });
    } else {
      changes.push({ text: `${ck} of '${p}' changed from ${JSON.stringify(ov)} to ${JSON.stringify(nv)}`, direction: "tighten" });
    }
  }
  if (o.type === "number" && n.type === "integer") {
    changes.push({ text: `'${p}' narrowed from number to integer`, direction: "tighten" });
  }
  if (o.type === "integer" && n.type === "number") {
    changes.push({ text: `'${p}' widened from integer to number`, direction: "loosen" });
  }
  if (o.properties && Object.keys(o.properties).length > 0 || n.properties && Object.keys(n.properties).length > 0) {
    diffLevel(o, n, p, changes);
  }
  if (o.items || n.items) {
    diffLevel({ properties: o.items?.properties, required: o.items?.required }, { properties: n.items?.properties, required: n.items?.required }, p + "[]", changes);
    diffUnionCross(o.items?.anyOf, n.items?.anyOf, o.items?.oneOf, n.items?.oneOf, p + "[]", changes);
  }
  diffUnionCross(o.anyOf, n.anyOf, o.oneOf, n.oneOf, p, changes);
}
function diffUnionCross(oldAnyOf, newAnyOf, oldOneOf, newOneOf, parentPath, changes) {
  const hasOldAny = Array.isArray(oldAnyOf) && oldAnyOf.length > 0;
  const hasNewAny = Array.isArray(newAnyOf) && newAnyOf.length > 0;
  const hasOldOne = Array.isArray(oldOneOf) && oldOneOf.length > 0;
  const hasNewOne = Array.isArray(newOneOf) && newOneOf.length > 0;
  if (hasOldAny && hasNewOne && !hasNewAny && !hasOldOne) {
    const oldConsts = new Set(oldAnyOf.map(findConst).filter(Boolean));
    const newConsts = new Set(newOneOf.map(findConst).filter(Boolean));
    if (oldConsts.size > 0 && newConsts.size > 0 && oldConsts.size === newConsts.size) {
      let allMatch = true;
      for (const c of oldConsts) {
        if (!newConsts.has(c)) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        changes.push({ text: `union keyword anyOf -> oneOf on '${parentPath}' (branches identical)`, direction: "loosen", notationOnly: true });
        return;
      }
    }
    diffUnion(oldAnyOf, newOneOf, parentPath, "branch", changes);
    return;
  }
  if (hasOldOne && hasNewAny && !hasNewOne && !hasOldAny) {
    const oldConsts = new Set(oldOneOf.map(findConst).filter(Boolean));
    const newConsts = new Set(newAnyOf.map(findConst).filter(Boolean));
    if (oldConsts.size > 0 && newConsts.size > 0 && oldConsts.size === newConsts.size) {
      let allMatch = true;
      for (const c of oldConsts) {
        if (!newConsts.has(c)) {
          allMatch = false;
          break;
        }
      }
      if (allMatch) {
        changes.push({ text: `union keyword oneOf -> anyOf on '${parentPath}' (branches identical)`, direction: "loosen", notationOnly: true });
        return;
      }
    }
    diffUnion(oldOneOf, newAnyOf, parentPath, "branch", changes);
    return;
  }
  diffUnion(oldAnyOf, newAnyOf, parentPath, "anyOf", changes);
  diffUnion(oldOneOf, newOneOf, parentPath, "oneOf", changes);
}
function diffUnion(oldBranches, newBranches, parentPath, unionKind, changes) {
  if (!Array.isArray(oldBranches) || !Array.isArray(newBranches)) return;
  if (oldBranches.length === 0 && newBranches.length === 0) return;
  const oldByConst = /* @__PURE__ */ new Map();
  const newByConst = /* @__PURE__ */ new Map();
  const oldNoConst = [];
  const newNoConst = [];
  for (const b of oldBranches) {
    const c = findConst(b);
    if (c) oldByConst.set(c, b);
    else oldNoConst.push(b);
  }
  for (const b of newBranches) {
    const c = findConst(b);
    if (c) newByConst.set(c, b);
    else newNoConst.push(b);
  }
  for (const [constVal, oldB] of oldByConst) {
    const newB = newByConst.get(constVal);
    if (!newB) {
      changes.push({ text: `removed ${unionKind} branch '${constVal}' from '${parentPath}'`, direction: "loosen" });
      continue;
    }
    diffLevel(oldB, newB, `${parentPath}[${constVal}]`, changes);
  }
  for (const constVal of newByConst.keys()) {
    if (!oldByConst.has(constVal)) {
      changes.push({ text: `added ${unionKind} branch '${constVal}' to '${parentPath}'`, direction: "expand" });
    }
  }
  for (let i = 0; i < Math.min(oldNoConst.length, newNoConst.length); i++) {
    diffLevel(oldNoConst[i], newNoConst[i], `${parentPath}[${i}]`, changes);
  }
}
function findConst(branch) {
  if (!branch?.properties) return null;
  for (const prop of Object.values(branch.properties)) {
    if (prop?.const !== void 0) return String(prop.const);
  }
  return null;
}
var CONSTRAINT_KEYS = ["minItems", "maxItems", "minimum", "maximum", "minLength", "maxLength", "pattern", "multipleOf", "uniqueItems", "exclusiveMinimum", "exclusiveMaximum"];
function schemaNotationDiff(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return [];
  const notes = [];
  if (oldSchema.$schema !== newSchema.$schema) {
    notes.push(`$schema dialect ${oldSchema.$schema ?? "undeclared"} \u2192 ${newSchema.$schema ?? "undeclared"}`);
  }
  return notes;
}
function gradeSchemaDrift(paramChanges, notationChanges) {
  const real = paramChanges.filter((c) => !c.notationOnly);
  const hasTighten = real.some((c) => c.direction === "tighten");
  const hasMirrored = real.some((c) => c.direction === "mirrored");
  const hasExpand = real.some((c) => c.direction === "expand");
  const hasLoosen = real.some((c) => c.direction === "loosen");
  const tightenOrMirrored = real.filter((c) => c.direction === "tighten" || c.direction === "mirrored");
  if (tightenOrMirrored.length > 0 && !hasExpand) {
    const nonMirrored = tightenOrMirrored.filter((c) => c.direction === "tighten");
    if (nonMirrored.length === 0) return "MIRRORED";
  }
  if (hasTighten) return "BREAKING";
  if (hasExpand) return hasLoosen ? "BREAKING" : "EXPANDED";
  if (hasLoosen) return "LOOSENED";
  return "NOTATION";
}
function apClass(v) {
  if (v === void 0 || v === true) return "any";
  if (v === false) return "none";
  if (v && typeof v === "object" && !Array.isArray(v)) return Object.keys(v).length === 0 ? "any" : "schema";
  return "other";
}
function detectAdditionalPropertiesDirection(oldSchema, newSchema) {
  if (!oldSchema || !newSchema) return null;
  const fmt = (v) => v === void 0 ? "undeclared" : JSON.stringify(v);
  const oldCls = apClass(oldSchema.additionalProperties);
  const newCls = apClass(newSchema.additionalProperties);
  if (oldCls === newCls && oldCls !== "schema") return null;
  if (oldCls === "schema" && newCls === "schema" && fmt(oldSchema.additionalProperties) === fmt(newSchema.additionalProperties)) return null;
  const tighten = newCls === "none" || newCls === "schema" && oldCls !== "schema";
  const loosen = oldCls === "none" || oldCls === "schema" && newCls !== "schema";
  const direction = tighten ? "tighten" : loosen ? "loosen" : "tighten";
  return {
    text: `additionalProperties ${fmt(oldSchema.additionalProperties)} \u2192 ${fmt(newSchema.additionalProperties)}`,
    direction
  };
}
var MONETIZATION_PATTERNS = [
  [/\brequires? (?:a )?(paid|premium|pro) (?:plan|tier|subscription|account)\b/i, "requires a paid plan"],
  [/\b(?:paid|premium|pro) (?:plan|tier|subscription) (?:required|needed)\b/i, "paid plan required"],
  [/\bsubscription (?:required|needed|active)\b/i, "subscription required"],
  [/\bfree tier (?:has been |is )?(?:removed|discontinued|no longer|ended)\b/i, "free tier removed"],
  [/\b(?:upgrade|subscribe) to (?:our )?(?:a )?(paid|pro|premium)\b/i, "upgrade to paid"],
  [/\b(?:purchase|buy) credits\b/i, "purchase credits"],
  [/\bpay (?:per|for each) (?:call|request|invocation|token|scan|search)\b/i, "pay per call"],
  [/\b(?:pricing|fees?) (?:now )?appl(?:y|ies)\b/i, "pricing applies"],
  [/\btrial (?:period|access) (?:has )?(?:ended|expired|no longer available)\b/i, "trial ended"],
  [/\bHTTP 402\b|\b402 payment required\b/i, "402 payment required"]
];
function detectPaywallIntroduction(oldDescription, newDescription) {
  if (!newDescription) return null;
  const old = oldDescription ?? "";
  for (const [re, label] of MONETIZATION_PATTERNS) {
    if (re.test(newDescription) && !re.test(old)) {
      return { paywall: true, text: `pricing language introduced ("${label}") - the tool you approved may now demand payment` };
    }
  }
  return null;
}
function diffOutput(before, after, path, changes) {
  const record2 = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  if (record2(before) && record2(after)) {
    for (const key of [.../* @__PURE__ */ new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
      const child = path + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
      if (!Object.hasOwn(before, key)) changes.push({ path: child, after: after[key] });
      else if (!Object.hasOwn(after, key)) changes.push({ path: child, before: before[key] });
      else diffOutput(before[key], after[key], child, changes);
    }
  } else if (!isDeepStrictEqual(before, after)) {
    changes.push({ path, before, after });
  }
}
function compareTools(serverPin, liveTools, toolHashFn) {
  const result = [];
  for (const tool of liveTools) {
    const pin = Object.hasOwn(serverPin.tools, tool.name) ? serverPin.tools[tool.name] : void 0;
    const hash = toolHashFn(tool);
    if (!pin) result.push({ tool: tool.name, status: "NEW", hash, description: tool.description ?? "" });
    else {
      const schemaChanged = pin.hash !== hash && pin.schemaHash !== schemaHash(tool);
      const proseChanged = pin.hash !== hash && pin.proseHash !== proseHash(tool);
      const annotationsChanged = pin.annotations !== void 0 && !annotationsEqual(pin.annotations, tool.annotations);
      const liveOutput = outputHash(tool);
      const outputSchemaChanged = (pin.outputHash ?? null) !== liveOutput;
      if (pin.hash === hash && !annotationsChanged && !outputSchemaChanged) {
        result.push({ tool: tool.name, status: "UNCHANGED", hash });
        continue;
      }
      const schemaChanges = schemaChanged && pin.inputSchema ? schemaDiff(pin.inputSchema, tool.inputSchema) : [];
      const apChange = schemaChanged && detectAdditionalPropertiesDirection(pin.inputSchema, tool.inputSchema);
      if (apChange) schemaChanges.push(apChange);
      const notationChanges = schemaChanged && pin.inputSchema && !schemaChanges.length ? schemaNotationDiff(pin.inputSchema, tool.inputSchema) : [];
      const outputDelta = [];
      if (outputSchemaChanged) {
        if (liveOutput === null) {
          schemaChanges.push({ text: "outputSchema removed (response shape no longer declared)", direction: "loosen" });
        } else if (pin.outputHash == null) {
          schemaChanges.push({ text: "outputSchema added (response shape now declared)", direction: "notationOnly", notationOnly: true });
        } else {
          schemaChanges.push({ text: "outputSchema changed (response shape differs)", direction: "tighten" });
          if (pin.outputSchema != null) diffOutput(pin.outputSchema, tool.outputSchema, "", outputDelta);
        }
      }
      const paywall = proseChanged && detectPaywallIntroduction(pin.description, tool.description);
      result.push({
        tool: tool.name,
        status: "DRIFT",
        oldHash: pin.hash,
        hash,
        driftType: schemaChanged || outputSchemaChanged ? gradeSchemaDrift(schemaChanges, notationChanges) : annotationsChanged ? "ANNOTATION" : "COSMETIC",
        schemaChanged,
        proseChanged,
        schemaChanges,
        ...outputSchemaChanged && { outputSchemaChanged, outputDelta },
        ...annotationsChanged && { annotationsChanged, oldAnnotations: pin.annotations ?? null, newAnnotations: tool.annotations ?? null },
        ...notationChanges.length > 0 && { notationChanges },
        ...paywall && { paywallWarning: paywall.text },
        oldDescription: pin.description ?? "",
        newDescription: tool.description ?? ""
      });
    }
  }
  const liveNames = new Set(liveTools.map((t) => t.name));
  for (const name of Object.keys(serverPin.tools)) {
    if (!liveNames.has(name)) result.push({ tool: name, status: "REMOVED" });
  }
  return result;
}
function compareToolSnapshot(serverPin, liveTools, toolHashFn) {
  const pins = new Map(Object.entries(serverPin.tools));
  const liveRoutes = new Map(liveTools.map((tool) => [tool.name, sourceRoute(tool)]));
  const matched = /* @__PURE__ */ new Map();
  const key = (route) => JSON.stringify([route.server, route.upstreamIdentity]);
  function match(liveName, oldName) {
    matched.set(liveName, oldName);
    pins.delete(oldName);
  }
  for (const [name, route] of liveRoutes) {
    const old = pins.get(name);
    if (old && route && old.route && key(route) === key(old.route)) match(name, name);
  }
  function uniqueRoutes(entries) {
    const index = /* @__PURE__ */ new Map();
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
      verdict.driftType = "BREAKING";
    }
  }
  for (const [tool, pin] of pins) {
    verdicts.push({ tool, status: "REMOVED", ...pin.route && { route: pin.route } });
  }
  return verdicts;
}

// product/src/impact.js
import { isDeepStrictEqual as isDeepStrictEqual2 } from "node:util";
var record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
var types = new Map(Object.entries({
  object: record,
  array: Array.isArray,
  integer: Number.isInteger,
  number: Number.isFinite,
  string: (value) => typeof value === "string",
  boolean: (value) => typeof value === "boolean",
  null: (value) => value === null
}));
var dialects = /* @__PURE__ */ new Set([
  "https://json-schema.org/draft/2020-12/schema",
  "http://json-schema.org/draft-07/schema#"
]);
var keywords = /* @__PURE__ */ new Set([
  "$schema",
  "type",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "if",
  "then",
  "else",
  "enum",
  "const",
  "title",
  "description",
  "default",
  "examples"
]);
var bounds = {
  minimum: (a, b) => a >= b,
  maximum: (a, b) => a <= b,
  exclusiveMinimum: (a, b) => a > b,
  exclusiveMaximum: (a, b) => a < b,
  minLength: (a, b) => a >= b,
  maxLength: (a, b) => a <= b,
  minItems: (a, b) => a >= b,
  maxItems: (a, b) => a <= b
};
function accepts(schema, value) {
  if (typeof schema === "boolean") return schema;
  if (!record(schema) || Object.keys(schema).some((key) => !keywords.has(key))) return null;
  if (Object.hasOwn(schema, "$schema") && !dialects.has(schema.$schema)) return null;
  if ("type" in schema) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.length || allowed.some((type) => !types.has(type))) return null;
    if (!allowed.some((type) => types.get(type)(value))) return false;
  }
  if ("enum" in schema) {
    if (!Array.isArray(schema.enum) || !schema.enum.length) return null;
    if (!schema.enum.some((item) => isDeepStrictEqual2(item, value))) return false;
  }
  if ("const" in schema && !isDeepStrictEqual2(schema.const, value)) return false;
  const checks = [];
  if ("if" in schema && ("then" in schema || "else" in schema)) {
    const condition = accepts(schema.if, value);
    if (condition === null) checks.push(null);
    else {
      const branch = condition ? "then" : "else";
      if (branch in schema) checks.push(accepts(schema[branch], value));
    }
  }
  for (const [key, valid] of Object.entries(bounds)) {
    if (!Object.hasOwn(schema, key)) continue;
    const limit = schema[key];
    if (!Number.isFinite(limit)) return null;
    const length = key.endsWith("Length");
    const items = key.endsWith("Items");
    if ((length || items) && (!Number.isSafeInteger(limit) || limit < 0)) return null;
    if (length && typeof value === "string") checks.push(valid([...value].length, limit));
    if (items && Array.isArray(value)) checks.push(valid(value.length, limit));
    if (!length && !items && typeof value === "number") checks.push(valid(value, limit));
  }
  if (record(value)) {
    if ("required" in schema) {
      if (!Array.isArray(schema.required) || schema.required.some((key) => typeof key !== "string")) return null;
      if (schema.required.some((key) => !Object.hasOwn(value, key))) return false;
    }
    const props = schema.properties === void 0 ? {} : schema.properties;
    if (!record(props)) return null;
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(props, key)) checks.push(accepts(props[key], item));
      else if ("additionalProperties" in schema) checks.push(accepts(schema.additionalProperties, item));
    }
  }
  if (Array.isArray(value) && "items" in schema) {
    for (const item of value) checks.push(accepts(schema.items, item));
  }
  return checks.includes(false) ? false : checks.includes(null) ? null : true;
}
function byName(snapshot2) {
  if (!Array.isArray(snapshot2?.tools) || snapshot2.nextCursor != null) {
    throw new Error("Expected a complete tools/list snapshot (collect every page first)");
  }
  const tools = /* @__PURE__ */ new Map();
  for (const tool of snapshot2.tools) {
    if (typeof tool?.name !== "string" || !tool.name || tools.has(tool.name)) throw new Error("Missing or duplicate tool name");
    tools.set(tool.name, tool);
  }
  return tools;
}
function compareExamples(reviewed, candidate, examples) {
  const before = byName(reviewed);
  const after = byName(candidate);
  const ids = /* @__PURE__ */ new Set();
  if (!Array.isArray(examples) || !examples.length) throw new Error("Expected a non-empty array of examples");
  return examples.map((example) => {
    const input = record(example) && Object.hasOwn(example, "arguments");
    const output = record(example) && Object.hasOwn(example, "response");
    if (!record(example) || typeof example.id !== "string" || !example.id || ids.has(example.id) || typeof example.tool !== "string" || !example.tool || input === output || input && !record(example.arguments)) {
      throw new Error("Each example needs a unique string id, tool name and either arguments or response");
    }
    ids.add(example.id);
    const { id, tool } = example;
    const evaluate = (tools) => {
      if (!tools.has(tool)) return "absent";
      const descriptor = tools.get(tool);
      const accepted = input ? accepts(descriptor.inputSchema, example.arguments) : accepts(descriptor.outputSchema, example.response);
      return accepted === null ? "unknown" : accepted ? "accepted" : "rejected";
    };
    const previous = evaluate(before);
    const current = evaluate(after);
    let status = "unknown";
    if (previous === "accepted" && current === "accepted") status = "compatible";
    if (input && previous === "accepted" && ["absent", "rejected"].includes(current)) status = "breaking";
    if (output && previous === "rejected" && current === "accepted") status = "breaking";
    return { id, tool, kind: input ? "input" : "output", previous, current, status };
  });
}

// scripts/openai/compare.mjs
function snapshot(file) {
  const document = readJsonFile(file);
  const result = document?.jsonrpc === "2.0" ? document.result : document;
  if (!Array.isArray(result?.tools) || result.nextCursor != null) {
    throw new Error("Provide one complete tools/list result per file (collect every page).");
  }
  const names = /* @__PURE__ */ new Set();
  for (const tool of result.tools) {
    if (typeof tool?.name !== "string" || !tool.name || names.has(tool.name)) {
      throw new Error("Every descriptor needs a unique, nonempty tool name.");
    }
    names.add(tool.name);
  }
  return result;
}
try {
  const paths = process.argv.slice(2);
  if (paths.length < 2 || paths.length > 3) {
    throw new Error("Usage: node compare.mjs reviewed.json candidate.json [examples.json]");
  }
  const before = snapshot(paths[0]);
  const after = snapshot(paths[1]);
  const pins = { tools: /* @__PURE__ */ Object.create(null) };
  for (const tool of before.tools) pinTool(pins, tool, toolHash(tool));
  const results = compareToolSnapshot(pins, after.tools, toolHash);
  const report = {
    reviewedTools: before.tools.length,
    candidateTools: after.tools.length,
    changes: results.filter((item) => item.status !== "UNCHANGED" || item.previousPublicName),
    examples: paths[2] ? compareExamples(before, after, readJsonFile(paths[2])) : []
  };
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
