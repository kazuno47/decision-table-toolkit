// TASK-015 (INS-014) / REQ-020 / API-009: editing one decision table, for any software that shows its own editor.
// Pure functions: each takes a table and returns a new one, never changing its argument. What they return is always a
// valid table; a change that would not give one is refused with an Error and nothing is changed. They know only
// conditions, actions and rules, and say how many rules a change touched so that the caller can ask first.
import { assertValid, carryDirective, clone, compareDecimal, day, emptyTable, migrateRules, retainPartitions, uid, type Clause, type Condition, type DataType, type Directive, type Output, type Partition, type Rule, type Scalar, type Table } from './core.ts';

/** A condition entry without an id yet. */
export type NewPartition = Partition extends infer P ? P extends Partition ? Omit<P, 'id'> : never : never;
export type ConditionChange = { name?: string; type?: DataType; partitions?: NewPartition[] };
export type ActionSpec = { name: string; kind: 'action' } | { name: string; kind: 'result'; type: DataType; values?: string[] };

const named = (name: string, what: string) => { if (!name.trim()) throw new Error(`${what}の名前を入力してください`); return name.trim(); };
function at<T extends { id: string }>(list: T[], id: string, what: string): number { const i = list.findIndex(x => x.id === id); if (i < 0) throw new Error(`${what}が見つかりません: ${id}`); return i; }
// DAT-004: only schema 1.1 may leave a condition out, so a 1.0 table stays 1.0 as long as every rule names every condition.
function finish(t: Table): Table {
  const omits = t.rules.some(r => r.anyOf.some(c => c.selections.length < t.conditions.length)), next: Table = { ...t, schemaVersion: omits ? '1.1' : t.schemaVersion };
  assertValid(next); return next;
}
function shift<T>(list: T[], i: number, by: number): void { const to = Math.max(0, Math.min(list.length - 1, i + by)); list.splice(to, 0, ...list.splice(i, 1)); }

export function newTable(title = ''): Table { const t = emptyTable(); if (title.trim()) t.title = title.trim(); return t; }
export function renameTable(t: Table, title: string): Table { return finish({ ...clone(t), title: named(title, '決定表') }); }

// ---- Condition entries ----
/** One entry per value; the label is the value. */
export function valuePartitions(values: Scalar[]): NewPartition[] { return values.map(v => ({ label: v === '' ? '（空文字）' : String(v), kind: 'values', values: [v] })); }
/** Ranges that meet at the given boundaries, in any order: [50, 100] gives below 50, 50 to below 100, and 100 or more. */
export function boundaryPartitions(type: 'number' | 'date', boundaries: string[]): NewPartition[] {
  const compare = (a: string, b: string) => type === 'number' ? compareDecimal(a, b) : day(a) - day(b), cuts: string[] = [];
  for (const b of boundaries.map(b => b.trim()).filter(Boolean)) {
    try { if (type === 'number') compareDecimal(b, b); else day(b); } catch { throw new Error(`境界「${b}」が${type === 'number' ? '数値' : '日付（YYYY-MM-DD）'}ではありません`); }
    if (!cuts.some(c => compare(c, b) === 0)) cuts.push(b);
  }
  if (!cuts.length) throw new Error('境界を1つ以上入力してください');
  cuts.sort(compare);
  const from = type === 'number' ? '以上' : '以降', until = type === 'number' ? '未満' : 'より前';
  return [null, ...cuts].map((lower, i) => {
    const upper = cuts[i] ?? null;
    return { label: `${lower === null ? '' : lower + from}${upper === null ? '' : upper + until}`, kind: 'range', range: { lower, upper, lowerInclusive: lower !== null, upperInclusive: false } };
  });
}
/** The boundaries of a condition made by boundaryPartitions; null when its ranges are of another form (gaps, other inclusion). */
export function boundariesOf(c: Condition): string[] | null {
  const ranges = c.partitions.flatMap(p => p.kind === 'range' ? [p.range] : []); if (c.type !== 'number' && c.type !== 'date' || ranges.length < 2) return null;
  const cuts = ranges.slice(1).map(r => r.lower);
  const plain = ranges.every((r, i) => r.lower === (i ? cuts[i - 1] : null) && r.upper === (cuts[i] ?? null) && (r.lower === null || r.lowerInclusive) && (r.upper === null || !r.upperInclusive));
  return plain && cuts.every(c => c !== null) ? cuts as string[] : null;
}

// ---- Conditions ----
export function addCondition(t: Table, spec: { name: string; type: DataType; partitions: NewPartition[] }): { table: Table; id: string } {
  const next = clone(t), id = uid('c');
  next.conditions.push({ id, name: named(spec.name, '条件'), type: spec.type, partitions: spec.partitions.map(p => ({ ...clone(p), id: uid('p') }) as Partition) });
  return { table: finish(next), id };
}
/**
 * Changes the name, type or entries of a condition. An entry with the same content as before keeps its id, and rules
 * go on referring to it. It also keeps its label, except a range (kind 'range'): a range takes the label given in the
 * change, since the editor lets the user rename it. A combination of a rule that named only entries that are gone can
 * no longer hold: by default it is removed, and the rule with it when no combination is left (removedRules). With
 * orphans: 'unspecify' it stops naming this condition instead, so it then holds for any value of it (unspecifiedRules).
 * narrowedRules: rules that lost some of the entries they named, but not all.
 */
export function changeCondition(t: Table, id: string, change: ConditionChange, orphans: 'remove' | 'unspecify' = 'remove'): { table: Table; removedRules: number; unspecifiedRules: number; narrowedRules: number } {
  assertValid(t);
  const base = clone(t), i = at(base.conditions, id, '条件'), old = base.conditions[i], next = clone(base);
  const partitions = change.partitions ? retainPartitions(old, change.partitions.map(p => ({ ...clone(p), id: uid('p') }) as Partition)) : clone(old.partitions);
  next.conditions[i] = { id, name: change.name === undefined ? old.name : named(change.name, '条件'), type: change.type ?? old.type, partitions };
  let unspecifiedRules = 0;
  if (orphans === 'unspecify') for (const r of base.rules) {
    let cleared = false;
    for (const c of r.anyOf) c.selections = c.selections.filter(s => { const keep = s.conditionId !== id || s.partitionIds.some(p => partitions.some(x => x.id === p)); if (!keep) cleared = true; return keep; });
    if (cleared) unspecifiedRules++;
  }
  // Definition errors are reported before anything is said about rules.
  assertValid({ ...next, rules: [] });
  const moved = migrateRules(base, { ...next, rules: [] });
  return { table: finish(moved.table), removedRules: moved.dropped, unspecifiedRules, narrowedRules: moved.narrowed };
}
/** Removes a condition. Rules that named it hold for any value of it from then on (widenedRules). */
export function removeCondition(t: Table, id: string): { table: Table; widenedRules: number } {
  assertValid(t);
  const next = clone(t); next.conditions.splice(at(next.conditions, id, '条件'), 1);
  if (!next.conditions.length && next.rules.length) throw new Error('規則があるため、最後の条件は削除できません。先に規則を削除してください');
  const moved = migrateRules(t, { ...next, rules: [] }); return { table: finish(moved.table), widenedRules: moved.widened };
}
export function moveCondition(t: Table, id: string, by: number): Table { const next = clone(t); shift(next.conditions, at(next.conditions, id, '条件'), by); return finish(next); }
/** Adds a value to a condition of type enum or string, before the "no value" entry if there is one. */
export function addValue(t: Table, conditionId: string, value: string): { table: Table; id: string } {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, '条件')], id = uid('p');
  if (c.type !== 'enum' && c.type !== 'string') throw new Error(`条件「${c.name}」の型には値を追加できません`);
  const missing = c.partitions.findIndex(p => p.kind === 'missing');
  c.partitions.splice(missing < 0 ? c.partitions.length : missing, 0, { ...valuePartitions([value])[0], id } as Partition);
  return { table: finish(next), id };
}
/** Renames an entry. A single value of type enum or string shown as it is follows its label; otherwise only the label changes. */
export function renameValue(t: Table, conditionId: string, partitionId: string, label: string): Table {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, '条件')], p = c.partitions[at(c.partitions, partitionId, '条件の値')], text = named(label, '条件の値');
  if (p.kind === 'values' && (c.type === 'enum' || c.type === 'string') && p.values.length === 1 && p.values[0] === p.label) p.values = [text];
  p.label = text; return finish(next);
}
/** Removes an entry. Rules are treated as in changeCondition with orphans 'remove'. */
export function removeValue(t: Table, conditionId: string, partitionId: string): { table: Table; removedRules: number; narrowedRules: number } {
  assertValid(t);
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, '条件')];
  c.partitions.splice(at(c.partitions, partitionId, '条件の値'), 1); if (!c.partitions.length) throw new Error(`条件「${c.name}」には値が1つ以上必要です`);
  const moved = migrateRules(t, { ...next, rules: [] }); return { table: finish(moved.table), removedRules: moved.dropped, narrowedRules: moved.narrowed };
}

// ---- Actions ----
function output(id: string, spec: ActionSpec): Output {
  const name = named(spec.name, '動作'); if (spec.kind === 'action') return { id, name, kind: 'action' };
  if (spec.type === 'enum' && !spec.values?.length) throw new Error(`動作「${name}」の候補値を1つ以上入力してください`);
  return { id, name, kind: 'result', type: spec.type, ...(spec.type === 'enum' ? { values: [...spec.values!] } : {}) };
}
/** Adds an action; no rule specifies it yet. */
export function addAction(t: Table, spec: ActionSpec): { table: Table; id: string } {
  const next = clone(t), id = uid('o'); next.outputs.push(output(id, spec));
  next.rules.forEach(r => r.directives.push({ outputId: id, state: 'unset' })); return { table: finish(next), id };
}
/**
 * Redefines an action. What rules specify is kept where it is still valid. From a value to "carried out or not", a rule
 * that specified a value (other than false) carries the action out. clearedRules: rules that no longer specify it.
 */
export function changeAction(t: Table, id: string, spec: ActionSpec): { table: Table; clearedRules: number } {
  assertValid(t);
  const next = clone(t), i = at(next.outputs, id, '動作'), before = next.outputs[i], after = output(id, spec), text = (o: Output) => o.kind === 'result' && (o.type === 'enum' || o.type === 'string');
  let clearedRules = 0; next.outputs[i] = after;
  for (const r of next.rules) {
    const d = r.directives[i]; if (d.state !== 'set') continue;
    let kept: Directive;
    if (before.kind === 'result' && after.kind === 'action') kept = d.value === false ? { outputId: id, state: 'unset' } : { outputId: id, state: 'set', value: true };
    else kept = carryDirective(text(before) && text(after) ? { ...before, type: (after as { type: DataType }).type } as Output : before, after, d);
    // For "carried out or not", false and "not specified" are the same entry ("-"): nothing is lost by leaving it out.
    if (kept.state === 'unset' && !(d.value === false && (before.kind === 'action' || after.kind === 'action'))) clearedRules++;
    r.directives[i] = kept;
  }
  return { table: finish(next), clearedRules };
}
export function removeAction(t: Table, id: string): Table { const next = clone(t), i = at(next.outputs, id, '動作'); next.outputs.splice(i, 1); next.rules.forEach(r => r.directives.splice(i, 1)); return finish(next); }
export function moveAction(t: Table, id: string, by: number): Table { const next = clone(t), i = at(next.outputs, id, '動作'); shift(next.outputs, i, by); next.rules.forEach(r => shift(r.directives, i, by)); return finish(next); }

// ---- Rules ----
/** Adds a rule at the end that names no condition and specifies no action. */
export function addRule(t: Table): { table: Table; id: string } {
  if (!t.conditions.length) throw new Error('先に条件を追加してください');
  const next = clone(t), id = uid('r'); next.rules.push({ id, anyOf: [{ selections: [] }], directives: next.outputs.map(o => ({ outputId: o.id, state: 'unset' })) }); return { table: finish(next), id };
}
/** Adds a copy of a rule right after it. */
export function copyRule(t: Table, id: string): { table: Table; id: string } { const next = clone(t), i = at(next.rules, id, '規則'), copy = { ...clone(next.rules[i]), id: uid('r') }; next.rules.splice(i + 1, 0, copy); return { table: finish(next), id: copy.id }; }
export function removeRule(t: Table, id: string): Table { const next = clone(t); next.rules.splice(at(next.rules, id, '規則'), 1); return finish(next); }
export function moveRule(t: Table, id: string, by: number): Table { const next = clone(t); shift(next.rules, at(next.rules, id, '規則'), by); return finish(next); }
/** Splits a rule with several combinations ("A or B") into one rule each, specifying the same actions. The table decides the same. */
export function splitRule(t: Table, id: string): { table: Table; ids: string[] } {
  const next = clone(t), i = at(next.rules, id, '規則'), rule = next.rules[i];
  const parts: Rule[] = rule.anyOf.map((c, k) => ({ id: k ? uid('r') : rule.id, anyOf: [c], directives: clone(rule.directives) }));
  next.rules.splice(i, 1, ...parts); return { table: finish(next), ids: parts.map(r => r.id) };
}
function clauseOf(r: Rule, index: number): Clause { const c = r.anyOf[index]; if (!c) throw new Error(`規則に${index + 1}番目の条件の組み合わせはありません`); return c; }
/** Adds a combination ("or") to a rule, naming no condition yet. */
export function addClause(t: Table, ruleId: string): Table { const next = clone(t); next.rules[at(next.rules, ruleId, '規則')].anyOf.push({ selections: [] }); return finish(next); }
export function removeClause(t: Table, ruleId: string, index: number): Table {
  const next = clone(t), r = next.rules[at(next.rules, ruleId, '規則')]; clauseOf(r, index);
  if (r.anyOf.length < 2) throw new Error('規則には条件の組み合わせが1つ以上必要です'); r.anyOf.splice(index, 1); return finish(next);
}
/** The entries a rule names for a condition; null when it does not name the condition ("-": any value). */
export function ruleEntries(rule: Rule, conditionId: string, clause = 0): string[] | null { const s = clauseOf(rule, clause).selections.find(s => s.conditionId === conditionId); return s ? [...s.partitionIds] : null; }
/** Sets the entries a rule names for a condition. null, none or all of them: the rule does not name the condition. */
export function setRuleEntries(t: Table, ruleId: string, conditionId: string, partitionIds: string[] | null, clause = 0): Table {
  const next = clone(t), c = next.conditions[at(next.conditions, conditionId, '条件')], target = clauseOf(next.rules[at(next.rules, ruleId, '規則')], clause);
  for (const id of partitionIds ?? []) at(c.partitions, id, '条件の値');
  const ids = c.partitions.map(p => p.id).filter(id => partitionIds?.includes(id)), order = (id: string) => next.conditions.findIndex(c => c.id === id);
  target.selections = target.selections.filter(s => s.conditionId !== conditionId);
  if (ids.length && ids.length < c.partitions.length) target.selections.push({ conditionId, partitionIds: ids });
  target.selections.sort((a, b) => order(a.conditionId) - order(b.conditionId)); return finish(next);
}
/** Sets what a rule specifies for an action: true (carried out) or a value; null: it does not specify the action ("-"). */
export function setRuleAction(t: Table, ruleId: string, actionId: string, value: Scalar | null): Table {
  const next = clone(t), i = at(next.outputs, actionId, '動作'); next.rules[at(next.rules, ruleId, '規則')].directives[i] = value === null ? { outputId: actionId, state: 'unset' } : { outputId: actionId, state: 'set', value }; return finish(next);
}
