// Decision Table Toolkit - engine v0.4.0
// https://github.com/kazuno47/decision-table-toolkit  (types: decision-table-engine.d.ts)
// Copyright (c) 2026 kazuno47. Released under the MIT License (see LICENSE in the repository).
// src/schema.ts
var text = (maxLength = 1024) => ({ type: "string", maxLength });
var id = { type: "string", minLength: 1, maxLength: 128 };
var array = (items, minItems = 0) => ({ type: "array", items, minItems, maxItems: 1e4 });
var object = (properties, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
var scalar = { oneOf: [{ type: "boolean" }, text()] };
var nullable = { oneOf: [text(128), { type: "null" }] };
var range = object({ lower: nullable, upper: nullable, lowerInclusive: { type: "boolean" }, upperInclusive: { type: "boolean" } });
var partition = { oneOf: [
  object({ id, label: text(), kind: { const: "values" }, values: array(scalar, 1) }),
  object({ id, label: text(), kind: { const: "range" }, range }),
  object({ id, label: text(), kind: { const: "missing" } })
] };
var condition = object({ id, name: text(), type: { enum: ["boolean", "enum", "number", "string", "date"] }, partitions: array(partition, 1) });
var resultTypes = ["boolean", "number", "string", "date"];
var output = { oneOf: [
  object({ id, name: text(), kind: { const: "action" } }),
  object({ id, name: text(), kind: { const: "result" }, type: { enum: resultTypes } }),
  object({ id, name: text(), kind: { const: "result" }, type: { const: "enum" }, values: array(text(), 1) })
] };
var directive = { oneOf: [object({ outputId: id, state: { const: "unset" } }), object({ outputId: id, state: { const: "set" }, value: scalar })] };
var selection = object({ conditionId: id, partitionIds: array(id, 1) });
var clause = object({ selections: array(selection) });
var rule = object({ id, anyOf: array(clause, 1), directives: array(directive) });
var documentSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  title: "Decision Table Toolkit 1.0 / 1.1 (schemaVersion 1.0 additionally requires every condition exactly once in each clause; the application enforces this)",
  ...object({ schemaVersion: { enum: ["1.0", "1.1"] }, id, title: text(256), conditions: array(condition), outputs: array(output), rules: array(rule) })
};
function checkShape(value, schema = documentSchema, path = "$", depth = 0) {
  if (depth > 24) return [`${path}: \u5165\u308C\u5B50\u304C\u6DF1\u3059\u304E\u307E\u3059`];
  if (schema.oneOf) return schema.oneOf.filter((s) => checkShape(value, s, path, depth + 1).length === 0).length === 1 ? [] : [`${path}: \u30C7\u30FC\u30BF\u5F62\u5F0F\u304C\u4E00\u81F4\u3057\u306A\u3044\u304B\u3001\u672A\u77E5\u30D5\u30A3\u30FC\u30EB\u30C9\u304C\u3042\u308A\u307E\u3059`];
  if ("const" in schema && value !== schema.const) return [`${path}: \u672A\u5BFE\u5FDC\u306E\u5024 ${String(value)}`];
  if (schema.enum && !schema.enum.includes(value)) return [`${path}: \u672A\u5BFE\u5FDC\u306E\u5024 ${String(value)}`];
  const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
  if (schema.type && type !== schema.type) return [`${path}: ${schema.type} \u304C\u5FC5\u8981\u3067\u3059`];
  if (type === "string") {
    const s = value;
    if (s.length < (schema.minLength ?? 0) || s.length > (schema.maxLength ?? 1e5)) return [`${path}: \u6587\u5B57\u6570\u304C\u7BC4\u56F2\u5916\u3067\u3059`];
  }
  if (schema.type === "array") {
    const a = value;
    if (a.length < (schema.minItems ?? 0) || a.length > (schema.maxItems ?? 1e4)) return [`${path}: \u8981\u7D20\u6570\u304C\u7BC4\u56F2\u5916\u3067\u3059`];
    return a.flatMap((v, i) => checkShape(v, schema.items, `${path}[${i}]`, depth + 1));
  }
  if (schema.type === "object") {
    const o = value, props = schema.properties ?? {};
    const errors = (schema.required ?? []).filter((k) => !Object.hasOwn(o, k)).map((k) => `${path}.${k}: \u5FC5\u9808\u3067\u3059`);
    for (const k of Object.keys(o)) {
      if (!Object.hasOwn(props, k)) errors.push(`${path}.${k}: \u672A\u77E5\u306E\u30D5\u30A3\u30FC\u30EB\u30C9\u3067\u3059`);
      else errors.push(...checkShape(o[k], props[k], `${path}.${k}`, depth + 1));
    }
    return errors;
  }
  return [];
}

// src/core.ts
var LIMIT = 1e4;
var uid = (prefix = "id") => `${prefix}-${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
var clone = (v) => structuredClone(v);
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v !== null && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
var emptyTable = () => ({ schemaVersion: "1.1", id: uid("table"), title: "\u65B0\u3057\u3044\u6C7A\u5B9A\u8868", conditions: [], outputs: [], rules: [] });
function decimal(s) {
  if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(s) || s.length > 128) throw new Error(`\u6570\u5024\u306E\u5F62\u5F0F\u304C\u4E0D\u6B63\u3067\u3059: ${s}`);
  const [whole, fraction = ""] = s.split(".");
  return [BigInt(whole + fraction), fraction.length];
}
function compareDecimal(a, b) {
  const [x, xs] = decimal(a), [y, ys] = decimal(b), scale = Math.max(xs, ys);
  const left = x * 10n ** BigInt(scale - xs), right = y * 10n ** BigInt(scale - ys);
  return left < right ? -1 : left > right ? 1 : 0;
}
function day(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`\u65E5\u4ED8\u306F YYYY-MM-DD: ${s}`);
  const [y, m, d] = s.split("-").map(Number), leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const months = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (y < 1 || y > 9999 || m < 1 || m > 12 || d < 1 || d > months[m - 1]) throw new Error(`\u5B9F\u5728\u3057\u306A\u3044\u65E5\u4ED8\u3067\u3059: ${s}`);
  const prev = y - 1;
  return prev * 365 + Math.floor(prev / 4) - Math.floor(prev / 100) + Math.floor(prev / 400) + months.slice(0, m - 1).reduce((a, b) => a + b, 0) + d;
}
function validValue(type, value, choices) {
  if (type === "boolean") return typeof value === "boolean";
  if (typeof value !== "string") return false;
  if (type === "enum") return !choices || choices.includes(value);
  try {
    if (type === "number") decimal(value);
    if (type === "date") day(value);
    return true;
  } catch {
    return false;
  }
}
function interval(type, r) {
  if (type === "date") return { low: r.lower === null ? day("0001-01-01") : day(r.lower) + (r.lowerInclusive ? 0 : 1), high: r.upper === null ? day("9999-12-31") : day(r.upper) - (r.upperInclusive ? 0 : 1), li: true, hi: true };
  if (r.lower !== null) decimal(r.lower);
  if (r.upper !== null) decimal(r.upper);
  return { low: r.lower, high: r.upper, li: r.lowerInclusive, hi: r.upperInclusive };
}
var cmp = (a, b) => typeof a === "number" ? Math.sign(a - b) : compareDecimal(a, b);
function rangeEmpty(type, r) {
  const i = interval(type, r);
  if (i.low === null || i.high === null) return false;
  const c = cmp(i.low, i.high);
  return c > 0 || c === 0 && !(i.li && i.hi);
}
function partitionsOverlap(type, a, b) {
  if (a.kind === "missing" || b.kind === "missing") return a.kind === b.kind;
  if (a.kind === "values" && b.kind === "values") return a.values.some((x2) => b.values.includes(x2));
  if (a.kind !== "range" || b.kind !== "range") return false;
  const x = interval(type, a.range), y = interval(type, b.range);
  if (x.high !== null && y.low !== null) {
    const c = cmp(x.high, y.low);
    if (c < 0 || c === 0 && !(x.hi && y.li)) return false;
  }
  if (y.high !== null && x.low !== null) {
    const c = cmp(y.high, x.low);
    if (c < 0 || c === 0 && !(y.hi && x.li)) return false;
  }
  return true;
}
function validate(table) {
  const shape = checkShape(table);
  if (shape.length) return shape.map((message) => ({ level: "error", target: "$", message }));
  const ds = [], error = (target, message) => ds.push({ level: "error", target, message });
  const unique = (ids, target) => {
    if (new Set(ids).size !== ids.length) error(target, "ID/\u5019\u88DC\u306E\u91CD\u8907\u304C\u3042\u308A\u307E\u3059");
  };
  unique(table.conditions.map((c) => c.id), "conditions");
  unique(table.outputs.map((o) => o.id), "outputs");
  unique(table.rules.map((r) => r.id), "rules");
  for (const c of table.conditions) {
    unique(c.partitions.map((p) => p.id), c.id);
    for (const p of c.partitions) {
      try {
        if (p.kind === "values") {
          if (["number", "date"].includes(c.type)) error(c.id, "\u6570\u5024\u30FB\u65E5\u4ED8\u306E\u5024\u306F\u7BC4\u56F2\u3067\u5B9A\u7FA9\u3057\u3066\u304F\u3060\u3055\u3044");
          unique(p.values.map(stable), p.id);
          if (p.values.some((v) => !validValue(c.type, v))) error(p.id, "\u6761\u4EF6\u306E\u578B\u3068\u5024\u304C\u4E00\u81F4\u3057\u307E\u305B\u3093");
        }
        if (p.kind === "range") {
          if (!["number", "date"].includes(c.type)) error(p.id, "\u3053\u306E\u578B\u3067\u306F\u7BC4\u56F2\u3092\u6307\u5B9A\u3067\u304D\u307E\u305B\u3093");
          else if (rangeEmpty(c.type, p.range)) error(p.id, "\u9006\u8EE2\u3057\u305F\u7BC4\u56F2\u307E\u305F\u306F\u7A7A\u306E\u7BC4\u56F2\u3067\u3059");
        }
      } catch (e) {
        error(p.id, String(e.message));
      }
    }
    for (let i = 0; i < c.partitions.length; i++) for (let j = i + 1; j < c.partitions.length; j++) {
      try {
        if (partitionsOverlap(c.type, c.partitions[i], c.partitions[j])) error(c.id, `\u6761\u4EF6\u306E\u5024\u304C\u91CD\u8907\u3057\u3066\u3044\u307E\u3059: ${c.partitions[i].label} / ${c.partitions[j].label}`);
      } catch {
      }
    }
  }
  for (const o of table.outputs) if (o.kind === "result" && o.type === "enum") unique(o.values ?? [], o.id);
  if (table.rules.length && !table.conditions.length) error("conditions", "\u898F\u5247\u306B\u306F\u6761\u4EF6\u5B9A\u7FA9\u304C\u5FC5\u8981\u3067\u3059");
  for (const r of table.rules) {
    for (const clause2 of r.anyOf) {
      unique(clause2.selections.map((s) => s.conditionId), r.id);
      if (table.schemaVersion === "1.0" && clause2.selections.length !== table.conditions.length) error(r.id, "\u5404\u6761\u4EF6\u30921\u56DE\u305A\u3064\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044\uFF08\u6761\u4EF6\u306E\u7701\u7565\u306F\u30B9\u30AD\u30FC\u30DE1.1\u306E\u307F\uFF09");
      for (const s of clause2.selections) {
        const c = table.conditions.find((c2) => c2.id === s.conditionId);
        unique(s.partitionIds, r.id);
        if (!c || s.partitionIds.some((id2) => !c.partitions.some((p) => p.id === id2))) error(r.id, "\u672A\u77E5\u306E\u6761\u4EF6\u30FB\u5024\u3078\u306E\u53C2\u7167\u3067\u3059");
      }
    }
    if (r.directives.length !== table.outputs.length) error(r.id, "\u3059\u3079\u3066\u306E\u52D5\u4F5C\u306B\u3064\u3044\u3066\u52D5\u4F5C\u6307\u5B9A\u304C\u5FC5\u8981\u3067\u3059");
    r.directives.forEach((d, i) => {
      const o = table.outputs[i];
      if (!o || d.outputId !== o.id) error(r.id, "\u52D5\u4F5C\u306E\u53C2\u7167\u307E\u305F\u306F\u9806\u5E8F\u304C\u4E0D\u6B63\u3067\u3059");
      else if (d.state === "set" && !validValue(o.kind === "action" ? "boolean" : o.type, d.value, o.kind === "result" ? o.values : void 0)) error(r.id, `\u52D5\u4F5C\u300C${o.name}\u300D\u306E\u578B\u307E\u305F\u306F\u5024\u304C\u4E0D\u6B63\u3067\u3059`);
    });
  }
  return ds;
}
function assertValid(t) {
  const errors = validate(t);
  if (errors.length) throw new Error(errors.slice(0, 8).map((e) => `${e.target}: ${e.message}`).join("\n"));
}
function decode(text2) {
  if (new TextEncoder().encode(text2).byteLength > 10 * 1024 * 1024) throw new Error("JSON\u306F10MiB\u4EE5\u4E0B\u306B\u3057\u3066\u304F\u3060\u3055\u3044");
  const t = JSON.parse(text2);
  assertValid(t);
  return t;
}
function count(t) {
  return t.conditions.length ? t.conditions.reduce((n, c) => n * BigInt(c.partitions.length), 1n) : 0n;
}
function atoms(t, limit = LIMIT) {
  if (count(t) > BigInt(limit)) throw new Error(`\u6761\u4EF6\u6307\u5B9A\u306E\u5168\u7D44\u5408\u305B${count(t)}\u4EF6\u306F\u8A08\u7B97\u4E88\u7B97${limit}\u4EF6\u3092\u8D85\u3048\u308B\u305F\u3081\u5217\u6319\u3067\u304D\u307E\u305B\u3093\u3002\u898F\u5247\u30921\u884C\u305A\u3064\u8A18\u8FF0\u3057\u3066\u304F\u3060\u3055\u3044\uFF08\u691C\u8A3C\u30FB\u7C21\u5358\u5316\u30FB\u89E3\u91C8\u306F\u5217\u6319\u306A\u3057\u3067\u5229\u7528\u3067\u304D\u307E\u3059\uFF09`);
  if (!t.conditions.length) return [];
  let cells = [{}];
  for (const c of t.conditions) cells = cells.flatMap((a) => c.partitions.map((p) => ({ ...a, [c.id]: p.id })));
  return cells;
}
function matches(rule2, atom) {
  return rule2.anyOf.some((c) => c.selections.every((s) => s.partitionIds.includes(atom[s.conditionId])));
}
function normalizedDirectives(t, ds) {
  return ds.map((d, i) => {
    const o = t.outputs[i];
    if (o?.kind === "action" && d.state === "set" && d.value !== true) return { outputId: d.outputId, state: "unset" };
    if (d.state === "set" && o?.kind === "result" && o.type === "number" && typeof d.value === "string") {
      let [value, scale] = decimal(d.value);
      while (scale > 0 && value % 10n === 0n) {
        value /= 10n;
        scale--;
      }
      return { ...d, value: `${value}:${scale}` };
    }
    return d;
  });
}
function valueKey(t, r, o) {
  const d = normalizedDirectives(t, r.directives)[o];
  return !d || d.state !== "set" ? null : stable(d.value);
}
function resultOf(t, atom) {
  const sets = t.outputs.map(() => /* @__PURE__ */ new Set());
  for (const r of t.rules) if (matches(r, atom)) t.outputs.forEach((_, o) => {
    const k = valueKey(t, r, o);
    if (k !== null) sets[o].add(k);
  });
  return sets.map((x) => [...x].sort());
}
function traceKey(t, atom) {
  return stable(resultOf(t, atom));
}
function verifyEquivalent(a, b, budget = 2e6) {
  assertValid(a);
  assertValid(b);
  if (stable(a.conditions) !== stable(b.conditions) || stable(a.outputs) !== stable(b.outputs)) return { equal: false, checked: 0, reason: "\u5B9A\u7FA9\u304C\u7570\u306A\u308A\u307E\u3059" };
  const cells = atoms(a);
  const weight = (t) => t.rules.reduce((n, r) => n + r.anyOf.reduce((n2, c) => n2 + c.selections.reduce((n3, s) => n3 + s.partitionIds.length, 0), 0), 0);
  if (cells.length * (weight(a) + weight(b) + 1) > budget) return { equal: false, checked: 0, reason: "\u8A3C\u660E\u306E\u8A08\u7B97\u4E88\u7B97\u3092\u8D85\u3048\u307E\u3059" };
  for (let i = 0; i < cells.length; i++) if (traceKey(a, cells[i]) !== traceKey(b, cells[i])) return { equal: false, checked: i + 1, reason: "\u6761\u4EF6\u306E\u7D44\u5408\u305B\u306B\u5BFE\u3059\u308B\u52D5\u4F5C\u304C\u7570\u306A\u308A\u307E\u3059" };
  return { equal: true, checked: cells.length };
}
function replaceCandidate(t, c) {
  const at2 = t.rules.findIndex((r) => r.id === (c.anchor ?? c.before[0]));
  const rules = t.rules.flatMap((r, i) => i === at2 ? [clone(c.replacement)] : c.before.includes(r.id) ? [] : [clone(r)]);
  const omits = c.replacement.anyOf.some((clause2) => clause2.selections.length < t.conditions.length);
  return { ...clone(t), schemaVersion: omits ? "1.1" : t.schemaVersion, rules };
}
function applyCandidate(t, c) {
  if (stable(t) !== c.base) throw new Error("\u8868\u304C\u5909\u66F4\u3055\u308C\u305F\u305F\u3081\u5019\u88DC\u306F\u5931\u52B9\u3057\u307E\u3057\u305F\u3002\u518D\u8A08\u7B97\u3057\u3066\u304F\u3060\u3055\u3044");
  if (!verifyStructural(t, c)) throw new Error("\u7B49\u4FA1\u6027\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093: \u898F\u5247\u306E\u91CD\u306A\u308A\u3068\u9806\u5E8F\u304B\u3089\u8A3C\u660E\u3067\u304D\u307E\u305B\u3093");
  const b = replaceCandidate(t, c);
  if (c.proof === "enumeration") {
    const proof = verifyEquivalent(t, b);
    if (!proof.equal) throw new Error(`\u7B49\u4FA1\u6027\u3092\u78BA\u8A8D\u3067\u304D\u307E\u305B\u3093: ${proof.reason}`);
  }
  assertValid(b);
  return b;
}
function diagnose(t) {
  const result = validate(t);
  if (result.length) return result;
  for (const r of t.rules) if (t.outputs.length && idle(t, r)) result.push({ level: "warning", target: r.id, message: "\u3053\u306E\u898F\u5247\u306F\u52D5\u4F5C\u3092\u4F55\u3082\u6307\u5B9A\u3057\u3066\u3044\u307E\u305B\u3093\uFF08\u52D5\u4F5C\u6307\u5B9A\u304C\u3059\u3079\u3066\u300C\u2212\u300D\u3067\u3059\uFF09" });
  try {
    const total = count(t);
    if (total > 0n) {
      const cov = coverage(t);
      if (!cov.complete) result.push({ level: "warning", target: "rules", message: "\u5B8C\u5099\u6027\u306F\u8A08\u7B97\u4E88\u7B97\u3092\u8D85\u3048\u305F\u305F\u3081\u5224\u5B9A\u3067\u304D\u3066\u3044\u307E\u305B\u3093\uFF08\u5B8C\u5099\u3057\u3066\u3044\u308B\u3068\u306F\u5224\u5B9A\u3057\u3066\u3044\u307E\u305B\u3093\uFF09" });
      else if (cov.uncovered) {
        result.push({ level: "warning", target: "rules", message: `\u5B8C\u5099\u3057\u3066\u3044\u307E\u305B\u3093\uFF1A\u6761\u4EF6\u6307\u5B9A\u306E${cov.uncovered}\u7D44\u5408\u305B\u3092\u6E80\u8DB3\u3059\u308B\u898F\u5247\u304C\u3042\u308A\u307E\u305B\u3093\uFF08\u5B9A\u7FA9\u3057\u305F\u5024\u306E\u7BC4\u56F2\u5185\uFF09` });
        cov.chunks.slice(0, 20).forEach((chunk) => result.push({ level: "warning", target: "\u5B8C\u5099\u6027", message: `${describeChunk(t, chunk)}\uFF08${chunk.size}\u7D44\u5408\u305B\uFF09` }));
        if (cov.chunks.length > 20) result.push({ level: "warning", target: "\u5B8C\u5099\u6027", message: `\u307B\u304B${cov.chunks.length - 20}\u500B\u306E\u304B\u305F\u307E\u308A\u304C\u3042\u308A\u307E\u3059\u3002\u898F\u5247\u3092\u8FFD\u52A0\u3057\u3066\u518D\u691C\u8A3C\u3057\u3066\u304F\u3060\u3055\u3044` });
      }
      const clash = contradictions(t);
      if (clash.pairs) {
        result.push({ level: "error", target: "rules", message: `${clash.pairs}\u7D44${clash.complete ? "" : "\u4EE5\u4E0A"}\u306E\u898F\u5247\u3067\u52D5\u4F5C\u6307\u5B9A\u304C\u4E00\u81F4\u3057\u307E\u305B\u3093\u3002\u540C\u3058\u6761\u4EF6\u306E\u7D44\u5408\u305B\u3067\u6E80\u8DB3\u3055\u308C\u308B\u898F\u5247\u304C\u3001\u540C\u3058\u52D5\u4F5C\u306B\u7570\u306A\u308B\u5024\u3092\u6307\u5B9A\u3057\u3066\u3044\u308B\u305F\u3081\u3001\u5358\u9069\u5408\u6C7A\u5B9A\u8868\u306B\u306A\u308A\u307E\u305B\u3093` });
        clash.examples.forEach((e) => result.push({ level: "error", target: "\u4E0D\u4E00\u81F4", message: `\u898F\u5247 #${e.rules[0] + 1} \u3068 #${e.rules[1] + 1}\uFF1A${describeChunk(t, e.chunk)}\uFF08${e.chunk.size}\u7D44\u5408\u305B${e.more ? "\u307B\u304B" : ""}\uFF09\u3067\u52D5\u4F5C\u300C${e.outputs.map((o) => t.outputs[o].name).join("\u300D\u300C")}\u300D\u306E\u6307\u5B9A\u304C\u7570\u306A\u308A\u307E\u3059` }));
        if (clash.pairs > clash.examples.length) result.push({ level: "error", target: "\u4E0D\u4E00\u81F4", message: `\u307B\u304B${clash.pairs - clash.examples.length}\u7D44\u3042\u308A\u307E\u3059\u3002\u898F\u5247\u3092\u76F4\u3057\u3066\u518D\u691C\u8A3C\u3057\u3066\u304F\u3060\u3055\u3044` });
      }
      if (clash.same) result.push({ level: "info", target: "rules", message: `${clash.same}\u7D44${clash.complete ? "" : "\u4EE5\u4E0A"}\u306E\u898F\u5247\u304C\u540C\u3058\u6307\u5B9A\u3067\u91CD\u306A\u3063\u3066\u3044\u307E\u3059\u3002\u300C\u7C21\u5358\u5316\u300D\u3067\u7D50\u5408\u3067\u304D\u307E\u3059` });
      if (!clash.complete) result.push({ level: "warning", target: "rules", message: "\u52D5\u4F5C\u6307\u5B9A\u306E\u4E0D\u4E00\u81F4\u306E\u78BA\u8A8D\u306F\u8A08\u7B97\u4E88\u7B97\u3067\u6253\u3061\u5207\u308A\u307E\u3057\u305F\uFF08\u6B8B\u308A\u306F\u5224\u5B9A\u3067\u304D\u3066\u3044\u307E\u305B\u3093\uFF09" });
    }
    const keys = /* @__PURE__ */ new Set();
    for (const r of t.rules) {
      const k = stable({ anyOf: r.anyOf, directives: r.directives });
      if (keys.has(k)) result.push({ level: "warning", target: r.id, message: "\u540C\u3058\u6761\u4EF6\u6307\u5B9A\u3068\u52D5\u4F5C\u6307\u5B9A\u306E\u898F\u5247\u304C\u91CD\u8907\u3057\u3066\u3044\u307E\u3059\u3002\u300C\u7C21\u5358\u5316\u300D\u30671\u3064\u306B\u7D50\u5408\u3067\u304D\u307E\u3059" });
      keys.add(k);
    }
  } catch (e) {
    result.push({ level: "warning", target: "rules", message: e.message });
  }
  return result;
}
var fullMask = (c) => (1n << BigInt(c.partitions.length)) - 1n;
function bits(m) {
  let n = 0;
  for (; m; m >>= 1n) if (m & 1n) n++;
  return n;
}
var cubeSize = (c) => c.reduce((n, m) => n * BigInt(bits(m)), 1n);
var cubesDisjoint = (a, b) => a.some((m, i) => (m & b[i]) === 0n);
function clauseCube(t, clause2) {
  return t.conditions.map((c) => {
    const s = clause2.selections.find((s2) => s2.conditionId === c.id);
    if (!s) return fullMask(c);
    let m = 0n;
    for (const id2 of s.partitionIds) {
      const i = c.partitions.findIndex((p) => p.id === id2);
      if (i >= 0) m |= 1n << BigInt(i);
    }
    return m;
  });
}
var ruleCubes = (t, r) => r.anyOf.map((c) => clauseCube(t, c));
var rulesDisjoint = (a, b) => a.every((x) => b.every((y) => cubesDisjoint(x, y)));
function subtractCube(a, b) {
  if (cubesDisjoint(a, b)) return [a];
  const out = [], cur = a.slice();
  for (let i = 0; i < a.length; i++) {
    const rest = cur[i] & ~b[i];
    if (rest) {
      const p = cur.slice();
      p[i] = rest;
      out.push(p);
    }
    cur[i] &= b[i];
  }
  return out;
}
function compactCubes(cubes, passes = 8) {
  let list = cubes;
  for (let pass = 0; pass < passes; pass++) {
    let changed = false;
    for (let d = 0; d < (list[0]?.length ?? 0); d++) {
      const groups = /* @__PURE__ */ new Map();
      for (const c of list) {
        const key = c.map((m, i) => i === d ? "" : m.toString(36)).join(","), g = groups.get(key);
        if (g) {
          g[d] |= c[d];
          changed = true;
        } else groups.set(key, c.slice());
      }
      list = [...groups.values()];
    }
    if (!changed) break;
  }
  return list;
}
function cubeChunk(t, c) {
  return { size: cubeSize(c), selections: t.conditions.flatMap((cond, i) => c[i] === fullMask(cond) ? [] : [{ conditionId: cond.id, partitionIds: cond.partitions.filter((_, j) => c[i] >> BigInt(j) & 1n).map((p) => p.id) }]) };
}
function coverage(t, budget = 2e5, workBudget = 2e6, only) {
  if (!t.conditions.length) return { complete: true, uncovered: 0n, chunks: [] };
  const unknown = { complete: false, uncovered: 0n, chunks: [] };
  let rest = [t.conditions.map(fullMask)], work = 0, compactAt = 4096;
  for (const r of t.rules) if (!only || only(r)) for (const clause2 of r.anyOf) {
    if (!rest.length) break;
    const b = clauseCube(t, clause2), next = [];
    for (const a of rest) for (const piece of subtractCube(a, b)) next.push(piece);
    work += rest.length;
    if (work > workBudget) return unknown;
    if (next.length > compactAt) {
      work += next.length * t.conditions.length;
      rest = compactCubes(next, 2);
      compactAt = Math.max(4096, rest.length * 2);
    } else rest = next;
    if (rest.length > budget || work > workBudget) return unknown;
  }
  const uncovered = rest.reduce((n, c) => n + cubeSize(c), 0n);
  const chunks = compactCubes(rest, rest.length > 2e4 ? 1 : 8).map((c) => cubeChunk(t, c));
  chunks.sort((x, y) => x.size < y.size ? 1 : x.size > y.size ? -1 : 0);
  return { complete: true, uncovered, chunks };
}
function describeChunk(t, chunk) {
  if (!chunk.selections.length) return "\u3059\u3079\u3066\u306E\u7D44\u5408\u305B";
  return chunk.selections.map((s) => {
    const c = t.conditions.find((c2) => c2.id === s.conditionId);
    return `${c.name}=${s.partitionIds.map((id2) => c.partitions.find((p) => p.id === id2).label).join("\u30FB")}`;
  }).join(" / ") + (chunk.selections.length < t.conditions.length ? " / \u4ED6\u306E\u6761\u4EF6\u306F\u2212" : "");
}
var cubeInside = (a, b) => a.every((m, i) => (m & ~b[i]) === 0n);
function cubeClause(t, cube) {
  return { selections: t.conditions.flatMap((c, i) => cube[i] === fullMask(c) ? [] : [{ conditionId: c.id, partitionIds: c.partitions.filter((_, j) => cube[i] >> BigInt(j) & 1n).map((p) => p.id) }]) };
}
function simplifyClauses(t, anyOf) {
  let cubes = anyOf.map((c) => clauseCube(t, c));
  for (let round = 0; round < 8; round++) {
    const kept = cubes.filter((a, i) => !cubes.some((b, j) => j !== i && cubeInside(a, b) && (!cubeInside(b, a) || j < i)));
    const next = compactCubes(kept);
    if (next.length === cubes.length) {
      cubes = next;
      break;
    }
    cubes = next;
  }
  return cubes.map((c) => cubeClause(t, c));
}
function sameCover(a, b, budget = 5e5) {
  let work = 0;
  const inside = (xs, ys) => xs.every((x) => {
    let rest = [x];
    for (const y of ys) {
      work += rest.length;
      if (work > budget) return false;
      rest = rest.flatMap((r) => subtractCube(r, y));
      if (!rest.length) return true;
    }
    return rest.length === 0;
  });
  return inside(a, b) && inside(b, a);
}
function buildCandidate(t, rules, proof, anchor = rules[0]) {
  return { id: uid("candidate"), base: stable(t), before: rules.map((r) => r.id), replacement: { id: anchor.id, anyOf: simplifyClauses(t, rules.flatMap((r) => r.anyOf)), directives: clone(anchor.directives) }, checked: 0, proof, anchor: anchor.id };
}
var idle = (t, r) => normalizedDirectives(t, r.directives).every((d) => d.state === "unset");
var mergeKey = (t, r) => !r.directives.length || idle(t, r) ? null : stable(normalizedDirectives(t, r.directives));
function directiveGroups(t) {
  const groups = /* @__PURE__ */ new Map();
  t.rules.forEach((r, i) => {
    const k = mergeKey(t, r);
    if (k !== null) groups.set(k, [...groups.get(k) ?? [], i]);
  });
  return [...groups.values()];
}
function proposeStructural(t) {
  assertValid(t);
  const result = [], used = /* @__PURE__ */ new Set();
  for (const group of directiveGroups(t)) {
    if (group.length < 2) continue;
    result.push(buildCandidate(t, group.map((i) => t.rules[i]), "structural"));
    group.forEach((i) => used.add(i));
  }
  const weight = (anyOf) => anyOf.reduce((n, c) => n + 1e3 + c.selections.length, 0);
  t.rules.forEach((r, i) => {
    if (used.has(i)) return;
    if (weight(simplifyClauses(t, r.anyOf)) < weight(r.anyOf)) result.push(buildCandidate(t, [r], "structural"));
  });
  return result.sort((a, b) => b.before.length - a.before.length);
}
function verifyStructural(t, c) {
  const idx = c.before.map((id2) => t.rules.findIndex((r) => r.id === id2));
  if (!idx.length || idx.some((i) => i < 0) || idx.some((v, i) => i > 0 && v <= idx[i - 1])) return false;
  const anchor = t.rules.findIndex((r) => r.id === (c.anchor ?? c.before[0]));
  if (!idx.includes(anchor) || c.replacement.id !== t.rules[anchor].id) return false;
  const rules = idx.map((i) => t.rules[i]);
  if (stable(c.replacement.directives) !== stable(t.rules[anchor].directives)) return false;
  if (rules.length > 1) {
    const key = mergeKey(t, rules[0]);
    if (key === null || rules.some((r) => mergeKey(t, r) !== key)) return false;
  }
  try {
    assertValid(replaceCandidate(t, c));
  } catch {
    return false;
  }
  if (!c.replacement.anyOf.length || !sameCover(rules.flatMap((r) => ruleCubes(t, r)), ruleCubes(t, c.replacement))) return false;
  return true;
}
function compressAll(t, maxSteps = 500) {
  let table = t, steps = 0, complete = false;
  for (; steps < maxSteps; steps++) {
    const [next] = proposeStructural(table);
    if (!next) {
      complete = true;
      break;
    }
    table = applyCandidate(table, next);
  }
  return { table, steps, complete: complete || proposeStructural(table).length === 0 };
}
function contradictions(t, limit = 20, budget = 2e6) {
  const cubes = t.rules.map((r) => ruleCubes(t, r)), keys = t.rules.map((r) => t.outputs.map((_, o) => valueKey(t, r, o))), whole = t.rules.map((r) => mergeKey(t, r));
  const examples = [];
  let pairs = 0, same = 0, work = 0;
  for (let i = 0; i < cubes.length; i++) for (let j = i + 1; j < cubes.length; j++) {
    work += cubes[i].length * cubes[j].length;
    if (work > budget) return { pairs, same, examples, complete: false };
    let first = null, regions = 0;
    for (const x of cubes[i]) for (const y of cubes[j]) if (!cubesDisjoint(x, y)) {
      regions++;
      first ??= x.map((m, k) => m & y[k]);
    }
    if (!first) continue;
    const outputs = t.outputs.flatMap((_, o) => keys[i][o] !== null && keys[j][o] !== null && keys[i][o] !== keys[j][o] ? [o] : []);
    if (outputs.length) {
      pairs++;
      if (examples.length < limit) examples.push({ rules: [i, j], outputs, chunk: cubeChunk(t, first), more: regions > 1 });
    } else if (whole[i] !== null && whole[i] === whole[j]) same++;
  }
  return { pairs, same, examples, complete: true };
}
function partition2(t, region2 = null, budget = 2e5, workBudget = 3e6) {
  if (!t.conditions.length) return [];
  let pieces = [{ cube: region2 ?? t.conditions.map(fullMask), sets: [...t.outputs.map(() => []), []] }], work = 0, compactAt = 4096;
  const regroup = (list) => {
    const groups = /* @__PURE__ */ new Map();
    for (const x of list) {
      const k = stable(x.sets), g = groups.get(k);
      if (g) g.cubes.push(x.cube);
      else groups.set(k, { sets: x.sets, cubes: [x.cube] });
    }
    return [...groups.values()].flatMap((g) => compactCubes(g.cubes, 2).map((cube) => ({ cube, sets: g.sets })));
  };
  for (const r of t.rules) {
    const keys = t.outputs.map((_, o) => valueKey(t, r, o));
    let outside = pieces;
    const inside = [];
    for (const c of ruleCubes(t, r)) {
      const next = [];
      for (const x of outside) {
        work++;
        if (cubesDisjoint(x.cube, c)) {
          next.push(x);
          continue;
        }
        inside.push({ cube: x.cube.map((m, k) => m & c[k]), sets: x.sets });
        for (const q of subtractCube(x.cube, c)) next.push({ cube: q, sets: x.sets });
      }
      outside = next;
      if (work > workBudget) return null;
    }
    for (const x of inside) x.sets = x.sets.map((set, o) => o === t.outputs.length ? ["1"] : keys[o] === null || set.includes(keys[o]) ? set : [...set, keys[o]].sort());
    pieces = outside.concat(inside);
    if (pieces.length > compactAt) {
      work += pieces.length * t.conditions.length;
      pieces = regroup(pieces);
      compactAt = Math.max(4096, pieces.length * 2);
    }
    if (pieces.length > budget || work > workBudget) return null;
  }
  return pieces;
}
function patterns(t, chunkLimit = 6, workBudget = 3e6) {
  const pieces = partition2(t, null, 2e5, workBudget);
  if (!pieces) return null;
  const scalar2 = t.outputs.map(() => /* @__PURE__ */ new Map());
  for (const r of t.rules) t.outputs.forEach((_, o) => {
    const k = valueKey(t, r, o), d = r.directives[o];
    if (k !== null && d.state === "set" && !scalar2[o].has(k)) scalar2[o].set(k, d.value);
  });
  const groups = /* @__PURE__ */ new Map();
  for (const x of pieces) {
    const k = stable(x.sets), g = groups.get(k);
    if (g) g.cubes.push(x.cube);
    else groups.set(k, { sets: x.sets, cubes: [x.cube] });
  }
  const result = [...groups.values()].map((g) => {
    const cubes = compactCubes(g.cubes, g.cubes.length > 2e4 ? 1 : 8), chunks = cubes.map((c) => cubeChunk(t, c)).sort((a, b) => a.size < b.size ? 1 : a.size > b.size ? -1 : 0);
    return { size: chunks.reduce((n, c) => n + c.size, 0n), satisfied: g.sets[t.outputs.length].length > 0, outputs: g.sets.slice(0, t.outputs.length).map((set, o) => ({ values: set.map((k) => scalar2[o].get(k)) })), chunks: chunks.slice(0, chunkLimit), chunkCount: chunks.length };
  });
  return result.sort((a, b) => a.size < b.size ? 1 : a.size > b.size ? -1 : 0);
}
function migrateRules(old, next) {
  let dropped = 0, widened = 0, narrowed = 0, omitted = false;
  const rules = [];
  for (const r of old.rules) {
    let wide = false, narrow = false;
    const anyOf = [];
    for (const clause2 of r.anyOf) {
      const selections = [];
      let empty = false;
      for (const s of clause2.selections) {
        const c = next.conditions.find((c2) => c2.id === s.conditionId);
        if (!c) {
          wide = true;
          continue;
        }
        const ids = s.partitionIds.filter((id2) => c.partitions.some((p) => p.id === id2));
        if (ids.length !== s.partitionIds.length) narrow = true;
        if (!ids.length) {
          empty = true;
          break;
        }
        selections.push({ conditionId: s.conditionId, partitionIds: ids });
      }
      if (empty) continue;
      if (selections.length < next.conditions.length) omitted = true;
      anyOf.push({ selections });
    }
    if (!anyOf.length) {
      dropped++;
      continue;
    }
    if (wide) widened++;
    else if (narrow) narrowed++;
    rules.push({ ...clone(r), anyOf });
  }
  const table = { ...clone(next), schemaVersion: omitted || old.schemaVersion === "1.1" || next.schemaVersion === "1.1" ? "1.1" : "1.0", rules };
  assertValid(table);
  return { table, dropped, widened, narrowed };
}
function inspect(t, picks) {
  assertValid(t);
  if (!t.conditions.length) return { total: 0n, exact: false, rules: [], uncovered: 0n, conflict: false, determined: false, relevant: [], outputs: [] };
  const region2 = t.conditions.map((c) => {
    const i = c.partitions.findIndex((p) => p.id === picks[c.id]);
    return i < 0 ? fullMask(c) : 1n << BigInt(i);
  });
  const rules = [], inRange = [];
  const minus = (cubes) => {
    let left = [region2], work = 0;
    for (const c of cubes) {
      work += left.length;
      left = left.flatMap((a) => subtractCube(a, c));
      if (left.length > 5e4 || work > 1e6) return null;
      if (!left.length) break;
    }
    return left;
  };
  for (let index = 0; index < t.rules.length; index++) {
    const r = t.rules[index], cubes = ruleCubes(t, r).filter((c) => !cubesDisjoint(c, region2)).map((c) => c.map((m, k) => m & region2[k]));
    if (!cubes.length) continue;
    const left = minus(cubes);
    rules.push({ index, ruleId: r.id, directives: clone(r.directives), always: left !== null && left.length === 0 });
    inRange.push({ index, cubes, keys: t.outputs.map((_, o) => valueKey(t, r, o)) });
  }
  const none = minus(inRange.flatMap((x) => x.cubes)), uncovered = none ? none.reduce((n, c) => n + cubeSize(c), 0n) : null;
  const openConditions = /* @__PURE__ */ new Set();
  const outputs = t.outputs.map((o, at2) => {
    const setters = inRange.filter((x) => x.keys[at2] !== null), groups = /* @__PURE__ */ new Map();
    for (const x of setters) {
      const g = groups.get(x.keys[at2]) ?? { directive: clone(t.rules[x.index].directives[at2]), rules: [] };
      g.rules.push(x.index);
      groups.set(x.keys[at2], g);
    }
    const candidates = [...groups.values()], all = setters.map((x) => x.index);
    if (!setters.length) return { outputId: o.id, status: "none", rules: all, candidates };
    let clash = false;
    for (let i = 0; i < setters.length && !clash; i++) for (let j = i + 1; j < setters.length && !clash; j++) if (setters[i].keys[at2] !== setters[j].keys[at2] && !rulesDisjoint(setters[i].cubes, setters[j].cubes)) clash = true;
    if (clash) return { outputId: o.id, status: "conflict", rules: all, candidates };
    const left = candidates.length === 1 ? minus(setters.flatMap((x) => x.cubes)) : null;
    if (candidates.length === 1 && left !== null && left.length === 0) return { outputId: o.id, status: "determined", directive: candidates[0].directive, rules: all, candidates };
    t.conditions.forEach((c, k) => {
      if (!c.partitions.some((p) => p.id === picks[c.id]) && setters.some((x) => x.cubes.some((cube) => cube[k] !== fullMask(c)))) openConditions.add(k);
    });
    return { outputId: o.id, status: "open", rules: all, candidates };
  });
  return {
    total: cubeSize(region2),
    exact: t.conditions.every((c) => c.partitions.some((p) => p.id === picks[c.id])),
    rules,
    uncovered,
    conflict: outputs.some((x) => x.status === "conflict"),
    determined: rules.length > 0 && outputs.length > 0 && outputs.every((x) => x.status === "determined" || x.status === "none"),
    relevant: t.conditions.filter((_, k) => openConditions.has(k)).map((c) => c.id),
    outputs
  };
}
function separate(t, outputs) {
  const keep = new Set(outputs), rules = t.rules.filter((r) => outputs.some((o) => valueKey(t, r, o) !== null));
  const used = new Set(rules.flatMap((r) => r.anyOf.flatMap((c) => c.selections.map((x) => x.conditionId))));
  return {
    ...clone(t),
    schemaVersion: "1.1",
    conditions: clone(t.conditions.filter((c) => used.has(c.id))),
    outputs: clone(t.outputs.filter((_, i) => keep.has(i))),
    rules: rules.map((r) => ({ id: r.id, anyOf: clone(r.anyOf), directives: clone(r.directives.filter((_, i) => keep.has(i))) }))
  };
}
function actionGroups(t) {
  const parent = t.outputs.map((_, i) => i), find = (i) => parent[i] === i ? i : parent[i] = find(parent[i]), specified = /* @__PURE__ */ new Set();
  for (const r of t.rules) {
    const set = t.outputs.flatMap((_, o) => valueKey(t, r, o) !== null ? [o] : []);
    set.forEach((o) => {
      specified.add(o);
      parent[find(o)] = find(set[0]);
    });
  }
  const groups = /* @__PURE__ */ new Map();
  [...specified].sort((a, b) => a - b).forEach((o) => {
    const k = find(o);
    groups.set(k, [...groups.get(k) ?? [], o]);
  });
  return [...groups.values()];
}
function unconditional(t) {
  const outputs = t.outputs.map((_, o) => {
    const seen = /* @__PURE__ */ new Map();
    for (const r of t.rules) {
      const k = valueKey(t, r, o), d = r.directives[o];
      if (k !== null && d.state === "set" && !seen.has(k)) seen.set(k, d.value);
    }
    return { values: [...seen.keys()].sort().map((k) => seen.get(k)) };
  });
  return { size: 1n, satisfied: t.rules.length > 0, outputs, chunks: [{ selections: [], size: 1n }], chunkCount: 1 };
}
function decisionTables(t, maxColumns = 200) {
  const size = (found) => found ? found.reduce((n, x) => n + x.chunkCount, 0) : Infinity;
  const whole = patterns(t, 1e3, count(t) <= 100000n ? 4e5 : 3e4), all = t.outputs.map((_, i) => i);
  if (whole && size(whole) <= maxColumns) return { combined: true, parts: [{ outputs: all, table: t, found: whole, columns: size(whole) }] };
  const parts = [];
  const add = (outputs) => {
    const table = separate(t, outputs), found = table.conditions.length ? patterns(table, 1e3) : [unconditional(table)];
    parts.push({ outputs, table, found, columns: size(found) });
    return found !== null && size(found) <= maxColumns;
  };
  for (const group of actionGroups(t)) {
    if (add(group) || group.length === 1) continue;
    parts.pop();
    group.forEach((o) => add([o]));
  }
  return { combined: false, parts };
}
function partitionOf(c, value) {
  if (value !== null && !validValue(c.type, value)) throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306E\u578B\uFF08${c.type}\uFF09\u306B\u5408\u308F\u306A\u3044\u5024\u3067\u3059: ${String(value)}`);
  for (const p of c.partitions) {
    if (p.kind === "missing") {
      if (value === null) return p.id;
      continue;
    }
    if (value === null) continue;
    if (p.kind === "values") {
      if (p.values.includes(value)) return p.id;
      continue;
    }
    if (typeof value !== "string" || c.type !== "number" && c.type !== "date") continue;
    const i = interval(c.type, p.range), v = c.type === "date" ? day(value) : value;
    const low = i.low === null ? 1 : cmp(v, i.low), high = i.high === null ? -1 : cmp(v, i.high);
    if ((low > 0 || low === 0 && i.li) && (high < 0 || high === 0 && i.hi)) return p.id;
  }
  return null;
}
function retainPartitions(original, partitions) {
  const content = (p) => stable({ ...p, id: "", label: "" }), used = /* @__PURE__ */ new Set();
  return partitions.map((p) => {
    const prior = original.partitions.find((old) => !used.has(old.id) && content(old) === content(p));
    if (!prior) return p;
    used.add(prior.id);
    return { ...p, id: prior.id, label: p.kind === "range" ? p.label : prior.label };
  });
}
function carryDirective(before, after, d) {
  const unset = { outputId: after.id, state: "unset" };
  if (!before || !d || d.state !== "set" || before.kind !== after.kind) return unset;
  if (after.kind === "action") return typeof d.value === "boolean" ? { outputId: after.id, state: "set", value: d.value } : unset;
  if (before.kind !== "result" || before.type !== after.type || !validValue(after.type, d.value, after.values)) return unset;
  return { outputId: after.id, state: "set", value: d.value };
}

// src/edit.ts
var named = (name, what) => {
  if (!name.trim()) throw new Error(`${what}\u306E\u540D\u524D\u3092\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044`);
  return name.trim();
};
function at(list, id2, what) {
  const i = list.findIndex((x) => x.id === id2);
  if (i < 0) throw new Error(`${what}\u304C\u898B\u3064\u304B\u308A\u307E\u305B\u3093: ${id2}`);
  return i;
}
function finish(t) {
  const omits = t.rules.some((r) => r.anyOf.some((c) => c.selections.length < t.conditions.length)), next = { ...t, schemaVersion: omits ? "1.1" : t.schemaVersion };
  assertValid(next);
  return next;
}
function shift(list, i, by) {
  const to = Math.max(0, Math.min(list.length - 1, i + by));
  list.splice(to, 0, ...list.splice(i, 1));
}
function newTable(title = "") {
  const t = emptyTable();
  if (title.trim()) t.title = title.trim();
  return t;
}
function renameTable(t, title) {
  return finish({ ...clone(t), title: named(title, "\u6C7A\u5B9A\u8868") });
}
function valuePartitions(values) {
  return values.map((v) => ({ label: v === "" ? "\uFF08\u7A7A\u6587\u5B57\uFF09" : String(v), kind: "values", values: [v] }));
}
function boundaryPartitions(type, boundaries) {
  const compare = (a, b) => type === "number" ? compareDecimal(a, b) : day(a) - day(b), cuts = [];
  for (const b of boundaries.map((b2) => b2.trim()).filter(Boolean)) {
    try {
      if (type === "number") compareDecimal(b, b);
      else day(b);
    } catch {
      throw new Error(`\u5883\u754C\u300C${b}\u300D\u304C${type === "number" ? "\u6570\u5024" : "\u65E5\u4ED8\uFF08YYYY-MM-DD\uFF09"}\u3067\u306F\u3042\u308A\u307E\u305B\u3093`);
    }
    if (!cuts.some((c) => compare(c, b) === 0)) cuts.push(b);
  }
  if (!cuts.length) throw new Error("\u5883\u754C\u30921\u3064\u4EE5\u4E0A\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044");
  cuts.sort(compare);
  const from = type === "number" ? "\u4EE5\u4E0A" : "\u4EE5\u964D", until = type === "number" ? "\u672A\u6E80" : "\u3088\u308A\u524D";
  return [null, ...cuts].map((lower, i) => {
    const upper = cuts[i] ?? null;
    return { label: `${lower === null ? "" : lower + from}${upper === null ? "" : upper + until}`, kind: "range", range: { lower, upper, lowerInclusive: lower !== null, upperInclusive: false } };
  });
}
function boundariesOf(c) {
  const ranges = c.partitions.flatMap((p) => p.kind === "range" ? [p.range] : []);
  if (c.type !== "number" && c.type !== "date" || ranges.length < 2) return null;
  const cuts = ranges.slice(1).map((r) => r.lower);
  const plain = ranges.every((r, i) => r.lower === (i ? cuts[i - 1] : null) && r.upper === (cuts[i] ?? null) && (r.lower === null || r.lowerInclusive) && (r.upper === null || !r.upperInclusive));
  return plain && cuts.every((c2) => c2 !== null) ? cuts : null;
}
function addCondition(t, spec) {
  const next = clone(t), id2 = uid("c");
  next.conditions.push({ id: id2, name: named(spec.name, "\u6761\u4EF6"), type: spec.type, partitions: spec.partitions.map((p) => ({ ...clone(p), id: uid("p") })) });
  return { table: finish(next), id: id2 };
}
function changeCondition(t, id2, change, orphans = "remove") {
  assertValid(t);
  const base = clone(t), i = at(base.conditions, id2, "\u6761\u4EF6"), old = base.conditions[i], next = clone(base);
  const partitions = change.partitions ? retainPartitions(old, change.partitions.map((p) => ({ ...clone(p), id: uid("p") }))) : clone(old.partitions);
  next.conditions[i] = { id: id2, name: change.name === void 0 ? old.name : named(change.name, "\u6761\u4EF6"), type: change.type ?? old.type, partitions };
  let unspecifiedRules = 0;
  if (orphans === "unspecify") for (const r of base.rules) {
    let cleared = false;
    for (const c of r.anyOf) c.selections = c.selections.filter((s) => {
      const keep = s.conditionId !== id2 || s.partitionIds.some((p) => partitions.some((x) => x.id === p));
      if (!keep) cleared = true;
      return keep;
    });
    if (cleared) unspecifiedRules++;
  }
  assertValid({ ...next, rules: [] });
  const moved = migrateRules(base, { ...next, rules: [] });
  return { table: finish(moved.table), removedRules: moved.dropped, unspecifiedRules, narrowedRules: moved.narrowed };
}
function removeCondition(t, id2) {
  assertValid(t);
  const next = clone(t);
  next.conditions.splice(at(next.conditions, id2, "\u6761\u4EF6"), 1);
  if (!next.conditions.length && next.rules.length) throw new Error("\u898F\u5247\u304C\u3042\u308B\u305F\u3081\u3001\u6700\u5F8C\u306E\u6761\u4EF6\u306F\u524A\u9664\u3067\u304D\u307E\u305B\u3093\u3002\u5148\u306B\u898F\u5247\u3092\u524A\u9664\u3057\u3066\u304F\u3060\u3055\u3044");
  const moved = migrateRules(t, { ...next, rules: [] });
  return { table: finish(moved.table), widenedRules: moved.widened };
}
function moveCondition(t, id2, by) {
  const next = clone(t);
  shift(next.conditions, at(next.conditions, id2, "\u6761\u4EF6"), by);
  return finish(next);
}
function addValue(t, conditionId, value) {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, "\u6761\u4EF6")], id2 = uid("p");
  if (c.type !== "enum" && c.type !== "string") throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306E\u578B\u306B\u306F\u5024\u3092\u8FFD\u52A0\u3067\u304D\u307E\u305B\u3093`);
  const missing = c.partitions.findIndex((p) => p.kind === "missing");
  c.partitions.splice(missing < 0 ? c.partitions.length : missing, 0, { ...valuePartitions([value])[0], id: id2 });
  return { table: finish(next), id: id2 };
}
function renameValue(t, conditionId, partitionId, label) {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, "\u6761\u4EF6")], p = c.partitions[at(c.partitions, partitionId, "\u6761\u4EF6\u306E\u5024")], text2 = named(label, "\u6761\u4EF6\u306E\u5024");
  if (p.kind === "values" && (c.type === "enum" || c.type === "string") && p.values.length === 1 && p.values[0] === p.label) p.values = [text2];
  p.label = text2;
  return finish(next);
}
function removeValue(t, conditionId, partitionId) {
  assertValid(t);
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, "\u6761\u4EF6")];
  c.partitions.splice(at(c.partitions, partitionId, "\u6761\u4EF6\u306E\u5024"), 1);
  if (!c.partitions.length) throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306B\u306F\u5024\u304C1\u3064\u4EE5\u4E0A\u5FC5\u8981\u3067\u3059`);
  const moved = migrateRules(t, { ...next, rules: [] });
  return { table: finish(moved.table), removedRules: moved.dropped, narrowedRules: moved.narrowed };
}
function output2(id2, spec) {
  const name = named(spec.name, "\u52D5\u4F5C");
  if (spec.kind === "action") return { id: id2, name, kind: "action" };
  if (spec.type === "enum" && !spec.values?.length) throw new Error(`\u52D5\u4F5C\u300C${name}\u300D\u306E\u5019\u88DC\u5024\u30921\u3064\u4EE5\u4E0A\u5165\u529B\u3057\u3066\u304F\u3060\u3055\u3044`);
  return { id: id2, name, kind: "result", type: spec.type, ...spec.type === "enum" ? { values: [...spec.values] } : {} };
}
function addAction(t, spec) {
  const next = clone(t), id2 = uid("o");
  next.outputs.push(output2(id2, spec));
  next.rules.forEach((r) => r.directives.push({ outputId: id2, state: "unset" }));
  return { table: finish(next), id: id2 };
}
function changeAction(t, id2, spec) {
  assertValid(t);
  const next = clone(t), i = at(next.outputs, id2, "\u52D5\u4F5C"), before = next.outputs[i], after = output2(id2, spec), text2 = (o) => o.kind === "result" && (o.type === "enum" || o.type === "string");
  let clearedRules = 0;
  next.outputs[i] = after;
  for (const r of next.rules) {
    const d = r.directives[i];
    if (d.state !== "set") continue;
    let kept;
    if (before.kind === "result" && after.kind === "action") kept = d.value === false ? { outputId: id2, state: "unset" } : { outputId: id2, state: "set", value: true };
    else kept = carryDirective(text2(before) && text2(after) ? { ...before, type: after.type } : before, after, d);
    if (kept.state === "unset" && !(d.value === false && (before.kind === "action" || after.kind === "action"))) clearedRules++;
    r.directives[i] = kept;
  }
  return { table: finish(next), clearedRules };
}
function removeAction(t, id2) {
  const next = clone(t), i = at(next.outputs, id2, "\u52D5\u4F5C");
  next.outputs.splice(i, 1);
  next.rules.forEach((r) => r.directives.splice(i, 1));
  return finish(next);
}
function moveAction(t, id2, by) {
  const next = clone(t), i = at(next.outputs, id2, "\u52D5\u4F5C");
  shift(next.outputs, i, by);
  next.rules.forEach((r) => shift(r.directives, i, by));
  return finish(next);
}
function addRule(t) {
  if (!t.conditions.length) throw new Error("\u5148\u306B\u6761\u4EF6\u3092\u8FFD\u52A0\u3057\u3066\u304F\u3060\u3055\u3044");
  const next = clone(t), id2 = uid("r");
  next.rules.push({ id: id2, anyOf: [{ selections: [] }], directives: next.outputs.map((o) => ({ outputId: o.id, state: "unset" })) });
  return { table: finish(next), id: id2 };
}
function copyRule(t, id2) {
  const next = clone(t), i = at(next.rules, id2, "\u898F\u5247"), copy = { ...clone(next.rules[i]), id: uid("r") };
  next.rules.splice(i + 1, 0, copy);
  return { table: finish(next), id: copy.id };
}
function removeRule(t, id2) {
  const next = clone(t);
  next.rules.splice(at(next.rules, id2, "\u898F\u5247"), 1);
  return finish(next);
}
function moveRule(t, id2, by) {
  const next = clone(t);
  shift(next.rules, at(next.rules, id2, "\u898F\u5247"), by);
  return finish(next);
}
function splitRule(t, id2) {
  const next = clone(t), i = at(next.rules, id2, "\u898F\u5247"), rule2 = next.rules[i];
  const parts = rule2.anyOf.map((c, k) => ({ id: k ? uid("r") : rule2.id, anyOf: [c], directives: clone(rule2.directives) }));
  next.rules.splice(i, 1, ...parts);
  return { table: finish(next), ids: parts.map((r) => r.id) };
}
function clauseOf(r, index) {
  const c = r.anyOf[index];
  if (!c) throw new Error(`\u898F\u5247\u306B${index + 1}\u756A\u76EE\u306E\u6761\u4EF6\u306E\u7D44\u307F\u5408\u308F\u305B\u306F\u3042\u308A\u307E\u305B\u3093`);
  return c;
}
function addClause(t, ruleId) {
  const next = clone(t);
  next.rules[at(next.rules, ruleId, "\u898F\u5247")].anyOf.push({ selections: [] });
  return finish(next);
}
function removeClause(t, ruleId, index) {
  const next = clone(t), r = next.rules[at(next.rules, ruleId, "\u898F\u5247")];
  clauseOf(r, index);
  if (r.anyOf.length < 2) throw new Error("\u898F\u5247\u306B\u306F\u6761\u4EF6\u306E\u7D44\u307F\u5408\u308F\u305B\u304C1\u3064\u4EE5\u4E0A\u5FC5\u8981\u3067\u3059");
  r.anyOf.splice(index, 1);
  return finish(next);
}
function ruleEntries(rule2, conditionId, clause2 = 0) {
  const s = clauseOf(rule2, clause2).selections.find((s2) => s2.conditionId === conditionId);
  return s ? [...s.partitionIds] : null;
}
function setRuleEntries(t, ruleId, conditionId, partitionIds, clause2 = 0) {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, "\u6761\u4EF6")], target = clauseOf(next.rules[at(next.rules, ruleId, "\u898F\u5247")], clause2);
  for (const id2 of partitionIds ?? []) at(c.partitions, id2, "\u6761\u4EF6\u306E\u5024");
  const ids = c.partitions.map((p) => p.id).filter((id2) => partitionIds?.includes(id2)), order = (id2) => next.conditions.findIndex((c2) => c2.id === id2);
  target.selections = target.selections.filter((s) => s.conditionId !== conditionId);
  if (ids.length && ids.length < c.partitions.length) target.selections.push({ conditionId, partitionIds: ids });
  target.selections.sort((a, b) => order(a.conditionId) - order(b.conditionId));
  return finish(next);
}
function setRuleAction(t, ruleId, actionId, value) {
  const next = clone(t), i = at(next.outputs, actionId, "\u52D5\u4F5C");
  next.rules[at(next.rules, ruleId, "\u898F\u5247")].directives[i] = value === null ? { outputId: actionId, state: "unset" } : { outputId: actionId, state: "set", value };
  return finish(next);
}

// src/engine.ts
var version = "0.4.0";
function load(source) {
  if (typeof source === "string") return decode(source);
  const t = clone(source);
  assertValid(t);
  return t;
}
function conditions(table) {
  return table.conditions.map((c) => ({ id: c.id, name: c.name, type: c.type, values: c.partitions.map((p) => ({ id: p.id, label: p.label })) }));
}
function actions(table) {
  return table.outputs.map((o) => ({ id: o.id, name: o.name, kind: o.kind }));
}
function resolve(table, input) {
  const found = [], ignored = [], seen = /* @__PURE__ */ new Set();
  for (const [key, value] of Object.entries(input)) {
    if (value === void 0) continue;
    const byName = table.conditions.filter((c2) => c2.name === key), c = table.conditions.find((c2) => c2.id === key) ?? (byName.length === 1 ? byName[0] : void 0);
    if (!c) {
      if (byName.length > 1) throw new Error(`\u300C${key}\u300D\u3068\u3044\u3046\u540D\u524D\u306E\u6761\u4EF6\u304C\u8907\u6570\u3042\u308A\u307E\u3059\u3002\u6761\u4EF6\u306EID\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044`);
      ignored.push(key);
      continue;
    }
    if (seen.has(c.id)) throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u304C2\u56DE\u6307\u5B9A\u3055\u308C\u3066\u3044\u307E\u3059`);
    seen.add(c.id);
    found.push([c, value]);
  }
  return { found, ignored };
}
function put(o, key, value) {
  Object.defineProperty(o, key, { value, enumerable: true, writable: true, configurable: true });
}
function classify(table, values) {
  const picks = {};
  for (const [c, raw] of resolve(table, values).found) {
    let value = raw;
    if (typeof value === "number") {
      if (c.type !== "number" || !Number.isFinite(value) || !/^-?\d+(\.\d+)?$/.test(String(value))) throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306E\u5024\u3092\u6570\u5024\u3068\u3057\u3066\u6271\u3048\u307E\u305B\u3093: ${String(value)}\uFF08\u6841\u306E\u591A\u3044\u6570\u5024\u306F\u6587\u5B57\u5217\u3067\u6E21\u3057\u3066\u304F\u3060\u3055\u3044\uFF09`);
      value = String(value);
    }
    if (value !== null && typeof value !== "boolean" && typeof value !== "string") throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306E\u5024\u306E\u578B\u304C\u4E0D\u6B63\u3067\u3059`);
    const id2 = partitionOf(c, value);
    if (id2 === null) throw new Error(`\u6761\u4EF6\u300C${c.name}\u300D\u306E\u5024 ${value === null ? "\uFF08\u5024\u306A\u3057\uFF09" : String(value)} \u306F\u3001\u5B9A\u7FA9\u3055\u308C\u305F\u5024\u306E\u3069\u308C\u306B\u3082\u5F53\u3066\u306F\u307E\u308A\u307E\u305B\u3093`);
    put(picks, c.id, id2);
  }
  return picks;
}
function evaluate(table, picks) {
  assertValid(table);
  const { found, ignored } = resolve(table, picks), chosen = {};
  for (const [c, value] of found) {
    const byLabel = c.partitions.filter((p2) => p2.label === value), p = c.partitions.find((p2) => p2.id === value) ?? (byLabel.length === 1 ? byLabel[0] : void 0);
    if (!p) throw new Error(byLabel.length > 1 ? `\u6761\u4EF6\u300C${c.name}\u300D\u306B\u300C${String(value)}\u300D\u3068\u3044\u3046\u30E9\u30D9\u30EB\u306E\u5024\u304C\u8907\u6570\u3042\u308A\u307E\u3059\u3002\u5024\u306EID\u3067\u6307\u5B9A\u3057\u3066\u304F\u3060\u3055\u3044` : `\u6761\u4EF6\u300C${c.name}\u300D\u306B\u300C${String(value)}\u300D\u3068\u3044\u3046\u5024\u306F\u3042\u308A\u307E\u305B\u3093`);
    put(chosen, c.id, p.id);
  }
  const found2 = inspect(table, chosen), by = new Map(found2.outputs.map((o) => [o.outputId, o]));
  const results = table.outputs.map((o) => {
    const x = by.get(o.id), status = x?.status ?? "none", set = (d) => d && d.state === "set" ? d.value : null;
    const candidates = (x?.candidates ?? []).map((c) => set(c.directive)).filter((v) => v !== null && !(o.kind === "action" && v !== true));
    return { id: o.id, name: o.name, kind: o.kind, status, executed: status === "determined" ? true : status === "none" ? false : null, value: status === "determined" ? set(x.directive) : null, candidates, rules: (x?.rules ?? []).map((i) => table.rules[i].id) };
  });
  return {
    decided: results.every((r) => r.status === "determined" || r.status === "none"),
    complete: table.conditions.every((c) => Object.hasOwn(chosen, c.id)),
    conflict: results.some((r) => r.status === "conflict"),
    actions: results,
    needed: found2.relevant,
    rules: found2.rules.map((r) => ({ id: r.ruleId, number: r.index + 1, always: r.always })),
    ignored
  };
}
var region = (c) => ({ when: clone(c.selections), count: c.size });
function check(table, limit = 20) {
  assertValid(table);
  const cov = count(table) > 0n ? coverage(table) : null, clash = contradictions(table, limit), known = cov !== null && cov.complete;
  return {
    complete: known ? cov.uncovered === 0n : null,
    uncovered: { count: known ? cov.uncovered : null, regions: known ? cov.chunks.slice(0, limit).map(region) : [], regionCount: known ? cov.chunks.length : 0 },
    consistent: clash.pairs ? false : clash.complete ? true : null,
    conflicts: clash.examples.map((e) => ({ rules: [table.rules[e.rules[0]].id, table.rules[e.rules[1]].id], numbers: [e.rules[0] + 1, e.rules[1] + 1], actions: e.outputs.map((o) => table.outputs[o].id), where: region(e.chunk) })),
    conflictCount: clash.pairs,
    messages: diagnose(table)
  };
}
function decisionTables2(table, maxColumns = 200) {
  assertValid(table);
  const { combined, parts } = decisionTables(table, maxColumns);
  return { combined, tables: parts.map((p) => ({
    conditions: p.table.conditions.map((c) => c.id),
    actions: p.table.outputs.map((o) => o.id),
    columnCount: p.found ? p.columns : null,
    columns: p.found && p.found.flatMap((x) => x.chunks.map((c) => ({ when: clone(c.selections), count: c.size, satisfied: x.satisfied, actions: p.table.outputs.map((o, i) => ({ id: o.id, values: [...x.outputs[i].values] })) })))
  })) };
}
function simplify(table, maxSteps = 500) {
  assertValid(table);
  const all = compressAll(table, maxSteps);
  return { table: clone(all.table), steps: all.steps, finished: all.complete };
}
export {
  actions,
  addAction,
  addClause,
  addCondition,
  addRule,
  addValue,
  boundariesOf,
  boundaryPartitions,
  changeAction,
  changeCondition,
  check,
  classify,
  conditions,
  copyRule,
  decisionTables2 as decisionTables,
  evaluate,
  load,
  moveAction,
  moveCondition,
  moveRule,
  newTable,
  removeAction,
  removeClause,
  removeCondition,
  removeRule,
  removeValue,
  renameTable,
  renameValue,
  ruleEntries,
  setRuleAction,
  setRuleEntries,
  simplify,
  splitRule,
  valuePartitions,
  version
};
