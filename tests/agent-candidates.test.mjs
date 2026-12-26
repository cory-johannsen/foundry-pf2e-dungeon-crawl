import { readFileSync } from 'node:fs';
// tests/agent-candidates.test.mjs
import { describe, it, expect } from 'vitest';
import {
  initAgentTurnState, buildMovementCandidates, buildStrikeCandidates, buildSpellCandidates,
  buildAreaSpellCandidates, buildAttackSpellCandidates, buildDebuffSpellCandidates,
  parseConditionsByOutcome, hasSpellUsesRemaining, hasSpellSlotRemaining,
  parseBreathWeaponEffect, buildBreathWeaponCandidates,
  parseMultiStrikeBundle, buildMultiStrikeCandidates,
  parseChainHopDistance, buildChainSpellCandidates,
  buildHealSpellCandidates,
  parseSpellEffectUuid, buildBuffSpellCandidates,
  parseReactiveStrikeWeaponRestriction,
  parseAreaSpellTierOverrides, buildTierScalingAreaSpellCandidates, endTurnCandidate,
  parseActionGlyphTiers, buildDualNatureSpellCandidates,
  parseTargetCountFormula, buildTargetCountSpellCandidates,
  parseAutoHitAreaTiers, buildAutoHitAreaSpellCandidates,
  buildCandidateList, applyCandidateToTurnState, buildDecisionContext,
  MAX_ACTIONS_PER_TURN, AGENT_MELEE_REACH_SQUARES,
  MANEUVER_DEFS, maneuverHasAttackTrait, DEMORALIZE_RANGE_SQUARES, buildManeuverVocabulary, buildManeuverCandidates,
  buildFeatVocabulary, buildFeatCandidates,
  buildNpcAbilityVocabulary, buildNpcAbilityCandidates
} from '../scripts/agent-candidates.mjs';

describe('initAgentTurnState', () => {
  it('starts with a full action budget, no MAP penalty, no maneuver picks yet, and no flourish/stance/finisher used', () => {
    expect(initAgentTurnState()).toEqual({
      actionsRemaining: MAX_ACTIONS_PER_TURN, mapIncrement: 0, maneuverPicks: null, flourishUsed: false, stanceUsed: false, finisherUsed: false, lastAction: null, extraActions: [], commanded: [], divineSlotCastThisTurn: false, excludedCandidates: [], pendingConfirm: null, pendingSpellshape: null, pendingInfusion: null, usedOnTargets: {}, attackActionUsed: false,
    });
  });
});

describe('buildMovementCandidates', () => {
  const opponentFar = { id: 'opp1', name: 'Fighter', distanceSquares: 3 };
  const opponentAdjacent = { id: 'opp2', name: 'Cleric', distanceSquares: 1 };

  it('offers approach for an opponent beyond melee reach', () => {
    const candidates = buildMovementCandidates({ opponents: [opponentFar], hazard: null, hasRangedOrReach: false });
    expect(candidates).toEqual([
      { id: 'stride:approach:opp1', type: 'stride', posture: 'approach', targetId: 'opp1', cost: 1, summary: 'Move toward Fighter' }
    ]);
  });

  it('does not offer approach for an opponent already at melee reach', () => {
    const candidates = buildMovementCandidates({ opponents: [opponentAdjacent], hazard: null, hasRangedOrReach: false });
    expect(candidates).toEqual([]);
  });

  it('offers retreat for a nearby opponent only when the combatant has ranged/reach', () => {
    const withoutRanged = buildMovementCandidates({ opponents: [opponentAdjacent], hazard: null, hasRangedOrReach: false });
    expect(withoutRanged).toEqual([]);

    const withRanged = buildMovementCandidates({ opponents: [opponentAdjacent], hazard: null, hasRangedOrReach: true });
    expect(withRanged).toEqual([
      { id: 'stride:retreat:opp2', type: 'stride', posture: 'retreat', targetId: 'opp2', cost: 1, summary: 'Move away from Cleric' }
    ]);
  });

  it('does not offer retreat for an opponent already far away, even with ranged/reach', () => {
    const candidates = buildMovementCandidates({ opponents: [opponentFar], hazard: null, hasRangedOrReach: true });
    expect(candidates).toEqual([
      { id: 'stride:approach:opp1', type: 'stride', posture: 'approach', targetId: 'opp1', cost: 1, summary: 'Move toward Fighter' }
    ]);
  });

  it('offers reposition when a hazard is within 1 square, and not otherwise', () => {
    const near = buildMovementCandidates({ opponents: [], hazard: { distanceSquares: 1 }, hasRangedOrReach: false });
    expect(near).toEqual([
      { id: 'stride:reposition', type: 'stride', posture: 'reposition', targetId: null, cost: 1, summary: 'Move away from the nearby hazard' }
    ]);

    const far = buildMovementCandidates({ opponents: [], hazard: { distanceSquares: 2 }, hasRangedOrReach: false });
    expect(far).toEqual([]);

    const none = buildMovementCandidates({ opponents: [], hazard: null, hasRangedOrReach: false });
    expect(none).toEqual([]);
  });
});

describe('buildStrikeCandidates', () => {
  const claw = { slug: 'claw', label: 'Claw', variantCount: 3, reachSquares: AGENT_MELEE_REACH_SQUARES };
  const opponentAdjacent = { id: 'opp1', name: 'Fighter', distanceSquares: 1 };
  const opponentFar = { id: 'opp2', name: 'Cleric', distanceSquares: 3 };

  it('offers a strike against every opponent within reach, at the current MAP variant', () => {
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [opponentAdjacent, opponentFar], mapIncrement: 0 });
    expect(candidates).toEqual([
      { id: 'strike:claw:opp1', type: 'strike', actionSlug: 'claw', targetId: 'opp1', variantIndex: 0, cost: 1, summary: 'Claw vs Fighter (variant 0)' }
    ]);
  });

  it('annotates the summary for an opponent this actor has marked (#922)', () => {
    const marked = { ...opponentAdjacent, markAnnotation: 'marked: devise-a-stratagem, d20 = 17' };
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [marked], mapIncrement: 0 });
    expect(candidates[0].summary).toBe('Claw vs Fighter (variant 0) [marked: devise-a-stratagem, d20 = 17]');
  });

  it('clamps the variant index to the action\'s own variant count', () => {
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [opponentAdjacent], mapIncrement: 5 });
    expect(candidates[0].variantIndex).toBe(2); // claw.variantCount - 1
  });

  it('respects a reach greater than melee', () => {
    const tentacle = { slug: 'tentacle', label: 'Tentacle', variantCount: 3, reachSquares: 4 };
    const candidates = buildStrikeCandidates({ readyActions: [tentacle], opponents: [opponentFar], mapIncrement: 0 });
    expect(candidates).toEqual([
      { id: 'strike:tentacle:opp2', type: 'strike', actionSlug: 'tentacle', targetId: 'opp2', variantIndex: 0, cost: 1, summary: 'Tentacle vs Cleric (variant 0)' }
    ]);
  });

  // #91: an opponent within reach but with no line of sight (a wall between
  // attacker and target) must not be offered as a strike target.
  it('excludes an in-reach opponent with hasLineOfSight: false', () => {
    const blocked = { id: 'opp3', name: 'Archer', distanceSquares: 1, hasLineOfSight: false };
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [blocked], mapIncrement: 0 });
    expect(candidates).toEqual([]);
  });

  it('still offers a strike against an in-reach opponent with hasLineOfSight: true', () => {
    const visible = { id: 'opp4', name: 'Archer', distanceSquares: 1, hasLineOfSight: true };
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [visible], mapIncrement: 0 });
    expect(candidates).toEqual([
      { id: 'strike:claw:opp4', type: 'strike', actionSlug: 'claw', targetId: 'opp4', variantIndex: 0, cost: 1, summary: 'Claw vs Archer (variant 0)' }
    ]);
  });

  it('still offers a strike against an in-reach opponent when hasLineOfSight is omitted (backward compatible)', () => {
    const candidates = buildStrikeCandidates({ readyActions: [claw], opponents: [opponentAdjacent], mapIncrement: 0 });
    expect(candidates).toEqual([
      { id: 'strike:claw:opp1', type: 'strike', actionSlug: 'claw', targetId: 'opp1', variantIndex: 0, cost: 1, summary: 'Claw vs Fighter (variant 0)' }
    ]);
  });
});

describe('buildSpellCandidates', () => {
  const spiritBlast = { id: 'sp1', slug: 'spirit-blast', label: 'Spirit Blast', cost: 2, rangeSquares: 6, save: 'fortitude', basic: true, entryId: 'entry1' };
  const opponentInRange = { id: 'opp1', name: 'Fighter', distanceSquares: 5 };
  const opponentOutOfRange = { id: 'opp2', name: 'Cleric', distanceSquares: 10 };

  it('offers a cast against every opponent within range when enough actions remain', () => {
    const candidates = buildSpellCandidates({ readySpells: [spiritBlast], opponents: [opponentInRange, opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([
      { id: 'cast:spirit-blast:opp1', type: 'cast', spellId: 'sp1', entryId: 'entry1', targetId: 'opp1', cost: 2, save: 'fortitude', basic: true, summary: 'Spirit Blast vs Fighter' }
    ]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildSpellCandidates({ readySpells: [spiritBlast], opponents: [opponentInRange], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });

  it('omits an opponent outside the spell\'s range', () => {
    const candidates = buildSpellCandidates({ readySpells: [spiritBlast], opponents: [opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits an in-range opponent with no line of sight (#91)', () => {
    const blocked = { id: 'opp3', name: 'Archer', distanceSquares: 5, hasLineOfSight: false };
    const candidates = buildSpellCandidates({ readySpells: [spiritBlast], opponents: [blocked], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('buildAreaSpellCandidates', () => {
  const opp1 = { id: 'opp1', name: 'Fighter' };
  const opp2 = { id: 'opp2', name: 'Cleric' };
  const opp3 = { id: 'opp3', name: 'Rogue' };

  const quench = {
    id: 'sp1', slug: 'quench', label: 'Quench', cost: 2, save: 'fortitude', basic: true, entryId: 'entry1',
    placements: [
      { centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2] },
      { centerType: 'opponent', centerId: 'opp3', affected: [opp3] }
    ]
  };

  it('offers one candidate per spell, centered on whichever placement catches the most opponents', () => {
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [quench], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castArea:quench:opponent:opp1', type: 'castArea',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'fortitude', basic: true,
        centerType: 'opponent', centerId: 'opp1', affectedIds: ['opp1', 'opp2'], affectedAllyIds: [],
        summary: 'Quench (hits Fighter, Cleric)'
      }
    ]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [quench], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });

  it('omits a spell where every placement catches zero opponents', () => {
    const allyOnly = { ...quench, placements: [{ centerType: 'self', centerId: null, affected: [] }] };
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [allyOnly], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('offers a self-centered candidate for an emanation, with no centerId', () => {
    const wails = {
      id: 'sp2', slug: 'wails-of-the-damned', label: 'Wails of the Damned', cost: 2, save: 'fortitude', basic: false, entryId: 'entry1',
      placements: [{ centerType: 'self', centerId: null, affected: [opp1] }]
    };
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [wails], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castArea:wails-of-the-damned:self', type: 'castArea',
        spellId: 'sp2', entryId: 'entry1', cost: 2, save: 'fortitude', basic: false,
        centerType: 'self', centerId: null, affectedIds: ['opp1'], affectedAllyIds: [],
        summary: 'Wails of the Damned (hits Fighter)'
      }
    ]);
  });

  it('prefers the placement hitting fewer allies when enemy counts are tied (#126)', () => {
    const ally1 = { id: 'ally1', name: 'Cleric-Ally' };
    const tiedOnEnemies = {
      ...quench,
      placements: [
        { centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2], affectedAllies: [ally1] },
        { centerType: 'opponent', centerId: 'opp3', affected: [opp1, opp3], affectedAllies: [] }
      ]
    };
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [tiedOnEnemies], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castArea:quench:opponent:opp3', type: 'castArea',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'fortitude', basic: true,
        centerType: 'opponent', centerId: 'opp3', affectedIds: ['opp1', 'opp3'], affectedAllyIds: [],
        summary: 'Quench (hits Fighter, Rogue)'
      }
    ]);
  });

  it('still prefers more enemies hit even if that placement also hits more allies (#126, lexicographic not net score)', () => {
    const ally1 = { id: 'ally1', name: 'Cleric-Ally' };
    const ally2 = { id: 'ally2', name: 'Wizard-Ally' };
    const moreEnemiesMoreAllies = {
      ...quench,
      placements: [
        { centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2], affectedAllies: [ally1, ally2] },
        { centerType: 'opponent', centerId: 'opp3', affected: [opp3], affectedAllies: [] }
      ]
    };
    const candidates = buildAreaSpellCandidates({ readyAreaSpells: [moreEnemiesMoreAllies], actionsRemaining: 3 });
    expect(candidates[0].centerId).toBe('opp1');
    expect(candidates[0].affectedAllyIds).toEqual(['ally1', 'ally2']);
  });
});

describe('parseAreaSpellTierOverrides', () => {
  it('parses a real tier-scaling spell description (Wronged Monk\'s Wrath-shaped)', () => {
    const description = "<p>You unleash your ki as a powerful storm of force and lightning, dealing 2d6 force damage and 2d12 electricity damage to creatures in the area.</p> <p>If you use 2 actions to cast the spell, increase the size of the emanation to 10 feet and the damage to 3d6 force damage and 3d12 electricity damage.</p> <p>If you use 3 actions to cast the spell, increase the size of the emanation to 20 feet and the damage to 4d6 force damage and 4d12 electricity damage.</p> <hr /> <p><strong>Heightened (+2)</strong> The force damage increases by 1d6 and the electricity damage by 1d12, or 2d6 and 2d12 if you use 2 or 3 actions</p>";
    expect(parseAreaSpellTierOverrides(description)).toEqual({
      2: { cost: 2, radiusFeet: 10, damage: [{ formula: '3d6', type: 'force' }, { formula: '3d12', type: 'electricity' }] },
      3: { cost: 3, radiusFeet: 20, damage: [{ formula: '4d6', type: 'force' }, { formula: '4d12', type: 'electricity' }] }
    });
  });

  it('returns an empty object when there is no tier-override phrasing at all', () => {
    expect(parseAreaSpellTierOverrides('You deal 2d6 force damage to creatures in the area.')).toEqual({});
  });

  it('ignores a malformed tier clause missing a radius or damage', () => {
    const description = 'If you use 2 actions to cast the spell, nothing useful happens here.';
    expect(parseAreaSpellTierOverrides(description)).toEqual({});
  });
});

describe('buildTierScalingAreaSpellCandidates', () => {
  const opp1 = { id: 'opp1', name: 'Fighter' };
  const opp2 = { id: 'opp2', name: 'Cleric' };

  const tier1 = {
    id: 'sp1', slug: 'wronged-monks-wrath-1action', label: "Wronged Monk's Wrath (1 action)",
    cost: 1, save: 'reflex', basic: true, entryId: 'entry1',
    placements: [{ centerType: 'self', centerId: null, affected: [opp1] }]
  };
  const tier2 = {
    id: 'sp1', slug: 'wronged-monks-wrath-2action', label: "Wronged Monk's Wrath (2 actions)",
    cost: 2, save: 'reflex', basic: true, entryId: 'entry1',
    placements: [{ centerType: 'self', centerId: null, affected: [opp1, opp2] }]
  };

  it('offers one candidate per affordable tier', () => {
    const candidates = buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells: [tier1, tier2], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castAreaTier:wronged-monks-wrath-1action:self', type: 'castAreaTier',
        spellId: 'sp1', entryId: 'entry1', cost: 1, save: 'reflex', basic: true,
        centerType: 'self', centerId: null, affectedIds: ['opp1'], affectedAllyIds: [],
        summary: "Wronged Monk's Wrath (1 action) (hits Fighter)"
      },
      {
        id: 'castAreaTier:wronged-monks-wrath-2action:self', type: 'castAreaTier',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'reflex', basic: true,
        centerType: 'self', centerId: null, affectedIds: ['opp1', 'opp2'], affectedAllyIds: [],
        summary: "Wronged Monk's Wrath (2 actions) (hits Fighter, Cleric)"
      }
    ]);
  });

  it('omits a tier whose cost exceeds the actions remaining, keeping affordable ones', () => {
    const candidates = buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells: [tier1, tier2], actionsRemaining: 1 });
    expect(candidates.map((c) => c.cost)).toEqual([1]);
  });

  it('omits a tier where every placement catches zero opponents', () => {
    const emptyTier = { ...tier1, placements: [{ centerType: 'self', centerId: null, affected: [] }] };
    const candidates = buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells: [emptyTier], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseActionGlyphTiers', () => {
  const harmDescription = "<p>You channel void energy to harm the living or heal the undead. If the target is a living creature, you deal 1d8 void damage to it, and it gets a basic Fortitude save. If the target is a willing undead creature, you restore that amount of Hit Points. The number of actions you spend when Casting this Spell determines its targets, range, area, and other parameters.</p>\n<p><span class=\"action-glyph\">1</span> The spell has a range of touch.</p>\n<p><span class=\"action-glyph\">2</span> (concentrate) The spell has a range of 30 feet. If you're healing an undead creature, increase the Hit Points restored by 8.</p>\n<p><span class=\"action-glyph\">3</span> (concentrate) You disperse void energy in a @Template[emanation|distance:30]. This targets all living and undead creatures in the area.</p>\n<hr />\n<p><strong>Heightened (+1)</strong> The amount of healing or damage increases by 1d8, and the extra healing for the 2-action version increases by 8.</p>";
  const healDescription = "<p>You channel vital energy to heal the living or damage the undead. If the target is a willing living creature, you restore 1d8 Hit Points. If the target is undead, you deal that amount of vitality damage to it, and it gets a basic Fortitude save. The number of actions you spend when Casting this Spell determines its targets, range, area, and other parameters.</p>\n<p><span class=\"action-glyph\">1</span> The spell has a range of touch.</p>\n<p><span class=\"action-glyph\">2</span> (concentrate) The spell has a range of 30 feet. If you're healing a living creature, increase the Hit Points restored by 8.</p>\n<p><span class=\"action-glyph\">3</span> (concentrate) You disperse vital energy in a @Template[emanation|distance:30]. This targets all living and undead creatures in the burst.</p>\n<hr />\n<p><strong>Heightened (+1)</strong> The amount of healing or damage increases by 1d8, and the extra healing for the 2-action version increases by 8.</p>";

  it('parses Harm\'s real tiered description', () => {
    expect(parseActionGlyphTiers(harmDescription)).toEqual({
      1: { cost: 1, rangeFeet: 'touch', bonus: 0 },
      2: { cost: 2, rangeFeet: 30, bonus: 8 },
      3: { cost: 3, area: { type: 'emanation', value: 30 }, bonus: 0 },
    });
  });

  it('parses Heal\'s real tiered description identically in shape', () => {
    expect(parseActionGlyphTiers(healDescription)).toEqual({
      1: { cost: 1, rangeFeet: 'touch', bonus: 0 },
      2: { cost: 2, rangeFeet: 30, bonus: 8 },
      3: { cost: 3, area: { type: 'emanation', value: 30 }, bonus: 0 },
    });
  });

  it('returns an empty object for a description with no action-glyph tiers', () => {
    expect(parseActionGlyphTiers('<p>A plain spell with no tiers.</p>')).toEqual({});
  });
});

describe('buildDualNatureSpellCandidates', () => {
  const livingFoe = { id: 'foe1', name: 'Bandit' };
  const undeadAlly = { id: 'ally1', name: 'Skeleton Guide' };
  const spell = {
    id: 'sp1', slug: 'harm', label: 'Harm', entryId: 'entry1', harmfulTrait: 'living',
    save: 'fortitude', basic: true,
    singleTargetTiers: [
      { cost: 1, bonus: 0, harmTargets: [livingFoe], healTargets: [] },
      { cost: 2, bonus: 8, harmTargets: [], healTargets: [undeadAlly] },
    ],
    areaTier: { cost: 3, harmTargets: [livingFoe], healTargets: [undeadAlly] },
  };

  it('offers a castDualHarm candidate per single-target harm target', () => {
    const candidates = buildDualNatureSpellCandidates({ readyDualNatureSpells: [spell], actionsRemaining: 3 });
    expect(candidates).toContainEqual({
      id: 'castDualHarm:harm:1:foe1', type: 'castDualHarm',
      spellId: 'sp1', entryId: 'entry1', cost: 1, targetId: 'foe1', save: 'fortitude', basic: true,
      summary: 'Harm (1 action) vs Bandit',
    });
  });

  it('offers a castDualHeal candidate per single-target heal target, carrying the tier bonus', () => {
    const candidates = buildDualNatureSpellCandidates({ readyDualNatureSpells: [spell], actionsRemaining: 3 });
    expect(candidates).toContainEqual({
      id: 'castDualHeal:harm:2:ally1', type: 'castDualHeal',
      spellId: 'sp1', entryId: 'entry1', cost: 2, targetId: 'ally1', bonus: 8,
      summary: 'Harm (2 actions) heals Skeleton Guide',
    });
  });

  it('offers one castDualArea candidate combining both harm and heal groups', () => {
    const candidates = buildDualNatureSpellCandidates({ readyDualNatureSpells: [spell], actionsRemaining: 3 });
    expect(candidates).toContainEqual({
      id: 'castDualArea:harm:3', type: 'castDualArea',
      spellId: 'sp1', entryId: 'entry1', cost: 3, save: 'fortitude', basic: true,
      harmIds: ['foe1'], healIds: ['ally1'],
      summary: 'Harm (3 actions) harms Bandit; heals Skeleton Guide',
    });
  });

  it('omits any tier whose cost exceeds the actions remaining', () => {
    const candidates = buildDualNatureSpellCandidates({ readyDualNatureSpells: [spell], actionsRemaining: 1 });
    expect(candidates.map((c) => c.id)).toEqual(['castDualHarm:harm:1:foe1']);
  });

  it('omits the area candidate when both harm and heal groups are empty', () => {
    const emptyArea = { ...spell, singleTargetTiers: [], areaTier: { cost: 3, harmTargets: [], healTargets: [] } };
    const candidates = buildDualNatureSpellCandidates({ readyDualNatureSpells: [emptyArea], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseTargetCountFormula', () => {
  it('parses Rebuke Death\'s real structured target text', () => {
    expect(parseTargetCountFormula('1 living creature per action spent to Cast this Spell')).toEqual({ countPerAction: 1 });
  });

  it('parses an explicit "per N actions" denominator', () => {
    expect(parseTargetCountFormula('1 creature per 2 actions spent')).toEqual({ countPerAction: 0.5 });
  });

  it('parses a numerator greater than 1', () => {
    expect(parseTargetCountFormula('2 creatures per action spent')).toEqual({ countPerAction: 2 });
  });

  it('returns null for an ordinary single-target phrase', () => {
    expect(parseTargetCountFormula('1 creature')).toBeNull();
  });
});

describe('buildTargetCountSpellCandidates', () => {
  const ally1 = { id: 'ally1', name: 'Fighter' };
  const ally2 = { id: 'ally2', name: 'Cleric' };

  const rebukeDeath = {
    id: 'sp1', slug: 'rebuke-death', label: 'Rebuke Death', entryId: 'entry1', save: null, basic: null,
    tiers: [
      { cost: 1, targets: [ally1] },
      { cost: 2, targets: [ally1, ally2] },
    ],
  };

  it('offers one candidate per affordable tier, bundling its pre-selected targets', () => {
    const candidates = buildTargetCountSpellCandidates({ readyTargetCountSpells: [rebukeDeath], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castTargetCount:rebuke-death:1', type: 'castTargetCount',
        spellId: 'sp1', entryId: 'entry1', cost: 1, save: null, basic: null,
        targetIds: ['ally1'],
        summary: 'Rebuke Death (1 action) on Fighter',
      },
      {
        id: 'castTargetCount:rebuke-death:2', type: 'castTargetCount',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: null, basic: null,
        targetIds: ['ally1', 'ally2'],
        summary: 'Rebuke Death (2 actions) on Fighter, Cleric',
      },
    ]);
  });

  it('omits a tier whose cost exceeds the actions remaining', () => {
    const candidates = buildTargetCountSpellCandidates({ readyTargetCountSpells: [rebukeDeath], actionsRemaining: 1 });
    expect(candidates.map((c) => c.cost)).toEqual([1]);
  });

  it('omits a tier with no pre-selected targets', () => {
    const emptyTier = { ...rebukeDeath, tiers: [{ cost: 1, targets: [] }] };
    const candidates = buildTargetCountSpellCandidates({ readyTargetCountSpells: [emptyTier], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseAutoHitAreaTiers', () => {
  const forceRainDescription = "<p>You conjure a magical cloud that batters creatures with shards of solidified magic. Creatures in the spell's area take force damage with a basic Reflex save. The number of actions you spend when Casting this Spell determines the area and other parameters.</p>\n<p><span class=\"action-glyph\">1</span> This spell affects a single 5-foot square and deals 4d6 force damage.</p>\n<p><span class=\"action-glyph\">2</span> This spell affects all squares in a @Template[type:burst|distance:10] and deals 8d6 force damage.</p>\n<p><span class=\"action-glyph\">3</span> The shards home in on creatures. This spell affects all squares in a @Template[type:burst|distance:10]. Creatures in the area don't attempt a saving throw and instead automatically take 20 force damage.</p><hr /><p><strong>Heightened (+1)</strong> The damage increases by 1d6 for the 1-action version, by 2d6 for the 2-action version, and by 5 for the 3-action version.</p>";

  it('parses Force Rain\'s real tiered description', () => {
    expect(parseAutoHitAreaTiers(forceRainDescription)).toEqual({
      1: { cost: 1, noSave: false, damageFormula: '4d6', damageType: 'force' },
      2: { cost: 2, area: { type: 'burst', value: 10 }, noSave: false, damageFormula: '8d6', damageType: 'force' },
      3: { cost: 3, area: { type: 'burst', value: 10 }, noSave: true, flatDamage: 20, damageType: 'force' },
    });
  });

  it('returns an empty object for a description with no action-glyph tiers', () => {
    expect(parseAutoHitAreaTiers('<p>A plain spell with no tiers.</p>')).toEqual({});
  });
});

describe('buildAutoHitAreaSpellCandidates', () => {
  const opp1 = { id: 'opp1', name: 'Fighter' };
  const opp2 = { id: 'opp2', name: 'Cleric' };

  const saveTier = {
    id: 'sp1', slug: 'force-rain-2action', label: 'Force Rain (2 actions)',
    cost: 2, save: 'reflex', basic: true, noSave: false, entryId: 'entry1',
    placements: [{ centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2] }],
  };
  const noSaveTier = {
    id: 'sp1', slug: 'force-rain-3action', label: 'Force Rain (3 actions)',
    cost: 3, save: null, basic: null, noSave: true, entryId: 'entry1',
    placements: [{ centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2] }],
  };

  it('offers a save-based candidate carrying noSave:false', () => {
    const candidates = buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells: [saveTier], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castAutoHitAreaTier:force-rain-2action:opponent:opp1', type: 'castAutoHitAreaTier',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'reflex', basic: true, noSave: false,
        centerType: 'opponent', centerId: 'opp1', affectedIds: ['opp1', 'opp2'], affectedAllyIds: [],
        summary: 'Force Rain (2 actions) (hits Fighter, Cleric)',
      },
    ]);
  });

  it('offers a no-save candidate carrying noSave:true and a null save', () => {
    const candidates = buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells: [noSaveTier], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castAutoHitAreaTier:force-rain-3action:opponent:opp1', type: 'castAutoHitAreaTier',
        spellId: 'sp1', entryId: 'entry1', cost: 3, save: null, basic: null, noSave: true,
        centerType: 'opponent', centerId: 'opp1', affectedIds: ['opp1', 'opp2'], affectedAllyIds: [],
        summary: 'Force Rain (3 actions) (hits Fighter, Cleric)',
      },
    ]);
  });

  it('omits a tier whose cost exceeds the actions remaining', () => {
    const candidates = buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells: [saveTier, noSaveTier], actionsRemaining: 2 });
    expect(candidates.map((c) => c.cost)).toEqual([2]);
  });

  it('omits a tier where every placement catches zero opponents', () => {
    const emptyTier = { ...noSaveTier, placements: [{ centerType: 'opponent', centerId: 'opp1', affected: [] }] };
    const candidates = buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells: [emptyTier], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('buildAttackSpellCandidates', () => {
  const rayOfFrost = { id: 'sp4', slug: 'ray-of-frost', label: 'Ray of Frost', cost: 2, rangeSquares: 6, entryId: 'entry1' };
  const opponentInRange = { id: 'opp1', name: 'Fighter', distanceSquares: 5 };
  const opponentOutOfRange = { id: 'opp2', name: 'Cleric', distanceSquares: 10 };

  it('offers a castAttack against every opponent within range when enough actions remain', () => {
    const candidates = buildAttackSpellCandidates({ readyAttackSpells: [rayOfFrost], opponents: [opponentInRange, opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([
      { id: 'castAttack:ray-of-frost:opp1', type: 'castAttack', spellId: 'sp4', entryId: 'entry1', targetId: 'opp1', cost: 2, summary: 'Ray of Frost vs Fighter' }
    ]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildAttackSpellCandidates({ readyAttackSpells: [rayOfFrost], opponents: [opponentInRange], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });

  it('omits an opponent outside the spell\'s range', () => {
    const candidates = buildAttackSpellCandidates({ readyAttackSpells: [rayOfFrost], opponents: [opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits an in-range opponent with no line of sight (#91)', () => {
    const blocked = { id: 'opp3', name: 'Archer', distanceSquares: 5, hasLineOfSight: false };
    const candidates = buildAttackSpellCandidates({ readyAttackSpells: [rayOfFrost], opponents: [blocked], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseConditionsByOutcome', () => {
  it('extracts a directly-tagged condition and its value per outcome (Fear-shaped)', () => {
    const description = `
      <p><strong>Critical Success</strong> The target is unaffected.</p>
      <p><strong>Success</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 1}.</p>
      <p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 2}.</p>
      <p><strong>Critical Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 3} and @UUID[Compendium.pf2e.conditionitems.Item.sDPxOjQ9kx2RZE8D]{Fleeing} for 1 round.</p>
    `;
    expect(parseConditionsByOutcome(description)).toEqual({
      success: [{ slug: 'frightened', value: 1 }],
      failure: [{ slug: 'frightened', value: 2 }],
      criticalFailure: [{ slug: 'frightened', value: 3 }, { slug: 'fleeing', value: null }]
    });
  });

  it('omits an outcome with no tag entirely, even if it mentions a condition in plain text', () => {
    const description = `
      <p><strong>Success</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.i3OJZU2nk64Df3xm]{Clumsy 1} and takes a penalty.</p>
      <p><strong>Failure</strong> The target is clumsy 3 and takes a bigger penalty.</p>
    `;
    expect(parseConditionsByOutcome(description)).toEqual({
      success: [{ slug: 'clumsy', value: 1 }]
    });
  });

  it('returns an empty object for a description with no condition tags at all', () => {
    const description = '<p><strong>Success</strong> The creature is pushed 5 feet away from you.</p>';
    expect(parseConditionsByOutcome(description)).toEqual({});
  });

  it('ignores non-outcome headings like Heightened', () => {
    const description = `
      <p><strong>Failure</strong> The target is @UUID[Compendium.pf2e.conditionitems.Item.TBSHQspnbcqxsmjL]{Frightened 2}.</p>
      <p><strong>Heightened (3rd)</strong> You can target up to five creatures.</p>
    `;
    expect(parseConditionsByOutcome(description)).toEqual({
      failure: [{ slug: 'frightened', value: 2 }]
    });
  });
});

describe('hasSpellUsesRemaining', () => {
  it('is true for a spell with no location.uses at all', () => {
    expect(hasSpellUsesRemaining({ name: 'Spirit Blast', system: { location: {} } })).toBe(true);
  });

  it('is true for a limited spell that still has uses left', () => {
    expect(hasSpellUsesRemaining({ name: 'Spirit Blast', system: { location: { uses: { value: 1, max: 1 } } } })).toBe(true);
  });

  it('is false for a limited spell with zero uses left', () => {
    expect(hasSpellUsesRemaining({ name: 'Spirit Blast', system: { location: { uses: { value: 0, max: 1 } } } })).toBe(false);
  });

  it('is always true for a spell named "(At will)", even with zero uses left', () => {
    expect(hasSpellUsesRemaining({ name: 'Mind Probe (At will)', system: { location: { uses: { value: 0, max: 1 } } } })).toBe(true);
  });

  it('is always true for a spell named "(Constant)", even with zero uses left', () => {
    expect(hasSpellUsesRemaining({ name: 'Truesight (Constant)', system: { location: { uses: { value: 0, max: 1 } } } })).toBe(true);
  });
});

describe('hasSpellSlotRemaining', () => {
  it('is true for a spontaneous entry whose rank slot still has value remaining', () => {
    const spell = { id: 'spell1', system: { level: { value: 3 }, location: { heightenedLevel: 3 } } };
    const entry = { system: { prepared: { value: 'spontaneous' }, slots: { slot3: { value: 3, max: 4, prepared: [] } } } };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is false for a spontaneous entry whose rank slot has zero value remaining', () => {
    const spell = { id: 'spell1', system: { level: { value: 3 }, location: { heightenedLevel: 3 } } };
    const entry = { system: { prepared: { value: 'spontaneous' }, slots: { slot3: { value: 0, max: 4, prepared: [] } } } };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(false);
  });

  it('is true for a spontaneous spell heightened above its base rank, checking the heightened rank slot', () => {
    // Base rank 2 slot is exhausted, but the spell is actually cast at
    // heightened rank 3, whose slot still has value remaining.
    const spell = { id: 'dispelMagic', system: { level: { value: 2 }, location: { heightenedLevel: 3 } } };
    const entry = {
      system: {
        prepared: { value: 'spontaneous' },
        slots: {
          slot2: { value: 0, max: 4, prepared: [] },
          slot3: { value: 4, max: 4, prepared: [] },
        },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is false for a spontaneous spell heightened above its base rank, when the heightened rank slot is exhausted', () => {
    const spell = { id: 'dispelMagic', system: { level: { value: 2 }, location: { heightenedLevel: 3 } } };
    const entry = {
      system: {
        prepared: { value: 'spontaneous' },
        slots: {
          slot2: { value: 4, max: 4, prepared: [] },
          slot3: { value: 0, max: 4, prepared: [] },
        },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(false);
  });

  it('is true for a prepared entry when this spell\'s own prepared-array instance is not expended', () => {
    const spell = { id: 'visionsOfDanger', system: { level: { value: 7 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: { slot7: { value: 0, max: 3, prepared: [{ id: 'visionsOfDanger', expended: false }] } },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is false for a prepared entry when this spell\'s own prepared-array instance is expended', () => {
    const spell = { id: 'visionsOfDanger', system: { level: { value: 7 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: { slot7: { value: 0, max: 3, prepared: [{ id: 'visionsOfDanger', expended: true }] } },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(false);
  });

  it('only checks the matching spell id, ignoring a different prepared spell\'s expended state at the same rank', () => {
    const spell = { id: 'warpMind', system: { level: { value: 7 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: {
          slot7: {
            value: 0,
            max: 3,
            prepared: [
              { id: 'visionsOfDanger', expended: true },
              { id: 'warpMind', expended: false },
            ],
          },
        },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is true when the same spell is prepared into two slots and only one is expended', () => {
    const spell = { id: 'fireball', system: { level: { value: 3 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: {
          slot3: {
            value: 0,
            max: 2,
            prepared: [
              { id: 'fireball', expended: true },
              { id: 'fireball', expended: false },
            ],
          },
        },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is false when the same spell is prepared into two slots and both are expended', () => {
    const spell = { id: 'fireball', system: { level: { value: 3 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: {
          slot3: {
            value: 0,
            max: 2,
            prepared: [
              { id: 'fireball', expended: true },
              { id: 'fireball', expended: true },
            ],
          },
        },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(false);
  });

  it('is false (#3508) when a prepared entry has no array instance matching this spell in any slot', () => {
    const spell = { id: 'missingFromPreparedArray', system: { level: { value: 3 }, location: {} } };
    const entry = {
      system: {
        prepared: { value: 'prepared' },
        slots: { slot3: { value: 0, max: 2, prepared: [{ id: 'someOtherSpell', expended: true }] } },
      },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(false);
  });

  it('is always true for a rank-0 cantrip on a spontaneous entry, even though slot0 carries max: 0', () => {
    const spell = { id: 'produceFlame', system: { level: { value: 0 }, location: { heightenedLevel: 0 } } };
    const entry = {
      system: { prepared: { value: 'spontaneous' }, slots: { slot0: { value: 0, max: 0, prepared: [] } } },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is always true for a rank-0 cantrip on a prepared entry, even though slot0 carries max: 0', () => {
    const spell = { id: 'produceFlame', system: { level: { value: 0 }, location: {} } };
    const entry = {
      system: { prepared: { value: 'prepared' }, slots: { slot0: { value: 0, max: 0, prepared: [{ id: 'produceFlame', expended: true }] } } },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is always true for an innate entry, regardless of slot state (hasSpellUsesRemaining already governs innate)', () => {
    const spell = { id: 'manifestation', system: { level: { value: 10 }, location: { heightenedLevel: 10, uses: { value: 0, max: 1 } } } };
    const entry = {
      system: { prepared: { value: 'innate' }, slots: { slot10: { value: 0, max: 1, prepared: [] } } },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is always true for a focus entry, regardless of slot state (out of #620 scope)', () => {
    const spell = { id: 'ignite-ambition', system: { level: { value: 1 }, location: {} } };
    const entry = {
      system: { prepared: { value: 'focus' }, slots: { slot1: { value: 0, max: 0, prepared: [] } } },
    };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });

  it('is always true for an entry with no system.prepared at all (the Rituals pseudo-entry shape)', () => {
    const spell = { id: 'callSpirit', system: { level: { value: 5 }, location: {} } };
    const entry = { system: {} };
    expect(hasSpellSlotRemaining(spell, entry)).toBe(true);
  });
});

describe('parseBreathWeaponEffect', () => {
  it('parses a real basic-save breath weapon description (Poison Breath-shaped)', () => {
    const description = 'The dragon breathes a toxic cloud that deals @Damage[13d6[poison]|options:area-damage] damage in a @Template[cone|distance:50] (@Check[fortitude|dc:31|basic|options:area-effect] save). They can\'t use Poison Breath again for [[/gmr 1d4 #Recharge Poison Breath]]{1d4 rounds}.';
    expect(parseBreathWeaponEffect(description)).toEqual({
      damageFormula: '13d6', damageType: 'poison', damage: [{ formula: '13d6', type: 'poison' }], areaType: 'cone', distanceFeet: 50,
      save: 'fortitude', dc: 31, rechargeFormula: '1d4'
    });
  });

  it('returns a null rechargeFormula when there is no recharge text', () => {
    const description = 'Deals @Damage[13d6[poison]] damage in a @Template[cone|distance:50] (@Check[fortitude|dc:31|basic] save).';
    expect(parseBreathWeaponEffect(description)).toEqual({
      damageFormula: '13d6', damageType: 'poison', damage: [{ formula: '13d6', type: 'poison' }], areaType: 'cone', distanceFeet: 50,
      save: 'fortitude', dc: 31, rechargeFormula: null
    });
  });

  // #2096: the Magma Dragons' Pyroclastic Breath, verbatim from the pf2e 8.7.2 pack (tests/fixtures/pyroclastic-breath-real.json).
  const real = JSON.parse(readFileSync(new URL('./fixtures/pyroclastic-breath-real.json', import.meta.url), 'utf8')).items;
  const textOf = (actor) => real.find((r) => r.actor === actor).item.system.description.value;
  it.each([
    ['Magma Dragon (Young)', ['5d6', '3d12'], 30, 28],
    ['Magma Dragon (Adult)', ['7d6', '4d12'], 40, 33],
    ['Magma Dragon (Ancient)', ['10d6', '5d12'], 60, 40],
    ['Magma Archdragon', ['11d6', '6d12'], 60, 44],
  ])('parses the real %s Pyroclastic Breath: save written basic-first, two damage types, recharge with no space before #', (actor, [fire, bludgeoning], distance, dc) => {
    expect(parseBreathWeaponEffect(textOf(actor))).toEqual({
      damageFormula: fire, damageType: 'fire', damage: [{ formula: fire, type: 'fire' }, { formula: bludgeoning, type: 'bludgeoning' }],
      areaType: 'cone', distanceFeet: distance, save: 'reflex', dc, rechargeFormula: '1d4'
    });
  });

  it('the real Tor Linnorm Pyroclastic Breath keeps its first blast only (the smoke rider is #2418)', () => {
    expect(parseBreathWeaponEffect(textOf('Tor Linnorm'))).toEqual({
      damageFormula: '20d6', damageType: 'fire', damage: [{ formula: '20d6', type: 'fire' }],
      areaType: 'cone', distanceFeet: 60, save: 'reflex', dc: 46, rechargeFormula: '1d4'
    });
  });

  it('reads every term of the damage enricher (three types)', () => {
    const description = '@Damage[1d6[fire],2d6[cold],3d6[acid]|options:area-damage] in a @Template[cone|distance:30] (@Check[reflex|basic|dc:20])';
    expect(parseBreathWeaponEffect(description).damage).toEqual([
      { formula: '1d6', type: 'fire' }, { formula: '2d6', type: 'cold' }, { formula: '3d6', type: 'acid' }
    ]);
  });

  it('returns null for a non-basic save in either order', () => {
    expect(parseBreathWeaponEffect('@Damage[2d6[fire]] @Template[cone|distance:30] @Check[reflex|dc:20|options:area-effect]')).toBeNull();
    expect(parseBreathWeaponEffect('@Damage[2d6[fire]] @Template[cone|distance:30] @Check[reflex|dc:20|basicish]')).toBeNull();
  });

  it('returns null for a non-basic save (out of scope - v1 only supports basic saves)', () => {
    const description = 'Deals @Damage[15d6[mental]] damage in a @Template[cone|distance:40] (@Check[will|dc:39|options:area-effect] save).';
    expect(parseBreathWeaponEffect(description)).toBeNull();
  });

  it('returns null when there is no @Check at all', () => {
    const description = 'Deals @Damage[13d6[poison]] damage in a @Template[cone|distance:50].';
    expect(parseBreathWeaponEffect(description)).toBeNull();
  });

  it('returns null when there is no @Damage at all', () => {
    const description = 'Creatures in a @Template[cone|distance:50] must succeed at a @Check[fortitude|dc:31|basic] save.';
    expect(parseBreathWeaponEffect(description)).toBeNull();
  });
});

describe('buildBreathWeaponCandidates', () => {
  const opp1 = { id: 'opp1', name: 'Fighter' };
  const opp2 = { id: 'opp2', name: 'Cleric' };
  const opp3 = { id: 'opp3', name: 'Rogue' };

  const poisonBreath = {
    itemId: 'item1', slug: 'poison-breath', label: 'Poison Breath', cost: 2,
    damageFormula: '13d6', damageType: 'poison', damage: [{ formula: '13d6', type: 'poison' }], save: 'fortitude', dc: 31, rechargeFormula: '1d4',
    placements: [
      { centerType: 'opponent', centerId: 'opp1', affected: [opp1, opp2] },
      { centerType: 'opponent', centerId: 'opp3', affected: [opp3] }
    ]
  };

  it('offers one candidate, centered on whichever placement catches the most opponents', () => {
    const candidates = buildBreathWeaponCandidates({ readyBreathWeapons: [poisonBreath], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'breathWeapon:poison-breath:opponent:opp1', type: 'breathWeapon',
        itemId: 'item1', cost: 2, damageFormula: '13d6', damageType: 'poison', damage: [{ formula: '13d6', type: 'poison' }], save: 'fortitude', dc: 31, rechargeFormula: '1d4',
        centerType: 'opponent', centerId: 'opp1', affectedIds: ['opp1', 'opp2'],
        summary: 'Poison Breath (hits Fighter, Cleric)'
      }
    ]);
  });

  it('omits an ability whose cost exceeds the actions remaining', () => {
    const candidates = buildBreathWeaponCandidates({ readyBreathWeapons: [poisonBreath], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });

  it('omits an ability where every placement catches zero opponents', () => {
    const noTargets = { ...poisonBreath, placements: [{ centerType: 'opponent', centerId: 'opp1', affected: [] }] };
    const candidates = buildBreathWeaponCandidates({ readyBreathWeapons: [noTargets], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseMultiStrikeBundle', () => {
  it('parses a real Draconic Frenzy-shaped description (two-plus-one, distinct strikes)', () => {
    const description = 'The dragon makes two claw Strikes and one tail Strike in any order.';
    expect(parseMultiStrikeBundle(description)).toEqual([
      { count: 2, name: 'claw' },
      { count: 1, name: 'tail' }
    ]);
  });

  it('parses a plural-noun-as-adjective strike name (a real observed phrasing quirk)', () => {
    const description = 'The gold dragon makes two claw Strikes and one horns Strike in any order.';
    expect(parseMultiStrikeBundle(description)).toEqual([
      { count: 2, name: 'claw' },
      { count: 1, name: 'horns' }
    ]);
  });

  it('returns null when the description has no "in any order" phrasing at all', () => {
    const description = 'The dragon makes a claw Strike.';
    expect(parseMultiStrikeBundle(description)).toBeNull();
  });

  it('returns null when "in any order" is present but no "N <name> Strike(s)" clause is found', () => {
    const description = 'The dragon acts in any order it chooses.';
    expect(parseMultiStrikeBundle(description)).toBeNull();
  });
});

describe('buildMultiStrikeCandidates', () => {
  const opponentAdjacent = { id: 'opp1', name: 'Fighter', distanceSquares: 1 };
  const opponentFar = { id: 'opp2', name: 'Cleric', distanceSquares: 3 };

  const draconicFrenzy = {
    itemId: 'item1', slug: 'draconic-frenzy', label: 'Draconic Frenzy', cost: 2,
    reachSquares: AGENT_MELEE_REACH_SQUARES,
    strikes: [{ actionSlug: 'claw', count: 2 }, { actionSlug: 'tail', count: 1 }]
  };

  it('offers a bundle against every opponent within its reach', () => {
    const candidates = buildMultiStrikeCandidates({
      readyMultiStrikeBundles: [draconicFrenzy], opponents: [opponentAdjacent, opponentFar], actionsRemaining: 3
    });
    expect(candidates).toEqual([
      {
        id: 'multiStrike:draconic-frenzy:opp1', type: 'multiStrike',
        itemId: 'item1', targetId: 'opp1', cost: 2,
        strikes: [{ actionSlug: 'claw', count: 2 }, { actionSlug: 'tail', count: 1 }],
        summary: 'Draconic Frenzy vs Fighter'
      }
    ]);
  });

  it('omits a bundle whose cost exceeds the actions remaining', () => {
    const candidates = buildMultiStrikeCandidates({
      readyMultiStrikeBundles: [draconicFrenzy], opponents: [opponentAdjacent], actionsRemaining: 1
    });
    expect(candidates).toEqual([]);
  });

  it('omits an opponent beyond the bundle\'s reach', () => {
    const candidates = buildMultiStrikeCandidates({
      readyMultiStrikeBundles: [draconicFrenzy], opponents: [opponentFar], actionsRemaining: 3
    });
    expect(candidates).toEqual([]);
  });

  it('omits an in-reach opponent with no line of sight (#91)', () => {
    const blocked = { id: 'opp3', name: 'Archer', distanceSquares: 1, hasLineOfSight: false };
    const candidates = buildMultiStrikeCandidates({
      readyMultiStrikeBundles: [draconicFrenzy], opponents: [blocked], actionsRemaining: 3
    });
    expect(candidates).toEqual([]);
  });
});

describe('buildDebuffSpellCandidates', () => {
  const fear = {
    id: 'sp5', slug: 'fear', label: 'Fear', cost: 2, rangeSquares: 6, save: 'will', entryId: 'entry1',
    conditionsByOutcome: { failure: [{ slug: 'frightened', value: 2 }] }
  };
  const opponentInRange = { id: 'opp1', name: 'Fighter', distanceSquares: 5 };
  const opponentOutOfRange = { id: 'opp2', name: 'Cleric', distanceSquares: 10 };

  it('offers a castDebuff against every opponent within range when enough actions remain', () => {
    const candidates = buildDebuffSpellCandidates({ readyDebuffSpells: [fear], opponents: [opponentInRange, opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castDebuff:fear:opp1', type: 'castDebuff', spellId: 'sp5', entryId: 'entry1',
        targetId: 'opp1', cost: 2, save: 'will',
        conditionsByOutcome: { failure: [{ slug: 'frightened', value: 2 }] },
        summary: 'Fear vs Fighter'
      }
    ]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildDebuffSpellCandidates({ readyDebuffSpells: [fear], opponents: [opponentInRange], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });

  it('omits an opponent outside the spell\'s range', () => {
    const candidates = buildDebuffSpellCandidates({ readyDebuffSpells: [fear], opponents: [opponentOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits an in-range opponent with no line of sight (#91)', () => {
    const blocked = { id: 'opp3', name: 'Archer', distanceSquares: 5, hasLineOfSight: false };
    const candidates = buildDebuffSpellCandidates({ readyDebuffSpells: [fear], opponents: [blocked], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });
});

describe('parseChainHopDistance', () => {
  it('parses a real chain-spell description (Chain Lightning-shaped)', () => {
    const description = 'The electricity arcs to another creature within 30 feet of the first target, jumps to another creature within 30 feet of that target, and so on.';
    expect(parseChainHopDistance(description)).toBe(30);
  });

  it('returns null when there is no chain phrasing at all', () => {
    expect(parseChainHopDistance('You deal 8d12 electricity damage to the target.')).toBeNull();
  });
});

describe('buildChainSpellCandidates', () => {
  const opponentInRange1 = { id: 'opp1', name: 'Fighter', distanceSquares: 3 };
  const opponentInRange2 = { id: 'opp2', name: 'Cleric', distanceSquares: 5 };
  const opponentOutOfRange3 = { id: 'opp3', name: 'Rogue', distanceSquares: 8 };

  const chainLightning = {
    id: 'sp1', slug: 'chain-lightning', label: 'Chain Lightning', cost: 2, rangeSquares: 6,
    save: 'reflex', basic: true, entryId: 'entry1',
    chainGraph: {
      opp1: [{ id: 'opp2', name: 'Cleric', distanceSquares: 2 }],
      opp2: [{ id: 'opp1', name: 'Fighter', distanceSquares: 2 }, { id: 'opp3', name: 'Rogue', distanceSquares: 3 }],
      opp3: [{ id: 'opp2', name: 'Cleric', distanceSquares: 3 }],
    }
  };

  it('builds the longest greedy chain, picking whichever in-range primary target produces it', () => {
    const candidates = buildChainSpellCandidates({
      readyChainSpells: [chainLightning],
      opponents: [opponentInRange1, opponentInRange2, opponentOutOfRange3],
      actionsRemaining: 3
    });
    expect(candidates).toEqual([
      {
        id: 'castChain:chain-lightning:opp1', type: 'castChain',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'reflex', basic: true,
        targetId: 'opp1', chainedIds: ['opp2', 'opp3'],
        summary: 'Chain Lightning vs Fighter, Cleric, Rogue'
      }
    ]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildChainSpellCandidates({
      readyChainSpells: [chainLightning], opponents: [opponentInRange1], actionsRemaining: 1
    });
    expect(candidates).toEqual([]);
  });

  it('omits a spell when no opponent is within range as a primary target', () => {
    const candidates = buildChainSpellCandidates({
      readyChainSpells: [chainLightning], opponents: [opponentOutOfRange3], actionsRemaining: 3
    });
    expect(candidates).toEqual([]);
  });

  it('never picks an in-range opponent with no line of sight as the primary target (#91)', () => {
    const blockedPrimary = { id: 'opp4', name: 'Wizard', distanceSquares: 2, hasLineOfSight: false };
    const spell = {
      ...chainLightning,
      chainGraph: { ...chainLightning.chainGraph, opp4: [] },
    };
    const candidates = buildChainSpellCandidates({
      readyChainSpells: [spell],
      opponents: [blockedPrimary],
      actionsRemaining: 3
    });
    expect(candidates).toEqual([]);
  });

  it('offers a single-target candidate with an empty chain when no hop extension exists', () => {
    const isolated = { ...chainLightning, chainGraph: { opp1: [] } };
    const candidates = buildChainSpellCandidates({
      readyChainSpells: [isolated], opponents: [opponentInRange1], actionsRemaining: 3
    });
    expect(candidates).toEqual([
      {
        id: 'castChain:chain-lightning:opp1', type: 'castChain',
        spellId: 'sp1', entryId: 'entry1', cost: 2, save: 'reflex', basic: true,
        targetId: 'opp1', chainedIds: [],
        summary: 'Chain Lightning vs Fighter'
      }
    ]);
  });
});

describe('buildHealSpellCandidates', () => {
  const heal = { id: 'sp1', slug: 'heal', label: 'Heal', cost: 1, rangeSquares: 1, entryId: 'entry1' };
  const injuredAllyInRange = { id: 'ally1', name: 'Cleric', distanceSquares: 1, hp: 40, maxHp: 100 };
  const fullHpAllyInRange = { id: 'ally2', name: 'Fighter', distanceSquares: 1, hp: 100, maxHp: 100 };
  const injuredAllyOutOfRange = { id: 'ally3', name: 'Rogue', distanceSquares: 5, hp: 20, maxHp: 100 };

  it('offers a heal candidate for an injured ally within range', () => {
    const candidates = buildHealSpellCandidates({ readyHealSpells: [heal], allies: [injuredAllyInRange], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castHeal:heal:ally1', type: 'castHeal',
        spellId: 'sp1', entryId: 'entry1', targetId: 'ally1', cost: 1,
        summary: 'Heal on Cleric'
      }
    ]);
  });

  it('omits an ally already at full HP', () => {
    const candidates = buildHealSpellCandidates({ readyHealSpells: [heal], allies: [fullHpAllyInRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits an injured ally outside the spell\'s range', () => {
    const candidates = buildHealSpellCandidates({ readyHealSpells: [heal], allies: [injuredAllyOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildHealSpellCandidates({ readyHealSpells: [heal], allies: [injuredAllyInRange], actionsRemaining: 0 });
    expect(candidates).toEqual([]);
  });
});

describe('parseSpellEffectUuid', () => {
  it('parses a real linked Spell Effect UUID (Mountain Resilience-shaped)', () => {
    const description = "<p>The target's skin hardens like stone. It gains resistance 5 to physical damage.</p>\n<p>@UUID[Compendium.pf2e.spell-effects.Item.JHpYudY14g0H4VWU]{Spell Effect: Mountain Resilience}</p>\n<hr />";
    expect(parseSpellEffectUuid(description)).toBe(
      'Compendium.pf2e.spell-effects.Item.JHpYudY14g0H4VWU',
    );
  });

  it('returns null when there is no linked Spell Effect UUID at all', () => {
    const description = '<p>You deal 4d6 fire damage.</p>';
    expect(parseSpellEffectUuid(description)).toBeNull();
  });

  it('returns null for a UUID from an unrelated compendium', () => {
    const description = '<p>@UUID[Compendium.pf2e.conditionitems.Item.abc123]{Frightened 1}</p>';
    expect(parseSpellEffectUuid(description)).toBeNull();
  });
});

describe('parseReactiveStrikeWeaponRestriction', () => {
  it('parses a real "(X Only)" weapon restriction (Attack of Opportunity-shaped)', () => {
    expect(parseReactiveStrikeWeaponRestriction('Attack of Opportunity (Jaws Only)')).toBe('jaws');
  });

  it('parses a real "(X Only)" weapon restriction (Reactive Strike-shaped)', () => {
    expect(parseReactiveStrikeWeaponRestriction('Reactive Strike (Tail Only)')).toBe('tail');
  });

  it('returns null for a plain, unrestricted name', () => {
    expect(parseReactiveStrikeWeaponRestriction('Reactive Strike')).toBeNull();
  });

  it('returns null for a non-weapon qualifier (Special-shaped, not a restriction)', () => {
    expect(parseReactiveStrikeWeaponRestriction('Attack of Opportunity (Special)')).toBeNull();
  });
});

describe('buildBuffSpellCandidates', () => {
  const mountainResilience = { id: 'sp1', slug: 'mountain-resilience', label: 'Mountain Resilience', cost: 2, rangeSquares: 6, entryId: 'entry1' };
  const allyInRange = { id: 'ally1', name: 'Fighter', distanceSquares: 3 };
  const allyOutOfRange = { id: 'ally2', name: 'Rogue', distanceSquares: 10 };

  it('offers a buff candidate for an ally within range, regardless of HP', () => {
    const candidates = buildBuffSpellCandidates({ readyBuffSpells: [mountainResilience], allies: [allyInRange], actionsRemaining: 3 });
    expect(candidates).toEqual([
      {
        id: 'castBuff:mountain-resilience:ally1', type: 'castBuff',
        spellId: 'sp1', entryId: 'entry1', targetId: 'ally1', cost: 2,
        summary: 'Mountain Resilience on Fighter'
      }
    ]);
  });

  it('omits an ally outside the spell\'s range', () => {
    const candidates = buildBuffSpellCandidates({ readyBuffSpells: [mountainResilience], allies: [allyOutOfRange], actionsRemaining: 3 });
    expect(candidates).toEqual([]);
  });

  it('omits a spell whose cost exceeds the actions remaining', () => {
    const candidates = buildBuffSpellCandidates({ readyBuffSpells: [mountainResilience], allies: [allyInRange], actionsRemaining: 1 });
    expect(candidates).toEqual([]);
  });
});

describe('endTurnCandidate', () => {
  it('is always the same zero-cost candidate', () => {
    expect(endTurnCandidate()).toEqual({ id: 'endTurn', type: 'endTurn', cost: 0, summary: 'End turn' });
  });
});

describe('buildCandidateList', () => {
  const claw = { slug: 'claw', label: 'Claw', variantCount: 3, reachSquares: AGENT_MELEE_REACH_SQUARES };
  const opponent = { id: 'opp1', name: 'Fighter', distanceSquares: 1 };

  it('combines movement, strike, and endTurn candidates when actions remain', () => {
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'endTurn']);
  });

  it('offers only endTurn once actions are exhausted', () => {
    const turnState = { actionsRemaining: 0, mapIncrement: 1 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates).toEqual([endTurnCandidate()]);
  });

  it('includes maneuver candidates when a vocabulary and matching picks are both present', () => {
    const candidates = buildCandidateList({
      opponents: [{ id: 'opp1', name: 'Goblin', distanceSquares: 5 }],
      readyActions: [],
      turnState: { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null },
      maneuverVocabulary: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }],
      maneuverPicks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }],
    });
    expect(candidates).toContainEqual({ id: 'maneuver:trip:opp1', type: 'maneuver', slug: 'trip', targetId: 'opp1', cost: 1, summary: 'Trip vs Goblin — r' });
  });

  it('includes affordable spell candidates alongside strikes', () => {
    const spiritBlast = { id: 'sp1', slug: 'spirit-blast', label: 'Spirit Blast', cost: 2, rangeSquares: 6, save: 'fortitude', basic: true };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readySpells: [spiritBlast], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'cast:spirit-blast:opp1', 'endTurn']);
  });

  it('omits a spell that the remaining action budget cannot afford', () => {
    const spiritBlast = { id: 'sp1', slug: 'spirit-blast', label: 'Spirit Blast', cost: 2, rangeSquares: 6, save: 'fortitude', basic: true };
    const turnState = { actionsRemaining: 1, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readySpells: [spiritBlast], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'endTurn']);
  });

  it('includes an affordable area-spell candidate alongside strikes', () => {
    const quench = {
      id: 'sp3', slug: 'quench', label: 'Quench', cost: 2, save: 'fortitude', basic: true, entryId: 'entry1',
      placements: [{ centerType: 'self', centerId: null, affected: [{ id: 'opp1', name: 'Fighter' }] }]
    };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyAreaSpells: [quench], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'castArea:quench:self', 'endTurn']);
  });

  it('includes an affordable attack-roll spell candidate alongside strikes', () => {
    const rayOfFrost = { id: 'sp4', slug: 'ray-of-frost', label: 'Ray of Frost', cost: 1, rangeSquares: 6, entryId: 'entry1' };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyAttackSpells: [rayOfFrost], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'castAttack:ray-of-frost:opp1', 'endTurn']);
  });

  it('includes an affordable debuff spell candidate alongside strikes', () => {
    const fear = {
      id: 'sp5', slug: 'fear', label: 'Fear', cost: 2, rangeSquares: 6, save: 'will', entryId: 'entry1',
      conditionsByOutcome: { failure: [{ slug: 'frightened', value: 2 }] }
    };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyDebuffSpells: [fear], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'castDebuff:fear:opp1', 'endTurn']);
  });

  it('includes an affordable breath weapon candidate alongside strikes', () => {
    const poisonBreath = {
      itemId: 'item1', slug: 'poison-breath', label: 'Poison Breath', cost: 2,
      damageFormula: '13d6', damageType: 'poison', save: 'fortitude', dc: 31,
      placements: [{ centerType: 'opponent', centerId: 'opp1', affected: [{ id: 'opp1', name: 'Fighter' }] }]
    };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyBreathWeapons: [poisonBreath], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'breathWeapon:poison-breath:opponent:opp1', 'endTurn']);
  });

  it('includes an affordable heal spell candidate alongside strikes', () => {
    const heal = { id: 'sp6', slug: 'heal', label: 'Heal', cost: 1, rangeSquares: 1, entryId: 'entry1' };
    const injuredAlly = { id: 'ally1', name: 'Cleric', distanceSquares: 1, hp: 40, maxHp: 100 };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyHealSpells: [heal], allies: [injuredAlly], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'castHeal:heal:ally1', 'endTurn']);
  });

  it('includes an affordable tier-scaling area spell candidate alongside strikes', () => {
    const tier1 = {
      id: 'sp7', slug: 'wronged-monks-wrath-1action', label: "Wronged Monk's Wrath (1 action)",
      cost: 1, save: 'reflex', basic: true, entryId: 'entry1',
      placements: [{ centerType: 'self', centerId: null, affected: [{ id: 'opp1', name: 'Fighter' }] }]
    };
    const turnState = { actionsRemaining: 3, mapIncrement: 0 };
    const candidates = buildCandidateList({ opponents: [opponent], readyActions: [claw], readyTierScalingAreaSpells: [tier1], turnState, hazard: null, hasRangedOrReach: false });
    expect(candidates.map((c) => c.id)).toEqual(['strike:claw:opp1', 'castAreaTier:wronged-monks-wrath-1action:self', 'endTurn']);
  });
});

describe('applyCandidateToTurnState', () => {
  // #909: maneuverPicks is fetched once per turn and must survive every
  // action's turn-state transition, or the next decision iteration would
  // see `null` again and re-ask the reasoning model.
  it('carries maneuverPicks through unchanged', () => {
    const picks = [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' }];
    const next = applyCandidateToTurnState(
      { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: picks },
      { id: 'maneuver:trip:opp1', type: 'maneuver', cost: 1 },
    );
    expect(next).toEqual({ actionsRemaining: 2, mapIncrement: 0, maneuverPicks: picks });
  });


  it('decrements actionsRemaining by the candidate\'s cost', () => {
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { type: 'stride', cost: 1 });
    expect(next).toEqual({ actionsRemaining: 2, mapIncrement: 0 });
  });

  it('increments mapIncrement only for a strike', () => {
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, { type: 'strike', cost: 1 });
    expect(next).toEqual({ actionsRemaining: 2, mapIncrement: 1, attackActionUsed: true });
  });

  it('zeroes actionsRemaining for endTurn regardless of what remained', () => {
    const next = applyCandidateToTurnState({ actionsRemaining: 2, mapIncrement: 1 }, { type: 'endTurn', cost: 0 });
    expect(next).toEqual({ actionsRemaining: 0, mapIncrement: 1 });
  });

  it('decrements actionsRemaining by a spell\'s own cost and never touches mapIncrement', () => {
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 1 }, { type: 'cast', cost: 2 });
    expect(next).toEqual({ actionsRemaining: 1, mapIncrement: 1 });
  });

  it('increments mapIncrement by the total strike count of a multi-strike bundle', () => {
    const candidate = {
      type: 'multiStrike', cost: 2,
      strikes: [{ actionSlug: 'claw', count: 2 }, { actionSlug: 'tail', count: 1 }]
    };
    const next = applyCandidateToTurnState({ actionsRemaining: 3, mapIncrement: 0 }, candidate);
    expect(next).toEqual({ actionsRemaining: 1, mapIncrement: 3, attackActionUsed: true });
  });

  // #940: Trip/Shove/Grapple/Disarm carry the attack trait, so each counts
  // toward the multiple attack penalty; Demoralize does not.
  for (const slug of ['trip', 'shove', 'grapple', 'disarm']) {
    it(`bumps mapIncrement by 1 for a ${slug} maneuver candidate`, () => {
      const next = applyCandidateToTurnState(
        { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null },
        { type: 'maneuver', slug, cost: 1 },
      );
      expect(next.mapIncrement).toBe(1);
      expect(next.actionsRemaining).toBe(2);
    });
  }

  it('does not bump mapIncrement for a demoralize maneuver candidate', () => {
    const next = applyCandidateToTurnState(
      { actionsRemaining: 3, mapIncrement: 1, maneuverPicks: null },
      { type: 'maneuver', slug: 'demoralize', cost: 1 },
    );
    expect(next.mapIncrement).toBe(1);
  });

  it('accumulates mapIncrement across a mix of strikes and maneuvers in the same turn', () => {
    let state = { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null };
    state = applyCandidateToTurnState(state, { type: 'strike', cost: 1 });
    state = applyCandidateToTurnState(state, { type: 'maneuver', slug: 'trip', cost: 1 });
    expect(state.mapIncrement).toBe(2);
    state = applyCandidateToTurnState(state, { type: 'maneuver', slug: 'demoralize', cost: 1 });
    expect(state).toEqual({ actionsRemaining: 0, mapIncrement: 2, maneuverPicks: null, attackActionUsed: true });
  });
});

describe('maneuverHasAttackTrait (#940)', () => {
  it('is true for the four attack-trait maneuvers and false for demoralize/unknown slugs', () => {
    expect(['trip', 'shove', 'grapple', 'disarm'].map(maneuverHasAttackTrait)).toEqual([true, true, true, true]);
    expect(maneuverHasAttackTrait('demoralize')).toBe(false);
    expect(maneuverHasAttackTrait(undefined)).toBe(false);
    expect(maneuverHasAttackTrait('feint')).toBe(false);
  });
});

describe('buildDecisionContext', () => {
  it('shapes self/opponents/candidates/roundNumber for a provider, trimming candidates to id+summary', () => {
    const context = buildDecisionContext({
      self: { name: 'Yamaraj', hp: 40 },
      opponents: [{ id: 'opp1', name: 'Fighter', distanceSquares: 1, hp: 30 }],
      candidates: [{ id: 'strike:claw:opp1', type: 'strike', actionSlug: 'claw', targetId: 'opp1', variantIndex: 0, cost: 1, summary: 'Claw vs Fighter (variant 0)' }],
      roundNumber: 2
    });
    expect(context).toEqual({
      self: { name: 'Yamaraj', hp: 40 },
      opponents: [{ id: 'opp1', name: 'Fighter', distanceSquares: 1, hp: 30 }],
      allies: [],
      candidates: [{ id: 'strike:claw:opp1', summary: 'Claw vs Fighter (variant 0)' }],
      roundNumber: 2
    });
  });

  it('includes allies when given (#132)', () => {
    const context = buildDecisionContext({
      self: { name: 'Yamaraj', hp: 40 },
      opponents: [],
      allies: [{ id: 'ally1', name: 'Cleric', distanceSquares: 1, hp: 40, maxHp: 100 }],
      candidates: [],
      roundNumber: 2
    });
    expect(context.allies).toEqual([{ id: 'ally1', name: 'Cleric', distanceSquares: 1, hp: 40, maxHp: 100 }]);
  });
});

describe('seek candidate (#616)', () => {
  const turnState = { actionsRemaining: 3, mapIncrement: 0 };
  const seekTargets = [{ id: 'pc1', name: 'Rogue' }];
  const ids = (list) => list.map((c) => c.id);

  it('is offered, cost 1, when the hostile has seekable sneakers and no targetable opponent', () => {
    const list = buildCandidateList({ opponents: [], readyActions: [], seekTargets, turnState });
    const seek = list.find((c) => c.id === 'seek');
    expect(seek).toMatchObject({ type: 'seek', cost: 1 });
    expect(seek.summary).toContain('Rogue');
  });

  it('is not offered when there are no seekable sneakers', () => {
    expect(ids(buildCandidateList({ opponents: [], readyActions: [], turnState }))).not.toContain('seek');
  });

  it('is not offered when a targetable opponent exists', () => {
    const opponents = [{ id: 'o', name: 'Fighter', distanceSquares: 1, hp: 10, hasLineOfSight: true }];
    expect(ids(buildCandidateList({ opponents, readyActions: [], seekTargets, turnState }))).not.toContain('seek');
  });

  it('is not offered with no actions left, and costs one action when applied', () => {
    const none = buildCandidateList({ opponents: [], readyActions: [], seekTargets, turnState: { actionsRemaining: 0, mapIncrement: 0 } });
    expect(ids(none)).toEqual(['endTurn']);
    const seek = { id: 'seek', type: 'seek', cost: 1 };
    expect(applyCandidateToTurnState(turnState, seek)).toEqual({ actionsRemaining: 2, mapIncrement: 0 });
  });
});

describe('buildManeuverVocabulary', () => {
  const inReach = { id: 'opp1', name: 'Goblin', distanceSquares: 1, hasLineOfSight: true, sizeOk: { trip: true, shove: true, grapple: true, disarm: true }, demoralizeImmune: false };
  const outOfMeleeReach = { id: 'opp2', name: 'Archer', distanceSquares: 2, hasLineOfSight: true, sizeOk: { trip: true, shove: true, grapple: true, disarm: true }, demoralizeImmune: false };
  const eligibleAttacker = {
    maneuvers: {
      trip: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES },
      shove: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES },
      grapple: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES },
      disarm: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES },
      demoralize: { eligible: true, reachSquares: DEMORALIZE_RANGE_SQUARES },
    },
  };

  it('offers all four melee maneuvers against an in-reach opponent', () => {
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [inReach] });
    expect(vocabulary).toEqual([
      { type: 'maneuver', slug: 'trip', targetId: 'opp1' },
      { type: 'maneuver', slug: 'shove', targetId: 'opp1' },
      { type: 'maneuver', slug: 'grapple', targetId: 'opp1' },
      { type: 'maneuver', slug: 'disarm', targetId: 'opp1' },
      { type: 'maneuver', slug: 'demoralize', targetId: 'opp1' },
    ]);
  });

  it('excludes melee maneuvers (but not demoralize) against an opponent beyond melee reach', () => {
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [outOfMeleeReach] });
    expect(vocabulary).toEqual([{ type: 'maneuver', slug: 'demoralize', targetId: 'opp2' }]);
  });

  it('excludes a maneuver the attacker is not eligible for at all', () => {
    const noAthletics = {
      maneuvers: {
        ...eligibleAttacker.maneuvers,
        trip: { eligible: false, reachSquares: AGENT_MELEE_REACH_SQUARES },
      },
    };
    const vocabulary = buildManeuverVocabulary({ attacker: noAthletics, opponents: [inReach] });
    expect(vocabulary.some((v) => v.slug === 'trip')).toBe(false);
  });

  it('excludes a target the attacker cannot see', () => {
    const blocked = { ...inReach, hasLineOfSight: false };
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [blocked] });
    expect(vocabulary).toEqual([]);
  });

  it('excludes trip/shove/grapple/disarm (but not demoralize) against a too-large target', () => {
    const tooLarge = { ...inReach, sizeOk: { trip: false, shove: false, grapple: false, disarm: false } };
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [tooLarge] });
    expect(vocabulary).toEqual([{ type: 'maneuver', slug: 'demoralize', targetId: 'opp1' }]);
  });

  it('excludes demoralize against a currently-immune target, leaving the melee maneuvers', () => {
    const immune = { ...inReach, demoralizeImmune: true };
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [immune] });
    expect(vocabulary.map((v) => v.slug)).toEqual(['trip', 'shove', 'grapple', 'disarm']);
  });

  it('excludes disarm (only) against a target holding no item', () => {
    const emptyHanded = { ...inReach, holdsItem: false };
    const vocabulary = buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [emptyHanded] });
    expect(vocabulary.map((v) => v.slug)).toEqual(['trip', 'shove', 'grapple', 'demoralize']);
  });

  it('returns an empty array for no opponents at all', () => {
    expect(buildManeuverVocabulary({ attacker: eligibleAttacker, opponents: [] })).toEqual([]);
  });

  // #911: Sly Disarm's skill substitution rides on the vocabulary entry so
  // execution never re-derives it; the base skill is left implicit.
  it('carries an attacker-resolved substitute skill through onto the vocabulary entry', () => {
    const attackerWithSlyDisarm = {
      maneuvers: {
        ...eligibleAttacker.maneuvers,
        disarm: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES, skill: 'thievery' },
      },
    };
    const vocabulary = buildManeuverVocabulary({ attacker: attackerWithSlyDisarm, opponents: [inReach] });
    expect(vocabulary.find((v) => v.slug === 'disarm')).toEqual({ type: 'maneuver', slug: 'disarm', targetId: 'opp1', skill: 'thievery' });
  });

  it('omits skill when the attacker uses the maneuver\'s own base skill', () => {
    const attackerBase = {
      maneuvers: {
        ...eligibleAttacker.maneuvers,
        trip: { eligible: true, reachSquares: AGENT_MELEE_REACH_SQUARES, skill: 'athletics' },
        demoralize: { eligible: true, reachSquares: DEMORALIZE_RANGE_SQUARES, skill: 'intimidation' },
      },
    };
    const vocabulary = buildManeuverVocabulary({ attacker: attackerBase, opponents: [inReach] });
    expect(vocabulary.every((v) => !('skill' in v))).toBe(true);
  });
});

describe('buildManeuverCandidates', () => {
  const maneuverVocabulary = [
    { type: 'maneuver', slug: 'trip', targetId: 'opp1' },
    { type: 'maneuver', slug: 'demoralize', targetId: 'opp1' },
  ];
  const opponents = [{ id: 'opp1', name: 'Goblin' }];

  it('builds a candidate for each pick that matches the vocabulary, with the rationale in its summary', () => {
    const candidates = buildManeuverCandidates({
      maneuverVocabulary,
      maneuverPicks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'Knock it down.' }],
      opponents,
    });
    expect(candidates).toEqual([
      { id: 'maneuver:trip:opp1', type: 'maneuver', slug: 'trip', targetId: 'opp1', cost: 1, summary: 'Trip vs Goblin — Knock it down.' },
    ]);
  });

  it('drops a pick whose targetId does not match any vocabulary entry for that slug', () => {
    const candidates = buildManeuverCandidates({
      maneuverVocabulary,
      maneuverPicks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp-not-offered', rationale: 'x' }],
      opponents,
    });
    expect(candidates).toEqual([]);
  });

  it('drops a pick for a slug never in the vocabulary at all', () => {
    const candidates = buildManeuverCandidates({
      maneuverVocabulary,
      maneuverPicks: [{ type: 'maneuver', slug: 'shove', targetId: 'opp1', rationale: 'x' }],
      opponents,
    });
    expect(candidates).toEqual([]);
  });

  it('ignores junk entries and collapses duplicate picks into one candidate', () => {
    const pick = { type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' };
    const candidates = buildManeuverCandidates({ maneuverVocabulary, maneuverPicks: [null, 'x', pick, pick], opponents });
    expect(candidates.map((c) => c.id)).toEqual(['maneuver:trip:opp1']);
  });

  it('returns an empty array when maneuverPicks is null (not yet fetched this turn)', () => {
    expect(buildManeuverCandidates({ maneuverVocabulary, maneuverPicks: null, opponents })).toEqual([]);
  });

  it('carries the matched vocabulary entry\'s skill onto the candidate (#911)', () => {
    const candidates = buildManeuverCandidates({
      maneuverVocabulary: [{ type: 'maneuver', slug: 'disarm', targetId: 'opp1', skill: 'thievery' }],
      maneuverPicks: [{ type: 'maneuver', slug: 'disarm', targetId: 'opp1', rationale: 'x' }],
      opponents,
    });
    expect(candidates).toEqual([
      { id: 'maneuver:disarm:opp1', type: 'maneuver', slug: 'disarm', targetId: 'opp1', skill: 'thievery', cost: 1, summary: 'Disarm vs Goblin — x' },
    ]);
  });

  it('drops a pick whose target is no longer in the opponents list', () => {
    const candidates = buildManeuverCandidates({
      maneuverVocabulary,
      maneuverPicks: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'x' }],
      opponents: [],
    });
    expect(candidates).toEqual([]);
  });
});

describe('MANEUVER_DEFS', () => {
  it('covers exactly the five PF2e basic maneuvers', () => {
    expect(Object.keys(MANEUVER_DEFS)).toEqual(['trip', 'shove', 'grapple', 'disarm', 'demoralize']);
  });
});

// #910: feat/class-action vocabulary + candidates.
describe('buildFeatVocabulary', () => {
  it('builds a self-effect vocabulary entry with targetId null', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [{ itemId: 'i1', slug: 'rage', name: 'Rage', cost: 1, replacesStance: null, traits: [] }],
      compositeEntries: [],
    });
    expect(vocabulary).toEqual([
      { type: 'feat', kind: 'selfEffect', itemId: 'i1', slug: 'rage', name: 'Rage', cost: 1, targetId: null, replacesStance: null, traits: [], effectSummary: null, durationLabel: null, frequencyLabel: null },
    ]);
  });

  it('carries effectSummary/durationLabel/frequencyLabel through onto a self-effect vocabulary entry (#914)', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [{ itemId: 'i1', slug: 'raise-a-shield', name: 'Raise a Shield', cost: 1, replacesStance: null, traits: [], effectSummary: '+ac', durationLabel: '1 rounds', frequencyLabel: '1/hour' }],
      compositeEntries: [],
    });
    expect(vocabulary[0]).toMatchObject({ effectSummary: '+ac', durationLabel: '1 rounds', frequencyLabel: '1/hour' });
  });

  it('builds a composite vocabulary entry with a real targetId', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [],
      compositeEntries: [{ itemId: 'i2', slug: 'lunge', name: 'Lunge', cost: 1, targetId: 'opp1', traits: [] }],
    });
    expect(vocabulary).toEqual([
      { type: 'feat', kind: 'composite', itemId: 'i2', slug: 'lunge', name: 'Lunge', cost: 1, targetId: 'opp1', traits: [] },
    ]);
  });

  it('builds a targetedSelfEffect vocabulary entry with a real targetId (#922)', () => {
    const vocabulary = buildFeatVocabulary({
      targetedSelfEffectEntries: [{ itemId: 'i4', slug: 'hunt-prey', name: 'Hunt Prey', cost: 1, targetId: 'opp1', traits: [], effectSummary: 'mark prey: +bonuses vs Goblin' }],
    });
    expect(vocabulary).toEqual([
      { type: 'feat', kind: 'targetedSelfEffect', itemId: 'i4', slug: 'hunt-prey', name: 'Hunt Prey', cost: 1, targetId: 'opp1', traits: [], effectSummary: 'mark prey: +bonuses vs Goblin' },
    ]);
  });

  it('returns an empty array for no eligible entries at all', () => {
    expect(buildFeatVocabulary({ selfEffectEntries: [], compositeEntries: [] })).toEqual([]);
    expect(buildFeatVocabulary({})).toEqual([]);
  });

  it('carries replacesStance through for a stance that would replace an active one', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [{ itemId: 'i3', slug: 'gorilla-stance', name: 'Gorilla Stance', cost: 1, replacesStance: 'effect1', traits: ['stance'] }],
      compositeEntries: [],
    });
    expect(vocabulary[0].replacesStance).toBe('effect1');
  });

  it('drops flourish entries once a flourish action was used this turn (PF2e: one flourish per turn)', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [],
      compositeEntries: [
        { itemId: 'sc', slug: 'sudden-charge', name: 'Sudden Charge', cost: 2, targetId: 'opp1', traits: ['flourish'] },
        { itemId: 'lu', slug: 'lunge', name: 'Lunge', cost: 1, targetId: 'opp1', traits: [] },
      ],
      turnState: { flourishUsed: true },
    });
    expect(vocabulary.map((v) => v.slug)).toEqual(['lunge']);
  });

  it('drops stance entries once a stance action was used this turn (PF2e: no second stance action for 1 round)', () => {
    const vocabulary = buildFeatVocabulary({
      selfEffectEntries: [
        { itemId: 'g', slug: 'gorilla-stance', name: 'Gorilla Stance', cost: 1, replacesStance: null, traits: ['stance'] },
        { itemId: 'r', slug: 'rage', name: 'Rage', cost: 1, replacesStance: null, traits: [] },
      ],
      compositeEntries: [],
      turnState: { stanceUsed: true },
    });
    expect(vocabulary.map((v) => v.slug)).toEqual(['rage']);
  });
});

describe('buildFeatCandidates', () => {
  const featVocabulary = [
    { type: 'feat', kind: 'selfEffect', itemId: 'i1', slug: 'rage', name: 'Rage', cost: 1, targetId: null, replacesStance: null, traits: [] },
    { type: 'feat', kind: 'composite', itemId: 'i2', slug: 'lunge', name: 'Lunge', cost: 1, targetId: 'opp1', traits: [] },
  ];
  const opponents = [{ id: 'opp1', name: 'Goblin', distanceSquares: 2 }];

  it('builds a candidate for a matching self-effect pick, with the rationale in its summary', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'rage', targetId: null, rationale: 'Open raged.' }],
    });
    expect(candidates).toEqual([
      { id: 'feat:i1', type: 'feat', kind: 'selfEffect', itemId: 'i1', slug: 'rage', name: 'Rage', targetId: null, cost: 1, replacesStance: null, traits: [], summary: 'Rage — Open raged.' },
    ]);
  });

  it('puts the effect summary and duration into a self-effect candidate\'s summary alongside the rationale (#914)', () => {
    const candidates = buildFeatCandidates({
      featVocabulary: [
        { type: 'feat', kind: 'selfEffect', itemId: 'i1', slug: 'raise-a-shield', name: 'Raise a Shield', cost: 1, targetId: null, replacesStance: null, traits: [], effectSummary: '+ac', durationLabel: '1 rounds', frequencyLabel: null },
      ],
      picks: [{ type: 'feat', slug: 'raise-a-shield', targetId: null, rationale: 'Shore up defense.' }],
    });
    expect(candidates[0].summary).toBe('Raise a Shield (+ac, 1 rounds) — Shore up defense.');
  });

  it('builds a candidate for a matching composite pick, keyed by itemId and targetId', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'lunge', targetId: 'opp1', rationale: 'Extend reach.' }],
    });
    expect(candidates).toEqual([
      { id: 'feat:i2:opp1', type: 'feat', kind: 'composite', itemId: 'i2', slug: 'lunge', name: 'Lunge', targetId: 'opp1', cost: 1, traits: [], summary: 'Lunge vs Goblin — Extend reach.' },
    ]);
  });

  it('builds a targetedSelfEffect candidate keyed by itemId and targetId, summarised by its effect (#922)', () => {
    const candidates = buildFeatCandidates({
      featVocabulary: [
        { type: 'feat', kind: 'targetedSelfEffect', itemId: 'hp', slug: 'hunt-prey', name: 'Hunt Prey', cost: 1, targetId: 'opp1', traits: [], effectSummary: 'mark prey: +bonuses vs Goblin' },
        { type: 'feat', kind: 'targetedSelfEffect', itemId: 'hp', slug: 'hunt-prey', name: 'Hunt Prey', cost: 1, targetId: 'opp2', traits: [], effectSummary: 'mark prey: +bonuses vs Orc' },
      ],
      opponents: [...opponents, { id: 'opp2', name: 'Orc', distanceSquares: 4 }],
      picks: [{ type: 'feat', slug: 'hunt-prey', targetId: 'opp2', rationale: 'Focus the orc.' }],
    });
    expect(candidates).toEqual([
      { id: 'feat:hp:opp2', type: 'feat', kind: 'targetedSelfEffect', itemId: 'hp', slug: 'hunt-prey', name: 'Hunt Prey', targetId: 'opp2', cost: 1, traits: [], summary: 'Hunt Prey (mark prey: +bonuses vs Orc) — Focus the orc.' },
    ]);
  });

  it('treats a missing/empty targetId on a self-effect pick as null', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'rage', targetId: '', rationale: 'r' }],
    });
    expect(candidates.map((c) => c.id)).toEqual(['feat:i1']);
  });

  it('drops a pick whose optional itemId/kind disagree with the vocabulary entry', () => {
    expect(buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'rage', itemId: 'other', targetId: null, rationale: 'x' }],
    })).toEqual([]);
    expect(buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'rage', kind: 'composite', targetId: null, rationale: 'x' }],
    })).toEqual([]);
  });

  it('drops a pick whose targetId does not match the vocabulary entry', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'lunge', targetId: 'opp-not-offered', rationale: 'x' }],
    });
    expect(candidates).toEqual([]);
  });

  it('drops a slug that is not in this request\'s vocabulary (even if valid elsewhere)', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [{ type: 'feat', slug: 'twin-feint', targetId: 'opp1', rationale: 'x' }],
    });
    expect(candidates).toEqual([]);
  });

  it('drops a composite pick whose opponent is no longer present', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents: [],
      picks: [{ type: 'feat', slug: 'lunge', targetId: 'opp1', rationale: 'x' }],
    });
    expect(candidates).toEqual([]);
  });

  it('ignores non-feat picks and junk entries, and dedupes repeated picks', () => {
    const candidates = buildFeatCandidates({
      featVocabulary, opponents,
      picks: [
        { type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'x' },
        null,
        'junk',
        { type: 'feat', slug: 'rage', targetId: null, rationale: 'a' },
        { type: 'feat', slug: 'rage', targetId: null, rationale: 'b' },
      ],
    });
    expect(candidates.map((c) => c.id)).toEqual(['feat:i1']);
  });

  it('returns an empty array when picks is null (not yet fetched this turn)', () => {
    expect(buildFeatCandidates({ featVocabulary, picks: null })).toEqual([]);
  });
});

describe('buildCandidateList feat candidates (#910)', () => {
  it('splices feat candidates in from the same persisted picks the maneuvers read', () => {
    const candidates = buildCandidateList({
      opponents: [{ id: 'opp1', name: 'Goblin', distanceSquares: 5 }],
      readyActions: [],
      turnState: { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null },
      maneuverVocabulary: [{ type: 'maneuver', slug: 'trip', targetId: 'opp1' }],
      featVocabulary: [{ type: 'feat', kind: 'selfEffect', itemId: 'i1', slug: 'rage', name: 'Rage', cost: 1, targetId: null, replacesStance: null, traits: [] }],
      maneuverPicks: [
        { type: 'maneuver', slug: 'trip', targetId: 'opp1', rationale: 'r' },
        { type: 'feat', slug: 'rage', targetId: null, rationale: 'r' },
      ],
    });
    expect(candidates.map((c) => c.id)).toEqual(expect.arrayContaining(['maneuver:trip:opp1', 'feat:i1']));
  });
});

describe('applyCandidateToTurnState feat candidates (#910)', () => {
  const base = { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [], flourishUsed: false, stanceUsed: false };

  it('charges the feat cost and adds the number of attacks actually made to MAP', () => {
    const next = applyCandidateToTurnState(base, { type: 'feat', kind: 'composite', cost: 2, traits: [], attacks: 2 });
    expect(next).toEqual({ ...base, actionsRemaining: 1, mapIncrement: 2, attackActionUsed: true });
  });

  it('adds no MAP for a self-effect feat', () => {
    const next = applyCandidateToTurnState(base, { type: 'feat', kind: 'selfEffect', cost: 1, traits: [] });
    expect(next).toEqual({ ...base, actionsRemaining: 2 });
  });

  it('records flourish and stance usage', () => {
    expect(applyCandidateToTurnState(base, { type: 'feat', cost: 2, traits: ['flourish'], attacks: 1 }).flourishUsed).toBe(true);
    expect(applyCandidateToTurnState(base, { type: 'feat', cost: 1, traits: ['stance'] }).stanceUsed).toBe(true);
  });
});

describe('buildNpcAbilityVocabulary (#915)', () => {
  const emanationAbility = {
    itemId: 'i1', slug: 'terrifying-display', name: 'Terrifying Display', mode: 'auto', cost: 2, summary: 'S1',
    affectsAllies: true, immuneIds: [],
    placements: [
      { centerType: 'self', centerId: null, affected: [{ id: 'opp1', name: 'Goblin' }, { id: 'opp2', name: 'Orc' }], affectedAllies: [] },
    ],
  };
  const singleTargetAbility = {
    itemId: 'i2', slug: 'vanths-curse', name: "Vanth's Curse", mode: 'reportOnly', cost: 2, summary: 'S2',
    rangeFeet: 5, immuneIds: [],
  };
  const opponents = [
    { id: 'opp1', name: 'Goblin', distanceSquares: 1, hasLineOfSight: true },
    { id: 'opp2', name: 'Orc', distanceSquares: 1, hasLineOfSight: true },
  ];

  it('offers an area ability once, at its best placement, affecting every enemy it hits', () => {
    const vocabulary = buildNpcAbilityVocabulary({ readyAreaAbilities: [emanationAbility], opponents, actionsRemaining: 3 });
    expect(vocabulary).toEqual([
      { type: 'npcAbility', itemId: 'i1', slug: 'terrifying-display', name: 'Terrifying Display', mode: 'auto', cost: 2, targetId: null, centerType: 'self', centerId: null, affectedIds: ['opp1', 'opp2'], summary: 'S1' },
    ]);
  });

  it('skips an area ability whose best placement affects no enemies', () => {
    const noHit = { ...emanationAbility, placements: [{ centerType: 'self', centerId: null, affected: [], affectedAllies: [] }] };
    expect(buildNpcAbilityVocabulary({ readyAreaAbilities: [noHit], opponents, actionsRemaining: 3 })).toEqual([]);
  });

  it('skips an area ability that would also catch an ally, when it affects allies at all', () => {
    const withAlly = { ...emanationAbility, placements: [{ centerType: 'self', centerId: null, affected: [{ id: 'opp1', name: 'Goblin' }], affectedAllies: [{ id: 'ally1', name: 'Gorilla' }] }] };
    expect(buildNpcAbilityVocabulary({ readyAreaAbilities: [withAlly], opponents, actionsRemaining: 3 })).toEqual([]);
    // "Each enemy in ..." spares allies, so they never block it.
    const enemiesOnly = { ...withAlly, affectsAllies: false };
    expect(buildNpcAbilityVocabulary({ readyAreaAbilities: [enemiesOnly], opponents, actionsRemaining: 3 }).map((v) => v.affectedIds)).toEqual([['opp1']]);
  });

  it('picks the placement catching the most enemies, then the fewest allies', () => {
    const burst = {
      ...emanationAbility, affectsAllies: true,
      placements: [
        { centerType: 'opponent', centerId: 'opp1', affected: [{ id: 'opp1', name: 'Goblin' }], affectedAllies: [] },
        { centerType: 'opponent', centerId: 'opp2', affected: [{ id: 'opp1', name: 'Goblin' }, { id: 'opp2', name: 'Orc' }], affectedAllies: [] },
      ],
    };
    const [entry] = buildNpcAbilityVocabulary({ readyAreaAbilities: [burst], opponents, actionsRemaining: 3 });
    expect(entry.affectedIds).toEqual(['opp1', 'opp2']);
    expect(entry.centerId).toBe('opp2');
  });

  it('prefers an ally-free placement over a bigger one that catches an ally', () => {
    const burst = {
      ...emanationAbility, affectsAllies: true,
      placements: [
        { centerType: 'opponent', centerId: 'opp2', affected: [{ id: 'opp1', name: 'Goblin' }, { id: 'opp2', name: 'Orc' }], affectedAllies: [{ id: 'ally1', name: 'A' }] },
        { centerType: 'opponent', centerId: 'opp1', affected: [{ id: 'opp1', name: 'Goblin' }], affectedAllies: [] },
      ],
    };
    const [entry] = buildNpcAbilityVocabulary({ readyAreaAbilities: [burst], opponents, actionsRemaining: 3 });
    expect(entry.centerId).toBe('opp1');
  });

  it('never counts a temporarily-immune (or trait-immune) creature as affected', () => {
    const vocabulary = buildNpcAbilityVocabulary({ readyAreaAbilities: [{ ...emanationAbility, immuneIds: ['opp1'] }], opponents, actionsRemaining: 3 });
    expect(vocabulary[0].affectedIds).toEqual(['opp2']);
    const single = buildNpcAbilityVocabulary({ readySingleTargetAbilities: [{ ...singleTargetAbility, immuneIds: ['opp1'] }], opponents, actionsRemaining: 3 });
    expect(single.map((v) => v.targetId)).toEqual(['opp2']);
  });

  it('offers a single-target ability once per in-range, visible opponent', () => {
    const vocabulary = buildNpcAbilityVocabulary({ readySingleTargetAbilities: [singleTargetAbility], opponents: [...opponents, { id: 'far', name: 'Far', distanceSquares: 2, hasLineOfSight: true }, { id: 'hid', name: 'Hid', distanceSquares: 1, hasLineOfSight: false }], actionsRemaining: 3 });
    expect(vocabulary).toEqual([
      { type: 'npcAbility', itemId: 'i2', slug: 'vanths-curse', name: "Vanth's Curse", mode: 'reportOnly', cost: 2, targetId: 'opp1', affectedIds: ['opp1'], summary: 'S2' },
      { type: 'npcAbility', itemId: 'i2', slug: 'vanths-curse', name: "Vanth's Curse", mode: 'reportOnly', cost: 2, targetId: 'opp2', affectedIds: ['opp2'], summary: 'S2' },
    ]);
  });

  it('excludes an ability whose cost exceeds actions remaining', () => {
    expect(buildNpcAbilityVocabulary({ readyAreaAbilities: [emanationAbility], opponents, actionsRemaining: 1 })).toEqual([]);
  });

  it('caps the vocabulary at 8 entries, most-enemies-affected first', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ ...singleTargetAbility, itemId: `s${i}`, slug: `ability-${i}`, cost: 1 }));
    const vocabulary = buildNpcAbilityVocabulary({ readyAreaAbilities: [emanationAbility], readySingleTargetAbilities: many, opponents: [opponents[0]], actionsRemaining: 3 });
    expect(vocabulary).toHaveLength(8);
    expect(vocabulary[0].slug).toBe('terrifying-display');
  });
});

describe('buildNpcAbilityCandidates (#915)', () => {
  const npcAbilityVocabulary = [
    { type: 'npcAbility', itemId: 'i1', slug: 'terrifying-display', name: 'Terrifying Display', mode: 'auto', cost: 2, targetId: null, affectedIds: ['opp1', 'opp2'], summary: 'will DC 27' },
    { type: 'npcAbility', itemId: 'i2', slug: 'vanths-curse', name: "Vanth's Curse", mode: 'reportOnly', cost: 2, targetId: 'opp1', affectedIds: ['opp1'], summary: 'will DC 25' },
  ];
  const opponents = [{ id: 'opp1', name: 'Goblin', distanceSquares: 1 }];

  it('matches an area pick on (slug, null targetId) and a single-target pick on (slug, targetId)', () => {
    const candidates = buildNpcAbilityCandidates({
      npcAbilityVocabulary, opponents,
      picks: [
        { type: 'npcAbility', slug: 'terrifying-display', targetId: null, rationale: 'Scare them.' },
        { type: 'npcAbility', slug: 'vanths-curse', targetId: 'opp1', rationale: 'Curse.' },
      ],
    });
    expect(candidates).toEqual([
      { id: 'npcAbility:i1', type: 'npcAbility', itemId: 'i1', slug: 'terrifying-display', name: 'Terrifying Display', mode: 'auto', targetId: null, affectedIds: ['opp1', 'opp2'], cost: 2, summary: 'Terrifying Display (will DC 27) — Scare them.' },
      { id: 'npcAbility:i2:opp1', type: 'npcAbility', itemId: 'i2', slug: 'vanths-curse', name: "Vanth's Curse", mode: 'reportOnly', targetId: 'opp1', affectedIds: ['opp1'], cost: 2, summary: "Vanth's Curse vs Goblin (will DC 25) — Curse." },
    ]);
  });

  it('drops mismatched, non-npcAbility, junk and duplicate picks, and a single-target pick whose opponent is gone', () => {
    expect(buildNpcAbilityCandidates({
      npcAbilityVocabulary, opponents: [],
      picks: [
        null, 'junk',
        { type: 'feat', slug: 'terrifying-display', targetId: null },
        { type: 'npcAbility', slug: 'terrifying-display', targetId: 'opp1' },
        { type: 'npcAbility', slug: 'terrifying-display', itemId: 'other', targetId: null },
        { type: 'npcAbility', slug: 'vanths-curse', targetId: 'opp1' },
        { type: 'npcAbility', slug: 'terrifying-display', targetId: '' },
        { type: 'npcAbility', slug: 'terrifying-display', targetId: null },
      ],
    }).map((c) => c.id)).toEqual(['npcAbility:i1']);
  });

  it('returns [] before picks are fetched', () => {
    expect(buildNpcAbilityCandidates({ npcAbilityVocabulary, picks: null })).toEqual([]);
  });

  it('is spliced into buildCandidateList from the same persisted picks', () => {
    const candidates = buildCandidateList({
      opponents, readyActions: [],
      turnState: { actionsRemaining: 3, mapIncrement: 0, maneuverPicks: null },
      npcAbilityVocabulary,
      maneuverPicks: [{ type: 'npcAbility', slug: 'terrifying-display', targetId: null, rationale: 'r' }],
    });
    expect(candidates.map((c) => c.id)).toContain('npcAbility:i1');
  });
});

describe("Devise a Stratagem candidates (#990)", () => {
  const entry = (stratagem) => ({
    itemId: "ds1", slug: `devise-a-stratagem:${stratagem}`, baseSlug: "devise-a-stratagem", stratagem,
    name: "Devise a Stratagem", cost: 1, targetId: "t1", effectSummary: `${stratagem} summary`,
  });
  const vocab = () => buildFeatVocabulary({ targetedSelfEffectEntries: [entry("attack"), entry("skill"), entry("defensive")] });

  it("buildFeatVocabulary carries stratagem and baseSlug; entries without one are unchanged", () => {
    const v = vocab();
    expect(v[1]).toMatchObject({ slug: "devise-a-stratagem:skill", baseSlug: "devise-a-stratagem", stratagem: "skill" });
    const plain = buildFeatVocabulary({ targetedSelfEffectEntries: [{ itemId: "h", slug: "hunt-prey", name: "Hunt Prey", cost: 1, targetId: "t1" }] });
    expect(plain[0]).not.toHaveProperty("stratagem");
    expect(plain[0]).not.toHaveProperty("baseSlug");
  });

  it("each stratagem pick is its own candidate id with the base slug and stratagem; a bare base slug matches nothing", () => {
    const opponents = [{ id: "t1", name: "Orc" }];
    const picks = [
      { type: "feat", slug: "devise-a-stratagem:skill", targetId: "t1", rationale: "r" },
      { type: "feat", slug: "devise-a-stratagem:defensive", targetId: "t1", rationale: "r" },
      { type: "feat", slug: "devise-a-stratagem", targetId: "t1", rationale: "r" },
    ];
    const c = buildFeatCandidates({ featVocabulary: vocab(), picks, opponents });
    expect(c.map((x) => x.id)).toEqual(["feat:ds1:t1:skill", "feat:ds1:t1:defensive"]);
    expect(c[0]).toMatchObject({ slug: "devise-a-stratagem", stratagem: "skill", kind: "targetedSelfEffect" });
  });

  it("maneuver summaries gain the payoff note from the opponent", () => {
    const maneuverVocabulary = [{ type: 'maneuver', slug: 'demoralize', targetId: 't1' }];
    const maneuverPicks = [{ type: 'maneuver', slug: 'demoralize', targetId: 't1' }];
    const [c] = buildManeuverCandidates({ maneuverVocabulary, maneuverPicks, opponents: [{ id: 't1', name: 'Orc', maneuverNotes: { demoralize: '+1 Devise a Stratagem' } }] });
    expect(c.summary).toBe('Demoralize vs Orc (+1 Devise a Stratagem)');
  });
});

describe('buildDecisionContext knownInfo pass-through (#1109)', () => {
  it('passes an opponent knownInfo line through untouched', () => {
    const opponents = [{ id: 'o1', name: 'Foe', knownInfo: ['highest weakness: fire 5'] }];
    const context = buildDecisionContext({ self: {}, opponents, candidates: [], roundNumber: 1 });
    expect(context.opponents[0].knownInfo).toEqual(['highest weakness: fire 5']);
  });
});

// #3710: buildCandidateList drops a walking Stride the turn already refused. The turn state is the live shape getAgentTurnState returns.
describe('buildCandidateList: refused Strides (#3710)', () => {
  const opp = (id, distanceSquares) => ({ id, name: id, distanceSquares });
  const base = () => ({ opponents: [opp('a', 6), opp('b', 7)], readyActions: [], hasRangedOrReach: false });
  it('keeps every Stride when nothing is refused (plain and live-shaped state)', () => {
    expect(buildCandidateList({ ...base(), turnState: initAgentTurnState() }).map((c) => c.id)).toEqual(['stride:approach:a', 'stride:approach:b', 'endTurn']);
    expect(buildCandidateList({ ...base(), turnState: { ...initAgentTurnState(), refusedStrides: [] } }).map((c) => c.id)).toEqual(['stride:approach:a', 'stride:approach:b', 'endTurn']);
  });
  it('drops only the refused (posture, target)', () => {
    const turnState = { ...initAgentTurnState(), refusedStrides: [{ posture: 'approach', targetId: 'a' }] };
    expect(buildCandidateList({ ...base(), turnState }).map((c) => c.id)).toEqual(['stride:approach:b', 'endTurn']);
  });
  it('a refused retreat leaves the approach to another foe', () => {
    const turnState = { ...initAgentTurnState(), refusedStrides: [{ posture: 'retreat', targetId: 'a' }] };
    const out = buildCandidateList({ opponents: [opp('a', 1), opp('b', 6)], readyActions: [], hasRangedOrReach: true, turnState });
    expect(out.map((c) => c.id)).toEqual(['stride:approach:b', 'endTurn']);
  });
  it('the cap of 8 drops every walking Stride but keeps take-off', () => {
    const turnState = { ...initAgentTurnState(), refusedStrides: Array.from({ length: 8 }, (_, i) => ({ posture: 'approach', targetId: `x${i}` })) };
    const takeoff = { id: 'fly:takeoff', type: 'stride', posture: 'takeoff', targetId: null, cost: 1 };
    expect(buildCandidateList({ ...base(), turnState, takeoff }).map((c) => c.id)).toEqual(['fly:takeoff', 'endTurn']);
  });
});
