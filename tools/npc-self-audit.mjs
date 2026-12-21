// tools/npc-self-audit.mjs
// #1024: audit helpers for the NPC self-parse coverage ratchet. Pure: no I/O,
// no Foundry globals. `classifyRemainder` says why an ability the self-parse
// grammar does not offer is not offered; the coverage test builds a golden
// file from it (tests/fixtures/npc-self-ability-audit.json).
import { renderPlain, parseSelfAbility, describeNpcSelfAbility, splitAbilityBlocks } from "../scripts/npc-self-parse.mjs";
import { parseSummonAbility } from "../scripts/npc-summon-parse.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { parseTrample } from "../scripts/npc-trample.mjs";
import { parseStrikePlusAbility } from "../scripts/npc-strike-shapes.mjs";
import { matchProseEntry, descriptionHash } from "../scripts/npc-prose-table.mjs";
import { undyingMythEntryFor } from "../scripts/undying-myth.mjs";
import { matchEventEntry, LEFT_OUT as EVENT_LEFT_OUT } from "../scripts/npc-event-history.mjs";
import { matchNearbyEntry } from "../scripts/npc-nearby-creature.mjs";
import { drainEntryFor } from "../scripts/npc-drain.mjs"; // #1684
import { grabSaveEntryFor } from "../scripts/npc-grab-save.mjs"; // #2023
import { markedEntryFor } from "../scripts/npc-marked-target.mjs"; // #1760
import { checkEntryFor } from "../scripts/npc-check-abilities.mjs"; // #1761
import { castEntryFor } from "../scripts/npc-cast-with-ability.mjs"; // #1748
import { gatedEntryFor } from "../scripts/npc-gated-self.mjs"; // #1744
import { matchPossessionEntry } from "../scripts/npc-fungal-possession.mjs"; // #1702
import { matchTriggerEntry, LEFT_OUT as TRIGGER_LEFT_OUT } from "../scripts/npc-trigger-abilities.mjs";
import { timedEntryFor } from "../scripts/npc-timed-self-state.mjs"; // #1743
import { LEFT_OUT as OWN_STATE_LEFT_OUT } from "../scripts/npc-own-state.mjs";
import { rageEntryFor } from "../scripts/npc-rage.mjs"; // #1668
import { LEFT_OUT as NEARBY_LEFT_OUT } from "../scripts/npc-nearby-creature.mjs"; // #1687
import { matchRiderEntry, LEFT_OUT as RIDER_LEFT_OUT } from "../scripts/npc-spell-weapon-riders.mjs"; // #1700
import { matchChooseOneEntry } from "../scripts/npc-choose-one.mjs"; // #1701
import { initiativeActionFor } from "../scripts/npc-initiative-actions.mjs"; // #2051
import { wordEntryFor } from "../scripts/word-of-advice.mjs"; // #2831
import { soulEntryFor } from "../scripts/consume-soul.mjs"; // #2832
import { grantEntryFor } from "../scripts/ally-reaction-grants.mjs"; // #1949
import { ongoingEntryFor } from "../scripts/npc-ongoing-effects.mjs"; // #2381
import { endedByEntryFor } from "../scripts/npc-ended-by.mjs"; // #2382
import { areaDegreeEntryFor } from "../scripts/npc-area-degree.mjs"; // #2846
import { LEFT_OUT as AREA_LEFT_OUT } from "../scripts/npc-ally-area-table.mjs"; // #3142
import { NEVER_OFFERED_REQUIREMENT_ABILITIES, LEFT_OUT_CORPSE_ABILITIES, neverOfferedRecord } from "../scripts/npc-corpse-table.mjs"; // #3041
import { LEFT_OUT as ALLY_SINGLE_LEFT_OUT } from "../scripts/npc-ally-single-table.mjs"; // #3042
import { LEFT_OUT as MARKED_LEFT_OUT } from "../scripts/npc-marked-target.mjs"; // #3043
import { LEFT_OUT as CHECK_LEFT_OUT } from "../scripts/npc-check-abilities.mjs"; // #3043

const PARSERS = {
  summon: parseSummonAbility,
  save: parseSaveAbility,
  movement: parseMovementAbility,
  trample: parseTrample,
  strikePlus: parseStrikePlusAbility,
};

/** Shapes that are not a capability gap (nothing to ticket). */
export const NON_GAP_SHAPES = Object.freeze(["handledElsewhere", "strikeRider", "notSelfBuff"]);

/** Gap shapes: each needs a ticket naming the missing capability. */
export const GAP_SHAPES = Object.freeze([
  "characterLinkedEffect",
  "statefulResource",
  "requirementPredicate",
  "conditionalRider",
  "multiStep",
  "selfEffectOutsideGrammar",
  "unmodeledTarget",
]);

/** Gap shapes whose abilities have each been screened (#1584): every ability
 * in one needs an `abilityTickets` owner or a `neverOffered` reason. */
export const SCREENED_SHAPES = Object.freeze(["characterLinkedEffect", "statefulResource", "requirementPredicate", "conditionalRider", "multiStep", "selfEffectOutsideGrammar", "unmodeledTarget"]);

/** #1590: the unmodeledTarget screen (spec
 * docs/superpowers/specs/2026-12-07-unmodeled-target-screen-design.md). Group
 * key -> one owning ticket and its abilities; the source of the map entries. */
// #3045: the abilities of the old group E1, reviewed and never offered.
const CORPSE_NEVER_OFFERED_ABILITIES = Object.freeze(["Feast", "Subsume", "Soul Gorge", "Soul Lock", "Soak Cap"]);

export const UNMODELED_TARGET_GROUPS = Object.freeze({
  // #3044: No Quarter! and Reminder of Doom are modeled (the ally-area table, expiry turn-end); Call to Action, Recount Epic, Song of the Skies and
  // Living Shields are reviewed and never offered (SCREEN_ABILITY_TICKETS below, the ally-area table's LEFT_OUT reasons). What is left is Bark Orders (#1949).
  A: Object.freeze({ owner: 1758, abilities: Object.freeze([
    "Bark Orders",
    "Flight Commander of Dis", // #3225: new in pf2e 8.7.2 (Munagola): fly Speed bonus for itself and unholy allies within 30 feet, an ally-area effect
  ]) }),
  // #3042: Bodyguard's Defense (the 1-action text), Activate Defenses and Mend Soul are modeled, and fourteen abilities are reviewed and recorded never offered
  // (NEVER_OFFERED_UNMODELED_TARGET below: an explicit `neverOffered` reason each, in no group); I Am the Law! is modeled (#1949: the reviewed reaction-grant table, handledElsewhere).
  // #3224: group B is gone: the Ninth Army Bodyguard's Defense is modeled (the single-ally table: whileAdjacent, userSeesAndHearsTarget); its abilityTickets echo stays in the golden.
    // #3225: Challenge Foe is gone from this group: the marked-target table pins the 8.7.2 text ([[/act demoralize]]), which the regenerated slice now carries, so every Challenge Foe row is handledElsewhere.
    // #3043: the other eleven (Hunt Prey, Hunt Will, Lawbringer, Engaging Duel, Sight Prey, Evoke Fault, Pinpoint Weakness, Conduct the Experiment, Medical Malpractice, Sage's Analysis, Accelerating Inquest)
    // are reviewed against their 8.7.2 text and never offered (NEVER_OFFERED_MARKED_TARGET below: one explicit `neverOffered` reason each, in no group).
    // #3043: Stalk Prey (Hungersome Wolf, Strix Hunter) joins them (two texts, LEFT_OUT in scripts/npc-marked-target.mjs), so group C is gone.
  D: Object.freeze({ owner: 1761, abilities: Object.freeze([
    // #3046: Hunted Fear, Cite Precedent, Fickle Prophecy, Kharnas's Blessing and Hypnotic Stare are reviewed and never offered (SCREEN_ABILITY_TICKETS below), so they left this group.
    "Witty Repartee", // #3225: new in pf2e 8.7.2 (Kaztili): a Performance check against Will, then a +1 bonus or -1 penalty to the target
  ]) }),
  // #3045: group E1 (Feast, Subsume, Soul Gorge, Soul Lock, Soak Cap) is gone: they are reviewed and never offered (LEFT_OUT_CORPSE_ABILITIES, one SCREEN_ABILITY_TICKETS neverOffered entry each), as #3142 did for Body Shield.
  // #2369: group E2 (Drain Blood, Fulthrethu's) is modeled (the grab-save table, fulthrethuDrain); its abilityTickets echo stays in the golden.
  // #1966: Catchy Slogan is modeled (the prose table's buffHazards op); its abilityTickets echo stays in the golden.
  // #1967: Chaotic Spawning is modeled (the ally-area table: nameMatches filter, restrictedExtra).
  // #1965: Sanguine Rain is modeled (the prose table: concealsWithin and bleedLock zone flags, the blood-drinker effect).
  // #2340: group F (Technology Control) is gone: it is a reviewed prose entry now (the chooseControlTarget op); its abilityTickets echo stays in the golden.
  // #1747: Hunter's Precision, Imbue Righteousness, Monologue and Hobgoblin Phalanx are modeled (timedSelfState).
  // #2272: Asp Stance (Irabel) is modeled (the gated self table: stance true); its abilityTickets echo stays in the golden.
  // #3047: group G is gone: Close Ranks is modeled (the own-state table, plain predicate always; its abilityTickets echo stays in the golden) and Chant of Dominance
  // is reviewed and never offered (the own-state LEFT_OUT row, an explicit neverOffered entry in SCREEN_ABILITY_TICKETS below). #2270: Commanding Shout is modeled.
  // #1946: Stay in the Fight! and Prepare Fangs are modeled (the ally-area table: hasAuraEffect filter, badge); their abilityTickets echo stays in the golden.
  // Cleansing Earth is left out (its terrain half needs #2740's zones) and owned by its own ticket.
  K: Object.freeze({ owner: 3094, abilities: Object.freeze(["Cleansing Earth"]) }),
  // #3225: Change Shape (the Sublime Breath, new in pf2e 8.7.2) is an observer-keyed disguise like the other Change Shape texts (#1743).
  L: Object.freeze({ owner: 1743, abilities: Object.freeze(["Change Shape"]) }),
  // #2149: group H (Icy Protection) is gone: it is a reviewed bodyguard effect now (the trigger table's `bodyguard` entries).
  // #1743: group I (Forest Step) is gone: it is a reviewed teleport with extras now (the movement parser's).
  // #2049: group J (Surgical Rend) is gone: both the Interlocutor's and the Voricose's are modeled strike overrides now.
});

/** #3042: the abilities of the unmodeled-target batch (group B, #1759) reviewed against their real 8.7.2 texts and correctly never offered; each
 * one's reason is its LEFT_OUT row in scripts/npc-ally-single-table.mjs. They are out of UNMODELED_TARGET_GROUPS and carry `neverOffered` below. */
export const NEVER_OFFERED_UNMODELED_TARGET = Object.freeze([
  "Word of Vigor", "Living Shield", "Vitality of Hell", "Eat a Pickle", "Bound in Death", "Serve Tea", "Profane Gift", "Raise Defenses",
  "Fox's Wager", "Gift of Hospitality", "Pilgrim's Ward", "Inspire Envoy", "Inspiration", "Bond in Light",
]);

/** #3043: the #1760 abilities reviewed and recorded never offered. Each reason is the table's own LEFT_OUT row (one source of truth): the marked-target
 * rows for the first seven, the check table's for Conduct the Experiment, Medical Malpractice and Accelerating Inquest. Sage's Analysis has its own
 * reason below: the check table's LEFT_OUT row says the module computes no Recall Knowledge DC, but runRecallKnowledge (combat-leaves.mjs, #1874)
 * fills it from the target's identificationDCs; what is missing is a Recall Knowledge check in the checkVsDc family. */
export const NEVER_OFFERED_MARKED_TARGET = Object.freeze({
  "Hunt Prey": MARKED_LEFT_OUT, "Hunt Will": MARKED_LEFT_OUT, "Lawbringer": MARKED_LEFT_OUT, "Engaging Duel": MARKED_LEFT_OUT, "Sight Prey": MARKED_LEFT_OUT,
  "Evoke Fault": MARKED_LEFT_OUT, "Pinpoint Weakness": MARKED_LEFT_OUT, "Stalk Prey": MARKED_LEFT_OUT, "Mark for Death": MARKED_LEFT_OUT, // #3233: three of five texts are entries; the Hryngar Skull Collector and Executioner texts are LEFT_OUT
  "Conduct the Experiment": CHECK_LEFT_OUT, "Medical Malpractice": CHECK_LEFT_OUT, "Accelerating Inquest": CHECK_LEFT_OUT,
});
const SAGES_ANALYSIS_REASON = "the check is against the creature's Recall Knowledge DC with a choice of five skills (Arcana, Nature, Occultism, Religion, Society); the checkVsDc family rolls one skill against a Will, Fortitude or Reflex DC and has no Recall Knowledge check, although runRecallKnowledge can already fill that DC from identificationDCs";

/** #1584: the per-ability owners for the characterLinkedEffect screen (spec
 * docs/superpowers/specs/2026-12-04-character-linked-effect-screen-design.md).
 * Used by the regenerate path when the golden carries no map yet. */
export const SCREEN_ABILITY_TICKETS = Object.freeze({
  // #1668 modeled the rage and frenzy family (Rage, Tainted/Celestial/Armag's/Badger/Ruinous/Tempest Rage, Divine
  // Frenzy, Renewed Vigor, the Drunken Brawler's Drunken Rage). What is left needs a requirement no predicate
  // reads: Fanatical Frenzy ("has taken damage") and the Drunkard's Drunken Rage ("is drunk"); see LEFT_OUT_RAGE in
  // scripts/npc-rage.mjs for each reason. #2260 modeled Scent of Blood (a bleeding creature in scent range).
  // #2833 modeled Fanatical Frenzy (the damageTaken record) and Bully's Rage (dealtDamageSince); the owners below were split off
  // the #1584 audit gap: #2833, #2834 (the Drunkard's Drunken Rage); #2835 modeled Stoke the Fervent (two ally-area rows), the last characterLinkedEffect ability.
  "Drunken Rage": 2834,
  "Fanatical Frenzy": 2833,
  "Bully's Rage": 2833,
  // #1585: the statefulResource screen (spec
  // docs/superpowers/specs/2026-12-04-stateful-resource-screen-design.md).
  "Forced Regeneration": 1671,
  "Stitch Skin": 1672,
  "Abandon Body": 1674,
  "Chromatic Aegis": Object.freeze({
    neverOffered: "a unique, GM-narrated adventure-ending scene (destroys a hazard, becomes immune, vanishes)",
  }),
  // #1586: the requirementPredicate screen (spec
  // docs/superpowers/specs/2026-12-04-requirement-predicate-screen-design.md).
  // #1684: Drink Blood keeps its ticket for the left-out texts (Zinogyvaz, Lenore Toriasti, Blood-Awakened Tree; #2847: Vikandian is modeled).
  "Drink Blood": 1684,
  "Suck Innards": 1684,
  "Drain Blood": 1684,
  "Blood Drain": 1684,
  "Take Root": 1684,
  "Smothering Grasp": 1684,
  "Crush Chitin": 1684,
  "There, There": 1684,
  "Mortal Reflection": 1684,
  "Consume Organ": 1685,
  "Consume Living Metal": 1685,
  "Extract Bones": 1685,
  "Soul Feeding": 1685,
  // #1587: the conditionalRider screen (spec
  // docs/superpowers/specs/2026-12-07-conditional-rider-screen-design.md).
  // An array lists every owning ticket, ascending (an ability in two groups).
  "Suck Blood": 2799, // #1587: the Giant Flea is modeled (event-history); the Flea Swarm's waits for a Swarming Bites executor (#2799)
  "Feed": 1688,
  "Blood Soak": 2088, // #2088: Redcap, Shankfingers, Carl the Cobbler and Redcap Cavalry are modeled (corpse table); the Redcap Brigade's troop-segment text is left out
  "Bloodletting": 2088, // #2088: Father Skinsaw is modeled (trigger table, nearbyPersistentBleed); the other eight texts are different abilities
  "Unleash Psyche": 2845, // #2845: Tisbah's two texts are modeled (trigger table, unleashPsyche)
  "Thrash": 1613, // #2846: Zogototaru's is modeled (the area-degree table); the other Thrash texts stay with #1613
  // #1702: the Busoborn Akata and Shrewd Busoborn Akata Grasping Tendrils (prose table) and Fungal Possession (its own
  // table) are built; what is left of the ticket's three one-offs is reviewed and never offered, with its reason.
  "Grasping Tendrils": Object.freeze({ neverOffered: "the Busoborn Akata text is built; the remaining row is Mu Spore's different ability, a reaction Improved Grab on a creature that moves or attacks it, which belongs with the grab reactions (#1403)" }),
  "Restorative Familiar": Object.freeze({ neverOffered: "the familiar Runt gives up its actions to heal Suhko, and the module has no familiar tokens or 'familiar in my space' state" }),
  // #1701: Wicked Bite, Debilitating Strike and Precise Debilitations are built (the choose-one table); #2051: Read the
  // Cards and Warning Hoot are built too (the initiative-actions table), so neither keeps a ticket here.
  // #1688: abilities the event-history table reviewed and left out, each with its reason.
  // #1686: own-state abilities reviewed and never offered (the others left out are re-pointed above).
  ...Object.fromEntries(OWN_STATE_LEFT_OUT.filter((x) => x.neverOffered || ['Commanding Draw', 'Black Cat Curse'].includes(x.name)).map(({ name, reason }) => [name, Object.freeze({ neverOffered: reason })])),
  // #1687: nearby-creature abilities reviewed and left out, each with its reason.
  ...Object.fromEntries(NEARBY_LEFT_OUT.map(({ name, reason }) => [name, Object.freeze({ neverOffered: reason })])),
  // #1700: Shackling Cold and Necrotic Infusion (Divine Weapon's left-out texts are reaction/character items, not slice rows).
  ...Object.fromEntries(RIDER_LEFT_OUT.filter((x) => x.name !== "Divine Weapon").map(({ name, reason }) => [name, Object.freeze({ neverOffered: reason })])),
  // #1699: abilities the trigger table reviewed and left out, each with its reason.
  ...Object.fromEntries(TRIGGER_LEFT_OUT.map(({ name, reason }) => [name, Object.freeze({ neverOffered: reason })])),
  ...Object.fromEntries(EVENT_LEFT_OUT.map(({ name, reason }) => [name, Object.freeze({ neverOffered: reason })])),
  "Raise Bone Wall": Object.freeze({ neverOffered: "only in the Lower Vault of Droskar's Crucible (a named location)" }),
  "Nature's Patient Healing": Object.freeze({ neverOffered: "requires a natural environment (scene adjudication)" }),
  "Grab Debris": Object.freeze({ neverOffered: "requires its nest or another environment rich with debris" }),
  "Oceanic Armor": Object.freeze({ neverOffered: "requires a body of water at least as large as the creature within 120 feet" }),
  "Apprentice's Ambition": Object.freeze({ neverOffered: "requires a direct superior supervising (narrative)" }),
  "Consume Sacrifice": Object.freeze({ neverOffered: "requires a victim tied to a sacrificial pillar (a scene object)" }),
  "Restore Final Herald": Object.freeze({ neverOffered: "adventure-specific: Skurg must be in the Final Herald's space" }),
  "Regain Anonymity": Object.freeze({ neverOffered: "requires 'has a face' (a unique creature state)" }),
  "Sheriff's Blessing": Object.freeze({ neverOffered: "requires 'has a physical body' (a unique creature state)" }),
  "Soul Crush": Object.freeze({ neverOffered: "requires 'has a soul gem' (a unique item state)" }),
  "Vigor of the Damned": Object.freeze({ neverOffered: "requires 'has only 2 segments' (a creature-specific body state)" }),
  "Share Defenses": Object.freeze({ neverOffered: "requires a creature riding the shantak (mounting state, not modeled)" }),
  "Avenge the Fallen": Object.freeze({ neverOffered: "requires a guarded creature that is Dying or died since the guard's last turn (a guarding relationship)" }),
  "Overdrive Engine": Object.freeze({ neverOffered: "a unique self-destruct (200 temp HP, a steam aura, then it explodes and dies)" }),
  // #1588: the multiStep screen (spec
  // docs/superpowers/specs/2026-12-07-multi-step-screen-design.md).
  "Word of Advice": 1759,
  "Consume Soul": 1701, // #2832: the Obcisidaemon's is modeled (the reviewed table); the ticket entry stays with the ability, as Word of Advice's does
  "Ectoplasmic Form": 1743,
  "Ride the Moonbeams": 1743,
  "Swig": 1744,
  "Unbelievable Connection": 1744,
  "Wallow": 1744,
  "Jury-Rig": 1744,
  "Self-Repair": { neverOffered: "a hazard routine, not an NPC action: Aethusa's Prison is in the Revenge of the Runelords pack, not pf2e.hazards, so the module never spawns it; a GM-placed one joins the combat (isComplex) and gets a GM card; Self-Repair (regains 30 HP, then deactivates and resets at maximum HP) followed below maximum HP by Chromatic Eruption (20-foot emanation, 10d6 area damage of a type chosen by 1d4) needs capability I (a hazard healing itself and resetting) and a random damage type (#3061)" },
  // #1589: the selfEffectOutsideGrammar screen (spec
  // docs/superpowers/specs/2026-12-07-self-effect-outside-grammar-screen-design.md).
  "Death Gasp": 1743,
  "Change Shape": 1743,
  "Fold Form": 1743,
  "Shed Armor": 1743,
  "Metabolize Mutagen": 1743,
  "Change Characters": 1743,
  "Shadow Step": 1743,
  "Rebuild": 1744,
  // #1935: Dunk in Wax, Consume Berries and Absorb the Bloom are served by the own-state table (scene marker Regions, a lockout, a counter).
  "Silver Sustenance": 1744,
  "Water Healing": 1744,
  "Claim Corpse": [1674, 1685],
  "Bully the Departed": [1671, 1700],
  "Shadow Rapier": 1700,
  "All Are One": 1672,
  "Don Mask": 1748,
  "Telepathic Ballad": [1748, 1758],
  ...Object.fromEntries(
    Object.values(UNMODELED_TARGET_GROUPS).flatMap((g) => g.abilities.map((a) => [a, g.owner])),
  ),
  // #3042: group B's never-offered abilities, each with its LEFT_OUT reason (one row per ability name in the ally-single table).
  // #3043: the #1760 abilities reviewed and never offered, each with its table's LEFT_OUT reason (Sage's Analysis has its own).
  ...Object.fromEntries(Object.entries(NEVER_OFFERED_MARKED_TARGET).map(([name, table]) => [name, Object.freeze({ neverOffered: table.find((l) => l.name === name).reason })])),
  "Sage's Analysis": Object.freeze({ neverOffered: SAGES_ANALYSIS_REASON }),
  ...Object.fromEntries(NEVER_OFFERED_UNMODELED_TARGET.map((name) => [name, Object.freeze({ neverOffered: ALLY_SINGLE_LEFT_OUT.find((l) => l.name === name).reason })])),
  // #3041: the requirement-predicate abilities reviewed and correctly never offered (scripts/npc-corpse-table.mjs). Drink Blood stays with
  // #1684 above: 25 of its rows are modeled (the drain table), so only Zinogyvaz's row carries the mark. Consume Flesh's only unoffered row is
  // Canker Cultist's; the other texts (the four of #3041 included) are modeled.
  ...Object.fromEntries(NEVER_OFFERED_REQUIREMENT_ABILITIES.filter((x) => x.ability !== "Drink Blood").map((x) => [x.ability, Object.freeze({ neverOffered: x.reason })])),
  "Consume Flesh": Object.freeze({ neverOffered: LEFT_OUT_CORPSE_ABILITIES.find((x) => x.actor === "Canker Cultist").reason }),
  // #3142: Body Shield (Favored Thrall) is reviewed and never offered; the reason is the ally-area table's LEFT_OUT row (one source of truth).
  "Body Shield": Object.freeze({ neverOffered: AREA_LEFT_OUT.find((x) => x.name === "Body Shield").reason }),
  // #3044: reviewed and never offered, each reason is the ally-area table's LEFT_OUT row (one source of truth).
  ...Object.fromEntries(["Call to Action", "Recount Epic", "Song of the Skies", "Living Shields"].map((name) => [name, Object.freeze({ neverOffered: AREA_LEFT_OUT.find((x) => x.name === name).reason })])),
  // #3045: group E1's never-offered abilities (Carrion Eater is modeled): one reason per ability, a text's own reasons joined (Feast has four: the three zombie horses and the Enduring Zombie Hulk, whose row is notSelfBuff).
  ...Object.fromEntries(CORPSE_NEVER_OFFERED_ABILITIES.map((name) => [name, Object.freeze({ neverOffered: [...new Set(LEFT_OUT_CORPSE_ABILITIES.filter((x) => x.name === name).map((x) => x.reason))].join("; ") })])),
  // #3225: the abilities that are new in pf2e 8.7.2 and not offered, each read against its real text. An owner is given where a capability
  // ticket exists for the family; the rest are recorded as not modeled with the missing capability, for the owner to confirm or to ticket.
  "Lasting Debilitating Strike": 1701, // Master Xun: the choose-one table's Debilitating Strike, with a week-long critical hit
  "Decreed Strikes": 1700, // the Hellknight Signifer: Strikes gain damage after a spell, the spell weapon rider table's family
  // #3046: the #1761 abilities reviewed against their pf2e 8.7.2 texts and correctly never offered (reasons shortened from LEFT_OUT in scripts/npc-check-abilities.mjs).
  "Hunted Fear": Object.freeze({ neverOffered: "one Intimidation roll is shared by every hearing-but-unseeing creature within 60 feet, where the module's Demoralize rolls once per target, and the +4 maze bonus has no maze model" }),
  "Cite Precedent": Object.freeze({ neverOffered: "the -2 penalty lands on the opponent's next Diplomacy check in a legal argument and lapses until a new topic is argued, and the module has no legal-argument or topic model" }),
  "Fickle Prophecy": Object.freeze({ neverOffered: "the target is 'someone' and the temporary HP last until the false priest rebukes them, a rebuke the module has no action for, with a badge value the table cannot supply" }),
  "Kharnas's Blessing": Object.freeze({ neverOffered: "the -2 save penalty hangs on a `serves-kharnas` roll option the module never sets, and the hazard-bypass benefit has no hazard hook, so the effect would be inert" }),
  "Hypnotic Stare": Object.freeze({ neverOffered: "the -2 Will penalty lasts to the end of the jackal's next turn but the linked effect expires a turn short, and holding it on one opponent at a time with free-action dismissal is not expressible" }),
  "Triumphant Roar": Object.freeze({ neverOffered: "not modeled (new in pf2e 8.7.2): needs a demoralize against up to four foes and a temporary-HP gain per success, gated on the last action having reduced a foe to 0 HP" }),
  "(Nymph Queen) Inspiration": Object.freeze({ neverOffered: "a token of favor the creature carries while in good standing (a narrative relationship), as the Inspiration row of the ally-single table" }),
  "Wear Skin": Object.freeze({ neverOffered: "requires holding the stolen skin of a Small, Medium or Large creature (an item state the module does not track), and the disguise ends on damage" }),
  "Knowledge from the Stars": Object.freeze({ neverOffered: "requires that it is night and the sky is visible (scene state), and the rolled d20 replaces a later check or save (a stored roll)" }),
  "Feast on Fear": Object.freeze({ neverOffered: "requires an adjacent creature with a mushroom from Sprout Fear growing on it (a creature-borne effect the module does not track)" }),
  "Festive Rampage": Object.freeze({ neverOffered: "requires permission to enter a structure (narrative) and lasts until it leaves the structure or is offered food and drink" }),
  "Obvious Flattery": Object.freeze({ neverOffered: "requires an ally that succeeded at a Strike within the last round (another creature's event log, which no creature-events predicate reads), and its linked effect gives +1 to every saving throw with no remove-after-roll rule, over-granting versus 'the next saving throw' (#3234, the nearby-creature LEFT_OUT row)" }),
  "Steadfast Formation": Object.freeze({ neverOffered: "requires an adjacent Hellknight and ends when they are no longer adjacent (a paired adjacency effect)" }),
  "Repair Ley Pylon": Object.freeze({ neverOffered: "heals a ley pylon at 0 HP (an adventure object), once per pylon" }),
  "Impenetrable Scales": Object.freeze({ neverOffered: "requires that it took physical damage since the end of its last turn (the damage-taken record covers rage, not this window) and a once-per-minute frequency" }),
});

/** Sorted names of the other NPC ability parsers that claim `item`. A parser
 * that throws counts as not matching. */
export function handlersFor(item, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable) {
  const handlers = [];
  for (const [name, parse] of Object.entries(PARSERS)) {
    try {
      if (parse(item)) handlers.push(name);
    } catch {
      // not matched
    }
  }
  try {
    if (matchProseEntry(proseEntries ?? [], item).entry) handlers.push("prose");
  } catch {
    // not matched
  }
  // #1675: Undying Myth is a free-action death cancel handled by the reviewed
  // table (scripts/undying-myth.mjs) in the death-reaction seam, not a self ability.
  try {
    if (undyingMythEntryFor(item, undyingTable)) handlers.push("undyingMyth");
  } catch {
    // not matched
  }
  // #1688: the reviewed event-history table (scripts/npc-event-history.mjs) offers its abilities by history.
  try {
    if (matchEventEntry(eventTable, item)) handlers.push("eventHistory");
  } catch {
    // not matched
  }
  // #1669: a triggered frenzy (Blood Frenzy, Poison Frenzy) is a reviewed rage-table entry offered as a free
  // decision by the own-damage reaction, not a self action.
  try {
    if (rageEntryFor(item)?.triggered) handlers.push("triggeredFrenzy");
  } catch {
    // not matched
  }
  // #1699: the reviewed trigger-ability table runs through the reaction framework as free actions.
  try {
    if (matchTriggerEntry(triggerTable, item)) handlers.push("triggerAbility");
  } catch {
    // not matched
  }
  // #1687: the reviewed nearby-creature table (scripts/npc-nearby-creature.mjs) offers its abilities by what is near.
  try {
    if (matchNearbyEntry(nearbyTable, item)) handlers.push("nearbyCreature");
  } catch {
    // not matched
  }
  // #1700: the reviewed spell weapon rider table (Breach, Brimstone Blessing, Demon-Touched Weapon, Divine Weapon,
  // Volcanic Purge) offers them after a cast, on a divine-slot cast, or before the named breath.
  try {
    if (matchRiderEntry(riderTable, item)) handlers.push("spellWeaponRider");
  } catch {
    // not matched
  }
  // #1684: the reviewed drain table (scripts/npc-drain.mjs) offers Drink Blood, Drink Essence and Slurp Blood per victim.
  try {
    if (drainEntryFor(item, drainTable)) handlers.push("drain");
  } catch {
    // not matched
  }
  // #2023: the reviewed grabbed-creature save table (scripts/npc-grab-save.mjs) offers Take Root, Crush Chitin and Suck Innards per target.
  try {
    if (grabSaveEntryFor(item, grabSaveTable)) handlers.push("grabSave");
  } catch {
    // not matched
  }
  // #1760: the reviewed marked-target table (Hunt Prey, Challenge Foe, Denounce, Guiding Words, Davai!, Magnificent…!)
  // offers one entry per legal foe.
  try {
    if (markedEntryFor(item, markedTable)) handlers.push("markedTarget");
  } catch {
    // not matched
  }
  // #1761: the reviewed check-and-debuff table (Call to Halt, Goblin Song, Fiery Rhetoric, Pyre's Mercy, Remember, You're
  // Under Oath, Unbelievable Connection) offers one entry per legal foe set.
  try {
    if (checkEntryFor(item, checkTable)) handlers.push("checkVsDc");
  } catch {
    // not matched
  }
  // #1748: the reviewed cast-with-ability table (Don Mask, Telepathic Ballad).
  try {
    if (castEntryFor(null, item, castTable)) handlers.push("castWithAbility");
  } catch {
    // not matched
  }
  // #1744: the reviewed gated self-ability table (Swig, Silver Sustenance, Rebuild, Wallow, Jury-Rig).
  try {
    if (gatedEntryFor(item, gatedTable)) handlers.push("gatedSelf");
  } catch {
    // not matched
  }
  // #1702: the reviewed Fungal Possession table (scripts/npc-fungal-possession.mjs) offers it after a killing Strike.
  try {
    if (matchPossessionEntry(possessionTable, item)) handlers.push("fungalPossession");
  } catch {
    // not matched
  }
  // #1701: the reviewed choose-one table (Wicked Bite, Debilitating Strike, Precise Debilitations) offers one
  // candidate per option, by the creature event log or as a Strike-hit decision reaction.
  try {
    if (matchChooseOneEntry(chooseOneTable, item)) handlers.push("chooseOne");
  } catch {
    // not matched
  }
  // #2051: the reviewed initiative-actions table (Read the Cards, Warning Hoot) runs at combat start, not in a turn.
  try {
    if (initiativeActionFor(item, initiativeActionTable ?? [])) handlers.push("initiativeAction");
  } catch {
    // not matched
  }
  // #2831: the reviewed Word of Advice table (scripts/word-of-advice.mjs) offers the Vizier dragons' ability per legal ally.
  try {
    if (wordEntryFor(item, wordTable ?? [])) handlers.push("wordOfAdvice");
  } catch {
    // not matched
  }
  // #2832: the reviewed Consume Soul table (scripts/consume-soul.mjs) offers the Obcisidaemon's ability as one mode.
  try {
    if (soulEntryFor(item, soulTable ?? [])) handlers.push("consumeSoul");
  } catch {
    // not matched
  }
  // #2381: the reviewed ongoing-effect table (scripts/npc-ongoing-effects.mjs) offers its 18 texts through npc-ongoing-execute.mjs.
  try {
    if (ongoingEntryFor(item, ongoingTable ?? [])) handlers.push("ongoing");
  } catch {
    // not matched
  }
  // #2382: the reviewed ended-by table (scripts/npc-ended-by.mjs) offers its 10 rows through npc-ended-by-execute.mjs.
  try {
    if (endedByEntryFor(item, endedByTable ?? [])) handlers.push("endedBy");
  } catch {
    // not matched
  }
  // #1949: the reviewed ally reaction-grant table (scripts/ally-reaction-grants.mjs) offers I Am the Law! and Bark Orders as one entry naming the allies.
  try {
    if (grantEntryFor(item, grantTable ?? [])) handlers.push("allyReactionGrant");
  } catch {
    // not matched
  }
  // #2846: the reviewed area-degree table (scripts/npc-area-degree.mjs) offers Zogototaru's Thrash at the best ally-free cone.
  try {
    if (areaDegreeEntryFor(item, areaDegreeTable ?? [])) handlers.push("areaDegree");
  } catch {
    // not matched
  }
  // #1743: a reviewed teleport with extras (Ride the Moonbeams, Forest Step, Shadow Step) is the movement
  // parser's (scripts/npc-move-parse.mjs reads it through the timed self-state table).
  try {
    if (timedEntryFor(null, item)?.teleport) handlers.push("timedTeleport");
  } catch {
    // not matched
  }
  // #2381: the generic report-only save reader skips a reviewed ongoing text (combat-leaves-3.mjs), so it is offered once, by "ongoing".
  if (handlers.includes("ongoing")) return handlers.filter((h) => h !== "save").sort();
  // #2382: likewise a reviewed ended-by text (combat-leaves-3.mjs skips it in the generic save reader), offered once, by "endedBy".
  if (handlers.includes("endedBy")) return handlers.filter((h) => h !== "save").sort();
  return handlers.sort();
}

const hasNonHealingDamage = (html) =>
  [...String(html).matchAll(/@Damage\[([^\]]*(?:\[[^\]]*\][^\]]*)*)\]/g)].some((m) => !/healing/i.test(m[1]));

// Ordered pattern table: the first match wins. `blockedBy` names the missing
// capability in one line.
const PATTERNS = [
  {
    shape: "strikeRider",
    blockedBy: null,
    test: (t, html) => /^\s*(<p>)?\s*@Localize\[/.test(html) || /\b(makes?|attempts?|uses?) (?:an? |one |two |three |four |five |six |\d+ )?(?:\w+ ){0,3}Strikes?\b/i.test(t),
  },
  {
    shape: "characterLinkedEffect",
    blockedBy: "a rage/frenzy state with its own temporary HP, damage and AC rider, ended by fatigue (#1105-style linked effect)",
    test: (t, html, item) => /\b(rage|raging|frenzy|frenzied)\b/i.test(t) || /\brage\b/.test((item.system?.traits?.value ?? []).join(" ")),
  },
  {
    shape: "statefulResource",
    blockedBy: "per-creature tracked state (Mythic Points, bonded host, inhabited body, one-off pieces, regeneration) the AI cannot read",
    test: (t) => /\b(Mythic Points?|Bonded with|Inhabiting|regeneration is|on (?:his|her|their|its) person|since the last time|hasn't used this ability)\b/i.test(t)
      || (/\[healing\]/i.test(html) && !/@Check\[/.test(html) && /\b(eats?|consumes?|devours?|dunk|draws? in|suitable rock|body of water|cluster|cauldron|wall or floor|can't \w+( \w+)? for \d+ hours)\b/i.test(t)) || /\bcan't [A-Z][\w ]+ for \[\[/.test(t),
  },
  {
    shape: "conditionalRider",
    blockedBy: "a Trigger or a requirement on the previous action/damage dealt, then an effect keyed to it",
    test: (t, html) => {
      const blocks = splitAbilityBlocks(html);
      return blocks.trigger != null || blocks.other || /\b(last|previous|most recent) action\b|\bdamaged a creature\b|\bdealt damage\b|\bnext action\b|\bIf the next\b/i.test(t);
    },
  },
  {
    shape: "requirementPredicate",
    blockedBy: "a Requirements clause outside the closed predicate set (Grabbed/Paralyzed target in reach, corpse, adjacent object, held item)",
    test: (t, html) => splitAbilityBlocks(html).requirements != null,
  },
  {
    shape: "notSelfBuff",
    blockedBy: null,
    test: (t, html) => /@Check\[(?:fortitude|reflex|will)/i.test(html) || hasNonHealingDamage(html) || /\bsaving throw\b/i.test(t),
  },
  {
    shape: "multiStep",
    blockedBy: "a sequence of dependent steps, a die roll that selects the effect, or several actions in one",
    test: (t) => /\b(then|rolling|roll (?:a )?1d\d|\[\[\/r |Determine|in any order|each of the following|one of the following|chooses? one of)\b/i.test(t),
  },
  {
    shape: "selfEffectOutsideGrammar",
    blockedBy: "a self effect (resistance, regeneration, speed, form, spell, reach, AC trade) the closed grammar's effect vocabulary does not express",
    test: (t) => !/\b(allies|ally|another|enemy|enemies|foes?|target|creatures?|opponents?|hazards?|troops?|swarms?|bodyguards?|thralls?)\b/i.test(t),
  },
  {
    shape: "unmodeledTarget",
    blockedBy: "an effect on a designated ally, enemy, or area the self-parse family has no target model for",
    test: () => true,
  },
];

/** Why `parseSelfAbility` does not offer `item`. Ordered: handledElsewhere,
 * then the pattern table; `unclassified` only if nothing matched. */
export function classifyRemainder(item, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable) {
  const handlers = handlersFor(item, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable);
  if (handlers.length) return { shape: "handledElsewhere", blockedBy: null, handlers };
  const html = String(item?.system?.description?.value ?? "");
  const text = renderPlain(html);
  for (const p of PATTERNS) {
    let hit = false;
    try {
      hit = p.test(text, html, item ?? {});
    } catch {
      hit = false;
    }
    if (hit) return { shape: p.shape, blockedBy: p.blockedBy };
  }
  return { shape: "unclassified", blockedBy: null };
}

/** One golden-audit row for a slice entry. Offered rows carry the family and
 * the deterministic summary the reasoning model sees; not-offered rows carry
 * the classifier's shape (and handlers, when another parser claims them). */
export function auditRow(entry, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable) {
  const descriptor = parseSelfAbility(entry.item);
  const base = { creature: entry.actor, ability: entry.name };
  if (descriptor) {
    // #1743: a timed self-state describes itself from its reviewed entry.
    const timedEntry = descriptor.family === "timedSelfState" ? timedEntryFor(null, entry.item) : null;
    // #1668: a rage describes itself from its reviewed entry.
    const rageEntry = descriptor.family === "rage" ? rageEntryFor(entry.item) : null;
    return { ...base, family: descriptor.family, summary: describeNpcSelfAbility(descriptor, { ...(timedEntry ? { timedEntry } : {}), ...(rageEntry ? { rageEntry } : {}) }) };
  }
  const { shape, blockedBy, handlers } = classifyRemainder(entry.item, proseEntries, undyingTable, eventTable, triggerTable, nearbyTable, riderTable, drainTable, chooseOneTable, markedTable, checkTable, possessionTable, gatedTable, castTable, grabSaveTable, initiativeActionTable, wordTable, areaDegreeTable, soulTable, ongoingTable, endedByTable, grantTable);
  // #3041, #3045: a row whose text is the reviewed never-offered one says why instead of the generic blocker (a changed text drops the mark).
  const never = shape === "requirementPredicate" || shape === "unmodeledTarget" || shape === "notSelfBuff" ? neverOfferedRecord(entry.actor, entry.name, descriptionHash(entry.item?.system?.description?.value)) : null;
  if (never) return { ...base, family: null, summary: null, shape, blockedBy: never.reason, correctlyNeverOffered: true };
  return { ...base, family: null, summary: null, shape, blockedBy, ...(handlers ? { handlers } : {}) };
}

const sortedObject = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));

/** The golden audit: counts, the ranked remainder grouped by ability name,
 * and the shape -> ticket map. `tickets` is echoed for shapes present.
 * `abilityTickets` (#1584) maps an ability name to a ticket number (overrides
 * the shape ticket for that ability) or `{ neverOffered: reason }` (no
 * ticket, the reason instead); echoed for abilities in the remainder. */
/** #1587: whether an `abilityTickets` value is a valid owner: a ticket
 * number, a non-empty duplicate-free array of ticket numbers, or an object
 * with a string `neverOffered` reason. */
export function isOwned(value) {
  if (typeof value === "number") return true;
  if (Array.isArray(value)) return value.length > 0 && value.every((n) => typeof n === "number") && new Set(value).size === value.length;
  return typeof value?.neverOffered === "string";
}

export function buildAudit(rows, tickets = {}, abilityTickets = {}) {
  const offered = rows.filter((r) => r.family);
  const familyCounts = {};
  for (const r of offered) familyCounts[r.family] = (familyCounts[r.family] ?? 0) + 1;
  const shapeCounts = {};
  const groups = new Map();
  for (const r of rows) {
    if (r.family) continue;
    shapeCounts[r.shape] = (shapeCounts[r.shape] ?? 0) + 1;
    const g = groups.get(r.ability) ?? { ability: r.ability, creatureCount: 0, shape: r.shape, blockedBy: r.blockedBy ?? null };
    g.creatureCount += 1;
    groups.set(r.ability, g);
  }
  const ranked = [...groups.values()]
    .sort((a, b) => b.creatureCount - a.creatureCount || a.ability.localeCompare(b.ability))
    .map((g) => {
      const own = abilityTickets[g.ability];
      if (typeof own === "number") return { ...g, ticket: own };
      if (Array.isArray(own) && isOwned(own)) return { ...g, tickets: [...own].sort((a, b) => a - b) };
      if (typeof own?.neverOffered === "string") return { ...g, neverOffered: own.neverOffered };
      return tickets[g.shape] != null ? { ...g, ticket: tickets[g.shape] } : g;
    });
  return {
    offeredCount: offered.length,
    notOfferedCount: rows.length - offered.length,
    familyCounts: sortedObject(familyCounts),
    shapeCounts: sortedObject(shapeCounts),
    remainder: { ranked },
    shapeTickets: sortedObject(Object.fromEntries(Object.entries(tickets).filter(([shape]) => shape in shapeCounts))),
    abilityTickets: sortedObject(Object.fromEntries(Object.entries(abilityTickets).filter(([ability]) => groups.has(ability)))),
    rows,
  };
}

/** What the ratchet fails on: an offered row that was lost or silently
 * re-meant, and an offered total below the floor. */
export function ratchetViolations(liveRows, goldenRows, floor) {
  const violations = [];
  // A creature can carry two same-named abilities with different text
  // (Orc Commander's Battle Cry), so rows pair by creature+ability+ordinal.
  const keyed = (rows) => {
    const seen = new Map();
    return rows.map((r) => {
      const base = `${r.creature}::${r.ability}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return [`${base}#${n}`, r];
    });
  };
  const live = new Map(keyed(liveRows));
  for (const [key, golden] of keyed(goldenRows)) {
    if (!golden.family) continue;
    const row = live.get(key);
    if (!row?.family) violations.push(`lost: ${golden.creature}: ${golden.ability}`);
    else if (row.summary !== golden.summary) violations.push(`changed: ${golden.creature}: ${golden.ability}`);
  }
  const offeredCount = liveRows.filter((r) => r.family).length;
  if (offeredCount < floor) violations.push(`offered count ${offeredCount} < ${floor}`);
  return violations;
}
