import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { validateCastTable, setCastTable, CAST_BOON_FLAG, balladEffectSource } from '../scripts/npc-cast-with-ability.mjs';
import { handleCastBoonDeleted, boonEffectsOf } from '../scripts/npc-cast-with-ability-runtime.mjs';
import { findSpellBySlugs } from '../scripts/npc-innate-cast.mjs';
import { installGlobals, makeCombatant, makeCombat } from './helpers/feat-execution-fixture.mjs';
import { cleanupAgentSelfEffectsPass } from '../scripts/combat-leaves-3.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';

// #1748 Task 3: the Telepathic Ballad executor, against the real pf2e 8.7.2 item, effects and creature
// (tests/fixtures/npc-cast-with-ability-slice.json) and the reviewed table.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-cast-with-ability-slice.json');
const TABLE = validateCastTable(load('data/npc-cast-with-ability.json')).entries;
const MOD = 'pf2e-dungeon-crawl';
const KEY = 'cast-with-ability|telepathic-ballad';
const COURAGE = 'uFi8GhPkYY3ti40N';
const DEFENSE = 'MKC2ne315YiCUiWd';
const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

beforeEach(() => {
  installGlobals();
  setCastTable(TABLE);
  game.time.worldTime = 1000;
  game.users = { activeGM: { isSelf: true } };
  const docs = {};
  for (const [id, e] of Object.entries(SLICE.effects)) {
    if (e.pack !== 'bestiary-effects') continue;
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      name: e.name, slug: slugOf(e.name), system: { rules: e.rules, duration: e.duration },
      toObject() { return { _id: 'orig', name: e.name, type: 'effect', img: 'x.webp', system: { rules: structuredClone(e.rules), duration: structuredClone(e.duration), traits: { value: [] } }, flags: {} }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
});
afterEach(() => { setCastTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem() {
  const f = SLICE.entries.find((e) => e.name === 'Telepathic Ballad');
  const id = `ballad${nextId++}`;
  return {
    ...structuredClone(f.item), id, uuid: `Actor.singer.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}), getOriginData: () => ({ rollOptions: [] }),
  };
}

let castLog;
let castImpl;
/** The singer: the real creature's two spellcasting entries (an innate one and the focus "Bard Composition Spells"), with the named cantrips on the focus entry. */
function singer(item, { focusSpells = ['inspire-courage', 'inspire-defense'], innateSpells = ['blink'] } = {}) {
  const c = makeCombatant({ id: 'singer', gx: 1, gy: 1, disposition: -1, action: [item] });
  const a = c.actor;
  a.type = 'npc';
  a.flags = {};
  a.items = [item];
  a.system.traits.value = [];
  const mk = (id, prepared, slugs, cantrip) => {
    const entry = { id, system: { prepared: { value: prepared } }, statistic: { dc: { value: 37 }, check: { mod: 29 } } };
    entry.spells = { contents: slugs.map((slug) => ({ id: `${id}-${slug}`, slug, rank: 1, system: { traits: { value: cantrip ? ['cantrip', 'composition'] : [] }, location: { value: id } } })) };
    entry.cast = vi.fn(async (spell, opts) => { castLog.push({ entry: id, slug: spell.slug, opts }); if (castImpl) await castImpl(spell, opts); });
    return entry;
  };
  const entries = [mk('innate', 'innate', innateSpells, false), mk('focus', 'focus', focusSpells, true)];
  Object.defineProperty(a, 'spellcasting', { get: () => ({ contents: entries }) });
  a.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s2, i) => { const d = { ...structuredClone(s2), id: `singer-fx${i}`, slug: slugOf(s2.name), parent: a }; a.itemTypes.effect.push(d); return d; }));
  a.setFlag = vi.fn(async () => {});
  a.getFlag = () => undefined;
  return { c, entries };
}
function ally(id, gx, { gy = 1, conditions = [], effects = [] } = {}) {
  const m = makeCombatant({ id, gx, gy, disposition: -1, effect: effects });
  m.actor.conditions = conditions.map((slug) => ({ slug }));
  m.actor.type = 'npc';
  m.actor.uuid = `Actor.${id}`;
  m.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => sources.map((s, i) => { const d = { ...structuredClone(s), id: `${id}-fx${i}`, slug: slugOf(s.name), parent: m.actor }; m.actor.itemTypes.effect.push(d); return d; }));
  return m;
}
function setup({ allies = [], walls = [], focusSpells, innateSpells, actions = 3 } = {}) {
  castLog = [];
  castImpl = null;
  const item = realItem();
  const { c } = singer(item, { focusSpells, innateSpells });
  const combat = makeCombat(c, allies, { picks: [], actionsRemaining: actions, width: 60 });
  combat.turns = [c, ...allies];
  combat.scene.walls = { contents: walls };
  return { item, npc: c, combat, allies };
}
const offered = async (w, actions = 3) => (await computeNpcSelfEntries(w.combat, w.npc, actions)).filter((e) => e.family === 'castWithAbility');
const run = (w, key) => executeNpcSelfCandidate(w.combat, w.npc, { type: 'npcSelf', family: 'castWithAbility', itemId: w.item.id, effect: key, entryKey: KEY });
const effectsOn = (m) => m.actor.itemTypes.effect;

describe('Telepathic Ballad: what is offered (#1748)', () => {
  it('offers one 1-action entry per anthem the creature carries (as Inspire Courage / Inspire Defense), with its own slug and the option key', async () => {
    const w = setup({ allies: [ally('a', 5)] });
    const entries = await offered(w);
    expect(entries.map((e) => e.name)).toEqual(['Telepathic Ballad: Courageous Anthem', 'Telepathic Ballad: Rallying Anthem']);
    expect(entries.map((e) => e.effect)).toEqual(['courageous-anthem', 'rallying-anthem']);
    for (const e of entries) expect(e).toMatchObject({ itemId: w.item.id, family: 'castWithAbility', cost: 1, entryKey: KEY });
    expect(entries[0].summary).toMatch(/200-foot/);
  });
  it('does not offer the option for an anthem the creature lacks (Rallying), nor either when it has neither', async () => {
    expect((await offered(setup({ allies: [ally('a', 5)], focusSpells: ['inspire-courage'] }))).map((e) => e.effect)).toEqual(['courageous-anthem']);
    expect(await offered(setup({ allies: [ally('a', 5)], focusSpells: ['lingering-composition'] }))).toEqual([]);
  });
  it('finds the anthem under the remaster name too, and in an innate entry', async () => {
    const w = setup({ allies: [ally('a', 5)], focusSpells: ['courageous-anthem'], innateSpells: ['rallying-anthem'] });
    expect((await offered(w)).map((e) => e.effect)).toEqual(['courageous-anthem', 'rallying-anthem']);
  });
  it('offers nothing with no action left, and a changed description disables it', async () => {
    const w = setup({ allies: [ally('a', 5)] });
    expect(await offered(w, 0)).toEqual([]);
    w.item.system.description.value += ' extra';
    expect(await offered(w)).toEqual([]);
  });
  it('is offered with a lone singer (it is its own beneficiary) and not when everyone already carries the effect', async () => {
    expect(await offered(setup())).toHaveLength(2);
    const w = setup({ allies: [] });
    effectsOn(w.npc).push({ id: 'e1', type: 'effect', slug: slugOf(SLICE.effects[COURAGE].name) }, { id: 'e2', type: 'effect', slug: slugOf(SLICE.effects[DEFENSE].name) });
    expect(await offered(w)).toEqual([]);
  });
  it('offers an anthem only while someone would receive it: Courage still offered when only Defense is carried', async () => {
    const w = setup();
    effectsOn(w.npc).push({ id: 'e2', type: 'effect', slug: slugOf(SLICE.effects[DEFENSE].name) });
    expect((await offered(w)).map((e) => e.effect)).toEqual(['courageous-anthem']);
  });
});

describe('Telepathic Ballad: casting and the +2 effects (#1748)', () => {
  it('casts the anthem from the creature\'s own focus entry and gives Inspire Courage (Love Siktempora) to the singer and each ally', async () => {
    const a = ally('a', 5);
    const b = ally('b', 20);
    const w = setup({ allies: [a, b] });
    const r = await run(w, 'courageous-anthem');
    expect(r).toMatchObject({ performed: true, attacks: 0 });
    expect(castLog).toEqual([{ entry: 'focus', slug: 'inspire-courage', opts: expect.objectContaining({ createMessage: true }) }]);
    for (const m of [w.npc, a, b]) {
      const fx = effectsOn(m);
      expect(fx).toHaveLength(1);
      expect(fx[0].name).toBe('Effect: Inspire Courage (Love Siktempora)');
      expect(fx[0].system.rules).toEqual(SLICE.effects[COURAGE].rules);
    }
    expect(r.text).toMatch(/Inspire Courage/);
    expect(w.item.toMessage).toHaveBeenCalled(); // the shared usage tail
  });
  it('Rallying Anthem gives Inspire Defense, not Courage', async () => {
    const a = ally('a', 5);
    const w = setup({ allies: [a] });
    await run(w, 'rallying-anthem');
    expect(castLog.map((l) => l.slug)).toEqual(['inspire-defense']);
    for (const m of [w.npc, a]) expect(effectsOn(m).map((e) => e.name)).toEqual(['Effect: Inspire Defense (Love Siktempora)']);
  });
  it('applies the 1 round turn-start duration override (Courage is unlimited in the compendium, Defense already 1 round)', async () => {
    const w = setup({ allies: [ally('a', 5)] });
    await run(w, 'courageous-anthem');
    await run(w, 'rallying-anthem');
    const duration = { value: 1, unit: 'rounds', expiry: 'turn-start', sustained: false };
    expect(effectsOn(w.npc).map((e) => e.system.duration)).toEqual([duration, duration]);
    expect(SLICE.effects[COURAGE].duration.unit).toBe('unlimited');
  });
  it('tags the effect with its own castWithAbility flag (kind ballad), not agentSelfEffect, with the origin item and the ally as target', async () => {
    const a = ally('a', 5);
    const w = setup({ allies: [a] });
    await run(w, 'courageous-anthem');
    const fx = effectsOn(a)[0];
    expect(fx.flags[MOD]).toEqual({ [CAST_BOON_FLAG]: { entryKey: KEY, optionKey: 'courageous-anthem', kind: 'ballad' }, endsWithCombat: true }); // #2905: 1 round, turn-start ends with the combat; still no agentSelfEffect (#1249)
    expect(fx.system.context.origin).toMatchObject({ actor: 'Actor.singer', item: w.item.uuid });
    expect(fx.system.context.target.actor).toBe('Actor.a');
    expect(fx._id).toBeNull();
  });
  it('reaches an ally at 200 ft but not one at 205 ft', async () => {
    const near = ally('near', 41); // 40 squares from the singer at gx 1 = 200 ft
    const far = ally('far', 42); // 205 ft
    const w = setup({ allies: [near, far] });
    await run(w, 'courageous-anthem');
    expect(effectsOn(near)).toHaveLength(1);
    expect(effectsOn(far)).toHaveLength(0);
    expect(effectsOn(w.npc)).toHaveLength(1);
  });
  it('skips an unconscious ally, a dying one and one already carrying the effect, and an ally behind a wall', async () => {
    const sleeping = ally('sleeping', 5, { conditions: ['unconscious'] });
    const dying = ally('dying', 6, { conditions: ['dying'] });
    const has = ally('has', 7, { effects: [{ id: 'old', type: 'effect', slug: slugOf(SLICE.effects[COURAGE].name) }] });
    const hidden = ally('hidden', 12);
    const fine = ally('fine', 8);
    const wall = { move: 20, door: 0, ds: 0, c: [1000, -1000, 1000, 1000], sight: 20 };
    const w = setup({ allies: [sleeping, dying, has, hidden, fine], walls: [wall] });
    await run(w, 'courageous-anthem');
    expect(effectsOn(sleeping)).toHaveLength(0);
    expect(effectsOn(dying)).toHaveLength(0);
    expect(effectsOn(has)).toHaveLength(1); // only its old one
    expect(effectsOn(hidden)).toHaveLength(0);
    expect(effectsOn(fine)).toHaveLength(1);
    expect(effectsOn(w.npc)).toHaveLength(1);
  });
  it('an ally carrying Courage still gets Defense (the already-has check is per effect, not per Ballad)', async () => {
    const a = ally('a', 5);
    const w = setup({ allies: [a] });
    await run(w, 'courageous-anthem');
    await run(w, 'rallying-anthem');
    expect(effectsOn(a).map((e) => e.name)).toEqual(['Effect: Inspire Courage (Love Siktempora)', 'Effect: Inspire Defense (Love Siktempora)']);
  });
  it('a failed anthem cast (the entry throws) applies no effects and spends nothing', async () => {
    const a = ally('a', 5);
    const w = setup({ allies: [a] });
    castImpl = async () => { throw new Error('boom'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await run(w, 'courageous-anthem');
    expect(r.performed).toBe(false);
    expect(effectsOn(a)).toHaveLength(0);
    expect(effectsOn(w.npc)).toHaveLength(0);
    expect(w.item.toMessage).not.toHaveBeenCalled();
  });
  it('refuses an option that is not offered now (an unknown key, an anthem the creature lacks) and casts nothing', async () => {
    const w = setup({ allies: [ally('a', 5)], focusSpells: ['inspire-courage'] });
    expect((await run(w, 'rallying-anthem')).performed).toBe(false);
    expect((await run(w, 'nonsense')).performed).toBe(false);
    expect(castLog).toEqual([]);
  });
  it('casts nothing when no one would receive the effect', async () => {
    const w = setup();
    effectsOn(w.npc).push({ id: 'e1', type: 'effect', slug: slugOf(SLICE.effects[COURAGE].name) });
    expect((await run(w, 'courageous-anthem')).performed).toBe(false);
    expect(castLog).toEqual([]);
  });
  it('one ally whose effect cannot be created does not stop the others and tells the GM; the cast still counts', async () => {
    const bad = ally('bad', 5);
    bad.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error('no'); });
    const good = ally('good', 6);
    const w = setup({ allies: [bad, good] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await run(w, 'courageous-anthem');
    expect(r.performed).toBe(true);
    expect(r.gmNote).toMatch(/bad/);
    expect(effectsOn(good)).toHaveLength(1);
  });
  it('the Ballad effect never makes anyone Fatigued when it ends, and does not block Don Mask', async () => {
    const a = ally('a', 5);
    const w = setup({ allies: [a] });
    await run(w, 'courageous-anthem');
    const fx = effectsOn(a)[0];
    expect(boonEffectsOf(a.actor)).toEqual([]);
    await handleCastBoonDeleted({ ...fx, type: 'effect', parent: { ...a.actor, increaseCondition: a.actor.increaseCondition, collection: null } });
    expect(a.actor.increaseCondition).not.toHaveBeenCalled();
  });
});

describe('the anthem finder and the effect source (#1748)', () => {
  it('findSpellBySlugs prefers the first slug that exists, in any spellcasting entry; a non-cantrip focus spell is not taken', () => {
    const actor = { spellcasting: { contents: [{ id: 'f', system: { prepared: { value: 'focus' } }, spells: { contents: [{ slug: 'inspire-courage', system: { traits: { value: ['cantrip'] } } }, { slug: 'courageous-anthem', system: { traits: { value: ['cantrip'] } } }, { slug: 'heal', system: { traits: { value: [] } } }] } }] } };
    expect(findSpellBySlugs(actor, ['courageous-anthem', 'inspire-courage']).spell.slug).toBe('courageous-anthem');
    expect(findSpellBySlugs(actor, ['heal'])).toBeNull();
    expect(findSpellBySlugs(actor, ['nothing'])).toBeNull();
    expect(findSpellBySlugs(null, ['inspire-courage'])).toBeNull();
  });
  it('balladEffectSource does not modify its input and drops agentSelfEffect', () => {
    const base = { name: 'x', flags: { [MOD]: { agentSelfEffect: true } }, system: { duration: { value: -1, unit: 'unlimited', expiry: 'turn-start', sustained: false } } };
    const copy = structuredClone(base);
    const out = balladEffectSource(base, { entryKey: KEY, key: 'k', effectRounds: 1 });
    expect(base).toEqual(copy);
    expect(out.flags[MOD]).toEqual({ [CAST_BOON_FLAG]: { entryKey: KEY, optionKey: 'k', kind: 'ballad' }, endsWithCombat: true }); // #2905
    expect(out.system.duration).toEqual({ value: 1, unit: 'rounds', expiry: 'turn-start', sustained: false });
  });
});

// #3479: a troop ally is several unlinked tokens, each with its own synthetic actor and items. LIVE (ops-verifier, Oprak Firestorm Battalion):
// `combatant.tokens` holds ONE entry; the other segments' actors are only reachable as the Array `actor.otherSegments` (own excluded).
describe('Telepathic Ballad on a troop ally (#3479)', () => {
  function segment(id, { immune = false } = {}) {
    const seg = { id, uuid: `Actor.${id}`, type: 'npc', name: id, flags: {}, system: { traits: { value: ['troop'] } }, itemTypes: { effect: [] }, otherSegments: [] };
    seg.createEmbeddedDocuments = vi.fn(async (_t, sources) => {
      if (immune) return [];
      return sources.map((s2, i) => { const d = { ...structuredClone(s2), id: `${id}-fx${i}`, slug: slugOf(s2.name), parent: seg }; seg.itemTypes.effect.push(d); return d; });
    });
    seg.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { seg.itemTypes.effect = seg.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    return seg;
  }
  /** a troop ally combatant `id` at `gx`: own actor = the combatant's, plus n - 1 other segment actors in `otherSegments` */
  function troopAlly(id, gx, n = 3, { dropOwn = false } = {}) {
    const m = ally(id, gx);
    const own = m.actor;
    own.system.traits = { ...(own.system.traits ?? {}), value: ['troop'] };
    own.otherSegments = Array.from({ length: n - 1 }, (_, i) => segment(`${id}-s${i + 1}`));
    for (const o of own.otherSegments) o.otherSegments = [own, ...own.otherSegments.filter((x) => x !== o)];
    own.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => { own.itemTypes.effect = own.itemTypes.effect.filter((e) => !ids.includes(e.id)); });
    if (dropOwn) own.createEmbeddedDocuments = vi.fn(async () => []);
    return m;
  }
  const segmentsOf = (m) => [m.actor, ...m.actor.otherSegments];

  it('every segment of a troop ally gets the anthem effect', async () => {
    const t = troopAlly('t', 5, 4);
    const w = setup({ allies: [t] });
    expect((await run(w, 'courageous-anthem')).performed).toBe(true);
    for (const a of segmentsOf(t)) expect(a.itemTypes.effect.map((e) => e.name), a.id).toEqual(['Effect: Inspire Courage (Love Siktempora)']);
  });
  it('a troop ally whose own actor drops the effect (immune, resolves []) is reported as not applied; no other segment gets it, other allies still do', async () => {
    const bad = troopAlly('bad', 5, 3, { dropOwn: true });
    const good = ally('good', 6);
    const w = setup({ allies: [bad, good] });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await run(w, 'courageous-anthem');
    expect(r.performed).toBe(true);
    for (const a of segmentsOf(bad)) expect(a.itemTypes.effect, a.id).toEqual([]);
    for (const o of bad.actor.otherSegments) expect(o.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(effectsOn(good)).toHaveLength(1);
    expect(JSON.stringify(r)).toMatch(/could not apply/);
  });
  it('combat end: the sweep takes the effect off every segment', async () => {
    const t = troopAlly('t', 5, 3);
    const w = setup({ allies: [t] });
    await run(w, 'courageous-anthem');
    await cleanupAgentSelfEffectsPass({ combatants: [t] });
    for (const a of segmentsOf(t)) expect(a.itemTypes.effect, a.id).toEqual([]);
  });
  it('Don Mask boon needs no troop wiring: its only carrier in the pf2e data is not a troop (a boon is made on the user itself)', () => {
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    const creature = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-npc-core/ancestry-npcs/lizardfolk/iruxi-masked-mummer.json`, 'utf8'));
    expect(creature.items.some((i) => i.name === 'Don Mask')).toBe(true);
    expect(creature.system.traits.value).not.toContain('troop');
  });
});
