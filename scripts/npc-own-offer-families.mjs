/**
 * #4520: the registry of NPC abilities that have their OWN offer path. `computeNpcSelfEntries` (combat-self-and-casts.mjs) walks an actor's action items and,
 * for each reviewed family, offers the ability through that family's own rule and `continue`s before the generic parsers. `explainNpcAbilityGates` reads the
 * generic parsers, so for these abilities it said "parse: not a save or movement ability", which reads as a verdict. This leaf names each family with the
 * ITEM-LEVEL matcher its guard uses (family membership, never liveness: a victim, a use left, a foe in range are the candidate list's business), so the printout
 * can say `offered: null` and point at the candidate list instead. The offer loop is NOT edited.
 *
 * `loopKeys` are identifiers that appear in the family's guard in the loop; tests/npc-own-offer-families-scan.test.mjs reads the loop's source and fails when
 * a guard has no registry row, or a row names a key no guard carries, so the loop and this file cannot drift. Imports only the family matchers and their table
 * getters/loaders; never `dungeon-combat.mjs` or `npc-ability-gates.mjs`.
 */
import { inhabitEntryFor, getInhabitTable, loadInhabitTable } from "./inhabit-body.mjs";
import { swallowEntryFor, getSwallowTable, loadSwallowTable } from "./npc-swallow.mjs";
import { fireEntryFor, getFireTable, loadFireTable } from "./npc-fire-abilities.mjs";
import { FIRE_SELF_FAMILIES } from "./combat-primitives.mjs";
import { matchEventEntry, getEventTable, loadEventTable } from "./npc-event-history.mjs";
import { matchPossessionEntry, getPossessionTable, loadPossessionTable } from "./npc-fungal-possession.mjs";
import { matchChooseOneEntry, getChooseOneTable, loadChooseOneTable } from "./npc-choose-one.mjs";
import { matchRiderEntry, getRiderTable, loadRiderTable } from "./npc-spell-weapon-riders.mjs";
import { matchNearbyEntry, getNearbyTable, loadNearbyTable } from "./npc-nearby-creature.mjs";
import { drainEntryFor, getDrainTable, loadDrainTable } from "./npc-drain.mjs";
import { costScaledEntryFor, getCostScaledTable, loadCostScaledTable } from "./npc-cost-scaled-area-save.mjs";
import { bloodSprayEntryFor, getBloodSprayTable, loadBloodSprayTable } from "./blood-engorged.mjs";
import { suspendBrandEntryFor, getSuspendBrandTable, loadSuspendBrandTable } from "./suspend-soul.mjs";
import { pleromaEntryFor, getPleromaTable, loadPleromaTable } from "./pleroma-spheres.mjs";
import { swarmingBitesEntryFor, getSwarmingBitesTable, loadSwarmingBitesTable } from "./swarming-bites.mjs";
import { armyGrabEntryFor, getArmyGrabTable, loadArmyGrabTable } from "./npc-army-grab-table.mjs";
import { bondEntryFor, getBondTable, loadBondTable } from "./bond-lifecycle.mjs";
import { grabSaveEntryFor, getGrabSaveTable, loadGrabSaveTable } from "./npc-grab-save.mjs";
import { markedEntryFor, getMarkedTable, loadMarkedTable } from "./npc-marked-target.mjs";
import { checkEntryFor, getCheckTable, loadCheckTable } from "./npc-check-abilities.mjs";
import { castEntryFor, getCastTable, loadCastTable } from "./npc-cast-with-ability.mjs";
import { glideEntryFor, getGlideTable, loadGlideTable } from "./npc-glide.mjs";
import { twoStrikeEntryFor, getTwoStrikeTable, loadTwoStrikeTable } from "./npc-two-strike.mjs";
import { wordEntryFor, getWordTable, loadWordTable } from "./word-of-advice.mjs";
import { grantEntryFor, getGrantTable, loadGrantTable } from "./ally-reaction-grants.mjs";
import { shadowEntryFor, getShadowTable, loadShadowTable } from "./infested-shadow.mjs";
import { soulEntryFor, getSoulTable, loadSoulTable } from "./consume-soul.mjs";
import { soundMimicryEntryFor, getSoundMimicryTable, loadSoundMimicryTable } from "./sound-mimicry.mjs";
import { falseFoeEntry } from "./false-foe.mjs";
import { ongoingOffered, getOngoingTable, loadOngoingTable } from "./npc-ongoing-effects.mjs";
import { endedByEntryFor, getEndedByTable, loadEndedByTable } from "./npc-ended-by.mjs";
import { areaDegreeEntryFor, getAreaDegreeTable, loadAreaDegreeTable } from "./npc-area-degree.mjs";
import { basicBurstEntryFor, getBasicBurstTable, loadBasicBurstTable } from "./npc-basic-burst.mjs";
import { isChangeCharactersItem } from "./change-characters-logic.mjs";
import { blindheimEntryFor, getBlindheimTable, loadBlindheimTable } from "./blindheim-light.mjs";
import { gatedEntryFor, getGatedTable, loadGatedTable } from "./npc-gated-self.mjs";

const IMPALEMENT_ITEM_NAME = "Diabolic Impalement"; // diabolic-impalement.mjs matches by this name before it reads its table
const named = (actor) => ({ name: actor?.name });

const row = (family, issue, loopKeys, matches, load = null) => Object.freeze({ family, issue, loopKeys: Object.freeze(loopKeys), matches, load });

/** Every family the offer loop guards, in the loop's own order (the first match wins; False Foe precedes the generic ongoing row, as in the loop). */
export const OWN_OFFER_FAMILIES = Object.freeze([
  row("inhabit", 1674, ["inhabitEntryFor"], (item) => !!inhabitEntryFor(item, getInhabitTable()), loadInhabitTable),
  row("swallowWhole", 1421, ["swallowCandidate"], (item) => !!swallowEntryFor({ items: [item] }, getSwallowTable()), loadSwallowTable),
  row("diabolicImpalement", 2213, ["diabolicImpalementEntries"], (item) => item?.name === IMPALEMENT_ITEM_NAME),
  row("foeAreaDamage", 1591, ["fireAreaCandidate"], (item) => fireEntryFor(item, getFireTable())?.family === "foeAreaDamage", loadFireTable),
  row("attunementSwitch", 1980, ["attunementSwitch"], (item) => fireEntryFor(item, getFireTable())?.family === "attunementSwitch", loadFireTable),
  row("fireSelf", 1980, ["FIRE_SELF_FAMILIES"], (item) => FIRE_SELF_FAMILIES.has(fireEntryFor(item, getFireTable())?.family), loadFireTable),
  row("eventHistory", 1688, ["matchEventEntry"], (item) => !!matchEventEntry(getEventTable(), item), loadEventTable),
  row("fungalPossession", 1702, ["matchPossessionEntry"], (item) => !!matchPossessionEntry(getPossessionTable(), item), loadPossessionTable),
  row("chooseOne", 1701, ["matchChooseOneEntry"], (item) => !!matchChooseOneEntry(getChooseOneTable(), item), loadChooseOneTable),
  row("spellWeaponRider", 1700, ["matchRiderEntry"], (item) => !!matchRiderEntry(getRiderTable(), item), loadRiderTable),
  row("nearbyCreature", 1687, ["matchNearbyEntry"], (item) => !!matchNearbyEntry(getNearbyTable(), item), loadNearbyTable),
  row("drain", 1684, ["drainEntryFor"], (item) => !!drainEntryFor(item, getDrainTable()), loadDrainTable),
  row("costScaledAreaSave", 2230, ["costScaledAreaSaveEntries"], (item, { actor }) => !!costScaledEntryFor({ ...named(actor), items: [item] }, getCostScaledTable()), loadCostScaledTable),
  row("bloodSpray", 2746, ["bloodSprayEntries"], (item, { actor }) => !!bloodSprayEntryFor({ ...named(actor), items: [item] }, getBloodSprayTable()), loadBloodSprayTable),
  row("suspendSoul", 2766, ["suspendSoulEntries"], (item, { actor }) => suspendBrandEntryFor(actor, item, getSuspendBrandTable())?.ability === "suspendSoul", loadSuspendBrandTable),
  row("brandOfTheImpenitent", 2766, ["brandEntries"], (item, { actor }) => suspendBrandEntryFor(actor, item, getSuspendBrandTable())?.ability === "brand", loadSuspendBrandTable),
  row("pleromaSpheres", 2981, ["pleromaEntries"], (item, { actor }) => !!pleromaEntryFor(actor, item, getPleromaTable()), loadPleromaTable),
  row("swarmingBites", 2799, ["swarmingBitesEntries"], (item, { actor }) => !!swarmingBitesEntryFor(actor, item, getSwarmingBitesTable()), loadSwarmingBitesTable),
  row("armyGrab", 2229, ["armyGrabEntries"], (item, { actor }) => !!armyGrabEntryFor(item, actor?.name, getArmyGrabTable()), loadArmyGrabTable),
  row("bond", 2011, ["bondEntries"], (item) => !!bondEntryFor(item, getBondTable()), loadBondTable),
  row("grabSave", 2023, ["grabSaveEntryFor"], (item) => !!grabSaveEntryFor(item, getGrabSaveTable()), loadGrabSaveTable),
  row("markedTarget", 1760, ["markedEntryFor"], (item) => !!markedEntryFor(item, getMarkedTable()), loadMarkedTable),
  row("checkAndDebuff", 1761, ["checkEntryFor"], (item) => !!checkEntryFor(item, getCheckTable()), loadCheckTable),
  row("castWithAbility", 1748, ["castEntryFor"], (item, { actor }) => !!castEntryFor(actor, item, getCastTable()), loadCastTable),
  row("glide", 2316, ["glideEntryFor"], (item) => !!glideEntryFor(item, getGlideTable()), loadGlideTable),
  row("twoStrike", 2272, ["twoStrikeEntryFor"], (item) => !!twoStrikeEntryFor(item, getTwoStrikeTable()), loadTwoStrikeTable),
  row("wordOfAdvice", 2831, ["wordEntryFor"], (item) => !!wordEntryFor(item, getWordTable()), loadWordTable),
  row("allyReactionGrant", 1949, ["grantEntryFor"], (item) => !!grantEntryFor(item, getGrantTable()), loadGrantTable),
  row("infestedShadow", 3743, ["shadowEntryFor"], (item) => !!shadowEntryFor(item, getShadowTable()), loadShadowTable),
  row("consumeSoul", 2832, ["soulEntryFor"], (item) => !!soulEntryFor(item, getSoulTable()), loadSoulTable),
  row("soundMimicry", 2765, ["soundMimicryEntries"], (item) => !!soundMimicryEntryFor(item, getSoundMimicryTable()), loadSoundMimicryTable),
  row("falseFoe", 2765, ["falseFoeEntry"], (item) => !!falseFoeEntry(item, getOngoingTable()), loadOngoingTable),
  row("ongoingEffect", 2381, ["ongoingOffered"], (item) => !!ongoingOffered(item, getOngoingTable()), loadOngoingTable),
  row("endedBy", 2382, ["endedByEntryFor"], (item) => !!endedByEntryFor(item, getEndedByTable()), loadEndedByTable),
  row("areaDegree", 2846, ["areaDegreeEntryFor"], (item) => !!areaDegreeEntryFor(item, getAreaDegreeTable()), loadAreaDegreeTable),
  row("basicBurst", 3481, ["basicBurstEntryFor"], (item) => !!basicBurstEntryFor(item, getBasicBurstTable()), loadBasicBurstTable),
  row("changeCharacters", 2130, ["isChangeCharactersItem"], (item) => !!isChangeCharactersItem(item)),
  row("blindheimLight", 2271, ["blindheimEntryFor"], (item) => !!blindheimEntryFor(item, getBlindheimTable()), loadBlindheimTable),
  row("gatedSelf", 1744, ["gatedEntryFor"], (item) => !!gatedEntryFor(item, getGatedTable()), loadGatedTable),
]);

/** The first family whose item-level matcher accepts `item` (`ctx = { actor }`), as `{ family, issue }`, or null. A throwing matcher counts as no match. */
export function ownOfferFamilyOf(item, ctx = {}) {
  for (const f of OWN_OFFER_FAMILIES) {
    try {
      if (f.matches(item, ctx)) return { family: f.family, issue: f.issue };
    } catch {
      /* a matcher that cannot read a live item is no match, as in the loop's own try/catch */
    }
  }
  return null;
}

/** Loads every family's reviewed table once (a table that cannot load reads as empty, as in the offer). */
export async function loadOwnOfferTables() {
  const loaders = new Set(OWN_OFFER_FAMILIES.map((f) => f.load).filter(Boolean));
  for (const load of loaders) {
    try {
      await load();
    } catch {
      /* reads as an empty table */
    }
  }
}

/** The printout row's reason for a matched ability. */
export const ownOfferReason = ({ family, issue }) => `own-offer: family ${family} (#${issue}): read the candidate list; this printout does not evaluate it`;
