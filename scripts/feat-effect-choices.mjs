import { isResolvableChoices, resolveChoiceSource, sluggify } from "./choice-resolvers.mjs";
import { HUGE_SQUARES } from "./battle-form.mjs";

/**
 * #991: pure helpers for the self-effect feats whose linked effect carries a
 * `ChoiceSet` (Hunt Runelord's school, Intensified Element Stance's element,
 * Divine Weapon's weapon, Unfazed Assessment's bonus) or a `GrantItem` of the
 * Off-Guard condition (Come and Get Me). #914/#946 excluded every such effect
 * because creating it would open a blocking choice dialog on the unattended
 * client. Here the model picks among the LEGAL options and this module bakes
 * the pick into the effect source before creation.
 *
 * The installed pf2e system (ChoiceSetRuleElement#preCreate, 8.5.0) skips its
 * prompt when the rule source already carries a `selection` matching one of
 * its inflated choices (#getPreselection) -- so the pick is written to the
 * rule's own `selection` (and mirrored into `flags.pf2e.rulesSelections`, the
 * system's own record of it). No Foundry API surface: plain data in and out.
 */

/** The real uuid of Come and Get Me's GrantItem -- the only GrantItem this
 * module lets through (spec: "only Off-Guard is audited here").  #2088: the
 * raw pf2e 8.7.2 source writes it name-style (pinned by
 * tests/compendium-uuid-resolve.test.mjs) but the compiled pack a live world
 * serves can carry the document-id form, so both are accepted.  It is only
 * compared with `rule.uuid`, never handed to fromUuid. */
export const OFF_GUARD_UUID = "Compendium.pf2e.conditionitems.Item.Off-Guard";
export const OFF_GUARD_UUID_BY_ID = "Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg";
export const isOffGuardUuid = (uuid) => uuid === OFF_GUARD_UUID || uuid === OFF_GUARD_UUID_BY_ID;

/**
 * The self-effect feats (by ACTION item slug) this module applies with a
 * choice or a granted Off-Guard. Anything not listed keeps #914's exclusion
 * of ChoiceSet/GrantItem effects. Divine Weapon (#1343) carries
 * `requiresDivineSlotCast`: its trigger ("You finish Casting a Spell using one
 * of your divine spell slots on your turn") is the turn state's
 * `divineSlotCastThisTurn`, and buildFeatVocabulary offers it only after one.
 *
 * - `allowDays`: the linked effect's own duration is `days` (Hunt Runelord
 *   "lasts until your next daily preparations"); #914 excludes day/hour
 *   durations otherwise.
 * - `requiresRaging`: a `rage`-trait action ("can be used only while raging").
 * - `requiresDivineSlotCast`: offered only once an AI cast has spent a divine
 *   spell slot this turn (#1343).
 * - `requiresLastActionDivineCast`: #3213, with `requiresDivineSlotCast`: offered only when the turn's most recent action WAS that
 *   cast (`lastAction.divineSlotCast`), Prayer-Touched Weapon's requirement.
 * - `requiresLastActionCast`: #3335, offered only when the turn's most recent action WAS a Cast a Spell (`lastAction.spellCast`, stamped
 *   by agent-feature-state.mjs `markLastActionSpellCast`: `{cantrip: boolean|null, rank: number|null}`, replaced by every later action),
 *   Psi Strikes' and Apparition's Enhancement's requirement; with `nonCantrip: true` only a spell known not to be a cantrip qualifies.
 * - `dealtEnergy`: #3337, with `requiresLastActionCast`: the cast spell must also have been able to deal an energy type (the stamp's `types`;
 *   Energy Ward: "a non-cantrip spell that dealt energy damage").
 * - `choicesFrom: "castRank"` / `"castInstead"`: #3337, ChoiceSets derived from the most recent cast's stamp (cast-derived-choices.mjs): the `rank`
 *   set fixed to the rank cast at (Energy Ward), the damage-type set limited to the spell's own types without force, else force (Bespell Strikes).
 * - `requiresSkillRank`: #3335, `{skill, rank}`: not offered unless the actor's rank in that skill is at least `rank` (Inspiring Recitation).
 * - `equippedOnly`: #3213, an `ownedItems` choice is limited to held or worn weapons.
 * - `note`: appended to the vocabulary summary, naming the trade-off.
 * - `endsWithCombat`: the effect is removed by cleanupAgentSelfEffects at
 *   combat end whatever its duration (Come and Get Me: "until your rage
 *   ends"; the encounter ending ends the rage).
 */
/** #3335: the skills the module's AI rolls in combat (athletics: Trip, Shove, Grapple, Disarm; intimidation: Demoralize; thievery: Sly Disarm;
 * medicine: Battle Medicine; deception and stealth: Feint, Scout's Charge; acrobatics: balancing on uneven ground). */
export const COMBAT_SKILLS = Object.freeze(["acrobatics", "athletics", "deception", "intimidation", "medicine", "stealth", "thievery"]);

export const CHOICE_EFFECT_ALLOWLIST = Object.freeze({
  "hunt-runelord": Object.freeze({
    allowDays: true,
    requiresRaging: false,
    endsWithCombat: false,
    note: "+2 Seek/Demoralize vs creatures serving the school, +1d4 precision Strike damage vs them while frightened",
  }),
  "come-and-get-me": Object.freeze({
    allowDays: false,
    requiresRaging: true,
    endsWithCombat: true,
    note: "downside: you are Off-Guard and damage rolls against you get +2; upside: temp HP when you hit a creature that hit you",
  }),
  "divine-weapon": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresDivineSlotCast: true,
    note: "free action after a divine-slot cast; the chosen weapon deals +1d4 spirit damage until the end of your turn",
  }),
  "intensified-element-stance": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "extra elemental damage to Strikes and damaging spells vs creatures weak to that element",
  }),
  // #3134: Arcane Cascade (Magus stance, 1 action). Its effect's ChoiceSet is the stance's damage type: force ("deal 1 extra force
  // damage"), or after a spell cast this turn "any one damage type that spell could deal" (#3146). `choicesFrom: "lastSpellCast"`:
  // force plus the types of the spell the caster stamped this very round and turn (`restrictChoices`' `ctx.spellTypes`).
  "arcane-cascade": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    choicesFrom: "lastSpellCast",
    note: "melee Strikes gain the arcane trait and 1 extra force damage (more with Weapon Specialization), resistance to spell damage",
  }),
  // #3207, #3208, #3209: stances whose effect's ChoiceSet is filtered by legalChoices (roll-option predicates) and restrictChoices
  // (allowedChoices); no picker, the agent chooses among the legal options. Keyed by the feat's item slug (tests/stance-choice-review.test.mjs).
  "masquerade-of-seasons-stance": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose water, fire, void or cold: resistance max(5, half your level) to damage of that trait, no downside; reenter to change it",
  }),
  "thermal-nimbus": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose cold or fire: you and allies in your kinetic aura gain resistance equal to your level to it; with no kinetic aura it does nothing",
  }),
  // #3205: the pack's three choices are gated by size predicates (tiny; small or medium; `gte self:size 3`), so exactly one is
  // legal for any actor whose numeric size rank is readable; unreadable drops the ChoiceSet.
  "assume-earths-mantle": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose by your starting size (tiny, small or medium, large or larger): exactly one option is legal, set by the size predicates; you become Large with reach +10 (tiny) or +5",
  }),
  // The pack stores Twinned Defense's choice as a NUMBER: 1 = No, 2 = Yes. Twin Parry gives +1 circumstance AC, +2 only with a
  // parry-trait weapon, so 1 is always correct and 2 is never offered.
  "twinned-defense-fighter": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    allowedChoices: Object.freeze([1]), // #3320: the fallback when the actor cannot be read
    choicesFrom: "parryBonus",
    parryFeat: "twinned-defense",
    note: "Twin Parry: +1 circumstance AC while wielding two melee weapons, +2 if either weapon has the parry trait (chosen from the wielded weapons)",
  }),
  "twinned-defense-swashbuckler": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    allowedChoices: Object.freeze([1]), // #3320: the fallback when the actor cannot be read
    choicesFrom: "parryBonus",
    parryFeat: "twinned-defense",
    note: "Twin Parry: +1 circumstance AC while wielding two melee weapons, +2 if either weapon has the parry trait (chosen from the wielded weapons)",
  }),
  // #3210, #3211, #3212: reviewed action feats (docs/superpowers/specs/2026-12-20-action-feat-choice-allowlists-design.md; record in
  // tests/fixtures/stance-choice-review.json). Keys are the feat/action ITEM slugs. Usage limits (frequency, once per rage) stay with the
  // feat-action gating; an entry only admits the choice and `allowedChoices` removes a choice the module cannot verify.
  "animalistic-brutality": Object.freeze({
    allowDays: false,
    requiresRaging: true,
    endsWithCombat: true,
    note: "your bestial-rage unarmed attack gains the chosen trait (backswing, forceful, parry, razing or sweep) until you stop raging",
  }),
  "crash-against-me": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "resistance equal to your level to the chosen physical damage type until your next turn; an attacker it deflects is off-guard with a -2 attack penalty",
  }),
  // Once per day (the feat-action gating); the pack's Dualborn predicate keeps only the heritage's element for a Dualborn actor.
  "elemental-assault": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "once per day: your Strikes deal an extra 1d6 of the chosen element's damage (air electricity, earth bludgeoning, fire, water cold) until the end of your next turn",
  }),
  // The pack stores Extravagant Parry's choice as a NUMBER: 2 = Yes, 1 = No. +2 needs a free hand or a parry weapon, +1 is always correct.
  "extravagant-parry": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    allowedChoices: Object.freeze([1]), // #3320: the fallback when the actor cannot be read
    choicesFrom: "parryBonus",
    parryFeat: "extravagant-parry",
    note: "+1 circumstance bonus to AC until your next turn, +2 with a free hand or a parry weapon (chosen from the live hands and weapons); a miss against you gives panache",
  }),
  "fulminating-shot": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose acid, cold, electricity or fire: your next firearm or crossbow hit this turn deals 1d6 extra damage of that type (more at 12th and 18th level)",
  }),
  // Twin Parry links the SHARED equipment effect "Effect: Parry" (pf2e 8.7.2): ChoiceSet no/yes behind a `weapon-parry` predicate over
  // a base +1 circumstance AC. "no" is the always-correct +1; "yes" (+2) needs a parry-trait weapon. Dueling Parry (#3331) links the same
  // effect and is admitted on "no" too: the feat's own two AdjustModifier rules (slug parry-bonus) raise that +1 to +2 while a hand is free
  // and override it to 0 with none (read live: 2 / 0), the printed text (tests/fixtures/stance-choice-review.json).
  "twin-parry": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    allowedChoices: Object.freeze(["no"]), // #3320: the fallback when the actor cannot be read
    choicesFrom: "parryBonus",
    parryFeat: "twin-parry",
    note: "+1 circumstance bonus to AC until your next turn while you wield two melee weapons, +2 if either has the parry trait (chosen from the wielded weapons)",
  }),
  "dueling-parry": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    allowedChoices: Object.freeze(["no"]),
    note: "+2 circumstance bonus to AC until the start of your next turn while you wield a single one-handed melee weapon and nothing else in your hands (the shared Effect: Parry's +1 is raised to +2 by the feat's own AdjustModifier, and to 0 with no hand free)",
  }),
  // The pack stores Renewed Vigor's choice as a NUMBER, the divisor of the temp HP: 1 = made an attack action this turn, 2 = not.
  // 2 (half level plus Con) is always correct; the effect lasts until the rage ends.
  "renewed-vigor": Object.freeze({
    allowDays: false,
    requiresRaging: true,
    endsWithCombat: true,
    allowedChoices: Object.freeze([2]),
    note: "temporary HP equal to half your level plus Constitution modifier until your rage ends (the larger full-level amount needs an attack action this turn, never chosen)",
  }),
  // #3211: Precious Ammunition's pack ChoiceSet gates adamantine by `gte self:level 14` (testPredicate reads self:level:<n>), so cold iron
  // and silver are legal below 14 and all three from 14; no allowedChoices.
  "precious-ammunition": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose cold iron or silver (adamantine from 14th level): your next arrow or bolt shot before the end of your turn counts as that precious material",
  }),
  // #3315: Invoke Defense / Invoke Movement. `requiresFeatRequirements`: the feat's own Requirements ("You're under the effects of Enter
  // Spirit Trance", the reviewed hasEffect predicate) must hold, at offer time and again at execution; the choices are the feat text's
  // (resist bludgeoning, piercing or slashing; burrow, climb, fly or swim), unrestricted. The speed itself is the pack's own rule element.
  "invoke-defense": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresFeatRequirements: true,
    note: "while in your spirit trance: resistance equal to half your level to the chosen physical damage type (bludgeoning, piercing or slashing); choosing again swaps it",
  }),
  "invoke-movement": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresFeatRequirements: true,
    note: "while in your spirit trance: a Speed in the chosen movement type (burrow, climb, fly or swim) equal to your base Speed, half of it for burrow; choosing again swaps it",
  }),
  // #3317: Null Field. Requirements (overflowing, an energy hit in the last minute) are checked like Invoke Defense's; `choicesFrom:
  // "recentEnergyDamage"` keeps only the energy types recorded within the last minute (`restrictChoices`' `ctx.takenTypes`).
  "null-field": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresFeatRequirements: true,
    choicesFrom: "recentEnergyDamage",
    note: "resistance equal to half your level to one energy type you took damage from within the last minute, for 1 minute",
  }),
  // #3316: the battle-form feats. The pf2e effect does the form; `noOtherBattleForm`: not offered (nor run) while a battle form is
  // active (battle-form.mjs); `needsSquares`: Worm Form's Huge 3x3 block must fit at the token (its text: "must have enough space to
  // expand into or the ability is lost"). Choices are the feat texts' (claw/jaws; purple-worm/hybrid), unrestricted. Worm Form has no
  // duration ("You can Dismiss the form") and the AI never Dismisses, so it ends with the combat (own call, flagged in the PR).
  "spirit-guide-form": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    noOtherBattleForm: true,
    note: "1 minute, once per day: incorporeal, resistance 10 to all damage, darkvision, and your only Strike is the chosen claws or jaws (+29); you cannot use the archetype's other actions meanwhile",
  }),
  "worm-form": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    noOtherBattleForm: true,
    needsSquares: HUGE_SQUARES,
    note: "Huge battle form with 40 temporary HP, AC 20 + level and only the form's Strikes: purple worm (reach 15, burrow and swim) or hybrid (reach 10, keeps spellcasting without somatic or material components); needs a free 3x3 space",
  }),
  "turn-aside-ambient-magic": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "choose acid, cold, electricity, fire or sonic: resistance equal to half your level to it until the start of your next turn",
  }),
  // #3213: owned-item choices (the pick is one of the actor's own weapons, an item id, so `allowedChoices` cannot apply). Keyed by the
  // feat/action ITEM slug; record in tests/fixtures/stance-choice-review.json. `equippedOnly` keeps only held or worn weapons.
  "ghost-strike": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    oncePerDay: true, // #4034: the pack item has no system.frequency; the use is recorded on the item's own day frequency (frequency-refill.mjs dailyUseRecordUpdate), which rest restores
    note: "the chosen melee weapon gains the ghost touch rune for 10 minutes (once per day, recorded on the feat's own frequency and restored by rest; the level-10 second weapon is not modelled), useful against incorporeal creatures",
  }),
  "prayer-touched-weapon": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresDivineSlotCast: true,
    requiresLastActionDivineCast: true,
    equippedOnly: true,
    note: "free action, once per turn, only right after a non-cantrip divine spell slot cast: the wielded weapon deals an extra 1d6 vitality damage until the end of your turn (harms only undead and creatures with void healing)",
  }),
  "tail-toxin": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    equippedOnly: true,
    note: "once per day: the wielded piercing or slashing weapon's hits deal persistent poison damage equal to your level until the end of your next turn",
  }),
  "starlit-transformation": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    note: "the chosen weapon gets a +1 status bonus to damage for 10 minutes (once per hour); the starlight bolt Strike option stays a toggle that is off by default",
  }),
  // #3360: add up to two traits to a held melee weapon. The pack does not stop a trait the weapon already has; the text does, so
  // `dropWeaponTraits` filters the trait lists per chosen weapon (legalChoices). The ending (first damaging hit, unwield, one weapon at a
  // time) is scripts/inventive-offensive.mjs; combat end is `endsWithCombat`.
  "inventive-offensive": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    dropWeaponTraits: true,
    // #3611: the AI's offer must stay under CHOICE_ENTRIES_PER_FEAT_CAP. Only one weapon is modified at a time, so the weapon set collapses to the
    // held melee weapon with the highest average Strike damage (`weaponPick`); `nonlethal` is not offered (a specifier call); at legendary Crafting
    // the unordered trait pairs are ranked by `traitPreference` and the first eight are offered. A player's own choice is untouched.
    weaponPick: "primary",
    traitPreference: Object.freeze(["deadly-d6", "trip", "disarm", "shove", "versatile-b", "versatile-p", "versatile-s"]),
    allowedChoices: Object.freeze({
      inventiveOffensiveFirstTrait: Object.freeze(["deadly-d6", "disarm", "shove", "trip", "versatile-b", "versatile-p", "versatile-s"]),
      inventiveOffensiveSecondTrait: Object.freeze(["deadly-d6", "disarm", "shove", "trip", "versatile-b", "versatile-p", "versatile-s"]),
    }),
    note: "add up to two traits (two only at legendary Crafting) to a held melee weapon until it deals damage, you stop wielding it or the encounter ends; one weapon at a time",
  }),
  // #3335: the one-unresolvable-ChoiceSet group (docs/superpowers/specs/2026-12-26-unresolvable-choice-set-feats-design.md; record in
  // tests/fixtures/stance-choice-review.json, group "unresolvable-choice-set"). The skill sets are the skills the AI rolls in combat
  // (COMBAT_SKILLS). The `attacks` choices are the Strike's SLUG (pf2e's own value); `weaponPick: "primary"` keeps the wielded Strike that
  // hits hardest. Inspiring Recitation's Sustain and Unleash Psyche (Psi Strikes) are not modelled (named limits in the rows).
  "inspiring-recitation": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresSkillRank: Object.freeze({ skill: "performance", rank: 1 }),
    allowedChoices: Object.freeze({ skill: COMBAT_SKILLS }),
    note: "once per hour: a status bonus to one combat skill equal to your Performance proficiency rank (+1 trained to +4 legendary) until the start of your next turn (Sustaining it for up to 1 minute is not modelled)",
  }),
  "memory-of-skill": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    choicesFrom: "skillGain",
    allowedChoices: Object.freeze({ skill: COMBAT_SKILLS }),
    note: "once per day: one combat skill (not above expert) is one proficiency rank higher for 1 minute; the combat skill with the biggest modifier gain is chosen",
  }),
  "psi-strikes": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresLastActionCast: true,
    weaponPick: "primary",
    note: "free action, once per turn, only right after Casting a Spell: your wielded Strike that hits hardest deals an extra 1d6 force damage until the end of your turn (Unleash Psyche is not modelled)",
  }),
  "heralds-weapon": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    weaponPick: "primary",
    note: "once per hour: your wielded Strike that hits hardest deals spirit damage instead of its regular damage, gains the sanctified trait and deals an extra 2d4 spirit damage for 1 minute",
  }),
  "apparitions-enhancement": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    requiresLastActionCast: true,
    nonCantrip: true,
    weaponPick: "primary",
    note: "free action, once per turn, only right after casting a non-cantrip spell: your wielded Strike that hits hardest deals an extra 1d6 spirit damage and gains the divine trait until the end of your turn",
  }),
  // #3337: the cast-derived feats (docs/superpowers/specs/2026-12-26-cast-spell-derived-choices-design.md; record in tests/fixtures/stance-choice-review.json,
  // group "cast-spell-derived"). Energy Ward (sorcerer 6): the type is a free pick among the eight (the text lists all eight), the `rank` set is fixed to the
  // stamp's rank (`choicesFrom: "castRank"`), so the resistance is 4 + that rank. Bespell Strikes: the primary Strike and the spell's own damage type instead
  // of force (`choicesFrom: "castInstead"`). Both are "once per turn" (pf2e refills a per-turn frequency itself) and free, offered only straight after a
  // non-cantrip cast (`requiresLastActionCast` + `nonCantrip`, #3335), Energy Ward only if the spell could deal an energy type.
  "energy-ward": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    choicesFrom: "castRank",
    requiresLastActionCast: true,
    nonCantrip: true,
    dealtEnergy: true,
    note: "free action, once per turn, only right after casting a non-cantrip spell that could deal energy damage: resistance to one energy type of your choice equal to 4 + that spell's rank until the start of your next turn",
  }),
  "bespell-strikes": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: false,
    choicesFrom: "castInstead",
    requiresLastActionCast: true,
    nonCantrip: true,
    weaponPick: "primary",
    note: "free action, once per turn, only right after casting a non-cantrip spell: your wielded Strike that hits hardest deals an extra 1d6 damage of the spell's own damage type instead of force (force when the spell dealt no other type) and gains your tradition's trait until the end of your turn",
  }),
  // #3334: the several-free-picks feats (docs/superpowers/specs/2026-12-26-multi-pick-choice-feats-design.md; record in
  // tests/fixtures/stance-choice-review.json, group "multi-pick"). Mineral Deposits' effect is unlimited in the pack and the text says "until
  // the end of your turn": `until: "endOfTurn"` gives the created copy pf2e's own end-of-turn duration (agentSelfEffectSource, #2833).
  // `choicesFrom: "ownedUnarmed"` keeps only the claw, jaws or tail the actor owns (multi-pick-choices.mjs).
  "mineral-deposits": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    until: "endOfTurn",
    choicesFrom: "ownedUnarmed",
    note: "choose cold iron or silver (adamantine from 17th level) and one of your claw, jaws or tail unarmed attacks: its Strikes count as that metal until the end of your turn (once per hour)",
  }),
  // Mutate Weapon needs no restriction code: the pack's target choices are predicated on `living-weapon:<attack>`, so only the Living Weapon attacks the actor has are legal.
  "mutate-weapon": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    note: "choose one of your Living Weapon attacks: its damage die goes up one step until the end of your turn, and either it gains reach 10 feet or you gain a +1 status bonus to attack rolls with it",
  }),
  // The pack's `value` set is the divisor (2 dry, 1 wet); `waterDivisor` picks it from the live facts, and `allowedChoices` is the dry fallback.
  "shielding-wave": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    choicesFrom: "waterDivisor",
    allowedChoices: Object.freeze({ value: Object.freeze([2]) }),
    note: "choose acid or fire: until the start of your next turn, the first damage of that type you take gives resistance of half your level (your level while submerged in water or after a water-trait spell or action this turn)",
  }),
  // Exploding Bullet reloads the firearm as part of the action: `reloadsFirearm` names the ChoiceSet flag holding the weapon id (combat-leaves-2.mjs).
  "exploding-bullet": Object.freeze({
    allowDays: false,
    requiresRaging: false,
    endsWithCombat: true,
    choicesFrom: "unloadedFirearm",
    reloadsFirearm: "explodingBulletWeapon",
    note: "needs a wielded unloaded firearm that reloads in one action: reloads it with a fire or sonic arcane round whose Strike gains the arcane and energy traits and scatter 5 feet (or +1 splash) until the end of your next turn",
  }),
});

/**
 * #3134: a reviewed entry's `allowedChoices` narrows its ChoiceSet options (the AI never picks the rest); none means all legal options.
 * #3214: `allowedChoices` is an array (the one ChoiceSet of a single-set effect) or an object keyed by the rule's flag (per set;
 * a set it does not name stays fully legal). `ctx` is `{flag, setCount}` of the set being restricted; an array on an effect with
 * several sets cannot say which set it means, so nothing is offered. Without `ctx` an array applies as before.
 * #3146: `choicesFrom: "lastSpellCast"` keeps force and each of `ctx.spellTypes` (the types of the spell the actor cast this turn) that is
 * an option of the set; with several sets, or no types, only force.
 */
export const restrictChoices = (options, config, ctx = null) => {
  // #3317: `choicesFrom: "recentEnergyDamage"` keeps the options that are energy types in `ctx.takenTypes` (none recorded: nothing).
  if (config?.choicesFrom === "recentEnergyDamage") {
    if (ctx && ctx.setCount > 1) return [];
    const types = Array.isArray(ctx?.takenTypes) ? ctx.takenTypes : [];
    return options.filter((o) => types.includes(o.value));
  }
  // #3320: `choicesFrom: "parryBonus"` keeps the one option for the +2 (`ctx.parryBonus` 2: the number 2 or "yes") or the +1
  // (the number 1 or "no") that the options carry; no computed bonus falls back to `allowedChoices` (+1).
  if (config?.choicesFrom === "parryBonus" && (ctx?.parryBonus === 1 || ctx?.parryBonus === 2)) {
    if (ctx.setCount > 1) return [];
    const wanted = ctx.parryBonus === 2 ? [2, "yes"] : [1, "no"];
    return options.filter((o) => wanted.includes(o.value));
  }
  // #3334: per-flag live narrowing (the other sets of the effect fall through to `allowedChoices`). Without the computed fact nothing is offered
  // for the owned-attack and firearm sets; the water divisor falls back to the entry's dry `allowedChoices`.
  if (config?.choicesFrom === "ownedUnarmed" && ctx?.flag === "attack") return options.filter((o) => (ctx.ownedAttacks ?? []).includes(o.value));
  // #3335: Memory of Skill keeps the one allowed skill with the biggest modifier gain (`ctx.skillGains`: slug -> {gain, mod}); no computed gain, nothing.
  if (config?.choicesFrom === "skillGain" && ctx?.flag === "skill") {
    const gains = ctx.skillGains ?? {};
    const allowed = config.allowedChoices?.skill ?? [];
    const ranked = options.filter((o) => allowed.includes(o.value) && gains[o.value]).sort((a, b) => gains[b.value].gain - gains[a.value].gain || gains[b.value].mod - gains[a.value].mod || allowed.indexOf(a.value) - allowed.indexOf(b.value));
    return ranked.slice(0, 1);
  }
  if (config?.choicesFrom === "unloadedFirearm" && ctx?.flag === config.reloadsFirearm) return options.filter((o) => (ctx.reloadableFirearms ?? []).includes(o.value));
  if (config?.choicesFrom === "waterDivisor" && ctx?.flag === "value" && (ctx.waterDivisor === 1 || ctx.waterDivisor === 2)) return options.filter((o) => o.value === ctx.waterDivisor);
  // #3337: `choicesFrom: "castRank"` fixes the `rank` set to `ctx.castRank` (the stamp's rank; none, nothing); every other set (the energy type) stays fully legal.
  if (config?.choicesFrom === "castRank") return ctx?.flag === "rank" ? options.filter((o) => o.value === ctx.castRank) : options;
  // #3337: `choicesFrom: "castInstead"` limits the damage-type set to `ctx.insteadTypes` (the spell's types without force, else force; none, nothing).
  if (config?.choicesFrom === "castInstead" && ctx?.flag === "bespellStrikesDamage") {
    const types = Array.isArray(ctx.insteadTypes) ? ctx.insteadTypes : [];
    return options.filter((o) => types.includes(o.value));
  }
  if (config?.choicesFrom === "lastSpellCast") {
    if (ctx && ctx.setCount > 1) return [];
    const types = Array.isArray(ctx?.spellTypes) ? ctx.spellTypes : [];
    const kept = options.filter((o) => o.value === "force" || (o.value !== "weapon-damage" && types.includes(o.value))); // weapon damage is no damage type a spell deals
    return [...kept.filter((o) => o.value === "force"), ...kept.filter((o) => o.value !== "force")];
  }
  const allowed = config?.allowedChoices;
  if (Array.isArray(allowed)) return ctx && ctx.setCount > 1 ? [] : options.filter((o) => allowed.includes(o.value));
  if (allowed && typeof allowed === "object") {
    const own = typeof ctx?.flag === "string" ? allowed[ctx.flag] : undefined;
    return Array.isArray(own) ? options.filter((o) => own.includes(o.value)) : options;
  }
  return options;
};

/** Most entries one feat contributes to the vocabulary. */
export const CHOICE_ENTRIES_PER_FEAT_CAP = 8;

/** #3348: the module-owned marker `actorRollOptions` adds for an actor type with no skill ranks (npc, hazard). Never written to an actor. */
export const NO_SKILL_RANKS_OPTION = "pf2e-dungeon-crawl:no-skill-ranks";
const NO_SKILL_RANK_TYPES = Object.freeze(["npc", "hazard"]);
/** Comparisons that read a null (unproven) value so far; `not`/`nor` compare it before and after their argument. */
let nullComparisons = 0;

const NUMERIC_COMPARISONS = Object.freeze({
  gte: (a, b) => a >= b,
  gt: (a, b) => a > b,
  lte: (a, b) => a <= b,
  lt: (a, b) => a < b,
});

/**
 * The numeric atoms a comparison predicate (`{gte: [atom, n]}`) may read, each with its own reader over the actor's roll options.
 * Any other atom is uninterpretable and throws. A reader throws when the option is not readable, so the ChoiceSet is dropped
 * rather than offered whole.
 *
 * - `self:size` (#3205): the size rank (tiny 0, small 1, medium 2, large 3). Live (v0.134.424) getRollOptions() exposes
 *   `self:size:<n>` beside the named `self:size:<name>`; actor.size and system.traits.size.value are string slugs, so the rank is
 *   not read from them. Huge (4) and gargantuan (5) were not read live; any digit rank is parsed.
 * - `self:level` (#3211): the actor level, from `self:level:<n>`. Live getRollOptions() exposes it (read live for levels 1, 2, 3, 8
 *   and 11); levels 13 and 14 (Precious Ammunition's adamantine gate) were NOT read live (unverified, same pattern; any digit
 *   level is parsed).
 * - `skill:<slug>:rank` (#3214): the skill's proficiency rank 0-4, from `skill:<slug>:rank:<n>`. Live (v0.134.428) a CHARACTER's
 *   getRollOptions() exposes it (read live for crafting rank 1 and medicine rank 2); an NPC's skills have `rank: null` and its
 *   getRollOptions() has NO `skill:*` option. #3348: an NPC's (or hazard's) rank is UNPROVEN, never 0 and never derived from modifier or
 *   level: `actorRollOptions` adds NO_SKILL_RANKS_OPTION for such an actor, the reader returns null, and a comparison against null is
 *   false for every operator. A `not`/`nor` over a null comparison throws (see testPredicate), so a negated rank test is never true by
 *   default. A CHARACTER whose rank option is unreadable still throws and the ChoiceSet is dropped.
 */
const numericOptionReader = (atom, what, nullWhenMarked = false) => (options) => {
  if (nullWhenMarked && options.has(NO_SKILL_RANKS_OPTION)) return null;
  const re = new RegExp(`^${atom}:(\\d+)$`);
  for (const o of options) {
    const m = re.exec(o);
    if (m) return Number(m[1]);
  }
  throw new Error(`actor ${what} unreadable`);
};
/**
 * #3360: `item:hands-held` (Inventive Offensive: the chosen weapon must be held). pf2e emits `item:hands-held:<n>` in an item's roll options only
 * when `handsHeld > 0` (`handsHeld = carryType === "held" ? equipped.handsHeld ?? 1 : 0`), so a missing option means 0 as long as the options are the
 * item's own (they hold some `item:*` option); a set with no `item:*` option at all (an actor's options) is unreadable and throws, dropping the ChoiceSet.
 */
const handsHeldReader = (options) => {
  let sawItemOption = false;
  for (const o of options) {
    const m = /^item:hands-held:(\d+)$/.exec(o);
    if (m) return Number(m[1]);
    if (typeof o === "string" && o.startsWith("item:")) sawItemOption = true;
  }
  if (sawItemOption) return 0;
  throw new Error("item hands held unreadable");
};
const COMPARABLE_ATOMS = Object.freeze({
  "self:size": numericOptionReader("self:size", "size rank"),
  "self:level": numericOptionReader("self:level", "level"),
  "item:hands-held": handsHeldReader,
});
const SKILL_RANK_ATOM = /^skill:([a-z][a-z0-9]*(?:-[a-z0-9]+)*):rank$/;
/** The reader for a comparable atom, or null: a row of COMPARABLE_ATOMS, or (#3214) a skill rank atom over a plain skill slug. */
const comparableReader = (atom) => {
  if (typeof atom !== "string") return null;
  if (Object.hasOwn(COMPARABLE_ATOMS, atom)) return COMPARABLE_ATOMS[atom];
  const m = SKILL_RANK_ATOM.exec(atom);
  return m ? numericOptionReader(atom, `${m[1]} skill rank`, true) : null;
};

/**
 * #3364: every comparison atom (the first argument of `gte`/`gt`/`lte`/`lt`) in a predicate that no reader exists for, in walk order.
 * `testPredicate` throws on such an atom, so a ChoiceSet carrying one is dropped. A `{choice|value}` placeholder is replaced by a plain
 * slug first, as `substituteChoiceValue` does at resolve time (Memory of Skill's `skill:{choice|value}:rank`). Roll-option strings never count.
 */
export function unreadableAtoms(predicate) {
  const out = [];
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    for (const [op, arg] of Object.entries(node)) {
      if (op === "and" || op === "or" || op === "nor") walk(arg);
      else if (op === "not") walk(arg);
      else if (Object.hasOwn(NUMERIC_COMPARISONS, op) && Array.isArray(arg)) {
        const atom = arg[0];
        const probe = typeof atom === "string" ? atom.replaceAll("{choice|value}", "placeholder") : atom;
        if (!comparableReader(probe)) out.push(atom);
      }
    }
  };
  walk(predicate);
  return out;
}

/**
 * Evaluates a PF2e predicate (the subset ChoiceSet choices use: roll-option
 * strings, `and`/`or`/`not`/`nor`) against a set of roll options. Throws on
 * any other shape so the caller treats the ChoiceSet as uninterpretable.
 */
export function testPredicate(predicate, options) {
  if (predicate === undefined || predicate === null) return true;
  if (typeof predicate === "string") return predicate.startsWith("not:") ? !options.has(predicate.slice(4)) : options.has(predicate);
  if (Array.isArray(predicate)) return predicate.every((p) => testPredicate(p, options));
  if (typeof predicate === "object") {
    const keys = Object.keys(predicate);
    if (keys.length !== 1) throw new Error("unsupported predicate");
    const [op] = keys;
    const arg = predicate[op];
    if (op === "and") return arg.every((p) => testPredicate(p, options));
    if (op === "or") return arg.some((p) => testPredicate(p, options));
    if (op === "nor" || op === "not") {
      // #3348: a negation over an unproven (null) comparison would read true by default; refuse instead.
      const before = nullComparisons;
      const inner = op === "nor" ? arg.some((p) => testPredicate(p, options)) : testPredicate(arg, options);
      if (nullComparisons !== before) throw new Error("negated unproven skill rank");
      return !inner;
    }
    const compare = NUMERIC_COMPARISONS[op];
    const read = Array.isArray(arg) ? comparableReader(arg[0]) : null;
    if (compare && read && arg.length === 2 && typeof arg[1] === "number") {
      const value = read(options);
      if (value === null) {
        nullComparisons += 1;
        return false;
      }
      return compare(value, arg[1]);
    }
  }
  throw new Error("unsupported predicate");
}

/** Whether a ChoiceSet rule's shape is one `legalChoices` can resolve:
 * a static array of `{value}` choices, the `ownedItems` + `types` form, or (#3214) one entry of the closed resolver table
 * (`config` skills/ranks/energyDamageTypes, `attacks: true`; see choice-resolvers.mjs). */
export function isInterpretableChoiceSet(rule) {
  const choices = rule?.choices;
  if (typeof choices === "string") return isResolvableChoices(choices); // #3337: `choices: "damageTypes"` (Bespell Strikes)
  if (Array.isArray(choices)) {
    return choices.length > 0 && choices.every((c) => c && typeof c === "object" && (typeof c.value === "string" || typeof c.value === "number"));
  }
  if (choices && typeof choices === "object") {
    if (choices.ownedItems === true) return Array.isArray(choices.types) && choices.types.length > 0;
    return isResolvableChoices(choices);
  }
  return false;
}

function actorRollOptions(actor) {
  try {
    const set = new Set(actor?.getRollOptions?.() ?? []);
    if (NO_SKILL_RANK_TYPES.includes(actor?.type)) set.add(NO_SKILL_RANKS_OPTION);
    return set;
  } catch {
    return new Set();
  }
}

/**
 * The legal options of every `ChoiceSet` on `effectSource`, as
 * `[{ruleIndex, flag, options: [{value, label}]}]` (`[]` when the effect has
 * none), or `null` when any ChoiceSet can't be interpreted -- the effect then
 * stays excluded. Static choices are filtered by each choice's own
 * `predicate` against the actor's roll options (Intensified Element Stance
 * offers only the elements the actor prepared); `ownedItems` choices are the
 * actor's own items of the listed types matching the rule's predicate
 * (Divine Weapon: equipped weapons, non-unarmed, value = item id -- the
 * system's own #choicesFromOwnedItems). A rule-level predicate that fails
 * means the system would ignore that ChoiceSet, so it is skipped.
 * `localize` turns i18n label keys into display text. #3213: an allow-list
 * entry (`config`) with `equippedOnly` keeps only `ownedItems` options that
 * are held or worn (`isEquippedItem`, the rule `item:equipped` uses).
 * #3214: `priorPicks` (`[{ruleIndex, value}]`) are earlier picks of the SAME effect; each one's rule `rollOption` (`<rollOption>:<value>`,
 * what the system sets when a ChoiceSet resolves) joins the roll options, so a later set's predicates (Inventive Offensive's second
 * trait may not repeat the first) see them.
 */
export function legalChoices(effectSource, actor, localize = (s) => s, config = null, priorPicks = []) {
  const rules = effectSource?.system?.rules ?? [];
  const result = [];
  try {
    const rollOptions = actorRollOptions(actor);
    for (const pick of priorPicks ?? []) {
      const ro = rules[pick?.ruleIndex]?.rollOption;
      if (typeof ro === "string" && ro) rollOptions.add(`${ro}:${pick.value}`);
    }
    rules.forEach((rule, ruleIndex) => {
      if (rule?.key !== "ChoiceSet") return;
      if (!isInterpretableChoiceSet(rule)) throw new Error("uninterpretable ChoiceSet");
      if (rule.predicate && !testPredicate(rule.predicate, rollOptions)) return;
      let options;
      if (Array.isArray(rule.choices)) {
        options = rule.choices
          .filter((c) => testPredicate(c.predicate, rollOptions))
          .map((c) => ({ value: c.value, label: localize(String(c.label ?? c.value)) }));
        if (config?.dropWeaponTraits === true) {
          // #3360: the chosen weapon is an earlier pick of an `ownedItems` set; its own traits are not offered again.
          const pick = (priorPicks ?? []).find((p) => rules[p?.ruleIndex]?.choices?.ownedItems === true);
          const weapon = pick ? Array.from(actor?.items ?? []).find((i) => i?.id === pick.value) : null;
          const have = new Set((weapon?.system?.traits?.value ?? []).map(traitFamily));
          if (have.size) options = options.filter((o) => !have.has(traitFamily(o.value)));
        }
      } else if (rule.choices.ownedItems !== true) {
        // #3214: the closed resolver table. A choice's own predicate, else the set's, with `{choice|value}` replaced by that choice's
        // value; the value is the system's own config key or Strike slug and must be a plain slug to substitute at all.
        const source = resolveChoiceSource(rule.choices, actor, localize);
        if (source === null) throw new Error("unresolvable ChoiceSet source");
        options = source
          .filter((o) => testPredicate(substituteChoiceValue(rule.choices.predicate ?? [], o.value), new Set([...rollOptions, ...(o.itemOptions ?? [])])))
          .map(({ value, label }) => ({ value, label }));
      } else {
        const predicate = rule.choices.predicate ?? [];
        options = Array.from(actor?.items ?? [])
          .filter((item) => rule.choices.types.includes(item?.type))
          .filter((item) => !(item.type === "weapon" && (item.system?.category ?? item.category) === "unarmed"))
          .filter((item) => config?.equippedOnly !== true || isEquippedItem(item))
          .filter((item) => {
            const itemOptions = new Set([...rollOptions, ...(item.getRollOptions?.("item") ?? itemRollOptions(item))]);
            return testPredicate(predicate, itemOptions);
          })
          .map((item) => ({ value: item.id, label: item.name ?? item.id }));
      }
      result.push({ ruleIndex, flag: rule.flag ?? rule.rollOption ?? null, options });
    });
  } catch {
    return null;
  }
  return result;
}

const SLUG_VALUE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** #3214: a predicate with every `{choice|value}` replaced by `value`. Throws unless `value` is a plain slug, so a key from the
 * resolver's list cannot carry a path or operator into a predicate atom. A predicate without the placeholder is returned as is. */
function substituteChoiceValue(predicate, value) {
  const walk = (node) => {
    if (typeof node === "string") return node.includes("{choice|value}") ? node.replaceAll("{choice|value}", String(value)) : node;
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    return node;
  };
  if (!JSON.stringify(predicate ?? null).includes("{choice|value}")) return predicate;
  if (typeof value !== "string" || !SLUG_VALUE.test(value)) throw new Error("choice value is not a plain slug");
  return walk(predicate);
}

/** #3360: a trait's family for "cannot add a trait the weapon already has": only `deadly-*` and `fatal-*` collapse (any die size), every other trait stands alone. */
export function traitFamily(trait) {
  const m = /^(deadly|fatal)-/.exec(String(trait ?? ""));
  return m ? m[1] : String(trait ?? "");
}

/** #3213: whether an item counts as equipped: `system.equipped.value` true, or `carryType` held or worn (live shape: carryType a
 * string, value a boolean; pack items may carry neither). The one rule behind both `item:equipped` and `equippedOnly`. */
function isEquippedItem(item) {
  const carry = item?.system?.equipped?.carryType;
  return item?.system?.equipped?.value === true || carry === "held" || carry === "worn";
}

/** Minimal `item:*` roll options for an item that can't produce its own
 * (`item:equipped` is the one Divine Weapon's predicate reads). */
function itemRollOptions(item) {
  const options = isEquippedItem(item) ? ["item:equipped"] : [];
  if (item?.type === "weapon" && !item?.system?.range) options.push("item:melee"); // #3360: a weapon with no range is melee (the compendium shape has no getRollOptions)
  const equipped = item?.system?.equipped;
  if (equipped?.carryType === "held") {
    const hands = Number(equipped.handsHeld ?? 1); // pf2e: handsHeld = carryType === "held" ? equipped.handsHeld ?? 1 : 0
    if (hands > 0) options.push(`item:hands-held:${hands}`);
  }
  return options;
}

/** pf2e's `sluggify(text, {camel: "dromedary"})` for a slug or name: `effect-tail-toxin` -> `effectTailToxin`. */
function camelSlug(text) {
  const words = String(text ?? "").split(/[^A-Za-z0-9]+/).filter(Boolean);
  return words.map((w, i) => (i === 0 ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase())).join("");
}

/**
 * The deterministic safety check for an allowlisted choice/grant effect's
 * own rules and duration: it must have rules, every ChoiceSet must be an
 * interpretable shape, the only GrantItem allowed is Off-Guard, and an
 * hours/days duration is excluded unless `allowDays` (days only -- hours
 * never). True means unsafe.
 */
export function isUnsafeChoiceEffect(rules, duration, { allowDays = false } = {}) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  if (duration?.unit === "hours") return true;
  if (duration?.unit === "days" && !allowDays) return true;
  return rules.some((r) => {
    if (r?.key === "ChoiceSet") return !isInterpretableChoiceSet(r);
    if (r?.key === "GrantItem") return !isOffGuardUuid(r.uuid);
    return false;
  });
}

/**
 * Returns a copy of `effectSource` whose ChoiceSet rule at `ruleIndex` has
 * `selection` set to `value` (mirrored into `flags.pf2e.rulesSelections`
 * under the rule's flag), so the system never prompts. #3213: a ChoiceSet with no
 * string `flag` is mirrored under the system's own default, the camel-cased
 * rule slug, else effect slug (`system.slug`, `slug`), else name, which is what
 * the effect's `{item|flags.system.rulesSelections.<flag>}` selectors read.
 * `null` when the rule isn't a ChoiceSet. Never mutates `effectSource`.
 * Callers validate `value` against `legalChoices` first.
 */
export function selectChoice(effectSource, ruleIndex, value) {
  const rules = (effectSource?.system?.rules ?? []).map((r) => ({ ...r }));
  if (rules[ruleIndex]?.key !== "ChoiceSet") return null;
  rules[ruleIndex].selection = value;
  const own = rules[ruleIndex].flag;
  const flag = typeof own === "string" && own.length > 0 ? own : camelSlug(rules[ruleIndex].slug ?? effectSource.system?.slug ?? effectSource.slug ?? effectSource.name);
  const flags = effectSource.flags ?? {};
  const next = { ...effectSource, system: { ...effectSource.system, rules } };
  if (flag) {
    next.flags = { ...flags, pf2e: { ...flags.pf2e, rulesSelections: { ...flags.pf2e?.rulesSelections, [flag]: value } } };
  }
  return next;
}

/**
 * Bakes `choice` into `effectSource` after checking it against the CURRENT legal options for `actor` (a stale or forged pick returns
 * `null`). `choice` is `{ruleIndex, value}` for an effect with one legal ChoiceSet, or (#3214) `{picks: [{ruleIndex, value}, ...]}`:
 * one pick per legal ChoiceSet, in rule order, each checked against its own set's options (after the earlier picks' roll options and
 * the entry's per-flag `allowedChoices`). With no `choice`, returns the source unchanged only when the effect has no ChoiceSet that
 * would raise a dialog (`legalChoices` is `[]`); otherwise `null`.
 */
export function applyChoice(effectSource, actor, choice, localize, config = null, restrictCtx = {}) {
  const legal = legalChoices(effectSource, actor, localize, config);
  if (legal === null) return null;
  if (!choice) return legal.length === 0 ? effectSource : null;
  if (Array.isArray(choice.picks)) return applyPicks(effectSource, actor, choice.picks, localize, config, legal, restrictCtx);
  if (legal.length !== 1) return null;
  const [set] = legal;
  if (set.ruleIndex !== choice.ruleIndex || !restrictChoices(set.options, config, { ...restrictCtx, flag: set.flag, setCount: 1 }).some((o) => o.value === choice.value)) return null;
  return selectChoice(effectSource, choice.ruleIndex, choice.value);
}

function applyPicks(effectSource, actor, picks, localize, config, legal, restrictCtx = {}) {
  if (picks.length === 0 || picks.length !== legal.length) return null;
  let source = effectSource;
  const taken = [];
  for (let i = 0; i < picks.length; i += 1) {
    const pick = picks[i];
    const view = i === 0 ? legal : legalChoices(effectSource, actor, localize, config, taken);
    if (view === null || view.length !== legal.length) return null;
    const set = view[i];
    if (!pick || typeof pick !== "object" || set.ruleIndex !== legal[i].ruleIndex || pick.ruleIndex !== set.ruleIndex) return null;
    if (!restrictChoices(set.options, config, { ...restrictCtx, flag: set.flag, setCount: legal.length }).some((o) => o.value === pick.value)) return null;
    source = selectChoice(source, pick.ruleIndex, pick.value);
    if (!source) return null;
    taken.push({ ruleIndex: pick.ruleIndex, value: pick.value });
  }
  return source;
}

/**
 * #3214: every surviving combination of an effect's ChoiceSets, `[{picks: [{ruleIndex, value, label}, ...]}]` in set order: the product
 * of each set's options after `restrictChoices`. `refine(picksSoFar)` (optional) re-reads the legal sets once earlier picks are known
 * (pass `(picks) => legalChoices(source, actor, localize, config, picks)`), so a later set's own predicates apply; a refinement that
 * changes the number of sets drops that branch. Empty when any set has no option.
 */
export function choiceCombinations(legal, config, refine = null, { actor = null, ctx = null } = {}) {
  const setCount = legal?.length ?? 0;
  if (!setCount) return [];
  const walk = (view, i, picks) => {
    if (i === setCount) return [{ picks }];
    const set = view[i];
    let options = restrictChoices(set.options, config, { ...ctx, flag: set.flag, setCount }); // #3334: ctx carries the live facts of `choicesFrom`
    // #3611: one weapon is modified at a time; the AI offers only the held melee weapon that hits hardest.
    if (i === 0) options = applyWeaponPick(options, config, actor);
    // #3611: two trait sets (legendary Crafting): the best `CHOICE_ENTRIES_PER_FEAT_CAP` unordered pairs by the reviewed preference.
    if (i === 1 && setCount === 3 && Array.isArray(config?.traitPreference)) return walkRankedPairs(view, picks, options);
    return options.flatMap((o) => {
      const next = [...picks, { ruleIndex: set.ruleIndex, value: o.value, label: o.label }];
      const nextView = refine && i + 1 < setCount ? refine(next) : view;
      return nextView && nextView.length === setCount ? walk(nextView, i + 1, next) : [];
    });
  };
  const walkRankedPairs = (view, picks, firstOptions) => {
    const pick = (set, o) => ({ ruleIndex: set.ruleIndex, value: o.value, label: o.label });
    const out = [];
    for (const [a, b] of rankPairs(firstOptions.map((o) => o.value), config.traitPreference)) {
      if (out.length >= CHOICE_ENTRIES_PER_FEAT_CAP) break;
      const first = firstOptions.find((o) => o.value === a);
      const next = [...picks, pick(view[1], first)];
      const nextView = refine ? refine(next) : view;
      if (!nextView || nextView.length !== view.length) continue;
      const second = restrictChoices(nextView[2].options, config, { ...ctx, flag: nextView[2].flag, setCount: view.length }).find((o) => o.value === b);
      if (second) out.push({ picks: [...next, pick(nextView[2], second)] });
    }
    return out;
  };
  return walk(legal, 0, []);
}

/**
 * #3611: every unordered pair of distinct `values`, each pair ordered by `preference` position (values not listed come after, in their given
 * order), the pairs ranked by the sum of their positions (lower first; ties by the first element's position, then the second's).
 */
export function rankPairs(values, preference) {
  const pos = (v) => {
    const at = preference.indexOf(v);
    return at >= 0 ? at : preference.length + values.indexOf(v);
  };
  const unique = [...new Set(values)].sort((x, y) => pos(x) - pos(y));
  const pairs = [];
  for (let i = 0; i < unique.length; i++) for (let j = i + 1; j < unique.length; j++) pairs.push([unique[i], unique[j]]);
  return pairs.sort((p, q) => pos(p[0]) + pos(p[1]) - (pos(q[0]) + pos(q[1])) || pos(p[0]) - pos(q[0]) || pos(p[1]) - pos(q[1]));
}

const DIE_FACES = (die) => Number(/(\d+)/.exec(String(die ?? ""))?.[1]) || 0;
const STRIKING_DICE = Object.freeze({ striking: 1, greaterStriking: 2, majorStriking: 3 });
/** The average Strike damage of a weapon item (dice, die and striking rune; the weapon's own base dice). 0 when unreadable. */
export function weaponAverageDamage(item) {
  const dice = Number(item?.system?.damage?.dice) || 0;
  const rune = item?.system?.runes?.striking;
  const striking = typeof rune === "number" ? rune : (STRIKING_DICE[rune] ?? 0);
  return (dice + striking) * ((DIE_FACES(item?.system?.damage?.die) + 1) / 2);
}

/** #3335: with `config.weaponPick === "primary"`, `options` narrowed to the one primary Strike (see `primaryWeaponId`); any other config leaves them. */
export function applyWeaponPick(options, config, actor) {
  if (config?.weaponPick !== "primary") return options;
  const value = primaryWeaponId(actor, options);
  return options.filter((o) => o.value === value);
}

/**
 * #3611: the value (one of `options`') of the held melee weapon with the highest average damage; a tie goes to the first in the actor's item order.
 * #3335: an option value is an item id (`ownedItems`: Inventive Offensive) or a Strike slug (`attacks: true`, pf2e's own value
 * `item.slug ?? sluggify(item.name)`); a slug is matched through `actor.system.actions`, whose strikes include the virtual fist (not an embedded
 * item), and only a `ready` strike (wielded, or unarmed) is a candidate there.
 */
export function primaryWeaponId(actor, options) {
  const values = new Set((options ?? []).map((o) => o.value));
  let best = null;
  let bestAverage = -1;
  const consider = (value, item) => {
    const average = weaponAverageDamage(item);
    if (average > bestAverage) {
      best = value;
      bestAverage = average;
    }
  };
  for (const action of Array.from(actor?.system?.actions ?? [])) {
    const item = action?.item;
    if (!item || action.ready === false) continue;
    const slug = item.slug ?? sluggify(item.name);
    if (values.has(slug)) consider(slug, item);
  }
  if (best !== null) return best;
  for (const item of Array.from(actor?.items ?? [])) {
    if (values.has(item?.id)) consider(item.id, item);
  }
  return best;
}
