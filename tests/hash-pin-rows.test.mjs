import { describe, it, expect } from 'vitest';
import { findHashRows, checkRows } from '../tools/lib/hash-pin-rows.mjs';

const A = 'aaaaaaaaaaaaaa';
const B = 'bbbbbbbbbbbbbb';
const C = 'cccccccccccccc';
const byName = new Map([['Rage', new Set([A])], ['Goblin Song', new Set([B])]]);
const all = new Set([A, B, 'dddddddddddddd']);
const run = (rows, legacy = []) => checkRows({ file: 'data/x.json', rows, byName, all, legacy });
const row = (r) => ({ pointer: 'entries[0]', row: r });

describe('findHashRows', () => {
  it('finds rows at any depth, skips the nested fixture copy, and gives a pointer', () => {
    const json = { entries: [{ key: 'a', name: 'Rage', descriptionHash: A, fixture: { name: 'Rage', descriptionHash: A } }, { key: 'b', sub: { deep: [{ name: 'X', descriptionHash: B }] } }], descriptionHash: 5 };
    const found = findHashRows(json);
    expect(found.map((f) => f.pointer)).toEqual(['entries[0]', 'entries[1].sub.deep[0]']);
    expect(found[0].row.key).toBe('a');
  });
  it('treats a non-string descriptionHash as not a row and handles scalars/null', () => {
    expect(findHashRows({ a: null, b: 3, c: [null, 'x'], d: { descriptionHash: 7 } })).toEqual([]);
    expect(findHashRows(null)).toEqual([]);
  });
});

describe('checkRows', () => {
  it('accepts name, reaction, actionName and nameless-by-hash rows', () => {
    expect(run([row({ name: 'Rage', descriptionHash: A }), row({ reaction: 'Goblin Song', descriptionHash: B }), row({ actionName: 'Rage', descriptionHash: A }), row({ descriptionHash: 'dddddddddddddd' })])).toEqual([]);
  });
  it('flags a doctored hash naming file, key, name and hash, with the re-review instruction', () => {
    const msgs = run([row({ key: 'rage|x', name: 'Rage', descriptionHash: C })]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain('data/x.json');
    expect(msgs[0]).toContain('rage|x');
    expect(msgs[0]).toContain('Rage');
    expect(msgs[0]).toContain(C);
    expect(msgs[0]).toMatch(/re-review/);
    expect(msgs[0]).toContain('KNOWN_LEGACY_PINS');
  });
  it('flags a right hash under the wrong name, and a nameless row matching nothing', () => {
    expect(run([row({ name: 'Rage', descriptionHash: B })])).toHaveLength(1);
    // reaction / actionName are the name: a hash that exists only under another name is stale for them
    expect(run([row({ reaction: 'Goblin Song', descriptionHash: A })])).toHaveLength(1);
    expect(run([row({ actionName: 'Goblin Song', descriptionHash: A })])).toHaveLength(1);
    expect(run([row({ descriptionHash: C })])).toHaveLength(1);
  });
  it('accepts a legacy pin that matches nothing', () => {
    expect(run([row({ name: 'Goblin Song', descriptionHash: C })], [{ file: 'data/x.json', hash: C, reason: 'old text' }])).toEqual([]);
  });
  it('flags an allowlisted pin that now matches a real item (list cannot rot)', () => {
    const msgs = run([row({ name: 'Rage', descriptionHash: A })], [{ file: 'data/x.json', hash: A, reason: 'old' }]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/now matches/);
    expect(msgs[0]).toMatch(/remove/);
  });
  it('flags an allowlisted pin absent from its file; ignores allowlist entries for other files', () => {
    const msgs = run([row({ name: 'Rage', descriptionHash: A })], [{ file: 'data/x.json', hash: C, reason: 'old' }, { file: 'data/other.json', hash: C, reason: 'old' }]);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatch(/no longer exists/);
  });
});
