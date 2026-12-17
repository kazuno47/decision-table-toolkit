// Decision Table Toolkit - engine. Types of the single-file ES module in releases/decision-table-engine-v*.js.
// Checked against the sources by src/engine-types-check.ts.
// Copyright (c) 2026 kazuno47. Released under the MIT License (see LICENSE in the repository).
export type DataType = 'boolean' | 'enum' | 'number' | 'string' | 'date';
/** A value in the table. Numbers and dates are decimal / YYYY-MM-DD strings. */
export type Scalar = boolean | string;
export type Bound = { lower: string | null; upper: string | null; lowerInclusive: boolean; upperInclusive: boolean };
export type Partition = { id: string; label: string; kind: 'values'; values: Scalar[] } | { id: string; label: string; kind: 'range'; range: Bound } | { id: string; label: string; kind: 'missing' };
export type Condition = { id: string; name: string; type: DataType; partitions: Partition[] };
export type Output = { id: string; name: string; kind: 'action' } | { id: string; name: string; kind: 'result'; type: DataType; values?: string[] };
export type Directive = { outputId: string; state: 'unset' } | { outputId: string; state: 'set'; value: Scalar };
export type Clause = { selections: { conditionId: string; partitionIds: string[] }[] };
export type Rule = { id: string; anyOf: Clause[]; directives: Directive[] };
/** The exchange format (schemas/decision-table.schema.json), versions 1.0 and 1.1. */
export type Table = { schemaVersion: '1.0' | '1.1'; id: string; title: string; conditions: Condition[]; outputs: Output[]; rules: Rule[] };

export type ConditionInfo = { id: string; name: string; type: DataType; values: { id: string; label: string }[] };
export type ActionInfo = { id: string; name: string; kind: 'action' | 'result' };
/**
 * determined: the same for every input the given values leave open (executed, with `value`).
 * none: no rule specifies the action there (the entry "-", not executed).
 * open: depends on conditions not given yet. conflict: rules specify different values for the same input.
 */
export type ActionResult = ActionInfo & { status: 'determined' | 'none' | 'open' | 'conflict'; executed: boolean | null; value: Scalar | null; candidates: Scalar[]; rules: string[] };
export type Evaluation = {
  /** Every action is determined or none. */
  decided: boolean;
  /** Every condition was given. */
  complete: boolean;
  conflict: boolean;
  actions: ActionResult[];
  /** Ids of conditions not given yet that an open action depends on. */
  needed: string[];
  /** Rules that can be satisfied; always = satisfied for every input the given values leave open. */
  rules: { id: string; number: number; always: boolean }[];
  /** Keys of the input that name no condition of this table. */
  ignored: string[];
};
export type RawValue = boolean | string | number | null;

/** The version of the toolkit release this file belongs to. */
export declare const version: string;
/** Parses and validates a table (JSON text or an already parsed object). Throws when it is not a valid table. */
export declare function load(source: string | unknown): Table;
export declare function conditions(table: Table): ConditionInfo[];
export declare function actions(table: Table): ActionInfo[];
/** Raw values (by condition id or unique name) to condition entry ids. Throws when a value fits no entry. */
export declare function classify(table: Table, values: Record<string, RawValue | undefined>): Record<string, string>;
/** Interprets the table for condition entries (by id or unique label), keyed by condition id or unique name. */
export declare function evaluate(table: Table, picks: Record<string, string | undefined>): Evaluation;

// ---- Checks, the decision table itself, and simplification (the same results as the editor shows) ----
/**
 * A set of inputs: for each condition named, any of the listed entries; for a condition not named, any value.
 * `count` is the number of combinations of entries. Counts are bigint: JSON.stringify needs them converted first.
 */
export type Region = { when: { conditionId: string; partitionIds: string[] }[]; count: bigint };
export type Check = {
  /** Every combination of entries satisfies some rule. null: not determined (no conditions, or too much work). */
  complete: boolean | null;
  /** Combinations no rule covers. `regions` has the first of them, largest first; `regionCount` is how many there are. */
  uncovered: { count: bigint | null; regions: Region[]; regionCount: number };
  /** No two rules specify different values for the same action and input. null: not determined (too much work). */
  consistent: boolean | null;
  /** Pairs of rules that do, with one set of inputs where they meet. `conflictCount`: how many pairs were found. */
  conflicts: { rules: [string, string]; numbers: [number, number]; actions: string[]; where: Region }[];
  conflictCount: number;
  /** The same findings and some more (rules without actions, duplicates) in Japanese, as the editor words them. */
  messages: { level: 'error' | 'warning' | 'info'; target: string; message: string }[];
};
/** One rule (column) of a single-hit decision table. `values`: none = "-", one = that value, several = the rules disagree. */
export type DecisionColumn = { when: Region['when']; count: bigint; /** Some rule of the table is satisfied here. */ satisfied: boolean; actions: { id: string; values: Scalar[] }[] };
/**
 * `conditions`, `actions`: ids of the rows. `columns` null: not computable within the budget. `columnCount` is the number
 * of all columns; `columns` can have fewer in a very large table.
 */
export type DecisionTable = { conditions: string[]; actions: string[]; columns: DecisionColumn[] | null; columnCount: number | null };
/** Checks completeness and agreement of the rules. `limit`: how many regions and conflicts to list (20). */
export declare function check(table: Table, limit?: number): Check;
/**
 * The single-hit decision table derived from the rules: every input satisfies exactly one column. One table when it
 * has at most `maxColumns` (200) columns (combined: true); otherwise separate tables for unrelated actions.
 */
export declare function decisionTables(table: Table, maxColumns?: number): { combined: boolean; tables: DecisionTable[] };
/**
 * Joins rules as long as that provably changes no result. The result may have rules with several combinations.
 * `finished` false: stopped after `maxSteps` (500). It can take minutes for a table with over 1,000 rules.
 */
export declare function simplify(table: Table, maxSteps?: number): { table: Table; steps: number; finished: boolean };

// ---- Editing ----
// Each function returns a new, valid table and never changes its argument. A change that would not give a valid table,
// or that names something the table does not have, throws. Moving past either end stops at the end.
/** A condition entry before it gets an id. */
export type NewPartition = { label: string; kind: 'values'; values: Scalar[] } | { label: string; kind: 'range'; range: Bound } | { label: string; kind: 'missing' };
export type ConditionChange = { name?: string; type?: DataType; partitions?: NewPartition[] };
/** kind 'action': carried out or not. kind 'result': a value; type 'enum' needs `values`, its choices. */
export type ActionSpec = { name: string; kind: 'action' } | { name: string; kind: 'result'; type: DataType; values?: string[] };
export declare function newTable(title?: string): Table;
export declare function renameTable(table: Table, title: string): Table;
/** One entry per value, labelled with the value. For conditions of type enum, string and boolean. */
export declare function valuePartitions(values: Scalar[]): NewPartition[];
/** Ranges that meet at the given boundaries: ['50', '100'] gives 50未満, 50以上100未満, 100以上. Dates as YYYY-MM-DD. */
export declare function boundaryPartitions(type: 'number' | 'date', boundaries: string[]): NewPartition[];
/** The boundaries of a condition whose ranges have that form; null for any other. A 'missing' entry is not looked at. */
export declare function boundariesOf(condition: Condition): string[] | null;
export declare function addCondition(table: Table, spec: { name: string; type: DataType; partitions: NewPartition[] }): { table: Table; id: string };
/**
 * Changes the given parts of a condition. `partitions` replaces all entries (include the 'missing' one to keep it); an
 * entry with the same content as before keeps its id, and rules go on referring to it. A combination of a rule that
 * named only entries that are gone is removed, and the rule when none is left (removedRules); with orphans 'unspecify' it
 * stops naming the condition instead, and then holds for any value of it (unspecifiedRules). narrowedRules: lost some.
 */
export declare function changeCondition(table: Table, conditionId: string, change: ConditionChange, orphans?: 'remove' | 'unspecify'): { table: Table; removedRules: number; unspecifiedRules: number; narrowedRules: number };
/** widenedRules: rules that named the condition and now hold for any value of it. */
export declare function removeCondition(table: Table, conditionId: string): { table: Table; widenedRules: number };
export declare function moveCondition(table: Table, conditionId: string, by: number): Table;
/** Adds a value to a condition of type enum or string. */
export declare function addValue(table: Table, conditionId: string, value: string): { table: Table; id: string };
/** Renames an entry. A single enum or string value shown as it is becomes the new label; otherwise only the label changes. */
export declare function renameValue(table: Table, conditionId: string, partitionId: string, label: string): Table;
/** Removes an entry; rules as in changeCondition with orphans 'remove'. */
export declare function removeValue(table: Table, conditionId: string, partitionId: string): { table: Table; removedRules: number; narrowedRules: number };
export declare function addAction(table: Table, spec: ActionSpec): { table: Table; id: string };
/**
 * Redefines an action; rules keep what is still valid. Changed from a value to carried out or not, a rule that specified
 * a value other than false carries it out. clearedRules: rules that no longer specify the action.
 */
export declare function changeAction(table: Table, actionId: string, spec: ActionSpec): { table: Table; clearedRules: number };
export declare function removeAction(table: Table, actionId: string): Table;
export declare function moveAction(table: Table, actionId: string, by: number): Table;
/** Adds a rule at the end: no condition named, no action specified. */
export declare function addRule(table: Table): { table: Table; id: string };
/** Adds a copy right after the rule. */
export declare function copyRule(table: Table, ruleId: string): { table: Table; id: string };
export declare function removeRule(table: Table, ruleId: string): Table;
export declare function moveRule(table: Table, ruleId: string, by: number): Table;
/** Splits a rule with several combinations ("A or B") into one rule each. The table decides the same. The first keeps the id. */
export declare function splitRule(table: Table, ruleId: string): { table: Table; ids: string[] };
/** Adds a combination ("or") to a rule, naming no condition yet. */
export declare function addClause(table: Table, ruleId: string): Table;
export declare function removeClause(table: Table, ruleId: string, index: number): Table;
/** The entries a rule names for a condition; null: it does not name it ("-"). `clause`: which combination (0). */
export declare function ruleEntries(rule: Rule, conditionId: string, clause?: number): string[] | null;
/** Sets them. null, none or all entries: the rule does not name the condition. */
export declare function setRuleEntries(table: Table, ruleId: string, conditionId: string, partitionIds: string[] | null, clause?: number): Table;
/** Sets what a rule specifies for an action: true (carried out) or a value; null: nothing ("-"). */
export declare function setRuleAction(table: Table, ruleId: string, actionId: string, value: Scalar | null): Table;
