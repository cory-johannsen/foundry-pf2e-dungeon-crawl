/**
 * #2162: Split Shot and Split Hex, the two `extraTargets` spellshape executors, and the ready-list facts their eligibility reads.
 * New code lives here, not in dungeon-combat.mjs (#2388): the executors take their core (the cast, outcome and damage helpers
 * that still live in dungeon-combat.mjs) as a parameter, so this module imports nothing from it.
 */
import { nearestSquares, anySegmentSees } from "./troop-reach.mjs"; // #4441
import { hasSpellSlotRemaining } from "./agent-candidates.mjs";
import { withModuleRoll } from "./module-roll-marker.mjs";
import { readyRange } from "./spellshape-pending.mjs";
import { degreeVsDc, DEGREE_OUTCOMES } from "./combat-primitives.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { immuneToCriticalHits } from "./npc-move-trailing.mjs";
import { chebyshevSquares, hasLineOfSight, lightFlatCheckMisses } from "./combat-leaves.mjs";
import { resolveAttackTargetForTurn } from "./combat-leaves-4.mjs";
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

const MODULE_ID = "pf2e-dungeon-crawl";

/** Pack text (pf2e 8.7.2, Split Hex): "reduce its rank by 2 (making it 2 ranks lower than the maximum spell rank you can cast)". */
export const SPLIT_HEX_RANK_REDUCTION = 2;

/** The highest spell rank a character can cast: ceil(level / 2) (plan #2162; the live `system.spellcasting` read is unverified live). */
export const maxSpellRank = (actor) => Math.ceil((Number(actor?.level) || 0) / 2);

/** The rank Split Hex casts at: maximum rank minus 2, never below 1 (plan #2162). */
export const splitHexRank = (actor) => Math.max(1, maxSpellRank(actor) - SPLIT_HEX_RANK_REDUCTION);

const traitsOf = (spell) => Array.from(spell?.system?.traits?.value ?? []);
const hasDurationOf = (spell) => !!String(spell?.system?.duration?.value ?? "").trim() || spell?.system?.duration?.sustained === true;

/**
 * The ready-list fields of one spell for the spell candidate builders: `{ traits: string[], hasDuration: boolean }` and, for a
 * hex only, `lowerRankCastable` (a cantrip hex always; any other hex when its base rank is no higher than the Split Hex rank
 * and a slot of that rank remains, read as `hasSpellSlotRemaining` reads the slot of a heightened spell).
 */
/** #4038: the rank `spell` is cast at, `{ castRank }` or `{}`: the item's own rank first (`spell.rank`, the heightened rank; a cantrip's auto-heightened rank), else
 * `system.level.value`, the same reading as the cast stamp (agent-feature-state.mjs markLastActionSpellCast). `level.value` alone is the BASE rank and is wrong for a heightened spell. */
export function castRankField(spell) {
  const rank = Number(spell?.rank ?? spell?.system?.level?.value);
  return Number.isFinite(rank) && rank >= 1 ? { castRank: rank } : {};
}

export function splitSpellFields(spell, entry, actor) {
  const traits = traitsOf(spell);
  const out = { traits, hasDuration: hasDurationOf(spell), ...castRankField(spell) };
  if (!traits.includes("hex")) return out;
  if (traits.includes("cantrip")) return { ...out, lowerRankCastable: true };
  const rank = splitHexRank(actor);
  const base = Number(spell?.system?.level?.value) || 1;
  const asRank = { id: spell.id, system: { level: spell.system?.level, location: { heightenedLevel: rank } } };
  return { ...out, lowerRankCastable: base <= rank && hasSpellSlotRemaining(asRank, entry) };
}


// --- shared steps ---------------------------------------------------------------------------------------------------

/** The check and damage dialogs switched off around `run` and restored after, as every single-target executor does. */
async function withDialogsOff(run) {
  const settings = game.user.flags?.pf2e?.settings;
  const prevCheck = settings?.showCheckDialogs;
  const prevDamage = settings?.showDamageDialogs;
  await game.user.update({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
  try {
    return await run();
  } finally {
    await game.user.update({ "flags.pf2e.settings.showCheckDialogs": prevCheck, "flags.pf2e.settings.showDamageDialogs": prevDamage });
  }
}

/** The caster's `entry` and `spell` for a candidate, or null. */
function findSpell(combatant, candidate) {
  const entry = combatant.actor?.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
  const spell = entry?.spells?.contents?.find((sp) => sp.id === candidate.spellId);
  return entry && spell ? { entry, spell } : null;
}

/** The default "still within the spell's range and sight" check for the second target (range text "N feet", the grid, the walls). */
function defaultInRangeAndSight(combat, combatant, target, candidate) {
  const spell = findSpell(combatant, candidate)?.spell;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  const range = readyRange(spell?.system?.range?.value, gridDistanceFt, null);
  if (!range) return false;
  return nearestSquares(combatant, target, combat.scene?.grid?.size ?? 100, chebyshevSquares) <= range.rangeSquares && anySegmentSees(combatant, target, (a, b) => hasLineOfSight(combat, a, b)); // #4441
}

/**
 * #4108, #4132: every Split Shot / Split Hex target may be light-hidden: the attack form (#4107) and the save form (#4132) both roll the DC 11 flat check per target
 * before the roll. The hidden-capable resolver is the default; `core.resolveOpponent` overrides it (tests).
 */
const resolverFor = (core) => core?.resolveOpponent ?? resolveAttackTargetForTurn;

/** The second target when it is still a legal one at execution (alive and detectable as an opponent, in range and sight), else null. */
function legalSecond(combat, combatant, candidate, core) {
  const id = candidate.spellshape?.extraTargets?.secondTargetId;
  if (!id) return null;
  const second = resolverFor(core)(combat, combatant, id);
  if (!second) return null;
  return (core?.inRangeAndSight ?? defaultInRangeAndSight)(combat, combatant, second, candidate) ? second : null;
}

/** A GM-only line about what the cast did beyond the card's own text (the executor result must stay the outcome string). */
async function postSplitNote(combatant, text) {
  try {
    await ChatMessage.create({ content: `<p><strong>${combatant?.name ?? "Caster"}</strong>: ${text}</p>`, whisper: ChatMessage.getWhisperRecipients("GM").map((u) => u.id) });
  } catch (err) {
    console.error(`${MODULE_ID} | #2162: posting the spellshape note failed:`, err?.message ?? err);
  }
}

const FALLBACK_NOTE = (feat) => `${feat}: the second target is no longer a legal target, so the spell resolved against the first target as a normal cast.`;

/** The spell as a variant at `rank` (a spell that needs none, or an item without `loadVariant`, is returned itself). */
export function lowerRankVariant(spell, rank) {
  return spell?.loadVariant?.({ castRank: rank }) ?? spell;
}

/** #4107: the concealed / hidden flat check of #4081 (`lightFlatCheckMisses`, the cards say "spell attack"); true when the target is not affected. */
const spellAttackFlatMiss = (combat, combatant, target) => lightFlatCheckMisses(combat ?? combatant?.combat ?? null, combatant, target, { attackName: "spell attack" });

/** #4132: the same flat check for the save form; the cards say "spell". */
const spellFlatMiss = (combat, combatant, target) => lightFlatCheckMisses(combat ?? combatant?.combat ?? null, combatant, target, { attackName: "spell" });

const acOf = (target) => target?.actor?.attributes?.ac?.value ?? target?.actor?.armorClass?.value ?? null;

// --- Split Shot -----------------------------------------------------------------------------------------------------

/**
 * Split Shot: ONE attack roll against both ACs (one multiple attack penalty increment). The first target resolves exactly as a
 * single-target attack spell does; the second takes the spell's damage once rolled, scaled by its own degree (doubled on a critical
 * hit unless immune), THEN halved, and nothing else. Returns the first target's outcome, or null when the cast never started.
 */
export async function castSplitShot(combat, combatant, candidate, core) {
  const first = resolverFor(core)(combat, combatant, candidate.targetId);
  const found = findSpell(combatant, candidate);
  if (!first || !found) return null;
  const { entry, spell } = found;
  const second = legalSecond(combat, combatant, candidate, core);
  return await withDialogsOff(async () => {
    await core.castSpellEntry(combatant, entry, spell, { target: { document: first.token }, createMessage: true });
    if (!second) await postSplitNote(combatant, FALLBACK_NOTE("Split Shot"));
    // #4107: RAW Concealed (DC 5) / Hidden (DC 11): each target's flat check comes BEFORE the one attack roll; a target that misses it is not affected
    const firstMissed = await spellAttackFlatMiss(combat, combatant, first);
    const secondMissed = second ? await spellAttackFlatMiss(combat, combatant, second) : false;
    if (firstMissed && (!second || secondMissed)) return "failure";
    await spell.rollAttack(null, 1, { target: (firstMissed ? second : first).actor, createMessage: true });
    const message = game.messages.contents.at(-1);
    const outcome = message?.flags?.pf2e?.context?.outcome ?? null;
    const roll = message?.rolls?.[0];
    const natural = naturalD20(roll);
    if (firstMissed) {
      await splitShotSecond(combatant, second, spell, roll?.total, natural, core);
      return "failure";
    }
    await core.applyAttackSpellOutcome(combatant, first, spell, outcome, null, { natural });
    if (second && !secondMissed) await splitShotSecond(combatant, second, spell, roll?.total, natural, core);
    return outcome;
  });
}

/** The second target's half of Split Shot; a failure is logged and never undoes the first target's result. */
async function splitShotSecond(combatant, second, spell, total, natural, core) {
  try {
    const ac = acOf(second);
    if (typeof total !== "number" || typeof ac !== "number") return;
    const degree = degreeVsDc(total, ac, natural);
    if (degree < 2) return;
    const outcome = DEGREE_OUTCOMES[degree];
    const damageRoll = await spell.rollDamage?.({ target: { document: second.token }, outcome, createMessage: true });
    if (!damageRoll) return;
    // after degree and doubling: a critical hit (not against a creature immune to them) is 2x, and the half of that is 1x
    const multiplier = (outcome === "criticalSuccess" && !immuneToCriticalHits(second.actor) ? 2 : 1) * 0.5;
    const finalRoll = await damageRoll.alter(multiplier, 0);
    await offerEnemyDamageReactions(combatant.combat, combatant, second, { damage: finalRoll, token: second.token, outcome }); // dmg-reaction: wired Split Shot's second target
    await core.applyDefeatIfReducedToZero(second);
  } catch (err) {
    console.error(`${MODULE_ID} | #2162: Split Shot's second target failed:`, err?.message ?? err);
  }
}

// --- Split Hex ------------------------------------------------------------------------------------------------------

/**
 * Split Hex: the hex cast at maximum rank minus 2 (a variant and the `rank` cast option), then the single-target resolution (the
 * save for a `cast` hex, the attack for a `castAttack` hex) once for each of the two targets. Returns the first target's outcome, or
 * null when the cast never started (no target, no save statistic, no castable lowered rank, the entry refused the cast).
 */
export async function castSplitHex(combat, combatant, candidate, core) {
  const first = resolverFor(core)(combat, combatant, candidate.targetId);
  const found = findSpell(combatant, candidate);
  if (!first || !found) return null;
  const { entry, spell } = found;
  const isSave = candidate.type === "cast";
  if (isSave && !first.actor?.saves?.[candidate.save]) return null;
  const second = legalSecond(combat, combatant, candidate, core);
  const rank = splitHexRank(combatant.actor);
  if (second && splitSpellFields(spell, entry, combatant.actor).lowerRankCastable === false) return null;
  const castSpell = second ? lowerRankVariant(spell, rank) : spell;
  const castOptions = { target: { document: first.token }, createMessage: true, ...(second ? { rank } : {}) };
  return await withDialogsOff(async () => {
    try {
      await core.castSpellEntry(combatant, entry, castSpell, castOptions);
    } catch (err) {
      console.error(`${MODULE_ID} | #2162: Split Hex could not cast ${spell.name} at rank ${second ? rank : "its own"}:`, err?.message ?? err);
      return null;
    }
    if (!second) await postSplitNote(combatant, FALLBACK_NOTE("Split Hex"));
    const resolveOne = async (target) => {
      if (isSave) {
        if (await spellFlatMiss(combat, combatant, target)) return "success"; // #4132: the flat check comes before this target's save; a miss is "unaffected", not a failed save
        return await core.applySaveSpellOutcome(combatant, target, castSpell, entry, candidate.save, null);
      }
      if (await spellAttackFlatMiss(combat, combatant, target)) return "failure"; // #4107: the flat check comes before this target's attack roll
      await castSpell.rollAttack(null, 1, { target: target.actor, createMessage: true });
      const message = game.messages.contents.at(-1);
      const outcome = message?.flags?.pf2e?.context?.outcome ?? null;
      await core.applyAttackSpellOutcome(combatant, target, castSpell, outcome, null, { natural: naturalD20(message?.rolls?.[0]) });
      return outcome;
    };
    const result = await resolveOne(first);
    if (second) {
      try {
        await resolveOne(second);
      } catch (err) {
        console.error(`${MODULE_ID} | #2162: Split Hex's second target failed:`, err?.message ?? err);
      }
    }
    return result;
  });
}

/**
 * The call-through for a candidate carrying an `extraTargets` spellshape (dungeon-combat.mjs, once, ahead of the single-target cast
 * branches): the executor for its mode, run under the module-roll marker. `core` is `{ castSpellEntry, applyAttackSpellOutcome,
 * applySaveSpellOutcome, applyDefeatIfReducedToZero }` from dungeon-combat.mjs (plus optional `resolveOpponent`/`inRangeAndSight`
 * overrides for tests). Null for an unknown mode.
 */
export function castSplit(combat, combatant, candidate, core) {
  const mode = candidate?.spellshape?.extraTargets?.mode;
  if (mode === "singleRollHalf") return withModuleRoll(() => castSplitShot(combat, combatant, candidate, core));
  if (mode === "lowerRank") return withModuleRoll(() => castSplitHex(combat, combatant, candidate, core));
  return Promise.resolve(null);
}
