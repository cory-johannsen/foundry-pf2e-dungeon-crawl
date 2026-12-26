// tests/audit-basic-burst-saves.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { parseBurstAbility, classify, auditBasicBursts } from '../tools/audit-basic-burst-saves.mjs';
import { checkPf2eDataDir } from '../tools/lib/pf2e-data-dir.mjs';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';

// #3481: the audit that decides which basic-save burst abilities the reviewed table covers fully. The slice holds the real pf2e 8.7.2 items.
const SLICE = JSON.parse(readFileSync(new URL('./fixtures/npc-basic-burst-slice.json', import.meta.url), 'utf8')).entries;
const item = (actor, name) => SLICE.find((e) => e.actor === actor && e.name === name).item;
const html = (actor, name) => item(actor, name).system.description.value;
const verdict = (actor, name) => classify(parseBurstAbility(html(actor, name)));

describe('parseBurstAbility: the covered shapes (#3481)', () => {
  it("Sacred Salvo: range 50, burst 10 shrinking to 5 at 2 segments, Reflex DC 22, 3d6 bludgeoning plus 1d6 vitality to undead", () => {
    const p = parseBurstAbility(html('Orc Skullcrushers', 'Sacred Salvo'));
    expect(p).toMatchObject({
      rangeFeet: 50, burstFeet: 10,
      save: { type: 'reflex', dc: 22 },
      damage: [{ formula: '3d6', type: 'bludgeoning' }, { formula: '1d6', type: 'vitality', onlyTraits: ['undead'] }],
      segmentShrink: { feet: 5, whenSegmentsAtMost: 2 },
      rest: '',
    });
    expect(p.damage[0].onlyTraits).toBeUndefined();
    expect(classify(p)).toEqual({ covered: true, reason: null });
  });
  it('a plain burst (no segments) is covered with no shrink', () => {
    const p = parseBurstAbility(html('Animated Treasure Swarm', 'Trash the Place'));
    expect(p).toMatchObject({ rangeFeet: 100, burstFeet: 20, save: { type: 'reflex', dc: 25 }, damage: [{ formula: '4d6', type: 'bludgeoning' }], segmentShrink: null });
    expect(classify(p).covered).toBe(true);
  });
  it('a flat bonus in the formula reads: (2d12+7)', () => {
    expect(parseBurstAbility(html('Creeping Cone Swarm', 'Jagged Scales')).damage).toEqual([{ formula: '2d12+7', type: 'slashing' }]);
  });
  it('a segment-shrink burst: Sling Barrage 10 shrinking to 5 at 2 segments', () => {
    const p = parseBurstAbility(html('Boggard Scouting Party', 'Sling Barrage'));
    expect(p).toMatchObject({ rangeFeet: 50, burstFeet: 10, segmentShrink: { feet: 5, whenSegmentsAtMost: 2 }, damage: [{ formula: '3d6', type: 'bludgeoning' }] });
    expect(classify(p).covered).toBe(true);
  });
  it('a larger shrink reads its own numbers (15 shrinking to 10)', () => {
    expect(parseBurstAbility(html('Dwarf Longshot Squad', 'Bolts from the Blue'))).toMatchObject({ burstFeet: 15, rangeFeet: 120, segmentShrink: { feet: 10, whenSegmentsAtMost: 2 } });
  });
});

describe('classify: what the table does not cover is not covered, with the reason (#3481)', () => {
  it.each([
    ['Dezullon Thicket', 'Acid Rain', /rider/], // (auditBasicBursts names the reason: tests/npc-basic-burst-riders.test.mjs)
  ])('%s: %s is not covered (%s)', (actor, name, reason) => {
    const v = verdict(actor, name);
    expect(v.covered).toBe(false);
    expect(v.reason).toMatch(reason);
  });
  it('a second damage line that no trait limits is covered now: the lines are one damage application (#3651)', () => {
    const p = parseBurstAbility(html('Orc Skullcrushers', 'Sacred Salvo').replace('damage to undead', 'damage'));
    expect(p.damage).toHaveLength(2);
    expect(classify(p)).toEqual({ covered: true, reason: null });
  });
  const SLING = () => html('Boggard Scouting Party', 'Sling Barrage');
  it('a mechanic in a sentence BEFORE the burst sentence is not flavor; plain flavor before it is', () => {
    expect(classify(parseBurstAbility(SLING().replace('<p>', '<p>Creatures struck are slowed. '))).covered).toBe(false);
    expect(classify(parseBurstAbility(SLING().replace('<p>', '<p>The slingers cheer loudly. '))).covered).toBe(true);
  });
  it('a condition on a failure written inside the burst sentence (inflicts: option, or words before the burst) is not covered', () => {
    expect(classify(parseBurstAbility(SLING().replace('|basic', '|basic|options:area-effect,inflicts:prone'))).covered).toBe(false);
    expect(classify(parseBurstAbility(SLING().replace('This barrage is a', 'This barrage knocks creatures prone in a'))).covered).toBe(false);
  });
  it('the first damage line must not be trait-limited; a persistent or multi-type line is not plain dice', () => {
    expect(classify(parseBurstAbility(html('Orc Skullcrushers', 'Sacred Salvo').replace('damage plus', 'damage to undead plus')))).toEqual({ covered: false, reason: 'the first damage line is trait-limited' });
    expect(classify(parseBurstAbility(SLING().replace('3d6[bludgeoning]', '1d6[persistent]'))).reason).toMatch(/plain dice/);
    expect(classify(parseBurstAbility(SLING().replace('3d6[bludgeoning]', '3d6[bludgeoning,fire]'))).reason).toMatch(/plain dice and one plain type/);
  });
  it('a save with no fixed DC is not covered', () => {
    expect(classify(parseBurstAbility(SLING().replace('dc:21', 'dc:resolve(@actor.level)')))).toEqual({ covered: false, reason: 'the save has no fixed DC' });
  });
  it('text that no longer holds the shape returns null (no burst within N feet, no basic save, no damage)', () => {
    const t = html('Orc Skullcrushers', 'Sacred Salvo');
    expect(parseBurstAbility(t.replace(' within 50 feet', ''))).toBeNull();
    expect(parseBurstAbility(t.replace('|basic', ''))).toBeNull();
    expect(parseBurstAbility('<p>The troop roars.</p>')).toBeNull();
    expect(parseBurstAbility(null)).toBeNull();
    expect(classify(null)).toEqual({ covered: false, reason: 'not a basic-save burst' });
  });
  it('a rider added after the shrink sentence makes a covered text not covered', () => {
    const t = html('Boggard Scouting Party', 'Sling Barrage').replace('</p>', ' Creatures that fail are also off-guard.</p>');
    expect(classify(parseBurstAbility(t)).covered).toBe(false);
  });
});

describe('auditBasicBursts over the real slice (#3481)', () => {
  const actors = [...new Set(SLICE.map((e) => e.actor))].map((name) => ({ name, items: SLICE.filter((e) => e.actor === name).map((e) => e.item) }));
  const rows = auditBasicBursts(actors);
  it('lists every burst ability once, sorted by ability name, with its description hash', () => {
    expect(rows.map((r) => r.ability)).toEqual([...rows.map((r) => r.ability)].sort());
    expect(rows.find((r) => r.ability === 'Sacred Salvo')).toMatchObject({ creature: 'Orc Skullcrushers', covered: true, actions: 2, descriptionHash: descriptionHash(html('Orc Skullcrushers', 'Sacred Salvo')) });
  });
  it('the covered set is exactly the fully modeled texts', () => {
    expect(rows.filter((r) => r.covered).map((r) => r.ability).sort()).toEqual(['Admonishing Hymn', 'Aim as One', 'Aim as One', 'Apocalyptic Roar', 'Arrow Volley', 'Arrow Volley', 'Arrow Volley', 'Arrow Volley', 'Black Water Breath', 'Black Water Breath', 'Black Water Breath', 'Black Water Breath', 'Bolt Barrage', 'Bolt Salvo', 'Bolt Salvo', 'Bolt Salvo', 'Bolt Salvo', 'Bolt Salvo', 'Bolt Salvo', 'Bolts from the Blue', 'Bombing Barrage', 'Bullets from the Blue', 'Cosmic Explosion', 'Crossbow Array', 'Crossbow Salvo', 'Crossbow Volley', 'Crystal Burst', 'Crystal Burst', 'Crystal Burst', 'Divine Lance Fusillade', 'Divine Lance Fusillade', 'Exploding Red Breath', 'Exploding Red Breath', 'Exploding Red Breath', 'Exploding Red Breath', 'Fire Crossbows', 'Fire Crossbows!', 'Fire Crossbows!', 'Fire Crossbows!', 'Fire Longbows!', 'Firecracker Salvo', 'Focused Volley', 'Goblins Burn and Goblins Char!', 'Grem-a-pult', 'Hail of Arrows', 'Hail of Thorns', 'Hurl Axes', 'Hurl Javelins', 'Hurl Javelins', 'Hurl Javelins!', 'Impaling Barrage', 'Iron Rain', 'Jagged Scales', 'Javelin Barrage', 'Javelin Barrage', 'Javelin Barrage', 'Kestros Volley', 'Launch Slings!', 'Longbow Barrage', 'Longbow Volley', 'Missile Volley', 'Mounted Volley', 'Poisoned Bolts', 'Rain of Arrows', 'Rain of Fire', 'Rain of Knives', 'Rain of Ruin', 'Rain of Seeds', 'Rain of Splinters', 'Ready... Fire!', 'Ready... Fire!', 'Reflective Arrows', 'Sacred Salvo', 'Seed Volley', 'Seiya! Soiya!', 'Shard Volley', 'Sharpened Advance', 'Shoot Crossbows!', 'Short Salvo', 'Short Salvo', 'Shortbow Volley', 'Sling Barrage', 'Sling Barrage', 'Snap Shot', 'Spinning Stones', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Steel Lightning Breath', 'Stop Where You Are', 'Storm of Blades', 'Storm of Daggers', 'Storm of Paper', 'Take Root', 'Throw Detritus', 'Trash the Place', 'Tremor', 'Unleash Hell']);
  });
  it('a use frequency the gate enforces (round, day, PT10M, PT1M, PT1H) is not a reason; one it does not enforce still is (#3653)', () => {
    for (const [actor, ability] of [['Merztorlegon', 'Arrow Volley'], ['Fangwood Sentinel Corps', 'Hail of Thorns']]) {
      expect(rows.find((x) => x.creature === actor && x.ability === ability)).toMatchObject({ covered: true, reason: null, frequency: { max: 1, per: 'round' } });
    }
    const covered = (frequency) => {
      const it2 = structuredClone(item('Merztorlegon', 'Arrow Volley'));
      it2.system.frequency = frequency;
      return auditBasicBursts([{ name: 'X', items: [it2] }])[0];
    };
    for (const per of ['round', 'day', 'PT10M', 'PT1M', 'PT1H']) expect(covered({ max: 1, per, value: 1 }).covered, per).toBe(true);
    for (const per of ['turn', 'week', 'PT24H']) expect(covered({ max: 1, per })).toMatchObject({ covered: false, reason: expect.stringMatching(/frequency the gate does not enforce/) });
    expect(covered({ max: 0, per: 'round' }).covered).toBe(false);
  });
  it('the two still-waiting texts report only their remaining blockers, not the frequency (#3653; the other three are modelled by #3797)', () => {
    const waiting = [
      ['Watchmage Squadron', 'Fire Shortbows!', /^damage by actions spent/],
      ['Black Powder Crew', 'Pistol Salvo', /rewrites the target's resistances/],
    ];
    for (const [actor, ability, re] of waiting) {
      const r = rows.find((x) => x.creature === actor && x.ability === ability);
      expect(r, ability).toBeTruthy();
      expect(r.covered, ability).toBe(false);
      expect(r.reason, ability).toMatch(re);
      expect(r.reason, ability).not.toMatch(/use frequency/);
    }
  });
  it('an item that is not a 1-3 action activity is never covered', () => {
    const odd = structuredClone(item('Orc Skullcrushers', 'Sacred Salvo'));
    odd.system.actions.value = null;
    odd.system.actionType.value = 'reaction';
    const [r] = auditBasicBursts([{ name: 'X', items: [odd] }]);
    expect(r).toMatchObject({ covered: false, reason: expect.stringMatching(/action activity/) });
  });
});

describe('the slice is the real pack text (#3481)', () => {
  it('Sacred Salvo in the slice equals the pf2e pack item', () => {
    const check = checkPf2eDataDir();
    if (!check.ok) throw new Error(check.reason);
    const actor = JSON.parse(readFileSync(`${check.packsDir}/pathfinder-npc-core/ancestry-npcs/orc/orc-skullcrushers.json`, 'utf8'));
    const real = actor.items.find((i) => i.name === 'Sacred Salvo');
    expect(item('Orc Skullcrushers', 'Sacred Salvo').system.description.value).toBe(real.system.description.value);
  });
});

describe('the failure riders (#3649)', () => {
  const riders = (actor, name) => parseBurstAbility(html(actor, name)).failureRiders;
  it('reads each covered text to its rider lists', () => {
    expect(riders('Vordine Legion', 'Impaling Barrage')).toEqual({ fail: [{ condition: { slug: 'clumsy', value: 1, untilSourceTurn: true } }], criticalFailure: [{ condition: { slug: 'clumsy', value: 2, untilSourceTurn: true } }] });
    expect(riders('Angelic Chorus', 'Admonishing Hymn')).toEqual({ criticalFailure: [{ condition: { slug: 'deafened', minutes: 1 } }] });
    expect(riders('Dottari Excruciator Division', 'Stop Where You Are')).toEqual({ fail: [{ penalty: { type: 'circumstance', value: -10, selectors: ['all-speeds'], rounds: 1 } }], criticalFailure: [{ condition: { slug: 'immobilized', escapeDc: 25 } }] }); // #3828: the escape DC the text states (`[[/act escape dc=25]]`) rides on the condition
    expect(riders('Underworld Dragon (Young)', 'Exploding Red Breath')).toEqual({ fail: [{ persistent: { formula: '1d6', type: 'fire' } }] });
    const tremor = parseBurstAbility(html('Mountain Guardian', 'Tremor'));
    expect(tremor.failureRiders).toEqual({ criticalFailure: [{ condition: { slug: 'prone' } }] });
    expect(tremor.riders.gmNote).toBe('tremorTerrain');
    for (const [a, n] of [['Vordine Legion', 'Impaling Barrage'], ['Angelic Chorus', 'Admonishing Hymn'], ['Dottari Excruciator Division', 'Stop Where You Are'], ['Underworld Dragon (Young)', 'Exploding Red Breath'], ['Mountain Guardian', 'Tremor']]) expect(verdict(a, n)).toEqual({ covered: true, reason: null });
  });
  it('an inflicts save with NO rider sentence the table reads stays uncovered; one unreadable rider sentence keeps the text uncovered', () => {
    const t = html('Vordine Legion', 'Impaling Barrage');
    expect(classify(parseBurstAbility(t.replace(/ Creatures that fail the saving throw.*?critical failure\)\./, ''))).covered).toBe(false);
    expect(classify(parseBurstAbility(t.replace('{Clumsy 1} until', '{Clumsy 1} and Enfeebled 1 until'))).covered).toBe(false);
  });
  it('Pistol Salvo is uncovered (the three frequency texts are covered since #3797)', () => {
    const SLICE_ACTORS = SLICE.map((e) => ({ name: e.actor, items: [e.item] }));
    const rows = auditBasicBursts(SLICE_ACTORS);
    const r = rows.find((x) => x.ability === 'Pistol Salvo');
    if (r) expect(r.covered).toBe(false);
    for (const n of ['Firecracker Salvo', 'Grem-a-pult', 'Storm of Paper']) expect(rows.find((x) => x.ability === n).covered, n).toBe(true);
  });
});

describe('alternative areas and the bright-light modifier (#3650)', () => {
  it('Rain of Arrows reads as two areas, both reduced by 5 feet at 2 segments', () => {
    const p = parseBurstAbility(html('Archer Regiment', 'Rain of Arrows'));
    expect(p.modes).toEqual([{ rangeFeet: 200, burstFeet: 15, damage: [{ formula: '4d8', type: 'piercing' }] }, { rangeFeet: 100, burstFeet: 10, damage: [{ formula: '6d8', type: 'piercing' }] }]);
    expect(p.save).toEqual({ type: 'reflex', dc: 29 });
    expect(p.segmentShrink).toEqual({ reduceBy: 5, whenSegmentsAtMost: 2 });
    expect(classify(p)).toEqual({ covered: true, reason: null });
  });
  it('Reflective Arrows reads the -1 circumstance bright-light save penalty and the pack effect link', () => {
    const p = parseBurstAbility(html('Qadiran Camel Corps', 'Reflective Arrows'));
    expect(p.riders.saveModifier).toEqual({ value: -1, type: 'circumstance', when: 'targetInBrightLight' });
    expect(p.segmentShrink).toEqual({ feet: 5, whenSegmentsAtMost: 2 });
    expect(classify(p).covered).toBe(true);
    expect(classify(parseBurstAbility(html('Qadiran Camel Corps', 'Reflective Arrows').replace('–1 circumstance', '–1 status'))).covered).toBe(true); // a status penalty is the same shape, its own type
    expect(classify(parseBurstAbility(html('Qadiran Camel Corps', 'Reflective Arrows').replace('bright light', 'moonlight'))).covered).toBe(false);
  });
  it('the three waiting texts are uncovered, each with its own reason', () => {
    const rows = auditBasicBursts(SLICE.map((e) => ({ name: e.actor, items: [e.item] })));
    const why = (n) => rows.find((r) => r.ability === n);
    expect(why('Tine and Tide')).toMatchObject({ covered: false, reason: expect.stringMatching(/Cloak of High Tide/) });
    expect(why('Fire Shortbows!')).toMatchObject({ covered: false, reason: expect.stringMatching(/two damage lines/) });
    expect(why('Windstorm')).toMatchObject({ covered: false, reason: expect.stringMatching(/forced movement/) });
  });
});
