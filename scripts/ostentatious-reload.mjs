/**
 * #2277: the Gunslinger's Ostentatious Reload (firearm-state.mjs GUNSLINGER_FEATS): "Make a Performance check against an easy DC
 * for your level as you spin your guns around and juggle ammunition to reload them." Critical success: Interact to reload up to
 * two wielded firearms; success: one; failure: you drop one of the required firearms and a round of ammunition on the ground in
 * your space; critical failure: both firearms and two rounds.
 *
 * Lives outside dungeon-combat.mjs (#2388) and never imports it or the combat leaves: what still lives there (reloadOneInteract)
 * arrives as `core`, handed in by the dispatch line in executeGunslingerFeat. The drops are loot tokens (dropped-weapon.mjs).
 *
 * Not gated on the owner-pinned misfire rule: the text has no misfire, so there is nothing to pin.
 */
import { ammoLoaded, hasEmptyChamber, ostentatiousPair } from "./firearm-state.mjs";
import { reloadsWithOneInteract, rollSkillAgainstDc } from "./combat-primitives.mjs";
import { dropPlan, dropWeaponsAt } from "./dropped-weapon.mjs";
import { easyDcForLevel } from "./skill-challenge-mechanics.mjs";

export const OSTENTATIOUS_RELOAD_KIND = "ostentatiousReload";

/** Whether the Performance statistic can be rolled (a live statistic has a `roll` function). */
const performanceReadable = (actor) => typeof actor?.skills?.performance?.roll === "function";

/**
 * The pair Ostentatious Reload is offered with now: `{ weapons: [a, b] }`, or null. "You're wielding two one-handed firearms"
 * (ostentatiousPair: loaded or not), an action to spend and a Performance skill that can be rolled.
 */
export function ostentatiousOffer(actor, actionsRemaining) {
  try {
    if (!(actionsRemaining >= 1) || !performanceReadable(actor)) return null;
    const weapons = ostentatiousPair(actor);
    return weapons ? { weapons } : null;
  } catch {
    return null;
  }
}

/** The vocabulary summary line; says so when both firearms are loaded (the use then risks the drop for nothing). */
export function ostentatiousSummary({ itemName, weaponNames, bothLoaded = false }) {
  const [a, b] = weaponNames;
  const note = bothLoaded ? " (both are loaded, so only the drop on a failure is in play)" : "";
  return `${itemName} (1 action): make a Performance check against an easy DC for your level to reload your ${a} and ${b}${note}; a critical success reloads up to two, a success one, a failure drops one firearm and a round, a critical failure drops both and two rounds`;
}

/** Whether every weapon of the pair holds a round (the vocabulary line then says the use only risks the drop). */
export const bothLoaded = (weapons) => weapons.every((w) => ammoLoaded(w));

const DEGREE_LABEL = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const DEGREE_TONE = { criticalSuccess: "success", success: "success", failure: "failure", criticalFailure: "failure" };

/**
 * Executes an Ostentatious Reload pick: `candidate` carries `weaponId` and `secondWeaponId` (the pair the offer named) and the
 * feat's cost; `now` is `{ item, feat }` from gunslingerFeatNow; `core` the collaborators from dungeon-combat.mjs:
 * `{ reloadOneInteract }`. Everything is re-read now (the pair, the Performance skill); a pick that no longer holds, or a check
 * that returns no result, is `{ performed: false }` and spends nothing. Performance is rolled against the easy DC for the
 * Gunslinger's level; the degree decides the reloads and the drops (dropped-weapon.mjs dropPlan).
 */
export async function executeOstentatiousReload(combat, combatant, candidate, now, core) {
  const noop = { performed: false };
  const actor = combatant.actor;
  const offer = ostentatiousOffer(actor, candidate.cost);
  if (!offer || offer.weapons[0].id !== candidate.weaponId || offer.weapons[1].id !== candidate.secondWeaponId) return noop;
  const level = Number(actor.system?.details?.level?.value ?? actor.level);
  const dc = easyDcForLevel(level);
  const rolled = await rollSkillAgainstDc(actor, "performance", dc);
  if (!rolled?.degree) return noop;
  const plan = dropPlan(rolled.degree, offer.weapons, { canReload: (w) => reloadsWithOneInteract(actor, w) });
  const parts = [];
  const notes = [];
  const reloaded = [];
  for (const id of plan.reload) {
    const weapon = await core.reloadOneInteract(actor, id);
    if (weapon) reloaded.push(weapon.name);
  }
  if (reloaded.length) parts.push(`reloaded the ${reloaded.join(" and the ")}`);
  else if (plan.reload.length || (!plan.drop.length && offer.weapons.some((w) => hasEmptyChamber(w)))) parts.push("could not reload (no ammunition)");
  else if (!plan.drop.length) parts.push("nothing needed reloading");
  if (plan.drop.length) {
    const result = await dropWeaponsAt(combat, combatant, plan.drop);
    notes.push(...result.notes);
    for (const d of result.dropped) {
      parts.push(`dropped the ${d.weaponName}${d.rounds ? ` and ${d.rounds === 1 ? "a round" : `${d.rounds} rounds`}` : ""}; the token lies in ${combatant.name ?? actor.name}'s space`);
    }
    if (result.notes.some((n) => /could not drop it/.test(n))) parts.push("could not drop it; resolve by hand");
  }
  return {
    performed: true,
    attacks: 0,
    text: `${now.item.name}: Performance ${rolled.total} against DC ${dc} (${DEGREE_LABEL[rolled.degree] ?? rolled.degree}): ${parts.join("; ")}`,
    tone: DEGREE_TONE[rolled.degree] ?? "neutral",
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}
