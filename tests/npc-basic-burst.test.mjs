// tests/npc-basic-burst.test.mjs
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { parseBurstAbility, tokenize } from '../tools/audit-basic-burst-saves.mjs';
import {
  BASIC_BURST_FAMILY, validateBasicBurstTable, basicBurstEntryFor, burstFeetFor, damageLinesFor, loadBasicBurstTable, getBasicBurstTable, setBasicBurstTable, entryForMode,
} from '../scripts/npc-basic-burst.mjs';

// #3481: the reviewed table of basic-save bursts (Sacred Salvo first), pure part.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const RAW = load('data/npc-basic-burst-saves.json');
const SCHEMA = load('data/schema/npc-basic-burst-saves.schema.json');
const SLICE = load('tests/fixtures/npc-basic-burst-slice.json').entries;
const { entries: TABLE, problems } = validateBasicBurstTable(RAW);
const slice = (actor, name) => SLICE.find((e) => e.actor === actor && e.name === name);
const row = (name) => TABLE.find((r) => r.name === name);
const rowH = (hash) => TABLE.find((r) => r.descriptionHash === hash);
const SALVO = () => structuredClone(slice('Orc Skullcrushers', 'Sacred Salvo').item);
const clone = (v) => structuredClone(v);

// #3481 batch 1: each row's numbers, written out by hand from the pack text (see the PR notes), not derived from the table.
// feet/shrink: [burst feet, burst feet at 2 or fewer segments]; actions is the item's own cost.
const BATCH1 = [
  { name: 'Arrow Volley', hash: '0af903e69431f8', pack: 'pathfinder-npc-core/military/hellknight-cavalry-brigade.json', range: 100, burst: [10, 5], dc: 23, formula: '3d8', type: 'piercing', actions: 2 },
  { name: 'Arrow Volley', hash: '0d88c7116cb561', pack: 'hells-destiny-bestiary/hellknight-dragoon-squad.json', range: 80, burst: [10, 5], dc: 25, formula: '4d8', type: 'piercing', actions: 2 },
  { name: 'Arrow Volley', hash: '0fd0f8c7b2aa53', pack: 'hells-destiny-bestiary/hellknight-sea-brigade.json', range: 100, burst: [10, 5], dc: 23, formula: '3d8+2', type: 'piercing', actions: 2 },
  { name: 'Bolt Salvo', hash: '03f8770b744dcc', pack: 'hells-destiny-bestiary/brimstone-corps.json', range: 120, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 3 },
  { name: 'Bolt Salvo', hash: '0420eea1bd0e7e', pack: 'pathfinder-npc-core/military/line-infantry.json', range: 120, burst: [10, 5], dc: 21, formula: '2d8', type: 'piercing', actions: 3 },
  { name: 'Bolt Salvo', hash: '0550f01f8efa06', pack: 'battlecry-bestiary/first-class-infantry.json', range: 120, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 3 },
  { name: 'Bolt Salvo', hash: '05553c87cd6656', pack: 'hells-destiny-bestiary/first-class-vordines.json', range: 120, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 3 },
  { name: 'Bolt Salvo', hash: '1296b56d68e89d', pack: 'hells-destiny-bestiary/first-class-cavalry.json', range: 120, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 3 },
  { name: 'Bolt Salvo', hash: '14e27ab7bd84e4', pack: 'hells-destiny-bestiary/pure-legion-squad.json', range: 120, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 3 },
  { name: 'Bolts from the Blue', hash: '1b7aff8a853050', pack: 'battlecry-bestiary/dwarf-longshot-squad.json', range: 120, burst: [15, 10], dc: 26, formula: '6d6', type: 'piercing', actions: 2 },
  { name: 'Bullets from the Blue', hash: '1683b5ac0e97cd', pack: 'battlecry-bestiary/dwarf-longshot-squad-guns.json', range: 120, burst: [15, 10], dc: 26, formula: '6d6', type: 'untyped', actions: 2 },
  { name: 'Crossbow Array', hash: '1973ee11a63e01', pack: 'hells-destiny-bestiary/house-thrune-elite-infantry.json', range: 100, burst: [10, 5], dc: 34, formula: '5d8', type: 'piercing', actions: 2 },
];

// #3481 batch 2: same shape, hand-written from the pack text.
const BATCH2 = [
  { name: 'Crossbow Salvo', hash: '10d9c7e1f32ea7', pack: 'lost-omens-bestiary/high-seas/naval-crew.json', range: 60, burst: [10, 5], dc: 23, formula: '5d6', type: 'piercing', actions: 3 },
  { name: 'Crossbow Volley', hash: '00f138bb8116c4', pack: 'lost-omens-bestiary/hellfire-dispatches/pure-legion-regiment.json', range: 60, burst: [10, 5], dc: 26, formula: '4d8', type: 'piercing', actions: 2 },
  { name: 'Divine Lance Fusillade', hash: '06bb7112337cc0', pack: 'hells-destiny-bestiary/divine-warden-army.json', range: 60, burst: [10, 5], dc: 37, formula: '9d6', type: 'spirit', actions: 2 },
  { name: 'Divine Lance Fusillade', hash: '0fc87219651910', pack: 'hells-destiny-bestiary/angelic-host.json', range: 60, burst: [10, 5], dc: 39, formula: '10d6', type: 'spirit', actions: 1 },
  { name: 'Fire Crossbows', hash: '1d390bad990c6d', pack: 'battlecry-bestiary/clockwork-runner-pack.json', range: 120, burst: [10, 5], dc: 19, formula: '2d8', type: 'piercing', actions: 2 },
  { name: 'Fire Longbows!', hash: '00d044d1bdc096', pack: 'pathfinder-npc-core/official/arrester-squadron.json', range: 150, burst: [10, 5], dc: 23, formula: '3d8', type: 'piercing', actions: 2 },
  { name: 'Focused Volley', hash: '07b4e965512839', pack: 'pathfinder-npc-core/ancestry-npcs/hobgoblin/hobgoblin-battalion.json', range: 120, burst: [10, 5], dc: 21, formula: '2d8', type: 'piercing', actions: 2 },
  { name: 'Goblins Burn and Goblins Char!', hash: '003f8351053695', pack: 'pathfinder-npc-core/ancestry-npcs/goblin/goblin-get-gang.json', range: 30, burst: [10, 5], dc: 20, formula: '2d8', type: 'fire', actions: 2 },
  { name: 'Hail of Arrows', hash: '0f43fc67961544', pack: 'claws-of-the-tyrant-bestiary/3-of-blood-and-faith/raised-cavalry.json', range: 60, burst: [10, 5], dc: 41, formula: '7d8', type: 'piercing', actions: 2 },
  { name: 'Hurl Javelins', hash: '04530851fbd3de', pack: 'pathfinder-npc-core/military/phalanx-formation.json', range: 30, burst: [10, 5], dc: 21, formula: '2d6+5', type: 'piercing', actions: 2 },
  { name: 'Hurl Javelins', hash: '1f0d2953e13ff7', pack: 'hells-destiny-bestiary/hellknight-hunter-squad.json', range: 30, burst: [10, 5], dc: 33, formula: '5d6+9', type: 'piercing', actions: 2 },
  { name: 'Hurl Javelins!', hash: '0b23add1edbfe3', pack: 'pathfinder-monster-core-2/skeleton-infantry.json', range: 30, burst: [10, 5], dc: 27, formula: '2d6+10', type: 'piercing', actions: 2 },
];

// #3481 batch 3: same shape, hand-written from the pack text.
const BATCH3 = [
  { name: 'Iron Rain', hash: '04854452183928', pack: 'battlecry-bestiary/orc-raiding-party.json', range: 30, burst: [10, 5], dc: 19, formula: '3d6', type: 'piercing', actions: 2 },
  { name: 'Javelin Barrage', hash: '02eb8105833f50', pack: 'battlecry-bestiary/xulgath-army.json', range: 30, burst: [10, 5], dc: 21, formula: '3d6', type: 'piercing', actions: 2 },
  { name: 'Javelin Barrage', hash: '0d56a2a43fec3c', pack: 'battlecry-bestiary/xulgath-dinosaur-cavalry.json', range: 30, burst: [10, 5], dc: 30, formula: '4d8', type: 'piercing', actions: 2 },
  { name: 'Launch Slings!', hash: '1d710fa978249a', pack: 'pathfinder-npc-core/criminal/bandit-gang.json', range: 50, burst: [10, 5], dc: 22, formula: '2d6+4', type: 'bludgeoning', actions: 2 },
  { name: 'Longbow Volley', hash: '00c2991b6b9bbf', pack: 'hellbreakers-bestiary/swiftrun-clergy.json', range: 60, burst: [10, 5], dc: 21, formula: '3d6', type: 'piercing', actions: 2 },
  { name: 'Mounted Volley', hash: '01a233a6ba9a9e', pack: 'lost-omens-bestiary/hellfire-dispatches/iriatykian-outrider-band.json', range: 100, burst: [10, 5], dc: 22, formula: '3d8', type: 'piercing', actions: 2 },
  { name: 'Rain of Ruin', hash: '1d41874d9c1b57', pack: 'lost-omens-bestiary/hellfire-dispatches/devastation-cavalry-brigade.json', range: 120, burst: [10, 5], dc: 21, formula: '3d8', type: 'piercing', actions: 2 },
  { name: 'Ready... Fire!', hash: '02fe21ddcc15e3', pack: 'hells-destiny-bestiary/ulat-kini-kidnappers.json', range: 120, burst: [10, 5], dc: 25, formula: '2d8+4', type: 'untyped', actions: 2 },
  { name: 'Ready... Fire!', hash: '11dfca3439c258', pack: 'pathfinder-npc-core/mercenary/mercenary-band.json', range: 120, burst: [10, 5], dc: 25, formula: '2d8+4', type: 'untyped', actions: 2 },
  { name: 'Shard Volley', hash: '0079ccea64036d', pack: 'rage-of-elements-bestiary/pelegox-cube.json', range: 30, burst: [10, 5], dc: 27, formula: '2d6+10', type: 'piercing', actions: 2 },
  { name: 'Shoot Crossbows!', hash: '080c6bea85be15', pack: 'pathfinder-npc-core/official/city-guard-squadron.json', range: 120, burst: [10, 5], dc: 19, formula: '2d8', type: 'piercing', actions: 2 },
  { name: 'Short Salvo', hash: '0935fc950bba5f', pack: 'pfs-season-7-bestiary/7-22/marcoss-marauders.json', range: 60, burst: [10, 5], dc: 27, formula: '4d8', type: 'piercing', actions: 2 },
];

// #3481 batch 4 (the last): same shape, hand-written from the pack text.
const BATCH4 = [
  { name: 'Short Salvo', hash: '17de629600be02', pack: 'hells-destiny-bestiary/special-forces-unit.json', range: 60, burst: [10, 5], dc: 34, formula: '5d8', type: 'piercing', actions: 2 },
  { name: 'Shortbow Volley', hash: '148a64e6e9b39b', pack: 'battlecry-bestiary/hobgoblin-veteran-regiment.json', range: 60, burst: [10, 5], dc: 25, formula: '4d6', type: 'piercing', actions: 2 },
  { name: 'Sling Barrage', hash: '0a2b774bbd6a18', pack: 'battlecry-bestiary/kobold-trap-squad.json', range: 50, burst: [10, 5], dc: 18, formula: '3d4', type: 'bludgeoning', actions: 2 },
  { name: 'Snap Shot', hash: '13ac572f2b65e5', pack: 'lost-omens-bestiary/hellfire-dispatches/twilight-talon-infiltrator-team.json', range: 60, burst: [10, 5], dc: 23, formula: '5d6', type: 'piercing', actions: 2 },
  { name: 'Spinning Stones', hash: '1f4a072a7fa653', pack: 'rage-of-elements-bestiary/avalanche-legion.json', range: 30, burst: [10, 5], dc: 28, formula: '1d12+8', type: 'bludgeoning', actions: 2 },
  { name: 'Storm of Blades', hash: '1dbf955f822caa', pack: 'lost-omens-bestiary/hellfire-dispatches/golden-erinys-novitiate-circle.json', range: 20, burst: [10, 5], dc: 19, formula: '3d8', type: 'slashing', actions: 2 },
  { name: 'Throw Detritus', hash: '0ae562c2331554', pack: 'pathfinder-npc-core/villain/deluded-mob.json', range: 30, burst: [10, 5], dc: 18, formula: '2d8', type: 'bludgeoning', actions: 2 },
  { name: 'Unleash Hell', hash: '02fa7ef2d50544', pack: 'lost-omens-bestiary/hellfire-dispatches/thrune-champion-army.json', range: 100, burst: [10, 5], dc: 27, formula: '5d8', type: 'piercing', actions: 2 },
];

describe('the shipped table and the real pack texts (#3481)', () => {
  it('loads cleanly, validates against the JSON schema, and holds the first batches', () => {
    expect(problems).toEqual([]);
    expect(TABLE.slice(0, 49).map((r) => r.name)).toEqual(['Sacred Salvo', 'Sling Barrage', 'Javelin Barrage', 'Trash the Place', 'Jagged Scales', ...BATCH1.map((b) => b.name), ...BATCH2.map((b) => b.name), ...BATCH3.map((b) => b.name), ...BATCH4.map((b) => b.name)]);
    expect(TABLE.slice(5, 49).map((r) => r.descriptionHash)).toEqual([...BATCH1, ...BATCH2, ...BATCH3, ...BATCH4].map((b) => b.hash));
    const validate = new Ajv({ allErrors: true, strict: false }).compile(SCHEMA);
    expect(validate(RAW), JSON.stringify(validate.errors)).toBe(true);
    expect(BASIC_BURST_FAMILY).toBe('basicBurst');
  });
  it('Sacred Salvo: range 50, burst 10 (5 at 2 or fewer segments), Reflex DC 22, 3d6 bludgeoning plus 1d6 vitality to undead', () => {
    expect(row('Sacred Salvo')).toEqual({
      name: 'Sacred Salvo', descriptionHash: '1e487e901419b8', rangeFeet: 50,
      burst: [{ feet: 5, whenSegmentsAtMost: 2 }, { feet: 10 }],
      save: { type: 'reflex', dc: 22 },
      damage: [{ formula: '3d6', type: 'bludgeoning' }, { formula: '1d6', type: 'vitality', onlyTraits: ['undead'] }],
    });
  });
  it('Sacred Salvo in the slice is the pf2e pack item, and both its damage lines carry options:area-damage', () => {
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    const actor = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-npc-core/ancestry-npcs/orc/orc-skullcrushers.json`, 'utf8'));
    const real = actor.items.find((i) => i.name === 'Sacred Salvo');
    expect(real.system.description.value).toBe(SALVO().system.description.value);
    expect([...real.system.description.value.matchAll(/@Damage\[[^\]]*\]*\|options:area-damage\]/g)]).toHaveLength(2);
  });
  it.each(TABLE.map((r) => [r.name, r.descriptionHash]))('%s [%s]: every number of the row is what the item text says, and every @Damage line carries options:area-damage', (name, hash) => {
    const entry = SLICE.find((e) => e.descriptionHash === hash);
    expect(entry.name).toBe(name);
    const text = entry.item.system.description.value;
    expect(descriptionHash(text)).toBe(hash);
    if (hash === '0fd5350c931a7d') return; // #3729: Tine and Tide's cloak alternatives are no generic parse; its four modes are pinned to the pack text in tests/cloak-of-high-tide-burst.test.mjs
    const p = parseBurstAbility(text);
    const shrink = p.segmentShrink && !p.modes ? [{ feet: p.segmentShrink.feet, whenSegmentsAtMost: p.segmentShrink.whenSegmentsAtMost }] : [];
    if (p.modes) { // #3650: alternative areas: each mode is one area and its own damage; "both areas are reduced by N feet" at the segment count
      expect(rowH(hash).save).toEqual(p.save);
      p.modes.forEach((m, k) => expect(entryForMode(rowH(hash), k)).toMatchObject({ shape: 'burst', rangeFeet: m.rangeFeet, burst: [{ feet: m.burstFeet }, { feet: m.burstFeet - p.segmentShrink.reduceBy, whenSegmentsAtMost: p.segmentShrink.whenSegmentsAtMost }], damage: m.damage }));
    } else {
      expect(rowH(hash)).toMatchObject({ rangeFeet: p.rangeFeet, burst: [...shrink, { feet: p.burstFeet }], save: p.save });
      expect(rowH(hash).damage.filter((d) => !d.precision)).toMatchObject(p.damage); // #3647: a precision line is prose, not an @Damage
    }
    if (p.riders?.saveModifier) expect(rowH(hash).saveModifier).toEqual(p.riders.saveModifier); // #3650
    if (p.riders) expect(rowH(hash)).toMatchObject({ ...(p.riders.recharge ? { recharge: p.riders.recharge } : {}), ...(p.riders.gmNote ? { gmNote: p.riders.gmNote } : {}), ...(p.riders.rangeBonus ? { rangeBonus: p.riders.rangeBonus } : {}), ...(p.riders.move ? { after: { move: p.riders.move } } : {}) }); // #3647
    const damages = [...text.matchAll(/@Damage\[((?:[^\[\]]|\[[^\]]*\])*)\]/g)].map((m) => m[1]);
    const persistent = damages.filter((d) => /persistent/.test(d)); // #3649: a persistent rider is its own @Damage, not an area damage line
    const selfLoss = Object.values(rowH(hash).riders ?? {}).flat().filter((r) => r.selfHpLoss).length; // #3797: "loses 1d4 Hit Points" is an @Damage[healing] token, a self HP loss, not a damage line
    expect((tokenize(text).match(/\{D:/g) ?? []).length - persistent.length - selfLoss - (rowH(hash).gmNote === 'criticalFailureExtraDamage' ? 1 : 0) + (rowH(hash).damage ?? []).filter((d) => d.persistent && d.type !== 'bleed').length).toBe(rowH(hash).modes ? rowH(hash).modes.reduce((n, m) => n + m.damage.length, 0) : rowH(hash).damage.filter((d) => !d.precision).length); // #3647: a precision line is prose in the text, not an @Damage
    for (const d of damages.filter((x) => !persistent.includes(x))) expect(d).toMatch(/\|options:area-damage(?:\||$)/); // #3647: the Crystal Burst texts carry a trait list after it
  });
  it('matches the real item by name and hash; a changed text, name or an unrelated item matches nothing', () => {
    const item = SALVO();
    expect(basicBurstEntryFor(item, TABLE)).toBe(row('Sacred Salvo'));
    const changed = clone(item);
    changed.system.description.value = changed.system.description.value.replace('dc:22', 'dc:23');
    expect(changed.system.description.value).not.toBe(item.system.description.value);
    expect(basicBurstEntryFor(changed, TABLE)).toBeNull();
    expect(basicBurstEntryFor({ ...item, name: 'Sacred Salvo!' }, TABLE)).toBeNull();
    expect(basicBurstEntryFor(null, TABLE)).toBeNull();
    expect(basicBurstEntryFor(item, [])).toBeNull();
  });
});

describe.each([['batch 1', BATCH1], ['batch 2', BATCH2], ['batch 3', BATCH3], ['batch 4', BATCH4]])('%s rows: pinned to the real pack text (#3481)', (_batch, BATCH) => {
  const R = (b) => rowH(b.hash);
  const TEXT = (b) => SLICE.find((e) => e.descriptionHash === b.hash).item;
  it.each(BATCH.map((b) => [`${b.name} [${b.hash}]`, b]))('%s: the row is exactly the hand-checked numbers, no trait limit, one damage line', (_l, b) => {
    expect(R(b)).toEqual({
      name: b.name, descriptionHash: b.hash, rangeFeet: b.range,
      burst: [{ feet: b.burst[1], whenSegmentsAtMost: 2 }, { feet: b.burst[0] }],
      save: { type: 'reflex', dc: b.dc },
      damage: [{ formula: b.formula, type: b.type }],
    });
    expect(TEXT(b).system.actions.value).toBe(b.actions);
  });
  it.each(BATCH.map((b) => [`${b.name} [${b.hash}]`, b]))('%s: the burst is the larger at 4 or 3 segments and the smaller at 2 or 1', (_l, b) => {
    expect([4, 3].map((n) => burstFeetFor(R(b), n))).toEqual([b.burst[0], b.burst[0]]);
    expect([2, 1].map((n) => burstFeetFor(R(b), n))).toEqual([b.burst[1], b.burst[1]]);
    expect(burstFeetFor(R(b), null)).toBe(b.burst[0]);
  });
  it.each(BATCH.map((b) => [`${b.name} [${b.hash}]`, b]))('%s: every creature takes the one line, undead or not', (_l, b) => {
    for (const traits of [['undead'], ['humanoid']]) {
      expect(damageLinesFor(R(b), { system: { traits: { value: traits } } })).toEqual([{ formula: b.formula, type: b.type }]);
    }
  });
  it.each(BATCH.map((b) => [`${b.name} [${b.hash}]`, b]))('%s: matches its own item; a changed text or a different name matches no row', (_l, b) => {
    const item = clone(TEXT(b));
    expect(basicBurstEntryFor(item, TABLE)).toBe(R(b));
    const changed = clone(item);
    changed.system.description.value = changed.system.description.value.replace(`dc:${b.dc}`, `dc:${b.dc + 1}`);
    expect(changed.system.description.value).not.toBe(item.system.description.value);
    expect(basicBurstEntryFor(changed, TABLE)).toBeNull();
    expect(basicBurstEntryFor({ ...item, name: `${b.name}!` }, TABLE)).toBeNull();
  });
  it('each slice item is the live pack item (same text), and the pack text carries options:area-damage', () => {
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    for (const b of BATCH) {
      const actor = JSON.parse(readFileSync(`${check.packsDir}/${b.pack}`, 'utf8'));
      const real = actor.items.find((i) => i.name === b.name && descriptionHash(i.system.description.value) === b.hash);
      expect(real, `${b.name} in ${b.pack}`).toBeTruthy();
      expect(real.system.description.value).toBe(TEXT(b).system.description.value);
      expect(real.system.actions.value).toBe(b.actions);
      expect([...real.system.description.value.matchAll(/@Damage\[[^\]]*\]*\|options:area-damage\]/g)]).toHaveLength(1);
    }
  });
});

describe('validateBasicBurstTable (#3481)', () => {
  const good = () => clone(row('Sacred Salvo'));
  const run = (mut) => { const r = good(); mut(r); return validateBasicBurstTable({ entries: [r] }); };
  it('keeps a good row', () => {
    expect(validateBasicBurstTable({ entries: [good()] })).toEqual({ entries: [good()], problems: [] });
  });
  it('a burst with no unconditional entry is dropped with a problem', () => {
    const out = run((r) => { r.burst = [{ feet: 5, whenSegmentsAtMost: 2 }]; });
    expect(out.entries).toEqual([]);
    expect(out.problems.join('\n')).toMatch(/exactly one unconditional entry/);
  });
  it('two unconditional entries, a repeated whenSegmentsAtMost, or a bad number is dropped', () => {
    expect(run((r) => { r.burst = [{ feet: 5 }, { feet: 10 }]; }).entries).toEqual([]);
    expect(run((r) => { r.burst = [{ feet: 5, whenSegmentsAtMost: 2 }, { feet: 6, whenSegmentsAtMost: 2 }, { feet: 10 }]; }).problems.join()).toMatch(/duplicate whenSegmentsAtMost/);
    expect(run((r) => { r.burst = [{ feet: 0 }]; }).entries).toEqual([]);
    expect(run((r) => { r.burst = []; }).entries).toEqual([]);
    expect(run((r) => { r.burst[0].whenSegmentsAtMost = 1.5; }).entries).toEqual([]);
  });
  it('a second damage line no trait limits is valid (#3651); a trait-limited first line or an empty onlyTraits is dropped', () => {
    expect(run((r) => { delete r.damage[1].onlyTraits; }).problems).toEqual([]); // #3651: a second line may hit every target
    expect(run((r) => { r.damage[0].onlyTraits = ['undead']; }).problems.join()).toMatch(/damage\[0\] may not be trait-limited/);
    expect(run((r) => { r.damage[1].onlyTraits = []; }).entries).toEqual([]);
  });
  it('a bad save, DC, hash, range, formula, type, unknown field, or an empty damage list is dropped', () => {
    for (const mut of [
      (r) => { r.save.type = 'dex'; }, (r) => { r.save.dc = 0; }, (r) => { r.descriptionHash = 'xyz'; }, (r) => { r.rangeFeet = -5; },
      (r) => { r.damage[0].formula = '3d6[fire]'; }, (r) => { r.damage[0].type = ''; }, (r) => { r.extra = 1; }, (r) => { r.damage = []; }, (r) => { r.name = ''; },
    ]) expect(run(mut).entries).toEqual([]);
  });
  it('a duplicate name and hash is dropped; a non-object table or row is reported', () => {
    const out = validateBasicBurstTable({ entries: [good(), good()] });
    expect(out.entries).toHaveLength(1);
    expect(out.problems.join()).toMatch(/duplicate name and descriptionHash/);
    expect(validateBasicBurstTable(null).problems).toHaveLength(1);
    expect(validateBasicBurstTable({ entries: [null] }).entries).toEqual([]);
  });
});

describe('burstFeetFor: the burst shrinks with the troop (#3481)', () => {
  const salvo = () => row('Sacred Salvo');
  it('10 at 3 or 4 segments, 5 at 2 or fewer', () => {
    expect([4, 3].map((n) => burstFeetFor(salvo(), n))).toEqual([10, 10]);
    expect([2, 1].map((n) => burstFeetFor(salvo(), n))).toEqual([5, 5]);
  });
  it('an unreadable segment count (null, undefined, NaN: a non-troop) is the larger burst', () => {
    expect([null, undefined, Number.NaN].map((n) => burstFeetFor(salvo(), n))).toEqual([10, 10, 10]);
  });
  it('several conditional entries: the smallest feet that applies', () => {
    const r = { burst: [{ feet: 20 }, { feet: 10, whenSegmentsAtMost: 3 }, { feet: 5, whenSegmentsAtMost: 2 }] };
    expect([4, 3, 2].map((n) => burstFeetFor(r, n))).toEqual([20, 10, 5]);
  });
  it('a row with no shrink is the same at every segment count', () => {
    expect([null, 4, 2].map((n) => burstFeetFor(row('Trash the Place'), n))).toEqual([20, 20, 20]);
  });
});

describe('damageLinesFor: a trait-limited line hits only a creature with the trait (#3481)', () => {
  const actor = (traits) => ({ system: { traits: { value: traits } } });
  it('an undead target (live Array) takes both lines, a living target only the first', () => {
    expect(damageLinesFor(row('Sacred Salvo'), actor(['undead', 'mindless']))).toEqual([{ formula: '3d6', type: 'bludgeoning' }, { formula: '1d6', type: 'vitality' }]);
    expect(damageLinesFor(row('Sacred Salvo'), actor(['humanoid', 'orc']))).toEqual([{ formula: '3d6', type: 'bludgeoning' }]);
  });
  it('reads a Set, a missing or throwing traits list and a null actor as no traits', () => {
    expect(damageLinesFor(row('Sacred Salvo'), actor(new Set(['undead'])))).toHaveLength(2);
    expect(damageLinesFor(row('Sacred Salvo'), {})).toHaveLength(1);
    expect(damageLinesFor(row('Sacred Salvo'), null)).toHaveLength(1);
    expect(damageLinesFor(row('Sacred Salvo'), { system: { get traits() { throw new Error('boom'); } } })).toHaveLength(1);
  });
  it('returns copies without onlyTraits, and a single-line row is unaffected by traits', () => {
    const lines = damageLinesFor(row('Sacred Salvo'), actor(['undead']));
    expect(lines[1]).not.toHaveProperty('onlyTraits');
    lines[0].formula = '99d6';
    expect(row('Sacred Salvo').damage[0].formula).toBe('3d6');
    expect(damageLinesFor(row('Sling Barrage'), actor(['undead']))).toEqual([{ formula: '3d6', type: 'bludgeoning' }]);
  });
  it('matches any one of several onlyTraits', () => {
    const r = { damage: [{ formula: '1d6', type: 'fire' }, { formula: '1d6', type: 'vitality', onlyTraits: ['undead', 'fiend'] }] };
    expect(damageLinesFor(r, actor(['fiend']))).toHaveLength(2);
    expect(damageLinesFor(r, actor(['fey']))).toHaveLength(1);
  });
});

describe('the loader and the test seam (#3481)', () => {
  afterEach(() => { setBasicBurstTable(null); vi.restoreAllMocks(); delete globalThis.fetch; });
  it('loads and validates the shipped file once, from the module data path', async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => RAW }));
    expect(getBasicBurstTable()).toEqual([]);
    const first = await loadBasicBurstTable();
    expect(first).toHaveLength(101); // #3729: Tine and Tide; #3726: the two Pistol Salvo rows; #3718: Take Root; #3647 + #3648 + #3649 + #3650 + #3653 + #3651 + #3652: + the 14 rider rows and the 13 squares rows
    expect(globalThis.fetch).toHaveBeenCalledWith('modules/pf2e-dungeon-crawl/data/npc-basic-burst-saves.json');
    expect(await loadBasicBurstTable()).toBe(first);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(getBasicBurstTable()).toBe(first);
  });
  it('a failed load logs, yields no rows and is not cached', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 404 }));
    expect(await loadBasicBurstTable()).toEqual([]);
    expect(err).toHaveBeenCalled();
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => RAW }));
    expect(await loadBasicBurstTable()).toHaveLength(101); // #3729: Tine and Tide; #3718: Take Root; #3726: the two Pistol Salvo rows
  });
  it('a bad row in the file is skipped with a logged problem, the rest still load', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bad = { ...RAW, entries: [{ ...RAW.entries[0], burst: [{ feet: 5, whenSegmentsAtMost: 2 }] }, RAW.entries[1]] };
    globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => bad }));
    expect((await loadBasicBurstTable()).map((r) => r.name)).toEqual(['Sling Barrage']);
    expect(err.mock.calls.flat().join()).toMatch(/skipping basic-burst table/);
  });
  it('setBasicBurstTable replaces the cache', () => {
    setBasicBurstTable(TABLE);
    expect(getBasicBurstTable()).toBe(TABLE);
    expect(basicBurstEntryFor(SALVO())).toBe(row('Sacred Salvo'));
  });
});
