// tests/npc-corpse-coverage.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseSelfAbility } from '../scripts/npc-self-parse.mjs';

// #982: real-population audit of corpse-related NPC actions in the installed
// pf2e compiled bestiary packs. Each row's `expected` family (null = not
// offered) snapshots this parser's classification, so a grammar or
// compendium change is an explicit diff; the offered count may only grow.
// The first slice offers exactly Consume Flesh (heal) and Feed (buff);
// everything else (Necro Puppeteer/Ravenous Repast/
// Font of Death #1063, Drain Soul/Trap Soul #1064, possession, reactions)
// stays out.
const { rows } = JSON.parse(readFileSync(new URL('./fixtures/npc-corpse-audit.json', import.meta.url), 'utf8'));
const classify = (row) => parseSelfAbility(row.item)?.family ?? null;
const usesWhere = (pred) => rows.filter(pred).reduce((n, r) => n + r.uses, 0);

describe('corpse-ability coverage (#982)', () => {
  it("matches every row's snapshot classification", () => {
    const mismatches = rows.filter((r) => classify(r) !== r.expected).map((r) => `${r.sample}: ${r.ability} (${r.expected} -> ${classify(r)})`);
    expect(mismatches).toEqual([]);
  });

  it('offers only Consume Flesh, Feed, Collect Brain (#1062), the #1063 corpse-targeting abilities and Drain Soul / Trap Soul (#1064), Abandon Body (#1674: selfHeal gated on inhabiting, run by the inhabit family), and parses a corpse requirement for the first two', () => {
    const offered = rows.filter((r) => classify(r));
    expect([...new Set(offered.map((r) => r.ability))].sort()).toEqual(['Abandon Body', 'Collect Brain', 'Consume Flesh', 'Drain Soul', 'Feed', 'Font of Death', 'Necro Puppeteer', 'Trap Soul']);
    for (const r of offered.filter((o) => ['Consume Flesh', 'Feed'].includes(o.ability))) expect(parseSelfAbility(r.item).corpse).toMatchObject({ maxAgeSeconds: 3600 });
  });

  it('never offers the named follow-up abilities', () => {
    const followUps = ['Body Thief', 'Inhabit Body', 'Ride Corpse', 'Reap', 'Soul Lock'];
    for (const row of rows.filter((r) => followUps.includes(r.ability))) expect(classify(row)).toBeNull();
  });

  it('monotonic ratchet: at least 50 real uses are offered (25 Consume Flesh variants, Feed, Font of Death x5, Necro Puppeteer x4, Drain Soul, Trap Soul x2)', () => {
    expect(usesWhere((r) => r.expected)).toBeGreaterThanOrEqual(50);
  });
});
