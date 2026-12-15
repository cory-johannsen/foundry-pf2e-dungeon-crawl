// tests/npc-drain-vikandian.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi } from 'vitest';
import { validateDrainTable, drainEntryFor, LEFT_OUT } from '../scripts/npc-drain.mjs';
import { applyDrain, grantDrainEffect } from '../scripts/npc-drain-apply.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #2847: Vikandian's Drink Blood is a row of the reviewed drain table (the Nosferatu Malefactor's shape with its own
// numbers) plus an optional grantsEffect: the pack's own Effect: Panache, granted when the drink succeeds.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-drain-slice.json').entries;
const RAW = load('data/npc-drain-abilities.json');
const SCHEMA = load('data/schema/npc-drain-abilities.schema.json');
const { entries: TABLE, problems } = validateDrainTable(RAW);
const PANACHE = 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj';
const vik = () => SLICE.find((e) => e.actor === 'Vikandian' && e.name === 'Drink Blood');
const row = () => drainEntryFor(vik().item, TABLE);

describe("Vikandian's row (#2847)", () => {
  it('loads cleanly and validates against the JSON schema', () => {
    expect(problems).toEqual([]);
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
  });
  it("matches Vikandian's real item and carries its own numbers: fangs, always checked, Drained 1, heal 10, no kill clause, panache", () => {
    expect(descriptionHash(vik().item.system.description.value)).toBe('15257ed86aeb21');
    expect(row()).toMatchObject({
      key: 'drain|drink-blood-vikandian-1525', ability: 'drinkBlood', name: 'Drink Blood', descriptionHash: '15257ed86aeb21',
      targetRule: 'lastFangsStrike', checkRule: 'always', kind: 'condition', conditions: [{ slug: 'drained', start: 1 }],
      damage: null, heal: { shape: 'fixed', amount: 10 }, killAt: null, maxDrained: null, grantsEffect: PANACHE,
    });
    const text = vik().item.system.description.value;
    expect(text).toMatch(/Drained 1\}/);
    expect(text).toMatch(/@Damage\[10\[healing\]\]/);
    expect(text).toMatch(/gaining any excess HP as temporary Hit Points and gaining panache/);
    expect(text).not.toMatch(/dies|killed|drained 5/i);
  });
  it('a changed text drops the row', () => {
    const item = structuredClone(vik().item);
    item.system.description.value = item.system.description.value.replace('regains', 'loses');
    expect(drainEntryFor(item, TABLE)).toBeNull();
  });
  it('is no longer left out, and no other entry grants an effect', () => {
    expect(LEFT_OUT.some((l) => l.actors?.includes('Vikandian'))).toBe(false);
    expect(TABLE.filter((e) => e.grantsEffect).map((e) => e.key)).toEqual(['drain|drink-blood-vikandian-1525']);
    // the Malefactor keeps its own numbers (heal 13, kill at Drained 5)
    const malefactor = drainEntryFor(SLICE.find((e) => e.actor === 'Nosferatu Malefactor' && e.name === 'Drink Blood').item, TABLE);
    expect(malefactor).toMatchObject({ heal: { amount: 13 }, killAt: 5 });
    expect(malefactor.grantsEffect).toBeUndefined();
  });
  it('validates grantsEffect: a pack effect UUID only', () => {
    const good = RAW.entries.find((e) => e.grantsEffect);
    const run = (e) => validateDrainTable({ version: 1, entries: [e] });
    expect(run(good).entries).toHaveLength(1);
    for (const grantsEffect of ['panache', 'Compendium.pf2e.feat-effects.Item.short', 'Actor.abc', 7, null, '', `${PANACHE}x`]) {
      const r = run({ ...good, grantsEffect });
      expect(r.entries, String(grantsEffect)).toHaveLength(0);
      expect(r.problems.length).toBeGreaterThan(0);
    }
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate({ ...RAW, entries: [{ ...good, grantsEffect: 'panache' }] })).toBe(false);
  });
});

function make({ entry = row(), hp = 10, max = 30, temp = 0, held = {}, degree = 'success', applyResult = true, grant = { performed: true, name: 'Effect: Panache' } } = {}) {
  const user = { id: 'u', name: 'Vikandian', actor: { system: { attributes: { hp: { value: hp, max, temp } } } } };
  const target = { id: 't', name: 'Victim', actor: { type: 'character' } };
  const values = { drained: 0, stupefied: 0, ...held };
  const deps = {
    rollCheck: vi.fn(async () => (degree === null ? null : { degree })),
    conditionValue: vi.fn((_a, slug) => values[slug] ?? 0),
    applyCondition: vi.fn(async () => applyResult),
    kill: vi.fn(async () => {}),
    heal: vi.fn(async (n) => ({ performed: true, healed: n })),
    grantTempHp: vi.fn(async () => {}),
    grantEffect: vi.fn(async () => grant),
  };
  return { ctx: { combatant: user, item: { name: 'Drink Blood' }, entry, target, grabbed: false, dc: 25 }, deps, user };
}

describe('applyDrain with grantsEffect (#2847)', () => {
  it('a success drains, heals with the excess as temporary HP, and grants panache once', async () => {
    const { ctx, deps, user } = make({ hp: 25, max: 30 });
    const out = await applyDrain(ctx, deps);
    expect(deps.rollCheck).toHaveBeenCalledWith(25);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 1);
    expect(deps.heal).toHaveBeenCalledWith(5);
    expect(deps.grantTempHp).toHaveBeenCalledWith(user.actor, 5);
    expect(deps.grantEffect).toHaveBeenCalledTimes(1);
    expect(deps.grantEffect).toHaveBeenCalledWith(user, PANACHE);
    expect(out).toMatchObject({ performed: true, tone: 'success' });
    expect(out.text).toMatch(/gains panache/);
  });
  it('a critical success counts as a success', async () => {
    const { ctx, deps } = make({ degree: 'criticalSuccess' });
    await applyDrain(ctx, deps);
    expect(deps.grantEffect).toHaveBeenCalledTimes(1);
  });
  it('a failed check grants no panache, no Drained and no heal (the action is spent)', async () => {
    for (const degree of ['failure', 'criticalFailure']) {
      const { ctx, deps } = make({ degree });
      const out = await applyDrain(ctx, deps);
      expect(out).toMatchObject({ performed: true, tone: 'failure' });
      expect(deps.grantEffect).not.toHaveBeenCalled();
      expect(deps.applyCondition).not.toHaveBeenCalled();
      expect(deps.heal).not.toHaveBeenCalled();
    }
  });
  it('a check that cannot be rolled spends and grants nothing', async () => {
    const { ctx, deps } = make({ degree: null });
    expect(await applyDrain(ctx, deps)).toEqual({ performed: false });
    expect(deps.grantEffect).not.toHaveBeenCalled();
  });
  it("an already-Drained victim: Drained +1, no HP, and the panache clause still applies (it is in the success sentence)", async () => {
    const { ctx, deps } = make({ held: { drained: 1 } });
    const out = await applyDrain(ctx, deps);
    expect(deps.applyCondition).toHaveBeenCalledWith(ctx.target, 'drained', 2);
    expect(deps.heal).not.toHaveBeenCalled();
    expect(deps.grantEffect).toHaveBeenCalledTimes(1);
    expect(out.text).toMatch(/no healing/);
    expect(out.text).toMatch(/gains panache/);
  });
  it('a drain the victim resists (immune or negated) grants nothing', async () => {
    for (const applyResult of ['negated', false]) {
      const { ctx, deps } = make({ applyResult });
      await applyDrain(ctx, deps);
      expect(deps.grantEffect, String(applyResult)).not.toHaveBeenCalled();
    }
  });
  it('a drain that kills the victim (a synthetic row with a kill clause) grants nothing', async () => {
    const { ctx, deps } = make({ entry: { ...row(), killAt: 5 }, held: { drained: 4 } });
    const out = await applyDrain(ctx, deps);
    expect(deps.kill).toHaveBeenCalledTimes(1);
    expect(out.died).toBe(true);
    expect(deps.grantEffect).not.toHaveBeenCalled();
  });
  it('a user that already has panache keeps one copy and the text says so', async () => {
    const { ctx, deps } = make({ grant: { performed: true, name: 'Effect: Panache', already: true } });
    const out = await applyDrain(ctx, deps);
    expect(out.text).toMatch(/already has panache/);
    expect(out.text).not.toMatch(/gains panache/);
  });
  it('a grant that fails or throws leaves the drain done and tells the GM', async () => {
    for (const impl of [async () => ({ performed: false }), async () => { throw new Error('boom'); }]) {
      const { ctx, deps } = make();
      deps.grantEffect = vi.fn(impl);
      const out = await applyDrain(ctx, deps);
      expect(out).toMatchObject({ performed: true, tone: 'success', healed: 10 });
      expect(out.gmNote).toContain(PANACHE);
    }
  });
  it('an entry without grantsEffect never calls it (every other row is unchanged)', async () => {
    const { ctx, deps } = make({ entry: drainEntryFor(SLICE.find((e) => e.actor === 'Nosferatu Malefactor' && e.name === 'Drink Blood').item, TABLE) });
    const out = await applyDrain(ctx, deps);
    expect(deps.grantEffect).not.toHaveBeenCalled();
    expect(out.text).not.toMatch(/panache/);
  });
});

describe('grantDrainEffect (#2847)', () => {
  const panacheDoc = () => ({ slug: 'effect-panache', name: 'Effect: Panache', toObject: () => ({ _id: 'xyz', name: 'Effect: Panache', type: 'effect', system: { slug: 'effect-panache', rules: [], duration: { unit: 'encounter', value: -1, expiry: null } }, flags: {} }) });
  const combatant = (effects = []) => ({ id: 'c1', actor: { itemTypes: { effect: effects }, createEmbeddedDocuments: vi.fn(async () => []) } });
  it('creates the effect on the user once, without the source _id, tagged for the combat-end sweep', async () => {
    globalThis.fromUuid = vi.fn(async () => panacheDoc());
    const c = combatant();
    expect(await grantDrainEffect(c, PANACHE)).toEqual({ performed: true, name: 'Effect: Panache' });
    expect(globalThis.fromUuid).toHaveBeenCalledWith(PANACHE);
    expect(c.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const [type, [source]] = c.actor.createEmbeddedDocuments.mock.calls[0];
    expect(type).toBe('Item');
    expect(source._id).toBeUndefined();
    expect(source.name).toBe('Effect: Panache');
    expect(source.flags['pf2e-dungeon-crawl'].agentSelfEffect).toBe(true);
  });
  it('creates nothing when the user already has an effect of that slug (an Array or a Collection-like)', async () => {
    globalThis.fromUuid = vi.fn(async () => panacheDoc());
    for (const effects of [[{ slug: 'effect-panache' }], new Set([{ slug: 'effect-panache' }])]) {
      const c = combatant(effects);
      expect(await grantDrainEffect(c, PANACHE)).toEqual({ performed: true, name: 'Effect: Panache', already: true });
      expect(c.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });
  it('is not performed when the effect cannot be resolved or has no source', async () => {
    const c = combatant();
    globalThis.fromUuid = vi.fn(async () => null);
    expect(await grantDrainEffect(c, PANACHE)).toEqual({ performed: false });
    globalThis.fromUuid = vi.fn(async () => ({ slug: 'effect-panache', name: 'x' }));
    expect(await grantDrainEffect(c, PANACHE)).toEqual({ performed: false });
    expect(c.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});
