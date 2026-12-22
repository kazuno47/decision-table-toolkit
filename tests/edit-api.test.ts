// TASK-015 / INS-014, CHG-015 / REQ-020 / API-008, API-009: checks, decision tables, simplification and editing for other software.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { atoms, resultOf, stable, clone, validate, encode, decode, diagnose, type Table } from '../src/core.ts';
import * as e from '../src/engine.ts';

function random(seed: number) { let s = seed; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32; }
// A table built only with the edit functions: every condition type, "or" rules, both kinds of actions.
function build(seed: number): Table {
  const r = random(seed), pick = <T>(list: T[]) => list[Math.floor(r() * list.length)]; let t = e.newTable(`表${seed}`);
  t = e.addCondition(t, { name: '区分', type: 'enum', partitions: e.valuePartitions(['A', 'B', 'C']) }).table;
  t = e.addCondition(t, { name: '人数', type: 'number', partitions: [...e.boundaryPartitions('number', ['100', '50']), ...(r() < 0.5 ? [{ label: '未定', kind: 'missing' as const }] : [])] }).table;
  t = e.addCondition(t, { name: '期限', type: 'date', partitions: e.boundaryPartitions('date', ['2026-04-01']) }).table;
  if (r() < 0.5) t = e.addCondition(t, { name: '会員', type: 'boolean', partitions: e.valuePartitions([true, false]) }).table;
  t = e.addAction(t, { name: '通知', kind: 'action' }).table; t = e.addAction(t, { name: '担当', kind: 'result', type: 'enum', values: ['甲', '乙'] }).table;
  for (let k = Math.floor(r() * 5) + 1; k > 0; k--) {
    const added = e.addRule(t); t = added.table; if (r() < 0.4) t = e.addClause(t, added.id);
    const clauses = t.rules.at(-1)!.anyOf.length;
    for (let i = 0; i < clauses; i++) for (const c of t.conditions) if (r() < 0.6) t = e.setRuleEntries(t, added.id, c.id, c.partitions.filter(() => r() < 0.5).map(p => p.id), i);
    if (r() < 0.6) t = e.setRuleAction(t, added.id, t.outputs[0].id, true); if (r() < 0.7) t = e.setRuleAction(t, added.id, t.outputs[1].id, pick(['甲', '乙']));
  }
  return t;
}
const results = (t: Table) => stable(atoms(t).map(a => resultOf(t, a)));
const inside = (when: e.Region['when'], a: Record<string, string>) => when.every(s => s.partitionIds.includes(a[s.conditionId]));

test('check agrees with going through every input (200 random tables)', () => {
  const seen = { complete: 0, gaps: 0, clash: 0 };
  for (let seed = 1; seed <= 200; seed++) {
    const t = build(seed), all = atoms(t), c = e.check(t, 1000);
    const covered = (a: Record<string, string>) => t.rules.some(r => r.anyOf.some(x => inside(x.selections, a))), gaps = all.filter(a => !covered(a));
    assert.equal(c.complete, gaps.length === 0); assert.equal(c.uncovered.count, BigInt(gaps.length)); assert.equal(c.uncovered.regions.length, c.uncovered.regionCount);
    assert.ok(all.every(a => covered(a) === !c.uncovered.regions.some(g => inside(g.when, a)))); assert.equal(c.uncovered.regions.reduce((n, g) => n + g.count, 0n), BigInt(gaps.length));
    const clash = all.some(a => resultOf(t, a).some(v => v.length > 1)); assert.equal(c.consistent, !clash); assert.equal(c.conflictCount, c.conflicts.length);
    for (const x of c.conflicts) {
      assert.deepEqual(x.numbers.map(n => t.rules[n - 1].id), x.rules); const where = all.filter(a => inside(x.where.when, a)); assert.ok(where.length);
      for (const id of x.actions) assert.ok(where.every(a => resultOf(t, a)[t.outputs.findIndex(o => o.id === id)].length > 1));
    }
    assert.deepEqual(c.messages, diagnose(t)); clash ? seen.clash++ : 0; gaps.length ? seen.gaps++ : seen.complete++;
  }
  assert.ok(Object.values(seen).every(n => n > 5), JSON.stringify(seen));
});
test('decision tables: every input satisfies one column per table and gets the same actions, combined or separated', () => {
  let separated = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const t = build(seed), all = atoms(t);
    for (const max of [200, 1]) {
      const d = e.decisionTables(t, max); if (!d.combined) separated++;
      for (const part of d.tables) { assert.ok(part.columns); assert.equal(part.columnCount, part.columns.length); }
      for (const a of all) {
        const got = new Map<string, unknown[]>();
        for (const part of d.tables) { const hit = part.columns!.filter(c => inside(c.when, a)); assert.equal(hit.length, 1); hit[0].actions.forEach(x => got.set(x.id, x.values)); }
        resultOf(t, a).forEach((v, o) => assert.deepEqual([...(got.get(t.outputs[o].id) ?? [])].map(x => stable(x)).sort(), [...v].sort()));
      }
    }
  }
  assert.ok(separated > 20);
});
test('simplify keeps every result and leaves its argument alone; splitting the rules again keeps them too', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const t = build(seed), before = stable(t), s = e.simplify(t); assert.equal(stable(t), before); assert.equal(s.finished, true);
    assert.ok(s.table.rules.length <= t.rules.length); assert.equal(results(s.table), results(t));
    let split = s.table; for (const r of s.table.rules) { const x = e.splitRule(split, r.id); assert.equal(x.ids[0], r.id); assert.equal(x.ids.length, r.anyOf.length); split = x.table; }
    assert.ok(split.rules.every(r => r.anyOf.length === 1)); assert.equal(results(split), results(t));
  }
  const t = build(3); assert.equal(e.simplify(t, 0).steps, 0);
});
test('checks without conditions or rules do not claim anything', () => {
  const none = e.check(e.newTable()); assert.equal(none.complete, null); assert.equal(none.uncovered.count, null); assert.equal(none.consistent, true);
  const t = e.addCondition(e.newTable(), { name: 'x', type: 'boolean', partitions: e.valuePartitions([true, false]) }).table, c = e.check(t);
  assert.equal(c.complete, false); assert.equal(c.uncovered.count, 2n); assert.throws(() => e.check({ ...t, id: '' })); assert.deepEqual(e.decisionTables(e.newTable()).tables.flatMap(x => x.columns ?? []), []);
});
test('any sequence of edits gives a valid table that survives saving, and never changes its argument', () => {
  let made = 0, refused = 0;
  for (let seed = 1; seed <= 150; seed++) {
    const r = random(seed + 500), pick = <T>(list: T[]) => list[Math.floor(r() * list.length)]; let t = build(seed);
    for (let step = 0; step < 25; step++) {
      const c = pick(t.conditions), o = pick(t.outputs), rule = pick(t.rules), by = pick([-9, -1, 1, 9]), before = stable(t);
      const edits: (() => Table)[] = [
        () => e.renameTable(t, '別の表'), () => e.moveCondition(t, c.id, by), () => e.moveAction(t, o.id, by), () => e.moveRule(t, rule.id, by), () => e.copyRule(t, rule.id).table, () => e.removeRule(t, rule.id),
        () => e.addValue(t, c.id, `値${step}`).table, () => e.renameValue(t, c.id, pick(c.partitions).id, `名${step}`), () => e.removeValue(t, c.id, pick(c.partitions).id).table, () => e.removeCondition(t, c.id).table,
        () => e.changeCondition(t, c.id, { partitions: e.boundaryPartitions('number', ['50', String(60 + step)]), type: 'number' }, pick(['remove', 'unspecify'])).table, () => e.removeAction(t, o.id),
        () => e.changeAction(t, o.id, pick([{ name: '動', kind: 'action' }, { name: '値', kind: 'result', type: 'enum', values: ['甲'] }, { name: '文', kind: 'result', type: 'string' }, { name: '真', kind: 'result', type: 'boolean' }] as e.ActionSpec[])).table,
        () => e.addClause(t, rule.id), () => e.removeClause(t, rule.id, 0), () => e.splitRule(t, rule.id).table, () => e.addRule(t).table, () => e.addAction(t, { name: `追加${step}`, kind: 'action' }).table,
        () => e.setRuleEntries(t, rule.id, c.id, c.partitions.filter(() => r() < 0.5).map(p => p.id))];
      let next = t; try { next = pick(edits)(); made++; } catch (x) { assert.ok(x instanceof Error); refused++; }
      assert.equal(stable(t), before, 'the argument is unchanged'); assert.deepEqual(validate(next), []); assert.equal(stable(decode(encode(next))), stable(next)); t = next;
    }
  }
  assert.ok(made > refused, `${made} made, ${refused} refused`);
});
test('boundaries: order, duplicates, decimals and dates; they read back, other ranges do not', () => {
  const t = e.addCondition(e.newTable(), { name: '金額', type: 'number', partitions: [...e.boundaryPartitions('number', ['100', ' 9.5 ', '100.0', '']), { label: '未定', kind: 'missing' }] }).table, c = t.conditions[0];
  assert.deepEqual(c.partitions.map(p => p.label), ['9.5未満', '9.5以上100未満', '100以上', '未定']); assert.deepEqual(e.boundariesOf(c), ['9.5', '100']);
  assert.deepEqual([9.4, 9.5, 99, 100].map(v => c.partitions.findIndex(p => p.id === e.classify(t, { 金額: v })[c.id])), [0, 1, 1, 2]);
  assert.deepEqual(e.boundaryPartitions('date', ['2026-10-01', '2026-04-01']).map(p => p.label), ['2026-04-01より前', '2026-04-01以降2026-10-01より前', '2026-10-01以降']);
  for (const bad of ['abc', '1e3', '01', '00.5', '1'.repeat(129)]) {
    const expected = { name: 'Error', message: `境界「${bad}」が数値ではありません` };
    assert.throws(() => e.boundaryPartitions('number', [bad]), expected);
    assert.throws(() => e.boundaryPartitions('number', [bad, '5']), expected);
    assert.throws(() => e.boundaryPartitions('number', ['5', bad]), expected);
  }
  assert.throws(() => e.boundaryPartitions('number', []), { name: 'Error', message: '境界を1つ以上入力してください' });
  for (const bad of ['2026/04/01', '2026-02-30', '2026-13-01', '0000-01-01', '2026-02-29']) {
    const expected = { name: 'Error', message: `境界「${bad}」が日付（YYYY-MM-DD）ではありません` };
    assert.throws(() => e.boundaryPartitions('date', [bad]), expected);
    assert.throws(() => e.boundaryPartitions('date', [bad, '2026-01-01']), expected);
    assert.throws(() => e.boundaryPartitions('date', ['2026-01-01', bad]), expected);
  }
  assert.deepEqual(e.boundaryPartitions('date', ['2028-02-29']).map(p => p.label), ['2028-02-29より前', '2028-02-29以降']);
  assert.deepEqual(e.boundaryPartitions('number', ['0.5']).map(p => p.label), ['0.5未満', '0.5以上']);
  const other = clone(c); if (other.partitions[0].kind === 'range') other.partitions[0].range.upperInclusive = true; assert.equal(e.boundariesOf(other), null);
  assert.equal(e.boundariesOf({ ...c, type: 'enum', partitions: [{ id: 'p', label: 'a', kind: 'values', values: ['a'] }] }), null);
});
test('changing boundaries keeps unchanged ranges and the rules about them; the rest follows the choice of the caller', () => {
  let t = e.addCondition(e.newTable(), { name: '人数', type: 'number', partitions: [...e.boundaryPartitions('number', ['50', '100']), { label: '未定', kind: 'missing' }] }).table; const c = t.conditions[0], [low, mid, high, missing] = c.partitions.map(p => p.id);
  const ids = [[low], [high], [low, mid], [missing]].map(entries => { const a = e.addRule(t); t = e.setRuleEntries(a.table, a.id, c.id, entries); return a.id; });
  const partitions = [...e.boundaryPartitions('number', ['50', '200']), { label: '未定', kind: 'missing' as const }];
  const removed = e.changeCondition(t, c.id, { partitions }); assert.deepEqual([removed.removedRules, removed.unspecifiedRules, removed.narrowedRules], [1, 0, 1]);
  assert.deepEqual(removed.table.rules.map(r => r.id), [ids[0], ids[2], ids[3]]); assert.deepEqual(e.ruleEntries(removed.table.rules[1], c.id), [low]); assert.deepEqual(e.ruleEntries(removed.table.rules[2], c.id), [missing]);
  const kept = e.changeCondition(t, c.id, { partitions }, 'unspecify'); assert.deepEqual([kept.removedRules, kept.unspecifiedRules, kept.narrowedRules], [0, 1, 1]); assert.equal(e.ruleEntries(kept.table.rules[1], c.id), null);
  assert.ok(!kept.table.conditions[0].partitions.some(p => p.id === mid || p.id === high)); // new ranges are new entries
  assert.equal(e.changeCondition(t, c.id, { name: '参加人数' }).table.conditions[0].name, '参加人数');
});
test('renaming a value: a plain value follows its label, an entry holding several values keeps them', () => {
  let t = e.addCondition(e.newTable(), { name: '区分', type: 'enum', partitions: [...e.valuePartitions(['A']), { label: 'BまたはC', kind: 'values', values: ['B', 'C'] }, { label: '未定', kind: 'missing' }] }).table; const c = t.conditions[0];
  t = e.renameValue(t, c.id, c.partitions[0].id, '一般'); t = e.renameValue(t, c.id, c.partitions[1].id, '特別');
  assert.deepEqual(t.conditions[0].partitions.slice(0, 2).map(p => p.kind === 'values' ? [p.label, p.values] : []), [['一般', ['一般']], ['特別', ['B', 'C']]]);
  assert.throws(() => e.addValue(t, c.id, 'B'), /重複/); const added = e.addValue(t, c.id, 'D'); assert.equal(added.table.conditions[0].partitions.at(-1)!.kind, 'missing'); assert.equal(added.table.conditions[0].partitions[2].id, added.id);
});
test('changing an action keeps what is still valid and counts what is not', () => {
  let t = e.addCondition(e.newTable(), { name: 'x', type: 'boolean', partitions: e.valuePartitions([true, false]) }).table; const a = e.addAction(t, { name: '担当', kind: 'result', type: 'enum', values: ['甲', '乙'] }); t = a.table;
  for (const v of ['甲', '乙', null]) { const r = e.addRule(t); t = e.setRuleAction(r.table, r.id, a.id, v); }
  const values = (x: Table) => x.rules.map(r => r.directives[0].state === 'set' ? r.directives[0].value : null);
  let c = e.changeAction(t, a.id, { name: '担当', kind: 'result', type: 'enum', values: ['甲', '丙'] }); assert.deepEqual([c.clearedRules, values(c.table)], [1, ['甲', null, null]]);
  c = e.changeAction(t, a.id, { name: '担当', kind: 'result', type: 'string' }); assert.deepEqual([c.clearedRules, values(c.table)], [0, ['甲', '乙', null]]);
  c = e.changeAction(t, a.id, { name: '担当を決める', kind: 'action' }); assert.deepEqual([c.clearedRules, values(c.table)], [0, [true, true, null]]);
  c = e.changeAction(c.table, a.id, { name: '担当', kind: 'result', type: 'enum', values: ['甲'] }); assert.deepEqual([c.clearedRules, values(c.table)], [2, [null, null, null]]);
  assert.throws(() => e.changeAction(t, a.id, { name: '担当', kind: 'result', type: 'enum' }), /候補値/); assert.throws(() => e.setRuleAction(t, t.rules[0].id, a.id, '丁'));
});
test('refused edits say why, and schema 1.0 is kept until a rule leaves a condition out', () => {
  const t = build(5), r = t.rules[0].id; assert.throws(() => e.addRule(e.newTable()), /先に条件/); assert.throws(() => e.removeRule(t, 'nothing'), /見つかりません/); assert.throws(() => e.renameTable(t, ' '), /名前/);
  assert.throws(() => e.setRuleEntries(t, r, t.conditions[0].id, ['nothing']), /見つかりません/); assert.throws(() => e.ruleEntries(t.rules[0], t.conditions[0].id, 9)); assert.throws(() => e.removeClause(e.splitRule(t, r).table, r, 0), /1つ以上/);
  let one = e.addCondition(e.newTable(), { name: 'x', type: 'boolean', partitions: e.valuePartitions([true, false]) }).table; const c = one.conditions[0];
  one = { ...one, schemaVersion: '1.0', rules: [{ id: 'r1', anyOf: [{ selections: [{ conditionId: c.id, partitionIds: [c.partitions[0].id] }] }], directives: [] }] };
  assert.equal(e.copyRule(one, 'r1').table.schemaVersion, '1.0'); assert.equal(e.addRule(one).table.schemaVersion, '1.1'); assert.throws(() => e.removeCondition(one, c.id), /最後の条件/);
});
test('ids of any form work, "__proto__" included', () => {
  const t = e.load(JSON.parse('{"schemaVersion":"1.1","id":"t","title":"t","conditions":[{"id":"__proto__","name":"c","type":"enum","partitions":[{"id":"constructor","label":"a","kind":"values","values":["a"]},{"id":"p2","label":"b","kind":"values","values":["b"]}]}],"outputs":[{"id":"toString","name":"o","kind":"action"}],"rules":[{"id":"r","anyOf":[{"selections":[]}],"directives":[{"outputId":"toString","state":"unset"}]}]}'));
  const next = e.setRuleAction(e.setRuleEntries(t, 'r', '__proto__', ['constructor']), 'r', 'toString', true);
  assert.deepEqual(e.ruleEntries(next.rules[0], '__proto__'), ['constructor']); assert.equal(e.check(next).uncovered.regions[0].when[0].partitionIds[0], 'p2'); assert.equal(e.decisionTables(next).tables[0].columns!.length, 2);
});
test('the typed declarations list exactly what the engine exports', async () => {
  const declared = [...(await readFile('types/decision-table-engine.d.ts', 'utf8')).matchAll(/^export declare (?:function|const) (\w+)/gm)].map(m => m[1]); assert.deepEqual(declared.sort(), Object.keys(e).sort());
});
