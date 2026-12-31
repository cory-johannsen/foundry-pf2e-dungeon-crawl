/**
 * Pure combat-turn decision logic for agent-controlled combatants — no
 * Foundry API surface at all, so it's directly unit-testable with plain
 * objects. `dungeon-combat.mjs` is the only caller: it does every real
 * Combat/Actor/Token read (converting positions to `distanceSquares`, ready
 * actions to `{slug, label, variantCount, reachSquares}`, etc.) and owns
 * applying whichever candidate gets chosen back to the actual game — see
 * `docs/superpowers/specs/2026-09-20-agent-bridge-combat-ai-design.md`.
 */

import { affectedSegmentsOf } from "./troop-area-fanout.mjs"; // #4383
export { affectedSegmentsOf };
import { vocabularyCap } from "./vocabulary-caps.mjs"; // #3082
import { permitsCandidate } from "./restricted-quickened-merge.mjs"; // #2960
import { buildNpcSummonCandidates } from "./npc-summon-vocabulary.mjs";
import { pendingInfusionRecord } from './two-element-infusion.mjs'; // #2169
import { applyPendingSpellshape, modificationExecutable, pendingRecord, widenSpellRanges, withoutIdleSelfResistance } from './spellshape-pending.mjs';
import { riderMatches, riderNote } from './strike-target-riders.mjs'; // #2790
import { isEscapeCandidate } from './escape-block.mjs'; // #3111
import { withoutRefusedStrides } from './stride-refusal.mjs'; // #3710
import { withoutMoveActions } from './immobilized-candidates.mjs'; // #3828
import { traceOffer } from './offer-trace.mjs'; // #3735
import { summarisePlacement } from './area-geometry-note.mjs'; // #4242
import { dealtEnergy, lastCastFacts } from './cast-derived-choices.mjs'; // #3337
import { POWER_SOURCE_DAMAGE, readPowerSource, parsePowerSourceVariants } from './power-source.mjs'; // #4353

export const MAX_ACTIONS_PER_TURN = 3;
export const AGENT_MELEE_REACH_SQUARES = 1;

/** Whether `target` (an opponent, dungeon-combat.mjs's own `opponents`
 * entry) is a legitimate Strike/spell target: within `maxSquares` AND —
 * #91 — not blocked by a wall. `hasLineOfSight` is computed by
 * dungeon-combat.mjs (the only caller with real Scene/wall access, this
 * file has none at all); it's `false` only when that real check found a
 * blocked line, so a `target` that never carries the field at all (every
 * caller/test that predates #91) or carries `true` is always treated as
 * visible — distance is still the only gate for those, unchanged. */
export function withinRangeAndSight(target, maxSquares) {
  return (
    target.distanceSquares <= maxSquares && target.hasLineOfSight !== false
  );
}

/** Fresh per-turn bookkeeping — reset the instant an agent-controlled
 * combatant's turn becomes current. */
export function initAgentTurnState() {
  // #910: flourishUsed/stanceUsed enforce PF2e's "one flourish action per
  // turn" and "no second stance action for 1 round" (an agent's next turn
  // starts exactly one round later, so per-turn tracking is exact).
  // #947: finisherUsed -- "Once you use a finisher, you can't use actions
  // that have the attack trait for the rest of your turn."
  // #1188: excludedCandidates ({ abilitySlug, targetId } pairs a GM declined
  // this turn) and pendingConfirm (the confirmId of a soul-ability card still
  // waiting for the GM; the loop stops deciding while it is set).
  // #1120: pendingSpellshape ({ slug, modification, setAtAction } | null) -- a spellshape
  // feat's modification waiting for the next spell cast this turn; cleared when that
  // spell is cast or the turn ends unused.
  // #2169: pendingInfusion ({ slug, setAtAction } | null) -- Two-Element Infusion waiting for the next action; the next
  // action is the combined blast or the record is dropped ("if the next action you use is an Elemental Blast").
  // #1097: usedOnTargets ({ [abilityName]: targetId[] }) -- the once-per-turn
  // per-target limit of Focus Beauty; fresh (empty) every turn.
  // #1686: attackActionUsed -- an action with the attack trait has been taken this turn
  // (Overtake Soul's "hasn't used an action with the attack trait yet this turn").
  // #978: lastAction (the immediately preceding action this turn, for
  // last-action-gated follow-ups) and extraActions (restricted extra actions,
  // Quickened for Strike/Stride only) are per-turn too.
  return { actionsRemaining: MAX_ACTIONS_PER_TURN, mapIncrement: 0, maneuverPicks: null, flourishUsed: false, stanceUsed: false, finisherUsed: false, lastAction: null, extraActions: [], commanded: [], divineSlotCastThisTurn: false, excludedCandidates: [], pendingConfirm: null, pendingSpellshape: null, pendingInfusion: null, usedOnTargets: {}, attackActionUsed: false };
}

/**
 * #2332: the keys (`type`, `slug`, `targetId`, the grain the model's picks match at) of every entry in a turn's
 * vocabularies. The turn's picks are fetched once; the keys recorded with them say what the model was shown, so an
 * entry that becomes eligible later (Haul Away once a grab is recorded) is recognised as new and the picks are fetched
 * again. `lists` is an array of vocabulary arrays; junk entries are skipped.
 */
export function vocabularyKeys(lists) {
  const keys = new Set();
  for (const list of lists ?? []) {
    for (const v of Array.isArray(list) ? list : []) {
      if (v && typeof v === 'object' && v.slug) keys.add(`${v.type}\u0000${v.slug}\u0000${v.targetId ?? ''}`);
    }
  }
  return [...keys].sort();
}

const HIT_OUTCOMES = new Set(['success', 'criticalSuccess']);

/** #978: the damage types a Strike action deals, from the Strike's own
 * static weapon/item data -- never from the roll result, which
 * rollAndApplyStrikeAtVariant doesn't return (it returns only the outcome
 * string). A PC weapon keeps them on `system.damage` (damageType, and
 * damageType2 for versatile/dual dice); an NPC melee/ranged item on each
 * `system.damageRolls` entry. */
export function damageTypesForStrike(action) {
  const system = action?.item?.system;
  const types = [];
  const damage = system?.damage;
  if (damage) types.push(damage.damageType, damage.damageType2);
  for (const roll of Object.values(system?.damageRolls ?? {})) types.push(roll?.damageType);
  return [...new Set(types.filter((t) => typeof t === 'string' && t))];
}

/** #978: which `lastAction.type` an executed candidate records. */
export function lastActionTypeOf(candidate) {
  switch (candidate?.type) {
    case 'strike': case 'multiStrike': case 'npcStrike': case 'maneuver': case 'stride':
      return candidate.type;
    case 'npcMove':
      return candidate.kind === 'strike' ? 'npcStrike' : 'stride';
    case 'feat':
      // #1389: a Spellstrike (and Spell Swipe, Lunging, Distracting) is its own action type.
      return candidate.kind === 'spellstrike' ? 'spellstrike' : 'other';
    default:
      return String(candidate?.type ?? '').startsWith('cast') ? 'cast' : 'other';
  }
}

/**
 * #978: `turnState` with `lastAction` set to the action just executed. The
 * Strike data comes from the Strikes the action really made (`strikeRecords`,
 * each `{ slug, targetId, outcome, damageTypes }`, in order): `hit`/`degree`
 * from the returned outcome string, `damageTypes` from the Strike's own
 * weapon data (damageTypesForStrike, filled in by the caller). A multi-Strike
 * action records its final Strike plus `anyHit`/`allHit`. #3058: `hit` is "the Strike hit", `dealtDamage` is "it dealt damage after resistance and
 * immunity" (a record's `damaged: false` on a hit). `index` counts the
 * turn's actions.
 */
export function recordLastAction(turnState, { type, strikeRecords = [], spellstrike = null }) {
  const made = strikeRecords.filter((r) => r && r.outcome !== undefined);
  const last = made.at(-1);
  const hit = last ? HIT_OUTCOMES.has(last.outcome) : false;
  const strike = last
    ? {
        limb: last.slug ?? null,
        targetId: last.targetId ?? null,
        hit,
        degree: last.outcome ?? null,
        dealtDamage: hit && last.damaged !== false, // #3058: the damage really dealt (strike-damage-dealt.mjs measures `damaged`); an unmeasured record reads as the hit
        damageTypes: Array.isArray(last.damageTypes) ? [...last.damageTypes] : [],
        anyHit: made.some((r) => HIT_OUTCOMES.has(r.outcome)),
        allHit: made.every((r) => HIT_OUTCOMES.has(r.outcome)),
      }
    : null;
  return { ...turnState, lastAction: { type, index: (turnState.lastAction?.index ?? -1) + 1, strike, ...(spellstrike ? { spellstrike } : {}) } };
}

/** #978: the restricted extra actions still live at (`round`, `turn`);
 * malformed entries and entries past their `expiresAt` are dropped. */
export function liveExtraActions(extraActions, { round = 0, turn = 0 } = {}) {
  if (!Array.isArray(extraActions)) return [];
  return extraActions.filter((e) => {
    if (!e || !(e.count > 0)) return false;
    const at = e.expiresAt;
    if (!at) return true;
    return at.round > round || (at.round === round && at.turn >= turn);
  });
}

/** #978: whether a restricted extra action's `restrictTo` list permits
 * `candidate` (only cost-1 candidates spend one: Strike or Stride). #1967: and its `restrictToActions` names. */
export function extraActionPermits(extra, candidate) {
  if (!extra || candidate?.cost !== 1) return false;
  if (candidate.posture === 'takeoff' || candidate.posture === 'hover' || candidate.posture === 'land' || candidate.posture === 'landMount') return false; // #2917, #3256, #3643: a Fly is not a Stride
  // #1967: a named restriction (Chaotic Spawning: Ravenous Bites only) is a second check on the candidate's name; when `restrictTo` is
  // present too, both must permit. #2960: a merged entry carries `permits` (one per source): any one source's own check admits it.
  if (Array.isArray(extra.permits) && extra.permits.length) return extra.permits.some((p) => permitsCandidate(p, candidate));
  return permitsCandidate(extra, candidate);
}

/**
 * Movement-posture candidates. `approach` is offered for every opponent
 * beyond melee reach; `retreat` only for an opponent already close (within
 * melee reach + 1) and only when this combatant has some ranged/reach
 * option (a pure melee brawler never wants to back off); `reposition` once,
 * only when a `hazard` is given and within 1 square.
 */
export function buildMovementCandidates({ opponents, hazard = null, hasRangedOrReach = false, carrying = null, takeoff = null, landMount = null }) {
  const candidates = [];
  // #1385: a carrier whose move keeps its grab says whom it brings along.
  const along = carrying ? `, carrying ${carrying}` : '';
  for (const opponent of opponents) {
    if (opponent.distanceSquares > AGENT_MELEE_REACH_SQUARES) {
      candidates.push({
        id: `stride:approach:${opponent.id}`, type: 'stride', posture: 'approach',
        targetId: opponent.id, cost: 1, summary: `Move toward ${opponent.name}${along}`
      });
    } else if (hasRangedOrReach) {
      candidates.push({
        id: `stride:retreat:${opponent.id}`, type: 'stride', posture: 'retreat',
        targetId: opponent.id, cost: 1, summary: `Move away from ${opponent.name}${along}`
      });
    }
  }
  if (hazard && hazard.distanceSquares <= 1) {
    candidates.push({
      id: 'stride:reposition', type: 'stride', posture: 'reposition',
      targetId: null, cost: 1, summary: 'Move away from the nearby hazard'
    });
  }
  // #2917: the precomputed take-off Fly (flyer-takeoff.mjs), offered only to set up a legal dive.
  if (takeoff) candidates.push(takeoff);
  if (landMount) candidates.push(landMount); // #3643: the owner's AI lands its Marvelous Mount (mount-land.mjs)
  return candidates;
}

const LIGHT_WORDS = { dark: 'darkness', dim: 'dim light' };
const lightPhrase = (light, magical) => (light === 'dark' && magical ? 'magical darkness' : LIGHT_WORDS[light] ?? null);

/**
 * #1424: attach light facts to the stride candidates, as plain information
 * (no scoring, penalty or override). Stride candidates are posture-based --
 * there is no destination square at candidate time -- so the facts describe
 * the mover's CURRENT square (`light`, `magical`) and, for a stride toward or
 * away from an opponent, that opponent's square (`foeLight`, `foeMagical`) plus
 * both views (`myViewOfFoe`, `foeViewOfMe`: clear / concealed / hidden). The
 * summary gains a short suffix only when some fact is non-trivial. `facts` is
 * `{ self: { light, magical }, foes: { [opponentId]: { foeLight, foeMagical,
 * myViewOfFoe, foeViewOfMe } } }`; a missing/empty `facts` (setting off or
 * unreadable scene) returns the list unchanged. Never mutates its input.
 */
export function withLightFacts(candidates, facts) {
  if (!Array.isArray(candidates) || !facts || typeof facts !== 'object' || !facts.self || typeof facts.self !== 'object') return candidates;
  const self = facts.self;
  return candidates.map((c) => {
    if (!c || c.type !== 'stride') return c;
    const foe = c.targetId != null && facts.foes && typeof facts.foes === 'object' ? facts.foes[c.targetId] : null;
    const parts = [];
    const mine = lightPhrase(self.light, self.magical);
    if (mine) parts.push(`you are in ${mine}`);
    const added = { light: self.light, magical: Boolean(self.magical) };
    if (foe) {
      Object.assign(added, { foeLight: foe.foeLight, foeMagical: Boolean(foe.foeMagical), myViewOfFoe: foe.myViewOfFoe, foeViewOfMe: foe.foeViewOfMe });
      const theirs = lightPhrase(foe.foeLight, foe.foeMagical);
      if (theirs) parts.push(`target is in ${theirs}`);
      if (foe.myViewOfFoe && foe.myViewOfFoe !== 'clear') parts.push(`you see the target as ${foe.myViewOfFoe}`);
      if (foe.foeViewOfMe && foe.foeViewOfMe !== 'clear') parts.push(`the target sees you as ${foe.foeViewOfMe}`);
    }
    return { ...c, ...added, ...(parts.length ? { summary: `${c.summary} (${parts.join('; ')})` } : {}) };
  });
}

/**
 * One candidate per ready action x each opponent currently within that
 * action's own reach, at the strike variant matching the turn's current
 * `mapIncrement` (clamped to the action's own variant count — a standard
 * PF2e strike always has exactly 3: no penalty, -4/-5, -8/-10, confirmed
 * live against a real bestiary actor during planning).
 */
/** #4075: a target the light model reads as hidden to the actor (total darkness, no darkvision): RAW Hidden needs a DC 11 flat check before an attack, which the Strike executor rolls. */
const hiddenNote = (opponent, text) => (opponent?.visibility === 'hidden' && !text.includes('[hidden: DC 11') ? `${text} [hidden: DC 11 flat check first]` : text);

export function buildStrikeCandidates({ readyActions, opponents, mapIncrement, riders = [], grabHolds = {} }) {
  const candidates = [];
  for (const action of readyActions) {
    const variantIndex = Math.min(mapIncrement, action.variantCount - 1);
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, action.reachSquares)) continue;
      const summary = `${action.label} vs ${opponent.name} (variant ${variantIndex})`;
      // #2790: the reviewed rows whose Strike limb and target condition apply here add their note and mark the Strike preferred.
      const matched = riders.filter((row) => riderMatches(row, action, opponent));
      const marked = hiddenNote(opponent, opponent.markAnnotation ? `${summary} [${opponent.markAnnotation}]` : summary);
      // #1917: a Grab limb that already holds a different creature releases it; a free Grab limb is preferred over that.
      const held = grabHolds?.[String(action.slug ?? '').toLowerCase()];
      const releases = held && held.targetId !== opponent.id ? held : null;
      const freeGrabLimb = held === null && Object.entries(grabHolds ?? {}).some(([slug, h]) => slug !== String(action.slug ?? '').toLowerCase() && h && h.targetId !== opponent.id);
      const releaseNote = releases ? `Grab releases ${releases.name}` : null;
      candidates.push({
        id: `strike:${action.slug}:${opponent.id}`, type: 'strike',
        actionSlug: action.slug, targetId: opponent.id, variantIndex, cost: 1,
        // #922: an opponent this actor has marked (Hunt Prey, Devise a
        // Stratagem) -- tells the model the follow-up Strike is set up.
        summary: [marked, ...matched.map(riderNote), ...(releaseNote ? [releaseNote] : [])].join('; '),
        ...(matched.some((row) => row.preferred) || freeGrabLimb ? { preferred: true } : {})
      });
    }
  }
  return candidates;
}

/**
 * One candidate per ready single-target, save-based spell x each opponent
 * within that spell's range, provided the spell's own action cost fits the
 * actions still remaining this turn (unlike a strike, a spell's cost isn't
 * always 1, so this check can't wait for `buildCandidateList`'s exhausted
 * short-circuit).
 */
/** #2162: the spell facts the extraTargets eligibility reads (traits, duration, lower-rank castability), copied from a ready-list entry
 * when it carries them; an entry without them yields exactly the candidate it always did. */
const spellFacts = (spell) => ({
  ...(spell.traits !== undefined ? { traits: spell.traits } : {}),
  ...(spell.hasDuration !== undefined ? { hasDuration: spell.hasDuration } : {}),
  ...(spell.lowerRankCastable !== undefined ? { lowerRankCastable: spell.lowerRankCastable } : {}),
  ...(spell.damageTypes !== undefined ? { damageTypes: spell.damageTypes } : {}), // #2163: the damage types Chaotic Spell reads
  ...(spell.castRank !== undefined ? { castRank: spell.castRank } : {}), // #4038: the rank Energy Ablation grants
});

export function buildSpellCandidates({ readySpells, opponents, actionsRemaining }) {
  const candidates = [];
  for (const spell of readySpells) {
    if (spell.cost > actionsRemaining) continue;
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, spell.rangeSquares)) continue;
      candidates.push({
        id: `cast:${spell.slug}:${opponent.id}`, type: 'cast',
        spellId: spell.id, entryId: spell.entryId, targetId: opponent.id, cost: spell.cost,
        save: spell.save, basic: spell.basic,
        ...spellFacts(spell),
        summary: hiddenNote(opponent, `${spell.label} vs ${opponent.name}`) // #4132: a light-hidden opponent names the DC 11 flat check castSpellAndApplySave rolls first
      });
    }
  }
  return candidates;
}

/**
 * The tier-specific overrides for a #140-scoped tier-scaling area spell
 * (Wronged Monk's Wrath-shaped: same emanation/burst shape at every tier,
 * only the radius and damage grow with action cost), parsed from raw
 * description prose — there is no structured field for this at all, only
 * "If you use N actions to cast the spell, increase the size of the
 * emanation/area to X feet and the damage to YdZ ... damage[, and AdB ...
 * damage]." clauses, one per non-minimum tier. The spell's own minimum
 * tier (1 action, usually) is *not* included here — it comes from the
 * spell's already-structured `system.area`/`system.damage` fields instead,
 * matching #122's established "minimum tier = structured data" convention.
 * Keyed by cost (2, 3, ...); a spell with no matching clauses at all
 * returns `{}`.
 */
export function parseAreaSpellTierOverrides(descriptionHtml) {
  const tiers = {};
  const tierRegex = /If you use (\d)\s+actions?\s+to cast the spell,([^]*?)(?=If you use \d|<hr|<\/p>\s*$|$)/gi;
  let match;
  while ((match = tierRegex.exec(descriptionHtml))) {
    const cost = Number(match[1]);
    const clause = match[2];
    const radiusMatch = /(\d+)\s*feet/.exec(clause);
    const damageMatches = Array.from(
      clause.matchAll(/(\d+d\d+)\s+(\w+)\s+damage/gi),
    );
    if (!radiusMatch || !damageMatches.length) continue;
    tiers[cost] = {
      cost,
      radiusFeet: Number(radiusMatch[1]),
      damage: damageMatches.map((m) => ({
        formula: m[1],
        type: m[2].toLowerCase(),
      })),
    };
  }
  return tiers;
}

/**
 * The best-scoring placement among a set of precomputed options, or `null`
 * if none catch at least one opponent — an ally-only or empty blast simply
 * isn't a candidate. Scoring is lexicographic (#126, decided live):
 * maximize opponents hit first, then — only to break a tie on that count —
 * prefer whichever placement hits fewer allies. A placement is never passed
 * over for a strictly worse one just because it grazes one fewer ally; this
 * is not a net "enemies minus allies" score. Shared by
 * `buildAreaSpellCandidates` (#119/#126, one candidate per spell) and
 * `buildTierScalingAreaSpellCandidates` (#140, one candidate per
 * cost tier of the same spell) — both need the identical placement-scoring
 * rule, just applied to a different unit of "one candidate."
 */
/**
 * #4242: the rule each chooser applies when it picks the centre (the one line the GM note states beside the counts). The model never picks a centre: it
 * picks among candidates (one per spell or ability), so each states the rule of the code that built its candidate.
 */
export const CHOOSER_WHY = Object.freeze({
  areaSpell: "most foes caught, then fewest allies",
  breathWeapon: "most foes caught (allies are not counted)",
  npcArea: "most foes caught among the centres that catch none of its allies",
  basicBurst: "most foes caught among the centres that catch none of its allies",
});

/**
 * #4242: `{ placementNote }` for a candidate whose chosen placement carries a measurement, else `{}` (so a candidate built from mocked or unmeasured
 * placements is exactly what it was): the chosen placement summarised with its rows, and the (at most 3) other centres by foes caught then fewest allies.
 */
export function placementNoteOf(best, placements, why, label) {
  if (!best?.measure) return {};
  const others = (placements ?? [])
    .filter((p) => p !== best)
    .sort((a, b) => b.affected.length - a.affected.length || (a.affectedAllies?.length ?? 0) - (b.affectedAllies?.length ?? 0))
    .slice(0, 3)
    .map((p) => summarisePlacement(p, { brief: true }));
  return { placementNote: { label, why, chosen: summarisePlacement(best), others } };
}

/** #4422: whether a placement's own aim creature stands inside its area (a placement with no aim creature counts as yes). A tie between two placements that catch the same number is broken
 * toward one aimed at a creature it actually catches: an area aimed at a far foe whose cone merely clips another creature is the same catch, but the smoke Region (and the note) follow the aim. */
const aimCaught = (p) => p.centerId == null || p.affected.some((o) => o.id === p.centerId);

function bestAreaPlacement(placements) {
  return placements
    .filter((p) => p.affected.length > 0)
    .reduce((a, b) => {
      if (!a) return b;
      if (b.affected.length !== a.affected.length) {
        return b.affected.length > a.affected.length ? b : a;
      }
      const aAllies = a.affectedAllies?.length ?? 0;
      const bAllies = b.affectedAllies?.length ?? 0;
      if (bAllies !== aAllies) return bAllies < aAllies ? b : a;
      return !aimCaught(a) && aimCaught(b) ? b : a; // #4422
    }, null);
}

/**
 * #4483: the candidate fields an area placement decides (the centre, who it catches by id and by troop segment, and the allies it catches): what an area-spell
 * candidate carries from `best`, and what the scratch burst centre option (scratch-burst-centers.mjs) swaps in for another centre. One source so the two cannot drift.
 */
export function areaPatchOf(best) {
  return {
    centerType: best.centerType, centerId: best.centerId, ...(best.centerTokenId ? { centerTokenId: best.centerTokenId } : {}), // #4486
    affectedIds: best.affected.map((o) => o.id), ...affectedSegmentsOf(best.affected), // #4383
    affectedAllyIds: (best.affectedAllies ?? []).map((o) => o.id),
  };
}

/**
 * One candidate per ready area spell (burst/emanation, save-based damage —
 * see dungeon-combat.mjs's isAreaSpellInScope), centered at whichever of the
 * caller's precomputed `placements` scores best (`bestAreaPlacement`). Real
 * token geometry (which opponents/allies actually fall within a given
 * radius of a given point, `affected`/`affectedAllies` on each placement)
 * is computed by the caller — this function only ever picks among
 * already-computed options.
 */
export function buildAreaSpellCandidates({ readyAreaSpells, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyAreaSpells) {
    if (spell.cost > actionsRemaining) continue;
    const best = bestAreaPlacement(spell.placements);
    if (!best) continue;
    const idSuffix = best.centerId ? `:${best.centerId}` : '';
    candidates.push({
      id: `castArea:${spell.slug}:${best.centerType}${idSuffix}`, type: 'castArea',
      spellId: spell.id, entryId: spell.entryId, cost: spell.cost,
      save: spell.save, basic: spell.basic,
      ...spellFacts(spell), // #2163
      ...areaPatchOf(best), // #4483: the placement's own fields, shared with the scratch burst centre option
      ...placementNoteOf(best, spell.placements, CHOOSER_WHY.areaSpell, spell.label), // #4242
      summary: `${spell.label} (hits ${best.affected.map((o) => o.name).join(', ')})`
    });
  }
  return candidates;
}

/**
 * One candidate per affordable cost tier of a ready tier-scaling area
 * spell (#140 — Wronged Monk's Wrath-shaped: same burst/emanation shape at
 * every tier, only the radius and damage grow with cost) — unlike
 * `buildAreaSpellCandidates`, which offers one candidate per *spell*, this
 * offers one candidate per (spell, tier) pair, since a combatant with
 * enough actions remaining might reasonably choose to cast at 1, 2, *or* 3
 * actions and each tier has its own best placement (a bigger radius can
 * catch different opponents/allies than a smaller one centered the same
 * way). `readyTierScalingAreaSpells` entries are one per tier already (the
 * caller expands a single spell into its N tier entries), each carrying
 * its own `cost`/`placements`/`label` — execution re-derives which tier's
 * damage formula to use from the candidate's own `cost`, since a plain
 * spell's `rollDamage()` has no notion of action-count tiers at all
 * (confirmed live it only reads spell rank/heightening, never how many
 * actions were spent).
 */
export function buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells, actionsRemaining }) {
  const candidates = [];
  for (const tier of readyTierScalingAreaSpells) {
    if (tier.cost > actionsRemaining) continue;
    const best = bestAreaPlacement(tier.placements);
    if (!best) continue;
    const idSuffix = best.centerId ? `:${best.centerId}` : '';
    candidates.push({
      id: `castAreaTier:${tier.slug}:${best.centerType}${idSuffix}`, type: 'castAreaTier',
      spellId: tier.id, entryId: tier.entryId, cost: tier.cost,
      save: tier.save, basic: tier.basic,
      ...areaPatchOf(best), // #4483: the placement's own fields, shared with the scratch burst centre option
      ...placementNoteOf(best, tier.placements, CHOOSER_WHY.areaSpell, tier.label), // #4242
      summary: `${tier.label} (hits ${best.affected.map((o) => o.name).join(', ')})`
    });
  }
  return candidates;
}

/**
 * The per-action-cost-tier overrides for a #174-scoped dual-nature tiered
 * spell (Harm/Heal-shaped: a living-vs-undead spell whose SHAPE, not just
 * its magnitude, changes with action cost — single-target at 1-2 actions,
 * a self-centered area at 3). PF2e's own bestiary text uses a distinct
 * notation for this from #140's "If you use N actions..." prose: a
 * `<span class="action-glyph">N</span>` marker starting each tier's own
 * clause, confirmed live identical in structure across both Harm and Heal.
 * Extracts, per tier: `rangeFeet` (a number, or the literal string
 * `'touch'` for the 1-action tier — left as the raw signal since
 * interpreting `'touch'` into reach squares is dungeon-combat.mjs's job,
 * matching #122's existing `minimumTierRangeSquares` convention), `area`
 * (`{type, value}` parsed from an inline `@Template[type|distance:N]`
 * enricher, #123's already-established pattern, reused here since Harm/
 * Heal's own 3-action tier uses the identical enricher), and `bonus` (the
 * flat "increase the Hit Points restored by N" amount — confirmed live
 * this only ever attaches to a healing-direction single-target tier, never
 * the area tier, so it defaults to 0 when absent). All three tiers are
 * emitted (not just non-minimum ones, unlike #140's parser) since Harm/
 * Heal's *own* structured `system.range`/`system.area` fields don't carry
 * a usable minimum-tier value at all (`range.value` is the literal string
 * `"varies"`, `area` is `null`) — there's no structured fallback to lean
 * on here the way #140 could lean on `system.area`/`system.damage` for its
 * own minimum tier.
 */
export function parseActionGlyphTiers(descriptionHtml) {
  const tiers = {};
  const glyphRegex = /<span class="action-glyph">(\d)<\/span>([^]*?)(?=<span class="action-glyph">|<hr|$)/g;
  let match;
  while ((match = glyphRegex.exec(descriptionHtml))) {
    const cost = Number(match[1]);
    const clause = match[2];
    const tier = { cost };
    if (/range of touch/i.test(clause)) {
      tier.rangeFeet = 'touch';
    } else {
      const feetMatch = /range of (\d+)\s*feet/i.exec(clause);
      if (feetMatch) tier.rangeFeet = Number(feetMatch[1]);
    }
    const areaMatch = /@Template\[(\w+)\|distance:(\d+)\]/.exec(clause);
    if (areaMatch) tier.area = { type: areaMatch[1], value: Number(areaMatch[2]) };
    const bonusMatch = /increase the hit points restored by (\d+)/i.exec(clause);
    tier.bonus = bonusMatch ? Number(bonusMatch[1]) : 0;
    tiers[cost] = tier;
  }
  return tiers;
}

/**
 * Candidates for a #174-scoped dual-nature tiered spell (Harm/Heal-shaped)
 * — three distinct types, since the shape genuinely differs by tier:
 * `castDualHarm` (single-target, save-based damage, reuses #118's own
 * `castSpellAndApplySave` at execution time since confirmed live Harm/
 * Heal's damage-direction roll applies correctly through the standard
 * IWR-respecting path regardless of tier), `castDualHeal` (single-target,
 * no save, carries the tier's own flat `bonus` for execution to add before
 * negating — confirmed live the healing-direction roll always needs #132's
 * manual negation, never the standard path, for both Harm-heals-undead and
 * Heal-heals-living), and `castDualArea` (the 3-action shape change: one
 * candidate bundling every harm-group and heal-group target within the
 * emanation, split by creature type — reuses neither #118's nor #132's
 * pattern alone since a single cast must apply both effects to different
 * targets at once). The caller (dungeon-combat.mjs) has already resolved,
 * per tier, exactly which opponents/allies are in range *and* match this
 * spell's harm/heal polarity for that creature type — this function only
 * ever packages what it's given, same separation of concerns as every
 * other builder in this file.
 */
export function buildDualNatureSpellCandidates({ readyDualNatureSpells, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyDualNatureSpells) {
    for (const tier of spell.singleTargetTiers ?? []) {
      if (tier.cost > actionsRemaining) continue;
      const tierLabel = `${spell.label} (${tier.cost} action${tier.cost > 1 ? 's' : ''})`;
      for (const target of tier.harmTargets ?? []) {
        candidates.push({
          id: `castDualHarm:${spell.slug}:${tier.cost}:${target.id}`, type: 'castDualHarm',
          spellId: spell.id, entryId: spell.entryId, cost: tier.cost, targetId: target.id,
          save: spell.save, basic: spell.basic,
          summary: hiddenNote(target, `${tierLabel} vs ${target.name}`) // #4132: the harm side only (a hidden foe never joins healTargets)
        });
      }
      for (const target of tier.healTargets ?? []) {
        candidates.push({
          id: `castDualHeal:${spell.slug}:${tier.cost}:${target.id}`, type: 'castDualHeal',
          spellId: spell.id, entryId: spell.entryId, cost: tier.cost, targetId: target.id,
          bonus: tier.bonus ?? 0,
          summary: `${tierLabel} heals ${target.name}`
        });
      }
    }
    const area = spell.areaTier;
    if (area && area.cost <= actionsRemaining) {
      const harmTargets = area.harmTargets ?? [];
      const healTargets = area.healTargets ?? [];
      if (harmTargets.length || healTargets.length) {
        const parts = [];
        if (harmTargets.length) parts.push(`harms ${harmTargets.map((t) => t.name).join(', ')}`);
        if (healTargets.length) parts.push(`heals ${healTargets.map((t) => t.name).join(', ')}`);
        candidates.push({
          id: `castDualArea:${spell.slug}:${area.cost}`, type: 'castDualArea',
          spellId: spell.id, entryId: spell.entryId, cost: area.cost,
          save: spell.save, basic: spell.basic,
          harmIds: harmTargets.map((t) => t.id), healIds: healTargets.map((t) => t.id),
          ...affectedSegmentsOf(harmTargets), // #4393: the harm side saves per caught troop segment (healing stays one per combatant: one shared pool)
          summary: `${spell.label} (${area.cost} actions) ${parts.join('; ')}`
        });
      }
    }
  }
  return candidates;
}

/**
 * The target-count-per-action ratio for a #175-scoped target-count-scaling
 * spell (Rebuke Death-shaped: same single-target effect resolved
 * independently against N targets, where N grows with action cost, rather
 * than #140's shared-area or #174's shape-changing patterns) — parsed
 * directly from the spell's own *structured* `target.value` field
 * ("1 living creature per action spent to Cast this Spell", confirmed
 * live), unlike every other tier parser in this file, which has to dig
 * into raw description HTML because no structured field carries the
 * signal at all. Written as a general "N creature(s) per [M actions]
 * spent" pattern (an explicit "per 2 actions" denominator is supported,
 * defaulting to 1 when only "per action" appears) rather than hardcoded to
 * Rebuke Death's exact wording, consistent with every other parser this
 * session, even though it's confirmed live to be the only spell in the
 * core SRD pack with this exact shape. `null` when the target text doesn't
 * match at all (an ordinary fixed single-target phrase).
 */
export function parseTargetCountFormula(targetValue) {
  const match = /^(\d+)\s+[\w-]+(?:\s[\w-]+)*?\s+per\s+(?:(\d+)\s+)?actions?\s+spent/i.exec(
    targetValue ?? '',
  );
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = match[2] ? Number(match[2]) : 1;
  return { countPerAction: numerator / denominator };
}

/**
 * One candidate per affordable tier of a ready #175-scoped target-count
 * spell, each bundling the tier's own pre-selected targets — the caller
 * (dungeon-combat.mjs) has already resolved, per tier, exactly which
 * allies are in range and how many the tier's own actions-spent afford
 * (sorted neediest-first, per live discussion), same separation of
 * concerns as every other builder in this file. A tier with zero selected
 * targets (nothing in range, or every reachable ally already at full HP)
 * is omitted entirely rather than offered as a no-op cast.
 */
export function buildTargetCountSpellCandidates({ readyTargetCountSpells, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyTargetCountSpells) {
    for (const tier of spell.tiers ?? []) {
      if (tier.cost > actionsRemaining) continue;
      if (!tier.targets?.length) continue;
      candidates.push({
        id: `castTargetCount:${spell.slug}:${tier.cost}`, type: 'castTargetCount',
        spellId: spell.id, entryId: spell.entryId, cost: tier.cost,
        save: spell.save, basic: spell.basic,
        targetIds: tier.targets.map((t) => t.id),
        summary: `${spell.label} (${tier.cost} action${tier.cost > 1 ? 's' : ''}) on ${tier.targets.map((t) => t.name).join(', ')}`
      });
    }
  }
  return candidates;
}

/**
 * The per-action-cost-tier overrides for a #176-scoped auto-hit-at-max-
 * tier area spell (Force Rain-shaped: a burst/square area whose lower
 * tiers are ordinary save-scaled damage but whose *top* tier bypasses the
 * save entirely — "Creatures in the area don't attempt a saving throw and
 * instead automatically take 20 force damage", confirmed live) — a
 * genuinely different shape from #140's Wronged Monk's Wrath (every tier
 * save-scaled) and #174's Harm/Heal (shape changes, but every tier still
 * either saves or is a flat unconditional heal). Uses the same
 * `<span class="action-glyph">N</span>` tier notation #174's parser
 * already established, but the area enricher here uses a *different*
 * `@Template[type:X|distance:N]` key-value syntax (confirmed live) than
 * #174's positional `@Template[X|distance:N]` — a real second variant of
 * PF2e's own enricher grammar, not a typo, so this gets its own regex
 * rather than trying to force one pattern to cover both. Each tier gets
 * either `damageFormula`/`damageType` (an ordinary dice-based, save-scaled
 * tier) or `flatDamage`/`damageType` with `noSave: true` (the auto-hit
 * tier), never both — `noSave` is always present so the caller never has
 * to infer which shape a tier is from field presence alone. The 1-action
 * tier carries no `area` at all (Force Rain's own minimum tier is a
 * single structured "square", not a Template enricher — dungeon-combat.mjs
 * fills that in from the spell's structured `system.area` instead,
 * matching #140's established "structured minimum tier" convention).
 */
export function parseAutoHitAreaTiers(descriptionHtml) {
  const tiers = {};
  const glyphRegex = /<span class="action-glyph">(\d)<\/span>([^]*?)(?=<span class="action-glyph">|<hr|$)/g;
  let match;
  while ((match = glyphRegex.exec(descriptionHtml))) {
    const cost = Number(match[1]);
    const clause = match[2];
    const tier = { cost };
    const areaMatch = /@Template\[type:(\w+)\|distance:(\d+)\]/.exec(clause);
    if (areaMatch) tier.area = { type: areaMatch[1], value: Number(areaMatch[2]) };
    const flatMatch = /automatically take (\d+)\s+(\w+)\s+damage/i.exec(clause);
    if (flatMatch) {
      tier.noSave = true;
      tier.flatDamage = Number(flatMatch[1]);
      tier.damageType = flatMatch[2].toLowerCase();
    } else {
      const diceMatch = /deals (\d+d\d+)\s+(\w+)\s+damage/i.exec(clause);
      tier.noSave = false;
      if (diceMatch) {
        tier.damageFormula = diceMatch[1];
        tier.damageType = diceMatch[2].toLowerCase();
      }
    }
    tiers[cost] = tier;
  }
  return tiers;
}

/**
 * Candidates for a #176-scoped auto-hit-at-max-tier area spell — one
 * candidate per affordable tier, reusing `bestAreaPlacement` (#126/#140's
 * shared lexicographic enemies-then-allies scoring) exactly like #140's
 * `buildTierScalingAreaSpellCandidates`, since Force Rain's placements are
 * opponent-centered bursts at every tier (never a self-centered emanation)
 * — the same "choose the best center point" logic #119's original area
 * spells already use. The only real difference from #140's candidate
 * shape is the `noSave` flag carried straight through from the tier data,
 * so dungeon-combat.mjs's execution knows whether to roll a save at all
 * without re-deriving it from the spell.
 */
export function buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells, actionsRemaining }) {
  const candidates = [];
  for (const tier of readyAutoHitAreaSpells) {
    if (tier.cost > actionsRemaining) continue;
    const best = bestAreaPlacement(tier.placements);
    if (!best) continue;
    const idSuffix = best.centerId ? `:${best.centerId}` : '';
    candidates.push({
      id: `castAutoHitAreaTier:${tier.slug}:${best.centerType}${idSuffix}`, type: 'castAutoHitAreaTier',
      spellId: tier.id, entryId: tier.entryId, cost: tier.cost,
      save: tier.save, basic: tier.basic, noSave: tier.noSave,
      centerType: best.centerType, centerId: best.centerId, ...(best.centerTokenId ? { centerTokenId: best.centerTokenId } : {}), // #4486
      affectedIds: best.affected.map((o) => o.id), ...affectedSegmentsOf(best.affected), // #4383
      affectedAllyIds: (best.affectedAllies ?? []).map((o) => o.id),
      ...placementNoteOf(best, tier.placements, CHOOSER_WHY.areaSpell, tier.label), // #4242
      summary: `${tier.label} (hits ${best.affected.map((o) => o.name).join(', ')})`
    });
  }
  return candidates;
}

/**
 * One candidate per ready single-target, attack-roll spell x each opponent
 * within that spell's range — same shape as buildSpellCandidates (#118's
 * save-based spells), minus `save`/`basic` (an attack-roll spell resolves
 * against AC via dungeon-combat.mjs's castAttackSpellAndApplyRoll, not a
 * target's own saving throw), and a distinct `castAttack` type so
 * applyAgentDecision's dispatch never conflates the two execution paths.
 */
export function buildAttackSpellCandidates({ readyAttackSpells, opponents, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyAttackSpells) {
    if (spell.cost > actionsRemaining) continue;
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, spell.rangeSquares)) continue;
      candidates.push({
        id: `castAttack:${spell.slug}:${opponent.id}`, type: 'castAttack',
        spellId: spell.id, entryId: spell.entryId, targetId: opponent.id, cost: spell.cost,
        ...spellFacts(spell),
        summary: hiddenNote(opponent, `${spell.label} vs ${opponent.name}`) // #4108: a light-hidden opponent (visibility 'hidden') names the DC 11 flat check, which the spell-attack executors roll first
      });
    }
  }
  return candidates;
}

/**
 * A spell's outcome→conditions map, parsed from the *raw* description HTML
 * PF2e stores on the item (`spell.system.description.value`), which uses
 * Foundry's `@UUID[Compendium.pf2e.conditionitems.Item.<id>]{<Label> <N>}`
 * enricher syntax to reference a condition inline — confirmed live this is
 * present for many but not all debuff spells, and even within one spell not
 * every outcome tier necessarily tags its condition directly (some restate
 * "as failure, but..." in plain text instead). Each outcome paragraph is
 * parsed independently: an outcome with no tag simply gets no entry (a safe
 * no-op at cast time, not a wrong answer) — cross-tier "as X, but also Y"
 * inheritance is not resolved. A condition mention with a trailing number
 * ("Frightened 2") becomes `{slug: 'frightened', value: 2}`; one without
 * ("Fleeing") becomes `{slug: 'fleeing', value: null}`.
 */
const OUTCOME_HEADINGS = {
  'Critical Success': 'criticalSuccess',
  'Success': 'success',
  'Failure': 'failure',
  'Critical Failure': 'criticalFailure'
};

export function parseConditionsByOutcome(descriptionHtml) {
  const byOutcome = {};
  for (const paragraph of descriptionHtml.matchAll(/<strong>([^<]+)<\/strong>([\s\S]*?)<\/p>/g)) {
    const outcome = OUTCOME_HEADINGS[paragraph[1].trim()];
    if (!outcome) continue;
    const conditions = Array.from(
      paragraph[2].matchAll(/@UUID\[Compendium\.pf2e\.conditionitems\.Item\.[^\]]+\]\{([^}]+)\}/g)
    ).map((tag) => {
      const label = tag[1].trim();
      const withValue = /^(.+?)\s+(\d+)$/.exec(label);
      const name = withValue ? withValue[1] : label;
      const value = withValue ? Number(withValue[2]) : null;
      const slug = name.toLowerCase().replace(/[^a-z]+/g, '-').replace(/(^-|-$)/g, '');
      return { slug, value };
    });
    if (conditions.length) byOutcome[outcome] = conditions;
  }
  return byOutcome;
}

/**
 * False once a limited-use spell has been exhausted for the day — confirmed
 * live this is a real gap none of #118-122 checked: `entry.cast()`
 * decrements `spell.system.location.uses` on a successful cast but does
 * NOT refuse or error once it hits 0, so without this check an
 * agent-controlled NPC could keep "casting" an exhausted spell every turn.
 * A spell with no `location.uses` at all (most non-innate casting, or a
 * cantrip) is always available. A spell whose name ends in `(At will)` or
 * `(Constant)` — the bestiary's own naming convention for genuinely
 * unlimited spells — is also always available: confirmed live these carry
 * the exact same `uses` shape and decrement identically, never refilling,
 * so checking `uses` for them would wrongly disable a spell meant to be
 * castable indefinitely.
 */
export function hasSpellUsesRemaining(spell) {
  if (/\((at will|constant)\)$/i.test(spell.name ?? '')) return true;
  const uses = spell.system?.location?.uses;
  if (!uses) return true;
  return uses.value > 0;
}

/**
 * False once a prepared or spontaneous caster's rank-matched slot pool is
 * exhausted — the gap #620 found: `hasSpellUsesRemaining` only guards
 * innate casting's own `location.uses` field, so a leveled prepared/
 * spontaneous spell stayed in every candidate list indefinitely even after
 * its slots ran dry, since nothing read the spellcasting entry's own
 * `system.slots.slotN.{value,max}`. Confirmed live (PF2e 8.5.0, Lamia
 * Matriarch/Omen Dragon compendium NPCs) that `entry.cast()` decrements
 * `slots.slotN.value` for a spontaneous entry's SHARED rank pool, but for a
 * prepared entry `slots.slotN.value` never changes at all (confirmed `0`
 * on every rank of three different fresh, fully-prepared NPCs regardless
 * of `max`/`prepared.length`) — a prepared entry instead flips
 * `expended: true` on the one `slots.slotN.prepared[]` item whose `id`
 * matches the cast spell's own id, so each spell must be checked by its
 * own id, not the slot's aggregate value. Innate casting
 * (`prepared.value === "innate"`) and focus casting (`prepared.value ===
 * "focus"`) both carry a populated-looking `slots` object too, but neither
 * is governed by it — innate exhaustion is entirely `location.uses`-driven
 * (already `hasSpellUsesRemaining`'s job) and focus exhaustion is a
 * separate, unimplemented focus-point mechanic (out of #620's scope) — so
 * this function only ever applies to `"prepared"`/`"spontaneous"` entries
 * and returns `true` for every other casting type (including the
 * Rituals pseudo-entry, which has no `system.prepared` at all), same as
 * before this fix existed. Cantrips (rank 0) are always available —
 * confirmed live every entry's own `slots.slot0` carries `max: 0`
 * regardless of casting type, so a literal rank-0 slot lookup would always
 * read as exhausted — matching `hasSpellUsesRemaining`'s own cantrip
 * carve-out. The rank consulted is `location.heightenedLevel ??
 * level.value`, since a spontaneous caster's own "cast at a higher rank"
 * build choice (confirmed live on Lamia Matriarch's Dispel Magic:
 * `level.value: 2`, `location.heightenedLevel: 3`) consumes a slot at the
 * HEIGHTENED rank, not the spell's base rank.
 */
export function hasSpellSlotRemaining(spell, entry) {
  const castingType = entry?.system?.prepared?.value;
  if (castingType !== "prepared" && castingType !== "spontaneous") return true;
  const rank = spell.system?.location?.heightenedLevel ?? spell.system?.level?.value ?? 0;
  if (!rank) return true;
  // #3508: a real cantrip item carries level 1 (not 0) and the `cantrip` trait; it needs no slot, and sits in no prepared slot.
  if (spell.isCantrip === true || (spell.system?.traits?.value ?? []).includes("cantrip")) return true;
  const slot = entry.system?.slots?.[`slot${rank}`];
  if (castingType === "spontaneous") return !slot || (slot.value ?? 0) > 0;
  // #3508: a prepared caster casts only what sits in a prepared slot (pf2e throws "Slot not given for prepared spell"
  // otherwise, and RAW an unprepared spell cannot be cast). Look in the spell's own rank first, then in every rank (a spell
  // prepared into a higher slot); no instance anywhere = not castable. Expended instances do not count.
  const own = (slot?.prepared ?? []).filter((p) => p?.id === spell.id);
  const instances = own.length
    ? own
    : Object.values(entry.system?.slots ?? {}).flatMap((sl) => (sl?.prepared ?? []).filter((p) => p?.id === spell.id));
  return instances.some((p) => !p.expended);
}

/**
 * The mechanical effect of a non-spell NPC action (a breath weapon, for
 * #123's v1 scope), extracted from its raw description text — unlike a
 * spell, an action item has no structured system.damage/defense/area
 * fields at all; everything lives in inline text enrichers. Confirmed live
 * across four real dragon breath weapons that `@Damage[NdM[type]]` +
 * `@Template[cone|distance:N]` + `@Check[save|dc:N|basic]` is a consistent
 * pattern. `null` when any of the three enrichers is missing, or when the
 * save isn't tagged `|basic` — a handful of sampled breath weapons use a
 * non-basic save with its own bespoke per-outcome text (matching #121's
 * discovery that condition/effect text isn't uniformly structured), which
 * v1 doesn't attempt to parse; only the well-understood basic-save halving/
 * doubling rule is handled here. The optional trailing
 * `[[/gmr NdM #Recharge ...]]` roll becomes `rechargeFormula`, or `null`
 * when the ability has no recharge text at all.
 */
export function parseBreathWeaponEffect(descriptionHtml, { actor } = {}) {
  if (POWER_SOURCE_DAMAGE.test(descriptionHtml)) return powerSourceBreathEffect(descriptionHtml, actor); // #4353
  const damageMatch = /@Damage\[(\d+d\d+)\[(\w+)\]/.exec(descriptionHtml);
  const templateMatch = /@Template\[(\w+)\|distance:(\d+)\]/.exec(descriptionHtml);
  // #2096: the save is written `dc:N|basic` or `basic|dc:N` (the Magma Dragons).
  const checkMatch = /@Check\[(\w+)\|dc:(\d+)\|basic\b/.exec(descriptionHtml) ?? /@Check\[(\w+)\|basic\|dc:(\d+)\b/.exec(descriptionHtml);
  if (!damageMatch || !templateMatch || !checkMatch) return null;
  const rechargeMatch = /\[\[\/gmr (\d+d\d+) ?#Recharge/.exec(descriptionHtml);
  return {
    damageFormula: damageMatch[1],
    damageType: damageMatch[2],
    damage: breathDamageTerms(descriptionHtml.slice(damageMatch.index)),
    areaType: templateMatch[1],
    distanceFeet: Number(templateMatch[2]),
    save: checkMatch[1],
    dc: Number(checkMatch[2]),
    rechargeFormula: rechargeMatch ? rechargeMatch[1] : null,
  };
}

const powerSourceWarned = new WeakMap(); // actor -> Set<html>: one warning per actor and text
/**
 * #4353: the Juggernaut's Energy Projector, whose damage type, area and save follow the armor's power source (the text's own bullet list). Returns the actor's variant as a literal
 * breath effect, or null with ONE warning per actor and text when the flag or a bullet is missing: nothing is guessed (no silent default to cold).
 */
function powerSourceBreathEffect(html, actor) {
  const source = readPowerSource(actor);
  const variant = source ? parsePowerSourceVariants(html)?.[source] : null;
  if (!variant) {
    const seen = actor && typeof actor === "object" ? (powerSourceWarned.get(actor) ?? powerSourceWarned.set(actor, new Set()).get(actor)) : null;
    if (!seen?.has(html)) {
      seen?.add(html);
      console.warn(`pf2e-dungeon-crawl | #4353: ${actor?.name ?? actor?.id ?? "an actor"} has a power-source ability but ${source ? "its text has no usable bullet for " + source : "no valid flags.system.powerSource (cold, electricity, fire or poison)"}; it is not offered`);
    }
    return null;
  }
  const rechargeMatch = /\[\[\/gmr (\d+d\d+) ?#Recharge/.exec(html);
  return {
    damageFormula: POWER_SOURCE_DAMAGE.exec(html)[1],
    damageType: source,
    damage: [],
    areaType: variant.areaType,
    distanceFeet: variant.distanceFeet,
    save: variant.save,
    dc: variant.dc,
    rechargeFormula: rechargeMatch ? rechargeMatch[1] : null,
  };
}

/**
 * #2096: every `NdM[type]` term of the first `@Damage[...]` enricher, in order
 * (`@Damage[10d6[fire],5d12[bludgeoning]|options:area-damage]` -> fire and
 * bludgeoning). Terms are split on the commas outside brackets; the enricher's
 * `|options` tail is ignored. The first term always matches (the caller has
 * already matched it); a later term that is not plain `NdM[type]` is dropped.
 */
function breathDamageTerms(fromDamageEnricher) {
  const enricher = /@Damage\[((?:[^\[\]]|\[[^\]]*\])*)\]/.exec(fromDamageEnricher);
  const terms = [];
  for (const part of (enricher?.[1] ?? '').split('|')[0].split(/,(?![^\[]*\])/)) {
    const m = /^\s*(\d+d\d+)\[(\w+)\]\s*$/.exec(part);
    if (m) terms.push({ formula: m[1], type: m[2] });
  }
  return terms;
}

/**
 * One candidate per ready breath weapon, centered at whichever
 * caller-precomputed placement catches the most opponents — same
 * best-placement selection as buildAreaSpellCandidates, but for a plain
 * action item (`itemId`, no spellcasting entry involved) carrying its own
 * parsed damage formula/type and save/DC through to execution instead of
 * a spell's save/basic pair.
 */
export function buildBreathWeaponCandidates({ readyBreathWeapons, actionsRemaining }) {
  const candidates = [];
  for (const ability of readyBreathWeapons) {
    if (ability.cost > actionsRemaining) continue;
    const best = ability.placements
      .filter((p) => p.affected.length > 0)
      .reduce((a, b) => (!a || b.affected.length > a.affected.length || (b.affected.length === a.affected.length && !aimCaught(a) && aimCaught(b)) ? b : a), null); // #4422: a tie goes to the placement aimed at a creature it catches
    if (!best) continue;
    const idSuffix = best.centerId ? `:${best.centerId}` : '';
    candidates.push({
      id: `breathWeapon:${ability.slug}:${best.centerType}${idSuffix}`, type: 'breathWeapon',
      itemId: ability.itemId, cost: ability.cost,
      damageFormula: ability.damageFormula, damageType: ability.damageType, damage: ability.damage ?? null,
      save: ability.save, dc: ability.dc, rechargeFormula: ability.rechargeFormula ?? null,
      ...(ability.areaType === 'line' ? { areaType: 'line' } : {}), // #4353: only a line is named; a cone is the default and the candidate keeps its old shape
      centerType: best.centerType, centerId: best.centerId, ...(best.centerTokenId ? { centerTokenId: best.centerTokenId } : {}), // #4486
      affectedIds: best.affected.map((o) => o.id), ...affectedSegmentsOf(best.affected), // #4383
      ...placementNoteOf(best, ability.placements, CHOOSER_WHY.breathWeapon, ability.label), // #4242
      summary: `${ability.label} (hits ${best.affected.map((o) => o.name).join(', ')})`
    });
  }
  return candidates;
}

const MULTI_STRIKE_WORD_NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5 };

/**
 * The named-Strike breakdown of a multi-strike bundle ability (Draconic
 * Frenzy-shaped: a `type: "action"` item with a fixed `system.actions.value`
 * and pure prose naming which of the actor's own Strikes it bundles, e.g.
 * "The dragon makes two claw Strikes and one tail Strike in any order.") —
 * confirmed live across 16+ real dragon bestiary actors that there is no
 * structured field for this at all, only this "N <name> Strike(s) ... in
 * any order" prose shape. Written as a general pattern (not hardcoded to
 * Draconic Frenzy specifically); a real observed phrasing quirk uses a
 * plural noun as the strike name ("one horns Strike"), left as-is here —
 * fuzzy-matching that name against the actor's real Strike slugs is
 * dungeon-combat.mjs's job, not this pure parser's. Requires "in any
 * order" to appear at all (guards against unrelated prose that happens to
 * mention "Strike"); returns `null` when that guard fails or no "N <name>
 * Strike(s)" clause is found.
 */
export function parseMultiStrikeBundle(descriptionHtml) {
  if (!/in any order/i.test(descriptionHtml)) return null;
  const strikeRegex = /\b(one|two|three|four|five|\d+)\s+([a-z][a-z\s]*?)\s+Strikes?\b/gi;
  const strikes = [];
  let match;
  while ((match = strikeRegex.exec(descriptionHtml))) {
    const countToken = match[1].toLowerCase();
    const count = MULTI_STRIKE_WORD_NUMBERS[countToken] ?? Number(countToken);
    const name = match[2].trim().toLowerCase();
    if (!count || !name) continue;
    strikes.push({ count, name });
  }
  return strikes.length ? strikes : null;
}

/**
 * One candidate per ready multi-strike bundle x each opponent within the
 * bundle's own reach (the caller resolves `strikes` to the actor's real
 * matched Strike slugs and computes `reachSquares` as the minimum reach
 * among them — see dungeon-combat.mjs — since every bundle strike found in
 * practice targets a single opponent, "in any order," not separate ones).
 * `mapIncrement` isn't threaded through here: it's resolved fresh at
 * execution time (dungeon-combat.mjs), same as a plain strike candidate's
 * own variant resolution.
 */
export function buildMultiStrikeCandidates({ readyMultiStrikeBundles, opponents, actionsRemaining }) {
  const candidates = [];
  for (const bundle of readyMultiStrikeBundles) {
    if (bundle.cost > actionsRemaining) continue;
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, bundle.reachSquares)) continue;
      candidates.push({
        id: `multiStrike:${bundle.slug}:${opponent.id}`, type: 'multiStrike',
        itemId: bundle.itemId, targetId: opponent.id, cost: bundle.cost,
        strikes: bundle.strikes,
        summary: `${bundle.label} vs ${opponent.name}`
      });
    }
  }
  return candidates;
}

/**
 * One candidate per ready single-target, save-based debuff/condition spell
 * x each opponent within range — same shape as buildSpellCandidates, with
 * `save` (which statistic the target rolls) but no `basic` (there's no
 * damage to halve) and `conditionsByOutcome` carried through so
 * dungeon-combat.mjs's castDebuffSpellAndApplyCondition can apply whichever
 * conditions match the save's actual outcome without re-parsing anything.
 */
export function buildDebuffSpellCandidates({ readyDebuffSpells, opponents, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyDebuffSpells) {
    if (spell.cost > actionsRemaining) continue;
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, spell.rangeSquares)) continue;
      candidates.push({
        id: `castDebuff:${spell.slug}:${opponent.id}`, type: 'castDebuff',
        spellId: spell.id, entryId: spell.entryId, targetId: opponent.id, cost: spell.cost,
        save: spell.save, conditionsByOutcome: spell.conditionsByOutcome,
        summary: hiddenNote(opponent, `${spell.label} vs ${opponent.name}`) // #4132
      });
    }
  }
  return candidates;
}

/**
 * The hop distance (in feet) a chained spell like Chain Lightning arcs
 * between successive targets, parsed from its raw description text —
 * confirmed live this is the only spell in the SRD with this "1 creature,
 * plus any number of additional creatures" target shape, and its own hop
 * distance isn't encoded in any structured `system` field, only prose
 * ("arcs to another creature within 30 feet of the first target, jumps to
 * another creature within 30 feet of that target, and so on"). Written as
 * a general pattern match (not hardcoded to Chain Lightning specifically)
 * in case similar future content shares the phrasing; `null` when no such
 * phrase is found at all.
 */
export function parseChainHopDistance(descriptionHtml) {
  const match = /(?:arcs?|jumps?|chains?) to another creature within (\d+) feet/i.exec(descriptionHtml);
  return match ? Number(match[1]) : null;
}

/** One greedy walk from `startId`, always hopping to the *nearest*
 * not-yet-visited neighbor in `chainGraph` (opponent-to-opponent distances
 * only — allies are never included in `chainGraph` at all, see
 * dungeon-combat.mjs, so they're never a valid hop target), stopping once
 * no unvisited neighbor remains within hop range. Returns the ordered list
 * of ids visited, starting with `startId` itself. */
function buildGreedyChain(startId, chainGraph) {
  const visited = new Set([startId]);
  const chain = [startId];
  let current = startId;
  for (;;) {
    const candidates = (chainGraph[current] ?? []).filter((o) => !visited.has(o.id));
    if (!candidates.length) break;
    const nearest = candidates.reduce((a, b) => (b.distanceSquares < a.distanceSquares ? b : a));
    visited.add(nearest.id);
    chain.push(nearest.id);
    current = nearest.id;
  }
  return chain;
}

/**
 * One candidate per ready chained spell (Chain Lightning-shaped: a primary
 * target plus a greedily-extended chain of further targets), trying every
 * in-range opponent as the primary target and keeping whichever one
 * produces the longest resulting chain. `chainGraph` (opponent-to-opponent
 * hop adjacency, precomputed by the caller from real token geometry) never
 * includes allies, so the chain never hops into one — the agreed
 * ally-avoidance approach for #127 is simply "allies are never valid hop
 * targets," not a scored trade-off the way #126's area-spell placement is.
 * Damage isn't rolled once and shared across the chain the way Chain
 * Lightning's own rules text describes — confirmed live that reconstructing
 * a shared roll for independent per-target outcome scaling silently drops
 * IWR (resistance/weakness) handling — so dungeon-combat.mjs's execution
 * rolls damage independently per target instead, reusing #119's already-
 * proven per-target `spell.rollDamage()` mechanism; a small, disclosed
 * deviation from strict rules text in favor of correctness.
 */
export function buildChainSpellCandidates({ readyChainSpells, opponents, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyChainSpells) {
    if (spell.cost > actionsRemaining) continue;
    const validPrimaries = opponents.filter((o) => withinRangeAndSight(o, spell.rangeSquares));
    if (!validPrimaries.length) continue;
    let best = null;
    for (const primary of validPrimaries) {
      const chain = buildGreedyChain(primary.id, spell.chainGraph);
      if (!best || chain.length > best.chain.length) best = { primary, chain };
    }
    const chainedIds = best.chain.slice(1);
    const names = best.chain.map(
      (id) => opponents.find((o) => o.id === id)?.name ?? id,
    );
    candidates.push({
      id: `castChain:${spell.slug}:${best.primary.id}`, type: 'castChain',
      spellId: spell.id, entryId: spell.entryId, cost: spell.cost,
      save: spell.save, basic: spell.basic,
      targetId: best.primary.id, chainedIds,
      summary: `${spell.label} vs ${names.join(', ')}`
    });
  }
  return candidates;
}

/**
 * One candidate per ready heal spell x each injured ally within range —
 * same shape as buildSpellCandidates (#118's single-target spells), but
 * targeting `allies` instead of `opponents` and never offering a candidate
 * for an ally already at full HP (healing them would be a wasted action —
 * confirmed live this needs `ally.hp`/`ally.maxHp`, not just an id/name).
 * No `save`/`basic` here: confirmed live a healing-trait spell's damage
 * roll applies unconditionally (no save, no outcome-based scaling) when
 * targeting a willing living creature — see dungeon-combat.mjs's
 * castHealSpellAndApply.
 */
export function buildHealSpellCandidates({ readyHealSpells, allies, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyHealSpells) {
    if (spell.cost > actionsRemaining) continue;
    for (const ally of allies) {
      if (ally.distanceSquares > spell.rangeSquares) continue;
      if (ally.hp >= ally.maxHp) continue;
      candidates.push({
        id: `castHeal:${spell.slug}:${ally.id}`, type: 'castHeal',
        spellId: spell.id, entryId: spell.entryId, targetId: ally.id, cost: spell.cost,
        summary: `${spell.label} on ${ally.name}`
      });
    }
  }
  return candidates;
}

/**
 * The linked "Spell Effect" compendium item a buff spell (#170) actually
 * applies, parsed from its own description — confirmed live that
 * `entry.cast()` alone does NOT create this on the target (the same
 * "cast() only announces, never applies" pattern #118's own damage roll
 * and #121's condition application already need a separate step for);
 * dungeon-combat.mjs's `castBuffSpellAndApply` fetches this UUID via
 * `fromUuid()` and applies it directly via
 * `target.actor.createEmbeddedDocuments`. Every buff spell sampled during
 * research (Mountain Resilience, Blessing of Defiance, Infuse Vitality)
 * carries exactly one `@UUID[Compendium.pf2e.spell-effects.Item.ID]{...}`
 * tag; `null` when none is found (or it's from an unrelated compendium —
 * `pf2e.conditionitems`, say, which #121's debuff path already owns).
 */
export function parseSpellEffectUuid(descriptionHtml) {
  const match = /@UUID\[(Compendium\.pf2e\.spell-effects\.Item\.[^\]]+)\]\{[^}]*\}/.exec(
    descriptionHtml,
  );
  return match ? match[1] : null;
}

/**
 * The weapon-name restriction on a Reactive Strike/Attack of Opportunity
 * item's own name (#202), e.g. "Attack of Opportunity (Jaws Only)" ->
 * "jaws", "Reactive Strike (Tail Only)" -> "tail" — confirmed live across
 * real bestiary dragons this "(X Only)" suffix is how a multi-weapon
 * creature's reaction is restricted to a specific Strike. Returns `null`
 * for a plain, unrestricted name, or a non-weapon qualifier like
 * "(Special)" (Vrock/Balor-shaped — describes an *additional* trigger,
 * not a weapon restriction; #202's own v1 scope, the ranged-Strike
 * trigger only, never needs to parse that shape at all, since the
 * reactor just uses its normal reaction either way for that trigger).
 */
export function parseReactiveStrikeWeaponRestriction(itemName) {
  const match = /\(([a-z][a-z\s]*?)\s+only\)\s*$/i.exec(itemName ?? '');
  return match ? match[1].trim().toLowerCase() : null;
}

/**
 * One candidate per ready single-target buff spell x each ally within
 * range — same shape as `buildHealSpellCandidates`, minus its full-HP
 * exclusion (a buff applies regardless of current HP; there's no
 * equivalent "already at max" signal to check for a status effect without
 * inspecting the target's own current effects, deliberately out of scope
 * for v1 — an agent re-buffing an already-buffed ally is a minor
 * inefficiency, not a correctness bug).
 */
export function buildBuffSpellCandidates({ readyBuffSpells, allies, actionsRemaining }) {
  const candidates = [];
  for (const spell of readyBuffSpells) {
    if (spell.cost > actionsRemaining) continue;
    for (const ally of allies) {
      if (ally.distanceSquares > spell.rangeSquares) continue;
      candidates.push({
        id: `castBuff:${spell.slug}:${ally.id}`, type: 'castBuff',
        spellId: spell.id, entryId: spell.entryId, targetId: ally.id, cost: spell.cost,
        summary: `${spell.label} on ${ally.name}`
      });
    }
  }
  return candidates;
}

/** #616: Seek for hidden/undetected sneakers. Only offered when the hostile has
 * no targetable (observed) opponent, so it never competes with attacking. */
export function buildSeekCandidates({ seekTargets = [], opponents, actionsRemaining }) {
  if (!seekTargets.length || opponents.length || actionsRemaining < 1) return [];
  return [{
    id: 'seek', type: 'seek', cost: 1,
    summary: `Seek (${seekTargets.map((t) => t.name).join(', ')})`
  }];
}

/** Always available — lets the agent stop spending actions early. */
export function endTurnCandidate() {
  return { id: 'endTurn', type: 'endTurn', cost: 0, summary: 'End turn' };
}

/**
 * #909: the five PF2e basic combat maneuvers, taken verbatim from the
 * installed system's own lang/action-en.json action text (see this
 * feature's spec for the full reference table) — not approximated.
 * `attack` (#940): whether the action carries the `attack` trait (the
 * system's own macros pass `traits: ['attack']` for exactly these four), so
 * it takes and adds to the multiple attack penalty. Demoralize doesn't.
 */
export const MANEUVER_DEFS = Object.freeze({
  trip: { label: 'Trip', dcSlug: 'reflex', skill: 'athletics', attack: true },
  shove: { label: 'Shove', dcSlug: 'fortitude', skill: 'athletics', attack: true },
  grapple: { label: 'Grapple', dcSlug: 'fortitude', skill: 'athletics', attack: true },
  disarm: { label: 'Disarm', dcSlug: 'reflex', skill: 'athletics', attack: true },
  demoralize: { label: 'Demoralize', dcSlug: 'will', skill: 'intimidation', attack: false },
});

/** #940: whether maneuver `slug` has the attack trait (and so is subject
 * to, and counts toward, the multiple attack penalty). */
export function maneuverHasAttackTrait(slug) {
  return Object.hasOwn(MANEUVER_DEFS, slug ?? '') && MANEUVER_DEFS[slug].attack === true;
}

/** 30ft at this module's 5ft/square grid — Demoralize's own fixed range,
 * distinct from the melee reach the other four maneuvers use. */
export const DEMORALIZE_RANGE_SQUARES = 6;

/**
 * `attacker.maneuvers[slug]` -> `{eligible, reachSquares, skill?}`, already
 * resolved by dungeon-combat.mjs from real actor/weapon/skill data (the
 * free-hand-or-matching-weapon-trait and skill-exists checks — this
 * function has no Foundry API surface, so it never looks at raw actor
 * documents itself). `skill` is the statistic the attacker rolls (#911:
 * a feat such as Sly Disarm can substitute one). `opponent.sizeOk[slug]` ->
 * bool (false only for trip/shove/grapple/disarm against a target larger
 * than the attacker's per-slug size cap -- one size, or more with #911's
 * Titan Wrestler;
 * demoralize has no size restriction, so it never reads sizeOk at all).
 * `opponent.demoralizeImmune` -> bool, dungeon-combat.mjs's own real-time
 * worldTime check against this module's 10-minute immunity tracking.
 * `opponent.holdsItem` -> bool, whether the target is holding anything
 * Disarm could knock away.
 */
export function buildManeuverVocabulary({ attacker, opponents }) {
  const vocabulary = [];
  for (const slug of Object.keys(MANEUVER_DEFS)) {
    const a = attacker.maneuvers?.[slug];
    if (!a?.eligible) continue;
    for (const opponent of opponents) {
      if (!withinRangeAndSight(opponent, a.reachSquares)) continue;
      if (slug === 'demoralize' && opponent.demoralizeImmune) continue;
      if (slug !== 'demoralize' && opponent.sizeOk?.[slug] === false) continue;
      // Disarm needs an item to knock out of the target's grasp; only an
      // explicit `false` excludes (a caller that never computes it is
      // unaffected).
      if (slug === 'disarm' && opponent.holdsItem === false) continue;
      // #911: a feat-substituted statistic (Sly Disarm's Thievery) rides on
      // the entry so execution never re-derives it; the base skill stays
      // implicit.
      const substituted = a.skill && a.skill !== MANEUVER_DEFS[slug].skill;
      vocabulary.push({ type: 'maneuver', slug, targetId: opponent.id, ...(substituted ? { skill: a.skill } : {}) });
    }
  }
  return vocabulary;
}

/** #1009: bounds for the GM-only candidate-stage details record. */
export const CANDIDATE_STAGE_ID_CAP = 12;
export const CANDIDATE_STAGE_DROPPED_CAP = 12;

function stageEntryId(entry) {
  const slug = entry.slug ?? entry.baseSlug ?? entry.name;
  return `${entry.type}:${slug}${entry.targetId ? ':' + entry.targetId : ''}`;
}

/** #1009: compact summary of the vocabulary sent to the reasoning model. */
export function summarizeVocabulary(vocabulary) {
  if (!Array.isArray(vocabulary)) return { total: 0, byType: {}, ids: [], moreCount: 0 };
  const entries = vocabulary.filter((v) => v && typeof v === 'object');
  const byType = {};
  for (const v of entries) byType[v.type] = (byType[v.type] ?? 0) + 1;
  const ids = entries.slice(0, CANDIDATE_STAGE_ID_CAP).map(stageEntryId);
  return { total: entries.length, byType, ids, moreCount: Math.max(0, entries.length - ids.length) };
}

/**
 * #1009: classifies the model's raw picks against the vocabulary it was
 * offered -- accepted, or dropped with one of unknown-id / wrong-target /
 * not-legal / duplicate. Pure; never throws on junk picks.
 */
export function classifyPicks(picks, vocabulary) {
  if (!Array.isArray(picks)) return { returned: 0, accepted: 0, dropped: [], droppedMore: 0 };
  const vocab = Array.isArray(vocabulary) ? vocabulary.filter((v) => v && typeof v === 'object') : [];
  const seen = new Set();
  const dropped = [];
  let accepted = 0;
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || !pick.slug) {
      dropped.push({ id: '?', reason: 'not-legal' });
      continue;
    }
    const target = pick.targetId || null;
    const id = stageEntryId({ ...pick, targetId: target });
    const key = `${pick.type}\u0000${pick.slug}\u0000${target}`;
    if (seen.has(key)) {
      dropped.push({ id, reason: 'duplicate' });
      continue;
    }
    seen.add(key);
    const sameSlug = vocab.filter((v) => v.type === pick.type && v.slug === pick.slug);
    if (!sameSlug.length) {
      dropped.push({ id, reason: 'unknown-id' });
    } else if (!sameSlug.some((v) => !v.targetId || v.targetId === target)) {
      dropped.push({ id, reason: 'wrong-target' });
    } else {
      accepted += 1;
    }
  }
  return {
    returned: picks.length,
    accepted,
    dropped: dropped.slice(0, CANDIDATE_STAGE_DROPPED_CAP),
    droppedMore: Math.max(0, dropped.length - CANDIDATE_STAGE_DROPPED_CAP),
  };
}

/** #1148: max length of a recorded candidate-stage failure reason. */
export const CANDIDATE_STAGE_MESSAGE_CAP = 160;

const FALLBACK_STATUSES = new Set(['timeout', 'network', 'http', 'malformed']);

/** #1148: true exactly for the statuses where the turn used deterministic candidates. */
export function isFallbackStatus(status) {
  return FALLBACK_STATUSES.has(status);
}

function boundedMessage(value) {
  let text;
  try {
    text = typeof value === 'string' ? value : String(value);
  } catch {
    text = 'unknown error';
  }
  text = text.replace(/\s+/g, ' ').trim();
  return text.length > CANDIDATE_STAGE_MESSAGE_CAP ? text.slice(0, CANDIDATE_STAGE_MESSAGE_CAP) : text;
}

/**
 * #1148: classifies the candidate stage call's outcome. Pure and total --
 * never throws. `timeoutSeconds` is the client cap (CANDIDATES_TIMEOUT_MS / 1000).
 */
export function classifyCandidateStage({ error, response, timeoutSeconds } = {}) {
  if (error !== undefined && error !== null) {
    switch (error?.kind) {
      case 'timeout':
        return { status: 'timeout', message: boundedMessage(`no response after ${timeoutSeconds} s`) };
      case 'http':
        return {
          status: 'http',
          message: boundedMessage(error.serviceMessage ?? 'unknown error'),
          ...(error.status !== undefined ? { httpStatus: error.status } : {}),
        };
      case 'malformed':
        return { status: 'malformed', message: 'response was not JSON' };
      case 'network':
        return { status: 'network', message: boundedMessage(error.message ?? 'unknown error') };
      default:
        return { status: 'network', message: boundedMessage(error) };
    }
  }
  const picks = response?.picks;
  if (!Array.isArray(picks)) return { status: 'malformed', message: 'response had no picks array' };
  return { status: picks.length === 0 ? 'ok-empty' : 'ok' };
}

/**
 * #1234: advances the per-combat run of consecutive candidate-stage fallbacks.
 * Returns the new `{ run, notified }` state and whether the GM should be told
 * now (exactly once per outage, when the run first reaches `threshold`; a
 * threshold of 0 disables). A stage with no classification leaves the state
 * unchanged. Pure and total; never mutates `prev`.
 */
export function nextFailureRun(prev, stage, threshold) {
  const run0 = Number.isFinite(prev?.run) && prev.run > 0 ? Math.floor(prev.run) : 0;
  const state0 = { run: run0, notified: prev?.notified === true && run0 > 0 };
  if (stage?.status === 'ok' || stage?.status === 'ok-empty') {
    return { state: { run: 0, notified: false }, whisper: false };
  }
  if (stage?.fallback !== true) return { state: state0, whisper: false };
  const run = state0.run + 1;
  const whisper = threshold > 0 && !state0.notified && run >= threshold;
  return { state: { run, notified: state0.notified || whisper }, whisper };
}

/** #1009: assembles the `candidateStage` object recorded on a turn's first action.
 * #1148: an optional `classification` adds status/reason/httpStatus/fallback/deterministicUsed. */
export function buildCandidateStageInfo({ meta, clientMs, vocabulary, picks, classification }) {
  const merged = meta && typeof meta === 'object' && !Array.isArray(meta) ? { ...meta } : {};
  if (Number.isFinite(clientMs)) merged.clientMs = clientMs;
  const info = {
    ...(Object.keys(merged).length ? { meta: merged } : {}),
    vocabulary: summarizeVocabulary(vocabulary),
    picks: classifyPicks(picks, vocabulary),
  };
  if (classification && typeof classification === 'object') {
    const fallback = isFallbackStatus(classification.status);
    info.status = classification.status;
    info.reason = classification.message ?? null;
    info.httpStatus = classification.httpStatus ?? null;
    info.fallback = fallback;
    info.deterministicUsed = fallback;
  }
  return info;
}

/**
 * Validates `maneuverPicks` (the agent service's own reasoning-model
 * response, persisted once per turn onto agentTurnState by
 * dungeon-combat.mjs's runAgentDecisionLoop) against `maneuverVocabulary`
 * — the authoritative referential-integrity check this whole pipeline
 * relies on. A pick whose (type, slug, targetId) triple isn't a literal
 * member of maneuverVocabulary, or whose target isn't in `opponents`
 * anymore, is silently dropped rather than executed.
 */
export function buildManeuverCandidates({ maneuverVocabulary = [], maneuverPicks = null, opponents = [] }) {
  if (!maneuverPicks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of maneuverPicks) {
    // Model output: tolerate junk entries and duplicate picks.
    if (!pick || typeof pick !== 'object') continue;
    const id = `maneuver:${pick.slug}:${pick.targetId}`;
    if (seen.has(id)) continue;
    const matched = maneuverVocabulary.find(
      (v) => v.type === pick.type && v.slug === pick.slug && v.targetId === pick.targetId,
    );
    if (!matched) continue;
    const opponent = opponents.find((o) => o.id === pick.targetId);
    if (!opponent) continue;
    seen.add(id);
    const label = MANEUVER_DEFS[pick.slug]?.label ?? pick.slug;
    // #990: payoff of a Devise a Stratagem mark on this opponent.
    const note = opponent.maneuverNotes?.[pick.slug];
    const named = note ? `${label} vs ${opponent.name} (${note})` : `${label} vs ${opponent.name}`;
    const summary = pick.rationale ? `${named} — ${pick.rationale}` : named;
    candidates.push({
      id,
      type: 'maneuver',
      slug: pick.slug,
      targetId: pick.targetId,
      ...(matched.skill ? { skill: matched.skill } : {}),
      cost: 1,
      summary,
    });
  }
  return candidates;
}

/**
 * #910: the feat/class-action vocabulary, built from two already-
 * eligibility-filtered plain-object lists dungeon-combat.mjs computes from
 * real actor/item data (this file has no Foundry API surface) --
 * `selfEffectEntries` (every one-action/free item whose selfEffect passed
 * #914's derived eligibility filter, each with an effectSummary/
 * durationLabel/frequencyLabel) and `compositeEntries` (the curated Sudden Charge/Lunge/Twin
 * Feint allowlist, each already matched to a real opponent) and #922's
 * `targetedSelfEffectEntries` (Hunt Prey/Devise a Stratagem/#946 marks, one per legal
 * opponent) and #947's `targetedActionEntries` (targeted feats with no
 * selfEffect -- Intimidating Strike, Unbalancing Finisher, Instant Opening
 * -- one per legal opponent, `attack` when the feat makes a Strike).
 * Self-effect entries are self-targeted (targetId: null);
 * composite and targeted self-effect entries always carry a real opponent id. `traits` carries only the action traits that
 * gate per-turn reuse (`flourish`, `stance`, `finisher`): an entry is dropped
 * once this turn already spent a flourish/stance/finisher action, and after
 * a finisher no entry that makes a Strike is offered (#947).
 */
export function buildFeatVocabulary({ selfEffectEntries = [], compositeEntries = [], targetedSelfEffectEntries = [], targetedActionEntries = [], kineticAuraEntries = [], elementalTransformationEntries = [], clearAsAirEntries = [], elementalBlastEntries = [], twoElementInfusionEntries = [], twoElementBlastEntries = [], freshProduceEntries = [], eatProduceEntries = [], conflagrationEntries = [], spellshapeEntries = [], spellstrikeEntries = [], reloadEntries = [], gunslingerEntries = [], devotedGuardianEntries = [], battleMedicineEntries = [], noCauseForAlarmEntries = [], fatedDuelEntries = [], droppedWeaponEntries = [], wallOfFireEntries = [], turnState = null }) {
  const blocked = (traits = []) =>
    (turnState?.flourishUsed && traits.includes('flourish')) ||
    (turnState?.stanceUsed && traits.includes('stance')) ||
    (turnState?.finisherUsed && traits.includes('finisher'));
  const vocabulary = [];
  for (const entry of selfEffectEntries) {
    if (blocked(entry.traits)) continue;
    // #1343: Divine Weapon's trigger -- only after a divine-slot cast this turn.
    if (entry.requiresDivineSlotCast && !turnState?.divineSlotCastThisTurn) continue;
    // #3213: Prayer-Touched Weapon -- the MOST RECENT action must have been that cast (a later Strike or other action ends it).
    if (entry.requiresLastActionDivineCast && turnState?.lastAction?.divineSlotCast !== true) continue;
    // #3335: Psi Strikes, Apparition's Enhancement -- the MOST RECENT action must have been a Cast a Spell (`lastAction.spellCast`, replaced by any later action);
    // `nonCantrip` refuses a cantrip and a spell whose cantrip fact is unknown.
    // #3337: `dealtEnergy` (Energy Ward) also needs the cast spell's stamped `types` to hold an energy type.
    if (entry.requiresLastActionCast && (!turnState?.lastAction?.spellCast || (entry.nonCantrip && turnState.lastAction.spellCast.cantrip !== false) || (entry.dealtEnergy && !dealtEnergy(lastCastFacts(turnState))))) continue;
    vocabulary.push({
      type: 'feat', kind: 'selfEffect',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, replacesStance: entry.replacesStance ?? null, traits: entry.traits ?? [],
      // #914: deterministic labels so the reasoning model can tell buffs
      // apart by purpose (it never sees raw rule elements).
      effectSummary: entry.effectSummary ?? null,
      durationLabel: entry.durationLabel ?? null,
      frequencyLabel: entry.frequencyLabel ?? null,
      // #991: one entry per legal choice (Hunt Runelord's school, ...).
      ...(entry.choice ? { baseSlug: entry.baseSlug, choice: entry.choice } : {}),
    });
  }
  for (const entry of compositeEntries) {
    // #947: every composite feat makes a Strike -- none after a finisher.
    if (blocked(entry.traits) || turnState?.finisherUsed) continue;
    vocabulary.push({
      type: 'feat', kind: 'composite',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [],
    });
  }
  // #922: self-effect actions whose effect is bound to a chosen opponent by
  // the system's own TokenMark rule (Hunt Prey, Devise a Stratagem, #946's
  // derived marks: Smite, Duelist's Challenge, Size Up) -- one
  // entry per legal target.
  for (const entry of targetedSelfEffectEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'targetedSelfEffect',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [],
      effectSummary: entry.effectSummary ?? null,
      // #990: Devise a Stratagem's per-mode entries.
      ...(entry.stratagem ? { baseSlug: entry.baseSlug, stratagem: entry.stratagem } : {}),
    });
  }
  // #947: targeted feats with no selfEffect (Intimidating Strike,
  // Unbalancing Finisher, Instant Opening, ...) -- one entry per legal
  // target; one that makes a Strike (`attack`) is never offered after a
  // finisher this turn.
  for (const entry of targetedActionEntries) {
    if (blocked(entry.traits) || (entry.attack && turnState?.finisherUsed)) continue;
    vocabulary.push({
      type: 'feat', kind: 'targetedAction',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [], attack: entry.attack === true,
      effectSummary: entry.effectSummary ?? null,
      // #1117: one entry per affordable Mythic Point spend level.
      ...(entry.mythicSpend ? { baseSlug: entry.baseSlug, mythicSpend: entry.mythicSpend, mythicCost: entry.mythicCost } : {}),
      // #1120: the reviewed kinetic state predicates (carried for the AI history).
      ...(entry.requires ? { requires: entry.requires } : {}),
    });
  }
  // #1120: Channel Elements (the kinetic aura) -- a self-targeted action, offered
  // only when it unlocks an allowlisted impulse (dungeon-combat.mjs).
  for (const entry of kineticAuraEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'kineticAura',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
    });
  }
  // #1857: Elemental Transformation -- self-targeted; the entry carries its element and heightened rank.
  for (const entry of elementalTransformationEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'elementalTransformation',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null, element: entry.element, rank: entry.rank,
    });
  }
  // #2167: Clear as Air -- self-targeted, the item's own cost.
  for (const entry of clearAsAirEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'clearAsAir',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
    });
  }
  // #2494: Elemental Blast -- one entry per enemy x element x damage type x melee/ranged x cost; the slug names the variant (a pick matches on slug + target).
  for (const entry of elementalBlastEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'elementalBlast',
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
      element: entry.element, damageType: entry.damageType, melee: entry.melee, rangeFeet: entry.rangeFeet, preferred: entry.preferred === true,
    });
  }
  // #2169: Two-Element Infusion -- the free action (cost 0, no target), then the combined blasts it unlocks: one per enemy x element pair
  // x damage type of each x melee/ranged x cost x odd-total choice; the slug names the variant (a pick matches on slug + target).
  for (const entry of twoElementInfusionEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'twoElementInfusion',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
    });
  }
  for (const entry of twoElementBlastEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'twoElementBlast',
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
      elements: entry.elements, damageTypes: entry.damageTypes, oddHigher: entry.oddHigher, melee: entry.melee, rangeFeet: entry.rangeFeet, preferred: entry.preferred === true,
    });
  }
  // #2170: Fresh Produce -- one entry per creature in the kinetic aura (the entry names it: the pick's targetId is that creature, an ally or the
  // kineticist itself, so the opponent filter in buildFeatCandidates does not apply). Eat produce -- the held piece, an Interact (1 action).
  for (const entry of freshProduceEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'freshProduce',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: entry.recipientId, recipientTarget: true, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
    });
  }
  for (const entry of eatProduceEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'eatProduce',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
    });
  }
  // #2168: Walk Through the Conflagration -- one entry per whorl timing (depart, arrive), the item's own cost; the slug carries the timing.
  for (const entry of conflagrationEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'conflagration',
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null, choice: entry.choice,
    });
  }
  // #1120: an allowlisted spellshape feat sets the pending record; none is offered
  // while one is pending (no stacking), and only a modification the cast executors
  // can honor is ever offered.
  if (!turnState?.pendingSpellshape) {
    for (const entry of spellshapeEntries) {
      if (blocked(entry.traits) || !modificationExecutable(entry.modification)) continue;
      vocabulary.push({
        type: 'feat', kind: 'spellshape',
        itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
        targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null, modification: entry.modification,
      });
    }
  }
  // #1389: Spellstrike, Recharge Spellstrike and the reviewed Magus feats. The
  // entry's `slug` is unique per (weapon, spell) so the model's (slug, targetId)
  // pick is unambiguous; `baseSlug` is the feat's own slug. Those that make a
  // Strike (all but the recharges) are never offered after a finisher.
  for (const entry of spellstrikeEntries) {
    if (blocked(entry.traits) || (entry.kind !== 'spellstrikeRecharge' && entry.kind !== 'magusAnalysis' && entry.kind !== 'maelstromFlow' && entry.kind !== 'runningRecharge' && entry.kind !== 'spellCrash' && turnState?.finisherUsed)) continue;
    vocabulary.push({
      type: 'feat', kind: entry.kind,
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId ?? null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null,
      ...Object.fromEntries(SPELLSTRIKE_FIELDS.filter((f) => entry[f] !== undefined).map((f) => [f, entry[f]])),
    });
  }
  // #1390: Reload -- a self-targeted action (no attack trait, so allowed after a finisher).
  for (const entry of reloadEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'reload',
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null, weaponId: entry.weaponId,
      ...(entry.clearJam ? { clearJam: true } : {}), // #1876
    });
  }
  // #1390: the reviewed Gunslinger feats. Reloading Strike and Phalanx Breaker make a Strike, so a
  // finisher bars them; Running Reload and Warning Shot (no attack trait) are still allowed.
  for (const entry of gunslingerEntries) {
    if (blocked(entry.traits) || (GUNSLINGER_STRIKE_KINDS.has(entry.gunslingerKind) && turnState?.finisherUsed)) continue;
    vocabulary.push({
      type: 'feat', kind: 'gunslinger',
      itemId: entry.itemId, slug: entry.slug, baseSlug: entry.baseSlug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId ?? null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null,
      ...Object.fromEntries(GUNSLINGER_FIELDS.filter((f) => entry[f] !== undefined).map((f) => [f, entry[f]])),
    });
  }
  // #2277: Pick up a dropped weapon -- an Interact (no attack trait) naming the dropped-weapon token in reach.
  for (const entry of droppedWeaponEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'pickUpDroppedWeapon',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null, droppedTokenId: entry.droppedTokenId,
    });
  }
  // #2586: Devoted Guardian -- guard one adjacent ally (the entry names the ward). No attack trait, so a finisher does not bar it.
  for (const entry of devotedGuardianEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'devotedGuardian',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null, wardId: entry.wardId,
    });
  }
  // #2588: Battle Medicine -- patch up one adjacent hurt ally (the entry names the patient). Healing trait only, so a finisher does not bar it.
  for (const entry of battleMedicineEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'battleMedicine',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null, patientId: entry.patientId,
    });
  }
  // #2589: No Cause for Alarm -- one Diplomacy check against every Frightened creature within 10 feet (the entry is offered only when it helps more allies than enemies).
  for (const entry of noCauseForAlarmEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'noCauseForAlarm',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.summary ?? null,
    });
  }
  // #2175: Fated Duel -- one entry per opponent within 30 feet (the entry names it); no attack trait, so a finisher does not bar it.
  for (const entry of fatedDuelEntries) {
    if (blocked(entry.traits)) continue;
    vocabulary.push({
      type: 'feat', kind: 'fatedDuel',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: entry.targetId, traits: entry.traits ?? [], effectSummary: entry.summary ?? null,
    });
  }
  // #1991: Wall of Fire -- one best placement per spell the caster can cast (the entry carries the start square, direction and castKey); a spell, not a feat, so no flourish/stance/finisher gate.
  for (const entry of wallOfFireEntries) {
    vocabulary.push({
      type: 'feat', kind: 'wallOfFire',
      itemId: entry.itemId, slug: entry.slug, name: entry.name, cost: entry.cost,
      targetId: null, traits: entry.traits ?? [], effectSummary: entry.effectSummary ?? null,
      spellId: entry.spellId, entryId: entry.entryId, start: entry.start, dir: entry.dir, castKey: entry.castKey,
    });
  }
  return vocabulary;
}

/** #1390: what a Gunslinger entry carries to its candidate; the kinds that make a Strike. */
const GUNSLINGER_FIELDS = ['gunslingerKind', 'weaponId', 'weaponSlug', 'secondTargetId', 'secondWeaponId', 'calledShotPart', 'trickShotObject']; // #2283: Penetrating Fire's far target; #2276: Paired Shots' second weapon; #2281: Called Shot's declared part; #2251: Trick Shot's object
const GUNSLINGER_STRIKE_KINDS = new Set(['reloadingStrike', 'phalanxBreaker', 'riskyReload', 'finalShot', 'scatterBlast', 'coverFire', 'snipersAim', 'vitalShot', 'headshot', 'twinShotKnockdown', 'smokeCurtain', 'alchemicalShot', 'penetratingFire', 'pairedShots', 'calledShot', 'trickShot', 'siegebreaker', 'blastTackle']); // #2284: Siegebreaker and Blast Tackle; #1876, #1878, #1879, #2285, #2283, #2276, #2281, #2251

/** #1389: what a Spellstrike entry carries to its candidate. */
const SPELLSTRIKE_FIELDS = ['weaponSlug', 'spellId', 'entryId', 'spellRank', 'secondTargetId', 'secondWeaponSlug', 'targetIds', 'secondSpellId', 'secondEntryId', 'secondSpellRank', 'weaponId', 'rune', 'area'];
const SPELLSTRIKE_KINDS = new Set(['spellstrike', 'spellstrikeRecharge', 'cascadingRay', 'magusAnalysis', 'maelstromFlow', 'runningRecharge', 'rechargingFlurry', 'spellCrash']); // #3165

/**
 * #910: validates `picks` (the agent service's combined maneuver+feat
 * response, persisted once per turn in agentTurnState's maneuverPicks
 * field -- no second field or fetch for this category) against
 * `featVocabulary`, ignoring any pick whose `type` isn't 'feat' (those
 * belong to buildManeuverCandidates). The response schema only carries
 * (type, slug, targetId, rationale), so a pick matches on (slug, targetId);
 * an `itemId`/`kind` the model volunteers anyway must agree too. A
 * composite pick whose opponent is gone is dropped.
 */
export function buildFeatCandidates({ featVocabulary = [], picks = null, opponents = null, hiddenOpponents = [] }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || pick.type !== 'feat') continue;
    const targetId = pick.targetId || null;
    const match = featVocabulary.find((v) => v.slug === pick.slug && v.targetId === targetId);
    if (!match) continue;
    if (pick.itemId !== undefined && pick.itemId !== match.itemId) continue;
    if (pick.kind !== undefined && pick.kind !== match.kind) continue;
    let id = match.targetId ? `feat:${match.itemId}:${match.targetId}` : `feat:${match.itemId}`;
    // #990: one candidate per (item, target, stratagem).
    if (match.stratagem) id = `${id}:${match.stratagem}`;
    // #991: one candidate per (item, choice).
    if (match.choice) id = `${id}:${match.choice.value}`;
    // #1117: one candidate per (item, target, Mythic Point spend level).
    if (match.mythicSpend) id = `${id}:spend${match.mythicSpend}`;
    // #1389: one candidate per pick slug (weapon x spell x feat).
    if (SPELLSTRIKE_KINDS.has(match.kind) || match.kind === 'gunslinger') id = `${id}:${match.slug}`; // #1390: per weapon too
    if (match.kind === 'elementalBlast' || match.kind === 'twoElementBlast') id = `${id}:${match.slug}`; // #2494, #2169: one candidate per blast variant
    if (seen.has(id)) continue;
    let label = match.name;
    // #914: a self-effect entry's own effect summary/duration, when known.
    if (match.effectSummary) {
      label = `${match.name} (${match.effectSummary}${match.durationLabel ? `, ${match.durationLabel}` : ''})`;
    }
    if (match.targetId && opponents && !match.recipientTarget) { // #2170: a Fresh Produce recipient is not an opponent
      // #4075, #4108: the SINGLE Elemental Blast and Cascading Ray alone may name a light-hidden target (their executors roll the DC 11 flat check); every other kind reads the observed list only.
      const opponent = opponents.find((o) => o.id === match.targetId) ?? ((match.kind === 'elementalBlast' || match.kind === 'cascadingRay') ? (hiddenOpponents ?? []).find((o) => o.id === match.targetId) : undefined);
      if (!opponent) continue;
      // #922: a targeted self-effect's summary already names the target.
      label = match.effectSummary ? `${match.name} (${match.effectSummary})` : `${match.name} vs ${opponent.name}`;
      label = hiddenNote(opponent, label);
    }
    seen.add(id);
    const candidate = {
      id, type: 'feat', kind: match.kind, itemId: match.itemId, slug: match.baseSlug ?? match.slug, name: match.name,
      targetId: match.targetId, cost: match.cost,
    };
    if (match.stratagem) candidate.stratagem = match.stratagem;
    if (match.choice) candidate.choice = match.choice;
    if (match.kind === 'selfEffect') candidate.replacesStance = match.replacesStance ?? null;
    if (match.kind === 'targetedAction') candidate.attack = match.attack === true;
    if (match.kind === 'spellshape') candidate.modification = match.modification;
    if (match.kind === 'elementalTransformation') { candidate.element = match.element; candidate.rank = match.rank; } // #1857
    if (match.requires) candidate.requires = match.requires;
    if (SPELLSTRIKE_KINDS.has(match.kind)) {
      for (const f of SPELLSTRIKE_FIELDS) if (match[f] !== undefined) candidate[f] = match[f];
    }
    if (match.mythicSpend) candidate.mythicSpend = match.mythicSpend;
    if (match.kind === 'elementalBlast') { // #2494
      candidate.element = match.element; candidate.damageType = match.damageType; candidate.melee = match.melee; candidate.rangeFeet = match.rangeFeet; candidate.preferred = match.preferred;
    }
    if (match.kind === 'twoElementBlast') { // #2169
      candidate.elements = match.elements; candidate.damageTypes = match.damageTypes; candidate.oddHigher = match.oddHigher; candidate.melee = match.melee; candidate.rangeFeet = match.rangeFeet; candidate.preferred = match.preferred;
    }
    if (match.kind === 'wallOfFire') { candidate.spellId = match.spellId; candidate.entryId = match.entryId; candidate.start = match.start; candidate.dir = match.dir; candidate.castKey = match.castKey; } // #1991
    if (match.kind === 'devotedGuardian') candidate.wardId = match.wardId; // #2586
    if (match.kind === 'battleMedicine') candidate.patientId = match.patientId; // #2588
    if (match.kind === 'pickUpDroppedWeapon') candidate.droppedTokenId = match.droppedTokenId; // #2277
    if (match.kind === 'reload') { candidate.weaponId = match.weaponId; if (match.clearJam) candidate.clearJam = true; } // #1390, #1876
    if (match.kind === 'gunslinger') {
      for (const f of GUNSLINGER_FIELDS) if (match[f] !== undefined) candidate[f] = match[f];
    }
    candidate.traits = match.traits ?? [];
    candidate.summary = pick.rationale ? `${label} — ${pick.rationale}` : label;
    candidates.push(candidate);
  }
  return candidates;
}

/** #915: at most this many NPC-ability entries go to the reasoning model per turn. */
export const NPC_ABILITY_VOCABULARY_CAP = 8;

/**
 * #915: the NPC save-ability vocabulary, built from dungeon-combat.mjs's
 * ready lists (this file has no Foundry API surface). `readyAreaAbilities`
 * entries carry real precomputed `placements` (the same `affected`/
 * `affectedAllies` shape the area spells and breath weapons use) and are
 * offered once, at the placement catching the most enemies then the fewest
 * allies; for an ability that affects allies ("Creatures within ...", not
 * "Each enemy in ...") only placements catching no ally are considered.
 * `readySingleTargetAbilities` entries carry `rangeFeet` and are offered once
 * per opponent in range and in sight. `immuneIds` (temporarily immune, or
 * immune to the ability's traits) are never counted or targeted. Capped at
 * NPC_ABILITY_VOCABULARY_CAP, most enemies affected first.
 */
/** #2970: the whole squares a stated range of `rangeFeet` covers (one square is 5 ft); shared by the offer and the gate printout. */
export function npcAbilityRangeSquares(rangeFeet) {
  return Math.floor(rangeFeet / 5);
}

export function buildNpcAbilityVocabulary({ readyAreaAbilities = [], readySingleTargetAbilities = [], opponents = [], actionsRemaining }) {
  const base = (ability) => ({
    type: 'npcAbility', itemId: ability.itemId, slug: ability.slug, name: ability.name,
    mode: ability.mode, cost: ability.cost,
    ...(ability.shapeKey ? { shapeKey: ability.shapeKey } : {}), // #4521: the alternate shape of a "choice of" ability
  });
  const entries = [];
  for (const ability of readyAreaAbilities) {
    if (ability.cost > actionsRemaining) continue;
    const immune = new Set(ability.immuneIds ?? []);
    const placements = (ability.placements ?? []).map((p) => ({
      ...p,
      affected: p.affected.filter((o) => !immune.has(o.id)),
      affectedAllies: ability.affectsAllies ? (p.affectedAllies ?? []).filter((o) => !immune.has(o.id)) : [],
    }));
    const best = bestAreaPlacement(placements.filter((p) => p.affectedAllies.length === 0));
    if (!best) continue;
    entries.push({
      ...base(ability), targetId: null,
      centerType: best.centerType, centerId: best.centerId ?? null,
      affectedIds: best.affected.map((o) => o.id), ...affectedSegmentsOf(best.affected), // #4393: the caught segments of a troop (a cone saves per segment)
      ...placementNoteOf(best, placements, CHOOSER_WHY.npcArea, ability.label ?? ability.name), // #4242
      summary: ability.summary,
    });
  }
  for (const ability of readySingleTargetAbilities) {
    if (ability.cost > actionsRemaining) continue;
    const immune = new Set(ability.immuneIds ?? []);
    const rangeSquares = npcAbilityRangeSquares(ability.rangeFeet);
    for (const opponent of opponents) {
      if (immune.has(opponent.id) || !withinRangeAndSight(opponent, rangeSquares)) continue;
      entries.push({ ...base(ability), targetId: opponent.id, affectedIds: [opponent.id], summary: ability.summary });
    }
  }
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => b.entry.affectedIds.length - a.entry.affectedIds.length || a.index - b.index)
    .slice(0, vocabularyCap(NPC_ABILITY_VOCABULARY_CAP))
    .map(({ entry }) => entry);
}

/**
 * #915: validates the combined once-per-turn picks against
 * `npcAbilityVocabulary`, ignoring any pick whose `type` isn't 'npcAbility'.
 * Like feat picks, the response schema only carries (type, slug, targetId,
 * rationale), so a pick matches on (slug, targetId) -- null for an area
 * ability; an `itemId` the model volunteers must agree. A single-target pick
 * whose opponent is gone is dropped.
 */
export function buildNpcAbilityCandidates({ npcAbilityVocabulary = [], picks = null, opponents = null }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || pick.type !== 'npcAbility') continue;
    const targetId = pick.targetId || null;
    const match = npcAbilityVocabulary.find((v) => v.slug === pick.slug && v.targetId === targetId);
    if (!match) continue;
    if (pick.itemId !== undefined && pick.itemId !== match.itemId) continue;
    const id = (match.targetId ? `npcAbility:${match.itemId}:${match.targetId}` : `npcAbility:${match.itemId}`) + (match.shapeKey ? `:${match.shapeKey}` : ""); // #4521
    if (seen.has(id)) continue;
    let label = match.name;
    if (match.targetId) {
      const opponent = (opponents ?? []).find((o) => o.id === match.targetId);
      if (!opponent) continue;
      label = `${match.name} vs ${opponent.name}`;
    }
    if (match.summary) label = `${label} (${match.summary})`;
    seen.add(id);
    candidates.push({
      id, type: 'npcAbility', itemId: match.itemId, slug: match.slug, name: match.name, mode: match.mode,
      targetId: match.targetId, affectedIds: match.affectedIds, cost: match.cost,
      ...(match.shapeKey ? { shapeKey: match.shapeKey } : {}), // #4521: the executor runs the shape this names
      ...(match.centerType ? { centerType: match.centerType, centerId: match.centerId ?? null } : {}), // #4306: the area's centre and #4242's placement note ride on the candidate (the area executor and the AI log read them)
      ...(match.placementNote ? { placementNote: match.placementNote } : {}),
      ...(match.affectedSegments ? { affectedSegments: match.affectedSegments } : {}), // #4393
      summary: pick.rationale ? `${label} — ${pick.rationale}` : label,
    });
  }
  return candidates;
}

/** #932: at most this many NPC movement-ability entries go to the reasoning
 * model per turn. */
export const NPC_MOVE_VOCABULARY_CAP = 8;

/**
 * #932: the NPC movement-ability vocabulary (Gallop, Swift Leap, Swoop,
 * Phase Jump, ...), built from dungeon-combat.mjs's ready entries (this file
 * has no Foundry API surface). Each entry is one parsed ability
 * (npc-move-parse.mjs) the creature can use now: `{ itemId, slug, name,
 * cost, traits, kind: "move"|"strike"|"teleport", plan, mode, feet,
 * speedSquares, strikeOptions, teleportOptions }`.
 *  - `move` (no Strike): `approach` / `retreat` per opponent with the same
 *    eligibility as the generic Stride postures (buildMovementCandidates).
 *  - `strike`: the `(posture, targetId)` pairs dungeon-combat.mjs found a
 *    real path for (`strikeOptions`) -- the move ends, or passes, within
 *    reach of the target with a matching ready Strike.
 *  - `teleport`: the `(posture, targetId)` pairs with a real free
 *    destination (`teleportOptions`).
 * An entry whose flourish/stance trait is spent this turn is dropped.
 * Capped at NPC_MOVE_VOCABULARY_CAP, interleaved across abilities so one
 * ability with many targets can't crowd the others out.
 */
export function buildNpcMoveVocabulary({ npcMoveEntries = [], opponents = [], hasRangedOrReach = false, turnState = null, describe = null }) {
  const blocked = (traits = []) =>
    (turnState?.flourishUsed && traits.includes('flourish')) ||
    (turnState?.stanceUsed && traits.includes('stance'));
  const nameOf = (id) => opponents.find((o) => o.id === id)?.name ?? null;
  const ranked = [];
  for (const entry of npcMoveEntries) {
    if (blocked(entry.traits)) continue;
    let options;
    if (entry.kind === 'move') {
      options = [];
      for (const opponent of opponents) {
        if (opponent.distanceSquares > AGENT_MELEE_REACH_SQUARES) options.push({ posture: 'approach', targetId: opponent.id });
        else if (entry.chain && entry.validPostures?.some((v) => v.posture === 'reposition' && v.targetId === opponent.id)) {
          // #1564: a Stride-and-Strike chain with a real first Stride that stays in reach of an adjacent opponent.
          options.push({ posture: 'reposition', targetId: opponent.id });
        } else if (hasRangedOrReach) options.push({ posture: 'retreat', targetId: opponent.id });
        // #3052: a move-plus-multi-Strike ability whose walk goes on to a second creature is also offered with the first already in reach.
        if (opponent.distanceSquares <= AGENT_MELEE_REACH_SQUARES && entry.plan?.strideStrikes && entry.validPostures?.some((v) => v.posture === 'approach' && v.targetId === opponent.id)) {
          options.push({ posture: 'approach', targetId: opponent.id });
        }
      }
      // #973: in a scene with terrain, only the (posture, target) pairs
      // dungeon-combat.mjs really found a route for (swim needs water, ...).
      if (entry.validPostures) {
        options = options.filter((o) => entry.validPostures.some((v) => v.posture === o.posture && v.targetId === o.targetId));
      }
      // #1388: path-damage options carry advisory enemy/ally counts; order them
      // by enemies minus allies (stable) BEFORE ranks are assigned, so the cap
      // keeps the best ones.
      if (entry.validPostures?.some((v) => v.hits)) {
        options = options.map((o) => ({ ...o, hits: entry.validPostures.find((v) => v.posture === o.posture && v.targetId === o.targetId)?.hits ?? null }));
        const score = (o) => (o.hits ? o.hits.enemies - o.hits.allies : 0);
        options.sort((a, b) => score(b) - score(a));
      }
    } else if (entry.kind === 'strike') {
      options = entry.strikeOptions ?? [];
    } else if (entry.kind === 'teleport') {
      options = entry.teleportOptions ?? [];
    } else if (entry.kind === 'trample') {
      // #986: the (target, trample count) pairs dungeon-combat.mjs routed.
      options = entry.trampleOptions ?? [];
    } else {
      continue;
    }
    options.forEach(({ posture, targetId, trampleCount, hits }, rank) => {
      const targetName = nameOf(targetId);
      if (!targetName) return;
      const summary = describe ? describe(entry, { posture, targetName, count: trampleCount ?? null, hits: hits ?? null }) : `${entry.name} (${posture}) ${targetName}`;
      ranked.push({
        rank,
        entry: {
          type: 'npcMove', kind: entry.kind, itemId: entry.itemId, slug: entry.slug, name: entry.name,
          cost: entry.cost, posture, targetId, traits: entry.traits ?? [], summary,
          ...(entry.variant ? { variant: entry.variant } : {}),
        },
      });
    });
  }
  return ranked
    .map((r, index) => ({ ...r, index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, vocabularyCap(NPC_MOVE_VOCABULARY_CAP))
    .sort((a, b) => a.index - b.index)
    .map((r) => r.entry);
}

/**
 * #932: validates the combined once-per-turn picks against
 * `npcMoveVocabulary`, ignoring any pick whose `type` isn't 'npcMove'. The
 * response schema only carries (type, slug, targetId, rationale), so a pick
 * names an ability and a target; every posture the vocabulary offers for
 * that pair becomes a candidate (the per-action /v1/combat-decision call
 * then picks approach vs retreat, or next to vs away from). An `itemId` the
 * model volunteers must agree; a pick whose opponent is gone is dropped.
 */
export function buildNpcMoveCandidates({ npcMoveVocabulary = [], picks = null, opponents = null }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || pick.type !== 'npcMove') continue;
    const targetId = pick.targetId || null;
    const matches = npcMoveVocabulary.filter((v) => v.slug === pick.slug && v.targetId === targetId);
    for (const match of matches) {
      if (pick.itemId !== undefined && pick.itemId !== match.itemId) continue;
      if (opponents && !opponents.some((o) => o.id === match.targetId)) continue;
      // #1743: a variant of one ability (Shadow Step at 2 actions) is its own candidate.
      const id = `npcMove:${match.itemId}:${match.posture}:${match.targetId}${match.variant ? `:${match.variant}` : ""}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const label = `${match.name}: ${match.summary}`;
      candidates.push({
        id, type: 'npcMove', kind: match.kind, itemId: match.itemId, slug: match.slug, name: match.name,
        posture: match.posture, targetId: match.targetId, cost: match.cost, traits: match.traits ?? [],
        ...(match.variant ? { variant: match.variant } : {}),
        summary: pick.rationale ? `${label} — ${pick.rationale}` : label,
      });
    }
  }
  return candidates;
}

/** #933: at most this many NPC Strike-plus entries go to the reasoning model
 * per turn. */
export const NPC_STRIKE_VOCABULARY_CAP = 8;

/**
 * #933: the NPC Strike-plus vocabulary (Death Roll, Constrict, Wide Swing,
 * Mangling Rend, Hurl Net, Rend, ...), built from dungeon-combat.mjs's ready
 * entries (this file has no Foundry API surface). Each entry is one parsed
 * ability (npc-strike-shapes.mjs) the creature can use now, with the target
 * groups dungeon-combat.mjs found legal on the board (`options`, each
 * `{ targetIds }`: reach, line of sight, size, adjacency, the live grab
 * record, the turn's Strike log for Rend). A vocabulary entry's `targetId`
 * is the group's first (primary) target -- the response schema carries one
 * targetId per pick -- and `targetIds` the whole group. An entry whose
 * flourish trait is spent this turn is dropped. Capped at
 * NPC_STRIKE_VOCABULARY_CAP, interleaved across abilities.
 */
export function buildNpcStrikeVocabulary({ npcStrikeEntries = [], opponents = [], turnState = null, describe = null }) {
  const blocked = (traits = []) =>
    (turnState?.flourishUsed && traits.includes('flourish')) ||
    (turnState?.stanceUsed && traits.includes('stance'));
  const nameOf = (id) => opponents.find((o) => o.id === id)?.name ?? null;
  const ranked = [];
  for (const entry of npcStrikeEntries) {
    if (blocked(entry.traits)) continue;
    (entry.options ?? []).forEach(({ targetIds }, rank) => {
      if (!Array.isArray(targetIds) || !targetIds.length) return;
      const names = targetIds.map(nameOf);
      if (names.some((n) => !n)) return;
      const summary = describe ? describe(entry, names) : `${entry.name} vs ${names.join(', ')}`;
      ranked.push({
        rank,
        entry: {
          type: 'npcStrike', shape: entry.shape, itemId: entry.itemId, slug: entry.slug, name: entry.name,
          cost: entry.cost, targetId: targetIds[0], targetIds: [...targetIds], traits: entry.traits ?? [], summary,
        },
      });
    });
  }
  return ranked
    .map((r, index) => ({ ...r, index }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .slice(0, vocabularyCap(NPC_STRIKE_VOCABULARY_CAP))
    .sort((a, b) => a.index - b.index)
    .map((r) => r.entry);
}

/**
 * #933: validates the combined once-per-turn picks against
 * `npcStrikeVocabulary`, ignoring any pick whose `type` isn't 'npcStrike'.
 * A pick names (slug, targetId) -- the group's primary target; an `itemId`
 * the model volunteers must agree; a pick any of whose targets is gone is
 * dropped. The candidate id carries the whole target group.
 */
export function buildNpcStrikeCandidates({ npcStrikeVocabulary = [], picks = null, opponents = null }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || pick.type !== 'npcStrike') continue;
    const targetId = pick.targetId || null;
    for (const match of npcStrikeVocabulary.filter((v) => v.slug === pick.slug && v.targetId === targetId)) {
      if (pick.itemId !== undefined && pick.itemId !== match.itemId) continue;
      if (opponents && match.targetIds.some((id) => !opponents.some((o) => o.id === id))) continue;
      const id = `npcStrike:${match.itemId}:${match.targetIds.join(',')}`;
      if (seen.has(id)) continue;
      seen.add(id);
      const label = `${match.name}: ${match.summary}`;
      candidates.push({
        id, type: 'npcStrike', shape: match.shape, itemId: match.itemId, slug: match.slug, name: match.name,
        targetId: match.targetId, targetIds: [...match.targetIds], cost: match.cost, traits: match.traits ?? [],
        summary: pick.rationale ? `${label} — ${pick.rationale}` : label,
      });
    }
  }
  return candidates;
}

/** #934: at most this many NPC self-buff/self-heal entries go to the
 * reasoning model per turn. */
export const NPC_SELF_VOCABULARY_CAP = 8;

/** #1956: the per-target fields the prose executors match their live target on (Arcane Consumption's effect and its
 * holder, the light/fire abilities' fire). buildNpcSelfVocabulary projects them onto the served entry and
 * buildNpcSelfCandidates copies them onto the candidate, both from this one list, so the two cannot disagree. */
export const NPC_SELF_TARGET_FIELDS = Object.freeze(['effectId', 'holderId', 'fireId', 'lootTokenId', 'itemRefId', 'targetTokenId', 'chosenTokenId']); // #2340: Technology Control's pair
const pickTargetFields = (source) => Object.fromEntries(NPC_SELF_TARGET_FIELDS.filter((k) => source[k]).map((k) => [k, source[k]]));

/**
 * #934: the NPC self-buff/self-heal vocabulary (Form a Phalanx, Reef Armor,
 * Thesis Shield, Feed on Fear, Self-Repair, ...), built from
 * dungeon-combat.mjs's ready entries (computeNpcSelfEntries -- every
 * eligibility gate is applied there; this file has no Foundry API surface).
 * Self-only: every entry has `targetId: null`. An entry whose flourish/
 * stance trait is spent this turn is dropped. Ranked heals-when-hurt first
 * (lowest HP fraction first), then effects by #914's relevance tier, ties in
 * item order; capped at NPC_SELF_VOCABULARY_CAP.
 */
export function buildNpcSelfVocabulary({ npcSelfEntries = [], turnState = null }) {
  const blocked = (traits = []) =>
    (turnState?.flourishUsed && traits.includes('flourish')) ||
    (turnState?.stanceUsed && traits.includes('stance'));
  const sorted = npcSelfEntries
    .filter((entry) => !blocked(entry.traits))
    .map((entry, index) => ({
      index,
      // #1062: a held brain is secured promptly.
      // #1063: an infused corpse is released before anything else.
      rank: entry.family === 'corpseRelease' ? -2e9 : entry.family === 'brainSecure' ? -1e9 : entry.family === 'areaHeal' ? -(entry.score ?? 0) : entry.family === 'dyingDrain' || entry.family === 'dyingTrap' || entry.family === 'dyingFeed' ? 0.9 - (entry.dyingScore ?? 0) / 1000 : entry.family === 'selfHeal' || entry.family === 'allyHeal' ? (entry.hpFraction ?? 1) : 1 + (entry.tier ?? 2),
      entry: {
        type: 'npcSelf', family: entry.family, itemId: entry.itemId, slug: entry.slug, name: entry.name,
        cost: entry.cost, targetId: entry.targetId ?? null, traits: entry.traits ?? [], summary: entry.summary,
        // #981: an ally buff names who it would affect; one entry per
        // single-ally target (targetId), one per area (targetId null).
        ...(entry.affectedIds ? { affectedIds: entry.affectedIds } : {}),
        // #1176/#1249: a Tinker's mode (heal, damage, repairPick); the executor branches on it.
        ...(entry.checkMode ? { checkMode: entry.checkMode } : {}),
        // #1057: the chosen effect of a choose-one area ability.
        ...(entry.effect ? { effect: entry.effect } : {}),
        // #1062: Secure Brain is only offered while a brain is held.
        ...(entry.pending ? { pending: entry.pending } : {}),
        // #1064: the consequences of a dying-creature ability, stated to the model.
        ...(entry.stakes ? { stakes: entry.stakes } : {}),
        // #1188: a dying-PC target needs the GM's confirmation card first.
        ...(entry.needsConfirm ? { needsConfirm: true } : {}),
        // #2726: a buff whose target is an opponent (Spotlight on an enemy): legal and visible, never chosen by the AI.
        ...(entry.hostileTarget ? { hostileTarget: true } : {}),
        ...(entry.frequencyLabel ? { frequencyLabel: entry.frequencyLabel } : {}),
        // #1747: a self ability that makes one Strike first (Defensive Slam); targetId is its Strike target.
        ...(entry.afterStrike ? { afterStrike: true } : {}),
        // #984: a prose-table ability's toggle direction and table key.
        ...(entry.entryKey ? { entryKey: entry.entryKey, mode: entry.mode } : {}),
        // #1078: a chosen square (Direct Halo): one entry per candidate square.
        ...(entry.point ? { point: entry.point } : {}),
        // #1931: one entry per form of a Change Shape style ability.
        ...(entry.formSlug ? { formSlug: entry.formSlug } : {}),
        // #3877: a basic-save burst's alternative area (modeIndex) and its action count's damage (damageActions); the executor re-reads that mode.
        ...(Number.isInteger(entry.modeIndex) ? { modeIndex: entry.modeIndex } : {}),
        ...(Number.isInteger(entry.damageActions) ? { damageActions: entry.damageActions } : {}),
        // #4305: why this burst's centre was chosen (a basic-save burst's placementNote, #4242); the action record prints it
        ...(entry.placementNote ? { placementNote: entry.placementNote } : {}),
        // #1956: the effect/holder/fire the prose executors re-find their target by.
        ...pickTargetFields(entry),
      },
      affected: entry.affectedIds?.length ?? 0,
    }))
    .sort((a, b) => a.rank - b.rank || b.affected - a.affected || a.index - b.index);
  const cap = vocabularyCap(NPC_SELF_VOCABULARY_CAP);
  const ranked = sorted.filter(capSlots(cap));
  traceReceived(npcSelfEntries); // #3840
  traceCutByCap(sorted, ranked, cap); // #3840
  traceDroppedGrants(npcSelfEntries, ranked); // #3735
  return ranked.map((r) => r.entry);
}

/** #3840: the entries the self vocabulary received (name, family, cost), once per distinct list: a missing offer is then a missing entry (an earlier branch of computeNpcSelfEntries took the item) or a later cut. Never throws. */
function traceReceived(entries) {
  try {
    if (!entries.length) return;
    const list = entries.map((e) => `${e.name}|${e.family}|${e.cost ?? '-'}`).join('; ');
    if (SELF_CAP_TRACED.has(`received|${list}`)) return;
    SELF_CAP_TRACED.add(`received|${list}`);
    console.info(`pf2e-dungeon-crawl | #3840: the self vocabulary received ${entries.length} entries: ${list}`);
  } catch { /* a trace never breaks the vocabulary */ }
}

/** #3840: an entry the cap cut is named once, so a missing offer can be told from a missing entry. Never throws. */
function traceCutByCap(sorted, kept, cap) {
  try {
    if (kept.length >= sorted.length) return;
    const cut = sorted.filter((r) => !kept.includes(r)).map((r) => `${r.entry.name}${r.entry.cost ? ` (${r.entry.cost}a)` : ''}`);
    const key = cut.join('|');
    if (SELF_CAP_TRACED.has(key)) return;
    SELF_CAP_TRACED.add(key);
    console.info(`pf2e-dungeon-crawl | #3840: the self vocabulary cap (${cap}) dropped: ${cut.join(', ')}`);
  } catch { /* a trace never breaks the vocabulary */ }
}

/** #3735: a leader command (family allyReactionGrant) that was offered by its builder but did not survive the flourish/stance filter or the cap. */
function traceDroppedGrants(offered, kept) {
  for (const e of offered) {
    if (e?.family !== 'allyReactionGrant' || kept.some((r) => r.entry.itemId === e.itemId && r.entry.family === e.family)) continue;
    traceOffer('projection-dropped', null, null, () => `${e.name} (item ${e.itemId}) was offered but dropped by buildNpcSelfVocabulary (the flourish/stance filter or the cap): ${offered.length} entries offered, ${kept.length} kept, traits=${JSON.stringify(e.traits ?? [])}`);
  }
}
const SELF_CAP_TRACED = new Set();

/**
 * #1931: a filter that lets `cap` choices through, in order. The forms of one Change Shape style ability (entries with a
 * `formSlug` from one item) are one choice: they share a slot, so the ninth Fold Form is not cut by the eighth entry's cap.
 */
function capSlots(cap) {
  const formItems = new Set();
  let used = 0;
  return ({ entry }) => {
    if (entry.formSlug && formItems.has(entry.itemId)) return true;
    if (used >= cap) return false;
    used += 1;
    if (entry.formSlug) formItems.add(entry.itemId);
    return true;
  };
}

/** #2726: the self vocabulary as the reasoning model is shown it: an entry tagged `hostileTarget` (a buff on an enemy) stays legal and visible to a GM but is
 * never offered to the AI, so a creature with only enemies in range spends no action on it. */
export function modelFacingSelfVocabulary(vocabulary = []) {
  return vocabulary.filter((v) => !v?.hostileTarget);
}

/**
 * #934: validates the combined once-per-turn picks against
 * `npcSelfVocabulary`, ignoring any pick whose `type` isn't 'npcSelf'. A
 * pick names a slug (targetId null -- a self-only ability or an ally area
 * buff; #981: the ally's id for a single-ally buff); an `itemId` the model
 * volunteers must agree. One candidate per matching item and target.
 */
export function buildNpcSelfCandidates({ npcSelfVocabulary = [], picks = null }) {
  if (!picks) return [];
  const candidates = [];
  const seen = new Set();
  for (const pick of picks) {
    if (!pick || typeof pick !== 'object' || pick.type !== 'npcSelf') continue;
    // #981: a self entry (targetId null) takes any pick of its slug; a
    // single-ally buff only the pick naming that ally.
    for (const match of npcSelfVocabulary.filter((v) => v.slug === pick.slug && !v.hostileTarget && (v.targetId == null || v.targetId === pick.targetId))) { // #2726: the AI never picks a buff on an enemy
      if (pick.itemId !== undefined && pick.itemId !== match.itemId) continue;
      const id = `npcSelf:${match.itemId}${match.effect ? `:${match.effect}` : ''}${match.targetId ? `:${match.targetId}` : ''}${match.point ? `:${match.point.x},${match.point.y}` : ''}${match.formSlug ? `:form:${match.formSlug}` : ''}${match.holderId ? `:holder:${match.holderId}` : ''}${match.effectId ? `:effectId:${match.effectId}` : ''}${match.fireId ? `:fire:${match.fireId}` : ''}${match.itemRefId ? `:item:${match.lootTokenId}:${match.itemRefId}` : ''}${Number.isInteger(match.modeIndex) ? `:mode:${match.modeIndex}` : ''}${Number.isInteger(match.damageActions) ? `:actions:${match.damageActions}` : ''}`; // #3877: one candidate per mode and action count
      if (seen.has(id)) continue;
      seen.add(id);
      const label = `${match.name}: ${match.summary}`;
      candidates.push({
        id, type: 'npcSelf', family: match.family, itemId: match.itemId, slug: match.slug, name: match.name,
        targetId: match.targetId ?? null, cost: match.cost, traits: match.traits ?? [],
        ...(match.affectedIds ? { affectedIds: match.affectedIds } : {}),
        ...(match.checkMode ? { checkMode: match.checkMode } : {}),
        ...(match.effect ? { effect: match.effect } : {}),
        ...(match.entryKey ? { entryKey: match.entryKey, mode: match.mode } : {}),
        ...(match.point ? { point: match.point } : {}),
        ...(match.formSlug ? { formSlug: match.formSlug } : {}),
        ...(Number.isInteger(match.modeIndex) ? { modeIndex: match.modeIndex } : {}), // #3877
        ...(Number.isInteger(match.damageActions) ? { damageActions: match.damageActions } : {}),
        // #4305: why this burst's centre was chosen (#4242); the vocabulary entry carried it, but this candidate dropped it, so the action record printed no note
        ...(match.placementNote ? { placementNote: match.placementNote } : {}),
        // #1956: the per-target fields the prose executors match on (Arcane Consumption's effect and holder, the light abilities' fire)
        ...pickTargetFields(match),
        ...(match.needsConfirm ? { needsConfirm: true } : {}),
        summary: pick.rationale ? `${label} — ${pick.rationale}` : label,
      });
    }
  }
  return candidates;
}

/** #947: whether `candidate` is (or makes) an action with the attack
 * trait -- a Strike, a spell attack, an attack-trait maneuver, a feat or
 * monster ability built on a Strike. PF2e's finisher rule: none of these
 * after a finisher this turn. */
export function isAttackCandidate(candidate) {
  // #3111: Escape has the attack trait, whichever hold it frees the creature from.
  if (isEscapeCandidate(candidate)) return true;
  switch (candidate?.type) {
    case 'strike':
    case 'multiStrike':
    case 'castAttack':
    case 'npcStrike':
      return true;
    case 'maneuver':
      return maneuverHasAttackTrait(candidate.slug);
    case 'feat':
      return candidate.kind === 'composite' || candidate.attack === true;
    case 'npcMove':
      return candidate.kind === 'strike';
    default:
      return false;
  }
}

/** #978: the candidates a turn with no normal action left can still take:
 * the full list rebuilt as if one action remained, cut down to the
 * candidates a live restricted extra action permits (plus end turn). */
function candidatesFromExtraActions(turnState, rebuild) {
  const extras = liveExtraActions(turnState.extraActions);
  if (!extras.length) return [endTurnCandidate()];
  return rebuild({ ...turnState, actionsRemaining: 1, extraActions: [] }).filter(
    (c) => c.type === 'endTurn' || extras.some((e) => extraActionPermits(e, c)),
  );
}

/** #1188: whether `candidate` is an (ability, target) pair the GM declined this turn. */
export function isExcluded(candidate, excluded) {
  if (!candidate || !Array.isArray(excluded) || !excluded.length) return false;
  if (typeof candidate.slug !== 'string' || candidate.targetId == null) return false;
  return excluded.some((e) => e?.abilitySlug === candidate.slug && e?.targetId === candidate.targetId);
}

/** Full candidate list for one decision iteration. */
export function buildCandidateList({ opponents, hiddenOpponents = [], readyActions, readySpells = [], readyAreaSpells = [], readyAttackSpells = [], readyDebuffSpells = [], readyBreathWeapons = [], readyMultiStrikeBundles = [], readyChainSpells = [], readyHealSpells = [], readyBuffSpells = [], readyTierScalingAreaSpells = [], readyDualNatureSpells = [], readyTargetCountSpells = [], readyAutoHitAreaSpells = [], gridDistanceFt = 5, allies = [], seekTargets = [], turnState, hazard = null, hasRangedOrReach = false, carrying = null, takeoff = null, landMount = null, maneuverVocabulary = [], maneuverPicks = null, featVocabulary = [], npcAbilityVocabulary = [], npcMoveVocabulary = [], npcStrikeVocabulary = [], npcSelfVocabulary = [], npcSummonVocabulary = [], riders = [], grabHolds = {}, opponentEnergy = {}, immobilized = false, battleFormOffer = null, shieldOffer = null, commandOffer = null }) {
  // #978: with no normal action left, only a live restricted extra action
  // (Quickened for Strike/Stride) keeps the turn going.
  if (turnState.actionsRemaining <= 0) return candidatesFromExtraActions(turnState, (next) => buildCandidateList({ ...arguments[0], turnState: next }));
  // #1856: a pending extendRange (Reach Spell) widens the ranges the single-target spell builders check.
  const reach = turnState.pendingSpellshape?.modification;
  if (reach?.kind === 'extendRange') {
    readySpells = widenSpellRanges(readySpells, reach, gridDistanceFt);
    readyAttackSpells = widenSpellRanges(readyAttackSpells, reach, gridDistanceFt);
  }
  const candidates = [
    ...withoutRefusedStrides(buildMovementCandidates({ opponents, hazard, hasRangedOrReach, carrying, takeoff, landMount }), turnState), // #3710: a Stride this turn already refused is not offered again
    ...buildStrikeCandidates({ readyActions, opponents: [...opponents, ...hiddenOpponents], mapIncrement: turnState.mapIncrement, riders, grabHolds }), // #4075: Strike also names a light-hidden opponent (it rolls the DC 11 flat check); no other builder reads hiddenOpponents
    ...buildManeuverCandidates({ maneuverVocabulary, maneuverPicks, opponents }),
    ...buildFeatCandidates({ featVocabulary, picks: maneuverPicks, opponents, hiddenOpponents }), // #4075: only the single Elemental Blast reads hiddenOpponents here
    ...buildNpcAbilityCandidates({ npcAbilityVocabulary, picks: maneuverPicks, opponents }),
    ...buildNpcMoveCandidates({ npcMoveVocabulary, picks: maneuverPicks, opponents }),
    ...buildNpcStrikeCandidates({ npcStrikeVocabulary, picks: maneuverPicks, opponents }),
    ...buildNpcSelfCandidates({ npcSelfVocabulary, picks: maneuverPicks }),
    ...buildNpcSummonCandidates({ npcSummonVocabulary, picks: maneuverPicks }).filter((c) => c.cost <= turnState.actionsRemaining),
    ...buildSpellCandidates({ readySpells, opponents: [...opponents, ...hiddenOpponents], actionsRemaining: turnState.actionsRemaining }), // #4132: the single-target save spell also names a light-hidden opponent (castSpellAndApplySave rolls the DC 11 flat check)
    ...buildAreaSpellCandidates({ readyAreaSpells, actionsRemaining: turnState.actionsRemaining }),
    ...buildAttackSpellCandidates({ readyAttackSpells, opponents: [...opponents, ...hiddenOpponents], actionsRemaining: turnState.actionsRemaining }), // #4108: a spell attack also names a light-hidden opponent (castAttackSpellAndApplyRoll, Split Shot/Hex and Cascading Ray roll the DC 11 flat check, #4081/#4107); the save, debuff and area builders below stay observed-only (#4132)
    ...buildDebuffSpellCandidates({ readyDebuffSpells, opponents: [...opponents, ...hiddenOpponents], actionsRemaining: turnState.actionsRemaining }), // #4132: castDebuffSpellAndApplyCondition rolls the DC 11 flat check (the area, chain, heal and buff builders stay observed-only: area effects are exempt)
    ...buildBreathWeaponCandidates({ readyBreathWeapons, actionsRemaining: turnState.actionsRemaining }),
    ...buildMultiStrikeCandidates({ readyMultiStrikeBundles, opponents, actionsRemaining: turnState.actionsRemaining }),
    ...buildChainSpellCandidates({ readyChainSpells, opponents, actionsRemaining: turnState.actionsRemaining }),
    ...buildHealSpellCandidates({ readyHealSpells, allies, actionsRemaining: turnState.actionsRemaining }),
    ...buildBuffSpellCandidates({ readyBuffSpells, allies, actionsRemaining: turnState.actionsRemaining }),
    ...buildTierScalingAreaSpellCandidates({ readyTierScalingAreaSpells, actionsRemaining: turnState.actionsRemaining }),
    ...buildDualNatureSpellCandidates({ readyDualNatureSpells, actionsRemaining: turnState.actionsRemaining }),
    ...buildTargetCountSpellCandidates({ readyTargetCountSpells, actionsRemaining: turnState.actionsRemaining }),
    ...buildAutoHitAreaSpellCandidates({ readyAutoHitAreaSpells, actionsRemaining: turnState.actionsRemaining }),
    ...buildSeekCandidates({ seekTargets, opponents, actionsRemaining: turnState.actionsRemaining }),
    endTurnCandidate()
  ];
  // #3958: a battle-form spell the actor may cast on itself, decided from the cast candidates above (battle-form-spells.mjs; injected, this file cannot import it); before endTurn.
  if (typeof battleFormOffer === 'function') candidates.splice(candidates.length - 1, 0, ...battleFormOffer(candidates, turnState.actionsRemaining));
  // #4026: the Shield cantrip, a last-action filler after the battle form (shield-cantrip.mjs; injected like the form offer); before endTurn.
  if (typeof shieldOffer === 'function') candidates.splice(candidates.length - 1, 0, ...shieldOffer(candidates, turnState.actionsRemaining));
  // #4113: Command the companion (a united minion companion has no combatant; command-companion.mjs, injected), before endTurn.
  if (typeof commandOffer === 'function') candidates.splice(candidates.length - 1, 0, ...commandOffer(candidates, turnState.actionsRemaining, turnState));
  // #947: "Once you use a finisher, you can't use actions that have the
  // attack trait for the rest of your turn."
  // #1188: the one join point every builder passes through -- drop a pair the
  // GM declined (or the setting forbids) earlier this turn.
  const unexcluded = withoutMoveActions(candidates, immobilized).filter((c) => !isExcluded(c, turnState.excludedCandidates)); // #3828: an Immobilized creature takes no action with the move trait
  // #1120: a pending spellshape modifies the spells it can and filters the ones it cannot
  // (the same array comes back when nothing is pending).
  // #4038: Energy Ablation's offer policy (a ready energy spell, 2+ actions, an opponent known to deal energy), then the type pick reads the same tally.
  const offered = applyPendingSpellshape(withoutIdleSelfResistance(unexcluded, { opponentEnergy, actionsRemaining: turnState.actionsRemaining }), turnState.pendingSpellshape, { opponentEnergy });
  return turnState.finisherUsed ? offered.filter((c) => !isAttackCandidate(c)) : offered;
}

/** New turn state after applying `candidate` — a pure transition, no side effects. */
export function applyCandidateToTurnState(turnState, candidate) {
  // #1120: an unused spellshape is lost with the turn.
  if (candidate.type === 'endTurn') return { ...turnState, actionsRemaining: 0, ...(turnState.pendingSpellshape ? { pendingSpellshape: null } : {}), ...(turnState.pendingInfusion ? { pendingInfusion: null } : {}) };
  // #909: spread turnState so per-turn data beyond the action budget (the
  // once-per-turn maneuverPicks) survives every transition.
  let mapIncrement = turnState.mapIncrement;
  if (candidate.type === 'strike') mapIncrement += 1;
  else if (candidate.type === 'multiStrike') {
    mapIncrement += candidate.strikes.reduce((sum, s) => sum + s.count, 0);
  } else if (candidate.type === 'maneuver' && maneuverHasAttackTrait(candidate.slug)) {
    // #940: Trip/Shove/Grapple/Disarm are attacks -- the next attack this
    // turn (Strike or maneuver) takes the higher MAP. Demoralize isn't.
    mapIncrement += 1;
  } else if (isEscapeCandidate(candidate)) {
    // #2968, #3161: every Escape has the attack trait -- the next attack this turn takes the higher MAP.
    mapIncrement += 1;
  }
  // #978: a restricted extra action (Quickened: Strike/Stride only) is spent
  // first when the candidate's type permits it, otherwise a normal action.
  const extras = liveExtraActions(turnState.extraActions);
  const spendAt = extras.findIndex((e) => extraActionPermits(e, candidate));
  const extraActions = extras
    .map((e, i) => (i === spendAt ? { ...e, count: e.count - 1 } : e))
    .filter((e) => e.count > 0);
  const next = {
    ...turnState,
    actionsRemaining: turnState.actionsRemaining - (spendAt >= 0 ? 0 : candidate.cost),
    mapIncrement,
    ...(turnState.extraActions ? { extraActions } : {}),
  };
  // #1686: any action with the attack trait (a Strike, a spell attack, an attack-trait maneuver, a Strike-plus
  // ability, anything that made attacks) ends "no attack action yet this turn".
  if (turnState.attackActionUsed || isAttackCandidate(candidate) || candidate.attacks > 0 || candidate.traits?.includes('attack')) next.attackActionUsed = true;
  // #1120: a spellshape feat sets the pending record; any spell cast spends it. #2190: any OTHER action wastes it
  // (the Spellshape trait: "any action (including free actions and reactions) other than casting a spell").
  if (candidate.type === 'feat' && candidate.kind === 'spellshape') next.pendingSpellshape = pendingRecord(candidate, turnState, MAX_ACTIONS_PER_TURN);
  else if (turnState.pendingSpellshape) next.pendingSpellshape = null;
  // #2169: the free action sets the record; any other action (the combined blast included, which consumes it) drops it.
  if (candidate.type === 'feat' && candidate.kind === 'twoElementInfusion') next.pendingInfusion = pendingInfusionRecord(candidate, turnState, MAX_ACTIONS_PER_TURN);
  else if (turnState.pendingInfusion) {
    // #4004: with the infusion pending the vocabulary was the pair blasts only, so the turn's picks (fetched then) name no single blast
    // or infusion; dropping the record brings those back, so drop the picks too and the next decision re-reads them (as kineticAura does).
    next.pendingInfusion = null;
    next.maneuverPicks = null;
  }
  // #983: a command is issued once per minion per turn.
  if (candidate.type === "commandMinion" || candidate.type === "commandCompanion") next.commanded = [...(turnState.commanded ?? []), ...(candidate.minionIds ?? [])];
  if (candidate.type === 'feat' || candidate.type === 'npcMove' || candidate.type === 'npcStrike' || candidate.type === 'npcSelf') {
    // #932: a movement ability's Strike (Swoop, Rush, Eagle Dive) counts
    // toward MAP the same way.
    // #933: so do a Strike-plus ability's attacks, by its own MAP rule (Wide
    // Swing "counts as two attacks"; Constrict and Rend are no attacks).
    // #934: a monster's self-buff makes no attack but spends its stance/
    // flourish trait like any other action.
    // #910: a composite feat's executor reports how many Strikes it really
    // made (Sudden Charge may end out of reach and make none) -- each one
    // counts toward MAP like any other attack this turn.
    next.mapIncrement += candidate.attacks ?? 0;
    if (candidate.traits?.includes('flourish')) next.flourishUsed = true;
    if (candidate.traits?.includes('stance')) next.stanceUsed = true;
    if (candidate.traits?.includes('finisher')) next.finisherUsed = true;
  }
  return next;
}

/** The JSON context handed to a decision provider alongside its candidates
 * — candidates are trimmed to `{id, summary}` since a provider only ever
 * needs to pick an id, never the caller-side execution details. */
export function buildDecisionContext({ self, opponents, allies = [], candidates, roundNumber }) {
  return { self, opponents, allies, candidates: candidates.map(({ id, summary }) => ({ id, summary })), roundNumber };
}
