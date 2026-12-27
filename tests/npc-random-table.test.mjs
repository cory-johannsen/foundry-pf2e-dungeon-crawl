import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseSaveAbility, describeNpcAbility } from '../scripts/npc-ability-parse.mjs';
import { extractOutcomeEffects, describeOutcomeEffect } from '../scripts/npc-save-outcome-parse.mjs';
import {
  setSpellEffectIndex, loadSpellEffectIndex, hasSpellEffect, parseRandomTable,
  evaluateRandomTableRoll, announceRandomTableRoll, unresolvableSpells,
  isOfferable, refreshResolvability, parseSpellEffectEntry,
} from '../scripts/npc-random-table.mjs';
import {
  clearSpellOutcomeResolutions, setSpellOutcomeResolution, isSpellOutcomeResolved, loadSpellEquivalents,
  configureSpellOutcome, loadSpellOutcomeSupport,
} from '../scripts/npc-spell-outcome.mjs';
import { parseDegreeBlock } from '../scripts/npc-ability-parse.mjs';

// #988: the randomTable shape, against Draxie Dust's real text.
const { entries } = JSON.parse(readFileSync(new URL('./fixtures/npc-save-ability-slice.json', import.meta.url), 'utf8'));
const real = (actor, name) => {
  const e = entries.find((x) => x.actor === actor && x.name === name);
  return { ...e.item, name: e.name };
};
const draxie = () => real('Draxie', 'Draxie Dust');
const withText = (html) => ({ ...draxie(), system: { ...draxie().system, description: { value: html } } });
const DUST = draxie().system.description.value;

beforeEach(() => {
  setSpellEffectIndex([]);
  clearSpellOutcomeResolutions();
  configureSpellOutcome({ getDocument: null, equivalents: [], parse: null });
});

describe('randomTable recognition (#988)', () => {
  it('Draxie Dust is not offered while the pack has no Charm/Sleep effect item (owner policy)', () => {
    expect(parseSaveAbility(draxie())).toBeNull();
  });

  it('is auto with a four-entry table once both spell effects resolve (real text)', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    const d = parseSaveAbility(draxie());
    expect(d.mode).toBe('auto');
    expect(d.family).toBe('randomTable');
    expect(d.random.die).toBe(4);
    expect(d.random.entries).toHaveLength(4);
    expect(d.random.entries[0].outcome.effects[0]).toMatchObject({ kind: 'spellEffect', spellName: 'Charm', resolvable: true });
    expect(d.random.entries[1].outcome.effects).toEqual([{ kind: 'memoryLoss', scope: 'lastMinutes:5' }]);
    expect(d.random.entries[3].outcome.conditions).toEqual([
      { slug: 'stupefied', value: 2, durationSeconds: 60 },
      { slug: 'slowed', value: 1, durationSeconds: 60 },
    ]);
    expect(d.degrees.success.none).toBe(true);
    expect(d.degrees.failure.randomTable).toBe(true);
    expect(d.rechargeFormula).toBe('1d4');
    expect(describeNpcAbility(d)).toContain('random effect (d4)');
  });

  it('resolvability follows the live index, not a cached parse (Review Focus)', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    expect(parseSaveAbility(draxie()).mode).toBe('auto');
    setSpellEffectIndex(['Spell Effect: Charm']);
    expect(parseSaveAbility(draxie())).toBeNull();
  });

  it('reports which spells block the ability', () => {
    const random = parseRandomTable(DUST, (html) => ({ none: false, conditions: [], penalties: [], effects: html.includes('Sleep') ? [{ kind: 'spellEffect', spellName: 'Sleep', resolvable: false }] : [] }));
    expect(unresolvableSpells(random)).toEqual(['Sleep']);
  });

  it('rejects a die/list-count mismatch', () => {
    const html = DUST.replace(/<li>The target takes the effects of a[\s\S]*?<\/li>\n/, '');
    expect(parseRandomTable(html, () => ({ conditions: [] }))).toBeNull();
    expect(parseSaveAbility(withText(html))?.random).toBeUndefined();
  });

  it('keeps the ability reportOnly when one list entry does not parse', () => {
    setSpellEffectIndex(['Spell Effect: Charm', 'Spell Effect: Sleep']);
    const html = DUST.replace('loses its last 5 minutes of memory', 'turns into a frog');
    const d = parseSaveAbility(withText(html));
    expect(d.random).toBeUndefined();
    expect(d.mode).toBe('reportOnly');
  });

  it('does not treat Hallucinogenic Cloud as a random table (per-round roll)', () => {
    const d = parseSaveAbility(real('Basidirond', 'Hallucinogenic Cloud'));
    expect(d?.random).toBeUndefined();
    expect(d?.mode).not.toBe('auto');
  });

  it('parses the last-N-minutes memory loss grammar', () => {
    const r = extractOutcomeEffects('The target loses its last 5 minutes of memory.');
    expect(r.effects).toEqual([{ kind: 'memoryLoss', scope: 'lastMinutes:5' }]);
    expect(describeOutcomeEffect(r.effects[0])).toBe('loses its last 5 minutes of memory');
  });
});

describe('spell-effect index (#988)', () => {
  afterEach(() => { delete globalThis.game; });
  it('loads names from the pack index', async () => {
    globalThis.game = { packs: { get: (id) => (id === 'pf2e.spell-effects' ? { getIndex: async () => [{ name: 'Spell Effect: Mage Armor' }] } : null) } };
    await loadSpellEffectIndex();
    expect(hasSpellEffect('Mage Armor')).toBe(true);
    expect(hasSpellEffect('Charm')).toBe(false);
  });
});

describe('random-table roll (#988)', () => {
  afterEach(() => { delete globalThis.Roll; });
  const random = { die: 4, entries: [1, 2, 3, 4].map((i) => ({ index: i, text: `entry ${i}`, outcome: {} })) };
  it('evaluates once and announces with the ability name', async () => {
    const toMessage = vi.fn(async () => {});
    const ctor = vi.fn(function () { this.evaluate = async () => ({ total: 3, toMessage }); });
    globalThis.Roll = ctor;
    const rolled = await evaluateRandomTableRoll(random);
    expect(ctor).toHaveBeenCalledTimes(1);
    expect(ctor).toHaveBeenCalledWith('1d4');
    expect(rolled.entry.index).toBe(3);
    await announceRandomTableRoll(rolled, 'Draxie Dust');
    expect(toMessage).toHaveBeenCalledWith({ flavor: 'Draxie Dust: entry 3' });
  });
  it('returns null when the roll throws', async () => {
    globalThis.Roll = function () { this.evaluate = async () => { throw new Error('boom'); }; };
    expect(await evaluateRandomTableRoll(random)).toBeNull();
  });
});

// #1105: spell entries with no effects-pack item resolve through the compendium.
const spellFixture = JSON.parse(readFileSync(new URL('./fixtures/spells-charm-sleep-8.7.2.json', import.meta.url), 'utf8')).spells;
const equivalents = () => loadSpellEquivalents(JSON.parse(readFileSync(new URL('../data/npc-spell-equivalents.json', import.meta.url), 'utf8')));
const parse = (t) => parseDegreeBlock(t, { effects: true });
const getDocument = async (_u, slug) => spellFixture[slug] ?? null;

describe('compendium-resolved spell entries (#1105)', () => {
  it('Draxie Dust is offered once Charm and Sleep both resolve through the compendium', () => {
    setSpellOutcomeResolution('charm', 'reviewed');
    setSpellOutcomeResolution('sleep', 'reviewed');
    const d = parseSaveAbility(draxie());
    expect(d.mode).toBe('auto');
    expect(d.random.entries[0].outcome.effects[0]).toMatchObject({
      kind: 'spellEffect', spellName: 'Charm', resolve: 'compendium', slug: 'charm', resolvable: true,
      spellUuid: 'Compendium.pf2e.spells-srd.Item.Charm',
    });
    expect(d.random.entries[2].outcome.effects[0]).toMatchObject({ resolve: 'compendium', slug: 'sleep', spellName: 'Sleep', resolvable: true });
    expect(d.random.entries[1].outcome.effects).toEqual([{ kind: 'memoryLoss', scope: 'lastMinutes:5' }]);
    expect(d.random.entries[3].outcome.conditions).toHaveLength(2);
  });

  it('one unresolvable entry blocks the whole offer and is listed', () => {
    setSpellOutcomeResolution('charm', 'reviewed');
    setSpellOutcomeResolution('sleep', 'none');
    expect(parseSaveAbility(draxie())).toBeNull();
    const random = parseRandomTable(DUST, (html) => parseSpellEffectEntry(html) ? { none: false, conditions: [], penalties: [], effects: [parseSpellEffectEntry(html)] } : { none: false, conditions: [], penalties: [], effects: [] });
    expect(unresolvableSpells(random)).toEqual(['Sleep']);
  });

  it('regression: an entry whose spell has an effects-pack item stays on the pack path', () => {
    setSpellEffectIndex(['Spell Effect: Charm']);
    setSpellOutcomeResolution('sleep', 'reviewed');
    const d = parseSaveAbility(draxie());
    expect(d.mode).toBe('auto');
    expect(d.random.entries[0].outcome.effects[0]).toMatchObject({ resolve: 'pack', resolvable: true });
    expect(d.random.entries[2].outcome.effects[0]).toMatchObject({ resolve: 'compendium', slug: 'sleep', resolvable: true });
  });

  it('refreshResolvability re-reads the live cache for compendium entries', () => {
    const d = (() => { setSpellOutcomeResolution('charm', 'reviewed'); setSpellOutcomeResolution('sleep', 'reviewed'); return parseSaveAbility(draxie()); })();
    setSpellOutcomeResolution('sleep', 'none');
    refreshResolvability(d.random);
    expect(unresolvableSpells(d.random)).toEqual(['Sleep']);
  });

  it('isOfferable resolves every entry without applying anything and warms the sync gate', async () => {
    const d = (() => { setSpellOutcomeResolution('charm', 'none'); setSpellOutcomeResolution('sleep', 'none'); return null; })();
    expect(d).toBeNull();
    // Parse once with both resolved just to obtain the table, then clear.
    setSpellOutcomeResolution('charm', 'reviewed'); setSpellOutcomeResolution('sleep', 'reviewed');
    const random = parseSaveAbility(draxie()).random;
    clearSpellOutcomeResolutions();
    expect(parseSaveAbility(draxie())).toBeNull();
    const ok = await isOfferable(random, { getDocument, equivalents: equivalents(), parse });
    expect(ok).toBe(true);
    expect(isSpellOutcomeResolved('charm')).toBe(true);
    expect(isSpellOutcomeResolved('sleep')).toBe(true);
    expect(parseSaveAbility(draxie()).mode).toBe('auto');
  });

  it('isOfferable is false when one spell no longer matches its reviewed text, and the cache says none', async () => {
    setSpellOutcomeResolution('charm', 'reviewed'); setSpellOutcomeResolution('sleep', 'reviewed');
    const random = parseSaveAbility(draxie()).random;
    const changed = structuredClone(spellFixture);
    changed.sleep.system.description.value = changed.sleep.system.description.value.replace('1 minute', '9 minutes');
    const ok = await isOfferable(random, { getDocument: async (_u, slug) => changed[slug], equivalents: equivalents(), parse });
    expect(ok).toBe(false);
    expect(isSpellOutcomeResolved('sleep')).toBe(false);
    expect(isSpellOutcomeResolved('charm')).toBe(true);
  });

  it('isOfferable is false when the spell is missing from the pack', async () => {
    setSpellOutcomeResolution('charm', 'reviewed'); setSpellOutcomeResolution('sleep', 'reviewed');
    const random = parseSaveAbility(draxie()).random;
    expect(await isOfferable(random, { getDocument: async () => null, equivalents: equivalents(), parse })).toBe(false);
  });
});

describe('loadSpellOutcomeSupport (#1105, run at ready)', () => {
  afterEach(() => { delete globalThis.game; delete globalThis.fetch; delete globalThis.fromUuid; });
  it('loads the reviewed table, wires the grammar and warms Charm and Sleep so Draxie Dust is offered', async () => {
    const table = JSON.parse(readFileSync(new URL('../data/npc-spell-equivalents.json', import.meta.url), 'utf8'));
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => table }));
    // #2268: the module asks by ID (a compendium uuid resolves by document _id only, #2088), so the stand-in resolves by the fixture's own _id, not by name
    globalThis.fromUuid = vi.fn(async (uuid) => Object.values(spellFixture).find((sp) => uuid.endsWith(`.${sp._id}`)) ?? null);
    globalThis.game = { packs: new Map() };
    expect(parseSaveAbility(draxie())).toBeNull();
    await loadSpellOutcomeSupport({ parse });
    expect(globalThis.fetch).toHaveBeenCalledWith('modules/pf2e-dungeon-crawl/data/npc-spell-equivalents.json');
    expect(parseSaveAbility(draxie()).mode).toBe('auto');
  });
  it('never rejects when the table or the pack is unavailable, and offers nothing', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });
    globalThis.game = { packs: new Map() };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(loadSpellOutcomeSupport({ parse })).resolves.toBeUndefined();
    expect(parseSaveAbility(draxie())).toBeNull();
  });
});
