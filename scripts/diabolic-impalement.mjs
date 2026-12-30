/**
 * #2213: the Diabolic Archdragon's Diabolic Impalement (both variants share the pinned text, row `impale.trigger: "athleticsCheck"`
 * in data/npc-carry-abilities.json): "Requirements: the dragon has a creature Grabbed or Restrained in its claw and doesn't already
 * have a creature impaled. Effect: the dragon attempts an Athletics check against the creature's Fortitude DC. On a success, ...
 * 7d10 piercing damage (doubled on a critical success). The creature is grabbed while on the protrusion and can attempt to Escape as
 * normal. The dragon's claws become free to Grab other creatures ... If the dragon moves, they bring the grabbed creature along with
 * them. An impaled creature takes 2d10 spirit damage at the end of each of its turns."
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (the damage seam, the
 * Athletics roll, the item-slug and gating-trait readers, the GM whisper) arrives as `core`, handed in by the three lines in
 * dungeon-combat.mjs (the vocabulary entry beside Swallow Whole, the dispatch beside Swallow Whole, and runProximityTurnReactions).
 *
 *  - The gate (`impalementCandidates`): the dragon holds a live grab record (`currentGrabTargets`: the target is in the combat, alive
 *    and still Grabbed or Restrained) whose recorded `limb` is a string containing the row's `limbPattern` (a creature grabbed with no
 *    recorded limb is never offered), the record is not already `impaled`, the dragon carries no impaled creature
 *    (`carrierHasImpaled`) and the target's derived Fortitude DC is readable. One option per qualifying creature.
 *  - The check is the dragon's Athletics against `saves.fortitude.dc.value`; the usage card posts first. A success rolls the row's
 *    damage through the basic-save seam as a "failure" (unscaled), a critical success as a "criticalFailure" (which doubles), then
 *    converts the record in place (`convertToImpaled`); a failure changes nothing; a critical failure is a GM note only.
 *  - The turn-end spirit damage (`applyImpaleTurnEnd`) runs once per turn end from runProximityTurnReactions on the creature whose
 *    turn just ended, stamped on the combat flag `impaleTurnEnd` (the Erosion Aura pattern) so a second call cannot double it.
 */
import { carryEntries, loadCarryTable, getCarryTable } from "./npc-carry.mjs";
import { maneuverMapPenalty } from "./maneuver-feat-modifiers.mjs";
import { currentGrabTargets, carrierHasImpaled, convertToImpaled } from "./dungeon-strike-riders.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const DIABOLIC_IMPALEMENT_FAMILY = "diabolicImpalement";
export const IMPALE_TURN_END_FLAG = "impaleTurnEnd";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);
const ITEM_NAME = "Diabolic Impalement";
const holdsItem = (c) => Array.from(c?.actor?.items ?? []).some((i) => i?.name === ITEM_NAME);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

/** The reviewed athleticsCheck row `item` matches on its holder (by name and the pinned text), or null. Needs the carry table loaded. */
function rowFor(item) {
  if (!item) return null;
  return carryEntries({ items: [item] }, getCarryTable()).find((e) => e.kind === "action" && e.impale?.trigger === "athleticsCheck") ?? null;
}

/** Whether `limb` (a grab record's recorded body part) is the row's limb: a string containing the pattern, case-insensitive. */
function limbMatches(limb, pattern) {
  return typeof limb === "string" && typeof pattern === "string" && !!pattern && limb.toLowerCase().includes(pattern.toLowerCase());
}

/**
 * The creatures `item` could impale right now: `[{ entry, target, record, dc }]` (empty with no row, a changed text, a dragon that
 * already has a creature impaled, or no creature held in a claw). Async only to load the table.
 */
export async function impalementCandidates(combat, combatant, item) {
  try {
    if (item?.name !== ITEM_NAME) return []; // the table is loaded only for this item
    await loadCarryTable();
    const entry = rowFor(item);
    if (!entry || !combatant?.actor || combatant.isDefeated) return [];
    if (carrierHasImpaled(combat, combatant.id)) return [];
    const out = [];
    for (const { record, target } of currentGrabTargets(combat, combatant)) {
      if (record.impaled === true || !limbMatches(record.limb, entry.impale.limbPattern)) continue;
      const dc = target.actor?.saves?.fortitude?.dc?.value;
      if (!Number.isFinite(dc)) continue;
      out.push({ entry, target, record, dc });
    }
    return out;
  } catch (err) {
    console.error(`${MODULE_ID} | #2213: reading Diabolic Impalement's candidates failed:`, err?.message ?? err);
    return [];
  }
}

/** The action cost the item states (1 for Diabolic Impalement). */
const costOf = (item) => {
  const n = Number(item?.system?.actions?.value);
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : 1;
};

/**
 * The npcSelf vocabulary entries for `item`: one per creature the dragon could impale, when the item's cost fits `actionsRemaining`.
 * `core` supplies `actionItemSlug` and `featGatingTraits`.
 */
export async function diabolicImpalementEntries(combat, combatant, item, actionsRemaining, core) {
  const cost = costOf(item);
  if (cost > actionsRemaining) return [];
  const candidates = await impalementCandidates(combat, combatant, item);
  return candidates.map(({ entry, target, dc }) => {
    const { damage, endOfTurn } = entry.impale;
    const targetName = nameOf(target);
    return {
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: DIABOLIC_IMPALEMENT_FAMILY, cost, traits: core.featGatingTraits(item), attacks: 1, // the attack trait: it counts toward later MAP
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
      targetId: target.id, affectedIds: [target.id],
      summary: `${item.name}: Athletics check against ${targetName}'s Fortitude DC ${dc}; on a success ${damage.dice} ${damage.type} damage (doubled on a critical success) and ${targetName} stays Grabbed, impaled on the dragon and carried along, taking ${endOfTurn.dice} ${endOfTurn.type} damage at the end of each of its turns, and the claw is free`,
    };
  });
}

async function damageRoll(spec) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(`(${spec.dice})[${spec.type}]`);
  await roll.evaluate();
  return roll;
}

/** Whether `target` is still on the board after the damage: not defeated and above 0 Hit Points. */
const standing = (target) => !target.isDefeated && (target.actor?.system?.attributes?.hp?.value ?? 1) > 0;

/** The multiple attack penalty (the attack trait) as a pf2e Modifier list for the Athletics check; an Athletics check is never agile. */
function impalementMapModifiers(mapIncrement) {
  const value = maneuverMapPenalty({ attackNumber: (Number(mapIncrement) || 0) + 1, weaponIsAgile: false });
  const Modifier = globalThis.game?.pf2e?.Modifier;
  if (!value) return [];
  if (typeof Modifier !== "function") {
    console.warn(`${MODULE_ID} | #2213: game.pf2e.Modifier unavailable -- Diabolic Impalement rolled without MAP`);
    return [];
  }
  return [new Modifier({ slug: "multiple-attack-penalty", label: "PF2E.MultipleAttackPenalty", modifier: value, type: "untyped" })];
}

/**
 * Executes the chosen option: re-resolves the candidate live (a stale option performs nothing), posts the usage card, rolls the
 * Athletics check and applies the degree. `core` supplies `rollSkillAgainstDc`, `getAgentTurnState` and `applyBasicSaveDamage`. Never throws.
 * Returns `{ performed, attacks: 1, degree, tone, target, text, gmNote? }`.
 */
export async function executeDiabolicImpalement(combat, combatant, item, candidate, core) {
  try {
    const live = (await impalementCandidates(combat, combatant, item)).find((c) => c.target.id === candidate?.targetId);
    if (!live) return { performed: false };
    const { entry, target, dc } = live;
    const targetName = nameOf(target);
    try {
      await item.toMessage?.();
    } catch (err) {
      console.warn(`#2213: posting ${item.name}'s usage card failed:`, err.message);
    }
    const modifiers = impalementMapModifiers(core.getAgentTurnState(combat, combatant.id)?.mapIncrement);
    const rolled = await core.rollSkillAgainstDc(combatant.actor, "athletics", dc, { modifiers });
    if (!rolled) return { performed: false };
    const base = { performed: true, attacks: 1, // the attack trait: counted toward later MAP by the funnel (applied = { ...candidate, attacks })
       degree: rolled.degree, target: { id: target.id, name: targetName } };
    if (rolled.degree === "criticalFailure") {
      return { ...base, tone: "failure", text: `fails to impale ${targetName}`, gmNote: `${item.name}: ${nameOf(combatant)} critically failed the Athletics check against ${targetName}; the text names no further effect, so nothing changes and ${targetName} stays held.` };
    }
    if (rolled.degree !== "success" && rolled.degree !== "criticalSuccess") return { ...base, tone: "failure", text: `fails to impale ${targetName} (still grabbed)` };
    const critical = rolled.degree === "criticalSuccess";
    // A basic-save "criticalFailure" doubles, "failure" is unscaled (applyBasicSaveDamage); it also runs the defeat seam.
    await core.applyBasicSaveDamage(await damageRoll(entry.impale.damage), critical ? "criticalFailure" : "failure", target, combatant); // not-area: the one impaled creature
    const result = { ...base, tone: "success", text: `impales ${targetName}${critical ? " (critical hit, doubled)" : ""}` };
    const stillHeld = standing(target) && currentGrabTargets(combat, combatant).some((g) => g.target.id === target.id && g.record.impaled !== true);
    if (stillHeld) {
      const escapeDc = entry.impale.escapeDC ?? combatant.actor?.skills?.athletics?.dc?.value ?? null;
      if (!(await convertToImpaled(combat, combatant.id, target.id, { escapeDc }))) {
        result.gmNote = `${item.name}: could not record ${targetName} as impaled; the grab is unchanged, so track the impalement by hand.`;
      }
    }
    return result;
  } catch (err) {
    console.error(`${MODULE_ID} | #2213: Diabolic Impalement failed:`, err?.message ?? err);
    return { performed: false };
  }
}

/** Whether the damage killed `target` for good: an NPC defeated, or a character whose actor reads dead (not merely dying). */
const died = (target) => target.isDefeated === true || target.actor?.isDead === true;

/**
 * The end-of-turn spirit damage of every Diabolic Impalement holding `previous` (the combatant whose turn just ended) impaled: the
 * row's `endOfTurn` dice, no save, once per turn end however often this runs (the combat flag `impaleTurnEnd` stamp
 * `round:turn:combatantId`, written before the damage like the Erosion Aura's). It reads the live impaled records, so it stops by
 * itself when Escape, release, defeat or a lost Grabbed/Restrained clears the record. A death by this damage whispers the GM the
 * condemned-to-Hell consequence. Active GM only; never throws (a failure is logged, the turn's other end-of-turn work goes on).
 * `core` supplies `applyBasicSaveDamage` and `whisperGmContent`.
 */
export async function applyImpaleTurnEnd(combat, previous, core) {
  try {
    if (!(globalThis.game?.users?.activeGM?.isSelf ?? globalThis.game?.user?.isGM)) return;
    if (!combat || !previous?.id || previous.isDefeated) return;
    if (!Array.from(combat.combatants ?? []).some(holdsItem)) return; // nothing to load or read in an ordinary combat
    await loadCarryTable();
    const holders = [];
    for (const dragon of Array.from(combat.combatants ?? [])) {
      if (dragon.id === previous.id || !dragon.actor) continue;
      const entry = carryEntries(dragon.actor, getCarryTable()).find((e) => e.kind === "action" && e.impale?.trigger === "athleticsCheck");
      if (!entry) continue;
      if (currentGrabTargets(combat, dragon).some((g) => g.record.impaled === true && g.target.id === previous.id)) holders.push({ dragon, entry });
    }
    if (!holders.length) return;
    const stamp = `${combat.round ?? 0}:${combat.turn ?? 0}:${previous.id}`;
    if (combat.getFlag?.(MODULE_ID, IMPALE_TURN_END_FLAG) === stamp) return;
    await combat.setFlag?.(MODULE_ID, IMPALE_TURN_END_FLAG, stamp);
    for (const { dragon, entry } of holders) {
      if (previous.isDefeated) break;
      try {
        await core.applyBasicSaveDamage(await damageRoll(entry.impale.endOfTurn), "failure", previous, dragon, { reactions: false }); // not-area: the one impaled creature // dmg-reaction: persistent the impaled creature's end-of-turn damage
      } catch (err) {
        console.error(`${MODULE_ID} | #2213: ${nameOf(dragon)}'s impaling damage to ${nameOf(previous)} failed:`, err?.message ?? err);
        continue;
      }
      if (died(previous)) {
        await core.whisperGmContent(`<p><strong>${esc(nameOf(previous))}</strong> died of ${esc(nameOf(dragon))}'s Diabolic Impalement: its soul is condemned to Hell and can't be resurrected except by a Wish ritual, divine intervention, or reclaiming the soul from Hell.</p>`);
        break;
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2213: the impaling turn-end damage failed:`, err?.message ?? err);
  }
}
