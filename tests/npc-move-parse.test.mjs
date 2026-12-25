// tests/npc-move-parse.test.mjs
import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { descriptionHash } from '../scripts/npc-prose-table.mjs';
import { parseMovementAbility, npcMoveBudget, describeNpcMove, parsePathDamage, affectedCreaturesAlongPath, scorePathHits } from '../scripts/npc-move-parse.mjs';

// #932: every description below is real, unedited compendium text (pf2e
// 8.5.0 source data), read from the coverage slice fixture.
const { entries } = JSON.parse(
  readFileSync(new URL('./fixtures/npc-move-ability-slice.json', import.meta.url), 'utf8'),
);
const item = (actor, name) => {
  const entry = entries.find((e) => e.actor === actor && e.name === name);
  if (!entry) throw new Error(`fixture has no ${actor}: ${name}`);
  return entry.item;
};
const parse = (actor, name) => parseMovementAbility(item(actor, name));

describe('parseMovementAbility (#932)', () => {
  it('Gallop: two Strides, each with a +10-foot circumstance bonus', () => {
    const d = parse('Riding Horse', 'Gallop');
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({
      kind: 'move', modes: ['land'], speedFactor: 1, repeat: 2, bonusFeet: 10, bonusType: 'circumstance',
      strike: null, suppressReactions: false, straightLine: false,
    });
  });

  it("the pegasus' Gallop: two move actions, each a Stride or a Fly, +20 feet", () => {
    expect(parse('Pegasus', 'Gallop').plan).toMatchObject({ modes: ['land', 'fly'], repeat: 2, bonusFeet: 20 });
  });

  it('Speed Surge: Strides or Flies twice, keeping its structured frequency', () => {
    const d = parse('Flame Drake', 'Speed Surge');
    expect(d.plan).toMatchObject({ kind: 'move', modes: ['land', 'fly'], repeat: 2, bonusFeet: 0 });
    expect(d.frequency).toMatchObject({ max: 3, per: 'day' });
    expect(parse('Sea Drake', 'Speed Surge').plan.modes).toEqual(['land', 'fly', 'swim']);
  });

  it("Swift Leap: a jump of half the creature's Speed that triggers no reactions", () => {
    expect(parse('Ghoul', 'Swift Leap').plan).toMatchObject({
      kind: 'move', modes: ['land'], speedFactor: 0.5, repeat: 1, jump: true, suppressReactions: true, strike: null,
    });
  });

  it('Swoop: a Fly with one Strike at any point during the movement, limb alternatives kept', () => {
    expect(parse('Giant Dragonfly', 'Swoop').plan).toMatchObject({
      modes: ['fly'], strike: { limbs: ['mandible'], timing: 'any' },
    });
    expect(parse('Quetzalcoatlus', 'Swoop').plan.strike.limbs).toEqual(['beak', 'talon']);
  });

  it('Eagle Dive: double fly Speed in a straight line, then a talon Strike; the descent is only a note', () => {
    expect(parse('Giant Eagle', 'Eagle Dive').plan).toMatchObject({
      modes: ['fly'], speedFactor: 2, straightLine: true, elevationNote: 'descending at least 10 feet',
      strike: { limbs: ['talon'], timing: 'end' },
    });
  });

  it('Rush: a Stride with a +10-foot bonus (separate sentence) and a Strike at the end', () => {
    expect(parse('Cave Bear', 'Rush').plan).toMatchObject({
      modes: ['land'], repeat: 1, bonusFeet: 10, strike: { limbs: [], timing: 'end' },
    });
  });

  it("Sudden Charge's conditional Strike sentence is a Strike at the end of the movement", () => {
    expect(parse('Kishi', 'Sudden Charge').plan).toMatchObject({
      repeat: 2, strike: { limbs: [], timing: 'end' },
    });
  });

  it("Phase Jump: a teleport; the airborne/falling clause changes nothing (no elevation)", () => {
    const d = parse('Phase Dragon (Young)', 'Phase Jump');
    expect(d.plan).toEqual({ kind: 'teleport', teleportFeet: 60, suppressReactions: false });
    expect(d.frequency).toMatchObject({ max: 1, per: 'round' });
  });

  it('Jaunt: a teleport to a location it can see, with its recharge formula', () => {
    const d = parse('Poracha', 'Jaunt');
    expect(d.plan.teleportFeet).toBe(40);
    expect(d.rechargeFormula).toBe('1d4');
  });

  it('Reposition: "teleports into an unoccupied space it can see within 50 feet"', () => {
    expect(parse('Amalgamite', 'Reposition').plan).toMatchObject({ kind: 'teleport', teleportFeet: 50 });
  });

  it('Pounce: a Strike at the end of the move, plus the hidden-until-after-the-Strike rider (#972)', () => {
    for (const actor of ['Leopard', 'Griffon', 'Sphinx', 'Wolverine', 'Elder Sphinx']) {
      expect(parse(actor, 'Pounce').plan).toMatchObject({ kind: 'move', strike: { timing: 'end' }, pounceHidden: true });
    }
  });

  it('does not offer either Breach (no stated jump distance / vertical leap and splash-back)', () => {
    expect(parse('Great White Shark', 'Breach')).toBeNull();
    const simple = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 1 }, description: { value: '<p>The ossuary warden Leaps and makes a Strike at the end of that movement.</p>' } } };
    expect(parseMovementAbility(simple)).toBeNull();
  });

  it('Flying Strafe (two Strikes against different creatures, normal MAP) is offered since #1408', () => {
    expect(parse('Roc', 'Flying Strafe').plan.strideStrikes).toMatchObject({ limb: 'talon', maxStrikes: 2, mapRule: 'normal', perStride: false });
  });

  it('does not offer an ability gated by Requirements (Scamper)', () => {
    expect(parse('Kobold Scout', 'Scamper')).toBeNull();
  });

  it('does not offer Change Shape', () => {
    for (const e of entries.filter((x) => x.name === 'Change Shape')) {
      expect(parseMovementAbility(e.item)).toBeNull();
    }
  });

  it('never reads a second action as the subject ("Raises a Shield and Strides twice")', () => {
    const shielded = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value: '<p>The dwarf warrior Raises a Shield and Strides twice.</p>' } } };
    expect(parseMovementAbility(shielded)).toBeNull();
  });

  it('ignores reactions and unbounded free actions', () => {
    const reaction = { ...item('Ghoul', 'Swift Leap'), system: { ...item('Ghoul', 'Swift Leap').system, actionType: { value: 'reaction' } } };
    expect(parseMovementAbility(reaction)).toBeNull();
    const free = { ...item('Ghoul', 'Swift Leap'), system: { ...item('Ghoul', 'Swift Leap').system, actionType: { value: 'free' }, frequency: null } };
    expect(parseMovementAbility(free)).toBeNull();
  });

  it('never throws on malformed input', () => {
    for (const bad of [null, {}, { system: {} }, { system: { description: {} } }, { system: { description: { value: 42 } } }]) {
      expect(() => parseMovementAbility(bad)).not.toThrow();
      expect(parseMovementAbility(bad)).toBeNull();
    }
  });
});

describe('npcMoveBudget (#932)', () => {
  it('applies a Speed bonus to each separate move and floors each move to squares', () => {
    const gallop = parse('Riding Horse', 'Gallop').plan;
    // (40 + 10) ft = 10 squares per Stride, twice.
    expect(npcMoveBudget(gallop, { land: 40 }, 5)).toEqual({ mode: 'land', squares: 20, feet: 100 });
  });

  it('halves the Speed for Swift Leap (25 ft -> 12.5 ft -> 2 squares)', () => {
    expect(npcMoveBudget(parse('Ghoul', 'Swift Leap').plan, { land: 25 }, 5)).toMatchObject({ squares: 2 });
  });

  it('uses the best usable Speed among the modes, and none when the mover has none of them', () => {
    const surge = parse('Flame Drake', 'Speed Surge').plan;
    expect(npcMoveBudget(surge, { land: 25, fly: 100 }, 5)).toMatchObject({ mode: 'fly', squares: 40 });
    const swoop = parse('Giant Dragonfly', 'Swoop').plan;
    expect(npcMoveBudget(swoop, { land: 20 }, 5)).toBeNull();
  });

  it('doubles for "up to double its fly Speed"', () => {
    expect(npcMoveBudget(parse('Giant Eagle', 'Eagle Dive').plan, { land: 10, fly: 60 }, 5)).toMatchObject({ mode: 'fly', squares: 24 });
  });

  it('returns null for a teleport', () => {
    expect(npcMoveBudget(parse('Poracha', 'Jaunt').plan, { land: 30 }, 5)).toBeNull();
  });
});

describe('describeNpcMove (#932)', () => {
  it('describes a move without the prose', () => {
    const gallop = parse('Riding Horse', 'Gallop').plan;
    expect(describeNpcMove(gallop, { mode: 'land', feet: 100, posture: 'approach', targetName: 'Goblin' }))
      .toBe('Stride twice, 100 ft in all toward Goblin; can trigger reactions');
    expect(describeNpcMove(parse('Ghoul', 'Swift Leap').plan, { mode: 'land', feet: 10, posture: 'retreat', targetName: 'Fighter' }))
      .toBe('Leap, 10 ft in all away from Fighter; no reactions');
  });

  it('describes a reposition for a chain plan (#1564)', () => {
    const dance = parseMovementAbility({
      name: 'Dance of Burning War', type: 'action',
      system: { actionType: { value: 'action' }, actions: { value: 3 }, traits: { value: [] }, frequency: { value: 1, max: 1, per: 'PT1M' },
        description: { value: "<p><strong>Frequency</strong> once per minute</p>\n<hr />\n<p><strong>Effect</strong> The oni's heat becomes overwhelming, causing them to breathe out superheated ash and dance across the battlefield. The caldera oni Strides, then makes a melee Strike. If the Strike hits, the oni can Stride again and Strike again, repeating this until they have either missed with a Strike or made three Strikes total.</p>\n<p>The oni then finishes the dance by calling down volcanic lightning through the cloud of ash. Each creature hit by a Strike during the dance takes @Damage[3d6[fire],3d6[electricity]]{3d6 fire damage and 3d6 electricity damage} with a @Check[reflex|dc:34|basic] save.</p>" } },
    }).plan;
    expect(describeNpcMove(dance, { posture: 'reposition', targetName: 'Valeros' })).toContain('circles Valeros');
    expect(describeNpcMove(dance, { posture: 'approach', targetName: 'Valeros' })).toContain('toward Valeros');
    const swings = parseMovementAbility(JSON.parse(readFileSync(new URL('./fixtures/npc-move-multi-strike-8.7.2.json', import.meta.url), 'utf8')).entries.find((e) => e.name === 'Lumbering Swings').item).plan;
    expect(describeNpcMove(swings, { mode: 'land', feet: 30, posture: 'reposition', targetName: 'Valeros' })).toContain('circles Valeros');
  });

  it('describes a teleport and a move-plus-Strike', () => {
    expect(describeNpcMove(parse('Poracha', 'Jaunt').plan, { posture: 'next-to', targetName: 'Cleric' }))
      .toBe('teleport up to 40 ft, next to Cleric; no reactions');
    expect(describeNpcMove(parse('Giant Eagle', 'Eagle Dive').plan, { mode: 'fly', feet: 120, posture: 'approach', targetName: 'Rogue' }))
      .toBe('Fly, 120 ft in all, straight line toward Rogue, then talon Strike; can trigger reactions');
  });
});

describe('movement trailing effects (#1038)', () => {
  it("Impaling Charge (Narwhal): Swims twice + tusk Strike, extra 1d10 from 20 ft straight-line, grab until its next turn", () => {
    const d = parse('Narwhal', 'Impaling Charge');
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({
      repeat: 2, modes: ['swim'], strike: { limbs: ['tusk'], timing: 'end' },
      charge: { minFeet: 20, measure: 'straightLine', attackBonus: null, damageOverride: null, extraDamage: { formula: '1d10', type: null } },
      grabOnHit: { escapeDc: 20, untilNextTurn: true },
    });
  });

  it('the grab sentence needs a Strike to ride on, and the no-extension sentence needs a grab', () => {
    const wrap = (desc) => ({ type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value: desc } } });
    const grab = "<p>A target damaged by Impaling Charge is Grabbed until the start of the narwhal's next turn unless it Escapes before then (DC 20).</p>";
    expect(parseMovementAbility(wrap('<p>The narwhal Swims twice.</p>' + grab))).toBeNull();
    expect(parseMovementAbility(wrap("<p>The narwhal Swims twice and makes a tusk Strike.</p><p>The narwhal can't Grapple to extend the duration of this grab.</p>"))).toBeNull();
  });

  it("describes the extra damage and the grab for the model", () => {
    const text = describeNpcMove(parse('Narwhal', 'Impaling Charge').plan, { mode: 'swim', feet: 60, posture: 'approach', targetName: 'Rogue' });
    expect(text).toContain('+1d10 damage if it moves 20+ ft');
    expect(text).toContain('grabs the target on a hit until its next turn (Escape DC 20)');
  });

  it('Skittering Assault (Gogiteth): three Strides, a leg Strike per Stride at distinct creatures, a critical failure ends it', () => {
    const d = parse('Gogiteth', 'Skittering Assault');
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({ kind: 'move', modes: ['land'], repeat: 3, strike: null, strideStrikes: { limb: 'leg', endsOnCritFailure: true } });
    expect(describeNpcMove(d.plan, { mode: 'land', feet: 120, posture: 'approach', targetName: 'Rogue' }))
      .toContain('up to one leg Strike per Stride, each at a different creature, MAP applied only after all of them; a critical failure ends it');
  });

  it('the Skittering Assault follow-up sentence is not accepted without its Stride-Strike sentence', () => {
    const wrap = (desc) => ({ type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value: desc } } });
    expect(parseMovementAbility(wrap('<p>The gogiteth Strides three times. If any of the Strikes result in a critical failure, Skittering Assault ends.</p>'))).toBeNull();
  });

  it("Predatory Grab (Jungle Drake) is a Grab variant, not a movement ability: never offered by this parser", () => {
    const predatory = {
      type: 'action',
      system: { actionType: { value: 'action' }, actions: { value: 1 }, description: { value:
        "<p>As Grab, but the jungle drake's Grab doesn't end if they move away. Instead, they carry the @UUID[Compendium.pf2e.conditionitems.Item.Grabbed] creature with them. A jungle drake can't Fly while grabbing a creature unless that creature can also Fly.</p>\n<hr />\n<p>@Localize[PF2E.NPC.Abilities.Glossary.Grab]</p>" } },
    };
    expect(parseMovementAbility(predatory)).toBeNull();
  });

  it('other real Impaling Charge texts stay unoffered (Requirements gate)', () => {
    for (const actor of ['Horned Dragon (Adult)', 'Horned Dragon (Young)']) expect(parse(actor, 'Impaling Charge')).toBeNull();
  });
});

describe('movement riders (#972)', () => {
  it('Boar Charge: +2 attack bonus when the path walked is 20+ feet', () => {
    expect(parse('Boar', 'Boar Charge').plan).toMatchObject({
      repeat: 2, strike: { timing: 'end' },
      charge: { minFeet: 20, measure: 'pathLength', attackBonus: 2, damageOverride: null },
    });
    expect(parse('Wereboar', 'Boar Charge').plan.charge).toMatchObject({ attackBonus: 2, measure: 'pathLength' });
  });

  it('"away from / from its starting position" is a straight-line measure', () => {
    expect(parse('Giant Monitor Lizard', 'Lurching Charge').plan.charge)
      .toEqual({ minFeet: 20, measure: 'straightLine', attackBonus: 2, damageOverride: null });
  });

  it('Powerful Charge: a damage override, with the Strike\'s own damage type when none is stated', () => {
    expect(parse('Gorgon', 'Powerful Charge').plan.charge)
      .toEqual({ minFeet: 20, measure: 'straightLine', attackBonus: null, damageOverride: { formula: '3d12+12', type: null } });
    expect(parse('Great Cyclops', 'Powerful Charge').plan.charge.damageOverride.formula).toBe('3d10+20');
    expect(parse('Minotaur Hunter', 'Powerful Charge').plan.charge.damageOverride.formula).toBe('2d8+10');
  });

  it('reads a typed @Damage override', () => {
    const it = {
      type: 'action',
      system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value:
        '<p>The beast Strides twice, then makes a horn Strike. As long as the beast moved at least 20 feet, the Strike\'s damage increases to @Damage[(3d8+6)[piercing]] damage.</p>' } },
    };
    expect(parseMovementAbility(it).plan.charge.damageOverride).toEqual({ formula: '3d8+6', type: 'piercing' });
  });

  it('(#1345: Rhinoceros and Daeodon are now offered; an unmodeled sentence still is not)', () => {
    expect(parse('Rhinoceros', 'Rhinoceros Charge')).not.toBeNull();
    expect(parse('Daeodon', 'Daeodon Charge')).not.toBeNull();
  });

  const strikeMove = (extra) => ({
    type: 'action',
    system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value:
      `<p>The warden Strides and then makes a shield Strike. ${extra}</p>` } },
  });

  it('push on a hit, and an automatic push (still on a hit)', () => {
    expect(parseMovementAbility(strikeMove('If the attack hits, the target is pushed 10 feet.')).plan.pushOnHit)
      .toEqual({ feet: 10, automatic: false });
    expect(parseMovementAbility(strikeMove('If the strike hits, the warden automatically pushes the target 10 feet.')).plan.pushOnHit)
      .toEqual({ feet: 10, automatic: true });
  });

  it('a Strike rider without a Strike to ride on is not offered', () => {
    const noStrike = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 1 }, description: { value:
      '<p>The warden Strides. If the attack hits, the target is pushed 10 feet.</p>' } } };
    expect(parseMovementAbility(noStrike)).toBeNull();
  });

  it('Intimidating Display: the adjacency, save and immunity sentences become one post-move save', () => {
    const d = parse('Giant Frilled Lizard', 'Intimidating Display');
    expect(d.plan).toMatchObject({ kind: 'move', strike: null });
    expect(d.plan.postMoveSave).toMatchObject({
      save: 'will', dc: 21, immuneSeconds: 60, mode: 'auto',
      degrees: {
        failure: { conditions: [{ slug: 'frightened', value: 2 }] },
        criticalFailure: { conditions: [{ slug: 'frightened', value: 3 }] },
      },
    });
  });

  it('a decoy trailing immunity sentence without the adjacency group is not swallowed', () => {
    const decoy = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 1 }, description: { value:
      '<p>The lizard Strides. The creature is then temporarily immune to Intimidating Display for 1 minute.</p>' } } };
    expect(parseMovementAbility(decoy)).toBeNull();
  });

  it('a save group whose outcome the save parser cannot apply is not offered', () => {
    const odd = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value:
      '<p>The lizard Strides. If it ends that Stride adjacent to at least one other creature, it hisses. Each adjacent creature must succeed at a @Check[will|dc:21] save or be teleported to the moon.</p>' } } };
    expect(parseMovementAbility(odd)).toBeNull();
  });

  it('the multi-Strike deferred MAP rule is offered since #1408 (deferred from #972)', () => {
    expect(parse('Akhana', 'Flying Fists').plan.strideStrikes).toMatchObject({ maxStrikes: 4, mapRule: 'deferredIncrease' });
    expect(parse('Kokogiak', 'Mauling Rush').plan.strideStrikes).toMatchObject({ maxStrikes: 4, mapRule: 'deferredIncrease' });
  });
});

describe('describeNpcMove riders (#972)', () => {
  it('names each rider for the model', () => {
    expect(describeNpcMove(parse('Boar', 'Boar Charge').plan, { mode: 'land', feet: 50, posture: 'approach', targetName: 'Rogue' }))
      .toBe('Stride twice, 50 ft in all toward Rogue, then tusk Strike; can trigger reactions; +2 to hit if it moves 20+ ft');
    expect(describeNpcMove(parse('Griffon', 'Pounce').plan, { mode: 'land', feet: 25, posture: 'approach', targetName: 'Rogue' }))
      .toContain('stays hidden until the Strike');
    expect(describeNpcMove(parse('Giant Frilled Lizard', 'Intimidating Display').plan, { mode: 'land', feet: 25, posture: 'approach', targetName: 'Rogue' }))
      .toContain('will DC 21 save for adjacent creatures at the end');
  });
});

// #1037: path-damage movement. Descriptions are real, unedited compendium
// text (pf2e 8.5.0, pathfinder-monster-core).
const FLAMING_STRAFE =
  '<p>The phoenix blazes with superheated flame and Flies up to their Speed. They deal @Damage[6d6[fire]] damage to each creature within 20 feet of each square they move through (@Check[reflex|dc:37|basic] save).</p>';
const SPINE_RAKE =
  '<p>The sea serpent extends the spines along its back and Swims or Strides. Each creature the serpent is adjacent to at any point during its movement takes @Damage[(4d6+8)[slashing]] damage (@Check[reflex|dc:32|basic] save).</p>';
const DANCE_OF_BURNING_WAR =
  '<p><strong>Frequency</strong> once per minute</p>\n<hr />\n<p><strong>Effect</strong> The oni\'s heat becomes overwhelming, causing them to breathe out superheated ash and dance across the battlefield. The caldera oni Strides, then makes a melee Strike. If the Strike hits, the oni can Stride again and Strike again, repeating this until they have either missed with a Strike or made three Strikes total.</p>\n<p>The oni then finishes the dance by calling down volcanic lightning through the cloud of ash. Each creature hit by a Strike during the dance takes @Damage[3d6[fire],3d6[electricity]]{3d6 fire damage and 3d6 electricity damage} with a @Check[reflex|dc:34|basic] save.</p>';
const pathItem = (name, description, actions) => ({
  name, type: 'action',
  system: { actionType: { value: 'action' }, actions: { value: actions }, traits: { value: [] }, frequency: null, description: { value: description } },
});

describe('the @Damage options tail is accepted by the move grammar (#3636)', () => {
  const plan = (html) => parseMovementAbility(pathItem('Flaming Strafe', html, 1))?.plan;
  it('Flaming Strafe with `|options:area-damage` on the @Damage parses to the same plan as without the tail', () => {
    const tailed = FLAMING_STRAFE.replace('@Damage[6d6[fire]]', '@Damage[6d6[fire]|options:area-damage]');
    expect(tailed).not.toBe(FLAMING_STRAFE);
    expect(plan(tailed)).toEqual(plan(FLAMING_STRAFE));
    expect(plan(tailed)).toMatchObject({ pathDamage: { formula: '6d6', type: 'fire' } });
  });
  it('the parenthesised single term takes the tail too (Spine Rake)', () => {
    const tailed = SPINE_RAKE.replace('@Damage[(4d6+8)[slashing]]', '@Damage[(4d6+8)[slashing]|options:area-damage]');
    expect(parseMovementAbility(pathItem('Spine Rake', tailed, 2)).plan).toEqual(parseMovementAbility(pathItem('Spine Rake', SPINE_RAKE, 2)).plan);
  });
  it('a malformed tail leaves the ability unparsed', () => {
    for (const tail of ['|options:', '|options:a|options:b', '|options:a|x', '|options:A B']) {
      expect(plan(FLAMING_STRAFE.replace('@Damage[6d6[fire]]', `@Damage[6d6[fire]${tail}]`)), tail).toBeUndefined();
    }
  });
  it('the multi-part Dance of Burning War damage takes the tail; a malformed one fails closed', () => {
    const tailed = DANCE_OF_BURNING_WAR.replace('@Damage[3d6[fire],3d6[electricity]]', '@Damage[3d6[fire],3d6[electricity]|options:area-damage]');
    expect(tailed).not.toBe(DANCE_OF_BURNING_WAR);
    expect(parseMovementAbility(pathItem('Dance of Burning War', tailed, 1))).toEqual(parseMovementAbility(pathItem('Dance of Burning War', DANCE_OF_BURNING_WAR, 1)));
    expect(parseMovementAbility(pathItem('Dance of Burning War', DANCE_OF_BURNING_WAR.replace('[electricity]]', '[electricity]|options:]'), 1))).toBeNull();
  });
});

describe('parsePathDamage / fixtures (#1037)', () => {
  it('Flaming Strafe: Fly up to Speed, 6d6 fire within 20 ft of each square, basic Reflex DC 37', () => {
    const d = parseMovementAbility(pathItem('Flaming Strafe', FLAMING_STRAFE, 1));
    expect(d.cost).toBe(1);
    expect(d.plan).toMatchObject({
      kind: 'move', modes: ['fly'], speedFactor: 1, repeat: 1, strike: null,
      pathDamage: { feet: 20, save: 'reflex', dc: 37, formula: '6d6', type: 'fire' },
    });
  });

  it('Spine Rake: Swim or Stride, 4d6+8 slashing to every creature it is adjacent to, basic Reflex DC 32', () => {
    const d = parseMovementAbility(pathItem('Spine Rake', SPINE_RAKE, 2));
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({
      kind: 'move', modes: ['swim', 'land'], strike: null,
      pathDamage: { feet: 'adjacent', save: 'reflex', dc: 32, formula: '4d6+8', type: 'slashing' },
    });
  });

  it('Dance of Burning War is a Stride/Strike chain, not path damage', () => {
    expect(parsePathDamage('Each creature hit by a Strike during the dance takes 3d6 fire with a @Check[reflex|dc:34|basic] save.')).toBeNull();
    const d = parseMovementAbility(pathItem('Dance of Burning War', DANCE_OF_BURNING_WAR, 3));
    expect(d).toMatchObject({ cost: 3, rechargeFormula: null, mode: 'auto' });
    expect(d.plan).toMatchObject({
      kind: 'move', modes: ['land'], speedFactor: 1, repeat: 1, fixedFeet: null, bonusFeet: 0, straightLine: false,
      strike: null, suppressReactions: false, strideStrikes: null, pathDamage: null, postMoveSave: null, charge: null,
      strideStrikeChain: { maxStrikes: 3, damage: [{ formula: '3d6', type: 'fire' }, { formula: '3d6', type: 'electricity' }], save: 'reflex', dc: 34 },
    });
  });

  it('Dance recognizer is all-or-nothing', () => {
    const dance = (fn) => parseMovementAbility(pathItem('Dance of Burning War', fn(DANCE_OF_BURNING_WAR), 3));
    expect(dance((t) => t.replace(' or made three Strikes total', ''))).toBeNull();
    expect(dance((t) => t.replace('|basic]', ']'))).toBeNull();
    expect(dance((t) => t.replace('Strikes total.', 'Strikes total. It also explodes.'))).toBeNull();
  });

  it('a two-part @Damage on a path-damage ability still parses to null', () => {
    const text = SPINE_RAKE.replace('@Damage[(4d6+8)[slashing]]', '@Damage[3d6[fire],3d6[electricity]]');
    expect(parseMovementAbility(pathItem('Spine Rake', text, 2))).toBeNull();
  });

  it('describes the Dance chain', () => {
    const plan = parseMovementAbility(pathItem('Dance of Burning War', DANCE_OF_BURNING_WAR, 3)).plan;
    expect(describeNpcMove(plan, { mode: 'land', feet: 40, posture: 'approach', targetName: 'Rogue' }))
      .toBe('Stride and Strike up to 3 times toward Rogue, ending on a miss; 3d6 fire + 3d6 electricity to each creature hit (basic Reflex DC 34)');
  });

  it('rejects a non-basic save, a missing save and an unrecognized shape', () => {
    expect(parsePathDamage('They deal 6d6 fire damage to each creature within 20 feet of each square they move through (@Check[reflex|dc:37] save).')).toBeNull();
    expect(parsePathDamage('They deal 6d6 fire damage to each creature within 20 feet of each square they move through.')).toBeNull();
    expect(parsePathDamage('They deal 6d6 fire damage to each creature they pass.')).toBeNull();
    expect(parseMovementAbility(pathItem('Odd', FLAMING_STRAFE.replace('save).', 'save) and explode.'), 1))).toBeNull();
  });

  it('describes the rider for the model', () => {
    const plan = parseMovementAbility(pathItem('Flaming Strafe', FLAMING_STRAFE, 1)).plan;
    expect(describeNpcMove(plan, { mode: 'fly', feet: 60, posture: 'approach', targetName: 'Rogue' }))
      .toContain('6d6 fire to every creature within 20 ft of its path (basic reflex DC 37)');
  });
});

function pathCombatant(id, x, y, extra = {}) {
  return { id, token: { x, y, width: 1, height: 1 }, ...extra };
}

describe('affectedCreaturesAlongPath (#1037)', () => {
  const gridSize = 100;
  const gridDistanceFt = 5;
  const line = (n) => Array.from({ length: n }, (_, i) => ({ gx: i, gy: 0 }));

  it('affects a creature within range of any one square along the path, exactly once', () => {
    const mover = pathCombatant('mover', 0, 0);
    const bystander = pathCombatant('b1', 400, 0);
    const result = affectedCreaturesAlongPath({ combatants: [mover, bystander] }, mover, line(5), { feet: 20, gridSize, gridDistanceFt });
    expect(result.map((c) => c.id)).toEqual(['b1']);
  });

  it('affects a creature only once even when in range of several squares', () => {
    const mover = pathCombatant('mover', 0, 0);
    const bystander = pathCombatant('b1', 200, 0);
    expect(affectedCreaturesAlongPath({ combatants: [mover, bystander] }, mover, line(5), { feet: 20, gridSize, gridDistanceFt })).toHaveLength(1);
  });

  it('affects a creature in range early in the path even though the mover ends far away', () => {
    const mover = pathCombatant('mover', 0, 0);
    const behind = pathCombatant('b1', 0, 100);
    const far = pathCombatant('b2', 0, 1500);
    const result = affectedCreaturesAlongPath({ combatants: [mover, behind, far] }, mover, line(12), { feet: 20, gridSize, gridDistanceFt });
    expect(result.map((c) => c.id)).toEqual(['b1']);
  });

  it('never includes the mover itself or a defeated creature', () => {
    const mover = pathCombatant('mover', 0, 0);
    const dead = pathCombatant('d1', 100, 0, { isDefeated: true });
    expect(affectedCreaturesAlongPath({ combatants: [mover, dead] }, mover, [{ gx: 0, gy: 0 }], { feet: 20, gridSize, gridDistanceFt })).toHaveLength(0);
  });

  it('"adjacent" is one square (diagonals included), not a feet radius', () => {
    const mover = pathCombatant('mover', 0, 0);
    const adjacentOne = pathCombatant('a1', 100, 0);
    const diagonal = pathCombatant('a3', 100, 100);
    const twoSquaresAway = pathCombatant('a2', 200, 0);
    const result = affectedCreaturesAlongPath({ combatants: [mover, adjacentOne, twoSquaresAway, diagonal] }, mover, [{ gx: 0, gy: 0 }], { feet: 'adjacent', gridSize, gridDistanceFt });
    expect(result.map((c) => c.id).sort()).toEqual(['a1', 'a3']);
  });

  it('measures feet by PF2e diagonals (every second diagonal counts double)', () => {
    const mover = pathCombatant('mover', 0, 0);
    const fourDiagonal = pathCombatant('d4', 400, 400); // 4 diagonal squares = 30 ft
    const path = [{ gx: 0, gy: 0 }];
    expect(affectedCreaturesAlongPath({ combatants: [mover, fourDiagonal] }, mover, path, { feet: 20, gridSize, gridDistanceFt })).toHaveLength(0);
    expect(affectedCreaturesAlongPath({ combatants: [mover, fourDiagonal] }, mover, path, { feet: 30, gridSize, gridDistanceFt })).toHaveLength(1);
  });

  it('returns [] for an empty or malformed path, never throwing', () => {
    const mover = pathCombatant('mover', 0, 0);
    const near = pathCombatant('b1', 100, 0);
    const combat = { combatants: [mover, near] };
    expect(affectedCreaturesAlongPath(combat, mover, [], { feet: 20, gridSize, gridDistanceFt })).toEqual([]);
    expect(affectedCreaturesAlongPath(combat, mover, null, { feet: 20, gridSize, gridDistanceFt })).toEqual([]);
    expect(affectedCreaturesAlongPath(combat, mover, [null, { gx: 'a' }], { feet: 20, gridSize, gridDistanceFt })).toEqual([]);
  });
});

describe('movement rider variants (#1345)', () => {
  // The fixture still records these as not-offered until Task 2 flips them,
  // so read the item text directly.
  it('parses "on a hit" extra damage (Unicorn)', () => {
    expect(parse('Unicorn', 'Powerful Charge').plan.charge).toEqual({
      minFeet: 20, measure: 'pathLength', attackBonus: null, damageOverride: null, extraDamage: { formula: '2d6', type: null },
    });
  });

  it('parses "on a hit" extra damage with a type (Sabosan)', () => {
    const plan = parse('Sabosan', 'Powerful Charge').plan;
    expect(plan.charge.extraDamage).toEqual({ formula: '1d6', type: 'slashing' });
    expect(plan.modes).toContain('fly');
  });

  it('parses a Strike damage bonus (Massive Rush)', () => {
    const plan = parse('Skeletal Hulk', 'Massive Rush').plan;
    expect(plan.strikeDamageBonus).toEqual({ amount: 4, type: 'circumstance' });
    expect(plan.pushOnHit).toEqual({ feet: 10, automatic: true });
    expect(plan.charge).toBeNull();
  });

  it('parses a post-hit save with shove (Rhinoceros, Woolly Rhinoceros)', () => {
    const plan = parse('Rhinoceros', 'Rhinoceros Charge').plan;
    expect(plan.postHitSave).toEqual({ save: 'reflex', dc: 21, maxSize: 'med', shoveFeet: 5, conditions: [{ slug: 'prone' }], when: 'hit' });
    expect(plan.charge.damageOverride).toEqual({ formula: '3d8+6', type: 'piercing' });
    expect(parse('Woolly Rhinoceros', 'Rhinoceros Charge').plan.postHitSave.dc).toBe(24);
  });

  it('parses a post-hit save without shove (Daeodon)', () => {
    const plan = parse('Daeodon', 'Daeodon Charge').plan;
    expect(plan.postHitSave).toEqual({ save: 'reflex', dc: 19, maxSize: 'med', shoveFeet: null, conditions: [{ slug: 'prone' }], when: 'hit' });
    expect(plan.charge.attackBonus).toBe(2);
  });

  it('rejects a post-hit save with no Strike', () => {
    const saveSentence = 'A Medium or smaller creature struck by this attack must succeed at a @Check[reflex|dc:19] save or be knocked @UUID[Compendium.pf2e.conditionitems.Item.Prone] by the force of the blow.';
    const it2 = { type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: `<p>The daeodon Strides twice. ${saveSentence}</p>` } } };
    expect(parseMovementAbility(it2)).toBeNull();
  });

  it('still rejects an unrecognized trailing sentence', () => {
    const base = item('Rhinoceros', 'Rhinoceros Charge');
    const withExtra = structuredClone(base);
    withExtra.system.description.value = withExtra.system.description.value.replace('</p>', ' It also sings.</p>');
    expect(parseMovementAbility(withExtra)).toBeNull();
  });

  it('describeNpcMove mentions the new riders', () => {
    expect(describeNpcMove(parse('Skeletal Hulk', 'Massive Rush').plan)).toContain('+4 damage');
    const text = describeNpcMove(parse('Rhinoceros', 'Rhinoceros Charge').plan);
    expect(text).toContain('Reflex DC 21');
    expect(text).toContain('Prone');
  });
});

describe('scorePathHits / hit counts in summaries (#1388)', () => {
  const strafe = () => parseMovementAbility(pathItem('Flaming Strafe', FLAMING_STRAFE, 1)).plan;
  const opts = { mode: 'fly', feet: 60, posture: 'approach', targetName: 'Goblin' };
  it('counts enemies and treats everyone else as allies', () => {
    const list = [{ hostile: true }, { hostile: true }, { hostile: false }, { hostile: false, neutral: true }];
    expect(scorePathHits(list, (c) => c.hostile)).toEqual({ enemies: 2, allies: 2 });
    expect(scorePathHits([], () => true)).toEqual({ enemies: 0, allies: 0 });
  });
  it('appends the advisory counts after the save rider', () => {
    const t = (hits) => describeNpcMove(strafe(), { ...opts, hits });
    expect(t({ enemies: 3, allies: 1 })).toContain('(basic reflex DC 37); ≈3 enemies, 1 ally');
    expect(t({ enemies: 1, allies: 2 })).toContain('≈1 enemy, 2 allies');
    expect(t({ enemies: 0, allies: 0 })).toMatch(/≈no enemies$/);
    expect(t({ enemies: 0, allies: 2 })).toContain('≈no enemies, 2 allies');
  });
  it('leaves text unchanged without hits or for non-path-damage plans', () => {
    expect(describeNpcMove(strafe(), opts)).not.toContain('≈');
    const gallop = parse('Riding Horse', 'Gallop').plan;
    const base = { mode: 'land', feet: 100, posture: 'approach', targetName: 'Goblin' };
    expect(describeNpcMove(gallop, { ...base, hits: { enemies: 2, allies: 0 } })).toBe(describeNpcMove(gallop, base));
  });
});

// #1408: Stride / Fly / Climb with up to N Strikes at any point during the
// movement, each against a different target. Every item below is the real,
// unedited pf2e 8.7.2 system item (tests/fixtures/npc-move-multi-strike-8.7.2.json).
describe('move with up to N Strikes (#1408)', () => {
  const { entries: realEntries } = JSON.parse(
    readFileSync(new URL('./fixtures/npc-move-multi-strike-8.7.2.json', import.meta.url), 'utf8'),
  );
  const real = (actor, name) => {
    const entry = realEntries.find((e) => e.actor === actor && e.name === name);
    if (!entry) throw new Error(`8.7.2 fixture has no ${actor}: ${name}`);
    return entry.item;
  };
  const strikes = (actor, name) => parseMovementAbility(real(actor, name))?.plan;
  const reword = (actor, name, fn) => {
    const base = real(actor, name);
    return { ...base, system: { ...base.system, description: { value: fn(base.system.description.value) } } };
  };

  // [actor, ability, plan fields, strideStrikes fields]
  const OFFERED = [
    ['Akhana', 'Flying Fists', { modes: ['fly'], repeat: 1 }, { limb: 'fist', maxStrikes: 4, mapRule: 'deferredIncrease', perStride: false, endsOnCritFailure: false }],
    ['Kokogiak', 'Mauling Rush', { modes: ['land'], repeat: 1 }, { limb: 'claw', maxStrikes: 4, mapRule: 'deferredIncrease', perStride: false }],
    ['Frostripper', 'Mauling Rush', { modes: ['land'] }, { limb: 'claw', maxStrikes: 4, mapRule: 'deferredIncrease' }],
    ['Roc', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal', perStride: false }],
    ['Frost Roc', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal' }],
    ['Dread Roc', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal' }],
    ['Griffon', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal' }],
    ['Hippogriff', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal' }],
    ['Shantak', 'Flying Strafe', { modes: ['fly'] }, { limb: 'claw', maxStrikes: 2, mapRule: 'normal' }],
    ['Elder Shantak', 'Flying Strafe', { modes: ['fly'] }, { limb: 'claw', maxStrikes: 2, mapRule: 'normal' }],
    ['Painted Griffon', 'Flying Strafe', { modes: ['fly'] }, { limb: 'talon', maxStrikes: 2, mapRule: 'normal' }],
  ];
  OFFERED.push(
    ['Bhanyada Behemoth', 'Lumbering Swings', { modes: ['land'] }, { limb: 'fist', maxStrikes: 4, mapRule: 'normal' }],
    ['Daemonic Rumormonger', 'Whirling Slashes', { modes: ['land'] }, { limb: 'claw', maxStrikes: 3, mapRule: 'normal', perStride: false }],
    ['Vault Keeper', 'Slashing Surge', { modes: ['land', 'climb'] }, { limb: 'claw', maxStrikes: 2, mapRule: 'deferredIncrease' }],
    ['Orc Rampager', 'Rampaging Strikes', { modes: ['land'] }, { limb: null, maxStrikes: 2, mapRule: 'deferredIncrease' }],
    ['Dream Builder', 'Tear Them Down!', { modes: ['land', 'fly'] }, { limb: 'chisel', maxStrikes: 4, mapRule: 'deferredIncrease' }],
    ['Sprilbrahn', 'Reap the Treacherous', { modes: ['fly'] }, { limb: 'feywrath blade', maxStrikes: 2, mapRule: 'normal' }],
    ['Avarek', 'Rolling Assault', { modes: ['land'], repeat: 2 }, { limb: 'spine', maxStrikes: 2, mapRule: 'deferredIncrease', perStride: false }],
    // #1958 (owner decisions on #1408): no MAP sentence means the normal penalty; no different-target sentence means the same creature may be hit twice.
    ['Kongamato', 'Flying Strafe', { modes: ['fly'] }, { limb: 'wing', maxStrikes: 2, mapRule: 'normal', perStride: false }],
    ['Tamikan', 'Flying Strafe', { modes: ['fly'] }, { limb: 'wing', maxStrikes: 2, mapRule: 'normal', perStride: false }],
    ['Alicorn', 'Aerial Attack', { modes: ['fly'] }, { limb: 'wing', maxStrikes: 2, mapRule: 'deferredIncrease', perStride: false, allowRepeatTarget: true }],
  );

  it.each(OFFERED)('%s: %s is offered with the right shape', (actor, name, plan, strideStrikes) => {
    const d = parseMovementAbility(real(actor, name));
    expect(d, `${actor}: ${name} should parse`).not.toBeNull();
    expect(d.plan).toMatchObject({ kind: 'move', strike: null, pathDamage: null, postMoveSave: null, ...plan });
    expect(d.plan.strideStrikes).toMatchObject({ endsOnCritFailure: false, ...strideStrikes });
  });

  it('Skittering Assault keeps its behavior and gains the per-Stride shape', () => {
    for (const actor of ['Gogiteth', 'Mythic Gogiteth']) {
      expect(strikes(actor, 'Skittering Assault')).toMatchObject({
        repeat: 3, strike: null,
        strideStrikes: { limb: 'leg', maxStrikes: null, mapRule: 'deferredIncrease', perStride: true, endsOnCritFailure: true },
      });
    }
  });

  // Real abilities that must stay unoffered, with why.
  const NOT_OFFERED = [
    ['Behir', 'Claw Storm', 'extra damage, air-walking, half-speed no-reaction and drift riders'],
    ['Salaisa Malthulas', 'Storm of Blades', 'a half-speed no-reactions sentence'],
    ['Golden Erinys Novitiate Circle', 'Storm of Blades', 'an area-damage ability'],
    ["Golarion's Finest (Mingyu)", 'Flying Kicks', 'an unnamed limb and a Stunned rider'],
    ['Spite-Screamer', 'Cleaving Rush', 'no different-target requirement, no MAP sentence'],
    ['Taljjae (The Wanderer)', 'Circling the Kingdom', 'no different-target requirement'],
    ['Grogrisant', 'Dual Pounce', 'two Strikes at the same creature at the end of the movement'],
    ['Daemonic Rumormonger', 'Opportune Dodge', 'a reaction'],
    ['Barrage Archdragon', 'Unstoppable Onslaught', 'extra damage and resistance riders'],
    ['Troll King', 'Unstoppable Charge', 'a Strike at the end as well'],
    ['Poludnica', 'Harvest Dance', 'a critical-hit rider'],
  ];
  it.each(NOT_OFFERED)('%s: %s stays unoffered (%s)', (actor, name) => {
    expect(parseMovementAbility(real(actor, name))).toBeNull();
  });

  it('every distinct plain-shape sentence set is offered: 15 abilities on 34 creatures (#1898: Heads Will Roll! on its 6, Flying Leap, Rocketing Strafe, Darting Flurry)', () => {
    const offered = realEntries.filter((e) => parseMovementAbility(e.item)?.plan?.strideStrikes && !parseMovementAbility(e.item).plan.strideStrikes.perStride);
    expect([...new Set(offered.map((e) => e.name))].sort()).toEqual([
      'Aerial Attack', 'Darting Flurry', 'Flying Fists', 'Flying Leap', 'Flying Strafe', 'Heads Will Roll!', 'Lumbering Swings', 'Mauling Rush', 'Rampaging Strikes',
      'Reap the Treacherous', 'Rocketing Strafe', 'Rolling Assault', 'Slashing Surge', 'Tear Them Down!', 'Whirling Slashes',
    ]);
    expect(new Set(offered.map((e) => e.actor)).size).toBe(34);
  });

  describe('all-or-nothing (#972)', () => {
    it('an unknown multiple-attack-penalty sentence leaves the ability unoffered', () => {
      expect(strikes('Kokogiak', 'Mauling Rush')).toBeTruthy();
      const odd = reword('Kokogiak', 'Mauling Rush', (h) => h.replace(/These attacks count[^<]*/, 'These attacks are also strange.'));
      expect(parseMovementAbility(odd)).toBeNull();
    });
    it('a Strikes sentence with no multiple-attack-penalty sentence takes the normal penalty (#1958, owner decision)', () => {
      expect(strikes('Roc', 'Flying Strafe')).toBeTruthy();
      const bare = parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace(/ Each attack takes the normal multiple attack penalty\./, '')));
      expect(bare.plan.strideStrikes).toMatchObject({ mapRule: 'normal', maxStrikes: 2 });
    });
    it('two multiple-attack-penalty sentences are rejected', () => {
      expect(strikes('Roc', 'Flying Strafe')).toBeTruthy();
      expect(parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace(/<\/p>/, ' The attacks take the normal multiple attack penalty.</p>')))).toBeNull();
    });
    it('the limb must be named', () => {
      expect(strikes('Kokogiak', 'Mauling Rush')).toBeTruthy();
      expect(parseMovementAbility(reword('Kokogiak', 'Mauling Rush', (h) => h.replace('four claw Strikes', 'four Strikes')))).toBeNull();
      expect(parseMovementAbility(reword('Kokogiak', 'Mauling Rush', (h) => h.replace('four claw Strikes', 'four ranged Strikes')))).toBeNull();
    });
    it('with an explicit penalty sentence but no different-target sentence the same creature may be struck again (#1958)', () => {
      const roc = parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace(/ Each Strike must target a different creature\./, '')));
      expect(roc.plan.strideStrikes).toMatchObject({ mapRule: 'normal', allowRepeatTarget: true });
      const akhana = parseMovementAbility(reword('Akhana', 'Flying Fists', (h) => h.replace(' against different targets', '')));
      expect(akhana.plan.strideStrikes).toMatchObject({ mapRule: 'deferredIncrease', allowRepeatTarget: true });
      expect(strikes('Roc', 'Flying Strafe').strideStrikes.allowRepeatTarget).toBeUndefined();
    });
    it('neither a different-target nor a penalty sentence stays unoffered (Cleaving Rush)', () => {
      expect(parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace(/ Each Strike must target a different creature\./, '').replace(/ Each attack takes the normal multiple attack penalty\./, '')))).toBeNull();
    });
    it('an extra unrecognized sentence leaves the ability unoffered', () => {
      expect(strikes('Roc', 'Flying Strafe')).toBeTruthy();
      expect(parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace(/<\/p>/, ' It then becomes @UUID[Compendium.pf2e.conditionitems.Item.dfCMdR4wnpbYNTix]{Stunned 1}.</p>')))).toBeNull();
    });
    it('Swim, Burrow and Leap movements are not part of this shape', () => {
      expect(strikes('Roc', 'Flying Strafe')).toBeTruthy();
      expect(parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace('Flies up to its Speed', 'Swims up to its Speed')))).toBeNull();
      expect(parseMovementAbility(reword('Roc', 'Flying Strafe', (h) => h.replace('Flies up to its Speed', 'Burrows up to its Speed')))).toBeNull();
    });
    it('a flavor lead-in is tolerated only when it carries no mechanic', () => {
      expect(strikes('Avarek', 'Rolling Assault')).toBeTruthy();
      const hidden = reword('Avarek', 'Rolling Assault', (h) => h.replace('impaling enemies with its spines.', 'and becomes Concealed for 1 round.'));
      expect(parseMovementAbility(hidden)).toBeNull();
    });
    it('a Stride-Strike follow-up (critical failure ends it) still needs the Strikes sentence', () => {
      const wrap = (desc) => ({ type: 'action', system: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value: desc } } });
      expect(parseMovementAbility(wrap('<p>The roc Flies up to its Speed. If any of the Strikes result in a critical failure, Flying Strafe ends.</p>'))).toBeNull();
    });
  });

  describe('summary text', () => {
    const opts = { mode: 'fly', feet: 60, posture: 'approach', targetName: 'Rogue' };
    it('a deferred-MAP move says the penalty rises after all of them', () => {
      const text = describeNpcMove(strikes('Akhana', 'Flying Fists'), opts);
      expect(text).toContain('Fly and Strike up to 4 targets with fist');
      expect(text).toContain('MAP rises after all of them');
    });
    it('a normal-MAP move says normal MAP', () => {
      const text = describeNpcMove(strikes('Roc', 'Flying Strafe'), opts);
      expect(text).toContain('Fly and Strike up to 2 targets with talon');
      expect(text).toContain('normal MAP');
      expect(text).not.toContain('rises after all of them');
    });
    it('Rolling Assault keeps its two-Stride count and an unnamed limb reads as a melee Strike', () => {
      expect(describeNpcMove(strikes('Avarek', 'Rolling Assault'), { ...opts, mode: 'land' })).toContain('Stride twice and Strike up to 2 targets with spine');
      expect(describeNpcMove(strikes('Orc Rampager', 'Rampaging Strikes'), { ...opts, mode: 'land' })).toContain('Strike up to 2 targets with melee');
    });
    it('Skittering Assault keeps its per-Stride summary', () => {
      expect(describeNpcMove(strikes('Gogiteth', 'Skittering Assault'), { ...opts, mode: 'land' }))
        .toContain('up to one leg Strike per Stride, each at a different creature, MAP applied only after all of them; a critical failure ends it');
    });
  });
});

// #1898: the move-plus-multi-Strike riders. Every item is the real, unedited pf2e 8.7.2 item
// (tests/fixtures/npc-move-multi-strike-8.7.2.json); an entry parses only when its text hash is reviewed.
describe('move-plus-multi-Strike riders (#1898)', () => {
  const { entries: riderEntries } = JSON.parse(
    readFileSync(new URL('./fixtures/npc-move-multi-strike-8.7.2.json', import.meta.url), 'utf8'),
  );
  const real = (actor, name) => {
    const entry = riderEntries.find((e) => e.actor === actor && e.name === name);
    if (!entry) throw new Error(`8.7.2 fixture has no ${actor}: ${name}`);
    return entry.item;
  };
  const reword = (actor, name, fn) => {
    const base = real(actor, name);
    return { ...base, system: { ...base.system, description: { value: fn(base.system.description.value) } } };
  };

  describe('Heads Will Roll!', () => {
    const HWR = ['Vorpal Archdragon', 'Vorpal Archdragon (Spellcaster)', 'Vorpal Dragon (Adult)', 'Vorpal Dragon (Adult, Spellcaster)', 'Vorpal Dragon (Ancient)', 'Vorpal Dragon (Ancient, Spellcaster)'];
    it.each(HWR)('%s: the real item is two Flies with two chin blade Strikes at different creatures and a deferred MAP', (actor) => {
      const item = real(actor, 'Heads Will Roll!');
      const d = parseMovementAbility(item);
      expect(d, `${actor} should parse`).not.toBeNull();
      expect(d.cost).toBe(2);
      expect(d.frequency).toEqual({ max: 1, per: 'PT1M' });
      expect(d.plan).toMatchObject({
        kind: 'move', modes: ['fly'], repeat: 2, strike: null, pathDamage: null, postMoveSave: null,
        strideStrikes: { limb: 'chin blade', maxStrikes: 2, mapRule: 'deferredIncrease', perStride: false, endsOnCritFailure: false },
      });
      expect(d.plan.strideStrikes.allowRepeatTarget).toBeUndefined();
    });
    it('a one-word change to the text turns it off', () => {
      expect(parseMovementAbility(real('Vorpal Dragon (Adult)', 'Heads Will Roll!'))).not.toBeNull();
      expect(parseMovementAbility(reword('Vorpal Dragon (Adult)', 'Heads Will Roll!', (h) => h.replace('up to two chin blade', 'up to three chin blade')))).toBeNull();
      expect(parseMovementAbility(reword('Vorpal Dragon (Adult)', 'Heads Will Roll!', (h) => h.replace('each against a different creature', 'each against any creature')))).toBeNull();
    });
    it('the reviewed hash gates the sentences: the same sentences in an unreviewed text are not parsed', () => {
      const other = reword('Vorpal Dragon (Adult)', 'Heads Will Roll!', (h) => h.replace('swoops across', 'glides across'));
      expect(parseMovementAbility(other)).toBeNull();
    });
    it('a different action count than the reviewed one turns it off', () => {
      const item = real('Vorpal Dragon (Adult)', 'Heads Will Roll!');
      expect(parseMovementAbility({ ...item, system: { ...item.system, actions: { value: 3 } } })).toBeNull();
    });
  });

  describe('bonusDamage riders: Flying Leap and Rocketing Strafe', () => {
    it("the Wereant Disciple's Flying Leap: two Strikes at different targets, 2d6 precision when above, Hidden kept, deferred MAP, once per round", () => {
      const d = parseMovementAbility(real('Wereant Disciple', 'Flying Leap'));
      expect(d, 'Flying Leap should parse').not.toBeNull();
      expect(d.cost).toBe(1);
      // once per round is a one-round recharge here (a spent use count would never be restored).
      expect(d.frequency).toBeNull();
      expect(d.rechargeFormula).toBe('1');
      expect(d.plan).toMatchObject({
        kind: 'move', modes: ['fly'], repeat: 1, strike: null, pounceHidden: true,
        strideStrikes: { limb: null, maxStrikes: 2, mapRule: 'deferredIncrease', perStride: false, bonusDamage: { dice: '2d6', precision: true, whenAbove: true } },
      });
      expect(d.plan.strideStrikes.allowRepeatTarget).toBeUndefined();
    });
    it("the Rocketeer's Rocketing Strafe: two melee Strikes at different creatures, +2d6 on each, the normal MAP; the slide-pistol alternative rides along as `pistolOption` (#2317)", () => {
      const d = parseMovementAbility(real('Rocketeer', 'Rocketing Strafe'));
      expect(d, 'Rocketing Strafe should parse').not.toBeNull();
      expect(d.cost).toBe(2);
      expect(d.plan).toMatchObject({
        kind: 'move', modes: ['fly'], repeat: 1, strike: null, pounceHidden: false,
        strideStrikes: { limb: null, maxStrikes: 2, mapRule: 'normal', perStride: false, bonusDamage: { dice: '2d6', precision: false, whenAbove: false } },
      });
      expect(d.plan.strideStrikes.allowRepeatTarget).toBeUndefined();
    });
    it("#2317: the Rocketeer's text also yields the slide-pistol option: one ranged Strike, +2d6, the normal MAP", () => {
      const raw = real('Rocketeer', 'Rocketing Strafe');
      expect(descriptionHash(raw.system.description.value)).toBe('0087e3f9ef1c19');
      const ss = parseMovementAbility(raw).plan.strideStrikes;
      expect(ss.pistolOption).toEqual({ limb: 'slide pistol', maxStrikes: 1, mapRule: 'normal', bonusDamage: { dice: '2d6', precision: false, whenAbove: false }, ranged: true });
    });
    it("#2317: only Rocketing Strafe carries a pistolOption; a changed pistol sentence turns the entry off", () => {
      for (const [actor, name] of [['Wereant Disciple', 'Flying Leap'], ['The Rabbit Prince', 'Darting Flurry']]) {
        expect(parseMovementAbility(real(actor, name)).plan.strideStrikes.pistolOption).toBeUndefined();
      }
      const changed = reword('Rocketeer', 'Rocketing Strafe', (h) => h.replace('make one slide pistol Strike', 'make two slide pistol Strikes'));
      expect(parseMovementAbility(changed)).toBeNull();
    });
    it("the Desmohund's Flying Leap (a different ability with the same name) never parses", () => {
      expect(parseMovementAbility(real('Desmohund', 'Flying Leap'))).toBeNull();
    });
    it.each([
      ['Wereant Disciple', 'Flying Leap', '2d6 precision', '3d6 precision'],
      ['Wereant Disciple', 'Flying Leap', 'if the disciple is above the target', 'if the disciple is below the target'],
      ['Wereant Disciple', 'Flying Leap', 'remain hidden until after', 'remain hidden until before'],
      ['Rocketeer', 'Rocketing Strafe', 'additional 2d6 damage', 'additional 3d6 damage'],
      ['Rocketeer', 'Rocketing Strafe', 'takes the normal multiple attack penalty', 'takes no multiple attack penalty'],
    ])('%s %s: a changed text (%s -> %s) turns it off', (actor, name, from, to) => {
      expect(parseMovementAbility(real(actor, name))).not.toBeNull();
      const changed = reword(actor, name, (h) => h.replace(from, to));
      expect(changed.system.description.value).not.toBe(real(actor, name).system.description.value);
      expect(parseMovementAbility(changed)).toBeNull();
    });
    it('a wrong action count turns the reviewed text off', () => {
      const item = real('Rocketeer', 'Rocketing Strafe');
      expect(parseMovementAbility({ ...item, system: { ...item.system, actions: { value: 3 } } })).toBeNull();
    });
    it("the hidden clause with 'Strikes' (plural) on an unreviewed text is not accepted", () => {
      const roc = reword('Roc', 'Flying Strafe', (h) => h.replace(/<\/p>/, ' If the roc began this action Hidden, it remains hidden until after this ability\'s Strikes.</p>'));
      expect(parseMovementAbility(roc)).toBeNull();
    });
    it("#2317: describeNpcMove names the pistol option as one Strike with the slide pistol", () => {
      const roc = parseMovementAbility(real('Rocketeer', 'Rocketing Strafe'));
      const pistol = { ...roc.plan, strideStrikes: { ...roc.plan.strideStrikes, ...roc.plan.strideStrikes.pistolOption, perStride: false, endsOnCritFailure: false } };
      const text = describeNpcMove(pistol, { mode: 'fly', feet: 30, posture: 'approach', targetName: 'Rogue', variant: 'pistol' });
      expect(text).toContain('one slide pistol Strike');
      expect(text).not.toContain('up to 1');
      expect(text).toContain('+2d6 damage on each Strike');
    });
    it('describeNpcMove says what the bonus is', () => {
      const leap = parseMovementAbility(real('Wereant Disciple', 'Flying Leap')).plan;
      expect(describeNpcMove(leap, { mode: 'fly', feet: 30, posture: 'approach', targetName: 'Rogue' })).toContain('+2d6 precision damage when above the target');
      const strafe = parseMovementAbility(real('Rocketeer', 'Rocketing Strafe')).plan;
      expect(describeNpcMove(strafe, { mode: 'fly', feet: 30, posture: 'approach', targetName: 'Rogue' })).toContain('+2d6 damage on each Strike');
    });
  });

  describe('Darting Flurry: two named Strikes', () => {
    it("the Rabbit Prince's item is a Stride with a blade of the Rabbit Prince Strike and a harrow card Strike, MAP rising only after both", () => {
      const d = parseMovementAbility(real('The Rabbit Prince', 'Darting Flurry'));
      expect(d, 'Darting Flurry should parse').not.toBeNull();
      expect(d.cost).toBe(2);
      expect(d.plan).toMatchObject({
        kind: 'move', modes: ['land'], repeat: 1, strike: null, pounceHidden: false,
        strideStrikes: { strikes: ['blade of the Rabbit Prince', 'harrow card'], maxStrikes: 2, mapRule: 'deferredIncrease', perStride: false, endsOnCritFailure: false },
      });
      expect(d.plan.strideStrikes.limb ?? null).toBeNull();
      expect(d.plan.strideStrikes.allowRepeatTarget).toBe(true); // #3056: the text never requires different creatures
    });
    it.each([
      ['harrow card</em> Strike', 'harrow card</em> Strike and a third <em>card</em> Strike'],
      ['increases only after both attacks', 'increases after each attack'],
      ['at any point during the Stride', 'at the end of the Stride'],
      ['Strides', 'Flies'],
    ])('a changed text (%s -> %s) turns it off', (from, to) => {
      expect(parseMovementAbility(real('The Rabbit Prince', 'Darting Flurry'))).not.toBeNull();
      const changed = reword('The Rabbit Prince', 'Darting Flurry', (h) => h.replace(from, to));
      expect(changed.system.description.value).not.toBe(real('The Rabbit Prince', 'Darting Flurry').system.description.value);
      expect(parseMovementAbility(changed)).toBeNull();
    });
    it('names a plain Stride-and-Strike text that is not the reviewed one: not parsed (a hash-gated step)', () => {
      const other = reword('The Rabbit Prince', 'Darting Flurry', (h) => h.replace('The Rabbit Prince Strides', 'The Rabbit Prince quickly Strides'));
      expect(parseMovementAbility(other)).toBeNull();
    });
    it('describeNpcMove names both Strikes', () => {
      const plan = parseMovementAbility(real('The Rabbit Prince', 'Darting Flurry')).plan;
      const text = describeNpcMove(plan, { mode: 'land', feet: 25, posture: 'approach', targetName: 'Rogue' });
      expect(text).toContain('Strike up to 2 targets with blade of the Rabbit Prince, then harrow card');
      expect(text).toContain('MAP rises after all of them');
    });
  });
});

// #2379 Task 5: Ramming Speed (four hashes) and Thundering Charge (two), the generalised post-hit save. Real pf2e 8.7.2 item text from the
// Strike-with-a-save slice.
const sliceStrike = JSON.parse(readFileSync(new URL('./fixtures/npc-strike-save-slice.json', import.meta.url), 'utf8')).entries;
const real = (actor, name) => sliceStrike.find((e) => e.actor === actor && e.name === name).item;

describe('the generalised post-hit save (#2379)', () => {
  it.each([
    ['Weak Bottlenose Dolphin', 14], ['Bottlenose Dolphin', 16], ['Whalesteed', 16], ['Demonbred Bottlenose Dolphin', 17],
  ])("Ramming Speed (%s): Swims twice, a snout Strike with +1 circumstance after 20 feet, Large or smaller save Fortitude %i or Slowed 1 for 1 round", (actor, dc) => {
    const d = parseMovementAbility(real(actor, 'Ramming Speed'));
    expect(d).not.toBeNull();
    expect(d.cost).toBe(2);
    expect(d.plan).toMatchObject({ kind: 'move', modes: ['swim'], repeat: 2, strike: { limbs: ['snout'] } });
    expect(d.plan.charge).toMatchObject({ minFeet: 20, attackBonus: 1 });
    expect(d.plan.postHitSave).toEqual({ save: 'fortitude', dc, maxSize: 'lg', shoveFeet: null, conditions: [{ slug: 'slowed', value: 1, durationSeconds: 6 }], when: 'hit' });
  });
  it.each([['Moose', 18], ['Weremoose', 17]])("Thundering Charge (%s): Strides twice, an antler Strike, a Medium or smaller creature DAMAGED by it saves Fortitude %i or is Stunned 1", (actor, dc) => {
    const d = parseMovementAbility(real(actor, 'Thundering Charge'));
    expect(d).not.toBeNull();
    expect(d.plan).toMatchObject({ kind: 'move', modes: ['land'], repeat: 2, strike: { limbs: ['antler'] }, charge: null });
    expect(d.plan.postHitSave).toEqual({ save: 'fortitude', dc, maxSize: 'med', shoveFeet: null, conditions: [{ slug: 'stunned', value: 1 }], when: 'damaged' });
  });
  it('the three Daeodon Charge texts keep their DC, size and Prone, now with when: hit', () => {
    for (const [actor, dc] of [['Daeodon', 19], ['Empowered Daeodon', 22], ['Kayajima Daeodon', 21]]) {
      expect(parseMovementAbility(real(actor, 'Daeodon Charge')).plan.postHitSave).toEqual({ save: 'reflex', dc, maxSize: 'med', shoveFeet: null, conditions: [{ slug: 'prone' }], when: 'hit' });
    }
  });
  it('a changed or extra sentence still rejects the ability', () => {
    const base = structuredClone(real('Moose', 'Thundering Charge'));
    base.system.description.value = base.system.description.value.replace('</p>', ' It also sings.</p>');
    expect(parseMovementAbility(base)).toBeNull();
  });
  it('an unknown condition in the save sentence rejects the ability', () => {
    const base = structuredClone(real('Moose', 'Thundering Charge'));
    base.system.description.value = base.system.description.value.replace(/Stunned 1/, 'Befuddled 1');
    expect(parseMovementAbility(base)).toBeNull();
  });
  it('describeNpcMove names the new rider', () => {
    const d = parseMovementAbility(real('Moose', 'Thundering Charge'));
    expect(describeNpcMove(d.plan, { mode: 'land', feet: 60, posture: 'approach', targetName: 'Rogue' })).toMatch(/Fortitude DC 18.*Stunned 1/);
    const r = parseMovementAbility(real('Bottlenose Dolphin', 'Ramming Speed'));
    expect(describeNpcMove(r.plan, { mode: 'swim', feet: 60, posture: 'approach', targetName: 'Rogue' })).toMatch(/Fortitude DC 16.*Slowed 1/);
  });
});
