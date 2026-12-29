/**
 * #931: the NPC reaction registry -- generalizes #202's single hard-coded
 * Reactive Strike / Attack of Opportunity path into a data table, plus the
 * pure decision logic every trigger path shares. No Foundry API surface:
 * dungeon-combat.mjs owns the geometry (reach, line of sight, detection),
 * the trigger hooks and the executors, and calls in here for "which
 * reactions does this creature have", "does this trigger fire at this point
 * of the move", "would this AC bonus turn the hit into a miss" and "which
 * reaction does this creature use" (the hybrid decision).
 *
 * Every row was checked against the compendium item text (Monster Core,
 * Bestiary 1-3, pf2e 8.5.0):
 *   - Reactive Strike / Attack of Opportunity (+ "(Jaws Only)"-style limb
 *     variants): a melee Strike against the triggering creature.
 *   - Twisting Tail: "A creature within reach of the dragon's tail uses a
 *     move action or leaves a square during a move action it's using" ->
 *     tail Strike at -2 (the item's own `twisting-tail` roll option +
 *     FlatModifier); "If the Strike hits, the dragon disrupts the
 *     creature's action."
 *   - Wing Rebuff (roc): "A creature moves from beyond the reach of the
 *     roc's wing to within the reach of the roc's wing" -> wing Strike; "If
 *     the roc Pushes the creature, it disrupts the triggering move action"
 *     (the wing carries `improved-push`).
 *   - Shield Block: glossary reaction; needs a raised, unbroken shield and
 *     a physical attack's damage; the system applies Hardness itself
 *     (`applyDamage({ shieldBlockRequest: true })`).
 *   - Wing Deflection: "targeted with an attack" -> +2 circumstance AC.
 *   - Ghost Dodge: "targeted by a Strike or spell" -> +2 circumstance AC
 *     (its resistances are out of scope).
 *   - Swat Projectile: "targeted by a physical ranged attack" -> +4
 *     circumstance AC (the throw-back is out of scope).
 */

import { ENERGY_WARD_HASH, ENERGY_WARD_TYPES, ENERGY_WARD_RESISTANCE, triggeringEnergyType } from "./triggering-damage-type.mjs"; // #3336
import { buildDerivedReactionDefs } from "./npc-reaction-triggers.mjs";
import { stripHtml } from "./npc-reaction-text.mjs";
import { descriptionHash } from "./npc-prose-table.mjs"; // #1887: per-row text pin
import { attunementMet, getFireTable, reactionGateFor } from "./npc-fire-abilities.mjs"; // #1980
import { buildCharacterDerivedReactionDefs, enabledCharacterReactionGroups } from "./character-reaction-feats.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** How long the hybrid decision waits for the agent service (spec). */
export const REACTION_DECISION_TIMEOUT_MS = 5000;

/** Event kinds a reaction can answer.
 *  - `move`: a creature moved (a path of positions is known).
 *  - `strideEnd`: an AI Stride just ended (#202's own end-of-move check;
 *    only Reactive Strike answers it, preserving #202's exact behavior).
 *  - `rangedAttack`: a creature made a ranged Strike.
 *  - `manual`: the GM's "Reactive Strike Check" context-menu button.
 *  - `targetedByAttack`: an attack roll against the reactor resolved.
 *  - `damageIncoming`: a Strike's damage is about to be applied to it.
 *  - `reducedToZero`: the reactor itself was just reduced to 0 HP (#959).
 *  - `died` (#1019): another creature was just defeated; a row's `subject`
 *    filter says which creature it answers. (#1019 also lets a row with a
 *    `subject` answer `reducedToZero` for a creature OTHER than the
 *    reactor.)
 *  - `chariotDestroyed` (#1156): the reactor's own bone chariot was just
 *    destroyed (the ostovite's Scuttle Away; a row with `subject:
 *    { relation: "self" }` answers it, only for the reactor itself).
 *  - `allyMoveEnd` (#3626): an ally of the reactor ended a move action
 *    adjacent to it (a row with `subject: { relation: "ally" }`).
 *  - `allyRaisesShield` (#3983): an adjacent ally of the reactor Raised a Shield (Shield Wall).
 *  - `allyAttacked` / `attackedInReach` / `reactorHit`: an attack roll
 *    resolved (#961) -- against one of the reactor's allies, by a creature
 *    within the reactor's reach, or hitting the reactor.
 *  - `saveRolled` / `conditionIncoming` (#960): a saving throw was rolled
 *    (own-save and other-creature adjustments; see npc-reactions-saves.mjs)
 *    / a harmful condition is about to be applied to the reactor. */
export const REACTION_TRIGGERS = Object.freeze([
  "move",
  "strideEnd",
  "rangedAttack",
  "manual",
  "targetedByAttack",
  "damageIncoming",
  "reducedToZero",
  "died",
  "chariotDestroyed",
  // #3626: an agent-controlled ally of the reactor just ended a module-driven move action adjacent to it (Sythi: Nervous Retreat; see ally-move-reactions.mjs).
  "allyMoveEnd",
  // #3983: an adjacent ally just Raised a Shield (the character feat Shield Wall; its def lives in shield-wall.mjs, which builds the options).
  "allyRaisesShield",
  "allyAttacked",
  "attackedInReach",
  // #1403: a creature in reach uses an action to Strike or attempt a skill check.
  "actionInReach",
  // #1403: the reactor itself Grabs a creature (see registerNpcGrabReactions).
  "reactorGrabs",
  "reactorHit",
  // #1893: a creature the reactor holds critically fails a skill check to Escape (see handleEscapeCritFail).
  "escapeCritFail",
  // #1402: the reactor took damage (a damaged-actor update; see dungeon-combat).
  "reactorDamaged",
  // #1344: proximity triggers (approach within range / ends its turn adjacent /
  // starts its turn in range); see collectProximityReactionOptions.
  "proximityApproach",
  "proximityEndTurn",
  "proximityStartTurn",
  // #960: a save was rolled (the saver's own reaction, or another creature's
  // save modifier) / a harmful condition is about to be applied.
  "saveRolled",
  "conditionIncoming",
  // #962: an enemy is about to damage the reactor's ally (champion
  // Retributive Strike / Flash of Grandeur; see npc-reactions-ally.mjs).
  "enemyDamagesAlly",
  // #1030: an enemy damages the champion itself (Iron Command) / grabs,
  // restrains or otherwise immobilizes the champion's ally (Liberating Step).
  "enemyDamagesSelf",
  "enemyGrabsAlly",
  // #1021: a spell the module is casting is about to resolve (before any save
  // is rolled): spell-counteracting reactions (see spell-intercept.mjs).
  "spellCast",
  // #1026: initiative-timing triggers. Fixture-matching only -- these never
  // go through resolveReactions (no round exists before initiative); see
  // npc-ambush.mjs.
  "aboutToRollInitiative",
  "rolledInitiativeWithStealth",
  "touchedWebBeforeInitiative",
  "walkedOverBuriedBeforeInitiative",
  // #1903: the reactor's own initiative was rolled (Diplomatic Solution, run from
  // applyInitiativeReactions once every initiative exists; fixture matching only).
  "rolledInitiative",
  // #1027: the reactor takes damage from a hostile source while atop rock or
  // earth (Crumble) / enters or begins its turn in magical darkness
  // (Overwhelming Light). #1422 wired the emitters: Crumble from the damage
  // seam and the updateActor HP-drop fallback (collectBurrowOptions),
  // Overwhelming Light from the reactor's own movement end and turn start
  // (collectDarknessCounteractOptions); Slink rides proximityEndTurn
  // (collectEscapeMoveOptions).
  "damagedAtopTerrain",
  "enteredOrBeganInDarkness",
  // #1699: the reactor's own Strike hit / own spell cast / own damage dealt
  // (emitted by dungeon-combat's own-event collector, see npc-trigger-abilities).
  "ownStrikeHit",
  "ownSpellCast",
  "ownDamageDealt",
  // #2088: a creature within reach of the reactor took persistent bleed damage (Bloodletting; see
  // handlePersistentBleedForBloodletting in dungeon-combat.mjs).
  "nearbyPersistentBleed",
  // #1859: Coordinated Charge -- the user's Strike hit and damaged an enemy;
  // each ally within 60 feet who saw it may Stride closer to that creature.
  // Event `{ user, struck }`; options are built from the event itself (the
  // reaction is granted by the feat on the user, no item on the ally), see
  // COORDINATED_CHARGE_REACTION_DEF.
  "coordinatedCharge",
  // #1880: an attack roll against the reactor's ALLY hit (Deflecting Shot); see collectAllyAcBonusOptions.
  "allyTargetedByAttack",
  // #2290: the reactor's own firearm attack misfired (Instant Backup); fired from applyMisfire once the jam is set.
  "misfired",
  // #2166: the reactor's own turn begins (Imperious Aura, Effortless Impulse); fired once per turn start by
  // emitTurnStart in turn-start-feat-trigger.mjs, before the AI plans the turn.
  "turnStart",
  // #2288: the reactor, a Gunslinger, was missed by an enemy's ranged Strike (Instant Return; see gunslinger-ally-reactions.mjs).
  "targetedByAttackMiss",
  // #2288: an ally's attack is about to be rolled, before the roll (Fake Out), and an ally's ranged Strike missed (Redirecting Shot).
  "allyAttackIncoming",
  "allyMissedRanged",
]);

const always = () => true;

/** #1859: the reaction Coordinated Charge grants every ally who saw the hit.
 * It is NOT in REACTION_DEFS: those rows are matched to an item on the reactor
 * (`reactionItemsFor` tests `def.match`), and this one needs no item -- the
 * collector (dungeon-combat's collectCoordinatedChargeOptions) builds its
 * options straight from the event. */
export const COORDINATED_CHARGE_REACTION_DEF = Object.freeze({
  id: "coordinated-charge",
  label: "Coordinated Charge",
  triggers: Object.freeze(["coordinatedCharge"]),
  kind: "allyStride",
  priority: 10,
  policy: always,
});

/** The registry. `priority` breaks ties in the deterministic fallback
 * (higher first). `moveTrigger` says how a `move` event fires the
 * reaction: `withinReach` (uses a move action while within reach, or
 * leaves a square within reach) or `entersReach` (moves from beyond reach
 * to within it). `limb` restricts the Strike to that named attack;
 * `disrupts` says what disrupts the triggering move (`hit` or `push`). */
export const REACTION_DEFS = Object.freeze([
  Object.freeze({
    id: "reactive-strike",
    label: "Reactive Strike",
    match: /^(Reactive Strike|Attack of Opportunity)\b/i,
    triggers: ["move", "strideEnd", "rangedAttack", "manual"],
    kind: "strike",
    moveTrigger: "withinReach",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "twisting-tail",
    label: "Twisting Tail",
    match: /^Twisting Tail\b/i,
    triggers: ["move", "manual"],
    kind: "strike",
    moveTrigger: "withinReach",
    limb: "tail",
    rollOption: "twisting-tail",
    penalty: -2,
    disrupts: "hit",
    priority: 20,
    policy: always,
  }),
  Object.freeze({
    id: "wing-rebuff",
    label: "Wing Rebuff",
    match: /^Wing Rebuff\b/i,
    triggers: ["move"],
    kind: "strike",
    moveTrigger: "entersReach",
    limb: "wing",
    disrupts: "push",
    priority: 15,
    policy: always,
  }),
  Object.freeze({
    id: "shield-block",
    label: "Shield Block",
    match: /^Shield Block\b/i,
    triggers: ["damageIncoming"],
    kind: "damageReduction",
    priority: 10,
    // Spec: block when the incoming damage exceeds the shield's Hardness.
    policy: (ctx) => Number(ctx.incomingDamage) > Number(ctx.shieldHardness ?? 0),
  }),
  // #962: character reactions. Shield Block above and Reactive Strike match a
  // character's feat or action item alike (reactionItemsFor). Nimble Dodge: +2
  // circumstance AC against the triggering attack; the collector adds the
  // "not encumbered" requirement (`requiresNotEncumbered`).
  Object.freeze({
    id: "nimble-dodge",
    label: "Nimble Dodge",
    match: /^Nimble Dodge\b/i,
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    requiresNotEncumbered: true,
    priority: 9,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  // #1887: hit-pinned AC-bonus rows. `descriptionHashes` pins a row to the real item texts (a same-named item with
  // another text, or a drifted one, never matches); `afterHit` rows trigger on being hit, so they are never spent before
  // the roll; `requiresAdjacentMelee` is Shell Block's trigger (an adjacent creature's melee attack).
  Object.freeze({
    id: "retract-body",
    label: "Retract Body",
    match: /^Retract Body\b/i,
    descriptionHashes: ["1f4682f9e570b5", "034ffd766c9b11"], // Conspirator Dragon / Archdragon (8 items), Vatumledor
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    afterHit: true,
    priority: 9,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  Object.freeze({
    id: "shell-block",
    label: "Shell Block",
    match: /^Shell Block\b/i,
    // The Dragon Turtle's only: the Graveshell's (damage reduced by Hardness) and the Ledalusca's (resistance 5) share the name.
    descriptionHashes: ["01b33765f6e3a2"],
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    requiresAdjacentMelee: true,
    priority: 9,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  // #2290: Gunslinger 4, "Your attack with a firearm misfires": release the jammed firearm and draw a backup (see
  // instant-backup.mjs). A character feat pinned to the pack text (name AND hash); `characterDerived` lets a character be
  // offered it; the policy needs a backup the chooser found.
  Object.freeze({
    id: "instant-backup",
    label: "Instant Backup",
    match: /^Instant Backup\b/i,
    descriptionHashes: ["17cb8bc41fbe24"],
    triggers: ["misfired"],
    kind: "weaponSwap",
    characterDerived: true,
    priority: 6,
    policy: (ctx) => ctx?.backupId != null,
  }),
  // #2288: Gunslinger 16, "An enemy misses you with a ranged attack using a type of ammunition appropriate to your weapon":
  // load the projectile for free and Strike the attacker (gunslinger-ally-reactions.mjs). Pinned to the pack text (name AND
  // hash); the collector checks the unloaded firearm and the ammunition, so the policy is simply "always".
  Object.freeze({
    id: "instant-return",
    label: "Instant Return",
    match: /^Instant Return\b/i,
    descriptionHashes: ["07f81026831df9"],
    triggers: ["targetedByAttackMiss"],
    kind: "instantReturn",
    priority: 7,
    policy: (ctx) => ctx?.weaponId != null,
  }),
  // #2288: Gunslinger 2, "An ally is about to use an action that requires an attack roll": the Gunslinger rolls to Aid before the
  // ally's roll (a free circumstance bonus or penalty on it). Used for every qualifying ally attack (the AI rule: no downside
  // beyond a critical failure's -1).
  Object.freeze({
    id: "fake-out",
    label: "Fake Out",
    match: /^Fake Out\b/i,
    descriptionHashes: ["14c35391993573"],
    triggers: ["allyAttackIncoming"],
    kind: "fakeOut",
    priority: 7,
    policy: (ctx) => ctx?.weaponId != null,
  }),
  // #2288: Gunslinger 10 (fortune), "An ally misses with a ranged attack that uses a thrown weapon or ammunition": discharge the
  // weapon and roll a d20 the ally uses instead. The AI uses it only when a 20 could turn the miss into a hit (the ally's own
  // modifier is kept: `attackTotal - natural + 20` against the DC without lesser and standard cover).
  Object.freeze({
    id: "redirecting-shot",
    label: "Redirecting Shot",
    match: /^Redirecting Shot\b/i,
    descriptionHashes: ["0e976404dacbfc"],
    triggers: ["allyMissedRanged"],
    kind: "redirectingShot",
    priority: 7,
    policy: (ctx) => {
      const total = Number(ctx?.rollTotal);
      const natural = Number(ctx?.natural);
      const dc = Number(ctx?.dcValue) - (Number(ctx?.coverBonus) || 0);
      return ctx?.weaponId != null && Number.isFinite(total) && Number.isFinite(natural) && Number.isFinite(dc) && total - natural + 20 >= dc;
    },
  }),
  // #962: champion ally protection -- the ally gets 2 + level resistance to
  // the triggering damage (applied at the damage seam); Retributive Strike
  // also Strikes the enemy when it is in reach, Flash of Grandeur dazzles it
  // (Revealing Light) until the end of the champion's next turn.
  Object.freeze({
    id: "retributive-strike",
    label: "Retributive Strike",
    match: /^Retributive Strike\b/i,
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtect",
    counterStrike: true,
    priority: 6,
    policy: always,
  }),
  Object.freeze({
    id: "flash-of-grandeur",
    label: "Flash of Grandeur",
    match: /^Flash of Grandeur\b/i,
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtect",
    revealingLight: true,
    priority: 5,
    policy: always,
  }),
  // #1887: Archon's Protection (nine archons, resistance 3 to 20 -- each item's own number, read from its text by
  // `readTextResistance`). "An enemy damages the archon's ally and both are within 15 feet of the archon": the champion
  // path widened to an NPC reactor for the rows that opt in (`npcReactor`), with the ally AND the enemy within
  // `bothWithinFeet` of the reactor. The Strike on the enemy is the ready melee Strike in reach (`counterStrike`).
  Object.freeze({
    id: "archons-protection",
    label: "Archon's Protection",
    match: /^Archon's Protection\b/i,
    // Aesra, Giylea, Qarna, Rekhep, Zoaem, Exscinder and Okenevem, Gnokesh, Kadamel
    descriptionHashes: ["0a7f2159f116a8", "0c7503b507ecef", "13efdb97b9594c", "197da51f94f0c0", "1470cdd47022bd", "14a6b204264120", "00cc8751c98354", "006806b0c418ca"],
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtect",
    npcReactor: true,
    bothWithinFeet: 15,
    resistanceFromText: true,
    counterStrike: true,
    priority: 6,
    policy: always,
  }),
  // #1887: Archon's Aegis (Archon Bastion): the same trigger as Archon's Protection, resistance 20 from the text, and
  // the enemy takes 1d8+4 piercing damage (basic Reflex save DC 34), read from the item (`aegis`, readAegisRider).
  Object.freeze({
    id: "archons-aegis",
    label: "Archon's Aegis",
    match: /^Archon's Aegis\b/i,
    descriptionHashes: ["1d2d8cf268d237"],
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtect",
    npcReactor: true,
    bothWithinFeet: 15,
    resistanceFromText: true,
    aegis: true,
    priority: 6,
    policy: always,
  }),
  // #1887: the Shabti Redeemer's Glimpse of Redemption: the champion's enemy choice (unharmed, or resistance and then
  // Enfeebled until the end of its next turn) with the item's own numbers (`glimpseFromText`, readGlimpseNumbers).
  // The Aasimar Redeemer's and Jahsi's texts have the same shape but are not reviewed rows (owner-review point).
  Object.freeze({
    id: "glimpse-of-redemption-npc",
    label: "Glimpse of Redemption",
    match: /^Glimpse of Redemption\b/i,
    descriptionHashes: ["06851ab732c7dd"],
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtectChoice",
    enemyChoice: "glimpse",
    npcReactor: true,
    bothWithinFeet: 15,
    resistanceFromText: true,
    glimpseFromText: true,
    priority: 7,
    policy: always,
  }),
  // #1030: champion reactions that hand the damaging enemy a choice, or free
  // a held ally. Glimpse of Redemption (Repent: the ally is unharmed; Refuse:
  // resistance 2 + level and the enemy is Enfeebled 2) and Liberating Step
  // compete with the other ally protectors for the one damage-seam slot by
  // priority (Glimpse 7, Retributive Strike 6, Flash of Grandeur 5, Liberating
  // Step 4). Iron Command is a different trigger (the champion itself is
  // damaged) and never competes for that slot. Liberating Step is only worth
  // a reaction when the ally has something to be freed from (`allyFreeable`).
  Object.freeze({
    id: "glimpse-of-redemption",
    label: "Glimpse of Redemption",
    match: /^Glimpse of Redemption\b/i,
    triggers: ["enemyDamagesAlly"],
    kind: "allyProtectChoice",
    enemyChoice: "glimpse",
    priority: 7,
    policy: always,
  }),
  Object.freeze({
    id: "iron-command",
    label: "Iron Command",
    match: /^Iron Command\b/i,
    triggers: ["enemyDamagesSelf"],
    kind: "selfChoice",
    enemyChoice: "ironCommand",
    priority: 6,
    policy: always,
  }),
  // #4189: Iron Command on an NPC (the Tyrannical Interrogator and both Seldegs), the #1887 pattern of `glimpse-of-redemption-npc`: hash-pinned to the three reviewed texts, "an enemy within 15 feet damages
  // you" (`withinFeet`), the dice and the extra damage read from the item's own text (`ironCommandFromText`, readIronCommandNumbers). The champion row above is unchanged.
  Object.freeze({
    id: "iron-command-npc",
    label: "Iron Command",
    match: /^Iron Command\b/i,
    descriptionHashes: ["135a5e6d444098", "0dad55a518229d", "1d5fa1270b71cd"],
    triggers: ["enemyDamagesSelf"],
    kind: "selfChoice",
    enemyChoice: "ironCommand",
    npcReactor: true,
    withinFeet: 15,
    ironCommandFromText: true,
    priority: 6,
    policy: always,
  }),
  Object.freeze({
    id: "liberating-step",
    label: "Liberating Step",
    match: /^Liberating Step\b/i,
    triggers: ["enemyDamagesAlly", "enemyGrabsAlly"],
    kind: "allyFree",
    priority: 4,
    policy: (ctx) => ctx.allyFreeable === true,
  }),
  // #1022: Electric Reflexes (flesh golem) -- "takes electricity damage and a
  // creature is adjacent". The collector fills `takesElectricity`,
  // `adjacentOpponentId` and `reactorHp`; execution is bespoke
  // (npc-reactions-bespoke.mjs). Skipped when the hit would drop the golem.
  Object.freeze({
    id: "electric-reflexes",
    label: "Electric Reflexes",
    match: /^Electric Reflexes\b/i,
    triggers: ["damageIncoming"],
    kind: "damageGrapple",
    priority: 8,
    policy: (ctx) =>
      !!ctx.takesElectricity &&
      ctx.adjacentOpponentId != null &&
      Number(ctx.incomingDamage) < Number(ctx.reactorHp ?? 0),
  }),
  // #3336: Energy Ward (Facetbound Cascader, pf2e 8.7.2): resistance 15 to the triggering damage. Pinned by the item's own description hash
  // (the sorcerer feat of the same name is another source, #3337); `allowed` is the text's list. Execution: executeEnergyWardReaction
  // (combat-leaves-2.mjs), reached from executeShieldBlock like every damageIncoming row but Electric Reflexes.
  Object.freeze({
    id: "energy-ward",
    label: "Energy Ward",
    match: /^Energy Ward$/i,
    descriptionHashes: Object.freeze([ENERGY_WARD_HASH]),
    triggers: ["damageIncoming"],
    kind: "resistTriggeringType",
    allowed: ENERGY_WARD_TYPES,
    resistance: ENERGY_WARD_RESISTANCE,
    priority: 9,
    policy: (ctx) => triggeringEnergyType(ctx.damageTypes, ENERGY_WARD_TYPES, ctx.damageAmounts) !== null,
  }),
  Object.freeze({
    id: "wing-deflection",
    label: "Wing Deflection",
    match: /^Wing Deflection\b/i,
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    priority: 10,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  Object.freeze({
    id: "ghost-dodge",
    label: "Ghost Dodge",
    match: /^Ghost Dodge\b/i,
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    priority: 10,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  Object.freeze({
    id: "swat-projectile",
    label: "Swat Projectile",
    match: /^Swat Projectile\b/i,
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 4,
    requiresPhysicalRanged: true,
    priority: 10,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 4),
  }),
  // #1880: Hit the Dirt! (gunslinger 1): "A creature you can see attempts a ranged Strike against you." The reactor
  // Leaps (collector fills `leapCell`, the planned cell away from the attacker), the movement gives +2 circumstance
  // AC against the attack, and it lands Prone whether or not the attack hits (`leapProne`). Only a Strike
  // qualifies (`requiresStrike`): a ranged spell attack is not one.
  Object.freeze({
    id: "hit-the-dirt",
    label: "Hit the Dirt!",
    match: /^Hit the Dirt!?/i,
    triggers: ["targetedByAttack"],
    kind: "acBonus",
    acBonus: 2,
    requiresPhysicalRanged: true,
    requiresStrike: true,
    leapProne: true,
    priority: 9,
    policy: (ctx) => ctx.leapCell != null && acBonusTurnsHitToMiss(ctx, 2),
  }),
  // #1880: Deflecting Shot (gunslinger 10): "An ally within the first range increment of your firearm or crossbow is
  // hit by an attack, and you can see the attacker." Requirements: a loaded firearm or crossbow in hand (the
  // collector checks them). The ally gains +2 circumstance AC against the attack, chosen after the roll like every
  // AC-bonus reaction here; no shot is fired, so no ammunition is spent.
  Object.freeze({
    id: "deflecting-shot",
    label: "Deflecting Shot",
    match: /^Deflecting Shot\b/i,
    triggers: ["allyTargetedByAttack"],
    kind: "allyAcBonus",
    acBonus: 2,
    priority: 8,
    policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2),
  }),
  // #959: death-triggered reactions (the reactor itself dropped to 0 HP).
  // Always automatic: Ferocity/Self-Destruct are imperative in the text and
  // a free Strike before certain defeat has no downside to weigh.
  Object.freeze({
    id: "ferocity",
    label: "Ferocity",
    match: /\bFerocity\b/i,
    triggers: ["reducedToZero"],
    kind: "cancelDefeat",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "dying-strike",
    label: "Dying Strike",
    match: /^(Final Spite|Death Frenzy|Death Slam)\b/i,
    triggers: ["reducedToZero"],
    kind: "dyingStrike",
    priority: 5,
    policy: always,
  }),
  Object.freeze({
    id: "self-destruct",
    label: "Self-Destruct",
    match: /^Self-Destruct\b/i,
    triggers: ["reducedToZero"],
    kind: "delayedBlast",
    priority: 1,
    policy: always,
  }),
  // #2458: Taljjae's Exit Stage (hash-pinned in collectDeathReactionOptions): 1 HP, a teleport, a broken mask.
  Object.freeze({
    id: "exit-stage",
    label: "Exit Stage",
    match: /^Exit Stage$/i,
    triggers: ["reducedToZero"],
    kind: "exitStage",
    priority: 8,
    policy: always,
  }),
  // #1019: reactions to ANOTHER creature dropping or dying. `subject` is a
  // declarative filter over that creature (see subjectMatches in
  // npc-reactions-death.mjs). Always automatic, like the #959 rows.
  Object.freeze({
    id: "soul-feast",
    label: "Soul Feast",
    match: /^Soul Feast\b/i,
    triggers: ["died"],
    kind: "healOnDeath",
    priority: 10,
    policy: always,
    subject: Object.freeze({ relation: "any", within: "adjacent" }),
  }),
  // #1699: trigger abilities, all FREE actions (`free: true`: no reaction is
  // spent or required; the items are actionType `free`, which reactionItemsFor
  // finds for free rows only). The numbers live in data/npc-trigger-abilities.json,
  // pinned by descriptionHash; the `subject` filters here equal the table's.
  Object.freeze({
    id: "never-fall",
    label: "Never Fall",
    match: /^Never Fall\b/i,
    triggers: ["reducedToZero"],
    kind: "freeCancelDefeat",
    priority: 10,
    policy: always,
    free: true,
  }),
  Object.freeze({
    id: "lifedrinker",
    label: "Lifedrinker",
    match: /^Lifedrinker\b/i,
    triggers: ["died"],
    kind: "healOnKill",
    priority: 10,
    policy: always,
    free: true,
    subject: Object.freeze({ relation: "any", killedByReactor: true, wasLiving: true, levelAtLeast: 15 }),
  }),
  Object.freeze({
    id: "thus-always-to-tyrants",
    label: "Thus Always to Tyrants",
    match: /^Thus Always to Tyrants\b/i,
    triggers: ["died"],
    kind: "killAura",
    priority: 10,
    policy: always,
    free: true,
    subject: Object.freeze({ relation: "enemy", killedByReactor: true, levelAtLeastReactor: true }),
  }),
  Object.freeze({
    id: "numbing-strike",
    label: "Numbing Strike",
    match: /^Numbing Strike\b/i,
    triggers: ["ownStrikeHit"],
    kind: "ownStrikeEffect",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #2379: two Strike-hit triggers whose save and degrees live in the reviewed table (data/npc-strike-save-abilities.json).
  Object.freeze({
    id: "frightful-strike",
    label: "Frightful Strike",
    match: /^Frightful Strike\b/i,
    triggers: ["ownStrikeHit"],
    kind: "strikeSaveRider",
    priority: 10,
    policy: always,
    free: true,
  }),
  Object.freeze({
    id: "exquisite-pain",
    label: "Exquisite Pain",
    match: /^Exquisite Pain\b/i,
    triggers: ["ownStrikeHit"],
    kind: "strikeSaveRider",
    priority: 10,
    policy: always,
    free: true,
    passiveAction: true,
  }),
  // #3290: Censorious Lash (Exscinder), a passive on a binding chains Strike hit; its Will save and control outcome live in the same table.
  Object.freeze({
    id: "censorious-lash",
    label: "Censorious Lash",
    match: /^Censorious Lash\b/i,
    triggers: ["ownStrikeHit"],
    kind: "strikeSaveRider",
    priority: 10,
    policy: always,
    free: true,
    passiveAction: true,
  }),
  Object.freeze({
    id: "warded-casting",
    label: "Warded Casting",
    match: /^Warded Casting\b/i,
    triggers: ["ownSpellCast"],
    kind: "wardedCasting",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #2149: Icy Protection (High Matriarch and Matriarch Szvetneera), a free decision on her own cold-trait cast: one option per
  // bodyguard (scripts/icy-protection.mjs), so one grant per cast.
  Object.freeze({
    id: "icy-protection",
    label: "Icy Protection",
    match: /^Icy Protection\b/i,
    triggers: ["ownSpellCast"],
    kind: "bodyguardEffect",
    priority: 10,
    policy: always,
    free: true,
    decision: true,
  }),
  Object.freeze({
    id: "pallid-curse",
    label: "Pallid Curse",
    match: /^Pallid Curse\b/i,
    triggers: ["ownDamageDealt"],
    kind: "curseOnDamage",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #2088: Bloodletting (Father Skinsaw), a free action when a creature within 5 feet takes persistent bleed damage.
  Object.freeze({
    id: "bloodletting",
    label: "Bloodletting",
    match: /^Bloodletting\b/i,
    triggers: ["nearbyPersistentBleed"],
    kind: "nearbyBleedEffect",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #1669: Blood Frenzy and Poison Frenzy, a free action that starts a rage from the reviewed table
  // (data/npc-rage-abilities.json, `triggered` entries). `decision: true`: the AI chooses Use or Decline even
  // when it is the only option, and every fallback declines.
  Object.freeze({
    id: "frenzy",
    label: "Frenzy",
    match: /^(Blood Frenzy|Poison Frenzy)\b/i,
    triggers: ["ownDamageDealt"],
    kind: "frenzy",
    priority: 5,
    policy: always,
    free: true,
    decision: true,
  }),
  // #1700: Divine Weapon (the Chelaxian Cleric and Hierophant), a free action once a divine-slot spell is cast on
  // the creature's own turn; offered from the reviewed rider table (data/npc-spell-weapon-riders.json), never a decision.
  Object.freeze({
    id: "divine-weapon",
    label: "Divine Weapon",
    match: /^Divine Weapon\b/i,
    triggers: ["ownSpellCast"],
    kind: "divineWeapon",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #1872: Sustaining Steel (Magus feat 10). In 8.7.2 it is a `feat` item with actionType `free` (not a reaction), so the
  // row carries `featItem` (the lookup looks at free feat items for this row only). Offered on a spell-slot cast when the
  // creature has HP to regain or persistent damage to end (scripts/sustaining-steel.mjs); pinned to the 8.7.2 text by
  // descriptionHash. Not modelled: changing Arcane Cascade's damage type to vitality or void (that type is not modelled).
  Object.freeze({
    id: "sustaining-steel",
    label: "Sustaining Steel",
    match: /^Sustaining Steel\b/i,
    triggers: ["ownSpellCast"],
    kind: "sustainingSteel",
    priority: 10,
    policy: always,
    free: true,
    featItem: true,
  }),
  // #2166: Imperious Aura (kineticist feat 16, a free `feat` item, Trigger "Your turn begins"): use a stance impulse that
  // affects the kinetic aura. A free decision with one option per qualifying stance, from the reviewed table entry
  // (data/npc-trigger-abilities.json `stances`); `featItem` because it is a free feat, not an action item.
  Object.freeze({
    id: "imperious-aura",
    label: "Imperious Aura",
    match: /^Imperious Aura\b/i,
    triggers: ["turnStart"],
    kind: "turnStartStance",
    priority: 5,
    policy: always,
    free: true,
    decision: true,
    featItem: true,
  }),
  // #2166: Effortless Impulse (kineticist feat 12, a free `feat` item, Trigger "Your turn begins"): immediately Sustain one of
  // the creature's active sustainable impulses. A free decision with one option per Sustain candidate (#1102's records), run
  // through executeSustain; reviewed table entry data/npc-trigger-abilities.json.
  Object.freeze({
    id: "effortless-impulse",
    label: "Effortless Impulse",
    match: /^Effortless Impulse\b/i,
    triggers: ["turnStart"],
    kind: "turnStartSustain",
    priority: 5,
    policy: always,
    free: true,
    decision: true,
    featItem: true,
  }),
  // #2845: Tisbah's Unleash Psyche (a free `action` item, Trigger "starts her turn with half or less Hit Points remaining"): runs on its own at the
  // start of her turn through the #2166 turnStart trigger; the reviewed rows (data/npc-trigger-abilities.json `psyche`) hold both texts.
  Object.freeze({
    id: "unleash-psyche",
    label: "Unleash Psyche",
    match: /^Unleash Psyche\b/i,
    triggers: ["turnStart"],
    kind: "unleashPsyche",
    priority: 5,
    policy: always,
    free: true,
  }),
  // #3729: the Tide Giant's Cloak of High Tide (a passive `action` item, "At the start of each of the giant's turns in combat ... automatically activates if it's
  // inactive or ends if it's already active"): flipped on its own at the start of the giant's turn through the #2166 turnStart trigger; the reviewed row
  // (data/npc-trigger-abilities.json `cloak`) holds the text, scripts/cloak-of-high-tide.mjs the toggle.
  Object.freeze({
    id: "cloak-of-high-tide",
    label: "Cloak of High Tide",
    match: /^Cloak of High Tide\b/i,
    triggers: ["turnStart"],
    kind: "cloakOfHighTide",
    priority: 5,
    policy: always,
    free: true,
    passiveAction: true, // the pack files it as a passive `action` item (an aura), not a free one
  }),
  // #1701: Debilitating Strike and Precise Debilitations (a Trigger text: the Strike hit an Off-Guard creature and
  // dealt damage), and Kharostan's Wicked Bite (a Trigger text: a damaging jaws Strike): a free decision with one
  // option per debilitation / drain, from the reviewed table (data/npc-choose-one-abilities.json). A requirement text
  // (Thrune Agent, the other Wicked Bites) matches the row but offers nothing here: the creature event log offers it.
  Object.freeze({
    id: "debilitating-strike",
    label: "Debilitating Strike",
    match: /^(Debilitating Strike|Precise Debilitations)\b/i,
    triggers: ["ownStrikeHit"],
    kind: "debilitate",
    priority: 5,
    policy: always,
    free: true,
    decision: true,
  }),
  Object.freeze({
    id: "kharostan-wicked-bite",
    label: "Wicked Bite",
    match: /^Wicked Bite\b/i,
    triggers: ["ownStrikeHit"],
    kind: "chooseOneStrike",
    priority: 5,
    policy: always,
    free: true,
    decision: true,
  }),
  Object.freeze({
    id: "responsive-recovery",
    label: "Responsive Recovery",
    match: /^Responsive Recovery\b/i,
    triggers: ["reducedToZero"],
    kind: "saveAlly",
    priority: 20,
    policy: always,
    // Reach (Stride + Heal's range) is checked by the collector, not a fixed range.
    subject: Object.freeze({ relation: "ally" }),
  }),
  Object.freeze({
    id: "preserve-prey",
    label: "Preserve Prey",
    match: /^Preserve Prey\b/i,
    triggers: ["reducedToZero"],
    kind: "preserveDowned",
    priority: 5,
    policy: always,
    subject: Object.freeze({ relation: "any", within: Object.freeze({ feet: 30 }), alive: true }),
  }),
  Object.freeze({
    id: "reawaken",
    label: "Reawaken!",
    match: /^Reawaken!?(?!\w)/i,
    triggers: ["died"],
    kind: "resurrect",
    priority: 10,
    policy: always,
    subject: Object.freeze({ relation: "any", perception: "see", alive: true }),
  }),
  Object.freeze({
    id: "material-leap",
    label: "Material Leap",
    match: /^Material Leap\b/i,
    triggers: ["died"],
    kind: "planarLeap",
    priority: 1,
    policy: always,
    subject: Object.freeze({ relation: "any", perception: "sense", alive: true }),
  }),
  // #1156: the ostovite's Scuttle Away -- "the ostovite's bone chariot is
  // destroyed" -> it Steps or Strides. `relation: "self"`: only the ostovite
  // whose chariot it was is a reactor. Always automatic.
  Object.freeze({
    id: "scuttle-away",
    label: "Scuttle Away",
    match: /^Scuttle Away\b/i,
    triggers: ["chariotDestroyed"],
    kind: "scuttleAway",
    priority: 10,
    policy: always,
    subject: Object.freeze({ relation: "self" }),
  }),
  // #3626: the Saboteur's Sythi: Nervous Retreat -- "an ally ends a move action adjacent to Sythi" -> a Step behind the ally and +2 circumstance
  // AC against the next attack that targets it. Pinned to the pfs-season-2-bestiary text (3-4 and 5-6 are identical); always automatic.
  Object.freeze({
    id: "nervous-retreat",
    label: "Nervous Retreat",
    match: /^Sythi: Nervous Retreat\b/i,
    triggers: ["allyMoveEnd"],
    kind: "stepThenSelfEffect",
    priority: 10,
    policy: always,
    descriptionHashes: ["0564a62b7e1aaa"],
    subject: Object.freeze({ relation: "ally", alive: true, within: "adjacent" }),
  }),
  // #960: save-triggered reactions. The collector (dungeon-combat.mjs)
  // decides eligibility with saveReactionApplies (npc-reactions-saves.mjs);
  // execution is per `id` (runSaveReaction), not per `kind`.
  Object.freeze({
    id: "golden-luck",
    label: "Golden Luck",
    match: /^Golden Luck\b/i,
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "reality-twist",
    label: "Reality Twist",
    match: /^Reality Twist\b/i,
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    priority: 9,
    policy: always,
  }),
  Object.freeze({
    id: "abrogation-of-consequences",
    label: "Abrogation of Consequences",
    match: /^Abrogation of Consequences\b/i,
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    priority: 8,
    policy: always,
  }),
  Object.freeze({
    id: "cats-luck",
    label: "Cat's Luck",
    match: /^Cat['\u2019]?s Luck\b/i,
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    priority: 7,
    policy: always,
  }),
  // #2289: Gunslinger 8, "You fail a Fortitude or Will save": reroll with a +2 circumstance bonus and use the second result. A character
  // feat, pinned to the pack text (name AND hash); `characterDerived` lets a character reactor be offered it; once per hour (`PT1H`).
  Object.freeze({
    id: "grit-and-tenacity",
    label: "Grit and Tenacity",
    match: /^Grit and Tenacity\b/i,
    descriptionHashes: ["04bf0a0332039f"],
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    characterDerived: true,
    rerollBonus: 2,
    priority: 7,
    policy: always,
  }),
  Object.freeze({
    id: "shift-fate",
    label: "Shift Fate",
    match: /^Shift Fate\b/i,
    triggers: ["saveRolled"],
    kind: "otherSaveAdjust",
    priority: 5,
    policy: always,
    withinFeet: 120,
  }),
  Object.freeze({
    id: "distracting-frolic",
    label: "Distracting Frolic",
    match: /^Distracting Frolic\b/i,
    triggers: ["saveRolled"],
    kind: "otherSaveAdjust",
    priority: 4,
    policy: always,
    withinFeet: 10,
    allyOnly: true,
  }),
  Object.freeze({
    id: "free-mind",
    label: "Free Mind",
    match: /^Free Mind\b/i,
    triggers: ["saveRolled"],
    kind: "otherSaveAdjust",
    priority: 3,
    policy: always,
    allyOnly: true,
  }),
  Object.freeze({
    id: "slough-skin",
    label: "Slough Skin",
    match: /^Slough Skin\b/i,
    triggers: ["conditionIncoming"],
    kind: "conditionNegate",
    priority: 1,
    policy: always,
  }),
  // #1026: round-/initiative-timing reactions. Fixture-matching rows only:
  // execution is bespoke (npc-ambush.mjs), called from the combat-start flow,
  // because before initiative there is no round to key "reaction used" to.
  Object.freeze({
    id: "all-this-has-happened-before",
    label: "All This Has Happened Before",
    match: /^All This Has Happened Before\b/i,
    triggers: ["aboutToRollInitiative"],
    kind: "initiativeBonus",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "warning-howl",
    label: "Warning Howl",
    match: /^Warning Howl\b/i,
    triggers: ["rolledInitiativeWithStealth"],
    kind: "frightenNearby",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "spring-upon-prey",
    label: "Spring upon Prey",
    match: /^Spring upon Prey\b/i,
    triggers: ["touchedWebBeforeInitiative"],
    kind: "preInitiativeApproach",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "rise-up",
    label: "Rise Up",
    match: /^Rise Up\b/i,
    triggers: ["walkedOverBuriedBeforeInitiative"],
    kind: "preInitiativeApproach",
    priority: 10,
    policy: always,
  }),
  // #1903: Diplomatic Solution (a free action, run at initiative by npc-initiative-spells.mjs).
  Object.freeze({
    id: "diplomatic-solution",
    label: "Diplomatic Solution",
    match: /^Diplomatic Solution\b/i,
    triggers: ["rolledInitiative"],
    kind: "initiativeSpell",
    priority: 10,
    policy: always,
    free: true,
  }),
  // #1021: spell-counteracting reactions. Names are shared by unrelated items,
  // so each item's own text picks the variant (npc-reactions-spells.mjs
  // spellReactionConfig); an item whose text is not a reviewed variant is
  // never offered. Capture Spell / Reflect Spell (silver dragon) answer the
  // reactor's own save (saveRolled); the rest answer a casting (spellCast).
  Object.freeze({
    id: "capture-spell",
    label: "Capture Spell",
    match: /^Capture Spell\b/i,
    triggers: ["saveRolled"],
    kind: "ownSaveAdjust",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "canceling-rune",
    label: "Canceling Rune",
    match: /^Canceling Rune\b/i,
    triggers: ["spellCast"],
    kind: "counteractForSelf",
    priority: 9,
    policy: always,
  }),
  Object.freeze({
    id: "reflect-spell",
    label: "Reflect Spell",
    match: /^Reflect Spell\b/i,
    triggers: ["saveRolled", "spellCast"],
    kind: "ownSaveAdjust",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "retune",
    label: "Retune",
    match: /^Retune\b/i,
    triggers: ["spellCast"],
    kind: "counteractRedirect",
    priority: 8,
    policy: always,
  }),
  Object.freeze({
    id: "counterspell",
    label: "Counterspell",
    match: /^Counterspell\b/i,
    triggers: ["spellCast"],
    kind: "counterCasting",
    priority: 10,
    policy: always,
  }),
  Object.freeze({
    id: "alter-dweomer",
    label: "Alter Dweomer",
    match: /^Alter Dweomer\b/i,
    triggers: ["spellCast"],
    kind: "traditionPreEffect",
    priority: 1,
    policy: always,
  }),
  // #1027: reactions whose effect moves the reactor or counteracts. Fast
  // Swallow ("uses Swallow Whole") is deliberately NOT here: Swallow Whole has
  // no executor anywhere in the module, so there is nothing to invoke.
  // Slink (viper; Monster Core): "A creature ends its movement adjacent to the
  // viper or within the viper's space" -> the viper Strides, Climbs or Swims up
  // to 10 feet (or its relevant Speed if less), ending more than 5 feet from
  // every foe; "This movement doesn't trigger reactions."
  Object.freeze({
    id: "slink",
    label: "Slink",
    match: /^Slink\b/i,
    triggers: ["proximityEndTurn"],
    kind: "escapeMove",
    priority: 5,
    policy: always,
    move: Object.freeze({
      maxFeet: 10,
      modes: Object.freeze(["land", "climb", "swim"]),
      suppressReactions: true,
      endsFoeFreeFeet: 5,
    }),
  }),
  // Crumble (living landslide, elemental avalanche, stone mauler; Monster
  // Core): "takes damage from a hostile source while atop rock or earth" ->
  // "crumbles into the ground, Burrowing down N feet" (N is per creature: 10,
  // 15 or 20 -- see parseCrumbleDepthFeet), no reactions triggered, and "can't
  // Crumble again for 1d4 rounds". Burrowing DOWN is vertical, not a horizontal
  // move. Unrelated same-named items (the ash skeleton's, a trap's) never
  // parse a depth and are never executed.
  Object.freeze({
    id: "crumble",
    label: "Crumble",
    match: /^Crumble\b/i,
    triggers: ["damagedAtopTerrain"],
    kind: "burrowAway",
    priority: 5,
    policy: always,
  }),
  // Overwhelming Light (shining child; Monster Core): "enters an area of
  // magical darkness or begins its turn in an area of magical darkness" ->
  // "attempts to counteract the magical darkness (counteract rank 7,
  // counteract modifier +23)". The numbers here are the item's own; the
  // executor prefers the item's text (parseCounteractStats).
  Object.freeze({
    id: "overwhelming-light",
    label: "Overwhelming Light",
    match: /^Overwhelming Light\b/i,
    triggers: ["enteredOrBeganInDarkness"],
    kind: "counteractEffect",
    priority: 5,
    policy: always,
    counteract: Object.freeze({ rank: 7, modifier: 23 }),
  }),
]);

/** #1027: the "Burrowing down N feet" depth of a Crumble reaction item, or
 * `null` when the item is not the burrowing reaction (the name is shared by
 * the ash skeleton's critical-hit reaction, a trap and an unrelated action).
 * Both halves must be present: the hostile-damage-atop-rock trigger and the
 * burrow depth. */
export function parseCrumbleDepthFeet(item) {
  const text = stripHtml(item?.system?.description?.value);
  if (!/takes damage from a hostile source while atop rock or earth/i.test(text)) return null;
  const depth = /Burrowing down (\d+) feet/i.exec(text)?.[1];
  return depth ? Number(depth) : null;
}

export function reactionDefById(id) {
  return REACTION_DEFS.find((d) => d.id === id) ?? null;
}

/** #1031: the def a STORED `defId` (a pending confirm record) names, for `actor` (the reactor). The static registry
 * first; an actor-derived id (`character-derived-<itemId>`, #961's `derived-<itemId>`) lives only in what
 * `reactionItemsFor` builds fresh from the reactor's own items, so it is looked up there. `null` when neither knows it
 * (the item was deleted or its setting turned off since the card was posted, or the id is unknown). */
export function resolveReactionDef(defId, actor) {
  const registered = reactionDefById(defId);
  if (registered || !actor) return registered;
  return reactionItemsFor(actor).find((f) => f.def.id === defId)?.def ?? null;
}

/** Whether `item` is a reaction: an NPC action (`type: "action"`) or, since
 * #962, a character's `feat` (Shield Block, Nimble Dodge and the class-feat
 * form of Reactive Strike are feats), with `actionType: reaction`. */
export function isReactionActionItem(item) {
  return (
    (item?.type === "action" || item?.type === "feat") &&
    item?.system?.actionType?.value === "reaction"
  );
}

/** #1699: an NPC action with `actionType: free` (the trigger abilities); a
 * `reaction`-typed item with a free row's name also counts. */
export function isFreeActionItem(item) {
  const type = item?.system?.actionType?.value;
  return item?.type === "action" && (type === "free" || type === "reaction");
}

/** #1980: `(item) => boolean` for `actor`: an item with a reviewed `reactionGate` entry (the Totum Font's Reactive
 * Strike and Shield Block) counts only while the actor's roll options hold one of the entry's attunements; an
 * unreadable list never meets it. Any other item passes. Reads the actor's roll options once, lazily. */
function reactionGateMet(actor) {
  let options;
  return (item) => {
    const gate = reactionGateFor(item, getFireTable());
    if (!gate) return true;
    if (options === undefined) {
      try {
        options = actor?.getRollOptions?.() ?? null;
      } catch {
        options = null;
      }
    }
    return attunementMet(options, gate);
  };
}

/** #1887: whether `item`'s text is one the row is pinned to (`descriptionHashes`, `descriptionHash` of the plain text);
 * a row without the field accepts any item its name matches, exactly as before. */
function hashPinned(def, item) {
  if (!def.descriptionHashes) return true;
  return def.descriptionHashes.includes(descriptionHash(item?.system?.description?.value));
}

/** #1887: whether an attack roll's options mark a MELEE attack: `item:melee` (WeaponPF2e/MeleePF2e/SpellPF2e
 * `getRollOptions("item")`) or plain `melee`, and neither `item:ranged` nor `ranged` (a thrown melee weapon is a ranged
 * attack). No marker at all fails closed. */
export function isMeleeAttackOptions(options) {
  const list = Array.from(options ?? []);
  if (list.includes("item:ranged") || list.includes("ranged")) return false;
  return list.includes("item:melee") || list.includes("melee");
}

/** #1887: whether an AC-bonus reaction triggers on being HIT, so it must not be spent before the roll: a row flagged
 * `afterHit`, or an item whose own Trigger line reads "is hit" / "hit or critically hit" (the Drow Rogue's Nimble Dodge). */
export function acBonusAfterHit(def, item) {
  if (def?.afterHit) return true;
  const text = stripHtml(item?.system?.description?.value ?? "");
  const trigger = /Trigger\s+(.*?)(?:Requirements|Effect|$)/is.exec(text)?.[1] ?? "";
  return /\b(?:is|are) hit\b|\bhit or critically hit\b/i.test(trigger);
}

/** Every registry reaction `actor` has, as `[{ def, item }]` (first
 * matching item per definition), plus #961's actor-derived defs. Unknown
 * reactions are never offered. */
export function reactionItemsFor(actor) {
  const items = Array.from(actor?.items ?? []).filter(isReactionActionItem);
  // #1699: a `free` row's item is a free action (Never Fall, Lifedrinker, ...);
  // only such rows look past `reaction` items, so no other row changes.
  const freeItems = Array.from(actor?.items ?? []).filter(isFreeActionItem);
  // #2379: Exquisite Pain is a passive the pack files as a one-action `action` item; its row (`passiveAction`) reads those too.
  const passiveItems = Array.from(actor?.items ?? []).filter((i) => i?.type === "action");
  // #1872: Sustaining Steel is a free `feat`; only a `featItem` row looks at those.
  const freeFeatItems = Array.from(actor?.items ?? []).filter((i) => i?.type === "feat" && i?.system?.actionType?.value === "free");
  const found = [];
  const gated = reactionGateMet(actor);
  for (const def of REACTION_DEFS) {
    const item = (def.featItem ? freeFeatItems : def.passiveAction ? passiveItems : def.free ? freeItems : items).find((i) => def.match.test(i.name ?? "") && hashPinned(def, i) && gated(i));
    if (item) found.push({ def, item });
  }
  // #961: per-actor derived defs (attack-triggered counter-Strikes parsed from
  // the item's own Trigger/Effect text) for reaction items no registry row
  // claimed -- built fresh each call, never cached at module load.
  const claimed = new Set(found.map((f) => f.item));
  for (const def of buildDerivedReactionDefs(actor)) {
    const item = items.find((i) => i.id === def.itemId && !claimed.has(i));
    if (item) {
      found.push({ def, item });
      claimed.add(item);
    }
  }
  // #1031: a character's reaction feats the #961 grammar / reviewed overrides
  // recognize, gated by the four per-group world settings (read per call).
  if (actor?.type === "character") {
    for (const def of buildCharacterDerivedReactionDefs(actor, { enabledGroups: enabledCharacterReactionGroups(), claimed })) {
      const item = items.find((i) => i.id === def.itemId && !claimed.has(i));
      if (item) {
        found.push({ def, item });
        claimed.add(item);
      }
    }
  }
  return found;
}

/**
 * The index into `inReach` (one boolean per position of the move: origin,
 * then each square entered, the last being the destination) at which a
 * `move` event fires a reaction with this `moveTrigger`, or -1.
 *  - `withinReach` (Reactive Strike, Twisting Tail): the creature uses a
 *    move action while within reach (origin) or leaves a square within
 *    reach -- the first non-final position that is within reach. Ending a
 *    move in reach does not trigger it.
 *  - `entersReach` (Wing Rebuff): the creature moves from beyond reach to
 *    within reach -- the first position within reach, when the origin was
 *    not.
 */
export function moveTriggerIndex(moveTrigger, inReach) {
  const points = Array.isArray(inReach) ? inReach : [];
  if (points.length < 2) return -1;
  const last = points.length - 1;
  if (moveTrigger === "withinReach") {
    for (let i = 0; i < last; i++) if (points[i]) return i;
    return -1;
  }
  if (moveTrigger === "entersReach") {
    if (points[0]) return -1;
    for (let i = 1; i <= last; i++) if (points[i]) return i;
    return -1;
  }
  return -1;
}

/** #1344: the index into `inRange` (one boolean per path position) at which a
 * `proximityApproach` reaction fires: the FIRST in-range position, or -1 when
 * the move started within range (index 0) or never gets within range. */
export function approachTriggerIndex(inRange) {
  const points = Array.isArray(inRange) ? inRange : [];
  if (!points.length || points[0]) return -1;
  return points.indexOf(true);
}

/**
 * #1403: a roll option the Check.roll wrapper stamps on a skill check whose actionInReach reactions
 * it already resolved, so the createChatMessage fallback does not answer the same check twice.
 */
export const SKILL_REACTION_HANDLED_OPTION = "pf2edc:skill-reaction-handled";

/**
 * #1403: whether a skill check was made AS AN ACTION (the "uses an action to ... attempt a skill
 * check" trigger), read from the roll options. Source-derived from pf2e 8.7.2 (not captured live):
 * `simpleRollActionCheck` adds `action:<slug>` plus the action's traits; some callers also set
 * `context.action` (pf2e then adds `self:action:slug:<slug>`). A `self:action:` echo alone is NOT the
 * marker. A plain sheet skill roll carries neither, and the answer fails closed.
 */
export function isActionSkillCheck(options, action = null) {
  if (action) return true;
  return Array.from(options ?? []).some((o) => typeof o === "string" && o.startsWith("action:"));
}

/** #1403: whether the roll options carry the attack trait (`attackActionOnly` rows); fails closed. */
export function hasAttackTraitOption(options) {
  return Array.from(options ?? []).some((o) => o === "item:trait:attack" || o === "attack" || o === "self:action:trait:attack");
}

/** #1344: `distanceSquares` squares is within `rangeFeet` feet. */
export function withinFeet(distanceSquares, rangeFeet, gridDistanceFt) {
  return distanceSquares * gridDistanceFt <= rangeFeet;
}

/** #1344: adjacent under Chebyshev distance (diagonals count). */
export function isAdjacentSquares(distanceSquares) {
  return distanceSquares <= 1;
}

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

/** PF2e's degree of success for `total` against `dc` (+/-10 for a
 * critical, then one step up on a natural 20 / down on a natural 1) --
 * the same arithmetic as the system's own `DegreeOfSuccess` (pf2e 8.5.0),
 * which needs a live roll this module's chat-message hooks no longer have.
 * Property-rune/rule-element degree adjustments are not re-applied. */
export function degreeOfSuccess(total, dc, natural = null) {
  let index;
  if (total - dc >= 10) index = 3;
  else if (dc - total >= 10) index = 0;
  else if (total >= dc) index = 2;
  else index = 1;
  if (natural === 20) index = Math.min(3, index + 1);
  else if (natural === 1) index = Math.max(0, index - 1);
  return DEGREES[index];
}

export const isHitOutcome = (outcome) =>
  outcome === "success" || outcome === "criticalSuccess";

/** Whether a +`bonus` circumstance bonus to AC would have turned this
 * resolved attack (`ctx.rollTotal` against `ctx.dcValue`, `ctx.natural`,
 * `ctx.outcome` as rolled) from a hit into a miss -- the AC-bonus
 * reactions' policy. A critical hit that would only drop to a hit does not
 * count (the module cannot un-crit damage that was already rolled). */
export function acBonusTurnsHitToMiss(ctx, bonus) {
  const total = Number(ctx?.rollTotal);
  const dc = Number(ctx?.dcValue);
  if (!Number.isFinite(total) || !Number.isFinite(dc)) return false;
  if (ctx.outcome && !isHitOutcome(ctx.outcome)) return false;
  const natural = Number.isInteger(ctx.natural) ? ctx.natural : null;
  if (!isHitOutcome(degreeOfSuccess(total, dc, natural))) return false;
  return !isHitOutcome(degreeOfSuccess(total, dc + bonus, natural));
}

/** Candidate id for the agent-service reaction decision. #1701: an optional `optionKey` tells apart several
 * options of one def (the debilitations of Debilitating Strike); without it the id is unchanged. */
export function reactionCandidateId(defId, reactorId, optionKey = null) {
  return optionKey ? `reaction:${defId}:${reactorId}:${optionKey}` : `reaction:${defId}:${reactorId}`;
}

/** #1701: the candidate id of one `{ def, option?, optionKey? }` entry of a decision. */
const optionCandidateId = (o, reactorId) => reactionCandidateId(o.def.id, reactorId, o.option?.optionKey ?? o.optionKey ?? null);

/** The highest-priority option whose deterministic policy says yes. A
 * `decision: true` def (#1669) is never a fallback: every fallback path
 * declines it. */
export function fallbackReaction(options) {
  return (
    [...options]
      .filter((o) => !o.def.decision)
      .sort((a, b) => b.def.priority - a.def.priority)
      .find((o) => safePolicy(o)) ?? null
  );
}

function safePolicy(option) {
  try {
    return !!option.def.policy(option.ctx ?? {});
  } catch {
    return false;
  }
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * The hybrid decision for ONE reactor (a creature has one reaction per
 * round, so its options never compete with another creature's).
 * `options` are `[{ def, ctx }]` -- every registry reaction eligible for
 * this trigger.
 *  - none: no reaction.
 *  - one: its deterministic `policy` decides, unless its def is a
 *    `decision: true` row (#1669), which always takes the model branch and
 *    declines on every fallback.
 *  - several: `requestDecision({ candidates })` (the agent service, with
 *    `timeoutMs`) picks one of `reaction:<defId>:<reactorId>` or `decline`;
 *    a timeout, error, unknown id, or no service (`requestDecision` null,
 *    or it resolves null) falls back to the highest-priority option whose
 *    policy says yes.
 * Returns `{ choice, source, rationale }`; `source` is `policy`, `model`,
 * `declined` or `fallback`. Never throws.
 */
export async function decideReaction(
  options,
  {
    reactorId,
    requestDecision = null,
    timeoutMs = REACTION_DECISION_TIMEOUT_MS,
    describe = null,
    requestPlayerDecision = null,
  } = {},
) {
  const list = Array.isArray(options) ? options : [];
  if (!list.length) return { choice: null, source: "policy", rationale: null };
  if (typeof requestPlayerDecision === "function") {
    // #1386: a player-controlled reactor. The player's answer (Use/Decline/
    // timeout) is the only source: never the policy or the agent service, so
    // a reaction is never used without an explicit Use. The prompt registry
    // owns the timeout, so no withTimeout here.
    const byIdP = new Map(list.map((o) => [optionCandidateId(o, reactorId), o]));
    const candidatesP = [
      ...list.map((o) => ({
        id: optionCandidateId(o, reactorId),
        summary: describe ? describe(o) : `Use ${o.def.label}`,
      })),
      { id: "decline", summary: "Decline to react (keep the reaction for later this round)" },
    ];
    let answer;
    try {
      answer = await requestPlayerDecision({ candidates: candidatesP });
    } catch {
      return { choice: null, source: "declined", rationale: null };
    }
    if (answer?.source === "timeout") return { choice: null, source: "timeout", rationale: null };
    const pickedP = answer?.choiceId ? byIdP.get(answer.choiceId) : null;
    if (!pickedP) return { choice: null, source: "declined", rationale: null };
    return { choice: pickedP, source: "player", rationale: null };
  }
  if (list.length === 1 && !list[0].def.decision) {
    const only = list[0];
    return { choice: safePolicy(only) ? only : null, source: "policy", rationale: null };
  }
  const byId = new Map(list.map((o) => [optionCandidateId(o, reactorId), o]));
  const candidates = [
    ...list.map((o) => ({
      id: optionCandidateId(o, reactorId),
      summary: describe ? describe(o) : `Use ${o.def.label}`,
    })),
    { id: "decline", summary: "Decline to react (keep the reaction for later this round)" },
  ];
  const fallback = (why) => ({ choice: fallbackReaction(list), source: "fallback", rationale: why });
  if (typeof requestDecision !== "function") return fallback(null);
  let decision;
  try {
    decision = await withTimeout(Promise.resolve(requestDecision({ candidates })), timeoutMs);
  } catch (err) {
    return fallback(`agent service unavailable (${err?.message ?? err}); used the default priority`);
  }
  if (!decision) return fallback(null);
  if (decision.candidateId === "decline") {
    return { choice: null, source: "declined", rationale: decision.rationale ?? null };
  }
  const picked = byId.get(decision.candidateId);
  if (!picked) return fallback(`agent service picked an unknown option; used the default priority`);
  return { choice: picked, source: "model", rationale: decision.rationale ?? null };
}

/** True when `run` (a dungeon run state) is a hosted GM-less run that is
 * still going -- the same "hostUserId and not completed" test
 * `findActiveHostedRun` uses. */
export function isGmLessRunState(run) {
  return !!run?.hostUserId && !run.completed;
}

/**
 * Whether a defensive reaction (`acBonus`/`damageReduction`) runs at once
 * or waits for a GM's one-click confirmation (spec, "Player-driven
 * attacks"): automatic when the attacker is AI-driven (monster vs monster,
 * the module owns that attack) or when there is no human GM (a hosted
 * GM-less run) -- never a card in GM-less mode; a confirm card only for a
 * player-driven attacker at a table with a human GM.
 */
export function defensiveReactionMode({ attackerIsPlayerDriven, gmLess }) {
  if (!attackerIsPlayerDriven) return "automatic";
  return gmLess ? "automatic" : "confirm";
}

/** The click action of a reaction confirm card, or null when `message`
 * is not one or the clicking user may not answer it (GM only). */
export function reactionConfirmActionFor(message, { isGM = false } = {}) {
  const card = message?.flags?.[MODULE_ID]?.reactionConfirm;
  if (!card?.combatId || !card?.confirmId) return null;
  return { combatId: card.combatId, confirmId: card.confirmId, enabled: !!isGM && !card.resolved };
}

/** Escapes text for chat HTML. */
export function escapeReactionHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** The GM-only part of a reaction announcement (why it was used): the
 * model's rationale or the deterministic policy's reason. Empty when
 * there is nothing to add. */
export function reactionGmNoteHtml(note) {
  if (!note) return "";
  return `<div data-visibility="gm" class="pf2edc-agent-rationale"><em>${escapeReactionHtml(note)}</em></div>`;
}
