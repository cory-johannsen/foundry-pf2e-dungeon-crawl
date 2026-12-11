import { describe, it, expect } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { validateTimedTable, auditTimedRows, LEFT_OUT_TIMED_ABILITIES } from '../scripts/npc-timed-self-state.mjs';

// #1743: audit of every real timed self-state / teleport-with-extras action in the pf2e 8.7.2 compiled packs.
// Each slice item is either a table entry or a recorded, hash-pinned exclusion; a new unreviewed variant (or a
// changed text) fails here. Regenerate the golden rows after a deliberate change with:
//   UPDATE_NPC_TIMED_AUDIT=1 npx vitest run tests/npc-timed-self-state-audit.test.mjs
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const slice = load('tests/fixtures/npc-timed-self-state-slice.json').entries;
const { entries } = validateTimedTable(load('data/npc-timed-self-states.json'));
const AUDIT_URL = new URL('./fixtures/npc-timed-self-state-audit.json', import.meta.url);
const live = auditTimedRows(slice, entries);
if (process.env.UPDATE_NPC_TIMED_AUDIT) {
  writeFileSync(AUDIT_URL, `${JSON.stringify({ source: 'tests/fixtures/npc-timed-self-state-slice.json x data/npc-timed-self-states.json', rows: live.rows }, null, 1)}\n`);
}
const golden = JSON.parse(readFileSync(AUDIT_URL, 'utf8'));

describe('timed self-state audit (#1743)', () => {
  it('accounts for every slice item: an entry or a recorded exclusion', () => {
    expect(live.unaccounted).toEqual([]);
    expect(live.rows).toHaveLength(slice.length);
  });
  it('matches the committed golden rows (regenerate deliberately, see the header)', () => {
    expect(live.rows).toEqual(golden.rows);
  });
  it('models the twenty-seven entries and leaves out only the recorded variants', () => {
    expect(live.rows.filter((r) => r.entryKey)).toHaveLength(29);
    expect(live.rows.filter((r) => r.leftOut).map((r) => `${r.actor}: ${r.name}`).sort()).toEqual([
      'Betobeto-San: Shadow Step', 'Bittersweet Sister: Ride the Moonbeams', 'Shadow Yai: Shadow Step',
      'Svartalfar First Blade: Shadow Step', 'Svartalfar Killer: Shadow Step', 'Svartalfar Shadowskein: Shadow Step',
      'Zecui: Harden Chitin',
    ]);
    for (const x of LEFT_OUT_TIMED_ABILITIES) expect(x.reason.length, x.actor).toBeGreaterThan(10);
  });
  it('fails for a new variant with no entry and no recorded exclusion', () => {
    const fresh = { pack: 'x', actor: 'New Creature', name: 'Shadow Step', item: { name: 'Shadow Step', system: { description: { value: '<p>A brand new Shadow Step.</p>' } } } };
    expect(auditTimedRows([...slice, fresh], entries).unaccounted).toEqual(['New Creature: Shadow Step']);
  });
  it('fails for a new unreviewed variant of a #1747 ability (a changed Monologue)', () => {
    const fresh = { pack: 'x', actor: 'New Villain', name: 'Monologue', item: { name: 'Monologue', system: { description: { value: '<p>A different Monologue.</p>' } } } };
    expect(auditTimedRows([...slice, fresh], entries).unaccounted).toEqual(['New Villain: Monologue']);
  });
  it('fails when an entry text changes (its hash no longer matches)', () => {
    const changed = slice.map((r) => (r.actor === 'Zomok' ? { ...r, item: { ...r.item, system: { ...r.item.system, description: { value: `${r.item.system.description.value} Changed.` } } } } : r));
    expect(auditTimedRows(changed, entries).unaccounted).toEqual(['Zomok: Forest Step']);
  });
});
