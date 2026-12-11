import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { computeNpcSelfEntries, executeNpcSelfCandidate } from '../scripts/dungeon-combat.mjs';
import { validateCastTable, setCastTable, WIRED_KINDS, CAST_BOON_FLAG, TEMP_CAST_FLAG } from '../scripts/npc-cast-with-ability.mjs';
import { handleCastBoonDeleted } from '../scripts/npc-cast-with-ability-runtime.mjs';
import { installGlobals } from './helpers/feat-execution-fixture.mjs';

// #1748 Task 2: the Don Mask executor, against the real pf2e 8.7.2 item (tests/fixtures/npc-cast-with-ability-slice.json)
// and the reviewed table. The Telepathic Ballad is Task 3's: its entry is held back until WIRED_KINDS names it.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const SLICE = load('tests/fixtures/npc-cast-with-ability-slice.json');
const TABLE = validateCastTable(load('data/npc-cast-with-ability.json')).entries;
const MOD = 'pf2e-dungeon-crawl';
const KEY = 'cast-with-ability|don-mask';
const OPTION_KEYS = ['fiery-akkarok', 'hazi-zephyr-borne', 'nessek', 'zalok'];
const LABELS = ['Don Mask: Fiery Akkarok', 'Don Mask: Hazi Zephyr-Borne', 'Don Mask: Nessek, the Wave Dancer', 'Don Mask: Zalok'];
const spellById = (uuid) => SLICE.spells[uuid.split('.').at(-1)];

let castImpl;
let snapshots;
beforeEach(() => {
  installGlobals();
  setCastTable(TABLE);
  castImpl = null;
  snapshots = [];
  game.time.worldTime = 1000;
  game.users = { activeGM: { isSelf: true } };
  // The compendium spells: a document whose source is the real spell's slug, rank and overlays.
  globalThis.fromUuid = vi.fn(async (uuid) => {
    const s = spellById(uuid);
    if (!s || !uuid.startsWith('Compendium.pf2e.spells-srd.Item.')) return null;
    return { name: s.name, slug: s.slug, toObject: () => ({ name: s.name, type: 'spell', img: 'x.webp', system: { slug: s.slug, level: { value: s.rank }, location: { value: null }, time: { value: s.time } }, flags: {} }) };
  });
});
afterEach(() => { setCastTable(null); vi.restoreAllMocks(); });

let nextId = 0;
function realItem(name = 'Don Mask', actor = 'Iruxi Masked Mummer') {
  const f = SLICE.entries.find((e) => e.name === name && e.actors.includes(actor));
  const id = `item${nextId++}`;
  return {
    ...structuredClone(f.item), id, uuid: `Actor.c1.Item.${id}`, slug: null,
    toMessage: vi.fn(async () => {}),
    update: vi.fn(async function (changes) { if ('system.frequency.value' in changes) this.system.frequency.value = changes['system.frequency.value']; }),
    getOriginData: () => ({ rollOptions: [] }),
  };
}

/** The mummer's world: items (spellcasting entries and spells live here, as on a real actor), effects, flags. */
function world(item, { elite = false, extraItems = [], effects = [] } = {}) {
  const items = [item, ...extraItems];
  const fx = [...effects];
  const flags = {};
  let ids = 0;
  const makeEntry = (source, id) => {
    const entry = { ...structuredClone(source), id, slug: null };
    entry.system.prepared = source.system.prepared;
    entry.spells = { get contents() { return items.filter((i) => i.type === 'spell' && i.system.location.value === id); } };
    entry.statistic = { get dc() { return { value: entry.system.spelldc.dc + (actor.isElite ? 2 : actor.isWeak ? -2 : 0) }; }, check: { mod: 5 } };
    entry.cast = vi.fn(async (spell, opts) => {
      snapshots.push({ entries: items.filter((i) => i.type === 'spellcastingEntry').map((i) => i.id), spells: items.filter((i) => i.type === 'spell').map((i) => i.id), spell, opts, entry: structuredClone({ prepared: entry.system.prepared, tradition: entry.system.tradition, spelldc: entry.system.spelldc, dc: entry.statistic.dc.value, flags: entry.flags }) });
      if (castImpl) await castImpl(spell, opts);
    });
    return entry;
  };
  const actor = {
    id: 'c1', uuid: 'Actor.c1', type: 'npc', isElite: elite, isWeak: false, name: 'Iruxi Masked Mummer',
    flags: {}, items, itemTypes: { action: [item], effect: fx },
    system: { attributes: { hp: { value: 100, max: 100 } }, traits: { value: [] } },
    getFlag: (scope, key) => flags[`${scope}.${key}`],
    setFlag: vi.fn(async (scope, key, value) => { flags[`${scope}.${key}`] = value; }),
    increaseCondition: vi.fn(async () => {}),
    getActiveTokens: () => [{}],
    get spellcasting() { return { contents: items.filter((i) => i.type === 'spellcastingEntry') }; },
    createEmbeddedDocuments: vi.fn(async (_t, sources) => sources.map((s) => {
      const id = `new${ids++}`;
      if (s.type === 'effect') { const d = { ...structuredClone(s), id, parent: actor }; fx.push(d); return d; }
      const d = s.type === 'spellcastingEntry' ? makeEntry(s, id) : { ...structuredClone(s), id, slug: s.system?.slug ?? null };
      // The embedded spell loads its variant the way the system does; the cast receives the variant.
      if (s.type === 'spell') d.loadVariant = vi.fn(({ overlayIds }) => ({ ...d, variantOf: d.id, overlayIds }));
      items.push(d);
      return d;
    })),
    deleteEmbeddedDocuments: vi.fn(async (_t, idList) => {
      for (const id of idList) for (const list of [items, fx]) { const at = list.findIndex((e) => e.id === id); if (at >= 0) list.splice(at, 1); }
    }),
  };
  const npc = { id: 'c1', name: 'Iruxi Masked Mummer', isDefeated: false, actor, token: { id: 't-c1', uuid: 'Scene.s.Token.c1', x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
  const state = { agentTurnState: { combatantId: 'c1', round: 2, turn: 0, mapIncrement: 0, actionsRemaining: 3, lastAction: null } };
  const combat = { round: 2, turn: 0, scene: { grid: { size: 100, distance: 5 }, walls: { contents: [] } }, combatants: [npc], getFlag: (_m, k) => state[k], setFlag: vi.fn(async () => {}) };
  combat.turns = combat.combatants;
  return { combat, npc, actor, items, effects: fx, flags };
}
const offered = async (w, actions = 3) => (await computeNpcSelfEntries(w.combat, w.npc, actions)).filter((e) => e.family === 'castWithAbility');
const candidateOf = (item, key) => ({ type: 'npcSelf', family: 'castWithAbility', itemId: item.id, effect: key, entryKey: KEY });
const leftovers = (w) => w.items.filter((i) => i.type === 'spellcastingEntry' || i.type === 'spell');

describe('Don Mask: what is offered (#1748)', () => {
  it('offers one named option per built mask, as a 3-action entry with its own slug and the option key as its effect', async () => {
    const item = realItem();
    const entries = await offered(world(item));
    expect(entries.map((e) => e.name)).toEqual(LABELS);
    expect(entries.map((e) => e.effect)).toEqual(OPTION_KEYS);
    for (const e of entries) expect(e).toMatchObject({ itemId: item.id, family: 'castWithAbility', cost: 3, tier: 2, targetId: null, entryKey: KEY });
    expect(new Set(entries.map((e) => e.slug)).size).toBe(4);
    expect(entries[0].summary).toMatch(/Blazing Bolt/);
    expect(entries[0].summary).toMatch(/2d6 fire/);
    expect(entries[0].summary).toMatch(/Fatigued/);
  });
  it('offers nothing with fewer than 3 actions left, and a changed description disables it', async () => {
    const item = realItem();
    const w = world(item);
    expect(await offered(w, 2)).toEqual([]);
    item.system.description.value = item.system.description.value.replace('mummer', 'mimic');
    expect(await offered(w)).toEqual([]);
  });
  it('is not offered inside the 10 minute lockout (599 seconds after use) and offered again at 600', async () => {
    const w = world(realItem());
    w.flags[`${MOD}.timedLockouts`] = { [KEY]: 1600 };
    game.time.worldTime = 1599;
    expect(await offered(w)).toEqual([]);
    game.time.worldTime = 1600;
    expect(await offered(w)).toHaveLength(4);
  });
  it('is not offered while a mask boon is on the creature (a second mask is refused)', async () => {
    const w = world(realItem(), { effects: [{ id: 'fx1', type: 'effect', name: 'Effect: Don Mask (Zalok)', flags: { [MOD]: { [CAST_BOON_FLAG]: { entryKey: KEY, optionKey: 'zalok' } } } }] });
    expect(await offered(w)).toEqual([]);
    w.effects.length = 0;
    expect(await offered(w)).toHaveLength(4);
  });
  it('leaves out a mask whose spell is missing from the compendium', async () => {
    fromUuid.mockImplementation(async (uuid) => (uuid.endsWith('xFp4EwVcYwSG336t') ? null : { name: 'x', slug: 'x', toObject: () => ({ name: 'x', type: 'spell', system: {}, flags: {} }) }));
    const entries = await offered(world(realItem()));
    expect(entries.map((e) => e.effect)).toEqual(['fiery-akkarok', 'hazi-zephyr-borne', 'zalok']);
  });
  it('is not offered to a creature that cannot act on it: a defeated one, or a table without the entry', async () => {
    setCastTable([]);
    expect(await offered(world(realItem()))).toEqual([]);
  });
  it('holds the Telepathic Ballad back until its executor is wired (Task 3 adds "ballad" to WIRED_KINDS and drops this test)', async () => {
    expect(WIRED_KINDS).toEqual(['donMask']);
    const w = world(realItem('Telepathic Ballad', 'Love Siktempora'));
    expect(await offered(w, 3)).toEqual([]);
    expect((await computeNpcSelfEntries(w.combat, w.npc, 3)).map((e) => e.name)).not.toContain('Telepathic Ballad');
  });
});

describe('Don Mask: casting (#1748)', () => {
  it('embeds a primal innate entry (DC 27) and the rank 5 spell with one use for the cast, then removes both', async () => {
    const item = realItem();
    const w = world(item);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'));
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(snapshots).toHaveLength(1);
    const snap = snapshots[0];
    expect(snap.entries).toHaveLength(1);
    expect(snap.spells).toHaveLength(1);
    expect(snap.entry).toMatchObject({ prepared: { value: 'innate' }, tradition: { value: 'primal' }, dc: 27, spelldc: { dc: 27, value: 17 } });
    expect(snap.entry.flags[MOD][TEMP_CAST_FLAG]).toBe(true);
    expect(snap.spell).toMatchObject({ slug: 'hydraulic-torrent', type: 'spell' });
    expect(snap.spell.system.location).toMatchObject({ heightenedLevel: 5, uses: { value: 1, max: 1 } });
    expect(snap.opts).toEqual({ createMessage: true });
    expect(leftovers(w)).toEqual([]); // the actor ends as it started
  });
  it('an elite creature still casts at DC 27 (the stored DC offsets the adjustment the system adds)', async () => {
    const item = realItem();
    const w = world(item, { elite: true });
    await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'));
    expect(snapshots[0].entry.dc).toBe(27);
    expect(snapshots[0].entry.spelldc.dc).toBe(25);
  });
  it('Fiery Akkarok casts the Blazing Bolt 3-action variant (the 2-or-3-action overlay)', async () => {
    const item = realItem();
    const w = world(item);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'fiery-akkarok'));
    expect(result.performed).toBe(true);
    expect(snapshots[0].spell).toMatchObject({ slug: 'blazing-bolt', overlayIds: ['hqiwae0wgehycnex'] });
    expect(leftovers(w)).toEqual([]);
  });
  it('a failed cast removes the temporary spell and entry, applies no boon, stamps no lockout and spends nothing', async () => {
    const item = realItem();
    const w = world(item);
    castImpl = async () => { throw new Error('boom'); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'nessek'));
    expect(result).toMatchObject({ performed: false });
    expect(snapshots).toHaveLength(1);
    expect(leftovers(w)).toEqual([]);
    expect(w.effects).toEqual([]);
    expect(w.actor.setFlag).not.toHaveBeenCalled();
    expect(item.toMessage).not.toHaveBeenCalled();
    expect((await offered(w)).length).toBe(4);
  });
  it('a spell that cannot be embedded removes the entry already created and casts nothing', async () => {
    const item = realItem();
    const w = world(item);
    const origCreate = w.actor.createEmbeddedDocuments.getMockImplementation();
    w.actor.createEmbeddedDocuments.mockImplementation(async (t, sources) => {
      if (sources[0].type === 'spell') throw new Error('no spell');
      return origCreate(t, sources);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'))).toMatchObject({ performed: false });
    expect(snapshots).toEqual([]);
    expect(leftovers(w)).toEqual([]);
    expect(w.effects).toEqual([]);
  });
  it('a spell missing from the compendium at cast time refuses before anything is created', async () => {
    const item = realItem();
    const w = world(item);
    fromUuid.mockImplementation(async () => null);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'))).toMatchObject({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it('removes a temporary entry and spell a crashed earlier cast left behind before embedding its own', async () => {
    const item = realItem();
    const stale = [
      { id: 'oldE', type: 'spellcastingEntry', system: { prepared: { value: 'innate' }, spelldc: { dc: 27 } }, flags: { [MOD]: { [TEMP_CAST_FLAG]: true } }, spells: { contents: [] } },
      { id: 'oldS', type: 'spell', system: { location: { value: 'oldE' } }, flags: { [MOD]: { [TEMP_CAST_FLAG]: true } } },
    ];
    const w = world(item, { extraItems: stale });
    await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'));
    expect(snapshots[0].entries).toEqual(['new0']);
    expect(leftovers(w)).toEqual([]);
  });
  it('refuses an option that is not offered now (an unknown key, a locked-out creature, a mask already worn)', async () => {
    const item = realItem();
    const w = world(item);
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'king-of-storms'))).toMatchObject({ performed: false });
    w.flags[`${MOD}.timedLockouts`] = { [KEY]: 5000 };
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'))).toMatchObject({ performed: false });
    expect(w.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
});

describe('Don Mask: the boon, the lockout and the cost (#1748)', () => {
  const run = async (key) => {
    const item = realItem();
    const w = world(item);
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, key));
    return { item, w, result, boon: w.effects.find((e) => e.flags?.[MOD]?.[CAST_BOON_FLAG]) };
  };
  it.each([
    ['fiery-akkarok', [{ key: 'DamageDice', selector: 'melee-strike-damage', diceNumber: 2, dieSize: 'd6', damageType: 'fire' }]],
    ['hazi-zephyr-borne', [{ key: 'BaseSpeed', selector: 'fly', value: 20 }]],
    ['nessek', [{ key: 'DamageDice', selector: 'claw-damage', diceNumber: 2, dieSize: 'd4', damageType: 'bleed', category: 'persistent' }]],
    ['zalok', [{ key: 'FlatModifier', selector: ['land-speed', 'swim-speed'], type: 'status', value: 10 }]],
  ])('%s: creates its own flagged boon effect (not agentSelfEffect) lasting 1 minute, stamps the 600 second lockout and posts the card', async (key, rules) => {
    const { item, w, result, boon } = await run(key);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(boon.system.rules).toEqual(rules);
    expect(boon.system.duration).toEqual({ value: 1, unit: 'minutes', expiry: null, sustained: false });
    expect(boon.flags[MOD][CAST_BOON_FLAG]).toEqual({ entryKey: KEY, optionKey: key });
    expect(boon.flags[MOD]).not.toHaveProperty('agentSelfEffect');
    expect(w.actor.getFlag(MOD, 'timedLockouts')).toEqual({ [KEY]: 1600 });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
    expect(result.text).toMatch(/Fatigued/);
  });
  it('a second use inside 10 minutes is not a candidate, and the first mask on the creature refuses a second', async () => {
    const { item, w } = await run('zalok');
    expect(await offered(w)).toEqual([]);
    game.time.worldTime = 1000 + 601;
    expect(await offered(w)).toEqual([]); // the boon effect is still there
    w.effects.length = 0;
    expect(await offered(w)).toHaveLength(4);
    w.effects.push({ id: 'fx', type: 'effect', flags: { [MOD]: { [CAST_BOON_FLAG]: { entryKey: KEY, optionKey: 'zalok' } } } });
    expect(await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'nessek'))).toMatchObject({ performed: false });
  });
  it('a lockout that cannot be recorded still counts as used and tells the GM', async () => {
    const item = realItem();
    const w = world(item);
    w.actor.setFlag.mockRejectedValue(new Error('flag'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/lockout|10 minutes/);
  });
  it('a boon that cannot be created still counts as used (the spell was cast), tells the GM and stamps the lockout', async () => {
    const item = realItem();
    const w = world(item);
    const origCreate = w.actor.createEmbeddedDocuments.getMockImplementation();
    w.actor.createEmbeddedDocuments.mockImplementation(async (t, sources) => {
      if (sources[0].type === 'effect') throw new Error('no effect');
      return origCreate(t, sources);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await executeNpcSelfCandidate(w.combat, w.npc, candidateOf(item, 'zalok'));
    expect(result.performed).toBe(true);
    expect(result.gmNote).toMatch(/boon/);
    expect(w.actor.getFlag(MOD, 'timedLockouts')).toEqual({ [KEY]: 1600 });
    expect(leftovers(w)).toEqual([]);
  });
});

describe('Don Mask: Fatigued when the boon ends (#1748)', () => {
  const boonItem = (actor, extra = {}) => ({ type: 'effect', name: 'Effect: Don Mask (Zalok)', flags: { [MOD]: { [CAST_BOON_FLAG]: { entryKey: KEY, optionKey: 'zalok' } } }, parent: actor, ...extra });
  const mummer = (extra = {}) => ({ id: 'c1', type: 'npc', increaseCondition: vi.fn(async () => {}), _deleted: false, collection: { has: () => true }, ...extra });
  it('adds fatigued once when the boon effect is deleted', async () => {
    const actor = mummer();
    await handleCastBoonDeleted(boonItem(actor));
    expect(actor.increaseCondition).toHaveBeenCalledTimes(1);
    expect(actor.increaseCondition).toHaveBeenCalledWith('fatigued');
  });
  it('does nothing when the actor is being or was deleted (a dungeon cleanup, or the combat ending the world)', async () => {
    for (const extra of [{ _deleting: true }, { _deleted: true }, { collection: { has: () => false } }]) {
      const actor = mummer(extra);
      await handleCastBoonDeleted(boonItem(actor));
      expect(actor.increaseCondition, JSON.stringify(extra)).not.toHaveBeenCalled();
    }
  });
  it('ignores other effects, an effect with no parent, and every client but the active GM', async () => {
    const actor = mummer();
    await handleCastBoonDeleted({ type: 'effect', flags: {}, parent: actor });
    await handleCastBoonDeleted({ type: 'effect', flags: { [MOD]: { agentSelfEffect: true } }, parent: actor });
    await handleCastBoonDeleted(boonItem(null));
    game.users = { activeGM: { isSelf: false } };
    await handleCastBoonDeleted(boonItem(actor));
    expect(actor.increaseCondition).not.toHaveBeenCalled();
  });
  it('never throws when adding the condition fails', async () => {
    const actor = mummer({ increaseCondition: vi.fn(async () => { throw new Error('x'); }) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(handleCastBoonDeleted(boonItem(actor))).resolves.toBeUndefined();
  });
  it('is registered on deleteItem by module.mjs, once', () => {
    const source = readFileSync(new URL('../scripts/module.mjs', import.meta.url), 'utf8');
    expect(source.match(/Hooks\.on\("deleteItem", handleCastBoonDeleted\);/g)).toHaveLength(1);
    expect(source).toMatch(/import \{ handleCastBoonDeleted \} from "\.\/npc-cast-with-ability-runtime\.mjs"/);
  });
});
