import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as core from '../src/core.ts';
import * as edit from '../src/edit.ts';
import * as files from '../src/files.ts';
import * as schema from '../src/schema.ts';
class Element {
  value = ''; hidden = false; options: any[] = []; inert = false;
  append() {} replaceChildren() {} addEventListener() {} setAttribute() {} remove() {} click() {}
}
function environment(pickers: object) {
  const elements = new Map<string, Element>(), main = new Element();
  const context = vm.createContext({
    console, window: { ...pickers, addEventListener() {} },
    document: { getElementById(id: string) { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); }, createElement() { return new Element(); }, addEventListener() {}, querySelectorAll() { return [main]; }, hidden: false },
    confirm: () => true, setInterval() {}, setTimeout, structuredClone, Blob, URL, TextEncoder, crypto,
    require(id: string) { return ({ './core.ts': core, './edit.ts': edit, './files.ts': files, './schema.ts': schema } as any)[id]; }, exports: {}
  });
  const source = ts.transpileModule(readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInContext(source, context); return { context, main };
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test('a delayed open cannot replace a workspace edited after the read started', async () => {
  let finish!: (raw: string) => void;
  const raw = core.encode({ ...core.emptyTable(), title: 'opened file' });
  const handle = { name: 'slow.json', async getFile() { return { text: () => new Promise<string>(resolve => { finish = resolve; }) }; } };
  const { context } = environment({ showOpenFilePicker: async () => [handle] });
  const operation = vm.runInContext('openFile()', context); await tick();
  vm.runInContext("commit({...table,title:'new local work'});", context); finish(raw);
  await assert.rejects(operation, /古い結果の適用を中止/);
  assert.equal(vm.runInContext('table.title', context), 'new local work'); assert.equal(vm.runInContext('session', context), null);
});
test('a delayed Save As does not attach its old file session to a newer workspace', async () => {
  let finishWrite!: () => void, raw = '', pending = '';
  const handle = { name: 'slow-save.json', async getFile() { return { async text() { return raw; } }; }, async createWritable() { return { write(text: string) { pending = text; return new Promise<void>(resolve => { finishWrite = resolve; }); }, async close() { raw = pending; }, async abort() {} }; } };
  const { context } = environment({ showSaveFilePicker: async () => handle });
  const operation = vm.runInContext('saveAs()', context); await tick();
  vm.runInContext("commit({...table,title:'newer workspace'});", context); finishWrite();
  await assert.rejects(operation, /古い結果の適用を中止/);
  assert.equal(vm.runInContext('table.title', context), 'newer workspace'); assert.equal(vm.runInContext('session', context), null);
});
test('file operation UI exclusion is serialized and restored even after failure', async () => {
  const { context, main } = environment({});
  const operation = vm.runInContext("fileTask(async()=>{await new Promise(resolve=>{globalThis.releaseFile=resolve});throw Error('failure')})", context);
  assert.equal(main.inert, true);
  await assert.rejects(vm.runInContext('fileTask(async()=>{})', context), /処理中/);
  vm.runInContext('releaseFile()', context); await assert.rejects(operation, /failure/); assert.equal(main.inert, false);
});
test('the editor keeps an interpretation pick for a condition whose id is "__proto__" (#19)', () => {
  const { context } = environment({});
  const t = core.emptyTable(), entry = (id: string, v: string) => ({ id, label: v, kind: 'values' as const, values: [v] });
  t.conditions = [{ id: '__proto__', name: '特別', type: 'enum', partitions: [entry('p1', 'あ'), entry('p2', 'い')] }];
  t.outputs = [{ id: 'o', name: '結果', kind: 'result', type: 'string' }];
  t.rules = [['r1', 'p1', 'A'], ['r2', 'p2', 'B']].map(([id, p, value]) => ({ id, anyOf: [{ selections: [{ conditionId: '__proto__', partitionIds: [p] }] }], directives: [{ outputId: 'o', state: 'set' as const, value }] }));
  // what the select's onchange does, on the object the editor starts with and on the one "指定を解除" makes
  for (const start of ['checkPicks', 'noPicks()']) {
    const picks = vm.runInContext(`(() => { const o = ${start}; o['__proto__'] = 'p2'; return o; })()`, context);
    assert.ok(Object.hasOwn(picks, '__proto__')); assert.equal(picks['__proto__'], 'p2'); assert.deepEqual(Object.keys(picks), ['__proto__']);
    const found = core.inspect(t, picks); assert.equal(found.exact, true); assert.deepEqual(found.rules.map(r => r.ruleId), ['r2']);
  }
  // an unset pick reads as "指定なし", not as an inherited object
  assert.equal(vm.runInContext(`noPicks()['__proto__'] ?? ''`, context), '');
});
